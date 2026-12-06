import {
	Notice,
	MarkdownView,
	Platform,
	Plugin,
	PluginSettingTab,
	TFile,
	type App,
	type SettingDefinitionItem,
	type SettingGroupItem,
	type WorkspaceLeaf,
} from "obsidian";
import { onEachDocument, readClipboardIn } from "commons/windows";
import { HIGHLIGHT_PALETTE, type HighlightColorName } from "commons/color";
import { getActiveLeafInFocusedWindow, getRegisteredViewType, openFileInLeaf } from "commons/workspace";
import {
	CaptureUrlModal,
	createCaptureFolderPicker,
	type CaptureRequest,
	type CaptureSession,
	type CaptureWindow,
	getAvailableCapturePath,
	getFullCapturePath,
	getActiveWebviewUrl,
	prepareCapture,
	getCaptureDiagnostics,
	revealInFileManager,
} from "./capture";
import { HtmlPlusPlusView } from "./view/html-view";
import {
	anySlotCopies,
	COPY_PRESETS,
	isLinkTemplatePreset,
	LINK_TEMPLATE_PRESETS,
	isSlotAutoCopyOverride,
	isSlotCopyPresetOverride,
	presetUsesDisplay,
	SLOT_AUTO_COPY_KEYS,
	SLOT_COPY_PRESET_KEYS,
	type LinkTemplatePreset,
	type SlotAutoCopyOverride,
	type SlotAutoCopySettingKey,
	type SlotCopyPresetOverride,
	type SlotCopyPresetSettingKey,
} from "./view/copy-presets";
import { openExternalAnnotation } from "./view/external-link";
import { registerHtmlHoverPreviews } from "./view/hover-preview";
import { AnnotationSuggest } from "./view/annotation-suggest";
import { registerAnnotationEmbeds } from "./view/annotation-embed";
import { isNoteHighlightFlash, type NoteHighlightFlash } from "./view/navigation";
import { NoteDraftRecoveryModal, readNoteDrafts, removeNoteDraft, type NoteDraft } from "./view/note-draft-recovery";
import {
	DEFAULT_HIGHLIGHT_SLOT_APPEARANCES,
	DEFAULT_HIGHLIGHT_SLOT_LABELS,
	HIGHLIGHT_SLOT_APPEARANCE_KEYS,
	HIGHLIGHT_SLOT_LABEL_KEYS,
	HIGHLIGHT_SLOT_ORDER,
	type HighlightSlotAppearanceSettingKey,
	type HighlightSlotLabelSettingKey,
} from "./view/annotation-toolbar";

const VIEW_TYPE = "html-plus-plus";

interface InternalHotkeyManager {
	baked: boolean;
	bakedHotkeys: unknown[];
	bakedIds: string[];
	bake(this: InternalHotkeyManager): void;
}

function isInternalHotkeyManager(value: unknown): value is InternalHotkeyManager {
	return typeof value === "object" && value !== null &&
		"baked" in value && typeof value.baked === "boolean" &&
		"bakedHotkeys" in value && Array.isArray(value.bakedHotkeys) &&
		"bakedIds" in value && Array.isArray(value.bakedIds) &&
		"bake" in value && typeof value.bake === "function";
}

export interface HtmlPlusPlusSettings
	extends Record<HighlightSlotLabelSettingKey, string>, Record<HighlightSlotAppearanceSettingKey, string>,
	Record<SlotCopyPresetSettingKey, SlotCopyPresetOverride>, Record<SlotAutoCopySettingKey, SlotAutoCopyOverride> {
	ownHtmlExtension: boolean;
	linkTemplate: string;
	linkTemplatePreset: LinkTemplatePreset;
	linkDisplayTemplates: Partial<Record<LinkTemplatePreset, string>>;
	defaultHighlightColor: HighlightColorName;
	autoCopyHighlightLink: boolean;
	autoFocusPasteTarget: boolean;
	autoPasteHighlightLink: boolean;
	tintOpenNoteAnchor: boolean;
	noteHighlightFlash: NoteHighlightFlash;
	cleanupDesktopPreview: boolean;
	debugLogging: boolean;
	captureFolder: string;
	autoPrepareCapture: boolean;
	companionNote: boolean;
}

