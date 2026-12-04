import type { App } from "obsidian";
import {
	createTextQuoteSelector,
	resolveTextQuoteSelector,
	type TextQuoteSelector,
} from "commons/text-anchor";
import type { DocumentTextIndex } from "./document-text";
import { nativeNoteCite, splitNativeNoteRefs } from "./native-notes";

const STORAGE_KEY = "html-plus-plus-annotation-selectors";

export type AnnotationSelectorKind = "highlight" | "note";

export interface AnnotationSelectorRecord {
	kind: AnnotationSelectorKind;
	id: string;
	selector: TextQuoteSelector;
	positionHint: number;
	status: "active" | "orphan";
	lastResolvedPosition?: number;
}

interface SelectorStore {
	version: 1;
	files: Record<string, AnnotationSelectorRecord[]>;
}

interface LiveSelector {
	kind: AnnotationSelectorKind;
	id: string;
	selector: TextQuoteSelector;
	positionHint: number;
}

function isSelector(value: unknown): value is TextQuoteSelector {
	return typeof value === "object" && value !== null &&
		"exact" in value && typeof value.exact === "string" &&
		"prefix" in value && typeof value.prefix === "string" &&
		"suffix" in value && typeof value.suffix === "string";
}

function isRecord(value: unknown): value is AnnotationSelectorRecord {
	return typeof value === "object" && value !== null &&
		"kind" in value && (value.kind === "highlight" || value.kind === "note") &&
		"id" in value && typeof value.id === "string" &&
		"selector" in value && isSelector(value.selector) &&
		"positionHint" in value && typeof value.positionHint === "number" &&
		Number.isSafeInteger(value.positionHint) && value.positionHint >= 0 &&
		"status" in value && (value.status === "active" || value.status === "orphan") &&
		(!("lastResolvedPosition" in value) ||
			(typeof value.lastResolvedPosition === "number" &&
				Number.isSafeInteger(value.lastResolvedPosition) && value.lastResolvedPosition >= 0));
}

function readStore(app: App): SelectorStore {
	const stored: unknown = app.loadLocalStorage(STORAGE_KEY);
	if (stored === null) return { version: 1, files: {} };
	if (typeof stored !== "object" || stored === null ||
		!("version" in stored) || stored.version !== 1 ||
		!("files" in stored) || typeof stored.files !== "object" || stored.files === null ||
		Array.isArray(stored.files)) {
		throw new Error("Stored HTML++ annotation selectors have an unexpected format.");
	}
	const files: Record<string, AnnotationSelectorRecord[]> = {};
	for (const [path, entries] of Object.entries(stored.files)) {
		if (!Array.isArray(entries) || !entries.every(isRecord)) {
			throw new Error("Stored HTML++ annotation selectors have an unexpected format.");
		}
		const keys = entries.map(({ kind, id }) => JSON.stringify([kind, id]));
		if (new Set(keys).size !== keys.length) {
			throw new Error("Stored HTML++ annotation selectors contain duplicate marks.");
		}
		files[path] = entries;
	}
	return { version: 1, files };
}

function recordKey(record: Pick<AnnotationSelectorRecord, "kind" | "id">): string {
	return JSON.stringify([record.kind, record.id]);
}

function textOffsets(element: Element, index: DocumentTextIndex): { start: number; end: number } | null {
	const doc = element.ownerDocument;
	const win = doc.defaultView;
	if (!win) return null;
	const walker = doc.createTreeWalker(element, win.NodeFilter.SHOW_TEXT, {
		acceptNode(node) {
			const parent = node.parentElement;
			return !parent || parent.closest("script, style, [data-hpp-ui]")
				? win.NodeFilter.FILTER_REJECT
				: win.NodeFilter.FILTER_ACCEPT;
		},
	});
	let start: number | null = null;
	let end: number | null = null;
	let node: Node | null;
	while ((node = walker.nextNode())) {
		const text = node as Text;
		for (let offset = 0; offset < text.length; offset++) {
			if (/\s/u.test(text.data[offset])) continue;
			const position = index.offsetAt(text, offset);
			if (position === null) continue;
			start ??= position;
			end = position + 1;
		}
	}
	return start === null || end === null ? null : { start, end };
}

