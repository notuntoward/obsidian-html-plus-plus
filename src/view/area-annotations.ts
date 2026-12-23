import type { HighlightColorName } from "commons/color";
import type { DefaultTreeAdapterMap } from "parse5";
import type { BytePatch } from "./byte-patches";
import {
	applySourcePatches,
	elements,
	ensureUniqueAttributes,
	parseLocated,
	sourceNodeFor,
	type SourcePatch,
} from "./source-patches";

type SourceElement = DefaultTreeAdapterMap["element"];

export interface AreaRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface SavedAreaAnnotation {
	id: string;
	anchor: string;
	rect: AreaRect;
	layoutWidth: number;
	color: HighlightColorName;
}

export interface AreaLinkMetadata {
	id: string;
	anchor: string;
	rect: AreaRect;
	layoutWidth: number;
	color?: string;
}

export interface ClientAreaRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

const MARKER_SELECTOR = "template.hpp-area-marker[data-hpp-area-id]";
const ANCHOR_ATTRIBUTE = "data-hpp-area-anchor-id";
const AREA_ID_ATTRIBUTE = "data-hpp-area-id";
const RECT_ATTRIBUTE = "data-hpp-area-rect";
const WIDTH_ATTRIBUTE = "data-hpp-area-width";
const COLOR_ATTRIBUTE = "data-hpp-area-color";
const AREA_COLORS: readonly HighlightColorName[] = ["yellow", "pink", "blue", "green"];

function finitePositive(value: number): boolean {
	return Number.isFinite(value) && value > 0;
}

export function validAreaRect(rect: AreaRect): boolean {
	return [rect.left, rect.top, rect.right, rect.bottom].every(Number.isFinite) &&
		rect.right > rect.left && rect.bottom > rect.top;
}

function canonicalNumber(value: number): string {
	return String(Math.round(value * 100) / 100);
}

function canonicalRect(rect: AreaRect): AreaRect {
	return {
		left: Number(canonicalNumber(rect.left)), top: Number(canonicalNumber(rect.top)),
		right: Number(canonicalNumber(rect.right)), bottom: Number(canonicalNumber(rect.bottom)),
	};
}

function encodeRect(rect: AreaRect): string {
	if (!validAreaRect(rect)) throw new TypeError("Area rectangles must have finite, positive bounds.");
	return [rect.left, rect.top, rect.right, rect.bottom].map(canonicalNumber).join(",");
}

function decodeRect(value: string | null): AreaRect | null {
	if (!value) return null;
	const parts = value.split(",");
	if (parts.length !== 4 || parts.some((part) => !part.trim())) return null;
	const [left, top, right, bottom] = parts.map(Number);
	const rect = { left, top, right, bottom };
	return validAreaRect(rect) ? rect : null;
}

export function captureAreaRect(
	anchor: HTMLElement,
	start: { x: number; y: number },
	end: { x: number; y: number },
): AreaRect {
	const bounds = anchor.getBoundingClientRect();
	const scaleX = anchor.offsetWidth > 0 ? bounds.width / anchor.offsetWidth : 1;
	const scaleY = anchor.offsetHeight > 0 ? bounds.height / anchor.offsetHeight : 1;
	if (!finitePositive(scaleX) || !finitePositive(scaleY)) throw new Error("The area anchor could not be measured.");
	const rect = canonicalRect({
		left: (Math.min(start.x, end.x) - bounds.left) / scaleX,
		top: (Math.min(start.y, end.y) - bounds.top) / scaleY,
		right: (Math.max(start.x, end.x) - bounds.left) / scaleX,
		bottom: (Math.max(start.y, end.y) - bounds.top) / scaleY,
	});
	if (!validAreaRect(rect)) throw new Error("Select a non-empty area inside the snapshot.");
	return rect;
}

