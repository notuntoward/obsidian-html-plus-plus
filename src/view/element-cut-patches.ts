import type { DefaultTreeAdapterMap } from "parse5";
import { splitNativeNoteRefs } from "./native-notes";
import type { BytePatch } from "./byte-patches";
import {
	applySourcePatches,
	elements,
	ensureUniqueAttributes,
	parseLocated,
	sourceNodeFor,
	type SourcePatch,
} from "./source-patches";
import { cleanupNodesRemovedByKeep } from "./element-target";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];

const LAYOUT_SLOT_ATTRIBUTE = "data-hpp-cleanup-layout-slot";
const LAYOUT_SLOT_STYLE_ATTRIBUTE = "data-hpp-cleanup-layout-slots";
const LAYOUT_SLOT_STYLE = `[${LAYOUT_SLOT_ATTRIBUTE}]{visibility:hidden!important;pointer-events:none!important}`;

export interface RemovedElementSummary {
	tagName: string;
	id: string;
	className: string;
}

export interface ElementCleanupPlan {
	after: string;
	patches: BytePatch[];
	removedElements: RemovedElementSummary[];
	affectedAnnotations: string[];
}

function sourceNodeForElement(target: HTMLElement, body: Element, duplicates: number[]): Element {
	const displayBody = target.ownerDocument.body;
	if (!displayBody?.contains(target) || target.namespaceURI !== "http://www.w3.org/1999/xhtml") {
		throw new Error("Choose a visible element inside the snapshot body.");
	}
	const node = sourceNodeFor(target, displayBody, body);
	if (!("tagName" in node) || node.tagName !== target.localName.toLowerCase()) {
		throw new Error("The selected element does not map uniquely to the saved HTML.");
	}
	ensureUniqueAttributes(node, duplicates);
	return node;
}

function preservesGridSlot(target: HTMLElement, selected: Set<HTMLElement>): boolean {
	const parent = target.parentElement;
	const win = target.ownerDocument.defaultView;
	if (!parent || !target.nextElementSibling) return false;
	const parentDisplay = win?.getComputedStyle(parent).display || parent.style.display;
	if (parentDisplay !== "grid" && parentDisplay !== "inline-grid") return false;
	const targetStyle = win?.getComputedStyle(target) ?? target.style;
	if ((targetStyle.gridColumnStart && targetStyle.gridColumnStart !== "auto") ||
		(targetStyle.gridRowStart && targetStyle.gridRowStart !== "auto")) return false;
	let sibling: globalThis.Element | null = target.nextElementSibling;
	while (sibling) {
		if (!selected.has(sibling as HTMLElement)) {
			const siblingStyle = win?.getComputedStyle(sibling) ?? (sibling as HTMLElement).style;
			if ((!siblingStyle.gridColumnStart || siblingStyle.gridColumnStart === "auto") &&
				(!siblingStyle.gridRowStart || siblingStyle.gridRowStart === "auto")) return true;
		}
		sibling = sibling.nextElementSibling;
	}
	return false;
}

function isAnnotationElement(element: Element): boolean {
	const attrs = new Set(element.attrs.map(({ name }) => name));
	return attrs.has("data-singlefile-highlight-id") || attrs.has("data-note-id") ||
		attrs.has("data-single-file-note-refs") || element.tagName.includes("-");
}

function markedGridSlotStartTag(source: string, start: number, end: number): string {
	const startTag = source.slice(start, end);
	if (/\sdata-hpp-cleanup-layout-slot(?:\s|=|\/?>)/i.test(startTag)) return startTag;
	return startTag.replace(/(\s*\/?>)$/, ` ${LAYOUT_SLOT_ATTRIBUTE}=""$1`);
}

function layoutSlotStyleInsertion(doc: DefaultTreeAdapterMap["document"]): number | null {
	if (elements(doc).some((element) =>
		element.tagName === "style" &&
		element.attrs.some((attr) => attr.name === LAYOUT_SLOT_STYLE_ATTRIBUTE),
	)) return null;
	const head = elements(doc).find((element) => element.tagName === "head");
	const body = elements(doc).find((element) => element.tagName === "body");
	const headLocation = head?.sourceCodeLocation;
	if (headLocation?.endTag) return headLocation.endTag.startOffset;
	if (headLocation?.startTag) return headLocation.startTag.endOffset;
	return body?.sourceCodeLocation?.startTag?.startOffset ?? null;
}

