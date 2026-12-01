import {
	Notice,
	Platform,
	Plugin,
	PluginSettingTab,
	TFile,
	type App,
	type SettingDefinitionItem,
} from "obsidian";
import { readClipboardIn } from "commons/windows";
import { getRegisteredViewType } from "commons/workspace";
import {
	buildSafeFilename,
	CaptureUrlModal,
	type CaptureWindow,
	getAvailableCapturePath,
	getFullCapturePath,
	getActiveWebviewUrl,
	revealInFileManager,
	runCapture,
} from "./capture";
import { HtmlPlusPlusView } from "./view/html-view";
import { openExternalAnnotation } from "./view/external-link";
import { registerHtmlHoverPreviews } from "./view/hover-preview";
import { NoteDraftRecoveryModal, readNoteDrafts } from "./view/note-draft-recovery";

const VIEW_TYPE = "html-plus-plus";
const DEFAULT_LINK_TEMPLATE = '> "{{text}}"\n> {{link}}';

export interface HtmlPlusPlusSettings {
	ownHtmlExtension: boolean;
	linkTemplate: string;
	debugLogging: boolean;
	captureFolder: string;
	companionNote: boolean;
}

export const DEFAULT_SETTINGS: HtmlPlusPlusSettings = {
	ownHtmlExtension: true,
	linkTemplate: DEFAULT_LINK_TEMPLATE,
	debugLogging: false,
	captureFolder: "HTML++ Captures",
	companionNote: false,
};

