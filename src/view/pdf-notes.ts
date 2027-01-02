import { Menu, Notice, type App } from "obsidian";
import { getHighlightColor, getHighlightTextColor, HIGHLIGHT_PALETTE, type HighlightColorName } from "commons/color";
import { relativeDirection, type Direction } from "commons/geometry";
import { writeClipboardItemsIn } from "commons/windows";
import {
	findPdfFigureBlocksAsync, findPdfTextBlock, findPdfTextBlocks, pdfTextBlockAnchor,
	type PdfOperatorList, type PdfTextBlock, type PdfTextRun,
} from "commons/pdf";
import {
	newNoteDraftToken, NoteDraftRecoveryModal, readNoteDrafts, removeNoteDraft, storeNoteDraft, type NoteDraft,
} from "./note-draft-recovery";
import type { PdfAnnotationRect, PdfNoteRecord, PdfNoteUpdate, PdfTextNoteCreateOptions } from "commons/pdf/direct-edit";
import { addHighlightCategories } from "./highlight-actions";
import { noteCardCss } from "./native-notes";
import {
	addNoteMenuItems, addNoteTextMenuItems, animateNoteFlash, createNotePin, installNoteHeader, installNoteHeaderGesture,
	fitNoteMargin, installToolbarNoteDrag, LINKED_FLASH_DURATION, NOTE_PLACEMENT_PROMPT,
	NOTE_SAVE_DEBOUNCE_MS, noteAnchorStatus, noteDragScrollStep, notePinLabel, notePlacementKey,
	notePlacementLabel, notePlacementLabelPosition, notePreview, noteThemeOf, paintNotePin, paintToolbarNoteButton, placeGroupedNotePins,
	revealNotePinInMargin, setNotePinIcon, updateNoteCategoryChip, type NoteClipboard, type NotePinLayoutItem,
} from "./note-chrome";
import { firstVisibleNoteAnchor, spatialNoteAnchor, nextNoteAnchor } from "./element-target";
import { targetHighlightColor } from "./navigation";

/**
 * PDF adapter for the shared note chrome. HTML snapshot notes keep their cards inside the snapshot; PDF notes are
 * standard Text annotations (or highlight comments) with a /Popup card, so this draws the same card, margin pins and
 * placement over PDF.js and hides PDF.js's own icon and popup for the notes it manages.
 */

export type PdfNoteMutation =
	| { kind: "note"; options: PdfTextNoteCreateOptions }
	| { kind: "note-update"; id: string; update: PdfNoteUpdate }
	| { kind: "note-delete"; id: string };

export type PdfNoteFlashSetting = "none" | "highlight" | "note" | "both";

interface PdfViewport {
	width: number;
	height: number;
	convertToViewportRectangle(rect: number[]): number[];
	convertToPdfPoint(x: number, y: number): number[];
}

export interface PdfNotesPageView {
	div: HTMLElement;
	viewport: PdfViewport;
	pdfPage?: { view?: number[] };
}

export interface PdfNotesViewer {
	getPageView(index: number): PdfNotesPageView | undefined;
	pagesCount?: number;
}

export interface PdfNotesDocument {
	getPage(page: number): Promise<{
		getTextContent(): Promise<{ items: unknown[] }>;
		getOperatorList?(): Promise<PdfOperatorList>;
	}>;
}

export interface PdfNotesHost {
	app: App;
	contentEl: HTMLElement;
	/** The open PDF's vault path, for unsaved-draft recovery. */
	filePath(): string | null;
	editable(): boolean;
	pdfDocument(): PdfNotesDocument | null;
	viewer(): PdfNotesViewer | null;
	readNotes(): Promise<PdfNoteRecord[]>;
	/** Saves one mutation, waiting for the PDF to reload; null when nothing was saved (already reported). */
	save(mutation: PdfNoteMutation, quiet: boolean): Promise<{ id?: string } | null>;
	noteColor(): HighlightColorName;
	colorLabel(color: HighlightColorName): string;
	flashSetting(): PdfNoteFlashSetting;
	flashUnlinkedNoteOnHover(): boolean;
	tintOpenAnchor(): boolean;
	flashHighlight(page: number, id: string, duration: number): void;
	copyLink(note: { page: number; id: string; contents: string }): void;
	clipboard: NoteClipboard;
	/** Placement is starting; other tools must stop. */
	beforePlacement(): void;
	placementChanged(active: boolean): void;
}

type Rect = { left: number; top: number; right: number; bottom: number };

interface PdfImageCopyDiagnostic {
	startedAt: string;
	stages: { name: string; elapsedMs: number }[];
	source?: [number, number];
	output?: [number, number];
	bytes?: number;
	maxVisibleTaskGapMs: number;
	error?: string;
}

interface ManagedNote {
	id: string;
	page: number;
	linked: boolean;
	record: PdfNoteRecord;
	color: HighlightColorName;
	open: boolean;
	popupRect: PdfAnnotationRect;
	/** A highlight note with no saved text yet; it is written when text is first entered. */
	pending: boolean;
	saved: string;
	/** Contents of a save still in flight, so blur and debounce do not write them twice. */
	saving: string | null;
	/** Recovery-storage key and the text stored under it, as HTML note editors keep them. */
	token: string;
	persisted: string | null;
	/** The last /Open value this view wrote; reading it back is not an external change. */
	writtenOpen?: boolean;
	busy: number;
	timer: number | null;
	wrapper: HTMLElement;
	panel: HTMLElement;
	header: HTMLElement;
	textarea: HTMLTextAreaElement;
	anchorBox: HTMLElement;
	pin: HTMLButtonElement | null;
	stopGesture: () => void;
}

type PlacementTarget =
	| { kind: "block"; page: number; block: PdfTextBlock }
	| { kind: "highlight"; page: number; id: string; text: string; color?: HighlightColorName };

interface Placement {
	candidates: HTMLElement[];
	targets: Map<HTMLElement, PlacementTarget>;
	target: HTMLElement | null;
	movingId: string | null;
	placing: boolean;
	label: HTMLElement;
}

const MIN_CARD_WIDTH = 180;
const MIN_CARD_HEIGHT = 96;
const DEFAULT_CARD_SIZE: [number, number] = [200, 110];
const CARD_PAGE_MARGIN = 8;
const ICON_OFFSET = 10;

/** Card bounds for a new note: the default size, at the anchor's top and the page's right edge, kept on the page. */
export function defaultPdfNotePopupRect(anchor: PdfAnnotationRect, pageBox: number[] | undefined): PdfAnnotationRect {
	const [width, height] = DEFAULT_CARD_SIZE;
	const [pageLeft, pageBottom, pageRight, pageTop] = pageBox?.length === 4 ? pageBox : [0, 0, anchor[2] + width, anchor[3]];
	const right = Math.max(pageLeft + width, pageRight - CARD_PAGE_MARGIN);
	const top = Math.min(pageTop - CARD_PAGE_MARGIN, Math.max(pageBottom + height, anchor[3]));
	return [right - width, top - height, right, top];
}

/** The note icon other annotators draw: just right of the block's first line, within the page. */
export function pdfNoteIconPoint(anchor: PdfAnnotationRect, pageBox: number[] | undefined): [number, number] {
	const right = pageBox?.length === 4 ? pageBox[2] - ICON_OFFSET : Infinity;
	return [Math.min(anchor[2] + ICON_OFFSET, right), anchor[3] - ICON_OFFSET];
}

/** Synchronizes PDF.js annotation visibility without changing unmanaged annotations. */
export function syncPdfNoteVisibility(root: HTMLElement, notes: readonly { id: string; linked: boolean; popupId?: string }[]): void {
	const ids = new Set(notes.map((note) => note.id));
	const unlinked = new Set(notes.filter((note) => !note.linked).map((note) => note.id));
	const popupIds = new Set(notes.flatMap((note) => note.popupId ? [note.popupId] : []));
	const selector = "section.popupAnnotation, .popupWrapper, section.textAnnotation, .hpp-pdf-hidden-popup, .hpp-pdf-hidden-icon";
	for (const element of Array.from(root.querySelectorAll<HTMLElement>(selector))) {
		const id = element.dataset.annotationId ?? "";
		const controls = (element.getAttribute("aria-controls") ?? "").split(/\s+/);
		const popup = element.matches(".popupWrapper") && ids.has(id) ||
			element.matches("section.popupAnnotation") && (popupIds.has(id) || controls.some((value) =>
				value.startsWith("pdfjs_internal_id_") && ids.has(value.slice("pdfjs_internal_id_".length))));
		element.classList.toggle("hpp-pdf-hidden-popup", popup);
		element.classList.toggle("hpp-pdf-hidden-icon", element.matches("section.textAnnotation") && unlinked.has(id));
	}
}

/** The PDF /C color written for a highlight category: the light palette color, as 0-1 RGB. */
export function pdfAnnotationColor(color: HighlightColorName): [number, number, number] {
	const hex = getHighlightColor(color, "light");
	return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255) as [number, number, number];
}

/** The nearest category for a 0-1 RGB PDF color, or undefined when none is close. */
export function pdfColorName(rgb: readonly number[] | undefined): HighlightColorName | undefined {
	if (rgb?.length !== 3) return undefined;
	const nearest = HIGHLIGHT_PALETTE.map((entry) => ({
		name: entry.name,
		distance: Math.hypot(...pdfAnnotationColor(entry.name).map((component, index) => component - rgb[index])),
	})).sort((left, right) => left.distance - right.distance)[0];
	return nearest && nearest.distance <= 160 / 255 ? nearest.name : undefined;
}

function colorName(rgb: readonly number[] | undefined, fallback: HighlightColorName): HighlightColorName {
	return pdfColorName(rgb) ?? fallback;
}

function samePdfRect(left: readonly number[] | undefined, right: readonly number[] | undefined): boolean {
	return !!left && !!right && left.length === right.length && left.every((value, index) => Math.abs(value - right[index]) < 0.01);
}

