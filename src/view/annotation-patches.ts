import type { DefaultTreeAdapterMap } from "parse5";
import { DecodingMode, EntityDecoder, htmlDecodeTree } from "entities/decode";
import { init as initSingleFileNotes, insertHighlightsStylesheet } from "single-file-core/core/notes.js";
import type { HighlightColorName } from "commons/color";
import type { BytePatch } from "./byte-patches";
import { initializeNativeNoteAttachment, nativeNoteCite, nativeNoteInitialPosition, splitNativeNoteRefs } from "./native-notes";
import { NOTE_ANCHOR_SELECTOR } from "./element-target";
import {
	applySourcePatches,
	elements,
	ensureUniqueAttributes,
	hasUniqueAttributes,
	parseLocated,
	sourceNodeFor,
	type SourcePatch,
} from "./source-patches";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];

function escapeAttribute(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function replaceAttribute(element: Element, name: string, value: string | null): SourcePatch {
	const location = element.sourceCodeLocation?.attrs?.[name];
	if (!location) throw new Error(`Missing source location for ${name}`);
	return {
		start: location.startOffset,
		end: location.endOffset,
		replacement: value === null ? "" : `${name}="${escapeAttribute(value)}"`,
	};
}

function setAttribute(element: Element, name: string, value: string, source: string): SourcePatch {
	if (element.sourceCodeLocation?.attrs?.[name]) return replaceAttribute(element, name, value);
	const location = element.sourceCodeLocation?.startTag;
	if (!location) throw new Error(`Missing source location for ${name}`);
	const offset = location.endOffset - (source[location.endOffset - 2] === "/" ? 2 : 1);
	return { start: offset, end: offset, replacement: ` ${name}="${escapeAttribute(value)}"` };
}

function findBoundary(range: Range, node: Text, side: "start" | "end"): number {
	let low = 0;
	let high = node.length;
	while (low < high) {
		const middle = side === "start" ? Math.floor((low + high) / 2) : Math.ceil((low + high) / 2);
		const comparison = range.comparePoint(node, middle);
		if (side === "start") {
			if (comparison < 0) low = middle + 1;
			else high = middle;
		} else if (comparison > 0) high = middle - 1;
		else low = middle;
	}
	return low;
}

function sourceTextOffsets(raw: string, text: string, start: number, end: number): [number, number] {
	let decoded = "";
	let rawOffset = 0;
	let startOffset: number | undefined;
	let endOffset: number | undefined;
	let entity = "";
	const decoder = new EntityDecoder(htmlDecodeTree, (codepoint) => {
		entity += String.fromCodePoint(codepoint);
	});
	while (rawOffset < raw.length) {
		if (decoded.length === start) startOffset = rawOffset;
		if (decoded.length === end) endOffset = rawOffset;
		let part: string;
		let length: number;
		if (raw[rawOffset] === "&") {
			entity = "";
			decoder.startEntity(DecodingMode.Legacy);
			length = decoder.write(raw, rawOffset + 1);
			if (length < 0) length = decoder.end();
			if (length) part = entity;
			else {
				part = "&";
				length = 1;
			}
		} else if (raw[rawOffset] === "\r") {
			part = "\n";
			length = raw[rawOffset + 1] === "\n" ? 2 : 1;
		} else {
			const codepoint = raw.codePointAt(rawOffset);
			if (codepoint === undefined) throw new Error("The selected text could not be decoded.");
			part = String.fromCodePoint(codepoint);
			length = part.length;
		}
		decoded += part;
		rawOffset += length;
	}
	if (decoded.length === start) startOffset = rawOffset;
	if (decoded.length === end) endOffset = rawOffset;
	if (decoded !== text || startOffset === undefined || endOffset === undefined) {
		throw new Error("The selected text cannot be mapped safely to the snapshot.");
	}
	return [startOffset, endOffset];
}

export function patchNewHighlight(
	source: string,
	range: Range,
	color: HighlightColorName,
	onCreated?: (id: string) => void,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc } = parseLocated(source);
	const all = elements(doc);
	const body = all.find((element) => element.tagName === "body");
	const head = all.find((element) => element.tagName === "head");
	const displayBody = range.startContainer.ownerDocument?.body;
	if (!body || !displayBody || range.collapsed) throw new Error("Select text in the snapshot.");
	const ids = all.flatMap((element) => element.attrs
		.filter((attr) => attr.name === "data-singlefile-highlight-id")
		.map((attr) => Number(attr.value)))
		.filter((id) => Number.isSafeInteger(id) && id >= 0);
	const id = ids.reduce((max, value) => Math.max(max, value), 0) + 1;
	if (!Number.isSafeInteger(id)) throw new Error("No highlight ID is available.");
	const patches: SourcePatch[] = [];
	const walker = displayBody.ownerDocument.createTreeWalker(displayBody, 4);
	let node: globalThis.Node | null;
	let selected = "";
	while ((node = walker.nextNode())) {
		const text = node as Text;
		if (!range.intersectsNode(text)) continue;
		const start = findBoundary(range, text, "start");
		const end = findBoundary(range, text, "end");
		if (end <= start) continue;
		const parent = text.parentElement;
		if (!parent || parent.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
			parent.closest("script, style, title, textarea, xmp, iframe, noembed, noframes, plaintext, noscript, select, option, single-file-note, .single-file-highlight")) {
			throw new Error("This selection cannot be highlighted safely in the snapshot.");
		}
		const sourceNode = sourceNodeFor(text, displayBody, body);
		if (sourceNode.nodeName !== "#text" || !("value" in sourceNode)) {
			throw new Error("The selection no longer matches the snapshot.");
		}
		const location = sourceNode.sourceCodeLocation;
		if (!location || sourceNode.value !== text.data) throw new Error("The selection no longer matches the snapshot.");
		const [sourceStart, sourceEnd] = sourceTextOffsets(
			source.slice(location.startOffset, location.endOffset), text.data, start, end,
		);
		selected += text.data.slice(start, end);
		patches.push({
			start: location.startOffset + sourceStart,
			end: location.startOffset + sourceStart,
			replacement: `<span class="single-file-highlight single-file-highlight-${color}" data-singlefile-highlight-id="${id}">`,
		});
		patches.push({ start: location.startOffset + sourceEnd, end: location.startOffset + sourceEnd, replacement: "</span>" });
	}
	if (!patches.length || selected !== range.toString()) {
		throw new Error("The selection could not be mapped safely to the snapshot.");
	}
	let stylePatch: SourcePatch | undefined;
	if (!all.some((element) => element.tagName === "style" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("single-file-highlights-stylesheet")))) {
		const offset = head?.sourceCodeLocation?.endTag?.startOffset ?? body.sourceCodeLocation?.startTag?.startOffset;
		if (offset === undefined) throw new Error("The snapshot has no safe location for highlight styles.");
		const styleDocument = displayBody.ownerDocument.implementation.createHTMLDocument();
		insertHighlightsStylesheet(styleDocument);
		const stylesheet = styleDocument.querySelector("style.single-file-highlights-stylesheet");
		if (!stylesheet) throw new Error("SingleFile could not create the highlight stylesheet.");
		stylePatch = { start: offset, end: offset, replacement: stylesheet.outerHTML };
		patches.push(stylePatch);
	}
	const result = applySourcePatches(source, patches, onPatches);
	if (stylePatch) {
		const offset = stylePatch.start + patches
			.filter((patch) => patch !== stylePatch && patch.start < stylePatch.start)
			.reduce((delta, patch) => delta + patch.replacement.length - (patch.end - patch.start), 0);
		const style = elements(parseLocated(result).doc).find((element) =>
			element.tagName === "style" && element.sourceCodeLocation?.startOffset === offset,
		);
		if (!style || !style.parentNode || !("tagName" in style.parentNode) ||
			!["head", "body"].includes(style.parentNode.tagName) ||
			style.sourceCodeLocation?.endOffset !== offset + stylePatch.replacement.length) {
			throw new Error("The highlight stylesheet cannot be inserted safely.");
		}
	}
	onCreated?.(String(id));
	return result;
}

