import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { HtmlInkSession } from "../../src/view/html-ink";
import { PdfInkSession } from "../../src/view/pdf-ink";
import { INK_PENS, type InkStroke } from "commons/ink";
import { buildAnnotationSubpath } from "commons/links";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { InkPointerController, classifyInkPointer, type InkPointerCallbacks } from "../../src/view/ink-input";
import { showHighlightToolbar, type HighlightActions } from "../../src/view/highlight-actions";

import { createInkSelectionBar } from "../../src/view/ink-toolbar";
function surface(supervisorDocument?: Document) {
	const host = document.createElement("div");
	document.body.append(host);
	const callbacks: InkPointerCallbacks = {
		ownerDocument: document, supervisorDocument, host, inkEnabled: () => true, getTool: () => "select",
		pointFor: () => ({ x: 10, y: 10, page: 1 }), canSelectAt: () => false,
		strokeStart: vi.fn(), strokeMove: vi.fn(), strokeEnd: vi.fn(),
		eraseStart: vi.fn(), eraseMove: vi.fn(), eraseEnd: vi.fn(),
		lassoStart: vi.fn(), lassoMove: vi.fn(), lassoEnd: vi.fn(),
		selectStart: vi.fn(), selectMove: vi.fn(), selectEnd: vi.fn(),
		pan: vi.fn(), zoom: vi.fn(),
	};
	const controller = new InkPointerController(callbacks);
	const pointer = (type: string, id = 1, x = 30, extra: PointerEventInit = {}) =>
		host.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerType: "touch", pointerId: id,
			button: 0, buttons: type === "pointerup" ? 0 : 1,
			clientX: x, clientY: 30, width: 40, height: 40, ...extra,
		}));
	return { host, callbacks, pointer, close: () => { controller.destroy(); host.remove(); } };
}

