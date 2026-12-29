import { parseAnnotationSubpath } from "commons/links";
import { resolveTextQuoteSelector } from "commons/text-anchor";
import type { DocumentTextIndex } from "./document-text";
import { nativeNoteCite } from "./native-notes";

export type NoteHighlightFlash = "none" | "highlight" | "note" | "both";

export function isNoteHighlightFlash(value: unknown): value is NoteHighlightFlash {
	return value === "none" || value === "highlight" || value === "note" || value === "both";
}

export interface NavigableNote {
	id: string;
	host: HTMLElement;
	/** The visible note box when the shadow root is attached; null in a parsed, script-free document. */
	panel: HTMLElement | null;
	text: string;
}

export interface NavigableRange {
	range: Range;
	highlightElements?: HTMLElement[];
	color?: string;
	note?: NavigableNote;
}

/** The note body lives in the attached shadow root of a live snapshot, or in its declarative template when parsed. */
function nativeNoteContent(host: HTMLElement): ParentNode | null {
	return host.shadowRoot ?? host.querySelector<HTMLTemplateElement>(":scope > template")?.content ?? null;
}

/** Resolve one SingleFile note by id, refusing duplicates and hosts whose cite does not name that id. */
export function resolveNativeNote(root: HTMLElement, id: string): { host: HTMLElement; note: NavigableNote; color?: string } | null {
	const hosts = Array.from(root.querySelectorAll<HTMLElement>("single-file-note[data-note-id]"))
		.filter((host) => host.dataset.noteId === id);
	if (hosts.length !== 1) return null;
	const host = hosts[0];
	const content = nativeNoteContent(host);
	const quotes = content?.querySelectorAll("blockquote");
	if (!content || quotes?.length !== 1 || quotes[0].getAttribute("cite") !== nativeNoteCite(id)) return null;
	const panel = host.shadowRoot?.querySelector<HTMLElement>(".note") ?? null;
	const textarea = content.querySelector<HTMLTextAreaElement>("textarea");
	const text = (host.shadowRoot ? textarea?.value : textarea?.textContent) ?? "";
	const box = content.querySelector(".note");
	const color = ["yellow", "pink", "blue", "green"].find((name) => box?.classList.contains(`note-${name}`));
	return { host, note: { id, host, panel, text }, ...(color ? { color } : {}) };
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
	if (annotation.type === "area" || annotation.type === "ink") return null;

	if (annotation.type === "note") {
		if (!root) return null;
		const resolved = resolveNativeNote(root, annotation.id);
		if (!resolved) return null;
		const range = root.ownerDocument.createRange();
		range.selectNode(resolved.host);
		return { range, note: resolved.note, ...(resolved.color ? { color: resolved.color } : {}) };
	}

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
		// The saved mark is authoritative; a link's color= is stale after a recolor.
		return {
			range,
			highlightElements: elements,
			color: classColor ?? annotation.color,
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
