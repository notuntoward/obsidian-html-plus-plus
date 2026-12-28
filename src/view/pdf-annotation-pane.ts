import type { App, TFile, WorkspaceLeaf } from "obsidian";
import { HIGHLIGHT_PALETTE, type HighlightColorName } from "commons/color";
import {
	buildPdfAnnotationSubpath,
	discoverPdfBacklinks,
	groupPdfInk,
	parsePdfSubpath,
	PDF_ANNOTATION_SUBTYPES,
	readPdfAnnotationText,
	readPdfBacklinkSelectionText,
	resolvePdfViewerForView,
	type PdfBacklinkOccurrence,
	type PdfInkAnnotation,
} from "commons/pdf";
import { createAnnotationSidebar, setAnnotationSidebarVisible, type AnnotationSidebar, type AnnotationSidebarItem } from "./annotation-sidebar";
import { collectFileBacklinks } from "./file-backlinks";
import { openMarkdownReferenceSource } from "./hover-preview";
import { pdfColorName } from "./pdf-notes";

export const PDF_ANNOTATION_PANE_CLASS = "hpp-pdf-annotations-open";

interface PdfAnnotationRecord {
	id: string;
	subtype?: string;
	contentsObj?: { str?: string };
	color?: Record<number, number> | ArrayLike<number> | null;
	borderStyle?: { rawWidth?: number; width?: number };
	opacity?: number;
	rect?: number[];
	inkLists?: ArrayLike<ArrayLike<number>>;
}

interface PdfPageLike {
	getAnnotations(): Promise<PdfAnnotationRecord[]>;
}

interface PdfDocumentLike {
	numPages: number;
	getPage(pageNumber: number): Promise<PdfPageLike>;
}

export interface PdfAnnotationPaneOptions {
	app: App;
	leaf: WorkspaceLeaf;
	view: unknown;
	container: HTMLElement;
	file: () => TFile | null;
	onError: (error: unknown) => void;
}

export interface PdfAnnotationPane {
	readonly visible: boolean;
	toggle(): void;
	refresh(): Promise<void>;
	destroy(): void;
}

function jumpToSubpath(leaf: WorkspaceLeaf, subpath: string): void {
	leaf.setEphemeralState({ subpath });
}

function colorOfRecord(color: PdfAnnotationRecord["color"]): HighlightColorName | undefined {
	if (!color) return undefined;
	const rgb = [0, 1, 2].map((index) => Number((color as Record<number, number>)[index]) / 255);
	return rgb.every(Number.isFinite) ? pdfColorName(rgb) : undefined;
}

