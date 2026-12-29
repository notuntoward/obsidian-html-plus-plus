export const MIN_SNAPSHOT_ZOOM = 50;
export const MAX_SNAPSHOT_ZOOM = 200;

export interface SnapshotZoomAnchor {
	x: number;
	y: number;
}

export interface SnapshotZoomer {
	zoomBy(factor: number, anchor: SnapshotZoomAnchor): void;
}

export function createSnapshotZoomer(
	getZoom: () => number,
	setZoom: (percent: number, anchor: SnapshotZoomAnchor) => void,
): SnapshotZoomer {
	return createGestureZoomer(getZoom, setZoom, MIN_SNAPSHOT_ZOOM, MAX_SNAPSHOT_ZOOM);
}

export function createGestureZoomer(
	getZoom: () => number,
	setZoom: (value: number, anchor: SnapshotZoomAnchor) => void,
	min: number,
	max: number,
): SnapshotZoomer {
	let preciseZoom = getZoom();
	let appliedZoom = preciseZoom;
	return {
		zoomBy: (factor: number, anchor: SnapshotZoomAnchor): void => {
			const current = getZoom();
			if (current !== appliedZoom) preciseZoom = current;
			if (!Number.isFinite(factor) || factor <= 0) return;
			preciseZoom = Math.min(max, Math.max(min, preciseZoom * factor));
			setZoom(preciseZoom, anchor);
			appliedZoom = getZoom();
		},
	};
}

export interface SnapshotGestureOptions {
	/** Return false when another controller owns touch pan/pinch (for example, ink navigation). */
	handleTouch?: () => boolean;
	/** Shared zoom accumulator so wheel, toolbar and ink pinch keep one precise zoom value. */
	zoomer?: SnapshotZoomer;
}

