import { extractInfobarData, updateInfobarContent } from "single-file-core/core/infobar.js";
import type { DefaultTreeAdapterMap } from "parse5";
import type { BytePatch } from "./byte-patches";
import { applySourcePatches, parseLocated, type SourcePatch } from "./source-patches";

type CommentNode = DefaultTreeAdapterMap["commentNode"];

export function readInfobarContentFromDocument(doc: Document): string | null {
	const info = extractInfobarData(doc);
	if (doc.querySelectorAll("single-file-infobar").length !== 1 || !info?.saveUrl ||
		info.infobarContent === undefined) return null;
	return info.infobarContent;
}

export function readInfobarContent(source: string, Parser: typeof DOMParser): string | null {
	const parsed = new Parser().parseFromString(source, "text/html");
	return readInfobarContentFromDocument(parsed);
}

export function patchInfobarContent(
	source: string,
	content: string,
	Parser: typeof DOMParser,
	onPatches?: (patches: BytePatch[]) => void,
): string {
	const parsedDocument = new Parser().parseFromString(source, "text/html");
	const info = extractInfobarData(parsedDocument);
	if (!info?.saveUrl || info.infobarContent === undefined ||
		parsedDocument.querySelectorAll("single-file-infobar").length !== 1) {
		throw new Error("This snapshot does not contain a recognized editable SingleFile infobar.");
	}
	if (!updateInfobarContent(parsedDocument, content)) {
		throw new Error("SingleFile could not update this infobar message.");
	}
	const pending = Array.from(parsedDocument.childNodes).reverse();
	let updatedComment: globalThis.Node | undefined;
	while (pending.length && !updatedComment) {
		const node = pending.pop();
		if (!node) break;
		if (node.nodeType === 8) {
			updatedComment = node;
			break;
		}
		pending.push(...Array.from(node.childNodes).reverse());
	}
	if (!updatedComment) throw new Error("SingleFile's infobar comment could not be found.");

	const { doc } = parseLocated(source);
	const sourceNodes: DefaultTreeAdapterMap["node"][] = [...doc.childNodes].reverse();
	let comment: CommentNode | undefined;
	while (sourceNodes.length) {
		const node = sourceNodes.pop();
		if (!node) break;
		if (node.nodeName === "#comment" && "data" in node &&
			node.data.includes("SingleFile") && node.data.includes("url: ")) {
			comment = node;
			break;
		}
		if ("childNodes" in node) sourceNodes.push(...node.childNodes.slice().reverse());
	}
	if (!comment?.sourceCodeLocation) {
		throw new Error("The SingleFile infobar comment has no unique saved-HTML range.");
	}
	if (!comment.data.includes("SingleFile") || !comment.data.includes("url: ")) {
		throw new Error("The SingleFile infobar comment could not be matched to the saved HTML.");
	}
	const patch: SourcePatch = {
		start: comment.sourceCodeLocation.startOffset,
		end: comment.sourceCodeLocation.endOffset,
		replacement: `<!--${updatedComment.textContent ?? ""}-->`,
	};
	return applySourcePatches(source, [patch], onPatches);
}
