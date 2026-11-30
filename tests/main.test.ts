import { describe, it, expect, vi } from "vitest";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS, HtmlPlusPlusSettingTab } from "../src/main";
import { App, SettingDefinitionGroup, type WorkspaceLeaf } from "obsidian";
import { HtmlPlusPlusView } from "../src/view/html-view";

function setEmptyViewRegistry(app: App): void {
	Object.defineProperty(app, "viewRegistry", {
		configurable: true,
		value: { getTypeByExtension: () => undefined },
	});
}

describe("HTML++ plugin", () => {
	it("registers the file view, extensions, and Page Preview source", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);

		await plugin.onload();
		const registrations = plugin as HtmlPlusPlusPlugin & {
			registeredViews: string[];
			registeredExtensions: Array<{ extensions: string[]; viewType: string }>;
			hoverSources: string[];
		};
		expect(registrations.registeredViews).toContain("html-plus-plus");
		expect(registrations.registeredExtensions).toEqual([
			{ extensions: ["html", "htm"], viewType: "html-plus-plus" },
		]);
		expect(registrations.hoverSources).toContain("html-plus-plus");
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

	it("uses declarative settings and persists link-template updates", async () => {
		const app = new App();
		setEmptyViewRegistry(app);
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as any);
		await plugin.onload();

		const tab = new HtmlPlusPlusSettingTab(app, plugin);
		const defs = tab.getSettingDefinitions();
		expect(defs).toHaveLength(1);
		const group = defs[0] as SettingDefinitionGroup;
		expect(group.heading).toBe("HTML++");
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);

		await tab.setControlValue("linkTemplate", "{{link}}");
		expect(plugin.settings.linkTemplate).toBe("{{link}}");
	});
});