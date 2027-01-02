import { loadPdfJs, Notice, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import {
	InkEditor,
	cloneInkStroke,
	inkStrokeBounds,
	outlineInkStroke,
	type InkColorName,
	type InkEdit,
	type InkPoint,
	type InkStroke,
	type InkTool,
} from "commons/ink";
import type { PdfViewerHandle } from "commons/pdf";
import type { PdfInkOp, PdfInkStrokeRecord } from "commons/pdf/direct-edit";
import { InkPointerController, type InkPointerCallbacks, type InkPointerPoint } from "./ink-input";
import type { HighlightColorName } from "commons/color";
import { inkPresetRgb, type InkToolbarState } from "./ink-presets";
import { drawInkSelection, findInkStrokeAt, inkSelectionContains, selectInkDrawingAt } from "./ink-geometry";
import { clearSelectedHighlightRegion } from "./highlight-region";
import { inkKeyCommand } from "./ink-keys";
import { targetHighlightColor } from "./navigation";
import { createInkSelectionBar, type InkSelectionBar, type InkSelectionBarCallbacks } from "./ink-toolbar";
import type { CopyPresetSettings, LinkTemplatePreset } from "./copy-presets";
import { InkAutosave } from "./ink-autosave";
import { createGestureZoomer, type SnapshotZoomer } from "./snapshot-gestures";
import { inkBlendMode } from "./ink-blend";
type PdfInkAddStroke = Extract<PdfInkOp, { kind: "add" }>["strokes"][number];
interface PdfInkViewport {
	width?: number;
	height?: number;
	rotation?: number;
	convertToPdfPoint?: (x: number, y: number) => number[];
	convertToViewportPoint?: (x: number, y: number) => number[];
}

interface PdfPageRenderTask {
	promise: Promise<void>;
	cancel?: () => void;
}

interface PdfPageProxyLike {
	render(params: Record<string, unknown>): PdfPageRenderTask;
}

interface PdfBackgroundTask {
	promise: Promise<{ getPage(page: number): Promise<PdfPageProxyLike> }>;
	destroy(): Promise<void>;
}

function isPdfJsLibrary(value: unknown): value is { getDocument(options: { data: Uint8Array }): PdfBackgroundTask } {
	return !!value && typeof value === "object" && typeof Reflect.get(value, "getDocument") === "function";
}

interface PdfInkPageView {
	div?: HTMLElement;
	canvas?: HTMLCanvasElement;
	viewport?: PdfInkViewport;
	pdfPage?: PdfPageProxyLike;
	renderingState?: number;
	_getRenderingContext?: (context: CanvasRenderingContext2D, transform: number[] | null) => Record<string, unknown>;
}

interface CleanCover {
	canvas: HTMLCanvasElement | null;
	native: HTMLCanvasElement | null;
	key: string;
	renderedKey: string | null;
	task: PdfPageRenderTask | null;
	loading: boolean;
	failedKey?: string;
}

export interface PdfInkViewer {
	pdfViewer: Omit<PdfViewerHandle["pdfViewer"], "getPageView"> & {
		currentScale?: number;
		updateScale?: (options: { scaleFactor: number; drawingDelay: number; origin: [number, number] }) => void;
		getPageView?: (index: number) => PdfInkPageView | undefined;
	};
	scrollContainer: HTMLElement;
}

export interface PdfInkCallbacks {
	viewer(): PdfInkViewer | null;
	documentToken?(): object | null;
	enabled(): boolean;
	regionActive?(): boolean;
	cancelRegion?(): void;
	textHighlightActive?(): boolean;
	readStoredInk(): Promise<PdfInkStrokeRecord[]>;
	readDocumentBytes(): Promise<Uint8Array>;
	save(ops: PdfInkOp[], options?: { refresh?: boolean }): Promise<{ ids?: Record<string, string> } | null>;
	copyLink(page: number, ids: string[], preset?: LinkTemplatePreset): Promise<boolean>;
	app?: App;
	annotationActions?(strokes: readonly InkStroke[]): ReturnType<NonNullable<InkSelectionBarCallbacks["annotationActions"]>>;
	settings?: CopyPresetSettings;
	onToolState(state: InkToolbarState): void;
	onHistoryChange(): void;
}

interface PageGeometry {
	pageElement: HTMLElement;
	viewport: Required<Pick<PdfInkViewport, "width" | "height" | "convertToPdfPoint">> & PdfInkViewport;
	pageLeft: number;
	pageTop: number;
	pageWidth: number;
	pageHeight: number;
}

interface AddPlan {
	key: string;
	oldId: string;
	stroke: InkStroke;
	fallback: boolean;
}

interface ReconcilePlan {
	ops: PdfInkOp[];
	adds: AddPlan[];
	moved: Array<{ id: string; stroke: InkStroke }>;
	deleted: Array<{ id: string; page: number; fallback: boolean }>;
	restored: Array<{ id: string; stroke: InkStroke }>;
}

function sameNumber(a: number, b: number): boolean {
	return Math.abs(a - b) <= 0.01;
}

function translationBetween(from: InkStroke, to: InkStroke): { dx: number; dy: number } | null {
	if (from.lines.length !== to.lines.length) return null;
	let dx: number | undefined;
	let dy: number | undefined;
	for (let lineIndex = 0; lineIndex < from.lines.length; lineIndex++) {
		const fromLine = from.lines[lineIndex];
		const toLine = to.lines[lineIndex];
		if (fromLine.length !== toLine.length) return null;
		for (let index = 0; index < fromLine.length; index++) {
			const nextDx = toLine[index].x - fromLine[index].x;
			const nextDy = toLine[index].y - fromLine[index].y;
			if (dx === undefined) {
				dx = nextDx;
				dy = nextDy;
			} else if (!sameNumber(dx, nextDx) || !sameNumber(dy!, nextDy)) return null;
		}
	}
	return dx === undefined || dy === undefined ? null : { dx, dy };
}

function sameInkGeometry(a: InkStroke, b: InkStroke): boolean {
	const move = translationBetween(a, b);
	return !!move && sameNumber(move.dx, 0) && sameNumber(move.dy, 0);
}

function sameInkStyle(a: InkStroke, b: InkStroke): boolean {
	return sameNumber(a.width, b.width) && a.color.every((value, index) => sameNumber(value, b.color[index]));
}

function pageForElement(host: HTMLElement, target: EventTarget | null, x: number, y: number): HTMLElement | null {
	const win = host.ownerDocument.defaultView;
	if (target instanceof win!.Element) {
		const page = target.closest<HTMLElement>(".page[data-page-number]");
		if (page && host.contains(page)) return page;
	}
	const pages = Array.from(host.querySelectorAll<HTMLElement>(".page[data-page-number]"));
	for (const page of pages) {
		const rect = page.getBoundingClientRect();
		if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return page;
	}
	return null;
}

function geometryForPage(host: HTMLElement, viewer: PdfInkViewer, page: number): PageGeometry | null {
	const pageElement = host.querySelector<HTMLElement>(`.page[data-page-number="${page}"]`);
	const pageView = viewer.pdfViewer.getPageView?.(page - 1);
	const viewport = pageView?.viewport;
	if (!pageElement || !viewport?.width || !viewport.height || !viewport.convertToPdfPoint) return null;
	const bounds = pageElement.getBoundingClientRect();
	const pageLeft = bounds.left + pageElement.clientLeft;
	const pageTop = bounds.top + pageElement.clientTop;
	const pageWidth = pageElement.clientWidth || bounds.width;
	const pageHeight = pageElement.clientHeight || bounds.height;
	if (!(pageWidth > 0) || !(pageHeight > 0)) return null;
	return {
		pageElement,
		viewport: viewport as PageGeometry["viewport"],
		pageLeft, pageTop, pageWidth, pageHeight,
	};
}

function toPdfPoint(geometry: PageGeometry, clientX: number, clientY: number): InkPoint | null {
	const viewport = geometry.viewport;
	const viewportX = (clientX - geometry.pageLeft) * (viewport.width ?? 0) / geometry.pageWidth;
	const viewportY = (clientY - geometry.pageTop) * (viewport.height ?? 0) / geometry.pageHeight;
	if (!Number.isFinite(viewportX) || !Number.isFinite(viewportY)) return null;
	try {
		const converted = geometry.viewport.convertToPdfPoint?.(viewportX, viewportY);
		if (!converted || !Number.isFinite(converted[0]) || !Number.isFinite(converted[1])) return null;
		return { x: converted[0], y: converted[1] };
	} catch {
		return null;
	}
}

function toClientPoint(geometry: PageGeometry, x: number, y: number): { x: number; y: number } | null {
	const viewport = geometry.viewport;
	if (typeof viewport.convertToViewportPoint !== "function") return null;
	try {
		const converted = viewport.convertToViewportPoint(x, y);
		if (!converted || !Number.isFinite(converted[0]) || !Number.isFinite(converted[1])) return null;
		return {
			x: geometry.pageLeft + converted[0] * geometry.pageWidth / viewport.width,
			y: geometry.pageTop + converted[1] * geometry.pageHeight / viewport.height,
		};
	} catch {
		return null;
	}
}

/**
 * Editable pen ink for one PDF view. PDF.js paints saved ink into its page
 * canvas, so pages that contain saved ink get a clean page render layered over
 * that canvas while every stroke is drawn in the overlay. Ink edits are then
 * visible immediately and saved without reopening the PDF view.
 */
export class PdfInkSession {
	readonly editor: InkEditor;
	private host: HTMLElement | null;
	private readonly leaf: WorkspaceLeaf;
	private readonly file: TFile;
	private callbacks: PdfInkCallbacks;
	private pointer: InkPointerController | null = null;
	private selectionBar: InkSelectionBar | null = null;
	private strokePicking = false;
	private canvases = new Map<number, HTMLCanvasElement>();
	private markerCanvases = new Map<number, HTMLCanvasElement>();
	private cleanCovers = new Map<number, CleanCover>();
	private coveredPages = new Set<number>();
	private cleanRetryTimer: number | null = null;
	private cleanRetryWindow: Window | null = null;
	private synced = new Map<string, InkStroke>();
	private rendered = new Map<string, InkStroke>();
	private outlineCache = new Map<string, { stroke: InkStroke; pointCount: number; polygons: ReturnType<typeof outlineInkStroke> }>();
	private loadedDocument: object | null = null;
	private reloadSync: Promise<void> | null = null;
	private backgroundTask: PdfBackgroundTask | null = null;
	private backgroundDocument: PdfBackgroundTask["promise"] | null = null;
	private readonly autosave = new InkAutosave(() => this.host?.ownerDocument.defaultView ?? null, () => this.flush());
	private readonly zoomer: SnapshotZoomer;
	private deletedRefs = new Map<string, { page: number }>();
	private lassoPoints: InkPoint[] | null = null;
	private lassoPage: number | null = null;
	private marqueeStart: InkPointerPoint | null = null;
	private movingSelection: { startX: number; startY: number } | null = null;
	private attached = false;
	private disposed = false;
	private generation = 0;
	private observer: MutationObserver | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private keyListener: ((event: KeyboardEvent) => void) | null = null;
	private visibilityListener: (() => void) | null = null;
	private blurListener: (() => void) | null = null;
	private scrollListener: (() => void) | null = null;
	private savePromise: Promise<boolean> | null = null;
	private flushAgain = false;
	private loaded = false;
	private markerColor: HighlightColorName = "yellow";
	private markerWidth = 12;
	private activePresetIndex: number | null = null;

	constructor(leaf: WorkspaceLeaf, file: TFile, callbacks: PdfInkCallbacks) {
		this.leaf = leaf;
		this.file = file;
		this.host = null;
		this.callbacks = callbacks;
		this.zoomer = createGestureZoomer(
			() => this.callbacks.viewer()?.pdfViewer.currentScale ?? 1,
			(scale, point) => {
				const viewer = this.callbacks.viewer();
				if (!viewer?.pdfViewer.updateScale || !viewer.pdfViewer.currentScale) {
					new Notice("HTML++ could not apply the PDF touch zoom.");
					return;
				}
				const host = this.host;
				const page = host ? pageForElement(host, null, point.x, point.y) : null;
				const pageNumber = Number(page?.dataset.pageNumber);
				const before = host && page ? geometryForPage(host, viewer, pageNumber) : null;
				const anchor = before ? toPdfPoint(before, point.x, point.y) : null;
				viewer.pdfViewer.updateScale({
					scaleFactor: scale / viewer.pdfViewer.currentScale,
					drawingDelay: 400,
					origin: [point.x, point.y],
				});
				// PDF.js can restore its previous scroll location, losing pan in the same input frame.
				const after = host && anchor ? geometryForPage(host, viewer, pageNumber) : null;
				const mapped = after && anchor ? toClientPoint(after, anchor.x, anchor.y) : null;
				if (mapped) {
					viewer.scrollContainer.scrollLeft += mapped.x - point.x;
					viewer.scrollContainer.scrollTop += mapped.y - point.y;
				}
				this.render();
			},
			0.15, 6,
		);
		this.editor = new InkEditor({ onChange: (edit) => this.onEditorChange(edit) });
		this.editor.setPen("black", this.editor.getWidth());
		this.editor.setTool("select");
	}

	getTool(): InkTool { return this.editor.getTool(); }
	getFingerDrawing(): boolean { return this.editor.getFingerDrawing(); }
	toggleFingerDrawing(): void { this.editor.setFingerDrawing(!this.getFingerDrawing()); this.notifyTool(); }
	getColorName(): InkColorName { return this.editor.getColorName(); }
	getWidth(): number { return this.editor.getTool() === "marker" ? this.markerWidth : this.editor.getWidth(); }
	getToolbarState(): InkToolbarState {
		const tool = this.editor.getTool();
		if (tool === "marker") return { tool, color: this.markerColor, width: this.markerWidth, activePresetIndex: this.activePresetIndex, fingerDrawing: this.getFingerDrawing() };
		return { tool, color: this.editor.getColorName(), width: this.editor.getWidth(), activePresetIndex: tool === "pen" ? this.activePresetIndex : null, fingerDrawing: this.getFingerDrawing(), highlightColor: null };
	}

	setTool(tool: InkTool): void {
		this.strokePicking = false;
		const previous = this.editor.getTool();
		if (tool !== previous) this.lassoPoints = null;
		this.editor.setTool(tool);
		this.activePresetIndex = null;
		this.movingSelection = null;
		this.hideSelectionBar();
		this.notifyTool();
		this.render();
	}

	setPen(colorName: InkColorName, width?: number, presetIndex: number | null = null): void {
		this.activePresetIndex = presetIndex;
		this.editor.setPen(colorName, width ?? this.editor.getWidth());
		this.notifyTool();
		this.render();
	}

	setMarker(colorName: HighlightColorName, width: number, presetIndex: number | null = null): void {
		this.markerColor = colorName;
		this.markerWidth = width;
		this.activePresetIndex = presetIndex;
		this.editor.setMarker(inkPresetRgb({ tool: "marker", color: colorName, width }), width);
		this.notifyTool();
		this.render();
	}

	setWidth(width: number): void {
		if (this.editor.getTool() === "marker") {
			this.markerWidth = width;
			this.editor.setMarker(inkPresetRgb({ tool: "marker", color: this.markerColor, width }), width);
		} else this.editor.setWidth(width);
		this.activePresetIndex = null;
		this.notifyTool();
	}

	private notifyTool(): void {
		const armed = this.editor.getTool() !== "select";
		this.host?.classList.toggle("hpp-ink-armed", armed);
		this.host?.classList.toggle("hpp-ink-navigable", true);
		this.callbacks.onToolState(this.getToolbarState());
	}

	selectColorForSelection(colorName: InkColorName): void {
		const edit = this.editor.recolorSelection(colorName);
		if (edit) this.afterLocalMutation();
	}

	deselect(): void {
		this.strokePicking = false;
		this.lassoPoints = null;
		this.lassoPage = null;
		this.movingSelection = null;
		this.editor.clearSelection();
		this.hideSelectionBar();
		this.render();
	}

	deleteSelection(): void {
		const edit = this.editor.deleteSelection();
		if (edit) {
			this.afterLocalMutation();
			this.hideSelectionBar();
		}
	}

	async copySelectionLink(preset?: LinkTemplatePreset): Promise<boolean> {
		const page = this.editor.getSelectedStrokes()[0]?.page;
		if (page === undefined) return false;
		if (!await this.flush()) throw new Error("The selected ink could not be saved.");
		const strokes = this.editor.getSelectedStrokes();
		return strokes.length > 0 && await this.callbacks.copyLink(page, strokes.map((stroke) => stroke.id), preset);
	}

	canUndo(): boolean { return this.editor.canUndo(); }
	selectDrawing(page: number, ids: readonly string[]): boolean {
		// The pointer already picked from this drawing; keep that refinement.
		if (this.editor.getSelectedStrokes().some((stroke) => stroke.page === page && ids.includes(stroke.id))) {
			this.showSelectionBar();
			return true;
		}
		const strokes = [...this.editor.strokes.values()].filter((stroke) =>
			stroke.page === page && ids.includes(stroke.id));
		if (strokes.length !== ids.length) return false;
		this.editor.clearSelection();
		for (const stroke of strokes) this.editor.selectStroke(stroke.id, true);
		this.strokePicking = false;
		this.render(); this.showSelectionBar();
		return true;
	}

	canRedo(): boolean { return this.editor.canRedo(); }

	async undo(): Promise<boolean> {
		if (!this.editor.canUndo()) return false;
		this.editor.undo();
		await this.flush();
		return true;
	}

	async redo(): Promise<boolean> {
		if (!this.editor.canRedo()) return false;
		this.editor.redo();
		await this.flush();
		return true;
	}

	attach(host: HTMLElement, callbacks?: PdfInkCallbacks): void {
		if (this.disposed) return;
		this.disposeDom();
		if (callbacks) this.callbacks = callbacks;
		const doc = host.ownerDocument;
		const win = doc.defaultView;
		if (!win) return;
		this.host = host;
		this.attached = true;
		this.generation++;
		const generation = this.generation;
		this.selectionBar = createInkSelectionBar(doc, {
			onColor: (name) => this.selectColorForSelection(name),
			onCopyLink: (preset) => this.copySelectionLink(preset),
			onDelete: () => this.deleteSelection(),
			onDeselect: () => this.deselect(),
			settings: this.callbacks.settings,
			onSelectStrokes: () => { this.strokePicking = !this.strokePicking; this.showSelectionBar(); },
			strokePicking: () => this.strokePicking,
			annotationActions: this.callbacks.annotationActions ? async () => {
				if (!await this.flush()) throw new Error("The selected ink could not be saved.");
				return this.callbacks.annotationActions!(this.editor.getSelectedStrokes());
			} : undefined,
		}, {
			owner: this.callbacks.app ? { app: this.callbacks.app, leaf: this.leaf } : undefined,
		});
		this.pointer = new InkPointerController(this.pointerCallbacks(host));
		this.rendered.clear();
		this.loadedDocument = this.callbacks.documentToken?.() ?? null;
		this.observer = new win.MutationObserver(() => this.render());
		this.observer.observe(host, { childList: true, subtree: true });
		this.scrollListener = () => this.render();
		host.addEventListener("scroll", this.scrollListener, { capture: true, passive: true });
		if (win.ResizeObserver) {
			this.resizeObserver = new win.ResizeObserver(() => this.render());
			this.resizeObserver.observe(host);
		}
		this.keyListener = (event) => this.onKeyDown(event);
		doc.addEventListener("keydown", this.keyListener, true);
		this.visibilityListener = () => {
			if (doc.visibilityState === "hidden") void this.flush();
		};
		doc.addEventListener("visibilitychange", this.visibilityListener);
		this.blurListener = () => { void this.flush(); };
		win.addEventListener("blur", this.blurListener);
		this.notifyTool();
		void this.loadStored(generation);
		this.render();
	}

	detach(): void {
		void this.flush();
		this.disposeDom();
	}

	dispose(): void {
		if (this.disposed) return;
		this.detach();
		this.disposed = true;
		this.editor.loadStrokes([]);
	}

	private disposeDom(): void {
		this.clearSelectionOutline();
		this.attached = false;
		this.generation++;
		this.host?.classList.remove("hpp-ink-armed", "hpp-ink-navigable");
		this.autosave.cancel();
		this.pointer?.destroy();
		this.pointer = null;
		this.observer?.disconnect();
		this.observer = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		const host = this.host;
		const doc = host?.ownerDocument;
		if (doc && this.keyListener) doc.removeEventListener("keydown", this.keyListener, true);
		if (doc && this.visibilityListener) doc.removeEventListener("visibilitychange", this.visibilityListener);
		if (doc?.defaultView && this.blurListener) doc.defaultView.removeEventListener("blur", this.blurListener);
		if (host && this.scrollListener) host.removeEventListener("scroll", this.scrollListener, true);
		this.keyListener = null;
		this.visibilityListener = null;
		this.blurListener = null;
		this.scrollListener = null;
		for (const canvas of [...this.canvases.values(), ...this.markerCanvases.values()]) {
			canvas.width = 0;
			canvas.height = 0;
			canvas.remove();
		}
		this.canvases.clear();
		this.markerCanvases.clear();
		this.disposeCleanCovers();
		this.rendered.clear();
		this.outlineCache.clear();
		this.selectionBar?.destroy();
		this.selectionBar = null;
		this.lassoPoints = null;
		this.lassoPage = null;
		this.movingSelection = null;
	}

	private async loadStored(generation: number): Promise<void> {
		if (this.savePromise) await this.savePromise;
		if (this.disposed || generation !== this.generation) return;
		let records: PdfInkStrokeRecord[];
		try {
			records = await this.callbacks.readStoredInk();
		} catch {
			return;
		}
		if (this.disposed || generation !== this.generation) return;
		let changed = false;
		for (const record of records) {
			const stored: InkStroke = cloneInkStroke({
				...record.stroke, id: record.id, page: record.page, saved: true,
			});
			this.coveredPages.add(record.page);
			if (!this.synced.has(record.id)) {
				this.synced.set(record.id, cloneInkStroke(stored));
			}
			this.rendered.set(record.id, cloneInkStroke(stored));
			if (!this.editor.strokes.has(record.id) && !this.deletedRefs.has(record.id)) {
				this.editor.addSavedStroke(stored);
				changed = true;
			}
		}
		this.loaded = true;
		if (changed) this.callbacks.onHistoryChange();
		this.render();
	}

	private pointerCallbacks(host: HTMLElement): InkPointerCallbacks {
		return {
			ownerDocument: host.ownerDocument,
			host,
			inkEnabled: () => this.callbacks.enabled() && this.callbacks.viewer() !== null,
			getTool: () => this.editor.getTool(),
			fingerDrawing: () => this.getFingerDrawing(),
			textHighlightActive: () => this.callbacks.textHighlightActive?.() ?? false,
			touchRegion: () => this.callbacks.regionActive?.() ?? false,
			cancelRegion: () => this.callbacks.cancelRegion?.(),
			strokeCancel: () => { this.editor.cancelStroke(); this.render(); },
			pointFor: (event) => this.pointFor(event),
			canSelectAt: (point) => this.canSelectAt(point),
			strokeStart: (point) => {
				this.editor.beginStroke(point, point.page);
				this.render();
			},
			strokeMove: (points) => {
				const page = points[0]?.page;
				const stroke = this.editor.getActiveStroke();
				if (!stroke || stroke.page === undefined || page === undefined) return;
				const pagePoints = points.filter((point) => point.page === stroke.page);
				if (pagePoints.length) this.editor.appendPoints(pagePoints);
				this.render();
			},
			strokeEnd: (last) => {
				const stroke = this.editor.getActiveStroke();
				if (stroke && last && last.page === stroke.page) this.editor.appendPoint(last);
				const finished = this.editor.finishStroke();
				if (finished) this.render();
			},
			eraseStart: (point) => {
				this.editor.beginErase();
				this.eraseAt(point);
				this.render();
			},
			eraseMove: (points) => {
				for (const point of points) this.eraseAt(point);
				this.render();
			},
			eraseEnd: (last) => {
				if (last) this.eraseAt(last);
				const edit = this.editor.endErase();
				if (edit) this.render();
			},
			lassoStart: (point) => {
				if (this.selectionInside(point)) {
					this.movingSelection = { startX: point.x, startY: point.y };
					this.editor.beginMove();
					this.lassoPoints = null;
					return;
				}
				this.editor.clearSelection();
				this.hideSelectionBar();
				this.movingSelection = null;
				this.lassoPage = point.page;
				this.lassoPoints = [{ x: point.x, y: point.y }];
				this.render();
			},
			lassoMove: (points) => {
				if (this.movingSelection) {
					const last = points[points.length - 1];
					if (last) this.moveSelectionTo(last);
					return;
				}
				for (const point of points) {
					if (this.lassoPage !== null && point.page !== this.lassoPage) continue;
					this.lassoPoints?.push({ x: point.x, y: point.y });
				}
				this.render();
			},
			lassoEnd: (last) => {
				if (this.movingSelection) {
					if (last) this.moveSelectionTo(last);
					this.movingSelection = null;
					const edit = this.editor.endMove();
					if (edit) this.afterLocalMutation();
					this.showSelectionBar();
					return;
				}
				if (last && (this.lassoPage === null || last.page === this.lassoPage)) {
					this.lassoPoints?.push({ x: last.x, y: last.y });
				}
				const points = this.lassoPoints;
				const page = this.lassoPage ?? undefined;
				this.lassoPoints = null;
				this.lassoPage = null;
				if (points && points.length >= 3) this.editor.lassoSelect(points, page);
				this.render();
				if (this.editor.selection.size) this.showSelectionBar();
				else this.hideSelectionBar();
			},
			selectStart: (point) => {
				const geometry = this.geometry(point.page);
				if (!geometry) return;
				const hit = this.strokeAt(point.x, point.y, point.page, this.pdfRadius(geometry, 6));
				if (!hit && !this.strokePicking) {
					this.editor.clearSelection();
					this.hideSelectionBar();
					this.marqueeStart = point;
					this.lassoPage = point.page;
					this.lassoPoints = [{ x: point.x, y: point.y }];
					this.render();
					return;
				}
				this.marqueeStart = null;
				this.selectAt(point);
				if (this.editor.selection.size && !this.strokePicking) {
					this.movingSelection = { startX: point.x, startY: point.y };
					this.editor.beginMove();
				}
			},
			selectMove: (point) => {
				if (this.movingSelection) {
					this.moveSelectionTo(point);
				} else if (this.marqueeStart && point.page === this.marqueeStart.page) {
					const start = this.marqueeStart;
					this.lassoPoints = [
						{ x: start.x, y: start.y },
						{ x: point.x, y: start.y },
						{ x: point.x, y: point.y },
						{ x: start.x, y: point.y },
						{ x: start.x, y: start.y },
					];
					this.render();
				}
			},
			selectEnd: (last) => {
				if (this.marqueeStart) {
					const start = this.marqueeStart;
					this.marqueeStart = null;
					this.lassoPoints = null;
					this.lassoPage = null;
					if (last && last.page === start.page && Math.hypot(last.x - start.x, last.y - start.y) >= 3) {
						this.editor.selectRectangle(start, last, start.page);
					}
					this.render();
					if (this.editor.selection.size) this.showSelectionBar();
					else this.hideSelectionBar();
					return;
				}
				if (last && this.movingSelection) this.moveSelectionTo(last);
				if (this.movingSelection) {
					this.movingSelection = null;
					const edit = this.editor.endMove();
					if (edit) this.afterLocalMutation();
				}
				this.showSelectionBar();
			},
			clearSelection: () => this.deselect(),
			pan: (dx, dy) => {
				const viewer = this.callbacks.viewer();
				if (!viewer) return;
				viewer.scrollContainer.scrollBy(-dx, -dy);
			},
			zoom: (factor, point) => this.zoomer.zoomBy(factor, point),
		};
	}

	private eraseAt(point: InkPointerPoint): void {
		const geometry = this.geometry(point.page);
		if (!geometry) return;
		this.editor.eraseAt(point.x, point.y, this.pdfRadius(geometry, 9), point.page);
	}

	private pdfRadius(geometry: PageGeometry, cssPixels: number): number {
		const centerX = geometry.pageLeft + geometry.pageWidth / 2;
		const centerY = geometry.pageTop + geometry.pageHeight / 2;
		const start = toPdfPoint(geometry, centerX, centerY);
		const end = toPdfPoint(geometry, centerX + cssPixels, centerY);
		if (start && end) {
			const distance = Math.hypot(end.x - start.x, end.y - start.y);
			if (distance > 0) return distance;
		}
		return cssPixels;
	}

	private canSelectAt(point: InkPointerPoint): boolean {
		const geometry = this.geometry(point.page);
		if (!geometry) return false;
		return this.strokeAt(point.x, point.y, point.page, this.pdfRadius(geometry, 6)) !== null;
	}

	private strokeAt(x: number, y: number, page: number, radius: number): InkStroke | null {
		return findInkStrokeAt(this.editor.strokes.values(), x, y, radius, page);
	}

	private selectAt(point: InkPointerPoint): void {
		const geometry = this.geometry(point.page);
		if (!geometry) return;
		const hit = this.strokeAt(point.x, point.y, point.page, this.pdfRadius(geometry, 6));
		if (hit) selectInkDrawingAt(this.editor, hit, this.strokePicking);
		this.render();
	}

	private selectionInside(point: InkPointerPoint): boolean {
		return inkSelectionContains(this.editor.getSelectedStrokes(), point, point.page);
	}

	private moveSelectionTo(point: InkPointerPoint): void {
		if (!this.movingSelection) return;
		this.editor.moveSelection(point.x - this.movingSelection.startX, point.y - this.movingSelection.startY);
		this.render();
	}

	private afterLocalMutation(): void {
		this.render();
		this.callbacks.onHistoryChange();
	}

	private onEditorChange(_edit: InkEdit): void {
		this.render();
		this.callbacks.onHistoryChange();
		this.autosave.schedule();
	}

	async flush(): Promise<boolean> {
		this.autosave.cancel();
		if (this.savePromise) {
			this.flushAgain = true;
			return this.savePromise;
		}
		if (this.editor.isDrawing()) return false;
		this.savePromise = this.runFlush().finally(() => {
			this.savePromise = null;
		});
		const result = await this.savePromise;
		if (this.flushAgain) {
			this.flushAgain = false;
			return this.flush();
		}
		return result;
	}

	private reconcile(): ReconcilePlan {
		const ops: PdfInkOp[] = [];
		const adds: AddPlan[] = [];
		const moved: Array<{ id: string; stroke: InkStroke }> = [];
		const deleted: Array<{ id: string; page: number; fallback: boolean }> = [];
		const restored: Array<{ id: string; stroke: InkStroke }> = [];
		const deleteIds: string[] = [];
		const fallbackDeletes: string[] = [];
		const moveOps: Array<{ ids: string[]; dx: number; dy: number }> = [];
		const recolorOps: Array<{ kind: "recolor"; ids: string[]; color: [number, number, number]; colorName?: InkColorName; width?: number }> = [];
		const restoreItems: Array<{ id: string; page?: number }> = [];
		const pendingRestores = new Map<string, InkStroke>();

		for (const stroke of this.editor.strokes.values()) {
			const existing = this.synced.get(stroke.id);
			if (!existing) {
				if (this.deletedRefs.has(stroke.id)) {
					const ref = this.deletedRefs.get(stroke.id)!;
					restoreItems.push({ id: stroke.id, page: stroke.page ?? ref.page });
					pendingRestores.set(stroke.id, cloneInkStroke({ ...stroke, page: stroke.page ?? ref.page, saved: true }));
				} else {
					if (stroke.page === undefined) continue;
					adds.push({ key: stroke.id, oldId: stroke.id, stroke: cloneInkStroke({ ...stroke, saved: true }), fallback: false });
				}
				continue;
			}
			if (sameInkGeometry(existing, stroke)) {
				let styleChanged = false;
				if (!sameInkStyle(existing, stroke)) {
					const widthChanged = !sameNumber(existing.width, stroke.width);
					recolorOps.push({
						kind: "recolor", ids: [stroke.id], color: [...stroke.color] as [number, number, number],
						...(stroke.colorName ? { colorName: stroke.colorName } : {}),
						...(widthChanged ? { width: stroke.width } : {}),
					});
					styleChanged = true;
				}
				if (styleChanged) {
					moved.push({ id: stroke.id, stroke: cloneInkStroke({ ...stroke, saved: true }) });
				}
				continue;
			}
			const move = translationBetween(existing, stroke);
			if (!move) {
				fallbackDeletes.push(stroke.id);
				if (stroke.page === undefined) continue;
				adds.push({ key: stroke.id, oldId: stroke.id, stroke: cloneInkStroke({ ...stroke, saved: true }), fallback: true });
				continue;
			}
			if (!sameNumber(move.dx, 0) || !sameNumber(move.dy, 0)) {
				moveOps.push({ ids: [stroke.id], dx: move.dx, dy: move.dy });
			}
			if (!sameInkStyle(existing, stroke)) {
				const widthChanged = !sameNumber(existing.width, stroke.width);
				recolorOps.push({
					kind: "recolor", ids: [stroke.id], color: [...stroke.color] as [number, number, number],
					...(stroke.colorName ? { colorName: stroke.colorName } : {}),
					...(widthChanged ? { width: stroke.width } : {}),
				});
			}
			moved.push({ id: stroke.id, stroke: cloneInkStroke({ ...stroke, saved: true }) });
		}
		for (const [id, existing] of this.synced) {
			if (this.editor.strokes.has(id)) continue;
			if (pendingRestores.has(id)) continue;
			deleteIds.push(id);
			deleted.push({ id, page: existing.page ?? 1, fallback: false });
		}
		for (const id of fallbackDeletes) {
			if (!deleteIds.includes(id)) deleteIds.push(id);
			const existing = this.synced.get(id);
			deleted.push({ id, page: existing?.page ?? 1, fallback: true });
		}
		if (deleteIds.length) ops.push({ kind: "delete", ids: deleteIds });
		for (const op of moveOps) ops.push({ kind: "move", ...op });
		for (const op of recolorOps) ops.push(op);
		if (restoreItems.length) ops.push({ kind: "restore", items: restoreItems });
		if (adds.length) {
			ops.push({
				kind: "add",
				strokes: adds.map((add): PdfInkAddStroke => ({
					key: add.key, page: add.stroke.page ?? 1,
					lines: add.stroke.lines.map((line) => line.map((point) => ({ ...point }))),
					color: [...add.stroke.color] as [number, number, number],
					width: add.stroke.width,
					opacity: add.stroke.opacity,
					...(add.stroke.colorName ? { colorName: add.stroke.colorName } : {}),
					...(add.stroke.blendMode ? { blendMode: add.stroke.blendMode } : {}),
				})),
			});
		}
		for (const [id, stroke] of pendingRestores) restored.push({ id, stroke });
		return { ops, adds, moved, deleted, restored };
	}

	private async runFlush(): Promise<boolean> {
		if (!this.callbacks.enabled()) return false;
		const plan = this.reconcile();
		if (!plan.ops.length) return true;
		let result: { ids?: Record<string, string> } | null;
		try {
			result = await this.callbacks.save(plan.ops, { refresh: false });
		} catch (error) {
			new Notice(`HTML++ could not save the ink: ${String(error)}`, 0);
			result = null;
		}
		if (!result) {
			// A failed restore most likely means the annotation object is gone; add it again on retry.
			if (plan.restored.length) {
				for (const item of plan.restored) this.deletedRefs.delete(item.id);
			}
			return false;
		}
		const remap: Record<string, string> = {};
		for (const add of plan.adds) {
			const nextId = result.ids?.[add.key] ?? add.key;
			remap[add.oldId] = nextId;
		}
		const persistedIds = new Set<string>();
		for (const item of plan.moved) persistedIds.add(remap[item.id] ?? item.id);
		for (const item of plan.restored) persistedIds.add(remap[item.id] ?? item.id);
		for (const add of plan.adds) persistedIds.add(add.oldId);
		if (persistedIds.size) this.editor.markPersisted([...persistedIds], remap);
		for (const item of plan.deleted) {
			this.synced.delete(item.id);
			if (!item.fallback) this.deletedRefs.set(item.id, { page: item.page });
		}
		for (const item of plan.moved) {
			const nextId = remap[item.id] ?? item.id;
			this.synced.set(nextId, cloneInkStroke({ ...item.stroke, id: nextId, saved: true }));
		}
		for (const item of plan.restored) {
			this.deletedRefs.delete(item.id);
			this.synced.set(item.id, cloneInkStroke({ ...item.stroke, saved: true }));
		}
		for (const add of plan.adds) {
			const nextId = remap[add.oldId] ?? add.oldId;
			this.synced.delete(add.oldId);
			if (add.fallback) this.deletedRefs.delete(add.oldId);
			this.synced.set(nextId, cloneInkStroke({ ...add.stroke, id: nextId, saved: true }));
		}
		this.callbacks.onHistoryChange();
		this.render();
		return true;
	}

	private checkPdfReload(): void {
		const token = this.callbacks.documentToken?.();
		if (!token) return;
		if (!this.loadedDocument) {
			this.loadedDocument = token;
			return;
		}
		if (token === this.loadedDocument || this.reloadSync) return;
		this.loadedDocument = token;
		this.disposeCleanCovers();
		this.reloadSync = this.syncAfterPdfReload().finally(() => {
			this.reloadSync = null;
		});
	}

	private async syncAfterPdfReload(): Promise<void> {
		const generation = this.generation;
		if (this.savePromise) await this.savePromise.catch(() => false);
		if (this.disposed || !this.attached || generation !== this.generation) return;
		let records: PdfInkStrokeRecord[];
		try {
			records = await this.callbacks.readStoredInk();
		} catch {
			return;
		}
		if (this.disposed || !this.attached || generation !== this.generation) return;
		const present = new Set<string>();
		this.rendered.clear();
		let changed = false;
		for (const record of records) {
			const stored = cloneInkStroke({
				...record.stroke, id: record.id, page: record.page, saved: true,
			});
			this.coveredPages.add(record.page);
			present.add(record.id);
			this.rendered.set(record.id, cloneInkStroke(stored));
			if (!this.synced.has(record.id)) {
				this.synced.set(record.id, cloneInkStroke(stored));
				if (!this.editor.strokes.has(record.id) && !this.deletedRefs.has(record.id)) {
					this.editor.addSavedStroke(stored);
					changed = true;
				}
			}
		}
		for (const id of [...this.deletedRefs.keys()]) {
			if (!present.has(id)) this.deletedRefs.delete(id);
		}
		if (changed) this.callbacks.onHistoryChange();
		this.render();
	}

	private geometry(page: number): PageGeometry | null {
		const host = this.host;
		const viewer = this.callbacks.viewer();
		if (!host || !viewer) return null;
		return geometryForPage(host, viewer, page);
	}

	private pointFor(event: PointerEvent): InkPointerPoint | null {
		const host = this.host;
		const viewer = this.callbacks.viewer();
		if (!host || !viewer) return null;
		const pageElement = pageForElement(host, event.target, event.clientX, event.clientY);
		if (!pageElement) return null;
		const page = Number(pageElement.dataset.pageNumber);
		if (!Number.isInteger(page) || page < 1) return null;
		const geometry = geometryForPage(host, viewer, page);
		if (!geometry) return null;
		const point = toPdfPoint(geometry, event.clientX, event.clientY);
		if (!point) return null;
		return { ...point, page };
	}

	private ensureCanvases(host: HTMLElement, viewer: PdfInkViewer): void {
		const pages = Array.from(host.querySelectorAll<HTMLElement>(".page[data-page-number]"));
		const scrollBounds = viewer.scrollContainer.getBoundingClientRect();
		const live = new Set<number>();
		for (const pageElement of pages) {
			const page = Number(pageElement.dataset.pageNumber);
			if (!Number.isInteger(page) || page < 1) continue;
			const bounds = pageElement.getBoundingClientRect();
			if (scrollBounds.height > 0 && (bounds.bottom <= scrollBounds.top || bounds.top >= scrollBounds.bottom)) continue;
			live.add(page);
			let canvas = this.canvases.get(page);
			if (!canvas || !canvas.isConnected || canvas.parentElement !== pageElement) {
				canvas?.remove();
				canvas = host.ownerDocument.createElement("canvas");
				canvas.className = "hpp-pdf-ink-canvas";
				canvas.setAttribute("aria-hidden", "true");
				canvas.dataset.hppUi = "";
				pageElement.append(canvas);
				this.canvases.set(page, canvas);
			}
			let markerCanvas = this.markerCanvases.get(page);
			if (!markerCanvas || !markerCanvas.isConnected || markerCanvas.parentElement !== pageElement) {
				markerCanvas?.remove();
				markerCanvas = host.ownerDocument.createElement("canvas");
				markerCanvas.className = "hpp-pdf-ink-canvas hpp-pdf-ink-marker-canvas";
				markerCanvas.setAttribute("aria-hidden", "true");
				markerCanvas.dataset.hppUi = "";
				pageElement.append(markerCanvas);
				this.markerCanvases.set(page, markerCanvas);
			}
			this.resizeObserver?.observe(pageElement);
		}
		for (const canvases of [this.canvases, this.markerCanvases]) {
			for (const [page, canvas] of [...canvases]) {
				if (live.has(page)) continue;
				canvas.width = 0;
				canvas.height = 0;
				canvas.remove();
				canvases.delete(page);
			}
		}
		for (const [page, entry] of this.cleanCovers) {
			if (live.has(page)) continue;
			this.releaseCleanCover(entry);
			this.cleanCovers.delete(page);
		}
	}

	private releaseCleanCover(entry: CleanCover): void {
		const task = entry.task;
		entry.task = null;
		try {
			task?.cancel?.();
		} catch {
			// The render task may already have finished.
		}
		if (entry.canvas) {
			entry.canvas.width = 0;
			entry.canvas.height = 0;
			entry.canvas.remove();
			entry.canvas = null;
		}
	}

	private disposeCleanCovers(): void {
		this.cancelCleanRetry();
		for (const entry of this.cleanCovers.values()) this.releaseCleanCover(entry);
		this.cleanCovers.clear();
		this.coveredPages.clear();
		const task = this.backgroundTask;
		this.backgroundTask = null;
		this.backgroundDocument = null;
		if (task) void task.destroy().catch((error: unknown) => {
			new Notice(`HTML++ could not release the PDF ink background: ${String(error)}`, 0);
		});
	}

	private async backgroundPage(page: number): Promise<PdfPageProxyLike> {
		if (!this.backgroundDocument) {
			const generation = this.generation;
			const token = this.loadedDocument;
			this.backgroundDocument = (async () => {
				const bytes = await this.callbacks.readDocumentBytes();
				const writer = await import("commons/pdf/direct-edit");
				const records = await writer.readPdfInkRecords(bytes);
				const data = records.length ? await writer.deletePdfAnnotation(bytes, records.map((record) => record.id)) : bytes;
				const pdfJs: unknown = await loadPdfJs();
				if (generation !== this.generation || token !== this.loadedDocument) throw new Error("PDF ink background was superseded.");
				if (!isPdfJsLibrary(pdfJs)) throw new Error("PDF.js could not load the ink background.");
				const task = pdfJs.getDocument({ data });
				this.backgroundTask = task;
				return task.promise;
			})();
		}
		return (await this.backgroundDocument).getPage(page);
	}

	private cancelCleanRetry(): void {
		if (this.cleanRetryTimer !== null) {
			this.cleanRetryWindow?.clearTimeout(this.cleanRetryTimer);
			this.cleanRetryTimer = null;
		}
		this.cleanRetryWindow = null;
	}

	private scheduleCleanRetry(): void {
		if (this.cleanRetryTimer !== null) return;
		const win = this.host?.ownerDocument.defaultView;
		if (!win) return;
		this.cleanRetryWindow = win;
		this.cleanRetryTimer = win.setTimeout(() => {
			this.cleanRetryTimer = null;
			this.cleanRetryWindow = null;
			this.render();
		}, 60);
	}

	private pageCoverReady(page: number): boolean {
		const entry = this.cleanCovers.get(page);
		return !!entry?.canvas?.isConnected && entry.renderedKey !== null;
	}

	private ensureCleanCovers(host: HTMLElement, viewer: PdfInkViewer): void {
		for (const page of this.coveredPages) {
			if (!this.canvases.has(page)) continue;
			const pageElement = host.querySelector<HTMLElement>(`.page[data-page-number="${page}"]`);
			const pageView = viewer.pdfViewer.getPageView?.(page - 1);
			const native = pageView?.canvas;
			const wrapper = native?.parentElement;
			const geometry = geometryForPage(host, viewer, page);
			if (!pageElement || !pageView || !native || !wrapper || !geometry) continue;
			let entry = this.cleanCovers.get(page);
			if (!entry) {
				entry = { canvas: null, native: null, key: "", renderedKey: null, task: null, loading: false };
				this.cleanCovers.set(page, entry);
			}
			if (entry.canvas && !entry.canvas.isConnected) {
				entry.canvas = null;
				entry.renderedKey = null;
			}
			if (entry.canvas) {
				if (entry.canvas.parentElement !== wrapper) native.after(entry.canvas);
			}
			const viewport = pageView.viewport;
			const key = [
				native.width, native.height,
				String(viewport?.rotation ?? ""),
			].join(":");
			if (entry.canvas && entry.native === native && entry.renderedKey === key) continue;
			if (entry.failedKey === key || (entry.loading && entry.key === key)) continue;
			if (entry.task && entry.key === key) continue;
			if (entry.task) {
				try {
					entry.task.cancel?.();
				} catch {
					// Ignore a task that already finished.
				}
				entry.task = null;
			}
			entry.key = key;
			if (!pageView.pdfPage || !pageView._getRenderingContext || pageView.renderingState !== 3) {
				this.scheduleCleanRetry();
				continue;
			}
			void this.startCleanRender(host, viewer, page, pageView, native, entry, key);
		}
	}

	private async startCleanRender(
		host: HTMLElement,
		viewer: PdfInkViewer,
		page: number,
		pageView: PdfInkPageView,
		native: HTMLCanvasElement,
		entry: CleanCover,
		key: string,
	): Promise<void> {
		const generation = this.generation;
		entry.loading = true;
		let background: PdfPageProxyLike;
		try {
			background = await this.backgroundPage(page);
		} catch (error) {
			entry.loading = false;
			if (generation !== this.generation || this.cleanCovers.get(page) !== entry) return;
			entry.failedKey = key;
			new Notice(`HTML++ could not prepare the PDF ink background: ${String(error)}`, 0);
			return;
		}
		entry.loading = false;
		if (generation !== this.generation || entry.key !== key || this.cleanCovers.get(page) !== entry) return;
		const geometry = geometryForPage(host, viewer, page);
		if (!geometry) return;
		const offscreen = host.ownerDocument.createElement("canvas");
		offscreen.width = native.width;
		offscreen.height = native.height;
		offscreen.className = "hpp-pdf-clean-canvas";
		offscreen.setAttribute("aria-hidden", "true");
		offscreen.dataset.hppUi = "";
		const context = offscreen.getContext("2d");
		if (!context || !pageView.pdfPage || !pageView._getRenderingContext) return;
		// During delayed drawing the viewport has grown but the native bitmap has not.
		const scaleX = native.width / geometry.viewport.width;
		const scaleY = native.height / geometry.viewport.height;
		const transform = scaleX !== 1 || scaleY !== 1 ? [scaleX, 0, 0, scaleY, 0, 0] : null;
		let params: Record<string, unknown>;
		let task: PdfPageRenderTask;
		try {
			params = { ...pageView._getRenderingContext(context, transform), annotationMode: 1 };
			delete params.optionalContentConfigPromise;
			task = background.render(params);
		} catch (error) {
			entry.failedKey = key;
			new Notice(`HTML++ could not render the PDF ink background: ${String(error)}`, 0);
			return;
		}
		entry.task = task;
		task.promise.then(() => {
			if (entry.task === task) entry.task = null;
			if (this.disposed || !this.attached || generation !== this.generation ||
				entry.key !== key || this.cleanCovers.get(page) !== entry) return;
			const currentNative = pageView.canvas;
			const wrapper = currentNative?.parentElement;
			if (!currentNative?.isConnected || !wrapper) return;
			if (currentNative.width !== offscreen.width || currentNative.height !== offscreen.height) return;
			const currentGeometry = geometryForPage(host, viewer, page);
			if (!currentGeometry) return;
			const previous = entry.canvas;
			if (previous && previous !== offscreen) previous.remove();
			currentNative.after(offscreen);
			entry.canvas = offscreen;
			entry.native = currentNative;
			entry.renderedKey = key;
			this.render();
		}).catch((error: unknown) => {
			if (entry.task !== task) return;
			entry.task = null;
			if (generation !== this.generation || this.cleanCovers.get(page) !== entry || entry.key !== key) return;
			entry.failedKey = key;
			new Notice(`HTML++ could not render the PDF ink background: ${String(error)}`, 0);
		});
	}

	private outlined = false;

	private render(): void {
		const host = this.host;
		const viewer = this.callbacks.viewer();
		if (!this.attached || !host || !viewer) return;
		this.checkPdfReload();
		this.ensureCanvases(host, viewer);
		this.ensureCleanCovers(host, viewer);
		const active = this.editor.getActiveStroke();
		const visibleStrokes = active
			? [...this.editor.strokes.values(), active]
			: [...this.editor.strokes.values()];
		let outlined = false;
		for (const [page, canvas] of this.canvases) {
			const markerCanvas = this.markerCanvases.get(page);
			const geometry = geometryForPage(host, viewer, page);
			if (!geometry || !markerCanvas) continue;
			const cssWidth = geometry.pageWidth;
			const cssHeight = geometry.pageHeight;
			canvas.style.width = `${cssWidth}px`;
			canvas.style.height = `${cssHeight}px`;
			markerCanvas.style.width = `${cssWidth}px`;
			markerCanvas.style.height = `${cssHeight}px`;
			const win = host.ownerDocument.defaultView;
			const dpr = Math.min(2, win?.devicePixelRatio || 1);
			const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
			const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
			for (const layer of [canvas, markerCanvas]) {
				if (layer.width !== pixelWidth) layer.width = pixelWidth;
				if (layer.height !== pixelHeight) layer.height = pixelHeight;
			}
			const context = canvas.getContext("2d");
			const markerContext = markerCanvas.getContext("2d");
			if (!context || !markerContext) continue;
			for (const layer of [context, markerContext]) {
				layer.setTransform(dpr, 0, 0, dpr, 0, 0);
				layer.clearRect(0, 0, cssWidth, cssHeight);
			}
			const map = (point: InkPoint): { x: number; y: number } => {
				const viewport = geometry.viewport;
				if (typeof viewport.convertToViewportPoint === "function") {
					try {
						const converted = viewport.convertToViewportPoint(point.x, point.y);
						if (converted && Number.isFinite(converted[0]) && Number.isFinite(converted[1])) {
							return {
								x: converted[0] * cssWidth / viewport.width,
								y: converted[1] * cssHeight / viewport.height,
							};
						}
					} catch {
						// Fall through to clamping below.
					}
				}
				return { x: 0, y: 0 };
			};
			const hasCleanCover = this.coveredPages.has(page) && this.pageCoverReady(page);
			for (const stroke of visibleStrokes) {
				if (stroke.page !== page) continue;
				if (this.rendered.has(stroke.id) && !hasCleanCover) continue;
				const pointCount = stroke.lines.reduce((total, line) => total + line.length, 0);
				let cached = this.outlineCache.get(stroke.id);
				if (!cached || cached.stroke !== stroke || cached.pointCount !== pointCount) {
					cached = { stroke, pointCount, polygons: outlineInkStroke(stroke) };
					this.outlineCache.set(stroke.id, cached);
				}
				const blend = inkBlendMode(stroke) === "multiply";
				const target = blend ? markerContext : context;
				target.fillStyle = `rgb(${stroke.color.map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255)).join(", ")})`;
				const previousAlpha = target.globalAlpha;
				const previousComposite = target.globalCompositeOperation;
				target.globalAlpha = previousAlpha * Math.min(1, Math.max(0, stroke.opacity ?? 1));
				target.globalCompositeOperation = blend ? "multiply" : "source-over";
				for (const polygon of cached.polygons) {
					if (!polygon.points.length) continue;
					const mapped = polygon.points.map(map);
					target.beginPath();
					target.moveTo(mapped[0].x, mapped[0].y);
					for (let index = 1; index < mapped.length; index++) target.lineTo(mapped[index].x, mapped[index].y);
					target.closePath();
					target.fill();
				}
				target.globalAlpha = previousAlpha;
				target.globalCompositeOperation = previousComposite;
			}
			if (this.lassoPoints && this.lassoPage === page && this.lassoPoints.length > 1) {
				context.save();
				context.strokeStyle = "rgba(70, 100, 210, 0.85)";
				context.fillStyle = "rgba(100, 120, 220, 0.12)";
				context.lineWidth = 1.5;
				context.setLineDash([5, 4]);
				context.beginPath();
				const mapped = this.lassoPoints.map(map);
				context.moveTo(mapped[0].x, mapped[0].y);
				for (let index = 1; index < mapped.length; index++) context.lineTo(mapped[index].x, mapped[index].y);
				context.closePath();
				context.fill();
				context.stroke();
				context.restore();
			}
			outlined = this.drawSelection(canvas, page, map) || outlined;
		}
		if (outlined) this.outlined = true;
		else this.clearSelectionOutline();
	}

	private drawSelection(
		canvas: HTMLCanvasElement,
		page: number,
		map: (point: InkPoint) => { x: number; y: number },
	): boolean {
		const selected = this.editor.getSelectedStrokes().filter((stroke) => stroke.page === page);
		if (!selected.length || !this.host) return false;
		const rect = canvas.getBoundingClientRect();
		return drawInkSelection(this.host.ownerDocument, selected, (point) => {
			const { x, y } = map(point);
			return { x: x + rect.left, y: y + rect.top };
		}, targetHighlightColor(this.host));
	}

	redrawSelection(): void {
		this.render();
	}

	private clearSelectionOutline(): void {
		if (this.outlined && this.host) clearSelectedHighlightRegion(this.host.ownerDocument);
		this.outlined = false;
	}

	private showSelectionBar(): void {
		if (!this.selectionBar || !this.host) return;
		const selected = this.editor.getSelectedStrokes();
		const first = selected[0];
		if (!first || first.page === undefined) {
			this.hideSelectionBar();
			return;
		}
		const geometry = this.geometry(first.page);
		if (!geometry) return;
		let left = Infinity;
		let top = Infinity;
		let right = -Infinity;
		let bottom = -Infinity;
		for (const stroke of selected) {
			const bounds = inkStrokeBounds(stroke);
			if (!bounds) continue;
			const a = toClientPoint(geometry, bounds[0], bounds[1]);
			const b = toClientPoint(geometry, bounds[2], bounds[3]);
			if (!a || !b) continue;
			left = Math.min(left, a.x, b.x);
			top = Math.min(top, a.y, b.y);
			right = Math.max(right, a.x, b.x);
			bottom = Math.max(bottom, a.y, b.y);
		}
		if (![left, top, right, bottom].every(Number.isFinite)) return;
		this.selectionBar.show({ left, top, right, bottom });
	}

	private hideSelectionBar(): void {
		this.selectionBar?.hide();
	}

	private onKeyDown(event: KeyboardEvent): void {
		const command = inkKeyCommand(event, this.host);
		if (!command) return;
		if (command === "delete") {
			if (!this.editor.selection.size) return;
			event.preventDefault();
			event.stopPropagation();
			this.deleteSelection();
			return;
		}
		if (!this.editor.selection.size && !this.lassoPoints && this.editor.getTool() === "select" && !this.editor.isDrawing()) return;
		event.preventDefault();
		event.stopPropagation();
		this.pointer?.cancel();
		this.editor.cancelStroke();
		this.lassoPoints = null;
		this.lassoPage = null;
		this.movingSelection = null;
		this.editor.clearSelection();
		this.hideSelectionBar();
		this.setTool("select");
	}

	get filePath(): string { return this.file.path; }
	get leafRef(): WorkspaceLeaf { return this.leaf; }
}
