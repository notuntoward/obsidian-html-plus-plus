import { describe, it, expect, vi } from "vitest";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS, HtmlPlusPlusSettingTab } from "../src/main";
import { App, MarkdownView, SettingDefinitionGroup, TFile, type Editor, type WorkspaceLeaf } from "obsidian";
import { MockNotice } from "commons/testing/obsidian-mock";
import { HtmlPlusPlusView } from "../src/view/html-view";
import { AnnotationSuggest } from "../src/view/annotation-suggest";
import { NoteDraftRecoveryModal, readNoteDrafts } from "../src/view/note-draft-recovery";

function setEmptyViewRegistry(app: App): void {
	Object.defineProperty(app, "viewRegistry", {
		configurable: true,
		value: { getTypeByExtension: () => undefined },
	});
}

describe("HTML++ plugin", () => {
	it("reports companion-note failures without losing the saved capture", async () => {
		const app = new App();
		const captured = { path: "page.html", basename: "page" } as TFile;
		const create = vi.fn().mockResolvedValueOnce(captured).mockRejectedValueOnce(new Error("note failed"));
		Object.defineProperty(app, "vault", { value: { adapter: { exists: async () => false }, create } });
		MockNotice.notices.length = 0;
		const plugin = new HtmlPlusPlusPlugin(app, {
			id: "html-plus-plus", name: "HTML++", author: "test", version: "1.0.0",
			minAppVersion: "1.14.0", description: "Test plugin",
		});
		plugin.settings.companionNote = true;

		await expect(plugin["captureUrl"]({
			url: "https://example.com/", folder: "", filename: "page.html", content: "<html></html>",
		})).resolves.toBe(captured);

		expect(plugin["lastCapturedFile"]).toBe(captured);
		await vi.waitFor(() => expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
			.toEqual(["Page saved, but HTML++ could not create the companion note: Error: note failed"]));
	});

	it("creates companion content before writing frontmatter, without overwriting it", async () => {
		const app = new App();
		const captured = { path: "captures/page.html", basename: "page" } as TFile;
		const companion = { path: "captures/page.md" } as TFile;
		const create = vi.fn().mockResolvedValue(companion);
		const modify = vi.fn();
		const frontmatter: Record<string, unknown> = {};
		const processFrontMatter = vi.fn(async (_file: TFile, callback: (fm: Record<string, unknown>) => void) => {
			callback(frontmatter);
		});
		Object.defineProperty(app, "vault", { value: { create, modify } });
		Object.defineProperty(app, "fileManager", { value: { processFrontMatter } });
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);

		await plugin["createCompanionNote"](captured, new URL("https://example.com/"));

		expect(create).toHaveBeenCalledWith(
			"captures/page.md",
			"# page\n\nCaptured source: https://example.com/\n\n![[captures/page.html]]\n",
		);
		expect(processFrontMatter).toHaveBeenCalledOnce();
		expect(frontmatter).toMatchObject({
			html_capture: "captures/page.html",
			source: "https://example.com/",
		});
		expect(frontmatter.captured).toEqual(expect.any(String));
		expect(modify).not.toHaveBeenCalled();
	});

	it("registers the file view, extensions, and Page Preview source", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);

		await plugin.onload();
		const registrations = plugin as HtmlPlusPlusPlugin & {
			registeredViews: string[];
			registeredExtensions: Array<{ extensions: string[]; viewType: string }>;
			hoverSources: string[];
			protocolHandlers: string[];
		};
		expect(registrations.registeredViews).toContain("html-plus-plus");
		expect(registrations.registeredExtensions).toEqual([
			{ extensions: ["html", "htm"], viewType: "html-plus-plus" },
		]);
		expect(registrations.hoverSources).toContain("html-plus-plus");
		expect(registrations.protocolHandlers).toContain("html-plus-plus");
	});

	it("keeps automatic highlight-link copying for existing settings and defaults it off for fresh installs", async () => {
		const app = new App();
		const existing = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(existing, "loadData").mockResolvedValue({ linkTemplate: "{{link}}" });
		const persist = vi.spyOn(existing, "saveData").mockResolvedValue();
		await existing.loadSettings();
		expect(existing.settings.autoCopyHighlightLink).toBe(true);
		expect(existing.settings.linkTemplatePreset).toBe("custom");
		expect(persist).toHaveBeenCalledWith(existing.settings);

		const fresh = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(fresh, "loadData").mockResolvedValue(null);
		await fresh.loadSettings();
		expect(fresh.settings.autoCopyHighlightLink).toBe(false);
		expect(fresh.settings.linkTemplatePreset).toBe("destination");

		const plain = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plain, "loadData").mockResolvedValue({ linkTemplate: "{{link}}", linkTemplatePreset: "plain" });
		vi.spyOn(plain, "saveData").mockResolvedValue();
		await plain.loadSettings();
		expect(plain.settings.linkTemplatePreset).toBe("destination");
	});

	it("discards retired per-slot copy overrides from saved settings", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plugin, "loadData").mockResolvedValue({
			autoCopyHighlightLink: false, slotCopyPresetBlue: "callout", slotAutoCopyBlue: "on",
		});
		const persist = vi.spyOn(plugin, "saveData").mockResolvedValue();
		await plugin.loadSettings();
		expect(plugin.settings).not.toHaveProperty("slotCopyPresetBlue");
		expect(plugin.settings).not.toHaveProperty("slotAutoCopyBlue");
		expect(plugin.settings.autoCopyHighlightLink).toBe(false);
		expect(persist).toHaveBeenCalledOnce();
	});

	it("preserves an existing disabled auto-copy preference", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plugin, "loadData").mockResolvedValue({ autoCopyHighlightLink: false });
		const persist = vi.spyOn(plugin, "saveData").mockResolvedValue();
		await plugin.loadSettings();
		expect(plugin.settings.autoCopyHighlightLink).toBe(false);
		expect(persist).not.toHaveBeenCalled();
	});

	it.each(["none", "highlight", "note", "both"] as const)("preserves the linked-note flash setting %s", async (mode) => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plugin, "loadData").mockResolvedValue({ autoCopyHighlightLink: false, noteHighlightFlash: mode });
		await plugin.loadSettings();
		expect(plugin.settings.noteHighlightFlash).toBe(mode);
	});

	it("defaults linked-note flashing to both and reports invalid saved values", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plugin, "loadData").mockResolvedValue({ autoCopyHighlightLink: false, noteHighlightFlash: "invalid" });
		const save = vi.spyOn(plugin, "saveData").mockResolvedValue();
		MockNotice.notices.length = 0;
		await plugin.loadSettings();
		expect(plugin.settings.noteHighlightFlash).toBe("both");
		expect(save).toHaveBeenCalled();
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
			.toContain("HTML++ reset an invalid note and highlight flash setting.");
	});

	it.each([null, { autoCopyHighlightLink: false }, { autoCopyHighlightLink: false, cleanupDesktopPreview: false }])(
		"defaults desktop cleanup on without overwriting a saved opt-out (%j)",
		async (saved) => {
			const plugin = new HtmlPlusPlusPlugin(new App(), {
				id: "html-plus-plus", name: "HTML++", author: "test", version: "1.0.0",
				minAppVersion: "1.14.0", description: "Test plugin",
			});
			vi.spyOn(plugin, "loadData").mockResolvedValue(saved);
			await plugin.loadSettings();
			expect(plugin.settings.cleanupDesktopPreview).toBe(saved?.cleanupDesktopPreview !== false);
		},
	);

	it("restores saved note drafts into their already open HTML++ views", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const file = Object.assign(new TFile(), { path: "page.html" });
		const draft = { token: "draft-token", path: file.path, noteId: "1", text: "unsaved text" };
		let storage: unknown = [draft];
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		Object.defineProperty(app.vault, "getAbstractFileByPath", {
			configurable: true,
			value: () => file,
		});
		const view = new HtmlPlusPlusView(app.workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view.file = file;
		const restore = vi.spyOn(view, "restoreUnsavedNoteDraft").mockResolvedValue();
		Object.defineProperty(app.workspace, "getLeavesOfType", {
			configurable: true,
			value: () => [{ view } as unknown as WorkspaceLeaf],
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();
		const command = (plugin as unknown as {
			commands: Array<{ id: string; callback?: () => Promise<void> }>;
		}).commands.find(({ id }) => id === "recover-note-drafts");

		await command?.callback?.();

		expect(restore).toHaveBeenCalledWith(draft);
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message)).toContain(
			"Recovered and saved 1 unsaved note draft.",
		);
	});

	it("does not choose between conflicting drafts for the same note", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const drafts = [
			{ token: "draft-one", path: "page.html", noteId: "1", text: "first version" },
			{ token: "draft-two", path: "page.html", noteId: "1", text: "second version" },
		];
		let storage: unknown = drafts;
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		const view = new HtmlPlusPlusView(app.workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		view.file = Object.assign(new TFile(), { path: "page.html" });
		const restore = vi.spyOn(view, "restoreUnsavedNoteDraft").mockResolvedValue();
		Object.defineProperty(app.workspace, "getLeavesOfType", {
			configurable: true,
			value: () => [{ view } as unknown as WorkspaceLeaf],
		});
		const openModal = vi.spyOn(NoteDraftRecoveryModal.prototype, "open").mockImplementation(() => {});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();
		const command = (plugin as unknown as {
			commands: Array<{ id: string; callback?: () => Promise<void> }>;
		}).commands.find(({ id }) => id === "recover-note-drafts");

		await command?.callback?.();

		expect(restore).not.toHaveBeenCalled();
		expect(readNoteDrafts(app)).toEqual(drafts);
		expect(openModal).toHaveBeenCalledOnce();
		openModal.mockRestore();
	});

	it.each(["html", "htm"])("does not register a conflicting .%s extension", async (extension) => {
		const app = new App();
		Object.defineProperty(app, "viewRegistry", {
			configurable: true,
			value: { getTypeByExtension: (candidate: string) => candidate === extension ? "other-view" : undefined },
		});
		MockNotice.notices.length = 0;
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		const register = vi.spyOn(plugin, "registerExtensions");

		await plugin.onload();

		expect(register).toHaveBeenCalledWith(
			[extension === "html" ? "htm" : "html"],
			"html-plus-plus",
		);
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message)).toEqual([
			`HTML++ cannot open .${extension} files because "other-view" already owns that extension. Disable the other view and reload Obsidian to use HTML++ for .${extension} files.`,
		]);
	});

	it("does not register extensions when both are already owned", async () => {
		const app = new App();
		Object.defineProperty(app, "viewRegistry", {
			configurable: true,
			value: { getTypeByExtension: () => "other-view" },
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		const register = vi.spyOn(plugin, "registerExtensions");

		await plugin.onload();

		expect(register).not.toHaveBeenCalled();
	});

	it("offers standalone find only when an HTML++ view is active", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const view = new HtmlPlusPlusView(
			{ app } as unknown as WorkspaceLeaf,
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const openFind = vi.spyOn(view, "openFind").mockImplementation(() => {});
		let activeView: HtmlPlusPlusView | null = null;
		Object.defineProperty(app.workspace, "getActiveViewOfType", {
			configurable: true,
			value: () => activeView,
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);

		await plugin.onload();

		const command = (plugin as unknown as {
			commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }>;
		}).commands.find(({ id }) => id === "find-in-html");
		expect(command?.checkCallback).toBeDefined();
		expect(command?.checkCallback?.(true)).toBe(false);

		activeView = view;
		expect(command?.checkCallback?.(true)).toBe(true);
		expect(openFind).not.toHaveBeenCalled();
		expect(command?.checkCallback?.(false)).toBe(true);
		expect(openFind).toHaveBeenCalledOnce();
	});

	it("offers unassigned zoom shortcuts only in an HTML++ view and reuses toolbar actions", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const markdownLeaf = app.workspace.getLeaf("tab");
		const htmlLeaf = app.workspace.getLeaf("tab");
		const view = new HtmlPlusPlusView(
			htmlLeaf,
			{ settings: { linkTemplate: "{{link}}" } },
		);
		htmlLeaf.view = view;
		const zoomIn = vi.spyOn(view.annotationActions, "zoomIn");
		const zoomOut = vi.spyOn(view.annotationActions, "zoomOut");
		Object.defineProperty(app.workspace, "getActiveViewOfType", {
			configurable: true,
			value: () => null,
		});
		app.workspace.setActiveLeaf(markdownLeaf);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();

		const commands = (plugin as unknown as {
			commands: Array<{
				id: string;
				hotkeys?: unknown[];
				checkCallback?: (checking: boolean) => boolean;
			}>;
		}).commands;
		const zoomInCommand = commands.find(({ id }) => id === "zoom-in-html-view");
		const zoomOutCommand = commands.find(({ id }) => id === "zoom-out-html-view");
		expect(zoomInCommand?.hotkeys).toBeUndefined();
		expect(zoomOutCommand?.hotkeys).toBeUndefined();
		expect(zoomInCommand?.checkCallback?.(true)).toBe(false);
		expect(zoomOutCommand?.checkCallback?.(true)).toBe(false);

		app.workspace.setActiveLeaf(htmlLeaf);
		expect(zoomInCommand?.checkCallback?.(true)).toBe(true);
		expect(zoomOutCommand?.checkCallback?.(true)).toBe(true);
		expect(zoomIn).not.toHaveBeenCalled();
		expect(zoomOut).not.toHaveBeenCalled();
		zoomInCommand?.checkCallback?.(false);
		zoomOutCommand?.checkCallback?.(false);
		expect(zoomIn).toHaveBeenCalledOnce();
		expect(zoomOut).toHaveBeenCalledOnce();
	});

	it("registers unassigned toolbar palette commands only for the focused HTML++ view", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const markdownLeaf = app.workspace.getLeaf("tab");
		const htmlLeaf = app.workspace.getLeaf("tab");
		const view = new HtmlPlusPlusView(htmlLeaf, { settings: { linkTemplate: "{{link}}" } });
		htmlLeaf.view = view;
		app.workspace.setActiveLeaf(markdownLeaf);
		const actions = [
			"pointer", "armColor", "highlighter", "note", "removeElement", "keepContent",
			"fit", "visibility", "copyMenu", "copyHighlightLink",
		] as const;
		const calls = Object.fromEntries(actions.map((action) => [
			action, vi.spyOn(view.annotationActions, action),
		])) as Record<(typeof actions)[number], ReturnType<typeof vi.fn>>;
		const focus = vi.spyOn(view, "focusToolbar");
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();
		const commands = (plugin as unknown as {
			commands: Array<{
				id: string;
				hotkeys?: unknown[];
				checkCallback?: (checking: boolean) => boolean;
			}>;
		}).commands;
		const ids = [
			"select-tool", "arm-highlighter-pink", "arm-highlighter-yellow", "arm-highlighter-blue",
			"arm-highlighter-green", "toggle-highlighter", "add-note", "cleanup-remove-elements",
			"cleanup-keep-only", "fit-snapshot-width", "toggle-annotations", "open-link-format-menu",
			"copy-highlight-link", "focus-html-toolbar",
		];
		const lookup = (id: string) => {
			const command = commands.find((item) => item.id === id);
			expect(command?.hotkeys).toBeUndefined();
			expect(command?.checkCallback).toBeDefined();
			return command!.checkCallback!;
		};
		for (const id of ids) expect(lookup(id)(true)).toBe(false);

		app.workspace.setActiveLeaf(htmlLeaf);
		for (const id of ids) expect(lookup(id)(true)).toBe(true);
		lookup("select-tool")(false);
		lookup("arm-highlighter-pink")(false);
		lookup("toggle-highlighter")(false);
		lookup("add-note")(false);
		lookup("cleanup-remove-elements")(false);
		lookup("cleanup-keep-only")(false);
		lookup("fit-snapshot-width")(false);
		lookup("toggle-annotations")(false);
		lookup("open-link-format-menu")(false);
		lookup("copy-highlight-link")(false);
		lookup("focus-html-toolbar")(false);
		expect(calls.pointer).toHaveBeenCalledOnce();
		expect(calls.armColor).toHaveBeenCalledExactlyOnceWith("pink");
		expect(calls.highlighter).toHaveBeenCalledOnce();
		expect(calls.note).toHaveBeenCalledOnce();
		expect(calls.removeElement).toHaveBeenCalledOnce();
		expect(calls.keepContent).toHaveBeenCalledOnce();
		expect(calls.fit).toHaveBeenCalledOnce();
		expect(calls.visibility).toHaveBeenCalledOnce();
		expect(calls.copyMenu).toHaveBeenCalledOnce();
		expect(calls.copyHighlightLink).toHaveBeenCalledOnce();
		expect(focus).toHaveBeenCalledOnce();
	});

	it("offers annotation undo and redo only in an HTML++ view", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const undo = vi.spyOn(view, "undoLastAnnotationWrite").mockResolvedValue();
		const redo = vi.spyOn(view, "redoLastAnnotationWrite").mockResolvedValue();
		let activeView: HtmlPlusPlusView | null = null;
		Object.defineProperty(app.workspace, "getActiveViewOfType", {
			configurable: true,
			value: () => activeView,
		});

		const plugin = new HtmlPlusPlusPlugin(app, {
			id: "html-plus-plus", name: "HTML++", author: "test", version: "1.0.0",
			minAppVersion: "1.14.0", description: "Test plugin",
		});
		await plugin.onload();
		const commands = (plugin as unknown as {
			commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }>;
		}).commands;
		const undoCommand = commands.find(({ id }) => id === "undo-annotation-write");
		const redoCommand = commands.find(({ id }) => id === "redo-annotation-write");

		expect(undoCommand?.checkCallback?.(true)).toBe(false);
		expect(redoCommand?.checkCallback?.(true)).toBe(false);
		activeView = view;
		expect(undoCommand?.checkCallback?.(true)).toBe(true);
		expect(redoCommand?.checkCallback?.(true)).toBe(true);
		expect(undo).not.toHaveBeenCalled();
		expect(redo).not.toHaveBeenCalled();
		expect(undoCommand?.checkCallback?.(false)).toBe(true);
		expect(redoCommand?.checkCallback?.(false)).toBe(true);
		expect(undo).toHaveBeenCalledOnce();
		expect(redo).toHaveBeenCalledOnce();
	});

	it("routes assignable annotation commands to the active HTML view", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const view = new HtmlPlusPlusView(app.workspace.getLeaf("tab"), {
			settings: { linkTemplate: "{{link}}" },
		});
		const highlight = vi.spyOn(view, "highlightSelection").mockResolvedValue();
		const navigate = vi.spyOn(view, "navigateAnnotation").mockImplementation(() => {});
		let activeView: HtmlPlusPlusView | null = null;
		Object.defineProperty(app.workspace, "getActiveViewOfType", { value: () => activeView });
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();
		plugin.settings.defaultHighlightColor = "green";
		const commands = (plugin as unknown as {
			commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }>;
		}).commands;
		const invoke = (id: string, checking: boolean) => {
			const command = commands.find((item) => item.id === id);
			expect(command?.checkCallback).toBeDefined();
			return command!.checkCallback!(checking);
		};
		expect(invoke("highlight-selection-blue", true)).toBe(false);
		activeView = view;
		expect(invoke("highlight-selection-blue", true)).toBe(true);
		expect(highlight).not.toHaveBeenCalled();
		invoke("highlight-selection-blue", false);
		invoke("highlight-selection-default", false);
		invoke("next-annotation", false);
		invoke("previous-annotation", false);
		expect(highlight.mock.calls).toEqual([["blue"], ["green"]]);
		expect(navigate.mock.calls).toEqual([["next"], ["previous"]]);
	});

	it("offers the annotation-link command with feedback outside Markdown", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const snapshot = new TFile();
		snapshot.path = "captures/page.html";
		snapshot.extension = "html";
		const note = new TFile();
		note.path = "notes/source.md";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", {
			value: (path: string, sourcePath: string) =>
				path === "page.html" && sourcePath === note.path ? snapshot : null,
		});
		let line = "[[page.html#";
		const editor = {
			getLine: () => line,
			getCursor: () => ({ line: 0, ch: line.length }),
		} as unknown as Editor;
		let activeView: MarkdownView | null = null;
		Object.defineProperty(app.workspace, "getActiveViewOfType", {
			configurable: true,
			value: (viewType: unknown) => viewType === MarkdownView ? activeView : null,
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();

		const command = (plugin as unknown as {
			commands: Array<{ id: string; callback?: () => void }>;
		}).commands.find(({ id }) => id === "insert-annotation-link");
		expect(command?.callback).toBeDefined();
		MockNotice.notices.length = 0;
		command?.callback?.();
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message)).toEqual([
			"HTML++ can insert annotation links only from a Markdown editor.",
		]);

		activeView = { file: note, editor } as MarkdownView;
		const openPicker = vi.spyOn(AnnotationSuggest.prototype, "open").mockReturnValue(true);
		command?.callback?.();
		expect(openPicker).toHaveBeenCalledOnce();
		expect(openPicker).toHaveBeenCalledWith(editor, note);
	});

	it("uses declarative settings and persists link-template updates", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		Object.defineProperty(app.workspace, "getLeavesOfType", { configurable: true, value: () => [] });
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();

		const tab = new HtmlPlusPlusSettingTab(app, plugin);
		const defs = tab.getSettingDefinitions();
		const groups = defs as SettingDefinitionGroup[];
		expect(groups.map(({ heading }) => heading)).toEqual([
			"Viewing", "Notes and highlights", "Copying and links", "Highlight palette", "Page capture",
		]);
		expect(groups.flatMap(({ items }) => items ?? []).some(({ name }) => name === "Zoom keyboard shortcuts")).toBe(false);
		const group = groups.find(({ heading }) => heading === "Copying and links")!;
		const notesGroup = groups.find(({ heading }) => heading === "Notes and highlights")!;
		expect(notesGroup.items?.map((item) => "control" in item ? item.control?.key : undefined))
			.toEqual(["tintOpenNoteAnchor", "readablePreviewZoom", "noteHighlightFlash"]);
		const paletteGroup = groups.find(({ heading }) => heading === "Highlight palette")!;
		expect(paletteGroup.items).toHaveLength(9);
		expect(paletteGroup.items?.filter((item) => item.name.endsWith("appearance"))).toHaveLength(4);
		expect(paletteGroup.items?.some((item) => item.name.includes("copy after highlighting"))).toBe(false);
		expect(paletteGroup.items?.some((item) => item.name.includes("copy preset"))).toBe(false);
		const captureGroup = groups.find(({ heading }) => heading === "Page capture")!;
		expect(captureGroup.heading).toBe("Page capture");
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(plugin.settings.autoPrepareCapture).toBe(false);
		expect(plugin.settings.autoCopyHighlightLink).toBe(false);
		expect(plugin.settings.noteHighlightFlash).toBe("both");
		await tab.setControlValue("noteHighlightFlash", "note");
		expect(plugin.settings.noteHighlightFlash).toBe("note");
		await tab.setControlValue("noteHighlightFlash", "invalid");
		expect(plugin.settings.noteHighlightFlash).toBe("note");
		await tab.setControlValue("autoPrepareCapture", true);
		expect(plugin.settings.autoPrepareCapture).toBe(true);

		await tab.setControlValue("linkTemplate", "{{link}}");
		expect(plugin.settings.linkTemplate).toBe("{{link}}");
		await tab.setControlValue("defaultHighlightColor", "blue");
		expect(plugin.settings.defaultHighlightColor).toBe("blue");
		expect((group.items ?? []).map((item) => item.name)).toContain("Copy link after highlighting");
		await tab.setControlValue("highlightLabelGreen", "Definition");
		expect(plugin.settings.highlightLabelGreen).toBe("Definition");
		await tab.setControlValue("autoCopyHighlightLink", true);
		expect(plugin.settings.autoCopyHighlightLink).toBe(true);
		const leaf = app.workspace.getLeaf("tab");
		const view = new HtmlPlusPlusView(leaf, plugin);
		leaf.view = view;
		const refreshTint = vi.spyOn(view, "refreshNoteAnchorTint").mockImplementation(() => {});
		vi.spyOn(app.workspace, "getLeavesOfType").mockReturnValue([leaf]);
		await tab.setControlValue("tintOpenNoteAnchor", false);
		expect(plugin.settings.tintOpenNoteAnchor).toBe(false);
		expect(refreshTint).toHaveBeenCalledOnce();
		const refreshCleanup = vi.spyOn(view, "refreshCleanupPreview").mockImplementation(() => {});
		await tab.setControlValue("cleanupDesktopPreview", false);
		expect(plugin.settings.cleanupDesktopPreview).toBe(false);
		expect(refreshCleanup).toHaveBeenCalledOnce();
		const update = vi.fn();
		Object.defineProperty(tab, "update", { value: update });
		await tab.setControlValue("linkTemplatePreset", "callout");
		expect(plugin.settings.linkTemplatePreset).toBe("callout");
		expect(plugin.settings.linkTemplate).toBe("{{link}}");
		expect(update).toHaveBeenCalledOnce();
	});
});