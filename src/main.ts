import {
	Notice,
	MarkdownView,
	Menu,
	FileView,
	Platform,
	Plugin,
	PluginSettingTab,
	setIcon,
	loadPdfJs,
	TFile,
	type App,
	type SettingDefinitionItem,
	type SettingGroupItem,
	type WorkspaceLeaf,
} from "obsidian";
import { forEachWindow, onEachDocument, ownerWindow, readClipboardIn, setTimeoutIn, writeClipboardIn } from "commons/windows";
import { buildPdfAnnotationSubpath, buildPdfInkOutline, buildPdfNoteSubpath, buildPdfPageSubpath, buildPdfOutline, buildPdfRectSubpath, buildPdfSelectionSubpath, buildPdfViewSubpath, capturePdfAnnotationGeometry, capturePdfRectSubpath, capturePdfTextSelection, capturePdfViewPosition, flashPdfTarget, installPdfBacklinkHighlights, isHighlighterInk, pdfAnnotationKindForSection, pdfNativeHighlightsAtPoint, installPdfRectEmbeds, isPdfView, installPdfSubpathNavigation, installReadingPdfPreview, isPdfPlusLoaded, parsePdfSubpath, PDF_NOTE_OPEN_EVENT, queryPdfAnnotationSections, readPdfAnnotationText, readPdfOutlineLinkForElement, registerPdfFeatureOwner, registerPdfSharedFeature, resolvePdfInkGroup, resolvePdfViewerForView, revealPdfOutlinePage, scrollToPdfViewPosition, setPdfOutlineCurrent, setPdfSidebarView, type PdfBacklinkOccurrence, type PdfOutlineBuildResult, type PdfOutlineLink, type PdfOutlineTarget, type PdfTextSelection, type PdfViewerHandle } from "commons/pdf";
import { createOutlineActiveTracker, createOutlinePanel, createOutlineSidebarController, flattenOutline, type OutlineActiveTracker, type OutlineNode, type OutlinePanel } from "commons/outline";
import { HIGHLIGHT_PALETTE, getHighlightColor, type HighlightColorName } from "commons/color";
import { focusLeafAndWindow, getActiveLeafInFocusedWindow, getRegisteredViewType, isLeafAttached, openFileInLeaf, registerHighlightLinkRouting, registerOpenLinkReuse } from "commons/workspace";
import { registerHotkeyPolicy, trackModifierHold, type HotkeyPolicyRegistration } from "commons/keyboard";
import { registerAreaEmbedResizing, setLinkedMarksVisibility } from "commons/links";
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
import { mountPdfToolbar, type PdfLinkOutputMode } from "./view/pdf-toolbar";
import { openInkWidthPopover } from "./view/ink-toolbar";
import { DEFAULT_INK_PRESETS, isInkPreset, normalizeInkPresets, type InkPreset, type InkToolbarState } from "./view/ink-presets";
import { PdfInkSession, type PdfInkCallbacks, type PdfInkViewer } from "./view/pdf-ink";
import { inkPen, type InkColorName, type InkStroke } from "commons/ink";
import { discoverPdfBacklinks } from "commons/pdf";
import { confirmPdfAnnotationDeletion, requestPdfNote } from "./view/pdf-note-modal";
import { PdfNotesController, pdfAnnotationColor, pdfColorName, type PdfNotesDocument, type PdfNotesHost, type PdfNotesViewer } from "./view/pdf-notes";
import { createPdfAnnotationPane, type PdfAnnotationPane } from "./view/pdf-annotation-pane";
import { BACKLINK_PREVIEW_SOURCE, markdownReferenceLabel, openMarkdownReferenceSource, openOrChooseMarkdownReference, previewMarkdownBacklink } from "./view/hover-preview";
import { positionHighlightToolbar, showHighlightMenu, showHighlightToolbar, type HighlightActionKind, type HighlightActions } from "./view/highlight-actions";
import { clearSelectedHighlightRegion, drawSelectedHighlightRegion, type HighlightOutline } from "./view/highlight-region";
import { editPdfFreeTextInline } from "./view/pdf-text-editor";
import { buildLinkFormatMenu } from "./view/link-format-menu";
import { resolveLinkedHighlightInteraction } from "commons/links";
import { readPdfBacklinkSelectionText, type PdfHighlightActionTarget, type PdfTextBlock } from "commons/pdf";
import {
	anySlotCopies,
	activePreset,
	COPY_PRESETS,
	isLinkTemplatePreset,
	LINK_TEMPLATE_PRESETS,
	presetUsesDisplay,
	renderCopyPayload,
	type LinkTemplatePreset,
} from "./view/copy-presets";
import { openExternalAnnotation } from "./view/external-link";
import { currentPdfOutlineNode, selectPdfOutlineNodeAtPosition } from "./view/outline";
import { registerHtmlHoverPreviews } from "./view/hover-preview";
import { registerKeyboardPreview } from "./view/keyboard-preview";
import { AnnotationSuggest } from "./view/annotation-suggest";
import { registerAnnotationEmbeds } from "./view/annotation-embed";
import { isNoteHighlightFlash, targetHighlightColor, type NoteHighlightFlash } from "./view/navigation";
import { NoteDraftRecoveryModal, readNoteDrafts, removeNoteDraft, type NoteDraft } from "./view/note-draft-recovery";
import { installPdfInkReloadGuard, offerPdfRecovery, offerPdfDirectEditSaveAs, pdfHistoryAvailable, readPdfAnnotationForDelete, readPdfAnnotationForEdit, readPdfAnnotationForFreeTextEdit, readPdfHighlightAppearance, readPdfLoadedRevision, restorePdfDirectEdit, stagedSavePdfDirectEdit, type PdfDirectEditMutation } from "./pdf-direct-edit";
import {
	DEFAULT_HIGHLIGHT_SLOT_APPEARANCES,
	DEFAULT_HIGHLIGHT_SLOT_LABELS,
	HIGHLIGHT_SLOT_APPEARANCE_KEYS,
	HIGHLIGHT_SLOT_LABEL_KEYS,
	HIGHLIGHT_SLOT_ORDER,
	getHighlightSlotLabel,
	styleAreaSelection,
	mountHighlightPickerButtons,
	type HighlightSlotAppearanceSettingKey,
	type HighlightSlotLabelSettingKey,
} from "./view/annotation-toolbar";

const VIEW_TYPE = "html-plus-plus";
type PdfLinkKind = "page" | "view" | "outline" | "rectangle" | "selection" | "annotation" | "note";
const isPdfLinkOutputMode = (value: unknown): value is PdfLinkOutputMode => value === "clipboard" || value === "note";


export interface HtmlPlusPlusSettings
	extends Record<HighlightSlotLabelSettingKey, string>, Record<HighlightSlotAppearanceSettingKey, string> {
	ownHtmlExtension: boolean;
	linkTemplate: string;
	linkTemplatePreset: LinkTemplatePreset;
	linkDisplayTemplates: Partial<Record<LinkTemplatePreset, string>>;
	defaultHighlightColor: HighlightColorName;
	inkPresets: InkPreset[];
	autoCopyHighlightLink: boolean;
	autoFocusPasteTarget: boolean;
	autoPasteHighlightLink: boolean;
	pdfLinkOutputMode: PdfLinkOutputMode;
	pdfDirectEditing: boolean;
	openHighlightsInLeftGroup: boolean;
	tintOpenNoteAnchor: boolean;
	showLinkedHighlightMarks: boolean;
	/** Bare key that briefly shows hidden linked-highlight marks while held. */
	linkedMarkPeekKey: "mod" | "alt" | "off";
	noteHighlightFlash: NoteHighlightFlash;
	/** Flash an unlinked note when its paragraph/image anchor is hovered. */
	flashUnlinkedNoteOnHover: boolean;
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
	inkPresets: DEFAULT_INK_PRESETS.map((preset) => ({ ...preset })),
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
	pdfLinkOutputMode: "clipboard",
	pdfDirectEditing: false,
	openHighlightsInLeftGroup: true,
	tintOpenNoteAnchor: true,
	showLinkedHighlightMarks: false,
	linkedMarkPeekKey: "alt",
	noteHighlightFlash: "both",
	flashUnlinkedNoteOnHover: true,
	cleanupDesktopPreview: true,
	readablePreviewZoom: true,
	captureFolder: "HTML++ Captures",
	autoPrepareCapture: false,
	companionNote: false,
};

export default class HtmlPlusPlusPlugin extends Plugin {
	/** Windows (app or snapshot frame) where each peek key is currently held. */
	private readonly linkedMarkHolders = { mod: new Set<Window>(), alt: new Set<Window>() };
	private readonly linkedMarkWindows = new Set<Window>();

	linkedMarkVisibility(): { shown: boolean; revealed: boolean } {
		return {
			shown: this.settings.showLinkedHighlightMarks,
			revealed: this.settings.linkedMarkPeekKey !== "off" && this.linkedMarkHolders[this.settings.linkedMarkPeekKey].size > 0,
		};
	}

	setLinkedMarksHeld(source: Window, held: boolean, key: "mod" | "alt" = "mod"): void {
		const holders = this.linkedMarkHolders[key];
		const before = holders.size > 0;
		if (held) holders.add(source);
		else holders.delete(source);
		if (before !== holders.size > 0 && this.settings.linkedMarkPeekKey === key) this.applyLinkedMarkVisibility();
	}

	/** Track both peek keys so changing the setting needs no re-registration. */
	trackLinkedMarkPeek(win: Window): () => void {
		const stopMod = trackModifierHold(win, { onChange: (held) => this.setLinkedMarksHeld(win, held, "mod") });
		const stopAlt = trackModifierHold(win, { key: "Alt", onChange: (held) => this.setLinkedMarksHeld(win, held, "alt") });
		return () => {
			stopMod();
			stopAlt();
			this.linkedMarkHolders.mod.delete(win);
			this.linkedMarkHolders.alt.delete(win);
		};
	}

	toggleLinkedHighlightMarks(): void {
		this.settings.showLinkedHighlightMarks = !this.settings.showLinkedHighlightMarks;
		void this.saveSettings();
		this.applyLinkedMarkVisibility();
	}

