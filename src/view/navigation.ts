import { parseAnnotationSubpath } from "commons/links";
import { resolveTextQuoteSelector } from "commons/text-anchor";
import type { DocumentTextIndex } from "./document-text";

export interface NavigableRange {
	range: Range;
	color?: string;
}

export function targetHighlightColor(host: HTMLElement): string {
	const win = host.ownerDocument.defaultView;
	const accent = win?.getComputedStyle(host).getPropertyValue("--interactive-accent").trim();
	return accent && win?.CSS?.supports("color", accent) ? accent : "#8b5cf6";
}

export function setDocumentHighlight(doc: Document | null | undefined, name: string, ranges: Range[], priority = 0): boolean {
	const win = doc?.defaultView;
	if (!win || !win.CSS?.highlights || !win.Highlight) return false;
	const registry = win.CSS.highlights as HighlightRegistry & {
		set(name: string, highlight: Highlight): unknown;
		delete(name: string): unknown;
	};
	if (typeof registry.set !== "function" || typeof registry.delete !== "function") return false;
	if (ranges.length === 0) registry.delete(name);
	else {
		const highlight = new win.Highlight(...ranges);
		highlight.priority = priority;
		registry.set(name, highlight);
	}
	return true;
}

export function resolveSubpathRange(
	index: DocumentTextIndex,
	subpath: string,
	root?: HTMLElement,
): NavigableRange | null {
	const annotation = parseAnnotationSubpath(subpath);
	if (!annotation) return null;

	if (annotation.type === "highlight") {
		if (!root) return null;
		const elements = Array.from(
			root.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]"),
		).filter((element) => element.dataset.singlefileHighlightId === annotation.id);
		if (elements.length === 0) return null;

		const doc = root.ownerDocument;
		const range = doc.createRange();
		range.setStartBefore(elements[0]);
		range.setEndAfter(elements[elements.length - 1]);
		const classColor = elements
			.flatMap((element) => Array.from(element.classList))
			.find((name) => /^single-file-highlight-(yellow|pink|blue|green)$/.test(name))
			?.replace("single-file-highlight-", "");
		return {
			range,
			color: annotation.color ?? classColor,
		};
	}

	let start: number;
	let end: number;
	if (annotation.nth !== undefined) {
		let occurrence = 0;
		start = -1;
		end = -1;
		let candidate = index.text.indexOf(annotation.quote.exact);
		while (candidate !== -1) {
			occurrence++;
			if (occurrence === annotation.nth) {
				start = candidate;
				end = candidate + annotation.quote.exact.length;
				break;
			}
			candidate = index.text.indexOf(annotation.quote.exact, candidate + 1);
		}
		if (start === -1) return null;
	} else {
		const resolved = resolveTextQuoteSelector(index.text, annotation.quote);
		if (!resolved) return null;
		start = resolved.start;
		end = resolved.end;
	}

	const range = index.rangeFor(start, end);
	return range ? { range, color: annotation.color } : null;
}
