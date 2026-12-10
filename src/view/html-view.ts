import {
	EditableFileView,
	MarkdownView,
	Menu,
	Modal,
	Notice,
	TFile,
	parseLinktext,
	setIcon,
	setTooltip,
	type HoverParent,
	type IconName,
	type LinkCache,
	type ViewStateResult,
	type WorkspaceLeaf,
} from "obsidian";
import {
	HIGHLIGHT_PALETTE,
	getHighlightColor,
	getHighlightTextColor,
	type HighlightColorName,
} from "commons/color";
import { buildAnnotationSubpath, parseAnnotationSubpath } from "commons/links";
import { relativeDirection, type Direction } from "commons/geometry";
import { createTextQuoteSelector, resolveTextQuoteSelector } from "commons/text-anchor";
import { ownerWindow, readClipboardIn, setTimeoutIn, writeClipboardIn, writeClipboardItemsIn } from "commons/windows";
import { focusLeafAndWindow, isLeafAttached } from "commons/workspace";
import { extractInfobarData } from "single-file-core/core/infobar.js";
import { dismissAnnotationOrphan, reconcileAnnotationSelectors, type AnnotationSelectorRecord } from "./annotation-selector-recovery";
import { createAnnotationSidebar, type AnnotationSidebar, type AnnotationSidebarItem } from "./annotation-sidebar";
import {
	createHighlightSwatch,
	getHighlightSlotLabel,
	HIGHLIGHT_SLOT_ORDER,
	mountAnnotationToolbar,
	type AnnotationActions,
	type AnnotationToolbarState,
	type HighlightSlotLabelSettingKey,
} from "./annotation-toolbar";
import {
	getAnnotationHistory,
	type AnnotationHistory,
} from "./annotation-history";
import {
	canRetryCreation,
	canRetryHighlight,
	canRetryNoteText,
	patchDeleteAnnotations,
	patchDeleteNote,
	patchHighlight,
	patchHighlightAndNoteColor,
	patchMoveNoteAnchor,
	patchNewHighlight,
	patchNewNote,
	patchNativeNoteState,
	patchNativeNoteStates,
	patchNoteColor,
	patchNoteText,
} from "./annotation-patches";
import type { BytePatch } from "./byte-patches";
import {
	activePreset as activeCopyPreset,
	anySlotCopies,
	CHOOSER_PRESETS,
	COPY_PRESETS,
	renderCopyPayload,
	highlightCopyAction,
	type CopyPresetSettings,
	type LinkTemplatePreset,
} from "./copy-presets";
import { confirmElementCleanup } from "./element-cleanup";
import {
	planKeepOnlyElements,
	planRemoveElement,
	planRemoveElements,
	type ElementCleanupPlan,
} from "./element-cut-patches";
import { editInfobarMessage } from "./infobar-edit";
import { patchInfobarContent, readInfobarContentFromDocument } from "./infobar-patch";
import { init as initSingleFileNotes } from "single-file-core/core/notes.js";
import { AnnotationWriteCancelledError, writeAnnotationPatch, type PreparedAnnotationWrite } from "./annotation-write";
import { createDocumentTextIndex, type DocumentTextIndex } from "./document-text";
import { externalAnnotationUrl } from "./external-link";
import {
	firstVisibleNoteAnchor,
	cleanupElementForPoint,
	cleanupNodesRemovedByKeep,
	cleanupRegionForElement,
	getCleanupCandidates,
	getNoteAnchorCandidates,
	noteAnchorForPoint,
	noteAnchorForRange,
	relatedCleanupElement,
	relatedNoteAnchor,
	spatialNoteAnchor,
} from "./element-target";
import { addPreviewHeader, markMarkdownReference, openMarkdownReference } from "./hover-preview";
import {
	createNativeFindBar,
	SnapshotFind,
	type NativeFindBar,
} from "./native-find";
import { FindMarkers } from "./find-markers";
import {
	findUnanchoredNativeNotes, initializeNativeNoteAttachment, nativeNoteAnchor, nativeNoteCite, nativeNoteInitialPosition, positionNativeNote, reflowNativeNoteOffsets,
	saveNativeNoteOffset, scaleMovingNativeNote, snapshotNoteScale, splitNativeNoteRefs,
} from "./native-notes";
import { resolveNativeNote, resolveSubpathRange, setDocumentHighlight, targetHighlightColor, type NavigableNote, type NoteHighlightFlash } from "./navigation";
import {
	NoteDraftRecoveryModal,
	readNoteDrafts,
	removeNoteDraft,
	storeNoteDraft,
	type NoteDraft,
} from "./note-draft-recovery";
import { createSandboxedDocumentHtml } from "./sandbox";
import {
	installSnapshotGestures, MAX_SNAPSHOT_ZOOM, MIN_SNAPSHOT_ZOOM, type SnapshotZoomAnchor,
} from "./snapshot-gestures";

const VIEW_TYPE = "html-plus-plus";
const PAGE_PREVIEW_SOURCE = "html-plus-plus";
const DEFAULT_COLOR: HighlightColorName = "yellow";
const FLASH_DURATION = 750;
const LINKED_FLASH_DURATION = 2000;
const SCROLL_SETTLE_MS = 100;
const NOTE_SAVE_DEBOUNCE_MS = 750;

interface HtmlViewSettings extends Partial<Record<HighlightSlotLabelSettingKey, string>>, CopyPresetSettings {
	defaultHighlightColor?: HighlightColorName;
	autoCopyHighlightLink?: boolean;
	autoFocusPasteTarget?: boolean;
	autoPasteHighlightLink?: boolean;
	tintOpenNoteAnchor?: boolean;
	noteHighlightFlash?: NoteHighlightFlash;
	cleanupDesktopPreview?: boolean;
}

interface HtmlViewPlugin {
	settings: HtmlViewSettings;
	saveSettings?(): Promise<void>;
	/** The Markdown editor the user most recently worked in; the only target Auto-focus and Auto-paste use. */
	recentMarkdownTarget?(): { leaf: WorkspaceLeaf; path: string } | null;
}

type CopyAutomationKey = "autoCopyHighlightLink" | "autoFocusPasteTarget" | "autoPasteHighlightLink";

interface HoverHighlight {
	range: Range;
	color: HighlightColorName;
	subpath: string;
	sourcePath: string;
	reference: LinkCache;
	occurrence: number;
	matchCount: number;
	note?: NavigableNote;
}

interface NotePlacement {
	doc: Document;
	candidates: HTMLElement[];
	target: HTMLElement | null;
	previousHighlightMode: boolean;
	style: HTMLStyleElement;
	baseStyle: string;
	label: HTMLDivElement;
	placing: boolean;
	movingNoteId: string | null;
}

interface CleanupTargeting {
	doc: Document;
	candidates: HTMLElement[];
	target: HTMLElement | null;
	region: HTMLElement[];
	regionOutline: HTMLDivElement;
	selectedTargets: HTMLElement[];
	style: HTMLStyleElement;
}

interface HtmlParserWindow extends Window {
	DOMParser: typeof DOMParser;
	ResizeObserver: typeof ResizeObserver;
}

function isColorName(value: string | undefined): value is HighlightColorName {
	return HIGHLIGHT_PALETTE.some((entry) => entry.name === value);
}

export function forwardIframeKeydown(ownerDocument: Document, event: KeyboardEvent): boolean {
	if (event.isComposing) return false;
	// Let the browser copy the iframe selection instead of dispatching a host hotkey.
	if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c") return false;
	if (isEditableEvent(event)) return false;
	const ownerWindow = ownerDocument.defaultView;
	if (!ownerWindow) return false;
	const ownerTarget = ownerDocument.activeElement ?? ownerDocument.body ?? ownerDocument.documentElement;
	const KeyboardEventConstructor = ownerWindow.KeyboardEvent;
	const forwarded = new KeyboardEventConstructor("keydown", {
		key: event.key,
		code: event.code,
		location: event.location,
		ctrlKey: event.ctrlKey,
		shiftKey: event.shiftKey,
		altKey: event.altKey,
		metaKey: event.metaKey,
		repeat: event.repeat,
		bubbles: true,
		cancelable: true,
		composed: true,
	});
	const delivered = ownerTarget.dispatchEvent(forwarded);
	if (forwarded.defaultPrevented) event.preventDefault();
	return delivered;
}

function isEditableEvent(event: KeyboardEvent): boolean {
	const editableSelector = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
	const target = event.target as Element | null;
	if (target?.closest?.(editableSelector)) return true;
	return event.composedPath().some((target) => {
		const element = target as Element;
		return typeof element.matches === "function" && element.matches(editableSelector);
	});
}

