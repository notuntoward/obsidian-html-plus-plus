import {
	MarkdownView,
	TFile,
	parseLinktext,
	type App,
	type Plugin,
	type WorkspaceLeaf,
} from "obsidian";
import { parseAnnotationSubpath } from "commons/links";
import { pdfBacklinkOccurrenceForElement, registerPdfFeatureOwner } from "commons/pdf";
import { addPreviewHeader, htmlPreviewControlsFor, openMarkdownReferencePeekPreview, openPreviewTarget, type MarkdownReferenceSource } from "./hover-preview";
import {
	activeSourceView,
	createPdfPeekProvider,
	cursorAnchorElement,
	openNativeHoverPreview,
	registerKeyboardPeekProvider,
	type KeyboardPeekContext,
	type KeyboardPeekSession,
	type KeyboardPeekTarget,
	type PreviewSession,
} from "commons/keyboard-peek";

const ANNOTATION_PRIORITY = -10;
const REVERSE_BACKLINK_PRIORITY = -5;
const MARKDOWN_FALLBACK_PRIORITY = 10;
const HTML_VIEW_TYPE = "html-plus-plus";

type LinkKind = "annotation" | "markdown";

function resolveDestination(app: App, file: TFile, linktext: string): TFile | null {
	const dest = app.metadataCache.getFirstLinkpathDest(parseLinktext(linktext).path, file.path);
	return dest instanceof TFile ? dest : null;
}

function isHtmlAnnotation(dest: TFile, linktext: string): boolean {
	return /^html?$/i.test(dest.extension) && parseAnnotationSubpath(parseLinktext(linktext).subpath) !== null;
}

function isMarkdownDestination(dest: TFile): boolean {
	return dest.extension.toLowerCase() === "md";
}

function claimable(kind: LinkKind, dest: TFile, linktext: string): boolean {
	return kind === "annotation" ? isHtmlAnnotation(dest, linktext) : isMarkdownDestination(dest);
}

function findLink(app: App, view: MarkdownView, kind: LinkKind): { key: string; linktext: string } | null {
	const file = view.file;
	if (!file) return null;
	const editor = view.editor;
	const offset = editor.posToOffset(editor.getCursor());
	const cache = app.metadataCache.getFileCache(file);
	const covers = (link: { position: { start: { offset: number }; end: { offset: number } } }): boolean =>
		link.position.start.offset <= offset && offset <= link.position.end.offset;
	const consider = (link: { link: string }): { key: string; linktext: string } | null => {
		const dest = resolveDestination(app, file, link.link);
		if (!dest || !claimable(kind, dest, link.link)) return null;
		return { key: `${kind}:${file.path}:${offset}:${link.link}`, linktext: link.link };
	};
	for (const link of cache?.links ?? []) {
		if (!covers(link)) continue;
		const found = consider(link);
		if (found) return found;
	}
	if (kind === "annotation") {
		for (const embed of cache?.embeds ?? []) {
			if (!covers(embed)) continue;
			const found = consider(embed);
			if (found) return found;
		}
	}
	return null;
}

function targetInView(context: KeyboardPeekContext, kind: LinkKind): { view: MarkdownView; key: string; linktext: string } | null {
	const view = activeSourceView(context, MarkdownView);
	if (!view) return null;
	const found = findLink(context.app, view, kind);
	if (!found) return null;
	return { view, ...found };
}

function openPeek(context: KeyboardPeekContext, kind: LinkKind, target: KeyboardPeekTarget): KeyboardPeekSession | null {
	const { app } = context;
	const current = targetInView(context, kind);
	if (!current || current.key !== target.key) return null;
	const { view } = current;
	const doc = view.containerEl.ownerDocument;
	const win = doc.defaultView;
	if (!win) return null;
	if (doc.hasFocus() === false) return null;
	const dest = view.file ? resolveDestination(app, view.file, current.linktext) : null;
	const subpath = parseLinktext(current.linktext).subpath;
	const sourceLeaf = view.leaf;
	// Enter reuses an open target when possible; Mod+Enter opens a new tab.
	const openTarget = dest
		? (newLeaf: boolean) => openPreviewTarget(app, dest, subpath, win, { newLeaf, sourceLeaf })
		: null;
	const targetEl = cursorAnchorElement(view);
	if (!targetEl) return null;
	let session: PreviewSession | null = null;
	session = openNativeHoverPreview({
		app,
		view,
		win,
		linktext: current.linktext,
		targetEl,
		openTarget: openTarget ?? undefined,
		surface: kind === "annotation"
			? (popoverEl) => popoverEl.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame") ?? undefined
			: undefined,
		controls: kind === "annotation"
			? (popoverEl) => ({
				zoom: (action) => htmlPreviewControlsFor(popoverEl)?.zoom?.(action) ?? null,
			})
			: undefined,
		hintHost: (popoverEl) => {
			const header = popoverEl.querySelector(".hpp-preview-title");
			if (!header) return null;
			const before = header.querySelector(".hpp-preview-open");
			return { parent: header, before };
		},
		onPopover: kind === "markdown" && dest
			? (popover) => {
				const embed = popover.hoverEl.querySelector<HTMLElement>(".markdown-embed");
				if (embed && !embed.querySelector(".hpp-preview-title")) {
					addPreviewHeader(embed, dest.path, () => {
						session?.close();
						return openPreviewTarget(app, dest, subpath, win);
					});
				}
			}
			: undefined,
	});
	return session;
}

