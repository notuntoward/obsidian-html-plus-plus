import { ErrorCodes, parse, type DefaultTreeAdapterMap } from "parse5";
import { DecodingMode, EntityDecoder, htmlDecodeTree } from "entities/decode";
import type { HighlightColorName } from "commons/color";
import { applyBytePatches, type BytePatch } from "./byte-patches";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];

function parseLocated(source: string): { doc: DefaultTreeAdapterMap["document"]; duplicates: number[] } {
	const duplicates: number[] = [];
	const doc = parse(source, {
		sourceCodeLocationInfo: true,
		onParseError: (error) => {
			if (error.code === ErrorCodes.duplicateAttribute) duplicates.push(error.startOffset);
		},
	});
	return { doc, duplicates };
}

function ensureUniqueAttributes(element: Element, duplicates: number[]): void {
	const tag = element.sourceCodeLocation?.startTag;
	if (!tag || duplicates.some((offset) => offset >= tag.startOffset && offset < tag.endOffset)) {
		throw new Error("The annotation has ambiguous source attributes.");
	}
}

interface SourcePatch {
	start: number;
	end: number;
	replacement: string;
}

function elements(node: Node): Element[] {
	const result: Element[] = [];
	const pending: Node[] = [node];
	while (pending.length) {
		const current = pending.pop();
		if (!current) break;
		if ("tagName" in current) result.push(current);
		if ("childNodes" in current) {
			for (const child of current.childNodes) pending.push(child);
		}
		if ("content" in current) pending.push(current.content);
	}
	return result;
}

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

function applySourcePatches(source: string, patches: SourcePatch[]): string {
	const encoder = new TextEncoder();
	const input = encoder.encode(source);
	const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
	if (decoder.decode(input) !== source) throw new Error("The snapshot contains unsupported text encoding.");
	let cursor = 0;
	let byteOffset = 0;
	const bytePatches: BytePatch[] = patches.sort((a, b) => a.start - b.start).map((patch) => {
		if (patch.start < cursor || patch.end < patch.start || patch.end > source.length ||
			[patch.start, patch.end].some((offset) => {
				const left = source.charCodeAt(offset - 1);
				const right = source.charCodeAt(offset);
				return left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff;
			})) {
			throw new Error("The annotation has an invalid or overlapping source range.");
		}
		byteOffset += encoder.encode(source.slice(cursor, patch.start)).length;
		const expected = encoder.encode(source.slice(patch.start, patch.end));
		const result = { start: byteOffset, expected, replacement: encoder.encode(patch.replacement) };
		byteOffset += expected.length;
		cursor = patch.end;
		return result;
	});
	return decoder.decode(applyBytePatches(input, bytePatches));
}

function sourceNodeFor(displayNode: globalThis.Node, body: HTMLElement, sourceBody: Element): Node {
	const ancestry: Array<{ index: number; name: string }> = [];
	let current: globalThis.Node | null = displayNode;
	while (current && current !== body) {
		const parent: globalThis.Node | null = current.parentNode;
		if (!parent) throw new Error("The selection is outside the snapshot body.");
		ancestry.push({ index: Array.from<globalThis.Node>(parent.childNodes).indexOf(current), name: current.nodeName });
		current = parent;
	}
	if (current !== body) throw new Error("The selection is outside the snapshot body.");
	let target: Node = sourceBody;
	for (const { index, name } of ancestry.reverse()) {
		if (!("childNodes" in target) || !target.childNodes[index]) {
			throw new Error("The selection no longer matches the snapshot.");
		}
		target = target.childNodes[index];
		if (target.nodeName.toLowerCase() !== name.toLowerCase()) {
			throw new Error("The selection no longer matches the snapshot.");
		}
	}
	return target;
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
		if (text.parentElement?.closest("script, style, single-file-note, .single-file-highlight")) {
			throw new Error("This selection includes content that cannot be highlighted safely.");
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
	if (!all.some((element) => element.tagName === "style" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("single-file-highlights-stylesheet")))) {
		const location = head?.sourceCodeLocation?.endTag;
		if (!location) throw new Error("The snapshot has no explicit head for highlight styles.");
		patches.push({
			start: location.startOffset,
			end: location.startOffset,
			replacement: '<style class="single-file-highlights-stylesheet">.single-file-highlight{color:#000!important}.single-file-highlight-yellow{background-color:#ffff7c!important}.single-file-highlight-pink{background-color:#ffbbb6!important}.single-file-highlight-blue{background-color:#95d0ff!important}.single-file-highlight-green{background-color:#93ef8d!important}span.single-file-highlight{display:inline!important}</style>',
		});
	}
	return applySourcePatches(source, patches);
}

