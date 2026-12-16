import {
	MarkdownView,
	TFile,
	parseLinktext,
	type App,
	type Plugin,
} from "obsidian";
import { parseAnnotationSubpath } from "commons/links";
import { registerPdfFeatureOwner } from "commons/pdf";
import { addPreviewHeader, htmlPreviewControlsFor, openPreviewTarget } from "./hover-preview";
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
const MARKDOWN_FALLBACK_PRIORITY = 10;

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
	// Enter replaces the source tab; Mod+Enter (and the header button) open a tab.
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
						if (session) session.open(true);
						else void openPreviewTarget(app, dest, subpath, win);
					});
				}
			}
			: undefined,
	});
	return session;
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
	const markdown = registerKeyboardPeekProvider(app, createProvider("markdown", MARKDOWN_FALLBACK_PRIORITY));
	plugin.register(registerPdfFeatureOwner(app, "keyboard", 10, () => {
		const pdf = registerKeyboardPeekProvider(app, createPdfPeekProvider({
			readableZoom: () => plugin.settings.readablePreviewZoom !== false,
		}));
		return () => pdf.unregister();
	}));
	plugin.register(() => {
		annotation.unregister();
		markdown.unregister();
	});
}