function nativeHighlightElements(all: Element[], id: string): Element[] {
	return all.filter((element) => {
		const attrs = new Map(element.attrs.map((attr) => [attr.name, attr.value]));
		return attrs.get("data-singlefile-highlight-id") === id &&
			attrs.get("class")?.split(/\s+/).includes("single-file-highlight");
	});
}

function highlightSourcePatches(
	all: Element[],
	duplicates: number[],
	id: string,
	color: HighlightColorName | null,
): SourcePatch[] {
	const matches = nativeHighlightElements(all, id);
	if (!matches.length) throw new Error("The highlight was not found in the snapshot.");

	const patches: SourcePatch[] = [];
	for (const element of matches) {
		ensureUniqueAttributes(element, duplicates);
		const classes = element.attrs.find((attr) => attr.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
		const colors = classes.filter((name) =>
			["yellow", "pink", "blue", "green"].some((item) => name === `single-file-highlight-${item}`),
		);
		if (color && colors.length === 1 && colors[0] === `single-file-highlight-${color}`) continue;
		const kept = classes.filter((name) =>
			name !== "single-file-highlight" &&
			!["yellow", "pink", "blue", "green"].some((item) => name === `single-file-highlight-${item}`),
		);
		if (color) kept.push("single-file-highlight", `single-file-highlight-${color}`);
		patches.push(replaceAttribute(element, "class", kept.length ? kept.join(" ") : null));
		if (!color) patches.push(replaceAttribute(element, "data-singlefile-highlight-id", null));
	}
	if (!color) {
		for (const note of all.filter((element) => element.tagName === "single-file-note" &&
			element.attrs.some((attr) => attr.name === "data-hpp-highlight-id" && attr.value === id))) {
			ensureUniqueAttributes(note, duplicates);
			patches.push(replaceAttribute(note, "data-hpp-highlight-id", null));
		}
	}
	return patches;
}

function noteColorSourcePatches(
	all: Element[],
	duplicates: number[],
	source: string,
	id: string,
	color: HighlightColorName,
): SourcePatch[] {
	const note = findNote(all, id);
	ensureUniqueAttributes(note, duplicates);
	const panels = elements(note).filter((element) => element.tagName === "div" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("note")));
	if (panels.length !== 1) throw new Error("The note panel was not found uniquely in the snapshot.");
	ensureUniqueAttributes(panels[0], duplicates);
	const classes = panels[0].attrs.find((attr) => attr.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
	const isColor = (name: string): boolean => /^note-(pink|yellow|blue|green)$/.test(name);
	const index = classes.findIndex(isColor);
	const next = classes.filter((name) => !isColor(name));
	next.splice(index >= 0 ? index : next.indexOf("note") + 1, 0, `note-${color}`);
	const patches: SourcePatch[] = [];
	updateAttribute(panels[0], "class", next.join(" "), source, patches);
	if (panels[0].attrs.some((attr) => attr.name === "data-color")) {
		updateAttribute(panels[0], "data-color", `note-${color}`, source, patches);
	}
	return patches;
}

export function patchHighlight(
	source: string,
	id: string,
	color: HighlightColorName | null,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	return applySourcePatches(source, highlightSourcePatches(elements(doc), duplicates, id, color), onPatches);
}

function findNote(all: Element[], id: string): Element {
	const matches = all.filter((element) => element.tagName === "single-file-note" &&
		element.attrs.some((attr) => attr.name === "data-note-id" && attr.value === id));
	if (matches.length !== 1) throw new Error("The note was not found uniquely in the snapshot.");
	return matches[0];
}

function elementPath(element: Element, source: string, duplicates: number[]): Array<{ index: number; tag: string }> | null {
	const path: Array<{ index: number; tag: string }> = [];
	let node: Element = element;
	while (node.parentNode) {
		const parent: DefaultTreeAdapterMap["parentNode"] = node.parentNode;
		const tag = node.sourceCodeLocation?.startTag;
		if (!tag || !hasUniqueAttributes(node, duplicates)) return null;
		const index = parent.childNodes.indexOf(node);
		if (index < 0) return null;
		path.push({ index, tag: source.slice(tag.startOffset, tag.endOffset) });
		if (parent.nodeName === "#document") return path.reverse();
		if (!("tagName" in parent)) return null;
		node = parent;
	}
	return null;
}

function creationRetrySignature(source: string): string | null {
	const { doc, duplicates } = parseLocated(source);
	const root = doc.childNodes.find((node): node is Element => "tagName" in node && node.tagName === "html");
	const start = root?.sourceCodeLocation?.startTag?.startOffset;
	if (!root || start === undefined || !elementPath(root, source, duplicates)) return null;
	const pieces: string[] = [];
	let cursor = 0;
	for (const node of doc.childNodes) {
		if (node === root) break;
		if (node.nodeName !== "#comment") continue;
		const location = node.sourceCodeLocation;
		if (!location || location.startOffset < cursor || location.endOffset > start) return null;
		pieces.push(source.slice(cursor, location.startOffset));
		cursor = location.endOffset;
	}
	pieces.push(source.slice(cursor, start));
	return JSON.stringify({ pieces, document: source.slice(start) });
}

export function canRetryCreation(original: string, current: string): boolean {
	const signature = creationRetrySignature(original);
	return signature !== null && signature === creationRetrySignature(current);
}

function highlightRetrySignature(source: string, id: string): string | null {
	const { doc, duplicates } = parseLocated(source);
	const matches = nativeHighlightElements(elements(doc), id);
	if (!matches.length) return null;
	const fragments: Array<{ path: Array<{ index: number; tag: string }>; source: string }> = [];
	for (const element of matches) {
		const location = element.sourceCodeLocation;
		const path = elementPath(element, source, duplicates);
		if (!path || !location?.startTag || !location.endTag) return null;
		fragments.push({ path, source: source.slice(location.startOffset, location.endOffset) });
	}
	return JSON.stringify(fragments);
}

export function canRetryHighlight(original: string, current: string, id: string): boolean {
	const signature = highlightRetrySignature(original, id);
	return signature !== null && signature === highlightRetrySignature(current, id);
}

function noteRetrySignature(source: string, id: string): string | null {
	if (!/^\d+$/.test(id)) return null;
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const notes = all.filter((element) => element.tagName === "single-file-note" &&
		element.attrs.some((attr) => attr.name === "data-note-id" && attr.value === id));
	if (notes.length !== 1 || !hasUniqueAttributes(notes[0], duplicates)) return null;
	const note = notes[0];
	const blockquotes = elements(note).filter((element) => element.tagName === "blockquote");
	if (blockquotes.length !== 1 || !hasUniqueAttributes(blockquotes[0], duplicates) ||
		!blockquotes[0].attrs.some((attr) => attr.name === "cite" && attr.value === nativeNoteCite(id))) return null;
	const location = note.sourceCodeLocation;
	const path = elementPath(note, source, duplicates);
	if (!location?.startTag || !location.endTag || !path) return null;
	const anchors: Array<{ path: Array<{ index: number; tag: string }>; source: string }> = [];
	for (const element of all) {
		const refs = splitNativeNoteRefs(element.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "");
		if (!refs.includes(id)) continue;
		if (refs.filter((ref) => ref === id).length !== 1 || !hasUniqueAttributes(element, duplicates)) return null;
		const anchorPath = elementPath(element, source, duplicates);
		const anchorLocation = element.sourceCodeLocation;
		if (!anchorPath || !anchorLocation?.startTag) return null;
		anchors.push({
			path: anchorPath,
			source: source.slice(anchorLocation.startOffset,
				element.tagName === "html" ? anchorLocation.startTag.endOffset : anchorLocation.endOffset),
		});
	}
	if (anchors.length !== 1) return null;
	return JSON.stringify({ path, note: source.slice(location.startOffset, location.endOffset), anchors });
}

export function canRetryNoteText(original: string, current: string, id: string): boolean {
	const signature = noteRetrySignature(original, id);
	return signature !== null && signature === noteRetrySignature(current, id);
}

export function patchNoteText(
	source: string,
	id: string,
	value: string,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	if (value.includes("\0") || value.includes("\r")) {
		throw new Error("The note text cannot be preserved in an HTML textarea.");
	}
	const { doc, duplicates } = parseLocated(source);
	const note = findNote(elements(doc), id);
	ensureUniqueAttributes(note, duplicates);
	const textareas = elements(note).filter((element) => element.tagName === "textarea");
	if (textareas.length !== 1) throw new Error("The note text was not found uniquely in the snapshot.");
	ensureUniqueAttributes(textareas[0], duplicates);
	const location = textareas[0].sourceCodeLocation;
	if (!location?.startTag || !location.endTag) throw new Error("The note has no editable source range.");
	const current = textareas[0].childNodes.map((node) => "value" in node ? node.value : "").join("")
		.replace(/\r\n?/g, "\n");
	if (current === value) return source;
	const escaped = (value.startsWith("\n") ? "\n" : "") +
		value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
	return applySourcePatches(source, [{
		start: location.startTag.endOffset,
		end: location.endTag.startOffset,
		replacement: escaped,
	}], onPatches);
}

export function patchNoteColor(
	source: string,
	id: string,
	color: HighlightColorName,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	return applySourcePatches(source, noteColorSourcePatches(elements(doc), duplicates, source, id, color), onPatches);
}

export function patchHighlightAndNoteColor(
	source: string,
	highlightId: string,
	noteId: string,
	color: HighlightColorName,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const patches = [
		...highlightSourcePatches(all, duplicates, highlightId, color),
		...noteColorSourcePatches(all, duplicates, source, noteId, color),
	];
	return applySourcePatches(source, patches, onPatches);
}

function isTransientNoteElement(element: Element): boolean {
	return element.tagName === "single-file-note" ||
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("single-file-mask"));
}

