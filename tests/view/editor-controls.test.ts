import { App, MarkdownView, Menu, TFile } from "obsidian";
import { MockMenu, MockNotice } from "commons/testing/obsidian-mock";
import { describe, expect, it, vi } from "vitest";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { createDocumentTextIndex } from "../../src/view/document-text";
import { readNoteDrafts, removeNoteDraft } from "../../src/view/note-draft-recovery";

function installClipboard(writeText: (text: string) => Promise<void>): () => void {
	const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
	Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	return () => {
		if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
		else Reflect.deleteProperty(navigator, "clipboard");
	};
}

function menuTitle(item: { title: unknown }): string {
	if (typeof item.title === "string") return item.title;
	return item.title instanceof DocumentFragment ? item.title.textContent ?? "" : "";
}

describe("editor controls in a second document", () => {
	it("does not re-arm Area after the user changes tools during its save", async () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		view["frameReady"] = true;
		view["areaCaptureEnabled"] = true;
		Object.defineProperty(doc.documentElement, "clientWidth", { configurable: true, value: 800 });
		view["areaGesture"] = {
			doc, anchor: doc.body, pointerId: 1, start: { x: 10, y: 10 },
			current: { x: 10, y: 10 }, overlay: doc.createElement("div"),
		};
		let finishSave!: (saved: boolean) => void;
		view["saveNativeEditor"] = vi.fn(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
		try {
			const pending = view["finishAreaGesture"](doc, new PointerEvent("pointerup", {
				pointerId: 1, clientX: 100, clientY: 100, cancelable: true,
			}));
			expect(view["saveNativeEditor"]).toHaveBeenCalledOnce();
			view["setAreaCaptureMode"](false);
			finishSave(true);
			await pending;
			expect(view["areaCaptureEnabled"], "a completed area save must preserve the newer tool choice").toBe(false);
		} finally { frame.remove(); }
	});

	it("dismisses a snapshot menu on Escape and removes its iframe listener when hidden", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		const menu = new Menu();
		const hide = vi.spyOn(menu, "hide");
		view["showSnapshotMenu"](menu, { x: 0, y: 0 });
		const composing = new doc.defaultView!.KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true });
		doc.body.dispatchEvent(composing);
		expect(hide).not.toHaveBeenCalled();
		const escape = new doc.defaultView!.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		doc.body.dispatchEvent(escape);
		expect(escape.defaultPrevented).toBe(true);
		expect(hide).toHaveBeenCalledOnce();
		expect(view["dismissSnapshotMenu"]).toBeNull();
		doc.body.dispatchEvent(new doc.defaultView!.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		expect(hide).toHaveBeenCalledOnce();
		frame.remove();
	});

	it("replaces the previous menu and releases its listener", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		const first = new Menu();
		const second = new Menu();
		const firstHide = vi.spyOn(first, "hide");
		const secondHide = vi.spyOn(second, "hide");
		view["showSnapshotMenu"](first, { x: 0, y: 0 });
		view["showSnapshotMenu"](second, { x: 1, y: 1 });
		expect(firstHide).toHaveBeenCalledOnce();
		doc.body.dispatchEvent(new doc.defaultView!.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		expect(firstHide).toHaveBeenCalledOnce();
		expect(secondHide).toHaveBeenCalledOnce();
		frame.remove();
	});

	it("dismisses a snapshot menu when the user clicks inside the snapshot", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		const menu = new Menu();
		const hide = vi.spyOn(menu, "hide");
		view["showSnapshotMenu"](menu, { x: 0, y: 0 });
		doc.body.dispatchEvent(new doc.defaultView!.MouseEvent("mousedown", { bubbles: true, button: 0 }));
		expect(hide).toHaveBeenCalledOnce();
		expect(view["dismissSnapshotMenu"]).toBeNull();
		doc.body.dispatchEvent(new doc.defaultView!.MouseEvent("mousedown", { bubbles: true, button: 0 }));
		expect(hide).toHaveBeenCalledOnce();
		frame.remove();
	});

	it("dismisses a snapshot menu from its host document", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		const menu = new Menu();
		const hide = vi.spyOn(menu, "hide");
		view["showSnapshotMenu"](menu, { x: 0, y: 0 });
		const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		document.body.dispatchEvent(escape);
		expect(hide).toHaveBeenCalledOnce();
		expect(escape.defaultPrevented).toBe(true);
		frame.remove();
	});

	it("offers deletion of annotations in the selected text", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.body.innerHTML = '<p>Before <span class="single-file-highlight" data-singlefile-highlight-id="1">marked</span> after</p>';
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("p")!);
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["selectedRange"] = range;
		MockMenu.last = null;
		view["openSelectionContextMenuAt"](doc, 0, 0);

		expect(MockMenu.last?.items.map(menuTitle)).toContain("Delete annotations");
	});

	it("keeps highlight actions and offers annotation deletion for text selected inside a highlight", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">marked text</span></p>';
		const highlight = doc.querySelector<HTMLElement>(".single-file-highlight")!;
		const range = doc.createRange();
		range.setStart(highlight.firstChild!, 0);
		range.setEnd(highlight.firstChild!, 4);
		const selection = doc.defaultView!.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		MockMenu.last = null;
		view["openHighlightContextMenu"](highlight, "1", new MouseEvent("contextmenu"));
		const titles = MockMenu.last?.items.map(menuTitle);
		expect(titles).toContain("Delete annotations");
		expect(titles).toContain("Delete highlight");
		expect(titles).not.toContain("Open linking note");
		view["clearFrameListeners"]();
		frame.remove();
	});

	it("offers the linking notes of a backlinked highlight in its context menu", () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<p>before <span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">marked text</span> after</p>';
		const highlight = doc.querySelector<HTMLElement>(".single-file-highlight")!;
		const range = doc.createRange();
		range.selectNodeContents(highlight);
		const elsewhere = doc.createRange();
		elsewhere.selectNodeContents(doc.body.firstChild!.firstChild!);
		const reference = {
			link: "page.html#hl=1", original: "[[page.html#hl=1]]",
			position: { start: { line: 4, col: 0, offset: 0 }, end: { line: 4, col: 18, offset: 18 } },
		};
		const first = { range, color: "green" as const, subpath: "#hl=1", sourcePath: "first.md", reference, occurrence: 0, matchCount: 1 };
		const second = { ...first, sourcePath: "second.md" };
		const unrelated = { ...first, range: elsewhere, sourcePath: "other.md" };
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const open = vi.fn();
		view["openBacklink"] = open;
		view["frame"] = frame;
		view["hoverHighlights"] = [first, unrelated];
		MockMenu.last = null;
		view["openHighlightContextMenu"](highlight, "1", new MouseEvent("contextmenu"));
		const single = MockMenu.last?.items as Array<{ title: string; click: () => void }>;
		expect(single.map(menuTitle)).toContain("Open linking note");
		expect(single.map(menuTitle)).not.toContain("Open linking note: other.md (line 5)");
		single.find((item) => menuTitle(item) === "Open linking note")!.click();
		expect(open).toHaveBeenCalledWith(first);

		view["hoverHighlights"] = [first, second];
		MockMenu.last = null;
		view["openHighlightContextMenu"](highlight, "1", new MouseEvent("contextmenu"));
		const titles = MockMenu.last?.items.map(menuTitle);
		expect(titles).toContain("Open linking note: first.md (line 5)");
		expect(titles).toContain("Open linking note: second.md (line 5)");
		view["clearFrameListeners"]();
		frame.remove();
	});

	it("routes snapshot tool and color shortcuts", () => {
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const pointer = vi.fn();
		const highlighter = vi.fn();
		const remove = vi.fn();
		const keep = vi.fn();
		const armColor = vi.fn();
		view.annotationActions.pointer = pointer;
		view.annotationActions.highlighter = highlighter;
		view.annotationActions.removeElement = remove;
		view.annotationActions.keepContent = keep;
		view.annotationActions.armColor = armColor;

		for (const [key, modifiers, action] of [
			["v", {}, pointer],
			["h", {}, highlighter],
			["x", {}, remove],
			["x", { shiftKey: true }, keep],
		] as const) {
			const target = document.createElement("div");
			document.body.append(target);
			const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
			target.dispatchEvent(event);
			expect(view["handleHighlightShortcut"](event)).toBe(true);
			expect(event.defaultPrevented).toBe(true);
			expect(action).toHaveBeenCalledOnce();
			target.remove();
		}

		for (const [key, color] of [["1", "pink"], ["4", "green"]] as const) {
			const target = document.createElement("div");
			document.body.append(target);
			const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
			target.dispatchEvent(event);
			expect(view["handleHighlightShortcut"](event)).toBe(true);
			expect(armColor).toHaveBeenLastCalledWith(color);
			target.remove();
		}
	});

	it("copies the selected highlight link or destination and ignores editable fields", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		const highlight = doc.createElement("span");
		doc.body.append(highlight);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view["frame"] = frame;
		view["toolbarState"].selectedHighlight = { element: highlight, id: "7" };
		const copyPreset = vi.fn();
		const copyDestination = vi.fn();
		const pointer = vi.fn();
		view.annotationActions.copyPreset = copyPreset;
		view.annotationActions.copyDestination = copyDestination;
		view.annotationActions.pointer = pointer;

		for (const [key, modifiers, action] of [
			["c", {}, copyPreset],
			["c", { shiftKey: true }, copyDestination],
		] as const) {
			const target = document.createElement("div");
			document.body.append(target);
			const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
			target.dispatchEvent(event);
			expect(view["handleHighlightShortcut"](event)).toBe(true);
			expect(action).toHaveBeenCalledWith({ element: highlight, id: "7" });
			target.remove();
		}

		const input = document.createElement("input");
		document.body.append(input);
		const event = new KeyboardEvent("keydown", { key: "v", bubbles: true, cancelable: true });
		input.dispatchEvent(event);
		expect(view["handleHighlightShortcut"](event)).toBe(false);
		expect(pointer).not.toHaveBeenCalled();
		input.remove();
	});

	it("does not offer actions for a stale id without a native highlight", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const stale = doc.createElement("span");
		stale.dataset.singlefileHighlightId = "7";
		doc.body.append(stale);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const open = vi.fn();
		view["openHighlightActions"] = open;
		view["installEditorControls"](doc);

		stale.click();

		expect(open).not.toHaveBeenCalled();
	});

	it("shows native highlight actions from the context menu in editor mode", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const highlight = doc.createElement("span");
		highlight.className = "single-file-highlight single-file-highlight-blue";
		highlight.dataset.singlefileHighlightId = "7";
		highlight.textContent = "highlighted text";
		doc.body.append(highlight);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const recolor = vi.fn();
		const note = vi.fn();
		const copy = vi.fn();
		const copyDestination = vi.fn();
		const remove = vi.fn();
		view["changeNativeHighlight"] = recolor;
		view["addOrEditNativeNote"] = note;
		view["copyNativeHighlightLink"] = copy;
		view["copyNativeHighlightDestination"] = copyDestination;
		view["removeNativeHighlight"] = remove;
		MockMenu.last = null;
		view["installEditorControls"](doc);

		const event = doc.createEvent("MouseEvent");
		event.initMouseEvent("contextmenu", true, true, doc.defaultView ?? window, 0, 0, 0, 12, 20, false, false, false, false, 2, null);
		highlight.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		const items = MockMenu.last?.items as Array<{ title: unknown; click: () => void; warning?: boolean }> | undefined;
		expect(items?.map(menuTitle)).toEqual([
			"Category", "Pink", "Yellow", "Blue", "Green", "Add note", "Copy highlight link",
			"Copy link as…", "Copy text", "Delete highlight",
		]);
		items?.find((item) => menuTitle(item) === "Green")?.click();
		expect(recolor).toHaveBeenCalledWith("7", "green");
		items?.find((item) => item.title === "Add note")?.click();
		expect(note).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Copy highlight link")?.click();
		expect(copy).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Copy link as…")?.click();
		expect(copyDestination).not.toHaveBeenCalled();
		items?.find((item) => item.title === "Delete highlight")?.click();
		expect(remove).toHaveBeenCalledWith("7");
		expect(items?.find((item) => item.title === "Delete highlight")?.warning).toBe(true);
	});

	it("finds a note anchored to another fragment of the same highlight", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.body.innerHTML = '<span class="single-file-highlight" data-singlefile-highlight-id="7" data-single-file-note-refs="4">first</span><span class="single-file-highlight" data-singlefile-highlight-id="7">second</span>';
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "4";
		const quote = doc.createElement("blockquote");
		quote.setAttribute("cite", 'https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="4"])');
		host.attachShadow({ mode: "open" }).append(quote);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);

		expect(view["findNativeNoteForHighlight"](doc.querySelectorAll<HTMLElement>("span")[1])).toBe(host);
	});

	it("copies a persistent link using the id of the newly saved selection", async () => {
		const source = '<html><head><style class="single-file-highlights-stylesheet"></style></head><body><p>selected text</p></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("p")!);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", autoCopyHighlightLink: true } },
		);
		view["selectedRange"] = range;
		view.file = new TFile();
		const save = vi.fn(async (mutator: (input: string) => string) => {
			expect(mutator(source)).toContain('data-singlefile-highlight-id="1"');
			return true;
		});
		const copy = vi.fn(async () => true);
		const render = vi.fn(() => "rendered payload");
		view["saveNativeEditor"] = save;
		view["renderAnnotationLink"] = render;
		view["writeCopyPayload"] = copy;

		await view["addNativeSelectionHighlight"]("blue");

		expect(render).toHaveBeenCalledWith("#hl=1&color=blue", "selected text", "blue", "1", "custom");
		expect(copy).toHaveBeenCalledWith("rendered payload");
	});

	it("copies the complete text of a multi-fragment highlight", async () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.body.innerHTML = '<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">first</span><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7"> second</span>';
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view["textIndex"] = createDocumentTextIndex(doc.body);
		const copy = vi.fn(async () => true);
		view["copyAnnotationLink"] = copy;

		await view["copyNativeHighlightLink"](doc.querySelectorAll<HTMLElement>("span")[1], "7");

		expect(copy).toHaveBeenCalledWith("#hl=7&color=blue", "first second", "blue", "7", undefined);
	});

	it("copies a selected highlight destination instead of its active link preset", async () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const highlight = doc.createElement("span");
		highlight.className = "single-file-highlight single-file-highlight-blue";
		highlight.dataset.singlefileHighlightId = "7";
		highlight.textContent = "highlighted text";
		doc.body.append(highlight);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", linkTemplatePreset: "quote" } },
		);
		view.file = Object.assign(new TFile(), { path: "captures/page.html" });
		view["frame"] = frame;
		view["toolbarState"].selectedHighlight = { element: highlight, id: "7" };
		const writeText = vi.fn(async (_text: string) => {});
		const restoreClipboard = installClipboard(writeText);
		MockNotice.notices.length = 0;

		try {
			view.annotationActions.copyDestination({ element: highlight, id: "7" });
			await vi.waitFor(() => {
				expect(writeText).toHaveBeenCalledOnce();
				expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
					.toContain("Highlight destination copied.");
			});

			expect(writeText).toHaveBeenCalledWith("[[captures/page.html#hl=7&color=blue]]");
			expect(view["sourceHtml"]).toBe("");
		} finally {
			restoreClipboard();
		}
	});

	it("leaves the clipboard unchanged when the selected highlight is stale", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const highlight = doc.createElement("span");
		highlight.className = "single-file-highlight single-file-highlight-blue";
		highlight.dataset.singlefileHighlightId = "8";
		doc.body.append(highlight);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.file = Object.assign(new TFile(), { path: "captures/page.html" });
		view["frame"] = frame;
		view["toolbarState"].selectedHighlight = { element: highlight, id: "7" };
		let clipboardText = "sentinel";
		const writeText = vi.fn(async (text: string) => { clipboardText = text; });
		const restoreClipboard = installClipboard(writeText);
		MockNotice.notices.length = 0;

		try {
			view.annotationActions.copyDestination({ element: highlight, id: "7" });

			expect(writeText).not.toHaveBeenCalled();
			expect(clipboardText).toBe("sentinel");
			expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
				.toContain("The selected highlight is no longer available.");
		} finally {
			restoreClipboard();
		}
	});

	it("exposes the native note controller controls to keyboard users", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		const shadow = host.attachShadow({ mode: "open" });
		const panel = doc.createElement("div");
		panel.className = "note";
		const header = doc.createElement("header");
		const anchor = doc.createElement("img");
		anchor.className = "note-anchor";
		const remove = doc.createElement("img");
		remove.className = "note-remove";
		header.append(anchor, remove);
		panel.append(header, doc.createElement("blockquote"), doc.createElement("div"));
		shadow.append(doc.createElement("style"), panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view["installNativeNoteAccessibility"](host);

		expect(header.getAttribute("role")).toBe("button");
		expect(header.tabIndex).toBe(0);
		expect(anchor.isConnected).toBe(false);
		expect(remove.isConnected).toBe(false);
		expect(header.querySelector(".note-anchor")).toBeNull();
		for (const label of ["Collapse note to margin", "Delete note"]) {
			const control = header.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
			expect(control?.type).toBe("button");
			expect(control?.tabIndex).toBe(0);
		}
	});

	it("restores and saves a persisted draft in the editable note", async () => {
		const app = new App();
		const draft = { token: "saved-draft", path: "page.html", noteId: "1", text: "restored note" };
		let storage: unknown = [draft];
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		const doc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(doc, "defaultView", { value: window });
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = draft.noteId;
		const panel = doc.createElement("div");
		panel.className = "note";
		const textarea = doc.createElement("textarea");
		textarea.defaultValue = "saved note";
		panel.append(textarea);
		host.attachShadow({ mode: "open" }).append(panel);
		doc.body.append(host);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.app = app;
		view.file = Object.assign(new TFile(), { path: draft.path });
		view["frame"] = frame;
		view["frameReady"] = true;
		const save = vi.fn(async (_id: string, text: string, savedTextarea: HTMLTextAreaElement, automatic: boolean) => {
			expect(automatic).toBe(true);
			savedTextarea.defaultValue = text;
			removeNoteDraft(app, draft.token, text);
			const editor = view["noteEditors"].get(savedTextarea);
			if (editor) editor.persisted = null;
			return true;
		});
		view["updateNativeNote"] = save;

		await view.restoreUnsavedNoteDraft(draft);

		expect(textarea.value).toBe(draft.text);
		expect(textarea.readOnly).toBe(false);
		expect(save).toHaveBeenCalledWith(draft.noteId, draft.text, textarea, true);
		expect(readNoteDrafts(app)).toEqual([]);
		expect(view["noteEditors"].get(textarea)).toMatchObject({ token: draft.token, persisted: null });
		view["clearFrameListeners"]();
	});

	it("retains the recovery copy when restoring the note cannot be saved", async () => {
		const app = new App();
		const draft = { token: "saved-draft", path: "page.html", noteId: "1", text: "restored note" };
		let storage: unknown = [draft];
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		const doc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(doc, "defaultView", { value: window });
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = draft.noteId;
		const panel = doc.createElement("div");
		panel.className = "note";
		const textarea = doc.createElement("textarea");
		textarea.defaultValue = "saved note";
		panel.append(textarea);
		host.attachShadow({ mode: "open" }).append(panel);
		doc.body.append(host);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.app = app;
		view.file = Object.assign(new TFile(), { path: draft.path });
		view["frame"] = frame;
		view["frameReady"] = true;
		view["updateNativeNote"] = vi.fn().mockResolvedValue(false);

		await expect(view.restoreUnsavedNoteDraft(draft)).rejects.toThrow("remains in the note editor");
		expect(textarea.value).toBe(draft.text);
		expect(readNoteDrafts(app)).toEqual([draft]);
		view["clearFrameListeners"]();
	});

	it("keeps a draft untouched when its note cannot be identified", async () => {
		const app = new App();
		const draft = { token: "saved-draft", path: "page.html", noteId: "missing", text: "recover me" };
		let storage: unknown = [draft];
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		const doc = document.implementation.createHTMLDocument("snapshot");
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.file = Object.assign(new TFile(), { path: draft.path });
		view["frame"] = frame;
		view["frameReady"] = true;

		await expect(view.restoreUnsavedNoteDraft(draft)).rejects.toThrow("note no longer exists");
		expect(readNoteDrafts(app)).toEqual([draft]);
		expect(app.saveLocalStorage).not.toHaveBeenCalled();
	});

	it("debounces note saves on the containing pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		let runTimer: (() => void) | undefined;
		const setTimeout = vi.fn((callback: () => void) => { runTimer = callback; return 42; });
		const clearTimeout = vi.fn();
		Object.defineProperty(popout, "defaultView", { value: { setTimeout, clearTimeout } });
		const doc = document.implementation.createHTMLDocument("snapshot");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		const panel = doc.createElement("div");
		panel.className = "note";
		const textarea = doc.createElement("textarea");
		panel.append(textarea);
		host.attachShadow({ mode: "open" }).append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.contentEl = popout.createElement("div");
		const save = vi.fn(async () => true);
		view["updateNativeNote"] = save;
		view["installNoteEditor"](host);

		textarea.value = "draft";
		textarea.dispatchEvent(new Event("input"));
		expect(setTimeout).toHaveBeenCalledOnce();
		textarea.value = "later draft";
		textarea.dispatchEvent(new Event("input"));
		expect(clearTimeout).toHaveBeenCalledWith(42);
		runTimer?.();
		expect(save).toHaveBeenCalledWith("1", "later draft", textarea, true);

		textarea.dispatchEvent(new Event("input"));
		view["clearFrameListeners"]();
		expect(clearTimeout).toHaveBeenCalledTimes(2);
	});

	it("takes native note theme values from the containing pop-out", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		popout.body.classList.add("theme-dark");
		const getComputedStyle = vi.fn(() => ({
			getPropertyValue: (property: string) => property === "--background-secondary" ? "#292929" : "",
		}));
		Object.defineProperty(popout, "defaultView", { value: { getComputedStyle } });
		const doc = document.implementation.createHTMLDocument("snapshot");
		const host = doc.createElement("single-file-note");
		host.attachShadow({ mode: "open" }).append(doc.createElement("div"));
		doc.body.append(host);
		const frame = popout.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		view.contentEl = popout.createElement("div");
		view.containerEl = view.contentEl;
		view["frame"] = frame;
		view["updateNoteStyles"]();
		expect(getComputedStyle).toHaveBeenCalledWith(view.containerEl);
		expect(host.shadowRoot?.querySelector("style[data-hpp-note-style]")?.textContent)
			.toContain(":host { --background-secondary: #292929; }");
	});
});

