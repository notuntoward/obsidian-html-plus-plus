import {
	MarkdownView,
	Platform,
	TFile,
	parseLinktext,
	type App,
	type Plugin,
} from "obsidian";
import { EditorView } from "@codemirror/view";
import { parseAnnotationSubpath } from "commons/links";
import { forEachWindow, setTimeoutIn, type CancelTimer } from "commons/windows";

const HOLD_DELAY_MS = 300;

interface PendingPreview {
	cancel: CancelTimer;
}

function modKey(): "Control" | "Meta" {
	return Platform.isMacOS ? "Meta" : "Control";
}

function isBareMod(evt: KeyboardEvent): boolean {
	if (evt.key !== modKey()) return false;
	if (evt.altKey || evt.shiftKey) return false;
	return modKey() === "Control" ? !evt.metaKey : !evt.ctrlKey;
}

function isEditorTarget(target: EventTarget | null): boolean {
	const el = target as Element | null;
	return !!el && typeof el.closest === "function" && !!el.closest(".cm-editor");
}

function findAnnotationLinkAtCursor(app: App, view: MarkdownView): string | null {
	const file = view.file;
	if (!file) return null;
	const editor = view.editor;
	const offset = editor.posToOffset(editor.getCursor());
	const cache = app.metadataCache.getFileCache(file);
	for (const link of [...(cache?.links ?? []), ...(cache?.embeds ?? [])]) {
		if (link.position.start.offset > offset || offset > link.position.end.offset) continue;
		const parsed = parseLinktext(link.link);
		if (!parseAnnotationSubpath(parsed.subpath)) continue;
		const dest = app.metadataCache.getFirstLinkpathDest(parsed.path, file.path);
		if (!(dest instanceof TFile) || !/^html?$/i.test(dest.extension)) continue;
		return link.link;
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

export function registerKeyboardPreview(plugin: Plugin): void {
	const app = plugin.app;
	let pending: PendingPreview | null = null;
	let activeView: MarkdownView | null = null;
	let pinnedPopover: (object & { setIsFocused?: (focused: boolean) => void }) | null = null;

	const cancelPending = (): void => {
		pending?.cancel();
		pending = null;
	};

	const unpin = (): void => {
		const popover = pinnedPopover;
		pinnedPopover = null;
		if (!popover) return;
		try {
			popover.setIsFocused?.(false);
		} catch {
			// popover already gone
		}
	};

	const dismiss = (): void => {
		const view = activeView;
		activeView = null;
		unpin();
		if (!view) return;
		const popover = view.hoverPopover;
		const hide = popover && (popover as { hide?: () => void }).hide;
		try {
			hide?.call(popover);
		} catch {
			// popover already gone
		}
	};

	const openPreview = (view: MarkdownView): void => {
		if (app.workspace.getActiveViewOfType(MarkdownView) !== view) return;
		if (view.getMode() !== "source") return;
		const doc = view.containerEl.ownerDocument;
		if (doc.hasFocus() === false) return;
		const linktext = findAnnotationLinkAtCursor(app, view);
		if (!linktext) return;
		const targetEl = resolveAnchorElement(view);
		const win = doc.defaultView;
		if (!targetEl || !win) return;
		const EventCtor = win.MouseEvent;
		const mac = Platform.isMacOS;
		const event = new EventCtor("mouseover", {
			bubbles: true,
			ctrlKey: !mac,
			metaKey: mac,
		});
		activeView = view;
		const win2 = win;
		const pin = (attempt: number): void => {
			if (activeView !== view) return;
			const popover = view.hoverPopover as (object & { setIsFocused?: (focused: boolean) => void }) | null;
			if (popover) {
				pinnedPopover = popover;
				try {
					popover.setIsFocused?.(true);
				} catch {
					// best effort; the popover may vanish on its own
				}
				return;
			}
			if (attempt < 20) setTimeoutIn(win2, () => pin(attempt + 1), 100);
		};
		setTimeoutIn(win2, () => pin(0), 0);
		app.workspace.trigger("hover-link", {
			event,
			source: "preview",
			hoverParent: view,
			targetEl,
			linktext,
			sourcePath: view.file?.path ?? "",
		});
	};

	forEachWindow(plugin, (win) => {
		const doc = win.document;
		const onKeyDown = (evt: KeyboardEvent): void => {
			if (evt.isComposing) return;
			if (evt.key === "Escape") {
				if (activeView || pending) {
					cancelPending();
					dismiss();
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
			if (!findAnnotationLinkAtCursor(app, view)) return;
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
			cancelPending();
			dismiss();
		};
		const onMouseDown = (): void => {
			cancelPending();
		};
		const onBlur = (): void => {
			cancelPending();
			dismiss();
		};
		doc.addEventListener("keydown", onKeyDown, true);
		doc.addEventListener("keyup", onKeyUp, true);
		doc.addEventListener("mousedown", onMouseDown, true);
		win.addEventListener("blur", onBlur);
		return () => {
			doc.removeEventListener("keydown", onKeyDown, true);
			doc.removeEventListener("keyup", onKeyUp, true);
			doc.removeEventListener("mousedown", onMouseDown, true);
			win.removeEventListener("blur", onBlur);
		};
	});

	plugin.register(() => {
		cancelPending();
		unpin();
		activeView = null;
	});
}
