import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS, HtmlPlusPlusSettingTab } from "../src/main";
import { App, FileView, MarkdownView, SettingDefinitionGroup, TFile, type Editor, type WorkspaceLeaf } from "obsidian";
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
	beforeEach(() => {
		vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
	});
	afterEach(() => vi.unstubAllGlobals());

	it("routes PDF page and transformed view links through the configured output mode", async () => {
		const doc = document.implementation.createHTMLDocument("popout");
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(doc, "defaultView", { value: { navigator: { clipboard: { writeText } } } });
		const container = doc.createElement("div");
		const scroller = doc.createElement("div");
		scroller.className = "pdf-viewer-container";
		container.appendChild(scroller);
		const pdfPage = doc.createElement("div");
		scroller.appendChild(pdfPage);
		Object.defineProperty(scroller, "clientWidth", { value: 500 });
		Object.defineProperty(scroller, "clientHeight", { value: 600 });
		Object.defineProperty(pdfPage, "clientWidth", { value: 600 });
		Object.defineProperty(pdfPage, "clientHeight", { value: 800 });
		scroller.getBoundingClientRect = () => ({ left: 20, top: 50, right: 520, bottom: 650, width: 500, height: 600 }) as DOMRect;
		pdfPage.getBoundingClientRect = () => ({ left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800 }) as DOMRect;
		const pdfViewer = {
			currentPageNumber: 2, currentScale: 1.5, pdfDocument: { numPages: 3 },
			getPageView: () => ({ div: pdfPage, viewport: { width: 600, height: 800, convertToPdfPoint: (x: number, y: number) => [x / 2, 400 - y / 2] } }),
		};
		const leaf = { view: { containerEl: container, file: { path: "folder/sample.pdf", basename: "sample" }, pdfViewer } } as unknown as WorkspaceLeaf;
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, linkTemplatePreset: "destination", autoFocusPasteTarget: true, autoPasteHighlightLink: true };
		plugin.settings.pdfLinkOutputMode = "clipboard";

		await plugin["copyPdfLocationLink"](leaf, "page");
		await plugin["copyPdfLocationLink"](leaf, "view");
		expect(writeText.mock.calls).toEqual([
			["[[folder/sample.pdf#page=2]]"],
			["[[folder/sample.pdf#page=2&offset=10,375,1.5]]"],
		]);
		plugin.settings.linkTemplatePreset = "custom";
		plugin.settings.linkTemplate = "{{link}} on {{page}}";
		await plugin["copyPdfLocationLink"](leaf, "page");
		expect(writeText).toHaveBeenLastCalledWith("[[folder/sample.pdf#page=2]] on 2");
	});

	it("writes PDF links to the recent Markdown note instead of the clipboard in note mode", async () => {
		const app = new App();
		const noteContainer = document.createElement("div");
		const editor = { replaceSelection: vi.fn(), focus: vi.fn() } as unknown as Editor;
		const save = vi.fn().mockResolvedValue(undefined);
		const noteView = Object.create(MarkdownView.prototype) as MarkdownView;
		Object.defineProperties(noteView, {
			containerEl: { value: noteContainer },
			file: { value: { path: "Notes/Target.md" } },
			editor: { value: editor },
			save: { value: save },
		});
		const parent = { children: [] as object[] };
		const leaf = { view: noteView, containerEl: noteContainer, parent } as unknown as WorkspaceLeaf;
		parent.children.push(leaf);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, pdfLinkOutputMode: "note" };
		vi.spyOn(plugin, "recentMarkdownTarget").mockReturnValue({ leaf, path: "Notes/Target.md" });
		const writeClipboard = vi.spyOn(plugin as any, "writePdfClipboard");

		const written = await plugin["outputPdfLink"](document, "![[sample.pdf#page=2&rect=10,20,30,40]]", "rectangle");

		expect(written).toBe(true);
		expect(editor.replaceSelection).toHaveBeenCalledWith("![[sample.pdf#page=2&rect=10,20,30,40]]");
		expect(save).toHaveBeenCalledOnce();
		expect(writeClipboard).not.toHaveBeenCalled();
	});

	it("reveals linked highlight marks only while the chosen peek key is held", () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, linkedMarkPeekKey: "alt" };
		vi.spyOn(plugin, "applyLinkedMarkVisibility").mockImplementation(() => {});

		plugin.setLinkedMarksHeld(window, true, "mod");
		expect(plugin.linkedMarkVisibility().revealed).toBe(false);
		plugin.setLinkedMarksHeld(window, true, "alt");
		expect(plugin.linkedMarkVisibility().revealed).toBe(true);

		plugin.settings.linkedMarkPeekKey = "off";
		expect(plugin.linkedMarkVisibility().revealed).toBe(false);
		plugin.settings.linkedMarkPeekKey = "mod";
		expect(plugin.linkedMarkVisibility().revealed).toBe(true);
		plugin.setLinkedMarksHeld(window, false, "mod");
		expect(plugin.linkedMarkVisibility().revealed).toBe(false);
	});

	it("does not fall back to the clipboard when note mode has no valid Markdown target", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, pdfLinkOutputMode: "note" };
		vi.spyOn(plugin, "recentMarkdownTarget").mockReturnValue(null);
		const writeClipboard = vi.spyOn(plugin as any, "writePdfClipboard");

		const written = await plugin["outputPdfLink"](document, "[[sample.pdf#page=2]]", "page");

		expect(written).toBe(false);
		expect(writeClipboard).not.toHaveBeenCalled();
	});

	it("formats PDF outline destinations through the shared copy template", async () => {
		const doc = document;
		const container = doc.createElement("div");
		const view = { containerEl: container, file: { path: "sample.pdf", basename: "sample" } } as unknown as FileView;
		const leaf = { view } as unknown as WorkspaceLeaf;
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, linkTemplatePreset: "destination" };
		const writeClipboard = vi.spyOn(plugin as any, "writePdfClipboard").mockResolvedValue(true);

		await plugin["copyPdfOutlineLink"](leaf, view, { title: "Chapter 2", page: 2, depth: 0, offset: { left: 54, top: 744 } });

		expect(writeClipboard).toHaveBeenCalledWith(doc, "[[sample.pdf#page=2&offset=54,744]]");
	});

	it("does not output a native outline destination loaded for a different PDF", async () => {
		let finish!: (destination: unknown[]) => void;
		const pdfDocument = { numPages: 1 };
		const contentEl = document.createElement("div");
		contentEl.innerHTML = '<div class="pdf-outline-view"><div class="tree-item-self">Chapter</div></div>';
		const row = contentEl.querySelector<HTMLElement>(".tree-item-self")!;
		const view = {
			containerEl: contentEl, contentEl, file: { path: "first.pdf" },
			viewer: { child: { pdfViewer: { pdfDocument, pdfOutlineViewer: {
				allItems: [{ selfEl: row, item: { title: "Chapter" }, getExplicitDestination: () => new Promise<unknown[]>((resolve) => { finish = resolve; }) }],
			} } } },
		};
		const leaf = { view } as unknown as WorkspaceLeaf;
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		MockNotice.notices.length = 0;
		const dispose = plugin["installPdfRectangleAction"](leaf, view as unknown as FileView);
		try {
			row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
			view.file = { path: "second.pdf" };
			finish([0, { name: "XYZ" }, 0, 800, null]);
			await vi.waitFor(() => expect(MockNotice.notices.at(-1)?.message).toBe("HTML++ could not access this PDF outline destination."));
		} finally {
			dispose?.();
		}
	});

	it("offers PDF copy commands only in the PDF leaf's focused window", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();
		const leaf = app.workspace.getLeaf("tab");
		const doc = document.implementation.createHTMLDocument("popout");
		const popout = { closed: false };
		Object.defineProperty(doc, "defaultView", { value: popout });
		const container = doc.createElement("div");
		Object.defineProperty(leaf, "containerEl", { configurable: true, value: container });
		leaf.view = { containerEl: container, file: { path: "sample.pdf" }, getViewType: () => "pdf" } as unknown as typeof leaf.view;
		app.workspace.setActiveLeaf(leaf);
		const commands = (plugin as unknown as { commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }> }).commands;
		const pdfCommands = commands.filter(({ id }) => id === "copy-pdf-page-link" || id === "copy-pdf-view-link");
		expect(pdfCommands).toHaveLength(2);
		try {
			vi.stubGlobal("activeWindow", popout);
			expect(pdfCommands.map((command) => command.checkCallback?.(true))).toEqual([true, true]);
			vi.stubGlobal("activeWindow", { closed: false });
			expect(pdfCommands.map((command) => command.checkCallback?.(true))).toEqual([false, false]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("mounts PDF copy and rectangle controls in the shared HTML++ toolbar", () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		const container = document.createElement("div");
		const content = document.createElement("div");
		const viewerContent = document.createElement("div");
		content.append(viewerContent);
		container.append(content);
		const headerAction = document.createElement("button");
		const addAction = vi.fn(() => headerAction);
		const view = { containerEl: container, contentEl: content, addAction } as unknown as FileView;
		const leaf = { view } as unknown as WorkspaceLeaf;
		const copySelection = vi.spyOn(plugin as any, "copyActivePdfSelection").mockResolvedValue(undefined);
		const dispose = plugin["installPdfRectangleAction"](leaf, view);

		try {
			const toolbar = content.querySelector<HTMLElement>('.hpp-top-toolbar.hpp-pdf-toolbar');
			expect(toolbar).not.toBeNull();
			const pdfUndo = toolbar?.querySelector<HTMLButtonElement>('[data-action="pdf-undo"]');
			const pdfRedo = toolbar?.querySelector<HTMLButtonElement>('[data-action="pdf-redo"]');
			expect(pdfUndo?.disabled).toBe(true);
			expect(pdfRedo?.disabled).toBe(true);
			expect(pdfUndo?.getAttribute("aria-label")).toBe("Undo PDF edit");
			expect(pdfRedo?.getAttribute("aria-label")).toBe("Redo PDF edit");
			expect(toolbar?.querySelectorAll(".hpp-highlight-slot")).toHaveLength(4);
			expect(toolbar?.querySelector('[data-action="pdf-pointer"]')).not.toBeNull();
			const format = toolbar?.querySelector('[data-action="pdf-format"]');
			expect(format?.querySelector(".hpp-link-format-name")?.textContent).toBeTruthy();
			plugin.settings.linkTemplatePreset = "inline";
			plugin.refreshCopyControls();
			expect(format?.querySelector(".hpp-link-format-name")?.textContent).toBe("Inline link");
			MockNotice.notices.length = 0;
			const note = toolbar?.querySelector<HTMLButtonElement>('[data-action="pdf-note"]');
			note?.click();
			expect(MockNotice.notices.at(-1)?.message).toContain("Enable Direct PDF editing on desktop to add a PDF note.");
			expect(note?.getAttribute("aria-pressed")).toBe("false");
			toolbar?.querySelector<HTMLButtonElement>('[data-highlight-color="pink"]')?.click();
			expect(note?.getAttribute("aria-pressed")).toBe("false");
			expect(copySelection).not.toHaveBeenCalled();
			expect(toolbar?.querySelector('[data-highlight-color="pink"]')?.getAttribute("aria-pressed")).toBe("true");
			expect(content.firstElementChild).toBe(toolbar);
			expect(content.classList.contains("hpp-pdf-toolbar-host")).toBe(true);
			expect(addAction).not.toHaveBeenCalled();

			expect(toolbar?.querySelectorAll('[data-action="pdf-page"], [data-action="pdf-view"], [data-action="pdf-thumbnails"], [data-action="pdf-outline"]')).toHaveLength(0);

			const rectangle = toolbar?.querySelector<HTMLButtonElement>('[data-action="pdf-rectangle"]');
			rectangle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			expect(rectangle?.getAttribute("aria-pressed")).toBe("true");
			rectangle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
			expect(rectangle?.getAttribute("aria-pressed")).toBe("false");
		} finally {
			dispose?.();
		}
		expect(content.classList.contains("hpp-pdf-toolbar-host")).toBe(false);
	});

	it("keeps :has() out of PDF text layer styles", () => {
		// PDF.js forces a layout for each node it inserts into a text layer; a
		// :has() ancestor rule made each of those recalculations about 25x slower.
		const css = readFileSync(resolve(__dirname, "../styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
		const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((match) => match[1].trim());
		expect(selectors.filter((selector) => selector.includes(".textLayer") && selector.includes(":has("))).toEqual([]);
		expect(selectors).toContain(".hpp-pdf-toolbar-host .textLayer ::selection");
	});

	it("reports unavailable PDF view positions and clipboard failures", async () => {
		const doc = document.implementation.createHTMLDocument("popout");
		const writeText = vi.fn().mockRejectedValue(new Error("denied"));
		Object.defineProperty(doc, "defaultView", { value: { navigator: { clipboard: { writeText } } } });
		const container = doc.createElement("div");
		const scroller = doc.createElement("div");
		scroller.className = "pdf-viewer-container";
		container.appendChild(scroller);
		const pdfViewer = { currentPageNumber: 2, currentScale: 1, pdfDocument: { numPages: 3 } };
		const leaf = { view: { containerEl: container, file: { path: "sample.pdf", basename: "sample" }, pdfViewer } } as unknown as WorkspaceLeaf;
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		MockNotice.notices.length = 0;

		await plugin["copyPdfLocationLink"](leaf, "view");
		await plugin["copyPdfLocationLink"](leaf, "page");
		expect(MockNotice.notices.map((notice: { message: string }) => notice.message)).toEqual([
			"HTML++ could not capture the current PDF view position.",
			"HTML++ could not access the clipboard in this window.",
		]);
		expect(writeText).toHaveBeenCalledOnce();
	});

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

	it("defaults left highlight routing on and preserves the disabled setting", async () => {
		for (const [saved, expected] of [[null, true], [{}, true], [{ openHighlightsInLeftGroup: false }, false]] as const) {
			const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
			vi.spyOn(plugin, "loadData").mockResolvedValue(saved);
			await plugin.loadSettings();
			expect(Reflect.get(plugin.settings, "openHighlightsInLeftGroup")).toBe(expected);
		}
	});

	it("keeps automatic highlight-link copying for existing settings and defaults it off for fresh installs", async () => {
		const app = new App();
		const existing = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(existing, "loadData").mockResolvedValue({ linkTemplate: "{{link}}" });
		const persist = vi.spyOn(existing, "saveData").mockResolvedValue();
		await existing.loadSettings();
		expect(existing.settings.autoCopyHighlightLink).toBe(true);
		expect(existing.settings.linkTemplatePreset).toBe("custom");
		expect(existing.settings.pdfLinkOutputMode).toBe("clipboard");
		expect(persist).toHaveBeenCalledWith(existing.settings);

		const fresh = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(fresh, "loadData").mockResolvedValue(null);
		await fresh.loadSettings();
		expect(fresh.settings.autoCopyHighlightLink).toBe(false);
		expect(fresh.settings.linkTemplatePreset).toBe("destination");
		expect(fresh.settings.pdfLinkOutputMode).toBe("clipboard");

		const plain = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(plain, "loadData").mockResolvedValue({ linkTemplate: "{{link}}", linkTemplatePreset: "plain" });
		vi.spyOn(plain, "saveData").mockResolvedValue();
		await plain.loadSettings();
		expect(plain.settings.linkTemplatePreset).toBe("destination");
	});

	it("migrates invalid saved ink presets and persists the shared configuration", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		const saved = [
			{ tool: "marker", color: "blue", width: 18 },
			{ tool: "marker", color: "not-a-highlight", width: 8 },
		];
		vi.spyOn(plugin, "loadData").mockResolvedValue({ inkPresets: saved });
		const persist = vi.spyOn(plugin, "saveData").mockResolvedValue();
		await plugin.loadSettings();
		expect(plugin.settings.inkPresets[0]).toEqual(saved[0]);
		expect(plugin.settings.inkPresets[1]).toEqual(DEFAULT_SETTINGS.inkPresets[1]);
		expect(persist).toHaveBeenCalledWith(plugin.settings);
	});

	it("synchronizes and saves preset edits from the shared toolbar callback", async () => {
		const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		plugin.settings = { ...DEFAULT_SETTINGS, inkPresets: DEFAULT_SETTINGS.inkPresets.map((preset) => ({ ...preset })) };
		const persist = vi.spyOn(plugin, "saveData").mockResolvedValue();
		const sync = vi.fn();
		plugin["pdfInkPresetControls"].add(sync);
		const next = { tool: "marker", color: "green", width: 18 } as const;
		plugin.updateInkPreset(0, next);
		await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce());
		expect(plugin.settings.inkPresets[0]).toEqual(next);
		expect(sync).toHaveBeenCalledWith(plugin.settings.inkPresets);

		const highlight = { tool: "highlight", color: "green" } as const;
		plugin.updateInkPreset(1, highlight);
		await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
		expect(plugin.settings.inkPresets[1]).toEqual(highlight);
		expect(sync).toHaveBeenLastCalledWith(plugin.settings.inkPresets);
	});

	it("migrates the PDF output default from the previous auto-paste preference", async () => {
		for (const [autoPasteHighlightLink, expected] of [[true, "note"], [false, "clipboard"]] as const) {
			const plugin = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
			vi.spyOn(plugin, "loadData").mockResolvedValue({ autoPasteHighlightLink });
			const persist = vi.spyOn(plugin, "saveData").mockResolvedValue();

			await plugin.loadSettings();

			expect(plugin.settings.pdfLinkOutputMode).toBe(expected);
			expect(persist).toHaveBeenCalledOnce();
		}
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
		expect(plugin.settings.pdfLinkOutputMode).toBe("clipboard");
		expect(persist).toHaveBeenCalledOnce();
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

	it("defaults unlinked-anchor note flashing on and preserves a saved opt-out", async () => {
		const fresh = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(fresh, "loadData").mockResolvedValue({ autoCopyHighlightLink: false });
		await fresh.loadSettings();
		expect(fresh.settings.flashUnlinkedNoteOnHover).toBe(true);
		const optedOut = new HtmlPlusPlusPlugin(new App(), { id: "html-plus-plus", name: "HTML++" } as any);
		vi.spyOn(optedOut, "loadData").mockResolvedValue({ autoCopyHighlightLink: false, flashUnlinkedNoteOnHover: false });
		await optedOut.loadSettings();
		expect(optedOut.settings.flashUnlinkedNoteOnHover).toBe(false);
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
			.toEqual(["openHighlightsInLeftGroup", "tintOpenNoteAnchor", "showLinkedHighlightMarks", "linkedMarkPeekKey", "readablePreviewZoom", "noteHighlightFlash", "flashUnlinkedNoteOnHover"]);
		const paletteGroup = groups.find(({ heading }) => heading === "Highlight palette")!;
		expect(paletteGroup.items).toHaveLength(9);
		expect(paletteGroup.items?.filter((item) => item.name.endsWith("appearance"))).toHaveLength(4);
		expect(paletteGroup.items?.filter((item) => /^Green · slot 4 (meaning|appearance)$/.test(item.name))).toHaveLength(2);
expect(paletteGroup.items?.some((item) => /[ÃÂ]/.test(item.name))).toBe(false);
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
		expect(plugin.settings.flashUnlinkedNoteOnHover).toBe(true);
		await tab.setControlValue("flashUnlinkedNoteOnHover", false);
		expect(plugin.settings.flashUnlinkedNoteOnHover).toBe(false);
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