describe("shared annotation touch gestures", () => {
	it.each(["pointerup", "pointercancel", "lostpointercapture", "blur", "supervisor-pointerup", "supervisor-pointercancel"])(
		"completes or cancels owner-document pen text selection on %s", (ending) => {
		const supervisor = document.implementation.createHTMLDocument();
		const s = surface(supervisor);
		const text = document.createTextNode("Ordinary text");
		s.host.append(text);
		Object.assign(s.callbacks, { textHighlightActive: () => true });
		const original = Object.getOwnPropertyDescriptor(document, "caretRangeFromPoint");
		Object.defineProperty(document, "caretRangeFromPoint", { configurable: true, value: (x: number) => {
			const range = document.createRange();
			range.setStart(text, Math.max(0, Math.min(text.length, (x - 30) / 10)));
			range.collapse(true);
			return range;
		} });
		try {
			s.pointer("pointerdown", 1, 30, { pointerType: "pen" });
			s.pointer("pointermove", 1, 110, { pointerType: "pen" });
			expect(document.getSelection()?.toString(), "pen drag in a text tool must create a DOM range").toBe("Ordinary");
			if (ending === "blur") window.dispatchEvent(new Event("blur"));
			else if (ending.startsWith("supervisor-")) supervisor.dispatchEvent(new PointerEvent(ending.slice(11), {
				pointerType: "pen", pointerId: 1,
			}));
			else s.pointer(ending, 1, 110, { pointerType: "pen" });
			expect(document.getSelection()?.toString(), "cancelled pen text must not survive or become a later highlight")
				.toBe(ending === "pointerup" ? "Ordinary" : "");
			expect(s.callbacks.strokeStart).not.toHaveBeenCalled();
		} finally {
			document.getSelection()?.removeAllRanges();
			if (original) Object.defineProperty(document, "caretRangeFromPoint", original);
			else Reflect.deleteProperty(document, "caretRangeFromPoint");
			s.close();
		}
	});
	it.each(["pointercancel", "lostpointercapture", "blur"])("discards unfinished finger ink on %s", (type) => {
		const s = surface();
		const cancel = vi.fn();
		Object.assign(s.callbacks, { getTool: () => "marker", fingerDrawing: () => true, strokeCancel: cancel });
		try {
			s.pointer("pointerdown");
			s.pointer("pointermove", 1, 50);
			if (type === "blur") window.dispatchEvent(new Event("blur"));
			else s.pointer(type, 1, 50);
			expect(cancel, "cancelled finger ink must not be committed").toHaveBeenCalledOnce();
			expect(s.callbacks.strokeEnd).not.toHaveBeenCalled();
		} finally { s.close(); }
	});

	it("selects existing ink on a finger tap without drawing or moving it", () => {
		const s = surface();
		s.callbacks.canSelectAt = () => true;
		try {
			s.pointer("pointerdown"); s.pointer("pointerup");
			expect(s.callbacks.selectStart, "finger tap must select an existing drawing").toHaveBeenCalledOnce();
			expect(s.callbacks.selectEnd).toHaveBeenCalledOnce();
			expect(s.callbacks.strokeStart).not.toHaveBeenCalled();
			expect(s.callbacks.pan).not.toHaveBeenCalled();
		} finally { s.close(); }
	});
	it("starts a mouse marquee only after a blank-space drag, preserving ordinary blank clicks", () => {
		const s = surface();
		s.callbacks.pointFor = (event) => ({ x: event.clientX, y: event.clientY, page: 1 });
		Object.assign(s.callbacks, { clearSelection: vi.fn() });
		const mousePointer = (type: string, x: number) => s.host.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 7,
			button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: 30,
		}));
		try {
			expect(mousePointer("pointerdown", 30)).toBe(true);
			expect(mousePointer("pointerup", 30)).toBe(true);
			expect(s.callbacks.selectStart).not.toHaveBeenCalled();
			expect(s.callbacks.clearSelection).toHaveBeenCalledOnce();

			mousePointer("pointerdown", 30);
			mousePointer("pointermove", 50);
			expect(s.callbacks.selectStart).toHaveBeenCalledOnce();
			expect(s.callbacks.selectStart).toHaveBeenCalledWith({ x: 30, y: 30, page: 1, pressure: 1 });
			expect(s.callbacks.selectMove).toHaveBeenCalledWith({ x: 50, y: 30, page: 1, pressure: 1 });
			mousePointer("pointerup", 50);
			expect(s.callbacks.selectEnd).toHaveBeenCalledOnce();
		} finally { s.close(); }
	});
	it("leaves blank-space mouse drags to native text highlighting when that tool is active", () => {
		const s = surface();
		s.callbacks.pointFor = (event) => ({ x: event.clientX, y: event.clientY, page: 1 });
		s.callbacks.textHighlightActive = () => true;
		const mousePointer = (type: string, x: number) => s.host.dispatchEvent(new PointerEvent(type, {
			bubbles: true, cancelable: true, pointerType: "mouse", pointerId: 8,
			button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: 30,
		}));
		try {
			mousePointer("pointerdown", 30);
			mousePointer("pointermove", 50);
			mousePointer("pointerup", 50);
			expect(s.callbacks.selectStart).not.toHaveBeenCalled();
			expect(s.callbacks.selectMove).not.toHaveBeenCalled();
		} finally { s.close(); }
	});
	it("draws with a finger only by explicit choice and cancels that mark when another finger arrives", () => {
		const s = surface();
		const cancel = vi.fn();
		Object.assign(s.callbacks, { getTool: () => "pen", fingerDrawing: () => true, strokeCancel: cancel });
		try {
			s.pointer("pointerdown");
			expect(s.callbacks.strokeStart, "explicit finger drawing must start the selected pen").toHaveBeenCalledOnce();
			s.pointer("pointermove", 1, 45);
			expect(s.callbacks.strokeMove).toHaveBeenCalled();
			s.pointer("pointerdown", 2, 100);
			expect(cancel, "a second finger cancels the unfinished mark instead of saving it").toHaveBeenCalledOnce();
			s.pointer("pointermove", 2, 130);
			s.pointer("pointerup", 2, 130); s.pointer("pointerup", 1, 45);
			expect(s.callbacks.strokeEnd).not.toHaveBeenCalled();
			expect(s.callbacks.pan).toHaveBeenCalled();
		} finally { s.close(); }
	});

	it("leaves an explicitly armed region drag to its surface, but cancels it for a pinch", () => {
		const s = surface();
		const cancel = vi.fn();
		Object.assign(s.callbacks, { touchRegion: () => true, cancelRegion: cancel });
		try {
			expect(s.pointer("pointerdown")).toBe(true);
			s.pointer("pointermove", 1, 60);
			expect(s.callbacks.pan).not.toHaveBeenCalled();
			s.pointer("pointerdown", 2, 100);
			expect(cancel).toHaveBeenCalledOnce();
			s.pointer("pointermove", 2, 130);
			expect(s.callbacks.pan).toHaveBeenCalled();
		} finally { s.close(); }
	});

	it("activates exactly one completed tap, not a pan, pinch remainder, palm or cancelled touch", () => {
		const s = surface();
		const tap = vi.fn((event: Event) => event.preventDefault());
		s.host.addEventListener("commons-highlight-tap", tap);
		try {
			s.pointer("pointerdown"); s.pointer("pointerup");
			expect(tap, "a completed finger tap must reach the same annotation actions as a click").toHaveBeenCalledTimes(1);
			s.pointer("pointerdown"); s.pointer("pointermove", 1, 60); s.pointer("pointerup", 1, 60);
			s.pointer("pointerdown"); s.pointer("pointerdown", 2, 100);
			s.pointer("pointerup", 2, 100); s.pointer("pointerup");
			s.pointer("pointerdown", 1, 30, { width: 100 }); s.pointer("pointerup");
			s.pointer("pointerdown"); s.pointer("pointercancel"); s.pointer("pointerup");
			expect(tap).toHaveBeenCalledTimes(1);
			expect(s.callbacks.pan).toHaveBeenCalled();
		} finally { s.close(); }
	});

	it("leaves a stationary long press available for native text selection", () => {
		vi.useFakeTimers();
		const s = surface();
		s.callbacks.getTool = () => "pen";
		const tap = vi.fn();
		s.host.addEventListener("commons-highlight-tap", tap);
		try {
			s.pointer("pointerdown");
			const native = new Event("touchstart", { bubbles: true, cancelable: true });
			s.host.dispatchEvent(native);
			expect(native.defaultPrevented).toBe(false);
			vi.advanceTimersByTime(600);
			expect(s.pointer("pointerup"), "a long press in a pen tool must still reach native selection").toBe(true);
			expect(s.host.classList.contains("hpp-finger-reading")).toBe(true);
			expect(tap).not.toHaveBeenCalled();
		} finally { s.close(); vi.useRealTimers(); }
	});

	it("temporarily lassos with the pen side button while retaining physical eraser precedence", () => {
		expect(classifyInkPointer(new PointerEvent("pointerdown", {
			pointerType: "pen", button: 2, buttons: 2,
		}), "pen", true)).toBe("lasso");
		expect(classifyInkPointer(new PointerEvent("pointerdown", {
			pointerType: "pen", button: 2, buttons: 2,
		}), "select", true)).toBe("lasso");
		expect(classifyInkPointer(new PointerEvent("pointerdown", {
			pointerType: "pen", button: 5, buttons: 32,
		}), "pen", true)).toBe("eraser");
		expect(classifyInkPointer(new PointerEvent("pointerdown", {
			pointerType: "pen", button: 5, buttons: 34,
		}), "pen", true)).toBe("eraser");
		expect(classifyInkPointer(new PointerEvent("pointerdown", {
			pointerType: "mouse", button: 2, buttons: 2,
		}), "pen", true)).toBe("ignore");
	});

	it("uses the side button only for the current gesture and resumes the pen", () => {
		const s = surface();
		s.callbacks.getTool = () => "pen";
		try {
			s.pointer("pointerdown", 1, 30, { pointerType: "pen", button: 2, buttons: 2 });
			s.pointer("pointermove", 1, 60, { pointerType: "pen", button: -1, buttons: 2 });
			s.pointer("pointerup", 1, 60, { pointerType: "pen", button: 2, buttons: 0 });
			expect(s.callbacks.lassoStart).toHaveBeenCalledOnce();
			expect(s.callbacks.lassoMove).toHaveBeenCalledOnce();
			expect(s.callbacks.lassoEnd).toHaveBeenCalledOnce();
			expect(s.callbacks.strokeStart).not.toHaveBeenCalled();
			expect(s.host.dispatchEvent(new MouseEvent("contextmenu", {
				bubbles: true, cancelable: true, button: 2, clientX: 60, clientY: 30,
			}))).toBe(false);
			s.pointer("pointerdown", 2, 30, { pointerType: "pen", button: 0, buttons: 1 });
			s.pointer("pointerup", 2, 30, { pointerType: "pen", button: 0, buttons: 0 });
			expect(s.callbacks.strokeStart).toHaveBeenCalledOnce();
		} finally { s.close(); }
	});
	it("ends a barrel lasso when the side button is released before the pen tip", () => {
		const s = surface();
		s.callbacks.getTool = () => "pen";
		try {
			s.pointer("pointerdown", 1, 30, { pointerType: "pen", button: 2, buttons: 3 });
			s.pointer("pointermove", 1, 50, { pointerType: "pen", button: -1, buttons: 3 });
			s.pointer("pointermove", 1, 60, { pointerType: "pen", button: 2, buttons: 1 });
			expect(s.callbacks.lassoEnd).toHaveBeenCalledOnce();
			s.pointer("pointerup", 1, 70, { pointerType: "pen", button: 0, buttons: 0 });
			expect(s.callbacks.lassoEnd).toHaveBeenCalledOnce();
			expect(s.callbacks.strokeStart).not.toHaveBeenCalled();
			s.callbacks.getTool = () => "select";
			s.pointer("pointerdown", 2, 30, { pointerType: "mouse", button: 2, buttons: 2 });
			expect(s.host.dispatchEvent(new MouseEvent("contextmenu", {
				bubbles: true, cancelable: true, button: 2, clientX: 30, clientY: 30,
			}))).toBe(true);
		} finally { s.close(); }
	});

});

