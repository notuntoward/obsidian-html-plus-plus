import {
	Notice,
	MarkdownView,
	Menu,
	Platform,
	Plugin,
	PluginSettingTab,
	setIcon,
	TFile,
	type App,
	type SettingDefinitionItem,
	type SettingGroupItem,
	type WorkspaceLeaf,
} from "obsidian";
import { onEachDocument, ownerWindow, readClipboardIn, writeClipboardIn } from "commons/windows";
import { buildPdfSelectionSubpath, capturePdfTextSelection, installPdfBacklinkHighlights, installPdfRectEmbeds, isPdfView, installPdfSubpathNavigation, installReadingPdfPreview, parsePdfSubpath, registerPdfFeatureOwner, registerPdfSharedFeature, type PdfBacklinkOccurrence, type PdfTextSelection } from "commons/pdf";
import { HIGHLIGHT_PALETTE, getHighlightColor, getHighlightTextColor, type HighlightColorName } from "commons/color";
import { focusLeafAndWindow, getActiveLeafInFocusedWindow, getRegisteredViewType, isLeafAttached, openFileInLeaf } from "commons/workspace";
import { registerHotkeyPolicy, type HotkeyPolicyRegistration } from "commons/keyboard";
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
import { openMarkdownReference } from "./view/hover-preview";
import {
	anySlotCopies,
	CHOOSER_PRESETS,
	COPY_PRESETS,
	isLinkTemplatePreset,
	LINK_TEMPLATE_PRESETS,
	presetUsesDisplay,
	renderCopyPayload,
	type LinkTemplatePreset,
} from "./view/copy-presets";
import { openExternalAnnotation } from "./view/external-link";
import { registerHtmlHoverPreviews } from "./view/hover-preview";
import { registerKeyboardPreview } from "./view/keyboard-preview";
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
	getHighlightSlotLabel,
	type HighlightSlotAppearanceSettingKey,
	type HighlightSlotLabelSettingKey,
} from "./view/annotation-toolbar";

const VIEW_TYPE = "html-plus-plus";