export const DEFAULT_SETTINGS: HtmlPlusPlusSettings = {
	ownHtmlExtension: true,
	linkTemplate: LINK_TEMPLATE_PRESETS.quote,
	linkTemplatePreset: "destination",
	linkDisplayTemplates: {},
	defaultHighlightColor: "yellow",
	highlightLabelPink: DEFAULT_HIGHLIGHT_SLOT_LABELS.pink,
	highlightLabelYellow: DEFAULT_HIGHLIGHT_SLOT_LABELS.yellow,
	highlightLabelBlue: DEFAULT_HIGHLIGHT_SLOT_LABELS.blue,
	highlightLabelGreen: DEFAULT_HIGHLIGHT_SLOT_LABELS.green,
	highlightAppearancePink: DEFAULT_HIGHLIGHT_SLOT_APPEARANCES.pink,
	highlightAppearanceYellow: DEFAULT_HIGHLIGHT_SLOT_APPEARANCES.yellow,
	highlightAppearanceBlue: DEFAULT_HIGHLIGHT_SLOT_APPEARANCES.blue,
	highlightAppearanceGreen: DEFAULT_HIGHLIGHT_SLOT_APPEARANCES.green,
	slotCopyPresetPink: "default",
	slotCopyPresetYellow: "default",
	slotCopyPresetBlue: "default",
	slotCopyPresetGreen: "default",
	slotAutoCopyPink: "default",
	slotAutoCopyYellow: "default",
	slotAutoCopyBlue: "default",
	slotAutoCopyGreen: "default",
	autoCopyHighlightLink: false,
	autoFocusPasteTarget: false,
	autoPasteHighlightLink: false,
	tintOpenNoteAnchor: true,
	noteHighlightFlash: "both",
	cleanupDesktopPreview: true,
	debugLogging: false,
	captureFolder: "HTML++ Captures",
	autoPrepareCapture: false,
	companionNote: false,
};

export default class HtmlPlusPlusPlugin extends Plugin {
	getCaptureDiagnostics(): ReturnType<typeof getCaptureDiagnostics> {
		return getCaptureDiagnostics();
	}

	settings: HtmlPlusPlusSettings = { ...DEFAULT_SETTINGS };
	private captureSession: CaptureSession | null = null;
	private lastCapturedFile: TFile | null = null;
	private lastMarkdownTarget: { leaf: WorkspaceLeaf; path: string } | null = null;

	/** The Markdown editor the user most recently worked in; Auto-focus and Auto-paste never choose another one. */
	recentMarkdownTarget(): { leaf: WorkspaceLeaf; path: string } | null {
		return this.lastMarkdownTarget;
	}