export function areaClientRect(
	anchor: HTMLElement,
	area: Pick<SavedAreaAnnotation, "rect" | "layoutWidth">,
	layoutWidth: number,
): ClientAreaRect {
	const bounds = anchor.getBoundingClientRect();
	const scaleX = anchor.offsetWidth > 0 ? bounds.width / anchor.offsetWidth : 1;
	const scaleY = anchor.offsetHeight > 0 ? bounds.height / anchor.offsetHeight : 1;
	const layoutScale = finitePositive(area.layoutWidth) && finitePositive(layoutWidth)
		? layoutWidth / area.layoutWidth : 1;
	const left = bounds.left + area.rect.left * layoutScale * scaleX;
	const top = bounds.top + area.rect.top * layoutScale * scaleY;
	const width = (area.rect.right - area.rect.left) * layoutScale * scaleX;
	const height = (area.rect.bottom - area.rect.top) * layoutScale * scaleY;
	return { left, top, right: left + width, bottom: top + height, width, height };
}

export function areaMetadataMatches(saved: SavedAreaAnnotation, link: AreaLinkMetadata): boolean {
	const close = (left: number, right: number): boolean => Math.abs(left - right) <= 0.01;
	return saved.id === link.id && saved.anchor === link.anchor &&
		close(saved.layoutWidth, link.layoutWidth) &&
		(["left", "top", "right", "bottom"] as const).every((edge) =>
			close(saved.rect[edge], link.rect[edge]));
}

export function readSavedAreas(root: ParentNode): SavedAreaAnnotation[] {
	return Array.from(root.querySelectorAll<HTMLTemplateElement>(MARKER_SELECTOR)).flatMap((marker) => {
		const id = marker.getAttribute(AREA_ID_ATTRIBUTE) ?? "";
		const anchor = marker.getAttribute("data-hpp-area-anchor") ?? "";
		const rect = decodeRect(marker.getAttribute(RECT_ATTRIBUTE));
		const layoutWidth = Number(marker.getAttribute(WIDTH_ATTRIBUTE));
		const color = marker.getAttribute(COLOR_ATTRIBUTE) as HighlightColorName | null;
		if (!id || !anchor || !rect || !finitePositive(layoutWidth) || !color || !AREA_COLORS.includes(color)) return [];
		return [{ id, anchor, rect, layoutWidth, color }];
	});
}

function escapedAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function patchesForAttributes(
	element: SourceElement,
	source: string,
	changes: Array<{ name: string; value: string | null }>,
): SourcePatch[] {
	const patches: SourcePatch[] = [];
	const missing: string[] = [];
	for (const { name, value } of changes) {
		const location = element.sourceCodeLocation?.attrs?.[name];
		if (location) patches.push({ start: location.startOffset, end: location.endOffset,
			replacement: value === null ? "" : `${name}="${escapedAttribute(value)}"` });
		else if (value !== null) missing.push(`${name}="${escapedAttribute(value)}"`);
	}
	if (missing.length) {
		const startTag = element.sourceCodeLocation?.startTag;
		if (!startTag) throw new Error("The area anchor has no editable start tag.");
		const offset = startTag.endOffset - (source[startTag.endOffset - 2] === "/" ? 2 : 1);
		patches.push({ start: offset, end: offset, replacement: ` ${missing.join(" ")}` });
	}
	return patches;
}

function attributePatch(element: SourceElement, source: string, name: string, value: string | null): SourcePatch {
	const patches = patchesForAttributes(element, source, [{ name, value }]);
	if (patches.length !== 1) throw new Error(`The area marker is missing ${name}.`);
	return patches[0];
}

