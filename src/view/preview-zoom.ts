import { matchLineRects, installOutlineStyles, mergeLineBoxes } from "commons/search";
import { centerScrollRect } from "commons/geometry";
import { elementsXHeightRatio, perceivedFontPx } from "commons/keyboard-peek";
import {
	computePreviewScale,
	PREVIEW_CONTEXT_HIGHLIGHT_STRENGTH,
	PREVIEW_MAX_SCALE,
	PREVIEW_MIN_SCALE,
	markPreviewHighlights,
	createPreviewFocus,
	previewLineOf,
	type PreviewFocus,
	type PreviewLine,
} from "commons/preview-focus";
import { applySnapshotZoomLayout, snapshotLayout, type SnapshotZoomLayout } from "./snapshot-zoom";

const TARGET_CLASS = "commons-preview-target-highlight";
const SPOTLIGHT_ATTRIBUTE = "data-commons-spotlight";
const STYLE_ATTRIBUTE = "data-commons-preview-target-styles";

function clampPreviewZoom(percent: number): number {
	return Math.min(PREVIEW_MAX_SCALE * 100, Math.max(PREVIEW_MIN_SCALE * 100, Math.round(percent)));
}

function installShadowStyles(doc: Document): void {
	const style = doc.createElement("style");
	style.className = "commons-preview-note-shadow-style";
	style.textContent = `
:host { color: black !important; }
.caretBlink { animation: none !important; opacity: 0 !important; }
`;
	doc.querySelectorAll<HTMLTemplateElement>("single-file-note > template[shadowrootmode]").forEach((template) => {
		if (template.content.querySelector(":scope > style.commons-preview-note-shadow-style")) return;
		template.content.prepend(style.cloneNode(true));
	});
}

function installSpotlightStyles(doc: Document): void {
	installOutlineStyles(doc);
	installShadowStyles(doc);
	if (doc.querySelector(`style[${STYLE_ATTRIBUTE}]`)) return;
	const style = doc.createElement("style");
	style.setAttribute(STYLE_ATTRIBUTE, "");
	style.textContent = `
html { overflow: auto !important; touch-action: pan-x pan-y; }
body { overflow: visible !important; touch-action: pan-x pan-y; }
.commons-preview-content-ruler { height: 0; margin: 0; padding: 0; border: 0; }

html[${SPOTLIGHT_ATTRIBUTE}] .single-file-highlight:not(.${TARGET_CLASS}) {
  background-color: color-mix(in srgb, var(--commons-preview-original-highlight) ${PREVIEW_CONTEXT_HIGHLIGHT_STRENGTH * 100}%, transparent) !important;
  border-radius: 2px;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}
`;
	(doc.head ?? doc.documentElement).appendChild(style);
}

function toRect(box: { left: number; top: number; right: number; bottom: number; width: number; height: number }): DOMRect {
	return {
		...box,
		x: box.left,
		y: box.top,
		toJSON: () => ({}),
	};
}

/**
 * Client line boxes for a snapshot target: the merged fragments of its
 * elements when given, otherwise the text lines of `range`, omitting
 * full-width block lines.
 */
export function snapshotTargetLines(doc: Document, range: Range | null, elements?: readonly Element[]): PreviewLine[] {
	if (elements?.length) {
		const boxes = elements.flatMap((element) => Array.from(element.getClientRects(), previewLineOf));
		return mergeLineBoxes(boxes.filter((box) => box.right - box.left > 1 && box.bottom - box.top > 1))
			.sort((a, b) => a.top - b.top || a.left - b.left);
	}
	if (!range) return [];
	return matchLineRects(range, { clipToViewport: false })
		.filter((line) => line.right - line.left > 1 && line.bottom - line.top > 1)
		.map((line) => previewLineOf(line))
		.filter((line) => !(line.bottom - line.top > 0 && line.right - line.left >= (doc.documentElement.clientWidth || 1) - 4));
}

/**
 * Paint a focus outline over line boxes in a snapshot document whose root
 * carries the HTML++ CSS zoom. A zoomed root reports a document-sized rect,
 * so the drawing is anchored to the body at the first line, then nudged once
 * if the host's positioning still places it off the measured line.
 */
