import { extractHtmlOutline, firstOutlineNode, flattenOutline, selectOutlineNode, type OutlineNode } from "commons/outline";
import type { PdfOutlineNode } from "commons/pdf";

export function buildHtmlOutline(doc: Document): OutlineNode<HTMLElement>[] {
	return extractHtmlOutline(doc);
}

const MIN_HTML_OUTLINE_ACTIVATION = 72;
const HTML_OUTLINE_ACTIVATION_RATIO = 0.15;

export function htmlOutlineActivationLine(doc: Document): number {
	const height = doc.defaultView?.innerHeight || doc.documentElement?.clientHeight || 0;
	return Math.max(MIN_HTML_OUTLINE_ACTIVATION, Math.round(height * HTML_OUTLINE_ACTIVATION_RATIO));
}

export function currentHtmlOutlineNode(
	nodes: readonly OutlineNode<HTMLElement>[],
	doc: Document,
): OutlineNode<HTMLElement> | null {
	const activation = htmlOutlineActivationLine(doc);
	const usable = (node: OutlineNode<HTMLElement>): boolean => {
		const target = node.target;
		if (!target || !target.isConnected || target.ownerDocument !== doc) return false;
		const rect = target.getBoundingClientRect();
		return rect.width > 0 && rect.height > 0;
	};
	const base = selectOutlineNode(nodes, (node) =>
		usable(node) && node.target!.getBoundingClientRect().top <= MIN_HTML_OUTLINE_ACTIVATION) ??
		firstOutlineNode(nodes, usable);
	if (!base?.target || base.target.getBoundingClientRect().top > 0) return base;
	return selectOutlineNode(nodes, (node) =>
		usable(node) && node.target!.getBoundingClientRect().top <= activation) ?? base;
}

export function navigateToHtmlOutlineNode(node: OutlineNode<HTMLElement>, doc: Document): boolean {
	const target = node.target;
	if (!target || !target.isConnected || target.ownerDocument !== doc) return false;
	target.scrollIntoView?.({ block: "start" });
	return true;
}

export function currentPdfOutlineNode(
	nodes: readonly PdfOutlineNode[],
	page: number,
): PdfOutlineNode | null {
	return selectOutlineNode(
		nodes,
		(node) => !!node.target && node.target.page <= page,
		(candidate, best) => {
			const candidatePage = candidate.target?.page ?? 0;
			const bestPage = best.target?.page ?? 0;
			if (candidatePage !== bestPage) return bestPage - candidatePage;
			return candidate.depth - best.depth;
		},
	) ?? firstOutlineNode(nodes, (node) => !!node.target);
}


export interface PdfOutlinePosition {
	page: number;
	pageHeight: number;
	currentFromTop: number;
}

export function selectPdfOutlineNodeAtPosition(
	nodes: readonly PdfOutlineNode[],
	position: PdfOutlinePosition,
): PdfOutlineNode | null {
	let best: PdfOutlineNode | null = null;
	let bestFromTop = 0;
	let bestDepth = -1;
	let bestIndex = -1;
	let first: PdfOutlineNode | null = null;
	let index = 0;
	for (const node of flattenOutline(nodes) as PdfOutlineNode[]) {
		const target = node.target;
		if (!target) continue;
		const entryIndex = index++;
		if (!first) first = node;
		if (target.page > position.page) continue;
		let fromTop = 0;
		if (target.page === position.page) {
			fromTop = target.offset && Number.isFinite(target.offset.top)
				? position.pageHeight - target.offset.top
				: 0;
			if (fromTop > position.currentFromTop + 0.75) continue;
		}
		const bestPage = best?.target?.page ?? -1;
		let better = false;
		if (!best) better = true;
		else if (target.page > bestPage) better = true;
		else if (target.page === bestPage) {
			if (target.page === position.page) {
				if (fromTop > bestFromTop + 0.5) better = true;
				else if (Math.abs(fromTop - bestFromTop) <= 0.5 &&
					(node.depth > bestDepth || (node.depth === bestDepth && entryIndex > bestIndex))) better = true;
			} else if (node.depth > bestDepth || (node.depth === bestDepth && entryIndex > bestIndex)) {
				better = true;
			}
		}
		if (better) {
			best = node;
			bestFromTop = fromTop;
			bestDepth = node.depth;
			bestIndex = entryIndex;
		}
	}
	return best ?? first;
}
