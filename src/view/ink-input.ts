import type { InkPoint, InkTool } from "commons/ink";
import { HIGHLIGHT_TAP_EVENT } from "commons/links";

export interface InkPointerPoint extends InkPoint {
	page: number;
}

export type InkPointerGesture = "pen" | "eraser" | "lasso" | "select";

export interface InkPointerCallbacks {
	readonly ownerDocument: Document;
	/** Outer document that also receives pointerup/cancel when a snapshot iframe loses capture. */
	readonly supervisorDocument?: Document;
	readonly host: HTMLElement;
	inkEnabled(): boolean;
	getTool(): InkTool;
	touchRegion?(): boolean;
	cancelRegion?(): void;
	fingerDrawing?(): boolean;
	textHighlightActive?(): boolean;
	strokeCancel?(): void;
	pointFor(event: PointerEvent): InkPointerPoint | null;
	canSelectAt(point: InkPointerPoint): boolean;
	strokeStart(point: InkPointerPoint): void;
	strokeMove(points: InkPointerPoint[]): void;
	strokeEnd(point: InkPointerPoint | null): void;
	eraseStart(point: InkPointerPoint): void;
	eraseMove(points: InkPointerPoint[]): void;
	eraseEnd(point: InkPointerPoint | null): void;
	lassoStart(point: InkPointerPoint): void;
	lassoMove(points: InkPointerPoint[]): void;
	lassoEnd(point: InkPointerPoint | null): void;
	selectStart(point: InkPointerPoint): void;
	selectMove(point: InkPointerPoint): void;
	selectEnd(point: InkPointerPoint | null): void;
	clearSelection?(): void;
	pan(dx: number, dy: number): void;
	zoom(factor: number, point: { x: number; y: number }): void;
}

type PointerKind = "pen" | "eraser" | "lasso" | "select" | "touch" | "ignore";

// PointerEvent width/height are CSS-pixel contact diameters. Real fingertips
// are commonly ~40-60 CSS px, while palm contacts are larger; rejecting at 36
// dropped ordinary finger pan and pinch gestures on touchscreens.
const PALM_CONTACT_SIZE = 80;
const PEN_TOUCH_SUPPRESSION_MS = 500;
const TOUCH_TAP_SLOP = 8;
const TOUCH_ZOOM_SETTLE_MS = 28;
const TOUCH_ZOOM_EPSILON = 0.01;

/**
 * Classifies a pointer contact before calling canSelectAt, which knows whether
 * an ink stroke is under the pointer. A physical eraser temporarily overrides
 * the selected tool; holding the pen barrel button temporarily selects lasso.
 */
export function classifyInkPointer(event: PointerEvent, activeTool: InkTool, inkEnabled: boolean): PointerKind {
	if (!inkEnabled) return "ignore";
	if (event.pointerType === "pen") {
		if ((event.buttons & 32) !== 0 || event.button === 5) return "eraser";
		if ((event.buttons & 2) !== 0 || event.button === 2) return "lasso";
		if (activeTool === "pen" || activeTool === "marker") return "pen";
		if (activeTool === "eraser") return "eraser";
		if (activeTool === "lasso") return "lasso";
		return event.button === 0 ? "select" : "ignore";
	}
	if (event.pointerType === "touch") return "touch";
	if (activeTool === "marker") return event.button === 0 ? "pen" : "ignore";
	if (activeTool === "pen" || activeTool === "eraser" || activeTool === "lasso") {
		return event.button === 0 ? activeTool : "ignore";
	}
	return event.button === 0 ? "select" : "ignore";
}

function pointerPressure(event: PointerEvent): number {
	if (event.pointerType !== "pen") return 1;
	if (!Number.isFinite(event.pressure) || event.pressure <= 0) return 0.5;
	return Math.min(1, Math.max(0, event.pressure));
}

function eventPoints(event: PointerEvent, callback: InkPointerCallbacks, out: InkPointerPoint[] = []): InkPointerPoint[] {
	const coalesced = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
	const events = coalesced.length ? coalesced : [event];
	for (const raw of events) {
		const point = callback.pointFor(raw);
		if (!point) continue;
		const pressure = pointerPressure(raw);
		out.push({ ...point, pressure });
	}
	return out;
}

