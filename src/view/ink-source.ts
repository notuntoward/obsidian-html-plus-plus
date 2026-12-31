import type { DefaultTreeAdapterMap } from "parse5";
import {
	INK_PENS,
	decodeInkLines,
	encodeInkLines,
	inkHexToRgb,
	inkRgbToHex,
	inkStrokePathData,
	type InkColorName,
	type InkPoint,
	type InkStroke,
} from "commons/ink";
import { applySourcePatches, elements, parseLocated, sourceNodeFor, type SourcePatch } from "./source-patches";
import { inkBlendMode } from "./ink-blend";

type SourceElement = DefaultTreeAdapterMap["element"];

export const HTML_INK_ID_ATTRIBUTE = "data-hpp-ink-id";
const COLOR_ATTRIBUTE = "data-hpp-ink-color";
const WIDTH_ATTRIBUTE = "data-hpp-ink-width";
const POINTS_ATTRIBUTE = "data-hpp-ink-points";
const LAYOUT_WIDTH_ATTRIBUTE = "data-hpp-ink-layout-width";
const BLEND_MODE_ATTRIBUTE = "data-hpp-ink-blend-mode";
const ANCHOR_SELECTOR = "p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, pre, figure, figcaption, dt, dd, section, article, div";
const HTML_INK_CSS = [
	"position:absolute", "display:block", "width:1px", "height:1px",
	"overflow:visible", "pointer-events:none", "transform-origin:0 0",
].join(";");

export interface HtmlInkPlacement {
	anchor: HTMLElement;
	anchorId: string;
	layoutWidth: number;
}

export interface HtmlInkDocument {
	strokes: InkStroke[];
	anchors: Map<string, HtmlInkPlacement>;
}

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function finitePositive(value: number): boolean {
	return Number.isFinite(value) && value > 0;
}

/** Document-space origin for an absolutely positioned ink SVG inserted last inside the anchor. */
export function htmlInkAnchorOrigin(anchor: HTMLElement): { x: number; y: number; width: number } {
	const doc = anchor.ownerDocument;
	const win = doc.defaultView;
	const rect = anchor.getBoundingClientRect();
	const style = win?.getComputedStyle(anchor);
	const paddingLeft = Number.parseFloat(style?.paddingLeft ?? "0") || 0;
	const paddingBottom = Number.parseFloat(style?.paddingBottom ?? "0") || 0;
	const borderBottom = Number.parseFloat(style?.borderBottomWidth ?? "0") || 0;
	const paddingRight = Number.parseFloat(style?.paddingRight ?? "0") || 0;
	const width = Math.max(1, anchor.clientWidth - paddingLeft - paddingRight || rect.width);
	const scrollX = win?.scrollX ?? 0;
	const scrollY = win?.scrollY ?? 0;
	return {
		x: rect.left + anchor.clientLeft + paddingLeft + scrollX,
		y: rect.bottom - borderBottom - paddingBottom + scrollY,
		width,
	};
}

export function htmlInkAnchorForPoint(doc: Document, clientX: number, clientY: number): HTMLElement {
	const target = typeof doc.elementFromPoint === "function"
		? doc.elementFromPoint(clientX, clientY)
		: doc.body;
	const candidate = target?.closest<HTMLElement>(ANCHOR_SELECTOR) ?? null;
	const body = doc.body;
	if (!candidate || candidate === doc.documentElement || candidate.localName === "svg") return body;
	if (!body?.contains(candidate) || candidate.closest("[data-hpp-ui], template")) return body;
	const display = doc.defaultView?.getComputedStyle(candidate).display;
	if (display === "flex" || display === "inline-flex" || display === "grid" || display === "inline-grid") return body;
	return candidate;
}

export function htmlInkColorName(color: readonly [number, number, number]): InkColorName | undefined {
	for (const pen of INK_PENS) {
		if (pen.rgb.every((value, index) => Math.abs(value - color[index]) < 0.02)) return pen.name;
	}
	return undefined;
}

function relativeLines(stroke: InkStroke, origin: { x: number; y: number }, scale: number): InkPoint[][] {
	return stroke.lines.map((line) => line.map((point) => ({
		x: (point.x - origin.x) / scale,
		y: (point.y - origin.y) / scale,
		...(point.pressure !== undefined ? { pressure: point.pressure } : {}),
	})));
}

