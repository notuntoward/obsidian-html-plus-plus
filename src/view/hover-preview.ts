import { centerPreviewTarget, createPreviewFocus, createPreviewPathHeader, rectToPreviewLine } from "commons/preview-focus";
import { MarkdownRenderer, MarkdownView, Menu, Notice, TFile, parseLinktext, type App, type Events, type HoverParent, type HoverPopover, type LinkCache, type Plugin, type WorkspaceLeaf } from "obsidian";
import { editorViewOf } from "commons/editor";
import { flashEditorLine, LINE_FLASH_DEFAULT_PROFILE } from "commons/flash";
import { parseAnnotationSubpath } from "commons/links";
import { createHoverPopoverSession, hideNativeHoverPopover, minReadablePreviewPx, noteXHeightRatio, openNativeHoverPreview, type KeepAlivePopover, type PreviewControls, type PreviewSession } from "commons/keyboard-peek";
import { requestFrameIn, setTimeoutIn } from "commons/windows";
import { openFileInLeaf, openPreviewFile } from "commons/workspace";
import { createDocumentTextIndex } from "./document-text";
import { resolveSubpathRange } from "./navigation";
import { createHtmlPreviewController, type HtmlPreviewController } from "./preview-zoom";
import { clampSnapshotZoom } from "./snapshot-zoom";
import { createSandboxedDocumentHtml } from "./sandbox";

interface HoverLinkEvent {
	event?: MouseEvent;
	source?: string;
	linktext: string;
	sourcePath: string;
	targetEl: HTMLElement;
	hoverParent: HoverParent;
}

interface PreviewWindow extends Window {
	DOMParser: typeof DOMParser;
	MutationObserver: typeof MutationObserver;
}

export interface OpenPreviewOptions {
	/** True opens a new tab; otherwise reuse the destination before the source leaf. */
	newLeaf?: boolean;
	sourceLeaf?: WorkspaceLeaf | null;
}

export async function openPreviewTarget(
	app: App,
	file: TFile,
	subpath: string,
	preferredWindow: Window | null,
	options: OpenPreviewOptions = {},
): Promise<void> {
	const { newLeaf = false, sourceLeaf = null } = options;
	await openPreviewFile(app, file, { preferredWindow, newLeaf, sourceLeaf, subpath });
}

export function addPreviewHeader(content: HTMLElement, path: string, open: () => void | Promise<void>, reference?: LinkCache): void {
	const { header: title, label, button } = createPreviewPathHeader(content, path, {
		open,
		onError: (error) => new Notice("HTML++ could not open the preview target: " + String(error)),
	});
	title.classList.add("hpp-preview-title");
	button?.classList.add("hpp-preview-open");
	if (reference) {
		label.createSpan({
			cls: "hpp-preview-reference",
			text: `Link: ${reference.displayText || reference.original} (line ${reference.position.start.line + 1})`,
		});
	}
}

