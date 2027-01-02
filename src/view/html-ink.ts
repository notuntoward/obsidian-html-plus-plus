import type { App, WorkspaceLeaf } from "obsidian";
import {
	InkEditor,
	cloneInkStroke,
	inkRgbToHex,
	inkStrokeBounds,
	inkStrokePathData,
	type InkColorName,
	type InkEdit,
	type InkPoint,
	type InkStroke,
	type InkTool,
} from "commons/ink";
import { InkPointerController, type InkPointerCallbacks, type InkPointerPoint } from "./ink-input";
import type { HighlightColorName } from "commons/color";
import { inkPresetRgb, type InkToolbarState } from "./ink-presets";
import { InkAutosave } from "./ink-autosave";
import { inkBlendMode } from "./ink-blend";
import { drawInkSelection, findInkStrokeAt, inkSelectionContains, selectInkDrawingAt } from "./ink-geometry";
import { clearSelectedHighlightRegion } from "./highlight-region";
import { inkKeyCommand } from "./ink-keys";
import { targetHighlightColor } from "./navigation";
import { createInkSelectionBar, type InkSelectionBar, type InkSelectionBarCallbacks } from "./ink-toolbar";
import type { CopyPresetSettings, LinkTemplatePreset } from "./copy-presets";
import {
	ensureAnchorId,
	htmlInkAnchorForPoint,
	htmlInkAnchorOrigin,
	readHtmlInkDocument,
	type HtmlInkPlacement,
} from "./ink-source";

export interface HtmlInkFrame {
	frame: HTMLIFrameElement;
	doc: Document;
	win: Window;
}

export interface HtmlInkCallbacks {
	enabled(): boolean;
	frame(): HtmlInkFrame | null;
	regionActive?(): boolean;
	cancelRegion?(): void;
	textHighlightActive?(): boolean;
	zoom(factor: number, point: { x: number; y: number }): void;
	save(records: readonly { stroke: InkStroke; anchor: HTMLElement }[]): Promise<boolean>;
	copyLink?(ids: string[], preset?: LinkTemplatePreset): Promise<boolean>;
	popupOwner?: { app: App; leaf: WorkspaceLeaf };
	annotationActions?(strokes: readonly InkStroke[]): ReturnType<NonNullable<InkSelectionBarCallbacks["annotationActions"]>>;
	settings?: CopyPresetSettings;
	onToolState(state: InkToolbarState): void;
	onHistoryChange(): void;
}

const CSS_PIXELS_PER_POINT = 96 / 72;

/** Inline SVG ink for one HTML snapshot view, sharing the editor and pointer logic with PDF ink. */
export class HtmlInkSession {
	readonly editor: InkEditor;
	private readonly callbacks: HtmlInkCallbacks;
	private doc: Document | null = null;
	private win: Window | null = null;
	private frame: HTMLIFrameElement | null = null;
	private outerDoc: Document | null = null;
	private pointer: InkPointerController | null = null;
	private selectionBar: InkSelectionBar | null = null;
	private overlay: SVGSVGElement | null = null;
	private overlayPaths = new Map<string, { path: SVGPathElement; stroke: InkStroke; pointCount: number; d: string }>();
	private overlayLasso: SVGPathElement | null = null;
	private outlined = false;
	private anchors = new Map<string, HtmlInkPlacement>();
	private synced = new Map<string, InkStroke>();
	private deletedIds = new Set<string>();
	private lassoPoints: InkPoint[] | null = null;
	private marqueeStart: InkPointerPoint | null = null;
	private movingSelection: { startX: number; startY: number } | null = null;
	private strokePicking = false;
	private pendingAnchor: HTMLElement | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private keyListener: ((event: KeyboardEvent) => void) | null = null;
	private readonly autosave = new InkAutosave(() => this.outerDoc?.defaultView ?? this.win, () => this.flush());
	private savePromise: Promise<boolean> | null = null;
	private flushAgain = false;
	private dirty = false;
	private changeVersion = 0;
	private attached = false;
	private disposed = false;
	private markerColor: HighlightColorName = "yellow";
	private markerWidth = 12;
	private activePresetIndex: number | null = null;