export function patchHighlight(
	source: string,
	id: string,
	color: HighlightColorName | null,
): string {
	const { doc, duplicates } = parseLocated(source);
	const matches = elements(doc).filter((element) => {
		const attrs = new Map(element.attrs.map((attr) => [attr.name, attr.value]));
		return attrs.get("data-singlefile-highlight-id") === id &&
			attrs.get("class")?.split(/\s+/).includes("single-file-highlight");
	});
	if (!matches.length) throw new Error("The highlight was not found in the snapshot.");

	const patches: SourcePatch[] = [];
	for (const element of matches) {
		ensureUniqueAttributes(element, duplicates);
		const classes = element.attrs.find((attr) => attr.name === "class")?.value.split(/\s+/).filter(Boolean) ?? [];
		const kept = classes.filter((name) =>
			name !== "single-file-highlight" &&
			!["yellow", "pink", "blue", "green"].some((item) => name === `single-file-highlight-${item}`),
		);
		if (color) kept.push("single-file-highlight", `single-file-highlight-${color}`);
		patches.push(replaceAttribute(element, "class", kept.length ? kept.join(" ") : null));
		if (!color) patches.push(replaceAttribute(element, "data-singlefile-highlight-id", null));
	}
	return applySourcePatches(source, patches);
}

function findNote(all: Element[], id: string): Element {
	const matches = all.filter((element) => element.tagName === "single-file-note" &&
		element.attrs.some((attr) => attr.name === "data-note-id" && attr.value === id));
	if (matches.length !== 1) throw new Error("The note was not found uniquely in the snapshot.");
	return matches[0];
}

export function patchNoteText(source: string, id: string, value: string): string {
	const { doc } = parseLocated(source);
	const note = findNote(elements(doc), id);
	const textareas = elements(note).filter((element) => element.tagName === "textarea");
	if (textareas.length !== 1) throw new Error("The note text was not found uniquely in the snapshot.");
	const location = textareas[0].sourceCodeLocation;
	if (!location?.startTag || !location.endTag) throw new Error("The note has no editable source range.");
	const escaped = (value.startsWith("\n") || value.startsWith("\r") ? "\n" : "") +
		value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\r/g, "&#13;");
	return applySourcePatches(source, [{
		start: location.startTag.endOffset,
		end: location.endTag.startOffset,
		replacement: escaped,
	}]);
}

export function patchNotePosition(source: string, id: string, x: number, y: number, ownerDocument: Document): string {
	if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("The note position is invalid.");
	const { doc, duplicates } = parseLocated(source);
	const note = findNote(elements(doc), id);
	ensureUniqueAttributes(note, duplicates);
	const panel = elements(note).find((element) => element.tagName === "div" &&
		element.attrs.some((attr) => attr.name === "class" && attr.value.split(/\s+/).includes("note")));
	const panelStyle = panel?.attrs.find((attr) => attr.name === "style")?.value;
	if (!panel || !panelStyle) throw new Error("The note position cannot be mapped safely.");
	ensureUniqueAttributes(panel, duplicates);
	const style = ownerDocument.createElement("div").style;
	style.cssText = panelStyle;
	if (!style.left.endsWith("px") || !style.top.endsWith("px")) {
		throw new Error("The note position cannot be mapped safely.");
	}
	const oldX = Number(note.attrs.find((attr) => attr.name === "data-note-offset-x")?.value ?? 0);
	const oldY = Number(note.attrs.find((attr) => attr.name === "data-note-offset-y")?.value ?? 0);
	if (!Number.isFinite(oldX) || !Number.isFinite(oldY)) throw new Error("The note position is invalid.");
	style.left = `${parseFloat(style.left) + x - oldX}px`;
	style.top = `${parseFloat(style.top) + y - oldY}px`;
	return applySourcePatches(source, [
		setAttribute(note, "data-note-offset-x", String(x), source),
		setAttribute(note, "data-note-offset-y", String(y), source),
		replaceAttribute(panel, "style", style.cssText),
	]);
}