function isTransientDisplayElement(element: globalThis.Element): boolean {
	return element.localName === "single-file-note" || element.classList.contains("single-file-mask");
}

function displayElementPath(element: globalThis.Element, root: globalThis.Element): Array<{ index: number; tag: string }> | null {
	const path: Array<{ index: number; tag: string }> = [];
	let current = element;
	while (current !== root) {
		const parent = current.parentElement;
		if (!parent) return null;
		const siblings = Array.from(parent.children).filter((child) => !isTransientDisplayElement(child));
		const index = siblings.indexOf(current);
		if (index < 0) return null;
		path.push({ index, tag: current.localName });
		current = parent;
	}
	return path.reverse();
}

function sourceElementForPath(
	root: Element,
	path: Array<{ index: number; tag: string }>,
): Element | null {
	let current = root;
	for (const segment of path) {
		const children = current.childNodes.filter((node): node is Element => "tagName" in node && !isTransientNoteElement(node));
		const child = children[segment.index];
		if (!child || child.tagName !== segment.tag) return null;
		current = child;
	}
	return current;
}

function updateAttribute(
	element: Element,
	name: string,
	value: string | null,
	source: string,
	patches: SourcePatch[],
): void {
	const current = element.attrs.find((attr) => attr.name === name)?.value ?? null;
	if (current === value) return;
	patches.push(element.sourceCodeLocation?.attrs?.[name]
		? replaceAttribute(element, name, value)
		: value === null
			? (() => { throw new Error(`Missing source location for ${name}`); })()
			: setAttribute(element, name, value, source));
}