	constructor(callbacks: HtmlInkCallbacks) {
		this.callbacks = callbacks;
		this.editor = new InkEditor({ onChange: (edit) => this.onEditorChange(edit) });
		this.editor.setPen("black", this.editor.getWidth() * CSS_PIXELS_PER_POINT);
		this.editor.setTool("select");
	}

	getTool(): InkTool { return this.editor.getTool(); }
	getFingerDrawing(): boolean { return this.editor.getFingerDrawing(); }
	toggleFingerDrawing(): void { this.editor.setFingerDrawing(!this.getFingerDrawing()); this.notifyTool(); }
	getColorName(): InkColorName { return this.editor.getColorName(); }
	getWidth(): number { return this.editor.getTool() === "marker" ? this.markerWidth : this.editor.getWidth() / CSS_PIXELS_PER_POINT; }
	getToolbarState(): InkToolbarState {
		const tool = this.editor.getTool();
		if (tool === "marker") return { tool, color: this.markerColor, width: this.markerWidth, activePresetIndex: this.activePresetIndex, fingerDrawing: this.getFingerDrawing() };
		return { tool, color: this.editor.getColorName(), width: this.getWidth(), activePresetIndex: tool === "pen" ? this.activePresetIndex : null, fingerDrawing: this.getFingerDrawing(), highlightColor: null };
	}
	canUndo(): boolean { return this.editor.canUndo(); }
	canRedo(): boolean { return this.editor.canRedo(); }
	/** True while the shared pointer controller owns touch pan, pinch and tap gestures. */
	handlesTouch(): boolean { return this.attached && !this.disposed && this.callbacks.enabled(); }

	setTool(tool: InkTool): void {
		this.strokePicking = false;
		if (tool !== this.editor.getTool()) this.lassoPoints = null;
		if (tool === "marker") this.editor.setMarker(inkPresetRgb({ tool, color: this.markerColor, width: this.markerWidth }), this.markerWidth * CSS_PIXELS_PER_POINT);
		else this.editor.setTool(tool);
		this.activePresetIndex = null;
		this.movingSelection = null;
		this.hideSelectionBar();
		this.notifyTool();
		this.render();
	}

	setPen(colorName: InkColorName, width?: number, presetIndex: number | null = null): void {
		this.activePresetIndex = presetIndex;
		this.editor.setPen(colorName, width === undefined ? this.editor.getWidth() : width * CSS_PIXELS_PER_POINT);
		this.notifyTool();
		this.render();
	}

	setMarker(colorName: HighlightColorName, width: number, presetIndex: number | null = null): void {
		this.markerColor = colorName;
		this.markerWidth = width;
		this.activePresetIndex = presetIndex;
		this.editor.setMarker(inkPresetRgb({ tool: "marker", color: colorName, width }), width * CSS_PIXELS_PER_POINT);
		this.notifyTool();
		this.render();
	}

	setWidth(width: number): void {
		if (this.editor.getTool() === "marker") {
			this.markerWidth = width;
			this.editor.setMarker(inkPresetRgb({ tool: "marker", color: this.markerColor, width }), width * CSS_PIXELS_PER_POINT);
		} else this.editor.setWidth(width * CSS_PIXELS_PER_POINT);
		this.activePresetIndex = null;
		this.notifyTool();
	}

	notifyTool(): void {
		const armed = this.editor.getTool() !== "select";
		const root = this.doc?.documentElement;
		root?.classList.toggle("hpp-ink-armed", armed);
		root?.classList.toggle("hpp-ink-navigable", true);
		this.callbacks.onToolState(this.getToolbarState());
	}

	selectColorForSelection(colorName: InkColorName): void {
		if (this.editor.recolorSelection(colorName)) this.afterLocalMutation();
	}

	deselect(): void {
		this.strokePicking = false;
		this.lassoPoints = null;
		this.movingSelection = null;
		this.editor.clearSelection();
		this.hideSelectionBar();
		this.render();
	}

