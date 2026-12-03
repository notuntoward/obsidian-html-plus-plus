import { App, TFile } from "obsidian";
import { MockMenu } from "commons/testing/obsidian-mock";
import { describe, expect, it, vi } from "vitest";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { createDocumentTextIndex } from "../../src/view/document-text";
import { readNoteDrafts, removeNoteDraft } from "../../src/view/note-draft-recovery";

describe("editor controls in a second document", () => {
	it("does not offer actions for a stale id without a native highlight", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const stale = doc.createElement("span");
		stale.dataset.singlefileHighlightId = "7";
		doc.body.append(stale);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
		const recolor = vi.fn();
		const note = vi.fn();
		const copy = vi.fn();
		const remove = vi.fn();
		view["changeNativeHighlight"] = recolor;
		view["addOrEditNativeNote"] = note;
		view["copyNativeHighlightLink"] = copy;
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
			"Copy link",
			"Delete highlight",
		]);
		items?.find((item) => item.title === "Recolor to Green")?.click();
		expect(recolor).toHaveBeenCalledWith("7", "green");
		items?.find((item) => item.title === "Add note")?.click();
		expect(note).toHaveBeenCalledWith(highlight, "7");
		items?.find((item) => item.title === "Copy link")?.click();
		expect(copy).toHaveBeenCalledWith(highlight, "7");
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
		view["selectedRange"] = range;
		view.file = new TFile();
		const save = vi.fn(async (mutator: (input: string) => string) => {
			expect(mutator(source)).toContain('data-singlefile-highlight-id="1"');
			return true;
		});
		const copy = vi.fn(async () => true);
		view["saveNativeEditor"] = save;
		view["copyAnnotationLink"] = copy;

		await view["addNativeSelectionHighlight"]("blue");

		expect(copy).toHaveBeenCalledWith("#hl=1&color=blue", "selected text", "blue", "1");
	});

	it("copies the complete text of a multi-fragment highlight", async () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.body.innerHTML = '<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">first</span><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7"> second</span>';
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["textIndex"] = createDocumentTextIndex(doc.body);
		const copy = vi.fn(async () => true);
		view["copyAnnotationLink"] = copy;

		await view["copyNativeHighlightLink"](doc.querySelectorAll<HTMLElement>("span")[1], "7");

		expect(copy).toHaveBeenCalledWith("#hl=7&color=blue", "first second", "blue", "7");
	});

	it("restores note controls after the editor is closed and reopened", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		const shadow = host.attachShadow({ mode: "open" });
		const panel = doc.createElement("div");
		panel.className = "note";
		panel.append(doc.createElement("textarea"));
		shadow.append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["installEditorControls"](doc);
		shadow.querySelector("[data-hpp-note-controls]")?.remove();

		view["installEditorControls"](doc);

		expect(shadow.querySelector("[data-hpp-note-controls]")).not.toBeNull();
	});

	it("lets a note be closed and reopened, with edit actions available by default", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		const shadow = host.attachShadow({ mode: "open" });
		const panel = doc.createElement("div");
		panel.className = "note";
		panel.append(doc.createElement("textarea"));
		shadow.append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["installNoteControls"](host);
		const buttons = (action: string) =>
			shadow.querySelector<HTMLButtonElement>(`[data-hpp-note-action="${action}"]`);

		expect(shadow.querySelector("textarea")?.readOnly).toBe(false);
		expect(buttons("delete")?.hidden).toBe(false);
		buttons("close")?.click();
		expect(panel.hasAttribute("data-hpp-collapsed")).toBe(true);
		expect(buttons("close")?.textContent).toBe("Open note");
		expect(buttons("delete")?.hidden).toBe(true);

		buttons("close")?.click();
		expect(panel.hasAttribute("data-hpp-collapsed")).toBe(false);
		expect(buttons("delete")?.hidden).toBe(false);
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view.file = Object.assign(new TFile(), { path: draft.path });
		view["frame"] = frame;
		view["frameReady"] = true;

		await expect(view.restoreUnsavedNoteDraft(draft)).rejects.toThrow("note no longer exists");
		expect(readNoteDrafts(app)).toEqual([draft]);
		expect(app.saveLocalStorage).not.toHaveBeenCalled();
	});

	it("cancels a pop-out note drag without saving or leaving a moved preview", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(doc, "defaultView", { value: window });
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		host.dataset.noteOffsetX = "5";
		host.dataset.noteOffsetY = "7";
		const panel = doc.createElement("div");
		panel.className = "note";
		panel.style.left = "20px";
		panel.style.top = "30px";
		host.attachShadow({ mode: "open" }).append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
		const save = vi.fn(async () => true);
		view["moveNativeNote"] = save;
		const down = { clientX: 0, clientY: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as PointerEvent;
		view["beginNoteMove"](down, host, "1");
		window.dispatchEvent(new MouseEvent("pointermove", { clientX: 10, clientY: 20 }));
		window.dispatchEvent(new Event("pointercancel"));
		expect([panel.style.left, panel.style.top, host.dataset.noteOffsetX, host.dataset.noteOffsetY])
			.toEqual(["20px", "30px", "5", "7"]);
		expect(save).not.toHaveBeenCalled();
		view["clearFrameListeners"]();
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view.contentEl = popout.createElement("div");
		view["editorMode"] = true;
		const save = vi.fn(async () => true);
		view["updateNativeNote"] = save;
		view["installEditorControls"](doc);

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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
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
