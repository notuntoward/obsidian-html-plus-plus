import { MAX_SNAPSHOT_ZOOM, MIN_SNAPSHOT_ZOOM } from "./snapshot-gestures";

export interface SnapshotZoomLayout {
	viewport: number;
	width: number;
}

export function snapshotLayout(doc: Document): SnapshotZoomLayout {
	const win = doc.defaultView;
	return {
		viewport: win?.innerWidth ?? doc.documentElement.clientWidth,
		width: doc.documentElement.clientWidth,
	};
}

/**
 * Applies the snapshot's CSS zoom with a fixed layout width, expanding that
 * width only when the viewport itself grows. Keeping the width stable stops
 * zoomed text from reflowing; the preview uses a private layout record so its
 * zoom never leaks into the readable view.
 */
export function applySnapshotZoomLayout(doc: Document, percent: number, layout: SnapshotZoomLayout): void {
	const root = doc.documentElement;
	let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-zoom-styles]");
	if (!style) {
		style = doc.createElement("style");
		style.dataset.hppZoomStyles = "true";
		style.dataset.hppUi = "true";
		doc.head?.append(style);
	}
	const viewport = doc.defaultView?.innerWidth ?? layout.viewport;
	layout.width += viewport - layout.viewport;
	layout.viewport = viewport;
	style.textContent = `html[data-hpp-zoom] { zoom: ${percent}% !important; width: ${layout.width}px !important; }`;
	root.dataset.hppZoom = String(percent);
}

export function clampSnapshotZoom(percent: number): number {
	return Math.min(MAX_SNAPSHOT_ZOOM, Math.max(MIN_SNAPSHOT_ZOOM, Math.round(percent)));
}
