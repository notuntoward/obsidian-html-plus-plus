import type { App, TFile, WorkspaceLeaf } from "obsidian";
import { HIGHLIGHT_PALETTE, type HighlightColorName } from "commons/color";
import {
	discoverPdfBacklinks,
	parsePdfSubpath,
	readPdfAnnotationText,
	readPdfBacklinkSelectionText,
	resolvePdfViewerForView,
	type PdfBacklinkOccurrence,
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
		for (const annotation of await (await pdfDocument.getPage(page)).getAnnotations()) {
			const subtype = annotation.subtype;
			if (subtype !== "Highlight" && subtype !== "Text" && subtype !== "Square") continue;
			const contents = annotation.contentsObj?.str?.trim() ?? "";
			if (subtype === "Text" && !contents) continue;
			const id = annotation.id.replace(/(["\\])/g, "\\$1");
			const rendered = container.querySelector(`.page[data-page-number="${page}"] section[data-annotation-id="${id}"]`);
			const selected = subtype === "Highlight" && rendered ? (await readPdfAnnotationText(view, page, annotation.id)) ?? "" : "";
			const label = subtype === "Square"
				? (contents && contents !== "HTML++ PDF rectangle" ? contents : "Area")
				: selected || contents || (subtype === "Highlight" ? "Highlight" : "Note");
			items.push({
				label,
				detail: contents && label !== contents ? `Page ${page} · ${contents}` : `Page ${page}`,
				color: colorOfRecord(annotation.color),
				position: page,
				jump: () => jumpToSubpath(leaf, `#page=${page}&annotation=${encodeURIComponent(annotation.id)}`),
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