export function paintSnapshotFocus(focus: PreviewFocus, doc: Document, boxes: readonly PreviewLine[], percent: number): void {
	if (!boxes.length) return;
	const body = doc.body ?? doc.documentElement;
	const bodyRect = body.getBoundingClientRect();
	const wanted = Math.min(...boxes.map((line) => line.top));
	const reference = { left: bodyRect.left, top: wanted, right: bodyRect.left + 1, bottom: wanted + 1, width: 1, height: 1 };
	focus.paint(boxes, { coordinateScale: percent / 100, target: body, targetRect: toRect(reference) });
	const path = focus.element?.querySelector("path")?.getBoundingClientRect();
	if (path && Math.abs(path.top - wanted) > 0.5) {
		const nudge = wanted - path.top;
		reference.top = wanted + nudge;
		reference.bottom = wanted + nudge + 1;
		focus.paint(boxes, { coordinateScale: percent / 100, target: body, targetRect: toRect(reference) });
	}
}

export interface HtmlPreviewController {
	percent(): number;
	zoom(action: "in" | "out" | "reset"): { percent: number } | null;
	destroy(): void;
}

export interface HtmlPreviewOptions {
	autoReadable: boolean;
	minReadablePx: number;
	/** Note font x-height ratio; perceived-size matching falls back to CSS px when absent. */
	noteXHeightRatio?: number | null;
	highlightElements?: readonly HTMLElement[];
	/** Explicit elements to measure and outline instead of range lines, such as a shadow note panel. */
	targetElements?: readonly HTMLElement[];
}

function textParents(range: Range): HTMLElement[] {
	const doc = range.commonAncestorContainer.ownerDocument;
	if (!doc) return [];
	const nodes: Node[] = [];
	if (range.commonAncestorContainer.nodeType === Node.TEXT_NODE) nodes.push(range.commonAncestorContainer);
	else {
		const walker = doc.createTreeWalker(range.commonAncestorContainer, 4);
		while (walker.nextNode()) {
			if (range.intersectsNode(walker.currentNode)) nodes.push(walker.currentNode);
		}
	}
	const parents: HTMLElement[] = [];
	for (const node of nodes) {
		const parent = node.parentElement;
		if (parent && !parents.includes(parent)) parents.push(parent);
	}
	return parents;
}

/**
 * Rendered font size of the target text, corrected for perceived size: fonts
 * with a small x-height (e.g. LaTeX faces in saved pages) are scaled up so
 * their lowercase glyphs match the note font instead of its nominal size.
 * CSS zoom on the root changes layout but not computed font sizes in this
 * engine, so the applied zoom is part of the measurement rather than assumed
 * to be included.
 */
function renderedFontPx(range: Range, zoomPercent: number, noteRatio: number | null): number | null {
	const win = range.commonAncestorContainer.ownerDocument?.defaultView;
	if (!win) return null;
	const parents = textParents(range);
	const sizes = parents
		.map((element) => Number.parseFloat(win.getComputedStyle(element).fontSize))
		.filter((size) => Number.isFinite(size) && size > 0)
		.sort((a, b) => a - b);
	if (!sizes.length) return null;
	const median = (sizes[Math.floor(sizes.length / 2)] ?? 0) * (zoomPercent / 100);
	return perceivedFontPx(median, elementsXHeightRatio(parents), noteRatio);
}