type TestNotice = { message: string | DocumentFragment; timeout?: number; hidden: boolean };
const notices = (): TestNotice[] => MockNotice.notices as TestNotice[];

describe("copy presets and highlight automation", () => {
	const source = '<html><head><style class="single-file-highlights-stylesheet"></style></head><body><p>selected text</p></body></html>';

	function highlightView(settings: Record<string, unknown>, plugin: Record<string, unknown> = {}): HtmlPlusPlusView {
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("p")!);
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}", linkTemplatePreset: "callout", autoCopyHighlightLink: true, ...settings },
			...plugin,
		});
		view["selectedRange"] = range;
		view.file = Object.assign(new TFile(), { path: "captures/page.html" });
		view["saveNativeEditor"] = vi.fn(async (mutator: (input: string) => string) => { mutator(source); return true; });
		return view;
	}

	it("changes the preset from the Copy chooser without writing the clipboard", async () => {
		const saveSettings = vi.fn(async () => {});
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}", linkTemplatePreset: "destination" }, saveSettings,
		});
		const writeText = vi.fn(async (_text: string) => {});
		const restoreClipboard = installClipboard(writeText);
		MockMenu.last = null;
		try {
			view.annotationActions.copyMenu();
			type Item = { title: unknown; checked: boolean; isLabel: boolean; disabled?: boolean; click: () => void };
			const menu = MockMenu.last as { items: Item[] } | null;
			const titles = menu?.items.map(menuTitle) ?? [];
			expect(titles[0]).toBe("Link format");
			expect(titles.slice(6)).toEqual([
				"After each new highlight", "Copy highlight link", "Switch to last Markdown note", "Paste highlight link there",
			]);
			expect(titles.filter((title) => title.includes("Article.html#hl=31"))).toHaveLength(4);
			expect(menu?.items.filter((item) => item.isLabel).map(menuTitle)).toEqual([
				"Link format", "After each new highlight",
			]);
			expect(menu?.items.some((item) => item.checked && menuTitle(item).startsWith("Link only"))).toBe(true);
			expect(menu?.items.find((item) => menuTitle(item).startsWith("Switch to last Markdown note"))?.disabled).toBe(true);
			menu?.items.find((item) => menuTitle(item).startsWith("Compact quote"))?.click();
			await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledOnce());
			expect(view["plugin"].settings.linkTemplatePreset).toBe("compactQuote");
			expect(writeText).not.toHaveBeenCalled();
		} finally {
			restoreClipboard();
		}
	});

	it("uses global automatic copy settings instead of per-slot overrides", async () => {
		const view = highlightView({ autoCopyHighlightLink: false, slotAutoCopyBlue: "on", slotCopyPresetBlue: "destination", slotAutoCopyPink: "default" });
		const write = vi.fn(async (_payload: string) => true);
		view["writeCopyPayload"] = write;
		MockNotice.notices.length = 0;

		await view["addNativeSelectionHighlight"]("blue");
		expect(write).not.toHaveBeenCalled();
		expect(view["plugin"].settings.linkTemplatePreset).toBe("callout");

		const pink = highlightView({ autoCopyHighlightLink: true, slotAutoCopyPink: "off" });
		const pinkWrite = vi.fn(async (_payload: string) => true);
		pink["writeCopyPayload"] = pinkWrite;
		await pink["addNativeSelectionHighlight"]("pink");
		expect(pinkWrite).toHaveBeenCalledOnce();
		expect(pink["plugin"].settings.linkTemplatePreset).toBe("callout");
	});

	it("keeps a saved highlight and offers Retry when the clipboard rejects the copy", async () => {
		const view = highlightView({});
		const write = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		view["writeCopyPayload"] = write;
		MockNotice.notices.length = 0;

		await view["addNativeSelectionHighlight"]("blue");

		const failure = notices().find((notice) => typeof notice.message !== "string");
		expect(failure?.timeout).toBe(0);
		const body = (failure?.message as DocumentFragment).firstElementChild as HTMLElement;
		expect(body.textContent).toContain("Highlight saved; copy failed.");
		Array.from(body.querySelectorAll("button")).find((button) => button.textContent === "Retry copy")?.click();
		await vi.waitFor(() => expect(failure?.hidden).toBe(true));
		expect(write).toHaveBeenLastCalledWith("> [!HTML|blue] [[captures/page.html#hl=1&color=blue|selected text]]");
		expect(notices().map((notice) => notice.message)).toContain("Callout copied.");
	});

	it("auto-pastes only into the last Markdown note when it still shows the same file", async () => {
		const replaceSelection = vi.fn();
		const markdown = Object.assign(new (MarkdownView as unknown as new () => object)(), {
			file: { path: "Notes/Reading.md" }, editor: { replaceSelection, focus: vi.fn() },
		});
		const leaf = {
			view: markdown,
			containerEl: document.createElement("div"),
			parent: { children: [] as object[] },
		};
		leaf.parent.children.push(leaf);
		let target: { leaf: typeof leaf; path: string } = { leaf, path: "Notes/Reading.md" };
		const view = highlightView({ autoPasteHighlightLink: true }, { recentMarkdownTarget: () => target });
		view["writeCopyPayload"] = vi.fn(async () => true);
		MockNotice.notices.length = 0;

		await view["addNativeSelectionHighlight"]("blue");
		expect(replaceSelection).toHaveBeenCalledWith("> [!HTML|blue] [[captures/page.html#hl=1&color=blue|selected text]]");
		expect(notices().map((notice) => notice.message)).toContain("Highlight saved · Callout copied.");

		target = { leaf, path: "Notes/Other.md" };
		view["selectedRange"] = highlightView({})["selectedRange"];
		await view["addNativeSelectionHighlight"]("blue");
		expect(replaceSelection).toHaveBeenCalledOnce();
		expect(notices().map((notice) => String(notice.message)).some((message) => message.includes("left Markdown untouched"))).toBe(true);

		target = { leaf, path: "Notes/Reading.md" };
		leaf.parent.children.length = 0;
		view["selectedRange"] = highlightView({})["selectedRange"];
		await view["addNativeSelectionHighlight"]("blue");
		expect(replaceSelection, "closed Markdown editors must not receive auto-paste").toHaveBeenCalledOnce();
	});
});

