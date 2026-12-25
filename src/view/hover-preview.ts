import { centerPreviewTarget, createPreviewFocus, createPreviewPathHeader, rectToPreviewLine } from "commons/preview-focus";
import { MarkdownRenderer, MarkdownView, Menu, Notice, TFile, parseLinktext, type App, type Events, type HoverParent, type HoverPopover, type LinkCache, type Plugin, type WorkspaceLeaf } from "obsidian";
import { editorViewOf } from "commons/editor";
import { flashEditorLine, LINE_FLASH_DEFAULT_PROFILE } from "commons/flash";
import { parseAnnotationSubpath } from "commons/links";
import { hideNativeHoverPopover, minReadablePreviewPx, noteXHeightRatio, type PreviewControls } from "commons/keyboard-peek";
import { requestFrameIn, setTimeoutIn } from "commons/windows";
import { openFileInLeaf, openPreviewFile } from "commons/workspace";
import { createDocumentTextIndex } from "./document-text";
import { resolveSubpathRange } from "./navigation";
import { createHtmlPreviewController, type HtmlPreviewController } from "./preview-zoom";
import { createSandboxedDocumentHtml } from "./sandbox";

interface HoverLinkEvent {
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
	pendingTimer?: () => void;
}
const hoveredReferences = new WeakMap<WorkspaceLeaf, HoveredReference>();
const PENDING_HOVER_REFERENCE_MS = 2500;

function clearHoveredReference(leaf: WorkspaceLeaf, reference?: HoveredReference): void {
	const current = hoveredReferences.get(leaf);
	if (!current || (reference && current !== reference)) return;
	current.pendingTimer?.();
	hoveredReferences.delete(leaf);
}

async function renderFullBacklinkPreview(app: App, popover: HoverPopover, content: HTMLElement, note: TFile, source: MarkdownReferenceSource): Promise<void> {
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
	markMarkdownReference(content, source.reference, source.occurrence, source.matchCount, false,
		() => new Notice("HTML++ could not locate the source link in the backlink preview."));
}

