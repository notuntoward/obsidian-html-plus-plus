import { describe, it, expect, vi } from "vitest";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS, HtmlPlusPlusSettingTab } from "../src/main";
import { App, SettingDefinitionGroup, type TFile, type WorkspaceLeaf } from "obsidian";
import { MockNotice } from "commons/testing/obsidian-mock";
import { HtmlPlusPlusView } from "../src/view/html-view";

function setEmptyViewRegistry(app: App): void {
	Object.defineProperty(app, "viewRegistry", {
		configurable: true,
		value: { getTypeByExtension: () => undefined },
	});
}

describe("HTML++ plugin", () => {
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
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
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

	it("offers annotation undo only in an HTML++ view", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const undo = vi.spyOn(view, "undoLastAnnotationWrite").mockResolvedValue();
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
		const command = (plugin as unknown as {
			commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }>;
		}).commands.find(({ id }) => id === "undo-annotation-write");

		expect(command?.checkCallback?.(true)).toBe(false);
		activeView = view;
		expect(command?.checkCallback?.(true)).toBe(true);
		expect(undo).not.toHaveBeenCalled();
		expect(command?.checkCallback?.(false)).toBe(true);
		expect(undo).toHaveBeenCalledOnce();
	});

	it("uses declarative settings and persists link-template updates", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();

		const tab = new HtmlPlusPlusSettingTab(app, plugin);
		const defs = tab.getSettingDefinitions();
		expect(defs).toHaveLength(2);
		const group = defs[0] as SettingDefinitionGroup;
		expect(group.heading).toBe("HTML++");
		const captureGroup = defs[1] as SettingDefinitionGroup;
		expect(captureGroup.heading).toBe("Page capture");
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);

		await tab.setControlValue("linkTemplate", "{{link}}");
		expect(plugin.settings.linkTemplate).toBe("{{link}}");
	});
});