	/** PDF marks follow body classes; HTML marks live in each snapshot frame's own layer. */
	applyLinkedMarkVisibility(): void {
		for (const win of this.linkedMarkWindows) this.applyLinkedMarkClasses(win);
		for (const update of this.pdfLinkedMarksControls) update(this.settings.showLinkedHighlightMarks);
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshLinkedMarkVisibility();
		}
	}

	private applyLinkedMarkClasses(win: Window): void {
		const { shown, revealed } = this.linkedMarkVisibility();
		setLinkedMarksVisibility(win.document.body, shown, revealed);
	}

	getCaptureDiagnostics(): ReturnType<typeof getCaptureDiagnostics> {
		return getCaptureDiagnostics();
	}

	settings: HtmlPlusPlusSettings = { ...DEFAULT_SETTINGS };
	private captureSession: CaptureSession | null = null;
	private lastCapturedFile: TFile | null = null;
	private lastMarkdownTarget: { leaf: WorkspaceLeaf; path: string } | null = null;
	private pdfSelections = new WeakMap<Document, PdfTextSelection>();
	private pdfSelectionSources = new Map<Document, { leaf: WorkspaceLeaf; file: TFile }>();
	private pdfSelectionRefreshTimers = new Map<Document, () => void>();
	private pdfSelectionPalettes = new WeakMap<Document, HTMLElement>();
	private pdfArmedColors = new WeakMap<WorkspaceLeaf, HighlightColorName>();
	private readonly pdfNotes = new Map<WorkspaceLeaf, PdfNotesController>();
	private readonly pdfReadOnlyNotes = new Map<WorkspaceLeaf, { view: FileView; notes: PdfNotesController }>();
	private pdfRectangleActions = new Map<WorkspaceLeaf, { view: FileView; pdfPlusLoaded: boolean; dispose: () => void }>();
	private pdfAnnotationPanes = new Map<WorkspaceLeaf, PdfAnnotationPane>();
	private readonly pdfInkSessions = new Map<WorkspaceLeaf, { filePath: string; session: PdfInkSession }>();
	private pdfHistoryControls = new Set<() => void>();
	private selectedPdfAnnotations = new WeakMap<WorkspaceLeaf, { file: TFile; page: number; id: string }>();
	private dismissPdfHighlightActions?: () => void;
	private pdfHighlightActionsLeaf?: WorkspaceLeaf;
	private pdfHighlightActionsNote?: () => void;
	/** Items added to Obsidian's native PDF context menu, keyed by the contextmenu event that opens it. */
	private pdfMenuAdditions = new WeakMap<MouseEvent, (menu: Menu) => void>();
	private pdfLinkFormatControls = new Set<(label: string) => void>();
	private pdfLinkedMarksControls = new Set<(shown: boolean) => void>();
	private pdfInkPresetControls = new Set<(presets: readonly InkPreset[]) => void>();
	private activePdfRectangleModes = new WeakMap<Document, () => void>();
	private pdfBacklinkStatus = "";

	/** The Markdown editor the user most recently worked in; Auto-focus and Auto-paste never choose another one. */
	recentMarkdownTarget(): { leaf: WorkspaceLeaf; path: string } | null {
		return this.lastMarkdownTarget;
	}

	refreshCopyControls(): void {
		const label = COPY_PRESETS[activePreset(this.settings)].label;
		for (const setLabel of this.pdfLinkFormatControls) setLabel(label);
		for (const setPresets of this.pdfInkPresetControls) setPresets(this.settings.inkPresets);
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof HtmlPlusPlusView) leaf.view.refreshCopyControls();
		}
	}

	updateInkPreset(index: number, preset: InkPreset): void {
		if (!Number.isInteger(index) || index < 0 || index >= this.settings.inkPresets.length || !isInkPreset(preset)) return;
		this.settings.inkPresets[index] = { ...preset };
		this.refreshCopyControls();
		void this.saveSettings().catch((error: unknown) => {
			new Notice("HTML++ could not save the ink preset: " + String(error), 0);
		});
	}

	private pdfLeafForDocument(doc: Document): WorkspaceLeaf | null {
		const active = getActiveLeafInFocusedWindow(this.app, { window: doc.defaultView });
		if (active?.view && isPdfView(active.view) && active.view.containerEl?.ownerDocument === doc) return active;
		return null;
	}

	private captureActivePdfSelection(doc: Document): PdfTextSelection | null {
		const leaf = this.pdfLeafForDocument(doc);
		const selection = doc.getSelection();
		if (!leaf || !selection?.anchorNode || !leaf.view.containerEl.contains(selection.anchorNode)) return null;
		return capturePdfTextSelection(selection);
	}

	private cachedPdfSelection(doc: Document): PdfTextSelection | null {
		const source = this.pdfSelectionSources.get(doc);
		const leaf = this.pdfLeafForDocument(doc);
		return source && source.leaf === leaf && leaf.view instanceof FileView && leaf.view.file === source.file
			? this.pdfSelections.get(doc) ?? null : null;
	}

	private isPdfInteraction(doc: Document, event: Event): boolean {
		const container = this.pdfLeafForDocument(doc)?.view.containerEl;
		const win = doc.defaultView;
		return !!container && !!win && event.composedPath().some((target) =>
			target instanceof win.Node && container.contains(target));
	}

	private hidePdfSelectionPalette(doc: Document): void {
		this.pdfSelectionPalettes.get(doc)?.remove();
		this.pdfSelectionPalettes.delete(doc);
	}

	private removePdfSelectionPalette(doc: Document): void {
		this.pdfSelectionRefreshTimers.get(doc)?.();
		this.pdfSelectionRefreshTimers.delete(doc);
		this.hidePdfSelectionPalette(doc);
		this.pdfSelections.delete(doc);
		this.pdfSelectionSources.delete(doc);
	}

	private schedulePdfSelectionPalette(doc: Document): void {
		this.pdfSelectionRefreshTimers.get(doc)?.();
		const win = ownerWindow(doc.body);
		if (!win) return;
		this.pdfSelectionRefreshTimers.set(doc, setTimeoutIn(win, () => {
			this.pdfSelectionRefreshTimers.delete(doc);
			this.refreshPdfSelectionPalette(doc);
		}, 0));
	}

	private refreshPdfSelectionPalette(doc: Document): void {
		this.removePdfSelectionPalette(doc);
		const leaf = this.pdfLeafForDocument(doc);
		if (!leaf || !(leaf.view instanceof FileView) || !leaf.view.file) return;
		const selection = this.captureActivePdfSelection(doc);
		if (!selection || this.pdfNotes.get(leaf)?.placing) return;
		this.pdfSelections.set(doc, selection);
		this.pdfSelectionSources.set(doc, { leaf, file: leaf.view.file });
		const armed = this.pdfArmedColors.get(leaf);
		if (armed) {
			void this.copyPdfSelectionLink(doc, selection, armed);
			return;
		}
		if (isPdfPlusLoaded(this.app)) return;
		let rect: DOMRect | null = null;
		try {
			rect = selection ? doc.getSelection()?.getRangeAt(0).getBoundingClientRect() ?? null : null;
		} catch {
			rect = null;
		}
		const win = doc.defaultView;
		if (!rect || !win) return;
		const palette = doc.body.createDiv({
			cls: "hpp-selection-toolbar hpp-highlight-picker hpp-pdf-copy-palette",
			attr: { role: "toolbar", "aria-label": "Highlight as", "data-hpp-ui": "" },
		});
		this.pdfSelectionPalettes.set(doc, palette);
		palette.addEventListener("pointerdown", (event) => event.preventDefault());
		const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
		mountHighlightPickerButtons(palette, this.settings, theme, (color) => {
			const current = this.cachedPdfSelection(doc);
			this.removePdfSelectionPalette(doc);
			if (current) void this.copyPdfSelectionLink(doc, current, color);
		});
		const left = Math.max(8, Math.min(rect.left, win.innerWidth - palette.offsetWidth - 8));
		const above = rect.top - palette.offsetHeight - 8;
		palette.style.left = `${left}px`;
		palette.style.top = `${Math.max(8, above >= 8 ? above : rect.bottom + 8)}px`;
		palette.addEventListener("keydown", (event) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				this.removePdfSelectionPalette(doc);
				return;
			}
			if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
			event.preventDefault();
			event.stopPropagation();
			const controls = Array.from(palette.querySelectorAll<HTMLButtonElement>("button"));
			const index = controls.indexOf(event.target as HTMLButtonElement);
			if (index < 0) return;
			const delta = event.key === "ArrowRight" ? 1 : -1;
			controls[(index + delta + controls.length) % controls.length]?.focus({ preventScroll: true });
		});
		palette.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
	}

	private async copyPdfLocationLink(leaf: WorkspaceLeaf, kind: "page" | "view"): Promise<void> {
		const view = leaf.view;
		const file = (view as { file?: TFile }).file;
		const resolved = resolvePdfViewerForView(view);
		if (!file || !resolved) {
			new Notice("HTML++ could not access the current PDF viewer.");
			return;
		}
		const scroller = resolved.containerEl.matches(".pdf-viewer-container")
			? resolved.containerEl : resolved.containerEl.querySelector<HTMLElement>(".pdf-viewer-container");
		const viewer = resolved.pdfViewer as PdfViewerHandle["pdfViewer"];
		const position = kind === "view" && scroller
			? capturePdfViewPosition({ pdfViewer: viewer, scrollContainer: scroller }) : null;
		const page = kind === "view" ? position?.page : viewer.currentPageNumber;
		const subpath = kind === "view"
			? position && buildPdfViewSubpath(position)
			: buildPdfPageSubpath(page ?? 0);
		if (!subpath || !page) {
			new Notice(kind === "view"
				? "HTML++ could not capture the current PDF view position."
				: "HTML++ could not determine the current PDF page.");
			return;
		}
		let payload: string;
		try {
			payload = renderCopyPayload(this.settings, {
				path: file.path, basename: file.basename, subpath, externalUrl: null,
				text: "", color: "", colorLabel: "", title: file.basename, url: "", id: "", page,
			});
		} catch {
			new Notice("HTML++ could not format the PDF link using the selected template.");
			return;
		}
		await this.outputPdfLink(view.containerEl.ownerDocument, payload, kind);
	}

	private async copyPdfOutlineLink(leaf: WorkspaceLeaf, view: FileView, outline: PdfOutlineLink): Promise<void> {
		const file = view.file;
		const subpath = outline.offset
			? buildPdfViewSubpath({ page: outline.page, ...outline.offset })
			: buildPdfPageSubpath(outline.page);
		if (leaf.view !== view || !file || !subpath) {
			new Notice("HTML++ could not access the selected PDF outline destination.");
			return;
		}
		let payload: string;
		try {
			payload = renderCopyPayload(this.settings, {
				path: file.path, basename: file.basename, subpath, externalUrl: null,
				text: outline.title, color: "", colorLabel: "", title: file.basename, url: "", id: "", page: outline.page,
			});
		} catch (error) {
			new Notice("HTML++ could not format the PDF outline link: " + String(error));
			return;
		}
		await this.outputPdfLink(view.containerEl.ownerDocument, payload, "outline");
	}

	refreshPdfRectangleActions(): void {
		const leaves = new Set(this.app.workspace.getLeavesOfType("pdf"));
		const pdfPlusLoaded = isPdfPlusLoaded(this.app);
		const shouldInstall = !pdfPlusLoaded || (this.settings.pdfDirectEditing && !Platform.isMobile);
		this.disposeReadOnlyPdfNotes((leaf, view) => leaves.has(leaf) && leaf.view === view && !shouldInstall);
		for (const [leaf, installed] of this.pdfRectangleActions) {
			if (shouldInstall && leaves.has(leaf) && leaf.view === installed.view && installed.pdfPlusLoaded === pdfPlusLoaded) continue;
			installed.dispose();
			this.pdfRectangleActions.delete(leaf);
		}
		if (!shouldInstall) return;
		for (const leaf of leaves) {
			const view = leaf.view;
			if (this.pdfRectangleActions.has(leaf) || !(view instanceof FileView) || !isPdfView(view)) continue;
			const dispose = this.installPdfRectangleAction(leaf, view, pdfPlusLoaded);
			if (dispose) this.pdfRectangleActions.set(leaf, { view, pdfPlusLoaded, dispose });
		}
	}

	private installPdfRectangleAction(leaf: WorkspaceLeaf, view: FileView, pdfPlusLoaded = isPdfPlusLoaded(this.app)): (() => void) | null {
		const doc = view.containerEl.ownerDocument;
		const win = doc.defaultView;
		if (!win || !doc.body) return null;

		const container = view.containerEl;
		let disposed = false;
		let outlinePanel: OutlinePanel<PdfOutlineTarget> | null = null;
		let outlineActiveTracker: OutlineActiveTracker<PdfOutlineTarget> | null = null;
		let outlineUpdateGeneration = 0;
		const ensureOutlinePanel = (): OutlinePanel<PdfOutlineTarget> => {
			if (!outlinePanel) {
				outlinePanel = createOutlinePanel(view.contentEl, {
					label: "Table of contents",
					onSelect: (node) => { goToOutlineNode(node); },
					onContextMenu: (node, event) => { showOutlineContextMenu(node, event); },
					emptyText: "No table of contents found.",
				});
				outlinePanel.element.classList.add("hpp-pdf-outline-panel");
				outlineActiveTracker = createOutlineActiveTracker(outlinePanel);
			}
			return outlinePanel;
		};
		let outlineResult: PdfOutlineBuildResult | null = null;
		let outlineKey = "";
		let outlinePromise: Promise<PdfOutlineBuildResult> | null = null;
		let outlineWaiters: Array<() => void> = [];
		const pageHeightCache = new Map<number, number>();
		const pageHeightLoads = new Map<number, Promise<number>>();
		const outlineFileKey = (): string => {
			const file = view.file;
			return file ? `${file.path}:${file.stat?.mtime ?? ""}:${file.stat?.size ?? ""}` : "";
		};
		const currentPdfPage = (): number => {
			const resolved = resolvePdfViewerForView(view);
			const page = Number((resolved?.pdfViewer as { currentPageNumber?: unknown } | undefined)?.currentPageNumber);
			return Number.isInteger(page) && page > 0 ? page : 1;
		};
		const pdfPageHeight = (pageNumber: number): Promise<number> => {
			const cached = pageHeightCache.get(pageNumber);
			if (cached) return Promise.resolve(cached);
			const loading = pageHeightLoads.get(pageNumber);
			if (loading) return loading;
			const resolved = resolvePdfViewerForView(view);
			const pdfDocument = resolved?.pdfDocument as {
				getPage?: (page: number) => Promise<{ getViewport?: (options: { scale: number }) => { height?: unknown } }>;
			} | undefined;
			if (typeof pdfDocument?.getPage !== "function") return Promise.resolve(842);
			const promise = pdfDocument.getPage(pageNumber).then((page) => {
				const height = Number(page.getViewport?.({ scale: 1 })?.height);
				const safe = Number.isFinite(height) && height > 0 ? height : 842;
				pageHeightCache.set(pageNumber, safe);
				return safe;
			}).catch(() => 842).finally(() => {
				pageHeightLoads.delete(pageNumber);
			});
			pageHeightLoads.set(pageNumber, promise);
			return promise;
		};
		const currentScrollPosition = (): { page: number; renderedHeight: number; localCss: number } | null => {
			const scroller = view.contentEl.querySelector<HTMLElement>(".pdf-viewer-container");
			if (!scroller) return null;
			const scrollerRect = scroller.getBoundingClientRect();
			if (scrollerRect.height <= 0) return null;
			const referenceY = scrollerRect.top + Math.min(16, scrollerRect.height * 0.04);
			const pageElements = Array.from(view.contentEl.querySelectorAll<HTMLElement>(".page[data-page-number]"));
			if (!pageElements.length) return null;
			let pageElement: HTMLElement | null = null;
			let bestTop = -Infinity;
			for (const candidate of pageElements) {
				const rect = candidate.getBoundingClientRect();
				if (rect.height <= 0) continue;
				if (referenceY >= rect.top && referenceY < rect.bottom) {
					pageElement = candidate;
					break;
				}
				if (rect.top <= referenceY && rect.top > bestTop) {
					bestTop = rect.top;
					pageElement = candidate;
				}
			}
			pageElement ??= pageElements[0];
			const page = Number(pageElement.dataset.pageNumber);
			if (!Number.isInteger(page) || page < 1) return null;
			const rect = pageElement.getBoundingClientRect();
			const renderedHeight = pageElement.clientHeight || rect.height;
			if (renderedHeight <= 0) return null;
			return { page, renderedHeight, localCss: Math.max(0, referenceY - rect.top) };
		};
		const resolveOutlineActiveNode = async (): Promise<OutlineNode<PdfOutlineTarget> | null> => {
			if (!outlineResult) return null;
			const position = currentScrollPosition();
			if (!position) return currentPdfOutlineNode(outlineResult.nodes, currentPdfPage());
			const pageHeight = await pdfPageHeight(position.page);
			const scale = position.renderedHeight / pageHeight;
			const currentFromTop = Math.max(0, Math.min(pageHeight, scale > 0 ? position.localCss / scale : 0));
			return selectPdfOutlineNodeAtPosition(outlineResult.nodes, {
				page: position.page,
				pageHeight,
				currentFromTop,
			});
		};
		// The sidebar shows either our repaired-outline panel or Obsidian's native outline.
		const updateOutlineActive = (): void => {
			const native = Number(view.contentEl.querySelector<HTMLElement>(".pdf-sidebar-container")?.dataset.view) === 2;
			if (!outlinePanel?.visible && !native) return;
			if (!outlineResult) {
				if (native) void loadOutline().catch(() => undefined);
				return;
			}
			const nodes = outlineResult.nodes;
			const generation = ++outlineUpdateGeneration;
			void resolveOutlineActiveNode().then((node) => {
				if (disposed || generation !== outlineUpdateGeneration) return;
				if (outlinePanel?.visible) outlineActiveTracker?.sync(node);
				else if (node) {
					const namesakes = flattenOutline(nodes).filter((other) => other.label === node.label);
					setPdfOutlineCurrent(view, node.label, namesakes.indexOf(node));
				}
			}).catch(() => undefined);
		};
		const showOutlineResult = (result: PdfOutlineBuildResult): OutlinePanel<PdfOutlineTarget> => {
			const panel = ensureOutlinePanel();
			panel.setNodes(result.nodes, {
				sourceLabel: result.sourceLabel,
				emptyText: "No table of contents found.",
			});
			outlineActiveTracker?.reset();
			return panel;
		};
		const loadOutline = (): Promise<PdfOutlineBuildResult> => {
			const key = outlineFileKey();
			if (outlineResult && outlineKey === key) return Promise.resolve(outlineResult);
			if (outlinePromise && outlineKey === key) return outlinePromise;
			outlineKey = key;
			outlineResult = null;
			outlinePanel?.setMessage("Reading PDF outline…");
			const resolved = resolvePdfViewerForView(view);
			if (!resolved) {
				const empty: PdfOutlineBuildResult = { nodes: [], repaired: false, source: "empty", sourceLabel: "" };
				outlineResult = empty;
				outlinePanel?.setNodes([], { emptyText: "No table of contents found." });
				return Promise.resolve(empty);
			}
			let promise: Promise<PdfOutlineBuildResult>;
			promise = buildPdfOutline(resolved).then((result) => {
				if (disposed || outlineFileKey() !== key) return result;
				outlineResult = result;
				outlinePanel?.setNodes(result.nodes, {
					sourceLabel: result.sourceLabel,
					emptyText: "No table of contents found.",
				});
				outlineActiveTracker?.reset();
				updateOutlineActive();
				return result;
			}).finally(() => {
				if (outlinePromise === promise) outlinePromise = null;
				for (const notify of outlineWaiters.splice(0)) notify();
			});
			outlinePromise = promise;
			return promise;
		};
		const goToOutlineNode = (node: OutlineNode<PdfOutlineTarget>): void => {
			const target = node.target;
			if (!target || disposed) return;
			const resolved = resolvePdfViewerForView(view);
			const viewer = resolved?.pdfViewer as PdfViewerHandle["pdfViewer"] | undefined;
			if (!viewer) {
				new Notice("HTML++ could not access the current PDF viewer.");
				return;
			}
			try { viewer.currentPageNumber = target.page; } catch { /* empty */ }
			if (target.offset) {
				const scroller = view.contentEl.querySelector<HTMLElement>(".pdf-viewer-container");
				if (scroller && scrollToPdfViewPosition({ pdfViewer: viewer, scrollContainer: scroller }, {
					page: target.page, left: target.offset.left, top: target.offset.top,
					zoom: target.offset.zoom ?? viewer.currentScale ?? 1,
				})) {
					outlinePanel?.setActive(node);
					return;
				}
			}
			const pageElement = view.contentEl.querySelector<HTMLElement>(`.page[data-page-number="${target.page}"]`);
			if (pageElement) pageElement.scrollIntoView?.({ block: "start" });
			outlinePanel?.setActive(node);
		};
		const showOutlineContextMenu = (node: OutlineNode<PdfOutlineTarget>, event: MouseEvent): void => {
			const target = node.target;
			const file = view.file;
			if (!target || !file) return;
			event.preventDefault();
			const menu = new Menu();
			menu.addItem((item) => item.setTitle("Output link to " + node.label).setIcon("link").onClick(() => {
				if (view.file !== file) {
					new Notice("The PDF changed before the outline link could be output.");
					return;
				}
				void this.copyPdfOutlineLink(leaf, view, {
					title: node.label, page: target.page, depth: node.depth, ...(target.offset ? { offset: target.offset } : {}),
				});
			}));
			menu.showAtMouseEvent(event);
		};
		const outlineContextMenu = (event: MouseEvent): void => {
			const target = event.target;
			if (!(target instanceof win.Element)) return;
			const row = target.closest<HTMLElement>(".pdf-outline-view .tree-item-self");
			if (!row) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			const source = view.file;
			void readPdfOutlineLinkForElement(view, row).then((link) => {
				if (!link || view.file !== source || leaf.view !== view) {
					new Notice("HTML++ could not access this PDF outline destination.");
					return;
				}
				const menu = new Menu();
				menu.addItem((item) => item.setTitle("Output link to " + link.title).setIcon("link").onClick(() => {
					if (view.file !== source) {
						new Notice("The PDF changed before the outline link could be output.");
						return;
					}
					void this.copyPdfOutlineLink(leaf, view, link);
				}));
				menu.showAtMouseEvent(event);
			}).catch((error: unknown) => new Notice("HTML++ could not read the PDF outline destination: " + String(error)));
		};
		if (!pdfPlusLoaded) container.addEventListener("contextmenu", outlineContextMenu, true);
		let selecting = false;
		let drag: { page: HTMLElement; pointerId: number; startX: number; startY: number; overlay: HTMLElement } | null = null;
		let deactivate = (): void => {};
		let activate = (): void => {};
		// Like the HTML toolbar, the note color follows the last chosen pen color.
		let noteColor: HighlightColorName | null = null;
		const placeOutlinePanel = (): void => {
			if (!outlinePanel) return;
			outlinePanel.element.style.top = `${toolbar.element.getBoundingClientRect().height}px`;
		};
		const activeNativePdfSidebar = (): number =>
			Number(view.contentEl.querySelector<HTMLElement>(".pdf-sidebar-container")?.dataset.view);
		const openPdfToc = async (): Promise<void> => {
			const result = await loadOutline();
			if (disposed || leaf.view !== view) return;
			if (!result.repaired && result.nodes.length) {
				if (!setPdfSidebarView(view, 2)) {
					new Notice("HTML++ could not open the native PDF sidebar.");
					return;
				}
				const entry = await revealPdfOutlinePage(view);
				if (!entry) new Notice("This PDF has no navigable table of contents entry.");
				updateOutlineActive();
				return;
			}
			if (activeNativePdfSidebar() !== 0) setPdfSidebarView(view, 0);
			const panel = showOutlineResult(result);
			panel.show();
			placeOutlinePanel();
			updateOutlineActive();
			if (!result.nodes.length) new Notice("This PDF has no navigable table of contents entry.");
		};
		const outlineSidebar = createOutlineSidebarController({
			thumbnailsVisible: () => activeNativePdfSidebar() === 1,
			tocVisible: () => activeNativePdfSidebar() === 2 || !!outlinePanel?.visible,
			showThumbnails: () => {
				if (!setPdfSidebarView(view, 1)) new Notice("HTML++ could not open the native PDF sidebar.");
			},
			hideThumbnails: () => {
				if (activeNativePdfSidebar() === 1) setPdfSidebarView(view, 0);
			},
			showToc: openPdfToc,
			hideToc: () => {
				if (outlinePanel?.visible) outlinePanel.hide();
				if (activeNativePdfSidebar() === 2) setPdfSidebarView(view, 0);
			},
		});
		const setPdfScale = (value: string): void => {
			const viewer = resolvePdfViewerForView(view)?.pdfViewer as { currentScaleValue?: string } | undefined;
			if (!viewer) return;
			try { viewer.currentScaleValue = value; } catch { void 0; }
		};
		const annotationPane = createPdfAnnotationPane({
			app: this.app,
			leaf,
			view,
			container: view.contentEl,
			file: () => view.file,
			onError: (error) => new Notice("HTML++ could not show the PDF annotations: " + String(error)),
		});
		this.pdfAnnotationPanes.set(leaf, annotationPane);
		const refreshAnnotations = (): void => {
			if (annotationPane.visible) void annotationPane.refresh();
		};
		const metadataCache = this.app.metadataCache as unknown as {
			on?: (name: string, callback: () => void) => unknown;
			offref?: (ref: unknown) => void;
		};
		const vault = this.app.vault as unknown as {
			on?: (name: string, callback: (file: TFile) => void) => unknown;
			offref?: (ref: unknown) => void;
		};
		const metadataChangedRef = metadataCache.on?.("changed", refreshAnnotations);
		const metadataResolvedRef = metadataCache.on?.("resolved", refreshAnnotations);
		const pdfModifiedRef = vault.on?.("modify", (file) => {
			if (file === view.file) refreshAnnotations();
		});
		let inkSession: PdfInkSession | null = null;
		let closeInkWidth: (() => void) | null = null;
		const toolbar = mountPdfToolbar(view.contentEl, {
			undo: () => {
				if (inkSession?.canUndo()) {
					void inkSession.undo();
					return;
				}
				void this.restorePdfHistory(view, "undo");
			},
			redo: () => {
				if (inkSession?.canRedo()) {
					void inkSession.redo();
					return;
				}
				void this.restorePdfHistory(view, "redo");
			},
			inkPresets: this.settings.inkPresets,
			updateInkPreset: (index, preset) => this.updateInkPreset(index, preset),
			selectInkPreset: (preset, index) => {
				if (!inkSession) return;
				deactivate();
				stopNotePlacement();
				this.dismissPdfHighlightActions?.();
				this.pdfArmedColors.delete(leaf);
				toolbar.setTool(null);
				closeInkWidth?.();
				closeInkWidth = null;
				if (preset.tool === "pen") inkSession.setPen(preset.color, preset.width, index);
				else if (preset.tool === "marker") inkSession.setMarker(preset.color, preset.width, index);
			},
			selectInkPen: (name: InkColorName, anchor: HTMLElement) => {
				if (!inkSession) return;
				deactivate();
				stopNotePlacement();
				this.dismissPdfHighlightActions?.();
				this.pdfArmedColors.delete(leaf);
				toolbar.setTool(null);
				if (inkSession.getTool() === "pen" && inkSession.getColorName() === name) {
					if (closeInkWidth) {
						closeInkWidth();
						closeInkWidth = null;
					} else {
						closeInkWidth = openInkWidthPopover(anchor, inkSession.getWidth(), (width) => {
							closeInkWidth = null;
							inkSession?.setWidth(width);
						});
					}
					return;
				}
				closeInkWidth?.();
				closeInkWidth = null;
				inkSession.setPen(name);
			},
			toggleFingerDrawing: () => inkSession?.toggleFingerDrawing(),
			selectInkTool: (tool: "marker" | "eraser" | "lasso") => {
				if (!inkSession) return;
				deactivate();
				stopNotePlacement();
				this.dismissPdfHighlightActions?.();
				this.pdfArmedColors.delete(leaf);
				toolbar.setTool(null);
				closeInkWidth?.();
				closeInkWidth = null;
				inkSession.setTool(tool);
			},
			toggleLinkedMarks: () => this.toggleLinkedHighlightMarks(),
			selectText: () => {
				deactivate();
				stopNotePlacement();
				this.dismissPdfHighlightActions?.();
				this.pdfArmedColors.delete(leaf);
				toolbar.setTool(null);
				closeInkWidth?.();
				closeInkWidth = null;
				inkSession?.setTool("select");
			},
			selectColor: (color, keepArmed) => {
				deactivate();
				stopNotePlacement();
				this.dismissPdfHighlightActions?.();
				closeInkWidth?.();
				closeInkWidth = null;
				inkSession?.setTool("select");
				const selection = this.captureActivePdfSelection(doc) ?? this.cachedPdfSelection(doc);
				const next = !selection && !keepArmed && this.pdfArmedColors.get(leaf) === color ? null : color;
				noteColor = color;
				notes.refreshToolbarTint(toolbar.note);
				if (next) this.pdfArmedColors.set(leaf, next);
				else this.pdfArmedColors.delete(leaf);
				toolbar.setTool(next);
				if (selection) void this.copyPdfSelectionLink(doc, selection, color);
			},
			colorLabel: (color) => getHighlightSlotLabel(this.settings, color),
			toggleSidebar: () => { void outlineSidebar.toggleSidebar(); },
			fitWidth: () => setPdfScale("page-width"),
			fitPage: () => setPdfScale("page-fit"),
			actualSize: () => setPdfScale("page-actual"),
			toggleAnnotationSidebar: () => annotationPane.toggle(),
			annotationSidebarVisible: () => annotationPane.visible,
			showSidebar: (anchor) => outlineSidebar.openMenu(doc, anchor),
			toggleNote: () => {
				inkSession?.setTool("select");
				closeInkWidth?.();
				closeInkWidth = null;
				notes.toggleSelectedPlacement();
			},
			showFormat: (anchor) => {
				const menu = buildLinkFormatMenu(doc, this.settings, {
					path: "Article.pdf", basename: "Article", subpath: "#page=2&selection=0,0,0,19",
					externalUrl: null, text: "The highlighted text", color: "yellow",
					colorLabel: getHighlightSlotLabel(this.settings, "yellow"),
					title: "Article", url: "", id: "", page: 2,
				}, {
					includeLegacyQuote: true,
					format: (preset) => {
						this.settings.linkTemplatePreset = preset;
						this.refreshCopyControls();
						void this.saveSettings().catch((error: unknown) => {
							new Notice("HTML++ could not save the link format: " + String(error));
						});
					},
				});
				menu.addSeparator();
				menu.addItem((item) => item.setTitle("Links").setIsLabel(true));
				menu.addItem((item) => item.setTitle("Page link").setIcon("file")
					.onClick(() => { void this.copyPdfLocationLink(leaf, "page"); }));
				menu.addItem((item) => item.setTitle("View link").setIcon("scan")
					.onClick(() => { void this.copyPdfLocationLink(leaf, "view"); }));
				const rect = anchor.getBoundingClientRect();
				menu.showAtPosition({ x: rect.left, y: rect.bottom }, doc);
			},
			toggleRectangle: () => {
				inkSession?.setTool("select");
				closeInkWidth?.();
				closeInkWidth = null;
				if (selecting) deactivate();
				else activate();
			},
		}, { pdfPlusCoexistence: pdfPlusLoaded });
		const refreshHistory = (): void => {
			const file = view.file;
			const enabled = this.settings.pdfDirectEditing && !Platform.isMobile && !!file;
			const localUndo = inkSession?.canUndo() ?? false;
			const localRedo = inkSession?.canRedo() ?? false;
			toolbar.setHistoryState(localUndo || (!!enabled && pdfHistoryAvailable(win, file, "undo")),
				localRedo || (!!enabled && pdfHistoryAvailable(win, file, "redo")));
		};
		this.pdfHistoryControls.add(refreshHistory);
		refreshHistory();
		const inkFile = view.file;
		if (inkFile && this.settings.pdfDirectEditing && !Platform.isMobile) {
			let existing = this.pdfInkSessions.get(leaf);
			if (existing && existing.filePath !== inkFile.path) {
				existing.session.dispose();
				this.pdfInkSessions.delete(leaf);
				existing = undefined;
			}
			const inkCallbacks: PdfInkCallbacks = {
				viewer: () => {
					const resolved = resolvePdfViewerForView(view);
					if (!resolved || leaf.view !== view || view.file !== inkFile) return null;
					const containerEl = resolved.containerEl;
					const scrollContainer = containerEl.matches(".pdf-viewer-container")
						? containerEl : containerEl.querySelector<HTMLElement>(".pdf-viewer-container") ?? containerEl;
					return {
						pdfViewer: resolved.pdfViewer as unknown as PdfInkViewer["pdfViewer"],
						scrollContainer,
					};
				},
				documentToken: () => resolvePdfViewerForView(view)?.pdfDocument ?? null,
				regionActive: () => selecting,
				textHighlightActive: () => this.pdfArmedColors.has(leaf),
				cancelRegion: () => { drag?.overlay.remove(); drag = null; },
				enabled: () => this.settings.pdfDirectEditing && !Platform.isMobile &&
					leaf.view === view && view.file === inkFile,
				readStoredInk: async () => {
					const pdf = resolvePdfViewerForView(view)?.pdfDocument as { getData?: () => Promise<Uint8Array> } | undefined;
					const bytes = pdf?.getData ? await pdf.getData() : undefined;
					if (!bytes) return [];
					const writer = await import("commons/pdf/direct-edit");
					return writer.readPdfInkRecords(bytes);
				},
				readDocumentBytes: async () => {
					const pdf = resolvePdfViewerForView(view)?.pdfDocument as { getData?: () => Promise<Uint8Array> } | undefined;
					if (!pdf?.getData) throw new Error("The PDF document is not ready.");
					return pdf.getData();
				},
				save: async (ops, options) => {
					let expectedHash: string;
					try {
						expectedHash = await this.pdfViewRevision(leaf, view, inkFile);
					} catch (error) {
						new Notice(`HTML++ could not save the ink: ${String(error)}`, 0);
						return null;
					}
					const refresh = options?.refresh === true;
					const result = await this.savePdfDirectMutation(inkFile, doc, {
						kind: "ink", ops, expectedHash, refresh,
					}, true);
					if (!result) return null;
					return { ids: result.ids };
				},
				settings: this.settings,
				annotationActions: (strokes) => this.pdfInkAnnotationActions(leaf, strokes),
				copyLink: async (page, strokeIds, preset) => {
					const ids = [...new Set(strokeIds)].sort();
					const text = await this.pdfDrawingLinkText(view, page, ids);
					const subpath = buildPdfAnnotationSubpath(page, ids[0], ids);
					if (!subpath) {
						new Notice("HTML++ could not build a link to the selected ink.");
						return;
					}
					await this.copyPdfHighlightLink(doc, inkFile, subpath, text, preset);
				},
				onToolState: (state: InkToolbarState) => {
					toolbar.setInkState(state);
					refreshHistory();
				},
				onHistoryChange: refreshHistory,
			};
			if (existing) {
				inkSession = existing.session;
				inkSession.attach(view.contentEl, inkCallbacks);
			} else {
				inkSession = new PdfInkSession(leaf, inkFile, inkCallbacks);
				this.pdfInkSessions.set(leaf, { filePath: inkFile.path, session: inkSession });
				inkSession.attach(view.contentEl);
			}
		}
		const releaseInkReloadGuard = inkSession
			? installPdfInkReloadGuard(this.app, win, view) : null;
		const onOutlineScroll = (event: Event): void => {
			const target = event.target;
			if (target instanceof win.Element && target.closest(".hpp-pdf-outline-panel")) return;
			updateOutlineActive();
		};
		container.addEventListener("scroll", onOutlineScroll, true);
		const editable = (): boolean => this.settings.pdfDirectEditing && !Platform.isMobile;
		const notes = this.createPdfNotesController(leaf, view, {
			editable,
			noteColor: () => noteColor ?? this.pdfRectangleColor(),
			beforePlacement: () => {
				deactivate();
				inkSession?.setTool("select");
				closeInkWidth?.();
				closeInkWidth = null;
				this.dismissPdfHighlightActions?.();
				this.pdfArmedColors.delete(leaf);
				this.removePdfSelectionPalette(doc);
				focusLeafAndWindow(this.app, leaf);
			},
			placementChanged: (active) => toolbar.setTool(active ? "note" : null),
		});
		notes.attachToolbarButton(toolbar.note);
		this.pdfNotes.set(leaf, notes);
		const stopNotePlacement = (): void => notes.stopPlacement();

		this.pdfLinkFormatControls.add(toolbar.setFormatLabel);
		const setPdfInkPresets = (presets: readonly InkPreset[]): void => toolbar.setInkPresets(presets);
		this.pdfInkPresetControls.add(setPdfInkPresets);
		toolbar.setFormatLabel(COPY_PRESETS[activePreset(this.settings)].label);
		this.pdfLinkedMarksControls.add(toolbar.setLinkedMarksShown);
		toolbar.setLinkedMarksShown(this.settings.showLinkedHighlightMarks);
		const copyAnnotation = (event: MouseEvent): void => {
			if (!(event.target instanceof win.Element)) return;
			const button = event.target.closest<HTMLElement>('.popupMeta .clickable-icon[aria-label="Copy"]');
			const popup = button?.closest<HTMLElement>(".popupWrapper[data-annotation-id]");
			const id = popup?.dataset.annotationId;
			const page = Number(popup?.closest<HTMLElement>(".page")?.dataset.pageNumber);
			const file = view.file;
			if (!button || !id || !Number.isInteger(page) || page < 1 || !file) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			void (async () => {
				const text = await readPdfAnnotationText(view, page, id);
				if (text === null || leaf.view !== view || view.file !== file) {
					new Notice("HTML++ could not read this PDF annotation. Reopen it and try again.");
					return;
				}
				if (await this.copyPdfHighlightLink(doc, file, `#page=${page}&annotation=${encodeURIComponent(id)}`, text)) {
					setIcon(button, "check");
				}
			})().catch((error: unknown) => new Notice("HTML++ could not copy the PDF annotation: " + String(error)));
		};
		if (!pdfPlusLoaded) container.addEventListener("click", copyAnnotation, true);
		const noteContextMenu = (event: MouseEvent): void => {
			if (!this.settings.pdfDirectEditing || Platform.isMobile ||
				this.activePdfRectangleModes.has(doc) || notes.placing ||
				!(event.target instanceof win.Element)) return;
			this.selectedPdfAnnotations.delete(leaf);
			const selection = doc.getSelection();
			const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
			const selectedText = !!range && !!(range.commonAncestorContainer instanceof win.Element
				? range.commonAncestorContainer : range.commonAncestorContainer.parentElement)?.closest(".page[data-page-number]");
			// Like HTML's selection menu, the native PDF selection menu gains "Add note to this paragraph".
			const addSelectionItem = (): void => {
				if (!selectedText || !range) return;
				this.pdfMenuAdditions.set(event, (menu) => menu.addItem((item) => item
					.setTitle("Add note to this paragraph").setIcon("sticky-note").setSection("selection")
					.onClick(() => void notes.addNoteForRange(range))));
			};
			const annotationTarget = event.target.closest("section[data-annotation-id]");
			const showImageMenu = (image: { page: number; block: PdfTextBlock }): void => {
				event.preventDefault();
				event.stopImmediatePropagation();
				const menu = new Menu();
				menu.addItem((item) => item.setTitle("Copy image").setIcon("image")
					.onClick(() => void notes.copyImage(image.page, image.block)));
				menu.addItem((item) => item.setTitle("Add note").setIcon("sticky-note")
					.onClick(() => void notes.addNoteToBlock(image.page, image.block)));
				menu.showAtPosition({ x: event.clientX, y: event.clientY }, doc);
			};
			const image = !selectedText && !annotationTarget ? notes.imageAt(event.clientX, event.clientY, event.target) : null;
			if (image) {
				showImageMenu(image);
				return;
			}
			if (!selectedText && !annotationTarget && notes.imageBlocksPending(event.clientX, event.clientY, event.target)) {
				// Image geometry is still loading (for example right after scrolling to a figure); wait for
				// it instead of letting the native menu win and losing the image actions.
				event.preventDefault();
				event.stopImmediatePropagation();
				const target = event.target;
				const x = event.clientX;
				const y = event.clientY;
				void notes.imageAtAsync(x, y, target).then((found) => { if (found) showImageMenu(found); });
				return;
			}
			let note = event.target.closest<HTMLElement>("section.textAnnotation[data-annotation-id], section.squareAnnotation[data-annotation-id], section.highlightAnnotation[data-annotation-id]");
			if (!note) {
				const highlights = pdfNativeHighlightsAtPoint(event.target, event.clientX, event.clientY);
				if (highlights.length > 1) {
					new Notice("Multiple PDF highlights overlap here. Choose a point belonging to only one highlight.");
					return;
				}
				note = highlights[0] ?? null;
			}
			const id = note?.dataset.annotationId;
			const page = Number(note?.closest<HTMLElement>(".page[data-page-number]")?.dataset.pageNumber);
			const file = view.file;
			if (!note || !id || !file || !Number.isInteger(page) || page < 1) {
				addSelectionItem();
				return;
			}
			this.selectedPdfAnnotations.set(leaf, { file, page, id });
			if (notes.manages(id)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				notes.showNoteMenu(id, event);
				return;
			}
			if (isPdfPlusLoaded(this.app) || note.classList.contains("highlightAnnotation") || note.classList.contains("squareAnnotation")) {
				addSelectionItem();
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();
			const menu = new Menu();
			menu.addItem((item) => item.setTitle("Edit PDF annotation contents").setIcon("pencil")
				.onClick(() => { void this.editPdfAnnotationContents(leaf, page, id); }));
			menu.addItem((item) => item.setTitle("Delete PDF annotation").setIcon("trash-2").setWarning(true)
				.onClick(() => { void this.deletePdfAnnotation(leaf, page, id); }));
			menu.showAtPosition({ x: event.clientX, y: event.clientY }, doc);
		};
		container.addEventListener("contextmenu", noteContextMenu, true);

		const updateOverlay = (clientX: number, clientY: number): void => {
			if (!drag) return;
			const bounds = drag.page.getBoundingClientRect();
			const pageLeft = bounds.left + drag.page.clientLeft;
			const pageTop = bounds.top + drag.page.clientTop;
			const pageWidth = drag.page.clientWidth || bounds.width;
			const pageHeight = drag.page.clientHeight || bounds.height;
			const pageRight = pageLeft + pageWidth;
			const pageBottom = pageTop + pageHeight;
			const x = Math.max(pageLeft, Math.min(clientX, pageRight));
			const y = Math.max(pageTop, Math.min(clientY, pageBottom));
			const startX = Math.max(pageLeft, Math.min(drag.startX, pageRight));
			const startY = Math.max(pageTop, Math.min(drag.startY, pageBottom));
			const left = Math.min(startX, x);
			const top = Math.min(startY, y);
			drag.overlay.style.left = `${left}px`;
			drag.overlay.style.top = `${top}px`;
			drag.overlay.style.width = `${Math.max(0, Math.max(startX, x) - left)}px`;
			drag.overlay.style.height = `${Math.max(0, Math.max(startY, y) - top)}px`;
		};

		const onPointerDown = (event: PointerEvent): void => {
			if (!selecting || drag || event.button !== 0 || !event.isPrimary) return;
			const ElementConstructor = win.Element;
			if (!(event.target instanceof ElementConstructor)) return;
			const page = event.target.closest<HTMLElement>(".page[data-page-number]");
			if (!page || !container.contains(page)) return;
			const bounds = page.getBoundingClientRect();
			if (!(page.clientWidth || bounds.width) || !(page.clientHeight || bounds.height)) return;
			event.preventDefault();
			event.stopPropagation();
			const overlay = doc.body.createDiv({ cls: "hpp-pdf-rect-selection", attr: { "aria-hidden": "true", "data-hpp-ui": "" } });
			const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
			Object.assign(overlay.style, {
				position: "fixed",
				zIndex: "2147483645",
				pointerEvents: "none",
				boxSizing: "border-box",
			});
			styleAreaSelection(overlay, this.pdfRectangleColor(), theme);
			drag = { page, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, overlay };
			updateOverlay(event.clientX, event.clientY);
		};

		const onPointerMove = (event: PointerEvent): void => {
			if (!selecting || !drag || drag.pointerId !== event.pointerId) return;
			event.preventDefault();
			event.stopPropagation();
			updateOverlay(event.clientX, event.clientY);
		};

		const onPointerUp = (event: PointerEvent): void => {
			if (!selecting || !drag || drag.pointerId !== event.pointerId) return;
			event.preventDefault();
			event.stopPropagation();
			const selected = drag;
			const rect = {
				left: Math.min(selected.startX, event.clientX),
				top: Math.min(selected.startY, event.clientY),
				right: Math.max(selected.startX, event.clientX),
				bottom: Math.max(selected.startY, event.clientY),
			};
			selected.overlay.remove();
			drag = null;
			void this.copyPdfRectangleLink(leaf, view, selected.page, rect);
		};

		const onPointerCancel = (event: PointerEvent): void => {
			if (!drag || drag.pointerId !== event.pointerId) return;
			event.preventDefault();
			event.stopPropagation();
			drag.overlay.remove();
			drag = null;
		};

		const onKeyDown = (event: KeyboardEvent): void => {
			if (!selecting || event.key !== "Escape") return;
			event.preventDefault();
			event.stopPropagation();
			deactivate();
		};

		deactivate = (): void => {
			if (!selecting) return;
			selecting = false;
			doc.removeEventListener("pointerdown", onPointerDown, true);
			doc.removeEventListener("pointermove", onPointerMove, true);
			doc.removeEventListener("pointerup", onPointerUp, true);
			doc.removeEventListener("pointercancel", onPointerCancel, true);
			doc.removeEventListener("keydown", onKeyDown, true);
			drag?.overlay.remove();
			drag = null;
			container.classList.remove("hpp-pdf-rect-selecting");
			toolbar.setTool(null);
			if (this.activePdfRectangleModes.get(doc) === deactivate) this.activePdfRectangleModes.delete(doc);
		};

		activate = (): void => {
			if (selecting) return;
			this.activePdfRectangleModes.get(doc)?.();
			inkSession?.setTool("select");
			closeInkWidth?.();
			closeInkWidth = null;
			stopNotePlacement();
			this.dismissPdfHighlightActions?.();
			this.pdfArmedColors.delete(leaf);
			this.removePdfSelectionPalette(doc);
			selecting = true;
			container.classList.add("hpp-pdf-rect-selecting");
			toolbar.setTool("area");
			doc.addEventListener("pointerdown", onPointerDown, true);
			doc.addEventListener("pointermove", onPointerMove, true);
			doc.addEventListener("pointerup", onPointerUp, true);
			doc.addEventListener("pointercancel", onPointerCancel, true);
			doc.addEventListener("keydown", onKeyDown, true);
			this.activePdfRectangleModes.set(doc, deactivate);
		};

		// N mirrors HTML's Add note shortcut: the selected highlight, then the selected paragraph, then placement.
		const onNoteKey = (event: KeyboardEvent): void => {
			if (event.key.toLowerCase() !== "n" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
				event.isComposing || event.defaultPrevented || notes.placing || selecting) return;
			if (this.pdfLeafForDocument(doc) !== leaf) return;
			const origin = event.composedPath()[0];
			const target = origin instanceof win.Element ? origin : null;
			if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
			if (target && !container.contains(target) && target !== doc.body) return;
			event.preventDefault();
			event.stopPropagation();
			if (this.pdfHighlightActionsLeaf === leaf && this.pdfHighlightActionsNote) {
				this.pdfHighlightActionsNote();
				return;
			}
			const selection = doc.getSelection();
			const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
			if (range && container.contains(range.commonAncestorContainer)) {
				inkSession?.setTool("select");
				closeInkWidth?.();
				closeInkWidth = null;
				void notes.addNoteForRange(range);
				return;
			}
			inkSession?.setTool("select");
			closeInkWidth?.();
			closeInkWidth = null;
			notes.toggleSelectedPlacement();
		};
		doc.addEventListener("keydown", onNoteKey, true);

		return () => {
			disposed = true;
			outlineUpdateGeneration++;
			outlineActiveTracker = null;
			container.removeEventListener("scroll", onOutlineScroll, true);
			for (const notify of outlineWaiters.splice(0)) notify();
			outlinePanel?.destroy();
			outlinePanel = null;
			doc.removeEventListener("keydown", onNoteKey, true);
			container.removeEventListener("contextmenu", outlineContextMenu, true);
			container.removeEventListener("click", copyAnnotation, true);
			container.removeEventListener("contextmenu", noteContextMenu, true);
			this.pdfHistoryControls.delete(refreshHistory);
			closeInkWidth?.();
			closeInkWidth = null;
			releaseInkReloadGuard?.();
			inkSession?.detach();
			this.pdfLinkFormatControls.delete(toolbar.setFormatLabel);
			this.pdfInkPresetControls.delete(setPdfInkPresets);
			this.pdfLinkedMarksControls.delete(toolbar.setLinkedMarksShown);
			this.pdfArmedColors.delete(leaf);
			annotationPane.destroy();
			if (this.pdfAnnotationPanes.get(leaf) === annotationPane) this.pdfAnnotationPanes.delete(leaf);
			if (metadataChangedRef !== undefined) metadataCache.offref?.(metadataChangedRef);
			if (metadataResolvedRef !== undefined) metadataCache.offref?.(metadataResolvedRef);
			if (pdfModifiedRef !== undefined) vault.offref?.(pdfModifiedRef);
			notes.dispose();
			if (this.pdfNotes.get(leaf) === notes) this.pdfNotes.delete(leaf);
			if (this.pdfHighlightActionsLeaf === leaf) this.dismissPdfHighlightActions?.();
			if (this.pdfSelectionSources.get(doc)?.leaf === leaf) this.removePdfSelectionPalette(doc);
			deactivate();
			toolbar.destroy();
		};
	}

	private pdfRectangleColor(): HighlightColorName {
		return HIGHLIGHT_PALETTE.find((entry) => entry.name === this.settings.defaultHighlightColor)?.name ?? "yellow";
	}

	private async copyPdfRectangleLink(
		leaf: WorkspaceLeaf,
		view: FileView,
		pageElement: HTMLElement,
		clientRect: Pick<DOMRect, "left" | "top" | "right" | "bottom">,
	): Promise<void> {
		const file = view.file;
		const resolved = resolvePdfViewerForView(view);
		if (leaf.view !== view || !file || !resolved) {
			new Notice("HTML++ could not access the current PDF page.");
			return;
		}
		const pageNumber = Number(pageElement.dataset.pageNumber);
		const viewer = resolved.pdfViewer as PdfViewerHandle["pdfViewer"];
		let pageView: ReturnType<NonNullable<PdfViewerHandle["pdfViewer"]["getPageView"]>>;
		try {
			pageView = viewer.getPageView?.(pageNumber - 1);
		} catch {
			new Notice("HTML++ could not access the selected PDF page.");
			return;
		}
		const viewport = pageView?.viewport;
		if (!viewport?.width || !viewport.height || !viewport.convertToPdfPoint) {
			new Notice("HTML++ could not map the rectangle to PDF coordinates.");
			return;
		}
		const subpath = capturePdfRectSubpath(pageElement, viewport as Parameters<typeof capturePdfRectSubpath>[1], clientRect);
		if (!subpath) {
			new Notice("Select a non-empty rectangle inside a rendered PDF page.");
			return;
		}
		let coloredSubpath = `${subpath}&color=${this.pdfRectangleColor()}`;
		if (this.settings.pdfDirectEditing && !Platform.isMobile) {
			const geometry = capturePdfAnnotationGeometry(pageElement,
				viewport as Parameters<typeof capturePdfAnnotationGeometry>[1], [clientRect]);
			if (!geometry) {
				new Notice("HTML++ could not map the rectangle to PDF coordinates.");
				return;
			}
			let expectedHash: string;
			try { expectedHash = await this.pdfViewRevision(leaf, view, file); }
			catch (error) { new Notice("HTML++ could not edit the PDF: " + String(error), 0); return; }
			const saved = await this.savePdfDirectMutation(file, view.containerEl.ownerDocument, {
				kind: "square", expectedHash,
				options: {
					page: pageNumber,
					rect: geometry.rect,
					contents: "HTML++ PDF rectangle",
					color: pdfAnnotationColor(this.pdfRectangleColor()),
				},
			});
			if (!saved?.id) return;
			coloredSubpath = `${subpath}&annotation=${encodeURIComponent(saved.id)}&color=${this.pdfRectangleColor()}`;
		}
		let payload: string;
		try {
			const link = this.app.fileManager.generateMarkdownLink(file, this.recentMarkdownTarget()?.path ?? "", coloredSubpath);
			payload = link.startsWith("!") ? link : `!${link}`;
		} catch (error) {
			new Notice("HTML++ could not format the PDF rectangle link: " + String(error));
			return;
		}
		await this.outputPdfLink(view.containerEl.ownerDocument, payload, "rectangle");
	}

	async setPdfLinkOutputMode(mode: PdfLinkOutputMode): Promise<void> {
		if (!isPdfLinkOutputMode(mode) || mode === this.settings.pdfLinkOutputMode) return;
		const previousMode = this.settings.pdfLinkOutputMode;
		this.settings.pdfLinkOutputMode = mode;
		try {
			await this.saveSettings();
		} catch (error) {
			if (this.settings.pdfLinkOutputMode === mode) this.settings.pdfLinkOutputMode = previousMode;
			new Notice("HTML++ could not save the PDF link output preference: " + String(error));
		}
	}

	private async outputPdfLink(doc: Document, payload: string, kind: PdfLinkKind): Promise<boolean> {
		if (this.settings.pdfLinkOutputMode === "note") {
			const target = this.recentMarkdownTarget();
			const view = target?.leaf.view;
			if (!target || !isLeafAttached(target.leaf) || !(view instanceof MarkdownView) || view.file?.path !== target.path) {
				new Notice("HTML++ could not write the PDF link: the last Markdown note is no longer open.");
				return false;
			}
			try {
				view.editor.replaceSelection(payload);
				await view.save();
			} catch (error) {
				new Notice("HTML++ could not write the PDF link to " + target.path + ": " + String(error));
				return false;
			}
			if (this.settings.autoFocusPasteTarget) {
				focusLeafAndWindow(this.app, target.leaf);
				view.editor.focus();
			}
			new Notice("PDF " + kind + " link written to " + target.path + ".");
			return true;
		}
		if (!await this.writePdfClipboard(doc, payload)) return false;
		new Notice("PDF " + kind + " link copied to the clipboard.");
		return true;
	}

	private async writePdfClipboard(doc: Document, payload: string): Promise<boolean> {
		const win = ownerWindow(doc.body);
		if (!win) {
			new Notice("HTML++ could not access the PDF window clipboard.");
			return false;
		}
		try {
			if (await writeClipboardIn(win, payload)) return true;
		} catch {
			// Report clipboard failures consistently with a denied write.
		}
		new Notice("HTML++ could not access the clipboard in this window.");
		return false;
	}

	private async savePdfDirectMutation(
		file: TFile,
		doc: Document,
		mutation: PdfDirectEditMutation,
		quiet = false,
	): Promise<{ kind: "saved"; id?: string; ids?: Record<string, string>; hash?: string } | null> {
		if (!this.settings.pdfDirectEditing || Platform.isMobile) {
			new Notice("Direct PDF editing is unavailable; no changes were saved.");
			return null;
		}
		const win = doc.defaultView;
		if (!win) {
			new Notice("HTML++ could not access the desktop filesystem.");
			return null;
		}
		const result = await stagedSavePdfDirectEdit(this.app, win, file, mutation);
		if (result.kind === "saved") {
			this.refreshPdfHistoryControls();
			if (!quiet) new Notice(mutation.kind === "delete" ? "PDF annotation deleted." : "PDF annotation saved.");
			return result;
		}
		if (result.kind === "conflict") {
			this.offerPdfConflictCopy(win, file, result.candidate);
			return null;
		}
		new Notice(`HTML++ could not edit the PDF: ${result.error}`, 0);
		return null;
	}

	refreshPdfHistoryControls(): void {
		for (const refresh of this.pdfHistoryControls) refresh();
	}

	private async restorePdfHistory(view: FileView, direction: "undo" | "redo"): Promise<void> {
		const file = view.file;
		const win = view.containerEl.ownerDocument.defaultView;
		if (!this.settings.pdfDirectEditing || Platform.isMobile || !file || !win) return;
		const result = await restorePdfDirectEdit(this.app, win, file, direction);
		this.refreshPdfHistoryControls();
		if (result.kind === "saved") new Notice(direction === "undo" ? "PDF edit undone." : "PDF edit redone.");
		else if (result.kind === "conflict") this.offerPdfConflictCopy(win, file, result.candidate);
		else new Notice(`HTML++ could not ${direction} the PDF edit: ${result.error}`, 0);
	}

	private offerPdfConflictCopy(win: Window, file: TFile, candidate: Uint8Array): void {
		const notice = new Notice("The PDF changed externally; no changes were saved. Save this revision as a copy?", 0);
		notice.messageEl.addEventListener("click", (event) => event.stopPropagation());
		const button = notice.messageEl.createEl("button", { text: "Save As", cls: "mod-cta" });
		button.addEventListener("click", () => {
			button.disabled = true;
			void offerPdfDirectEditSaveAs(this.app, win, file, candidate).then((saved) => {
				if (saved) notice.hide();
				else button.disabled = false;
			}).catch((error: unknown) => {
				button.disabled = false;
				new Notice("HTML++ could not save the PDF copy: " + String(error), 0);
			});
		});
		notice.messageEl.createEl("button", { text: "Dismiss" }).addEventListener("click", () => notice.hide());
	}

	private async pdfViewRevision(leaf: WorkspaceLeaf, view: typeof leaf.view, file: TFile): Promise<string> {
		const win = view.containerEl.ownerDocument.defaultView;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		if (!win || !pdf) throw new Error("The current PDF is unavailable.");
		const hash = await readPdfLoadedRevision(this.app, win, file, pdf as Parameters<typeof readPdfLoadedRevision>[3]);
		if (leaf.view !== view || (view as FileView).file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
			throw new Error("The PDF changed before the annotation could be saved.");
		}
		return hash;
	}

	private async deletePdfAnnotation(leaf: WorkspaceLeaf, page: number, idOrIds: string | readonly string[]): Promise<void> {
		const view = leaf.view;
		const ids = typeof idOrIds === "string" ? [idOrIds] : [...idOrIds];
		if (!ids.length || !(view instanceof FileView) || !view.file || !this.settings.pdfDirectEditing || Platform.isMobile) return;
		const file = view.file;
		const doc = view.contentEl.ownerDocument;
		const win = doc.defaultView;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		if (!win || !pdf) { new Notice("HTML++ could not access the current PDF annotation."); return; }
		if (ids.length === 1 && await this.pdfNotes.get(leaf)?.deleteNote(ids[0])) return;
		try {
			let expectedHash = "";
			for (const id of ids) {
				const snapshot = await readPdfAnnotationForDelete(this.app, win, file,
					pdf as Parameters<typeof readPdfAnnotationForDelete>[3], page, id);
				expectedHash = snapshot.expectedHash;
			}
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
				throw new Error("The PDF changed before the annotation could be deleted.");
			}
			focusLeafAndWindow(this.app, leaf);
			if (!await confirmPdfAnnotationDeletion(this.app, doc)) return;
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
				throw new Error("The PDF changed before the annotation could be deleted.");
			}
			const mutation: PdfDirectEditMutation = ids.length > 1
				? { kind: "delete-group", ids, expectedHash }
				: { kind: "delete", id: ids[0], expectedHash };
			await this.savePdfDirectMutation(file, doc, mutation);
		} catch (error) { new Notice("HTML++ could not delete the PDF annotation: " + String(error), 0); }
	}

	private async editPdfFreeText(leaf: WorkspaceLeaf, page: number, id: string): Promise<void> {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file) return;
		if (!this.settings.pdfDirectEditing || Platform.isMobile) {
			new Notice("Enable Direct PDF editing on desktop to edit PDF text boxes.");
			return;
		}
		const file = view.file;
		const doc = view.contentEl.ownerDocument;
		const win = doc.defaultView;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		if (!win || !pdf) {
			new Notice("HTML++ could not access the current PDF annotation.");
			return;
		}
		try {
			const snapshot = await readPdfAnnotationForFreeTextEdit(this.app, win, file,
				pdf as Parameters<typeof readPdfAnnotationForFreeTextEdit>[3], page, id);
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
				throw new Error("The PDF changed before the text editor opened.");
			}
			const section = this.pdfAnnotationSection(view.contentEl, page, id);
			const rect = section?.getBoundingClientRect();
			const pdfWidth = snapshot.rect[2] - snapshot.rect[0];
			const scale = rect && pdfWidth > 0 ? rect.width / pdfWidth : 1;
			focusLeafAndWindow(this.app, leaf);
			const contents = await editPdfFreeTextInline({
				doc,
				rect: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
					: { left: 0, top: 0, width: 140, height: 40 },
				fontSize: snapshot.fontSize * scale,
				initialText: snapshot.contents,
			});
			if (contents === null || contents === snapshot.contents) return;
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
				throw new Error("The PDF changed before the text could be saved.");
			}
			await this.savePdfDirectMutation(file, doc, { kind: "free-text", id, contents, expectedHash: snapshot.expectedHash });
		} catch (error) {
			new Notice("HTML++ could not edit the PDF text box: " + String(error), 0);
		}
	}

	private async pdfDrawingLinkText(view: FileView, page: number, strokes: readonly string[]): Promise<string> {
		const host = view.contentEl;
		const pageEl = host.querySelector<HTMLElement>(`.page[data-page-number="${page}"]`);
		const sections = queryPdfAnnotationSections(host, page, strokes);
		let highlighter = false;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument as {
			getPage?: (page: number) => Promise<{ getAnnotations?: () => Promise<unknown[]> }>;
		} | undefined;
		try {
			if (pdf?.getPage) {
				const annotations = await (await pdf.getPage(page)).getAnnotations?.() ?? [];
				const selected = annotations.filter((annotation): annotation is Record<string, unknown> => {
					if (!annotation || typeof annotation !== "object") return false;
					const record = annotation as Record<string, unknown>;
					return typeof record.id === "string" && strokes.includes(record.id);
				});
				highlighter = selected.length > 0 && selected.length === strokes.length && selected.every((annotation) => {
					const border = annotation.borderStyle as { rawWidth?: number; width?: number } | undefined;
					return isHighlighterInk({
						id: typeof annotation.id === "string" ? annotation.id : "", subtype: typeof annotation.subtype === "string" ? annotation.subtype : "Ink", rect: [0, 0, 0, 0],
						borderStyle: border, opacity: typeof annotation.opacity === "number" ? annotation.opacity : undefined,
					});
				});
			}
		} catch {
			highlighter = false;
		}
		if (highlighter && pageEl && sections.length) {
			const rects = sections.map((section) => section.getBoundingClientRect());
			const spans = Array.from(pageEl.querySelectorAll<HTMLElement>(".textLayer span"))
				.filter((span) => !span.children.length && !!span.textContent?.trim())
				.map((span) => ({ text: span.textContent ?? "", rect: span.getBoundingClientRect() }))
				.filter(({ rect }) => rect.width > 0 && rect.height > 0 && rects.some((target) => {
					const width = Math.min(rect.right, target.right) - Math.max(rect.left, target.left);
					const height = Math.min(rect.bottom, target.bottom) - Math.max(rect.top, target.top);
					return width > 0 && height >= Math.min(rect.height, target.height) * 0.35;
				}))
				.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
			const text = spans.map((span) => span.text).join(" ").replace(/\s+/g, " ").trim();
			if (text) return text;
		}
		return `Drawing, page ${page}`;
	}

	private async readPdfInkAnnotationContents(leaf: WorkspaceLeaf, page: number, id: string): Promise<{ contents: string; expectedHash: string }> {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file) throw new Error("The selected PDF drawing is unavailable.");
		const file = view.file;
		const win = view.contentEl.ownerDocument.defaultView;
		if (!win) throw new Error("The PDF drawing's window is unavailable.");
		const bytes = new Uint8Array(await this.app.vault.readBinary(file));
		const pdfjs = await loadPdfJs() as {
			getDocument(options: { data: Uint8Array }): {
				promise: Promise<Parameters<typeof readPdfAnnotationForEdit>[3]>;
				destroy(): Promise<void>;
			};
		};
		const task = pdfjs.getDocument({ data: bytes });
		try {
			const current = await task.promise;
			const annotations = await (await current.getPage(page)).getAnnotations();
			const primary = annotations.find((annotation): annotation is { id: string; subtype?: unknown } =>
				!!annotation && typeof annotation === "object" && "id" in annotation && annotation.id === id);
			if (!primary || primary.subtype !== "Ink") throw new Error("The selected PDF ink annotation is no longer available.");
			const snapshot = await readPdfAnnotationForEdit(this.app, win, file, current, page, id);
			if (leaf.view !== view || view.file !== file) throw new Error("The PDF changed before the drawing note opened.");
			return snapshot;
		} finally {
			await task.destroy();
		}
	}

	async pdfInkAnnotationActions(leaf: WorkspaceLeaf, strokes: readonly Pick<InkStroke, "id" | "page">[]): Promise<Pick<HighlightActions, "noteLabel" | "note" | "copyNote" | "linkingNotes">> {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file || !strokes.length) throw new Error("The selected PDF drawing is unavailable.");
		const file = view.file;
		const doc = view.contentEl.ownerDocument;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		const page = strokes[0].page;
		const ids = [...new Set(strokes.map((stroke) => stroke.id))].sort();
		if (!pdf || typeof pdf.getPage !== "function" || !page || strokes.some((stroke) => stroke.page !== page)) throw new Error("The selected PDF drawing has no readable page.");
		const { contents } = await this.readPdfInkAnnotationContents(leaf, page, ids[0]);
		if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) throw new Error("The PDF changed before the drawing note opened.");
		const linking = new Map<string, PdfBacklinkOccurrence>();
		for (const match of discoverPdfBacklinks(this.app, file).resolved) {
			const parsed = parsePdfSubpath(match.subpath);
			if (parsed.page !== page || ![parsed.annotation, ...(parsed.strokes ?? [])].some((id) => id && ids.includes(id))) continue;
			if (!linking.has(match.sourcePath)) linking.set(match.sourcePath, match);
		}
		return {
			noteLabel: contents.trim() ? "Note" : "Add note",
			note: () => {
				if (leaf.view !== view || view.file !== file) { new Notice("The PDF drawing is no longer available."); return; }
				void this.editPdfAnnotationContents(leaf, page, ids[0], true);
			},
			copyNote: contents.trim() ? () => {
				const subpath = buildPdfAnnotationSubpath(page, ids[0], ids);
				if (!subpath) { new Notice("HTML++ could not build a link to the drawing note."); return; }
				void this.copyPdfHighlightLink(doc, file, subpath, contents.trim())
					.catch((error: unknown) => new Notice("HTML++ could not copy the drawing note: " + String(error), 0));
			} : undefined,
			linkingNotes: [...linking.values()].map((match) => ({
				path: match.sourcePath,
				label: linking.size === 1 ? "Open linking note" : `Open linking note: ${markdownReferenceLabel(match)}`,
				open: () => openMarkdownReferenceSource(this.app, match, doc.defaultView),
			})),
		};
	}

	private async editPdfAnnotationContents(leaf: WorkspaceLeaf, page: number, id: string, ink = false): Promise<void> {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file) return;
		if (!this.settings.pdfDirectEditing || Platform.isMobile) {
			new Notice("Enable Direct PDF editing on desktop to edit annotation contents.");
			return;
		}
		if (!ink && await this.pdfNotes.get(leaf)?.editNote(id)) return;
		const file = view.file;
		const doc = view.contentEl.ownerDocument;
		const win = doc.defaultView;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		if (!win || !pdf) {
			new Notice("HTML++ could not access the current PDF annotation.");
			return;
		}
		try {
			const snapshot = ink ? await this.readPdfInkAnnotationContents(leaf, page, id)
				: await readPdfAnnotationForEdit(this.app, win, file,
					pdf as Parameters<typeof readPdfAnnotationForEdit>[3], page, id);
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) throw new Error("The PDF changed before the annotation editor opened.");
			focusLeafAndWindow(this.app, leaf);
			const contents = await requestPdfNote(this.app, doc, snapshot.contents);
			if (contents === null || contents === snapshot.contents) return;
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) throw new Error("The PDF changed before the annotation could be saved.");
			await this.savePdfDirectMutation(file, doc, { kind: "edit", id, contents, expectedHash: snapshot.expectedHash });
		} catch (error) {
			new Notice("HTML++ could not edit the PDF annotation: " + String(error), 0);
		}
	}

	private createPdfNotesController(leaf: WorkspaceLeaf, view: FileView,
		options: Pick<PdfNotesHost, "editable" | "noteColor" | "beforePlacement" | "placementChanged">): PdfNotesController {
		const doc = view.containerEl.ownerDocument;
		const win = doc.defaultView ?? activeWindow;
		const currentPdf = () => leaf.view === view ? resolvePdfViewerForView(view) : null;
		return new PdfNotesController({
			app: this.app,
			filePath: () => view.file?.path ?? null,
			contentEl: view.contentEl,
			editable: options.editable,
			pdfDocument: () => (currentPdf()?.pdfDocument ?? null) as PdfNotesDocument | null,
			viewer: () => (currentPdf()?.pdfViewer ?? null) as PdfNotesViewer | null,
			readNotes: async () => {
				const pdf = currentPdf()?.pdfDocument as { getData?: () => Promise<Uint8Array> } | undefined;
				if (!pdf?.getData) return [];
				const [{ readPdfNotes }, bytes] = await Promise.all([import("commons/pdf/direct-edit"), pdf.getData()]);
				return readPdfNotes(bytes);
			},
			save: async (mutation, quiet) => {
				const file = view.file;
				if (!file || leaf.view !== view) return null;
				const expectedHash = await this.pdfViewRevision(leaf, view, file);
				return this.savePdfDirectMutation(file, doc, { ...mutation, expectedHash }, quiet);
			},
			noteColor: options.noteColor,
			colorLabel: (color) => getHighlightSlotLabel(this.settings, color),
			flashSetting: () => this.settings.noteHighlightFlash ?? "both",
			flashUnlinkedNoteOnHover: () => this.settings.flashUnlinkedNoteOnHover !== false,
			tintOpenAnchor: () => this.settings.tintOpenNoteAnchor,
			flashHighlight: (page, id) => this.flashPdfAnnotation(view, page, id),
			copyLink: (note) => {
				const file = view.file;
				const subpath = buildPdfNoteSubpath(note.page, note.id);
				if (!file || !subpath) {
					new Notice("HTML++ could not build a link to this PDF note.");
					return;
				}
				void this.copyPdfHighlightLink(doc, file, subpath, note.contents.trim());
			},
			clipboard: {
				copy: (text) => this.writePdfClipboard(doc, text),
				paste: async () => {
					try {
						const text = await readClipboardIn(win);
						if (text === null) new Notice("HTML++ could not access the clipboard in this window.");
						return text;
					} catch (error) {
						new Notice(`HTML++ could not paste note text: ${String(error)}`);
						return null;
					}
				},
			},
			beforePlacement: options.beforePlacement,
			placementChanged: options.placementChanged,
		});
	}

	/** PDF++ owns a leaf whose direct editing is off; note links still show the note, read-only, as HTML does. */
	private readOnlyPdfNotes(leaf: WorkspaceLeaf): PdfNotesController | null {
		const view = leaf.view;
		if (!(view instanceof FileView) || !isPdfView(view)) return null;
		const existing = this.pdfReadOnlyNotes.get(leaf);
		if (existing?.view === view) return existing.notes;
		existing?.notes.dispose();
		const notes = this.createPdfNotesController(leaf, view, {
			editable: () => false,
			noteColor: () => this.pdfRectangleColor(),
			beforePlacement: () => undefined,
			placementChanged: () => undefined,
		});
		this.pdfReadOnlyNotes.set(leaf, { view, notes });
		return notes;
	}

	private disposeReadOnlyPdfNotes(keep?: (leaf: WorkspaceLeaf, view: FileView) => boolean): void {
		for (const [leaf, entry] of this.pdfReadOnlyNotes) {
			if (keep?.(leaf, entry.view)) continue;
			entry.notes.dispose();
			this.pdfReadOnlyNotes.delete(leaf);
		}
	}

	private async openPdfHighlightNote(leaf: WorkspaceLeaf, page: number, id: string,
		requireNote: boolean, color?: HighlightColorName): Promise<void> {
		const notes = this.pdfNotes.get(leaf) ?? (requireNote ? this.readOnlyPdfNotes(leaf) : null);
		const text = this.pdfAnnotationSection(leaf.view.containerEl, page, id)?.textContent ?? "";
		const opened = await notes?.openNote(page, id, requireNote ? {} : { highlight: { text, color } });
		if (!opened && requireNote) new Notice("HTML++ could not open the attached PDF note: the linked PDF note no longer exists.", 0);
	}

	private pdfAnnotationSection(host: HTMLElement, page: number, id: string): HTMLElement | undefined {
		return Array.from(host.querySelectorAll<HTMLElement>(`.page[data-page-number="${page}"] section[data-annotation-id]`))
			.find((element) => element.dataset.annotationId === id);
	}

	private flashPdfAnnotation(view: FileView, page: number, id: string): void {
		const resolved = resolvePdfViewerForView(view);
		const scrollContainer = view.contentEl.querySelector<HTMLElement>(".pdf-viewer-container");
		if (!resolved || !scrollContainer || !flashPdfTarget({ pdfViewer: resolved.pdfViewer as PdfViewerHandle["pdfViewer"], scrollContainer },
			`#page=${page}&annotation=${encodeURIComponent(id)}`, () => undefined)) {
			new Notice("The linked PDF highlight is no longer available.");
		}
	}

	private pdfHighlightColor(color: number[] | undefined): HighlightColorName | undefined {
		return pdfColorName(color?.map((component) => component / 255));
	}

	private async recolorPdfHighlight(leaf: WorkspaceLeaf, page: number, id: string, color: HighlightColorName): Promise<void> {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file || !this.settings.pdfDirectEditing || Platform.isMobile) {
			new Notice("Direct PDF editing is unavailable; no changes were saved.");
			return;
		}
		const file = view.file;
		const doc = view.contentEl.ownerDocument;
		const win = doc.defaultView;
		const pdf = resolvePdfViewerForView(view)?.pdfDocument;
		if (!win || !pdf) { new Notice("HTML++ could not access the current PDF annotation."); return; }
		try {
			const snapshot = await readPdfAnnotationForDelete(this.app, win, file,
				pdf as Parameters<typeof readPdfAnnotationForDelete>[3], page, id);
			if (leaf.view !== view || view.file !== file || resolvePdfViewerForView(view)?.pdfDocument !== pdf) {
				throw new Error("The PDF changed before the highlight could be recolored.");
			}
			await this.savePdfDirectMutation(file, doc, { kind: "recolor", id, color: pdfAnnotationColor(color), expectedHash: snapshot.expectedHash });
		} catch (error) {
			new Notice("HTML++ could not recolor the PDF highlight: " + String(error), 0);
		}
	}

	private showPdfHighlightActions(leaf: WorkspaceLeaf, target: PdfHighlightActionTarget, event: MouseEvent): boolean {
		const view = leaf.view;
		if (!(view instanceof FileView) || !view.file) return false;
		const doc = view.contentEl.ownerDocument;

		const gesture = event.type === "contextmenu" ? "context-menu" : "click";
		const interaction = resolveLinkedHighlightInteraction({
			gesture,
			tool: this.activePdfRectangleModes.has(doc) || this.pdfNotes.get(leaf)?.placing ? "placement" :
				this.pdfArmedColors.has(leaf) ? "highlight" : "select",
			hasSavedHighlight: true,
			hasBacklink: target.backlinks.length > 0,
		});
		if (interaction !== "actions" && interaction !== "menu") return false;
		const file = view.file;
		const parsed = parsePdfSubpath(target.subpath);
		const page = parsed.page;
		if (!page) return false;
		const id = parsed.annotation ?? "";
		const anchorKind = pdfAnnotationKindForSection(target.anchor);
		let kind: HighlightActionKind | undefined =
			parsed.rect || target.anchor.classList.contains("squareAnnotation") ? "area" :
				parsed.strokes?.length || anchorKind === "drawing" ? "drawing" :
					anchorKind === "textbox" ? "textbox" :
						anchorKind === "annotation" ? "annotation" : undefined;
		const color = HIGHLIGHT_PALETTE.find((entry) => entry.name === parsed.color)?.name;
		let areaSubpath = parsed.rect ? target.subpath : "";
		let selectedStrokes: string[] = parsed.strokes?.length ? [...parsed.strokes] : id ? [id] : [];
		if (kind === "drawing" && parsed.strokes?.length &&
			this.pdfInkSessions.get(leaf)?.session.selectDrawing(page, selectedStrokes)) return true;
		let strokePicking = false;
		let appearanceContents: string | undefined;
		const strokeLabel = (): string => "Select strokes";
		const readText = async (): Promise<string> => {
			if (kind === "drawing") {
				if (leaf.view !== view || view.file !== file) throw new Error("The PDF drawing is no longer readable.");
				return this.pdfDrawingLinkText(view, page, selectedStrokes.length ? selectedStrokes : [id]);
			}
			if (kind === "textbox") {
				if (leaf.view !== view || view.file !== file) throw new Error("The PDF text box is no longer readable.");
				return (appearanceContents ?? "").trim();
			}
			if (kind === "annotation") {
				if (appearanceContents?.trim()) return appearanceContents.trim();
				const text = id ? await readPdfAnnotationText(view, page, id).catch(() => null) : null;
				return text?.trim() || `Annotation, page ${page}`;
			}
			const text = id ? await readPdfAnnotationText(view, page, id)
				: parsed.selection ? readPdfBacklinkSelectionText(view, target.subpath) : "";
			if (text === null || leaf.view !== view || view.file !== file) throw new Error("The PDF highlight is no longer readable.");
			return text;
		};
		const unsupported = (action: string) => new Notice(`${action} is not implemented for this PDF annotation.`);
		const actions: HighlightActions = {
			kind,
			color,
			label: (slot) => getHighlightSlotLabel(this.settings, slot),
			recolor: (color) => {
				if (!id) { unsupported("Changing the category"); return; }
				this.dismissPdfHighlightActions?.();
				void this.recolorPdfHighlight(leaf, page, id, color);
			},
			noteLabel: "Add note",
			note: () => {
				if (kind !== undefined && kind !== "area" && kind !== "drawing") return;
				if (!id) { unsupported("Editing this highlight"); return; }
				this.dismissPdfHighlightActions?.();
				if (kind === "area" || kind === "drawing") void this.editPdfAnnotationContents(leaf, page, kind === "drawing" ? selectedStrokes[0] : id);
				else void this.openPdfHighlightNote(leaf, page, id, false, actions.color);
			},
			remove: () => {
				if (!id) {
					unsupported("Deleting this highlight");
					return;
				}
				if (!this.settings.pdfDirectEditing || Platform.isMobile) {
					new Notice("Enable Direct PDF editing on desktop to delete PDF annotations.");
					return;
				}
				if (kind === "drawing") void this.deletePdfAnnotation(leaf, page, selectedStrokes);
				else void this.deletePdfAnnotation(leaf, page, id);
			},
			linkingNotes: target.backlinks.map((match) => ({
				path: match.sourcePath,
				label: target.backlinks.length === 1 ? "Open linking note" : `Open linking note: ${markdownReferenceLabel(match)}`,
				open: () => openMarkdownReferenceSource(this.app, match, doc.defaultView),
			})),
			copy: (preset) => {
				if (kind === "area") {
					if (!areaSubpath) { new Notice("HTML++ could not read the PDF area bounds."); return; }
					if (preset) {
						void this.copyPdfHighlightLink(doc, file, areaSubpath, "", preset)
							.catch((error: unknown) => new Notice("HTML++ could not copy the PDF area link: " + String(error), 0));
						return;
					}
					try {
						const link = this.app.fileManager.generateMarkdownLink(file, this.recentMarkdownTarget()?.path ?? "", areaSubpath);
						void this.outputPdfLink(doc, link.startsWith("!") ? link : `!${link}`, "rectangle")
							.catch((error: unknown) => new Notice("HTML++ could not copy the PDF area link: " + String(error), 0));
					} catch (error) { new Notice("HTML++ could not format the PDF area link: " + String(error), 0); }
					return;
				}
				const subpath = kind === "drawing"
					? selectedStrokes.length ? buildPdfAnnotationSubpath(page, selectedStrokes[0], selectedStrokes) : null
					: kind === "textbox" || kind === "annotation" ? buildPdfAnnotationSubpath(page, id) : target.subpath;
				if (!subpath) { new Notice("HTML++ could not build the PDF annotation link."); return; }
				void (async () => {
					const text = await readText();
					await this.copyPdfHighlightLink(doc, file, subpath, text, preset);
				})().catch((error: unknown) => new Notice("HTML++ could not copy the PDF annotation link: " + String(error)));
			},
			copyText: () => {
				if (parsed.rect || kind !== undefined) {
					unsupported("Copying text from this annotation");
					return;
				}
				void readText().then(async (text) => {
					if (await this.writePdfClipboard(doc, text)) new Notice("Highlight text copied.");
				}).catch((error: unknown) => new Notice("HTML++ could not copy the PDF highlight text: " + String(error)));
			},
		};
		this.dismissPdfHighlightActions?.();
		const host = view.contentEl;
		const scroller = target.anchor.closest(".pdf-viewer-container");
		const win = doc.defaultView;
		let anchor = target.anchor;
		let cancelPosition: (() => void) | undefined;
		const findAnchor = (): HTMLElement | null => {
			if (kind !== "drawing" && anchor.isConnected) return anchor;
			if (!id) return null;
			const ids = kind === "drawing" ? selectedStrokes : [id];
			const sections = queryPdfAnnotationSections(host, page, ids);
			if (sections.length) {
				if (kind !== "drawing") anchor = sections[0];
				return sections[0];
			}
			return kind === "drawing" && anchor.isConnected ? anchor : null;
		};
		const findDrawingSections = (): HTMLElement[] => kind === "drawing"
			? queryPdfAnnotationSections(host, page, selectedStrokes) : [];
		const removeNativePopup = (): void => {
			const ids = kind === "drawing" ? selectedStrokes : id ? [id] : [];
			if (!ids.length) return;
			const pageEl = findAnchor()?.closest(".page") ?? host.querySelector(`.page[data-page-number="${page}"]`);
			for (const popup of pageEl?.querySelectorAll<HTMLElement>(".annotationLayer .popupWrapper[data-annotation-id]") ?? []) {
				if (ids.includes(popup.dataset.annotationId ?? "")) popup.remove();
			}
		};
		removeNativePopup();
		host.classList.add("hpp-pdf-highlight-actions-open");
		let toolbar: HTMLElement | undefined;
		let openMenu: Menu | undefined;
		const buildDrawingOutline = (sections: HTMLElement[]): HighlightOutline | null => {
			if (!sections.length) return null;
			const pageEl = sections[0].closest<HTMLElement>(".page") ?? host.querySelector<HTMLElement>(`.page[data-page-number="${page}"]`) ?? undefined;
			const outline = buildPdfInkOutline(sections, { page: pageEl });
			return outline ? { path: outline.path, bounds: outline.bounds } : null;
		};
		const drawSelection = (): { left: number; top: number; bottom: number } | null => {
			if (kind === "drawing") {
				const sections = findDrawingSections();
				const outline = buildDrawingOutline(sections);
				if (outline) {
					drawSelectedHighlightRegion(doc, [], targetHighlightColor(host), outline);
					return outline.bounds;
				}
				clearSelectedHighlightRegion(doc);
				return sections.length ? null : anchor.isConnected ? anchor.getBoundingClientRect() : null;
			}
			const current = findAnchor();
			if (!current) { clearSelectedHighlightRegion(doc); return null; }
			drawSelectedHighlightRegion(doc, Array.from(current.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0), targetHighlightColor(host));
			return current.getBoundingClientRect();
		};
		const configureKind = (): void => {
			const colored = kind === undefined || kind === "area";
			actions.kind = kind;
			actions.showColors = colored;
			actions.showNote = colored || kind === "drawing";
			actions.color = colored ? actions.color : undefined;
			if (kind === "textbox") {
				actions.editText = () => {
					if (!this.settings.pdfDirectEditing || Platform.isMobile) {
						new Notice("Enable Direct PDF editing on desktop to edit PDF text boxes.");
						return;
					}
					this.dismissPdfHighlightActions?.();
					void this.editPdfFreeText(leaf, page, id);
				};
			} else {
				actions.editText = undefined;
			}
			if (kind === "drawing") {
				actions.clearSelection = () => { this.pdfInkSessions.get(leaf)?.session.deselect(); this.dismissPdfHighlightActions?.(); };
				actions.inkColors = { pick: (name) => {
					const ids = [...selectedStrokes], pen = inkPen(name);
					void (async () => {
						const expectedHash = await this.pdfViewRevision(leaf, view, file);
						this.dismissPdfHighlightActions?.();
						await this.savePdfDirectMutation(file, doc, { kind: "ink", expectedHash, ops: [
							{ kind: "recolor", ids, color: [...pen.rgb], colorName: name },
						] });
					})().catch((error: unknown) => new Notice("HTML++ could not recolor ink: " + String(error), 0));
				} };
				if (!actions.strokePicker) {
					actions.strokePicker = {
						label: strokeLabel(),
						pressed: strokePicking,
						toggle: () => {
							strokePicking = !strokePicking;
							syncStrokePicker();
						},
					};
				} else {
					actions.strokePicker.label = strokeLabel();
					actions.strokePicker.pressed = strokePicking;
				}
			} else {
				actions.inkColors = undefined;
				actions.clearSelection = undefined;
				actions.strokePicker = undefined;
			}
		};
		const syncStrokePicker = (): void => {
			if (!actions.strokePicker) return;
			actions.strokePicker.label = strokeLabel();
			actions.strokePicker.pressed = strokePicking;
			const control = toolbar?.querySelector<HTMLButtonElement>(".hpp-annotation-stroke-count");
			if (!control) return;
			control.setAttribute("aria-pressed", String(strokePicking));
			control.classList.toggle("is-active", strokePicking);
			control.setAttribute("aria-label", strokeLabel());
			const label = control.querySelector("span");
			if (label) label.textContent = strokeLabel();
		};
		configureKind();
		const updatePosition = (): void => {
			cancelPosition = undefined;
			if (this.dismissPdfHighlightActions !== close) return;
			removeNativePopup();
			if (!toolbar) return;
			const selection = drawSelection();
			if (!selection) { clearSelectedHighlightRegion(doc); return; }
			positionHighlightToolbar(toolbar, host, scroller?.getBoundingClientRect() ?? host.getBoundingClientRect(), selection);
		};
		const schedulePosition = (): void => {
			if (!win || cancelPosition) return;
			cancelPosition = setTimeoutIn(win, updatePosition, 0);
		};
		const close = () => {
			const menu = openMenu;
			openMenu = undefined;
			menu?.hide();
			toolbar?.remove();
			cancelPosition?.();
			observer?.disconnect();
			removeNativePopup();
			host.classList.remove("hpp-pdf-highlight-actions-open");
			clearSelectedHighlightRegion(doc);
			doc.removeEventListener("pointerdown", outside, true);
			doc.removeEventListener("click", onDrawingPick, true);
			doc.removeEventListener("keydown", escape, true);
			scroller?.removeEventListener("scroll", onScroll);
			if (this.dismissPdfHighlightActions === close) {
				this.dismissPdfHighlightActions = undefined;
				this.pdfHighlightActionsLeaf = undefined;
				this.pdfHighlightActionsNote = undefined;
			}
		};
		const onScroll = () => {
			if (openMenu) close();
			else schedulePosition();
		};
		const outside = (pointer: PointerEvent) => {
			const path = pointer.composedPath();
			const zoomControls = host.querySelectorAll('.hpp-pdf-native-zoom, .pdf-toolbar [aria-label="Zoom in"], .pdf-toolbar [aria-label="Zoom out"]');
			if (toolbar && Array.from(zoomControls).some((control) => path.includes(control))) return;
			if (!openMenu && (!toolbar || !path.includes(toolbar))) close();
		};
		const onDrawingPick = (ev: MouseEvent): void => {
			if (kind !== "drawing" || (!strokePicking && !ev.shiftKey)) return;
			if (ev.button !== 0 || ev.altKey || ev.ctrlKey || ev.metaKey) return;
			const ElementConstructor = win?.Element;
			if (!ElementConstructor) return;
			const path = ev.composedPath();
			if (path.some((node) => node instanceof ElementConstructor &&
				(node.matches(".hpp-saved-highlight-actions, .hpp-pdf-text-editor") ||
					node.closest(".hpp-saved-highlight-actions, .hpp-pdf-text-editor")))) return;
			const targetElement = ev.target instanceof ElementConstructor ? ev.target : null;
			if (!targetElement) return;
			const ink = pdfNativeHighlightsAtPoint(targetElement, ev.clientX, ev.clientY)
				.filter((element) => element.classList.contains("inkAnnotation"));
			const clickedId = ink[ink.length - 1]?.dataset.annotationId;
			if (!clickedId) return;
			ev.preventDefault();
			ev.stopImmediatePropagation();
			ev.stopPropagation();
			if (selectedStrokes.includes(clickedId)) {
				if (selectedStrokes.length <= 1) return;
				selectedStrokes = selectedStrokes.filter((stroke) => stroke !== clickedId);
			} else {
				selectedStrokes.push(clickedId);
			}
			target.subpath = buildPdfAnnotationSubpath(page, selectedStrokes[0], selectedStrokes) ?? target.subpath;
			if (toolbar) updatePosition();
			else drawSelection();
			syncStrokePicker();
		};
		const escape = (key: KeyboardEvent) => {
			if (key.key !== "Escape" || key.isComposing) return;
			key.preventDefault();
			key.stopImmediatePropagation();
			if (kind === "drawing" && strokePicking) {
				strokePicking = false;
				syncStrokePicker();
				return;
			}
			close();
		};
		const show = (menu: Menu, position: { x: number; y: number }) => {
			openMenu = menu;
			menu.onHide(() => {
				if (openMenu !== menu) return;
				openMenu = undefined;
				if (!toolbar) close();
			});
			menu.showAtPosition(position, doc);
		};
		this.dismissPdfHighlightActions = close;
		this.pdfHighlightActionsLeaf = leaf;
		this.pdfHighlightActionsNote = () => actions.note();
		doc.addEventListener("pointerdown", outside, true);
		doc.addEventListener("click", onDrawingPick, true);
		const observer = win && scroller ? new win.MutationObserver(schedulePosition) : undefined;
		if (scroller) observer?.observe(scroller, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
		doc.addEventListener("keydown", escape, true);
		scroller?.addEventListener("scroll", onScroll, { passive: true });
		const render = () => {
			if (this.dismissPdfHighlightActions !== close || leaf.view !== view || view.file !== file) return;
			const selection = drawSelection();
			if (interaction === "menu") {
				showHighlightMenu(doc, this.settings, actions, show, { x: event.clientX, y: event.clientY });
			} else {
				toolbar = host.createDiv();
				const viewport = scroller?.getBoundingClientRect() ?? host.getBoundingClientRect();
				const targetRect = selection ?? target.anchor.getBoundingClientRect();
				showHighlightToolbar(toolbar, host, viewport, targetRect, this.settings, actions, show);
			}
		};
		const prepare = async (): Promise<void> => {
			if (!id) { render(); return; }
			const pdf = resolvePdfViewerForView(view)?.pdfDocument;
			if (!pdf || typeof pdf.getPage !== "function") throw new Error("HTML++ could not read the PDF annotation.");
			const appearance = await readPdfHighlightAppearance(pdf as Parameters<typeof readPdfHighlightAppearance>[0], page, id);
			appearanceContents = appearance.contents;
			if (appearance.subtype === "Ink" || parsed.strokes?.length) {
				kind = "drawing";
				if (parsed.strokes?.length) selectedStrokes = [...parsed.strokes];
				else {
					try {
						const group = await resolvePdfInkGroup(view, page, id);
						if (group?.length) selectedStrokes = group;
					} catch {
						// Fall back to the clicked stroke when page annotations are unavailable.
					}
				}
				if (!selectedStrokes.length && id) selectedStrokes = [id];
				if (selectedStrokes.length) target.subpath = buildPdfAnnotationSubpath(page, selectedStrokes[0], selectedStrokes) ?? target.subpath;
				const session = this.pdfInkSessions.get(leaf)?.session;
				// Closing this toolbar clears the shared outline, so the session draws it again.
				if (session?.selectDrawing(page, selectedStrokes)) { close(); session.redrawSelection(); return; }
				Object.assign(actions, await this.pdfInkAnnotationActions(leaf, selectedStrokes.map((id) => ({ id, page }))));
				actions.color = undefined;
			} else if (appearance.subtype === "FreeText") {
				kind = "textbox";
				actions.color = undefined;
			} else if (appearance.subtype === "Square") {
				kind = "area";
				actions.color = this.pdfHighlightColor(appearance.color) ?? actions.color;
				actions.noteLabel = "Edit area note";
				const rect = appearance.rect && buildPdfRectSubpath(page, appearance.rect);
				if (rect) areaSubpath = `${rect}&annotation=${encodeURIComponent(id)}${actions.color ? `&color=${actions.color}` : ""}`;
			} else if (appearance.subtype === "Highlight") {
				actions.color = this.pdfHighlightColor(appearance.color) ?? actions.color;
				if (appearance.contents.trim()) {
					actions.noteLabel = "Open attached note";
					actions.copyNote = () => {
						void (async () => {
							const subpath = buildPdfNoteSubpath(page, id);
							const current = await readPdfHighlightAppearance(pdf as Parameters<typeof readPdfHighlightAppearance>[0], page, id);
							if (!subpath || !current.contents.trim() || leaf.view !== view || view.file !== file ||
								resolvePdfViewerForView(view)?.pdfDocument !== pdf) throw new Error("The PDF note is no longer available.");
							await this.copyPdfHighlightLink(doc, file, subpath, current.contents.trim());
						})().catch((error: unknown) => new Notice("HTML++ could not copy the PDF note link: " + String(error)));
					};
				}
			} else {
				kind = "annotation";
				actions.color = undefined;
			}
			configureKind();
			render();
		};
		void prepare().catch((error: unknown) => {
			if (this.dismissPdfHighlightActions === close) {
				close();
				new Notice("HTML++ could not read the PDF annotation: " + String(error), 0);
			}
		});
		return true;
	}
	private copyPdfHighlightLink(doc: Document, file: TFile, subpath: string, text: string, preset?: LinkTemplatePreset): Promise<boolean> {
		const parsed = parsePdfSubpath(subpath);
		const color = HIGHLIGHT_PALETTE.find((entry) => entry.name === parsed.color)?.name;
		const payload = renderCopyPayload(preset ? { ...this.settings, linkTemplatePreset: preset } : this.settings, {
			path: file.path, basename: file.basename, subpath, externalUrl: null,
			text, color: color ?? "", colorLabel: color ? getHighlightSlotLabel(this.settings, color) : "",
			title: file.basename, url: "", id: parsed.annotation ?? "", page: parsed.page,
		});
		return this.outputPdfLink(doc, payload, parsed.note ? "note" : parsed.annotation ? "annotation" : parsed.rect ? "rectangle" : "selection");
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
		const selection = this.captureActivePdfSelection(doc) ?? this.cachedPdfSelection(doc);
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
		const current = this.captureActivePdfSelection(doc);
		if (current && (current.page !== expected.page ||
			JSON.stringify(current.range) !== JSON.stringify(expected.range) ||
			current.text !== expected.text)) {
			new Notice("The PDF selection changed or became stale. Select the text again before copying.");
			return;
		}
		if (!current && this.cachedPdfSelection(doc) !== expected) {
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
		let subpath = buildPdfSelectionSubpath(selection, color);
		let annotationId = "";
		if (!subpath) {
			new Notice("HTML++ could not build a PDF link for this selection.");
			return;
		}
		if (this.settings.pdfDirectEditing && !Platform.isMobile) {
			const nativeSelection = doc.getSelection();
			const range = nativeSelection && nativeSelection.rangeCount ? nativeSelection.getRangeAt(0) : null;
			const item = range ? (range.startContainer.nodeType === 1
				? range.startContainer as Element
				: range.startContainer.parentElement) : null;
			const pageElement = item?.closest<HTMLElement>(".page[data-page-number]");
			const resolved = resolvePdfViewerForView(leaf.view);
			const viewer = resolved?.pdfViewer as unknown as PdfViewerHandle["pdfViewer"] | undefined;
			const pageView = pageElement ? viewer?.getPageView?.(selection.page - 1) : undefined;
			const viewport = pageView?.viewport;
			const convert = viewport?.convertToPdfPoint;
			if (!pageElement || !convert || !viewport?.width || !viewport.height) {
				new Notice("HTML++ could not map the PDF highlight to the rendered page.");
				return;
			}
			const fragments = range ? Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0) : [];
			const geometry = capturePdfAnnotationGeometry(pageElement,
				viewport as Parameters<typeof capturePdfAnnotationGeometry>[1], fragments);
			if (!geometry) {
				new Notice("Select visible text on one PDF page before saving a highlight.");
				return;
			}
			let expectedHash: string;
			try { expectedHash = await this.pdfViewRevision(leaf, leaf.view, file); }
			catch (error) { new Notice("HTML++ could not edit the PDF: " + String(error), 0); return; }
			const saved = await this.savePdfDirectMutation(file, doc, {
				kind: "highlight", expectedHash,
				options: {
					page: selection.page,
					rect: geometry.rect,
					quads: geometry.quads,
					selectedText: selection.text,
					color: pdfAnnotationColor(color),
				},
			});
			if (!saved?.id) return;
			annotationId = saved.id;
			subpath = `#page=${selection.page}&annotation=${encodeURIComponent(saved.id)}&color=${color}`;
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
			id: annotationId,
			page: selection.page,
			selection: selection.range.join(","),
		});
		if (!await this.outputPdfLink(doc, payload, "selection")) return;
		leaf.view.containerEl.style.setProperty("--hpp-pdf-selection-color",
			getHighlightColor(color, doc.body.classList.contains("theme-dark") ? "dark" : "light"));
		if (this.pdfSelections.get(doc) === selection) this.removePdfSelectionPalette(doc);
	}

	async onload(): Promise<void> {
		this.register(() => { if (this.captureSession) void this.captureSession.cancel(); });
		await this.loadSettings();
		// Obsidian's PDF viewer builds its selection menu itself and fires no workspace menu event,
		// so HTML++ appends its items when that menu is shown for a contextmenu event it recorded.
		const nativeShow: unknown = Reflect.get(Menu.prototype, "showAtMouseEvent");
		if (typeof nativeShow !== "function") throw new Error("Obsidian menu mouse positioning is unavailable.");
		const nativeShowAtMouseEvent = nativeShow as (this: Menu, event: MouseEvent) => Menu;
		const additions = this.pdfMenuAdditions;
		Menu.prototype.showAtMouseEvent = function (this: Menu, event: MouseEvent) {
			const add = additions.get(event);
			if (add) {
				additions.delete(event);
				add(this);
			}
			const show = nativeShowAtMouseEvent.bind(this) as (event: MouseEvent) => Menu;
			return show(event);
		};
		this.register(() => { Menu.prototype.showAtMouseEvent = nativeShowAtMouseEvent; });
		this.register(() => {
			for (const doc of new Set([...this.pdfSelectionSources.keys(), ...this.pdfSelectionRefreshTimers.keys()])) this.removePdfSelectionPalette(doc);
		});
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			for (const doc of new Set([...this.pdfSelectionSources.keys(), ...this.pdfSelectionRefreshTimers.keys()])) {
				const source = this.pdfSelectionSources.get(doc);
				if (!source || leaf !== source.leaf || !(leaf.view instanceof FileView) || leaf.view.file !== source.file) this.removePdfSelectionPalette(doc);
			}
			if (leaf?.view instanceof MarkdownView && leaf.view.file) {
				this.lastMarkdownTarget = { leaf, path: leaf.view.file.path };
			}
		}));
		this.registerEvent(this.app.workspace.on("file-open", () => this.refreshPdfRectangleActions()));
		this.registerEvent(this.app.workspace.on("layout-change", () => this.refreshPdfRectangleActions()));
		this.register(() => {
			for (const { dispose } of this.pdfRectangleActions.values()) dispose();
			this.pdfRectangleActions.clear();
			this.disposeReadOnlyPdfNotes();
		});
		this.refreshPdfRectangleActions();
		try {
			const drafts = readNoteDrafts(this.app);
			if (drafts.length) this.showUnsavedDraftsNotice(drafts);
		} catch (error) {
			new Notice("HTML++ could not read saved note drafts: " + String(error), 0);
		}
		this.registerEvent(this.app.workspace.on("quit", (tasks) => {
			for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
				if (leaf.view instanceof HtmlPlusPlusView) tasks.add(() => (leaf.view as HtmlPlusPlusView).flushNotesBeforeQuit());
			}
			for (const notes of this.pdfNotes.values()) tasks.add(() => notes.flushDrafts());
			for (const { session } of this.pdfInkSessions.values()) tasks.add(async () => { await session.flush(); });
		}));
		this.registerView(VIEW_TYPE, (leaf) => new HtmlPlusPlusView(leaf, this));
		onEachDocument(this, "keydown", (event) => {
			const view = this.app.workspace.getActiveViewOfType(HtmlPlusPlusView);
			if (!view || view.containerEl.ownerDocument !== event.currentTarget) return;
			if (event.target !== view.containerEl.ownerDocument.body &&
				!event.composedPath().includes(view.containerEl)) return;
			view.handleAnnotationHistoryKeydown(event);
		}, true);
		const isPdfControl = (event: Event): boolean => {
			const win = (event.currentTarget as Document).defaultView;
			return !!win && event.composedPath().some((target) => target instanceof win.Element &&
				target.matches(".hpp-pdf-toolbar, .hpp-pdf-copy-palette, .menu, .prompt"));
		};
		onEachDocument(this, "pointerdown", (event) => {
			if (isPdfControl(event)) return;
			this.removePdfSelectionPalette(event.currentTarget as Document);
		}, true);
		onEachDocument(this, "scroll", (event) => {
			const doc = event.currentTarget as Document;
			if (!this.pdfSelectionSources.has(doc) && !this.pdfSelectionRefreshTimers.has(doc)) return;
			if (!this.pdfSelectionPalettes.get(doc)?.contains(doc.activeElement)) this.removePdfSelectionPalette(doc);
		}, true);
		onEachDocument(this, "wheel", (event) => {
			const doc = event.currentTarget as Document;
			if (this.pdfSelectionSources.has(doc) || this.pdfSelectionRefreshTimers.has(doc)) this.removePdfSelectionPalette(doc);
		}, { capture: true, passive: true });
		onEachDocument(this, "selectionchange", (event) => {
			const doc = event.currentTarget as Document;
			const palette = this.pdfSelectionPalettes.get(doc);
			if (palette && !palette.contains(doc.activeElement) && !this.captureActivePdfSelection(doc)) this.hidePdfSelectionPalette(doc);
		});
		onEachDocument(this, "pointerup", (event) => {
			if (event.button !== 0) return;
			const doc = event.currentTarget as Document;
			if (isPdfControl(event) || !this.isPdfInteraction(doc, event)) return;
			this.schedulePdfSelectionPalette(doc);
		}, true);
		onEachDocument(this, "keyup", (event) => {
			const doc = event.currentTarget as Document;
			if (isPdfControl(event) || !this.isPdfInteraction(doc, event)) return;
			this.schedulePdfSelectionPalette(doc);
		}, true);
		registerAnnotationEmbeds(this);
		registerAreaEmbedResizing(this, ".internal-embed.hpp-area-embed");
		for (const action of ["edit", "delete"] as const) {
			this.addCommand({
				id: action === "edit" ? "edit-selected-pdf-annotation" : "delete-selected-pdf-annotation",
				name: action === "edit" ? "Edit selected PDF annotation contents" : "Delete selected PDF annotation",
				checkCallback: (checking) => {
					const leaf = getActiveLeafInFocusedWindow(this.app);
					const selection = leaf && this.selectedPdfAnnotations.get(leaf);
					if (!this.settings.pdfDirectEditing || Platform.isMobile || !leaf || !selection ||
						!(leaf.view instanceof FileView) || !isPdfView(leaf.view) || leaf.view.file !== selection.file) return false;
					if (!checking) {
						if (action === "edit") void this.editPdfAnnotationContents(leaf, selection.page, selection.id);
						else void this.deletePdfAnnotation(leaf, selection.page, selection.id);
					}
					return true;
				},
			});
		}
		this.addCommand({
			id: "recover-staged-pdf",
			name: "Recover staged PDF edits",
			checkCallback: (checking) => {
				const view = getActiveLeafInFocusedWindow(this.app)?.view;
				if (!(view instanceof FileView) || !isPdfView(view) || !view.file || Platform.isMobile ||
					(typeof activeWindow !== "undefined" && ownerWindow(view.containerEl) !== activeWindow)) return false;
				const win = view.containerEl.ownerDocument.defaultView;
				if (!win) return false;
				if (!checking) void offerPdfRecovery(this.app, win, view.file);
				return true;
			},
		});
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
			id: "toggle-linked-highlight-marks",
			name: "Toggle linked highlight marks",
			callback: () => this.toggleLinkedHighlightMarks(),
		});
		forEachWindow(this, (win) => {
			const openLinkedNote = (event: Event): void => {
				const section = event.target;
				const Element = win.document.defaultView?.HTMLElement;
				if (!Element || !(section instanceof Element) || !section.matches("section.highlightAnnotation[data-annotation-id]")) return;
				const id = section.dataset.annotationId;
				const page = Number(section.closest<HTMLElement>(".page[data-page-number]")?.dataset.pageNumber);
				if (!id || !Number.isInteger(page) || page < 1) return;
				const leaf = this.app.workspace.getLeavesOfType("pdf").find((item) => item.view.containerEl.contains(section));
				if (leaf) void this.openPdfHighlightNote(leaf, page, id, true);
			};
			win.document.addEventListener(PDF_NOTE_OPEN_EVENT, openLinkedNote);
			const stop = this.trackLinkedMarkPeek(win);
			this.linkedMarkWindows.add(win);
			this.applyLinkedMarkClasses(win);
			return () => {
				stop();
				win.document.removeEventListener(PDF_NOTE_OPEN_EVENT, openLinkedNote);
				this.linkedMarkWindows.delete(win);
				setLinkedMarksVisibility(win.document.body, false, false);
			};
		});
		this.addCommand({
			id: "toggle-annotation-sidebar",
			name: "Toggle annotations and backlinks",
			checkCallback: (checking) => {
				const leaf = getActiveLeafInFocusedWindow(this.app);
				const pane = leaf ? this.pdfAnnotationPanes.get(leaf) : undefined;
				if (pane) {
					if (!checking) pane.toggle();
					return true;
				}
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
		this.registerHoverLinkSource(BACKLINK_PREVIEW_SOURCE, { display: "HTML++", defaultMod: true });
		this.registerObsidianProtocolHandler("html-plus-plus", (params) => openExternalAnnotation(this.app, params));
		for (const kind of ["page", "view"] as const) {
			this.addCommand({
				id: `copy-pdf-${kind}-link`,
				name: kind === "page" ? "Output PDF page link" : "Output PDF view link",
				checkCallback: (checking) => {
					const leaf = getActiveLeafInFocusedWindow(this.app);
					if (!leaf?.view || !isPdfView(leaf.view) ||
						(typeof activeWindow !== "undefined" && ownerWindow(leaf.view.containerEl) !== activeWindow)) return false;
					if (!checking) void this.copyPdfLocationLink(leaf, kind);
					return true;
				},
			});
		}
		this.addCommand({
			id: "copy-pdf-selection-link",
			name: "Output PDF selection link",
			checkCallback: (checking) => {
				const leaf = getActiveLeafInFocusedWindow(this.app);
				if (!leaf?.view || !isPdfView(leaf.view)) return false;
				if (!checking) void this.copyActivePdfSelection(this.settings.defaultHighlightColor);
				return true;
			},
		});
		this.register(registerHighlightLinkRouting(this.app, {
			enabled: () => this.settings.openHighlightsInLeftGroup,
			matches: (file) => {
				const extension = file.extension.toLowerCase();
				if (extension === "pdf") return true;
				return (extension === "html" || extension === "htm") && getRegisteredViewType(this.app, extension) === VIEW_TYPE;
			},
			defer: (file) => file.extension.toLowerCase() === "pdf" && isPdfPlusLoaded(this.app),
		}));
		this.register(registerOpenLinkReuse(this.app, (file, leaf) =>
			file.extension.toLowerCase() === "html" &&
			(leaf.view instanceof HtmlPlusPlusView || leaf.getViewState().type === VIEW_TYPE)));
		this.register(registerPdfSharedFeature(this.app, "navigation", () => installPdfSubpathNavigation(this.app)));
		this.register(registerPdfSharedFeature(this.app, "embed", () => installPdfRectEmbeds(this.app)));
		this.register(() => this.dismissPdfHighlightActions?.());
		this.register(() => {
			for (const entry of this.pdfInkSessions.values()) entry.session.dispose();
			this.pdfInkSessions.clear();
		});
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			if (leaf !== this.pdfHighlightActionsLeaf) this.dismissPdfHighlightActions?.();
		}));
		this.register(installPdfBacklinkHighlights(this.app, {
			onHighlightActions: (leaf, target, event) => this.showPdfHighlightActions(leaf, target, event),
			onHover: (leaf, event, match, sourcePath) => previewMarkdownBacklink(this.app, leaf, event, match, sourcePath),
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
				openOrChooseMarkdownReference(occurrences, (occurrence) => openMarkdownReferenceSource(this.app, occurrence, win),
					(menu) => menu.showAtPosition({ x: event.clientX, y: event.clientY }, win?.document));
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
		const normalizedInkPresets = normalizeInkPresets(saved?.inkPresets);
		this.settings = { ...DEFAULT_SETTINGS, ...saved, inkPresets: normalizedInkPresets.presets };
		let shouldSave = normalizedInkPresets.changed;
		for (const key of [
			"slotCopyPresetPink", "slotCopyPresetYellow", "slotCopyPresetBlue", "slotCopyPresetGreen",
			"slotAutoCopyPink", "slotAutoCopyYellow", "slotAutoCopyBlue", "slotAutoCopyGreen",
		]) {
			if (saved && Object.prototype.hasOwnProperty.call(saved, key)) {
				Reflect.deleteProperty(this.settings, key);
				shouldSave = true;
			}
		}
		if (saved && !Object.prototype.hasOwnProperty.call(saved, "pdfLinkOutputMode")) {
			this.settings.pdfLinkOutputMode = saved.autoPasteHighlightLink === true ? "note" : DEFAULT_SETTINGS.pdfLinkOutputMode;
			shouldSave = true;
		} else if (!isPdfLinkOutputMode(this.settings.pdfLinkOutputMode)) {
			this.settings.pdfLinkOutputMode = DEFAULT_SETTINGS.pdfLinkOutputMode;
			new Notice("HTML++ reset an invalid PDF link output setting.");
			shouldSave = true;
		}
		if (typeof this.settings.pdfDirectEditing !== "boolean") {
			this.settings.pdfDirectEditing = false;
			shouldSave = true;
		} else if (Platform.isMobile) {
			if (this.settings.pdfDirectEditing) {
				this.settings.pdfDirectEditing = false;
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
		if (typeof this.settings.openHighlightsInLeftGroup !== "boolean") {
			this.settings.openHighlightsInLeftGroup = DEFAULT_SETTINGS.openHighlightsInLeftGroup;
			shouldSave = true;
		}
		if (typeof this.settings.flashUnlinkedNoteOnHover !== "boolean") {
			this.settings.flashUnlinkedNoteOnHover = DEFAULT_SETTINGS.flashUnlinkedNoteOnHover;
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

	/** Names the files with unsaved drafts at startup and offers recovery in place. */
	private showUnsavedDraftsNotice(drafts: NoteDraft[]): void {
		const paths = [...new Set(drafts.map((draft) => draft.path))];
		const names = paths.map((path) => path.split("/").pop() ?? path);
		const fragment = activeDocument.createDocumentFragment();
		fragment.createSpan({
			text: `HTML++ has ${drafts.length === 1 ? "an unsaved note draft" : `${drafts.length} unsaved note drafts`} for ${names.join(", ")}. `,
		});
		const recover = fragment.createEl("button", { text: "Recover", cls: "mod-cta" });
		recover.addEventListener("click", () => void this.recoverNoteDrafts());
		new Notice(fragment, 0);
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
				if (file.extension.toLowerCase() === "pdf") {
					const notes = await this.waitForPdfNotes(draft.path);
					if (!notes) throw new Error("HTML++ could not open the PDF view.");
					await notes.restoreDraft(draft);
				} else {
					const view = this.findHtmlView(draft.path);
					if (!view) throw new Error("HTML++ could not open the snapshot view.");
					await view.restoreUnsavedNoteDraft(draft);
				}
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

	/** The PDF note controller is installed after the view loads, so recovery waits briefly for it. */
	private async waitForPdfNotes(path: string): Promise<PdfNotesController | null> {
		for (let attempt = 0; attempt < 50; attempt++) {
			for (const [leaf, notes] of this.pdfNotes) {
				if ((leaf.view as FileView | undefined)?.file?.path === path) return notes;
			}
			await new Promise<void>((resolve) => setTimeoutIn(activeWindow, resolve, 100));
		}
		return null;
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
						name: "Open linked PDF and HTML files to the left",
						desc: "Open every PDF and HTML link from a note, with or without a highlight, in a tab group to the left, reusing an open file tab, even when PDF++ is installed.",
						control: { type: "toggle", key: "openHighlightsInLeftGroup" },
					},
					{
						name: "Tint an open note's anchor",
						desc: "Show a faint tint in the note's color on its attached region while the note is open.",
						control: { type: "toggle", key: "tintOpenNoteAnchor" },
					},
					{
						name: "Show linked highlight marks",
						desc: "Draw a high-contrast corner bracket on highlights that a note links to, in HTML snapshots and PDFs. Double-click a marked highlight to go back to the note.",
						control: { type: "toggle", key: "showLinkedHighlightMarks" },
					},
					{
						name: "Peek at linked highlight marks",
						desc: "Hold this key by itself to briefly show hidden marks. Alt keeps this separate from Ctrl-hover link previews.",
						control: {
							type: "dropdown",
							key: "linkedMarkPeekKey",
							options: { mod: "Hold Ctrl (Cmd on macOS)", alt: "Hold Alt (Option on macOS)", off: "Off" },
						},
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
					{
						name: "Flash notes when their anchor is hovered",
						desc: "Hovering a paragraph or image that has a note flashes the note, like hovering a highlight flashes its linked note.",
						control: { type: "toggle", key: "flashUnlinkedNoteOnHover" },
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
						name: "PDF link output",
						desc: "Applies to every PDF link output, including page, view, outline, rectangle, text selection, annotation Copy, and Copy note link. Note mode writes into the last Markdown note at its cursor and never also copies to the clipboard.",
						control: {
							type: "dropdown",
							key: "pdfLinkOutputMode",
							options: {
								clipboard: "Copy to clipboard",
								note: "Write to last Markdown note",
							},
						},
					},
					{
						name: "Direct PDF editing (desktop)",
						desc: "Experimental: use disposable PDF copies only. File safety and compatibility are not yet verified. Undo and redo are kept in memory (up to 16 MB) until the plugin unloads. Mobile is not supported.",
						visible: () => !Platform.isMobile,
						control: { type: "toggle", key: "pdfDirectEditing" },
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
		if (key === "pdfDirectEditing") {
			if (Platform.isMobile || typeof value !== "boolean") {
				new Notice("Direct PDF editing is available only on desktop.");
				return;
			}
			this.plugin.settings.pdfDirectEditing = value;
			await this.plugin.saveSettings();
			this.plugin.refreshPdfRectangleActions();
			this.plugin.refreshPdfHistoryControls();
			this.update();
			return;
		}
		if (key === "pdfLinkOutputMode") {
			if (!isPdfLinkOutputMode(value)) {
				new Notice("Choose whether PDF links are copied or written to a note.");
				return;
			}
			await this.plugin.setPdfLinkOutputMode(value);
			this.update();
			return;
		}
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
		if (key === "showLinkedHighlightMarks" || key === "linkedMarkPeekKey") {
			this.plugin.applyLinkedMarkVisibility();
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
