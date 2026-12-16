import { createPreviewPathHeader } from "commons/preview-focus";
import { MarkdownView, Notice, TFile, parseLinktext, setIcon, type App, type Events, type HoverParent, type HoverPopover, type LinkCache, type Plugin, type WorkspaceLeaf } from "obsidian";
import { editorViewOf } from "commons/editor";
import { flashEditorLine, LINE_FLASH_DEFAULT_PROFILE } from "commons/flash";
import { parseAnnotationSubpath } from "commons/links";
import { minReadablePreviewPx, noteXHeightRatio, type PreviewControls } from "commons/keyboard-peek";
import { requestFrameIn, setTimeoutIn } from "commons/windows";
import { openFileInLeaf } from "commons/workspace";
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
	/** False replaces `sourceLeaf` with the target instead of opening a tab. */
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
	const { newLeaf = true, sourceLeaf = null } = options;
	await openFileInLeaf(app, file, {
		preferredWindow,
		...(newLeaf ? {} : { reuseExisting: false, ...(sourceLeaf ? { preferredLeaf: sourceLeaf } : {}) }),
		...(subpath ? { eState: { subpath } } : {}),
	});
}

export function addPreviewHeader(content: HTMLElement, path: string, open: () => void | Promise<void>, reference?: LinkCache): void {
	const { header: title, label } = createPreviewPathHeader(content, path);
	title.classList.add("hpp-preview-title");
	if (reference) {
		label.createSpan({
			cls: "hpp-preview-reference",
			text: `Link: ${reference.displayText || reference.original} (line ${reference.position.start.line + 1})`,
		});
	}
	const button = title.createEl("button", {
		cls: "clickable-icon hpp-preview-open",
		attr: { "aria-label": "Open link", title: "Open link" },
	});
	setIcon(button, "maximize-2");
	button.addEventListener("click", (event) => {
		event.stopPropagation();
		try {
			const result = open();
			if (result) {
				void result.catch((error: unknown) => {
					new Notice("HTML++ could not open the preview target: " + String(error));
				});
			}
		} catch (error) {
			new Notice("HTML++ could not open the preview target: " + String(error));
		}
	});
}

export function markMarkdownReference(content: HTMLElement, reference: LinkCache, occurrence: number, matchCount: number, flash: boolean): void {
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
		target.scrollIntoView({ block: "center" });
		if (flash) setTimeoutIn(win, () => target.classList.remove("hpp-reference-flash"), 1200);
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
	}, 2500);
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