	refreshCopyControls(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshCopyControls();
		}
	}

	async onload(): Promise<void> {
		this.register(() => { if (this.captureSession) void this.captureSession.cancel(); });
		await this.loadSettings();
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			if (leaf?.view instanceof MarkdownView && leaf.view.file) {
				this.lastMarkdownTarget = { leaf, path: leaf.view.file.path };
			}
		}));
		try {
			if (readNoteDrafts(this.app).length) {
				new Notice("HTML++ has unsaved note drafts. Use Recover unsaved note drafts to restore them to their notes.", 0);
			}
		} catch (error) {
			new Notice("HTML++ could not read saved note drafts: " + String(error), 0);
		}
		this.registerView(VIEW_TYPE, (leaf) => new HtmlPlusPlusView(leaf, this));
		onEachDocument(this, "keydown", (event) => {
			const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
			if (!view || view.containerEl.ownerDocument !== event.currentTarget) return;
			if (event.target !== view.containerEl.ownerDocument.body &&
				!event.composedPath().includes(view.containerEl)) return;
			view.handleAnnotationHistoryKeydown(event);
		}, true);
		registerAnnotationEmbeds(this);
		this.addCommand({
			id: "recover-note-drafts",
			name: "Recover unsaved note drafts",
			callback: () => this.recoverNoteDrafts(),
		});
		this.addCommand({
			id: "insert-annotation-link",
			name: "Insert annotation link",
			callback: () => {
				const view = this.app.workspace.getActiveViewOfType(MarkdownView);
				if (!view?.file) {
					new Notice("HTML++ can insert annotation links only from a Markdown editor.");
					return;
				}
				new AnnotationSuggest(this.app).open(view.editor, view.file);
			},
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
		for (const direction of ["in", "out"] as const) {
			this.addCommand({
				id: `zoom-${direction}-html-view`,
				name: `Zoom ${direction} HTML view`,
				checkCallback: (checking) => {
					const view = getActiveLeafInFocusedWindow(this.app)?.view;
					if (!(view instanceof HtmlPlusPlusView)) return false;
					if (!checking) view.annotationActions[direction === "in" ? "zoomIn" : "zoomOut"]();
					return true;
				},
			});
		}
		this.addCommand({
			id: "toggle-annotation-sidebar",
			name: "Toggle annotations and backlinks",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) view.annotationActions.sidebar();
				return true;
			},
		});
		for (const color of HIGHLIGHT_PALETTE) {
			this.addCommand({
				id: `highlight-selection-${color.name}`,
				name: `Highlight selection ${color.label.toLowerCase()}`,
				checkCallback: (checking) => {
					const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
					if (!view) return false;
					if (!checking) void view.annotationActions.highlight(color.name);
					return true;
				},
			});
		}
		this.addCommand({
			id: "highlight-selection-default",
			name: "Highlight selection with default color",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) void view.annotationActions.highlight(this.settings.defaultHighlightColor);
				return true;
			},
		});
		for (const direction of ["next", "previous"] as const) {
			this.addCommand({
				id: `${direction}-annotation`,
				name: `${direction === "next" ? "Next" : "Previous"} saved annotation`,
				checkCallback: (checking) => {
					const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
					if (!view) return false;
					if (!checking) view.navigateAnnotation(direction);
					return true;
				},
			});
		}
		this.addCommand({
			id: "undo-annotation-write",
			name: "Undo snapshot edit",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) view.annotationActions.undo();
				return true;
			},
		});
		this.addCommand({
			id: "redo-annotation-write",
			name: "Redo snapshot edit",
			checkCallback: (checking) => {
				const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
				if (!view) return false;
				if (!checking) view.annotationActions.redo();
				return true;
			},
		});
		this.addCommand({
			id: "save-web-page-as-html",
			name: "Save web page as HTML",
			checkCallback: (checking) => {
				if (!Platform.isDesktopApp) return false;
				if (!checking) void this.saveWebPageAsHtml();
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
		this.prioritizeZoomHotkeys();
		this.addSettingTab(new HtmlPlusPlusSettingTab(this.app, this));
	}

	private prioritizeZoomHotkeys(): void {
		const managerValue: unknown = Reflect.get(this.app, "hotkeyManager");
		if (!isInternalHotkeyManager(managerValue)) {
			new Notice("HTML++ could not prioritize zoom shortcuts because Obsidian's hotkey internals changed.");
			return;
		}
		const manager = managerValue;
		const originalBakeValue: unknown = manager.bake.bind(manager);
		if (typeof originalBakeValue !== "function") {
			new Notice("HTML++ could not prioritize zoom shortcuts because Obsidian's hotkey internals changed.");
			return;
		}
		const originalBake = originalBakeValue as () => void;
		originalBake();
		const zoomCommandIds = new Set([
			`${this.manifest.id}:zoom-in-html-view`,
			`${this.manifest.id}:zoom-out-html-view`,
		]);
		const app = this.app;
		let normalBindings: Array<{ id: string; hotkey: unknown }> | undefined;
		// Obsidian runs the first matching command, so prioritize only while an HTML++ leaf is active.
		const prioritizedBake: InternalHotkeyManager["bake"] = function (this: InternalHotkeyManager): void {
			const rebuild = !this.baked;
			originalBake();
			const bindings = this.bakedIds.map((id, index) => ({
				id,
				hotkey: this.bakedHotkeys[index],
			}));
			if (rebuild || !normalBindings) normalBindings = bindings;
			const prioritizeZoom = getActiveLeafInFocusedWindow(app)?.view instanceof HtmlPlusPlusView;
			const orderedBindings = prioritizeZoom
				? [
					...normalBindings.filter(({ id }) => zoomCommandIds.has(id)),
					...normalBindings.filter(({ id }) => !zoomCommandIds.has(id)),
				]
				: normalBindings;
			this.bakedIds = orderedBindings.map(({ id }) => id);
			this.bakedHotkeys = orderedBindings.map(({ hotkey }) => hotkey);
		};
		manager.bake = prioritizedBake;
		manager.baked = false;
		manager.bake();
		this.register(() => {
			if (manager.bake !== prioritizedBake) return;
			manager.bake = originalBake;
			manager.baked = false;
			manager.bake();
		});
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Partial<HtmlPlusPlusSettings> | null;
		this.settings = { ...DEFAULT_SETTINGS, ...saved };
		let shouldSave = false;
		if (!isNoteHighlightFlash(this.settings.noteHighlightFlash)) {
			this.settings.noteHighlightFlash = DEFAULT_SETTINGS.noteHighlightFlash;
			new Notice("HTML++ reset an invalid note and highlight flash setting.");
			shouldSave = true;
		}
		if (saved && saved.autoCopyHighlightLink === undefined) {
			this.settings.autoCopyHighlightLink = true;
			shouldSave = true;
		} else if (typeof this.settings.autoCopyHighlightLink !== "boolean") {
			this.settings.autoCopyHighlightLink = DEFAULT_SETTINGS.autoCopyHighlightLink;
			new Notice("HTML++ reset an invalid automatic highlight-link setting.");
			shouldSave = true;
		}
		if (typeof this.settings.cleanupDesktopPreview !== "boolean") {
			this.settings.cleanupDesktopPreview = DEFAULT_SETTINGS.cleanupDesktopPreview;
			new Notice("HTML++ reset an invalid desktop cleanup preview setting.");
			shouldSave = true;
		}
		if (saved && saved.linkTemplatePreset === undefined) {
			// Installs from before presets copied with their custom template; keep that output.
			this.settings.linkTemplatePreset = "custom";
		} else if ((this.settings.linkTemplatePreset as string) === "plain") {
			// Plain link duplicated Destination and was retired.
			this.settings.linkTemplatePreset = "destination";
			shouldSave = true;
		} else if (!isLinkTemplatePreset(this.settings.linkTemplatePreset)) {
			this.settings.linkTemplatePreset = DEFAULT_SETTINGS.linkTemplatePreset;
			new Notice("HTML++ reset an invalid copy preset to Destination.");
			shouldSave = true;
		}
		const displayTemplates = this.settings.linkDisplayTemplates;
		if (!displayTemplates || typeof displayTemplates !== "object" || Array.isArray(displayTemplates) ||
			Object.entries(displayTemplates).some(([key, value]) => !isLinkTemplatePreset(key) || typeof value !== "string")) {
			this.settings.linkDisplayTemplates = {};
			new Notice("HTML++ reset invalid link display text settings.");
			shouldSave = true;
		} else this.settings.linkDisplayTemplates = { ...displayTemplates };
		for (const key of ["autoFocusPasteTarget", "autoPasteHighlightLink"] as const) {
			if (typeof this.settings[key] !== "boolean") {
				this.settings[key] = DEFAULT_SETTINGS[key];
				shouldSave = true;
			}
		}
		let resetSlotSettings = false;
		for (const { name } of HIGHLIGHT_PALETTE) {
			const labelKey = HIGHLIGHT_SLOT_LABEL_KEYS[name];
			const appearanceKey = HIGHLIGHT_SLOT_APPEARANCE_KEYS[name];
			const label = this.settings[labelKey];
			if (typeof label !== "string" || !label.trim() || label.trim().length > 40) {
				this.settings[labelKey] = DEFAULT_HIGHLIGHT_SLOT_LABELS[name];
				resetSlotSettings = true;
			}
			if (this.settings[appearanceKey] !== "singlefile-default") {
				this.settings[appearanceKey] = DEFAULT_HIGHLIGHT_SLOT_APPEARANCES[name];
				resetSlotSettings = true;
			}
			const presetKey = SLOT_COPY_PRESET_KEYS[name];
			if ((this.settings[presetKey] as string) === "plain") {
				this.settings[presetKey] = "destination";
				shouldSave = true;
			} else if (!isSlotCopyPresetOverride(this.settings[presetKey])) {
				this.settings[presetKey] = "default";
				resetSlotSettings = true;
			}
			const autoKey = SLOT_AUTO_COPY_KEYS[name];
			if (!isSlotAutoCopyOverride(this.settings[autoKey])) {
				this.settings[autoKey] = "default";
				resetSlotSettings = true;
			}
		}
		if (!HIGHLIGHT_PALETTE.some(({ name }) => name === this.settings.defaultHighlightColor)) {
			this.settings.defaultHighlightColor = DEFAULT_SETTINGS.defaultHighlightColor;
			new Notice("HTML++ reset an invalid default highlight color to yellow.");
			shouldSave = true;
		}
		if (resetSlotSettings) {
			new Notice("HTML++ reset invalid highlight slot settings.");
			shouldSave = true;
		}
		if (shouldSave) await this.saveData(this.settings);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private async saveWebPageAsHtml(): Promise<void> {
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

		const modal = new CaptureUrlModal(
			this.app,
			activeUrl,
			clipboardUrl,
			this.settings.captureFolder,
			this.settings.autoPrepareCapture,
			(url) => {
				if (this.captureSession) void this.captureSession.cancel();
				const session = prepareCapture(win, url);
				this.captureSession = session;
				void session.result.then(
					() => { if (this.captureSession === session) this.captureSession = null; },
					() => { if (this.captureSession === session) this.captureSession = null; },
				);
				return session;
			},
			async (request) => {
				const file = await this.captureUrl(request);
				return {
					filename: file.name,
					folder: file.parent?.path ?? "",
					open: async () => {
						await openFileInLeaf(this.app, file, {
							newLeaf: "tab", reuseExisting: false, preferredWindow: win,
						});
					},
					reveal: async () => {
						const fullPath = getFullCapturePath(this.app, file.path);
						await revealInFileManager(win, fullPath);
					},
				};
			},
		);
		modal.open();
	}

	private async captureUrl(request: CaptureRequest): Promise<TFile> {
		let parsedUrl: URL;
		let file: TFile;
		try {
			parsedUrl = new URL(request.url);
		} catch {
			throw new Error("Enter a valid http:// or https:// page URL.");
		}
		if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
			throw new Error("HTML++ can capture http:// and https:// pages only.");
		}

		try {
			const folder = request.folder;
			if (folder && !(await this.app.vault.adapter.exists(folder))) {
				await this.app.vault.createFolder(folder);
			}
			const capturePath = await getAvailableCapturePath(this.app, folder, request.filename);
			file = await this.app.vault.create(capturePath, request.content);
		} catch (error) {
			throw new Error("HTML++ could not capture the page: " + String(error));
		}
		this.lastCapturedFile = file;
		if (this.settings.companionNote) {
			void this.createCompanionNote(file, parsedUrl).catch((error: unknown) => {
				new Notice("Page saved, but HTML++ could not create the companion note: " + String(error));
			});
		}
		return file;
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

	private async recoverNoteDrafts(): Promise<void> {
		let drafts: NoteDraft[];
		try {
			drafts = readNoteDrafts(this.app);
		} catch (error) {
			new Notice("HTML++ could not read saved note drafts: " + String(error), 0);
			return;
		}
		if (!drafts.length) {
			new Notice("There are no saved HTML++ note drafts to restore.");
			return;
		}

		let restored = 0;
		const unresolved: NoteDraft[] = [];
		const byNote = new Map<string, NoteDraft[]>();
		for (const draft of drafts) {
			const key = JSON.stringify([draft.path, draft.noteId]);
			byNote.set(key, [...(byNote.get(key) ?? []), draft]);
		}
		for (const draftsForNote of byNote.values()) {
			if (new Set(draftsForNote.map((draft) => draft.text)).size > 1) {
				unresolved.push(...draftsForNote);
				new Notice(`HTML++ found conflicting saved drafts for note ${draftsForNote[0].noteId} in ${draftsForNote[0].path}.`);
				continue;
			}
			const draft = draftsForNote[0];
			try {
				const file = this.app.vault.getAbstractFileByPath(draft.path);
				if (!(file instanceof TFile)) throw new Error("The snapshot file no longer exists.");
				await openFileInLeaf(this.app, file, { newLeaf: "tab", reuseExisting: true });
				const view = this.findHtmlView(draft.path);
				if (!view) throw new Error("HTML++ could not open the snapshot view.");
				await view.restoreUnsavedNoteDraft(draft);
				restored++;
				for (const duplicate of draftsForNote.slice(1)) {
					try {
						removeNoteDraft(this.app, duplicate.token, duplicate.text);
					} catch (error) {
						unresolved.push(duplicate);
						new Notice(`HTML++ could not remove a duplicate recovery copy for note ${draft.noteId}: ${String(error)}`, 0);
					}
				}
			} catch (error) {
				unresolved.push(...draftsForNote);
				new Notice(`HTML++ could not restore note ${draft.noteId} in ${draft.path}: ${String(error)}`, 0);
			}
		}
		if (restored) {
			new Notice(`Recovered and saved ${restored} unsaved note draft${restored === 1 ? "" : "s"}.`);
		}
		if (unresolved.length) new NoteDraftRecoveryModal(this.app, unresolved, false).open();
	}

	private findHtmlView(path: string): HtmlPlusPlusView | undefined {
		return this.app.workspace.getLeavesOfType(VIEW_TYPE)
			.map((leaf) => leaf.view)
			.find((view): view is HtmlPlusPlusView => view instanceof HtmlPlusPlusView && view.file?.path === path);
	}

	private cancelCapture(): void {
		const session = this.captureSession;
		this.captureSession = null;
		if (session) void session.cancel();
		new Notice("Page capture cancellation requested.");
	}

	private async revealLastCapture(): Promise<void> {
		if (!this.lastCapturedFile) return;
		try {
			const fullPath = getFullCapturePath(this.app, this.lastCapturedFile.path);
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
				heading: "Viewing",
				items: [
					{
						name: "Open HTML snapshots in HTML++",
						desc: "HTML++ takes ownership of .html and .htm files. Reload Obsidian after changing this setting.",
						control: { type: "toggle", key: "ownHtmlExtension" },
					},
					{
						name: "Use desktop-width preview during cleanup",
						desc: "Render at least 1440 px wide and scale to fit while Remove or Keep is active, revealing desktop-only content. Exiting cleanup restores the pane view; the preview does not change saved HTML.",
						control: { type: "toggle", key: "cleanupDesktopPreview" },
					},
				],
			},
			{
				type: "group",
				heading: "Notes and highlights",
				items: [
					{
						name: "Tint an open note's anchor",
						desc: "Show a faint tint in the note's color on its attached region while the note is open.",
						control: { type: "toggle", key: "tintOpenNoteAnchor" },
					},
					{
						name: "Linked note and highlight flashing",
						desc: "Show the relationship when opening or hovering over a linked note or highlight. Navigation to a highlight still flashes its destination.",
						control: {
							type: "dropdown",
							key: "noteHighlightFlash",
							options: {
								none: "No flash",
								highlight: "Flash link when note opens",
								note: "Flash note when link opens",
								both: "Flash both",
							},
						},
					},
				],
			},
			{
				type: "group",
				heading: "Copying and links",
				items: [
					{
						name: "Copy preset",
						desc: "What Copy puts on the clipboard. The toolbar's Copy chevron changes this too; choosing a preset never copies.",
						control: {
							type: "dropdown",
							key: "linkTemplatePreset",
							options: Object.fromEntries(Object.entries(COPY_PRESETS).map(([id, { label }]) => [id, label])),
						},
					},
					{
						name: "Link display text",
						desc: "Text shown for this preset's link ({{linkWithDisplay}}). Leave empty for the preset default. Variables: {{text}}, {{quote}}, {{colorName}}, {{colorLabel}}, {{file.basename}}, {{title}}, {{url}}, {{id}}.",
						visible: () => presetUsesDisplay(this.plugin.settings.linkTemplatePreset),
						control: { type: "text", key: "linkDisplayTemplate" },
					},
					{
						name: "Annotation link template",
						desc: "Available variables: {{destination}}, {{link}}, {{linkWithDisplay}}, {{display}}, {{text}}, {{quote}}, {{color}}, {{colorName}}, {{colorLabel}}, {{file.basename}}, {{title}}, {{url}}, {{id}}.",
						visible: () => this.plugin.settings.linkTemplatePreset === "custom",
						control: { type: "text", key: "linkTemplate" },
					},
					{
						name: "Copy link after highlighting",
						desc: "Auto-copy: copy the active preset only after a highlight is saved. Existing installs keep their previous behavior; new installs leave the clipboard unchanged.",
						control: { type: "toggle", key: "autoCopyHighlightLink" },
					},
					{
						name: "Focus the last Markdown note after copying",
						desc: "Auto-focus: after Auto-copy (global or a slot override), focus the Markdown editor you last worked in. Nothing happens if that note was closed or now shows another file.",
						visible: () => anySlotCopies(this.plugin.settings),
						control: { type: "toggle", key: "autoFocusPasteTarget" },
					},
					{
						name: "Paste into the last Markdown note after copying",
						desc: "Auto-paste: after Auto-copy (global or a slot override), insert the copied text at the cursor of the Markdown editor you last worked in. Nothing is pasted if that note was closed or now shows another file.",
						visible: () => anySlotCopies(this.plugin.settings),
						control: { type: "toggle", key: "autoPasteHighlightLink" },
					},
				],
			},
			{
				type: "group",
				heading: "Highlight palette",
				items: [
					{
						name: "Default highlight color",
						desc: "Color used by the default highlight and copy selection link commands.",
						control: {
							type: "dropdown",
							key: "defaultHighlightColor",
							options: Object.fromEntries(HIGHLIGHT_PALETTE.map(({ name, label }) => [name, label])),
						},
					},
					...HIGHLIGHT_SLOT_ORDER.flatMap((color, index): SettingGroupItem[] => {
						const labelKey = HIGHLIGHT_SLOT_LABEL_KEYS[color];
						const appearanceKey = HIGHLIGHT_SLOT_APPEARANCE_KEYS[color];
						const label = DEFAULT_HIGHLIGHT_SLOT_LABELS[color];
						return [
							{
								name: `${label} · slot ${index + 1} meaning`,
								desc: "Editable name for this fixed SingleFile color slot.",
								control: { type: "text" as const, key: labelKey },
							},
							{
								name: `${label} · slot ${index + 1} appearance`,
								desc: "The stock appearance is fixed; existing snapshot colors are never rewritten.",
								control: {
									type: "dropdown" as const,
									key: appearanceKey,
									options: { "singlefile-default": `SingleFile default: ${label}` },
								},
							},
							{
								name: `${label} · slot ${index + 1} copy after highlighting`,
								desc: "Override Copy link after highlighting for this slot. Copying from an existing highlight still uses the Copy preset.",
								control: {
									type: "dropdown" as const,
									key: SLOT_AUTO_COPY_KEYS[color],
									options: { default: "Use global setting", on: "Always copy", off: "Never copy" },
								},
							},
							{
								name: `${label} · slot ${index + 1} copy preset`,
								desc: "Preset copied after highlighting with this slot.",
								control: {
									type: "dropdown" as const,
									key: SLOT_COPY_PRESET_KEYS[color],
									options: {
										default: "Use the Copy preset",
										...Object.fromEntries(Object.entries(COPY_PRESETS).map(([id, { label: presetLabel }]) => [id, presetLabel])),
									},
								},
							},
						];
					}),
				],
			},
			{
				type: "group",
				heading: "Page capture",
				items: [
					{
						name: "Capture folder",
						desc: "Default vault folder for saved captures. Leave empty for the vault root.",
						render: (setting) => {
							const picker = createCaptureFolderPicker(
								this.app, setting.controlEl, this.plugin.settings.captureFolder, "Capture folder",
								(value) => {
									void this.setControlValue("captureFolder", value).catch((error: unknown) => {
										new Notice("HTML++ could not save the capture folder setting: " + String(error));
									});
								},
							);
							return () => picker.destroy();
						},
					},
					{
						name: "Prepare pages automatically",
						desc: "Start loading a valid URL in the capture dialog without selecting Prepare. Websites may be contacted immediately.",
						control: { type: "toggle", key: "autoPrepareCapture" },
					},
					{
						name: "Create companion Markdown note",
						desc: "Add frontmatter linking the capture to its source URL.",
						control: { type: "toggle", key: "companionNote" },
					},
				],
			},
			{
				type: "group",
				heading: "Advanced",
				items: [
					{
						name: "Debug logging",
						desc: "Enable additional HTML++ diagnostics.",
						control: { type: "toggle", key: "debugLogging" },
					},
				],
			},
		];
	}

	getControlValue(key: string): unknown {
		if (key === "linkDisplayTemplate") {
			return this.plugin.settings.linkDisplayTemplates[this.plugin.settings.linkTemplatePreset] ?? "";
		}
		return super.getControlValue(key);
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		if (key === "linkDisplayTemplate") {
			if (typeof value !== "string") return;
			const preset = this.plugin.settings.linkTemplatePreset;
			const templates = { ...this.plugin.settings.linkDisplayTemplates };
			if (value.trim()) templates[preset] = value;
			else delete templates[preset];
			this.plugin.settings.linkDisplayTemplates = templates;
			await this.plugin.saveSettings();
			return;
		}
		const slotPresetSetting = Object.values(SLOT_COPY_PRESET_KEYS).some((candidate) => candidate === key);
		const slotAutoSetting = Object.values(SLOT_AUTO_COPY_KEYS).some((candidate) => candidate === key);
		if ((slotPresetSetting && !isSlotCopyPresetOverride(value)) || (slotAutoSetting && !isSlotAutoCopyOverride(value))) {
			new Notice("Choose one of the listed slot copy options.");
			return;
		}
		if (key === "linkTemplatePreset" && !isLinkTemplatePreset(value)) {
			new Notice("Choose one of the listed copy presets.");
			return;
		}
		if (key === "noteHighlightFlash" && !isNoteHighlightFlash(value)) {
			new Notice("Choose one of the listed note and highlight flash options.");
			return;
		}
		const labelSetting = Object.values(HIGHLIGHT_SLOT_LABEL_KEYS).some((candidate) => candidate === key);
		const appearanceSetting = Object.values(HIGHLIGHT_SLOT_APPEARANCE_KEYS).some((candidate) => candidate === key);
		if (labelSetting) {
			if (typeof value !== "string" || !value.trim() || value.trim().length > 40) {
				new Notice("Highlight slot meanings must contain 1 to 40 characters.");
				return;
			}
			value = value.trim();
		}
		if (appearanceSetting && value !== "singlefile-default") {
			new Notice("Only the SingleFile default appearance is supported for highlight slots.");
			return;
		}
		const previousOwnership = this.plugin.settings.ownHtmlExtension;
		await super.setControlValue(key, value);
		await this.plugin.saveSettings();
		if (key === "linkTemplatePreset" || key === "autoCopyHighlightLink" || slotAutoSetting) this.update();
		if (slotPresetSetting || slotAutoSetting ||
			["linkTemplatePreset", "autoCopyHighlightLink", "autoFocusPasteTarget", "autoPasteHighlightLink"].includes(key)) {
			this.plugin.refreshCopyControls();
		}
		if (labelSetting) {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshHighlightSlotLabels();
			}
		}
		if (key === "tintOpenNoteAnchor") {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshNoteAnchorTint();
			}
		}
		if (key === "cleanupDesktopPreview") {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshCleanupPreview();
			}
		}
		if (
			key === "ownHtmlExtension" &&
			typeof value === "boolean" &&
			value !== previousOwnership
		) {
			new Notice("Reload Obsidian for the HTML file ownership change to take effect.");
		}
	}
}