export function markdownSafeInkSvg(
	stroke: InkStroke,
	anchor: HTMLElement,
	displayDocument: Document,
): { markup: string; anchor: HTMLElement; relative: InkPoint[][] } {
	const origin = htmlInkAnchorOrigin(anchor);
	const relative = relativeLines(stroke, origin, 1);
	const path = inkStrokePathData({ lines: relative, width: stroke.width });
	const color = inkRgbToHex(stroke.color);
	const points = encodeInkLines(relative);
	const safeId = stroke.id.replace(/[^a-zA-Z0-9._-]/g, "-");
	const opacity = stroke.opacity === undefined ? "" : ` fill-opacity="${stroke.opacity}"`;
	const blendMode = inkBlendMode(stroke);
	const blend = blendMode ? ` ${BLEND_MODE_ATTRIBUTE}="${blendMode}"` : "";
	const pathStyle = blendMode ? ` style="mix-blend-mode:${blendMode}"` : "";
	const markup = `<svg xmlns="http://www.w3.org/2000/svg" class="hpp-ink" overflow="visible" aria-hidden="true" ${HTML_INK_ID_ATTRIBUTE}="${escapeAttribute(safeId)}" ${COLOR_ATTRIBUTE}="${color}" ${WIDTH_ATTRIBUTE}="${stroke.width}" ${LAYOUT_WIDTH_ATTRIBUTE}="${origin.width}" ${POINTS_ATTRIBUTE}="${escapeAttribute(points)}"${blend} style="${HTML_INK_CSS}"><path d="${path}" fill="${color}"${opacity}${pathStyle}/></svg>`;
	// Ensure the anchor is still inside this document before returning a patch source.
	if (!displayDocument.body?.contains(anchor)) throw new Error("The ink anchor is not inside the snapshot.");
	return { markup, anchor, relative };
}

function inkSvgElements(all: SourceElement[]): SourceElement[] {
	return all.filter((element) => element.attrs.some((attribute) => attribute.name === HTML_INK_ID_ATTRIBUTE));
}

export function ensureAnchorId(doc: Document, anchor: HTMLElement): string {
	if (anchor.dataset.hppInkAnchor) return anchor.dataset.hppInkAnchor;
	const used = new Set<string>();
	for (const element of Array.from(doc.querySelectorAll<HTMLElement>("[data-hpp-ink-anchor]"))) {
		const value = element.dataset.hppInkAnchor;
		if (value) used.add(value);
	}
	let index = used.size + 1;
	let id = `hpp-ink-anchor-${index}`;
	while (used.has(id)) id = `hpp-ink-anchor-${++index}`;
	anchor.dataset.hppInkAnchor = id;
	return id;
}

function anchorAttributePatch(source: string, anchor: SourceElement, anchorId: string): SourcePatch {
	const location = anchor.sourceCodeLocation;
	const startTag = location?.startTag;
	if (!location || !startTag) throw new Error("The ink anchor has no source location.");
	const existing = location.attrs?.["data-hpp-ink-anchor"];
	const replacement = `data-hpp-ink-anchor="${escapeAttribute(anchorId)}"`;
	if (existing) return { start: existing.startOffset, end: existing.endOffset, replacement };
	const selfClosing = source.slice(startTag.startOffset, startTag.endOffset).trimEnd().endsWith("/>");
	const insertAt = startTag.endOffset - (selfClosing ? 2 : 1);
	return { start: insertAt, end: insertAt, replacement: ` ${replacement}` };
}

/** Replaces all inline ink SVGs in the snapshot source with the current document strokes. */
export function patchHtmlInk(
	source: string,
	displayDocument: Document,
	records: readonly { stroke: InkStroke; anchor: HTMLElement }[],
	onPatches?: (patches: import("./byte-patches").BytePatch[]) => void,
): string {
	const { doc } = parseLocated(source);
	const all = elements(doc);
	const body = all.find((element) => element.tagName === "body");
	if (!body) throw new Error("The snapshot has no body.");
	const patches: SourcePatch[] = [];
	for (const element of inkSvgElements(all)) {
		const location = element.sourceCodeLocation;
		if (!location) continue;
		patches.push({ start: location.startOffset, end: location.endOffset, replacement: "" });
	}
	const byAnchor = new Map<SourceElement, { anchorId: string; fragments: string[] }>();
	for (const record of records) {
		if (!displayDocument.body?.contains(record.anchor)) {
			throw new Error("The ink anchor is not inside the snapshot.");
		}
		const mapped = sourceNodeFor(record.anchor, displayDocument.body, body);
		if (!("tagName" in mapped)) throw new Error("The ink anchor no longer matches the snapshot.");
		const sourceAnchor = mapped;
		if (sourceAnchor.tagName === "html" || sourceAnchor.tagName === "body") {
			// Body/html anchors work too, but nested block anchors are preferred for reflow.
		}
		const anchorId = ensureAnchorId(displayDocument, record.anchor);
		const fragment = markdownSafeInkSvg(record.stroke, record.anchor, displayDocument).markup;
		const entry = byAnchor.get(sourceAnchor);
		if (entry) {
			if (entry.anchorId !== anchorId) throw new Error("An ink anchor changed identity during the save.");
			entry.fragments.push(fragment);
		} else {
			byAnchor.set(sourceAnchor, { anchorId, fragments: [fragment] });
		}
	}
	for (const [anchor, { anchorId, fragments }] of byAnchor) {
		if (!anchor.sourceCodeLocation) throw new Error("The ink anchor has no source location.");
		patches.push(anchorAttributePatch(source, anchor, anchorId));
		const endTag = anchor.sourceCodeLocation.endTag;
		const insertAt = endTag?.startOffset ?? anchor.sourceCodeLocation.endOffset;
		patches.push({ start: insertAt, end: insertAt, replacement: fragments.join("") });
	}
	return applySourcePatches(source, patches, onPatches);
}