describe("compact shared highlight actions", () => {
	it("ignores superseded and dismissed asynchronous ink annotation actions", async () => {
		const requests: Array<(details: { noteLabel: string; note(): void }) => void> = [];
		const first = vi.fn(), current = vi.fn();
		const bar = createInkSelectionBar(document, {
			onColor: vi.fn(), onCopyLink: vi.fn(), onDelete: vi.fn(), onDeselect: vi.fn(),
			annotationActions: () => new Promise<{ noteLabel: string; note(): void }>((resolve) => requests.push(resolve)),
		});
		Object.assign(bar.element, { show: () => { bar.element.style.display = ""; } });
		const rect = { left: 20, top: 100, right: 220, bottom: 150 };
		try {
			bar.show(rect); bar.show(rect);
			requests[1]({ noteLabel: "Note", note: current });
			await vi.waitFor(() => expect(bar.element.querySelector('[aria-label="Note"]')).not.toBeNull());
			requests[0]({ noteLabel: "Old note", note: first });
			await Promise.resolve();
			expect(bar.element.querySelector('[aria-label="Old note"]')).toBeNull();
			bar.element.querySelector<HTMLButtonElement>('[aria-label="Note"]')!.click();
			expect(current).toHaveBeenCalledOnce(); expect(first).not.toHaveBeenCalled();
			bar.show(rect); bar.hide();
			requests[2]({ noteLabel: "Dismissed note", note: first });
			await Promise.resolve();
			expect(bar.element.hidden).toBe(true);
			expect(bar.element.querySelector('[aria-label="Dismissed note"]')).toBeNull();
		} finally { bar.destroy(); }
	});
	it("navigates an HTML drawing link to every explicit saved stroke, without accepting a missing member", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<p><svg data-hpp-ink-id="ink-a"></svg><svg data-hpp-ink-id="ink-b"></svg></p>';
		Object.assign(doc.querySelector("p")!, { scrollIntoView: vi.fn(), animate: vi.fn() });
		const session = new HtmlInkSession({
			enabled: () => true, frame: () => null, zoom: vi.fn(), save: async () => true,
			onToolState: vi.fn(), onHistoryChange: vi.fn(),
		});
		Object.assign(session, { render: vi.fn(), showSelectionBar: vi.fn() });
		session.editor.loadStrokes(["ink-a", "ink-b"].map((id): InkStroke => ({
			id, color: [0, 0, 0], width: 2, lines: [[{ x: 20, y: 20 }, { x: 40, y: 20 }]],
		})));
		const view = Object.create(HtmlPlusPlusView.prototype) as HtmlPlusPlusView;
		Object.defineProperties(view, {
			frameReady: { value: true }, textIndex: { value: {} }, frame: { value: frame },
			htmlInk: { value: session },
			pendingSubpath: { value: buildAnnotationSubpath({ type: "ink", id: "ink-a", strokes: ["ink-a", "ink-b"] }) },
		});
		try {
			view["navigateToPendingSubpath"]();
			expect([...session.editor.selection]).toEqual(["ink-a", "ink-b"]);
			session.editor.clearSelection();
			doc.querySelector('[data-hpp-ink-id="ink-b"]')!.remove();
			view["navigateToPendingSubpath"]();
			expect([...session.editor.selection], "a drawing link must not silently accept only its first remaining member").toEqual([]);
		} finally { frame.remove(); }
	});
	it.each(["html", "pdf"])("selects the same whole drawing on an ordinary %s tap and refines it explicitly", (format) => {
		const html = new HtmlInkSession({
			enabled: () => true, frame: () => null, zoom: vi.fn(), save: async () => true,
			onToolState: vi.fn(), onHistoryChange: vi.fn(),
		});
		const app = new App(), host = document.createElement("div");
		const pdf = new PdfInkSession(app.workspace.getLeaf(), new TFile(), {
			viewer: () => null, enabled: () => true, readStoredInk: async () => [], readDocumentBytes: async () => new Uint8Array(),
			save: async () => null, copyLink: async () => true, onToolState: vi.fn(), onHistoryChange: vi.fn(),
		});
		Object.defineProperty(html, "doc", { value: document });
		Object.defineProperty(pdf, "geometry", { value: () => ({
			pageElement: host, viewport: { width: 300, height: 400, convertToPdfPoint: (x: number, y: number) => [x, y] },
			pageLeft: 0, pageTop: 0, pageWidth: 300, pageHeight: 400,
		}) });
		const session = format === "html" ? html : pdf;
		Object.defineProperty(session, "render", { value: () => {} });
		const strokes: InkStroke[] = [
			{ id: "ink-a", page: 1, color: [0, 0, 0], width: 2, lines: [[{ x: 20, y: 20 }, { x: 40, y: 20 }]] },
			{ id: "ink-b", page: 1, color: [0, 0, 0], width: 2, lines: [[{ x: 44, y: 20 }, { x: 60, y: 20 }]] },
			{ id: "ink-other", page: 1, color: [1, 0, 0], width: 2, lines: [[{ x: 44, y: 20 }, { x: 60, y: 20 }]] },
		];
		session.editor.loadStrokes(strokes);
		const callbacks = format === "html" ? html["pointerCallbacks"]() : pdf["pointerCallbacks"](host);
		callbacks.selectStart({ x: 25, y: 20, page: 1 });
		expect([...session.editor.selection].sort(), "tap must target the whole drawing, not whichever member was contacted").toEqual(["ink-a", "ink-b"]);
		session.editor.endMove();
		Object.defineProperty(session, "strokePicking", { value: true, writable: true });
		callbacks.selectStart({ x: 25, y: 20, page: 1 });
		expect([...session.editor.selection]).toEqual(["ink-b"]);
		callbacks.selectStart({ x: 25, y: 20, page: 1 });
		expect([...session.editor.selection].sort()).toEqual(["ink-a", "ink-b"]);
	});
	it("uses the full annotation toolbar for ink, with notes, backlinks, formats and stroke selection", async () => {
		const note = vi.fn(), linked = vi.fn(), copy = vi.fn(async () => false), pick = vi.fn(), clear = vi.fn();
		const callbacks = {
			onColor: vi.fn(), onCopyLink: copy, onDelete: vi.fn(), onDeselect: clear,
			onSelectStrokes: pick,
			annotationActions: async () => ({
				noteLabel: "Note", note, linkingNotes: [{ path: "Refs.md", label: "Refs.md", open: linked }],
			}),
		};
		const bar = createInkSelectionBar(document, callbacks);
		Object.assign(bar.element, { show: () => { bar.element.style.display = ""; } });
		try {
			bar.show({ left: 20, top: 100, right: 250, bottom: 150 });
			await vi.waitFor(() => expect(bar.element.querySelector('[data-action="linked-note"]')).not.toBeNull());
			expect(bar.element.classList.contains("hpp-saved-highlight-actions"), "ink must use the normal annotation action renderer").toBe(true);
			expect(bar.element.querySelector('[aria-label="Copy link as"]')).not.toBeNull();
			expect(bar.element.querySelectorAll("[data-ink-color]")).toHaveLength(INK_PENS.length);
			bar.element.querySelector<HTMLButtonElement>('[aria-label="Note"]')!.click();
			bar.element.querySelector<HTMLButtonElement>('[data-action="linked-note"]')!.click();
			bar.element.querySelector<HTMLButtonElement>(".hpp-annotation-stroke-count")!.click();
			bar.element.querySelector<HTMLButtonElement>('[data-action="ink-copy-link"]')!.click();
			bar.element.querySelector<HTMLButtonElement>('[data-action="ink-deselect"]')!.click();
			expect(note).toHaveBeenCalledOnce(); expect(linked).toHaveBeenCalledOnce();
			expect(pick).toHaveBeenCalledOnce(); expect(copy).toHaveBeenCalledOnce(); expect(clear).toHaveBeenCalledOnce();
		} finally { bar.destroy(); }
	});
	it("keeps a failed copy open and dismisses only the presentation that copied successfully", async () => {
		const host = document.createElement("div");
		const toolbar = host.createDiv();
		Object.assign(toolbar, { show: () => { toolbar.hidden = false; } });
		document.body.append(host);
		const copy = vi.fn<HighlightActions["copy"]>().mockResolvedValueOnce(false).mockResolvedValue(true);
		const actions: HighlightActions = {
			kind: "textbox", showColors: false, label: (color) => color, recolor: vi.fn(),
			noteLabel: "Add note", note: vi.fn(), copy, copyText: vi.fn(), remove: vi.fn(),
		};
		const render = (dismiss: () => void) => showHighlightToolbar(toolbar, host, new DOMRect(0, 0, 900, 600),
			{ left: 20, top: 100, bottom: 120 }, { linkTemplate: "{link}" }, actions, vi.fn(), dismiss);
		const clickCopy = () => toolbar.querySelector<HTMLButtonElement>('[aria-label="Copy text box link"]')!.click();
		const dismiss = vi.fn(() => { toolbar.hidden = true; });
		try {
			render(dismiss); clickCopy();
			await Promise.resolve();
			expect(toolbar.hidden).toBe(false);
			clickCopy(); render(() => { toolbar.hidden = true; });
			await Promise.resolve();
			expect(toolbar.hidden).toBe(false);
			clickCopy();
			await Promise.resolve();
			expect(toolbar.hidden).toBe(true);
		} finally { host.remove(); }
	});
	it("shows a direct linking-note action only when a backlink exists", () => {
		const host = document.createElement("div");
		const toolbar = document.createElement("div");
		Object.assign(toolbar, { show: () => { toolbar.style.display = ""; } });
		host.append(toolbar); document.body.append(host);
		const open = vi.fn();
		const actions: HighlightActions = {
			color: "pink", label: (color) => color, recolor: vi.fn(),
			noteLabel: "Add note", note: vi.fn(), copy: vi.fn(), copyText: vi.fn(), remove: vi.fn(),
		};
		const show = vi.fn();
		const render = () => showHighlightToolbar(toolbar, host, new DOMRect(0, 0, 900, 600),
			{ left: 20, top: 100, bottom: 120 }, { linkTemplate: "{link}" }, actions, show, vi.fn());
		try {
			render();
			expect(toolbar.textContent).toContain("Copy link");
			expect(toolbar.textContent).not.toContain("Copy highlight link");
			expect(toolbar.querySelector('[data-action="linked-note"]')).toBeNull();
			actions.linkingNotes = [{ path: "Links.md", label: "Open linking note", open }];
			render();
			const button = toolbar.querySelector<HTMLButtonElement>('[data-action="linked-note"]');
			expect(button, "a saved backlink must be reachable directly from the touch toolbar").not.toBeNull();
			button!.click();
			expect(open).toHaveBeenCalledOnce();
			expect(show).not.toHaveBeenCalled();
			actions.linkingNotes.push({ path: "Links.md", label: "Same note, another occurrence", open: vi.fn() });
			render();
			toolbar.querySelector<HTMLButtonElement>('[data-action="linked-note"]')!.click();
			expect(open).toHaveBeenCalledTimes(2);
			expect(show).not.toHaveBeenCalled();
			actions.linkingNotes.push({ path: "Other.md", label: "Another linking note", open: vi.fn() });
			render();
			toolbar.querySelector<HTMLButtonElement>('[data-action="linked-note"]')!.click();
			expect(show).toHaveBeenCalledOnce();
			expect(toolbar.querySelector('[data-action="linked-note"]')?.getAttribute("aria-haspopup")).toBe("menu");
		} finally { host.remove(); }
	});
});
