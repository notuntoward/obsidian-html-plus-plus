import { describe, expect, it, vi } from "vitest";
import { App, TFile, type HoverParent, type HoverPopover, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { buildAnnotationSubpath } from "commons/links";
import { MockMenu, MockNotice } from "commons/testing/obsidian-mock";
import { createTextQuoteSelector } from "commons/text-anchor";
import * as workspace from "commons/workspace";
import { annotationHistoryShortcut, forwardIframeKeydown, HtmlPlusPlusView } from "../../src/view/html-view";
import { createDocumentTextIndex } from "../../src/view/document-text";
import { resolveSubpathRange, targetHighlightColor } from "../../src/view/navigation";
import { installObsidianDomExtensions } from "./test-dom";

describe("HTML++ quote navigation", () => {
	it("opens snapshot web links in the containing pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const open = vi.fn();
		Object.defineProperty(popout, "defaultView", { value: { open } });
		Object.defineProperty(popout, "activeElement", { value: popout.body });
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", popout.defaultView);
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const win = doc.defaultView!;
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view.contentEl = popout.createElement("div");
		const link = doc.createElement("a");
		link.href = "https://example.test/guide";
		doc.body.append(link);
		try {
			view["bindFrameEvents"](doc, win);
			const click = new win.MouseEvent("click", { bubbles: true, cancelable: true });
			expect(link.dispatchEvent(click)).toBe(false);
			expect(open).toHaveBeenCalledWith("https://example.test/guide", "_blank", "noopener,noreferrer");
		} finally {
			view["clearFrameListeners"]();
			vi.unstubAllGlobals();
			frame.remove();
		}
	});

	it("prepares and removes Obsidian focus helpers in a snapshot inside a pop-out", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const frameDoc = frame.contentDocument!;
		const frameWindow = frameDoc.defaultView!;
		const hostNode = Object.create(null) as object;
		const hostElement = Object.create(null) as object;
		Object.defineProperties(hostNode, {
			doc: { get(this: Node) { return this.ownerDocument; } },
			win: { get(this: Node) { return this.doc.defaultView; } },
			constructorWin: { value: window },
			instanceOf: { value(this: Node, type: typeof HTMLElement) { return this.win === frameWindow && type === HTMLElement; } },
		});
		Object.defineProperty(hostElement, "hasClass", {
			value(this: Element, cls: string) { return this.classList.contains(cls); },
		});
		Object.defineProperty(popout, "defaultView", {
			value: { Node: { prototype: hostNode }, Element: { prototype: hostElement } },
		});
		Object.defineProperty(popout, "activeElement", { value: popout.body });
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", popout.defaultView);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.containerEl = popout.createElement("div");
		try {
			view["installFrameDomHelpers"](frameDoc);
			frameDoc.body.classList.add("cm-content");
			expect(frameDoc.body.instanceOf(HTMLElement)).toBe(true);
			expect(frameDoc.body.hasClass("cm-content")).toBe(true);
			expect(frameDoc.createTextNode("selection").win).toBe(frameWindow);
			view["clearFrameListeners"]();
			expect("instanceOf" in frameWindow.Node.prototype).toBe(false);
			expect("hasClass" in frameWindow.Element.prototype).toBe(false);
		} finally {
			vi.unstubAllGlobals();
			frame.remove();
		}
	});

	it("forwards iframe keydown modifiers into a second containing document", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popout, "defaultView", { value: { KeyboardEvent } });
		let forwarded: KeyboardEvent | undefined;
		popout.body.addEventListener("keydown", (event) => {
			forwarded = event as KeyboardEvent;
		});
		const frame = document.implementation.createHTMLDocument("snapshot");
		const event = new KeyboardEvent("keydown", {
			key: "9",
			code: "Digit9",
			ctrlKey: true,
			altKey: true,
			bubbles: true,
		});
		frame.body.dispatchEvent(event);

		expect(forwardIframeKeydown(popout, event)).toBe(true);
		expect(forwarded?.key).toBe("9");
		expect(forwarded?.ctrlKey).toBe(true);
		expect(forwarded?.altKey).toBe(true);
	});

	it.each(["ctrlKey", "metaKey"] as const)("preserves native %s+C copying in a pop-out", (modifier) => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popout, "defaultView", { value: { KeyboardEvent } });
		Object.defineProperty(popout, "activeElement", { value: popout.body });
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", popout.defaultView);
		try {
			const forwarded = vi.fn((event: Event) => event.preventDefault());
			popout.body.addEventListener("keydown", forwarded);
			const frame = document.implementation.createHTMLDocument("snapshot");
			const event = new KeyboardEvent("keydown", {
				key: "c", [modifier]: true, bubbles: true, cancelable: true,
			});
			frame.body.dispatchEvent(event);

			expect(forwardIframeKeydown(popout, event)).toBe(false);
			expect(forwarded).not.toHaveBeenCalled();
			expect(event.defaultPrevented).toBe(false);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("still forwards modified copy-key shortcuts", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popout, "defaultView", { value: { KeyboardEvent } });
		const forwarded = vi.fn();
		popout.body.addEventListener("keydown", forwarded);
		const frame = document.implementation.createHTMLDocument("snapshot");
		const event = new KeyboardEvent("keydown", {
			key: "C", ctrlKey: true, shiftKey: true, bubbles: true,
		});
		frame.body.dispatchEvent(event);

		expect(forwardIframeKeydown(popout, event)).toBe(true);
		expect(forwarded).toHaveBeenCalledOnce();
	});

	it("does not forward keydown events from iframe editing controls", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popout, "defaultView", { value: { KeyboardEvent } });
		const frame = document.implementation.createHTMLDocument("snapshot");
		const textarea = frame.createElement("textarea");
		frame.body.append(textarea);
		const event = new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true });
		textarea.dispatchEvent(event);

		expect(forwardIframeKeydown(popout, event)).toBe(false);
	});

	it("reads the source URL from SingleFile metadata after a doctype", () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{url}}", linkTemplatePreset: "custom" },
		});
		view.file = Object.assign(new TFile(), { path: "page.html", basename: "page" });
		view["sourceHtml"] = '<!doctype html><!--\n Page saved with SingleFile \n url: https://example.test/source \n saved date: Mon Dec 01 2026\n--><html><head></head><body>Page</body></html>';

		expect(view["renderAnnotationLink"]("#hl=7", "phrase", "blue", "7")).toBe("https://example.test/source");
	});

	it("copies ordinary links without requiring well-formed SingleFile metadata", () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}", linkTemplatePreset: "custom" },
		});
		view.file = Object.assign(new TFile(), { path: "page.html", basename: "page" });
		view["sourceHtml"] = "<!-- Page saved with SingleFile --><html><body>Page</body></html>";

		expect(view["renderAnnotationLink"]("#hl=7", "phrase", "blue", "7")).toBe("[[page.html#hl=7]]");
	});

	it.each([
		["Control+z", "undo"],
		["Meta+z", "undo"],
		["Control+Shift+z", "redo"],
		["Meta+Shift+z", "redo"],
		["Control+y", "redo"],
	] as const)("maps %s to annotation history without overriding note input undo", (key, action) => {
		const event = new KeyboardEvent("keydown", {
			key: key.endsWith("y") ? "y" : "z",
			ctrlKey: key.startsWith("Control"),
			metaKey: key.startsWith("Meta"),
			shiftKey: key.includes("Shift"),
		});
		expect(annotationHistoryShortcut(event)).toBe(action);

		const textarea = document.createElement("textarea");
		let inputAction: string | undefined;
		textarea.addEventListener("keydown", (inputEvent) => {
			inputAction = annotationHistoryShortcut(inputEvent as KeyboardEvent);
		});
		textarea.dispatchEvent(event);
		expect(inputAction).toBeUndefined();
	});

	it("preserves native undo in a note textarea retargeted through shadow DOM", () => {
		const note = document.createElement("single-file-note");
		const textarea = note.attachShadow({ mode: "open" }).appendChild(document.createElement("textarea"));
		document.body.append(note);
		let action: string | undefined;
		document.addEventListener("keydown", (event) => {
			action = annotationHistoryShortcut(event as KeyboardEvent);
		}, { once: true });
		const event = new KeyboardEvent("keydown", {
			key: "z", ctrlKey: true, bubbles: true, composed: true,
		});

		textarea.dispatchEvent(event);

		expect(event.target).toBe(note);
		expect(action).toBeUndefined();
		note.remove();
	});

	it("handles toolbar undo and redo in a second document without taking over text inputs", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const toolbarButton = popout.createElement("button");
		const note = popout.createElement("single-file-note");
		const textarea = note.attachShadow({ mode: "open" }).appendChild(popout.createElement("textarea"));
		popout.body.append(toolbarButton, note);
		Object.defineProperty(popout, "activeElement", { value: toolbarButton });
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", popout.defaultView);
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const undo = vi.spyOn(view, "undoLastAnnotationWrite").mockResolvedValue();
		const redo = vi.spyOn(view, "redoLastAnnotationWrite").mockResolvedValue();
		popout.addEventListener("keydown", (event) => view.handleAnnotationHistoryKeydown(event), true);
		for (const [key, shiftKey] of [["z", false], ["z", true], ["y", false]] as const) {
			const event = new KeyboardEvent("keydown", {
				key, shiftKey, ctrlKey: true, bubbles: true, cancelable: true, composed: true,
			});
			toolbarButton.dispatchEvent(event);
			expect(event.defaultPrevented).toBe(true);
			const inputEvent = new KeyboardEvent("keydown", {
				key, shiftKey, ctrlKey: true, bubbles: true, cancelable: true, composed: true,
			});
			textarea.dispatchEvent(inputEvent);
			expect(inputEvent.defaultPrevented).toBe(false);
		}
		expect(undo).toHaveBeenCalledOnce();
		expect(redo).toHaveBeenCalledTimes(2);
	});

	it("resolves the flash accent from the host's pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const host = popout.createElement("div");
		const getComputedStyle = vi.fn(() => ({
			getPropertyValue: () => "#c478f0",
		}));
		Object.defineProperty(popout, "defaultView", {
			value: { getComputedStyle, CSS: { supports: () => true } },
		});

		expect(targetHighlightColor(host)).toBe("#c478f0");
		expect(getComputedStyle).toHaveBeenCalledWith(host);
	});

	it("resolves and returns a DOM range for a quote link", () => {
		const root = document.createElement("div");
		root.innerHTML = "intro <b>target phrase</b> ending";
		const index = createDocumentTextIndex(root);
		const text = index.text;
		const start = text.indexOf("target");
		const selector = createTextQuoteSelector(text, start, start + "target phrase".length);
		const subpath = buildAnnotationSubpath({ type: "quote", quote: selector, color: "blue" });

		expect(resolveSubpathRange(index, subpath)?.range.toString()).toBe("target phrase");
	});

	it.each(["00abc123", "1"])("resolves every fragment for highlight id %s", (id) => {
		const root = document.createElement("div");
		root.innerHTML =
			`<p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="${id}">one</span></p>` +
			`<p><b><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="${id}">two</span></b></p>`;
		const index = createDocumentTextIndex(root);

		const resolved = resolveSubpathRange(index, `#hl=${id}`, root);

		expect(resolved?.range.toString()).toBe("onetwo");
		expect(resolved?.color).toBe("blue");
	});

	it("uses a recolored highlight's saved color over the stale color in an older link", () => {
		const root = document.createElement("div");
		root.innerHTML = '<span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="8">recolored</span>';
		expect(resolveSubpathRange(createDocumentTextIndex(root), "#hl=8&color=yellow", root)?.color).toBe("pink");
	});

	it("ignores stale highlight ids without SingleFile's native highlight class", () => {
		const root = document.createElement("div");
		root.innerHTML = '<span data-singlefile-highlight-id="1">removed</span>';
		expect(resolveSubpathRange(createDocumentTextIndex(root), "#hl=1", root)).toBeNull();
	});

	it("excludes stale fragments when resolving a surviving native highlight", () => {
		const root = document.createElement("div");
		root.innerHTML = '<span data-singlefile-highlight-id="1">removed</span><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">kept</span>';
		expect(resolveSubpathRange(createDocumentTextIndex(root), "#hl=1", root)?.range.toString()).toBe("kept");
	});

	it("resolves note links to the note itself in parsed and live snapshots", () => {
		const cite = (id: string) => `https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="${id}"])`;
		const note = (id: string, text: string, citeId = id) =>
			`<single-file-note data-note-id="${id}"><template shadowrootmode="open"><div class="note note-green"><blockquote cite='${cite(citeId)}'><textarea>${text}</textarea></blockquote></div></template></single-file-note>`;
		const parsed = new DOMParser().parseFromString(
			`<body><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1" data-single-file-note-refs="2">anchor</span></p>${note("2", "attached note")}${note("3", "standalone note")}${note("4", "a")}${note("4", "b")}${note("5", "wrong cite", "6")}</body>`,
			"text/html",
		);
		const body = parsed.body;
		const index = createDocumentTextIndex(body);

		expect(resolveSubpathRange(index, "#note=2", body)?.note?.text).toBe("attached note");
		expect(resolveSubpathRange(index, "#note=2", body)?.color).toBe("green");
		expect(resolveSubpathRange(index, "#note=3", body)?.note?.host.dataset.noteId).toBe("3");
		expect(resolveSubpathRange(index, "#hl=1", body)?.range.toString()).toBe("anchor");
		for (const missing of ["#note=4", "#note=5", "#note=9"]) expect(resolveSubpathRange(index, missing, body)).toBeNull();

		const live = document.createElement("div");
		const host = live.appendChild(document.createElement("single-file-note"));
		host.dataset.noteId = "7";
		const shadow = host.attachShadow({ mode: "open" });
		shadow.innerHTML = `<div class="note note-pink"><blockquote cite='${cite("7")}'><textarea></textarea></blockquote></div>`;
		shadow.querySelector("textarea")!.value = "edited text";
		const resolved = resolveSubpathRange(createDocumentTextIndex(live), "#note=7", live);
		expect(resolved?.note?.text).toBe("edited text");
		expect(resolved?.note?.panel).toBe(shadow.querySelector(".note"));
	});

	it("keeps ordinary heading links and unresolved quotes out of annotation navigation", () => {
		const root = document.createElement("div");
		root.textContent = "ordinary text";
		const index = createDocumentTextIndex(root);

		expect(resolveSubpathRange(index, "#heading")).toBeNull();
		expect(resolveSubpathRange(index, "#q=missing&p=&s=")).toBeNull();
	});

	it("saves a native highlight for a color choice and reports a missing selection", async () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const save = vi.fn(view["addNativeSelectionHighlight"]).mockImplementation(async () => {});
		view["addNativeSelectionHighlight"] = save;
		MockNotice.notices.length = 0;
		await view.highlightSelection("pink");
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
			.toContain("Select text in the HTML snapshot first.");
		expect(save).not.toHaveBeenCalled();
		view["selectedRange"] = document.createRange();
		view["selectedQuote"] = { exact: "phrase", prefix: "", suffix: "" };
		await view.highlightSelection("blue");
		expect(save).toHaveBeenCalledWith("blue");
	});

	it("shows the color picker for a valid snapshot selection", () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const text = doc.createTextNode("selected phrase");
		doc.body.append(text);
		const range = doc.createRange();
		range.selectNodeContents(text);
		const selection = frame.contentWindow!.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		const picker = document.createElement("div");
		picker.hide = vi.fn();
		picker.show = vi.fn();
		view.contentEl = document.createElement("div");
		view["textIndex"] = createDocumentTextIndex(doc.body);
		Reflect.set(view, "frame", frame);
		Reflect.set(view, "selectionToolbar", picker);

		try {
			view["updateSelectionToolbar"](doc, frame.contentWindow!);
			expect(picker.show).toHaveBeenCalledOnce();
		} finally {
			view["clearFrameListeners"]();
			selection.removeAllRanges();
			frame.remove();
		}
	});

	it("applies the active color after a drag selection in highlight mode", async () => {
		vi.useFakeTimers();
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const root = document.createElement("p");
		root.textContent = "drag selection";
		document.body.append(root);
		const range = document.createRange();
		range.selectNodeContents(root.firstChild!);
		const selection = window.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		view["textIndex"] = createDocumentTextIndex(document.body);
		view.annotationActions.highlighter();
		view.annotationActions.selectColor("pink");
		const workspace = view.app.workspace;
		const activeViewDescriptor = Object.getOwnPropertyDescriptor(workspace, "getActiveViewOfType");
		Object.defineProperty(workspace, "getActiveViewOfType", {
			configurable: true,
			value: () => view,
		});
		const highlight = vi.spyOn(view, "highlightSelection").mockResolvedValue();

		try {
			view["bindFrameEvents"](document, window);
			const pointer = (type: string, x: number): void => {
				document.body.dispatchEvent(new MouseEvent(type, {
					bubbles: true, button: 0, buttons: 1, clientX: x, clientY: 0,
				}));
			};
			pointer("pointerdown", 0);
			document.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
			await vi.runOnlyPendingTimersAsync();
			expect(highlight).not.toHaveBeenCalled();

			pointer("pointerdown", 0);
			pointer("pointermove", 10);
			document.dispatchEvent(new MouseEvent("mouseup", { button: 0 }));
			await vi.runOnlyPendingTimersAsync();
			expect(highlight).toHaveBeenCalledWith("pink");
		} finally {
			view["clearFrameListeners"]();
			if (activeViewDescriptor) {
				Object.defineProperty(workspace, "getActiveViewOfType", activeViewDescriptor);
			} else {
				Reflect.deleteProperty(workspace, "getActiveViewOfType");
			}
			selection.removeAllRanges();
			root.remove();
			vi.useRealTimers();
		}
	});

	it("navigates active saved marks in document order and wraps without visiting orphans", () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const root = document.createElement("div");
		root.textContent = "first second third";
		view["textIndex"] = createDocumentTextIndex(root);
		view["frameReady"] = true;
		view["selectorRecords"] = [
			{ kind: "note", id: "2", status: "active", positionHint: 13, selector: { exact: "third", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "3", status: "orphan", positionHint: 6, selector: { exact: "second", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "1", status: "active", positionHint: 0, selector: { exact: "first", prefix: "", suffix: "" } },
		];
		const flash = vi.fn(view["scrollAndFlash"]).mockImplementation(() => {});
		view["scrollAndFlash"] = flash;
		view.navigateAnnotation("next");
		view.navigateAnnotation("next");
		view.navigateAnnotation("next");
		view.navigateAnnotation("previous");
		expect(flash.mock.calls.map(([range]) => range.toString()))
			.toEqual(["first", "third", "first", "third"]);
	});

	it.each([
		["destination", "[[page.html#hl=7&color=blue]]"],
		["quote", '> "phrase"\n> [[page.html#hl=7&color=blue]]'],
		["callout", "> [!HTML|blue] [[page.html#hl=7&color=blue|phrase]]"],
	] as const)("renders the %s link preset", (preset, expected) => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "custom", linkTemplatePreset: preset } },
		);
		view.file = new TFile();
		view.file.path = "page.html";
		view.file.basename = "page";

		expect(view["renderAnnotationLink"]("#hl=7&color=blue", "phrase", "blue", "7")).toBe(expected);
	});

	it.each([
		["#hl=999999", "highlight"],
		["#q=missing&p=&s=", "quote"],
	])("reports the missing %s target accurately", (subpath, kind) => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const root = document.createElement("div");
		root.textContent = "ordinary text";
		view["frameReady"] = true;
		view["textIndex"] = createDocumentTextIndex(root);
		view["pendingSubpath"] = subpath;
		MockNotice.notices.length = 0;

		view["navigateToPendingSubpath"]();

		expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
			.toEqual([`HTML++ could not find the linked ${kind} in this snapshot.`]);
	});

	it("records quote subpath changes in view history and restores ephemeral state", async () => {
		const app = new App();
		const view = new HtmlPlusPlusView(
			{ app } as unknown as WorkspaceLeaf,
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const result: ViewStateResult = { history: false };
		const subpath = "#q=phrase&p=before%20&s=%20after";

		await view.setState({ file: "page.html", subpath }, result);

		expect(result.history).toBe(true);
		expect(view.getEphemeralState().subpath).toBe(subpath);
	});

	it("schedules and cancels selection updates in the containing pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const setTimeout = vi.fn(() => 42);
		const clearTimeout = vi.fn();
		Object.defineProperty(popout, "defaultView", { value: { setTimeout, clearTimeout } });
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.contentEl = popout.createElement("div");
		const frameDoc = document.implementation.createHTMLDocument("snapshot");

		view["bindFrameEvents"](frameDoc, window);
		frameDoc.dispatchEvent(new Event("mouseup"));
		expect(setTimeout).toHaveBeenCalledOnce();
		view["clearFrameListeners"]();
		expect(clearTimeout).toHaveBeenCalledWith(42);
	});

	it("activates the clicked snapshot leaf in a pop-out and removes its listener on cleanup", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const frameDoc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(popout, "defaultView", { value: window });
		Object.defineProperty(popout, "activeElement", { value: popout.body });
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", window);
		const leaf = new App().workspace.getLeaf("tab");
		const view = new HtmlPlusPlusView(leaf, { settings: { linkTemplate: "{{link}}" } });
		const app = view.app;
		view.contentEl = popout.createElement("div");
		Object.defineProperty(app.workspace, "getActiveViewOfType", {
			configurable: true,
			value: vi.fn().mockReturnValueOnce(null).mockReturnValue(view),
		});
		const focus = vi.spyOn(workspace, "focusLeafAndWindow").mockImplementation(() => {});
		try {
			view["bindFrameEvents"](frameDoc, window);
			frameDoc.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			expect(focus).toHaveBeenCalledOnce();
			expect(focus).toHaveBeenCalledWith(app, leaf);
			frameDoc.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			expect(focus).toHaveBeenCalledOnce();
			view["clearFrameListeners"]();
			frameDoc.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
			expect(focus).toHaveBeenCalledOnce();
		} finally {
			focus.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it("starts a pop-out flash after scrolling settles and cancels pending flashes on close", () => {
		vi.useFakeTimers();
		try {
			const popout = document.implementation.createHTMLDocument("pop-out");
			Object.defineProperty(popout, "defaultView", { value: window });
			const frameDoc = document.implementation.createHTMLDocument("snapshot");
			const target = frameDoc.createElement("p");
			target.textContent = "target";
			target.scrollIntoView = vi.fn();
			frameDoc.body.append(target);
			const frame = document.createElement("iframe");
			Object.defineProperty(frame, "contentDocument", { value: frameDoc });
			const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
				settings: { linkTemplate: "{{link}}" },
			});
			view.contentEl = popout.createElement("div");
			view["frame"] = frame;
			view["installFrameStyles"] = vi.fn();
			const setHighlight = vi.fn(() => true);
			view["setHighlight"] = setHighlight;
			const range = frameDoc.createRange();
			range.selectNodeContents(target);

			view["scrollAndFlash"](range, "blue");
			expect(setHighlight).not.toHaveBeenCalledWith("hpp-flash-blue", [range], 1);
			vi.advanceTimersByTime(100);
			expect(setHighlight).toHaveBeenCalledWith("hpp-flash-blue", [range], 1);

			view["scrollAndFlash"](range, "blue");
			setHighlight.mockClear();
			view["clearFrameListeners"]();
			vi.advanceTimersByTime(1000);
			expect(setHighlight).not.toHaveBeenCalled();
		} finally {
			vi.useRealTimers();
		}
	});

	it("tracks the Markdown sources of resolved backlink highlights", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const snapshot = new TFile();
		snapshot.path = "page.html";
		const note = new TFile();
		note.path = "notes/source.md";
		note.extension = "md";
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<span class="single-file-highlight" data-singlefile-highlight-id="1">highlight</span>';
		view.file = snapshot;
		view["frame"] = frame;
		view["frameReady"] = true;
		view["textIndex"] = createDocumentTextIndex(doc.body);
		Object.defineProperty(view, "setHighlight", { value: vi.fn() });
		const paintLinkedMarks = vi.fn();
		Object.defineProperty(view, "paintLinkedMarks", { value: paintLinkedMarks });
		Object.defineProperty(view.app, "vault", {
			value: { getAbstractFileByPath: (path: string) => path === note.path ? note : null },
		});
		Object.defineProperty(view.app, "metadataCache", {
			value: {
				resolvedLinks: { [note.path]: { [snapshot.path]: 1 } },
				getFileCache: () => ({ links: [{
					link: "page.html#hl=1",
					original: "[[page.html#hl=1|Open highlight]]",
					displayText: "Open highlight",
					position: { start: { line: 4, col: 0, offset: 12 }, end: { line: 4, col: 33, offset: 45 } },
				}] }),
				getFirstLinkpathDest: () => snapshot,
			},
		});

		view["refreshBacklinks"]();

		expect(paintLinkedMarks).toHaveBeenCalledOnce();
		expect(view["hoverHighlights"]).toEqual([
			expect.objectContaining({
				sourcePath: note.path,
				subpath: "#hl=1",
				reference: expect.objectContaining({ displayText: "Open highlight", position: expect.objectContaining({ start: expect.objectContaining({ line: 4 }) }) }),
			}),
		]);
		frame.remove();
	});

	it("lists active and orphan selectors in a pop-out and only jumps to resolved text", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const popout = document.implementation.createHTMLDocument("pop-out");
		view.contentEl = popout.createElement("div");
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">active</span> candidate repeat repeat';
		const note = doc.createElement("single-file-note");
		note.dataset.noteId = "9";
		note.attachShadow({ mode: "open" }).innerHTML = '<div class="note note-green"><textarea>My note</textarea></div>';
		doc.body.append(note);
		const render = vi.fn();
		view["sidebar"] = { element: popout.createElement("aside"), render };
		view["frame"] = frame;
		view["textIndex"] = createDocumentTextIndex(doc.body);
		view.file = new TFile();
		view.file.path = "page.html";
		view.file.basename = "page";
		view["selectorRecords"] = [
			{ kind: "highlight", id: "1", status: "active", positionHint: 0, selector: { exact: "active", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "2", status: "orphan", positionHint: 7, lastResolvedPosition: 7, selector: { exact: "candidate", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "3", status: "orphan", positionHint: 0, selector: { exact: "missing", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "4", status: "orphan", positionHint: 24, lastResolvedPosition: 24, selector: { exact: "repeat", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "5", status: "orphan", positionHint: 7, lastResolvedPosition: 7, selector: { exact: "candidaXe", prefix: "", suffix: "" } },
			{ kind: "note", id: "9", status: "active", positionHint: 7, selector: { exact: "candidate", prefix: "", suffix: "" } },
			{ kind: "highlight", id: "invalid-id", status: "active", positionHint: 0, selector: { exact: "active", prefix: "", suffix: "" } },
		];
		const jump = vi.fn();
		view["scrollAndFlash"] = jump;

		view["refreshAnnotationSidebar"]();

		const [items] = render.mock.calls[0];
		expect(items[0]).toMatchObject({ label: "active", color: "blue", orphan: false });
		expect(items[0].dragLink()).toBe("[[page.html#hl=1]]");
		items[0].jump();
		expect(jump.mock.calls[0][0].toString()).toBe("active");
		expect(items[1]).toMatchObject({ label: "candidate", orphan: true });
		items[1].jump();
		expect(jump.mock.calls[1][0].toString()).toBe("candidate");
		expect(items[1].dragLink()).toContain("#q=candidate");
		expect(items[2].jump).toBeUndefined();
		expect(items[2].dragLink).toBeUndefined();
		items[3].jump();
		expect(jump.mock.calls[2][0].startOffset).toBe(18);
		expect(items[3].dragLink).toBeUndefined();
		items[4].jump();
		expect(jump.mock.calls[3][0].toString()).toBe("candidate");
		expect(items[4].dragLink).toBeUndefined();
		expect(items[5]).toMatchObject({ label: "My note", detail: "Note 9", color: "green" });
		expect(items[6].detail).toContain("link unavailable");
		expect(items[6].dragLink).toBeUndefined();
		expect(doc.querySelectorAll(".single-file-highlight")).toHaveLength(1);
		frame.remove();
	});

	it("opens a double-clicked backlink and offers a choice for overlapping sources in a pop-out", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const doc = document.implementation.createHTMLDocument("pop-out snapshot");
		const text = doc.createTextNode("linked text");
		doc.body.append(text);
		const range = doc.createRange();
		range.selectNodeContents(text);
		Object.defineProperty(range, "getClientRects", { value: () => [{ left: 0, right: 10, top: 0, bottom: 10 }] });
		const reference = {
			link: "page.html#hl=1", original: "[[page.html#hl=1]]",
			position: { start: { line: 4, col: 0, offset: 0 }, end: { line: 4, col: 18, offset: 18 } },
		};
		const first = { range, color: "blue" as const, subpath: "#hl=1", sourcePath: "first.md", reference, occurrence: 0, matchCount: 1 };
		const second = { ...first, sourcePath: "second.md" };
		const open = vi.fn();
		view["openBacklink"] = open;
		const toolbar = doc.createElement("div");
		toolbar.hide = vi.fn();
		view["annotationToolbar"] = toolbar;
		const cancelSelection = vi.fn();
		view["cancelSelectionTimer"] = cancelSelection;
		view["updateSelectionToolbar"] = vi.fn();
		view["hoverHighlights"] = [first];
		view["toolbarState"].annotationsVisible = true;
		view["bindFrameEvents"](doc, window);
		const click = () => doc.dispatchEvent(new MouseEvent("dblclick", { clientX: 5, clientY: 5, cancelable: true }));

		expect(click()).toBe(false);
		expect(toolbar.hide).toHaveBeenCalledTimes(1);
		expect(cancelSelection).toHaveBeenCalledOnce();
		expect(view["updateSelectionToolbar"]).toHaveBeenCalledWith(doc, window);
		expect(open).toHaveBeenCalledWith(first);
		view["hoverHighlights"] = [first, second];
		MockMenu.last = null;
		click();
		expect(toolbar.hide).toHaveBeenCalledTimes(2);
		const items = MockMenu.last?.items as Array<{ title: string; click: () => void }> | undefined;
		expect(items?.map((item) => item.title)).toEqual(["first.md (line 5)", "second.md (line 5)"]);
		items?.[1].click();
		expect(open).toHaveBeenLastCalledWith(second);
		const note = doc.createElement("single-file-note");
		doc.body.append(note);
		open.mockClear();
		MockMenu.last = null;
		note.dispatchEvent(new MouseEvent("dblclick", { clientX: 5, clientY: 5, bubbles: true }));
		expect(open).not.toHaveBeenCalled();
		expect(MockMenu.last).toBeNull();
		view["clearFrameListeners"]();
		open.mockClear();
		click();
		expect(open).not.toHaveBeenCalled();
	});

	it("opens a double-clicked backlink while highlight mode is armed", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const doc = document.implementation.createHTMLDocument("snapshot");
		const text = doc.createTextNode("linked text");
		doc.body.append(text);
		const range = doc.createRange();
		range.selectNodeContents(text);
		Object.defineProperty(range, "getClientRects", { value: () => [{ left: 0, right: 10, top: 0, bottom: 10 }] });
		const reference = {
			link: "page.html#hl=1", original: "[[page.html#hl=1]]",
			position: { start: { line: 4, col: 0, offset: 0 }, end: { line: 4, col: 18, offset: 18 } },
		};
		const linked = { range, color: "blue" as const, subpath: "#hl=1", sourcePath: "first.md", reference, occurrence: 0, matchCount: 1 };
		const open = vi.fn();
		view["openBacklink"] = open;
		view["updateSelectionToolbar"] = vi.fn();
		view["hoverHighlights"] = [linked];
		view["toolbarState"].highlightMode = true;
		view["toolbarState"].annotationsVisible = true;
		view["bindFrameEvents"](doc, window);

		doc.dispatchEvent(new MouseEvent("dblclick", { clientX: 5, clientY: 5, cancelable: true }));
		expect(open).toHaveBeenCalledWith(linked);
		open.mockClear();
		doc.dispatchEvent(new MouseEvent("dblclick", { clientX: 50, clientY: 50, cancelable: true }));
		expect(open).not.toHaveBeenCalled();
		view["clearFrameListeners"]();
	});

	it("does not open a linked note when annotations are hidden", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const doc = document.implementation.createHTMLDocument("snapshot");
		const text = doc.createTextNode("linked text");
		doc.body.append(text);
		const range = doc.createRange();
		range.selectNodeContents(text);
		Object.defineProperty(range, "getClientRects", { value: () => [{ left: 0, right: 10, top: 0, bottom: 10 }] });
		const linked = {
			range, color: "blue" as const, subpath: "#hl=1", sourcePath: "first.md",
			reference: {
				link: "page.html#hl=1",
				original: "[[page.html#hl=1]]",
				displayText: "",
				position: {
					start: { line: 4, col: 0, offset: 0 },
					end: { line: 4, col: 18, offset: 18 },
				},
			},
			occurrence: 0, matchCount: 1,
		};
		const open = vi.fn();
		view["openBacklink"] = open;
		view["hoverHighlights"] = [linked];
		view["toolbarState"].annotationsVisible = false;
		view["bindFrameEvents"](doc, window);

		doc.dispatchEvent(new MouseEvent("dblclick", { clientX: 5, clientY: 5, cancelable: true }));

		expect(open).not.toHaveBeenCalled();
		view["clearFrameListeners"]();
	});

	it("opens actions instead of creating a duplicate on a saved highlight double-click", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const doc = document.implementation.createHTMLDocument("snapshot");
		const highlight = doc.createElement("span");
		highlight.className = "single-file-highlight";
		highlight.dataset.singlefileHighlightId = "7";
		highlight.textContent = "already highlighted";
		doc.body.append(highlight);
		const openActions = vi.fn();
		const updateSelection = vi.fn();
		view["openHighlightActions"] = openActions;
		view["updateSelectionToolbar"] = updateSelection;
		view["toolbarState"].highlightMode = true;
		view["bindFrameEvents"](doc, window);

		highlight.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));

		expect(openActions).toHaveBeenCalledWith(highlight, "7");
		expect(updateSelection).not.toHaveBeenCalled();
		view["clearFrameListeners"]();
	});

	it("previews the linking note when hovering a backlink highlight", () => {
		const app = new App();
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const frameDoc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(frameDoc, "defaultView", { value: window });
		const target = frameDoc.createElement("span");
		target.textContent = "highlight";
		frameDoc.body.append(target);
		const range = frameDoc.createRange();
		range.selectNodeContents(target);
		Object.defineProperty(range, "getClientRects", {
			value: () => [{ left: 0, right: 10, top: 0, bottom: 10 }],
		});
		const event = new MouseEvent("pointermove", { clientX: 5, clientY: 5, ctrlKey: true }) as PointerEvent;
		Object.defineProperty(event, "target", { value: target });
		const file = new TFile();
		file.path = "page.html";
		const source = new TFile();
		source.path = "notes/source.md";
		Object.defineProperty(view.app, "vault", {
			value: { getAbstractFileByPath: () => source },
		});
		view.file = file;
		view["hoverHighlights"] = [{
			range, color: "blue", subpath: "#hl=1", sourcePath: "notes/source.md",
			reference: {
				link: "page.html#hl=1",
				original: "[[page.html#hl=1|Open highlight]]",
				displayText: "Open highlight",
				position: { start: { line: 4, col: 0, offset: 12 }, end: { line: 4, col: 33, offset: 45 } },
			},
			occurrence: 0,
			matchCount: 1,
		}];
		const trigger = vi.spyOn(view.app.workspace, "trigger");

		view["handleHover"](event);

		expect(trigger).toHaveBeenCalledOnce();
		expect(trigger).toHaveBeenCalledWith("hover-link", expect.objectContaining({
			linktext: "notes/source.md",
			sourcePath: "page.html",
		}));
		const payload = trigger.mock.calls[0][1];
		if (!payload || typeof payload !== "object" || !("hoverParent" in payload)) {
			throw new Error("Missing hover parent");
		}
		const hoverParent = payload.hoverParent as HoverParent;
		const popout = document.createElement("iframe");
		document.body.append(popout);
		const popoutDoc = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popoutDoc, "defaultView", { value: popout.contentWindow });
		const restoreDom = installObsidianDomExtensions(popoutDoc);
		const hoverEl = popoutDoc.createElement("div");
		const content = popoutDoc.createElement("div");
		hoverEl.append(content);
		Object.defineProperties(content, {
			addClass: { value: (name: string) => content.classList.add(name) },
		});
		const popover: HoverPopover = Object.assign(Object.create(null), {
			hoverEl, register: vi.fn(), registerDomEvent: vi.fn(),
		});
		hoverParent.hoverPopover = popover;
		const header = content.querySelector(".hpp-preview-title");
		expect(header).not.toBeNull();
		expect(header?.querySelector(".hpp-preview-reference")?.textContent).toContain("Open highlight");
		const button = header?.querySelector("button.hpp-preview-open") as HTMLButtonElement | null;
		expect(button).not.toBeNull();
		expect(view.leaf.hoverPopover).toBe(popover);
		expect(event.doc === frameDoc).toBe(true);
		expect(target.doc === frameDoc && target.win === window).toBe(true);
		const openFile = vi.spyOn(workspace, "openFileInLeaf").mockResolvedValue(view.leaf);
		button!.click();
		expect(openFile).toHaveBeenCalledWith(view.app, source, expect.objectContaining({
			preferredWindow: popout.contentWindow,
		}));
		openFile.mockRestore();
		restoreDom();
		popout.remove();
	});
});