/** HTML cards stay this far inside the window (its note CSS uses max-width: calc(100vw - 16px)). */
const CARD_WINDOW_MARGIN = 8;

const CARD_CSS = [
	":host { position: absolute; display: block; z-index: 5; box-sizing: border-box; }",
	":host([hidden]) { display: none !important; }",
	".note { position: relative; display: flex; flex-direction: column; width: 100% !important; height: 100% !important; max-width: none; }",
	".note blockquote { display: flex; flex: 1 1 auto; min-height: 0; padding: 0; border: 0; }",
	".note textarea { flex: 1 1 auto; min-height: 0; resize: none; outline: none; padding: 4px 2px; }",
	".note .note-resize { position: absolute; width: 15px; height: 15px; cursor: nwse-resize; }",
].join("\n");

export class PdfNotesController {
	private readonly doc: Document;
	private readonly win: Window;
	private readonly notes = new Map<string, ManagedNote>();
	private documentKey: object | null = null;
	/**
	 * Obsidian's menu Escape handler runs before note key handlers and removes our capture listener.
	 * Remember the dismiss for the current task so the focused note control consumes that Escape.
	 */
	private menuDismissed = false;
	private hoveredHighlight: string | null = null;
	private hoveredAnchorNote: string | null = null;
	private loading: Promise<void> | null = null;
	private reloadAgain = false;
	private blocks = new Map<number, PdfTextBlock[] | Promise<PdfTextBlock[] | null>>();
	private layer: HTMLElement | null = null;
	private margin: HTMLElement | null = null;
	private placement: Placement | null = null;
	private status: HTMLElement;
	private hoveredPin: HTMLButtonElement | null = null;
	private focusedPin: HTMLButtonElement | null = null;

	private flashAnimation: Animation | null = null;
	private anchorAnimation: Animation | null = null;
	private queue: Promise<unknown> = Promise.resolve();
	private frame = 0;
	private disposed = false;
	private readonly cleanups: (() => void)[] = [];
	private readonly resizeObserver: ResizeObserver;
	private readonly mutationObserver: MutationObserver;
	private observedScroller: HTMLElement | null = null;
	private stopToolbarDrag: (() => void) | null = null;
	private readonly imageCopyDiagnostics: PdfImageCopyDiagnostic[] = [];
	private imageCopyWatch: number | null = null;

	constructor(private readonly host: PdfNotesHost) {
		this.doc = host.contentEl.ownerDocument;
		const win = this.doc.defaultView;
		if (!win) throw new Error("PDF notes require their owner window.");
		this.win = win;
		host.contentEl.setAttribute("data-hpp-pdf-notes", "");
		this.status = host.contentEl.createDiv({
			cls: "hpp-note-placement-status", attr: { role: "status", "aria-live": "polite" },
		});
		this.resizeObserver = new win.ResizeObserver(() => this.schedule());
		this.mutationObserver = new win.MutationObserver(() => this.schedule());
		this.mutationObserver.observe(host.contentEl, { childList: true, subtree: true });
		const onKeydown = (event: KeyboardEvent): void => this.handlePlacementKey(event);
		this.doc.addEventListener("keydown", onKeydown, true);
		const onMove = (event: MouseEvent): void => this.trackHighlightHover(event);
		host.contentEl.addEventListener("mousemove", onMove, true);
		const onLeave = (): void => {
			this.hoveredHighlight = null;
			this.hoveredAnchorNote = null;
		};
		host.contentEl.addEventListener("mouseleave", onLeave);
		this.cleanups.push(() => {
			this.doc.removeEventListener("keydown", onKeydown, true);
			host.contentEl.removeEventListener("mousemove", onMove, true);
			host.contentEl.removeEventListener("mouseleave", onLeave);
		});
		this.schedule();
	}

	/** Connects the toolbar note button: its icon shows the note color and it can be dragged onto an anchor. */
	attachToolbarButton(button: HTMLElement): void {
		this.stopToolbarDrag?.();
		this.refreshToolbarTint(button);
		this.stopToolbarDrag = installToolbarNoteDrag<HTMLElement>(button, {
			owner: this.host.contentEl,
			start: () => this.startPlacement(),
			active: () => !!this.placement,
			placing: () => !!this.placement?.placing,
			targetAt: (event) => this.candidateAt(event.clientX, event.clientY),
			update: (target) => this.setPlacementTarget(target, false),
			place: (target) => void this.place(target),
			cancel: () => this.cancelPlacement(),
		});
	}

	refreshToolbarTint(button: HTMLElement | null): void {
		if (!button) return;
		const color = this.host.noteColor();
		paintToolbarNoteButton(button, getHighlightColor(color, noteThemeOf(this.host.contentEl)), this.host.colorLabel(color));
	}

	get placing(): boolean {
		return !!this.placement;
	}

	manages(id: string): boolean {
		return this.notes.has(id);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.clearPlacement();
		this.stopToolbarDrag?.();
		if (this.frame) this.win.cancelAnimationFrame(this.frame);
		if (this.imageCopyWatch !== null) this.win.clearInterval(this.imageCopyWatch);
		void this.flushDrafts();
		for (const note of this.notes.values()) this.removeNote(note);
		this.notes.clear();
		this.resizeObserver.disconnect();
		this.mutationObserver.disconnect();
		for (const cleanup of this.cleanups.splice(0)) cleanup();
		this.layer?.remove();
		this.margin?.remove();
		syncPdfNoteVisibility(this.host.contentEl, []);
		this.status.remove();
		this.host.contentEl.removeAttribute("data-hpp-pdf-notes");
	}

	// ── Opening notes ──────────────────────────────────────────────

	/** Opens a managed note, or starts a linked note on a highlight that has none yet. */
	async openNote(page: number, id: string, options: { flash?: boolean; highlight?: { text: string; color?: HighlightColorName } } = {}): Promise<boolean> {
		await this.ready();
		let note = this.notes.get(id);
		if (!note && options.highlight) {
			if (!this.host.editable()) {
				new Notice("Enable Direct PDF editing on desktop to add a note.");
				return false;
			}
			note = this.createPendingHighlightNote(page, id, options.highlight.color);
		}
		if (!note) return false;
		this.setOpen(note, true, options.flash ?? true);
		note.wrapper.scrollIntoView({ block: "nearest", inline: "nearest" });
		return true;
	}

	/** Edit from the annotation menu; the card replaces the old contents dialog for managed notes. */
	async editNote(id: string): Promise<boolean> {
		await this.ready();
		const note = this.notes.get(id);
		if (!note) return false;
		this.setOpen(note, true, true);
		return true;
	}

	async deleteNote(id: string): Promise<boolean> {
		await this.ready();
		const note = this.notes.get(id);
		if (!note) return false;
		await this.remove(note);
		return true;
	}

	showNoteMenu(id: string, event: MouseEvent): boolean {
		const note = this.notes.get(id);
		if (!note) return false;
		this.openMenu(note, { x: event.clientX, y: event.clientY });
		return true;
	}

	// ── Loading and reconciliation ─────────────────────────────────

	private ready(): Promise<void> {
		this.layout();
		return this.loading ?? Promise.resolve();
	}

	private reload(): void {
		if (this.loading) {
			this.reloadAgain = true;
			return;
		}
		const key = this.documentKey;
		this.loading = (async () => {
			try {
				const records = await this.host.readNotes();
				if (this.disposed || key !== this.documentKey) return;
				this.reconcile(records);
			} catch (error) {
				new Notice("HTML++ could not read the PDF notes: " + String(error));
			} finally {
				this.loading = null;
				if (this.reloadAgain && !this.disposed) {
					this.reloadAgain = false;
					this.reload();
				}
				this.schedule();
			}
		})();
	}

	private reconcile(records: PdfNoteRecord[]): void {
		const seen = new Set<string>();
		for (const record of records) {
			seen.add(record.id);
			const existing = this.notes.get(record.id);
			if (existing) {
				this.applyRecord(existing, record);
				continue;
			}
			this.notes.set(record.id, this.createNote(record, false));
		}
		for (const note of Array.from(this.notes.values())) {
			if (seen.has(note.id) || note.pending || note.busy) continue;
			this.removeNote(note);
			this.notes.delete(note.id);
		}
		this.refreshNoteVisibility();
	}

	private applyRecord(note: ManagedNote, record: PdfNoteRecord): void {
		const previousOpen = note.record.open;
		note.record = record;
		note.page = record.page;
		note.pending = false;
		if (note.busy) return;
		if (note.textarea.value === note.saved && record.contents !== note.saved) note.textarea.value = record.contents;
		note.saved = record.contents;
		this.persistDraft(note);
		note.color = colorName(record.color, note.color);
		note.popupRect = record.popupRect ?? note.popupRect;
		// Only an external change (undo, another annotator) moves a card the user has open or closed.
		if (record.open !== undefined && record.open !== previousOpen && record.open !== note.writtenOpen) note.open = record.open;
		this.paint(note);
	}

	private refreshNoteVisibility(): void {
		syncPdfNoteVisibility(this.host.contentEl, Array.from(this.notes.values())
			.filter((note) => !note.pending)
			.map((note) => ({ id: note.id, linked: note.linked, popupId: note.record.popupId })));
		const theme = noteThemeOf(this.host.contentEl);
		for (const note of this.notes.values()) {
			const tinted = this.host.tintOpenAnchor() && note.open && !note.linked;
			note.anchorBox.classList.toggle("hpp-pdf-note-anchor-tinted", tinted);
			if (tinted) note.anchorBox.setCssProps({ "--hpp-note-anchor-tint": getHighlightColor(note.color, theme) });
		}
	}

	// ── Note elements ──────────────────────────────────────────────