interface NativeNoteStateUpdate {
	id: string;
	displayHost: HTMLElement;
	displayDocument: Document;
}

interface NativeNoteStatePatchPlan {
	id: string;
	patches: SourcePatch[];
	sourceNoteElements: Element[];
	sourceRoot: Element;
	sourceAnchor: Element;
	sourceAnchors: Element[];
}

function planNativeNoteStatePatches(
	source: string,
	{ id, displayHost, displayDocument }: NativeNoteStateUpdate,
	located: ReturnType<typeof parseLocated>,
): NativeNoteStatePatchPlan {
	const { doc, duplicates } = located;
	if (!/^\d+$/.test(id) || displayHost.dataset.noteId !== id) {
		throw new Error("The note cannot be mapped safely.");
	}
	const all = elements(doc);
	const note = findNote(all, id);
	ensureUniqueAttributes(note, duplicates);
	const sourceNoteElements = elements(note);
	const sourcePanel = sourceNoteElements.find((element) => element.tagName === "div" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("note")));
	const sourceTextarea = sourceNoteElements.find((element) => element.tagName === "textarea");
	const displayPanel = displayHost.shadowRoot?.querySelector<HTMLElement>(".note");
	const displayTextarea = displayHost.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
	if (!sourcePanel || !sourceTextarea || !displayPanel || !displayTextarea) {
		throw new Error("The note state cannot be mapped safely.");
	}
	ensureUniqueAttributes(sourcePanel, duplicates);
	ensureUniqueAttributes(sourceTextarea, duplicates);
	const sourceStyle = sourcePanel.attrs.find((attr) => attr.name === "style")?.value;
	const displayStyle = displayPanel.getAttribute("style");
	const style = displayDocument.createElement("div").style;
	if (sourceStyle === undefined || displayStyle === null) {
		throw new Error("The note position cannot be mapped safely.");
	}
	style.cssText = displayStyle;
	if (!style.left.endsWith("px") || !style.top.endsWith("px")) {
		throw new Error("The note position cannot be mapped safely.");
	}
	const noteX = displayHost.getAttribute("data-note-offset-x");
	const noteY = displayHost.getAttribute("data-note-offset-y");
	for (const offset of [noteX, noteY]) {
		if (offset !== null && !Number.isFinite(Number(offset))) throw new Error("The note position is invalid.");
	}
	const sourceRoot = all.find((element) => element.tagName === "html");
	if (!sourceRoot) throw new Error("The snapshot has no document root.");

	const displayedAnchors = Array.from(displayDocument.querySelectorAll<HTMLElement>("[data-single-file-note-refs]"))
		.filter((element) => splitNativeNoteRefs(element.getAttribute("data-single-file-note-refs") ?? "").includes(id));
	if (displayedAnchors.length > 1) throw new Error("The note anchor is ambiguous.");
	const displayAnchor = displayedAnchors[0] ?? displayDocument.documentElement;
	const path = displayElementPath(displayAnchor, displayDocument.documentElement);
	if (!path) throw new Error("The note anchor cannot be mapped safely.");
	const sourceAnchor = sourceElementForPath(sourceRoot, path);
	if (!sourceAnchor) throw new Error("The note anchor cannot be mapped safely.");

	const patches: SourcePatch[] = [];
	const currentClasses = displayPanel.className.split(/\s+/).filter(Boolean);
	const savedClasses = sourcePanel.attrs.find((attr) => attr.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
	const transientClasses = new Set(["note-selected", "note-moving", "note-hidden"]);
	const stateClasses = new Set(["note-anchored", "note-collapsed"]);
	const classes = [
		...savedClasses.filter((name) => !transientClasses.has(name) && !stateClasses.has(name)),
		...currentClasses.filter((name) => stateClasses.has(name)),
	];
	updateAttribute(sourcePanel, "class", classes.join(" "), source, patches);
	updateAttribute(sourcePanel, "style", displayStyle, source, patches);
	updateAttribute(note, "data-note-offset-x", noteX, source, patches);
	updateAttribute(note, "data-note-offset-y", noteY, source, patches);
	updateAttribute(note, "data-hpp-highlight-id", displayHost.getAttribute("data-hpp-highlight-id"), source, patches);

	if (displayTextarea.value.includes("\0") || displayTextarea.value.includes("\r")) {
		throw new Error("The note text cannot be preserved in an HTML textarea.");
	}
	const textareaLocation = sourceTextarea.sourceCodeLocation;
	if (!textareaLocation?.startTag || !textareaLocation.endTag) {
		throw new Error("The note text has no editable source range.");
	}
	const oldText = sourceTextarea.childNodes.map((node) => "value" in node ? node.value : "").join("")
		.replace(/\r\n?/g, "\n");
	if (oldText !== displayTextarea.value) {
		const text = displayTextarea.value;
		patches.push({
			start: textareaLocation.startTag.endOffset,
			end: textareaLocation.endTag.startOffset,
			replacement: (text.startsWith("\n") ? "\n" : "") + text.replace(/&/g, "&amp;").replace(/</g, "&lt;"),
		});
	}

	const sourceAnchors = all.filter((element) =>
		splitNativeNoteRefs(element.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "").includes(id));
	if (sourceAnchors.length > 1) throw new Error("The note anchor is ambiguous in the snapshot.");
	for (const element of sourceAnchors) {
		ensureUniqueAttributes(element, duplicates);
	}
	if (sourceAnchor !== sourceRoot && sourceNoteElements.includes(sourceAnchor)) {
		throw new Error("A note cannot be anchored to another note.");
	}

	return { id, patches, sourceNoteElements, sourceRoot, sourceAnchor, sourceAnchors };
}