type ReverseTarget = {
	key: string;
	leaf: WorkspaceLeaf;
	source: MarkdownReferenceSource;
	sourcePath: string;
	anchor: HTMLElement;
};

interface HtmlBacklinkView {
	file?: TFile | null;
	markdownReferenceForElement?: (element: Element | null) => { source: MarkdownReferenceSource; anchor: HTMLElement } | null;
}

function htmlReverseTarget(context: KeyboardPeekContext): ReverseTarget | null {
	const active = context.window.document.activeElement;
	if (!active) return null;
	for (const leaf of context.app.workspace.getLeavesOfType(HTML_VIEW_TYPE)) {
		const view = leaf.view as unknown as HtmlBacklinkView;
		if (typeof view.markdownReferenceForElement !== "function") continue;
		const found = view.markdownReferenceForElement(active);
		if (!found) continue;
		const sourcePath = view.file?.path ?? "";
		const { source, anchor } = found;
		return {
			key: `html-backlink:${sourcePath}:${source.sourcePath}:${source.reference.position.start.offset}:${source.occurrence}:${source.matchCount}`,
			leaf, source, sourcePath, anchor,
		};
	}
	return null;
}

function pdfReverseTarget(context: KeyboardPeekContext): ReverseTarget | null {
	const active = context.window.document.activeElement;
	if (!active) return null;
	const element = active.closest<HTMLElement>(".commons-pdf-backlink-highlight");
	const occurrence = pdfBacklinkOccurrenceForElement(element);
	if (!element || !occurrence) return null;
	let leaf: WorkspaceLeaf | null = null;
	context.app.workspace.iterateAllLeaves((candidate) => {
		if (!leaf && candidate.view.getViewType() === "pdf" && candidate.view.containerEl.contains(element)) leaf = candidate;
	});
	if (!leaf) return null;
	const source: MarkdownReferenceSource = {
		sourcePath: occurrence.sourcePath,
		reference: occurrence.reference,
		occurrence: occurrence.occurrence,
		matchCount: occurrence.matchCount,
	};
	return {
		key: `pdf-backlink:${occurrence.targetPath}:${source.sourcePath}:${source.reference.position.start.offset}:${source.occurrence}:${source.matchCount}`,
		leaf, source, sourcePath: occurrence.targetPath, anchor: element,
	};
}

function createReverseProvider(kind: "html" | "pdf", priority: number) {
	const resolve = kind === "html" ? htmlReverseTarget : pdfReverseTarget;
	return {
		priority,
		findTarget(context: KeyboardPeekContext): KeyboardPeekTarget | null {
			const found = resolve(context);
			return found ? { key: found.key, data: {} } : null;
		},
		revalidate(target: KeyboardPeekTarget, context: KeyboardPeekContext): boolean {
			const found = resolve(context);
			return !!found && found.key === target.key;
		},
		open(target: KeyboardPeekTarget, context: KeyboardPeekContext): KeyboardPeekSession | null {
			const found = resolve(context);
			if (!found || found.key !== target.key) return null;
			return openMarkdownReferencePeekPreview(context.app, found.leaf, found.source, found.sourcePath, found.anchor);
		},
	};
}

function createProvider(kind: LinkKind, priority: number) {
	return {
		priority,
		findTarget(context: KeyboardPeekContext): KeyboardPeekTarget | null {
			const found = targetInView(context, kind);
			return found ? { key: found.key, data: { linktext: found.linktext } } : null;
		},
		open(target: KeyboardPeekTarget, context: KeyboardPeekContext): KeyboardPeekSession | null {
			return openPeek(context, kind, target);
		},
	};
}

export function registerKeyboardPreview(plugin: Plugin & { settings: { readablePreviewZoom: boolean } }): void {
	const app = plugin.app;
	const annotation = registerKeyboardPeekProvider(app, createProvider("annotation", ANNOTATION_PRIORITY));
	const htmlReverse = registerKeyboardPeekProvider(app, createReverseProvider("html", REVERSE_BACKLINK_PRIORITY));
	const pdfReverse = registerKeyboardPeekProvider(app, createReverseProvider("pdf", REVERSE_BACKLINK_PRIORITY));
	const markdown = registerKeyboardPeekProvider(app, createProvider("markdown", MARKDOWN_FALLBACK_PRIORITY));
	plugin.register(registerPdfFeatureOwner(app, "keyboard", 10, () => {
		const pdf = registerKeyboardPeekProvider(app, createPdfPeekProvider({
			readableZoom: () => plugin.settings.readablePreviewZoom !== false,
		}), { delayMs: 150 });
		return () => pdf.unregister();
	}));
	plugin.register(() => {
		annotation.unregister();
		htmlReverse.unregister();
		pdfReverse.unregister();
		markdown.unregister();
	});
}