export function previewMarkdownBacklink(
	app: App, leaf: WorkspaceLeaf, event: PointerEvent, source: MarkdownReferenceSource | undefined, sourcePath: string,
): void {
	if (!source || (!event.ctrlKey && !event.metaKey)) {
		clearHoveredReference(leaf);
		return;
	}
	const target = event.target as Node | null;
	if (target?.nodeType !== 1 || !target.ownerDocument?.defaultView) return;
	const targetEl = target as HTMLElement;
	const targetDoc = targetEl.ownerDocument;
	const key = `${sourcePath}\n${source.sourcePath}\n${source.reference.position.start.offset}`;
	const previous = hoveredReferences.get(leaf);
	if (previous?.key === key) {
		if (!previous.popover || previous.popover.hoverEl.isConnected) return;
		clearHoveredReference(leaf, previous);
	} else {
		previous?.pendingTimer?.();
	}
	const reference: HoveredReference = { key, popover: null };
	hoveredReferences.set(leaf, reference);
	const win = targetDoc.defaultView;
	if (win) {
		reference.pendingTimer = setTimeoutIn(win, () => {
			reference.pendingTimer = undefined;
			if (hoveredReferences.get(leaf) === reference && !reference.popover) hoveredReferences.delete(leaf);
		}, PENDING_HOVER_REFERENCE_MS);
	}
	const note = app.vault.getAbstractFileByPath(source.sourcePath);
	if (!(note instanceof TFile)) {
		new Notice("HTML++ could not find the backlink's source note.");
		return;
	}
	if (!event.doc) Object.defineProperty(event, "doc", { value: targetDoc });
	if (!targetEl.doc) Object.defineProperty(targetEl, "doc", { value: targetDoc });
	if (!targetEl.win) Object.defineProperty(targetEl, "win", { value: targetDoc.defaultView });
	const parent: HoverParent = {
		get hoverPopover() { return leaf.hoverPopover; },
		set hoverPopover(popover) {
			leaf.hoverPopover = popover;
			if (!popover) {
				clearHoveredReference(leaf, reference);
				return;
			}
			reference.pendingTimer?.();
			reference.pendingTimer = undefined;
			reference.popover = popover;
			popover.register(() => {
				if (reference.popover !== popover) return;
				reference.popover = null;
				clearHoveredReference(leaf, reference);
			});
			const content = popover.hoverEl.querySelector<HTMLElement>(":scope > div");
			if (!content) {
				new Notice("HTML++ could not label the backlink preview.");
				return;
			}
			content.classList.add("hpp-backlink-preview");
			const doc = content.ownerDocument;
			const win = doc.defaultView;
			addPreviewHeader(content, source.sourcePath, () =>
				openMarkdownReference(app, note, source.reference, source.occurrence, source.matchCount, win), source.reference);
			if (win) popover.register(requestFrameIn(win, () => {
				if (parent.hoverPopover === popover) {
					markMarkdownReference(content, source.reference, source.occurrence, source.matchCount, false, () => {
						void renderFullBacklinkPreview(app, popover, content, note, source).catch((error: unknown) => {
							new Notice("HTML++ could not render the backlink preview: " + String(error));
						});
					});
				}
			}));
			const escape = (keydown: KeyboardEvent): void => {
				if (keydown.key !== "Escape" || parent.hoverPopover !== popover || !popover.hoverEl.isConnected) return;
				if (!hideNativeHoverPopover(popover)) {
					new Notice("HTML++ could not dismiss the backlink preview.");
					return;
				}
				reference.popover = null;
				clearHoveredReference(leaf, reference);
				keydown.preventDefault();
				keydown.stopPropagation();
			};
			popover.registerDomEvent(doc, "keydown", escape, true);
			if (targetDoc !== doc) popover.registerDomEvent(targetDoc, "keydown", escape, true);
		},
	};
	app.workspace.trigger("hover-link", { event, source: BACKLINK_PREVIEW_SOURCE, hoverParent: parent,
		targetEl, linktext: note.path, sourcePath });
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

export async function openMarkdownReference(app: App, file: TFile, reference: LinkCache, occurrence: number, matchCount: number, preferredWindow: Window | null): Promise<void> {
	await openFileInLeaf(app, file, {
		preferredWindow,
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

export async function renderHtmlHoverPreview(
	app: App,
	parent: HoverParent,
	popover: HoverPopover,
	file: TFile,
	subpath: string,
	autoReadable: boolean,
	reveal: () => void,
): Promise<void> {
	let source: string;
	try {
		source = await app.vault.cachedRead(file);
	} catch (error) {
		reveal();
		new Notice("HTML++ could not read the snapshot preview: " + String(error));
		return;
	}
	if (parent.hoverPopover !== popover || !popover.hoverEl.isConnected) return;
	const content = popover.hoverEl.querySelector<HTMLElement>(":scope > .file-embed.mod-generic");
	const win = popover.hoverEl.ownerDocument.defaultView as PreviewWindow | null;
	if (!content || !win?.DOMParser) {
		reveal();
		new Notice("HTML++ could not prepare the snapshot preview.");
		return;
	}
	const html = createSandboxedDocumentHtml(source, file.path, win.DOMParser, (path) => {
		const resource = app.vault.getAbstractFileByPath(path);
		return resource instanceof TFile ? app.vault.getResourcePath(resource) : null;
	}, undefined, { snapshotPreview: true });
	if (html === null) {
		reveal();
		new Notice("HTML++ cannot preview self-extracting SingleFile archives.");
		return;
	}

	content.empty();
	content.removeClass("mod-generic");
	content.addClass("hpp-html-preview");
	addPreviewHeader(content, file.path, () => openPreviewTarget(app, file, subpath, win));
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
			new Notice("HTML++ could not find the linked target in the snapshot preview.");
			return;
		}
		const controller = createHtmlPreviewController(doc, target.range, {
			autoReadable,
			highlightElements: target.highlightElements,
			...(target.note ? { targetElements: [target.note.panel ?? target.note.host] } : {}),
			minReadablePx: minReadablePreviewPx(popover.hoverEl.ownerDocument, popover.hoverEl),
			noteXHeightRatio: noteXHeightRatio(popover.hoverEl.ownerDocument, popover.hoverEl),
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
			const reveal = (): void => {
				cancelReveal();
				root.classList.remove("hpp-preview-waiting");
			};
			cancelReveal = setTimeoutIn(win, reveal, 2500);
			void renderHtmlHoverPreview(plugin.app, parent, popover, file, parsed.subpath, (plugin as Plugin & { settings?: { readablePreviewZoom?: boolean } }).settings?.readablePreviewZoom !== false, reveal).catch((error: unknown) => {
				reveal();
				console.error("HTML++ could not render the snapshot preview", error);
			});
		});
		pending.set(target, cancel);
		target.addEventListener("mouseleave", cancel, { once: true });
		observer.observe(target.ownerDocument.body, { childList: true, subtree: true });
		cancelTimer = setTimeoutIn(win, cancel, 2500);
	}));
}