/** Converts multiple SingleFile note-controller updates into one reversible patch set. */
export function patchNativeNoteStates(
	source: string,
	updates: readonly NativeNoteStateUpdate[],
	onPatches?: (patches: BytePatch[]) => void,
): string {
	if (!updates.length) return source;
	const located = parseLocated(source);
	const plans = updates.map((update) => planNativeNoteStatePatches(source, update, located));
	const patches = plans.flatMap((plan) => plan.patches);
	const { duplicates } = located;
	const anchorRefs = new Map<Element, string[]>();
	const refsFor = (element: Element): string[] => {
		let refs = anchorRefs.get(element);
		if (!refs) {
			refs = splitNativeNoteRefs(
				element.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "",
			);
			anchorRefs.set(element, refs);
		}
		return refs;
	};

	for (const plan of plans) {
		for (const element of plan.sourceAnchors) {
			if (element === plan.sourceAnchor) continue;
			const refs = refsFor(element);
			const index = refs.indexOf(plan.id);
			if (index >= 0) refs.splice(index, 1);
		}
		if (plan.sourceAnchor === plan.sourceRoot) {
			const refs = refsFor(plan.sourceRoot);
			if (!refs.includes(plan.id)) refs.push(plan.id);
			continue;
		}
		ensureUniqueAttributes(plan.sourceAnchor, duplicates);
		const refs = refsFor(plan.sourceAnchor);
		if (!refs.includes(plan.id)) refs.push(plan.id);
	}

	for (const [element, refs] of anchorRefs) {
		updateAttribute(element, "data-single-file-note-refs", refs.length ? refs.join(" ") : null, source, patches);
	}
	return applySourcePatches(source, patches, onPatches);
}

