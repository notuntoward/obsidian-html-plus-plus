import { ErrorCodes, parse, type DefaultTreeAdapterMap } from "parse5";
import { applyBytePatches, type BytePatch } from "./byte-patches";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];

export interface SourcePatch {
	start: number;
	end: number;
	replacement: string;
}

export function parseLocated(source: string): {
	doc: DefaultTreeAdapterMap["document"];
	duplicates: number[];
} {
	const duplicates: number[] = [];
	const doc = parse(source, {
		sourceCodeLocationInfo: true,
		onParseError: (error) => {
			if (error.code === ErrorCodes.duplicateAttribute) duplicates.push(error.startOffset);
		},
	});
	return { doc, duplicates };
}

export function hasUniqueAttributes(element: Element, duplicates: number[]): boolean {
	const tag = element.sourceCodeLocation?.startTag;
	return !!tag && !duplicates.some((offset) => offset >= tag.startOffset && offset < tag.endOffset);
}

export function ensureUniqueAttributes(element: Element, duplicates: number[]): void {
	if (!hasUniqueAttributes(element, duplicates)) {
		throw new Error("The annotation has ambiguous source attributes.");
	}
}

export function elements(node: Node): Element[] {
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

export function applySourcePatches(
	source: string,
	patches: SourcePatch[],
	onPatches?: (patches: BytePatch[]) => void,
): string {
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
		const replacement = encoder.encode(patch.replacement);
		if (decoder.decode(replacement) !== patch.replacement) {
			throw new Error("The annotation text cannot be preserved as UTF-8.");
		}
		const result = { start: byteOffset, expected, replacement };
		byteOffset += expected.length;
		cursor = patch.end;
		return result;
	});
	onPatches?.(bytePatches);
	return decoder.decode(applyBytePatches(input, bytePatches));
}

function sourceChildrenForDisplay(sourceParent: Node, displayChildNames: string[]): Node[][] | null {
	if (!("childNodes" in sourceParent)) return null;
	const sourceChildren = sourceParent.childNodes;
	const shadowTemplates = sourceChildren.filter((child) =>
		"tagName" in child && child.tagName === "template" &&
		child.attrs.some((attr) => attr.name === "shadowrootmode" &&
			(attr.value === "open" || attr.value === "closed")),
	);
	if (!shadowTemplates.length) return sourceChildren.map((child) => [child]);
	const normalizedChildren: Node[][] = [];
	for (const child of sourceChildren) {
		if (shadowTemplates.includes(child)) continue;
		const previous = normalizedChildren.at(-1);
		if (child.nodeName === "#text" && previous?.[0]?.nodeName === "#text") previous.push(child);
		else normalizedChildren.push([child]);
	}
	const matchesDisplay = normalizedChildren.length === displayChildNames.length &&
		normalizedChildren.every(([child], index) =>
			child.nodeName.toLowerCase() === displayChildNames[index].toLowerCase(),
		);
	return matchesDisplay
		? normalizedChildren
		: sourceChildren.map((child) => [child]);
}

export function sourceNodeFor(
	displayNode: globalThis.Node,
	body: HTMLElement,
	sourceBody: Element,
): Node {
	const ancestry: Array<{ index: number; name: string; childNames: string[] }> = [];
	let current: globalThis.Node | null = displayNode;
	while (current && current !== body) {
		const parent: globalThis.Node | null = current.parentNode;
		if (!parent) throw new Error("The selection is outside the snapshot body.");
		ancestry.push({
			index: Array.from<globalThis.Node>(parent.childNodes).indexOf(current),
			name: current.nodeName,
			childNames: Array.from(parent.childNodes).map((child) => child.nodeName),
		});
		current = parent;
	}
	if (current !== body) throw new Error("The selection is outside the snapshot body.");
	let target: Node = sourceBody;
	for (const { index, name, childNames } of ancestry.reverse()) {
		const children = sourceChildrenForDisplay(target, childNames);
		const child = children?.[index];
		if (!child) {
			throw new Error("The selection no longer matches the snapshot.");
		}
		if (child.length !== 1) {
			throw new Error("This selection cannot be safely mapped across a declarative shadow root.");
		}
		target = child[0];
		if (target.nodeName.toLowerCase() !== name.toLowerCase()) {
			throw new Error("The selection no longer matches the snapshot.");
		}
	}
	return target;
}