interface TouchContact {
	started: number;
	x: number;
	y: number;
	startX: number;
	startY: number;
	moved: boolean;
	changed: boolean;
}

interface ActiveGesture {
	pointerType: string;
	pointerId: number;
	kind: InkPointerGesture;
	target: EventTarget | null;
	barrel?: boolean;
}

interface PendingSelection {
	pointerId: number;
	target: Element;
	startPoint: InkPointerPoint;
	startX: number;
	startY: number;
}

const SELECT_DRAG_SLOP = 4;

/** Shared pointer, pen, eraser, lasso and touch navigation driver for PDF and HTML ink. */
export class InkPointerController {
	private gesture: ActiveGesture | null = null;
	private pendingSelection: PendingSelection | null = null;
	private textGesture: { pointerId: number; start: Range } | null = null;
	private readonly touches = new Map<number, TouchContact>();
	private lastTouchPoint: { x: number; y: number } | null = null;
	private pinchDistance: number | null = null;
	private destroyed = false;
	private barrelContext: { x: number; y: number; at: number } | null = null;
	private lastPenAt = 0;
	private lastZoomAt = 0;
	private handledTap: { x: number; y: number; at: number } | null = null;
	private supervisorDocument: Document | null = null;
	private zoomSettleTimer: number | null = null;
	private zoomSettleWindow: Window | null = null;