function nodeLocation(node: Node): { startOffset: number; endOffset: number } {
	if (!("sourceCodeLocation" in node) || !node.sourceCodeLocation ||
		node.sourceCodeLocation.startOffset === undefined || node.sourceCodeLocation.endOffset === undefined) {
		throw new Error("A selected element has a child without an exact saved-HTML location.");
	}
	return node.sourceCodeLocation;
}

function removedAnnotations(
	doc: DefaultTreeAdapterMap["document"],
	patches: SourcePatch[],
	duplicates: number[],
): { removedElements: RemovedElementSummary[]; affectedAnnotations: string[] } {
	const affected = new Set<string>();
	const removedElements: Array<{ offset: number; summary: RemovedElementSummary }> = [];
	for (const element of elements(doc)) {
		const location = element.sourceCodeLocation;
		if (!location || !patches.some((patch) =>
			location.startOffset >= patch.start && location.endOffset <= patch.end)) continue;
		ensureUniqueAttributes(element, duplicates);
		const attrs = new Map(element.attrs.map(({ name, value }) => [name, value]));
		const id = attrs.get("id") ?? "";
		const className = attrs.get("class") ?? "";
		removedElements.push({
			offset: location.startOffset,
			summary: { tagName: element.tagName, id, className },
		});
		const highlightId = attrs.get("data-singlefile-highlight-id");
		if (highlightId) affected.add(`Highlight ${highlightId}`);
		const noteId = attrs.get("data-note-id");
		if (element.tagName === "single-file-note" && noteId) affected.add(`Note ${noteId}`);
		for (const reference of splitNativeNoteRefs(attrs.get("data-single-file-note-refs") ?? "")) {
			affected.add(`Note ${reference}`);
		}
	}
	return {
		removedElements: removedElements.sort((a, b) => a.offset - b.offset).map(({ summary }) => summary),
		affectedAnnotations: [...affected].sort((a, b) => a.localeCompare(b)),
	};
}

function buildPlan(source: string, patches: SourcePatch[]): ElementCleanupPlan {
	if (!patches.length) throw new Error("The cleanup would not change the snapshot.");
	let bytePatches: BytePatch[] = [];
	const after = applySourcePatches(source, patches, (result) => { bytePatches = result; });
	if (after === source) throw new Error("The cleanup would not change the snapshot.");
	const { doc, duplicates } = parseLocated(source);
	const impact = removedAnnotations(doc, patches, duplicates);
	return { after, patches: bytePatches, ...impact };
}

export function planRemoveElement(source: string, target: HTMLElement): ElementCleanupPlan {
	return planRemoveElements(source, [target]);
}

export function planRemoveElements(source: string, targets: HTMLElement[]): ElementCleanupPlan {
	if (!targets.length) throw new Error("Choose at least one element to remove.");
	const parsed = parseLocated(source);
	const bodies = elements(parsed.doc).filter((element) => element.tagName === "body");
	if (bodies.length !== 1 || !bodies[0].sourceCodeLocation?.startTag) {
		throw new Error("The snapshot has no unique, explicit body to clean safely.");
	}
	const selected = new Set(targets);
	for (const target of targets) {
		if (targets.some((other) => other !== target && (target.contains(other) || other.contains(target)))) {
			throw new Error("Choose a parent or its child, not both.");
		}
	}
	const patches: SourcePatch[] = [];
	let needsLayoutStyle = false;
	for (const target of targets) {
		const sourceTarget = sourceNodeForElement(target, bodies[0], parsed.duplicates);
		if (["html", "head", "body"].includes(sourceTarget.tagName)) {
			throw new Error("The document shell cannot be removed.");
		}
		needsLayoutStyle = pushRemovalPatches(source, patches, sourceTarget, target, selected) || needsLayoutStyle;
	}
	if (needsLayoutStyle) pushLayoutStylePatch(parsed.doc, patches);
	return buildPlan(source, patches);
}