/** Converts SingleFile's live note-controller state into minimal reversible source patches. */
export function patchNativeNoteState(
	source: string,
	id: string,
	displayHost: HTMLElement,
	displayDocument: Document,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	return patchNativeNoteStates(source, [{ id, displayHost, displayDocument }], onPatches);
}

/** Build a new note with SingleFile's own note markup and stylesheet, serialized as a declarative shadow root. */
function createSingleFileNoteMarkup(
	displayDocument: Document, id: number, x: number, y: number, color: string, highlightId?: string,
	anchor?: HTMLElement,
	inkIds?: readonly string[],
): string {
	const win = displayDocument.defaultView;
	if (!win) throw new Error("The note can only be created for a displayed snapshot.");
	const scratch = displayDocument.implementation.createHTMLDocument("");
	// The scratch document is never rendered: it borrows the view's window and reports no notes at any point.
	Object.defineProperty(scratch, "defaultView", { value: win });
	Object.defineProperty(scratch, "elementsFromPoint", { value: () => [] });
	const previous = scratch.createElement("single-file-note");
	previous.dataset.noteId = String(id - 1);
	scratch.body.append(previous);
	const host = initSingleFileNotes(scratch).addNote({ color: `note-${color}` });
	previous.remove();
	const shadow = host.shadowRoot;
	const panel = shadow?.querySelector<HTMLElement>(".note");
	if (!shadow || !panel || host.dataset.noteId !== String(id)) throw new Error("SingleFile could not create the note.");
	initializeNativeNoteAttachment(host, anchor, { x, y }, highlightId);
	if (inkIds?.length) {
		if (inkIds.some((id) => !/^[A-Za-z0-9_-]+$/.test(id))) throw new Error("The ink note IDs are invalid.");
		host.dataset.hppInkIds = [...new Set(inkIds)].sort().join(" ");
	}
	const template = scratch.createElement("template");
	template.setAttribute("shadowrootmode", "open");
	shadow.childNodes.forEach((node) => template.content.append(node.cloneNode(true)));
	host.append(template);
	return host.outerHTML;
}