export function annotationHistoryShortcut(event: KeyboardEvent): "undo" | "redo" | undefined {
	if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return undefined;
	if (isEditableEvent(event)) return undefined;
	const key = event.key.toLowerCase();
	if (key === "z") return event.shiftKey ? "redo" : "undo";
	if (key === "y" && !event.shiftKey) return "redo";
	return undefined;
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

function sameBytePatches(first: readonly BytePatch[], second: readonly BytePatch[]): boolean {
	return first.length === second.length && first.every((patch, index) => {
		const other = second[index];
		return !!other && patch.start === other.start &&
			patch.expected.length === other.expected.length &&
			patch.replacement.length === other.replacement.length &&
			patch.expected.every((byte, byteIndex) => byte === other.expected[byteIndex]) &&
			patch.replacement.every((byte, byteIndex) => byte === other.replacement[byteIndex]);
	});
}

/** Allowed drag offsets that keep a note's top control row inside the page. */
export function noteMoveBounds(panel: HTMLElement, win: Window): { minX: number; maxX: number; minY: number; maxY: number } {
	const rect = panel.getBoundingClientRect();
	const controls = panel.querySelector<HTMLElement>("header")?.getBoundingClientRect();
	const page = panel.ownerDocument.documentElement;
	const pageWidth = Math.max(page.scrollWidth, win.innerWidth);
	const pageHeight = Math.max(page.scrollHeight, win.innerHeight);
	const left = rect.left + win.scrollX;
	const top = rect.top + win.scrollY;
	const reachableWidth = Math.min(rect.width, pageWidth);
	const reachableHeight = Math.min(controls ? controls.bottom - rect.top : rect.height, pageHeight);
	return {
		minX: -left,
		maxX: Math.max(-left, pageWidth - left - reachableWidth),
		minY: -top,
		maxY: Math.max(-top, pageHeight - top - reachableHeight),
	};
}

class DeleteAnnotationsModal extends Modal {
	constructor(
		app: HtmlPlusPlusView["app"],
		private readonly highlights: number,
		private readonly notes: number,
		private readonly confirm: () => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Delete selected annotations?");
		this.contentEl.createEl("p", {
			text: `Delete ${this.highlights} highlight(s) and ${this.notes} note(s)? The page text will remain. Partially selected highlights and notes attached to selected text are removed in full.`,
		});
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		const cancel = buttons.createEl("button", { text: "Cancel" });
		cancel.addClass("mod-cancel");
		cancel.addEventListener("click", () => this.close());
		const remove = buttons.createEl("button", { text: "Delete annotations" });
		remove.addClass("mod-warning");
		remove.addEventListener("click", () => {
			this.close();
			this.confirm();
		});
		cancel.focus();
	}
}

export class HtmlPlusPlusView extends EditableFileView {
	readonly plugin: HtmlViewPlugin;
	private frame: HTMLIFrameElement | null = null;
	private toolbar: ReturnType<typeof mountAnnotationToolbar> | null = null;
	private toolbarDragCleanup: (() => void) | null = null;
	private nativeFindBar: NativeFindBar | null = null;
	private snapshotFind: SnapshotFind | null = null;
	private textIndex: DocumentTextIndex | null = null;
	private sourceHtml = "";
	private pendingSubpath = "";
	private pendingScrollRestore: { x: number; y: number } | null = null;
	private renderedPath: string | null = null;
	private frameReady = false;
	// Same-snapshot re-renders load here, hidden, and replace the visible frame only once ready.
	private pendingFrame: HTMLIFrameElement | null = null;
	private pendingFramePath: string | null = null;
	private frameReadyWaiters: Array<() => void> = [];
	private findBarOpen = false;
	private searchableContentRequested = false;
	private loadGeneration = 0;
	private frameCleanups: Array<() => void> = [];
	private dismissSnapshotMenu: (() => void) | null = null;
	private cancelSelectionTimer: (() => void) | null = null;
	private cancelFlashTimer: (() => void) | null = null;
	private cancelPendingFlash: (() => void) | null = null;
	private flashAnimation: Animation | null = null;
	private linkedHighlightMarkers: FindMarkers | null = null;
	private notePinHighlightMarkers: FindMarkers[] = [];
	private noteFlashAnimation: Animation | null = null;
	private linkedNoteFlash: { path: string; id: string; until: number } | null = null;
	private linkedHighlightFlash: { path: string; id: string; until: number } | null = null;
	private selectedRange: Range | null = null;
	private selectedQuote: ReturnType<typeof createTextQuoteSelector> | null = null;
	private selectionToolbar: HTMLDivElement | null = null;
	private selectionToolbarOpen = false;
	private readonly toolbarState: AnnotationToolbarState = {
		highlightMode: false,
		activeHighlightColor: DEFAULT_COLOR,
		annotationsVisible: true,
		zoomPercent: 100,
		selectedHighlight: null,
		cleanupMode: null,
		sidebarVisible: false,
		infobarEditable: false,
	};
	readonly annotationActions: AnnotationActions = {
		undo: () => void this.undoLastAnnotationWrite(),
		redo: () => void this.redoLastAnnotationWrite(),
		pointer: () => {
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.setHighlightMode(false);
			this.clearSelectedHighlight();
			this.setSelectionToolbarVisible(false);
		},
		highlighter: () => {
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.setHighlightMode(!this.toolbarState.highlightMode);
		},
		armColor: (color) => {
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.toolbarState.activeHighlightColor = color;
			this.setHighlightMode(true);
		},
		selectColor: (color) => {
			const hasSelection = !!this.selectedRange && !!this.selectedQuote;
			if (hasSelection) {
				this.stopCleanupMode(false);
				this.clearNotePlacement(false);
				this.toolbarState.activeHighlightColor = color;
				void (async () => {
					await this.highlightSelection(color);
					this.setHighlightMode(true);
				})();
				return;
			}
			if (this.toolbarState.highlightMode && this.toolbarState.activeHighlightColor === color) {
				this.setHighlightMode(false);
				return;
			}
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.toolbarState.activeHighlightColor = color;
			this.setHighlightMode(true);
		},
		highlight: (color) => this.highlightSelection(color),
		note: () => {
			if (this.toolbarState.cleanupMode) this.stopCleanupMode(false);
			this.activateNoteTool();
		},
		copyHighlightLink: () => void this.copySelectedHighlightLink(),
		copyMenu: () => this.openCopyPresetMenu(),
		zoomOut: () => this.setSnapshotZoom(this.toolbarState.zoomPercent - 10),
		fit: () => this.fitSnapshotWidth(),
		zoomIn: () => this.setSnapshotZoom(this.toolbarState.zoomPercent + 10),
		visibility: () => this.setAnnotationsVisible(!this.toolbarState.annotationsVisible),
		sidebar: () => this.toggleAnnotationSidebar(),
		recolor: ({ id }, color) => void this.changeNativeHighlight(id, color),
		copyPreset: ({ element, id }) => void this.copyNativeHighlightLink(element, id),
		copyDestination: ({ element, id }) => void this.copyNativeHighlightDestination(element, id),
		attachedNote: ({ element, id }) => void this.addOrEditNativeNote(element, id),
		deleteHighlight: ({ id }) => void this.removeNativeHighlight(id),
		removeElement: () => this.setCleanupMode("remove"),
		keepContent: () => this.setCleanupMode("keep"),
		editInfobar: () => void this.editSnapshotInfobar(),
	};
	private cleanupTargeting: CleanupTargeting | null = null;
	private cleanupPreviewFrame: HTMLIFrameElement | null = null;
	private cleanupPreviewObserver: ResizeObserver | null = null;
	private cleanupPreviousHighlightMode = false;
	private notePlacement: NotePlacement | null = null;
	private notePlacementStatus: HTMLDivElement | null = null;
	private noteMargin: HTMLDivElement | null = null;
	private notePins = new Map<string, HTMLButtonElement>();
	private hoveredNotePin: HTMLElement | null = null;
	private focusedNotePin: HTMLElement | null = null;
	private reflowNativeNotes: (() => void) | null = null;
	private highlightDocuments = new WeakSet<Document>();
	private navigationAnnotation: string | null = null;
	private hoverHighlights: HoverHighlight[] = [];
	private sidebar: AnnotationSidebar | null = null;
	private selectorRecords: AnnotationSelectorRecord[] = [];
	private selectorError: string | undefined;
	private lastHoveredSubpath = "";
	private noteCollapseObserver: MutationObserver | null = null;
	private noteStateWriteQueued = false;
	private noteStateWriteAll = false;
	private readonly pendingNoteStateIds = new Set<string>();
	private historyRestoring: Promise<void> | null = null;
	private readonly historyRequests: Array<"undo" | "redo"> = [];
	private historyProgress: Notice | null = null;
	private deferHistoryRender = false;
	private historyRenderPending = false;
	private annotationToolbar: HTMLDivElement | null = null;
	private hostKeydownCleanup: (() => void) | null = null;
	private pendingEditorWrite: Promise<void> = Promise.resolve();
	private noteSaveTimers = new Map<HTMLTextAreaElement, () => void>();
	private noteEditors = new Map<HTMLTextAreaElement, { id: string; token: string; persisted: string | null }>();
	private closingDrafts: Promise<void> | null = null;
	private modificationGeneration = 0;
	private editorReloadRequired = false;
	private sourceWrittenInApp = false;
	private readonly annotationHistory: AnnotationHistory;
	private historyFile: TFile | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: HtmlViewPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.annotationHistory = getAnnotationHistory(plugin, this.app);
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "HTML snapshot";
	}

	getIcon(): IconName {
		return "globe";
	}

	openFind(): void {
		const findBar = this.nativeFindBar ?? this.createFindBar();
		this.findBarOpen = true;
		findBar.element.show();
		findBar.input.focus();
		findBar.input.select();
		if (findBar.input.value.trim()) this.runNativeFind(findBar.input.value, false, true);
	}

	showSearch(): void {
		this.openFind();
	}

	async highlightSelection(color: HighlightColorName): Promise<void> {
		if (!this.selectedRange || !this.selectedQuote) {
			new Notice("Select text in the HTML snapshot first.");
			return;
		}
		await this.addNativeSelectionHighlight(color);
	}

	focusToolbar(): void {
		this.toolbar?.focus(!!this.notePlacement);
	}

	navigateAnnotation(direction: "next" | "previous", focusTarget = false): void {
		const index = this.textIndex;
		if (!index || !this.frameReady) {
			new Notice("HTML++ is still loading this snapshot.");
			return;
		}
		const records = this.selectorRecords
			.filter((record) => record.status === "active" &&
				index.text.slice(record.positionHint, record.positionHint + record.selector.exact.length) === record.selector.exact)
			.sort((a, b) => a.positionHint - b.positionHint || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
		if (!records.length) {
			new Notice("No saved annotations to navigate.");
			return;
		}
		const current = records.findIndex((record) => `${record.kind}:${record.id}` === this.navigationAnnotation);
		const next = current < 0
			? (direction === "next" ? 0 : records.length - 1)
			: (current + (direction === "next" ? 1 : -1) + records.length) % records.length;
		const record = records[next];
		const range = index.rangeFor(record.positionHint, record.positionHint + record.selector.exact.length);
		if (!range) {
			new Notice("HTML++ could not locate the saved annotation.");
			return;
		}
		this.navigationAnnotation = `${record.kind}:${record.id}`;
		if (focusTarget) {
			if (record.kind === "highlight") {
				const highlightDoc = range.startContainer.ownerDocument ?? this.frame?.contentDocument;
				const fragment = Array.from(highlightDoc?.querySelectorAll<HTMLElement>(
					".single-file-highlight[data-singlefile-highlight-id]",
				) ?? []).find((element) => element.dataset.singlefileHighlightId === record.id);
				fragment?.focus({ preventScroll: true });
			} else {
				const host = this.nativeNoteById(record.id);
				const target = host?.shadowRoot?.querySelector<HTMLElement>("header") ??
					this.notePins.get(record.id);
				target?.focus({ preventScroll: true });
			}
		}
		this.scrollAndFlash(range, DEFAULT_COLOR);
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), file: this.file?.path };
	}

	override getEphemeralState(): Record<string, unknown> {
		return { ...super.getEphemeralState(), subpath: this.pendingSubpath };
	}

	override setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		if (!state || typeof state !== "object" || !("subpath" in state)) return;
		const subpath = (state as { subpath?: unknown }).subpath;
		if (typeof subpath !== "string") return;
		this.pendingSubpath = subpath;
		this.navigateToPendingSubpath();
	}

	override async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		const subpath = typeof state.subpath === "string" ? state.subpath : "";
		if (subpath !== this.pendingSubpath) result.history = true;
		await super.setState(state, result);
		this.pendingSubpath = subpath;
		this.navigateToPendingSubpath();
	}

	override async onLoadFile(file: TFile): Promise<void> {
		this.stopCleanupMode(false);
		this.closingDrafts = null;
		this.releaseHistoryFile();
		this.file = file;
		this.sourceHtml = "";
		this.editorReloadRequired = true;
		this.historyFile = file;
		this.annotationHistory.registerView(file, this, () => this.hasUnsavedNotes());
		this.frameReady = false;
		this.selectorRecords = [];
		this.navigationAnnotation = null;
		this.selectorError = undefined;
		this.hoverHighlights = [];
		this.textIndex = null;
		this.refreshAnnotationSidebar();
		const generation = ++this.loadGeneration;
		try {
			const source = await this.app.vault.cachedRead(file);
			if (generation !== this.loadGeneration) return;
			this.applyLoadedSource(source, file);
		} catch (error) {
			new Notice("HTML++ could not read this snapshot: " + String(error));
		}
	}

	private applyLoadedSource(source: string, file: TFile, writtenInApp = this.annotationHistory.isKnownSource(file, source)): void {
		this.sourceHtml = source;
		this.sourceWrittenInApp = writtenInApp;
		this.editorReloadRequired = false;
		this.annotationHistory.acceptLoadedSource(file, source);
		if (file.stat.size > 50 * 1024 * 1024) {
			new Notice("This HTML snapshot is over 50 MB; opening it may take a while.");
		}
		this.renderSource(source, file);
	}

	override async onUnloadFile(file: TFile): Promise<void> {
		if (this.file?.path !== file.path) return;
		this.stopCleanupMode(false);
		try {
			await this.flushNoteDrafts();
		} catch (error) {
			if (this.frame?.contentDocument) throw error;
		}
		if (this.file?.path !== file.path) return;
		this.loadGeneration++;
		this.clearFrame();
		this.file = null;
		this.releaseHistoryFile();
	}

	override async onRename(file: TFile): Promise<void> {
		if (file !== this.file) return;
		await super.onRename(file);
		this.refreshBacklinks();
	}

	protected override async onOpen(): Promise<void> {
		await super.onOpen();
		this.toolbarState.activeHighlightColor = this.plugin.settings.defaultHighlightColor ?? DEFAULT_COLOR;
		this.contentEl.empty();
		this.contentEl.addClass("hpp-view");
		this.toolbar = mountAnnotationToolbar(this.contentEl, this.toolbarState, this.annotationActions, this.plugin.settings,
			(menu, position) => this.showSnapshotMenu(menu, position));
		this.createHighlightControls();
		this.notePlacementStatus = this.contentEl.createDiv({
			cls: "hpp-note-placement-status",
			attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" },
		});
		const documentEl = this.contentEl.createDiv({ cls: "hpp-document" });
		this.frame = this.createSnapshotFrame(documentEl, "hpp-frame");
		this.installHostKeydown();
		this.sidebar = createAnnotationSidebar(documentEl, (error) =>
			new Notice("HTML++ could not prepare the dragged link: " + String(error)));
		this.annotationToolbar = this.contentEl.createDiv({
			cls: "hpp-selection-toolbar",
			attr: { "aria-label": "Annotation actions", "data-hpp-ui": "" },
		});
		this.annotationToolbar.hide();
		this.createFindBar();
		this.registerEvent(this.app.metadataCache.on("changed", () => this.refreshBacklinks()));
		this.registerEvent(this.app.metadataCache.on("resolved", () => this.refreshBacklinks()));
		this.registerEvent(this.app.vault.on("rename", () => this.refreshBacklinks()));
		this.registerEvent(this.app.vault.on("modify", (file) => {
			if (file instanceof TFile && file.path === this.file?.path) {
				void this.refreshModifiedSnapshot(file);
			}
		}));
		this.registerEvent(this.app.workspace.on("css-change", () => {
			this.updateNoteStyles();
			this.snapshotFind?.refreshAppearance();
			this.refreshAnnotationSidebar();
		}));
		if (this.file && this.sourceHtml) this.renderSource(this.sourceHtml, this.file);
	}

	protected override async onClose(): Promise<void> {
		this.stopCleanupMode(false);
		this.clearNotePlacement(false);
		this.hostKeydownCleanup?.();
		this.hostKeydownCleanup = null;
		try {
			await this.flushNoteDrafts();
		} catch (error) {
			if (this.frame?.contentDocument) throw error;
		}
		this.releaseHistoryFile();
		this.clearFrame();
		this.toolbarDragCleanup?.();
		this.toolbarDragCleanup = null;
		this.toolbar?.destroy();
		this.toolbar = null;
		this.notePlacementStatus?.remove();
		this.notePlacementStatus = null;
		this.noteMargin?.remove();
		this.noteMargin = null;
		this.notePins.clear();
		this.nativeFindBar?.element.remove();
		this.nativeFindBar = null;
		this.annotationToolbar?.remove();
		this.annotationToolbar = null;
		this.selectionToolbar?.remove();
		this.selectionToolbar = null;
		this.sidebar?.element.remove();
		this.sidebar = null;
		this.contentEl.removeClass("hpp-sidebar-open");
		await super.onClose();
	}

	public toggleAnnotationSidebar(): void {
		if (!this.sidebar) return;
		const open = this.sidebar.element.style.display === "none";
		if (open) this.sidebar.element.show();
		else this.sidebar.element.hide();
		this.toolbarState.sidebarVisible = open;
		this.updateTopToolbarState();
		this.contentEl.classList.toggle("hpp-sidebar-open", open);
		this.refreshAnnotationSidebar();
	}

	private createFindBar(): NativeFindBar {
		const findBar = createNativeFindBar(
			this.contentEl,
			(query, backwards, restart) => this.runNativeFind(query, backwards, restart),
			() => this.closeFindBar(),
		);
		findBar.element.hide();
		this.nativeFindBar = findBar;
		return findBar;
	}

	private closeFindBar(returnFocus = true): void {
		this.findBarOpen = false;
		this.nativeFindBar?.element.hide();
		this.snapshotFind?.clear();
		this.snapshotFind = null;
		if (returnFocus) this.frame?.focus();
	}

	public async restoreUnsavedNoteDraft(draft: NoteDraft): Promise<void> {
		const file = this.file;
		if (!file || file.path !== draft.path) throw new Error("The draft belongs to a different snapshot.");
		if (this.editorReloadRequired) throw new Error("Reopen the snapshot before restoring this draft.");
		await this.waitForFrameReady();
		if (this.file !== file) throw new Error("The snapshot changed before the draft could be restored.");

		const doc = this.frame?.contentDocument;
		if (!doc) throw new Error("HTML++ could not access the snapshot note.");
		const matches = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))
			.filter((host) => host.dataset.noteId === draft.noteId);
		if (matches.length !== 1) {
			throw new Error(matches.length ? "The note ID is not unique in this snapshot." : "The note no longer exists in this snapshot.");
		}
		const textarea = matches[0].shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
		if (!textarea) throw new Error("HTML++ could not access the note editor.");
		const storedDraft = readNoteDrafts(this.app).find((entry) => entry.token === draft.token);
		if (!storedDraft && textarea.value === draft.text && textarea.value === textarea.defaultValue) return;
		if (!storedDraft || storedDraft.path !== draft.path || storedDraft.noteId !== draft.noteId || storedDraft.text !== draft.text) {
			throw new Error("The saved draft changed before it could be restored.");
		}
		if (this.hasUnsavedNotes() && textarea.value !== draft.text) {
			throw new Error("Another unsaved note edit is already open in this snapshot.");
		}
		if (textarea.value === draft.text && textarea.value === textarea.defaultValue) {
			removeNoteDraft(this.app, draft.token, draft.text);
			return;
		}

		if (!this.noteEditors.has(textarea)) this.installNoteEditor(matches[0]);
		const editor = this.noteEditors.get(textarea);
		if (!editor) throw new Error("HTML++ could not enable the note editor.");
		editor.token = draft.token;
		textarea.value = draft.text;
		this.persistNoteDraft(textarea);
		if (editor.persisted !== draft.text) throw new Error("HTML++ could not preserve the restored draft locally.");
		if (!await this.updateNativeNote(draft.noteId, draft.text, textarea, true)) {
			throw new Error("The draft remains in the note editor and recovery storage because it could not be saved.");
		}
		textarea.focus();
		textarea.setSelectionRange(draft.text.length, draft.text.length);
	}

	private installEditorControls(doc: Document): void {
		doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]").forEach((element) => {
			element.tabIndex = 0;
			element.setAttribute("role", "button");
			element.setAttribute("aria-label", "Saved highlight; Delete or Backspace to remove");
		});
		if (!this.highlightDocuments.has(doc)) {
			const findHighlight = (target: EventTarget | null): HTMLElement | null => {
				const element = target as Element | null;
				return element?.closest?.<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]") ?? null;
			};
			const onClick = (event: MouseEvent): void => {
				const element = findHighlight(event.target);
				const id = element?.dataset.singlefileHighlightId;
				if (!element || !id || event.button !== 0 || this.notePlacement || !this.toolbarState.annotationsVisible) return;
				event.preventDefault();
				event.stopPropagation();
				this.openHighlightActions(element, id);
				element.focus({ preventScroll: true });
			};
			const onContextMenu = (event: MouseEvent): void => {
				const image = (event.target as Element | null)?.closest?.<HTMLImageElement>("img");
				if (image && !this.notePlacement) {
					event.preventDefault();
					event.stopPropagation();
					const menu = new Menu();
					menu.addItem((item) => item.setTitle("Copy image").setIcon("image")
						.onClick(() => void this.copySnapshotImage(image)));
					menu.addItem((item) => item.setTitle("Add note").setIcon("sticky-note")
						.onClick(() => void this.placeEditorNote(image)));
					const rect = this.frame?.getBoundingClientRect();
					this.showSnapshotMenu(menu, { x: (rect?.left ?? 0) + event.clientX, y: (rect?.top ?? 0) + event.clientY });
					return;
				}
				const noteHost = (event.target as Element | null)?.closest?.<HTMLElement>("single-file-note[data-note-id]");
				const noteId = noteHost?.dataset.noteId;
				const actualTarget = event.composedPath()[0] as Element | undefined;
				if (noteId && !this.notePlacement && this.toolbarState.annotationsVisible &&
					actualTarget?.matches("textarea")) {
					event.preventDefault();
					event.stopPropagation();
					this.openNoteTextContextMenu(actualTarget as HTMLTextAreaElement);
					return;
				}
				if (noteId && !this.notePlacement && this.toolbarState.annotationsVisible) {
					event.preventDefault();
					event.stopPropagation();
					this.openNoteContextMenu(noteId, event, true);
					return;
				}
				const element = findHighlight(event.target);
				const id = element?.dataset.singlefileHighlightId;
				const selection = doc.defaultView?.getSelection();
				if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
					const ranges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
					const atSelection = ranges.some((range) => Array.from(range.getClientRects()).some((rect) =>
						event.clientX >= rect.left - 2 && event.clientX <= rect.right + 2 &&
						event.clientY >= rect.top - 2 && event.clientY <= rect.bottom + 2));
					const withinHighlight = !!element && ranges.every((range) =>
						element.contains(range.startContainer) && element.contains(range.endContainer));
					if (atSelection && !withinHighlight) {
						event.preventDefault();
						event.stopPropagation();
						this.updateSelectionToolbar(doc, doc.defaultView!);
						this.openSelectionContextMenu(doc, event);
						return;
					}
				}
				if (!element || !id || this.notePlacement || !this.toolbarState.annotationsVisible) return;
				event.preventDefault();
				event.stopPropagation();
				this.openHighlightContextMenu(element, id, event);
			};
			const onKeydown = (event: KeyboardEvent): void => {
				if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
					(event.key !== "Enter" && event.key !== " ") || this.notePlacement) return;
				const element = findHighlight(event.target);
				const id = element?.dataset.singlefileHighlightId;
				if (!element || !id || !this.toolbarState.annotationsVisible) return;
				event.preventDefault();
				event.stopPropagation();
				this.openHighlightActions(element, id);
			};
			const onMouseover = (event: MouseEvent): void => {
				const element = findHighlight(event.target);
				if (!element || this.notePlacement || (event.relatedTarget instanceof doc.defaultView!.Node &&
					element.contains(event.relatedTarget))) return;
				this.flashLinkedNote(element, false);
			};
			doc.addEventListener("click", onClick, true);
			doc.addEventListener("mouseover", onMouseover, true);
			doc.addEventListener("contextmenu", onContextMenu, true);
			doc.addEventListener("keydown", onKeydown, true);
			const onResize = (): void => {
				if (this.toolbarState.selectedHighlight?.element.ownerDocument === doc) this.drawSelectedHighlightRegion();
			};
			doc.defaultView?.addEventListener("resize", onResize);
			this.highlightDocuments.add(doc);
			this.frameCleanups.push(() => {
				doc.removeEventListener("click", onClick, true);
				doc.removeEventListener("mouseover", onMouseover, true);
				doc.removeEventListener("contextmenu", onContextMenu, true);
				doc.removeEventListener("keydown", onKeydown, true);
				doc.defaultView?.removeEventListener("resize", onResize);
				this.highlightDocuments.delete(doc);
			});
		}
		this.installNoteController(doc);
	}

	private openHighlightActions(element: HTMLElement, id: string): void {
		const toolbar = this.annotationToolbar;
		if (!toolbar) return;
		this.flashLinkedNote(element);
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.selectedRange = null;
		this.selectedQuote = null;
		this.setSelectionToolbarVisible(false);
		this.selectNativeHighlight(element, id);
		toolbar.empty();
		toolbar.addClass("hpp-saved-highlight-actions");
		toolbar.setAttribute("role", "toolbar");
		toolbar.setAttribute("aria-label", "Highlight actions");
		const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const colors = toolbar.createDiv({ cls: "hpp-annotation-action-group hpp-annotation-colors" });
		for (const color of HIGHLIGHT_SLOT_ORDER) {
			const current = element.classList.contains(`single-file-highlight-${color}`);
			const label = getHighlightSlotLabel(this.plugin.settings, color);
			const chip = createHighlightSwatch(colors, color, {
				className: `hpp-annotation-color ${current ? "hpp-category-current" : "hpp-category-dot"}`,
				theme,
				text: "",
				label: current ? `${label} category` : `Change to ${label} (${HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1})`,
				title: current ? label : `Change to ${label} (${HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1})`,
				pressed: current,
				onClick: () => this.annotationActions.recolor({ element, id }, color),
			});
			if (current) {
				chip.createSpan({ cls: "hpp-category-label", text: label });
				const check = chip.createSpan({ attr: { "aria-hidden": "true" } });
				setIcon(check, "check");
			}
		}
		const actions = toolbar;
		actions.createSpan({ cls: "hpp-popup-sep", attr: { "aria-hidden": "true" } });
		const copySplit = actions.createDiv({ cls: "hpp-popup-split" });
		const copyButton = copySplit.createEl("button", {
			cls: "hpp-popup-button",
			attr: { type: "button", "aria-label": "Copy highlight link" },
		});
		setIcon(copyButton, "link");
		copyButton.createSpan({ text: "Copy highlight link" });
		copyButton.addEventListener("click", () => this.annotationActions.copyPreset({ element, id }));
		const copyMenuButton = copySplit.createEl("button", {
			cls: "hpp-popup-button hpp-popup-chevron",
			attr: { type: "button", "aria-label": "Copy link as", "aria-haspopup": "menu" },
		});
		setIcon(copyMenuButton, "chevron-down");
		copyMenuButton.addEventListener("click", () => this.openCopyAsMenu(copyMenuButton, element, id));
		const noteLabel = this.findNativeNoteForHighlight(element) ? "Open attached note" : "Add note";
		const noteButton = actions.createEl("button", {
			cls: "hpp-popup-button",
			attr: { type: "button", "aria-label": noteLabel },
		});
		setIcon(noteButton, "sticky-note");
		noteButton.createSpan({ text: noteLabel });
		noteButton.addEventListener("click", () => this.annotationActions.attachedNote({ element, id }));
		actions.createSpan({ cls: "hpp-popup-sep", attr: { "aria-hidden": "true" } });
		const deleteButton = actions.createEl("button", {
			cls: "hpp-popup-button hpp-annotation-delete",
			attr: { type: "button", "aria-label": "Delete highlight" },
		});
		setIcon(deleteButton, "trash-2");
		deleteButton.addEventListener("click", () => this.annotationActions.deleteHighlight({ element, id }));
		const rects = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>(".single-file-highlight.hpp-selected-highlight"))
			.flatMap((fragment) => Array.from(fragment.getClientRects()))
			.filter((fragmentRect) => fragmentRect.width > 0 && fragmentRect.height > 0);
		const elementRect = element.getBoundingClientRect();
		const rect = rects.length ? {
			left: Math.min(...rects.map((fragmentRect) => fragmentRect.left)),
			top: Math.min(...rects.map((fragmentRect) => fragmentRect.top)),
			bottom: Math.max(...rects.map((fragmentRect) => fragmentRect.bottom)),
		} : elementRect;
		const frameRect = this.frame?.getBoundingClientRect();
		const contentRect = this.contentEl.getBoundingClientRect();
		if (!frameRect) return;
		toolbar.style.maxWidth = `${Math.max(0, Math.min(frameRect.width, contentRect.width))}px`;
		toolbar.show();
		const left = frameRect.left + rect.left - contentRect.left;
		const frameTop = frameRect.top - contentRect.top;
		const above = frameTop + rect.top - toolbar.offsetHeight - 8;
		const top = above >= frameTop ? above : frameTop + rect.bottom + 8;
		const frameLeft = Math.max(0, frameRect.left - contentRect.left);
		const frameRight = Math.min(contentRect.width, frameRect.right - contentRect.left);
		toolbar.style.left = `${clamp(left, frameLeft, Math.max(frameLeft, frameRight - toolbar.offsetWidth))}px`;
		toolbar.style.top = `${clamp(top, frameTop, Math.max(frameTop, contentRect.height - toolbar.offsetHeight))}px`;
	}

	private openCopyAsMenu(anchor: HTMLElement, element: HTMLElement, id: string): void {
		const rect = anchor.getBoundingClientRect();
		this.openCopyAsMenuAtPosition({ x: rect.left, y: rect.bottom }, element, id);
	}

	private openCopyAsMenuAtPosition(position: { x: number; y: number }, element: HTMLElement, id: string): void {
		const menu = new Menu();
		menu.addItem((item) => item.setTitle("Copy link as").setIsLabel(true));
		const current = activeCopyPreset(this.plugin.settings);
		const presets: LinkTemplatePreset[] = [
			...CHOOSER_PRESETS,
			"custom",
			...(current === "quote" ? (["quote"] as const) : []),
		];
		for (const preset of presets) {
			menu.addItem((item) => item
				.setTitle(COPY_PRESETS[preset].label)
				.setIcon("link")
				.onClick(() => void this.copyNativeHighlightLink(element, id, preset)));
		}
		this.showSnapshotMenu(menu, position);
	}

	private selectNativeHighlight(element: HTMLElement, id: string): void {
		const doc = element.ownerDocument;
		if (this.toolbarState.selectedHighlight?.element.ownerDocument !== doc ||
			this.toolbarState.selectedHighlight.id !== id) this.clearSelectedHighlight();
		for (const fragment of Array.from(doc.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		))) {
			fragment.classList.toggle("hpp-selected-highlight", fragment.dataset.singlefileHighlightId === id);
		}
		this.toolbarState.selectedHighlight = { element, id };
		this.drawSelectedHighlightRegion();
	}

	// One faint box around every fragment of the selected mark, kept outside <body> so source mapping is untouched.
	private drawSelectedHighlightRegion(): void {
		const selected = this.toolbarState.selectedHighlight;
		if (!selected) return;
		const doc = selected.element.ownerDocument;
		const rects = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight.hpp-selected-highlight"))
			.flatMap((fragment) => Array.from(fragment.getClientRects()))
			.filter((rect) => rect.width > 0 && rect.height > 0);
		let region = doc.querySelector<HTMLElement>("[data-hpp-selected-region]");
		let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-selected-region-style]");
		if (!rects.length) {
			region?.remove();
			style?.remove();
			return;
		}
		if (!style) {
			style = doc.createElement("style");
			style.dataset.hppSelectedRegionStyle = "true";
			style.dataset.hppUi = "true";
			doc.head?.append(style);
		}
		if (!region) {
			region = doc.createElement("div");
			region.dataset.hppSelectedRegion = "true";
			region.dataset.hppUi = "true";
			region.setAttribute("aria-hidden", "true");
			doc.documentElement.append(region);
		}
		const accent = targetHighlightColor(this.containerEl);
		const base = [
			`[data-hpp-selected-region] { position: absolute !important; display: block !important; pointer-events: none !important; z-index: 2147483645 !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important; border: 1px solid color-mix(in srgb, ${accent} 45%, transparent) !important; border-radius: 3px !important; background: color-mix(in srgb, ${accent} 7%, transparent) !important; }`,
			"html.hpp-annotations-hidden [data-hpp-selected-region] { display: none !important; }",
		].join("\n");
		// Measure the box's own origin and zoom so placement stays correct at any reader zoom or scroll position.
		style.textContent = `${base}\n[data-hpp-selected-region] { left: 0 !important; top: 0 !important; width: 100px !important; height: 100px !important; }`;
		const origin = region.getBoundingClientRect();
		const zoom = origin.width > 0 ? origin.width / 100 : 1;
		const pad = 3;
		const left = Math.min(...rects.map((rect) => rect.left));
		const top = Math.min(...rects.map((rect) => rect.top));
		const right = Math.max(...rects.map((rect) => rect.right));
		const bottom = Math.max(...rects.map((rect) => rect.bottom));
		const px = (value: number): string => `${Math.round(value * 100) / 100}px`;
		style.textContent = `${base}\n[data-hpp-selected-region] { left: ${px((left - origin.left) / zoom - pad)} !important; top: ${px((top - origin.top) / zoom - pad)} !important; width: ${px((right - left) / zoom + pad * 2)} !important; height: ${px((bottom - top) / zoom + pad * 2)} !important; }`;
	}

	private clearSelectedHighlight(): void {
		const selected = this.toolbarState.selectedHighlight;
		if (selected) {
			const doc = selected.element.ownerDocument;
			for (const fragment of Array.from(doc.querySelectorAll<HTMLElement>(
				".single-file-highlight.hpp-selected-highlight",
			))) fragment.classList.remove("hpp-selected-highlight");
			doc.querySelector("[data-hpp-selected-region]")?.remove();
			doc.querySelector("style[data-hpp-selected-region-style]")?.remove();
		}
		this.toolbarState.selectedHighlight = null;
		this.annotationToolbar?.hide();
	}

	private dismissAnnotationPopups(): void {
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.clearSelectedHighlight();
		this.setSelectionToolbarVisible(false);
	}

	private nativeNoteById(id: string): HTMLElement | undefined {
		return Array.from(this.frame?.contentDocument?.querySelectorAll<HTMLElement>("single-file-note") ?? [])
			.find((host) => host.dataset.noteId === id);
	}

	private installHostKeydown(): void {
		this.hostKeydownCleanup?.();
		const hostDocument = this.contentEl.ownerDocument;
		const onHostKeydown = (event: KeyboardEvent): void => {
			const active = hostDocument.activeElement;
			if (!active || !this.contentEl.contains(active)) return;
			const doc = this.frame?.contentDocument;
			const frameSelection = doc?.defaultView?.getSelection();
			const hostSelection = hostDocument.getSelection();
			if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey &&
				event.key.toLowerCase() === "c" && !isEditableEvent(event) &&
				frameSelection && !frameSelection.isCollapsed && (!hostSelection || hostSelection.isCollapsed)) {
				event.preventDefault();
				event.stopPropagation();
				void this.copyPlainText(frameSelection.toString());
				return;
			}
			if (doc && this.handleCleanupKeydown(event, doc)) {
				event.stopPropagation();
				return;
			}
			if (doc && this.handleNotePlacementKeydown(event, doc)) {
				event.stopPropagation();
				return;
			}
			if (doc && this.handleHighlightShortcut(event)) event.stopPropagation();
		};
		hostDocument.addEventListener("keydown", onHostKeydown);
		this.hostKeydownCleanup = () => hostDocument.removeEventListener("keydown", onHostKeydown);
	}

	private updateNoteMargin(): void {
		const frame = this.frame;
		const doc = frame?.contentDocument;
		const parent = frame?.parentElement;
		if (!frame || !doc || !parent) return;
		const notes = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"));
		this.refreshNoteAnchorTint();
		if (!this.noteMargin && notes.length) {
			this.noteMargin = parent.createDiv({ cls: "hpp-note-margin", attr: { "data-hpp-ui": "" } });
		}
		const margin = this.noteMargin;
		const collapsed = notes.filter((host) => host.shadowRoot?.querySelector(".note-collapsed"));
		for (const host of notes) {
			host.toggleAttribute("data-hpp-annotations-hidden", !this.toolbarState.annotationsVisible);
			host.toggleAttribute("data-hpp-note-in-margin", !!margin && collapsed.includes(host));
			const header = host.shadowRoot?.querySelector<HTMLElement>("header");
			if (header) setTooltip(header, `Move or collapse note: ${this.nativeNotePreview(host)}`);
		}
		if (!margin) return;
		if (frame.nextElementSibling !== margin) frame.after(margin);
		margin.hidden = !this.toolbarState.annotationsVisible || !collapsed.length;
		const ids = new Set(collapsed.map((host) => host.dataset.noteId));
		for (const [id, pin] of this.notePins) {
			if (!ids.has(id)) {
				if (this.hoveredNotePin === pin) this.hoveredNotePin = null;
				if (this.focusedNotePin === pin) this.focusedNotePin = null;
				pin.remove();
				this.notePins.delete(id);
			}
		}
		const frameRect = frame.getBoundingClientRect();
		const marginRect = margin.getBoundingClientRect();
		const positions = collapsed.filter((host) => host.dataset.noteId).map((host) => {
			const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
			const anchor = nativeNoteAnchor(host);
			const scale = snapshotNoteScale(doc);
			const y = anchor !== doc.documentElement
				? anchor.getBoundingClientRect().top + Number(host.dataset.noteOffsetY ?? 0) * scale
				: parseFloat(panel?.style.top ?? "0") * scale - (doc.defaultView?.scrollY ?? 0);
			return { host, top: frameRect.top + y - marginRect.top };
		}).sort((a, b) => a.top - b.top);
		const height = Math.max(frameRect.height, positions.length * 30);
		margin.classList.toggle("hpp-note-margin-scrollable", height > frameRect.height);
		let nextTop = 0;
		for (const [index, { host, top }] of positions.entries()) {
			const id = host.dataset.noteId;
			if (!id) continue;
			let pin = this.notePins.get(id);
			if (!pin) {
				const notePin = margin.createEl("button", {
					cls: "hpp-note-pin",
					attr: { type: "button", "data-note-id": id },
				});
				pin = notePin;
				const updateDirection = (): void => {
					const live = this.nativeNoteById(id);
					if (live) this.updateNotePinDirection(notePin, live);
				};
				notePin.addEventListener("click", () => this.openNativeNote(id));
				notePin.addEventListener("mouseenter", () => {
					this.hoveredNotePin = notePin;
					updateDirection();
					this.refreshNotePinAnchorOutline();
				});
				notePin.addEventListener("mouseleave", () => {
					if (this.hoveredNotePin === notePin) this.hoveredNotePin = null;
					updateDirection();
					this.refreshNotePinAnchorOutline();
				});
				notePin.addEventListener("focus", () => {
					this.focusedNotePin = notePin;
					this.refreshNotePinAnchorOutline();
				});
				notePin.addEventListener("blur", () => {
					if (this.focusedNotePin === notePin) this.focusedNotePin = null;
					this.refreshNotePinAnchorOutline();
				});
				notePin.addEventListener("contextmenu", (event) => {
					event.preventDefault();
					event.stopPropagation();
					if (event.button === 2 && this.focusedNotePin === notePin) {
						this.focusedNotePin = null;
						this.refreshNotePinAnchorOutline();
					}
					this.openNoteContextMenu(id, event, false);
				});
				notePin.addEventListener("keydown", (event) => {
					if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
					const live = this.nativeNoteById(id);
					if (!live) return;
					if (this.notePlacement?.doc === live.ownerDocument) return;
					if (event.key === "Delete" || event.key === "Backspace") {
						event.preventDefault();
						event.stopPropagation();
						void this.deleteNativeNote(live);
					} else if (event.key.toLowerCase() === "m") {
						event.preventDefault();
						event.stopPropagation();
						this.startNotePlacement(live.ownerDocument, id);
					} else if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						this.frame?.focus();
					}
				});
				this.notePins.set(id, notePin);
			}
			const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
			pin.hidden = false;
			pin.setAttribute("aria-label", this.notePinLabel(host));
			// Reserve a slot for every later pin so bottom-edge notes cannot pile up.
			const position = clamp(Math.max(nextTop, top), 0, Math.max(0, height - 28 - (positions.length - index - 1) * 30));
			pin.style.setProperty("--hpp-note-pin-top", `${position}px`);
			const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
			const color = HIGHLIGHT_PALETTE.find((entry) => panel?.classList.contains(`note-${entry.name}`))?.name ?? DEFAULT_COLOR;
			pin.style.setProperty("--hpp-note-pin-color", getHighlightColor(color, theme));
			pin.style.setProperty("--hpp-note-pin-text", getHighlightTextColor(color, theme));
			setTooltip(pin, this.nativeNotePreview(host), { placement: "left", delay: 0 });
			this.updateNotePinDirection(pin, host);
			nextTop = position + 30;
		}
		this.refreshNotePinAnchorOutline();
	}

	private notePinTargets(host: HTMLElement, highlight: HTMLElement | undefined): HTMLElement[] {
		const doc = host.ownerDocument;
		if (highlight) {
			return Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
				.filter((fragment) => fragment.dataset.singlefileHighlightId === highlight.dataset.singlefileHighlightId);
		}
		const anchor = nativeNoteAnchor(host);
		return anchor === doc.documentElement || anchor === doc.body ? [] : [anchor];
	}

	private updateNotePinDirection(pin: HTMLElement, host: HTMLElement): void {
		let direction: Direction | null = null;
		const win = host.ownerDocument.defaultView;
		const highlight = this.highlightForNote(host);
		if (win && this.hoveredNotePin === pin && !this.notePlacement && this.toolbarState.annotationsVisible) {
			const rects = this.notePinTargets(host, highlight)
				.flatMap((target) => Array.from(target.getClientRects()))
				.filter((rect) => rect.width > 0 && rect.height > 0);
			const visible = rects.some((rect) => rect.right > 0 && rect.left < win.innerWidth &&
				rect.bottom > 0 && rect.top < win.innerHeight);
			const first = rects[0];
			if (!visible && first) direction = relativeDirection(
				{ x: first.left, y: first.top, w: first.width, h: first.height },
				{ x: 0, y: 0, w: win.innerWidth, h: win.innerHeight },
			);
		}
		const icons: Record<Direction, IconName> = {
			above: "arrow-up", below: "arrow-down", left: "arrow-left", right: "arrow-right",
		};
		const icon = direction ? icons[direction] : highlight ? "highlighter" : "sticky-note";
		const attribute = highlight ? "data-hpp-linked-highlight-direction" : "data-hpp-note-anchor-direction";
		const other = highlight ? "data-hpp-note-anchor-direction" : "data-hpp-linked-highlight-direction";
		if (pin.getAttribute(attribute) === direction && !pin.hasAttribute(other) && pin.dataset.icon === icon) return;
		if (direction) pin.setAttribute(attribute, direction);
		else pin.removeAttribute(attribute);
		pin.removeAttribute(other);
		setIcon(pin, icon);
	}

	private notePinLabel(host: HTMLElement): string {
		const highlight = this.highlightForNote(host);
		if (!highlight) {
			return `Open note on ${nativeNoteAnchor(host).localName === "img" ? "image" : "paragraph"}`;
		}
		const id = highlight.dataset.singlefileHighlightId;
		const text = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		)).filter((fragment) => fragment.dataset.singlefileHighlightId === id)
			.map((fragment) => fragment.textContent ?? "")
			.join("")
			.replace(/\s+/g, " ")
			.trim();
		const excerpt = text.length > 60 ? `${text.slice(0, 59)}…` : text;
		return excerpt ? `Open note on highlight "${excerpt}"` : "Open note on highlight";
	}

	private refreshNotePinAnchorOutline(): void {
		for (const markers of this.notePinHighlightMarkers) markers.clear();
		this.notePinHighlightMarkers = [];
		const doc = this.frame?.contentDocument;
		if (!doc?.head) return;
		doc.querySelectorAll<HTMLElement>(".hpp-note-pin-focus-target").forEach((element) => {
			element.classList.remove("hpp-note-pin-focus-target");
			element.style.removeProperty("--hpp-note-pin-focus-color");
		});
		const keyboardFocusedPin = this.focusedNotePin?.matches(":focus-visible") ? this.focusedNotePin : null;
		const activePins = new Set(this.toolbarState.annotationsVisible
			? [this.hoveredNotePin, keyboardFocusedPin].filter((pin): pin is HTMLElement => !!pin && !pin.hidden)
			: []);
		if (!activePins.size) {
			doc.querySelector("style[data-hpp-note-pin-focus]")?.remove();
			return;
		}
		let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-note-pin-focus]");
		if (!style) {
			style = doc.createElement("style");
			style.dataset.hppNotePinFocus = "";
			style.dataset.hppUi = "";
			doc.head.append(style);
		}
		style.textContent = ".hpp-note-pin-focus-target { outline: 3px solid var(--hpp-note-pin-focus-color) !important; outline-offset: 2px !important; }";
		for (const [id, pin] of this.notePins) {
			if (!activePins.has(pin)) continue;
			const host = this.nativeNoteById(id);
			if (!host) continue;
			const highlight = this.highlightForNote(host);
			const targets = this.notePinTargets(host, highlight);
			const color = this.nativeNoteColor(id) ?? DEFAULT_COLOR;
			const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
			if (highlight) {
				const setting = this.plugin.settings.noteHighlightFlash ?? "both";
				if (this.notePlacement || (setting !== "highlight" && setting !== "both")) continue;
				const range = doc.createRange();
				range.selectNodeContents(highlight);
				const background = doc.defaultView?.getComputedStyle(highlight).backgroundColor;
				const outlineColor = background && background !== "transparent" && background !== "rgba(0, 0, 0, 0)"
					? background : getHighlightColor(color, theme);
				const markers = new FindMarkers(doc);
				if (markers.showOutline(range, null, outlineColor, targets)) this.notePinHighlightMarkers.push(markers);
				continue;
			}
			for (const target of targets) {
				target.classList.add("hpp-note-pin-focus-target");
				target.style.setProperty("--hpp-note-pin-focus-color", getHighlightColor(color, theme));
			}
		}
	}

	public refreshNoteAnchorTint(): void {
		const doc = this.frame?.contentDocument;
		if (!doc?.head) return;
		let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-note-anchor-tint]");
		if (this.plugin.settings.tintOpenNoteAnchor === false || !this.toolbarState.annotationsVisible) {
			style?.remove();
			return;
		}
		const theme = this.contentEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const rules = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note")).flatMap((host) => {
			const id = host.dataset.noteId;
			const panel = host.shadowRoot?.querySelector(".note");
			if (!id || !/^\d+$/.test(id) || !panel || panel.classList.contains("note-collapsed")) return [];
			const color = HIGHLIGHT_PALETTE.find((entry) => panel.classList.contains(`note-${entry.name}`))?.name ?? DEFAULT_COLOR;
			// A saved highlight already shows its own color; tinting it would hide recolors.
			return [`[data-single-file-note-refs~="${id}"]:not(html):not(.single-file-highlight) { background-color: color-mix(in srgb, ${getHighlightColor(color, theme)} 8%, transparent) !important; }`];
		}).join("\n");
		if (!rules) {
			style?.remove();
			return;
		}
		if (!style) {
			style = doc.createElement("style");
			style.dataset.hppNoteAnchorTint = "";
			style.dataset.hppUi = "";
			doc.head.append(style);
		}
		if (style.textContent !== rules) style.textContent = rules;
	}

	private openNativeNote(id: string, flash = true): void {
		const host = this.nativeNoteById(id);
		if (!host) {
			new Notice("The selected note is no longer available.");
			return;
		}
		this.setNativeNoteCollapsed(host, false, flash);
	}

	/** Note links open the note itself, not the text it is attached to; standalone notes have no such text. */
	private revealNativeNote(note: NavigableNote): void {
		if (!note.host.isConnected) {
			new Notice("The linked note is no longer available.");
			return;
		}
		this.openNativeNote(note.id, false);
		(note.panel ?? note.host).scrollIntoView({ block: "center", inline: "nearest" });
		this.flashHighlightForNote(note.host);
	}

	private nativeNoteColor(id: string): HighlightColorName | null {
		const panel = this.nativeNoteById(id)?.shadowRoot?.querySelector(".note");
		return HIGHLIGHT_PALETTE.find((entry) => panel?.classList.contains(`note-${entry.name}`))?.name ?? null;
	}

	private async changeNativeNoteColor(id: string, color: HighlightColorName): Promise<void> {
		let changed = false;
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => {
				const updated = patchNoteColor(source, id, color, recordPatches);
				changed = updated !== source;
				return updated;
			}, undefined, true,
			(original, current) => canRetryNoteText(original, current, id),
		);
		new Notice(!saved ? "The note color could not be changed."
			: changed ? `Note changed to ${color} and saved.` : `Note is already ${color}; nothing was saved.`);
	}

	private async copyNativeNoteLink(id: string): Promise<void> {
		const root = this.frame?.contentDocument?.body;
		const resolved = root ? resolveNativeNote(root, id) : null;
		if (!resolved) {
			new Notice("The selected note is no longer available.");
			return;
		}
		try {
			const color = isColorName(resolved.color) ? resolved.color : DEFAULT_COLOR;
			const copied = await this.copyAnnotationLink(
				buildAnnotationSubpath({ type: "note", id }), resolved.note.text.trim() || `Note ${id}`, color, id,
			);
			new Notice(copied ? "Note link copied." : "HTML++ could not access the clipboard in this window.");
		} catch (error) {
			new Notice("HTML++ could not copy the note link: " + String(error));
		}
	}

	private openNoteContextMenu(id: string, event: MouseEvent, inFrame: boolean): void {
		const frameRect = inFrame ? this.frame?.getBoundingClientRect() : undefined;
		const host = this.nativeNoteById(id);
		if (!host) return;
		const menu = new Menu();
		menu.addItem((item) => item
			.setTitle("Open note")
			.setIcon("sticky-note")
			.onClick(() => this.openNativeNote(id)));
		menu.addItem((item) => item
			.setTitle("Copy note link")
			.setIcon("link")
			.onClick(() => void this.copyNativeNoteLink(id)));
		menu.addSeparator();
		const highlight = this.highlightForNote(host);
		if (highlight) {
			menu.addItem((item) => item
				.setTitle("Go to highlight")
				.setIcon("highlighter")
				.onClick(() => this.flashHighlightForNote(host, true, 3500)));
		} else {
			this.addCategoryItems(menu, this.nativeNoteColor(id) ?? undefined,
				(color) => void this.changeNativeNoteColor(id, color));
		}
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle("Move note")
			.setIcon("move")
			.onClick(() => this.startNotePlacement(host.ownerDocument, id)));
		menu.addItem((item) => item
			.setTitle("Delete note")
			.setIcon("trash-2")
			.setWarning(true)
			.onClick(() => void this.deleteNativeNote(host)));
		this.showSnapshotMenu(menu, {
			x: (frameRect?.left ?? 0) + event.clientX, y: (frameRect?.top ?? 0) + event.clientY,
		});
	}

	private showSnapshotMenu(menu: Menu, position: { x: number; y: number }): void {
		this.dismissSnapshotMenu?.();
		const documents = new Set([this.contentEl.ownerDocument, this.frame?.contentDocument]
			.filter((doc): doc is Document => !!doc));
		const dismiss = (): void => { menu.hide(); };
		const onKeydown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			dismiss();
		};
		for (const doc of documents) doc.addEventListener("keydown", onKeydown, true);
		this.dismissSnapshotMenu = dismiss;
		menu.onHide(() => {
			for (const doc of documents) doc.removeEventListener("keydown", onKeydown, true);
			if (this.dismissSnapshotMenu === dismiss) this.dismissSnapshotMenu = null;
		});
		menu.showAtPosition(position, this.contentEl.ownerDocument);
	}

	private addCategoryItems(
		menu: Menu,
		current: HighlightColorName | undefined,
		onPick: (color: HighlightColorName) => void,
		heading = "Category",
	): void {
		menu.addItem((item) => item.setTitle(heading).setIsLabel(true));
		const doc = this.contentEl.ownerDocument;
		const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
		for (const color of HIGHLIGHT_SLOT_ORDER) {
			const fragment = doc.createDocumentFragment();
			const dot = doc.createElement("span");
			dot.className = "hpp-menu-dot";
			dot.style.setProperty("--hpp-menu-dot-color", getHighlightColor(color, theme));
			const label = doc.createElement("span");
			label.textContent = getHighlightSlotLabel(this.plugin.settings, color);
			fragment.append(dot, label);
			menu.addItem((item) => item
				.setTitle(fragment)
				.setChecked(current === color)
				.onClick(() => onPick(color)));
		}
	}

	private openSelectionContextMenu(doc: Document, event: MouseEvent): void {
		const frameRect = this.frame?.getBoundingClientRect();
		this.openSelectionContextMenuAt(
			doc,
			(frameRect?.left ?? 0) + event.clientX,
			(frameRect?.top ?? 0) + event.clientY,
		);
	}

	private openSelectionContextMenuAt(doc: Document, x: number, y: number): void {
		const range = doc.defaultView?.getSelection()?.rangeCount
			? doc.defaultView.getSelection()!.getRangeAt(0).cloneRange()
			: this.selectedRange;
		const menu = new Menu();
		menu.addItem((item) => item
			.setTitle("Copy")
			.setIcon("clipboard-copy")
			.onClick(() => void this.copyPlainText(doc.defaultView?.getSelection()?.toString() ?? "")));
		menu.addSeparator();
		this.addCategoryItems(menu, undefined, (color) => void this.annotationActions.highlight(color), "Highlight as");
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle("Add note to this paragraph")
			.setIcon("sticky-note")
			.onClick(() => {
				const target = range && noteAnchorForRange(range, getNoteAnchorCandidates(doc));
				if (!target) {
					new Notice("Select text within one visible paragraph or text block to anchor a note.");
					return;
				}
				void this.placeEditorNote(target);
			}));
		this.addDeleteSelectedAnnotationsItem(menu, doc, range);
		this.showSnapshotMenu(menu, { x, y });
	}

	private selectedAnnotations(doc: Document, range: Range | null): { highlights: string[]; notes: string[] } {
		const highlights = new Set<string>();
		const notes = new Set<string>();
		if (range && !range.collapsed) {
			const marked = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"));
			for (const element of marked) {
				if (range.intersectsNode(element) && element.dataset.singlefileHighlightId) {
					highlights.add(element.dataset.singlefileHighlightId);
				}
			}
			for (const anchor of Array.from(doc.querySelectorAll<HTMLElement>("[data-single-file-note-refs]"))) {
				if (anchor === doc.documentElement || anchor === doc.body) continue;
				if (range.intersectsNode(anchor) ||
					(!!anchor.dataset.singlefileHighlightId && highlights.has(anchor.dataset.singlefileHighlightId))) {
					for (const id of splitNativeNoteRefs(anchor.dataset.singleFileNoteRefs ?? "")) notes.add(id);
				}
			}
			for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note[data-note-id]"))) {
				if (host.dataset.noteId && (range.intersectsNode(host) ||
					(!!host.dataset.hppHighlightId && highlights.has(host.dataset.hppHighlightId)))) notes.add(host.dataset.noteId);
			}
		}
		return { highlights: [...highlights], notes: [...notes] };
	}

	private confirmDeleteSelectedAnnotations(doc: Document, highlights: string[], notes: string[]): void {
		const source = this.sourceHtml;
		const file = this.file;
		this.dismissAnnotationPopups();
		new DeleteAnnotationsModal(this.app, highlights.length, notes.length, () => {
			if (this.sourceHtml !== source || this.file !== file || this.frame?.contentDocument !== doc) {
				new Notice("The snapshot changed; select the annotations again before deleting.");
				return;
			}
			void this.deleteSelectedAnnotations(highlights, notes);
		}).open();
	}

	private addDeleteSelectedAnnotationsItem(menu: Menu, doc: Document, range: Range | null): void {
		const { highlights, notes } = this.selectedAnnotations(doc, range);
		menu.addItem((item) => item
			.setTitle("Delete annotations")
			.setIcon("trash-2")
			.setWarning(true)
			.setDisabled(!highlights.length && !notes.length)
			.onClick(() => this.confirmDeleteSelectedAnnotations(doc, highlights, notes)));
	}

	private async deleteSelectedAnnotations(highlights: string[], notes: string[]): Promise<void> {
		const file = this.file;
		const generation = this.loadGeneration;
		try {
			await this.flushTrackedNoteDrafts();
			if (this.file !== file || this.loadGeneration !== generation) {
				throw new Error("The snapshot changed before the annotations could be deleted.");
			}
			const saved = await this.saveNativeEditor(
				(source, recordPatches) => patchDeleteAnnotations(source, highlights, notes, recordPatches),
				undefined, true, undefined, false, undefined, true,
			);
			if (saved) new Notice("Selected annotations deleted and saved.");
		} catch (error) {
			new Notice("HTML++ could not delete the selected annotations: " + String(error));
		}
	}

	private async copyPlainText(text: string): Promise<boolean> {
		const win = ownerWindow(this.contentEl);
		if (!win) {
			new Notice("HTML++ could not access the clipboard in this window.");
			return false;
		}
		try {
			const copied = await writeClipboardIn(win, text);
			if (!copied) new Notice("HTML++ could not access the clipboard in this window.");
			return copied;
		} catch {
			new Notice("HTML++ could not access the clipboard in this window.");
			return false;
		}
	}

	private openNoteTextContextMenu(textarea: HTMLTextAreaElement): void {
		const start = textarea.selectionStart;
		const end = textarea.selectionEnd;
		const selectedText = textarea.value.slice(start, end);
		const menu = new Menu();
		menu.addItem((item) => item
			.setTitle("Cut")
			.setIcon("scissors")
			.setDisabled(start === end)
			.onClick(async () => {
				if (!await this.copyPlainText(selectedText)) return;
				textarea.setRangeText("", start, end, "end");
				const win = textarea.ownerDocument.defaultView;
				if (win) textarea.dispatchEvent(new win.InputEvent("input", { bubbles: true }));
				textarea.focus();
			}));
		menu.addItem((item) => item
			.setTitle("Copy")
			.setIcon("clipboard-copy")
			.setDisabled(start === end)
			.onClick(() => void this.copyPlainText(selectedText)));
		menu.addItem((item) => item
			.setTitle("Paste")
			.setIcon("clipboard-paste")
			.onClick(async () => {
				const win = ownerWindow(textarea);
				if (!win) {
					new Notice("HTML++ could not access the clipboard in this window.");
					return;
				}
				try {
					const text = await readClipboardIn(win);
					if (text === null) {
						new Notice("HTML++ could not access the clipboard in this window.");
						return;
					}
					textarea.setRangeText(text, start, end, "end");
					const frameWindow = textarea.ownerDocument.defaultView;
					if (frameWindow) textarea.dispatchEvent(new frameWindow.InputEvent("input", { bubbles: true }));
					textarea.focus();
				} catch (error) {
					new Notice(`HTML++ could not paste note text: ${String(error)}`);
				}
			}));
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle("Select all")
			.setIcon("select-all")
			.onClick(() => {
				textarea.select();
				textarea.focus();
			}));
		const rect = textarea.getBoundingClientRect();
		this.showSnapshotMenu(menu, { x: rect.left, y: rect.bottom });
	}

	private setNativeNoteCollapsed(host: HTMLElement, collapsed: boolean, flash = true): void {
		this.clearSelectedHighlight();
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		if (!panel) return;
		panel.classList.toggle("note-collapsed", collapsed);
		this.updateNoteMargin();
		if (!collapsed) {
			this.reflowNativeNotes?.();
			this.constrainNoteToReach(host);
			host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
			if (flash) this.flashHighlightForNote(host);
		} else if (host.dataset.noteId) {
			this.notePins.get(host.dataset.noteId)?.focus({ preventScroll: true });
		}
		this.handleNoteControllerUpdate(host.ownerDocument, host);
	}

	private async closeNativeNote(host: HTMLElement, textarea: HTMLTextAreaElement): Promise<void> {
		const id = host.dataset.noteId;
		if (!id) return;
		this.noteSaveTimers.get(textarea)?.();
		this.noteSaveTimers.delete(textarea);
		this.persistNoteDraft(textarea);
		if (textarea.value !== textarea.defaultValue &&
			!await this.updateNativeNote(id, textarea.value, textarea, true)) return;
		if (host.isConnected) this.setNativeNoteCollapsed(host, true);
	}

	private async deleteNativeNote(host: HTMLElement): Promise<void> {
		const id = host.dataset.noteId;
		if (!id) return;
		try {
			await this.flushTrackedNoteDrafts();
			const saved = await this.saveNativeEditor(
				(source, recordPatches) => patchDeleteNote(source, id, recordPatches),
				undefined, true, (original, current) => canRetryNoteText(original, current, id),
			);
			if (!saved) return;
			await this.waitForFrameReady();
			this.frame?.focus();
			new Notice("Note deleted and saved.");
		} catch (error) {
			new Notice("HTML++ could not delete the note: " + String(error));
		}
	}

	private installNoteController(doc: Document): void {
		if (!doc.defaultView) {
			for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
				this.installNoteEditor(host);
			}
			return;
		}
		let dropping: { host: HTMLElement; x: number; y: number } | null = null;
		const controller = initSingleFileNotes(doc, {
			editable: true,
			onUpdate: () => {
				if (dropping) {
					const panel = dropping.host.shadowRoot!.querySelector<HTMLElement>(".note")!;
					positionNativeNote(panel, dropping.x, dropping.y);
				}
				for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
					const anchor = nativeNoteAnchor(host);
					if (host.dataset.hppHighlightId && anchor !== doc.documentElement &&
						anchor.dataset.singlefileHighlightId !== host.dataset.hppHighlightId) {
						initializeNativeNoteAttachment(host, anchor);
						host.shadowRoot?.querySelector(".hpp-show-linked-highlight")?.remove();
					}
					saveNativeNoteOffset(host);
				}
				this.handleNoteControllerUpdate(doc);
			},
		});
		this.reflowNativeNotes = () => reflowNativeNoteOffsets(doc);
		for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
			controller.attachNoteListeners(host, true);
			this.installNoteEditor(host);
			this.installNativeNoteAccessibility(host);
		}
		const win = doc.defaultView;
		if (!win) return;
		let pointerY: number | null = null;
		let scrollFrame = 0;
		const isDraggingNote = (): boolean => Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))
			.some((host) => host.shadowRoot?.querySelector(".note-moving"));
		const stopAutoScroll = (): void => {
			pointerY = null;
			if (scrollFrame) win.cancelAnimationFrame(scrollFrame);
			scrollFrame = 0;
		};
		const autoScroll = (): void => {
			scrollFrame = 0;
			if (pointerY === null || !isDraggingNote()) return;
			const edge = 48;
			const distance = pointerY < edge ? edge - pointerY : pointerY > win.innerHeight - edge
				? pointerY - (win.innerHeight - edge)
				: 0;
			if (!distance) return;
			const delta = Math.ceil(22 * Math.min(1, distance / edge)) * (pointerY < edge ? -1 : 1);
			const current = win.scrollY;
			const max = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
			const next = Math.max(0, Math.min(max, current + delta));
			if (next === current) return;
			win.scrollTo(win.scrollX, next);
			scrollFrame = win.requestAnimationFrame(autoScroll);
		};
		const updateAutoScroll = (clientY: number): void => {
			pointerY = clientY;
			const nearEdge = clientY < 48 || clientY > win.innerHeight - 48;
			if (!isDraggingNote() || !nearEdge) {
				stopAutoScroll();
				return;
			}
			if (!scrollFrame) scrollFrame = win.requestAnimationFrame(autoScroll);
		};
		const onMouseMove = (event: MouseEvent): void => updateAutoScroll(event.clientY);
		const onTouchMove = (event: TouchEvent): void => {
			const touch = event.touches[0];
			if (touch) updateAutoScroll(touch.clientY);
		};
		const finishMove = (event: MouseEvent | TouchEvent): void => {
			const moving = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))
				.find((host) => host.shadowRoot?.querySelector(".note-moving"));
			const rect = moving?.shadowRoot?.querySelector<HTMLElement>(".note")?.getBoundingClientRect();
			dropping = moving && rect ? { host: moving, x: rect.left, y: rect.top } : null;
			try {
				controller.onMouseUp(event);
			} finally {
				dropping = null;
			}
		};
		const onMouseUp = (event: MouseEvent): void => finishMove(event);
		const onTouchEnd = (event: TouchEvent): void => {
			finishMove(event);
			stopAutoScroll();
		};
		doc.addEventListener("mousemove", onMouseMove);
		doc.addEventListener("touchmove", onTouchMove, { passive: true });
		doc.addEventListener("mouseup", onMouseUp);
		doc.addEventListener("touchend", onTouchEnd);
		this.frameCleanups.push(() => {
			doc.removeEventListener("mousemove", onMouseMove);
			doc.removeEventListener("touchmove", onTouchMove);
			doc.removeEventListener("mouseup", onMouseUp);
			doc.removeEventListener("touchend", onTouchEnd);
			stopAutoScroll();
		});
		const onMouseUpCleanup = (): void => stopAutoScroll();
		win.addEventListener("mouseup", onMouseUpCleanup);
		this.frameCleanups.push(() => win.removeEventListener("mouseup", onMouseUpCleanup));
		const updateMargin = (): void => {
			this.reflowNativeNotes?.();
			this.updateNoteMargin();
		};
		doc.addEventListener("scroll", updateMargin, true);
		win.addEventListener("resize", updateMargin);
		this.frameCleanups.push(() => {
			doc.removeEventListener("scroll", updateMargin, true);
			win.removeEventListener("resize", updateMargin);
			this.reflowNativeNotes = null;
		});
		if (win.ResizeObserver) {
			const layoutObserver = new win.ResizeObserver(updateMargin);
			layoutObserver.observe(doc.documentElement);
			this.frameCleanups.push(() => layoutObserver.disconnect());
		}
		void doc.fonts?.ready.then(() => {
			if (doc === this.frame?.contentDocument) updateMargin();
		});
		// Retain stock initial placement at 100%; later reflows preserve scaled anchor offsets.
		if (snapshotNoteScale(doc) === 1) controller.reflowNotes();
		this.reflowNativeNotes();
		for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
			this.constrainNoteToReach(host);
		}

		const Observer = doc.defaultView?.MutationObserver;
		if (Observer) {
			this.noteCollapseObserver = new Observer((records) => {
				for (const record of records) {
					const panel = record.target;
					if (!(panel instanceof doc.defaultView!.HTMLElement) || !panel.classList.contains("note")) continue;
					const root = panel.getRootNode();
					const host = "host" in root ? root.host : null;
					this.updateNativeNoteAccessibility(
						host instanceof doc.defaultView!.HTMLElement ? host : null,
					);
					this.updateNoteMargin();
					const before = (record.oldValue ?? "").split(/\s+/).includes("note-collapsed");
					if (before !== panel.classList.contains("note-collapsed")) {
						this.handleNoteControllerUpdate(doc, host instanceof doc.defaultView!.HTMLElement ? host : null);
					}
				}
			});
			this.noteCollapseObserver.observe(doc, {
				subtree: true,
				attributes: true,
				attributeFilter: ["class"],
				attributeOldValue: true,
			});
			for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
				if (host.shadowRoot) {
					this.noteCollapseObserver.observe(host.shadowRoot, {
						subtree: true,
						attributes: true,
						attributeFilter: ["class"],
						attributeOldValue: true,
					});
				}
			}
			this.updateNoteMargin();
		}
	}

	private installNativeNoteAccessibility(host: HTMLElement): void {
		const shadow = host.shadowRoot;
		const panel = shadow?.querySelector<HTMLElement>(".note");
		const header = shadow?.querySelector<HTMLElement>("header");
		if (!shadow || !panel || !header) return;
		header.tabIndex = 0;
		header.setAttribute("role", "button");
		header.setAttribute("aria-label", "Move or collapse note");
		setTooltip(header, `Move or collapse note: ${this.nativeNotePreview(host)}`);
		if (!header.querySelector(".hpp-note-drag-grip")) {
			const grip = this.contentEl.createSpan({
				cls: "hpp-note-drag-grip",
				attr: { "aria-hidden": "true" },
			});
			setIcon(grip, "grip-vertical");
			header.append(grip);
		}
		if (!panel.querySelector(".hpp-show-linked-highlight") && (host.dataset.hppHighlightId || this.highlightForNote(host))) {
			// Snapshot realms do not inherit Obsidian's DOM creation helpers.
			const showHighlight = this.contentEl.createEl("button", {
				cls: "hpp-show-linked-highlight",
				attr: { type: "button", "aria-label": "Show linked highlight", title: "Show linked highlight" },
			});
			setIcon(showHighlight, "highlighter");
			showHighlight.createSpan({ text: "Highlight" });
			header.append(showHighlight);
			showHighlight.addEventListener("mousedown", (event) => event.stopPropagation());
			showHighlight.addEventListener("click", (event) => {
				event.stopPropagation();
				const highlight = this.highlightForNote(host);
				if (!highlight || !this.textIndex) {
					new Notice("The linked highlight is no longer available.");
					return;
				}
				const target = resolveSubpathRange(this.textIndex,
					buildAnnotationSubpath({ type: "highlight", id: highlight.dataset.singlefileHighlightId! }),
					host.ownerDocument.body);
				if (!target) {
					new Notice("The linked highlight is no longer available.");
					return;
				}
				this.scrollAndFlash(target.range, isColorName(target.color) ? target.color : DEFAULT_COLOR,
					true, undefined, LINKED_FLASH_DURATION, "outline");
			});
		}
		header.addEventListener("keydown", (event) => {
			if (event.composedPath()[0] !== header || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
			if (this.notePlacement?.doc === host.ownerDocument) return;
			if (event.key === "Enter" || event.key === " ") {
				event.preventDefault();
				this.setNativeNoteCollapsed(host, !panel.classList.contains("note-collapsed"));
			} else if (event.key === "Escape") {
				event.preventDefault();
				this.setNativeNoteCollapsed(host, true);
			} else if (event.key === "Delete" || event.key === "Backspace") {
				event.preventDefault();
				void this.deleteNativeNote(host);
			} else if (event.key.toLowerCase() === "m") {
				event.preventDefault();
				this.startNotePlacement(host.ownerDocument, host.dataset.noteId);
			} else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
				event.preventDefault();
				const distance = event.shiftKey ? 50 : 10;
				const dx = event.key === "ArrowLeft" ? -distance : event.key === "ArrowRight" ? distance : 0;
				const dy = event.key === "ArrowUp" ? -distance : event.key === "ArrowDown" ? distance : 0;
				panel.style.left = `${parseFloat(panel.style.left) + dx}px`;
				panel.style.top = `${parseFloat(panel.style.top) + dy}px`;
				host.dataset.noteOffsetX = String(Number(host.dataset.noteOffsetX ?? 0) + dx);
				host.dataset.noteOffsetY = String(Number(host.dataset.noteOffsetY ?? 0) + dy);
				this.handleNoteControllerUpdate(host.ownerDocument, host);
			} else return;
			event.stopPropagation();
		});
		this.installNativeNoteHeaderGesture(host, header, panel);
		shadow.querySelector(".note-anchor")?.remove();
		for (const [className, name, icon, action] of [
			["hpp-note-collapse", "Collapse note to margin", "arrow-right-to-line", () => this.setNativeNoteCollapsed(host, true)],
			["note-remove", "Delete note", "trash-2", () => void this.deleteNativeNote(host)],
		] as const) {
			shadow.querySelector(`.${className}`)?.remove();
			const control = this.contentEl.createEl("button", {
				cls: `${className} hpp-note-control`,
				attr: { type: "button", "aria-label": name, title: name },
			});
			setIcon(control, icon);
			header.append(control);
			control.addEventListener("mousedown", (event) => event.stopPropagation());
			control.addEventListener("click", (event) => {
				event.stopPropagation();
				action();
			});
		}
		this.updateNativeNoteAccessibility(host);
	}

	private preserveHighlightLink(host: HTMLElement): void {
		if (host.dataset.hppHighlightId) return;
		const id = host.dataset.noteId;
		const highlight = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
			.find((element) => id && splitNativeNoteRefs(element.getAttribute("data-single-file-note-refs") ?? "").includes(id));
		if (highlight?.dataset.singlefileHighlightId) host.dataset.hppHighlightId = highlight.dataset.singlefileHighlightId;
	}

	private installNativeNoteHeaderGesture(
		host: HTMLElement,
		header: HTMLElement,
		panel: HTMLElement,
	): void {
		const doc = host.ownerDocument;
		if (!header.onmousedown || !header.ontouchstart) return;
		let cancelGesture: (() => void) | null = null;
		let dispatchingMouseStart = false;
		let dispatchingTouchStart = false;
		const clearGesture = (): void => {
			cancelGesture?.();
			cancelGesture = null;
		};
		const toggleCollapse = (): void => {
			this.setNativeNoteCollapsed(host, !panel.classList.contains("note-collapsed"));
		};
		header.addEventListener("mousedown", (startEvent) => {
			if (dispatchingMouseStart) {
				dispatchingMouseStart = false;
				return;
			}
			if (startEvent.button !== 0 || startEvent.target !== header) return;
			startEvent.preventDefault();
			startEvent.stopImmediatePropagation();
			clearGesture();
			const startX = startEvent.clientX;
			const startY = startEvent.clientY;
			let dragging = false;
			const move = (event: MouseEvent): void => {
				if (dragging || Math.hypot(event.clientX - startX, event.clientY - startY) < 5) return;
				dragging = true;
				this.preserveHighlightLink(host);
				dispatchingMouseStart = true;
				header.dispatchEvent(new MouseEvent("mousedown", {
					bubbles: true,
					cancelable: true,
					button: 0,
					clientX: startX,
					clientY: startY,
					view: doc.defaultView,
				}));
				this.scaleNativeNoteMoveHandlers(host);
				doc.documentElement.onmousemove?.call(doc.documentElement, event);
			};
			const finish = (): void => {
				cleanup();
				if (!dragging) toggleCollapse();
			};
			const cleanup = (): void => {
				doc.removeEventListener("mousemove", move);
				doc.removeEventListener("mouseup", finish);
				if (cancelGesture === cleanup) cancelGesture = null;
			};
			cancelGesture = cleanup;
			doc.addEventListener("mousemove", move);
			doc.addEventListener("mouseup", finish, { once: true });
		}, true);

		header.addEventListener("touchstart", (startEvent) => {
			if (dispatchingTouchStart) {
				dispatchingTouchStart = false;
				return;
			}
			const startTouchEvent = startEvent.touches[0];
			if (!startTouchEvent || startEvent.target !== header) return;
			startEvent.preventDefault();
			startEvent.stopImmediatePropagation();
			clearGesture();
			const startX = startTouchEvent.clientX;
			const startY = startTouchEvent.clientY;
			let dragging = false;
			const move = (event: TouchEvent): void => {
				const touch = event.touches[0];
				if (!touch || dragging || Math.hypot(touch.clientX - startX, touch.clientY - startY) < 5) return;
				dragging = true;
				this.preserveHighlightLink(host);
				dispatchingTouchStart = true;
				header.dispatchEvent(new TouchEvent("touchstart", {
					bubbles: true,
					cancelable: true,
					touches: Array.from(startEvent.touches),
					targetTouches: Array.from(startEvent.targetTouches),
					changedTouches: Array.from(startEvent.changedTouches),
				}));
				this.scaleNativeNoteMoveHandlers(host);
				doc.documentElement.ontouchmove?.call(doc.documentElement, event);
			};
			const finish = (): void => {
				cleanup();
				if (!dragging) toggleCollapse();
			};
			const cleanup = (): void => {
				doc.removeEventListener("touchmove", move);
				doc.removeEventListener("touchend", finish);
				if (cancelGesture === cleanup) cancelGesture = null;
			};
			cancelGesture = cleanup;
			doc.addEventListener("touchmove", move, { passive: false });
			doc.addEventListener("touchend", finish, { once: true });
		}, true);

		this.frameCleanups.push(clearGesture);
	}

	private scaleNativeNoteMoveHandlers(host: HTMLElement): void {
		const root = host.ownerDocument.documentElement;
		scaleMovingNativeNote(host);
		const mouse = root.onmousemove;
		const touch = root.ontouchmove;
		if (mouse) root.onmousemove = function (event) {
			mouse.call(this, event);
			scaleMovingNativeNote(host);
		};
		if (touch) root.ontouchmove = function (event) {
			touch.call(this, event);
			scaleMovingNativeNote(host);
		};
	}

	private updateNativeNoteAccessibility(host: HTMLElement | null): void {
		const shadow = host?.shadowRoot;
		const header = shadow?.querySelector<HTMLElement>("header");
		if (header) header.setAttribute("aria-expanded", String(!shadow?.querySelector(".note")?.classList.contains("note-collapsed")));
		if (host && header) this.updateNativeNoteCategoryChip(host, header);
	}

	private updateNativeNoteCategoryChip(host: HTMLElement, header: HTMLElement): void {
		const id = host.dataset.noteId;
		if (!id) return;
		let chip = header.querySelector<HTMLElement>(".hpp-note-category-chip");
		if (this.highlightForNote(host)) {
			chip?.remove();
			return;
		}
		if (!chip) {
			chip = host.ownerDocument.createElement("span");
			chip.className = "hpp-note-category-chip";
			chip.setAttribute("role", "button");
			chip.tabIndex = 0;
			chip.setAttribute("aria-haspopup", "menu");
			chip.setAttribute("aria-keyshortcuts", "Enter Space");
			const attachment = host.ownerDocument.createElement("span");
			attachment.className = "hpp-note-category-icon";
			attachment.setAttribute("aria-hidden", "true");
			setIcon(attachment, "pin");
			const label = host.ownerDocument.createElement("span");
			label.className = "hpp-note-category-label";
			const chevron = host.ownerDocument.createElement("span");
			chevron.className = "hpp-note-category-chevron";
			chevron.setAttribute("aria-hidden", "true");
			setIcon(chevron, "chevron-down");
			chip.append(attachment, label, chevron);
			header.append(chip);
			const categoryChip = chip;
			categoryChip.addEventListener("mousedown", (event) => event.stopPropagation());
			categoryChip.addEventListener("pointerdown", (event) => event.stopPropagation());
			categoryChip.addEventListener("click", (event) => {
				event.stopPropagation();
				this.openNativeNoteCategoryMenu(host, categoryChip);
			});
			categoryChip.addEventListener("keydown", (event) => {
				if (event.composedPath()[0] !== categoryChip || event.isComposing || event.ctrlKey ||
					event.metaKey || event.altKey || (event.key !== "Enter" && event.key !== " ")) return;
				event.preventDefault();
				event.stopPropagation();
				this.openNativeNoteCategoryMenu(host, categoryChip);
			});
		}
		const color = this.nativeNoteColor(id) ?? DEFAULT_COLOR;
		const label = getHighlightSlotLabel(this.plugin.settings, color);
		chip.querySelector(".hpp-note-category-label")!.textContent = label;
		chip.setAttribute("aria-label", `Change note category; currently ${label}`);
		chip.title = `Element-attached note; change category (currently ${label})`;
	}

	private openNativeNoteCategoryMenu(host: HTMLElement, chip: HTMLElement): void {
		const id = host.dataset.noteId;
		if (!id) return;
		const menu = new Menu();
		this.addCategoryItems(menu, this.nativeNoteColor(id) ?? undefined,
			(color) => void this.changeNativeNoteColor(id, color), "Note category");
		const frameRect = this.frame?.getBoundingClientRect();
		const rect = chip.getBoundingClientRect();
		this.showSnapshotMenu(menu, {
			x: (frameRect?.left ?? 0) + rect.left,
			y: (frameRect?.top ?? 0) + rect.bottom,
		});
	}

	private installNoteEditor(host: HTMLElement): void {
		const shadow = host.shadowRoot;
		if (!shadow) return;
		const id = host.dataset.noteId;
		if (!id) return;

		const textarea = shadow.querySelector<HTMLTextAreaElement>("textarea");
		if (textarea) {
			if (!this.noteEditors.has(textarea)) {
				this.noteEditors.set(textarea, {
					id, token: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"), persisted: null,
				});
			}
			if (textarea.dataset.hppEditorBound !== "true") {
				textarea.dataset.hppEditorBound = "true";
				textarea.addEventListener("keydown", (event) => {
					if (event.key !== "Escape" || event.isComposing) return;
					event.preventDefault();
					event.stopPropagation();
					void this.closeNativeNote(host, textarea);
				});
				textarea.addEventListener("input", () => {
					this.noteSaveTimers.get(textarea)?.();
					this.noteSaveTimers.delete(textarea);
					this.persistNoteDraft(textarea);
					// The sandboxed snapshot frame cannot run its own timers.
					const win = ownerWindow(this.contentEl);
					if (!win) {
						new Notice("HTML++ could not schedule the note save.");
						return;
					}
					this.noteSaveTimers.set(textarea, setTimeoutIn(win, () => {
						this.noteSaveTimers.delete(textarea);
						if (textarea.isConnected && textarea.value !== textarea.defaultValue) {
							void this.updateNativeNote(id, textarea.value, textarea, true);
						}
					}, NOTE_SAVE_DEBOUNCE_MS));
				});
				textarea.addEventListener("change", () => {
					this.noteSaveTimers.get(textarea)?.();
					this.noteSaveTimers.delete(textarea);
					void Promise.resolve().then(() => {
						if (!this.noteStateWriteQueued) {
							void this.updateNativeNote(id, textarea.value, textarea);
						}
					});
				});
			}
		}
	}

	private constrainNoteToReach(host: HTMLElement): void {
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		const win = host.ownerDocument.defaultView;
		const left = parseFloat(panel?.style.left ?? "");
		const top = parseFloat(panel?.style.top ?? "");
		if (!panel || panel.classList.contains("note-collapsed") || !win ||
			!Number.isFinite(left) || !Number.isFinite(top)) return;
		const bounds = noteMoveBounds(panel, win);
		const dx = clamp(0, bounds.minX, bounds.maxX);
		const dy = clamp(0, bounds.minY, bounds.maxY);
		if (!dx && !dy) return;
		const scale = snapshotNoteScale(host.ownerDocument);
		panel.style.left = `${left + dx / scale}px`;
		panel.style.top = `${top + dy / scale}px`;
		saveNativeNoteOffset(host);
	}

	private handleNoteControllerUpdate(doc: Document, changedHost?: HTMLElement | null): void {
		for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
			this.constrainNoteToReach(host);
			this.updateNativeNoteAccessibility(host);
		}
		this.updateNoteMargin();
		const changedId = changedHost?.dataset.noteId;
		if (changedId) this.pendingNoteStateIds.add(changedId);
		else this.noteStateWriteAll = true;
		if (this.noteStateWriteQueued) return;
		const win = ownerWindow(this.contentEl);
		if (!win) {
			new Notice("HTML++ could not schedule the note save.");
			this.noteStateWriteAll = false;
			this.pendingNoteStateIds.clear();
			return;
		}
		this.noteStateWriteQueued = true;
		setTimeoutIn(win, () => {
			this.noteStateWriteQueued = false;
			const noteIds = this.noteStateWriteAll ? undefined : new Set(this.pendingNoteStateIds);
			this.noteStateWriteAll = false;
			this.pendingNoteStateIds.clear();
			void this.persistNoteControllerState(doc, noteIds);
		}, 0);
	}

	private async persistNoteControllerState(doc: Document, noteIds?: ReadonlySet<string>): Promise<boolean> {
		if (doc !== this.frame?.contentDocument || !this.file) return false;
		const dirtyEditors = Array.from(this.noteEditors, ([textarea, editor]) => ({ textarea, editor }))
			.filter(({ textarea }) => textarea.isConnected && textarea.value !== textarea.defaultValue);
		const savedNote = dirtyEditors.length === 1
			? { textarea: dirtyEditors[0].textarea, value: dirtyEditors[0].textarea.value }
			: undefined;
		const Parser = doc.defaultView?.DOMParser;
		if (!Parser) throw new Error("HTML++ could not map the note state to its snapshot.");
		const retryIds = new Set<string>();
		const liveIds = new Set(Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))
			.map((host) => host.dataset.noteId).filter((id): id is string => !!id));
		if (!noteIds) {
			const sourceDoc = new Parser().parseFromString(this.sourceHtml, "text/html");
			for (const host of Array.from(sourceDoc.querySelectorAll<HTMLElement>("single-file-note"))) {
				const id = host.dataset.noteId;
				if (id && !liveIds.has(id)) retryIds.add(id);
			}
		}
		for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
			const id = host.dataset.noteId;
			if (id && (!noteIds || noteIds.has(id)) &&
				patchNativeNoteState(this.sourceHtml, id, host, doc) !== this.sourceHtml) {
				retryIds.add(id);
			}
		}
		const saved = await this.saveNativeEditor((source, recordPatches) => {
			const sourceDoc = new Parser().parseFromString(source, "text/html");
			const savedIds = Array.from(sourceDoc.querySelectorAll<HTMLElement>("single-file-note"))
				.map((host) => host.dataset.noteId)
				.filter((id): id is string => !!id);
			const hosts = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"));
			const removedIds = noteIds ? [] : savedIds.filter((id) => !liveIds.has(id));
			if (removedIds.length > 1) throw new Error("Multiple note removals cannot be mapped safely.");
			if (removedIds.length === 1) {
				return patchDeleteNote(source, removedIds[0], recordPatches);
			}
			const changed = hosts.filter((host) => {
				const id = host.dataset.noteId;
				return !!id && (!noteIds || noteIds.has(id)) && patchNativeNoteState(source, id, host, doc) !== source;
			});
			const updates = changed.flatMap((host) => {
				const id = host.dataset.noteId;
				return id ? [{ id, displayHost: host, displayDocument: doc }] : [];
			});
			return patchNativeNoteStates(source, updates, recordPatches);
		}, savedNote, true, (original, current) =>
			retryIds.size > 0 && Array.from(retryIds).every((id) => canRetryNoteText(original, current, id)), true);
		if (!saved && !this.hasUnsavedNotes() && this.file) this.renderSource(this.sourceHtml, this.file);
		return saved;
	}

	private hasUnsavedNotes(savedNote?: { textarea: HTMLTextAreaElement; value: string }): boolean {
		return Array.from(this.noteEditors.keys()).some((textarea) => {
			return textarea.value !== textarea.defaultValue &&
				(textarea !== savedNote?.textarea || textarea.value !== savedNote.value);
		});
	}

	private releaseHistoryFile(): void {
		if (!this.historyFile) return;
		this.annotationHistory.unregisterView(this.historyFile, this);
		this.historyFile = null;
	}

	private persistNoteDraft(textarea: HTMLTextAreaElement): void {
		const editor = this.noteEditors.get(textarea);
		const file = this.file;
		if (!editor || !file) return;
		try {
			if (textarea.value === textarea.defaultValue) {
				if (editor.persisted !== null) removeNoteDraft(this.app, editor.token, editor.persisted);
				editor.persisted = null;
			} else {
				storeNoteDraft(this.app, { token: editor.token, path: file.path, noteId: editor.id, text: textarea.value });
				editor.persisted = textarea.value;
			}
		} catch (error) {
			new Notice("HTML++ could not preserve this note draft locally: " + String(error), 0);
		}
	}

	private flushNoteDrafts(): Promise<void> {
		if (this.closingDrafts) return this.closingDrafts;
		this.closingDrafts = this.flushTrackedNoteDrafts().then(
			() => { this.closingDrafts = null; },
			(error: unknown) => {
				if (this.frame?.contentDocument) this.closingDrafts = null;
				const path = this.file?.path;
				if (path) {
					const drafts: NoteDraft[] = Array.from(this.noteEditors)
						.filter(([textarea]) => textarea.value !== textarea.defaultValue)
						.map(([textarea, editor]) => ({
							token: editor.token, path, noteId: editor.id, text: textarea.value,
						}));
					if (drafts.length) {
						new Notice("HTML++ could not save note drafts; copy them from the recovery dialog.", 0);
						new NoteDraftRecoveryModal(this.app, drafts).open();
					}
				}
				throw error;
			},
		);
		return this.closingDrafts;
	}

	private async flushTrackedNoteDrafts(): Promise<void> {
		for (const cancel of this.noteSaveTimers.values()) cancel();
		this.noteSaveTimers.clear();
		let pending: Promise<void>;
		do {
			pending = this.pendingEditorWrite;
			await pending;
		} while (pending !== this.pendingEditorWrite);
		for (const [textarea, editor] of this.noteEditors) {
			if (textarea.value === textarea.defaultValue) continue;
			if (!await this.updateNativeNote(editor.id, textarea.value, textarea, true)) {
				throw new Error("HTML++ could not save a note draft before closing the snapshot.");
			}
		}
		if (this.hasUnsavedNotes()) {
			throw new Error("HTML++ could not save a note draft that changed while closing the snapshot.");
		}
	}

	private async saveNativeEditor(
		mutator: (source: string, recordPatches?: (patches: BytePatch[]) => void) => string,
		savedNote?: { textarea: HTMLTextAreaElement; value: string },
		recordUndo = true,
		canRetry?: (original: string, current: string) => boolean,
		preserveNoteView = false,
		prepareHistoryChange?: (
			before: string,
			after: string,
			patches?: BytePatch[],
		) => Promise<PreparedAnnotationWrite | null>,
		requireUndo = false,
	): Promise<boolean> {
		const file = this.file;
		if (!file) {
			new Notice("HTML++ could not save annotations without an open snapshot.");
			return false;
		}
		const generation = this.loadGeneration;
		const previous = this.pendingEditorWrite;
		let release = (): void => {};
		this.pendingEditorWrite = new Promise<void>((resolve) => { release = resolve; });
		try {
			await previous;
			if (generation !== this.loadGeneration || this.file !== file) {
				throw new Error("The snapshot was closed or changed before the edit could be saved.");
			}
			const canWrite = (): boolean => {
				if (this.editorReloadRequired) throw new Error("Copy unsaved note text and reopen the snapshot before editing.");
				if ((savedNote && savedNote.textarea.value !== savedNote.value) ||
					(!preserveNoteView && this.hasUnsavedNotes(savedNote))) {
					throw new Error("Save or copy unsaved note text before editing another annotation.");
				}
				if (this.annotationHistory.hasUnsavedNotesInOtherViews(file, this)) {
					throw new Error("Save or copy unsaved note text in the other open snapshot view before editing.");
				}
				return generation === this.loadGeneration && this.file === file;
			};
			canWrite();
			const original = this.sourceHtml;
			const { before, after: updated, historyRecorded } = await this.annotationHistory.runExclusive(() =>
				writeAnnotationPatch(
					this.app.vault, file, original,
					canWrite,
					mutator,
					canRetry,
					prepareHistoryChange ?? (recordUndo
						? (before, after, patches) =>
							this.annotationHistory.prepareNewWrite(file, before, after, patches, requireUndo)
						: undefined),
				));
			if (generation === this.loadGeneration && this.file === file) {
				if (savedNote) {
					savedNote.textarea.defaultValue = savedNote.value;
					const editor = this.noteEditors.get(savedNote.textarea);
					if (editor?.persisted === savedNote.value && savedNote.textarea.value === savedNote.value) {
						try {
							removeNoteDraft(this.app, editor.token, savedNote.value);
							editor.persisted = null;
						} catch (error) {
							new Notice("HTML++ saved the note but could not clear its recovery copy: " + String(error), 0);
						}
					}
				}
				this.sourceHtml = updated;
				this.sourceWrittenInApp = before === original;
				if (historyRecorded === false) {
					new Notice("Annotation saved, but this edit is too large to undo within the history limit.");
				}
				const needsReload = updated !== original &&
					!(preserveNoteView && before === original && (savedNote || !this.hasUnsavedNotes()));
				if (needsReload && this.hasUnsavedNotes()) {
					this.editorReloadRequired = true;
					new Notice("Annotation saved. Copy unsaved note text and reopen the snapshot before editing again.");
				} else if (needsReload && this.deferHistoryRender) {
					this.historyRenderPending = true;
				} else if (needsReload) {
					this.renderSource(updated, file);
				}
				if (before !== original) {
					new Notice("Annotation saved after reconciling an external snapshot change.");
				}
			}
			return true;
		} catch (error) {
			if (error instanceof AnnotationWriteCancelledError) {
				new Notice("Edit cancelled; the snapshot was not changed.");
				return false;
			}
			new Notice("HTML++ could not save annotation changes: " + String(error));
			return false;
		} finally {
			release();
		}
	}

	public async undoLastAnnotationWrite(): Promise<void> {
		await this.restoreAnnotationHistory("undo");
	}

	public async redoLastAnnotationWrite(): Promise<void> {
		await this.restoreAnnotationHistory("redo");
	}

	public handleAnnotationHistoryKeydown(event: KeyboardEvent): boolean {
		const direction = annotationHistoryShortcut(event);
		if (!direction || event.defaultPrevented) return false;
		event.preventDefault();
		event.stopPropagation();
		this.annotationActions[direction]();
		return true;
	}

	/** Undo/redo presses made while a restore is running are queued, so each press counts. */
	private async restoreAnnotationHistory(direction: "undo" | "redo"): Promise<void> {
		const file = this.file;
		await this.pendingEditorWrite;
		if (this.file !== file) {
			new Notice("The snapshot changed before annotation history could be restored.");
			return;
		}
		if (this.historyRestoring) {
			this.historyRequests.push(direction);
			this.historyProgress?.setMessage(this.historyProgressMessage());
			return this.historyRestoring;
		}
		if (!file || !this.annotationHistory.peek(file, direction)) {
			new Notice(`There is no annotation write to ${direction} in this snapshot.`);
			return;
		}
		const win = ownerWindow(this.contentEl);
		if (!win) {
			new Notice("HTML++ could not display annotation history progress.");
			return;
		}
		this.historyRequests.push(direction);
		this.historyRestoring = this.drainAnnotationHistory(file, win);
		return this.historyRestoring;
	}

	private historyProgressMessage(): string {
		const pending = this.historyRequests.length;
		const action = this.historyRequests[0] === "redo" ? "Redoing" : "Undoing";
		return pending > 1 ? `${action} snapshot edits (${pending} remaining)...` : `${action} snapshot edit...`;
	}

	private async drainAnnotationHistory(file: TFile, win: Window): Promise<void> {
		const progress = new Notice(this.historyProgressMessage(), 0);
		this.historyProgress = progress;
		const frame = this.frame;
		frame?.classList.add("hpp-history-restoring");
		const completed = { undo: 0, redo: 0 };
		try {
			// Let the progress notice paint before the write and re-render block the window.
			await new Promise<void>((resolve) => { win.setTimeout(resolve, 25); });
			this.deferHistoryRender = true;
			for (let direction = this.historyRequests[0]; direction; direction = this.historyRequests[0]) {
				progress.setMessage(this.historyProgressMessage());
				const entry = this.file === file ? this.annotationHistory.peek(file, direction) : undefined;
				if (!entry) {
					new Notice(`There is no further annotation write to ${direction} in this snapshot.`);
					break;
				}
				const { expected, target } = this.annotationHistory.getRestoreSources(file, direction, entry);
				const restored = await this.saveNativeEditor((current) => {
					if (current !== expected) {
						throw new Error(`The snapshot changed since the last annotation ${direction}; ${direction} was cancelled.`);
					}
					return target;
				}, undefined, false, undefined, false, async (before, after) =>
					this.annotationHistory.prepareRestore(file, direction, entry, before, after));
				if (!restored) break;
				completed[direction]++;
				this.historyRequests.shift();
			}
		} catch (error) {
			new Notice("HTML++ could not restore annotation history: " + String(error));
		} finally {
			this.historyRequests.length = 0;
			this.deferHistoryRender = false;
		}
		try {
			if (this.historyRenderPending && this.file === file) {
				this.historyRenderPending = false;
				progress.setMessage("Showing the restored snapshot...");
				this.renderSource(this.sourceHtml, file);
				await this.waitForFrameReady();
			}
			for (const direction of ["undo", "redo"] as const) {
				const count = completed[direction];
				const done = direction === "undo" ? "undone" : "redone";
				if (count) new Notice(count === 1 ? `Snapshot edit ${done}.` : `${count} snapshot edits ${done}.`);
			}
		} catch (error) {
			new Notice("HTML++ could not show the restored snapshot: " + String(error));
		} finally {
			this.historyRenderPending = false;
			frame?.classList.remove("hpp-history-restoring");
			progress.hide();
			this.historyProgress = null;
			this.historyRestoring = null;
		}
	}

	private async refreshModifiedSnapshot(file: TFile): Promise<void> {
		const request = ++this.modificationGeneration;
		const generation = this.loadGeneration;
		try {
			let pending: Promise<void>;
			do {
				pending = this.pendingEditorWrite;
				await pending;
			} while (pending !== this.pendingEditorWrite);
			if (request !== this.modificationGeneration || generation !== this.loadGeneration || this.file !== file) return;
			const source = await this.app.vault.cachedRead(file);
			if (request !== this.modificationGeneration || generation !== this.loadGeneration || this.file !== file) return;
			if (pending !== this.pendingEditorWrite) {
				void this.refreshModifiedSnapshot(file);
				return;
			}
			const writtenInApp = this.annotationHistory.isKnownSource(file, source);
			this.annotationHistory.acceptModifiedSource(file, source);
			if (source === this.sourceHtml) return;
			if (this.hasUnsavedNotes() || this.annotationHistory.hasUnsavedNotesInOtherViews(file, this)) {
				new Notice("The snapshot changed externally. Copy unsaved note text before reopening it.");
				return;
			}
			this.loadGeneration++;
			this.frameReady = false;
			this.applyLoadedSource(source, file, writtenInApp);
			new Notice("HTML++ reloaded the changed snapshot.");
		} catch (error) {
			new Notice("HTML++ could not refresh the changed snapshot: " + String(error));
		}
	}

	private async addNativeSelectionHighlight(color: HighlightColorName): Promise<void> {
		if (!this.selectedRange) return;
		const range = this.selectedRange;
		const file = this.file;
		const text = this.selectedQuote?.exact ?? range.toString();
		let id = "";
		const saved = await this.saveNativeEditor(
			(source, recordPatches) =>
				patchNewHighlight(source, range, color, (createdId) => { id = createdId; }, recordPatches),
			undefined, true, canRetryCreation,
		);
		this.selectedRange = null;
		this.selectedQuote = null;
		this.setSelectionToolbarVisible(false);
		this.updateTopToolbarState();
		if (!saved) {
			new Notice("The selected text could not be highlighted.");
			return;
		}
		const action = highlightCopyAction(this.plugin.settings);
		if (!action.copy) return;
		if (!file || this.file !== file) {
			new Notice("The highlight was saved, but the snapshot changed before its link could be copied.");
			return;
		}
		let payload: string;
		try {
			payload = this.renderAnnotationLink(
				buildAnnotationSubpath({ type: "highlight", id, color }), text, color, id, action.preset,
			);
		} catch (error) {
			new Notice(`Highlight saved; copy failed: ${String(error)}`);
			return;
		}
		const preset = COPY_PRESETS[action.preset].label;
		if (await this.writeCopyPayload(payload)) new Notice(`Highlight saved · ${preset} copied.`);
		else this.showHighlightCopyFailure(payload, preset);
		this.runCopyAutomation(payload);
	}

	private async writeCopyPayload(payload: string): Promise<boolean> {
		const win = ownerWindow(this.contentEl);
		if (!win) return false;
		try {
			return await writeClipboardIn(win, payload);
		} catch {
			return false;
		}
	}

	private showHighlightCopyFailure(payload: string, preset: string): void {
		const doc = this.contentEl.ownerDocument;
		const body = doc.createElement("div");
		body.createSpan({ text: "Highlight saved; copy failed. " });
		const retry = body.createEl("button", { text: "Retry copy", attr: { type: "button" } });
		const dismiss = body.createEl("button", { text: "Dismiss", attr: { type: "button" } });
		const fragment = doc.createDocumentFragment();
		fragment.append(body);
		const notice = new Notice(fragment, 0);
		body.addEventListener("click", (event) => event.stopPropagation());
		retry.addEventListener("click", () => {
			void this.writeCopyPayload(payload).then((copied) => {
				if (!copied) {
					retry.textContent = "Retry copy again";
					return;
				}
				notice.hide();
				new Notice(`${preset} copied.`);
			});
		});
		dismiss.addEventListener("click", () => notice.hide());
	}

	/** Focus and paste only into the Markdown editor the user last worked in, and only if it still shows the same file. */
	private runCopyAutomation(payload: string): void {
		const { autoFocusPasteTarget, autoPasteHighlightLink } = this.plugin.settings;
		if (!autoFocusPasteTarget && !autoPasteHighlightLink) return;
		const target = this.plugin.recentMarkdownTarget?.() ?? null;
		const view = target?.leaf.view;
		if (!target || !isLeafAttached(target.leaf) || !(view instanceof MarkdownView) || view.file?.path !== target.path) {
			new Notice("Highlight saved. Auto-focus and Auto-paste left Markdown untouched: the note you last edited is no longer open.");
			return;
		}
		if (autoPasteHighlightLink) view.editor.replaceSelection(payload);
		if (autoFocusPasteTarget) {
			focusLeafAndWindow(this.app, target.leaf);
			view.editor.focus();
		}
	}

	private async changeNativeHighlight(id: string, color: HighlightColorName): Promise<void> {
		const highlight = Array.from(this.frame?.contentDocument?.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		) ?? []).find((element) => element.dataset.singlefileHighlightId === id);
		const attachedNoteId = highlight ? this.findNativeNoteForHighlight(highlight)?.dataset.noteId : undefined;
		let changed = false;
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => {
				const updated = attachedNoteId
					? patchHighlightAndNoteColor(source, id, attachedNoteId, color, recordPatches)
					: patchHighlight(source, id, color, recordPatches);
				changed = updated !== source;
				return updated;
			}, undefined, true,
			(original, current) => canRetryHighlight(original, current, id),
		);
		this.clearSelectedHighlight();
		new Notice(!saved ? "The highlight could not be changed."
			: changed ? `Highlight changed to ${color} and saved.` : `Highlight is already ${color}; nothing was saved.`);
	}

	private async removeNativeHighlight(id: string): Promise<void> {
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => patchHighlight(source, id, null, recordPatches), undefined, true,
			(original, current) => canRetryHighlight(original, current, id),
		);
		this.clearSelectedHighlight();
		new Notice(saved ? "Highlight deleted and saved." : "The highlight could not be deleted.");
	}

	private openHighlightContextMenu(element: HTMLElement, id: string, event: MouseEvent): void {
		this.selectNativeHighlight(element, id);
		const frameRect = this.frame?.getBoundingClientRect();
		const x = (frameRect?.left ?? 0) + event.clientX;
		const y = (frameRect?.top ?? 0) + event.clientY;
		const menu = new Menu();
		const color = HIGHLIGHT_SLOT_ORDER.find((slot) => element.classList.contains(`single-file-highlight-${slot}`)) ?? DEFAULT_COLOR;
		this.addCategoryItems(menu, color, (next) => this.annotationActions.recolor({ element, id }, next));
		menu.addSeparator();
		const attachedNoteId = this.findNativeNoteForHighlight(element)?.dataset.noteId;
		menu.addItem((item) => item
			.setTitle(attachedNoteId ? "Open attached note" : "Add note")
			.setIcon("sticky-note")
			.onClick(() => this.annotationActions.attachedNote({ element, id })));
		if (attachedNoteId) {
			menu.addItem((item) => item
				.setTitle("Copy note link")
				.setIcon("link")
				.onClick(() => void this.copyNativeNoteLink(attachedNoteId)));
		}
		menu.addSeparator();
		menu.addItem((item) => item
			.setTitle("Copy highlight link")
			.setIcon("link")
			.onClick(() => this.annotationActions.copyPreset({ element, id })));
		menu.addItem((item) => item
			.setTitle("Copy link as…")
			.setIcon("copy")
			.onClick(() => this.openCopyAsMenuAtPosition({ x, y }, element, id)));
		menu.addItem((item) => item
			.setTitle("Copy text")
			.setIcon("clipboard-copy")
			.onClick(() => {
				const selection = element.ownerDocument.defaultView?.getSelection();
				const fragments = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>(
					".single-file-highlight[data-singlefile-highlight-id]",
				)).filter((fragment) => fragment.dataset.singlefileHighlightId === id);
				const selectedInside = !!selection && !selection.isCollapsed && selection.rangeCount > 0 &&
					Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index)).every((range) =>
						fragments.some((fragment) =>
							fragment.contains(range.startContainer) && fragment.contains(range.endContainer)));
				const text = selectedInside
					? selection.toString()
					: fragments.map((fragment) => fragment.textContent ?? "").join("");
				void this.copyPlainText(text);
			}));
		menu.addSeparator();
		const selection = element.ownerDocument.defaultView?.getSelection();
		if (selection && !selection.isCollapsed && selection.rangeCount &&
			element.contains(selection.getRangeAt(0).startContainer) &&
			element.contains(selection.getRangeAt(0).endContainer)) {
			this.addDeleteSelectedAnnotationsItem(menu, element.ownerDocument, selection.getRangeAt(0).cloneRange());
		}
		menu.addItem((item) => item
			.setTitle("Delete highlight")
			.setIcon("trash-2")
			.setWarning(true)
			.onClick(() => this.annotationActions.deleteHighlight({ element, id })));
		this.showSnapshotMenu(menu, { x, y });
	}

	private findNativeNoteForHighlight(element: HTMLElement): HTMLElement | null {
		const id = element.dataset.singlefileHighlightId;
		const fragments = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		)).filter((fragment) => fragment.dataset.singlefileHighlightId === id);
		const refs = fragments.flatMap((fragment) =>
			splitNativeNoteRefs(fragment.getAttribute("data-single-file-note-refs") ?? ""));
		const notes = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>("single-file-note"));
		const valid = (host: HTMLElement): boolean => {
			const id = host.dataset.noteId;
			return !!id &&
				host.shadowRoot?.querySelector("blockquote")?.getAttribute("cite") === nativeNoteCite(id);
		};
		return notes.find((host) => valid(host) && host.dataset.hppHighlightId === id) ??
			notes.find((host) => valid(host) && !host.dataset.hppHighlightId && refs.includes(host.dataset.noteId ?? "")) ?? null;
	}

	private nativeNotePreview(host: HTMLElement): string {
		return host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.value.trim().replace(/\s+/g, " ").slice(0, 160) ||
			`Note ${host.dataset.noteId ?? ""}`;
	}

	private highlightForNote(host: HTMLElement): HTMLElement | undefined {
		const doc = host.ownerDocument;
		const noteId = host.dataset.noteId;
		if (!noteId) return;
		return Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
			.filter((candidate) => host.dataset.hppHighlightId
				? candidate.dataset.singlefileHighlightId === host.dataset.hppHighlightId
				: splitNativeNoteRefs(candidate.getAttribute("data-single-file-note-refs") ?? "").includes(noteId))
			.find((candidate) => this.findNativeNoteForHighlight(candidate) === host);
	}

	private flashHighlightForNote(host: HTMLElement, navigate = true, duration = LINKED_FLASH_DURATION): void {
		const setting = this.plugin.settings.noteHighlightFlash ?? "both";
		const index = this.textIndex;
		const doc = host.ownerDocument;
		if (!index || !this.toolbarState.annotationsVisible) return;
		const element = this.highlightForNote(host);
		const id = element?.dataset.singlefileHighlightId;
		if (!id) return;
		if (navigate) this.fitLinkedNoteAndHighlight(host, element, "note");
		if (setting !== "highlight" && setting !== "both") return;
		const target = resolveSubpathRange(index, buildAnnotationSubpath({ type: "highlight", id }), doc.body);
		if (target) {
			this.linkedHighlightFlash = { path: this.file?.path ?? "", id, until: Date.now() + duration };
			this.scrollAndFlash(target.range, isColorName(target.color) ? target.color : DEFAULT_COLOR,
				false, undefined, duration, "outline");
		}
	}

	private flashLinkedNote(element: HTMLElement, navigate = true): void {
		const setting = this.plugin.settings.noteHighlightFlash ?? "both";
		if (!this.toolbarState.annotationsVisible) return;
		const host = this.findNativeNoteForHighlight(element);
		if (!host) return;
		if (navigate) this.fitLinkedNoteAndHighlight(host, element, "highlight");
		if (setting !== "note" && setting !== "both") return;
		if (host.dataset.noteId) this.linkedNoteFlash = {
			path: this.file?.path ?? "", id: host.dataset.noteId, until: Date.now() + LINKED_FLASH_DURATION,
		};
		this.animateLinkedNote(host, LINKED_FLASH_DURATION);
	}

	private animateLinkedNote(host: HTMLElement, duration: number): void {
		this.updateNoteMargin();
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		const target = panel?.classList.contains("note-collapsed") && host.dataset.noteId
			? this.notePins.get(host.dataset.noteId) : panel;
		const win = target?.ownerDocument.defaultView;
		if (!target || !win || target.hidden || typeof target.animate !== "function") return;
		if (this.noteMargin && target.parentElement === this.noteMargin) {
			const margin = this.noteMargin;
			const top = target.offsetTop;
			const bottom = top + target.offsetHeight;
			if (top < margin.scrollTop) margin.scrollTop = top;
			else if (bottom > margin.scrollTop + margin.clientHeight) margin.scrollTop = bottom - margin.clientHeight;
		}
		this.noteFlashAnimation?.cancel();
		const accent = targetHighlightColor(this.containerEl);
		const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
		const end = reduced ? accent : "transparent";
		this.noteFlashAnimation = target.animate(
			[
				{ outline: `4px solid ${accent}`, outlineOffset: "-4px", filter: "brightness(1.7)", offset: 0 },
				{ outline: `4px solid ${accent}`, outlineOffset: "-4px", filter: "brightness(1.7)", offset: 0.6 },
				{ outline: `4px solid ${end}`, outlineOffset: "-4px", filter: reduced ? "brightness(1.7)" : "none" },
			],
			{ duration, easing: "ease-out" },
		);
	}

	private fitLinkedNoteAndHighlight(host: HTMLElement, element: HTMLElement, primary: "note" | "highlight"): void {
		const doc = element.ownerDocument;
		const win = doc.defaultView;
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		if (!win || !panel) return;
		const collapsed = panel.classList.contains("note-collapsed");
		if (collapsed) {
			this.updateNoteMargin();
			return;
		}
		const noteTarget = panel;
		const fragments = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
			.filter((fragment) => fragment.dataset.singlefileHighlightId === element.dataset.singlefileHighlightId);
		const options = { behavior: "instant", block: "nearest", inline: "nearest" } as const;
		const targets = primary === "note" ? [...fragments, noteTarget] : [noteTarget, ...fragments];
		for (const target of targets) target.scrollIntoView(options);
	}

	private async addOrEditNativeNote(element: HTMLElement, highlightId: string): Promise<void> {
		const existing = this.findNativeNoteForHighlight(element);
		if (existing) {
			const panel = existing.shadowRoot?.querySelector<HTMLElement>(".note");
			const textarea = existing.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
			if (!panel || !textarea) {
				new Notice("HTML++ could not open the note attached to this highlight.");
				return;
			}
			if (panel.classList.contains("note-collapsed")) this.setNativeNoteCollapsed(existing, false);
			else {
				textarea.focus();
				this.flashHighlightForNote(existing);
			}
			return;
		}
		let createdId = "";
		const color = HIGHLIGHT_PALETTE.find((entry) =>
			element.classList.contains(`single-file-highlight-${entry.name}`))?.name ?? DEFAULT_COLOR;
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => patchNewNote(
				source, this.containerEl.ownerDocument, highlightId, recordPatches, undefined, undefined,
				(id) => { createdId = id; }, color,
			),
			undefined, true, canRetryCreation,
		);
		if (!saved) {
			new Notice("A note could not be added to the highlight.");
			return;
		}
		await this.focusNativeNote(createdId);
		new Notice("Note added to the highlight and saved.");
	}

	private async copyNativeHighlightLink(element: HTMLElement, id: string, preset?: LinkTemplatePreset): Promise<void> {
		const color = HIGHLIGHT_PALETTE.find((entry) =>
			element.classList.contains(`single-file-highlight-${entry.name}`))?.name ?? DEFAULT_COLOR;
		try {
			const subpath = buildAnnotationSubpath({ type: "highlight", id, color });
			const target = this.textIndex
				? resolveSubpathRange(this.textIndex, subpath, element.ownerDocument.body)
				: null;
			if (!target) throw new Error("The highlight could not be resolved in this snapshot.");
			const copied = await this.copyAnnotationLink(subpath, target.range.toString(), color, id, preset);
			new Notice(copied ? "Highlight link copied." : "HTML++ could not access the clipboard in this window.");
		} catch (error) {
			new Notice("HTML++ could not copy the highlight link: " + String(error));
		}
	}

	private async copyNativeHighlightDestination(element: HTMLElement, id: string): Promise<void> {
		if (!id || element.ownerDocument !== this.frame?.contentDocument || !element.isConnected ||
			element.dataset.singlefileHighlightId !== id ||
			!element.classList.contains("single-file-highlight")) {
			new Notice("The selected highlight is no longer available.");
			return;
		}
		const color = HIGHLIGHT_PALETTE.find((entry) =>
			element.classList.contains(`single-file-highlight-${entry.name}`))?.name ?? DEFAULT_COLOR;
		try {
			const subpath = buildAnnotationSubpath({ type: "highlight", id, color });
			const copied = await this.copyAnnotationLink(subpath, "", color, id, "destination");
			new Notice(copied ? "Highlight destination copied." : "HTML++ could not access the clipboard in this window.");
		} catch (error) {
			new Notice("HTML++ could not copy the highlight destination: " + String(error));
		}
	}

	private clearSelection(): void {
		this.frame?.contentWindow?.getSelection()?.removeAllRanges();
		this.selectedRange = null;
		this.selectedQuote = null;
		this.clearSelectedHighlight();
		this.setHighlightMode(false);
		this.setSelectionToolbarVisible(false);
		this.updateTopToolbarState();
	}

	private createHighlightControls(): void {
		this.installToolbarNoteDrag();
		this.selectionToolbar = this.contentEl.createDiv({
			cls: "hpp-selection-toolbar hpp-highlight-picker",
			attr: {
				role: "toolbar", "aria-label": "Highlight as",
				"data-hpp-ui": "",
			},
		});
		this.setSelectionToolbarVisible(false);
		for (const color of HIGHLIGHT_SLOT_ORDER) {
			const theme = this.contentEl.ownerDocument.body.classList.contains("theme-dark")
				? "dark"
				: "light";
			const label = getHighlightSlotLabel(this.plugin.settings, color);
			createHighlightSwatch(this.selectionToolbar, color, {
				className: "hpp-highlight-picker-color",
				theme,
				text: label,
				label: `Highlight as ${label} (${HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1})`,
				title: `Highlight as ${label} (${HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1})`,
				pressed: false,
				keyShortcut: String(HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1),
				onClick: () => void this.annotationActions.highlight(color),
			});
		}
		this.updateTopToolbarState();
	}

	private installToolbarNoteDrag(): void {
		const button = this.toolbar?.note;
		if (!button) return;
		let drag: { pointerId: number; x: number; y: number; started: boolean } | null = null;
		let preview: HTMLDivElement | null = null;
		let suppressClick = false;
		const targetAt = (event: PointerEvent): HTMLElement | null => {
			const placement = this.notePlacement;
			const rect = this.frame?.getBoundingClientRect();
			if (!placement || !rect) return null;
			const x = event.clientX - rect.left;
			const y = event.clientY - rect.top;
			if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;
			return noteAnchorForPoint(placement.doc, placement.candidates,
				placement.doc.elementFromPoint(x, y), x, y);
		};
		const finish = (cancel: boolean): void => {
			const current = drag;
			drag = null;
			preview?.remove();
			preview = null;
			if (current && button.hasPointerCapture(current.pointerId)) button.releasePointerCapture(current.pointerId);
			if (cancel && current?.started && this.notePlacement && !this.notePlacement.placing) this.cancelNotePlacement();
		};
		button.addEventListener("pointerdown", (event) => {
			if (event.button !== 0 || !event.isPrimary) return;
			suppressClick = false;
			drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false };
			button.setPointerCapture(event.pointerId);
		});
		button.addEventListener("pointermove", (event) => {
			if (!drag || drag.pointerId !== event.pointerId) return;
			if (!drag.started) {
				if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 3) return;
				drag.started = true;
				suppressClick = true;
				this.startNotePlacement();
				if (!this.notePlacement) return;
				preview = this.contentEl.createDiv({ cls: "hpp-note-drag-preview", attr: { "aria-hidden": "true", "data-hpp-ui": "" } });
				setIcon(preview, "sticky-note");
			}
			if (!this.notePlacement) return;
			event.preventDefault();
			this.updateNotePlacementTarget(targetAt(event), false);
			preview?.style.setProperty("left", `${event.clientX + 12}px`);
			preview?.style.setProperty("top", `${event.clientY + 12}px`);
		});
		button.addEventListener("pointerup", (event) => {
			if (!drag || drag.pointerId !== event.pointerId) return;
			const target = drag.started ? targetAt(event) : null;
			if (target) {
				finish(false);
				void this.placeEditorNote(target);
			} else finish(true);
		});
		button.addEventListener("pointercancel", () => finish(true));
		button.addEventListener("lostpointercapture", () => finish(true));
		button.addEventListener("click", (event) => {
			if (suppressClick) {
				event.preventDefault();
				event.stopImmediatePropagation();
				suppressClick = false;
			}
		}, true);
		this.toolbarDragCleanup = () => finish(true);
	}

	private async copySelectedHighlightLink(): Promise<void> {
		const selected = this.toolbarState.selectedHighlight;
		if (selected && selected.element.ownerDocument === this.frame?.contentDocument) {
			await this.copyNativeHighlightLink(selected.element, selected.id);
			return;
		}
		new Notice("Select a saved highlight first.");
	}

	/** Link format and post-highlight automation are settings; choosing a row never copies. */
	private openCopyPresetMenu(): void {
		const settings = this.plugin.settings;
		const current = activeCopyPreset(settings);
		const menu = new Menu();
		menu.addItem((item) => item.setTitle("Link format").setIsLabel(true));
		const presets: LinkTemplatePreset[] = [
			...CHOOSER_PRESETS,
			"custom",
			...(current === "quote" ? (["quote"] as const) : []),
		];
		const sample = {
			path: "Article.html",
			basename: "Article",
			subpath: "#hl=31",
			externalUrl: null,
			text: "selected text",
			color: "pink",
			colorLabel: getHighlightSlotLabel(settings, "pink"),
			title: "Article",
			url: "",
			id: "31",
		};
		for (const preset of presets) {
			const fragment = this.contentEl.ownerDocument.createDocumentFragment();
			const title = this.contentEl.ownerDocument.createElement("div");
			title.textContent = COPY_PRESETS[preset].label;
			fragment.append(title);
			const example = this.contentEl.ownerDocument.createElement("div");
			example.className = "hpp-menu-example";
			fragment.append(example);
			if (preset === "custom") example.textContent = "Edit in settings";
			else {
				try {
					const rendered = renderCopyPayload({ ...settings, linkTemplatePreset: preset }, sample);
					example.textContent = rendered.length > 40 ? `${rendered.slice(0, 39)}…` : rendered;
				} catch (error) {
					example.textContent = `Preview error: ${String(error)}`;
				}
			}
			menu.addItem((item) => item
				.setTitle(fragment)
				.setChecked(preset === current)
				.onClick(() => void this.updateCopySetting("linkTemplatePreset", preset)));
		}
		menu.addSeparator();
		menu.addItem((item) => item.setTitle("After each new highlight").setIsLabel(true));
		const automation: Array<[CopyAutomationKey, string, IconName]> = [
			["autoCopyHighlightLink", "Copy highlight link", "clipboard-copy"],
			["autoFocusPasteTarget", "Switch to last Markdown note", "app-window"],
			["autoPasteHighlightLink", "Paste highlight link there", "clipboard-paste"],
		];
		for (const [key, title, icon] of automation) {
			menu.addItem((item) => item
				.setTitle(title)
				.setIcon(icon)
				.setChecked(settings[key] === true)
				.setDisabled(key !== "autoCopyHighlightLink" && !anySlotCopies(settings))
				.onClick(() => void this.updateCopySetting(key, settings[key] !== true)));
		}
		const anchor = [
			this.toolbar?.element.querySelector<HTMLElement>('[data-action="copyMenu"]'),
			this.toolbar?.element.querySelector<HTMLElement>(".hpp-top-overflow"),
			this.toolbar?.element,
		].find((element) => element?.getClientRects().length);
		const rect = anchor?.getBoundingClientRect();
		this.showSnapshotMenu(menu, { x: rect?.left ?? 0, y: rect?.bottom ?? 0 });
	}

	private async updateCopySetting(
		key: "linkTemplatePreset" | CopyAutomationKey, value: LinkTemplatePreset | boolean,
	): Promise<void> {
		if (key === "linkTemplatePreset") {
			if (typeof value !== "string") return;
			this.plugin.settings.linkTemplatePreset = value;
		} else if (typeof value === "boolean") this.plugin.settings[key] = value;
		this.updateTopToolbarState();
		try {
			await this.plugin.saveSettings?.();
		} catch (error) {
			new Notice("HTML++ could not save the copy setting: " + String(error));
		}
	}

	private updateTopToolbarState(): void {
		this.toolbar?.update(!!this.notePlacement);
	}

	refreshCopyControls(): void {
		this.updateTopToolbarState();
	}

	private setCleanupMode(mode: "remove" | "keep"): void {
		if (this.toolbarState.cleanupMode === mode) {
			this.stopCleanupMode(true);
			return;
		}
		if (this.notePlacement) this.clearNotePlacement(true);
		if (!this.toolbarState.cleanupMode) {
			this.cleanupPreviousHighlightMode = this.toolbarState.highlightMode;
		}
		this.toolbarState.cleanupMode = mode;
		this.setHighlightMode(false);
		this.clearSelectedHighlight();
		this.setSelectionToolbarVisible(false);
		this.applyCleanupPreview();
		const doc = this.frame?.contentDocument;
		if (doc) this.startCleanupTargeting(doc);
		this.updateTopToolbarState();
	}

	public refreshCleanupPreview(): void {
		this.applyCleanupPreview();
		const doc = this.frame?.contentDocument;
		if (doc && this.toolbarState.cleanupMode) this.startCleanupTargeting(doc);
	}

	private applyCleanupPreview(): void {
		this.clearCleanupPreview();
		const frame = this.frame;
		if (!frame?.parentElement || !this.toolbarState.cleanupMode ||
			this.plugin.settings.cleanupDesktopPreview === false) return;
		const win = ownerWindow(frame) as HtmlParserWindow | null;
		if (!win?.ResizeObserver) {
			new Notice("HTML++ could not create the desktop cleanup preview.");
			return;
		}
		const resize = (): void => {
			frame.classList.remove("hpp-cleanup-desktop-preview");
			frame.style.removeProperty("--hpp-cleanup-preview-scale");
			const width = frame.getBoundingClientRect().width;
			if (width > 0 && width < 1440) {
				frame.setCssProps({ "--hpp-cleanup-preview-scale": String(width / 1440) });
				frame.classList.add("hpp-cleanup-desktop-preview");
			}
			const cleanup = this.cleanupTargeting;
			if (cleanup?.doc === frame.contentDocument) {
				cleanup.candidates = getCleanupCandidates(cleanup.doc);
				this.updateCleanupTarget(
					cleanup.target && cleanup.candidates.includes(cleanup.target)
						? cleanup.target : null,
					false,
				);
			}
		};
		this.cleanupPreviewFrame = frame;
		this.cleanupPreviewObserver = new win.ResizeObserver(resize);
		this.cleanupPreviewObserver.observe(frame.parentElement);
		if (this.sidebar) this.cleanupPreviewObserver.observe(this.sidebar.element);
		resize();
	}

	private clearCleanupPreview(): void {
		this.cleanupPreviewObserver?.disconnect();
		this.cleanupPreviewObserver = null;
		this.cleanupPreviewFrame?.classList.remove("hpp-cleanup-desktop-preview");
		this.cleanupPreviewFrame?.style.removeProperty("--hpp-cleanup-preview-scale");
		this.cleanupPreviewFrame = null;
	}

	private startCleanupTargeting(doc: Document): void {
		this.clearCleanupTargeting();
		if (!doc.body || !doc.head || !this.toolbarState.cleanupMode) return;
		const candidates = getCleanupCandidates(doc);
		if (!candidates.length) {
			new Notice("No visible content element can be cleaned safely.");
			this.stopCleanupMode(true);
			return;
		}
		const mode = this.toolbarState.cleanupMode;
		const outlineColor = mode === "remove" ? "#b42318" : "#218739";
		const style = doc.createElement("style");
		style.dataset.hppCleanupTargeting = "";
		style.textContent = [
			"html.hpp-cleanup-active, html.hpp-cleanup-active * { cursor: crosshair !important; }",
			`html.hpp-cleanup-active .hpp-cleanup-target-active, html.hpp-cleanup-active .hpp-cleanup-target-selected { outline: calc(2px / var(--hpp-cleanup-display-scale, 1)) solid ${outlineColor} !important; outline-offset: calc(-2px / var(--hpp-cleanup-display-scale, 1)) !important; }`,
			"html.hpp-cleanup-region-active .hpp-cleanup-target-active:not(.hpp-cleanup-target-selected) { outline: none !important; }",
			`[data-hpp-cleanup-region] { all: initial !important; position: absolute !important; pointer-events: none !important; z-index: 2147483647 !important; box-sizing: border-box !important; border: calc(2px / var(--hpp-cleanup-display-scale, 1)) solid ${outlineColor} !important; }`,
			"[data-hpp-cleanup-region][hidden] { display: none !important; }",
		].join("\n");
		doc.head.append(style);
		const regionOutline = doc.createElement("div");
		regionOutline.dataset.hppCleanupRegion = "";
		regionOutline.dataset.hppUi = "";
		regionOutline.setAttribute("aria-hidden", "true");
		regionOutline.hidden = true;
		doc.documentElement.append(regionOutline);
		doc.documentElement.classList.add("hpp-cleanup-active");
		this.cleanupTargeting = { doc, candidates, target: null, region: [], regionOutline, selectedTargets: [], style };
		this.notePlacementStatus && (this.notePlacementStatus.textContent = mode === "remove"
			? "Remove element: move over a target; Ctrl+click to add targets, Enter to remove the current or selected targets, or Escape to cancel."
			: "Keep only this content: move over an element; press Tab for its parent, Shift+Tab for a child, Enter to choose, or Escape to cancel.");
		this.updateCleanupTarget(null, false);
	}

	private updateCleanupSelectionStatus(): void {
		const cleanup = this.cleanupTargeting;
		if (!cleanup || !this.notePlacementStatus) return;
		this.notePlacementStatus.textContent = cleanup.selectedTargets.length
			? `${cleanup.selectedTargets.length} targets selected. Press Enter to remove them, Ctrl+click to adjust, or Escape to cancel.`
			: "Remove element: move over a target; Ctrl+click to add targets, Enter to remove the current or selected targets, or Escape to cancel.";
	}

	private toggleCleanupSelection(target: HTMLElement): void {
		const cleanup = this.cleanupTargeting;
		if (!cleanup) return;
		const selectedIndex = cleanup.selectedTargets.indexOf(target);
		if (selectedIndex >= 0) {
			cleanup.selectedTargets.splice(selectedIndex, 1);
			target.classList.remove("hpp-cleanup-target-selected");
		} else if (cleanup.selectedTargets.some((selected) => selected.contains(target) || target.contains(selected))) {
			if (this.notePlacementStatus) {
				this.notePlacementStatus.textContent = "Choose either a parent or its child, not both.";
			}
			return;
		} else {
			cleanup.selectedTargets.push(target);
			target.classList.add("hpp-cleanup-target-selected");
		}
		this.updateCleanupSelectionStatus();
	}

	private updateCleanupTarget(target: HTMLElement | null, announce: boolean, expandRegion = true): void {
		const cleanup = this.cleanupTargeting;
		if (!cleanup) return;
		if (target && !cleanup.candidates.includes(target)) target = null;
		cleanup.region.forEach((element) => element.classList.remove("hpp-cleanup-target-active"));
		cleanup.target = target;
		cleanup.region = target
			? expandRegion
				? cleanupRegionForElement(cleanup.candidates, target, this.toolbarState.cleanupMode ?? "remove") : [target]
			: [];
		cleanup.regionOutline.hidden = cleanup.region.length < 2;
		cleanup.doc.documentElement.classList.toggle("hpp-cleanup-region-active", cleanup.region.length > 1);
		if (!target) return;
		cleanup.region.forEach((element) => element.classList.add("hpp-cleanup-target-active"));
		const mode = this.toolbarState.cleanupMode;
		const label = mode === "remove" ? "Remove" : "Keep";
		const win = cleanup.doc.defaultView;
		if (win) {
			const scale = this.frame?.getBoundingClientRect().width
				? this.frame.getBoundingClientRect().width / win.innerWidth : 1;
			cleanup.doc.documentElement.style.setProperty("--hpp-cleanup-display-scale", String(scale));
			if (cleanup.region.length > 1) {
				const boxes = cleanup.region.map((element) => element.getBoundingClientRect());
				const left = Math.min(...boxes.map((box) => box.left));
				const top = Math.min(...boxes.map((box) => box.top));
				for (const [property, value] of Object.entries({
					left: left + win.scrollX, top: top + win.scrollY,
					width: Math.max(...boxes.map((box) => box.right)) - left,
					height: Math.max(...boxes.map((box) => box.bottom)) - top,
				})) cleanup.regionOutline.style.setProperty(property, `${value}px`, "important");
			}
		}
		if (announce && this.notePlacementStatus) {
			if (cleanup.selectedTargets.length) this.updateCleanupSelectionStatus();
			else this.notePlacementStatus.textContent =
				mode === "keep" && cleanup.region[0] !== target
					? `Keep the ${cleanup.region.length > 1 ? `${cleanup.region.length}-row ` : ""}center column and remove the side columns. Press Down to refine, Enter to choose, or Escape to cancel.`
					: cleanup.region.length > 1
					? `Remove ${cleanup.region.length} aligned side-column regions. Press Down to refine, Enter to remove, or Escape to cancel.`
					: `${label} <${target.localName}>${target.id ? ` #${target.id}` : ""}. Press Enter to choose or Escape to cancel.`;
		}
	}

	private clearCleanupTargeting(): void {
		const cleanup = this.cleanupTargeting;
		if (!cleanup) return;
		cleanup.region.forEach((element) => element.classList.remove("hpp-cleanup-target-active"));
		cleanup.selectedTargets.forEach((target) => target.classList.remove("hpp-cleanup-target-selected"));
		cleanup.doc.documentElement.classList.remove("hpp-cleanup-active");
		cleanup.doc.documentElement.classList.remove("hpp-cleanup-region-active");
		cleanup.doc.documentElement.style.removeProperty("--hpp-cleanup-display-scale");
		cleanup.style.remove();
		cleanup.regionOutline.remove();
		this.cleanupTargeting = null;
	}

	private stopCleanupMode(restoreHighlightMode: boolean): void {
		this.clearCleanupTargeting();
		if (!this.toolbarState.cleanupMode) return;
		this.toolbarState.cleanupMode = null;
		this.clearCleanupPreview();
		const previousHighlightMode = this.cleanupPreviousHighlightMode;
		this.cleanupPreviousHighlightMode = false;
		if (this.notePlacementStatus) this.notePlacementStatus.textContent = "";
		this.setHighlightMode(restoreHighlightMode && previousHighlightMode);
	}

	private handleCleanupKeydown(event: KeyboardEvent, doc: Document): boolean {
		const cleanup = this.cleanupTargeting;
		if (!cleanup || cleanup.doc !== doc || event.isComposing) return false;
		if (event.key === "Escape") {
			event.preventDefault();
			this.stopCleanupMode(true);
			new Notice("Cleanup canceled; the snapshot was not changed.");
			return true;
		}
		if (event.key === "Tab" || event.key === "ArrowUp" || event.key === "ArrowDown") {
			event.preventDefault();
			const direction = event.key === "ArrowDown" || (event.key === "Tab" && event.shiftKey) ? 1 : -1;
			const grouped = cleanup.target && (cleanup.region.length > 1 || cleanup.region[0] !== cleanup.target);
			const target = grouped && direction > 0
				? cleanup.target
				: relatedCleanupElement(cleanup.candidates, cleanup.target, direction);
			target?.scrollIntoView({ block: "nearest", inline: "nearest" });
			this.updateCleanupTarget(target, true, false);
			return true;
		}
		if ((event.key === "Enter" || event.key === " ") && cleanup.selectedTargets.length) {
			event.preventDefault();
			void this.applyCleanupTargets([...cleanup.selectedTargets]);
			return true;
		}
		if ((event.key === "Enter" || event.key === " ") && cleanup.target) {
			event.preventDefault();
			void this.applyCleanupTargets([...cleanup.region]);
			return true;
		}
		return false;
	}

	private cleanupBacklinks(targets: HTMLElement[], mode: "remove" | "keep"): string[] {
		const body = targets[0]?.ownerDocument.body;
		if (!body) throw new Error("The snapshot body is unavailable.");
		const nodes: Node[] = mode === "remove" ? targets : cleanupNodesRemovedByKeep(body, targets);
		return Array.from(new Set(this.hoverHighlights
			.filter(({ range }) => nodes.some((node) => range.intersectsNode(node)))
			.map(({ sourcePath }) => sourcePath)));
	}

	private async applyCleanupTargets(targets: HTMLElement[]): Promise<void> {
		const mode = this.toolbarState.cleanupMode;
		const file = this.file;
		const generation = this.loadGeneration;
		if (!mode || !file || !targets.length) return;
		let plan: ElementCleanupPlan;
		let affectedBacklinks: string[];
		try {
			plan = mode === "remove" && targets.length > 1
				? planRemoveElements(this.sourceHtml, targets)
				: mode === "remove"
					? planRemoveElement(this.sourceHtml, targets[0])
					: planKeepOnlyElements(this.sourceHtml, targets);
			affectedBacklinks = this.cleanupBacklinks(targets, mode);
		} catch (error) {
			new Notice(`HTML++ could not prepare this cleanup: ${String(error)}`);
			return;
		}
		const blockedReason = plan.affectedAnnotations.length
			? "This edit affects saved annotations that HTML++ cannot safely reconcile yet, so it will not be applied."
			: undefined;
		if (mode === "keep" || blockedReason) {
			const confirmed = await confirmElementCleanup(this.app, {
				mode,
				plan,
				affectedBacklinks,
				blockedReason,
			});
			if (!confirmed || blockedReason) return;
		}
		await this.commitCleanup(mode, targets, plan, file, generation);
	}

	private async commitCleanup(
		mode: "remove" | "keep",
		targets: HTMLElement[],
		preview: ElementCleanupPlan,
		file: TFile,
		generation: number,
	): Promise<void> {
		const saved = await this.saveNativeEditor((source, recordPatches) => {
			if (generation !== this.loadGeneration || this.file !== file ||
				targets.some((target) => this.frame?.contentDocument !== target.ownerDocument || !target.isConnected)) {
				throw new Error("The snapshot changed after cleanup preview; no edit was made.");
			}
			const current = mode === "remove" && targets.length > 1
				? planRemoveElements(source, targets)
				: mode === "remove"
					? planRemoveElement(source, targets[0])
					: planKeepOnlyElements(source, targets);
			if (!sameBytePatches(preview.patches, current.patches)) {
				throw new Error("The cleanup target changed after preview; no edit was made.");
			}
			recordPatches?.(current.patches);
			return current.after;
		}, undefined, true, undefined, false, undefined, true);
		if (!saved) return;
		if (mode === "keep") this.stopCleanupMode(true);
		new Notice(mode === "keep"
			? "Kept the selected content; cleanup can be undone."
			: `Removed ${targets.length > 1 ? `${targets.length} selected elements` : "the selected element"}; cleanup can be undone.`);
	}

	private async editSnapshotInfobar(): Promise<void> {
		if (this.toolbarState.cleanupMode) this.stopCleanupMode(true);
		const file = this.file;
		const generation = this.loadGeneration;
		const doc = this.frame?.contentDocument;
		const Parser = doc?.defaultView?.DOMParser;
		if (!file || !doc || !Parser) {
			new Notice("HTML++ could not access the snapshot infobar.");
			return;
		}
		let initial: string | null;
		try {
			initial = readInfobarContentFromDocument(doc);
		} catch (error) {
			new Notice("HTML++ could not read the SingleFile infobar: " + String(error));
			return;
		}
		if (initial === null) {
			new Notice("This snapshot has no recognized editable SingleFile infobar.");
			return;
		}
		const value = await editInfobarMessage(this.app, initial);
		if (value === null) return;
		if (generation !== this.loadGeneration || this.file !== file || this.frame?.contentDocument !== doc) {
			new Notice("The snapshot changed before the infobar edit could be saved.");
			return;
		}
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => patchInfobarContent(source, value, Parser, recordPatches),
		);
		if (saved) new Notice("SingleFile infobar updated; this edit can be undone.");
	}

	public refreshHighlightSlotLabels(): void {
		const buttons = this.contentEl.querySelectorAll<HTMLButtonElement>("[data-highlight-color]");
		for (const button of Array.from(buttons)) {
			const color = button.dataset.highlightColor;
			if (!isColorName(color)) continue;
			const label = getHighlightSlotLabel(this.plugin.settings, color);
			const index = HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1;
			if (button.classList.contains("hpp-highlight-slot")) {
				button.setAttribute("aria-label", `Highlight as ${label} (${index})`);
				button.title = `Highlight as ${label} (${index})`;
			} else if (button.classList.contains("hpp-highlight-picker-color")) {
				button.textContent = label;
				button.setAttribute("aria-label", `Highlight as ${label} (${index})`);
				button.title = `Highlight as ${label} (${index})`;
			} else if (button.classList.contains("hpp-annotation-color")) {
				button.querySelector(".hpp-category-label")?.replaceChildren(label);
				const current = button.classList.contains("hpp-category-current");
				button.setAttribute("aria-label", current ? `${label} category` : `Change to ${label} (${index})`);
				button.title = current ? label : `Change to ${label} (${index})`;
			}
		}
		this.updateTopToolbarState();
		const selected = this.toolbarState.selectedHighlight;
		if (selected) this.openHighlightActions(selected.element, selected.id);
	}

	private setHighlightMode(enabled: boolean): void {
		this.toolbarState.highlightMode = enabled;
		if (enabled) this.setSelectionToolbarVisible(false);
		this.frame?.contentDocument?.documentElement.classList.toggle("hpp-highlight-mode-active", enabled);
		this.updateTopToolbarState();
	}

	private setSelectionToolbarVisible(visible: boolean): void {
		if (!this.selectionToolbar) {
			this.selectionToolbarOpen = false;
			return;
		}
		if (visible) this.selectionToolbar.show();
		else this.selectionToolbar.hide();
		this.selectionToolbarOpen = visible;
	}

	private setAnnotationsVisible(visible: boolean): void {
		this.toolbarState.annotationsVisible = visible;
		const doc = this.frame?.contentDocument;
		doc?.documentElement.classList.toggle("hpp-annotations-hidden", !visible);
		if (!visible) {
			this.clearSelectedHighlight();
			this.setSelectionToolbarVisible(false);
		}
		this.updateNoteMargin();
		this.updateTopToolbarState();
		this.refreshBacklinks();
	}

	private setSnapshotZoom(percent: number, anchor?: SnapshotZoomAnchor): void {
		const win = this.frame?.contentWindow;
		const previous = this.toolbarState.zoomPercent;
		const point = win && anchor ? { x: win.scrollX + anchor.x, y: win.scrollY + anchor.y } : null;
		this.toolbarState.zoomPercent = Math.min(MAX_SNAPSHOT_ZOOM, Math.max(MIN_SNAPSHOT_ZOOM, Math.round(percent)));
		this.applySnapshotZoom();
		if (win && anchor && point) {
			const ratio = this.toolbarState.zoomPercent / previous;
			win.scrollTo({ left: point.x * ratio - anchor.x, top: point.y * ratio - anchor.y, behavior: "instant" });
		}
		this.updateNoteMargin();
	}

	private fitSnapshotWidth(): void {
		const doc = this.frame?.contentDocument;
		if (!doc?.body) {
			new Notice("HTML++ could not fit the snapshot width.");
			return;
		}
		this.applySnapshotZoom(doc, 100);
		const available = doc.documentElement.clientWidth;
		const content = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth);
		if (!available || !content) {
			new Notice("HTML++ could not measure the snapshot width.");
			return;
		}
		this.setSnapshotZoom(Math.floor(available / content * 100));
	}

	private readonly snapshotLayoutWidths = new WeakMap<Document, { viewport: number; width: number }>();

	private applySnapshotZoom(doc = this.frame?.contentDocument, percent = this.toolbarState.zoomPercent): void {
		const root = doc?.documentElement;
		if (root) {
			let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-zoom-styles]");
			if (!style) {
				style = doc.createElement("style");
				style.dataset.hppZoomStyles = "true";
				style.dataset.hppUi = "true";
				doc.head?.append(style);
			}
			const viewport = doc.defaultView!.innerWidth;
			const layout = this.snapshotLayoutWidths.get(doc) ?? { viewport, width: root.clientWidth };
			layout.width += viewport - layout.viewport;
			layout.viewport = viewport;
			this.snapshotLayoutWidths.set(doc, layout);
			style.textContent = `html[data-hpp-zoom] { zoom: ${percent}% !important; width: ${layout.width}px !important; }`;
			root.dataset.hppZoom = String(percent);
			this.reflowNativeNotes?.();
			if (this.toolbarState.selectedHighlight?.element.ownerDocument === doc) this.drawSelectedHighlightRegion();
		}
		this.updateTopToolbarState();
	}

	private handleHighlightShortcut(event: KeyboardEvent): boolean {
		if (event.isComposing) return false;
		const key = event.key.toLowerCase();
		const editable = isEditableEvent(event);
		if (event.altKey && key === "f10" && !editable) {
			event.preventDefault();
			this.focusToolbar();
			return true;
		}
		if ((key === "contextmenu" || (key === "f10" && event.shiftKey)) && !editable) {
			const target = event.target as Element | null;
			const highlight = target?.closest<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]");
			const pin = target?.closest<HTMLButtonElement>(".hpp-note-pin");
			const selection = this.frame?.contentWindow?.getSelection();
			if (highlight || pin || (selection && !selection.isCollapsed)) {
				event.preventDefault();
				const menuTarget = highlight ?? pin;
				if (menuTarget) this.dispatchContextMenu(menuTarget);
				else if (selection?.rangeCount) {
					const rect = selection.getRangeAt(0).getBoundingClientRect();
					const frameRect = this.frame?.getBoundingClientRect();
					const doc = this.frame?.contentDocument;
					const win = this.frame?.contentWindow;
					if (doc && win && frameRect) {
						this.updateSelectionToolbar(doc, win, false);
						this.openSelectionContextMenuAt(doc, frameRect.left + rect.left, frameRect.top + rect.bottom);
					}
				}
				return true;
			}
		}
		if (key === "escape" && (this.toolbarState.selectedHighlight || this.selectionToolbarOpen)) {
			event.preventDefault();
			event.stopPropagation();
			this.dismissAnnotationPopups();
			this.frame?.focus();
			return true;
		}
		if (editable) return false;
		if (key === "escape") {
			if (this.toolbarState.highlightMode) {
				event.preventDefault();
				this.annotationActions.pointer();
				return true;
			}
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return false;
		if (!event.shiftKey && (key === "delete" || key === "backspace")) {
			const doc = this.frame?.contentDocument;
			const selection = doc?.defaultView?.getSelection();
			const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
			const target = event.target as Node | null;
			if (doc && target?.ownerDocument === doc && range &&
				doc.body.contains(range.startContainer) && doc.body.contains(range.endContainer)) {
				event.preventDefault();
				event.stopPropagation();
				if (!event.repeat) {
					const { highlights, notes } = this.selectedAnnotations(doc, range);
					if (highlights.length || notes.length) this.confirmDeleteSelectedAnnotations(doc, highlights, notes);
					else new Notice("No annotations found in the selected text.");
				}
				return true;
			}
		}
		if (key === "x" && event.shiftKey) {
			event.preventDefault();
			this.annotationActions.keepContent();
			return true;
		}
		if (key === "x" && !event.shiftKey) {
			event.preventDefault();
			this.annotationActions.removeElement();
			return true;
		}
		if (event.shiftKey && key !== "+" && key !== "=" && key !== "c") return false;
		if (key === "v") {
			event.preventDefault();
			this.annotationActions.pointer();
			return true;
		}
		if (key === "h") {
			event.preventDefault();
			this.annotationActions.highlighter();
			return true;
		}
		const selected = this.toolbarState.selectedHighlight;
		if ((key === "delete" || key === "backspace") && selected) {
			event.preventDefault();
			this.annotationActions.deleteHighlight(selected);
			return true;
		}
		const selection = this.frame?.contentWindow?.getSelection();
		if (key === "c" && event.shiftKey && selected && (!selection || selection.isCollapsed)) {
			event.preventDefault();
			this.annotationActions.copyDestination(selected);
			return true;
		}
		if (key === "c" && !event.shiftKey && selected && (!selection || selection.isCollapsed)) {
			event.preventDefault();
			this.annotationActions.copyPreset(selected);
			return true;
		}
		if (key === "0") {
			event.preventDefault();
			this.annotationActions.fit();
			return true;
		}
		if (key === "-") {
			event.preventDefault();
			this.annotationActions.zoomOut();
			return true;
		}
		if (key === "=" || key === "+") {
			event.preventDefault();
			this.annotationActions.zoomIn();
			return true;
		}
		if (key === "l") {
			event.preventDefault();
			this.annotationActions.copyMenu();
			return true;
		}
		if (key === "a") {
			event.preventDefault();
			this.annotationActions.visibility();
			return true;
		}
		if (key === "b") {
			event.preventDefault();
			this.annotationActions.sidebar();
			return true;
		}
		if (key === "]" || key === "[") {
			event.preventDefault();
			this.navigateAnnotation(key === "]" ? "next" : "previous", true);
			return true;
		}
		const color = /^\d$/.test(key) ? HIGHLIGHT_SLOT_ORDER[Number(key) - 1] : undefined;
		if (!color) return false;
		event.preventDefault();
		if (selected) this.annotationActions.recolor(selected, color);
		else if (selection && !selection.isCollapsed) {
			const doc = this.frame?.contentDocument;
			const win = this.frame?.contentWindow;
			if (doc && win) this.updateSelectionToolbar(doc, win, false);
			void this.annotationActions.highlight(color);
		}
		else this.annotationActions.armColor(color);
		return true;
	}

	private dispatchContextMenu(target: HTMLElement): void {
		const win = target.ownerDocument.defaultView;
		if (!win) return;
		const rect = target.getBoundingClientRect();
		target.dispatchEvent(new win.MouseEvent("contextmenu", {
			bubbles: true,
			cancelable: true,
			composed: true,
			clientX: rect.left,
			clientY: rect.bottom,
		}));
	}

	private positionSelectionToolbar(range: Range): void {
		const toolbar = this.selectionToolbar;
		const frame = this.frame;
		if (!toolbar || !frame || typeof range.getBoundingClientRect !== "function") return;

		const rangeRect = range.getBoundingClientRect();
		const frameRect = frame.getBoundingClientRect();
		const contentRect = this.contentEl.getBoundingClientRect();
		const left = frameRect.left + rangeRect.left - contentRect.left;
		const frameTop = frameRect.top - contentRect.top;
		let top = frameTop + rangeRect.top - toolbar.offsetHeight - 8;
		if (top < frameTop) top = frameTop + rangeRect.bottom + 8;
		toolbar.style.left = `${Math.min(Math.max(0, left), Math.max(0, contentRect.width - toolbar.offsetWidth))}px`;
		toolbar.style.top = `${clamp(top, frameTop, Math.max(frameTop, contentRect.height - toolbar.offsetHeight))}px`;
	}

	private async addEditorNote(): Promise<void> {
		const doc = this.frame?.contentDocument;
		if (!doc) {
			new Notice("HTML++ could not access the snapshot for note placement.");
			return;
		}
		this.startNotePlacement(doc);
	}

	private activateNoteTool(): void {
		if (this.notePlacement) {
			this.cancelNotePlacement();
			return;
		}
		const doc = this.frame?.contentDocument;
		const win = this.frame?.contentWindow;
		if (!doc || !win) {
			new Notice("HTML++ could not access the snapshot for note placement.");
			return;
		}
		const selected = this.toolbarState.selectedHighlight;
		if (selected?.element.ownerDocument === doc) {
			this.annotationActions.attachedNote(selected);
			return;
		}
		const selection = win.getSelection();
		if (selection && !selection.isCollapsed) this.updateSelectionToolbar(doc, win, false);
		if (this.selectedRange) {
			const target = noteAnchorForRange(this.selectedRange, getNoteAnchorCandidates(doc));
			if (!target) {
				new Notice("Select text within one visible paragraph or text block to anchor a note.");
				return;
			}
			void this.placeEditorNote(target);
			return;
		}
		void this.addEditorNote();
	}

	private startNotePlacement(doc = this.frame?.contentDocument ?? undefined, movingNoteId?: string): void {
		if (!doc?.body) {
			new Notice("HTML++ could not access the snapshot for note placement.");
			return;
		}
		if (this.notePlacement) {
			this.cancelNotePlacement();
			return;
		}
		const candidates = getNoteAnchorCandidates(doc);
		if (!candidates.length) {
			new Notice("No visible paragraph, text block or image can anchor a note.");
			return;
		}
		const style = doc.createElement("style");
		style.dataset.hppNotePlacement = "true";
		const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const movingColor = movingNoteId
			? this.nativeNoteById(movingNoteId)?.shadowRoot?.querySelector<HTMLElement>(".note")?.dataset.color?.replace(/^note-/, "")
			: undefined;
		const noteColor = isColorName(movingColor) ? movingColor : this.toolbarState.activeHighlightColor;
		// Match SingleFile's own drag target: a 30% wash of the note's color, with a darker edge of the same hue.
		const fill = getHighlightColor(noteColor, theme);
		const edge = `color-mix(in srgb, ${fill} 65%, ${theme === "dark" ? "#fff" : "#000"})`;
		const baseStyle = [
			"html.hpp-note-placement-active, html.hpp-note-placement-active * { cursor: not-allowed !important; }",
			`.hpp-note-anchor-candidate { outline: 1px dashed color-mix(in srgb, ${edge} 55%, transparent) !important; outline-offset: 2px !important; background-color: color-mix(in srgb, ${fill} 8%, transparent) !important; }`,
			"html.hpp-note-placement-active .hpp-note-anchor-candidate { cursor: pointer !important; }",
			`html.hpp-note-placement-active .hpp-note-anchor-active { cursor: copy !important; outline: 2px solid ${edge} !important; outline-offset: 2px !important; background-color: color-mix(in srgb, ${fill} 30%, transparent) !important; }`,
			`[data-hpp-note-target-label] { display: none !important; position: fixed !important; z-index: 2147483647 !important; pointer-events: none !important; padding: 3px 7px !important; border-radius: 4px !important; background: ${fill} !important; color: ${getHighlightTextColor(noteColor, theme)} !important; border: 1px solid ${edge} !important; font: 12px sans-serif !important; white-space: nowrap !important; left: 0 !important; top: 0 !important; }`,
			"[data-hpp-note-target-label].hpp-note-target-label-visible { display: block !important; }",
		].join("\n");
		style.textContent = baseStyle;
		doc.head?.append(style);
		doc.documentElement.classList.add("hpp-note-placement-active");
		for (const candidate of candidates) candidate.classList.add("hpp-note-anchor-candidate");
		const label = doc.createElement("div");
		label.dataset.hppNoteTargetLabel = "true";
		label.dataset.hppNotePlacement = "true";
		label.textContent = movingNoteId ? "Move note here" : "Attach note here";
		label.setAttribute("aria-hidden", "true");
		doc.documentElement.append(label);
		this.notePlacement = {
			doc,
			candidates,
			target: null,
			previousHighlightMode: this.toolbarState.highlightMode,
			style,
			baseStyle,
			label,
			placing: false,
			movingNoteId: movingNoteId ?? null,
		};
		this.setHighlightMode(false);
		this.notePlacementStatus && (this.notePlacementStatus.textContent =
			"Choose a marked paragraph, text block or image. Use the arrow keys to select one; press Enter to place a note or Escape to cancel.");
		const selection = doc.defaultView?.getSelection();
		const selectedTarget = selection?.rangeCount
			? noteAnchorForRange(selection.getRangeAt(0), candidates)
			: null;
		const currentAnchor = movingNoteId ? candidates.find((element) =>
			splitNativeNoteRefs(element.getAttribute("data-single-file-note-refs") ?? "").includes(movingNoteId)) : null;
		this.updateNotePlacementTarget(currentAnchor ?? selectedTarget ?? firstVisibleNoteAnchor(doc, candidates), true);
	}

	private updateNotePlacementTarget(target: HTMLElement | null, announce: boolean): void {
		const placement = this.notePlacement;
		if (!placement) return;
		if (target && !placement.candidates.includes(target)) target = null;
		if (placement.target !== target) placement.target?.classList.remove("hpp-note-anchor-active");
		placement.target = target;
		if (!target) {
			placement.label.classList.remove("hpp-note-target-label-visible");
			return;
		}
		target.classList.add("hpp-note-anchor-active");
		const rect = target.getBoundingClientRect();
		placement.label.classList.add("hpp-note-target-label-visible");
		const left = Math.max(0, Math.min(Math.round(rect.left), placement.doc.defaultView!.innerWidth - 150));
		const top = Math.max(0, Math.round(rect.top - 28));
		const css = `${placement.baseStyle}\n[data-hpp-note-target-label].hpp-note-target-label-visible { left: ${left}px !important; top: ${top}px !important; }`;
		if (placement.style.textContent !== css) placement.style.textContent = css;
		if (announce && this.notePlacementStatus) {
			const index = placement.candidates.indexOf(target);
			this.notePlacementStatus.textContent =
				`Anchor ${index + 1} of ${placement.candidates.length}. Press Enter to place a note or Escape to cancel.`;
		}
	}

	private clearNotePlacement(restoreTool: boolean): void {
		const placement = this.notePlacement;
		if (!placement) return;
		for (const candidate of placement.candidates) {
			candidate.classList.remove("hpp-note-anchor-candidate", "hpp-note-anchor-active");
		}
		placement.doc.documentElement.classList.remove("hpp-note-placement-active");
		placement.label.remove();
		placement.style.remove();
		this.notePlacement = null;
		this.toolbarDragCleanup?.();
		if (this.notePlacementStatus) this.notePlacementStatus.textContent = "";
		if (restoreTool) this.setHighlightMode(placement.previousHighlightMode);
		else this.updateTopToolbarState();
	}

	private cancelNotePlacement(): void {
		if (!this.notePlacement) return;
		this.clearNotePlacement(true);
		new Notice("Note placement canceled; the snapshot was not changed.");
	}

	private handleNotePlacementKeydown(event: KeyboardEvent, doc: Document): boolean {
		if (event.isComposing || isEditableEvent(event)) return false;
		const key = event.key.toLowerCase();
		const placement = this.notePlacement;
		if (placement?.doc === doc) {
			if (key === "n") {
				event.preventDefault();
				return true;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				this.cancelNotePlacement();
				return true;
			}
			const arrow = ({ ArrowDown: "below", ArrowUp: "above", ArrowLeft: "left", ArrowRight: "right" } as const)[
				event.key as "ArrowDown" | "ArrowUp" | "ArrowLeft" | "ArrowRight"];
			if (arrow) {
				event.preventDefault();
				this.updateNotePlacementTarget(
					event.altKey && (arrow === "below" || arrow === "above")
						? relatedNoteAnchor(placement.candidates, placement.target, arrow === "below" ? 1 : -1)
						: spatialNoteAnchor(placement.candidates, placement.target, arrow),
					true,
				);
				placement.target?.scrollIntoView({ block: "nearest", inline: "nearest" });
				this.updateNotePlacementTarget(placement.target, false);
				return true;
			}
			if (event.key === "Enter" && placement.target) {
				event.preventDefault();
				void this.placeEditorNote(placement.target);
				return true;
			}
		}
		if (key !== "n" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
		event.preventDefault();
		this.annotationActions.note();
		return true;
	}

	private async placeEditorNote(anchor: HTMLElement): Promise<void> {
		const placement = this.notePlacement;
		if (placement?.placing) return;
		const doc = anchor.ownerDocument;
		if (!doc.defaultView || this.frame?.contentDocument !== doc || !anchor.isConnected ||
			(placement && (placement.doc !== doc || !placement.candidates.includes(anchor)))) {
			new Notice("The selected note anchor is no longer valid.");
			return;
		}
		if (placement) placement.placing = true;
		if (placement?.movingNoteId) {
			const id = placement.movingNoteId;
			const saved = await this.saveNativeEditor(
				(source, recordPatches) => patchMoveNoteAnchor(source, doc, id, anchor, recordPatches),
			);
			if (!saved) {
				placement.placing = false;
				return;
			}
			this.clearNotePlacement(true);
			await this.focusNativeNote(id);
			new Notice("Note attached to the selected element and saved.");
			return;
		}
		if (this.notePlacementStatus) this.notePlacementStatus.textContent = "Saving note at the selected element.";
		const position = nativeNoteInitialPosition(anchor);
		let createdId = "";
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => patchNewNote(
				source, doc, undefined, recordPatches, position, anchor,
				(id) => { createdId = id; }, this.toolbarState.activeHighlightColor,
			),
			undefined, true, canRetryCreation,
		);
		if (!saved) {
			if (placement) placement.placing = false;
			return;
		}
		if (placement) this.clearNotePlacement(true);
		await this.focusNativeNote(createdId);
		new Notice("Note added to the selected element and saved.");
	}

	private async copySnapshotImage(image: HTMLImageElement): Promise<void> {
		try {
			const win = this.contentEl.ownerDocument.defaultView;
			if (!win?.ClipboardItem) throw new Error("Image clipboard access is unavailable in this window.");
			await image.decode();
			if (!image.naturalWidth || !image.naturalHeight) throw new Error("The snapshot image has no decoded pixels.");
			const canvas = this.contentEl.ownerDocument.createElement("canvas");
			canvas.width = image.naturalWidth;
			canvas.height = image.naturalHeight;
			const context = canvas.getContext("2d");
			if (!context) throw new Error("The snapshot image could not be rendered.");
			context.drawImage(image, 0, 0);
			const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => {
				if (result) resolve(result);
				else reject(new Error("The snapshot image could not be encoded."));
			}, "image/png"));
			if (!await writeClipboardItemsIn(win, [new win.ClipboardItem({ "image/png": blob })])) {
				throw new Error("Image clipboard access is unavailable in this window.");
			}
			new Notice("Image copied.");
		} catch (error) {
			new Notice("HTML++ could not copy the image: " + String(error));
		}
	}

	private async focusNativeNote(id: string): Promise<void> {
		if (!id) return;
		try {
			await this.waitForFrameReady();
			const host = this.nativeNoteById(id);
			const textarea = host?.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
			if (!textarea) {
				new Notice("The note was saved, but its editor could not be focused.");
				return;
			}
			if (host?.shadowRoot?.querySelector(".note-collapsed")) this.setNativeNoteCollapsed(host, false);
			else textarea.focus();
		} catch (error) {
			new Notice("The note was saved, but HTML++ could not focus its editor: " + String(error));
		}
	}

	private async updateNativeNote(
		id: string,
		text: string,
		textarea: HTMLTextAreaElement,
		automatic = false,
	): Promise<boolean> {
		const saved = await this.saveNativeEditor(
			(source, recordPatches) => patchNoteText(source, id, text, recordPatches),
			{ textarea, value: text },
			true,
			(original, current) => !this.hasUnsavedNotes({ textarea, value: text }) &&
				canRetryNoteText(original, current, id),
			automatic,
		);
		if (!automatic || !saved) new Notice(saved ? "Note text saved." : "The note text could not be saved.");
		return saved;
	}

	private runNativeFind(query: string, backwards: boolean, restart = false): void {
		const status = this.nativeFindBar?.status;
		if (!status) return;
		if (!this.frameReady || !this.frame?.contentDocument) {
			status.textContent = query.trim() ? "Snapshot is still loading." : "";
			return;
		}

		this.snapshotFind ??= new SnapshotFind(this.frame.contentDocument);
		status.textContent = this.snapshotFind.search(query, backwards, restart);
	}

	private clearLinkedHighlightMarkers(): void {
		this.linkedHighlightMarkers?.clear();
		this.linkedHighlightMarkers = null;
	}

	private renderSource(source: string, file: TFile): void {
		const frame = this.frame;
		const frameWindow = frame?.contentWindow;
		// Annotation writes re-render the same snapshot; keep the reader where they were.
		this.pendingScrollRestore = this.pendingFrame && this.pendingFramePath === file.path
			? this.pendingScrollRestore
			: this.frameReady && this.renderedPath === file.path && frameWindow
				? { x: frameWindow.scrollX, y: frameWindow.scrollY }
				: null;
		this.pendingFrame?.remove();
		this.pendingFrame = null;
		this.renderedPath = null;
		this.frameReady = false;
		this.searchableContentRequested = false;
		frame?.removeAttribute("data-commons-searchable");
		const parentWindow = frame ? ownerWindow(frame) as HtmlParserWindow | null : null;
		const Parser = parentWindow?.DOMParser;
		if (!frame || !Parser) {
			new Notice("HTML++ could not create the snapshot viewer.");
			return;
		}
		const html = createSandboxedDocumentHtml(source, file.path, Parser, (vaultPath) => {
			const abstractFile = this.app.vault.getAbstractFileByPath(vaultPath);
			return abstractFile instanceof TFile ? this.app.vault.getResourcePath(abstractFile) : null;
		}, this.noteShadowCss() ?? undefined);
		if (html === null) {
			new Notice("Self-extracting SingleFile archives are read-only and are not supported by this viewer yet.");
			frame.srcdoc = "";
			return;
		}
		this.searchableContentRequested = true;
		if (this.pendingScrollRestore && frame.parentElement) {
			const pending = this.createSnapshotFrame(frame.parentElement, "hpp-frame-pending");
			pending.setCssProps({
				"--hpp-pending-left": `${frame.offsetLeft}px`,
				"--hpp-pending-top": `${frame.offsetTop}px`,
				"--hpp-pending-width": `${frame.offsetWidth}px`,
				"--hpp-pending-height": `${frame.offsetHeight}px`,
			});
			frame.after(pending);
			this.pendingFrame = pending;
			this.pendingFramePath = file.path;
			pending.srcdoc = html;
			return;
		}
		frame.srcdoc = html;
	}

	private createSnapshotFrame(parent: HTMLElement, cls: string): HTMLIFrameElement {
		const frame = parent.createEl("iframe", {
			cls,
			attr: {
				title: "HTML snapshot",
				sandbox: "allow-same-origin",
			},
		});
		frame.addEventListener("load", () => {
			if (frame === this.pendingFrame) this.swapInPendingFrame(frame);
			else if (frame === this.frame) this.onFrameLoad();
		});
		return frame;
	}

	private swapInPendingFrame(pending: HTMLIFrameElement): void {
		const old = this.frame;
		const hadFocus = !!old && old.ownerDocument.activeElement === old;
		this.pendingFrame = null;
		this.frame = pending;
		pending.className = "hpp-frame";
		old?.remove();
		this.onFrameLoad();
		if (hadFocus) pending.focus();
	}

	private onFrameLoad(): void {
		this.snapshotFind?.clear();
		this.snapshotFind = null;
		this.clearSelectedHighlight();
		this.clearCleanupTargeting();
		this.clearNotePlacement(true);
		this.clearFrameListeners();
		this.noteEditors.clear();
		const frame = this.frame;
		const doc = frame?.contentDocument;
		const win = doc?.defaultView;
		if (!frame || !this.searchableContentRequested || !this.file) {
			frame?.removeAttribute("data-commons-searchable");
			return;
		}
		if (!doc?.body || !win) {
			new Notice("HTML++ could not access the snapshot frame.");
			return;
		}
		this.applyCleanupPreview();
		this.frameReady = true;
		doc.documentElement.classList.toggle("hpp-annotations-hidden", !this.toolbarState.annotationsVisible);
		this.applySnapshotZoom(doc);
		this.renderedPath = this.file.path;
		const textIndex = createDocumentTextIndex(doc.body);
		this.textIndex = textIndex;
		try {
			this.selectorRecords = reconcileAnnotationSelectors(this.app, this.file.path, doc, textIndex, this.sourceWrittenInApp);
			this.selectorError = undefined;
		} catch (error) {
			this.selectorRecords = [];
			this.selectorError = "Annotation records are unavailable.";
			new Notice("HTML++ could not reconcile local annotation selectors: " + String(error), 0);
		}
		this.installFrameStyles(doc);
		try {
			this.toolbarState.infobarEditable = readInfobarContentFromDocument(doc) !== null;
		} catch (error) {
			this.toolbarState.infobarEditable = false;
			new Notice("HTML++ could not inspect the SingleFile infobar: " + String(error));
		}
		this.installFrameDomHelpers(doc);
		this.bindFrameEvents(doc, win);
		this.updateNoteStyles();
		const unanchored = findUnanchoredNativeNotes(doc);
		if (unanchored.length) {
			const listed = unanchored.slice(0, 5).join(", ");
			const remaining = unanchored.length > 5 ? ` and ${unanchored.length - 5} more` : "";
			new Notice(`SingleFile notes without matching anchors: ${listed}${remaining}. Their content remains in the snapshot.`);
		}
		this.installEditorControls(doc);
		if (this.toolbarState.cleanupMode) this.startCleanupTargeting(doc);
		this.refreshBacklinks();
		const scroll = this.pendingScrollRestore;
		this.pendingScrollRestore = null;
		if (scroll) win.scrollTo(scroll.x, scroll.y);
		else this.navigateToPendingSubpath();
		const setting = this.plugin.settings.noteHighlightFlash ?? "both";
		const noteFlash = this.linkedNoteFlash;
		if (this.toolbarState.annotationsVisible && (setting === "note" || setting === "both") &&
			noteFlash && noteFlash.path === this.file.path && noteFlash.until > Date.now()) {
			const host = this.nativeNoteById(noteFlash.id);
			if (host) this.animateLinkedNote(host, noteFlash.until - Date.now());
		}
		const highlightFlash = this.linkedHighlightFlash;
		if (this.toolbarState.annotationsVisible && (setting === "highlight" || setting === "both") &&
			highlightFlash && highlightFlash.path === this.file.path && highlightFlash.until > Date.now()) {
			const target = resolveSubpathRange(textIndex,
				buildAnnotationSubpath({ type: "highlight", id: highlightFlash.id }), doc.body);
			if (target) this.scrollAndFlash(target.range, isColorName(target.color) ? target.color : DEFAULT_COLOR,
				false, undefined, highlightFlash.until - Date.now(), "outline");
		}
		frame.setAttribute("data-commons-searchable", "html");
		if (this.findBarOpen && this.nativeFindBar?.input.value.trim()) {
			this.runNativeFind(this.nativeFindBar.input.value, false);
		}
		const waiters = this.frameReadyWaiters;
		this.frameReadyWaiters = [];
		for (const waiter of waiters) waiter();
	}

	private async waitForFrameReady(): Promise<void> {
		if (this.frameReady) return;
		const win = ownerWindow(this.contentEl);
		const frame = this.frame;
		if (!frame || !win) throw new Error("The snapshot frame is not ready.");
		await new Promise<void>((resolve, reject) => {
			let cancelTimeout = (): void => {};
			const onReady = (): void => {
				cancelTimeout();
				resolve();
			};
			this.frameReadyWaiters.push(onReady);
			cancelTimeout = setTimeoutIn(win, () => {
				this.frameReadyWaiters = this.frameReadyWaiters.filter((waiter) => waiter !== onReady);
				reject(new Error("The snapshot did not finish loading in time."));
			}, 10_000);
			if (frame.isConnected && !this.pendingFrame && frame.srcdoc && frame.contentDocument?.URL === "about:blank") {
				// Re-trigger srcdoc navigation when a revealed view retains its initial blank document.
				const srcdoc = frame.srcdoc;
				frame.srcdoc = srcdoc;
			}
		});
	}

	private updateNoteStyles(): void {
		const doc = this.frame?.contentDocument;
		this.refreshNoteAnchorTint();
		const css = this.noteShadowCss();
		if (!doc || css === null) return;
		doc.querySelectorAll<HTMLElement>("single-file-note").forEach((host) => {
			const shadow = host.shadowRoot;
			if (!shadow) return;
			let style = shadow.querySelector<HTMLStyleElement>("style[data-hpp-note-style]");
			if (!style) {
				style = doc.createElement("style");
				style.dataset.hppNoteStyle = "";
				shadow.append(style);
			}
			style.textContent = css;
		});
	}

	private noteShadowCss(): string | null {
		const win = ownerWindow(this.contentEl);
		if (!win) return null;
		const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const computed = win.getComputedStyle(this.containerEl);
		const properties = [
			"--background-secondary", "--background-modifier-border", "--text-normal",
			"--interactive-normal", "--radius-m", "--shadow-s", "--font-interface", "--font-text-size",
		];
		const variables = properties
			.map((property) => [property, computed.getPropertyValue(property).trim()] as const)
			.filter(([, value]) => value && !/[;{}]/.test(value))
			.map(([property, value]) => `${property}: ${value};`)
			.join(" ");
		return [
			`:host { ${variables} }`,
			".note { z-index: 2147483646; width: 14em; height: auto; padding: 0.5em; background: var(--background-secondary, #eee) !important; color: var(--text-normal, #222) !important; border: 1px solid var(--background-modifier-border, #888); border-left-width: 4px; border-radius: var(--radius-m, 6px); box-shadow: var(--shadow-s, 0 1px 3px #0003) !important; box-sizing: border-box; font-family: var(--font-interface, sans-serif); font-size: var(--font-text-size, 16px); max-width: calc(100vw - 16px); }",
			...HIGHLIGHT_PALETTE.map((color) =>
				`.note.note-${color.name} { border-left-color: ${getHighlightColor(color.name, theme)}; }`),
			".note header { display: flex !important; align-items: center; gap: 4px; position: relative; box-sizing: border-box; width: 100%; min-height: 30px; padding: 0 0 5px; background: var(--background-secondary, #eee) !important; color: inherit !important; font: inherit; border-bottom: 1px solid var(--background-modifier-border, #888); cursor: grab; }",
			".note .hpp-note-drag-grip { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 32px; height: 24px; opacity: .65; pointer-events: none; }",
			".note .hpp-note-control { position: static; display: inline-flex !important; align-items: center; justify-content: center; flex: 0 0 24px; box-sizing: border-box; width: 24px; height: 24px; padding: 4px; border: 0; border-radius: 4px; background: transparent; box-shadow: none; color: inherit; opacity: .65; cursor: pointer; }",
			".note .hpp-note-control:hover, .note .hpp-note-control:focus-visible { opacity: 1; background: var(--background-modifier-hover, #8882); }",
			".note header svg { display: block; width: 14px; height: 14px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.75; }",
			".note .hpp-note-collapse { order: 1; } .note .note-remove { order: 2; }",
			".note .hpp-note-collapse svg { width: 16px; height: 16px; stroke-width: 2; }",
			".note .hpp-note-category-chip, .note .hpp-show-linked-highlight { position: static; order: -1; display: inline-flex; align-items: center; gap: 4px; flex: 1 1 0; min-width: 0; margin: 0 auto 0 0; padding: 3px 4px; box-sizing: border-box; border: 0; border-radius: 4px; background: transparent; box-shadow: none; color: inherit; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }",
			".note .hpp-note-category-chip:hover, .note .hpp-show-linked-highlight:hover { background: var(--background-modifier-hover, #8882); }",
			".note .hpp-note-category-chip:focus-visible { outline: 2px solid var(--interactive-accent, currentColor); outline-offset: 1px; }",
			".note .hpp-note-category-icon { display: inline-flex; flex: 0 0 14px; }",
			".note .hpp-note-category-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".note .hpp-note-category-chevron { display: inline-flex; flex: 0 0 auto; width: .9em; height: .9em; }",
			".note .hpp-note-control:focus-visible, .note .hpp-show-linked-highlight:focus-visible, .note header:focus-visible { outline: 2px solid var(--interactive-accent, currentColor); outline-offset: 1px; }",
			".note .note-resize { display: block !important; right: 2px; bottom: 2px; color: var(--text-normal, #222); background: linear-gradient(135deg, transparent 62%, currentColor 62% 69%, transparent 69% 78%, currentColor 78% 85%, transparent 85%); opacity: .5; }",
			".note blockquote { background: transparent !important; color: inherit !important; font: inherit; margin: 0; }",
			".note textarea { background: transparent !important; color: inherit !important; border: 0; box-sizing: border-box; font: inherit; width: 100%; min-height: 5em; max-width: 100%; }",
			".note.note-collapsed { height: auto !important; min-height: 0 !important; max-height: none !important; }",
			".note.note-collapsed blockquote { height: 0 !important; min-height: 0 !important; visibility: hidden !important; overflow: hidden !important; }",
			".note.note-collapsed textarea { visibility: hidden !important; }",
			".note.note-collapsed .note-resize { display: none !important; }",
			":host([data-hpp-annotations-hidden]) .note, :host([data-hpp-note-in-margin]) .note { display: none !important; }",
		].join("\n");
	}

	private installFrameStyles(doc: Document): void {
		let style = doc.head.querySelector<HTMLStyleElement>("[data-hpp-view-styles]");
		if (!style) {
			style = doc.createElement("style");
			style.dataset.hppViewStyles = "";
			doc.head.append(style);
		}
		if (!style) return;
		const isDark = this.containerEl.ownerDocument.body.classList.contains("theme-dark");
		const theme = isDark ? "dark" : "light";
		const accent = targetHighlightColor(this.containerEl);
		style.textContent = [
			"html { overflow: auto !important; }",
			"body { overflow: visible !important; }",
			"@property --hpp-navigation-flash-opacity { syntax: '<number>'; inherits: true; initial-value: 0.55; }",
			".hpp-selected-highlight:focus { outline: none !important; }",
			"html.hpp-highlight-mode-active body { cursor: text !important; }",
			"html.hpp-panning, html.hpp-panning body, html.hpp-panning body * { cursor: grabbing !important; user-select: none !important; }",
			"html.hpp-annotations-hidden .single-file-highlight { background-color: transparent !important; color: inherit !important; text-decoration-color: transparent !important; }",
			"html.hpp-annotations-hidden single-file-note { visibility: hidden !important; pointer-events: none !important; }",
			...HIGHLIGHT_PALETTE.flatMap((color) => [
				`::highlight(hpp-backlink-${color.name}) { background-color: ${getHighlightColor(color.name, theme)}; color: ${getHighlightTextColor(color.name, theme)}; }`,
			]),
			...HIGHLIGHT_PALETTE.map((color) =>
				`::highlight(hpp-flash-${color.name}) { background-color: color-mix(in srgb, ${accent} calc(var(--hpp-navigation-flash-opacity, 0.55) * 100%), transparent); }`,
			),
		].join("\n");
	}

	private installFrameDomHelpers(doc: Document): void {
		const frameWindow = doc.defaultView;
		const hostWindow = this.containerEl.ownerDocument.defaultView;
		if (!frameWindow || !hostWindow) {
			new Notice("HTML++ could not prepare snapshot focus restoration.");
			return;
		}
		// Obsidian restores modal focus using its DOM helpers, which iframe realms do not inherit.
		const groups = [
			{ source: hostWindow.Node.prototype, target: frameWindow.Node.prototype, names: ["doc", "win", "constructorWin", "instanceOf"] },
			{ source: hostWindow.Element.prototype, target: frameWindow.Element.prototype, names: ["hasClass"] },
		];
		const missing = groups.flatMap(({ source, target, names }) =>
			names.filter((name) => !(name in target)).map((name) => ({ source, target, name })),
		);
		if (missing.some(({ source, name }) => !Object.getOwnPropertyDescriptor(source, name))) {
			new Notice("HTML++ could not prepare snapshot focus restoration.");
			return;
		}
		for (const { source, target, name } of missing) {
			const descriptor = Object.getOwnPropertyDescriptor(source, name)!;
			if (name === "constructorWin" && "value" in descriptor) descriptor.value = frameWindow;
			Object.defineProperty(target, name, { ...descriptor, configurable: true });
			this.frameCleanups.push(() => { Reflect.deleteProperty(target, name); });
		}
	}

	private bindFrameEvents(doc: Document, win: Window): void {
		const timerWindow = ownerWindow(this.contentEl);
		if (!timerWindow) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		const onResize = (): void => {
			this.applySnapshotZoom(doc);
			this.updateNoteMargin();
		};
		win.addEventListener("resize", onResize);
		this.frameCleanups.push(() => win.removeEventListener("resize", onResize));
		let highlightDragStart: { pointerId: number; x: number; y: number } | null = null;
		let highlightDragDetected = false;
		const onKeydown = (event: KeyboardEvent): void => {
			if (this.handleCleanupKeydown(event, doc)) return;
			if (this.handleNotePlacementKeydown(event, doc)) return;
			if (this.handleHighlightShortcut(event)) return;
			if (this.handleAnnotationHistoryKeydown(event)) return;
			forwardIframeKeydown(this.containerEl.ownerDocument, event);
		};
		let altSelection = false;
		const onPointerDown = (event: PointerEvent): void => {
			highlightDragStart = null;
			highlightDragDetected = false;
			altSelection = !this.notePlacement && this.toolbarState.highlightMode && event.altKey && event.button === 0;
			if (!altSelection && !this.notePlacement && this.toolbarState.highlightMode && event.button === 0 &&
				!(event.target instanceof doc.defaultView!.Element &&
					event.target.closest("single-file-note, [data-hpp-ui]"))) {
				highlightDragStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
			}
			if (this.app.workspace.getActiveViewOfType(HtmlPlusPlusView) === this) return;
			focusLeafAndWindow(this.app, this.leaf);
			if (this.app.workspace.getActiveViewOfType(HtmlPlusPlusView) !== this) {
				new Notice("HTML++ could not activate the snapshot view.");
			}
		};
		const updateSelection = (applyHighlight = false, showPopup = true): void => {
			this.cancelSelectionTimer?.();
			this.cancelSelectionTimer = setTimeoutIn(timerWindow, () => {
				this.cancelSelectionTimer = null;
				this.updateSelectionToolbar(doc, win, showPopup);
				if (applyHighlight && this.toolbarState.highlightMode && this.selectedRange && this.selectedQuote) {
					void this.annotationActions.highlight(this.toolbarState.activeHighlightColor);
				}
			}, 0);
		};
		const onMouseUp = (event: MouseEvent): void => {
			const applyHighlight = event.button === 0 && this.toolbarState.highlightMode && highlightDragDetected;
			const showPopup = !altSelection && !(event.altKey && this.toolbarState.highlightMode);
			highlightDragStart = null;
			highlightDragDetected = false;
			altSelection = false;
			updateSelection(applyHighlight, showPopup);
		};
		const onKeyup = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || event.isComposing) updateSelection();
		};
		const onPointerMove = (event: PointerEvent): void => {
			if (highlightDragStart?.pointerId === event.pointerId && (event.buttons & 1) &&
				Math.hypot(event.clientX - highlightDragStart.x, event.clientY - highlightDragStart.y) >= 3) {
				highlightDragDetected = true;
			}
			if (this.notePlacement?.doc === doc) {
				this.updateNotePlacementTarget(
					noteAnchorForPoint(doc, this.notePlacement.candidates, event.target, event.clientX, event.clientY),
					false,
				);
			}
			if (this.cleanupTargeting?.doc === doc && this.toolbarState.cleanupMode) {
				this.updateCleanupTarget(
					cleanupElementForPoint(doc, this.cleanupTargeting.candidates,
						event.target, event.clientX, event.clientY, this.toolbarState.cleanupMode),
					false,
					!event.ctrlKey,
				);
			}
			if (!this.toolbarState.cleanupMode) this.handleHover(event);
		};
		const onPointerCancel = (event: PointerEvent): void => {
			if (highlightDragStart?.pointerId !== event.pointerId) return;
			highlightDragStart = null;
			highlightDragDetected = false;
			altSelection = false;
		};
		const onDoubleClick = (event: MouseEvent): void => {
			if (this.toolbarState.cleanupMode || this.notePlacement) return;
			if (this.toolbarState.highlightMode && !event.altKey &&
				!(event.target as Element | null)?.closest?.("a, button, input, textarea, select, single-file-note")) {
				updateSelection(true, false);
			} else this.handleBacklinkDoubleClick(event, doc, win);
		};
		const onClick = (event: MouseEvent): void => {
			if (this.cleanupTargeting?.doc === doc && this.toolbarState.cleanupMode) {
				event.preventDefault();
				event.stopPropagation();
				const target = cleanupElementForPoint(doc, this.cleanupTargeting.candidates,
					event.target, event.clientX, event.clientY, this.toolbarState.cleanupMode);
				this.updateCleanupTarget(target, true, !event.ctrlKey);
				if (target && this.toolbarState.cleanupMode === "remove" && event.ctrlKey) {
					this.toggleCleanupSelection(target);
					return;
				}
				if (this.cleanupTargeting.selectedTargets.length) {
					this.updateCleanupSelectionStatus();
					return;
				}
				if (target) void this.applyCleanupTargets([...this.cleanupTargeting.region]);
				return;
			}
			if (this.notePlacement?.doc === doc) {
				const target = noteAnchorForPoint(doc, this.notePlacement.candidates, event.target, event.clientX, event.clientY);
				event.preventDefault();
				event.stopPropagation();
				if (target) void this.placeEditorNote(target);
				return;
			}
			const clickedTarget = event.target;
			const selected = this.toolbarState.selectedHighlight;
			if (selected?.element.ownerDocument === doc &&
				(!(clickedTarget instanceof doc.defaultView!.Element) ||
					clickedTarget.closest(".single-file-highlight[data-singlefile-highlight-id]")?.getAttribute("data-singlefile-highlight-id") !==
						selected.id)) {
				this.clearSelectedHighlight();
			}
			if (event.defaultPrevented || event.button !== 0 || event.altKey ||
				!(clickedTarget instanceof doc.defaultView!.Element)) return;
			const link = clickedTarget.closest("a[href]");
			if (!(link instanceof doc.defaultView!.HTMLAnchorElement) || link.hasAttribute("download")) return;
			const href = link.getAttribute("href")!;
			if (!href.startsWith("#")) {
				if (link.protocol === "http:" || link.protocol === "https:") {
					event.preventDefault();
					try {
						timerWindow.open(link.href, "_blank", "noopener,noreferrer");
					} catch (error) {
						new Notice("HTML++ could not open the web link: " + String(error));
					}
				}
				return;
			}
			if (event.ctrlKey || event.metaKey || event.shiftKey || (link.target && link.target !== "_self")) return;
			const fragment = href.slice(1);
			event.preventDefault();
			if (!fragment) {
				doc.scrollingElement?.scrollTo({ top: 0 });
				return;
			}
			let name: string;
			try {
				name = decodeURIComponent(fragment);
			} catch {
				new Notice("HTML++ could not read the linked section in this snapshot.");
				return;
			}
			const target = doc.getElementById(name) ?? doc.getElementsByName(name)[0];
			if (target) target.scrollIntoView();
			else new Notice("HTML++ could not find the linked section in this snapshot.");
		};
		const onDragOver = (event: DragEvent): void => {
			const placement = this.notePlacement;
			if (placement?.doc !== doc) return;
			const target = noteAnchorForPoint(doc, placement.candidates, event.target, event.clientX, event.clientY);
			if (!target) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
			this.updateNotePlacementTarget(target, false);
		};
		const onDrop = (event: DragEvent): void => {
			const placement = this.notePlacement;
			if (placement?.doc !== doc) return;
			event.preventDefault();
			const target = noteAnchorForPoint(doc, placement.candidates, event.target, event.clientX, event.clientY);
			if (target) void this.placeEditorNote(target);
		};
		const onPointerLeave = (): void => {
			this.lastHoveredSubpath = "";
			if (this.notePlacement?.doc === doc) this.updateNotePlacementTarget(null, false);
			if (this.cleanupTargeting?.doc === doc) this.updateCleanupTarget(null, false);
		};
		const onCleanupScroll = (): void => {
			const cleanup = this.cleanupTargeting;
			if (cleanup?.doc === doc && cleanup.region.length > 1) this.updateCleanupTarget(cleanup.target, false);
		};
		doc.addEventListener("keydown", onKeydown);
		doc.addEventListener("pointerdown", onPointerDown, true);
		doc.addEventListener("mouseup", onMouseUp);
		doc.addEventListener("keyup", onKeyup);
		doc.addEventListener("pointermove", onPointerMove);
		doc.addEventListener("pointercancel", onPointerCancel);
		doc.addEventListener("dblclick", onDoubleClick);
		doc.addEventListener("click", onClick);
		doc.addEventListener("pointerleave", onPointerLeave);
		doc.addEventListener("scroll", onCleanupScroll, true);
		doc.addEventListener("dragover", onDragOver);
		doc.addEventListener("drop", onDrop);
		this.frameCleanups.push(installSnapshotGestures(
			doc, win,
			() => this.toolbarState.zoomPercent,
			(percent, anchor) => this.setSnapshotZoom(percent, anchor),
		));
		this.frameCleanups.push(
			() => doc.removeEventListener("keydown", onKeydown),
			() => doc.removeEventListener("pointerdown", onPointerDown, true),
			() => doc.removeEventListener("mouseup", onMouseUp),
			() => doc.removeEventListener("keyup", onKeyup),
			() => doc.removeEventListener("pointermove", onPointerMove),
			() => doc.removeEventListener("pointercancel", onPointerCancel),
			() => doc.removeEventListener("dblclick", onDoubleClick),
			() => doc.removeEventListener("click", onClick),
			() => doc.removeEventListener("pointerleave", onPointerLeave),
			() => doc.removeEventListener("scroll", onCleanupScroll, true),
			() => doc.removeEventListener("dragover", onDragOver),
			() => doc.removeEventListener("drop", onDrop),
		);
	}

	private updateSelectionToolbar(doc: Document, win: Window, showPopup = true): void {
		const selection = win.getSelection();
		const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
		const index = this.textIndex;
		if (!range || range.collapsed || !index) {
			this.selectedRange = null;
			this.selectedQuote = null;
			this.setSelectionToolbarVisible(false);
			this.updateTopToolbarState();
			return;
		}
		const start = index.offsetAt(range.startContainer, range.startOffset);
		const end = index.offsetAt(range.endContainer, range.endOffset);
		if (start === null || end === null || end <= start) {
			this.selectedRange = null;
			this.selectedQuote = null;
			this.setSelectionToolbarVisible(false);
			this.updateTopToolbarState();
			return;
		}
		this.selectedRange = range.cloneRange();
		this.selectedQuote = createTextQuoteSelector(index.text, start, end);
		if (!showPopup) {
			this.clearSelectedHighlight();
			this.setSelectionToolbarVisible(false);
			this.updateTopToolbarState();
			return;
		}
		const highlightAt = (node: Node): HTMLElement | null => {
			const element = node.nodeType === 1 ? node as Element : node.parentElement;
			return element?.closest<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]") ?? null;
		};
		const startHighlight = highlightAt(range.startContainer);
		const startId = startHighlight?.dataset.singlefileHighlightId;
		const withinOneHighlight = !!startId && highlightAt(range.endContainer)?.dataset.singlefileHighlightId === startId;
		const selected = this.toolbarState.selectedHighlight;
		if (selected?.element.ownerDocument === doc && withinOneHighlight && startId === selected.id) {
			this.setSelectionToolbarVisible(false);
			this.updateTopToolbarState();
			return;
		}
		// Selecting text inside a saved highlight edits that highlight instead of offering an overlapping new one.
		if (startHighlight && startId && withinOneHighlight && this.toolbarState.annotationsVisible && !this.toolbarState.highlightMode) {
			this.openHighlightActions(startHighlight, startId);
			this.updateTopToolbarState();
			return;
		}
		this.clearSelectedHighlight();
		if (this.toolbarState.highlightMode) this.setSelectionToolbarVisible(false);
		else {
			this.setSelectionToolbarVisible(true);
			this.positionSelectionToolbar(range);
		}
		this.updateTopToolbarState();
	}

	private async copyAnnotationLink(
		subpath: string, text: string, color: HighlightColorName, id: string, preset?: LinkTemplatePreset,
	): Promise<boolean> {
		const win = ownerWindow(this.contentEl);
		if (!win) throw new Error("The snapshot's containing window is unavailable.");
		return writeClipboardIn(win, this.renderAnnotationLink(subpath, text, color, id, preset));
	}

	private renderAnnotationLink(
		subpath: string, text: string, color: HighlightColorName, id: string, preset?: LinkTemplatePreset,
	): string {
		const file = this.file;
		if (!file) throw new Error("No snapshot is open.");
		const settings = this.plugin.settings;
		const source = this.sourceHtml;
		const ownerDocument = this.contentEl.ownerDocument;
		let sourceUrl: string | undefined;
		return renderCopyPayload(preset ? { ...settings, linkTemplatePreset: preset } : settings, {
			path: file.path,
			basename: file.basename,
			subpath,
			externalUrl: externalAnnotationUrl(this.app, file, subpath),
			text,
			color,
			colorLabel: getHighlightSlotLabel(settings, color),
			title: this.frame?.contentDocument?.title || file.basename,
			get url() {
				if (sourceUrl !== undefined) return sourceUrl;
				const Parser = ownerDocument.defaultView?.DOMParser;
				if (!Parser) throw new Error("The snapshot metadata parser is unavailable.");
				sourceUrl = extractInfobarData(new Parser().parseFromString(source, "text/html"))?.saveUrl ?? "";
				return sourceUrl;
			},
			id,
		});
	}

	private setHighlight(name: string, ranges: Range[], priority = 0): boolean {
		return setDocumentHighlight(this.frame?.contentDocument, name, ranges, priority);
	}

	private navigateToPendingSubpath(): void {
		if (!this.frameReady || !this.pendingSubpath || !this.textIndex) return;
		const annotation = parseAnnotationSubpath(this.pendingSubpath);
		if (!annotation) return;
		const target = resolveSubpathRange(
			this.textIndex,
			this.pendingSubpath,
			this.frame?.contentDocument?.body,
		);
		if (!target) {
			new Notice(`HTML++ could not find the linked ${annotation.type} in this snapshot.`);
			return;
		}
		if (target.note) {
			this.revealNativeNote(target.note);
			return;
		}
		const element = annotation.type === "highlight"
			? Array.from(this.frame?.contentDocument?.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]") ?? [])
				.find((candidate) => candidate.dataset.singlefileHighlightId === annotation.id)
			: undefined;
		this.scrollAndFlash(target.range, isColorName(target.color) ? target.color : DEFAULT_COLOR, true,
			element ? () => this.flashLinkedNote(element) : undefined);
	}

	private scrollAndFlash(
		range: Range,
		color: HighlightColorName,
		scroll = true,
		afterScroll?: () => void,
		duration = FLASH_DURATION,
		shape: "highlight" | "outline" = "highlight",
	): void {
		const start = range.startContainer;
		const node = start.nodeType === Node.ELEMENT_NODE ? start.childNodes[range.startOffset] ?? start : start;
		const target = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
		const highlight = target?.closest<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]");
		const flashOutline = shape === "outline" || Boolean(highlight);
		const timerWindow = ownerWindow(this.contentEl);
		const doc = this.frame?.contentDocument;
		if (!timerWindow || !doc) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		this.cancelPendingFlash?.();
		this.cancelPendingFlash = null;
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.clearLinkedHighlightMarkers();
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		for (const entry of HIGHLIGHT_PALETTE) {
			this.setHighlight(`hpp-flash-${entry.name}`, []);
		}
		let cancelSettle: (() => void) | null = null;
		const cleanup = (): void => {
			doc.removeEventListener("scroll", onScroll, true);
			cancelSettle?.();
			cancelSettle = null;
			this.cancelPendingFlash = null;
		};
		const flash = (): void => {
			cleanup();
			if (this.frame?.contentDocument !== doc || !range.startContainer.isConnected) return;
			afterScroll?.();
			this.installFrameStyles(doc);
			if (flashOutline) {
				const highlightId = highlight?.dataset.singlefileHighlightId;
				const fragments = highlightId
					? Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
						.filter((fragment) => fragment.dataset.singlefileHighlightId === highlightId)
					: [];
				const background = fragments[0] ? doc.defaultView?.getComputedStyle(fragments[0]).backgroundColor : "";
				const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
				const outlineColor = background && background !== "transparent" && background !== "rgba(0, 0, 0, 0)"
					? background
					: getHighlightColor(color, theme);
				const markers = new FindMarkers(doc);
				if (!markers.showOutline(range, duration, outlineColor, fragments)) return;
				this.linkedHighlightMarkers = markers;
				this.cancelFlashTimer = setTimeoutIn(timerWindow, () => {
					this.cancelFlashTimer = null;
					markers.clear();
					if (this.linkedHighlightMarkers === markers) this.linkedHighlightMarkers = null;
				}, duration);
				return;
			}
			const highlightName = `hpp-flash-${color}`;
			if (!this.setHighlight(highlightName, [range], 1)) {
				new Notice("This window does not support text highlights; the linked quote was found but cannot be flashed.");
				return;
			}
			const root = doc.documentElement;
			if (typeof root.animate === "function" && !timerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches) {
				this.flashAnimation = root.animate(
					[{ "--hpp-navigation-flash-opacity": "0.55" }, { "--hpp-navigation-flash-opacity": "0" }],
					{ duration, easing: "ease-out", fill: "forwards" },
				);
			}
			this.cancelFlashTimer = setTimeoutIn(timerWindow, () => {
				this.cancelFlashTimer = null;
				this.setHighlight(highlightName, []);
				this.flashAnimation?.cancel();
				this.flashAnimation = null;
			}, duration);
		};
		const onScroll = (): void => {
			cancelSettle?.();
			cancelSettle = setTimeoutIn(timerWindow, flash, SCROLL_SETTLE_MS);
		};
		this.cancelPendingFlash = cleanup;
		doc.addEventListener("scroll", onScroll, true);
		onScroll();
		if (scroll) target?.scrollIntoView({ block: "center", behavior: "smooth" });
	}

	private refreshBacklinks(): void {
		const file = this.file;
		const index = this.textIndex;
		if (!file || !index || !this.frameReady) return;
		const grouped = new Map<HighlightColorName, HoverHighlight[]>();
		for (const entry of HIGHLIGHT_PALETTE) grouped.set(entry.name, []);
		const resolvedLinks = this.app.metadataCache.resolvedLinks;
		for (const sourcePath of Object.keys(resolvedLinks)) {
			if (!resolvedLinks[sourcePath]?.[file.path]) continue;
			const source = this.app.vault.getAbstractFileByPath(sourcePath);
			if (!(source instanceof TFile) || source.extension !== "md") continue;
			const cache = this.app.metadataCache.getFileCache(source);
			const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])]
				.sort((a, b) => a.position.start.offset - b.position.start.offset);
			for (const [linkIndex, link] of links.entries()) {
				const parsedLink = parseLinktext(link.link);
				const destination = this.app.metadataCache.getFirstLinkpathDest(parsedLink.path, sourcePath);
				if (destination?.path !== file.path) continue;
				const subpath = parseAnnotationSubpath(parsedLink.subpath);
				if (!subpath) continue;
				const target = resolveSubpathRange(
					index,
					parsedLink.subpath,
					this.frame?.contentDocument?.body,
				);
				if (!target?.range) continue;
				const color = isColorName(target.color) ? target.color : DEFAULT_COLOR;
				const occurrence = links.slice(0, linkIndex).filter((other) =>
					other.link === link.link && other.displayText === link.displayText).length;
				const matchCount = links.filter((other) =>
					other.link === link.link && other.displayText === link.displayText).length;
				grouped.get(color)?.push({
					range: target.range, color, subpath: parsedLink.subpath, sourcePath, reference: link, occurrence, matchCount,
					...(target.note ? { note: target.note } : {}),
				});
			}
		}

		this.hoverHighlights = [];
		for (const [color, highlights] of grouped) {
			this.setHighlight(
				`hpp-backlink-${color}`,
				this.toolbarState.annotationsVisible ? highlights.map((highlight) => highlight.range) : [],
			);
			this.hoverHighlights.push(...highlights);
		}
		this.refreshAnnotationSidebar();
	}

	private refreshAnnotationSidebar(): void {
		const sidebar = this.sidebar;
		if (!sidebar || sidebar.element.style.display === "none") return;
		const index = this.textIndex;
		const root = this.frame?.contentDocument?.body;
		const file = this.file;
		if (!index || !root || !file) {
			sidebar.render([], [], this.selectorError);
			return;
		}
		const annotations: AnnotationSidebarItem[] = this.selectorRecords.map((record) => {
			const note = record.kind === "note"
				? Array.from(root.querySelectorAll<HTMLElement>("single-file-note[data-note-id]"))
					.find((host) => host.dataset.noteId === record.id)
				: undefined;
			const noteText = note?.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.value.trim();
			const noteColor = HIGHLIGHT_PALETTE.find((entry) =>
				note?.shadowRoot?.querySelector(`.note-${entry.name}`))?.name;
			let subpath: string | undefined;
			let linkError = "";
			try {
				subpath = record.kind === "highlight" && record.status === "active"
					? buildAnnotationSubpath({ type: "highlight", id: record.id })
					: record.kind === "note" && record.status === "active" && note && resolveNativeNote(root, record.id)
						? buildAnnotationSubpath({ type: "note", id: record.id })
						: buildAnnotationSubpath({ type: "quote", quote: record.selector });
			} catch (error) {
				linkError = `; link unavailable: ${String(error)}`;
			}
			const target = subpath && record.kind === "highlight" && record.status === "active"
				? resolveSubpathRange(index, subpath, root)
				: undefined;
			const resolved = !target && (record.status === "active" || record.lastResolvedPosition !== undefined)
				? resolveTextQuoteSelector(index.text, record.selector, { positionHint: record.positionHint })
				: null;
			const unhinted = resolved?.exact ? resolveTextQuoteSelector(index.text, record.selector) : null;
			const range = target?.range ?? (resolved ? index.rangeFor(resolved.start, resolved.end) : null);
			const linkable = !!target || !!(resolved && unhinted &&
				resolved.start === unhinted.start && resolved.end === unhinted.end);
			const color = isColorName(target?.color) ? target.color : noteColor ?? DEFAULT_COLOR;
			return {
				label: noteText || record.selector.exact,
				detail: `${record.kind === "highlight" ? "Highlight" : "Note"} ${record.id}${linkError}`,
				color,
				position: record.positionHint,
				orphan: record.status === "orphan",
				...(record.status === "orphan" ? {
					dismiss: () => {
						try {
							this.selectorRecords = dismissAnnotationOrphan(this.app, file.path, record);
							this.refreshAnnotationSidebar();
						} catch (error) {
							new Notice("HTML++ could not dismiss the orphan: " + String(error));
						}
					},
				} : {}),
				...(range ? { jump: () => this.scrollAndFlash(range, color) } : {}),
				...(range && linkable && subpath ? {
					dragLink: () => this.renderAnnotationLink(subpath, subpath.startsWith("#note=") ? noteText || record.selector.exact : record.selector.exact, color, record.id),
				} : {}),
			};
		});
		const backlinks: AnnotationSidebarItem[] = this.hoverHighlights.map((highlight) => {
			const label = highlight.note ? highlight.note.text.trim() || `Note ${highlight.note.id}` : highlight.range.toString();
			const note = highlight.note;
			return {
				label,
				detail: highlight.sourcePath,
				color: highlight.color,
				position: index.offsetAt(highlight.range.startContainer, highlight.range.startOffset),
				jump: () => note ? this.revealNativeNote(note) : this.scrollAndFlash(highlight.range, highlight.color),
				openSource: () => this.openBacklink(highlight),
				dragLink: () => this.renderAnnotationLink(highlight.subpath, label, highlight.color, note?.id ?? ""),
			};
		});
		sidebar.render(annotations, backlinks, this.selectorError);
	}

	private openBacklink(highlight: HoverHighlight): void {
		const source = this.app.vault.getAbstractFileByPath(highlight.sourcePath);
		if (!(source instanceof TFile)) {
			new Notice("HTML++ could not find the backlink's source note.");
			return;
		}
		void openMarkdownReference(this.app, source, highlight.reference, highlight.occurrence, highlight.matchCount, ownerWindow(this.contentEl))
			.catch((error: unknown) => new Notice("HTML++ could not open the backlink: " + String(error)));
	}

	private backlinksAtPoint(event: MouseEvent): HoverHighlight[] {
		return this.hoverHighlights.filter((highlight) =>
			Array.from(highlight.range.getClientRects()).some((rect) =>
				event.clientX >= rect.left && event.clientX <= rect.right &&
				event.clientY >= rect.top && event.clientY <= rect.bottom));
	}

	private handleBacklinkDoubleClick(event: MouseEvent, doc: Document, win: Window): void {
		const target = event.target as Node | null;
		if (target?.nodeType === Node.ELEMENT_NODE &&
			(target as Element).closest("single-file-note, [data-hpp-ui]")) return;
		const matches = this.backlinksAtPoint(event);
		if (!matches.length) return;
		event.preventDefault();
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.updateSelectionToolbar(doc, win);
		this.annotationToolbar?.hide();
		if (matches.length === 1) {
			this.openBacklink(matches[0]);
			return;
		}
		const menu = new Menu();
		for (const match of matches) {
			menu.addItem((item) => item
				.setTitle(`${match.sourcePath} (line ${match.reference.position.start.line + 1})`)
				.onClick(() => this.openBacklink(match)));
		}
		const rect = this.frame?.getBoundingClientRect();
		this.showSnapshotMenu(menu, { x: (rect?.left ?? 0) + event.clientX, y: (rect?.top ?? 0) + event.clientY });
	}

	private handleHover(event: PointerEvent): void {
		const file = this.file;
		const target = event.target as Node | null;
		if (!file || !target || target.nodeType !== 1) return;
		const targetDoc = target.ownerDocument;
		const targetWindow = targetDoc?.defaultView;
		if (!targetDoc || !targetWindow) return;
		for (const highlight of this.backlinksAtPoint(event)) {
			if (this.lastHoveredSubpath === highlight.subpath) return;
			this.lastHoveredSubpath = highlight.subpath;
			if (!event.doc) Object.defineProperty(event, "doc", { value: targetDoc });
			if (!target.doc) Object.defineProperty(target, "doc", { value: targetDoc });
			if (!target.win) Object.defineProperty(target, "win", { value: targetWindow });
			const leaf = this.leaf;
			const sourcePath = highlight.sourcePath;
			const sourceFile = this.app.vault.getAbstractFileByPath(sourcePath);
			if (!(sourceFile instanceof TFile)) {
				new Notice("HTML++ could not find the backlink's source note.");
				return;
			}
			const app = this.app;
			const hoverParent: HoverParent = {
				get hoverPopover() { return leaf.hoverPopover; },
				set hoverPopover(popover) {
					leaf.hoverPopover = popover;
					if (!popover) return;
					const content = popover.hoverEl.querySelector<HTMLElement>(":scope > div");
					if (!content) {
						new Notice("HTML++ could not label the backlink preview.");
						return;
					}
					content.addClass("hpp-backlink-preview");
					addPreviewHeader(content, sourcePath, () => openMarkdownReference(app, sourceFile, highlight.reference, highlight.occurrence, highlight.matchCount, content.ownerDocument.defaultView), highlight.reference);
					markMarkdownReference(content, highlight.reference, highlight.occurrence, highlight.matchCount, false);
				},
			};
			this.app.workspace.trigger("hover-link", {
				event,
				source: PAGE_PREVIEW_SOURCE,
				hoverParent,
				targetEl: target as HTMLElement,
				linktext: highlight.sourcePath,
				sourcePath: file.path,
			});
			return;
		}
		this.lastHoveredSubpath = "";
	}

	private clearFrameListeners(): void {
		this.dismissSnapshotMenu?.();
		this.cancelPendingFlash?.();
		this.cancelPendingFlash = null;
		this.noteCollapseObserver?.disconnect();
		this.noteCollapseObserver = null;
		for (const cancel of this.noteSaveTimers.values()) cancel();
		this.noteSaveTimers.clear();
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.clearLinkedHighlightMarkers();
		for (const markers of this.notePinHighlightMarkers) markers.clear();
		this.notePinHighlightMarkers = [];
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		this.noteFlashAnimation?.cancel();
		this.noteFlashAnimation = null;
		for (const cleanup of this.frameCleanups.splice(0)) cleanup();
	}

	private clearFrame(): void {
		this.hoveredNotePin = null;
		this.linkedNoteFlash = null;
		this.linkedHighlightFlash = null;
		this.clearCleanupPreview();
		this.closeFindBar(false);
		if (this.nativeFindBar) {
			this.nativeFindBar.input.value = "";
			this.nativeFindBar.status.textContent = "";
		}
		this.clearFrameListeners();
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.clearLinkedHighlightMarkers();
		for (const color of HIGHLIGHT_PALETTE) this.setHighlight(`hpp-flash-${color.name}`, []);
		for (const color of HIGHLIGHT_PALETTE) this.setHighlight(`hpp-backlink-${color.name}`, []);
		this.frameReady = false;
		this.textIndex = null;
		this.selectedRange = null;
		this.selectedQuote = null;
		this.setHighlightMode(false);
		this.setSelectionToolbarVisible(false);
		this.hoverHighlights = [];
		this.selectorRecords = [];
		this.selectorError = undefined;
		this.refreshAnnotationSidebar();
		this.lastHoveredSubpath = "";
		this.searchableContentRequested = false;
		this.frame?.removeAttribute("data-commons-searchable");
		this.pendingFrame?.remove();
		this.pendingFrame = null;
		if (this.frame) this.frame.srcdoc = "";
	}
}