/** Gesture coordinates and scrolling stay in the snapshot's own viewport. */
export function installSnapshotGestures(
	doc: Document,
	win: Window,
	getZoom: () => number,
	setZoom: (percent: number, anchor: SnapshotZoomAnchor) => void,
	options: SnapshotGestureOptions = {},
): () => void {
	const zoomer = options.zoomer ?? createSnapshotZoomer(getZoom, setZoom);
	const zoomBy = (factor: number, anchor: SnapshotZoomAnchor): void => zoomer.zoomBy(factor, anchor);
	const root = doc.documentElement;
	const ElementConstructor = win.document.defaultView!.Element;
	let spaceHeld = false;
	let pan: { id: number; x: number; y: number } | null = null;
	let suppressClick = false;
	let touch: { x: number; y: number; distance: number } | null = null;
	const editable = (event: Event): boolean => event.composedPath().some((target) =>
		target instanceof ElementConstructor &&
		target.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])'),
	);
	const interactive = (event: Event): boolean => editable(event) || event.composedPath().some((target) =>
		target instanceof ElementConstructor && target.matches("a, button, single-file-note, [data-hpp-ui]"),
	);
	const deltaPixels = (event: WheelEvent, delta: number): number =>
		delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? win.innerHeight : 1);
	const onWheel = (event: WheelEvent): void => {
		if (event.ctrlKey) {
			event.preventDefault();
			zoomBy(Math.exp(-deltaPixels(event, event.deltaY) * 0.002), {
				x: event.clientX, y: event.clientY,
			});
		} else if (event.shiftKey && !event.deltaX && event.deltaY) {
			event.preventDefault();
			win.scrollBy({ left: deltaPixels(event, event.deltaY), behavior: "instant" });
		}
	};
	const stopPan = (): void => {
		const id = pan?.id;
		pan = null;
		if (id !== undefined && root.hasPointerCapture(id)) root.releasePointerCapture(id);
		root.classList.remove("hpp-panning");
	};
	const onKeydown = (event: KeyboardEvent): void => {
		if (event.code !== "Space" || event.ctrlKey || event.metaKey || event.altKey || interactive(event)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		spaceHeld = true;
	};
	const onKeyup = (event: KeyboardEvent): void => {
		if (event.code !== "Space") return;
		spaceHeld = false;
		stopPan();
	};
	const onPointerDown = (event: PointerEvent): void => {
		suppressClick = false;
		if (event.pointerType === "touch" || interactive(event) ||
			!(event.button === 1 || (spaceHeld && event.button === 0))) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		pan = { id: event.pointerId, x: event.clientX, y: event.clientY };
		root.classList.add("hpp-panning");
		root.setPointerCapture(event.pointerId);
	};
	const onPointerMove = (event: PointerEvent): void => {
		if (!pan || pan.id !== event.pointerId) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		const dx = pan.x - event.clientX;
		const dy = pan.y - event.clientY;
		if (dx || dy) suppressClick = true;
		win.scrollBy({ left: dx, top: dy, behavior: "instant" });
		pan.x = event.clientX;
		pan.y = event.clientY;
	};
	const onPointerUp = (event: PointerEvent): void => {
		if (!pan || pan.id !== event.pointerId) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		stopPan();
	};
	const onClick = (event: MouseEvent): void => {
		if (!suppressClick) return;
		suppressClick = false;
		event.preventDefault();
		event.stopImmediatePropagation();
	};
	const onAuxClick = (event: MouseEvent): void => {
		if (event.button === 1 && !interactive(event)) event.preventDefault();
	};
	const onMouseDown = (event: MouseEvent): void => {
		// Chromium's native middle-button autoscroll is a mouse default, not a pointer default.
		if (!interactive(event) && (event.button === 1 || (spaceHeld && event.button === 0))) {
			event.preventDefault();
		}
	};
	const touchGeometry = (event: TouchEvent): typeof touch => {
		if (event.touches.length !== 2) return null;
		const [a, b] = [event.touches[0], event.touches[1]];
		return {
			x: (a.clientX + b.clientX) / 2,
			y: (a.clientY + b.clientY) / 2,
			distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
		};
	};
	const handleTouch = (): boolean => options.handleTouch?.() ?? true;
	const onTouchStart = (event: TouchEvent): void => {
		if (!handleTouch()) {
			touch = null;
			return;
		}
		touch = interactive(event) ? null : touchGeometry(event);
		if (touch) event.preventDefault();
	};
	const onTouchMove = (event: TouchEvent): void => {
		if (!handleTouch()) {
			touch = null;
			return;
		}
		const next = touchGeometry(event);
		if (!touch || !next) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (touch.distance > 0 && next.distance > 0) {
			zoomBy(next.distance / touch.distance, touch);
		}
		win.scrollBy({ left: touch.x - next.x, top: touch.y - next.y, behavior: "instant" });
		touch = next;
	};
	const onTouchEnd = (): void => { touch = null; };
	const onBlur = (): void => {
		spaceHeld = false;
		touch = null;
		stopPan();
	};
	doc.addEventListener("wheel", onWheel, { passive: false });
	doc.addEventListener("keydown", onKeydown, true);
	doc.addEventListener("keyup", onKeyup, true);
	doc.addEventListener("pointerdown", onPointerDown, true);
	doc.addEventListener("pointermove", onPointerMove, true);
	doc.addEventListener("pointerup", onPointerUp, true);
	doc.addEventListener("pointercancel", onPointerUp, true);
	doc.addEventListener("lostpointercapture", stopPan);
	doc.addEventListener("click", onClick, true);
	doc.addEventListener("auxclick", onAuxClick);
	doc.addEventListener("mousedown", onMouseDown, true);
	doc.addEventListener("touchstart", onTouchStart, { passive: false });
	doc.addEventListener("touchmove", onTouchMove, { passive: false });
	doc.addEventListener("touchend", onTouchEnd);
	doc.addEventListener("touchcancel", onTouchEnd);
	win.addEventListener("blur", onBlur);
	return () => {
		onBlur();
		doc.removeEventListener("wheel", onWheel);
		doc.removeEventListener("keydown", onKeydown, true);
		doc.removeEventListener("keyup", onKeyup, true);
		doc.removeEventListener("pointerdown", onPointerDown, true);
		doc.removeEventListener("pointermove", onPointerMove, true);
		doc.removeEventListener("pointerup", onPointerUp, true);
		doc.removeEventListener("pointercancel", onPointerUp, true);
		doc.removeEventListener("lostpointercapture", stopPan);
		doc.removeEventListener("click", onClick, true);
		doc.removeEventListener("auxclick", onAuxClick);
		doc.removeEventListener("mousedown", onMouseDown, true);
		doc.removeEventListener("touchstart", onTouchStart);
		doc.removeEventListener("touchmove", onTouchMove);
		doc.removeEventListener("touchend", onTouchEnd);
		doc.removeEventListener("touchcancel", onTouchEnd);
		win.removeEventListener("blur", onBlur);
	};
}
