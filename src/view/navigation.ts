import { parseAnnotationSubpath } from "commons/links";
import { resolveTextQuoteSelector } from "commons/text-anchor";
import type { DocumentTextIndex } from "./document-text";

export interface NavigableRange {
	range: Range;
	color?: string;
}

export function resolveSubpathRange(
	index: DocumentTextIndex,
	subpath: string,
): NavigableRange | null {
	const annotation = parseAnnotationSubpath(subpath);
	if (!annotation || annotation.type !== "quote") return null;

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