function validatedNoteAnchor(
	anchor: HTMLElement,
	displayDocument: Document,
	sourceBody: Element,
): Element {
	const displayBody = displayDocument.body;
	if (!displayBody?.contains(anchor) ||
		!anchor.matches(NOTE_ANCHOR_SELECTOR) ||
		anchor.closest("single-file-note, template, [data-hpp-ui], [data-hpp-note-placement]")) {
		throw new Error("The selected note anchor is no longer valid.");
	}
	const mapped = sourceNodeFor(anchor, displayBody, sourceBody);
	if (!("tagName" in mapped)) throw new Error("The selected note anchor no longer matches the snapshot.");
	return mapped;
}

export function patchMoveNoteAnchor(
	source: string,
	displayDocument: Document,
	id: string,
	anchorElement: HTMLElement,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const note = findNote(all, id);
	const body = all.find((element) => element.tagName === "body");
	if (!body) throw new Error("The snapshot has no body.");
	const anchor = validatedNoteAnchor(anchorElement, displayDocument, body);
	ensureUniqueAttributes(note, duplicates);
	ensureUniqueAttributes(anchor, duplicates);
	const referenced = all.filter((element) => splitNativeNoteRefs(
		element.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "",
	).includes(id));
	const patches: SourcePatch[] = [];
	for (const element of new Set([...referenced, anchor])) {
		ensureUniqueAttributes(element, duplicates);
		const refs = splitNativeNoteRefs(element.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "")
			.filter((ref) => ref !== id);
		if (element === anchor) refs.push(id);
		updateAttribute(element, "data-single-file-note-refs", refs.length ? refs.join(" ") : null, source, patches);
	}
	const noteElements = elements(note);
	const panel = noteElements.find((element) => element.tagName === "div" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("note")));
	const color = panel?.attrs.find((attr) => attr.name === "class")?.value.split(/\s+/)
		.find((name) => /^note-(pink|yellow|blue|green)$/.test(name))?.slice("note-".length);
	const textarea = noteElements.find((element) => element.tagName === "textarea");
	const location = note.sourceCodeLocation;
	if (!color || !textarea || !location?.endTag) throw new Error("The note attachment cannot be mapped safely.");
	const text = textarea.childNodes.map((node) => "value" in node ? node.value : "").join("").replace(/\r\n?/g, "\n");
	const position = nativeNoteInitialPosition(anchorElement);
	const inkIds = note.attrs.find((attr) => attr.name === "data-hpp-ink-ids")?.value.split(/\s+/).filter(Boolean);
	const fresh = createSingleFileNoteMarkup(displayDocument, Number(id), position.x, position.y, color, undefined,
		anchorElement, inkIds);
	patches.push({
		start: location.startOffset, end: location.endOffset,
		replacement: patchNoteText(fresh, id, text),
	});
	return applySourcePatches(source, patches, onPatches);
}

