import {
	MarkdownView,
	Platform,
	TFile,
	parseLinktext,
	type App,
	type HoverPopover,
	type Plugin,
} from "obsidian";
import { EditorView } from "@codemirror/view";
import { parseAnnotationSubpath } from "commons/links";
import { addPreviewHeader, openPreviewTarget } from "./hover-preview";
import { setTimeoutIn, type CancelTimer } from "commons/windows";
import {
	createHoverPopoverSession,
	registerKeyboardPeekProvider,
	type HoverPopoverHandle,
	type KeyboardPeekContext,
	type KeyboardPeekSession,
	type KeyboardPeekTarget,
} from "commons/keyboard-peek";

const POLL_MS = 100;
const KEEP_OPEN_ATTEMPTS = 20;
const ANNOTATION_PRIORITY = -10;
const MARKDOWN_FALLBACK_PRIORITY = 10;

type LinkKind = "annotation" | "markdown";

type KeepAlivePopover = HoverPopover & { setIsFocused?: (focused: boolean) => void };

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
	const view = context.app.workspace.getActiveViewOfType(MarkdownView);
	if (!view || view.getMode() !== "source") return null;
	const doc = view.containerEl.ownerDocument;
	if (doc.defaultView !== context.window) return null;
	const active = doc.activeElement;
	if (!active || typeof active.closest !== "function" || !active.closest(".cm-editor")) return null;
	const found = findLink(context.app, view, kind);
	if (!found) return null;
	return { view, ...found };
}

function resolveAnchorElement(view: MarkdownView): HTMLElement | null {
	const content = view.contentEl.querySelector(".cm-content");
	const cm = content ? EditorView.findFromDOM(content as HTMLElement) : null;
	if (!cm) return null;
	const offset = view.editor.posToOffset(view.editor.getCursor());
	try {
		const { node } = cm.domAtPos(offset);
		const el: HTMLElement | null = node.nodeType === 1 ? (node as Element) as HTMLElement : node.parentElement;
		if (!el) return null;
		const anchor = el.closest("a, [data-href], .cm-link, .cm-hmd-internal-link");
		return (anchor as HTMLElement | null) ?? el;
	} catch {
		return null;
	}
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
	const targetEl = resolveAnchorElement(view);
	if (!targetEl) return null;
	const mac = Platform.isMacOS;
	const event = new win.MouseEvent("mouseover", {
		bubbles: true,
		ctrlKey: !mac,
		metaKey: mac,
	});
	let popover: KeepAlivePopover | null = null;
	let session: ReturnType<typeof createHoverPopoverSession> | null = null;
	let cancelPoll: CancelTimer = () => {};
	const pollForPopover = (attempt: number): void => {
		const currentPopover: KeepAlivePopover | null = view.hoverPopover;
		if (currentPopover) {
			popover = currentPopover;
			if (kind === "markdown" && dest) {
				const embed = currentPopover.hoverEl.querySelector<HTMLElement>(".markdown-embed");
				if (embed && !embed.querySelector(".hpp-preview-title")) {
					addPreviewHeader(embed, dest.path, () => {
						if (session) session.open(true);
						else void openPreviewTarget(app, dest, subpath, win);
					});
				}
			}
			try {
				currentPopover.setIsFocused?.(true);
			} catch {
				// The popover may vanish on its own; the session hides it defensively.
			}
			return;
		}
		if (attempt < KEEP_OPEN_ATTEMPTS) {
			cancelPoll = setTimeoutIn(win, () => pollForPopover(attempt + 1), POLL_MS);
		}
	};
	setTimeoutIn(win, () => pollForPopover(0), 0);
	app.workspace.trigger("hover-link", {
		event,
		source: "preview",
		hoverParent: view,
		targetEl,
		linktext: current.linktext,
		sourcePath: view.file?.path ?? "",
	});
	const handle: HoverPopoverHandle = {
		getElement: () => (popover && popover.hoverEl.isConnected ? popover.hoverEl : null),
		hide: () => {
			cancelPoll();
			const currentPopover: KeepAlivePopover | null = popover ?? view.hoverPopover;
			popover = null;
			if (!currentPopover) return;
			try {
				currentPopover.setIsFocused?.(false);
			} catch {
				// The popover may already be gone.
			}
			try {
				(currentPopover as unknown as { hide?: () => void }).hide?.();
			} catch {
				// The popover may already be gone.
			}
		},
	};
	session = createHoverPopoverSession({
		app,
		owner: win,
		popover: handle,
		openTarget: openTarget ?? undefined,
		surface: kind === "annotation"
			? (popoverEl) => popoverEl.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame") ?? undefined
			: undefined,
		hintHost: (popoverEl) => {
			const header = popoverEl.querySelector(".hpp-preview-title");
			if (!header) return null;
			const before = header.querySelector(".hpp-preview-open");
			return { parent: header, before };
		},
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

export function registerKeyboardPreview(plugin: Plugin): void {
	const app = plugin.app;
	const annotation = registerKeyboardPeekProvider(app, createProvider("annotation", ANNOTATION_PRIORITY));
	const markdown = registerKeyboardPeekProvider(app, createProvider("markdown", MARKDOWN_FALLBACK_PRIORITY));
	plugin.register(() => {
		annotation.unregister();
		markdown.unregister();
	});
}
