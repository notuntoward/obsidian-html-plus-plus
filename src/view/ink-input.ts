import type { InkPoint, InkTool } from "commons/ink";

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
 * an ink stroke is under the pointer. The eraser end and barrel button are
 * temporary overrides, so the selected pen resumes after the contact.
 */
export function classifyInkPointer(event: PointerEvent, activeTool: InkTool, inkEnabled: boolean): PointerKind {
	if (!inkEnabled) return "ignore";
	if (event.pointerType === "pen") {
		if ((event.buttons & 32) !== 0 || event.button === 5) return "eraser";
		if ((event.buttons & 2) !== 0 || event.button === 2) return "lasso";
		if (activeTool === "pen") return "pen";
		if (activeTool === "eraser") return "eraser";
		if (activeTool === "lasso") return "lasso";
		return event.button === 0 ? "select" : "ignore";
	}
	if (event.pointerType === "touch") return "touch";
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
	x: number;
	y: number;
	startX: number;
	startY: number;
	moved: boolean;
	changed: boolean;
}

interface ActiveGesture {
	pointerId: number;
	kind: InkPointerGesture;
	target: EventTarget | null;
}

/** Shared pointer, pen, eraser, lasso and touch navigation driver for PDF and HTML ink. */
export class InkPointerController {
	private gesture: ActiveGesture | null = null;
	private readonly touches = new Map<number, TouchContact>();
	private lastTouchPoint: { x: number; y: number } | null = null;
	private pinchDistance: number | null = null;
	private destroyed = false;
	private lastPenAt = 0;
	private lastZoomAt = 0;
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
		for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
			doc.removeEventListener(type, this.onNativeTouch, true);
		}
		doc.defaultView?.removeEventListener("blur", this.onWindowBlur);
		const supervisor = this.supervisorDocument;
		if (supervisor) {
			supervisor.removeEventListener("pointerup", this.onSupervisorPointerUp, true);
			supervisor.removeEventListener("pointercancel", this.onSupervisorPointerCancel, true);
		}
		this.finishGesture(null);
		this.clearTouches();
	}

	cancel(): void {
		this.finishGesture(null);
		this.clearTouches();
	}

	private notePen(event: PointerEvent): void {
		if (event.pointerType === "pen") this.lastPenAt = Date.now();
	}

	private isPalmTouch(event: PointerEvent): boolean {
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
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		this.finishGesture(null, gesture);
	};

	private onWindowBlur = (): void => {
		this.finishGesture(null);
		this.clearTouches();
	};

	private onNativeTouch = (event: Event): void => {
		if (!this.callbacks.inkEnabled()) return;
		const target = event.target;
		const win = this.callbacks.ownerDocument.defaultView;
		if (!win || !(target instanceof win.Element) || !this.callbacks.host.contains(target)) return;
		if (target.closest("[data-hpp-ui], input, textarea, select, button")) return;
		// PDF.js also handles TouchEvents; it must not zoom or scroll a second time.
		event.preventDefault();
		event.stopImmediatePropagation();
	};

	private onSupervisorPointerUp = (event: PointerEvent): void => {
		if (!this.gesture) return;
		if (event.pointerType === "touch") return;
		this.finishGesture(null);
	};

	private onSupervisorPointerCancel = (event: PointerEvent): void => {
		if (!this.gesture) return;
		if (this.gesture.pointerId === event.pointerId || event.pointerType !== "touch") this.finishGesture(null);
	};

	private onContextMenu = (event: MouseEvent): void => {
		const callbacks = this.callbacks;
		if (!callbacks.inkEnabled()) return;
		const tool = callbacks.getTool();
		const penEvent = (event as PointerEvent).pointerType === "pen" || tool !== "select";
		if (!penEvent) return;
		const target = event.target instanceof callbacks.ownerDocument.defaultView!.Element ? event.target : null;
		if (!target || !callbacks.host.contains(target) || target.closest("[data-hpp-ui]")) return;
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
		const kind = classifyInkPointer(event, callbacks.getTool(), true);
		if (kind === "ignore") return;
		if (kind === "touch") {
			if (event.pointerType !== "touch") return;
			const armed = callbacks.getTool() !== "select";
			if (armed) {
				event.preventDefault();
				event.stopPropagation();
			}
			if (this.isPalmTouch(event)) return;
			this.cancelZoomSettle();
			this.touches.set(event.pointerId, {
				x: event.clientX, y: event.clientY,
				startX: event.clientX, startY: event.clientY,
				moved: false, changed: false,
			});
			if (this.touches.size === 1) {
				this.lastTouchPoint = { x: event.clientX, y: event.clientY };
			} else {
				event.preventDefault();
				event.stopPropagation();
				this.pinchDistance = this.touchDistance() || null;
				this.lastTouchPoint = this.touchCenter();
				this.lastZoomAt = 0;
			}
			return;
		}
		// A fresh pen/mouse down means a previous gesture lost its pointerup (for example,
		// a snapshot iframe crossing): finish that stroke instead of ignoring all later ink.
		if (this.gesture) this.finishGesture(null);
		const point = callbacks.pointFor(event);
		if (!point) {
			if (kind === "select" || kind === "lasso") callbacks.clearSelection?.();
			return;
		}
		if (kind === "select" && !callbacks.canSelectAt(point)) {
			callbacks.clearSelection?.();
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		this.gesture = { pointerId: event.pointerId, kind, target };
		try {
			if (typeof target.setPointerCapture === "function") {
				target.setPointerCapture(event.pointerId);
			}
		} catch {
			// Synthetic pointers and some pop-outs do not allow capture.
		}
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
		if (event.pointerType === "touch") {
			const contact = this.touches.get(event.pointerId);
			if (!contact) return;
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
	};

	private onPointerUp = (event: PointerEvent): void => {
		if (this.destroyed) return;
		this.notePen(event);
		if (event.pointerType === "touch") {
			const contact = this.touches.get(event.pointerId);
			if (!contact) return;
			const armed = this.callbacks.getTool() !== "select";
			const wasMultiple = this.touches.size > 1;
			const moved = contact.moved || Math.hypot(event.clientX - contact.startX, event.clientY - contact.startY) > TOUCH_TAP_SLOP;
			if (armed || wasMultiple || moved) {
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
			if (!wasMultiple && !moved) this.callbacks.clearSelection?.();
			return;
		}
		const gesture = this.gesture;
		if (!gesture || gesture.pointerId !== event.pointerId) return;
		event.preventDefault();
		event.stopPropagation();
		const points = eventPoints(event, this.callbacks);
		const last = points[points.length - 1] ?? null;
		this.finishGesture(last, gesture);
	};

	private onPointerCancel = (event: PointerEvent): void => {
		if (this.destroyed) return;
		this.notePen(event);
		if (event.pointerType === "touch") {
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

	private finishGesture(last: InkPointerPoint | null, gesture = this.gesture): void {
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
		if (gesture.kind === "pen") callbacks.strokeEnd(last);
		else if (gesture.kind === "eraser") callbacks.eraseEnd(last);
		else if (gesture.kind === "lasso") callbacks.lassoEnd(last);
		else callbacks.selectEnd(last);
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