function colorOfSubpath(subpath: string): HighlightColorName | undefined {
	const name = new URLSearchParams(subpath.replace(/^#/, "")).get("color");
	return HIGHLIGHT_PALETTE.find((entry) => entry.name === name)?.name;
}

async function annotationItems(view: unknown, leaf: WorkspaceLeaf, container: HTMLElement): Promise<AnnotationSidebarItem[]> {
	const pdfDocument = resolvePdfViewerForView(view)?.pdfDocument as unknown as PdfDocumentLike | undefined;
	if (!pdfDocument || typeof pdfDocument.getPage !== "function") return [];
	const items: AnnotationSidebarItem[] = [];
	for (let page = 1; page <= pdfDocument.numPages; page++) {
		const annotations = await (await pdfDocument.getPage(page)).getAnnotations();
		const inkGroups = new Map<string, PdfInkAnnotation[]>();
		for (const group of groupPdfInk(annotations.flatMap((annotation): PdfInkAnnotation[] => {
			if (annotation.subtype !== "Ink" || !Array.isArray(annotation.rect) || annotation.rect.length !== 4 ||
				!annotation.rect.every((value) => typeof value === "number" && Number.isFinite(value))) return [];
			return [{
				id: annotation.id, subtype: annotation.subtype, rect: annotation.rect as [number, number, number, number],
				color: (annotation.color ?? null) as ArrayLike<number> | null, opacity: annotation.opacity, borderStyle: annotation.borderStyle,
				inkLists: annotation.inkLists,
			}];
		}))) {
			for (const stroke of group) inkGroups.set(stroke.id, group);
		}
		const emitted = new Set<string>();
		for (const annotation of annotations) {
			const subtype = annotation.subtype;
			if (!subtype || !(PDF_ANNOTATION_SUBTYPES as readonly string[]).includes(subtype)) continue;
			const contents = annotation.contentsObj?.str?.trim() ?? "";
			if (subtype === "Text" && !contents) continue;
			let label: string;
			let subpath: string;
			let colorAnnotation = annotation;
			if (subtype === "Ink") {
				const group = inkGroups.get(annotation.id) ?? [annotation as unknown as PdfInkAnnotation];
				const ids = group.map((stroke) => stroke.id);
				const first = ids[0] ?? annotation.id;
				if (emitted.has(first)) continue;
				emitted.add(first);
				subpath = buildPdfAnnotationSubpath(page, first, ids) ?? `#page=${page}&annotation=${encodeURIComponent(first)}`;
				label = contents || (ids.length > 1 ? `Drawing · ${ids.length} strokes` : "Drawing");
				colorAnnotation = annotation;
			} else {
				subpath = `#page=${page}&annotation=${encodeURIComponent(annotation.id)}`;
				const rendered = container.querySelector(`.page[data-page-number="${page}"] section[data-annotation-id="${annotation.id.replace(/(["\\])/g, "\\$1")}"]`);
				if (subtype === "Highlight") {
					const selected = rendered ? (await readPdfAnnotationText(view, page, annotation.id)) ?? "" : "";
					label = selected || contents || "Highlight";
				} else if (subtype === "Square") {
					label = contents && contents !== "HTML++ PDF rectangle" ? contents : "Area";
				} else if (subtype === "FreeText") {
					label = contents || "Text box";
				} else if (subtype === "Text") {
					label = contents;
				} else {
					label = contents || (subtype === "Underline" || subtype === "Squiggly" || subtype === "StrikeOut" ? "Markup" : "Annotation");
				}
			}
			items.push({
				label,
				detail: subtype === "Ink"
					? `Page ${page} · ${(inkGroups.get(annotation.id) ?? [annotation as unknown as PdfInkAnnotation]).length} stroke${(inkGroups.get(annotation.id) ?? [annotation]).length === 1 ? "" : "s"}`
					: contents && label !== contents ? `Page ${page} · ${contents}` : `Page ${page}`,
				color: colorOfRecord(colorAnnotation.color),
				position: page,
				jump: () => jumpToSubpath(leaf, subpath),
				jumpTitle: "Jump to annotation",
			});
		}
	}
	return items;
}

function backlinkItems(options: PdfAnnotationPaneOptions, file: TFile, view: unknown, win: Window | null): AnnotationSidebarItem[] {
	const { app, leaf } = options;
	const anchored = discoverPdfBacklinks(app, file).resolved.map((occurrence: PdfBacklinkOccurrence): AnnotationSidebarItem => {
		const page = parsePdfSubpath(occurrence.subpath).page;
		return {
			label: readPdfBacklinkSelectionText(view, occurrence.subpath) || occurrence.reference.displayText?.trim() || (page ? `Page ${page}` : occurrence.subpath),
			detail: occurrence.sourcePath,
			color: colorOfSubpath(occurrence.subpath),
			position: page ?? null,
			jump: () => jumpToSubpath(leaf, occurrence.subpath),
			jumpTitle: "Jump to this PDF location",
			openSource: () => openMarkdownReferenceSource(app, occurrence, win),
		};
	});
	const whole = collectFileBacklinks(app, file).map((backlink): AnnotationSidebarItem => ({
		label: backlink.label,
		detail: backlink.sourcePath,
		position: null,
		jump: () => jumpToSubpath(leaf, "#page=1"),
		jumpTitle: "Show the first page",
		openSource: () => openMarkdownReferenceSource(app, backlink, win),
	}));
	return [...anchored, ...whole];
}

function refreshViewerLayout(view: unknown, onError: (error: unknown) => void): void {
	try {
		const viewer = resolvePdfViewerForView(view)?.pdfViewer as { update?: () => void } | undefined;
		viewer?.update?.();
	} catch (error) {
		onError(error);
	}
}

/** The PDF counterpart of the HTML view's "Annotations and backlinks" pane. */
export function createPdfAnnotationPane(options: PdfAnnotationPaneOptions): PdfAnnotationPane {
	const { container, view, file, onError } = options;
	const win = container.ownerDocument.defaultView;
	const sidebar: AnnotationSidebar = createAnnotationSidebar(container, onError);
	let visible = false;
	let generation = 0;
	let refreshTimer: number | null = null;
	const refresh = async (): Promise<void> => {
		if (!visible) return;
		const current = generation + 1;
		generation = current;
		const target = file();
		if (!target) {
			sidebar.render([], [], undefined);
			return;
		}
		try {
			const annotations = await annotationItems(view, options.leaf, container);
			if (current !== generation || !visible) return;
			sidebar.render(annotations, backlinkItems(options, target, view, win));
		} catch (error) {
			if (current !== generation || !visible) return;
			sidebar.render([], [], "PDF annotations are unavailable.");
			onError(error);
		}
	};
	const scheduleRefresh = (): void => {
		if (!visible || !win) return;
		if (refreshTimer !== null) win.clearTimeout(refreshTimer);
		refreshTimer = win.setTimeout(() => {
			refreshTimer = null;
			void refresh();
		}, 150);
	};
	const resolved = resolvePdfViewerForView(view);
	const eventBus = resolved?.eventBus ?? resolved?.pdfViewer.eventBus;
	eventBus?.on?.("pagerendered", scheduleRefresh);
	const setVisible = (next: boolean): void => {
		visible = next;
		container.classList.toggle(PDF_ANNOTATION_PANE_CLASS, next);
		setAnnotationSidebarVisible(sidebar.element, next);
		refreshViewerLayout(view, onError);
		if (next) void refresh();
	};
	return {
		get visible() {
			return visible;
		},
		toggle() {
			setVisible(!visible);
		},
		refresh,
		destroy() {
			generation++;
			visible = false;
			if (refreshTimer !== null && win) win.clearTimeout(refreshTimer);
			refreshTimer = null;
			eventBus?.off?.("pagerendered", scheduleRefresh);
			container.classList.remove(PDF_ANNOTATION_PANE_CLASS);
			sidebar.element.remove();
		},
	};
}