export default class HtmlPlusPlusPlugin extends Plugin {
	settings: HtmlPlusPlusSettings = { ...DEFAULT_SETTINGS };
	private captureSession: { cancel: () => Promise<void> } | null = null;
	private lastCapturedFile: TFile | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		try {
			if (readNoteDrafts(this.app).length) {
				new Notice("HTML++ has unsaved note drafts. Use the Recover unsaved note drafts command to copy them.", 0);
			}
		} catch (error) {
			new Notice("HTML++ could not read saved note drafts: " + String(error), 0);
		}
		this.registerView(VIEW_TYPE, (leaf) => new HtmlPlusPlusView(leaf, this));
		this.addCommand({
			id: "recover-note-drafts",
			name: "Recover unsaved note drafts",
			callback: () => new NoteDraftRecoveryModal(this.app).open(),
		});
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
		this.addCommand({
			id: "edit-html-annotations",
			name: "Toggle SingleFile annotation editor",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) view.toggleEditorMode();
				return true;
			},
		});
		this.addCommand({
			id: "undo-annotation-write",
			name: "Undo last annotation write",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) void view.undoLastAnnotationWrite();
				return true;
			},
		});
		this.addCommand({
			id: "save-page",
			name: "Save page with SingleFile",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp) return false;
				if (!checking) void this.savePage();
				return true;
			},
		});
		this.addCommand({
			id: "cancel-save-page",
			name: "Cancel active page save",
			checkCallback: (checking) => {
				if (!this.captureSession) return false;
				if (!checking) this.cancelCapture();
				return true;
			},
		});
		this.addCommand({
			id: "reveal-last-capture",
			name: "Reveal last capture in file manager",
			checkCallback: (checking) => {
				if (!this.lastCapturedFile) return false;
				if (!checking) void this.revealLastCapture();
				return true;
			},
		});
		this.registerHoverLinkSource("html-plus-plus", { display: "HTML++", defaultMod: true });
		this.registerObsidianProtocolHandler("html-plus-plus", (params) => openExternalAnnotation(this.app, params));
		registerHtmlHoverPreviews(this);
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

	private async savePage(): Promise<void> {
		if (!Platform.isDesktopApp) {
			new Notice("HTML++ page capture is available in the desktop app only.");
			return;
		}

		const win = activeWindow as CaptureWindow;
		const activeUrl = getActiveWebviewUrl(win);
		let clipboardUrl = "";
		try {
			clipboardUrl = (await readClipboardIn(win)) ?? "";
		} catch {
			clipboardUrl = "";
		}

		const url = await new Promise<string | null>((resolve) => {
			new CaptureUrlModal(this.app, activeUrl, clipboardUrl, resolve).open();
		});
		if (!url) return;

		await this.captureUrl(url);
	}

	private async captureUrl(url: string): Promise<void> {
		let parsedUrl: URL;
		try {
			parsedUrl = new URL(url);
		} catch {
			new Notice("Enter a valid http:// or https:// page URL.");
			return;
		}
		if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
			new Notice("HTML++ can capture http:// and https:// pages only.");
			return;
		}

		const win = activeWindow as CaptureWindow;
		const folder = this.settings.captureFolder.trim().replace(/^\/+|\/+$/g, "");
		if (!folder) {
			new Notice("Configure a capture folder in HTML++ settings.");
			return;
		}
		if (!(await this.app.vault.adapter.exists(folder))) {
			await this.app.vault.adapter.mkdir(folder);
		}

		const filename = buildSafeFilename(parsedUrl);
		const capturePath = await getAvailableCapturePath(this.app, folder, filename);
		const fullFolderPath = getFullCapturePath(this.app, folder);
		const outputFilename = capturePath.slice(capturePath.lastIndexOf("/") + 1);

		new Notice("Capturing page with SingleFile...");
		try {
			this.captureSession = await runCapture(
				win,
				parsedUrl.toString(),
				fullFolderPath,
				outputFilename,
				(session) => {
					this.captureSession = session;
				},
			);
		} catch (error) {
			this.captureSession = null;
			const message = String(error);
			new Notice("HTML++ could not capture the page: " + message);
			return;
		}

		this.captureSession = null;
		const file = this.app.vault.getAbstractFileByPath(capturePath);
		if (!(file instanceof TFile)) {
			new Notice("SingleFile finished, but HTML++ could not open the captured file.");
			return;
		}
		this.lastCapturedFile = file;

		if (this.settings.companionNote) {
			await this.createCompanionNote(file, parsedUrl);
		}
		new Notice(`Captured page: ${capturePath}`);
	}

	private async createCompanionNote(file: TFile, url: URL): Promise<void> {
		const notePath = file.path.replace(/\.html$/i, ".md");
		const companion = await this.app.vault.create(
			notePath,
			`# ${file.basename}\n\nCaptured source: ${url.toString()}\n\n![[${file.path}]]\n`,
		);
		await this.app.fileManager.processFrontMatter(companion, (frontmatter: Record<string, unknown>) => {
			frontmatter["html_capture"] = file.path;
			frontmatter["source"] = url.toString();
			frontmatter["captured"] = new Date().toISOString();
		});
	}

	private cancelCapture(): void {
		const session = this.captureSession;
		this.captureSession = null;
		if (session) void session.cancel();
		new Notice("Page capture cancellation requested.");
	}

	private async revealLastCapture(): Promise<void> {
		if (!this.lastCapturedFile) return;
		const fullPath = getFullCapturePath(this.app, this.lastCapturedFile.path);
		try {
			const win = activeWindow as CaptureWindow;
			await revealInFileManager(win, fullPath);
		} catch (error) {
			new Notice("HTML++ could not reveal the capture: " + String(error));
		}
	}

	private registerHtmlExtensions(): void {
		if (!this.settings.ownHtmlExtension) return;
		const availableExtensions: string[] = [];
		for (const extension of ["html", "htm"]) {
			const currentOwner = getRegisteredViewType(this.app, extension);
			if (currentOwner && currentOwner !== VIEW_TYPE) {
				new Notice(`HTML++ cannot open .${extension} files because "${currentOwner}" already owns that extension. Disable the other view and reload Obsidian to use HTML++ for .${extension} files.`);
			} else if (!currentOwner) {
				availableExtensions.push(extension);
			}
		}
		if (availableExtensions.length) this.registerExtensions(availableExtensions, VIEW_TYPE);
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
			{
				type: "group",
				heading: "Page capture",
				items: [
					{
						name: "Capture folder",
						desc: "Vault folder where HTML++ saves SingleFile captures.",
						control: { type: "text", key: "captureFolder" },
					},
					{
						name: "Create companion Markdown note",
						desc: "Add frontmatter linking the capture to its source URL.",
						control: { type: "toggle", key: "companionNote" },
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