export function createHtmlPreviewController(
	doc: Document,
	range: Range,
	options: HtmlPreviewOptions,
): HtmlPreviewController {
	const viewportWidth = (): number => doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth;
	const layout: SnapshotZoomLayout = snapshotLayout(doc);
	let percent = 100;
	let basePercent = 100;
	let focus: PreviewFocus | null = null;
	let ruler: HTMLElement | null = null;
	let destroyed = false;
	let frame = 0;

	/** Target lines in layout coordinates (divided by the applied zoom). */
	function targetLines(): PreviewLine[] {
		return snapshotTargetLines(doc, range, options.highlightElements?.length ? options.highlightElements : options.targetElements);
	}
	function applySpotlight(): void {
		const docEl = doc.documentElement;
		const highlights = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight"));
		for (const element of highlights) {
			if (!element.style.getPropertyValue("--commons-preview-original-highlight")) {
				const color = doc.defaultView?.getComputedStyle(element).backgroundColor;
				if (color) element.style.setProperty("--commons-preview-original-highlight", color);
			}
		}
		const spotlight = markPreviewHighlights(highlights, TARGET_CLASS, (element) =>
			options.highlightElements?.includes(element) ?? range.intersectsNode(element));
		docEl.toggleAttribute(SPOTLIGHT_ATTRIBUTE, spotlight);
	}

	/**
	 * Draw the target in the preview document. Compute phase timing matters here:
	 * measuring synchronously paints at the text position, while measuring in an
	 * animation frame lands one body height low (a generated SingleFile caret
	 * changes layout between phases). So paint synchronously, then in the frame
	 * only re-center when the drawing actually moved off the text.
	 */
	/**
	 * Lines of the target, excluding zero-size fragments from the shadow-root
	 * note hosts that wrap the keyword text in this file: those hosts measure
	 * as a full-width, empty block above the text and would skew the outline.
	 */
	function paintFocus(): void {
		const boxes = targetLines();
		if (!boxes.length) return;
		focus ??= createPreviewFocus(doc.documentElement);
		paintSnapshotFocus(focus, doc, boxes, percent);
	}

	/**
	 * Scroll only when the target would leave the visible preview. An empty or
	 * short preview cannot center a target, and a static SingleFile page can
	 * report a viewport-height body, so measure against the iframe itself.
	 */
	function keepTargetInView(force = false): void {
		const boxes = targetLines();
		const first = boxes[0];
		if (!first) return;
		const scroller = doc.scrollingElement ?? doc.documentElement;
		const win = doc.defaultView;
		if (!scroller || !win) return;
		const top = first.top;
		const bottom = boxes[boxes.length - 1]?.bottom ?? first.bottom;
		if (force || top < 8 || bottom > win.innerHeight - 8) {
			const left = Math.min(...boxes.map((box) => box.left));
			const right = Math.max(...boxes.map((box) => box.right));
			try {
				centerScrollRect(scroller, { left, top, right, bottom });
			} catch {
				// The preview may have been dismissed while scrolling.
			}
		}
	}

	function render(recenter: boolean, forceCenter = false): void {
		if (destroyed) return;
		installSpotlightStyles(doc);
		applySpotlight();
		if (frame) doc.defaultView?.cancelAnimationFrame(frame);
		if (recenter) keepTargetInView(forceCenter);
		focus?.paint([]);
		paintFocus();
		if (frame) doc.defaultView?.cancelAnimationFrame(frame);
		frame = 0;
	}

	function apply(next: number, recenter: boolean, forceCenter = false): void {
		percent = clampPreviewZoom(next);
		applySnapshotZoomLayout(doc, percent, layout);
		const win = doc.defaultView;
		const scale = percent / 100;
		const leftover = win ? win.innerWidth - layout.width * scale : 0;
		doc.documentElement.style.transform = percent < 100 && leftover > 0 ? `translateX(${leftover / (2 * scale)}px)` : "";
		render(recenter, forceCenter);
	}

	function autoScale(): void {
		const current = percent;
		const font = renderedFontPx(range, current, options.noteXHeightRatio ?? null);
		if (!font) {
			basePercent = current;
			render(true);
			return;
		}
		const factor = computePreviewScale(
			{ lines: targetLines(), fontPx: font },
			{ minReadablePx: options.minReadablePx, viewportWidth: viewportWidth(),
				minimumFactor: 0, maxGrow: PREVIEW_MAX_SCALE * 100 / current },
		);
		if (Math.abs(factor - 1) <= 0.02) {
			basePercent = current;
			render(true);
			return;
		}
		basePercent = clampPreviewZoom(current * factor);
		apply(basePercent, true, true);
	}

	function measureContentOffset(): void {
		const body = doc.body ?? doc.documentElement;
		ruler = doc.createElement("div");
		ruler.className = "commons-preview-content-ruler";
		body.insertBefore(ruler, body.firstChild);
	}

	measureContentOffset();
	// Establish the width-stable layout before any measurement.
	apply(100, false);
	if (options.autoReadable) autoScale();
	else render(true);

	return {
		percent: () => percent,
		zoom(action) {
			if (destroyed) return null;
			const next = action === "reset"
				? basePercent
				: percent * (action === "in" ? 1.15 : 1 / 1.15);
			apply(next, true, true);
			return { percent };
		},
		destroy() {
			if (destroyed) return;
			destroyed = true;
			if (frame) doc.defaultView?.cancelAnimationFrame(frame);
			focus?.remove();
			focus = null;
			ruler?.remove();
			ruler = null;
			doc.documentElement.removeAttribute(SPOTLIGHT_ATTRIBUTE);
			for (const element of doc.querySelectorAll(`.${TARGET_CLASS}`)) element.classList.remove(TARGET_CLASS);
		},
	};
}
