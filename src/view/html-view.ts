import {
	EditableFileView,
	MarkdownView,
	Menu,
	Modal,
	Notice,
	Platform,
	TFile,
	setTooltip,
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
import {
	buildAnnotationSubpath,
	HIGHLIGHT_TAP_EVENT,
	collectLinkOccurrences,
	installModifierHoverActivation,
	parseAnnotationSubpath,
	resolveLinkedHighlightInteraction,
} from "commons/links";
import { relativeDirection, type Direction } from "commons/geometry";
import { createOutlineActiveTracker, createOutlinePanel, createOutlineSidebarController, type OutlineActiveTracker, type OutlineNode, type OutlinePanel, type OutlineSidebarController } from "commons/outline";
import { registerKeyboardPeekWindow } from "commons/keyboard-peek";
import { createTextQuoteSelector, resolveTextQuoteSelector } from "commons/text-anchor";
import { ownerWindow, readClipboardIn, setTimeoutIn, writeClipboardIn, writeClipboardItemsIn } from "commons/windows";
import { createPreviewFocus, flashPreviewFocus, LINK_FLASH_DURATION, previewLineOf, type PreviewLine } from "commons/preview-focus";
import { paintSnapshotFocus, snapshotTargetLines } from "./preview-zoom";
import { focusLeafAndWindow, isLeafAttached } from "commons/workspace";
import { extractInfobarData } from "single-file-core/core/infobar.js";
import { dismissAnnotationOrphan, reconcileAnnotationSelectors, type AnnotationSelectorRecord } from "./annotation-selector-recovery";
import { annotationSidebarItemValue, createAnnotationSidebar, isAnnotationSidebarVisible, setAnnotationSidebarVisible, type AnnotationSidebar, type AnnotationSidebarItem } from "./annotation-sidebar";
import {
	createToolbarButton,
	getHighlightSlotLabel,
	HIGHLIGHT_SLOT_ORDER,
	mountAnnotationToolbar,
	mountHighlightPickerButtons,
	styleAreaSelection,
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
	COPY_PRESETS,
	renderCopyPayload,
	highlightCopyAction,
	type CopyPresetSettings,
	type LinkTemplatePreset,
} from "./copy-presets";
import { confirmElementCleanup } from "./element-cleanup";
import { addHighlightCategories, showHighlightMenu, showHighlightToolbar, type HighlightActions } from "./highlight-actions";
import { clearSelectedHighlightRegion, drawSelectedHighlightRegion } from "./highlight-region";
import {
	areaClientRect, captureAreaRect, patchAreaColor, patchDeleteArea, patchNewArea,
	positionAreaOverlay, readSavedAreas, resolveAreaMarker, type SavedAreaAnnotation,
} from "./area-annotations";
import { buildLinkFormatMenu, type CopyAutomationKey } from "./link-format-menu";
import {
	planKeepOnlyElements,
	planRemoveElement,
	planRemoveElements,
	type ElementCleanupPlan,
} from "./element-cut-patches";
import { editInfobarMessage } from "./infobar-edit";
import { patchInfobarContent, readInfobarContentFromDocument } from "./infobar-patch";
import { patchHtmlInk } from "./ink-source";
import { HtmlInkSession } from "./html-ink";
import { openInkWidthPopover } from "./ink-toolbar";
import type { InkColorName, InkStroke } from "commons/ink";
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
import { markdownReferenceLabel, openMarkdownReferenceSource, openOrChooseMarkdownReference, previewMarkdownBacklink, type MarkdownReferenceSource } from "./hover-preview";
import {
	createNativeFindBar,
	SnapshotFind,
	type NativeFindBar,
} from "./native-find";
import { FindMarkers } from "./find-markers";
import { LinkedMarksLayer } from "./linked-marks";
import {
	findUnanchoredNativeNotes, initializeNativeNoteAttachment, nativeNoteAnchor, nativeNoteCite, nativeNoteInitialPosition, noteCardCss, positionNativeNote, reflowNativeNoteOffsets,
	saveNativeNoteOffset, scaleMovingNativeNote, snapshotNoteScale, splitNativeNoteRefs,
} from "./native-notes";
import { resolveNativeNote, resolveSubpathRange, setDocumentHighlight, targetHighlightColor, type NavigableNote, type NoteHighlightFlash } from "./navigation";
import {
	newNoteDraftToken,
	NoteDraftRecoveryModal,
	readNoteDrafts,
	removeNoteDraft,
	storeNoteDraft,
	type NoteDraft,
} from "./note-draft-recovery";
import {
	addNoteMenuItems, addNoteTextMenuItems, animateNoteFlash, createNotePin, installNoteHeader, installNoteHeaderGesture,
	fitNoteMargin, installToolbarNoteDrag, LINKED_FLASH_DURATION, NOTE_PIN_FOCUS_CSS, NOTE_PLACEMENT_PROMPT,
	NOTE_SAVE_DEBOUNCE_MS, noteAnchorStatus, noteDragScrollStep, notePinLabel, notePlacementCss, notePlacementKey,
	notePlacementLabel, notePlacementLabelCss, notePreview, noteThemeOf, paintNotePin, placeGroupedNotePins,
	revealNotePinInMargin, setNotePinIcon, updateNoteCategoryChip, type NoteClipboard, type NotePinLayoutItem,
} from "./note-chrome";
import { buildHtmlOutline, currentHtmlOutlineNode, navigateToHtmlOutlineNode } from "./outline";
import type { InkPreset, InkToolbarState } from "./ink-presets";
import { createHtmlThumbnails, type HtmlThumbnailsPanel } from "./html-thumbnails";
import { createSandboxedDocumentHtml } from "./sandbox";
import { applyResponsiveTitleRepair } from "./responsive-title";
import { isWholeFileLink, linkingMarkdownFiles, toFileBacklink, type FileBacklink } from "./file-backlinks";
import { applySnapshotZoomLayout } from "./snapshot-zoom";
import {
	installSnapshotGestures, MAX_SNAPSHOT_ZOOM, MIN_SNAPSHOT_ZOOM, createSnapshotZoomer,
	type SnapshotZoomAnchor,
} from "./snapshot-gestures";

const VIEW_TYPE = "html-plus-plus";
const DEFAULT_COLOR: HighlightColorName = "yellow";
const FLASH_DURATION = 750;
const SCROLL_SETTLE_MS = 100;

interface HtmlViewSettings extends Partial<Record<HighlightSlotLabelSettingKey, string>>, CopyPresetSettings {
	defaultHighlightColor?: HighlightColorName;
	autoCopyHighlightLink?: boolean;
	autoFocusPasteTarget?: boolean;
	autoPasteHighlightLink?: boolean;
	tintOpenNoteAnchor?: boolean;
	noteHighlightFlash?: NoteHighlightFlash;
	flashUnlinkedNoteOnHover?: boolean;
	cleanupDesktopPreview?: boolean;
	inkPresets?: readonly InkPreset[];
}

interface HtmlViewPlugin {
	settings: HtmlViewSettings;
	saveSettings?(): Promise<void>;
	refreshCopyControls?(): void;
	updateInkPreset?(index: number, preset: InkPreset): void;
	/** The Markdown editor the user most recently worked in; the only target Auto-focus and Auto-paste use. */
	recentMarkdownTarget?(): { leaf: WorkspaceLeaf; path: string } | null;
	/** Persistent and held-key visibility of linked-highlight marks. */
	linkedMarkVisibility?(): { shown: boolean; revealed: boolean };
	toggleLinkedHighlightMarks?(): void;
	/** Reports a held reveal key in a snapshot frame, which the app windows cannot see. */
	trackLinkedMarkPeek?(win: Window): () => void;
}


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

interface AreaGesture {
	doc: Document;
	anchor: HTMLElement;
	pointerId: number;
	start: { x: number; y: number };
	current: { x: number; y: number };
	overlay: HTMLDivElement;
}

interface AreaOverlay {
	area: SavedAreaAnnotation;
	anchor: HTMLElement;
	overlay: HTMLDivElement;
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
	private htmlInk: HtmlInkSession | null = null;
	private htmlInkPath = "";
	private closeInkWidth: (() => void) | null = null;
	private outlinePanel: OutlinePanel<HTMLElement> | null = null;
	private outlineActiveTracker: OutlineActiveTracker<HTMLElement> | null = null;
	private thumbnailsPanel: HtmlThumbnailsPanel | null = null;
	private outlineNodes: OutlineNode<HTMLElement>[] = [];
	private outlineSidebar: OutlineSidebarController | null = null;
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
	private cancelArrivalFlash: (() => void) | null = null;
	private cancelPendingFlash: (() => void) | null = null;
	private flashAnimation: Animation | null = null;
	private linkedHighlightMarkers: FindMarkers | null = null;
	private linkedMarks: LinkedMarksLayer | null = null;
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
		thumbnailsVisible: false,
		outlinePanelVisible: false,
		infobarEditable: false,
	};
	private readonly snapshotZoomer = createSnapshotZoomer(
		() => this.toolbarState.zoomPercent,
		(percent, anchor) => this.setSnapshotZoom(percent, anchor),
	);
	readonly annotationActions: AnnotationActions = {
		undo: () => {
			if (this.htmlInk?.canUndo()) {
				void this.htmlInk.undo();
				return;
			}
			void this.undoLastAnnotationWrite();
		},
		redo: () => {
			if (this.htmlInk?.canRedo()) {
				void this.htmlInk.redo();
				return;
			}
			void this.redoLastAnnotationWrite();
		},
		pointer: () => {
			this.exitInkTool();
			this.setAreaCaptureMode(false);
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.setHighlightMode(false);
			this.clearSelectedHighlight();
			this.setSelectionToolbarVisible(false);
		},
		highlighter: () => {
			this.exitInkTool();
			this.setAreaCaptureMode(false);
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.setHighlightMode(!this.toolbarState.highlightMode);
		},
		armColor: (color) => {
			this.exitInkTool();
			this.setAreaCaptureMode(false);
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.toolbarState.activeHighlightColor = color;
			this.setHighlightMode(true);
		},
		selectColor: (color, keepArmed) => {
			this.exitInkTool();
			this.setAreaCaptureMode(false);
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
			if (!keepArmed && this.toolbarState.highlightMode && this.toolbarState.activeHighlightColor === color) {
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
			this.exitInkTool();
			this.setAreaCaptureMode(false);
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
		showOutlineMenu: (anchor) => this.outlineSidebar?.openMenu(this.contentEl.ownerDocument, anchor),
		toggleSidebar: () => { void this.outlineSidebar?.toggleSidebar(); },
		toggleThumbnails: () => { void this.outlineSidebar?.toggle("thumbnails"); },
		toggleOutline: () => { void this.outlineSidebar?.toggle("toc"); },
		recolor: ({ id }, color) => void this.changeNativeHighlight(id, color),
		copyPreset: ({ element, id }) => void this.copyNativeHighlightLink(element, id),
		copyDestination: ({ element, id }) => void this.copyNativeHighlightDestination(element, id),
		attachedNote: ({ element, id }) => void this.addOrEditNativeNote(element, id),
		deleteHighlight: ({ id }) => void this.removeNativeHighlight(id),
		removeElement: () => this.setCleanupMode("remove"),
		keepContent: () => this.setCleanupMode("keep"),
		editInfobar: () => void this.editSnapshotInfobar(),
		linkedMarks: () => this.plugin.toggleLinkedHighlightMarks?.(),
		selectInkPen: (name, anchor) => this.selectInkPen(name, anchor),
		selectInkPreset: (preset, index) => this.selectInkPreset(preset, index),
		updateInkPreset: (index, preset) => this.plugin.updateInkPreset?.(index, preset),
		selectInkTool: (tool) => this.selectInkTool(tool),
		toggleFingerDrawing: () => this.htmlInk?.toggleFingerDrawing(),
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
	private fileBacklinks: FileBacklink[] = [];
	private sidebar: AnnotationSidebar | null = null;
	private selectorRecords: AnnotationSelectorRecord[] = [];
	private selectorError: string | undefined;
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
	private areaToolButton: HTMLButtonElement | null = null;
	private areaCaptureEnabled = false;
	private selectedArea: string | null = null;
	private suppressAreaMouseUp = false;
	private areaGesture: AreaGesture | null = null;
	private areaOverlays: AreaOverlay[] = [];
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
		this.fileBacklinks = [];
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
		// Overlapping unloads can clear the session while this one waits for its flush.
		const ink = this.htmlInk;
		if (ink) {
			await ink.flush().catch(() => false);
			ink.dispose();
			if (this.htmlInk === ink) {
				this.htmlInk = null;
				this.htmlInkPath = "";
			}
		}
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
		this.createAreaToolButton();
		this.createHighlightControls();
		this.ensureHtmlInk();
		this.notePlacementStatus = this.contentEl.createDiv({
			cls: "hpp-note-placement-status",
			attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" },
		});
		const documentEl = this.contentEl.createDiv({ cls: "hpp-document" });
		this.outlinePanel = createOutlinePanel(documentEl, {
			label: "Table of contents",
			onSelect: (node) => this.goToOutlineNode(node),
			emptyText: "No headings found.",
		});
		this.outlinePanel.element.classList.add("hpp-outline-panel");
		this.outlineActiveTracker = createOutlineActiveTracker(this.outlinePanel);
		this.thumbnailsPanel = createHtmlThumbnails(documentEl, {
			sourceFrame: () => this.frame,
			onNavigate: () => this.updateSidebarPositions(),
		});
		this.thumbnailsPanel.element.classList.add("hpp-html-thumbnails");
		this.frame = this.createSnapshotFrame(documentEl, "hpp-frame");
		this.outlineSidebar = createOutlineSidebarController({
			thumbnailsVisible: () => !!this.thumbnailsPanel?.visible,
			tocVisible: () => !!this.outlinePanel?.visible,
			showThumbnails: () => { this.thumbnailsPanel?.show(); },
			hideThumbnails: () => { this.thumbnailsPanel?.hide(); },
			showToc: () => {
				const panel = this.outlinePanel;
				if (!panel) return;
				panel.show();
				this.refreshOutline();
				this.updateOutlineActive();
				panel.revealActive();
			},
			hideToc: () => { this.outlinePanel?.hide(); },
			onChange: () => {
				this.toolbarState.thumbnailsVisible = !!this.thumbnailsPanel?.visible;
				this.toolbarState.outlinePanelVisible = !!this.outlinePanel?.visible;
				this.updateTopToolbarState();
			},
		});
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
		this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
			if (leaf === this.leaf) return;
			if (this.toolbarState.selectedHighlight || this.selectedArea) this.dismissAnnotationPopups();
			this.dismissSnapshotMenu?.();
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
		this.outlineSidebar = null;
		this.outlineActiveTracker = null;
		this.outlinePanel?.destroy();
		this.outlinePanel = null;
		this.thumbnailsPanel?.destroy();
		this.thumbnailsPanel = null;
		this.outlineNodes = [];
		this.sidebar?.element.remove();
		this.sidebar = null;
		this.contentEl.removeClass("hpp-sidebar-open");
		await super.onClose();
	}

	private refreshOutline(): void {
		const doc = this.frameReady ? this.frame?.contentDocument : null;
		this.outlineNodes = doc ? buildHtmlOutline(doc) : [];
		this.outlinePanel?.setNodes(this.outlineNodes, {
			sourceLabel: this.outlineNodes.length ? "Page headings" : "",
			emptyText: "No headings found.",
		});
		this.outlineActiveTracker?.reset();
		this.updateOutlineActive();
	}

	private updateOutlineActive(): void {
		if (!this.outlinePanel?.visible) return;
		const doc = this.frame?.contentDocument;
		if (!doc || !this.outlineNodes.length) {
			this.outlineActiveTracker?.sync(null);
			return;
		}
		this.outlineActiveTracker?.sync(currentHtmlOutlineNode(this.outlineNodes, doc));
	}

	private updateSidebarPositions(): void {
		this.updateOutlineActive();
		if (this.thumbnailsPanel?.visible) this.thumbnailsPanel.updateIndicator();
	}

	private goToOutlineNode(node: OutlineNode<HTMLElement>): void {
		const doc = this.frame?.contentDocument;
		if (!doc || !navigateToHtmlOutlineNode(node, doc)) return;
		this.outlinePanel?.setActive(node);
	}

	public toggleAnnotationSidebar(): void {
		if (!this.sidebar) return;
		const open = !isAnnotationSidebarVisible(this.sidebar.element);
		setAnnotationSidebarVisible(this.sidebar.element, open);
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
				if (!element || !id || event.button !== 0 ||
					resolveLinkedHighlightInteraction({
						gesture: "click",
						tool: this.linkedHighlightTool(doc),
						hasSavedHighlight: true,
						hasBacklink: false,
						annotationsVisible: this.toolbarState.annotationsVisible,
					}) !== "actions") return;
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
				if (!element || !id || resolveLinkedHighlightInteraction({
					gesture: "context-menu",
					tool: this.linkedHighlightTool(doc),
					hasSavedHighlight: true,
					hasBacklink: false,
					annotationsVisible: this.toolbarState.annotationsVisible,
				}) !== "menu") return;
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
				if (this.notePlacement) return;
				const element = findHighlight(event.target);
				if (element) {
					if (event.relatedTarget instanceof doc.defaultView!.Node && element.contains(event.relatedTarget)) return;
					this.flashLinkedNote(element, false);
					return;
				}
				const target = event.target as Element | null;
				const anchor = target && typeof target.closest === "function"
					? target.closest<HTMLElement>("[data-single-file-note-refs]") : null;
				if (!anchor || anchor.closest(".single-file-highlight")) return;
				if (event.relatedTarget instanceof doc.defaultView!.Node && anchor.contains(event.relatedTarget)) return;
				this.flashUnlinkedNoteForAnchor(anchor);
			};
			doc.addEventListener("click", onClick, true);
			const onTap = (event: Event): void => {
				const pointer = (event as CustomEvent<PointerEvent>).detail;
				if (!findHighlight(pointer.target)) return;
				onClick(pointer);
				if (pointer.defaultPrevented) event.preventDefault();
			};
			doc.addEventListener(HIGHLIGHT_TAP_EVENT, onTap, true);
			doc.addEventListener("mouseover", onMouseover, true);
			doc.addEventListener("contextmenu", onContextMenu, true);
			doc.addEventListener("keydown", onKeydown, true);
			const onResize = (): void => {
				if (this.toolbarState.selectedHighlight?.element.ownerDocument === doc) this.drawSelectedHighlightRegion();
			};
			doc.defaultView?.addEventListener("resize", onResize);
			const frameWin = doc.defaultView;
			const stopHold = frameWin ? this.plugin.trackLinkedMarkPeek?.(frameWin) ?? null : null;
			const peekWindow = frameWin ? registerKeyboardPeekWindow(this.app, frameWin) : null;
			this.highlightDocuments.add(doc);
			this.frameCleanups.push(() => {
				doc.removeEventListener("click", onClick, true);
				doc.removeEventListener(HIGHLIGHT_TAP_EVENT, onTap, true);
				doc.removeEventListener("mouseover", onMouseover, true);
				doc.removeEventListener("contextmenu", onContextMenu, true);
				doc.removeEventListener("keydown", onKeydown, true);
				doc.defaultView?.removeEventListener("resize", onResize);
				stopHold?.();
				peekWindow?.unregister();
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
		if (!frameRect) return;
		showHighlightToolbar(toolbar, this.contentEl, frameRect, {
			left: frameRect.left + rect.left, top: frameRect.top + rect.top, bottom: frameRect.top + rect.bottom,
		}, this.plugin.settings, this.highlightActions(element, id), (menu, position) => this.showSnapshotMenu(menu, position),
		() => this.clearSelectedHighlight());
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

	private drawSelectedHighlightRegion(): void {
		const selected = this.toolbarState.selectedHighlight;
		if (!selected) return;
		const doc = selected.element.ownerDocument;
		const rects = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight.hpp-selected-highlight"))
			.flatMap((fragment) => Array.from(fragment.getClientRects()))
			.filter((rect) => rect.width > 0 && rect.height > 0);
		drawSelectedHighlightRegion(doc, rects, targetHighlightColor(this.containerEl));
	}

	private clearSelectedHighlight(): void {
		const selected = this.toolbarState.selectedHighlight;
		if (selected) {
			const doc = selected.element.ownerDocument;
			for (const fragment of Array.from(doc.querySelectorAll<HTMLElement>(
				".single-file-highlight.hpp-selected-highlight",
			))) fragment.classList.remove("hpp-selected-highlight");
			clearSelectedHighlightRegion(doc);
		}
		this.toolbarState.selectedHighlight = null;
		this.selectedArea = null;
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
			if (event.key === "Escape" && this.selectedArea && !event.isComposing) {
				event.preventDefault();
				event.stopPropagation();
				this.dismissAnnotationPopups();
				return;
			}
			if (this.areaCaptureEnabled && event.key === "Escape" && !event.isComposing) {
				event.preventDefault();
				event.stopPropagation();
				this.setAreaCaptureMode(false);
				return;
			}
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
		const onHostPointerDown = (event: PointerEvent): void => {
			if (!this.selectedArea || !(event.target instanceof hostDocument.defaultView!.Node)) return;
			if (event.target instanceof hostDocument.defaultView!.Element && event.target.closest(".menu")) return;
			if (!this.annotationToolbar?.contains(event.target) && event.target !== this.frame) this.dismissAnnotationPopups();
		};
		hostDocument.addEventListener("keydown", onHostKeydown);
		hostDocument.addEventListener("pointerdown", onHostPointerDown, true);
		this.hostKeydownCleanup = () => {
			hostDocument.removeEventListener("keydown", onHostKeydown);
			hostDocument.removeEventListener("pointerdown", onHostPointerDown, true);
		};
	}

	private updateNoteMargin(refreshMetadata = true): void {
		const frame = this.frame;
		const doc = frame?.contentDocument;
		const parent = frame?.parentElement;
		if (!frame || !doc || !parent) return;
		if (!refreshMetadata && !this.noteMargin) return;
		const notes = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"));
		if (!refreshMetadata && !notes.length) {
			if (this.noteMargin && !this.noteMargin.hidden) this.noteMargin.hidden = true;
			return;
		}
		if (refreshMetadata) this.refreshNoteAnchorTint();
		if (!this.noteMargin && notes.length) {
			this.noteMargin = parent.createDiv({ cls: "hpp-note-margin", attr: { "data-hpp-ui": "" } });
		}
		const margin = this.noteMargin;
		const collapsed = notes.filter((host) => host.shadowRoot?.querySelector(".note-collapsed"));
		if (refreshMetadata) {
			for (const host of notes) {
				host.toggleAttribute("data-hpp-annotations-hidden", !this.toolbarState.annotationsVisible);
				host.toggleAttribute("data-hpp-note-in-margin", !!margin && collapsed.includes(host));
				const header = host.shadowRoot?.querySelector<HTMLElement>("header");
				if (header) setTooltip(header, `Move or collapse note: ${this.nativeNotePreview(host)}`);
			}
		}
		if (!margin) return;
		if (frame.nextElementSibling !== margin) frame.after(margin);
		const marginHidden = !this.toolbarState.annotationsVisible || !collapsed.length;
		if (margin.hidden !== marginHidden) margin.hidden = marginHidden;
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
		const items: NotePinLayoutItem[] = [];
		for (const { host, top } of positions) {
			const id = host.dataset.noteId;
			if (!id) continue;
			let pin = this.notePins.get(id);
			if (!pin) {
				const updateDirection = (): void => {
					const live = this.nativeNoteById(id);
					if (live) this.updateNotePinDirection(notePin, live);
				};
				const live = (): HTMLElement | undefined => this.nativeNoteById(id);
				const notePin: HTMLButtonElement = createNotePin(margin, id, {
					open: () => this.openNativeNoteFromPin(id, notePin),
					hoverChanged: (hovered) => {
						if (hovered) this.hoveredNotePin = notePin;
						else if (this.hoveredNotePin === notePin) this.hoveredNotePin = null;
						updateDirection();
						this.refreshNotePinAnchorOutline();
					},
					focusChanged: (focused) => {
						if (focused) this.focusedNotePin = notePin;
						else if (this.focusedNotePin === notePin) this.focusedNotePin = null;
						this.refreshNotePinAnchorOutline();
					},
					menu: (event) => this.openNoteContextMenu(id, event, false),
					remove: () => { const host = live(); if (host) void this.deleteNativeNote(host); },
					move: () => { const host = live(); if (host) this.startNotePlacement(host.ownerDocument, id); },
					escape: () => this.frame?.focus(),
					placing: () => { const host = live(); return !host || this.notePlacement?.doc === host.ownerDocument; },
				});
				pin = notePin;
				this.notePins.set(id, notePin);
			}
			const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
			if (refreshMetadata) {
				const color = HIGHLIGHT_PALETTE.find((entry) => panel?.classList.contains(`note-${entry.name}`))?.name ?? DEFAULT_COLOR;
				paintNotePin(pin, color, noteThemeOf(this.containerEl), this.nativeNotePreview(host), this.notePinLabel(host));
			}
			const direction = this.updateNotePinDirection(pin, host);
			items.push({
				pin, top, direction, label: this.nativeNotePreview(host),
				kind: this.highlightForNote(host) ? "highlight" : nativeNoteAnchor(host).localName === "img" ? "image" : "paragraph",
			});
		}
		placeGroupedNotePins(margin, items, fitNoteMargin(margin, frameRect));
		if (refreshMetadata) this.refreshNotePinAnchorOutline();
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

	private updateNotePinDirection(pin: HTMLElement, host: HTMLElement): Direction | null {
		let direction: Direction | null = null;
		const win = host.ownerDocument.defaultView;
		const highlight = this.highlightForNote(host);
		if (win && !this.notePlacement && this.toolbarState.annotationsVisible) {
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
		setNotePinIcon(pin, direction, highlight ? "highlight" : nativeNoteAnchor(host).localName === "img" ? "image" : "paragraph");
		return direction;
	}

	private notePinLabel(host: HTMLElement): string {
		const highlight = this.highlightForNote(host);
		if (!highlight) return notePinLabel({ kind: nativeNoteAnchor(host).localName === "img" ? "image" : "paragraph" });
		const id = highlight.dataset.singlefileHighlightId;
		const text = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		)).filter((fragment) => fragment.dataset.singlefileHighlightId === id)
			.map((fragment) => fragment.textContent ?? "")
			.join("");
		return notePinLabel({ kind: "highlight", text });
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
		style.textContent = NOTE_PIN_FOCUS_CSS;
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

	private openNativeNoteFromPin(id: string, pin: HTMLElement): void {
		const host = this.nativeNoteById(id);
		if (!host) {
			this.openNativeNote(id);
			return;
		}
		const direction = pin.getAttribute("data-hpp-linked-highlight-direction") ??
			pin.getAttribute("data-hpp-note-anchor-direction");
		if (direction) this.revealPinnedNoteTarget(host);
		this.openNativeNote(id);
		if (direction) this.flashPinnedNoteTarget(host);
	}

	private revealPinnedNoteTarget(host: HTMLElement): void {
		const highlight = this.highlightForNote(host);
		const target = this.notePinTargets(host, highlight)[0];
		target?.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
	}

	private flashPinnedNoteTarget(host: HTMLElement): void {
		// Linked highlight notes already flash their highlight when they open; unlinked anchors have no such path.
		if (this.highlightForNote(host)) return;
		const color = this.nativeNoteColor(host.dataset.noteId ?? "") ?? DEFAULT_COLOR;
		const theme = noteThemeOf(this.containerEl);
		for (const target of this.notePinTargets(host, undefined)) {
			animateNoteFlash(target, getHighlightColor(color, theme), LINKED_FLASH_DURATION);
		}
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
		const highlight = this.highlightForNote(host);
		addNoteMenuItems(menu, {
			open: () => this.openNativeNote(id),
			copyLink: () => void this.copyNativeNoteLink(id),
			goToHighlight: highlight ? () => this.flashHighlightForNote(host, true, 3500) : undefined,
			addCategories: (categories) => this.addCategoryItems(categories, this.nativeNoteColor(id) ?? undefined,
				(color) => void this.changeNativeNoteColor(id, color)),
			move: () => this.startNotePlacement(host.ownerDocument, id),
			remove: () => void this.deleteNativeNote(host),
		});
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
		// Obsidian's menu closes on outside clicks in its own document only; clicks in the snapshot frame never reach it.
		const frameDoc = this.frame?.contentDocument;
		const onFrameMousedown = (): void => dismiss();
		for (const doc of documents) doc.addEventListener("keydown", onKeydown, true);
		frameDoc?.addEventListener("mousedown", onFrameMousedown, true);
		this.dismissSnapshotMenu = dismiss;
		menu.onHide(() => {
			for (const doc of documents) doc.removeEventListener("keydown", onKeydown, true);
			frameDoc?.removeEventListener("mousedown", onFrameMousedown, true);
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
		addHighlightCategories(menu, this.contentEl.ownerDocument, current,
			(color) => getHighlightSlotLabel(this.plugin.settings, color), onPick, heading);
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
		const menu = new Menu();
		addNoteTextMenuItems(menu, textarea, this.noteClipboard(textarea));
		const rect = textarea.getBoundingClientRect();
		this.showSnapshotMenu(menu, { x: rect.left, y: rect.bottom });
	}

	private noteClipboard(textarea: HTMLTextAreaElement): NoteClipboard {
		return {
			copy: (text) => this.copyPlainText(text),
			paste: async () => {
				const win = ownerWindow(textarea);
				if (!win) {
					new Notice("HTML++ could not access the clipboard in this window.");
					return null;
				}
				try {
					const text = await readClipboardIn(win);
					if (text === null) new Notice("HTML++ could not access the clipboard in this window.");
					return text;
				} catch (error) {
					new Notice(`HTML++ could not paste note text: ${String(error)}`);
					return null;
				}
			},
		};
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
			const delta = noteDragScrollStep(pointerY, 0, win.innerHeight);
			if (!delta) return;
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
		let marginFrame = 0;
		const updateMargin = (): void => {
			if (marginFrame) return;
			marginFrame = win.requestAnimationFrame(() => {
				marginFrame = 0;
				this.reflowNativeNotes?.();
				this.updateNoteMargin(false);
			});
		};
		doc.addEventListener("scroll", updateMargin, true);
		win.addEventListener("resize", updateMargin);
		this.frameCleanups.push(() => {
			if (marginFrame) win.cancelAnimationFrame(marginFrame);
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
		const linked = !!(host.dataset.hppHighlightId || this.highlightForNote(host));
		// Snapshot realms do not inherit Obsidian's DOM creation helpers, so controls are created in contentEl.
		installNoteHeader(this.contentEl, shadow, header, this.nativeNotePreview(host), {
			toggle: () => this.setNativeNoteCollapsed(host, !panel.classList.contains("note-collapsed")),
			collapse: () => this.setNativeNoteCollapsed(host, true),
			remove: () => void this.deleteNativeNote(host),
			move: () => this.startNotePlacement(host.ownerDocument, host.dataset.noteId),
			nudge: (dx, dy) => {
				panel.style.left = `${parseFloat(panel.style.left) + dx}px`;
				panel.style.top = `${parseFloat(panel.style.top) + dy}px`;
				host.dataset.noteOffsetX = String(Number(host.dataset.noteOffsetX ?? 0) + dx);
				host.dataset.noteOffsetY = String(Number(host.dataset.noteOffsetY ?? 0) + dy);
				this.handleNoteControllerUpdate(host.ownerDocument, host);
			},
			placing: () => this.notePlacement?.doc === host.ownerDocument,
			showHighlight: linked ? () => {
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
			} : undefined,
		});
		this.installNativeNoteHeaderGesture(host, header, panel);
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
		let dispatchingMouseStart = false;
		let dispatchingTouchStart = false;
		const clearGesture = installNoteHeaderGesture(header, {
			toggle: () => this.setNativeNoteCollapsed(host, !panel.classList.contains("note-collapsed")),
			passThrough: (event) => {
				if (event.type === "mousedown" && dispatchingMouseStart) {
					dispatchingMouseStart = false;
					return true;
				}
				if (event.type === "touchstart" && dispatchingTouchStart) {
					dispatchingTouchStart = false;
					return true;
				}
				return false;
			},
			// SingleFile owns the move: replay the original start event, then the first move.
			beginMouseDrag: (startX, startY, event) => {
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
			},
			beginTouchDrag: (startEvent, event) => {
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
			},
		});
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
		const label = getHighlightSlotLabel(this.plugin.settings, this.nativeNoteColor(id) ?? DEFAULT_COLOR);
		updateNoteCategoryChip(header, !!this.highlightForNote(host), label,
			(chip) => this.openNativeNoteCategoryMenu(host, chip));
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
					id, token: newNoteDraftToken(), persisted: null,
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

	/** Saves pending note edits before the app quits, so a debounced autosave is not lost. */
	public flushNotesBeforeQuit(): Promise<void> {
		return this.flushNoteDrafts();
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
		showHighlightMenu(this.contentEl.ownerDocument, this.plugin.settings, this.highlightActions(element, id),
			(menu, position) => this.showSnapshotMenu(menu, position), { x, y });
	}

	private openAreaActions(area: SavedAreaAnnotation, overlay: HTMLElement): void {
		const doc = this.frame?.contentDocument;
		const toolbar = this.annotationToolbar;
		const frameRect = this.frame?.getBoundingClientRect();
		if (!doc?.body || !toolbar || !frameRect || !resolveAreaMarker(doc.body, area)) {
			new Notice("HTML++ could not resolve this saved area in the snapshot.");
			return;
		}
		const rect = overlay.getBoundingClientRect();
		this.clearSelectedHighlight();
		this.selectedArea = area.id;
		showHighlightToolbar(toolbar, this.contentEl, frameRect, {
			left: frameRect.left + rect.left, top: frameRect.top + rect.top, bottom: frameRect.top + rect.bottom,
		}, this.plugin.settings, this.areaActions(area), (menu, position) => this.showSnapshotMenu(menu, position),
		() => this.clearSelectedHighlight());
	}

	private areaActions(area: SavedAreaAnnotation): HighlightActions {
		const doc = this.frame?.contentDocument;
		const resolved = doc?.body ? resolveAreaMarker(doc.body, area) : null;
		return {
			kind: "area",
			color: area.color,
			label: (color) => getHighlightSlotLabel(this.plugin.settings, color),
			recolor: (color) => void this.recolorArea(area.id, color),
			noteLabel: "Add note to anchor",
			note: () => { if (resolved) void this.placeEditorNote(resolved.anchor); },
			copy: (preset) => this.copyAreaLink(area, preset),
			copyText: () => {},
			remove: () => void this.deleteArea(area.id),
		};
	}

	private async copyAreaLink(area: SavedAreaAnnotation, preset?: LinkTemplatePreset): Promise<boolean> {
		const doc = this.frame?.contentDocument;
		if (!doc?.body || !resolveAreaMarker(doc.body, area)) {
			new Notice("The saved area or its crop metadata is no longer available.");
			return false;
		}
		try {
			const subpath = buildAnnotationSubpath({ type: "area", ...area });
			const copied = await this.copyAnnotationLink(
				subpath, `Area ${area.id}`, area.color, area.id, preset ?? "destination",
				preset === undefined, preset === undefined,
			);
			new Notice(copied ? "Area link copied." : "HTML++ could not access the clipboard in this window.");
			return copied;
		} catch (error) {
			new Notice("HTML++ could not copy the area link: " + String(error));
			return false;
		}
	}

	private async recolorArea(id: string, color: HighlightColorName): Promise<void> {
		const saved = await this.saveNativeEditor((source, recordPatches) => patchAreaColor(source, id, color, recordPatches));
		this.annotationToolbar?.hide();
		new Notice(saved ? `Area changed to ${color} and saved.` : "The area could not be recolored.");
	}

	private async deleteArea(id: string): Promise<void> {
		const saved = await this.saveNativeEditor((source, recordPatches) => patchDeleteArea(source, id, recordPatches));
		this.annotationToolbar?.hide();
		new Notice(saved ? "Area deleted and saved." : "The area could not be deleted.");
	}

	private highlightActions(element: HTMLElement, id: string): HighlightActions {
		const attachedNoteId = this.findNativeNoteForHighlight(element)?.dataset.noteId;
		const linking = this.backlinksForHighlight(element, id);
		return {
			color: HIGHLIGHT_SLOT_ORDER.find((slot) => element.classList.contains(`single-file-highlight-${slot}`)) ?? DEFAULT_COLOR,
			label: (color) => getHighlightSlotLabel(this.plugin.settings, color),
			recolor: (color) => this.annotationActions.recolor({ element, id }, color),
			noteLabel: attachedNoteId ? "Open attached note" : "Add note",
			note: () => this.annotationActions.attachedNote({ element, id }),
			copyNote: attachedNoteId ? () => void this.copyNativeNoteLink(attachedNoteId) : undefined,
			linkingNotes: linking.map((source) => ({
				path: source.sourcePath,
				label: linking.length === 1 ? "Open linking note" : `Open linking note: ${markdownReferenceLabel(source)}`,
				open: () => this.openBacklink(source),
			})),
			copy: (preset) => preset === undefined
				? this.copyNativeHighlightLink(element, id)
				: this.copyNativeHighlightLink(element, id, preset),
			copyText: () => {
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
			},
			addSelectionActions: (menu) => {
				const selection = element.ownerDocument.defaultView?.getSelection();
				if (selection && !selection.isCollapsed && selection.rangeCount &&
					element.contains(selection.getRangeAt(0).startContainer) &&
					element.contains(selection.getRangeAt(0).endContainer)) {
					this.addDeleteSelectedAnnotationsItem(menu, element.ownerDocument, selection.getRangeAt(0).cloneRange());
				}
			},
			remove: () => this.annotationActions.deleteHighlight({ element, id }),
		};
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
		return notePreview(host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "", host.dataset.noteId ?? "");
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

	private flashUnlinkedNoteForAnchor(anchor: HTMLElement): void {
		if (!this.toolbarState.annotationsVisible || this.notePlacement ||
			this.plugin.settings.flashUnlinkedNoteOnHover === false) return;
		for (const id of splitNativeNoteRefs(anchor.getAttribute("data-single-file-note-refs") ?? "")) {
			const host = this.nativeNoteById(id);
			if (!host || host.dataset.hppHighlightId || this.highlightForNote(host)) continue;
			this.animateLinkedNote(host, LINKED_FLASH_DURATION);
			return;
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
		if (this.noteMargin && target.parentElement === this.noteMargin) revealNotePinInMargin(this.noteMargin, target);
		this.noteFlashAnimation?.cancel();
		this.noteFlashAnimation = animateNoteFlash(target, targetHighlightColor(this.containerEl), duration);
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

	private async copyNativeHighlightLink(element: HTMLElement, id: string, preset?: LinkTemplatePreset): Promise<boolean> {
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
			return copied;
		} catch (error) {
			new Notice("HTML++ could not copy the highlight link: " + String(error));
			return false;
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
		const theme = this.contentEl.ownerDocument.body.classList.contains("theme-dark")
			? "dark"
			: "light";
		mountHighlightPickerButtons(this.selectionToolbar, this.plugin.settings, theme,
			(color) => void this.annotationActions.highlight(color));
		this.updateTopToolbarState();
	}

	private installToolbarNoteDrag(): void {
		const button = this.toolbar?.note;
		if (!button) return;
		this.toolbarDragCleanup = installToolbarNoteDrag<HTMLElement>(button, {
			owner: this.contentEl,
			start: () => {
				this.startNotePlacement();
				return !!this.notePlacement;
			},
			active: () => !!this.notePlacement,
			placing: () => !!this.notePlacement?.placing,
			targetAt: (event) => {
				const placement = this.notePlacement;
				const rect = this.frame?.getBoundingClientRect();
				if (!placement || !rect) return null;
				const x = event.clientX - rect.left;
				const y = event.clientY - rect.top;
				if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;
				return noteAnchorForPoint(placement.doc, placement.candidates,
					placement.doc.elementFromPoint(x, y), x, y);
			},
			update: (target) => this.updateNotePlacementTarget(target, false),
			place: (target) => void this.placeEditorNote(target),
			cancel: () => this.cancelNotePlacement(),
		});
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
		const menu = buildLinkFormatMenu(this.contentEl.ownerDocument, settings, {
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
		}, {
			format: (preset) => void this.updateCopySetting("linkTemplatePreset", preset),
			automation: (key) => void this.updateCopySetting(key, settings[key] !== true),
		});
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
		if (this.plugin.refreshCopyControls) this.plugin.refreshCopyControls();
		else this.updateTopToolbarState();
		try {
			await this.plugin.saveSettings?.();
		} catch (error) {
			new Notice("HTML++ could not save the copy setting: " + String(error));
		}
	}

	private updateTopToolbarState(): void {
		if (this.htmlInk) {
			const inkState = this.htmlInk.getToolbarState();
			this.toolbarState.inkState = inkState;
			this.toolbarState.inkTool = inkState.tool;
			this.toolbarState.inkColor = inkState.tool === "marker" ? undefined : inkState.color;
			this.toolbarState.inkWidth = inkState.width;
			this.toolbarState.fingerDrawing = inkState.fingerDrawing;
		}
		this.toolbar?.setInkPresets(this.plugin.settings.inkPresets ?? []);
		this.toolbar?.update(!!this.notePlacement);
		if (this.areaCaptureEnabled) {
			this.toolbar?.element.querySelector<HTMLButtonElement>('[data-action="pointer"]')?.setAttribute("aria-pressed", "false");
		}
	}

	private ensureHtmlInk(): void {
		const path = this.file?.path ?? "";
		if (this.htmlInk && this.htmlInkPath === path && path) return;
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		this.htmlInk?.dispose();
		this.htmlInk = new HtmlInkSession({
			popupOwner: { app: this.app, leaf: this.leaf },
			enabled: () => !Platform.isMobile && !!this.frame?.contentDocument && !!this.file && this.frameReady,
			frame: () => {
				const frame = this.frame;
				const doc = frame?.contentDocument;
				const win = frame?.contentWindow;
				return frame && doc?.body && win ? { frame, doc, win } : null;
			},
			zoom: (factor, point) => this.snapshotZoomer.zoomBy(factor, point),
			regionActive: () => this.areaCaptureEnabled,
			textHighlightActive: () => this.toolbarState.highlightMode && !this.notePlacement && !this.toolbarState.cleanupMode,
			cancelRegion: () => this.cancelAreaGesture(),
			save: (records) => this.saveNativeEditor((source, recordPatches) => {
				const doc = this.frame?.contentDocument;
				if (!doc) throw new Error("The snapshot frame is unavailable.");
				return patchHtmlInk(source, doc, records, recordPatches);
			}, undefined, true, undefined, true),
			settings: this.plugin.settings,
			annotationActions: (strokes) => this.htmlInkAnnotationActions(strokes),
			copyLink: async (strokeIds, preset) => {
				const ids = [...new Set(strokeIds)].sort();
				const id = ids[0];
				if (!id) return false;
				const copied = await this.copyAnnotationLink(buildAnnotationSubpath({ type: "ink", id, strokes: ids }), "Ink annotation", DEFAULT_COLOR, id, preset);
				new Notice(copied ? "Drawing link copied." : "HTML++ could not access the clipboard in this window.");
				return copied;
			},
			onToolState: (state: InkToolbarState) => {
				this.toolbarState.inkState = state;
				this.updateTopToolbarState();
			},
			onHistoryChange: () => this.updateTopToolbarState(),
		});
		this.htmlInkPath = path;
		this.htmlInk.notifyTool();
	}

	private exitInkTool(): void {
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		this.htmlInk?.setTool("select");
	}

	private async htmlInkAnnotationActions(strokes: readonly InkStroke[]): Promise<Pick<HighlightActions, "noteLabel" | "note" | "copyNote" | "linkingNotes">> {
		const file = this.file;
		const doc = this.frame?.contentDocument;
		const ids = [...new Set(strokes.map((stroke) => stroke.id))].sort();
		if (!file || !doc || !ids.length) throw new Error("The selected HTML drawing is unavailable.");
		const findNote = (): HTMLElement | undefined => Array.from(doc.querySelectorAll<HTMLElement>("single-file-note[data-hpp-ink-ids]"))
			.find((host) => host.dataset.hppInkIds?.split(/\s+/).some((id) => ids.includes(id)));
		const noteId = findNote()?.dataset.noteId;
		const linking = new Map<string, MarkdownReferenceSource>();
		for (const link of collectLinkOccurrences(this.app, linkingMarkdownFiles(this.app, file))) {
			if (link.destination?.path !== file.path) continue;
			const parsed = parseAnnotationSubpath(link.subpath);
			if (parsed?.type !== "ink" || ![parsed.id, ...(parsed.strokes ?? [])].some((id) => ids.includes(id))) continue;
			if (!linking.has(link.source.path)) linking.set(link.source.path, {
				sourcePath: link.source.path, reference: link.reference, occurrence: link.occurrence, matchCount: link.matchCount,
			});
		}
		const addOrOpen = async (): Promise<void> => {
			if (this.file !== file || this.frame?.contentDocument !== doc) throw new Error("The snapshot changed before the drawing note opened.");
			const existing = findNote()?.dataset.noteId;
			if (existing) {
				await this.focusNativeNote(existing);
				return;
			}
			const Parser = doc.defaultView?.DOMParser;
			if (!Parser) throw new Error("The snapshot's containing window is unavailable.");
			const saved = new Parser().parseFromString(this.sourceHtml, "text/html");
			const svg = Array.from(saved.querySelectorAll<SVGSVGElement>("svg[data-hpp-ink-id]"))
				.find((element) => element.dataset.hppInkId === ids[0]);
			const anchorId = svg?.parentElement?.dataset.hppInkAnchor;
			const anchor = Array.from(doc.querySelectorAll<HTMLElement>("[data-hpp-ink-anchor]"))
				.find((element) => !!anchorId && element.dataset.hppInkAnchor === anchorId);
			if (!anchor || !anchor.dataset.hppInkAnchor || anchor.closest("[data-hpp-ui]")) {
				throw new Error("The selected drawing has no saved note anchor.");
			}
			let createdId = "";
			const written = await this.saveNativeEditor(
				(source, recordPatches) => patchNewNote(source, doc, undefined, recordPatches,
					nativeNoteInitialPosition(anchor), anchor, (id) => { createdId = id; }, DEFAULT_COLOR, ids),
				undefined, true, canRetryCreation,
			);
			if (!written) throw new Error("The drawing note could not be saved.");
			await this.focusNativeNote(createdId);
			new Notice("Note added to the drawing and saved.");
		};
		return {
			noteLabel: noteId ? "Note" : "Add note",
			note: () => { void addOrOpen().catch((error: unknown) => new Notice("HTML++ could not open the drawing note: " + String(error), 0)); },
			copyNote: noteId ? () => void this.copyNativeNoteLink(noteId) : undefined,
			linkingNotes: [...linking.values()].map((source) => ({
				path: source.sourcePath,
				label: linking.size === 1 ? "Open linking note" : `Open linking note: ${markdownReferenceLabel(source)}`,
				open: () => openMarkdownReferenceSource(this.app, source, ownerWindow(this.contentEl)),
			})),
		};
	}

	private selectInkPreset(preset: InkPreset, index: number): void {
		const ink = this.htmlInk;
		if (!ink) return;
		this.setAreaCaptureMode(false);
		this.stopCleanupMode(false);
		this.clearNotePlacement(false);
		this.setHighlightMode(false);
		this.clearSelectedHighlight();
		this.setSelectionToolbarVisible(false);
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		if (preset.tool === "highlight") {
			this.annotationActions.selectColor(preset.color, true);
			return;
		}
		if (preset.tool === "pen") ink.setPen(preset.color, preset.width, index);
		else ink.setMarker(preset.color, preset.width, index);
	}

	private selectInkPen(name: InkColorName, anchor: HTMLElement): void {
		const ink = this.htmlInk;
		if (!ink) return;
		this.setAreaCaptureMode(false);
		this.stopCleanupMode(false);
		this.clearNotePlacement(false);
		this.setHighlightMode(false);
		this.clearSelectedHighlight();
		this.setSelectionToolbarVisible(false);
		if (ink.getTool() === "pen" && ink.getColorName() === name) {
			if (this.closeInkWidth) {
				this.closeInkWidth();
				this.closeInkWidth = null;
			} else {
				this.closeInkWidth = openInkWidthPopover(anchor, ink.getWidth(), (width) => {
					this.closeInkWidth = null;
					ink.setWidth(width);
				});
			}
			return;
		}
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		ink.setPen(name);
	}

	private selectInkTool(tool: "marker" | "eraser" | "lasso"): void {
		const ink = this.htmlInk;
		if (!ink) return;
		this.setAreaCaptureMode(false);
		this.stopCleanupMode(false);
		this.clearNotePlacement(false);
		this.setHighlightMode(false);
		this.clearSelectedHighlight();
		this.setSelectionToolbarVisible(false);
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		ink.setTool(tool);
	}

	refreshCopyControls(): void {
		this.updateTopToolbarState();
	}

	private setCleanupMode(mode: "remove" | "keep"): void {
		this.setAreaCaptureMode(false);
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

	private beginAreaGesture(doc: Document, event: PointerEvent): void {
		const target = event.target instanceof doc.defaultView!.HTMLElement ? event.target : null;
		const anchor = target && doc.body.contains(target) &&
			!target.closest("[data-hpp-ui], single-file-note, template")
			? target : doc.body;
		if (!anchor) {
			new Notice("Choose a visible snapshot element as the area anchor.");
			return;
		}
		const overlay = doc.createElement("div");
		overlay.dataset.hppAreaSelection = "";
		overlay.dataset.hppUi = "";
		styleAreaSelection(overlay, this.toolbarState.activeHighlightColor,
			this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light");
		doc.documentElement.append(overlay);
		this.areaGesture = {
			doc, anchor, pointerId: event.pointerId,
			start: { x: event.clientX, y: event.clientY },
			current: { x: event.clientX, y: event.clientY }, overlay,
		};
		try { target?.setPointerCapture?.(event.pointerId); } catch { /* The pointer can still complete on the frame document. */ }
		this.drawAreaGesture();
	}

	private async finishAreaGesture(doc: Document, event: PointerEvent): Promise<void> {
		const gesture = this.areaGesture;
		if (!gesture || gesture.doc !== doc || gesture.pointerId !== event.pointerId) return;
		event.preventDefault();
		event.stopPropagation();
		gesture.current = { x: event.clientX, y: event.clientY };
		this.cancelAreaGesture();
		this.suppressAreaMouseUp = true;
		const width = Math.abs(event.clientX - gesture.start.x);
		const height = Math.abs(event.clientY - gesture.start.y);
		if (width < 4 || height < 4) {
			new Notice("The selected area is too small.");
			return;
		}
		const layoutWidth = doc.documentElement.clientWidth || doc.documentElement.scrollWidth;
		if (!layoutWidth) {
			new Notice("HTML++ could not measure the snapshot layout width.");
			return;
		}
		try {
			const rect = captureAreaRect(gesture.anchor, gesture.start, gesture.current);
			let created: SavedAreaAnnotation | undefined;
			const saved = await this.saveNativeEditor((source, recordPatches) => patchNewArea(
				source, doc, gesture.anchor,
				{ rect, layoutWidth, color: this.toolbarState.activeHighlightColor },
				(area) => { created = area; }, recordPatches,
			), undefined, true, canRetryCreation);
			if (!saved || !created) return;
			await this.waitForFrameReady();
			const currentDocument = this.frame?.contentDocument;
			const resolved = currentDocument?.body ? resolveAreaMarker(currentDocument.body, created) : null;
			const overlay = this.areaOverlays.find((item) => item.area.id === created!.id)?.overlay;
			if (!resolved || !overlay) {
				new Notice("Area saved, but its anchor could not be resolved in the reloaded snapshot.");
				return;
			}
			this.openAreaActions(created, overlay);
			await this.copyAreaLink(created);
		} catch (error) {
			this.setAreaCaptureMode(false);
			new Notice("HTML++ could not save the selected area: " + String(error));
		}
	}

	private createAreaToolButton(): void {
		const toolbar = this.toolbar;
		if (!toolbar) return;
		const tools = toolbar.element.querySelector<HTMLElement>(".hpp-tool-group");
		const note = tools?.querySelector("[data-action='note']");
		if (!tools || !note) throw new Error("The snapshot annotation toolbar is unavailable.");
		const button = createToolbarButton(tools, {
			label: "Select a rectangle to output its embed link", icon: "crop", text: "Area", textClass: "hpp-tool-label",
			className: "hpp-tool-cell hpp-area-tool", dataAction: "area",
			action: () => this.setAreaCaptureMode(!this.areaCaptureEnabled),
		});
		button.setAttribute("aria-pressed", "false");
		note.after(button);
		this.areaToolButton = button;
		toolbar.fit();
	}

	private setAreaCaptureMode(enabled: boolean): void {
		if (enabled || this.areaCaptureEnabled || this.selectedArea) this.dismissAnnotationPopups();
		if (enabled && (!this.frameReady || !this.frame?.contentDocument)) {
			new Notice("HTML++ is still loading this snapshot.");
			return;
		}
		if (enabled) {
			this.exitInkTool();
			this.stopCleanupMode(false);
			this.clearNotePlacement(false);
			this.setHighlightMode(false);
			this.clearSelectedHighlight();
			this.setSelectionToolbarVisible(false);
		}
		this.areaCaptureEnabled = enabled;
		this.areaToolButton?.setAttribute("aria-pressed", String(enabled));
		this.areaToolButton?.setAttribute("aria-label", enabled ? "Cancel rectangular area selection" : "Select rectangular area");
		this.areaToolButton?.setAttribute("title", enabled ? "Drag in the snapshot to capture an area; Escape cancels" : "Select rectangular area");
		this.frame?.contentDocument?.documentElement?.classList.toggle("hpp-area-capture-active", enabled);
		if (!enabled) this.cancelAreaGesture();
		this.updateTopToolbarState();
	}

	private cancelAreaGesture(): void {
		this.areaGesture?.overlay.remove();
		this.areaGesture = null;
	}

	private drawAreaGesture(): void {
		const gesture = this.areaGesture;
		if (!gesture) return;
		const left = Math.min(gesture.start.x, gesture.current.x);
		const top = Math.min(gesture.start.y, gesture.current.y);
		const width = Math.abs(gesture.current.x - gesture.start.x);
		const height = Math.abs(gesture.current.y - gesture.start.y);
		positionAreaOverlay(gesture.doc, gesture.overlay, { left, top, right: left + width, bottom: top + height, width, height });
	}

	private installAreaOverlays(doc: Document): void {
		this.clearAreaOverlays();
		for (const area of readSavedAreas(doc.body)) {
			const resolved = resolveAreaMarker(doc.body, area);
			if (!resolved) continue;
			const overlay = doc.createElement("div");
			overlay.className = "hpp-saved-area";
			overlay.dataset.hppAreaOverlay = area.id;
			overlay.dataset.hppUi = "";
			overlay.setAttribute("role", "button");
			overlay.setAttribute("tabindex", "0");
			overlay.setAttribute("aria-label", `Saved area ${area.id}; open area actions`);
			overlay.title = `Saved area ${area.id}`;
			const color = getHighlightColor(area.color, "light");
			const open = (event: Event): void => {
				event.preventDefault();
				event.stopPropagation();
				this.openAreaActions(area, overlay);
			};
			const edges = {
				top: "top:0!important;left:0!important;right:0!important;height:6px!important;border-top:1px solid!important;",
				right: "right:0!important;top:0!important;bottom:0!important;width:6px!important;border-right:1px solid!important;",
				bottom: "bottom:0!important;left:0!important;right:0!important;height:6px!important;border-bottom:1px solid!important;",
				left: "left:0!important;top:0!important;bottom:0!important;width:6px!important;border-left:1px solid!important;",
			} as const;
			for (const [edge, position] of Object.entries(edges)) {
				const hit = doc.createElement("span");
				hit.dataset.hppAreaEdge = edge;
				hit.dataset.hppUi = "";
				hit.setAttribute("aria-hidden", "true");
				hit.style.cssText = `position:absolute!important;display:block!important;box-sizing:border-box!important;z-index:1!important;pointer-events:auto!important;cursor:pointer!important;background:transparent!important;touch-action:manipulation!important;${position}border-color:${color}!important;`;
				hit.addEventListener("pointerdown", (event) => event.stopPropagation());
				hit.addEventListener("click", open);
				hit.addEventListener("contextmenu", open);
				overlay.append(hit);
			}
			overlay.addEventListener("keydown", (event) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				open(event);
			});
			doc.documentElement.append(overlay);
			this.areaOverlays.push({ area, anchor: resolved.anchor, overlay });
		}
		this.refreshAreaOverlays(doc);
	}

	private refreshAreaOverlays(doc: Document): void {
		const layoutWidth = doc.documentElement.clientWidth || doc.documentElement.scrollWidth;
		for (const item of this.areaOverlays) {
			if (item.anchor.ownerDocument !== doc || !item.anchor.isConnected) {
				item.overlay.remove();
				continue;
			}
			const rect = areaClientRect(item.anchor, item.area, layoutWidth);
			positionAreaOverlay(doc, item.overlay, rect);
			item.overlay.hidden = !this.toolbarState.annotationsVisible;
		}
		this.areaOverlays = this.areaOverlays.filter((item) => item.overlay.isConnected);
	}

	private clearAreaOverlays(): void {
		for (const item of this.areaOverlays) item.overlay.remove();
		this.areaOverlays = [];
	}

	private setHighlightMode(enabled: boolean): void {
		if (enabled) this.exitInkTool();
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
		if (doc) this.refreshAreaOverlays(doc);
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
		if (root && doc) {
			const viewport = doc.defaultView!.innerWidth;
			const layout = this.snapshotLayoutWidths.get(doc) ?? { viewport, width: root.clientWidth };
			applySnapshotZoomLayout(doc, percent, layout);
			this.snapshotLayoutWidths.set(doc, layout);
			if (doc === this.frame?.contentDocument) this.linkedMarks?.setZoom(percent);
			this.reflowNativeNotes?.();
			if (this.toolbarState.selectedHighlight?.element.ownerDocument === doc) this.drawSelectedHighlightRegion();
		}
		if (this.thumbnailsPanel?.visible) this.thumbnailsPanel.refresh();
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
		if (key === "escape" && (this.toolbarState.selectedHighlight || this.selectedArea || this.selectionToolbarOpen)) {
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
		this.exitInkTool();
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
		this.setAreaCaptureMode(false);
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
		const movingColor = movingNoteId
			? this.nativeNoteById(movingNoteId)?.shadowRoot?.querySelector<HTMLElement>(".note")?.dataset.color?.replace(/^note-/, "")
			: undefined;
		const noteColor = isColorName(movingColor) ? movingColor : this.toolbarState.activeHighlightColor;
		const baseStyle = notePlacementCss(noteColor, noteThemeOf(this.containerEl));
		style.textContent = baseStyle;
		doc.head?.append(style);
		doc.documentElement.classList.add("hpp-note-placement-active");
		for (const candidate of candidates) candidate.classList.add("hpp-note-anchor-candidate");
		const label = doc.createElement("div");
		label.dataset.hppNoteTargetLabel = "true";
		label.dataset.hppNotePlacement = "true";
		label.textContent = notePlacementLabel(!!movingNoteId);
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
		this.notePlacementStatus && (this.notePlacementStatus.textContent = NOTE_PLACEMENT_PROMPT);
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
		const css = notePlacementLabelCss(placement.baseStyle, rect, placement.doc.defaultView!.innerWidth);
		if (placement.style.textContent !== css) placement.style.textContent = css;
		if (announce && this.notePlacementStatus) {
			this.notePlacementStatus.textContent = noteAnchorStatus(placement.candidates.indexOf(target), placement.candidates.length);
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
			const action = notePlacementKey(event);
			if (action?.kind === "swallow" || action?.kind === "cancel") {
				event.preventDefault();
				if (action.kind === "cancel") this.cancelNotePlacement();
				return true;
			}
			if (action?.kind === "spatial" || action?.kind === "related") {
				event.preventDefault();
				this.updateNotePlacementTarget(
					action.kind === "related"
						? relatedNoteAnchor(placement.candidates, placement.target, action.step)
						: spatialNoteAnchor(placement.candidates, placement.target, action.direction),
					true,
				);
				placement.target?.scrollIntoView({ block: "nearest", inline: "nearest" });
				this.updateNotePlacementTarget(placement.target, false);
				return true;
			}
			if (action?.kind === "place" && placement.target) {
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
		doc.documentElement.classList.toggle("hpp-area-capture-active", this.areaCaptureEnabled);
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
		applyResponsiveTitleRepair(doc);
		try {
			this.toolbarState.infobarEditable = readInfobarContentFromDocument(doc) !== null;
		} catch (error) {
			this.toolbarState.infobarEditable = false;
			new Notice("HTML++ could not inspect the SingleFile infobar: " + String(error));
		}
		this.installFrameDomHelpers(doc);
		this.installAreaOverlays(doc);
		this.ensureHtmlInk();
		this.htmlInk?.attach();
		this.bindFrameEvents(doc, win);
		this.refreshOutline();
		if (this.thumbnailsPanel?.visible) this.thumbnailsPanel.refresh();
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
		return noteCardCss(this.containerEl);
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
			"[data-hpp-area-selection] { position: absolute !important; display: block !important; box-sizing: border-box !important; z-index: 2147483645 !important; pointer-events: none !important; }",
			"[data-hpp-area-overlay] { position: absolute !important; display: block !important; box-sizing: border-box !important; z-index: 2147483644 !important; pointer-events: none !important; border: 0 !important; background: transparent !important; overflow: visible !important; }",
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
		let cancelOutlineRefresh: (() => void) | null = null;
		const onResize = (): void => {
			this.applySnapshotZoom(doc);
			applyResponsiveTitleRepair(doc);
			this.updateNoteMargin();
			this.refreshAreaOverlays(doc);
			cancelOutlineRefresh?.();
			cancelOutlineRefresh = setTimeoutIn(timerWindow, () => {
				cancelOutlineRefresh = null;
				if (this.frame?.contentDocument === doc) this.refreshOutline();
			}, 120);
		};
		this.frameCleanups.push(() => {
			cancelOutlineRefresh?.();
			cancelOutlineRefresh = null;
		});
		win.addEventListener("resize", onResize);
		this.frameCleanups.push(() => win.removeEventListener("resize", onResize));
		const onScroll = (): void => this.updateSidebarPositions();
		win.addEventListener("scroll", onScroll, { passive: true });
		this.frameCleanups.push(() => win.removeEventListener("scroll", onScroll));
		let highlightDragStart: { pointerId: number; x: number; y: number } | null = null;
		let highlightDragDetected = false;
		const onKeydown = (event: KeyboardEvent): void => {
			if (this.areaCaptureEnabled && event.key === "Escape" && !event.isComposing) {
				event.preventDefault();
				this.setAreaCaptureMode(false);
				return;
			}
			if (this.handleCleanupKeydown(event, doc)) return;
			if (this.handleNotePlacementKeydown(event, doc)) return;
			if (this.handleHighlightShortcut(event)) return;
			if (this.handleAnnotationHistoryKeydown(event)) return;
			forwardIframeKeydown(this.containerEl.ownerDocument, event);
		};
		let altSelection = false;
		const onPointerDown = (event: PointerEvent): void => {
			if (this.areaCaptureEnabled && event.button === 0) {
				if (this.areaGesture) return;
				event.preventDefault();
				event.stopPropagation();
				this.beginAreaGesture(doc, event);
				return;
			}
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
			if (this.suppressAreaMouseUp) {
				this.suppressAreaMouseUp = false;
				return;
			}
			const applyHighlight = event.button === 0 && this.toolbarState.highlightMode && highlightDragDetected;
			const showPopup = !altSelection && !(event.altKey && this.toolbarState.highlightMode);
			highlightDragStart = null;
			highlightDragDetected = false;
			altSelection = false;
			updateSelection(applyHighlight, showPopup);
		};
		const onPointerUp = (event: PointerEvent): void => {
			if (this.areaGesture?.doc === doc) void this.finishAreaGesture(doc, event);
			else if (event.pointerType === "pen" && this.toolbarState.highlightMode && highlightDragDetected) {
				updateSelection(true, true);
				highlightDragStart = null; highlightDragDetected = false;
			}
			else if (event.pointerType === "touch" && doc.getSelection()?.isCollapsed === false) updateSelection(false, true);
		};
		const onKeyup = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || event.isComposing) updateSelection();
		};
		const onPointerMove = (event: PointerEvent): void => {
			if (this.areaGesture?.doc === doc && this.areaGesture.pointerId === event.pointerId && (event.buttons & 1)) {
				this.areaGesture.current = { x: event.clientX, y: event.clientY };
				this.drawAreaGesture();
				return;
			}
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
			if (this.areaGesture?.pointerId === event.pointerId) {
				this.cancelAreaGesture();
				return;
			}
			if (highlightDragStart?.pointerId !== event.pointerId) return;
			highlightDragStart = null;
			highlightDragDetected = false;
			altSelection = false;
		};
		const onDoubleClick = (event: MouseEvent): void => {
			const tool = this.linkedHighlightTool(doc);
			if (tool === "placement" || tool === "cleanup") return;
			const targetNode = event.target as Node | null;
			const target = targetNode?.nodeType === 1
				? targetNode as Element
				: targetNode?.parentElement ?? null;
			const highlight = target?.closest<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]") ?? null;
			const backlinks = this.backlinksAtPoint(event);
			const action = resolveLinkedHighlightInteraction({
				gesture: "double-click",
				tool,
				hasSavedHighlight: !!highlight,
				hasBacklink: backlinks.length > 0,
				annotationsVisible: this.toolbarState.annotationsVisible,
				altKey: event.altKey,
			});
			if (action === "create-highlight" &&
				!target?.closest("a, button, input, textarea, select, single-file-note")) {
				updateSelection(true, false);
			} else if (action === "open-note") {
				this.handleBacklinkDoubleClick(event, doc, win, backlinks);
			} else if (action === "actions" && highlight?.dataset.singlefileHighlightId) {
				event.preventDefault();
				this.cancelSelectionTimer?.();
				this.cancelSelectionTimer = null;
				this.openHighlightActions(highlight, highlight.dataset.singlefileHighlightId);
			}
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
			if (this.selectedArea) this.dismissAnnotationPopups();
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
		const onPointerLeave = (event: PointerEvent): void => {
			previewMarkdownBacklink(this.app, this.leaf, event, undefined, "");
			if (this.notePlacement?.doc === doc) this.updateNotePlacementTarget(null, false);
			if (this.cleanupTargeting?.doc === doc) this.updateCleanupTarget(null, false);
		};
		const onCleanupScroll = (): void => {
			this.refreshAreaOverlays(doc);
			const cleanup = this.cleanupTargeting;
			if (cleanup?.doc === doc && cleanup.region.length > 1) this.updateCleanupTarget(cleanup.target, false);
		};
		doc.addEventListener("keydown", onKeydown);
		doc.addEventListener("pointerdown", onPointerDown, true);
		doc.addEventListener("mouseup", onMouseUp);
		doc.addEventListener("keyup", onKeyup);
		doc.addEventListener("pointermove", onPointerMove);
		doc.addEventListener("pointerup", onPointerUp);
		doc.addEventListener("pointercancel", onPointerCancel);
		doc.addEventListener("dblclick", onDoubleClick);
		doc.addEventListener("click", onClick);
		doc.addEventListener("pointerleave", onPointerLeave);
		doc.addEventListener("scroll", onCleanupScroll, true);
		doc.addEventListener("dragover", onDragOver);
		doc.addEventListener("drop", onDrop);
		const stopModifierHover = installModifierHoverActivation(doc, (event) => {
			if (!this.toolbarState.cleanupMode) this.handleHover(event);
		}, {
			accept: (event) => event.target instanceof doc.defaultView!.Element,
			targetAt: (x, y) => doc.elementFromPoint?.(x, y) ?? null,
		});
		this.frameCleanups.push(stopModifierHover);
		this.frameCleanups.push(installSnapshotGestures(
			doc, win,
			() => this.toolbarState.zoomPercent,
			(percent, anchor) => this.setSnapshotZoom(percent, anchor),
			{ handleTouch: () => !this.htmlInk?.handlesTouch(), zoomer: this.snapshotZoomer },
		));
		this.frameCleanups.push(
			() => doc.removeEventListener("keydown", onKeydown),
			() => doc.removeEventListener("pointerdown", onPointerDown, true),
			() => doc.removeEventListener("mouseup", onMouseUp),
			() => doc.removeEventListener("keyup", onKeyup),
			() => doc.removeEventListener("pointermove", onPointerMove),
			() => doc.removeEventListener("pointerup", onPointerUp),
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
		embed = false, localOnly = false,
	): Promise<boolean> {
		const win = ownerWindow(this.contentEl);
		if (!win) throw new Error("The snapshot's containing window is unavailable.");
		const payload = this.renderAnnotationLink(subpath, text, color, id, preset, localOnly);
		return writeClipboardIn(win, `${embed ? "!" : ""}${payload}`);
	}

	private renderAnnotationLink(
		subpath: string, text: string, color: HighlightColorName, id: string, preset?: LinkTemplatePreset,
		localOnly = false,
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
			externalUrl: localOnly ? null : externalAnnotationUrl(this.app, file, subpath),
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
		if (annotation.type === "ink") {
			const doc = this.frame?.contentDocument;
			const ids = annotation.strokes ?? [annotation.id];
			const saved = Array.from(doc?.querySelectorAll<SVGSVGElement>("svg[data-hpp-ink-id]") ?? []);
			const svgs = ids.map((id) => saved.find((candidate) => candidate.dataset.hppInkId === id));
			if (svgs.some((svg) => !svg)) {
				new Notice("HTML++ could not find every saved stroke in this ink drawing.");
				return;
			}
			const targets = svgs.filter((svg): svg is SVGSVGElement => !!svg);
			const anchor = targets[0].parentElement ?? targets[0];
			anchor.scrollIntoView({ block: "center", inline: "center" });
			this.htmlInk?.selectDrawing(ids);
			const ink = targets.flatMap((svg) => Array.from(svg.querySelectorAll("path"), (path) => path.getBoundingClientRect()))
				.filter((rect) => rect.width > 0 || rect.height > 0);
			if (ink.length) {
				this.flashArrival(doc!, [previewLineOf({
					left: Math.min(...ink.map((rect) => rect.left)), top: Math.min(...ink.map((rect) => rect.top)),
					right: Math.max(...ink.map((rect) => rect.right)), bottom: Math.max(...ink.map((rect) => rect.bottom)),
				})]);
			}
			return;
		}
		if (annotation.type === "area") {
			const doc = this.frame?.contentDocument;
			const resolved = doc?.body ? resolveAreaMarker(doc.body, annotation) : null;
			if (!resolved) {
				new Notice("HTML++ could not find this saved area or its crop metadata in the snapshot.");
				return;
			}
			resolved.anchor.scrollIntoView({ block: "center", inline: "center" });
			this.refreshAreaOverlays(doc!);
			const overlay = this.areaOverlays.find((item) => item.area.id === annotation.id)?.overlay;
			if (!overlay) {
				new Notice("HTML++ resolved the area anchor but could not paint its crop region.");
				return;
			}
			this.flashArrival(doc!, [previewLineOf(overlay.getBoundingClientRect())]);
			return;
		}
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
			element ? () => this.flashLinkedNote(element) : undefined, LINK_FLASH_DURATION, "arrival");
	}

	/** The shared commons link-arrival flash, painted over client line boxes in the snapshot. */
	private flashArrival(doc: Document, lines: PreviewLine[]): void {
		this.cancelArrivalFlash?.();
		this.cancelArrivalFlash = null;
		if (!lines.length) return;
		const focus = createPreviewFocus(doc.documentElement);
		paintSnapshotFocus(focus, doc, lines, this.toolbarState.zoomPercent);
		const cancel = flashPreviewFocus(focus, {
			onFinish: () => {
				if (this.cancelArrivalFlash === cancel) this.cancelArrivalFlash = null;
			},
		});
		this.cancelArrivalFlash = cancel;
	}

	private scrollAndFlash(
		range: Range,
		color: HighlightColorName,
		scroll = true,
		afterScroll?: () => void,
		duration = FLASH_DURATION,
		shape: "highlight" | "outline" | "arrival" = "highlight",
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
			const highlightId = highlight?.dataset.singlefileHighlightId;
			const fragments = highlightId
				? Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"))
					.filter((fragment) => fragment.dataset.singlefileHighlightId === highlightId)
				: [];
			if (shape === "arrival") {
				const noteOnly = highlight && this.findNativeNoteForHighlight(highlight) &&
					(this.plugin.settings.noteHighlightFlash ?? "both") === "note";
				if (!noteOnly) this.flashArrival(doc, snapshotTargetLines(doc, range, fragments.length ? fragments : undefined));
				return;
			}
			if (flashOutline) {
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
		const fileBacklinks: FileBacklink[] = [];
		const sources = linkingMarkdownFiles(this.app, file);
		for (const link of collectLinkOccurrences(this.app, sources)) {
			if (link.destination?.path !== file.path) continue;
			if (isWholeFileLink(link)) {
				fileBacklinks.push(toFileBacklink(link));
				continue;
			}
			const subpath = parseAnnotationSubpath(link.subpath);
			if (!subpath) continue;
			const target = resolveSubpathRange(
				index,
				link.subpath,
				this.frame?.contentDocument?.body,
			);
			if (!target?.range) continue;
			const color = isColorName(target.color) ? target.color : DEFAULT_COLOR;
			grouped.get(color)?.push({
				range: target.range, color, subpath: link.subpath, sourcePath: link.source.path,
				reference: link.reference, occurrence: link.occurrence, matchCount: link.matchCount,
				...(target.note ? { note: target.note } : {}),
			});
		}

		this.hoverHighlights = [];
		this.fileBacklinks = fileBacklinks;
		for (const [color, highlights] of grouped) {
			this.setHighlight(
				`hpp-backlink-${color}`,
				this.toolbarState.annotationsVisible ? highlights.map((highlight) => highlight.range) : [],
			);
			this.hoverHighlights.push(...highlights);
		}
		this.paintLinkedMarks();
		this.refreshAnnotationSidebar();
	}

	private refreshAnnotationSidebar(): void {
		const sidebar = this.sidebar;
		if (!sidebar || !isAnnotationSidebarVisible(sidebar.element)) return;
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
		const backlinks: AnnotationSidebarItem[] = [
			...this.hoverHighlights.map((highlight) => {
				const label = highlight.note ? highlight.note.text.trim() || `Note ${highlight.note.id}` : highlight.range.toString();
				const note = highlight.note;
				return {
					label,
					detail: highlight.sourcePath,
					color: highlight.color,
					position: index.offsetAt(highlight.range.startContainer, highlight.range.startOffset),
					jump: () => note ? this.revealNativeNote(note) : this.scrollAndFlash(highlight.range, highlight.color),
					openSource: () => this.openBacklink(highlight),
					value: highlight,
					dragLink: () => this.renderAnnotationLink(highlight.subpath, label, highlight.color, note?.id ?? ""),
				};
			}),
			...this.fileBacklinks.map((backlink) => ({
				label: backlink.label,
				detail: backlink.sourcePath,
				position: null,
				jump: () => this.scrollSnapshotToTop(),
				jumpTitle: "Show the top of this snapshot",
				openSource: () => this.openFileBacklink(backlink),
				value: backlink,
			})),
		];
		sidebar.render(annotations, backlinks, this.selectorError);
	}

	/** Mark the final fragment of each linked highlight once, however many notes link to it. */
	private paintLinkedMarks(): void {
		const doc = this.frame?.contentDocument;
		if (!doc) return;
		const theme = this.contentEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const seen = new Set<string>();
		const targets = this.toolbarState.annotationsVisible
			? this.hoverHighlights.filter((highlight) => {
				if (seen.has(highlight.subpath)) return false;
				seen.add(highlight.subpath);
				return true;
			}).map((highlight) => ({ range: highlight.range, color: getHighlightColor(highlight.color, theme) }))
			: [];
		if (!targets.length && !this.linkedMarks) return;
		this.linkedMarks ??= new LinkedMarksLayer(doc);
		this.linkedMarks.setZoom(this.toolbarState.zoomPercent);
		this.refreshLinkedMarkVisibility();
		this.linkedMarks.paint(targets, theme === "dark");
	}

	refreshLinkedMarkVisibility(): void {
		const { shown, revealed } = this.plugin.linkedMarkVisibility?.() ?? { shown: false, revealed: false };
		this.linkedMarks?.setVisibility(shown, revealed);
		if (this.toolbarState.linkedMarksShown !== shown) {
			this.toolbarState.linkedMarksShown = shown;
			this.toolbar?.update(!!this.notePlacement);
		}
	}

	/** Resolve a focused snapshot highlight or sidebar backlink row to its Markdown source reference. */
	markdownReferenceForElement(element: Element | null): { source: MarkdownReferenceSource; anchor: HTMLElement } | null {
		if (!element?.isConnected) return null;
		const row = element.closest<HTMLElement>(".hpp-annotation-row");
		if (row && this.contentEl.contains(row)) {
			const value = annotationSidebarItemValue(row);
			if (value && typeof value === "object" &&
				typeof (value as { sourcePath?: unknown }).sourcePath === "string" &&
				typeof (value as { reference?: unknown }).reference === "object" && (value as { reference?: unknown }).reference) {
				return { source: value as MarkdownReferenceSource, anchor: row };
			}
		}
		const highlight = element.closest<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]");
		const doc = this.frame?.contentDocument;
		if (highlight && doc && highlight.ownerDocument === doc) {
			const id = highlight.dataset.singlefileHighlightId;
			const source = id ? this.backlinksForHighlight(highlight, id)[0] : undefined;
			if (source) return { source, anchor: highlight };
		}
		return null;
	}

	private openBacklink(highlight: HoverHighlight): void {
		openMarkdownReferenceSource(this.app, highlight, ownerWindow(this.contentEl));
	}

	private openFileBacklink(backlink: FileBacklink): void {
		openMarkdownReferenceSource(this.app, backlink, ownerWindow(this.contentEl));
	}

	private scrollSnapshotToTop(): void {
		const win = this.frame?.contentWindow;
		if (!win) return;
		win.scrollTo({ top: 0, behavior: "smooth" });
	}

	private backlinksForHighlight(element: HTMLElement, id: string): HoverHighlight[] {
		const fragments = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		)).filter((fragment) => fragment.dataset.singlefileHighlightId === id);
		return this.hoverHighlights.filter((highlight) =>
			fragments.some((fragment) => highlight.range.intersectsNode(fragment)));
	}

	private linkedHighlightTool(doc: Document): "select" | "highlight" | "placement" | "cleanup" {
		if (this.notePlacement?.doc === doc) return "placement";
		if (this.toolbarState.cleanupMode) return "cleanup";
		return this.toolbarState.highlightMode ? "highlight" : "select";
	}

	private backlinksAtPoint(event: MouseEvent): HoverHighlight[] {
		return this.hoverHighlights.filter((highlight) =>
			Array.from(highlight.range.getClientRects()).some((rect) =>
				event.clientX >= rect.left && event.clientX <= rect.right &&
				event.clientY >= rect.top && event.clientY <= rect.bottom));
	}

	private handleBacklinkDoubleClick(
		event: MouseEvent,
		doc: Document,
		win: Window,
		backlinks = this.backlinksAtPoint(event),
	): void {
		const target = event.target as Node | null;
		if (target?.nodeType === 1 &&
			(target as Element).closest("single-file-note, [data-hpp-ui]")) return;
		if (!backlinks.length) return;
		event.preventDefault();
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.updateSelectionToolbar(doc, win);
		this.annotationToolbar?.hide();
		const rect = this.frame?.getBoundingClientRect();
		openOrChooseMarkdownReference(backlinks, (match) => this.openBacklink(match), (menu) =>
			this.showSnapshotMenu(menu, { x: (rect?.left ?? 0) + event.clientX, y: (rect?.top ?? 0) + event.clientY }));
	}

	private handleHover(event: PointerEvent): void {
		const match = event.ctrlKey || event.metaKey ? this.backlinksAtPoint(event)[0] : undefined;
		previewMarkdownBacklink(this.app, this.leaf, event, match, this.file?.path ?? "");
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
		this.cancelArrivalFlash?.();
		this.cancelArrivalFlash = null;
		this.clearLinkedHighlightMarkers();
		this.linkedMarks?.clear();
		this.linkedMarks = null;
		for (const markers of this.notePinHighlightMarkers) markers.clear();
		this.notePinHighlightMarkers = [];
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		this.noteFlashAnimation?.cancel();
		this.noteFlashAnimation = null;
		for (const cleanup of this.frameCleanups.splice(0)) cleanup();
	}

	private clearFrame(): void {
		this.closeInkWidth?.();
		this.closeInkWidth = null;
		this.htmlInk?.detach();
		this.setAreaCaptureMode(false);
		this.clearAreaOverlays();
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
		this.cancelArrivalFlash?.();
		this.cancelArrivalFlash = null;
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
		this.fileBacklinks = [];
		this.selectorRecords = [];
		this.selectorError = undefined;
		this.outlineNodes = [];
		this.outlinePanel?.setNodes([], { emptyText: "No headings found." });
		this.thumbnailsPanel?.refresh();
		this.refreshAnnotationSidebar();
		this.searchableContentRequested = false;
		this.frame?.removeAttribute("data-commons-searchable");
		this.pendingFrame?.remove();
		this.pendingFrame = null;
		if (this.frame) this.frame.srcdoc = "";
	}
}
