import { App, MarkdownView, TFile } from "obsidian";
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

describe("editor controls in a second document", () => {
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

		const event = new MouseEvent("contextmenu", {
			bubbles: true,
			cancelable: true,
			clientX: 12,
			clientY: 20,
		});
		highlight.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		const items = MockMenu.last?.items as Array<{ title: string; click: () => void }> | undefined;
		expect(items?.map((item) => item.title)).toEqual([
			"Recolor to Yellow",
			"Recolor to Pink",
			"Recolor to Blue",
			"Recolor to Green",
			"Add note",
			"Copy active preset",
			"Copy destination",
			"Delete highlight",
		]);
		items?.find((item) => item.title === "Recolor to Green")?.click();
		expect(recolor).toHaveBeenCalledWith("7", "green");
		items?.find((item) => item.title === "Add note")?.click();
		expect(note).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Copy active preset")?.click();
		expect(copy).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Copy destination")?.click();
		expect(copyDestination).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Delete highlight")?.click();
		expect(remove).toHaveBeenCalledWith("7");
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

		expect(copy).toHaveBeenCalledWith("#hl=7&color=blue", "first second", "blue", "7");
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
		expect(anchor.getAttribute("role")).toBe("button");
		expect(anchor.getAttribute("aria-label")).toBe("Anchor note");
		expect(remove.getAttribute("aria-label")).toBe("Delete note");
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
			type Item = { title: string; checked: boolean; isLabel: boolean; click: () => void };
			const menu = MockMenu.last as { items: Item[] } | null;
			expect(menu?.items.map((item) => item.title)).toEqual([
				"Copy preset", "Destination", "Inline link", "Compact quote", "Callout", "Custom template",
				"On highlight", "Auto-copy", "Auto-focus", "Auto-paste",
			]);
			expect(menu?.items.filter((item) => item.isLabel).map((item) => item.title)).toEqual(["Copy preset", "On highlight"]);
			expect(menu?.items.find((item) => item.checked)?.title).toBe("Destination");
			menu?.items.find((item) => item.title === "Compact quote")?.click();
			await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledOnce());
			expect(view["plugin"].settings.linkTemplatePreset).toBe("compactQuote");
			expect(writeText).not.toHaveBeenCalled();
		} finally {
			restoreClipboard();
		}
	});

	it("applies per-slot copy overrides after highlighting without changing the global preset", async () => {
		const view = highlightView({ autoCopyHighlightLink: false, slotAutoCopyBlue: "on", slotCopyPresetBlue: "destination", slotAutoCopyPink: "default" });
		const write = vi.fn(async (_payload: string) => true);
		view["writeCopyPayload"] = write;
		MockNotice.notices.length = 0;

		await view["addNativeSelectionHighlight"]("blue");
		expect(write).toHaveBeenCalledExactlyOnceWith("[[captures/page.html#hl=1&color=blue]]");
		expect(notices().map((notice) => notice.message)).toContain("Highlight saved · Destination copied.");
		expect(view["plugin"].settings.linkTemplatePreset).toBe("callout");

		const pink = highlightView({ autoCopyHighlightLink: true, slotAutoCopyPink: "off" });
		const pinkWrite = vi.fn(async (_payload: string) => true);
		pink["writeCopyPayload"] = pinkWrite;
		await pink["addNativeSelectionHighlight"]("pink");
		expect(pinkWrite).not.toHaveBeenCalled();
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
		const items = MockMenu.last?.items as Array<{ title: string; click: () => void }> | undefined;
		expect(items?.map((item) => item.title)).toEqual([
			"Open note", "Copy note link", "Recolor note to Yellow", "Recolor note to Pink", "Recolor note to Blue",
		]);
		items?.find((item) => item.title === "Recolor note to Pink")?.click();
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