	deleteSelection(): void {
		if (this.editor.deleteSelection()) {
			this.afterLocalMutation();
			this.hideSelectionBar();
		}
	}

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

	attach(): void {
		if (this.disposed) return;
		const frameInfo = this.callbacks.frame();
		if (!frameInfo?.doc.body || !frameInfo.doc.defaultView || !frameInfo.frame.isConnected) {
			this.detach();
			return;
		}
		this.disposeDom();
		this.frame = frameInfo.frame;
		this.doc = frameInfo.doc;
		this.win = frameInfo.doc.defaultView;
		this.outerDoc = frameInfo.frame.ownerDocument;
		this.attached = true;
		this.selectionBar = createInkSelectionBar(this.outerDoc, {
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
		}, { showCopyLink: !!this.callbacks.copyLink, owner: this.callbacks.popupOwner });
		const overlay = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		overlay.setAttribute("class", "hpp-html-ink-overlay");
		overlay.setAttribute("width", "100%");
		overlay.setAttribute("height", "100%");
		overlay.dataset.hppUi = "";
		overlay.setAttribute("aria-hidden", "true");
		this.doc.body.append(overlay);
		this.overlay = overlay;
		this.doc.documentElement.classList.add("hpp-ink-source-hidden");
		this.installStyle();
		this.pointer = new InkPointerController(this.pointerCallbacks());
		this.keyListener = (event) => this.onKeyDown(event);
		this.doc.addEventListener("keydown", this.keyListener, true);
		// Pen and lasso gestures can leave focus outside the reader frame.
		this.outerDoc?.addEventListener("keydown", this.keyListener, true);
		const onResize = (): void => this.render();
		this.win.addEventListener("resize", onResize);
		// The outline lives in the outer document, so it has to follow reader scrolling.
		this.doc.addEventListener("scroll", onResize, { capture: true, passive: true });
		const outer = this.outerDoc?.defaultView as unknown as { ResizeObserver?: typeof ResizeObserver } | null;
		const ResizeObserverCtor = outer?.ResizeObserver
			?? (this.win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
		if (ResizeObserverCtor && this.doc.body) {
			this.resizeObserver = new ResizeObserverCtor(onResize);
			this.resizeObserver.observe(this.doc.body);
		}
		const doc = this.doc;
		this.frameResizeCleanup = () => {
			this.win?.removeEventListener("resize", onResize);
			doc.removeEventListener("scroll", onResize, true);
		};
		this.syncFromDom();
		this.notifyTool();
		this.render();
	}

	private frameResizeCleanup: (() => void) | null = null;

	private installStyle(): void {
		const doc = this.doc;
		if (!doc || doc.getElementById("hpp-html-ink-style")) return;
		const style = doc.createElement("style");
		style.id = "hpp-html-ink-style";
		style.textContent = ".hpp-html-ink-overlay{position:absolute;left:0;top:0;pointer-events:none;overflow:visible;z-index:2147483000}html.hpp-ink-source-hidden svg.hpp-ink{visibility:hidden!important}.hpp-ink-navigable,.hpp-ink-navigable *{touch-action:none!important}.hpp-ink-armed body,.hpp-ink-armed body *{user-select:none!important;-webkit-user-select:none!important}";
		style.textContent += ".hpp-ink-armed.hpp-finger-reading body,.hpp-ink-armed.hpp-finger-reading body *{user-select:text!important;-webkit-user-select:text!important}";
		(doc.head ?? doc.documentElement).append(style);
	}

	detach(): void {
		this.autosave.cancel();
		void this.flush();
		this.disposeDom();
	}

	dispose(): void {
		if (this.disposed) return;
		this.detach();
		this.disposed = true;
		this.editor.loadStrokes([]);
		this.synced.clear();
		this.anchors.clear();
	}

	private disposeDom(): void {
		this.attached = false;
		this.doc?.documentElement.classList.remove("hpp-ink-armed", "hpp-ink-navigable", "hpp-ink-source-hidden");
		this.pointer?.destroy();
		this.pointer = null;
		this.keyListener && this.doc?.removeEventListener("keydown", this.keyListener, true);
		this.keyListener && this.outerDoc?.removeEventListener("keydown", this.keyListener, true);
		this.keyListener = null;
		this.frameResizeCleanup?.();
		this.frameResizeCleanup = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.clearSelectionOutline();
		this.overlay?.remove();
		this.overlay = null;
		this.overlayPaths.clear();
		this.overlayLasso = null;
		this.selectionBar?.destroy();
		this.selectionBar = null;
		this.lassoPoints = null;
		this.movingSelection = null;
		this.pendingAnchor = null;
	}

	private syncFromDom(): void {
		const doc = this.doc;
		const win = this.win;
		if (!doc || !win) return;
		const saved = readHtmlInkDocument(doc, win);
		let changed = false;
		for (const stroke of saved.strokes) {
			const placement = saved.anchors.get(stroke.id);
			if (placement) this.anchors.set(stroke.id, placement);
			if (!this.synced.has(stroke.id)) this.synced.set(stroke.id, cloneInkStroke(stroke));
			if (this.editor.strokes.has(stroke.id)) {
				if (placement) this.anchors.set(stroke.id, placement);
				continue;
			}
			if (this.deletedIds.has(stroke.id)) continue;
			this.editor.addSavedStroke(stroke);
			changed = true;
		}
		for (const [id, placement] of [...this.anchors]) {
			if (placement.anchor.isConnected) continue;
			const anchor = doc.querySelector<HTMLElement>(`[data-hpp-ink-anchor="${placement.anchorId}"]`);
			if (anchor) this.anchors.set(id, { ...placement, anchor, layoutWidth: htmlInkAnchorOrigin(anchor).width });
		}
		if (changed) this.callbacks.onHistoryChange();
	}

	private resolveAnchor(strokeId: string): HtmlInkPlacement | null {
		const existing = this.anchors.get(strokeId);
		if (existing) {
			if (existing.anchor.isConnected && existing.anchor.ownerDocument === this.doc) return existing;
			const anchor = this.doc?.querySelector<HTMLElement>(`[data-hpp-ink-anchor="${existing.anchorId}"]`);
			if (anchor) {
				const next = { ...existing, anchor, layoutWidth: htmlInkAnchorOrigin(anchor).width };
				this.anchors.set(strokeId, next);
				return next;
			}
		}
		const stroke = this.editor.strokes.get(strokeId);
		if (!stroke || !this.doc) return null;
		const anchor = stroke.lines[0]?.[0]
			? htmlInkAnchorForPoint(this.doc, stroke.lines[0][0].x - (this.win?.scrollX ?? 0), stroke.lines[0][0].y - (this.win?.scrollY ?? 0))
			: this.doc.body;
		const anchorId = ensureAnchorId(this.doc, anchor);
		const placement = { anchor, anchorId, layoutWidth: htmlInkAnchorOrigin(anchor).width };
		this.anchors.set(strokeId, placement);
		return placement;
	}

	private pointerCallbacks(): InkPointerCallbacks {
		const doc = this.doc!;
		return {
			ownerDocument: doc,
			supervisorDocument: this.outerDoc ?? undefined,
			host: doc.documentElement,
			inkEnabled: () => this.callbacks.enabled() && this.callbacks.frame() !== null,
			getTool: () => this.editor.getTool(),
			fingerDrawing: () => this.getFingerDrawing(),
			textHighlightActive: () => this.callbacks.textHighlightActive?.() ?? false,
			touchRegion: () => this.callbacks.regionActive?.() ?? false,
			cancelRegion: () => this.callbacks.cancelRegion?.(),
			strokeCancel: () => { this.editor.cancelStroke(); this.pendingAnchor = null; this.render(); },
			pointFor: (event) => this.pointFor(event),
			canSelectAt: (point) => this.strokeAt(point.x, point.y, 6) !== null,
			strokeStart: (point) => {
				const anchor = this.pendingAnchor ?? htmlInkAnchorForPoint(doc,
					eventPointX(point, this.win), eventPointY(point, this.win));
				this.pendingAnchor = anchor;
				if (this.editor.beginStroke(point, 1)) {
					const active = this.editor.getActiveStroke();
					if (active && this.doc) {
						const anchorId = ensureAnchorId(this.doc, anchor);
						this.anchors.set(active.id, {
							anchor, anchorId, layoutWidth: htmlInkAnchorOrigin(anchor).width,
						});
					}
				}
				this.render();
			},
			strokeMove: (points) => {
				if (points.length) this.editor.appendPoints(points);
				this.render();
			},
			strokeEnd: (last) => {
				if (last) this.editor.appendPoint(last);
				const finished = this.editor.finishStroke();
				this.pendingAnchor = null;
				if (finished) this.render();
				this.scheduleFlush();
			},
			eraseStart: (point) => {
				this.editor.beginErase();
				this.editor.eraseAt(point.x, point.y, 9, 1);
				this.render();
			},
			eraseMove: (points) => {
				for (const point of points) this.editor.eraseAt(point.x, point.y, 9, 1);
				this.render();
			},
			eraseEnd: (last) => {
				if (last) this.editor.eraseAt(last.x, last.y, 9, 1);
				if (this.editor.endErase()) this.render();
				this.scheduleFlush();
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
				this.lassoPoints = [{ x: point.x, y: point.y }];
				this.render();
			},
			lassoMove: (points) => {
				if (this.movingSelection) {
					const last = points[points.length - 1];
					if (last) this.moveSelectionTo(last);
					return;
				}
				for (const point of points) this.lassoPoints?.push({ x: point.x, y: point.y });
				this.render();
			},
			lassoEnd: (last) => {
				if (this.movingSelection) {
					if (last) this.moveSelectionTo(last);
					this.movingSelection = null;
					if (this.editor.endMove()) this.afterLocalMutation();
					this.showSelectionBar();
					return;
				}
				if (last) this.lassoPoints?.push({ x: last.x, y: last.y });
				const points = this.lassoPoints;
				this.lassoPoints = null;
				if (points && points.length >= 3) this.editor.lassoSelect(points, 1);
				this.render();
				if (this.editor.selection.size) this.showSelectionBar();
				else this.hideSelectionBar();
			},
			selectStart: (point) => {
				const hit = this.strokeAt(point.x, point.y, 6);
				if (!hit && !this.strokePicking) {
					this.editor.clearSelection();
					this.hideSelectionBar();
					this.marqueeStart = point;
					this.lassoPoints = [{ x: point.x, y: point.y }];
					this.render();
					return;
				}
				this.marqueeStart = null;
				if (hit) selectInkDrawingAt(this.editor, hit, this.strokePicking);
				if (this.editor.selection.size && !this.strokePicking) {
					this.movingSelection = { startX: point.x, startY: point.y };
					this.editor.beginMove();
				}
				this.render();
			},
			selectMove: (point) => {
				if (this.movingSelection) {
					this.moveSelectionTo(point);
				} else if (this.marqueeStart) {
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
					if (last && Math.hypot(last.x - start.x, last.y - start.y) >= 3) {
						this.editor.selectRectangle(start, last, 1);
					}
					this.render();
					if (this.editor.selection.size) this.showSelectionBar();
					else this.hideSelectionBar();
					return;
				}
				if (last && this.movingSelection) this.moveSelectionTo(last);
				if (this.movingSelection) {
					this.movingSelection = null;
					if (this.editor.endMove()) this.afterLocalMutation();
				}
				this.showSelectionBar();
			},
			clearSelection: () => this.deselect(),
			pan: (dx, dy) => this.win?.scrollBy(-dx, -dy),
			zoom: (factor, point) => this.callbacks.zoom(factor, point),
		};
	}

	private pointFor(event: PointerEvent): InkPointerPoint | null {
		const win = this.win;
		if (!win) return null;
		const x = event.clientX + win.scrollX;
		const y = event.clientY + win.scrollY;
		if (!this.pendingAnchor && (this.editor.getTool() === "pen" || this.editor.getTool() === "marker") && event.type === "pointerdown") {
			this.pendingAnchor = htmlInkAnchorForPoint(this.doc!, event.clientX, event.clientY);
		}
		return { x, y, page: 1, pressure: event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 1 };
	}

	private strokeAt(x: number, y: number, radius: number): InkStroke | null {
		return findInkStrokeAt(this.editor.strokes.values(), x, y, radius);
	}

	private selectionInside(point: InkPointerPoint): boolean {
		return inkSelectionContains(this.editor.getSelectedStrokes(), point);
	}

	private moveSelectionTo(point: InkPointerPoint): void {
		if (!this.movingSelection) return;
		this.editor.moveSelection(point.x - this.movingSelection.startX, point.y - this.movingSelection.startY);
		this.render();
	}

	private afterLocalMutation(): void {
		this.scheduleFlush();
		this.render();
		this.callbacks.onHistoryChange();
	}

	private onEditorChange(_edit: InkEdit): void {
		this.render();
		this.callbacks.onHistoryChange();
		this.scheduleFlush();
	}

	private scheduleFlush(): void {
		this.dirty = true;
		this.changeVersion++;
		this.autosave.schedule();
	}

	async flush(): Promise<boolean> {
		this.autosave.cancel();
		if (this.savePromise) {
			this.flushAgain = true;
			return this.savePromise;
		}
		if (this.editor.isDrawing() || !this.dirty) return true;
		const version = this.changeVersion;
		this.savePromise = this.saveFromEditor(version).finally(() => {
			this.savePromise = null;
		});
		const result = await this.savePromise;
		if (this.flushAgain) {
			this.flushAgain = false;
			return this.flush();
		}
		return result;
	}

	private async saveFromEditor(version: number): Promise<boolean> {
		if (!this.callbacks.enabled()) return false;
		const records: Array<{ stroke: InkStroke; anchor: HTMLElement }> = [];
		for (const stroke of this.editor.strokes.values()) {
			const placement = this.resolveAnchor(stroke.id);
			if (!placement) return false;
			records.push({ stroke: cloneInkStroke(stroke), anchor: placement.anchor });
		}
		const saved = await this.callbacks.save(records);
		if (!saved) return false;
		this.synced.clear();
		for (const stroke of this.editor.strokes.values()) {
			this.synced.set(stroke.id, cloneInkStroke({ ...stroke, saved: true }));
		}
		this.deletedIds.clear();
		if (this.changeVersion === version) this.dirty = false;
		this.callbacks.onHistoryChange();
		this.render();
		return true;
	}

	selectDrawing(ids: readonly string[]): boolean {
		if (!ids.length || ids.some((id) => !this.editor.strokes.has(id))) return false;
		this.editor.clearSelection();
		for (const id of ids) this.editor.selectStroke(id, true);
		this.strokePicking = false;
		this.render(); this.showSelectionBar();
		return true;
	}

	async copySelectionLink(preset?: LinkTemplatePreset): Promise<boolean> {
		if (!this.callbacks.copyLink) return false;
		if (!await this.flush()) throw new Error("The selected ink could not be saved.");
		const ids = this.editor.getSelectedStrokes().map((stroke) => stroke.id);
		return ids.length > 0 && await this.callbacks.copyLink(ids, preset);
	}

	private render(): void {
		const doc = this.doc;
		const win = this.win;
		const overlay = this.overlay;
		if (!this.attached || !doc || !win || !overlay) return;
		const wanted = new Set<string>();
		const active = this.editor.getActiveStroke();
		const visibleStrokes = active
			? [...this.editor.strokes.values(), active]
			: [...this.editor.strokes.values()];
		for (const stroke of visibleStrokes) {
			wanted.add(stroke.id);
			const pointCount = stroke.lines.reduce((total, line) => total + line.length, 0);
			let entry = this.overlayPaths.get(stroke.id);
			if (!entry) {
				const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
				overlay.append(path);
				entry = { path, stroke, pointCount: -1, d: "" };
				this.overlayPaths.set(stroke.id, entry);
			}
			if (entry.stroke !== stroke || entry.pointCount !== pointCount) {
				entry.d = inkStrokePathData(stroke);
				entry.path.setAttribute("d", entry.d);
				entry.path.setAttribute("fill", inkRgbToHex(stroke.color));
				entry.path.setAttribute("fill-opacity", String(stroke.opacity ?? 1));
				entry.stroke = stroke;
				entry.pointCount = pointCount;
			}
			entry.path.style.mixBlendMode = inkBlendMode(stroke) ?? "normal";
		}
		for (const [id, entry] of [...this.overlayPaths]) {
			if (wanted.has(id)) continue;
			entry.path.remove();
			this.overlayPaths.delete(id);
		}
		if (this.lassoPoints && this.lassoPoints.length > 1) {
			if (!this.overlayLasso) {
				this.overlayLasso = doc.createElementNS("http://www.w3.org/2000/svg", "path");
				this.overlayLasso.setAttribute("fill", "rgba(100, 120, 220, 0.12)");
				this.overlayLasso.setAttribute("stroke", "rgba(70, 100, 210, 0.85)");
				this.overlayLasso.setAttribute("stroke-width", "1.5");
				this.overlayLasso.setAttribute("stroke-dasharray", "5 4");
				overlay.append(this.overlayLasso);
			}
			const d = this.lassoPoints.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ") + " Z";
			this.overlayLasso.setAttribute("d", d);
			this.overlayLasso.removeAttribute("display");
		} else {
			this.overlayLasso?.setAttribute("display", "none");
		}
		const selected = this.editor.getSelectedStrokes();
		const frame = this.frame;
		const rect = selected.length ? frame?.getBoundingClientRect() : undefined;
		if (frame && rect && drawInkSelection(frame.ownerDocument, selected, (point) => ({
			x: rect.left + point.x - win.scrollX, y: rect.top + point.y - win.scrollY,
		}), targetHighlightColor(frame))) this.outlined = true;
		else this.clearSelectionOutline();
	}

	private clearSelectionOutline(): void {
		if (this.outlined && this.outerDoc) clearSelectedHighlightRegion(this.outerDoc);
		this.outlined = false;
	}

	private showSelectionBar(): void {
		const selected = this.editor.getSelectedStrokes();
		const bar = this.selectionBar;
		const frame = this.frame;
		const win = this.win;
		if (!bar || !frame || !win || !selected.length) {
			this.hideSelectionBar();
			return;
		}
		let left = Infinity;
		let top = Infinity;
		let right = -Infinity;
		let bottom = -Infinity;
		for (const stroke of selected) {
			const bounds = inkStrokeBounds(stroke);
			if (!bounds) continue;
			left = Math.min(left, bounds[0]);
			top = Math.min(top, bounds[1]);
			right = Math.max(right, bounds[2]);
			bottom = Math.max(bottom, bounds[3]);
		}
		if (![left, top, right, bottom].every(Number.isFinite)) return;
		const frameRect = frame.getBoundingClientRect();
		bar.show({
			left: frameRect.left + left - win.scrollX,
			top: frameRect.top + top - win.scrollY,
			right: frameRect.left + right - win.scrollX,
			bottom: frameRect.top + bottom - win.scrollY,
		});
	}

	private hideSelectionBar(): void {
		this.selectionBar?.hide();
	}

	private onKeyDown(event: KeyboardEvent): void {
		const command = inkKeyCommand(event, this.frame);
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
		this.movingSelection = null;
		this.pendingAnchor = null;
		this.editor.clearSelection();
		this.hideSelectionBar();
		this.setTool("select");
	}
}

function eventPointX(point: InkPoint, win: Window | null): number {
	return point.x - (win?.scrollX ?? 0);
}

function eventPointY(point: InkPoint, win: Window | null): number {
	return point.y - (win?.scrollY ?? 0);
}