	private createPendingHighlightNote(page: number, id: string, color?: HighlightColorName): ManagedNote {
		const record: PdfNoteRecord = { id, page, kind: "highlight", contents: "", rect: [0, 0, 0, 0] };
		const section = this.highlightSection(page, id);
		const rect = section ? this.sectionPdfRect(page, section) : null;
		if (rect) record.rect = rect;
		const note = this.createNote(record, true);
		if (color) note.color = color;
		this.notes.set(id, note);
		this.paint(note);
		return note;
	}

	private createNote(record: PdfNoteRecord, pending: boolean): ManagedNote {
		const layer = this.ensureLayer();
		const linked = record.kind === "highlight";
		const wrapper = layer.createDiv({ cls: "hpp-pdf-note", attr: { "data-note-id": record.id, "data-hpp-ui": "" } });
		const shadow = wrapper.attachShadow({ mode: "open" });
		const style = this.doc.createElement("style");
		const panel = this.doc.createElement("div");
		panel.className = "note";
		const header = this.doc.createElement("header");
		const quote = this.doc.createElement("blockquote");
		const textarea = this.doc.createElement("textarea");
		textarea.setAttribute("aria-label", "PDF note");
		textarea.value = record.contents;
		textarea.readOnly = !this.host.editable();
		quote.append(textarea);
		const resize = this.doc.createElement("div");
		resize.className = "note-resize";
		panel.append(header, quote, resize);
		shadow.append(style, panel);
		const anchorBox = layer.createDiv({ cls: "hpp-pdf-note-anchor", attr: { "data-note-id": record.id, "aria-hidden": "true" } });
		const fallbackColor = this.host.noteColor();
		const note: ManagedNote = {
			id: record.id, page: record.page, linked, record,
			color: colorName(record.color, fallbackColor),
			open: record.open ?? !linked,
			popupRect: record.popupRect ?? [0, 0, 0, 0],
			pending, saved: record.contents, saving: null, token: newNoteDraftToken(), persisted: null, busy: 0, timer: null,
			wrapper, panel, header, textarea, anchorBox, pin: null, stopGesture: () => undefined,
		};
		if (!record.popupRect) note.popupRect = defaultPdfNotePopupRect(this.anchorPdfRect(note), this.pageBox(note.page));
		installNoteHeader(this.host.contentEl, shadow, header, notePreview(record.contents, record.id), {
			toggle: () => this.setOpen(note, !note.open),
			collapse: () => { if (!this.consumeMenuDismiss()) void this.close(note); },
			remove: () => void this.remove(note),
			move: () => this.startMove(note),
			nudge: (dx, dy) => this.moveCard(note, dx, dy, true),
			placing: () => !!this.placement,
			showHighlight: linked ? () => this.host.flashHighlight(note.page, note.id, LINKED_FLASH_DURATION) : undefined,
		});
		note.stopGesture = installNoteHeaderGesture(header, {
			toggle: () => this.setOpen(note, !note.open),
			beginMouseDrag: (startX, startY, event) => this.dragCard(note, startX, startY, event),
			passThrough: () => false,
		});
		resize.addEventListener("mousedown", (event) => this.resizeCard(note, event));
		header.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
			this.openMenu(note, { x: event.clientX, y: event.clientY });
		});
		textarea.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			event.stopPropagation();
			const menu = new Menu();
			addNoteTextMenuItems(menu, textarea, this.host.clipboard);
			this.showDismissibleNoteMenu(menu, () => menu.showAtMouseEvent(event));
		});
		textarea.addEventListener("keydown", (event) => {
			event.stopPropagation();
			if (event.key !== "Escape" || event.isComposing) return;
			event.preventDefault();
			if (this.consumeMenuDismiss()) return;
			void this.close(note);
		});
		textarea.addEventListener("input", () => {
			this.persistDraft(note);
			this.clearTimer(note);
			note.timer = this.win.setTimeout(() => {
				note.timer = null;
				if (this.unsaved(note)) void this.saveContents(note, true);
			}, NOTE_SAVE_DEBOUNCE_MS);
		});
		textarea.addEventListener("change", () => this.flushSave(note));
		this.refreshStyle(note);
		this.paint(note);
		return note;
	}

	private refreshStyle(note: ManagedNote): void {
		const style = note.wrapper.shadowRoot?.querySelector("style");
		const css = `${noteCardCss(note.wrapper) ?? ""}\n${CARD_CSS}`;
		if (style && style.textContent !== css) style.textContent = css;
	}

	private paint(note: ManagedNote): void {
		for (const entry of HIGHLIGHT_PALETTE) note.panel.classList.toggle(`note-${entry.name}`, entry.name === note.color);
		note.panel.dataset.color = `note-${note.color}`;
		note.wrapper.hidden = !note.open;
		note.textarea.readOnly = !this.host.editable();
		const preview = notePreview(note.textarea.value, note.id);
		note.header.setAttribute("title", `Move or collapse note: ${preview}`);
		updateNoteCategoryChip(note.header, note.linked, this.host.colorLabel(note.color), (chip) => this.openCategoryMenu(note, chip));
		this.refreshNoteVisibility();
		this.schedule();
	}

	private removeNote(note: ManagedNote): void {
		this.clearTimer(note);
		note.stopGesture();
		note.wrapper.remove();
		note.anchorBox.remove();
		if (note.pin) {
			if (this.hoveredPin === note.pin) this.hoveredPin = null;
			if (this.focusedPin === note.pin) this.focusedPin = null;
			note.pin.remove();
		}
	}

	// ── Opening, closing and saving ────────────────────────────────

	private setOpen(note: ManagedNote, open: boolean, flash = true, persist = true): void {
		// Opening a card is a view action; collapsing a card stored open writes /Open false so other readers match.
		const storedOpen = note.record.open ?? !note.linked;
		note.open = open;
		this.paint(note);
		this.layout();
		if (open) {
			note.textarea.focus({ preventScroll: true });
			const setting = this.host.flashSetting();
			if (flash && note.linked && (setting === "highlight" || setting === "both")) this.flashAnchor(note);
		} else if (note.pending && !note.textarea.value.trim()) {
			this.discardDraft(note);
			this.removeNote(note);
			this.notes.delete(note.id);
			this.layout();
			return;
		} else {
			// HTML's note lives in the page frame, so focus returning to its pin shows no keyboard ring or
			// anchor outline. PDF shares one document and must ask for the same.
			note.pin?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
		}
		if (persist && !open && storedOpen && !note.pending && this.host.editable()) void this.enqueue(note, { kind: "note-update", id: note.id, update: { open, popupRect: note.popupRect } }, true);
	}

	private openFromPin(note: ManagedNote, pin: HTMLElement): void {
		const direction = pin.getAttribute("data-hpp-linked-highlight-direction") ??
			pin.getAttribute("data-hpp-note-anchor-direction");
		if (!direction) {
			this.setOpen(note, true);
			return;
		}
		this.revealNoteAnchor(note);
		this.setOpen(note, true, false);
		const setting = this.host.flashSetting();
		if (!note.linked || setting === "highlight" || setting === "both") this.flashAnchor(note);
	}

	private revealNoteAnchor(note: ManagedNote): void {
		const scroller = this.scroller();
		if (!scroller) return;
		const rect = (note.anchorBox.hidden ? note.wrapper : note.anchorBox).getBoundingClientRect();
		if (!rect.width && !rect.height) return;
		const view = scroller.getBoundingClientRect();
		const left = scroller.scrollLeft + rect.left + rect.width / 2 - (view.left + view.width / 2);
		const top = scroller.scrollTop + rect.top + rect.height / 2 - (view.top + view.height / 2);
		scroller.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: "instant" });
	}

	private async close(note: ManagedNote): Promise<void> {
		this.clearTimer(note);
		const contents = note.textarea.value;
		if (contents === note.saved || contents === note.saving || !this.host.editable() || (note.pending && !contents.trim())) {
			this.setOpen(note, false);
			return;
		}
		if (note.linked && !note.pending && !contents) {
			// Emptying a highlight note deletes it; there is nothing left to collapse.
			if (!await this.enqueue(note, { kind: "note-delete", id: note.id }, true, contents)) return;
			if (this.notes.get(note.id) !== note) return;
			this.removeNote(note);
			this.notes.delete(note.id);
			this.refreshNoteVisibility();
			this.layout();
			return;
		}
		// One write for the text and the collapse, so a single undo restores both.
		// Collapse now, as HTML does; a reopen while the write is in flight must stay open.
		const wasPending = note.pending;
		note.pending = false;
		const saving = this.enqueue(note, {
			kind: "note-update", id: note.id, update: { contents, open: false, popupRect: note.popupRect },
		}, true, contents);
		this.setOpen(note, false, true, false);
		if (await saving || this.notes.get(note.id) !== note) return;
		note.pending = wasPending;
		this.setOpen(note, true, false);
	}

	private flushSave(note: ManagedNote): void {
		this.clearTimer(note);
		if (this.unsaved(note)) void this.saveContents(note, true);
	}

	// ── Unsaved drafts ─────────────────────────────────────────────

	/** Mirrors HTML's draft storage: unsaved text is kept in local storage until a save matches it. */
	private persistDraft(note: ManagedNote): void {
		const path = this.host.filePath();
		if (!path) return;
		const text = note.textarea.value;
		try {
			if (text === note.saved || (note.pending && !text.trim())) {
				if (note.persisted !== null) removeNoteDraft(this.host.app, note.token, note.persisted);
				note.persisted = null;
			} else {
				storeNoteDraft(this.host.app, { token: note.token, path, noteId: note.id, text });
				note.persisted = text;
			}
		} catch (error) {
			new Notice("HTML++ could not preserve this note draft locally: " + String(error), 0);
		}
	}

	private discardDraft(note: ManagedNote): void {
		if (note.persisted === null) return;
		try {
			removeNoteDraft(this.host.app, note.token, note.persisted);
		} catch (error) {
			new Notice("HTML++ could not remove a saved note draft: " + String(error), 0);
		}
		note.persisted = null;
	}

	/** Saves every unsaved note as the view closes or the app quits; drafts that cannot be saved open in the recovery dialog. */
	flushDrafts(): Promise<void> {
		const path = this.host.filePath();
		const unsaved = Array.from(this.notes.values())
			.filter((note) => note.textarea.value !== note.saved && !(note.pending && !note.textarea.value.trim()));
		if (!unsaved.length) return this.queue.then(() => undefined);
		const saves = unsaved.map((note) => {
			this.clearTimer(note);
			return this.unsaved(note) && this.host.editable() ? this.saveContents(note, true) : Promise.resolve(true);
		});
		return Promise.all(saves).then(() => this.queue).then(() => {
			const failed: NoteDraft[] = unsaved.filter((note) => note.textarea.value !== note.saved)
				.map((note) => ({ token: note.token, path: path ?? "", noteId: note.id, text: note.textarea.value }));
			if (!failed.length || !path) return;
			new Notice("HTML++ could not save note drafts; copy them from the recovery dialog.", 0);
			new NoteDraftRecoveryModal(this.host.app, failed).open();
		});
	}

	/** Restores a recovered draft into its note and saves it, as HTML's restoreUnsavedNoteDraft does. */
	async restoreDraft(draft: NoteDraft): Promise<void> {
		if (draft.path !== this.host.filePath()) throw new Error("The draft belongs to a different PDF.");
		if (!this.host.editable()) throw new Error("Enable Direct PDF editing on desktop to restore this draft.");
		await this.ready();
		const note = this.notes.get(draft.noteId);
		if (!note) throw new Error("The note no longer exists in this PDF.");
		const stored = readNoteDrafts(this.host.app).find((entry) => entry.token === draft.token);
		if (!stored && note.textarea.value === draft.text && note.saved === draft.text) return;
		if (!stored || stored.path !== draft.path || stored.noteId !== draft.noteId || stored.text !== draft.text) {
			throw new Error("The saved draft changed before it could be restored.");
		}
		if (note.saved === draft.text) {
			removeNoteDraft(this.host.app, draft.token, draft.text);
			return;
		}
		if (this.unsaved(note) && note.textarea.value !== draft.text) {
			throw new Error("Another unsaved edit is already open in this note.");
		}
		this.clearTimer(note);
		note.token = draft.token;
		note.persisted = draft.text;
		note.textarea.value = draft.text;
		this.setOpen(note, true, false);
		if (!await this.saveContents(note, true) || note.saved !== draft.text) {
			throw new Error("The draft remains in the note editor and recovery storage because it could not be saved.");
		}
	}

	private unsaved(note: ManagedNote): boolean {
		return note.textarea.value !== note.saved && note.textarea.value !== note.saving;
	}

	private clearTimer(note: ManagedNote): void {
		if (note.timer !== null) this.win.clearTimeout(note.timer);
		note.timer = null;
	}

	private saveContents(note: ManagedNote, quiet: boolean): Promise<boolean> {
		const contents = note.textarea.value;
		if (note.pending) {
			if (!contents.trim()) return Promise.resolve(true);
			note.pending = false;
			return this.enqueue(note, {
				kind: "note-update", id: note.id, update: { contents, popupRect: note.popupRect, open: note.open },
			}, false, contents);
		}
		if (note.linked && !contents) return this.enqueue(note, { kind: "note-delete", id: note.id }, quiet, contents);
		return this.enqueue(note, { kind: "note-update", id: note.id, update: { contents } }, quiet, contents);
	}

	private enqueue(note: ManagedNote | null, mutation: PdfNoteMutation, quiet: boolean, contents?: string): Promise<boolean> {
		if (!this.host.editable()) {
			new Notice("Enable Direct PDF editing on desktop to save PDF notes.");
			return Promise.resolve(false);
		}
		if (note) note.busy++;
		if (note && contents !== undefined) note.saving = contents;
		// Our own /Open write must not read back as an external change that re-collapses a card reopened meanwhile.
		if (note && mutation.kind === "note-update" && mutation.update.open !== undefined) note.writtenOpen = mutation.update.open;
		const run = this.queue.then(async () => {
			try {
				const result = await this.host.save(mutation, quiet);
				if (result && note && contents !== undefined) {
					note.saved = contents;
					this.persistDraft(note);
				}
				return !!result;
			} catch (error) {
				new Notice("HTML++ could not save the PDF note: " + String(error), 0);
				return false;
			} finally {
				if (note) note.busy--;
				if (note && contents !== undefined && note.saving === contents) note.saving = null;
			}
		});
		this.queue = run;
		void run.then(() => this.schedule());
		return run;
	}

	private async remove(note: ManagedNote): Promise<void> {
		this.clearTimer(note);
		if (note.pending) {
			this.discardDraft(note);
			this.removeNote(note);
			this.notes.delete(note.id);
			this.layout();
			return;
		}
		if (await this.enqueue(note, { kind: "note-delete", id: note.id }, true)) {
			this.discardDraft(note);
			this.removeNote(note);
			this.notes.delete(note.id);
			this.refreshNoteVisibility();
			this.layout();
			new Notice("Note deleted and saved.");
		}
	}

	private changeColor(note: ManagedNote, color: HighlightColorName): void {
		if (note.linked) return;
		if (note.color === color) {
			new Notice(`Note is already ${color}; nothing was saved.`);
			return;
		}
		note.color = color;
		this.paint(note);
		void this.enqueue(note, { kind: "note-update", id: note.id, update: { color: this.rgb(color) } }, true).then((saved) => {
			new Notice(saved ? `Note changed to ${color} and saved.` : "The note color could not be changed.");
		});
	}

	private rgb(color: HighlightColorName): [number, number, number] {
		return pdfAnnotationColor(color);
	}

	// ── Menus ──────────────────────────────────────────────────────

	private consumeMenuDismiss(): boolean {
		if (!this.menuDismissed) return false;
		this.menuDismissed = false;
		return true;
	}

	/** Menus opened from note chrome must consume Escape before a focused pin or header key handler. */
	private showDismissibleNoteMenu(menu: Menu, show: () => void): void {
		const dismiss = (key: KeyboardEvent): void => {
			if (key.key !== "Escape" || key.isComposing) return;
			key.preventDefault();
			key.stopImmediatePropagation();
			menu.hide();
		};
		this.doc.addEventListener("keydown", dismiss, true);
		this.win.addEventListener("keydown", dismiss, true);
		menu.onHide(() => {
			this.doc.removeEventListener("keydown", dismiss, true);
			this.win.removeEventListener("keydown", dismiss, true);
			this.menuDismissed = true;
			this.win.setTimeout(() => { this.menuDismissed = false; }, 0);
		});
		show();
	}

	private openMenu(note: ManagedNote, position: { x: number; y: number }): void {
		const menu = new Menu();
		addNoteMenuItems(menu, {
			open: () => this.setOpen(note, true),
			copyLink: () => this.host.copyLink({ page: note.page, id: note.id, contents: note.textarea.value }),
			goToHighlight: note.linked ? () => this.host.flashHighlight(note.page, note.id, 3500) : undefined,
			addCategories: (categories) => this.addCategories(categories, note),
			move: () => this.startMove(note),
			remove: () => void this.remove(note),
		});
		this.showDismissibleNoteMenu(menu, () => menu.showAtPosition(position, this.doc));
	}

	private addCategories(menu: Menu, note: ManagedNote, heading = "Category"): void {
		addHighlightCategories(menu, this.doc, note.color, (color) => this.host.colorLabel(color),
			(color) => this.changeColor(note, color), heading);
	}

	private openCategoryMenu(note: ManagedNote, chip: HTMLElement): void {
		const menu = new Menu();
		this.addCategories(menu, note, "Note category");
		const rect = chip.getBoundingClientRect();
		this.showDismissibleNoteMenu(menu, () => menu.showAtPosition({ x: rect.left, y: rect.bottom }, this.doc));
	}

	// ── Geometry ───────────────────────────────────────────────────

	private scroller(): HTMLElement | null {
		return this.host.contentEl.querySelector<HTMLElement>(".pdf-viewer-container");
	}

	private marginHost(): HTMLElement | null {
		return this.scroller()?.parentElement ?? null;
	}

	private ensureLayer(): HTMLElement {
		const scroller = this.scroller();
		if (!this.layer) {
			this.layer = this.doc.createElement("div");
			this.layer.className = "hpp-pdf-note-layer";
			this.layer.dataset.hppUi = "";
		}
		if (scroller && this.layer.parentElement !== scroller) scroller.append(this.layer);
		else if (!scroller && !this.layer.isConnected) this.host.contentEl.append(this.layer);
		if (scroller && this.observedScroller !== scroller) {
			this.resizeObserver.disconnect();
			this.resizeObserver.observe(scroller);
			const viewer = scroller.querySelector<HTMLElement>(".pdfViewer");
			if (viewer) this.resizeObserver.observe(viewer);
			const onScroll = (): void => this.layout();
			scroller.addEventListener("scroll", onScroll, { passive: true });
			this.cleanups.push(() => scroller.removeEventListener("scroll", onScroll));
			this.observedScroller = scroller;
		}
		return this.layer;
	}

	private pageView(page: number): PdfNotesPageView | null {
		try {
			const view = this.host.viewer()?.getPageView(page - 1);
			return view?.div && view.viewport?.width ? view : null;
		} catch {
			return null;
		}
	}

	private pageBox(page: number): number[] | undefined {
		return this.pageView(page)?.pdfPage?.view;
	}

	/** The layer position of a page's top-left corner, and the pixels per viewport unit. */
	private pageOrigin(view: PdfNotesPageView): { x: number; y: number; scale: number } | null {
		const scroller = this.scroller();
		if (!scroller) return null;
		const page = view.div.getBoundingClientRect();
		const box = scroller.getBoundingClientRect();
		return {
			x: page.left + view.div.clientLeft - box.left - scroller.clientLeft + scroller.scrollLeft,
			y: page.top + view.div.clientTop - box.top - scroller.clientTop + scroller.scrollTop,
			scale: (view.div.clientWidth || page.width) / view.viewport.width,
		};
	}

	private pdfToLayer(page: number, rect: readonly number[]): Rect | null {
		const view = this.pageView(page);
		const origin = view && this.pageOrigin(view);
		if (!view || !origin) return null;
		const [x1, y1, x2, y2] = view.viewport.convertToViewportRectangle([...rect]);
		return {
			left: origin.x + Math.min(x1, x2) * origin.scale,
			top: origin.y + Math.min(y1, y2) * origin.scale,
			right: origin.x + Math.max(x1, x2) * origin.scale,
			bottom: origin.y + Math.max(y1, y2) * origin.scale,
		};
	}

	private layerToPdf(page: number, rect: Rect): PdfAnnotationRect | null {
		const view = this.pageView(page);
		const origin = view && this.pageOrigin(view);
		if (!view || !origin) return null;
		const [ax, ay] = view.viewport.convertToPdfPoint((rect.left - origin.x) / origin.scale, (rect.top - origin.y) / origin.scale);
		const [bx, by] = view.viewport.convertToPdfPoint((rect.right - origin.x) / origin.scale, (rect.bottom - origin.y) / origin.scale);
		const result: PdfAnnotationRect = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
		return result.every(Number.isFinite) ? result.map((value) => Math.round(value * 100) / 100) as PdfAnnotationRect : null;
	}

	private sectionPdfRect(page: number, section: HTMLElement): PdfAnnotationRect | null {
		const scroller = this.scroller();
		if (!scroller) return null;
		const box = scroller.getBoundingClientRect();
		const rect = section.getBoundingClientRect();
		const x = (value: number): number => value - box.left - scroller.clientLeft + scroller.scrollLeft;
		const y = (value: number): number => value - box.top - scroller.clientTop + scroller.scrollTop;
		return this.layerToPdf(page, { left: x(rect.left), top: y(rect.top), right: x(rect.right), bottom: y(rect.bottom) });
	}

	private highlightSection(page: number, id: string): HTMLElement | null {
		return Array.from(this.host.contentEl.querySelectorAll<HTMLElement>(`.page[data-page-number="${page}"] section.highlightAnnotation[data-annotation-id]`))
			.find((element) => element.dataset.annotationId === id) ?? null;
	}

	private pageBlocks(page: number): PdfTextBlock[] | null {
		const cached = this.blocks.get(page);
		if (Array.isArray(cached)) return cached;
		if (cached) return null;
		const pdf = this.host.pdfDocument();
		if (!pdf) return null;
		const key = this.documentKey;
		// A document that is reloading can fail or return nothing; that page is read again on a later layout.
		const promise = Promise.resolve().then(() => pdf.getPage(page)).then(async (proxy) => {
			const content = await proxy.getTextContent();
			const text = findPdfTextBlocks(content.items.filter((item): item is PdfTextRun =>
				typeof (item as PdfTextRun).str === "string" && Array.isArray((item as PdfTextRun).transform)));
			// Figure/image geometry is optional; a page whose operators cannot be read still offers its paragraphs.
			const operators = await proxy.getOperatorList?.().catch(() => null);
			const view = (proxy as { view?: number[] }).view ?? this.pageBox(page);
			const width = view && view.length >= 4 ? Math.abs(view[2] - view[0]) : undefined;
			const height = view && view.length >= 4 ? Math.abs(view[3] - view[1]) : undefined;
			return operators ? [...text, ...await findPdfFigureBlocksAsync(operators, this.win, width, height)] : text;
		})
			.catch(() => null);
		this.blocks.set(page, promise);
		void promise.then((blocks) => {
			if (key !== this.documentKey || this.blocks.get(page) !== promise) return;
			if (blocks) {
				this.blocks.set(page, blocks);
				this.schedule();
			} else this.blocks.delete(page);
		});
		return null;
	}

	/** The block a text note is attached to, or the highlight a linked note belongs to, in PDF coordinates. */
	private anchorPdfRect(note: ManagedNote): PdfAnnotationRect {
		const rect = note.record.rect;
		if (note.linked) return rect;
		const blocks = this.pageBlocks(note.page);
		const center: [number, number] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
		const block = blocks ? findPdfTextBlock(blocks, note.record.anchor, center) : null;
		return block ? block.rect : rect;
	}

	// ── Layout ─────────────────────────────────────────────────────

	private schedule(): void {
		if (this.disposed || this.frame) return;
		this.frame = this.win.requestAnimationFrame(() => {
			this.frame = 0;
			this.layout();
		});
	}

	private layout(): void {
		if (this.disposed) return;
		const key = this.host.pdfDocument() as object | null;
		if (key !== this.documentKey) {
			this.documentKey = key;
			this.blocks.clear();
			if (key) this.reload();
		}
		if (!this.scroller()) return;
		this.ensureLayer();
		const scroller = this.scroller();
		const viewport = scroller?.getBoundingClientRect();
		if (!viewport || viewport.width <= 0 || viewport.height <= 0) return;
		for (const page of Array.from(this.host.contentEl.querySelectorAll<HTMLElement>(".page[data-page-number]"))) {
			const rect = page.getBoundingClientRect();
			if (viewport && (rect.bottom < viewport.top - viewport.height || rect.top > viewport.bottom + viewport.height)) continue;
			const number = this.pageOfNode(page);
			if (number) this.pageBlocks(number);
		}
		const theme = noteThemeOf(this.host.contentEl);
		for (const note of this.notes.values()) {
			this.refreshStyle(note);
			const card = this.pdfToLayer(note.page, note.popupRect);
			const anchor = this.pdfToLayer(note.page, this.anchorPdfRect(note));
			if (card) {
				const view = this.pageView(note.page);
				const width = Math.max(MIN_CARD_WIDTH, card.right - card.left);
				const height = Math.max(MIN_CARD_HEIGHT, card.bottom - card.top);
				const pageRight = view ? (this.pageOrigin(view)?.x ?? 0) + view.div.clientWidth : card.right;
				// Keep the card inside the page and the visible viewer width, as HTML keeps notes inside its frame.
				const scroller = this.scroller();
				const layerLeft = this.layer?.getBoundingClientRect().left ?? 0;
				const visibleRight = Math.min(scroller ? scroller.scrollLeft + scroller.clientWidth : pageRight, this.win.innerWidth - CARD_WINDOW_MARGIN - layerLeft);
				const visibleLeft = Math.max(scroller?.scrollLeft ?? 0, CARD_WINDOW_MARGIN - layerLeft);
				const left = Math.max(visibleLeft, Math.min(card.left, pageRight - width, visibleRight - width));
				this.setBox(note.wrapper, { left, top: card.top, right: 0, bottom: 0 }, width, height);
			}
			note.wrapper.hidden = !note.open || !card;
			if (anchor) {
				this.setBox(note.anchorBox, anchor, anchor.right - anchor.left, anchor.bottom - anchor.top);
				note.anchorBox.dataset.page = String(note.page);
			}
			note.anchorBox.hidden = !anchor;
			const highlight = note.linked ? getHighlightColor(note.color, theme) : null;
			note.anchorBox.style.setProperty("--hpp-note-pin-focus-color", highlight ?? getHighlightColor(note.color, theme));
		}
		this.layoutPins();
		this.refreshNoteVisibility();
	}

	private setBox(element: HTMLElement, rect: Rect, width: number, height: number): void {
		const values: [string, string][] = [
			["left", `${Math.round(rect.left)}px`], ["top", `${Math.round(rect.top)}px`],
			["width", `${Math.round(width)}px`], ["height", `${Math.round(height)}px`],
		];
		for (const [property, value] of values) if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
	}

	private layoutPins(): void {
		const scroller = this.scroller();
		const host = this.marginHost();
		if (!scroller || !host) return;
		const collapsed = Array.from(this.notes.values()).filter((note) => !note.open && !note.pending);
		if (!this.margin && collapsed.length) {
			this.margin = this.doc.createElement("div");
			this.margin.className = "hpp-note-margin hpp-pdf-note-margin";
			this.margin.dataset.hppUi = "";
		}
		const margin = this.margin;
		if (!margin) return;
		if (margin.parentElement !== host) host.append(margin);
		margin.hidden = !collapsed.length;
		for (const note of this.notes.values()) {
			if (collapsed.includes(note) || !note.pin) continue;
			if (this.hoveredPin === note.pin) this.hoveredPin = null;
			if (this.focusedPin === note.pin) this.focusedPin = null;
			note.pin.remove();
			note.pin = null;
		}
		const scrollerRect = scroller.getBoundingClientRect();
		const marginRect = margin.getBoundingClientRect();
		const positions = collapsed.map((note) => {
			const box = note.anchorBox.getBoundingClientRect();
			const top = note.anchorBox.hidden ? scrollerRect.top - marginRect.top : box.top - marginRect.top;
			return { note, top };
		}).sort((left, right) => left.top - right.top);
		const theme = noteThemeOf(this.host.contentEl);
		const items: NotePinLayoutItem[] = [];
		for (const { note, top } of positions) {
			if (!note.pin) note.pin = this.createPin(margin, note);
			paintNotePin(note.pin, note.color, theme, notePreview(note.textarea.value, note.id), this.pinLabel(note));
			items.push({
				pin: note.pin, top, direction: this.updatePinDirection(note), label: notePreview(note.textarea.value, note.id),
				kind: note.linked ? "highlight" : note.record.anchor?.startsWith("image:") ? "image" : "paragraph",
			});
		}
		placeGroupedNotePins(margin, items, fitNoteMargin(margin, scrollerRect));
		this.refreshAnchorOutline();
	}

	private pinLabel(note: ManagedNote): string {
		if (!note.linked) return notePinLabel({ kind: note.record.anchor?.startsWith("image:") ? "image" : "paragraph" });
		const section = this.highlightSection(note.page, note.id);
		return notePinLabel({ kind: "highlight", text: section?.textContent ?? "" });
	}

	private createPin(margin: HTMLElement, note: ManagedNote): HTMLButtonElement {
		const pin: HTMLButtonElement = createNotePin(margin, note.id, {
			open: () => this.openFromPin(note, pin),
			hoverChanged: (hovered) => {
				if (hovered) this.hoveredPin = pin;
				else if (this.hoveredPin === pin) this.hoveredPin = null;
				this.updatePinDirection(note);
				this.refreshAnchorOutline();
			},
			focusChanged: (focused) => {
				if (focused) this.focusedPin = pin;
				else if (this.focusedPin === pin) this.focusedPin = null;
				this.refreshAnchorOutline();
			},
			menu: (event) => this.openMenu(note, { x: event.clientX, y: event.clientY }),
			remove: () => void this.remove(note),
			move: () => this.startMove(note),
			escape: () => { if (!this.consumeMenuDismiss()) this.scroller()?.focus(); },
			placing: () => !!this.placement,
		});
		return pin;
	}

	private updatePinDirection(note: ManagedNote): Direction | null {
		const pin = note.pin;
		const scroller = this.scroller();
		if (!pin || !scroller) return null;
		let direction: Direction | null = null;
		if (!this.placement && !note.anchorBox.hidden) {
			const rect = note.anchorBox.getBoundingClientRect();
			const view = scroller.getBoundingClientRect();
			const visible = rect.bottom > view.top && rect.top < view.bottom && rect.right > view.left && rect.left < view.right;
			if (!visible) direction = relativeDirection(
				{ x: rect.left, y: rect.top, w: rect.width, h: rect.height },
				{ x: view.left, y: view.top, w: view.width, h: view.height },
			);
		}
		setNotePinIcon(pin, direction, note.linked ? "highlight" : note.record.anchor?.startsWith("image:") ? "image" : "paragraph");
		return direction;
	}

	private refreshAnchorOutline(): void {
		const keyboard = this.focusedPin?.matches(":focus-visible") ? this.focusedPin : null;
		const active = new Set([this.hoveredPin, keyboard].filter((pin): pin is HTMLButtonElement => !!pin && !pin.hidden));
		const setting = this.host.flashSetting();
		for (const note of this.notes.values()) {
			const on = !!note.pin && active.has(note.pin) && !this.placement &&
				(!note.linked || setting === "highlight" || setting === "both");
			note.anchorBox.classList.toggle("hpp-note-pin-focus-target", on);
		}
	}

	// ── Highlight hover ────────────────────────────────────────────

	private trackHighlightHover(event: MouseEvent): void {
		const target = event.target;
		if (this.placement || !(target instanceof (this.win as Window & typeof globalThis).Element)) return;
		if (target.closest(".hpp-pdf-note, .hpp-pdf-note-margin, .hpp-note-pin, [data-hpp-ui]")) {
			this.hoveredHighlight = null;
			this.hoveredAnchorNote = null;
			return;
		}
		const section = target.closest<HTMLElement>("section.highlightAnnotation[data-annotation-id]") ??
			this.highlightAtPoint(event.clientX, event.clientY);
		const id = section?.dataset.annotationId ?? null;
		if (id !== this.hoveredHighlight) {
			this.hoveredHighlight = id;
			if (id) {
				const note = this.notes.get(id);
				const setting = this.host.flashSetting();
				if (note && !note.pending && (setting === "note" || setting === "both")) this.flashNote(note);
			}
		}
		if (id) {
			this.hoveredAnchorNote = null;
			return;
		}
		const anchorNote = this.unlinkedNoteAtPoint(event.clientX, event.clientY);
		const anchorId = anchorNote?.id ?? null;
		if (anchorId === this.hoveredAnchorNote) return;
		this.hoveredAnchorNote = anchorId;
		if (!anchorNote || anchorNote.pending || !this.host.flashUnlinkedNoteOnHover()) return;
		this.flashNote(anchorNote);
	}

	private unlinkedNoteAtPoint(x: number, y: number): ManagedNote | null {
		for (const note of this.notes.values()) {
			if (note.linked || note.pending || note.anchorBox.hidden) continue;
			const rect = note.anchorBox.getBoundingClientRect();
			if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return note;
		}
		return null;
	}

	private highlightAtPoint(x: number, y: number): HTMLElement | null {
		for (const note of this.notes.values()) {
			if (!note.linked || note.anchorBox.hidden) continue;
			const rect = note.anchorBox.getBoundingClientRect();
			if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
				return this.highlightSection(note.page, note.id);
			}
		}
		return null;
	}

	private flashNote(note: ManagedNote): void {
		this.layout();
		const target = note.open ? note.panel : note.pin;
		if (!target) return;
		if (this.margin && target === note.pin) revealNotePinInMargin(this.margin, target);
		this.flashAnimation?.cancel();
		this.flashAnimation = animateNoteFlash(target, targetHighlightColor(this.host.contentEl), LINKED_FLASH_DURATION);
	}

	/** Outlines the linked highlight in place, like HTML's outline flash when a linked note opens. */
	private flashAnchor(note: ManagedNote): void {
		this.layout();
		if (note.anchorBox.hidden) return;
		this.anchorAnimation?.cancel();
		this.anchorAnimation = animateNoteFlash(note.anchorBox, getHighlightColor(note.color, noteThemeOf(this.host.contentEl)), LINKED_FLASH_DURATION);
	}

	// ── Moving and resizing cards ──────────────────────────────────

	private cardRect(note: ManagedNote): Rect {
		const left = parseFloat(note.wrapper.style.left) || 0;
		const top = parseFloat(note.wrapper.style.top) || 0;
		return { left, top, right: left + note.wrapper.offsetWidth, bottom: top + note.wrapper.offsetHeight };
	}

	private commitCard(note: ManagedNote, rect: Rect): void {
		const popupRect = this.layerToPdf(note.page, rect);
		if (!popupRect || samePdfRect(popupRect, note.popupRect)) return;
		note.popupRect = popupRect;
		this.layout();
		if (!note.pending) void this.enqueue(note, { kind: "note-update", id: note.id, update: { popupRect } }, true);
	}

	private moveCard(note: ManagedNote, dx: number, dy: number, commit: boolean): void {
		const rect = this.cardRect(note);
		const moved = { left: rect.left + dx, top: rect.top + dy, right: rect.right + dx, bottom: rect.bottom + dy };
		note.wrapper.style.left = `${moved.left}px`;
		note.wrapper.style.top = `${moved.top}px`;
		if (commit) this.commitCard(note, moved);
	}

	private dragCard(note: ManagedNote, startX: number, startY: number, event: MouseEvent): void {
		const scroller = this.scroller();
		const start = this.cardRect(note);
		const startScroll = scroller?.scrollTop ?? 0;
		let pointer = { x: event.clientX, y: event.clientY };
		let scrollTimer = 0;
		const placementStart = note.linked ? null : this.startPlacement(note.id);
		const updateTarget = (): void => {
			const placement = this.placement;
			if (!placement) return;
			const box = this.candidateAt(pointer.x, pointer.y);
			const target = box ? placement.targets.get(box) : undefined;
			this.setPlacementTarget(target?.kind === "block" && target.page === note.page ? box : null, false);
		};
		const apply = (): void => {
			const dy = pointer.y - startY + (scroller ? scroller.scrollTop - startScroll : 0);
			note.wrapper.style.left = `${start.left + pointer.x - startX}px`;
			note.wrapper.style.top = `${start.top + dy}px`;
			updateTarget();
		};
		const autoScroll = (): void => {
			scrollTimer = 0;
			if (!scroller) return;
			const box = scroller.getBoundingClientRect();
			const step = noteDragScrollStep(pointer.y, box.top, box.bottom);
			if (!step) return;
			scroller.scrollTop += step;
			apply();
			scrollTimer = this.win.requestAnimationFrame(autoScroll);
		};
		const move = (moveEvent: MouseEvent): void => {
			pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
			apply();
			if (!scrollTimer) scrollTimer = this.win.requestAnimationFrame(autoScroll);
		};
		const up = (): void => {
			this.doc.removeEventListener("mousemove", move, true);
			this.doc.removeEventListener("mouseup", up, true);
			if (scrollTimer) this.win.cancelAnimationFrame(scrollTimer);
			const rect = this.cardRect(note);
			const finishDrop = async (): Promise<void> => {
				if (placementStart) {
					const started = await placementStart.catch(() => false);
					const placement = this.placement;
					const box = placement && started ? this.candidateAt(pointer.x, pointer.y) : null;
					const target = box ? placement?.targets.get(box) : undefined;
					if (placement && this.placement === placement) this.stopPlacement();
					if (target?.kind === "block" && target.page === note.page &&
						await this.attachDraggedNote(note, target.block, rect)) return;
				}
				this.commitCard(note, rect);
			};
			void finishDrop();
		};
		this.doc.addEventListener("mousemove", move, true);
		this.doc.addEventListener("mouseup", up, true);
		apply();
	}

	/** Re-anchors a card dragged onto a paragraph or image, keeping the dropped card position. */
	private async attachDraggedNote(note: ManagedNote, block: PdfTextBlock, rect: Rect): Promise<boolean> {
		const anchor = pdfTextBlockAnchor(block);
		if (note.record.anchor === anchor) return false;
		const box = this.pageBox(note.page);
		const point = pdfNoteIconPoint(block.rect, box);
		const popupRect = this.layerToPdf(note.page, rect) ?? note.popupRect;
		const saved = await this.enqueue(note, {
			kind: "note-update", id: note.id, update: { anchor, point, popupRect },
		}, true);
		if (!saved) {
			this.layout();
			return true;
		}
		note.record = { ...note.record, anchor, rect: [point[0] - 8, point[1] - 8, point[0] + 8, point[1] + 8] };
		note.popupRect = popupRect;
		this.layout();
		this.setOpen(note, true, false);
		new Notice(`Note attached to the selected ${block.kind === "image" ? "image" : "paragraph"} and saved.`);
		return true;
	}

	private resizeCard(note: ManagedNote, event: MouseEvent): void {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const start = this.cardRect(note);
		const move = (moveEvent: MouseEvent): void => {
			note.wrapper.style.width = `${Math.max(MIN_CARD_WIDTH, start.right - start.left + moveEvent.clientX - event.clientX)}px`;
			note.wrapper.style.height = `${Math.max(MIN_CARD_HEIGHT, start.bottom - start.top + moveEvent.clientY - event.clientY)}px`;
		};
		const up = (): void => {
			this.doc.removeEventListener("mousemove", move, true);
			this.doc.removeEventListener("mouseup", up, true);
			this.commitCard(note, this.cardRect(note));
		};
		this.doc.addEventListener("mousemove", move, true);
		this.doc.addEventListener("mouseup", up, true);
	}

	// ── Placement ──────────────────────────────────────────────────

	toggleSelectedPlacement(): void {
		if (this.placement) this.cancelPlacement();
		else void this.startPlacement();
	}

	private startMove(note: ManagedNote): void {
		if (note.linked) {
			new Notice("A highlight note stays attached to its highlight.");
			return;
		}
		void this.startPlacement(note.id);
	}

	async startPlacement(movingId: string | null = null): Promise<boolean> {
		if (this.placement) {
			this.cancelPlacement();
			return false;
		}
		if (!this.host.editable()) {
			new Notice("Enable Direct PDF editing on desktop to add a PDF note.");
			return false;
		}
		this.host.beforePlacement();
		const layer = this.ensureLayer();
		const scroller = this.scroller();
		if (!scroller) return false;
		const label = layer.createDiv({ attr: { "data-hpp-note-target-label": "true", "aria-hidden": "true" } });
		label.textContent = notePlacementLabel(!!movingId);
		const moving = movingId ? this.notes.get(movingId) : undefined;
		const color = moving?.color ?? this.host.noteColor();
		const theme = noteThemeOf(this.host.contentEl);
		const fill = getHighlightColor(color, theme);
		scroller.setCssProps({
			"--hpp-note-placement-fill": fill,
			"--hpp-note-placement-edge": `color-mix(in srgb, ${fill} 65%, ${theme === "dark" ? "#fff" : "#000"})`,
			"--hpp-note-placement-text": getHighlightTextColor(color, theme),
		});
		const placement: Placement = { candidates: [], targets: new Map(), target: null, movingId, placing: false, label };
		this.placement = placement;
		scroller.classList.add("hpp-note-placement-active");
		this.host.placementChanged(true);
		this.status.textContent = NOTE_PLACEMENT_PROMPT;
		await this.collectCandidates(placement);
		if (this.placement !== placement) return false;
		if (!placement.candidates.length) {
			this.clearPlacement();
			new Notice("No visible paragraph, text block or image can anchor a note.");
			return false;
		}
		const current = moving ? placement.candidates.find((box) => {
			const target = placement.targets.get(box);
			return target?.kind === "block" && target.page === moving.page && samePdfRect(target.block.rect, this.anchorPdfRect(moving));
		}) : null;
		const visible = firstVisibleNoteAnchor(this.doc, placement.candidates.filter((box) => {
			const rect = box.getBoundingClientRect();
			const view = scroller.getBoundingClientRect();
			return rect.bottom > view.top && rect.top < view.bottom;
		}));
		this.setPlacementTarget(current ?? visible ?? placement.candidates[0] ?? null, true);
		return true;
	}

	private async collectCandidates(placement: Placement): Promise<void> {
		const scroller = this.scroller();
		const viewer = this.host.viewer();
		if (!scroller || !viewer) return;
		const view = scroller.getBoundingClientRect();
		const pages = Array.from(this.host.contentEl.querySelectorAll<HTMLElement>(".page[data-page-number]"))
			.filter((page) => {
				const rect = page.getBoundingClientRect();
				return rect.bottom > view.top - view.height && rect.top < view.bottom + view.height;
			})
			.map((page) => Number(page.dataset.pageNumber))
			.filter((page) => Number.isInteger(page) && page > 0);
		const layer = this.ensureLayer();
		for (const page of pages) {
			let blocks = this.pageBlocks(page);
			if (!blocks) {
				await this.blocks.get(page);
				if (this.placement !== placement) return;
				blocks = this.pageBlocks(page) ?? [];
			}
			const moving = placement.movingId;
			for (const section of Array.from(this.host.contentEl.querySelectorAll<HTMLElement>(`.page[data-page-number="${page}"] section.highlightAnnotation[data-annotation-id]`))) {
				const id = section.dataset.annotationId!;
				if (moving) break;
				const rect = this.sectionPdfRect(page, section);
				if (!rect) continue;
				this.addCandidate(placement, layer, page, rect, { kind: "highlight", page, id, text: section.textContent ?? "" });
			}
			for (const block of blocks) {
				this.addCandidate(placement, layer, page, block.rect, { kind: "block", page, block });
			}
		}
		placement.candidates.sort((left, right) => {
			const a = left.getBoundingClientRect();
			const b = right.getBoundingClientRect();
			return a.top - b.top || a.left - b.left;
		});
	}

	private addCandidate(placement: Placement, layer: HTMLElement, page: number, pdfRect: readonly number[], target: PlacementTarget): void {
		const rect = this.pdfToLayer(page, pdfRect);
		if (!rect) return;
		const box = layer.createDiv({ cls: "hpp-pdf-note-candidate hpp-note-anchor-candidate", attr: { "aria-hidden": "true", "data-kind": target.kind === "block" && target.block.kind === "image" ? "image" : target.kind } });
		this.setBox(box, rect, rect.right - rect.left, rect.bottom - rect.top);
		box.addEventListener("pointerdown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			event.stopPropagation();
			this.setPlacementTarget(box, true);
			void this.place(box);
		});
		box.addEventListener("pointerenter", () => this.setPlacementTarget(box, false));
		placement.candidates.push(box);
		placement.targets.set(box, target);
	}

	private candidateAt(x: number, y: number): HTMLElement | null {
		const placement = this.placement;
		if (!placement) return null;
		let best: HTMLElement | null = null;
		let bestArea = Infinity;
		for (const box of placement.candidates) {
			const rect = box.getBoundingClientRect();
			if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
			const area = rect.width * rect.height;
			if (area < bestArea) {
				best = box;
				bestArea = area;
			}
		}
		return best;
	}

	private setPlacementTarget(target: HTMLElement | null, announce: boolean): void {
		const placement = this.placement;
		if (!placement) return;
		if (target && !placement.targets.has(target)) target = null;
		if (placement.target !== target) placement.target?.classList.remove("hpp-note-anchor-active");
		placement.target = target;
		if (!target) {
			placement.label.classList.remove("hpp-note-target-label-visible");
			return;
		}
		target.classList.add("hpp-note-anchor-active");
		const rect = target.getBoundingClientRect();
		placement.label.classList.add("hpp-note-target-label-visible");
		const { left, top } = notePlacementLabelPosition(rect, this.win.innerWidth);
		placement.label.setCssProps({ "--hpp-note-label-left": `${left}px`, "--hpp-note-label-top": `${top}px` });
		if (announce) this.status.textContent = noteAnchorStatus(placement.candidates.indexOf(target), placement.candidates.length);
	}

	private handlePlacementKey(event: KeyboardEvent): void {
		const placement = this.placement;
		if (!placement || event.isComposing) return;
		const action = notePlacementKey(event);
		if (!action) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (action.kind === "cancel") this.cancelPlacement();
		else if (action.kind === "place") {
			if (placement.target) void this.place(placement.target);
		} else if (action.kind === "spatial" || action.kind === "related") {
			const next = action.kind === "related"
				? nextNoteAnchor(placement.candidates, placement.target, action.step)
				: spatialNoteAnchor(placement.candidates, placement.target, action.direction);
			next?.scrollIntoView({ block: "nearest", inline: "nearest" });
			this.setPlacementTarget(next, true);
		}
	}

	cancelPlacement(): void {
		if (!this.placement) return;
		this.clearPlacement();
		new Notice("Note placement canceled; the PDF was not changed.");
	}

	/** Ends placement quietly because another tool took over. */
	stopPlacement(): void {
		this.clearPlacement();
	}

	private clearPlacement(): void {
		const placement = this.placement;
		if (!placement) return;
		this.placement = null;
		for (const box of placement.candidates) box.remove();
		placement.label.remove();
		const scroller = this.scroller();
		scroller?.classList.remove("hpp-note-placement-active");
		scroller?.setCssProps({ "--hpp-note-placement-fill": "", "--hpp-note-placement-edge": "", "--hpp-note-placement-text": "" });
		this.status.textContent = "";
		this.host.placementChanged(false);
		this.refreshAnchorOutline();
	}

	private async place(box: HTMLElement): Promise<void> {
		const placement = this.placement;
		const target = placement?.targets.get(box);
		if (!placement || !target || placement.placing) return;
		placement.placing = true;
		const moving = placement.movingId ? this.notes.get(placement.movingId) : undefined;
		this.clearPlacement();
		await this.placeTarget(target, moving);
	}

	private async placeTarget(target: PlacementTarget, moving?: ManagedNote): Promise<void> {
		if (target.kind === "highlight") {
			if (!await this.openNote(target.page, target.id, { highlight: { text: target.text } })) {
				new Notice("The selected highlight is no longer available.");
			}
			return;
		}
		const element = target.block.kind === "image" ? "image" : "paragraph";
		const box2 = this.pageBox(target.page);
		const anchor = pdfTextBlockAnchor(target.block);
		const point = pdfNoteIconPoint(target.block.rect, box2);
		if (moving) {
			const popupRect = defaultPdfNotePopupRect(target.block.rect, box2);
			const saved = await this.enqueue(moving, {
				kind: "note-update", id: moving.id, update: { anchor, point, popupRect },
			}, true);
			if (!saved) return;
			moving.record = { ...moving.record, page: target.page, anchor, rect: [point[0] - 8, point[1] - 8, point[0] + 8, point[1] + 8] };
			moving.popupRect = popupRect;
			this.layout();
			this.setOpen(moving, true, false);
			new Notice(`Note attached to the selected ${element} and saved.`);
			return;
		}
		const color = this.host.noteColor();
		const popupRect = defaultPdfNotePopupRect(target.block.rect, box2);
		const result = await this.queueCreate({ page: target.page, point, contents: "", color: this.rgb(color), popupRect, open: true, anchor });
		if (!result?.id) return;
		await this.ready();
		await this.loading;
		const note = this.notes.get(result.id);
		if (note) this.setOpen(note, true, false);
		new Notice(`Note added to the selected ${element} and saved.`);
	}

	// ── Selection and image entry points ──────────────────────────

	private pageOfNode(node: Node | null): number | null {
		const element = node?.instanceOf(Element) ? node : node?.parentElement;
		const page = Number(element?.closest<HTMLElement>(".page[data-page-number]")?.dataset.pageNumber);
		return Number.isInteger(page) && page > 0 ? page : null;
	}

	private clientToPdf(page: number, rect: { left: number; top: number; right: number; bottom: number }): PdfAnnotationRect | null {
		const scroller = this.scroller();
		if (!scroller) return null;
		const box = scroller.getBoundingClientRect();
		const x = (value: number): number => value - box.left - scroller.clientLeft + scroller.scrollLeft;
		const y = (value: number): number => value - box.top - scroller.clientTop + scroller.scrollTop;
		return this.layerToPdf(page, { left: x(rect.left), top: y(rect.top), right: x(rect.right), bottom: y(rect.bottom) });
	}

	private async loadBlocks(page: number): Promise<PdfTextBlock[]> {
		const blocks = this.pageBlocks(page);
		if (blocks) return blocks;
		await this.blocks.get(page);
		return this.pageBlocks(page) ?? [];
	}

	/** Finds the one paragraph that contains a text selection, as HTML's noteAnchorForRange does for elements. */
	async blockForRange(range: Range): Promise<{ page: number; block: PdfTextBlock } | null> {
		const page = this.pageOfNode(range.startContainer);
		if (!page || page !== this.pageOfNode(range.endContainer)) return null;
		const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0)
			.map((rect) => this.clientToPdf(page, rect)).filter((rect): rect is PdfAnnotationRect => !!rect);
		if (!rects.length) return null;
		const blocks = (await this.loadBlocks(page)).filter((block) => block.kind !== "image");
		const tolerance = 2;
		const block = blocks.find((candidate) => rects.every((rect) => {
			const [cx, cy] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
			const [l, b, r, t] = candidate.rect;
			return cx >= l - tolerance && cx <= r + tolerance && cy >= b - tolerance && cy <= t + tolerance;
		}));
		return block ? { page, block } : null;
	}

	/** Adds a note to the paragraph that contains the selection; returns false with HTML's notice when none does. */
	async addNoteForRange(range: Range): Promise<boolean> {
		if (!this.host.editable()) {
			new Notice("Enable Direct PDF editing on desktop to add a PDF note.");
			return false;
		}
		const target = await this.blockForRange(range);
		if (!target) {
			new Notice("Select text within one visible paragraph or text block to anchor a note.");
			return false;
		}
		this.clearPlacement();
		await this.placeTarget({ kind: "block", page: target.page, block: target.block });
		return true;
	}

	/** Returns the detected image under a viewport point; blocks come from the cache that layout warms for rendered pages. */
	imageAt(clientX: number, clientY: number, element: Element | null): { page: number; block: PdfTextBlock } | null {
		const page = this.pageOfNode(element);
		if (!page) return null;
		const point = this.clientToPdf(page, { left: clientX, top: clientY, right: clientX, bottom: clientY });
		if (!point) return null;
		const block = (this.pageBlocks(page) ?? []).find((candidate) => candidate.kind === "image" &&
			point[0] >= candidate.rect[0] && point[0] <= candidate.rect[2] && point[1] >= candidate.rect[1] && point[1] <= candidate.rect[3]);
		return block ? { page, block } : null;
	}

	async addNoteToBlock(page: number, block: PdfTextBlock): Promise<void> {
		if (!this.host.editable()) {
			new Notice("Enable Direct PDF editing on desktop to add a PDF note.");
			return;
		}
		this.clearPlacement();
		await this.placeTarget({ kind: "block", page, block });
	}


	/** True when the page containing this element has not finished loading its text and image geometry. */
	imageBlocksPending(_clientX: number, _clientY: number, element: Element | null): boolean {
		const page = this.pageOfNode(element);
		if (!page) return false;
		this.pageBlocks(page);
		return !Array.isArray(this.blocks.get(page));
	}

	/** Resolves imageAt after the page's text and image geometry finishes loading. */
	async imageAtAsync(clientX: number, clientY: number, element: Element | null): Promise<{ page: number; block: PdfTextBlock } | null> {
		const page = this.pageOfNode(element);
		if (!page) return null;
		await this.loadBlocks(page);
		return this.imageAt(clientX, clientY, element);
	}
	/** Copies the rendered pixels of a detected image, as HTML's Copy image does for snapshot images. */
	async copyImage(page: number, block: PdfTextBlock): Promise<void> {
		const diagnostic: PdfImageCopyDiagnostic = {
			startedAt: new Date().toISOString(), stages: [], maxVisibleTaskGapMs: 0,
		};
		this.imageCopyDiagnostics.push(diagnostic);
		if (this.imageCopyDiagnostics.length > 8) this.imageCopyDiagnostics.shift();
		const started = this.win.performance.now();
		const step = (name: string): void => {
			diagnostic.stages.push({ name, elapsedMs: Math.round(this.win.performance.now() - started) });
		};
		if (this.imageCopyWatch !== null) this.win.clearInterval(this.imageCopyWatch);
		let previous = started;
		let visible = this.doc.visibilityState === "visible";
		this.imageCopyWatch = this.win.setInterval(() => {
			const now = this.win.performance.now();
			if (visible && this.doc.visibilityState === "visible") {
				diagnostic.maxVisibleTaskGapMs = Math.max(diagnostic.maxVisibleTaskGapMs, Math.round(now - previous));
			}
			visible = this.doc.visibilityState === "visible";
			previous = now;
			if (now - started >= 60_000 && this.imageCopyWatch !== null) {
				this.win.clearInterval(this.imageCopyWatch);
				this.imageCopyWatch = null;
				step("watch.end");
			}
		}, 100);
		step("begin");
		try {
			const view = this.pageView(page);
			const canvas = view?.div.querySelector<HTMLCanvasElement>(".canvasWrapper > canvas");
			const layer = this.pdfToLayer(page, block.rect);
			const origin = view && this.pageOrigin(view);
			if (!view || !canvas || !layer || !origin) throw new Error("The image is not rendered.");
			const win = this.win as Window & typeof globalThis;
			if (!win.ClipboardItem) throw new Error("Image clipboard access is unavailable in this window.");
			const canvasBox = canvas.getBoundingClientRect();
			const pageBox = view.div.getBoundingClientRect();
			if (!canvasBox.width || !canvasBox.height || !canvas.width || !canvas.height) {
				throw new Error("The PDF page canvas is not ready.");
			}
			const sx = canvas.width / canvasBox.width;
			const sy = canvas.height / canvasBox.height;
			const offsetX = canvasBox.left - pageBox.left;
			const offsetY = canvasBox.top - pageBox.top;
			const left = Math.max(0, Math.round((layer.left - origin.x - offsetX) * sx));
			const top = Math.max(0, Math.round((layer.top - origin.y - offsetY) * sy));
			const width = Math.min(canvas.width - left, Math.round((layer.right - layer.left) * sx));
			const height = Math.min(canvas.height - top, Math.round((layer.bottom - layer.top) * sy));
			if (width <= 0 || height <= 0) throw new Error("The image has no rendered pixels.");
			const crop = this.doc.createElement("canvas");
			const scale = Math.min(1, 4096 / Math.max(width, height));
			crop.width = Math.max(1, Math.round(width * scale));
			crop.height = Math.max(1, Math.round(height * scale));
			diagnostic.source = [width, height];
			diagnostic.output = [crop.width, crop.height];
			const context = crop.getContext("2d");
			if (!context) throw new Error("The image could not be rendered.");
			step("draw.begin");
			context.drawImage(canvas, left, top, width, height, 0, 0, crop.width, crop.height);
			step("draw.end");
			step("encode.begin");
			const png = new Promise<Blob>((resolve, reject) => crop.toBlob((result) => {
				step("encode.end");
				diagnostic.bytes = result?.size;
				if (result) resolve(result);
				else reject(new Error("The image could not be encoded."));
			}, "image/png"));
			step("clipboard.begin");
			const [copied] = await Promise.all([
				writeClipboardItemsIn(win, [new win.ClipboardItem({ "image/png": png })]), png,
			]);
			step("clipboard.end");
			if (!copied) throw new Error("Image clipboard access is unavailable in this window.");
			new Notice("Image copied.");
			step("end");
		} catch (error) {
			step("error");
			diagnostic.error = String(error).slice(0, 300);
			new Notice("HTML++ could not copy the image: " + String(error));
		}
	}

	private queueCreate(options: PdfTextNoteCreateOptions): Promise<{ id?: string } | null> {
		const run = this.queue.then(() => this.host.save({ kind: "note", options }, true).catch((error: unknown) => {
			new Notice("HTML++ could not add the PDF note: " + String(error), 0);
			return null;
		}));
		this.queue = run;
		return run;
	}
}