function createLiveSelector(
	kind: AnnotationSelectorKind,
	id: string,
	element: Element,
	index: DocumentTextIndex,
): LiveSelector | null {
	const offsets = textOffsets(element, index);
	if (!offsets) return null;
	return {
		kind,
		id,
		selector: createTextQuoteSelector(index.text, offsets.start, offsets.end),
		positionHint: offsets.start,
	};
}

function collectLiveSelectors(doc: Document, index: DocumentTextIndex): LiveSelector[] {
	const groups = new Map<string, HTMLElement[]>();
	doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]").forEach((element) => {
		const id = element.dataset.singlefileHighlightId;
		if (!id) return;
		const group = groups.get(id) ?? [];
		group.push(element);
		groups.set(id, group);
	});

	const result: LiveSelector[] = [];
	for (const [id, fragments] of groups) {
		const ranges = fragments
			.map((fragment) => textOffsets(fragment, index))
			.filter((range): range is { start: number; end: number } => range !== null);
		const first = ranges[0];
		const last = ranges[ranges.length - 1];
		if (!first || !last || last.end <= first.start) continue;
		result.push({
			kind: "highlight",
			id,
			selector: createTextQuoteSelector(index.text, first.start, last.end),
			positionHint: first.start,
		});
	}

	const noteHosts = new Map<string, HTMLElement[]>();
	doc.querySelectorAll<HTMLElement>("single-file-note[data-note-id]").forEach((host) => {
		const id = host.dataset.noteId;
		if (!id || !/^\d+$/.test(id)) return;
		const quote = host.shadowRoot?.querySelector("blockquote");
		if (quote?.getAttribute("cite") !== nativeNoteCite(id)) return;
		const hosts = noteHosts.get(id) ?? [];
		hosts.push(host);
		noteHosts.set(id, hosts);
	});
	for (const [id, hosts] of noteHosts) {
		if (hosts.length !== 1) continue;
		const anchors = Array.from(doc.querySelectorAll("[data-single-file-note-refs]"))
			.filter((element) =>
				splitNativeNoteRefs(element.getAttribute("data-single-file-note-refs") ?? "").includes(id));
		if (anchors.length !== 1) continue;
		const selector = createLiveSelector("note", id, anchors[0], index);
		if (selector) result.push(selector);
	}
	return result;
}

export function readAnnotationSelectorRecords(app: App, path: string): AnnotationSelectorRecord[] {
	return readStore(app).files[path] ?? [];
}

export function dismissAnnotationOrphan(
	app: App,
	path: string,
	orphan: Pick<AnnotationSelectorRecord, "kind" | "id">,
): AnnotationSelectorRecord[] {
	const store = readStore(app);
	const records = store.files[path] ?? [];
	const key = recordKey(orphan);
	const next = records.filter((record) => record.status !== "orphan" || recordKey(record) !== key);
	if (next.length !== records.length) {
		app.saveLocalStorage(STORAGE_KEY, { ...store, files: { ...store.files, [path]: next } });
	}
	return next;
}

export function reconcileAnnotationSelectors(
	app: App,
	path: string,
	doc: Document,
	index: DocumentTextIndex,
	/** Set when HTML++ itself produced this snapshot: marks it removed are forgotten instead of becoming orphans. */
	forgetRemovedMarks = false,
): AnnotationSelectorRecord[] {
	const store = readStore(app);
	const previous = store.files[path] ?? [];
	const live = collectLiveSelectors(doc, index);
	const liveKeys = new Set(live.map(recordKey));
	const reconciled: AnnotationSelectorRecord[] = live.map((record) => ({
		...record,
		status: "active",
	}));
	for (const record of previous) {
		if (liveKeys.has(recordKey(record))) continue;
		if (forgetRemovedMarks && record.status === "active") continue;
		const resolved = resolveTextQuoteSelector(index.text, record.selector, {
			positionHint: record.positionHint,
		});
		const orphan: AnnotationSelectorRecord = {
			...record,
			status: "orphan",
		};
		if (resolved) orphan.lastResolvedPosition = resolved.start;
		else delete orphan.lastResolvedPosition;
		reconciled.push(orphan);
	}
	reconciled.sort((first, second) => recordKey(first).localeCompare(recordKey(second)));
	const next = { ...store, files: { ...store.files, [path]: reconciled } };
	if (JSON.stringify(store.files[path] ?? []) !== JSON.stringify(reconciled)) {
		app.saveLocalStorage(STORAGE_KEY, next);
	}
	return reconciled;
}