describe("note links", () => {
	function noteView(): { view: HtmlPlusPlusView; doc: Document; host: HTMLElement } {
		const doc = document.implementation.createHTMLDocument("snapshot");
		const host = doc.body.appendChild(doc.createElement("single-file-note"));
		host.dataset.noteId = "3";
		const shadow = host.attachShadow({ mode: "open" });
		shadow.innerHTML = '<div class="note note-green note-collapsed"><blockquote cite=\'https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="3"])\'><textarea></textarea></blockquote></div>';
		shadow.querySelector("textarea")!.value = "Standalone\nthought";
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		const view = new HtmlPlusPlusView(new App().workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}", linkTemplatePreset: "inline" },
		});
		view.file = Object.assign(new TFile(), { path: "captures/page.html", basename: "page" });
		view["frame"] = frame;
		return { view, doc, host };
	}

	it("copies an independent note link with the note text as its display", async () => {
		const { view } = noteView();
		const writeText = vi.fn(async (_text: string) => {});
		const restoreClipboard = installClipboard(writeText);
		MockNotice.notices.length = 0;
		try {
			await view["copyNativeNoteLink"]("3");
			expect(writeText).toHaveBeenCalledWith("[[captures/page.html#note=3|Standalone thought]]");
			expect(notices().map((notice) => notice.message)).toContain("Note link copied.");
		} finally {
			restoreClipboard();
		}
	});

	it("offers recoloring a note to each other color from its context menu", () => {
		const { view } = noteView();
		const recolor = vi.fn(async () => {});
		view["changeNativeNoteColor"] = recolor;
		MockMenu.last = null;
		view["openNoteContextMenu"]("3", new MouseEvent("contextmenu"), true);
		const items = MockMenu.last?.items as Array<{ title: unknown; click: () => void }> | undefined;
		expect(items?.map(menuTitle)).toEqual([
			"Open note", "Copy note link", "Category", "Pink", "Yellow", "Blue", "Green", "Move note", "Delete note",
		]);
		items?.find((item) => menuTitle(item) === "Pink")?.click();
		expect(recolor).toHaveBeenCalledWith("3", "pink");
	});

	it("opens and reveals the linked note instead of flashing its anchor", () => {
		const { view, doc, host } = noteView();
		const panel = host.shadowRoot!.querySelector<HTMLElement>(".note")!;
		const scroll = vi.fn();
		panel.scrollIntoView = scroll;
		const flash = vi.fn();
		view["scrollAndFlash"] = flash;
		view["handleNoteControllerUpdate"] = vi.fn();
		view["frameReady"] = true;
		view["textIndex"] = createDocumentTextIndex(doc.body);
		view["pendingSubpath"] = "#note=3";

		view["navigateToPendingSubpath"]();

		expect(panel.classList.contains("note-collapsed")).toBe(false);
		expect(scroll).toHaveBeenCalledOnce();
		expect(flash).not.toHaveBeenCalled();
	});
});
