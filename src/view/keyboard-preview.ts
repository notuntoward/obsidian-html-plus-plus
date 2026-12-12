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
import { forEachWindow, setTimeoutIn, type CancelTimer } from "commons/windows";

const HOLD_DELAY_MS = 300;
const POLL_MS = 100;
const KEEP_OPEN_ATTEMPTS = 20;
const PIN_ATTEMPTS = 50;
const LINE_STEP_PX = 40;
const PAGE_FRACTION = 0.85;

interface PendingPreview {
	cancel: CancelTimer;
}

type ScrollAction = { kind: "line" | "page" | "edge"; dir: 1 | -1 } | { kind: "dismiss" };

interface PinTarget {
	scroller: Element;
	frameWindow: Window | null;
	focus: () => void;
}

interface PinnedPreview {
	view: MarkdownView;
	popover: HoverPopover;
	scroller: Element;
	detach: () => void;
}

function modKey(): "Control" | "Meta" {
	return Platform.isMacOS ? "Meta" : "Control";
}

function hasOnlyMod(evt: KeyboardEvent): boolean {
	const mod = Platform.isMacOS ? evt.metaKey : evt.ctrlKey;
	const other = Platform.isMacOS ? evt.ctrlKey : evt.metaKey;
	return mod && !other && !evt.altKey && !evt.shiftKey;
}

function isBareMod(evt: KeyboardEvent): boolean {
	return evt.key === modKey() && hasOnlyMod(evt);
}

function isModEnter(evt: KeyboardEvent): boolean {
	return evt.key === "Enter" && hasOnlyMod(evt);
}

function isEditorTarget(target: EventTarget | null): boolean {
	const el = target as Element | null;
	return !!el && typeof el.closest === "function" && !!el.closest(".cm-editor");
}

function scrollActionFor(evt: KeyboardEvent): ScrollAction | null {
	if (evt.isComposing) return null;
	const plain = !evt.ctrlKey && !evt.altKey && !evt.metaKey && !evt.shiftKey;
	const ctrl = evt.ctrlKey && !evt.altKey && !evt.metaKey && !evt.shiftKey;
	const alt = evt.altKey && !evt.ctrlKey && !evt.metaKey && !evt.shiftKey;
	const altShift = evt.altKey && evt.shiftKey && !evt.ctrlKey && !evt.metaKey;
	if (plain && evt.key === "Escape") return { kind: "dismiss" };
	if (ctrl && evt.code === "KeyG") return { kind: "dismiss" };
	if (ctrl && evt.code === "KeyN") return { kind: "line", dir: 1 };
	if (ctrl && evt.code === "KeyP") return { kind: "line", dir: -1 };
	if (ctrl && evt.code === "KeyV") return { kind: "page", dir: 1 };
	if (alt && evt.code === "KeyV") return { kind: "page", dir: -1 };
	if (altShift && evt.code === "Period") return { kind: "edge", dir: 1 };
	if (altShift && evt.code === "Comma") return { kind: "edge", dir: -1 };
	return null;
}

function applyScroll(scroller: Element, action: Exclude<ScrollAction, { kind: "dismiss" }>): void {
	if (action.kind === "line") {
		scroller.scrollBy({ top: action.dir * LINE_STEP_PX });
	} else if (action.kind === "page") {
		scroller.scrollBy({ top: action.dir * scroller.clientHeight * PAGE_FRACTION });
	} else {
		scroller.scrollTo({ top: action.dir > 0 ? scroller.scrollHeight : 0 });
	}
}

function findScrollable(root: HTMLElement): HTMLElement | null {
	const win = root.ownerDocument.defaultView;
	if (!win) return null;
	const candidates = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
	return candidates.find((el) =>
		el.scrollHeight > el.clientHeight && /auto|scroll/.test(win.getComputedStyle(el).overflowY)) ?? null;
}

function locatePinTarget(popover: HoverPopover): PinTarget | null {
	const hoverEl = popover.hoverEl;
	const frame = hoverEl.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame");
	if (frame) {
		const doc = frame.contentDocument;
		const frameWindow = frame.contentWindow;
		if (!doc?.body || !frameWindow || doc.URL !== "about:srcdoc") return null;
		return {
			scroller: doc.scrollingElement ?? doc.documentElement,
			frameWindow,
			focus: () => {
				frame.focus();
				frameWindow.focus();
			},
		};
	}
	const content = hoverEl.querySelector<HTMLElement>(".markdown-embed, .markdown-preview-view, .markdown-rendered");
	if (!content) return null;
	const scroller = findScrollable(hoverEl) ?? content;
	return {
		scroller,
		frameWindow: null,
		focus: () => {
			scroller.setAttribute("tabindex", "-1");
			scroller.focus({ preventScroll: true });
		},
	};
}