/** Reads saved ink SVGs from the snapshot frame and converts them into current document coordinates. */
export function readHtmlInkDocument(doc: Document, win: Window): HtmlInkDocument {
	const strokes: InkStroke[] = [];
	const anchors = new Map<string, HtmlInkPlacement>();
	for (const svg of Array.from(doc.querySelectorAll<SVGSVGElement>("svg[data-hpp-ink-id]"))) {
		const id = svg.dataset.hppInkId;
		const rawPoints = svg.dataset.hppInkPoints;
		const anchor = svg.parentElement;
		if (!id || !rawPoints || !anchor) continue;
		const color = svg.dataset.hppInkColor ? inkHexToRgb(svg.dataset.hppInkColor) ?? [0, 0, 0] : [0, 0, 0];
		const anchorId = anchor.dataset.hppInkAnchor || ensureAnchorId(doc, anchor);
		const storedWidth = Number(svg.dataset.hppInkWidth);
		const layoutWidth = Number(svg.dataset.hppInkLayoutWidth);
		const origin = htmlInkAnchorOrigin(anchor);
		const scale = finitePositive(layoutWidth) ? origin.width / layoutWidth : 1;
		const lines = decodeInkLines(rawPoints).map((line) => line.map((point) => ({
			...point,
			x: origin.x + point.x * scale,
			y: origin.y + point.y * scale,
		})));
		if (!lines.length) continue;
		const colorName = htmlInkColorName(color as [number, number, number]);
		const width = (finitePositive(storedWidth) ? storedWidth : 1) * scale;
		svg.style.transform = Math.abs(scale - 1) > 0.001 ? `scale(${scale})` : "";
		const storedBlendMode = svg.getAttribute(BLEND_MODE_ATTRIBUTE);
		if (storedBlendMode !== null && storedBlendMode !== "multiply") {
			throw new Error("HTML++ found an invalid saved ink blend mode.");
		}
		const storedOpacity = svg.querySelector("path")?.getAttribute("fill-opacity");
		const opacity = storedOpacity == null ? undefined : Number(storedOpacity);
		if (opacity !== undefined && (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)) {
			throw new Error("HTML++ found an invalid saved ink opacity.");
		}
		const stroke: InkStroke = {
			id, lines, color: color as [number, number, number], width, page: 1,
			...(colorName ? { colorName } : {}), saved: true,
			...(opacity !== undefined ? { opacity } : {}),
			...(storedBlendMode === "multiply" ? { blendMode: "multiply" as const } : {}),
		};
		strokes.push(stroke);
		anchors.set(id, { anchor, anchorId, layoutWidth: finitePositive(layoutWidth) ? layoutWidth : origin.width });
	}
	void win;
	return { strokes, anchors };
}

/** Keeps saved SVGs scaled with their anchor when the snapshot width changes. */
export function applyHtmlInkScale(anchor: HTMLElement, layoutWidth: number, svg?: HTMLElement | SVGElement): void {
	const origin = htmlInkAnchorOrigin(anchor);
	const scale = finitePositive(layoutWidth) ? origin.width / layoutWidth : 1;
	const targets: Array<HTMLElement | SVGElement> = svg ? [svg] : Array.from(anchor.querySelectorAll<HTMLElement | SVGElement>("svg[data-hpp-ink-id]"));
	for (const target of targets) {
		target.style.transform = Math.abs(scale - 1) > 0.001 ? `scale(${scale})` : "";
	}
}