export interface HtmlPlusPlusSettings
	extends Record<HighlightSlotLabelSettingKey, string>, Record<HighlightSlotAppearanceSettingKey, string> {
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
	readablePreviewZoom: boolean;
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
	autoCopyHighlightLink: false,
	autoFocusPasteTarget: false,
	autoPasteHighlightLink: false,
	tintOpenNoteAnchor: true,
	noteHighlightFlash: "both",
	cleanupDesktopPreview: true,
	readablePreviewZoom: true,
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
	private pdfSelections = new WeakMap<Document, PdfTextSelection>();
	private pdfBacklinkStatus = "";

	/** The Markdown editor the user most recently worked in; Auto-focus and Auto-paste never choose another one. */
	recentMarkdownTarget(): { leaf: WorkspaceLeaf; path: string } | null {
		return this.lastMarkdownTarget;
	}

	refreshCopyControls(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshCopyControls();
		}
	}

	private pdfLeafForDocument(doc: Document): WorkspaceLeaf | null {
		const active = getActiveLeafInFocusedWindow(this.app);
		if (active?.view && isPdfView(active.view) && active.view.containerEl?.ownerDocument === doc) return active;
		return this.app.workspace.getLeavesOfType("pdf").find((leaf) =>
			isPdfView(leaf.view) && leaf.view.containerEl?.ownerDocument === doc) ?? null;
	}

	private isPdfInteraction(doc: Document, event: Event): boolean {
		const container = this.pdfLeafForDocument(doc)?.view.containerEl;
		const win = doc.defaultView;
		return !!container && !!win && event.composedPath().some((target) =>
			target instanceof win.Node && container.contains(target));
	}

	private removePdfSelectionPalette(doc: Document): void {
		doc.querySelectorAll<HTMLElement>(".hpp-pdf-copy-palette").forEach((element) => element.remove());
		this.pdfSelections.delete(doc);
	}

	private installPdfSelectionPaletteStyle(doc: Document): void {
		if (doc.querySelector("style[data-hpp-pdf-copy-palette]")) return;
		const style = doc.createElement("style");
		style.setAttribute("data-hpp-pdf-copy-palette", "");
		style.textContent = `
.hpp-pdf-copy-palette { position: fixed; z-index: 10000; display: flex; align-items: center; gap: 4px; padding: 5px; border: 1px solid var(--background-modifier-border); border-radius: var(--radius-m); background: var(--background-primary); box-shadow: var(--shadow-l); }
.hpp-pdf-copy-palette button { width: 28px; height: 28px; border: 1px solid var(--background-modifier-border); border-radius: var(--radius-s); cursor: pointer; }
.hpp-pdf-copy-palette button:focus-visible { outline: 2px solid var(--interactive-accent); outline-offset: 2px; }
.hpp-pdf-copy-format { width: 32px !important; display: grid; place-items: center; background: var(--background-secondary); color: var(--text-normal); }`;
		(doc.head ?? doc.documentElement).appendChild(style);
	}

	private refreshPdfSelectionPalette(doc: Document): void {
		this.removePdfSelectionPalette(doc);
		if (!this.pdfLeafForDocument(doc)) return;
		const selection = capturePdfTextSelection(doc.getSelection());
		if (!selection) return;
		this.pdfSelections.set(doc, selection);
		const pluginHost = (this.app as unknown as { plugins?: { plugins?: Record<string, unknown> } }).plugins;
		if (pluginHost?.plugins?.["pdf-plus"]) return;
		let rect: DOMRect | null = null;
		try {
			rect = selection ? doc.getSelection()?.getRangeAt(0).getBoundingClientRect() ?? null : null;
		} catch {
			rect = null;
		}
		if (!rect) return;
		this.installPdfSelectionPaletteStyle(doc);
		const palette = doc.body.createDiv({
			cls: "hpp-pdf-copy-palette",
			attr: { role: "toolbar", "aria-label": "PDF copy controls", tabindex: "-1" },
		});
		const win = doc.defaultView;
		if (!win) return;
		const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
		const left = Math.max(8, Math.min(rect.left, win.innerWidth - 176));
		const top = rect.top > 48 ? rect.top - 42 : rect.bottom + 8;
		palette.style.left = `${left}px`;
		palette.style.top = `${Math.max(8, top)}px`;
		for (const color of HIGHLIGHT_PALETTE) {
			const label = getHighlightSlotLabel(this.settings, color.name);
			const button = palette.createEl("button", {
				attr: {
					type: "button",
					"aria-label": `Copy PDF selection as ${label}`,
					title: `Copy PDF selection as ${label}`,
					"data-highlight-color": color.name,
				},
			});
			button.style.background = getHighlightColor(color.name, theme);
			button.style.color = getHighlightTextColor(color.name, theme);
			button.addEventListener("click", (event) => {
				event.preventDefault();
				const current = this.pdfSelections.get(doc);
				if (current) void this.copyPdfSelectionLink(doc, current, color.name);
			});
		}
		const format = palette.createEl("button", {
			cls: "hpp-pdf-copy-format",
			attr: { type: "button", "aria-label": "Choose PDF link format", title: "Choose PDF link format" },
		});
		setIcon(format, "link");
		format.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			const menu = new Menu();
			for (const preset of [...CHOOSER_PRESETS, "custom", "quote"] as const) {
				menu.addItem((item) => item
					.setTitle(COPY_PRESETS[preset].label)
					.setChecked(preset === this.settings.linkTemplatePreset)
					.onClick(() => void this.copyPdfSelectionLink(doc, this.pdfSelections.get(doc) ?? selection,
						this.settings.defaultHighlightColor, preset)));
			}
			const rect = format.getBoundingClientRect();
			menu.showAtPosition({ x: rect.left, y: rect.bottom });
		});
		palette.addEventListener("keydown", (event) => {
			if (event.key === "Escape") {
				this.removePdfSelectionPalette(doc);
				return;
			}
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
			event.preventDefault();
			const controls = Array.from(palette.querySelectorAll<HTMLButtonElement>("button"));
			const index = controls.indexOf(event.target as HTMLButtonElement);
			if (index < 0) return;
			const delta = event.key === "ArrowRight" ? 1 : -1;
			controls[(index + delta + controls.length) % controls.length]?.focus();
		});
		palette.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
	}

	private async copyActivePdfSelection(color: HighlightColorName): Promise<void> {
		const leaf = getActiveLeafInFocusedWindow(this.app);
		if (!leaf?.view || !isPdfView(leaf.view)) {
			new Notice("HTML++ could not find an active native PDF view.");
			return;
		}
		const doc = leaf.view.containerEl?.ownerDocument;
		if (!doc) {
			new Notice("HTML++ could not find the PDF selection window.");
			return;
		}
		const selection = capturePdfTextSelection(doc.getSelection()) ?? this.pdfSelections.get(doc) ?? null;
		if (!selection) {
			new Notice("Select PDF text first; unsupported or stale selections cannot create a link.");
			return;
		}
		await this.copyPdfSelectionLink(doc, selection, color);
	}

	private async copyPdfSelectionLink(
		doc: Document,
		expected: PdfTextSelection,
		color: HighlightColorName,
		preset?: LinkTemplatePreset,
	): Promise<void> {
		const current = capturePdfTextSelection(doc.getSelection());
		if (current && (current.page !== expected.page ||
			JSON.stringify(current.range) !== JSON.stringify(expected.range) ||
			current.text !== expected.text)) {
			new Notice("The PDF selection changed or became stale. Select the text again before copying.");
			return;
		}
		if (!current && this.pdfSelections.get(doc) !== expected) {
			new Notice("The PDF selection changed or became stale. Select the text again before copying.");
			return;
		}
		const selection = current ?? expected;
		const leaf = this.pdfLeafForDocument(doc);
		const file = (leaf?.view as { file?: TFile } | undefined)?.file;
		if (!leaf || !file) {
			new Notice("The PDF destination is no longer available. Reopen the PDF and select the text again.");
			return;
		}
		const subpath = buildPdfSelectionSubpath(selection, color);
		if (!subpath) {
			new Notice("HTML++ could not build a PDF link for this selection.");
			return;
		}
		const settings = preset ? { ...this.settings, linkTemplatePreset: preset } : this.settings;
		const payload = renderCopyPayload(settings, {
			path: file.path,
			basename: file.basename,
			subpath,
			externalUrl: null,
			text: selection.text,
			color,
			colorLabel: getHighlightSlotLabel(this.settings, color),
			title: file.basename,
			url: "",
			id: "",
			page: selection.page,
			selection: selection.range.join(","),
		});
		const win = ownerWindow(doc.body);
		if (!win) {
			new Notice("HTML++ could not access the PDF window clipboard.");
			return;
		}
		try {
			if (!await writeClipboardIn(win, payload)) {
				new Notice("HTML++ could not access the clipboard in this window.");
				return;
			}
		} catch {
			new Notice("HTML++ could not access the clipboard in this window.");
			return;
		}
		new Notice("PDF selection link copied. It becomes a durable backlink only after saving it in a note.");
		this.runPdfCopyAutomation(payload);
		this.removePdfSelectionPalette(doc);
	}

	private runPdfCopyAutomation(payload: string): void {
		const { autoFocusPasteTarget, autoPasteHighlightLink } = this.settings;
		if (!autoFocusPasteTarget && !autoPasteHighlightLink) return;
		const target = this.recentMarkdownTarget?.() ?? null;
		const view = target?.leaf.view;
		if (!target || !isLeafAttached(target.leaf) || !(view instanceof MarkdownView) || view.file?.path !== target.path) {
			new Notice("PDF link copied. Auto-focus and Auto-paste left Markdown untouched: the note you last edited is no longer open.");
			return;
		}
		if (autoPasteHighlightLink) view.editor.replaceSelection(payload);
		if (autoFocusPasteTarget) {
			focusLeafAndWindow(this.app, target.leaf);
			view.editor.focus();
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
		onEachDocument(this, "pointerup", (event) => {
			const doc = event.currentTarget as Document;
			if (!this.isPdfInteraction(doc, event)) return;
			doc.defaultView?.setTimeout(() => this.refreshPdfSelectionPalette(doc), 0);
		}, true);
		onEachDocument(this, "keyup", (event) => {
			const doc = event.currentTarget as Document;
			if (!this.isPdfInteraction(doc, event)) return;
			doc.defaultView?.setTimeout(() => this.refreshPdfSelectionPalette(doc), 0);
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
		const addHtmlViewCommand = (
			id: string,
			name: string,
			run: (view: HtmlPlusPlusView) => void,
		): void => {
			this.addCommand({
				id,
				name,
				checkCallback: (checking) => {
					const view = getActiveLeafInFocusedWindow(this.app)?.view;
					if (!(view instanceof HtmlPlusPlusView)) return false;
					if (!checking) run(view);
					return true;
				},
			});
		};
		addHtmlViewCommand("select-tool", "Select tool", (view) => view.annotationActions.pointer());
		for (const color of HIGHLIGHT_PALETTE) {
			addHtmlViewCommand(
				`arm-highlighter-${color.name}`,
				`Arm ${color.label.toLowerCase()} highlighter`,
				(view) => view.annotationActions.armColor(color.name),
			);
		}
		addHtmlViewCommand("toggle-highlighter", "Toggle highlighter", (view) => view.annotationActions.highlighter());
		addHtmlViewCommand("add-note", "Add note", (view) => view.annotationActions.note());
		addHtmlViewCommand("cleanup-remove-elements", "Clean up: remove elements",
			(view) => view.annotationActions.removeElement());
		addHtmlViewCommand("cleanup-keep-only", "Clean up: keep only", (view) => view.annotationActions.keepContent());
		addHtmlViewCommand("fit-snapshot-width", "Fit snapshot width", (view) => view.annotationActions.fit());
		addHtmlViewCommand("toggle-annotations", "Show or hide annotations",
			(view) => view.annotationActions.visibility());
		addHtmlViewCommand("open-link-format-menu", "Open link format menu",
			(view) => view.annotationActions.copyMenu());
		addHtmlViewCommand("copy-highlight-link", "Copy highlight link",
			(view) => view.annotationActions.copyHighlightLink());
		addHtmlViewCommand("focus-html-toolbar", "Focus HTML++ toolbar", (view) => view.focusToolbar());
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
		this.addCommand({
			id: "copy-pdf-selection-link",
			name: "Copy PDF selection link",
			checkCallback: (checking) => {
				const leaf = getActiveLeafInFocusedWindow(this.app);
				if (!leaf?.view || !isPdfView(leaf.view)) return false;
				if (!checking) void this.copyActivePdfSelection(this.settings.defaultHighlightColor);
				return true;
			},
		});
		this.register(registerPdfSharedFeature(this.app, "navigation", () => installPdfSubpathNavigation(this.app)));
		this.register(registerPdfSharedFeature(this.app, "embed", () => installPdfRectEmbeds(this.app)));
		this.register(installPdfBacklinkHighlights(this.app, {
			getColor: (occurrence: PdfBacklinkOccurrence) => {
				const subpath = parsePdfSubpath(occurrence.subpath);
				const name = HIGHLIGHT_PALETTE.find((entry) => entry.name === subpath.color)?.name ?? "yellow";
				const leaf = getActiveLeafInFocusedWindow(this.app);
				const doc = leaf?.view.containerEl?.ownerDocument;
				const theme = doc?.body.classList.contains("theme-dark") ? "dark" : "light";
				return getHighlightColor(name, theme);
			},
			onStatus: (backlinks) => {
				const status = [
					...backlinks.resolved.map((entry) => `resolved:${entry.sourcePath}:${entry.reference.original}`),
					...backlinks.ambiguous.map((entry) => `ambiguous:${entry.sourcePath}:${entry.reference.original}`),
					...backlinks.unresolved.map((entry) => `unresolved:${entry.sourcePath}:${entry.reference.original}`),
				].join("|");
				if (status === this.pdfBacklinkStatus) return;
				this.pdfBacklinkStatus = status;
				if (backlinks.ambiguous.length) {
					new Notice(`HTML++ found ${backlinks.ambiguous.length} ambiguous PDF backlink target${backlinks.ambiguous.length === 1 ? "" : "s"}.`, 0);
				} else if (backlinks.unresolved.length) {
					new Notice(`HTML++ found ${backlinks.unresolved.length} unresolved PDF backlink target${backlinks.unresolved.length === 1 ? "" : "s"}.`, 0);
				}
			},
			onActivate: (occurrences: PdfBacklinkOccurrence[], event: MouseEvent) => {
				const win = event.view ?? ownerWindow(getActiveLeafInFocusedWindow(this.app)?.view.containerEl);
				const open = (occurrence: PdfBacklinkOccurrence): void => {
					const source = this.app.vault.getAbstractFileByPath(occurrence.sourcePath);
					if (!(source instanceof TFile)) {
						new Notice("HTML++ could not find the PDF backlink source note.");
						return;
					}
					void openMarkdownReference(
						this.app,
						source,
						occurrence.reference,
						occurrence.occurrence,
						occurrence.matchCount,
						win,
					).catch((error: unknown) => new Notice("HTML++ could not open the PDF backlink: " + String(error)));
				};
				if (occurrences.length === 1) {
					open(occurrences[0]);
					return;
				}
				const menu = new Menu();
				for (const occurrence of occurrences) {
					menu.addItem((item) => item
						.setTitle(`${occurrence.sourcePath} (line ${occurrence.reference.position.start.line + 1})`)
						.onClick(() => open(occurrence)));
				}
				menu.showAtPosition({ x: event.clientX, y: event.clientY }, win?.document);
			},
		}));
		this.register(registerPdfFeatureOwner(this.app, "reading", 10, () => installReadingPdfPreview(this.app, {
			readableZoom: () => this.settings.readablePreviewZoom !== false,
			unifiedPreview: () => true,
			onOpenError: (error) => { new Notice("HTML++ could not open the PDF preview target: " + String(error)); },
		})));
		registerHtmlHoverPreviews(this);
		registerKeyboardPreview(this);
		this.registerHtmlExtensions();
		this.registerHotkeys();
		this.addSettingTab(new HtmlPlusPlusSettingTab(this.app, this));
	}

	private hotkeyPolicy: HotkeyPolicyRegistration | null = null;

	private registerHotkeys(): void {
		const zoomCommandIds = new Set([
			`${this.manifest.id}:zoom-in-html-view`,
			`${this.manifest.id}:zoom-out-html-view`,
		]);
		// Obsidian runs the first matching command, so zoom shortcuts are prioritized only while an HTML++ leaf is active.
		// Peek suppression of editor:open-link-in-new-leaf is owned by the
		// keyboard-peek session registered in registerKeyboardPreview.
		this.hotkeyPolicy = registerHotkeyPolicy(this.app, {
			priority: (binding) =>
				zoomCommandIds.has(binding.id) && getActiveLeafInFocusedWindow(this.app)?.view instanceof HtmlPlusPlusView
					? 0
					: 1,
		});
		if (!this.hotkeyPolicy.available) {
			new Notice("HTML++ could not prioritize zoom shortcuts because Obsidian's hotkey internals changed.");
		}
		this.register(() => {
			this.hotkeyPolicy?.unregister();
			this.hotkeyPolicy = null;
		});
	}

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as (Partial<HtmlPlusPlusSettings> & Record<string, unknown>) | null;
		this.settings = { ...DEFAULT_SETTINGS, ...saved };
		let shouldSave = false;
		for (const key of [
			"slotCopyPresetPink", "slotCopyPresetYellow", "slotCopyPresetBlue", "slotCopyPresetGreen",
			"slotAutoCopyPink", "slotAutoCopyYellow", "slotAutoCopyBlue", "slotAutoCopyGreen",
		]) {
			if (saved && Object.prototype.hasOwnProperty.call(saved, key)) {
				Reflect.deleteProperty(this.settings, key);
				shouldSave = true;
			}
		}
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
		let resetHighlightSettings = false;
		for (const { name } of HIGHLIGHT_PALETTE) {
			const labelKey = HIGHLIGHT_SLOT_LABEL_KEYS[name];
			const appearanceKey = HIGHLIGHT_SLOT_APPEARANCE_KEYS[name];
			const label = this.settings[labelKey];
			if (typeof label !== "string" || !label.trim() || label.trim().length > 40) {
				this.settings[labelKey] = DEFAULT_HIGHLIGHT_SLOT_LABELS[name];
				resetHighlightSettings = true;
			}
			if (this.settings[appearanceKey] !== "singlefile-default") {
				this.settings[appearanceKey] = DEFAULT_HIGHLIGHT_SLOT_APPEARANCES[name];
				resetHighlightSettings = true;
			}
		}
		if (!HIGHLIGHT_PALETTE.some(({ name }) => name === this.settings.defaultHighlightColor)) {
			this.settings.defaultHighlightColor = DEFAULT_SETTINGS.defaultHighlightColor;
			new Notice("HTML++ reset an invalid default highlight color to yellow.");
			shouldSave = true;
		}
		if (resetHighlightSettings) {
			new Notice("HTML++ reset invalid highlight palette settings.");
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
						name: "Readable highlight previews",
						desc: "Zoom a highlight link's preview until its text reaches your note text size, within the preview width, and outline the linked text. Turn off to keep each preview at its natural scale.",
						control: { type: "toggle", key: "readablePreviewZoom" },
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
						name: "Link format",
						desc: "Format used when copying a highlight or note link. The toolbar menu changes this setting; choosing a format never copies.",
						control: {
							type: "dropdown",
							key: "linkTemplatePreset",
							options: Object.fromEntries(Object.entries(COPY_PRESETS).map(([id, { label }]) => [id, label])),
						},
					},
					{
						name: "Link display text",
						desc: "Text shown for this preset's link ({{linkWithDisplay}}). Leave empty for the preset default. Variables: {{text}}, {{quote}}, {{colorName}}, {{colorLabel}}, {{file.basename}}, {{title}}, {{url}}, {{id}}, {{page}}, {{selection}}.",
						visible: () => presetUsesDisplay(this.plugin.settings.linkTemplatePreset),
						control: { type: "text", key: "linkDisplayTemplate" },
					},
					{
						name: "Annotation link template",
						desc: "Available variables: {{destination}}, {{link}}, {{linkWithDisplay}}, {{display}}, {{text}}, {{quote}}, {{color}}, {{colorName}}, {{colorLabel}}, {{file.basename}}, {{title}}, {{url}}, {{id}}, {{page}}, {{selection}}.",
						visible: () => this.plugin.settings.linkTemplatePreset === "custom",
						control: { type: "text", key: "linkTemplate" },
					},
					{
						name: "Copy link after highlighting",
						desc: "Copy the selected link format after a highlight is saved. This applies to every category.",
						control: { type: "toggle", key: "autoCopyHighlightLink" },
					},
					{
						name: "Focus the last Markdown note after copying",
						desc: "After copying a new highlight link, focus the Markdown editor you last worked in. Nothing happens if that note was closed or now shows another file.",
						visible: () => anySlotCopies(this.plugin.settings),
						control: { type: "toggle", key: "autoFocusPasteTarget" },
					},
					{
						name: "Paste into the last Markdown note after copying",
						desc: "After copying a new highlight link, insert it at the cursor of the Markdown editor you last worked in. Nothing is pasted if that note was closed or now shows another file.",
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
		if (key === "linkTemplatePreset" && !isLinkTemplatePreset(value)) {
			new Notice("Choose one of the listed link formats.");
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
		if (key === "linkTemplatePreset" || key === "autoCopyHighlightLink") this.update();
		if (["linkTemplatePreset", "autoCopyHighlightLink", "autoFocusPasteTarget", "autoPasteHighlightLink"].includes(key)) {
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