function focusMarkdownPreviewReference(content: HTMLElement, target: HTMLElement): void {
	const popover = content.closest(".hover-popover") ?? content;
	const lines = () => Array.from(target.getClientRects())
		.filter((rect) => rect.width > 0 && rect.height > 0)
		.map(rectToPreviewLine);
	for (let element = target.parentElement; element && popover.contains(element); element = element.parentElement) {
		const overflow = element.ownerDocument.defaultView?.getComputedStyle(element).overflowY;
		if (element.scrollHeight > element.clientHeight && (overflow === "auto" || overflow === "scroll")) {
			centerPreviewTarget(element, lines());
			break;
		}
	}
	const measured = lines();
	if (!measured.length) return;
	const host = target.parentElement ?? content;
	host.classList.add("hpp-reference-focus-host");
	createPreviewFocus(host).paint(measured, { scheme: content.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light" });
}

export function markMarkdownReference(content: HTMLElement, reference: LinkCache, occurrence: number, matchCount: number, flash: boolean, onMissing?: () => void): void {
	const win = content.ownerDocument.defaultView as PreviewWindow | null;
	if (!win?.MutationObserver) {
		if (flash) new Notice("HTML++ could not locate the Markdown reference.");
		return;
	}
	let cancelTimer: () => void = () => {};
	const find = (): boolean => {
		const matches = Array.from(content.querySelectorAll<HTMLElement>("a[data-href]")).filter((anchor) =>
			anchor.getAttribute("data-href") === reference.link &&
			(reference.displayText === undefined || anchor.textContent === reference.displayText));
		const target = matches.length === matchCount ? matches[occurrence] : undefined;
		if (!target) return false;
		target.classList.add(flash ? "hpp-reference-flash" : "hpp-reference-marker");
		if (flash) {
			target.scrollIntoView({ block: "center" });
			setTimeoutIn(win, () => target.classList.remove("hpp-reference-flash"), 1200);
		} else {
			focusMarkdownPreviewReference(content, target);
		}
		return true;
	};
	if (find()) return;
	const observer = new win.MutationObserver(() => {
		if (!find()) return;
		observer.disconnect();
		cancelTimer();
	});
	observer.observe(content, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-href"] });
	cancelTimer = setTimeoutIn(win, () => {
		observer.disconnect();
		if (flash && content.isConnected) new Notice("HTML++ could not locate the Markdown reference.");
		if (content.isConnected) onMissing?.();
	}, 2500);
}

export interface MarkdownReferenceSource {
	sourcePath: string;
	reference: LinkCache;
	occurrence: number;
	matchCount: number;
}

export const BACKLINK_PREVIEW_SOURCE = "html-plus-plus";
interface HoveredReference {
	key: string;
	popover: HoverPopover | null;
	session: PreviewSession | null;
	pendingTimer?: () => void;
}
const hoveredReferences = new WeakMap<WorkspaceLeaf, HoveredReference>();
const PENDING_HOVER_REFERENCE_MS = 2500;

function clearHoveredReference(leaf: WorkspaceLeaf, reference?: HoveredReference): void {
	const current = hoveredReferences.get(leaf);
	if (!current || (reference && current !== reference)) return;
	if (current.session?.pinned) return;
	current.pendingTimer?.();
	hoveredReferences.delete(leaf);
	current.session?.close();
}

async function renderFullBacklinkPreview(app: App, popover: HoverPopover, content: HTMLElement, note: TFile, source: MarkdownReferenceSource, afterReplace?: () => void): Promise<void> {
	const viewport = content.querySelector<HTMLElement>(":scope > .markdown-embed-content");
	if (!viewport) throw new Error("The Markdown preview has no content viewport.");
	const text = await app.vault.cachedRead(note);
	if (!content.isConnected) return;
	// Native Page Preview can omit the linked line or later duplicate occurrences.
	const body = content.ownerDocument.createElement("div");
	body.className = "markdown-preview-view markdown-rendered hpp-backlink-full-note";
	await MarkdownRenderer.render(app, text, body, note.path, popover);
	if (!content.isConnected) return;
	viewport.replaceChildren(body);
	afterReplace?.();
	markMarkdownReference(content, source.reference, source.occurrence, source.matchCount, false,
		() => new Notice("HTML++ could not locate the source link in the backlink preview."));
}

function markdownReferenceView(content: HTMLElement | null): HTMLElement | null {
	return content?.querySelector<HTMLElement>(".hpp-backlink-full-note")
		?? content?.querySelector<HTMLElement>(".markdown-embed-content .markdown-preview-view")
		?? content?.querySelector<HTMLElement>(".markdown-preview-view")
		?? null;
}

interface MarkdownReferencePreviewOptions {
	app: App;
	leaf: WorkspaceLeaf;
	source: MarkdownReferenceSource;
	sourcePath: string;
	anchorEl: HTMLElement;
	trigger: "hover" | "peek";
	event?: MouseEvent;
	preferredWindow?: Window | null;
	onClosed?: () => void;
	onPopoverShown?: (popover: HoverPopover) => void;
}

function openMarkdownReferencePreview(options: MarkdownReferencePreviewOptions): PreviewSession | null {
	const { app, leaf, source, sourcePath, anchorEl, trigger, event, preferredWindow, onClosed, onPopoverShown } = options;
	const note = app.vault.getAbstractFileByPath(source.sourcePath);
	if (!(note instanceof TFile)) {
		if (trigger === "hover") new Notice("HTML++ could not find the backlink's source note.");
		return null;
	}
	const popoverWin = leaf.view.containerEl.ownerDocument.defaultView ?? anchorEl.ownerDocument.defaultView;
	if (!popoverWin) return null;
	let popover: HoverPopover | null = null;
	let session: PreviewSession | null = null;
	let previewContent: HTMLElement | null = null;
	let zoomPercent = 100;
	const applyMarkdownZoom = (): void => {
		const root = markdownReferenceView(previewContent);
		if (!root) return;
		if (zoomPercent === 100) {
			root.style.removeProperty("zoom");
		} else {
			root.style.zoom = `${zoomPercent / 100}`;
		}
		if (previewContent?.querySelector(".hpp-reference-marker")) {
			markMarkdownReference(previewContent, source.reference, source.occurrence, source.matchCount, false);
		}
	};
	const markdownControls: PreviewControls = {
		zoom(action) {
			const next = action === "reset" ? 100 : zoomPercent * (action === "in" ? 1.15 : 1 / 1.15);
			zoomPercent = clampSnapshotZoom(next);
			applyMarkdownZoom();
			return { percent: Math.round(zoomPercent) };
		},
	};
	const preparePopover = (next: HoverPopover): void => {
		if (popover === next) return;
		popover = next;
		next.register?.(() => {
			if (popover === next) popover = null;
			if (session && !session.closed) session.close();
		});
		const content = next.hoverEl.querySelector<HTMLElement>(":scope > div");
		if (!content) {
			new Notice("HTML++ could not label the backlink preview.");
			return;
		}
		previewContent = content;
		content.classList.add("hpp-backlink-preview");
		onPopoverShown?.(next);
		const doc = content.ownerDocument;
		const win = doc.defaultView;
		addPreviewHeader(content, source.sourcePath, () =>
			openMarkdownReference(app, note, source.reference, source.occurrence, source.matchCount, win), source.reference);
		if (win) next.register(requestFrameIn(win, () => {
			if (!next.hoverEl.isConnected || session?.closed || popover !== next) return;
			markMarkdownReference(content, source.reference, source.occurrence, source.matchCount, false, () => {
				void renderFullBacklinkPreview(app, next, content, note, source, applyMarkdownZoom).catch((error: unknown) => {
					new Notice("HTML++ could not render the backlink preview: " + String(error));
				});
			});
		}));
	};
	const parent: HoverParent = {
		get hoverPopover() { return leaf.hoverPopover; },
		set hoverPopover(next) {
			leaf.hoverPopover = next;
			if (!next) {
				popover = null;
				if (session && !session.closed) session.close();
				return;
			}
			preparePopover(next);
		},
	};
	session = openNativeHoverPreview({
		app,
		hoverParent: parent,
		getPopover: () => {
			if (popover?.hoverEl.isConnected) return popover;
			return leaf.hoverPopover?.hoverEl?.isConnected ? leaf.hoverPopover : null;
		},
		win: popoverWin,
		owner: popoverWin,
		sourcePath,
		linktext: note.path,
		targetEl: anchorEl,
		...(event ? { event } : {}),
		source: trigger === "peek" ? "keyboard-peek" : BACKLINK_PREVIEW_SOURCE,
		trigger,
		openTarget: (newLeaf) => openMarkdownReference(app, note, source.reference, source.occurrence, source.matchCount,
			preferredWindow ?? popoverWin, { newLeaf }),
		controls: () => markdownControls,
		onPopover: preparePopover,
		onClose: onClosed,
	});
	return session;
}

/** Open the keyboard-peek preview for a Markdown source line referenced by an HTML or PDF highlight. */
export function openMarkdownReferencePeekPreview(
	app: App, leaf: WorkspaceLeaf, source: MarkdownReferenceSource, sourcePath: string, anchorEl: HTMLElement,
): PreviewSession | null {
	const previous = hoveredReferences.get(leaf);
	if (previous) {
		previous.pendingTimer?.();
		hoveredReferences.delete(leaf);
		previous.session?.close();
	}
	return openMarkdownReferencePreview({ app, leaf, source, sourcePath, anchorEl, trigger: "peek" });
}

export function previewMarkdownBacklink(
	app: App, leaf: WorkspaceLeaf, event: PointerEvent, source: MarkdownReferenceSource | undefined, sourcePath: string,
): void {
	if (!source || (!event.ctrlKey && !event.metaKey)) return;
	const target = event.target as Node | null;
	if (target?.nodeType !== 1 || !target.ownerDocument?.defaultView) return;
	const targetEl = target as HTMLElement;
	const targetDoc = targetEl.ownerDocument;
	const key = `${sourcePath}\n${source.sourcePath}\n${source.reference.position.start.offset}\n${source.occurrence}`;
	const previous = hoveredReferences.get(leaf);
	if (previous?.session?.pinned) return;
	if (previous?.key === key && previous.session && !previous.session.closed
		&& !(previous.popover && !previous.popover.hoverEl.isConnected)) return;
	if (previous) clearHoveredReference(leaf, previous);
	const reference: HoveredReference = { key, popover: null, session: null };
	hoveredReferences.set(leaf, reference);
	const win = targetDoc.defaultView;
	if (win) {
		reference.pendingTimer = setTimeoutIn(win, () => {
			reference.pendingTimer = undefined;
			if (hoveredReferences.get(leaf) === reference && !reference.popover) {
				hoveredReferences.delete(leaf);
				reference.session?.close();
			}
		}, PENDING_HOVER_REFERENCE_MS);
	}
	const session = openMarkdownReferencePreview({
		app, leaf, source, sourcePath, anchorEl: targetEl, trigger: "hover", event,
		preferredWindow: win,
		onPopoverShown: (popup) => {
			reference.popover = popup;
			reference.pendingTimer?.();
			reference.pendingTimer = undefined;
		},
		onClosed: () => {
			reference.pendingTimer?.();
			reference.pendingTimer = undefined;
			if (hoveredReferences.get(leaf) === reference) hoveredReferences.delete(leaf);
		},
	});
	if (!session) {
		hoveredReferences.delete(leaf);
		return;
	}
	reference.session = session;
}

export function markdownReferenceLabel(source: MarkdownReferenceSource): string {
	return `${source.sourcePath} (line ${source.reference.position.start.line + 1})`;
}

/** Open the note line holding a link into an HTML or PDF highlight. */
export function openMarkdownReferenceSource(app: App, source: MarkdownReferenceSource, preferredWindow: Window | null): void {
	const file = app.vault.getAbstractFileByPath(source.sourcePath);
	if (!(file instanceof TFile)) {
		new Notice("HTML++ could not find the linking note.");
		return;
	}
	void openMarkdownReference(app, file, source.reference, source.occurrence, source.matchCount, preferredWindow)
		.catch((error: unknown) => new Notice("HTML++ could not open the linking note: " + String(error)));
}

/** Open the only linking note directly; otherwise let the user choose one. */
export function openOrChooseMarkdownReference<T extends MarkdownReferenceSource>(sources: readonly T[], open: (source: T) => void, showMenu: (menu: Menu) => void): void {
	if (sources.length === 1) {
		open(sources[0]);
		return;
	}
	const menu = new Menu();
	for (const source of sources) {
		menu.addItem((item) => item.setTitle(markdownReferenceLabel(source)).onClick(() => open(source)));
	}
	showMenu(menu);
}

export async function openMarkdownReference(app: App, file: TFile, reference: LinkCache, occurrence: number, matchCount: number, preferredWindow: Window | null, options: { newLeaf?: boolean } = {}): Promise<void> {
	await openFileInLeaf(app, file, {
		preferredWindow,
		...(options.newLeaf ? { reuseExisting: false } : {}),
		onReady: (leaf, editor) => {
			if (!(leaf.view instanceof MarkdownView)) {
				new Notice("HTML++ could not locate the Markdown reference.");
				return;
			}
			if (leaf.view.getMode() === "preview") {
				const source = leaf.view.previewMode.get();
				if (source.slice(reference.position.start.offset, reference.position.end.offset) !== reference.original) {
					new Notice("HTML++ could not locate the Markdown reference because the note changed.");
					return;
				}
				markMarkdownReference(leaf.view.previewMode.containerEl, reference, occurrence, matchCount, true);
				return;
			}
			if (!editor) {
				new Notice("HTML++ could not access the Markdown editor.");
				return;
			}
			const from = { line: reference.position.start.line, ch: reference.position.start.col };
			const to = { line: reference.position.end.line, ch: reference.position.end.col };
			if (editor.getRange(from, to) !== reference.original) {
				new Notice("HTML++ could not locate the Markdown reference because the note changed.");
				return;
			}
			editor.setSelection(from, to);
			editor.scrollIntoView({ from, to }, true);
			const markdownView = leaf.view;
			const content = markdownView.contentEl;
			const win = content.ownerDocument.defaultView;
			const editorContent = content.querySelector<HTMLElement>(".cm-content");
			const cm = editorViewOf(editorContent);
			if (!win || !cm) {
				new Notice("HTML++ selected the Markdown reference but could not flash it.");
				return;
			}
			const flashReference = (attempt: number): void => {
				if (attempt > 0 && (!content.isConnected || leaf.view !== markdownView || markdownView.contentEl !== content ||
					editor.getRange(from, to) !== reference.original)) return;
				requestFrameIn(win, () => {
					cm.requestMeasure({
						read: (view) => view.coordsAtPos(editor.posToOffset(from)),
						write: (coords) => {
							const flash = coords && flashEditorLine(cm, coords, {
								...LINE_FLASH_DEFAULT_PROFILE,
								color: "var(--interactive-accent)",
							});
							if (!flash) {
								if (cm.contentDOM.getBoundingClientRect().width <= 0 && attempt < 20) {
									setTimeoutIn(win, () => flashReference(attempt + 1), 50);
								} else {
									new Notice("HTML++ selected the Markdown reference but could not flash it.");
								}
							} else {
								flash.classList.add("hpp-markdown-flash");
							}
						},
					});
				});
			};
			flashReference(0);
		},
	});
}

const previewControls = new WeakMap<HTMLElement, HtmlPreviewController>();

/** Zoom controls for a pinned HTML preview; null when the preview has no target yet. */
export function htmlPreviewControlsFor(root: HTMLElement): PreviewControls | null {
	const controller = previewControls.get(root);
	if (!controller) return null;
	return { zoom: (action) => controller.zoom(action) };
}

function createHtmlHoverPreviewSession(
	app: App, popover: HoverPopover, file: TFile, subpath: string, sourceLeaf: WorkspaceLeaf | null, onClose?: () => void,
): PreviewSession {
	const win = popover.hoverEl.ownerDocument.defaultView;
	if (!win) throw new Error("The snapshot preview has no window.");
	const handle = {
		getElement: () => (popover.hoverEl.isConnected ? popover.hoverEl : null),
		hide: () => {
			try {
				(popover as KeepAlivePopover).setIsFocused?.(false);
			} catch {
				// The popover may already be gone.
			}
			hideNativeHoverPopover(popover);
		},
	};
	return createHoverPopoverSession({
		app,
		owner: win,
		popover: handle,
		trigger: "hover",
		surface: (root) => root.querySelector<HTMLElement>("iframe.hpp-html-preview-frame") ?? undefined,
		controls: (root) => ({
			zoom: (action) => htmlPreviewControlsFor(root)?.zoom?.(action) ?? null,
		}),
		openTarget: (newLeaf) => openPreviewTarget(app, file, subpath, win, { newLeaf, sourceLeaf }),
		keepAlive: () => {
			try {
				(popover as KeepAlivePopover).setIsFocused?.(true);
			} catch {
				// Pinning still works when the host popover has no focus hook.
			}
		},
		onClose,
	});
}

export async function renderHtmlHoverPreview(
	app: App,
	parent: HoverParent,
	popover: HoverPopover,
	file: TFile,
	subpath: string,
	autoReadable: boolean,
	reveal: () => void,
	options: { sourceLeaf?: WorkspaceLeaf | null; sourceEl?: HTMLElement; onFailed?: () => void } = {},
): Promise<void> {
	let source: string;
	try {
		source = await app.vault.cachedRead(file);
	} catch (error) {
		reveal();
		options.onFailed?.();
		new Notice("HTML++ could not read the snapshot preview: " + String(error));
		return;
	}
	if (parent.hoverPopover !== popover || !popover.hoverEl.isConnected) return;
	const content = popover.hoverEl.querySelector<HTMLElement>(":scope > .file-embed.mod-generic");
	const win = popover.hoverEl.ownerDocument.defaultView as PreviewWindow | null;
	if (!content || !win?.DOMParser) {
		reveal();
		options.onFailed?.();
		new Notice("HTML++ could not prepare the snapshot preview.");
		return;
	}
	const html = createSandboxedDocumentHtml(source, file.path, win.DOMParser, (path) => {
		const resource = app.vault.getAbstractFileByPath(path);
		return resource instanceof TFile ? app.vault.getResourcePath(resource) : null;
	}, undefined, { snapshotPreview: true });
	if (html === null) {
		reveal();
		options.onFailed?.();
		new Notice("HTML++ cannot preview self-extracting SingleFile archives.");
		return;
	}

	content.empty();
	content.removeClass("mod-generic");
	content.addClass("hpp-html-preview");
	addPreviewHeader(content, file.path, () => openPreviewTarget(app, file, subpath, win, { sourceLeaf: options.sourceLeaf ?? null }));
	const frame = content.createEl("iframe", {
		cls: "hpp-html-preview-frame",
		attr: { title: `Snapshot preview: ${file.basename}`, sandbox: "allow-same-origin" },
	});
	frame.addEventListener("load", () => {
		const doc = frame.contentDocument;
		const frameWin = doc?.defaultView;
		if (!doc?.body || !frameWin || doc.URL !== "about:srcdoc") return;
		const target = resolveSubpathRange(createDocumentTextIndex(doc.body), subpath, doc.body);
		if (!target) {
			reveal();
			options.onFailed?.();
			new Notice("HTML++ could not find the linked target in the snapshot preview.");
			return;
		}
		const controller = createHtmlPreviewController(doc, target.range, {
			autoReadable,
			highlightElements: target.highlightElements,
			...(target.note ? { targetElements: [target.note.panel ?? target.note.host] } : {}),
			minReadablePx: minReadablePreviewPx(popover.hoverEl.ownerDocument, options.sourceEl),
			noteXHeightRatio: noteXHeightRatio(popover.hoverEl.ownerDocument, options.sourceEl),
		});
		previewControls.set(popover.hoverEl, controller);
		reveal();
	});
	frame.srcdoc = html;
}

export function registerHtmlHoverPreviews(plugin: Plugin): void {
	const pending = new Map<HTMLElement, () => void>();
	plugin.register(() => {
		for (const cancel of pending.values()) cancel();
	});
	const events: Events = plugin.app.workspace;
	plugin.registerEvent(events.on("hover-link", (data: unknown) => {
		if (!data || typeof data !== "object") return;
		const event = data as Partial<HoverLinkEvent>;
		if (typeof event.linktext !== "string" || typeof event.sourcePath !== "string" ||
			!event.targetEl?.ownerDocument || !event.hoverParent) return;
		const parsed = parseLinktext(event.linktext);
		if (!parseAnnotationSubpath(parsed.subpath)) return;
		const file = plugin.app.metadataCache.getFirstLinkpathDest(parsed.path, event.sourcePath);
		if (!(file instanceof TFile) || !["html", "htm"].includes(file.extension)) return;
		const target = event.targetEl;
		const parent = event.hoverParent;
		const win = target.ownerDocument.defaultView as PreviewWindow | null;
		if (!win?.MutationObserver) return;
		const isPeek = event.source === "keyboard-peek" || event.event?.isTrusted === false;
		pending.get(target)?.();
		const previous = parent.hoverPopover;
		let cancelTimer: () => void = () => {};
		const cancel = (): void => {
			observer.disconnect();
			cancelTimer();
			target.removeEventListener("mouseleave", cancel);
			pending.delete(target);
		};
		const observer = new win.MutationObserver(() => {
			const popover = parent.hoverPopover;
			if (!popover || popover === previous || !popover.hoverEl.isConnected) return;
			cancel();
			const root = popover.hoverEl;
			root.classList.add("hpp-preview-waiting");
			let cancelReveal = () => {};
			const sourceLeaf = (parent as Partial<MarkdownView>).leaf ?? null;
			let hoverSession: PreviewSession | null = null;
			let hoverObserver: MutationObserver | null = null;
			if (!isPeek) {
				const owner = root.ownerDocument.defaultView;
				hoverObserver = owner?.MutationObserver
					? new owner.MutationObserver(() => {
						if (!root.isConnected) hoverSession?.close();
					})
					: null;
				try {
					hoverSession = createHtmlHoverPreviewSession(plugin.app, popover, file, parsed.subpath, sourceLeaf,
						() => hoverObserver?.disconnect());
				} catch (error) {
					hoverObserver?.disconnect();
					console.error("HTML++ could not open the snapshot preview session", error);
				}
				if (hoverObserver && owner) hoverObserver.observe(owner.document.body, { childList: true, subtree: true });
			}
			const reveal = (): void => {
				cancelReveal();
				root.classList.remove("hpp-preview-waiting");
			};
			cancelReveal = setTimeoutIn(win, reveal, 2500);
			void renderHtmlHoverPreview(plugin.app, parent, popover, file, parsed.subpath, (plugin as Plugin & { settings?: { readablePreviewZoom?: boolean } }).settings?.readablePreviewZoom !== false, reveal, {
				sourceLeaf,
				sourceEl: target,
				onFailed: hoverSession ? () => hoverSession?.close() : undefined,
			}).catch((error: unknown) => {
				reveal();
				hoverSession?.close();
				console.error("HTML++ could not render the snapshot preview", error);
			});
		});
		pending.set(target, cancel);
		target.addEventListener("mouseleave", cancel, { once: true });
		observer.observe(target.ownerDocument.body, { childList: true, subtree: true });
		cancelTimer = setTimeoutIn(win, cancel, 2500);
	}));
}