export function patchNewNote(source: string): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const root = all.find((element) => element.tagName === "html");
	const body = all.find((element) => element.tagName === "body");
	const end = body?.sourceCodeLocation?.endTag;
	if (!root || !end) throw new Error("The snapshot has no explicit root and body.");
	ensureUniqueAttributes(root, duplicates);
	const ids = all.flatMap((element) => element.attrs.flatMap((attr) => {
		if (element.tagName === "single-file-note" && attr.name === "data-note-id") return [Number(attr.value)];
		if (attr.name === "data-single-file-note-refs") return attr.value.split(/[\s,]+/).filter(Boolean).map(Number);
		return [];
	})).filter((id) => Number.isSafeInteger(id) && id >= 0);
	const id = ids.reduce((max, value) => Math.max(max, value), 0) + 1;
	if (!Number.isSafeInteger(id)) throw new Error("No note ID is available.");
	const refs = root.attrs.find((attr) => attr.name === "data-single-file-note-refs")?.value
		.split(/[\s,]+/).filter(Boolean) ?? [];
	if (refs.includes(String(id))) throw new Error("The new note ID is already referenced.");
	refs.push(String(id));
	const note = `<single-file-note data-note-id="${id}" data-note-offset-x="8" data-note-offset-y="64"><template shadowrootmode="open"><style>:host{position:absolute;top:0;left:0;z-index:2147483646}.note{background:#ffff7c;color:#000;padding:.5em;box-shadow:0 2px 6px #0006}.note header{display:flex;justify-content:space-between;background:#f5f545;min-height:20px}.note header img{width:16px;height:16px;cursor:pointer}.note textarea{background:transparent;color:inherit;width:12em;max-width:calc(100vw - 96px);min-height:5em}.note-resize{height:12px;cursor:nwse-resize}</style><div class="note note-yellow" data-color="note-yellow" style="position: absolute; left: 8px; top: 64px;"><header><img class="note-anchor" alt="Anchor" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1v12M4 5h8M3 9a5 5 0 0 0 10 0' fill='none' stroke='black'/%3E%3C/svg%3E"><img class="note-remove" alt="Remove" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3 3l10 10M13 3L3 13' stroke='black'/%3E%3C/svg%3E"></header><blockquote cite="https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~=&quot;${id}&quot;])"><textarea dir="auto"></textarea></blockquote><div class="note-resize"></div></div></template></single-file-note>`;
	return applySourcePatches(source, [
		setAttribute(root, "data-single-file-note-refs", refs.join(" "), source),
		{ start: end.startOffset, end: end.startOffset, replacement: note },
	]);
}

export function patchDeleteNote(source: string, id: string): string {
	const { doc, duplicates } = parseLocated(source);
	const all = elements(doc);
	const note = findNote(all, id);
	const location = note.sourceCodeLocation;
	if (!location?.startTag || !location.endTag) throw new Error("The note has no removable source range.");
	const patches: SourcePatch[] = [{ start: location.startOffset, end: location.endOffset, replacement: "" }];
	for (const element of all) {
		if (element === note) continue;
		const ref = element.attrs.find((attr) => attr.name === "data-single-file-note-refs");
		if (!ref) continue;
		const ids = ref.value.split(/[\s,]+/).filter(Boolean);
		if (!ids.includes(id)) continue;
		if (element.sourceCodeLocation && element.sourceCodeLocation.startOffset >= location.startOffset &&
			element.sourceCodeLocation.endOffset <= location.endOffset) continue;
		ensureUniqueAttributes(element, duplicates);
		const remaining = ids.filter((value) => value !== id);
		patches.push(replaceAttribute(element, ref.name, remaining.length ? remaining.join(" ") : null));
	}
	return applySourcePatches(source, patches);
}