export function patchNewNote(
	source: string,
	displayDocument: Document,
	highlightId?: string,
	onPatches?: (patches: BytePatch[]) => void,
	position: { x: number; y: number } = { x: 8, y: 64 },
	anchorElement?: HTMLElement,
	onCreated?: (id: string) => void,
	color: HighlightColorName = "yellow",
	inkIds?: readonly string[],
): string {
	const x = Math.round(position.x);
	const y = Math.round(position.y);
	if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) throw new Error("The note position is invalid.");
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const root = all.find((element) => element.tagName === "html");
	const body = all.find((element) => element.tagName === "body");
	const bodyLocation = body?.sourceCodeLocation;
	if (!root || !body || !bodyLocation?.startTag) throw new Error("The snapshot has no explicit root and body.");
	const end = bodyLocation.endTag?.startOffset ?? source.length;
	const anchor = anchorElement
		? validatedNoteAnchor(anchorElement, displayDocument, body)
		: highlightId === undefined ? root : nativeHighlightElements(all, highlightId)
		.filter((element) => {
			let current: Node | null = element;
			while (current && current !== body) {
				if ("tagName" in current && ["single-file-note", "template"].includes(current.tagName)) return false;
				current = "parentNode" in current ? current.parentNode : null;
			}
			return current === body;
		})
		.sort((a, b) => (a.sourceCodeLocation?.startOffset ?? 0) - (b.sourceCodeLocation?.startOffset ?? 0))[0];
	if (!anchor) throw new Error("The selected highlight was not found in the snapshot.");
	ensureUniqueAttributes(anchor, duplicates);
	const ids = all.flatMap((element) => element.attrs.flatMap((attr) => {
		if (element.tagName === "single-file-note" && attr.name === "data-note-id") return [Number(attr.value)];
		if (attr.name === "data-single-file-note-refs") return splitNativeNoteRefs(attr.value).map(Number);
		return [];
	})).filter((id) => Number.isSafeInteger(id) && id >= 0);
	const id = ids.reduce((max, value) => Math.max(max, value), 0) + 1;
	if (!Number.isSafeInteger(id)) throw new Error("No note ID is available.");
	onCreated?.(String(id));
	const refs = splitNativeNoteRefs(anchor.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value ?? "");
	if (refs.includes(String(id))) throw new Error("The new note ID is already referenced.");
	refs.push(String(id));
	const note = createSingleFileNoteMarkup(displayDocument, id, x, y, color, highlightId, anchorElement, inkIds);
	const refPatch = setAttribute(anchor, "data-single-file-note-refs", refs.join(" "), source);
	const result = applySourcePatches(source, [
		refPatch,
		{ start: end, end, replacement: note },
	], onPatches);
	const insertedOffset = end + refPatch.replacement.length - (refPatch.end - refPatch.start);
	const resultElements = elements(parseLocated(result).doc);
	const inserted = resultElements.find((element) => element.tagName === "single-file-note" &&
		element.sourceCodeLocation?.startOffset === insertedOffset);
	const resultBody = resultElements.find((element) => element.tagName === "body");
	const following = resultBody && inserted
		? resultBody.childNodes.slice(resultBody.childNodes.indexOf(inserted) + 1)
		: [];
	if (!inserted || !resultBody || inserted.parentNode !== resultBody ||
		following.some((node) => (node.sourceCodeLocation?.startOffset ?? 0) < insertedOffset) ||
		inserted.sourceCodeLocation?.endOffset !== insertedOffset + note.length) {
		throw new Error("The note cannot be inserted safely in this snapshot.");
	}
	return result;
}

export function patchDeleteNote(
	source: string,
	id: string,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const note = findNote(all, id);
	ensureUniqueAttributes(note, duplicates);
	const location = note.sourceCodeLocation;
	if (!location?.startTag || !location.endTag) throw new Error("The note has no removable source range.");
	const patches: SourcePatch[] = [{ start: location.startOffset, end: location.endOffset, replacement: "" }];
	for (const element of all) {
		if (element === note) continue;
		const ref = element.attrs.find((attr) => attr.name === "data-single-file-note-refs");
		if (!ref) continue;
		const ids = splitNativeNoteRefs(ref.value);
		if (!ids.includes(id)) continue;
		if (element.sourceCodeLocation && element.sourceCodeLocation.startOffset >= location.startOffset &&
			element.sourceCodeLocation.endOffset <= location.endOffset) continue;
		ensureUniqueAttributes(element, duplicates);
		const remaining = ids.filter((value) => value !== id);
		patches.push(replaceAttribute(element, ref.name, remaining.length ? remaining.join(" ") : null));
	}
	return applySourcePatches(source, patches, onPatches);
}

export function patchDeleteAnnotations(
	source: string,
	highlightIds: readonly string[],
	noteIds: readonly string[],
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const notes = new Set(noteIds);
	const patches: SourcePatch[] = [];
	const removedNotes = [...notes].map((id) => {
		const note = findNote(all, id);
		ensureUniqueAttributes(note, duplicates);
		const location = note.sourceCodeLocation;
		if (!location?.startTag || !location.endTag) throw new Error("The note has no removable source range.");
		return { start: location.startOffset, end: location.endOffset, replacement: "" };
	});
	patches.push(...removedNotes);
	for (const id of new Set(highlightIds)) {
		patches.push(...highlightSourcePatches(all, duplicates, id, null).filter((patch) =>
			!removedNotes.some((note) => patch.start >= note.start && patch.end <= note.end)));
	}
	for (const element of all) {
		const location = element.sourceCodeLocation;
		if (location && removedNotes.some((note) => location.startOffset >= note.start && location.endOffset <= note.end)) continue;
		const ref = element.attrs.find((attr) => attr.name === "data-single-file-note-refs");
		if (!ref) continue;
		const ids = splitNativeNoteRefs(ref.value);
		if (!ids.some((id) => notes.has(id))) continue;
		ensureUniqueAttributes(element, duplicates);
		const remaining = ids.filter((id) => !notes.has(id));
		patches.push(replaceAttribute(element, ref.name, remaining.length ? remaining.join(" ") : null));
	}
	return applySourcePatches(source, patches, onPatches);
}
