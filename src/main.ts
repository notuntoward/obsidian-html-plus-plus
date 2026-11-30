import { Notice, Plugin, PluginSettingTab, type App, type SettingDefinitionItem } from "obsidian";
import { getRegisteredViewType } from "commons/workspace";
import { HtmlPlusPlusView } from "./view/html-view";

const VIEW_TYPE = "html-plus-plus";
const DEFAULT_LINK_TEMPLATE = '> "{{text}}"\n> {{link}}';

export interface HtmlPlusPlusSettings {
	ownHtmlExtension: boolean;
	linkTemplate: string;
	debugLogging: boolean;
}

export const DEFAULT_SETTINGS: HtmlPlusPlusSettings = {
	ownHtmlExtension: true,
	linkTemplate: DEFAULT_LINK_TEMPLATE,
	debugLogging: false,
};

export default class HtmlPlusPlusPlugin extends Plugin {
	settings: HtmlPlusPlusSettings = { ...DEFAULT_SETTINGS };

	async onload(): Promise<void> {
		await this.loadSettings();
		this.registerView(VIEW_TYPE, (leaf) => new HtmlPlusPlusView(leaf, this));
		this.addCommand({
			id: "find-in-html",
			name: "Find in HTML view",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) view.openFind();
				return true;
			},
		});
		this.registerHoverLinkSource("html-plus-plus", { display: "HTML++", defaultMod: true });
		this.registerHtmlExtensions();
		this.addSettingTab(new HtmlPlusPlusSettingTab(this.app, this));
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Partial<HtmlPlusPlusSettings> | null;
		this.settings = { ...DEFAULT_SETTINGS, ...saved };
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private registerHtmlExtensions(): void {
		if (!this.settings.ownHtmlExtension) return;
		const currentOwner = getRegisteredViewType(this.app, "html");
		if (currentOwner && currentOwner !== VIEW_TYPE) {
			new Notice(`HTML++ is taking ownership of .html from "${currentOwner}". Disable the other view if this was unexpected.`);
		}
		this.registerExtensions(["html", "htm"], VIEW_TYPE);
	}
}

export class HtmlPlusPlusSettingTab extends PluginSettingTab {
	plugin: HtmlPlusPlusPlugin;

	constructor(app: App, plugin: HtmlPlusPlusPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: "group",
				heading: "HTML++",
				items: [
					{
						name: "Open HTML snapshots in HTML++",
						desc: "HTML++ takes ownership of .html and .htm files. Reload Obsidian after changing this setting.",
						control: { type: "toggle", key: "ownHtmlExtension" },
					},
					{
						name: "Annotation link template",
						desc: "Available variables: {{link}}, {{linkWithDisplay}}, {{text}}, {{color}}, {{colorName}}, {{file.basename}}, {{title}}, {{url}}, {{id}}.",
						control: { type: "text", key: "linkTemplate" },
					},
					{
						name: "Debug logging",
						desc: "Enable additional HTML++ diagnostics.",
						control: { type: "toggle", key: "debugLogging" },
					},
				],
			},
		];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const previousOwnership = this.plugin.settings.ownHtmlExtension;
		await super.setControlValue(key, value);
		await this.plugin.saveSettings();
		if (
			key === "ownHtmlExtension" &&
			typeof value === "boolean" &&
			value !== previousOwnership
		) {
			new Notice("Reload Obsidian for the HTML file ownership change to take effect.");
		}
	}
}