function setClassToken(element: SourceElement, source: string, token: string, enabled: boolean): SourcePatch | null {
	const classes = element.attrs.find((attribute) => attribute.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
	const next = classes.filter((value) => value !== token);
	if (enabled) next.push(token);
	if (next.join(" ") === classes.join(" ")) return null;
	return attributePatch(element, source, "class", next.length ? next.join(" ") : null);
}

function bodyMarkerOffset(body: SourceElement, all: SourceElement[], sourceLength: number): number {
	return body.sourceCodeLocation?.endTag?.startOffset ??
		all.find((element) => element.tagName === "html")?.sourceCodeLocation?.endTag?.startOffset ?? sourceLength;
}

function nextAreaId(all: SourceElement[]): string {
	const ids = all.flatMap((element) => element.attrs
		.filter((attribute) => attribute.name === AREA_ID_ATTRIBUTE)
		.map((attribute) => Number(attribute.value)))
		.filter((id) => Number.isSafeInteger(id) && id >= 0);
	const next = ids.reduce((max, id) => Math.max(max, id), 0) + 1;
	if (!Number.isSafeInteger(next)) throw new Error("No area annotation ID is available.");
	return String(next);
}

export function patchNewArea(
	source: string,
	displayDocument: Document,
	anchorElement: HTMLElement,
	geometry: { rect: AreaRect; layoutWidth: number; color: HighlightColorName },
	onCreated?: (area: SavedAreaAnnotation) => void,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	if (!validAreaRect(geometry.rect) || !finitePositive(geometry.layoutWidth)) {
		throw new TypeError("Area geometry and layout width must be positive and finite.");
	}
	if (!AREA_COLORS.includes(geometry.color)) throw new TypeError("The area color is invalid.");
	if (!displayDocument.body?.contains(anchorElement) || anchorElement.closest("template, single-file-note, [data-hpp-ui]")) {
		throw new Error("Choose a valid element inside the snapshot.");
	}
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const body = all.find((element) => element.tagName === "body");
	if (!body) throw new Error("The snapshot has no body.");
	const mapped = sourceNodeFor(anchorElement, displayDocument.body, body);
	if (!("tagName" in mapped) || mapped.tagName !== anchorElement.localName.toLowerCase()) {
		throw new Error("The selected area anchor no longer matches the snapshot.");
	}
	ensureUniqueAttributes(mapped, duplicates);
	const id = nextAreaId(all);
	const anchor = mapped.attrs.find((attribute) => attribute.name === ANCHOR_ATTRIBUTE)?.value ?? `hpp-area-anchor-${id}`;
	const anchorMatches = all.filter((element) => element.attrs.some((attribute) =>
		attribute.name === ANCHOR_ATTRIBUTE && attribute.value === anchor));
	if (anchorMatches.length > 1 || (anchorMatches.length === 1 && anchorMatches[0] !== mapped)) {
		throw new Error("The area anchor marker is ambiguous in the snapshot.");
	}
	const area: SavedAreaAnnotation = {
		id, anchor, rect: canonicalRect(geometry.rect),
		layoutWidth: Number(canonicalNumber(geometry.layoutWidth)), color: geometry.color,
	};
	const marker = `<template id="hpp-area-${id}" class="hpp-area-marker hpp-area-color-${geometry.color}" ${AREA_ID_ATTRIBUTE}="${id}" data-hpp-area-anchor="${escapedAttribute(anchor)}" ${RECT_ATTRIBUTE}="${encodeRect(area.rect)}" ${WIDTH_ATTRIBUTE}="${canonicalNumber(area.layoutWidth)}" ${COLOR_ATTRIBUTE}="${geometry.color}"></template>`;
	const patches = patchesForAttributes(mapped, source, [
		{ name: ANCHOR_ATTRIBUTE, value: anchor },
		{ name: "class", value: [
			...(mapped.attrs.find((attribute) => attribute.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [])
				.filter((name) => name !== "hpp-area-anchor"),
			"hpp-area-anchor",
		].join(" ") },
	]);
	const insertAt = bodyMarkerOffset(body, all, source.length);
	patches.push({ start: insertAt, end: insertAt, replacement: marker });
	const result = applySourcePatches(source, patches, onPatches);
	onCreated?.(area);
	return result;
}

function areaMarkerElements(all: SourceElement[], id: string): SourceElement[] {
	return all.filter((element) => element.tagName === "template" &&
		element.attrs.some((attribute) => attribute.name === AREA_ID_ATTRIBUTE && attribute.value === id) &&
		element.attrs.some((attribute) => attribute.name === "class" && attribute.value.split(/\s+/).includes("hpp-area-marker")));
}

export function patchAreaColor(
	source: string,
	id: string,
	color: HighlightColorName,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	if (!AREA_COLORS.includes(color)) throw new TypeError("The area color is invalid.");
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const markers = areaMarkerElements(all, id);
	if (markers.length !== 1) throw new Error("The area was not found uniquely in the snapshot.");
	const marker = markers[0];
	ensureUniqueAttributes(marker, duplicates);
	const oldColor = marker.attrs.find((attribute) => attribute.name === COLOR_ATTRIBUTE)?.value;
	if (!oldColor || !AREA_COLORS.includes(oldColor as HighlightColorName)) {
		throw new Error("The saved area color is invalid.");
	}
	const classes = marker.attrs.find((attribute) => attribute.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
	const nextClasses = classes.filter((name) => !/^hpp-area-color-(?:yellow|pink|blue|green)$/.test(name));
	nextClasses.push(`hpp-area-color-${color}`);
	const patches: SourcePatch[] = [
		attributePatch(marker, source, COLOR_ATTRIBUTE, color),
		attributePatch(marker, source, "class", nextClasses.join(" ")),
	];
	return applySourcePatches(source, patches, onPatches);
}

export function patchDeleteArea(
	source: string,
	id: string,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const markers = areaMarkerElements(all, id);
	if (markers.length !== 1) throw new Error("The area was not found uniquely in the snapshot.");
	const marker = markers[0];
	ensureUniqueAttributes(marker, duplicates);
	const anchor = marker.attrs.find((attribute) => attribute.name === "data-hpp-area-anchor")?.value;
	if (!anchor) throw new Error("The area anchor was not found in the snapshot.");
	const anchorElements = all.filter((element) => element.attrs.some((attribute) =>
		attribute.name === ANCHOR_ATTRIBUTE && attribute.value === anchor));
	if (anchorElements.length !== 1) throw new Error("The area anchor was not found uniquely in the snapshot.");
	const markerLocation = marker.sourceCodeLocation;
	if (markerLocation?.startOffset === undefined || markerLocation.endOffset === undefined) {
		throw new Error("The area marker has no editable source range.");
	}
	const patches: SourcePatch[] = [{ start: markerLocation.startOffset, end: markerLocation.endOffset, replacement: "" }];
	const otherAreas = all.filter((element) => element !== marker && element.tagName === "template" &&
		element.attrs.some((attribute) => attribute.name === "class" && attribute.value.split(/\s+/).includes("hpp-area-marker")) &&
		element.attrs.some((attribute) => attribute.name === "data-hpp-area-anchor" && attribute.value === anchor));
	if (!otherAreas.length) {
		const sourceAnchor = anchorElements[0];
		ensureUniqueAttributes(sourceAnchor, duplicates);
		patches.push(attributePatch(sourceAnchor, source, ANCHOR_ATTRIBUTE, null));
		const classPatch = setClassToken(sourceAnchor, source, "hpp-area-anchor", false);
		if (classPatch) patches.push(classPatch);
	}
	return applySourcePatches(source, patches, onPatches);
}

export function resolveAreaMarker(root: ParentNode, link: AreaLinkMetadata): {
	area: SavedAreaAnnotation;
	anchor: HTMLElement;
} | null {
	const areas = readSavedAreas(root).filter((area) => area.id === link.id);
	if (areas.length !== 1 || !areaMetadataMatches(areas[0], link)) return null;
	const markers = Array.from(root.querySelectorAll<HTMLTemplateElement>(MARKER_SELECTOR))
		.filter((marker) => marker.getAttribute(AREA_ID_ATTRIBUTE) === link.id);
	if (markers.length !== 1) return null;
	const anchors = Array.from(root.querySelectorAll<HTMLElement>(`[${ANCHOR_ATTRIBUTE}]`))
		.filter((candidate) => candidate.getAttribute(ANCHOR_ATTRIBUTE) === link.anchor);
	if (anchors.length !== 1) return null;
	return { area: areas[0], anchor: anchors[0] };
}

export function positionAreaOverlay(doc: Document, overlay: HTMLElement, rect: ClientAreaRect): void {
	const root = doc.documentElement;
	const rootBounds = root.getBoundingClientRect();
	const scaleX = root.offsetWidth > 0 ? rootBounds.width / root.offsetWidth : 1;
	const scaleY = root.offsetHeight > 0 ? rootBounds.height / root.offsetHeight : scaleX;
	if (!finitePositive(scaleX) || !finitePositive(scaleY)) return;
	overlay.style.left = `${(rect.left - rootBounds.left) / scaleX}px`;
	overlay.style.top = `${(rect.top - rootBounds.top) / scaleY}px`;
	overlay.style.width = `${rect.width / scaleX}px`;
	overlay.style.height = `${rect.height / scaleY}px`;
}