function pushRemovalPatches(
	source: string,
	patches: SourcePatch[],
	sourceTarget: Element,
	target: HTMLElement,
	selected: Set<HTMLElement>,
): boolean {
	const location = sourceTarget.sourceCodeLocation;
	if (!location?.startTag || location.endOffset <= location.startOffset) {
		throw new Error("The selected element has no complete saved-HTML range.");
	}
	if (preservesGridSlot(target, selected) && !isAnnotationElement(sourceTarget)) {
		patches.push({
			start: location.startTag.startOffset,
			end: location.startTag.endOffset,
			replacement: markedGridSlotStartTag(
				source,
				location.startTag.startOffset,
				location.startTag.endOffset,
			),
		});
		if (location.endTag && location.endTag.startOffset > location.startTag.endOffset) {
			patches.push({
				start: location.startTag.endOffset,
				end: location.endTag.startOffset,
				replacement: "",
			});
		}
		return true;
	}
	patches.push({
		start: location.startOffset,
		end: location.endOffset,
		replacement: "",
	});
	return false;
}

function pushLayoutStylePatch(doc: DefaultTreeAdapterMap["document"], patches: SourcePatch[]): void {
	const insertion = layoutSlotStyleInsertion(doc);
	if (insertion === null) {
		if (!elements(doc).some((element) =>
			element.tagName === "style" &&
			element.attrs.some((attr) => attr.name === LAYOUT_SLOT_STYLE_ATTRIBUTE),
		)) throw new Error("The snapshot has no safe location for the layout-preservation rule.");
	} else {
		const styleTag = `<style ${LAYOUT_SLOT_STYLE_ATTRIBUTE}>${LAYOUT_SLOT_STYLE}</style>`;
		patches.push({ start: insertion, end: insertion, replacement: styleTag });
	}
}

export function planKeepOnlyElement(source: string, target: HTMLElement): ElementCleanupPlan {
	return planKeepOnlyElements(source, [target]);
}

export function planKeepOnlyElements(source: string, targets: HTMLElement[]): ElementCleanupPlan {
	if (!targets.length) throw new Error("Choose at least one element to keep.");
	const parsed = parseLocated(source);
	const bodies = elements(parsed.doc).filter((element) => element.tagName === "body");
	if (bodies.length !== 1 || !bodies[0].sourceCodeLocation?.startTag) {
		throw new Error("The snapshot has no unique, explicit body to clean safely.");
	}
	const body = bodies[0];
	for (const target of targets) {
		const sourceTarget = sourceNodeForElement(target, body, parsed.duplicates);
		if (["html", "head", "body"].includes(sourceTarget.tagName)) {
			throw new Error("Choose a content element, not the document shell.");
		}
	}
	const patches: SourcePatch[] = [];
	const displayBody = targets[0].ownerDocument.body;
	if (!displayBody) throw new Error("The snapshot body is unavailable.");
	const removed = cleanupNodesRemovedByKeep(displayBody, targets);
	const HTMLElementConstructor = displayBody.ownerDocument.defaultView?.HTMLElement;
	const removedElements = new Set(removed.filter((node): node is HTMLElement =>
		!!HTMLElementConstructor && node instanceof HTMLElementConstructor));
	let needsLayoutStyle = false;
	for (const node of removed) {
		const sourceNode = sourceNodeFor(node, displayBody, body);
		if (removedElements.has(node as HTMLElement) && "tagName" in sourceNode) {
			needsLayoutStyle = pushRemovalPatches(
				source, patches, sourceNode, node as HTMLElement, removedElements,
			) || needsLayoutStyle;
			continue;
		}
		const location = nodeLocation(sourceNode);
		patches.push({ start: location.startOffset, end: location.endOffset, replacement: "" });
	}
	if (needsLayoutStyle) pushLayoutStylePatch(parsed.doc, patches);
	return buildPlan(source, patches);
}