	constructor(private readonly callbacks: InkPointerCallbacks) {
		const doc = callbacks.ownerDocument;
		doc.addEventListener("pointerdown", this.onPointerDown, true);
		doc.addEventListener("pointermove", this.onPointerMove, true);
		doc.addEventListener("pointerup", this.onPointerUp, true);
		doc.addEventListener("pointercancel", this.onPointerCancel, true);
		doc.addEventListener("lostpointercapture", this.onLostPointerCapture, true);
		doc.addEventListener("contextmenu", this.onContextMenu, true);
		doc.addEventListener("click", this.onCompatibilityClick, true);
		for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
			doc.addEventListener(type, this.onNativeTouch, { capture: true, passive: false });
		}
		doc.defaultView?.addEventListener("blur", this.onWindowBlur);
		const supervisor = callbacks.supervisorDocument;
		if (supervisor && supervisor !== doc) {
			this.supervisorDocument = supervisor;
			supervisor.addEventListener("pointerup", this.onSupervisorPointerUp, true);
			supervisor.addEventListener("pointercancel", this.onSupervisorPointerCancel, true);
		}
	}

	destroy(): void {
		this.destroyed = true;
		const doc = this.callbacks.ownerDocument;
		doc.removeEventListener("pointerdown", this.onPointerDown, true);
		doc.removeEventListener("pointermove", this.onPointerMove, true);
		doc.removeEventListener("pointerup", this.onPointerUp, true);
		doc.removeEventListener("pointercancel", this.onPointerCancel, true);
		doc.removeEventListener("lostpointercapture", this.onLostPointerCapture, true);
		doc.removeEventListener("contextmenu", this.onContextMenu, true);
		doc.removeEventListener("click", this.onCompatibilityClick, true);
		for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
			doc.removeEventListener(type, this.onNativeTouch, true);
		}
		doc.defaultView?.removeEventListener("blur", this.onWindowBlur);
		const supervisor = this.supervisorDocument;
		if (supervisor) {
			supervisor.removeEventListener("pointerup", this.onSupervisorPointerUp, true);
			supervisor.removeEventListener("pointercancel", this.onSupervisorPointerCancel, true);
		}
		this.cancel();
	}

	cancel(): void {
		if (this.textGesture) this.callbacks.ownerDocument.getSelection()?.removeAllRanges();
		this.textGesture = null;
		this.pendingSelection = null;
		this.finishGesture(null, this.gesture, this.gesture?.pointerType === "touch");
		this.clearTouches();
	}

	private notePen(event: PointerEvent): void {
		if (event.pointerType === "pen") this.lastPenAt = Date.now();
	}

	private isPalmTouch(event: PointerEvent): boolean {
		if (this.gesture?.pointerType === "pen" || this.textGesture) return true;
		const size = Math.max(event.width || 0, event.height || 0);
		if (size > PALM_CONTACT_SIZE) return true;
		if (size === 0 && Date.now() - this.lastPenAt < PEN_TOUCH_SUPPRESSION_MS) return true;
		return false;
	}

	private clearTouches(): void {
		this.cancelZoomSettle();
		this.touches.clear();
		this.pinchDistance = null;
		this.lastTouchPoint = null;
		this.lastZoomAt = 0;
	}

	private cancelZoomSettle(): void {
		if (this.zoomSettleTimer !== null) {
			this.zoomSettleWindow?.clearTimeout(this.zoomSettleTimer);
			this.zoomSettleTimer = null;
		}
		this.zoomSettleWindow = null;
	}

	private scheduleZoomSettle(): void {
		if (this.zoomSettleTimer !== null) return;
		const win = this.callbacks.ownerDocument.defaultView;
		if (!win) return;
		this.zoomSettleWindow = win;
		this.zoomSettleTimer = win.setTimeout(() => {
			this.zoomSettleTimer = null;
			this.zoomSettleWindow = null;
			this.applyTouchZoom(this.touchCenter());
		}, TOUCH_ZOOM_SETTLE_MS);
	}

	private applyTouchZoom(center: { x: number; y: number }, final = false): void {
		if (this.touches.size < 2) return;
		for (const contact of this.touches.values()) contact.changed = false;
		const distance = this.touchDistance();
		if (distance <= 0) return;
		if (!this.pinchDistance) {
			this.pinchDistance = distance;
			return;
		}
		const factor = distance / this.pinchDistance;
		const now = Date.now();
		if (Math.abs(factor - 1) < TOUCH_ZOOM_EPSILON) return;
		if (!final && this.lastZoomAt !== 0 && now - this.lastZoomAt < 70 && factor <= 1.35 && factor >= 0.74) return;
		this.callbacks.zoom(factor, center);
		this.pinchDistance = distance;
		this.lastZoomAt = now;
	}

	private onLostPointerCapture = (event: PointerEvent): void => {
		if (this.textGesture?.pointerId === event.pointerId) { this.cancel(); return; }
		if (this.pendingSelection?.pointerId === event.pointerId) {
			this.pendingSelection = null;
			return;
		}
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		this.finishGesture(null, gesture, gesture.pointerType === "touch");
	};

	private onWindowBlur = (): void => {
		this.cancel();
	};

	private onCompatibilityClick = (event: MouseEvent): void => {
		const tap = this.handledTap;
		if (!tap || event.detail === 0 || Date.now() - tap.at > 700) return;
		if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > TOUCH_TAP_SLOP) return;
		this.handledTap = null;
		event.preventDefault();
		event.stopImmediatePropagation();
	};

	private onNativeTouch = (event: Event): void => {
		if (!this.callbacks.inkEnabled()) return;
		const target = event.target;
		const win = this.callbacks.ownerDocument.defaultView;
		if (!win || !(target instanceof win.Element) || !this.callbacks.host.contains(target)) return;
		if (target.closest("[data-hpp-ui], input, textarea, select, button")) return;
		if (event.type === "touchend" && this.callbacks.ownerDocument.getSelection()?.isCollapsed === false) {
			event.stopImmediatePropagation();
			return;
		}
		if (event.type === "touchstart" && this.touches.size <= 1) {
			event.stopImmediatePropagation();
			return;
		}
		// PDF.js also handles TouchEvents; it must not zoom or scroll a second time.
		event.preventDefault();
		event.stopImmediatePropagation();
	};

	private onSupervisorPointerUp = (event: PointerEvent): void => {
		if (this.textGesture?.pointerId === event.pointerId) { this.cancel(); return; }
		if (this.pendingSelection?.pointerId === event.pointerId) {
			this.pendingSelection = null;
			return;
		}
		if (!this.gesture) return;
		if (event.pointerType === "touch") return;
		this.finishGesture(null);
	};

	private onSupervisorPointerCancel = (event: PointerEvent): void => {
		if (this.textGesture?.pointerId === event.pointerId) { this.cancel(); return; }
		if (this.pendingSelection?.pointerId === event.pointerId) {
			this.pendingSelection = null;
			return;
		}
		if (!this.gesture) return;
		if (this.gesture.pointerId === event.pointerId || event.pointerType !== "touch") this.cancel();
	};

	private onContextMenu = (event: MouseEvent): void => {
		const callbacks = this.callbacks;
		if (!callbacks.inkEnabled()) return;
		const tool = callbacks.getTool();
		const target = event.target instanceof callbacks.ownerDocument.defaultView!.Element ? event.target : null;
		if (!target || !callbacks.host.contains(target) || target.closest("[data-hpp-ui]")) return;
		const barrel = this.barrelContext;
		const barrelMenu = event.button === 2 && barrel !== null && Date.now() - barrel.at < 1000 &&
			Math.hypot(event.clientX - barrel.x, event.clientY - barrel.y) < 20 &&
			(!(event as PointerEvent).pointerType || (event as PointerEvent).pointerType === "pen");
		if (barrelMenu) {
			this.barrelContext = null;
			event.preventDefault();
			event.stopPropagation();
			return;
		}
		const penEvent = (event as PointerEvent).pointerType !== "pen" && tool !== "select";
		if (!penEvent) return;
		event.preventDefault();
		event.stopPropagation();
	};

	private onPointerDown = (event: PointerEvent): void => {
		if (this.destroyed) return;
		this.notePen(event);
		const callbacks = this.callbacks;
		if (!callbacks.inkEnabled()) return;
		const target = event.target;
		if (!(target instanceof callbacks.ownerDocument.defaultView!.Element)) return;
		if (!callbacks.host.contains(target)) return;
		if (target.closest("[data-hpp-ui], input, textarea, select, button")) return;
		if (event.pointerType === "pen" && event.button === 0 && !(event.buttons & 34) &&
			!event.altKey && callbacks.textHighlightActive?.()) {
			const start = callbacks.ownerDocument.caretRangeFromPoint(event.clientX, event.clientY);
			if (start && callbacks.host.contains(start.startContainer)) {
				this.textGesture = { pointerId: event.pointerId, start };
				event.preventDefault();
				return;
			}
		}
		let kind = classifyInkPointer(event, callbacks.getTool(), true);
		if (event.pointerType !== "pen") this.barrelContext = null;
		if (event.pointerType !== "touch") callbacks.host.classList.remove("hpp-finger-reading");
		if (kind === "ignore") return;
		if (kind === "touch") {
			if (event.pointerType !== "touch") return;
			const armed = callbacks.getTool() !== "select";
			if (armed && callbacks.fingerDrawing?.() && !callbacks.touchRegion?.()) {
				event.preventDefault();
				event.stopPropagation();
			}
			if (this.isPalmTouch(event)) return;
			callbacks.host.classList.toggle("hpp-finger-reading", !callbacks.fingerDrawing?.());
			this.cancelZoomSettle();
			this.touches.set(event.pointerId, {
				started: Date.now(),
				x: event.clientX, y: event.clientY,
				startX: event.clientX, startY: event.clientY,
				moved: false, changed: false,
			});
			if (this.touches.size === 1) {
				this.lastTouchPoint = { x: event.clientX, y: event.clientY };
			} else {
				for (const contact of this.touches.values()) contact.moved = true;
				if (this.gesture?.pointerType === "touch") this.finishGesture(null, this.gesture, true);
				callbacks.cancelRegion?.();
				event.preventDefault();
				event.stopImmediatePropagation();
				this.pinchDistance = this.touchDistance() || null;
				this.lastTouchPoint = this.touchCenter();
				this.lastZoomAt = 0;
			}
			if (this.touches.size === 1 && callbacks.fingerDrawing?.() &&
				(callbacks.getTool() === "pen" || callbacks.getTool() === "marker")) kind = "pen";
			else return;
		}
		// A fresh pen/mouse down means a previous gesture lost its pointerup (for example,
		// a snapshot iframe crossing): finish that stroke instead of ignoring all later ink.
		if (this.gesture) this.finishGesture(null, this.gesture, this.gesture.pointerType === "touch");
		const point = callbacks.pointFor(event);
		if (!point) {
			if (kind === "select" || kind === "lasso") callbacks.clearSelection?.();
			return;
		}
		// An area-capture drag belongs to the view, even when it starts on a stroke.
		if (kind === "select" && callbacks.touchRegion?.()) return;
		if (kind === "select" && !callbacks.canSelectAt(point)) {
			callbacks.clearSelection?.();
			if (event.pointerType === "mouse" && !callbacks.textHighlightActive?.()) {
				const startPoint = { ...point, pressure: pointerPressure(event) };
				this.pendingSelection = {
					pointerId: event.pointerId, target, startPoint, startX: event.clientX, startY: event.clientY,
				};
			}
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		const barrel = event.pointerType === "pen" && kind === "lasso" && ((event.buttons & 2) !== 0 || event.button === 2);
		if (barrel) this.barrelContext = { x: event.clientX, y: event.clientY, at: Date.now() };
		this.gesture = { pointerType: event.pointerType, pointerId: event.pointerId, kind, target, barrel };
		this.capturePointer(target, event.pointerId);
		const first = { ...point, pressure: pointerPressure(event) };
		if (kind === "pen") callbacks.strokeStart(first);
		else if (kind === "eraser") callbacks.eraseStart(first);
		else if (kind === "lasso") callbacks.lassoStart(first);
		else callbacks.selectStart(first);
	};

	private onPointerMove = (event: PointerEvent): void => {
		if (this.destroyed) return;
		this.notePen(event);
		const callbacks = this.callbacks;
		const gesture = this.gesture;
		if (gesture?.barrel && gesture.pointerId === event.pointerId) {
			this.barrelContext = { x: event.clientX, y: event.clientY, at: Date.now() };
			if ((event.buttons & 2) === 0) {
				event.preventDefault();
				event.stopPropagation();
				const points = eventPoints(event, callbacks);
				this.finishGesture(points[points.length - 1] ?? null, gesture);
				return;
			}
		}
		if (this.textGesture?.pointerId === event.pointerId) { this.updatePenTextSelection(event); return; }
		if (event.pointerType === "touch" && this.gesture?.pointerId === event.pointerId) { this.moveGesture(event); return; }
		if (event.pointerType === "touch") {
			const contact = this.touches.get(event.pointerId);
			if (!contact) return;
			if (this.touches.size === 1 && callbacks.touchRegion?.() && !contact.moved) return;
			const armed = callbacks.getTool() !== "select";
			const moved = contact.moved || Math.hypot(event.clientX - contact.startX, event.clientY - contact.startY) > TOUCH_TAP_SLOP;
			contact.x = event.clientX;
			contact.y = event.clientY;
			contact.moved = moved;
			contact.changed = true;
			if (armed || moved || this.touches.size > 1) {
				event.preventDefault();
				event.stopPropagation();
			}
			if (this.touches.size === 1 && this.lastTouchPoint) {
				if (armed || moved) {
					callbacks.pan(event.clientX - this.lastTouchPoint.x, event.clientY - this.lastTouchPoint.y);
					this.lastTouchPoint = { x: event.clientX, y: event.clientY };
				}
			} else if (this.touches.size >= 2) {
				const center = this.touchCenter();
				if (this.lastTouchPoint) {
					callbacks.pan(center.x - this.lastTouchPoint.x, center.y - this.lastTouchPoint.y);
				}
				this.lastTouchPoint = center;
				if ([...this.touches.values()].every((item) => item.changed)) {
					this.cancelZoomSettle();
					this.applyTouchZoom(center);
				} else {
					this.scheduleZoomSettle();
				}
			}
			return;
		}
		const pending = this.pendingSelection;
		if (pending?.pointerId === event.pointerId) {
			if (Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) < SELECT_DRAG_SLOP) return;
			const point = callbacks.pointFor(event);
			this.pendingSelection = null;
			if (!point) return;
			event.preventDefault();
			event.stopPropagation();
			this.gesture = { pointerType: event.pointerType, pointerId: event.pointerId, kind: "select", target: pending.target };
			callbacks.selectStart(pending.startPoint);
			callbacks.selectMove({ ...point, pressure: pointerPressure(event) });
			return;
		}
		this.moveGesture(event);
	};

	private updatePenTextSelection(event: PointerEvent): void {
		const gesture = this.textGesture;
		const doc = this.callbacks.ownerDocument;
		const caret = doc.caretRangeFromPoint(event.clientX, event.clientY);
		if (!gesture || !caret || !this.callbacks.host.contains(caret.startContainer)) return;
		doc.getSelection()?.setBaseAndExtent(gesture.start.startContainer, gesture.start.startOffset,
			caret.startContainer, caret.startOffset);
		event.preventDefault();
	}

	private moveGesture(event: PointerEvent): void {
		const callbacks = this.callbacks;
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		event.preventDefault();
		event.stopPropagation();
		const points = eventPoints(event, callbacks);
		if (!points.length) return;
		if (gesture.kind === "pen") callbacks.strokeMove(points);
		else if (gesture.kind === "eraser") callbacks.eraseMove(points);
		else if (gesture.kind === "lasso") callbacks.lassoMove(points);
		else callbacks.selectMove(points[points.length - 1]);
	}

	private onPointerUp = (event: PointerEvent): void => {
		if (this.destroyed) return;
		if (this.textGesture?.pointerId === event.pointerId) {
			this.updatePenTextSelection(event);
			this.textGesture = null;
			if (this.callbacks.ownerDocument.getSelection()?.isCollapsed && event.target instanceof this.callbacks.ownerDocument.defaultView!.Element) {
				event.target.dispatchEvent(new this.callbacks.ownerDocument.defaultView!.CustomEvent(HIGHLIGHT_TAP_EVENT, {
					bubbles: true, cancelable: true, detail: event,
				}));
			}
			return;
		}
		this.notePen(event);
		if (event.pointerType === "touch" && this.gesture?.pointerId === event.pointerId) {
			event.preventDefault(); event.stopPropagation();
			const points = eventPoints(event, this.callbacks);
			this.finishGesture(points[points.length - 1] ?? null);
			this.clearTouches();
			return;
		}
		if (event.pointerType === "touch") {
			const contact = this.touches.get(event.pointerId);
			if (!contact) return;
			const region = this.callbacks.touchRegion?.() && !contact.moved && this.touches.size === 1;
			if (region) { this.clearTouches(); return; }
			const armed = this.callbacks.getTool() !== "select";
			const wasMultiple = this.touches.size > 1;
			const moved = contact.moved || Math.hypot(event.clientX - contact.startX, event.clientY - contact.startY) > TOUCH_TAP_SLOP;
			const shortTap = Date.now() - contact.started < 400;
			if ((armed && shortTap) || wasMultiple || moved) {
				event.preventDefault();
				event.stopPropagation();
			}
			this.cancelZoomSettle();
			if (wasMultiple) this.applyTouchZoom(this.touchCenter(), true);
			this.touches.delete(event.pointerId);
			this.pinchDistance = this.touches.size >= 2 ? this.touchDistance() || null : null;
			this.lastZoomAt = 0;
			for (const remaining of this.touches.values()) remaining.changed = false;
			const remaining = this.touches.size === 1 ? [...this.touches.values()][0] : null;
			this.lastTouchPoint = remaining ? { x: remaining.x, y: remaining.y } : this.touches.size ? this.touchCenter() : null;
			if (!wasMultiple && !moved && shortTap) {
				const tap = new this.callbacks.ownerDocument.defaultView!.CustomEvent(HIGHLIGHT_TAP_EVENT, {
					bubbles: true, cancelable: true, detail: event,
				});
				const target = event.target;
				if (target instanceof this.callbacks.ownerDocument.defaultView!.Element) target.dispatchEvent(tap);
				if (tap.defaultPrevented) {
					event.preventDefault();
					this.handledTap = { x: event.clientX, y: event.clientY, at: Date.now() };
				} else {
					const point = this.callbacks.pointFor(event);
					if (point && this.callbacks.canSelectAt(point)) {
						this.callbacks.selectStart(point);
						this.callbacks.selectEnd(point);
						event.preventDefault();
						this.handledTap = { x: event.clientX, y: event.clientY, at: Date.now() };
					} else this.callbacks.clearSelection?.();
				}
			}
			return;
		}
		if (this.pendingSelection?.pointerId === event.pointerId) {
			this.pendingSelection = null;
			return;
		}
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		if (gesture.barrel) this.barrelContext = { x: event.clientX, y: event.clientY, at: Date.now() };
		event.preventDefault();
		event.stopPropagation();
		const points = eventPoints(event, this.callbacks);
		const last = points[points.length - 1] ?? null;
		this.finishGesture(last, gesture);
	};

	private onPointerCancel = (event: PointerEvent): void => {
		if (this.destroyed) return;
		if (this.textGesture?.pointerId === event.pointerId) { this.cancel(); return; }
		if (this.pendingSelection?.pointerId === event.pointerId) {
			this.pendingSelection = null;
			return;
		}
		this.notePen(event);
		if (event.pointerType === "touch") {
			if (this.gesture?.pointerId === event.pointerId) {
				this.finishGesture(null, this.gesture, true);
			}
			if (!this.touches.has(event.pointerId)) return;
			this.cancelZoomSettle();
			this.touches.delete(event.pointerId);
			this.pinchDistance = this.touches.size >= 2 ? this.touchDistance() || null : null;
			this.lastZoomAt = 0;
			for (const contact of this.touches.values()) contact.changed = false;
			const remaining = this.touches.size === 1 ? [...this.touches.values()][0] : null;
			this.lastTouchPoint = remaining ? { x: remaining.x, y: remaining.y } : this.touches.size ? this.touchCenter() : null;
			return;
		}
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		this.finishGesture(null, gesture);
	};

	private finishGesture(last: InkPointerPoint | null, gesture = this.gesture, cancelled = false): void {
		if (!gesture) return;
		this.gesture = null;
		const callbacks = this.callbacks;
		try {
			const target = gesture.target as Element | null;
			if (target && typeof target.hasPointerCapture === "function" && target.hasPointerCapture(gesture.pointerId)) {
				target.releasePointerCapture(gesture.pointerId);
			}
		} catch {
			// Capture may already be gone.
		}
		if (gesture.kind === "pen" && cancelled && callbacks.strokeCancel) callbacks.strokeCancel();
		else if (gesture.kind === "pen") callbacks.strokeEnd(last);
		else if (gesture.kind === "eraser") callbacks.eraseEnd(last);
		else if (gesture.kind === "lasso") callbacks.lassoEnd(last);
		else callbacks.selectEnd(last);
	}

	private capturePointer(target: Element, pointerId: number): void {
		try {
			if (typeof target.setPointerCapture === "function") target.setPointerCapture(pointerId);
		} catch {
			// Synthetic pointers and some pop-outs do not allow capture.
		}
	}

	private touchDistance(): number {
		const values = [...this.touches.values()];
		if (values.length < 2) return 0;
		return Math.hypot(values[0].x - values[1].x, values[0].y - values[1].y);
	}

	private touchCenter(): { x: number; y: number } {
		const values = [...this.touches.values()];
		if (!values.length) return { x: 0, y: 0 };
		return {
			x: values.reduce((sum, value) => sum + value.x, 0) / values.length,
			y: values.reduce((sum, value) => sum + value.y, 0) / values.length,
		};
	}
}