function resolveDestination(app: App, file: TFile, linktext: string): TFile | null {
	const dest = app.metadataCache.getFirstLinkpathDest(parseLinktext(linktext).path, file.path);
	return dest instanceof TFile ? dest : null;
}

function isHtmlAnnotation(dest: TFile, linktext: string): boolean {
	return /^html?$/i.test(dest.extension) && parseAnnotationSubpath(parseLinktext(linktext).subpath) !== null;
}

function linkAtCursor(app: App, view: MarkdownView): string | null {
	const file = view.file;
	if (!file) return null;
	const editor = view.editor;
	const offset = editor.posToOffset(editor.getCursor());
	const cache = app.metadataCache.getFileCache(file);
	const covers = (link: { position: { start: { offset: number }; end: { offset: number } } }): boolean =>
		link.position.start.offset <= offset && offset <= link.position.end.offset;
	for (const link of cache?.links ?? []) {
		if (!covers(link)) continue;
		const dest = resolveDestination(app, file, link.link);
		if (!dest) continue;
		if (dest.extension.toLowerCase() === "md" || isHtmlAnnotation(dest, link.link)) return link.link;
	}
	for (const embed of cache?.embeds ?? []) {
		if (!covers(embed)) continue;
		const dest = resolveDestination(app, file, embed.link);
		if (dest && isHtmlAnnotation(dest, embed.link)) return embed.link;
	}
	return null;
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

export interface KeyboardPreviewHooks {
	onPeekOpenChange?: (open: boolean) => void;
}

export function registerKeyboardPreview(plugin: Plugin, hooks: KeyboardPreviewHooks = {}): void {
	const app = plugin.app;
	const peekOpenChange = (open: boolean): void => hooks.onPeekOpenChange?.(open);
	const canPin = (view: MarkdownView): boolean => view.getMode() === "source" && linkAtCursor(app, view) !== null;
	let pending: PendingPreview | null = null;
	let activeView: MarkdownView | null = null;
	let keptPopover: (object & { setIsFocused?: (focused: boolean) => void }) | null = null;
	let pinned: PinnedPreview | null = null;
	let cancelPin: CancelTimer = () => {};

	const cancelPending = (): void => {
		pending?.cancel();
		pending = null;
	};

	const unkeep = (): void => {
		const popover = keptPopover;
		keptPopover = null;
		if (!popover) return;
		try {
			popover.setIsFocused?.(false);
		} catch {
			// popover already gone
		}
	};

	const dismiss = (): void => {
		const view = activeView;
		const state = pinned;
		activeView = null;
		pinned = null;
		cancelPin();
		cancelPin = () => {};
		state?.detach();
		unkeep();
		peekOpenChange(false);
		const popover = state?.popover ?? view?.hoverPopover;
		const hide = popover && (popover as { hide?: () => void }).hide;
		try {
			hide?.call(popover);
		} catch {
			// popover already gone
		}
		if (state && state.view.containerEl.isConnected) state.view.editor.focus();
	};

	const handlePinnedKey = (evt: KeyboardEvent, scroller: Element): boolean => {
		const action = scrollActionFor(evt);
		if (!action) return false;
		evt.preventDefault();
		evt.stopImmediatePropagation();
		if (action.kind === "dismiss") dismiss();
		else applyScroll(scroller, action);
		return true;
	};

	const keepOpenWhenShown = (view: MarkdownView, attempt: number): void => {
		const win = view.containerEl.ownerDocument.defaultView;
		if (!win || activeView !== view) return;
		const popover = view.hoverPopover as (object & { setIsFocused?: (focused: boolean) => void }) | null;
		if (popover) {
			keptPopover = popover;
			try {
				popover.setIsFocused?.(true);
			} catch {
				// best effort; the popover may vanish on its own
			}
			return;
		}
		if (attempt < KEEP_OPEN_ATTEMPTS) setTimeoutIn(win, () => keepOpenWhenShown(view, attempt + 1), POLL_MS);
	};

	const pinPreview = (view: MarkdownView, attempt: number): void => {
		const win = view.containerEl.ownerDocument.defaultView;
		if (!win || activeView !== view || pinned) return;
		const popover = view.hoverPopover;
		const target = popover ? locatePinTarget(popover) : null;
		if (!popover || !target) {
			if (attempt < PIN_ATTEMPTS) cancelPin = setTimeoutIn(win, () => pinPreview(view, attempt + 1), POLL_MS);
			return;
		}
		const frameWindow = target.frameWindow;
		const frameKeys = (evt: KeyboardEvent): void => {
			if (pinned) handlePinnedKey(evt, pinned.scroller);
		};
		frameWindow?.addEventListener("keydown", frameKeys, true);
		pinned = {
			view,
			popover,
			scroller: target.scroller,
			detach: () => frameWindow?.removeEventListener("keydown", frameKeys, true),
		};
		target.focus();
	};

	const tryPin = (): boolean => {
		const view = app.workspace.getActiveViewOfType(MarkdownView);
		if (!view || pinned || view !== activeView || !canPin(view)) return false;
		cancelPending();
		pinPreview(view, 0);
		return true;
	};

	const openPreview = (view: MarkdownView): void => {
		if (app.workspace.getActiveViewOfType(MarkdownView) !== view) return;
		if (view.getMode() !== "source") return;
		const doc = view.containerEl.ownerDocument;
		if (doc.hasFocus() === false) return;
		const linktext = linkAtCursor(app, view);
		if (!linktext) return;
		const targetEl = resolveAnchorElement(view);
		const win = doc.defaultView;
		if (!targetEl || !win) return;
		const mac = Platform.isMacOS;
		const event = new win.MouseEvent("mouseover", {
			bubbles: true,
			ctrlKey: !mac,
			metaKey: mac,
		});
		activeView = view;
		setTimeoutIn(win, () => keepOpenWhenShown(view, 0), 0);
		app.workspace.trigger("hover-link", {
			event,
			source: "preview",
			hoverParent: view,
			targetEl,
			linktext,
			sourcePath: view.file?.path ?? "",
		});
		peekOpenChange(true);
	};

	forEachWindow(plugin, (win) => {
		const doc = win.document;
		const onKeyDown = (evt: KeyboardEvent): void => {
			if (evt.isComposing) return;
			if (pinned && pinned.popover.hoverEl.contains(evt.target as Node)) {
				if (handlePinnedKey(evt, pinned.scroller)) return;
			}
			if (evt.key === "Escape") {
				if (activeView || pending) {
					cancelPending();
					dismiss();
				}
				return;
			}
			if (!pinned && activeView && isModEnter(evt)) {
				// The CM keymap (Prec.highest) usually wins first; this is the fallback.
				const pinnedNow = tryPin();
				if (pinnedNow) {
					evt.preventDefault();
					evt.stopImmediatePropagation();
				}
				return;
			}
			if (!isBareMod(evt)) {
				cancelPending();
				return;
			}
			if (evt.repeat || activeView) return;
			if (!isEditorTarget(evt.target)) return;
			const view = app.workspace.getActiveViewOfType(MarkdownView);
			if (!view || view.getMode() !== "source") return;
			if (!linkAtCursor(app, view)) return;
			cancelPending();
			pending = {
				cancel: setTimeoutIn(win, () => {
					pending = null;
					openPreview(view);
				}, HOLD_DELAY_MS),
			};
		};
		const onKeyUp = (evt: KeyboardEvent): void => {
			if (evt.key !== modKey()) return;
			if (pinned) return;
			cancelPending();
			dismiss();
		};
		const onMouseDown = (evt: MouseEvent): void => {
			cancelPending();
			if (pinned && !pinned.popover.hoverEl.contains(evt.target as Node)) dismiss();
		};
		const onBlur = (): void => {
			cancelPending();
			if (!pinned) {
				dismiss();
				return;
			}
			setTimeoutIn(win, () => {
				if (pinned && !doc.hasFocus()) dismiss();
			}, 150);
		};
		win.addEventListener("keydown", onKeyDown, true);
		win.addEventListener("keyup", onKeyUp, true);
		win.addEventListener("mousedown", onMouseDown, true);
		win.addEventListener("blur", onBlur);
		return () => {
			win.removeEventListener("keydown", onKeyDown, true);
			win.removeEventListener("keyup", onKeyUp, true);
			win.removeEventListener("mousedown", onMouseDown, true);
			win.removeEventListener("blur", onBlur);
		};
	});

	plugin.register(() => {
		cancelPending();
		cancelPin();
		pinned?.detach();
		pinned = null;
		unkeep();
		peekOpenChange(false);
		activeView = null;
	});
}
