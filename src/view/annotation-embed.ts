import { editorInfoField, MarkdownRenderChild, parseLinktext, TFile, type Plugin } from "obsidian";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";
import { HIGHLIGHT_PALETTE } from "commons/color";
import { observeAreaEmbedSize, parseAnnotationSubpath, type AreaAnnotationSubpath } from "commons/links";
import { createDocumentTextIndex } from "./document-text";
import { openPreviewTarget } from "./hover-preview";
import { areaClientRect, resolveAreaMarker } from "./area-annotations";
import { resolveSubpathRange } from "./navigation";
import { createSandboxedDocumentHtml } from "./sandbox";
interface EmbedWindow extends Window {
	DOMParser: typeof DOMParser;
	MutationObserver: typeof MutationObserver;
	HTMLElement: typeof HTMLElement;
}

function textProjection(source: string): string {
	const document = parse(source);
	const pending: DefaultTreeAdapterMap["node"][] = [document];
	while (pending.length) {
		const node = pending.pop();
		if (!node) break;
		if ("tagName" in node) {
			if (node.tagName === "html" && node.attrs.some((attribute) => attribute.name === "data-sfz")) {
				throw new Error("This archive format is unsupported.");
			}
			node.attrs = node.attrs.filter((attribute) =>
				["class", "data-singlefile-highlight-id", "data-hpp-ui"].includes(attribute.name));
			if (node.tagName.includes("-")) node.tagName = node.nodeName = "span";
		}
		if ("childNodes" in node) {
			node.childNodes = node.childNodes.filter((child) =>
				!("tagName" in child) || !["script", "style", "iframe", "object", "embed", "link", "meta"].includes(child.tagName));
			for (const child of node.childNodes) pending.push(child);
		}
		if ("content" in node) pending.push(node.content);
	}
	return serialize(document);
}

function renderAreaCrop(
	plugin: Plugin,
	element: HTMLElement,
	file: TFile,
	subpath: string,
	source: string,
	area: AreaAnnotationSubpath,
	win: EmbedWindow,
): () => void {
	const html = createSandboxedDocumentHtml(source, file.path, win.DOMParser, (path) => {
		const resource = plugin.app.vault.getAbstractFileByPath(path);
		return resource instanceof TFile ? plugin.app.vault.getResourcePath(resource) : null;
	}, undefined, { snapshotPreview: true });
	if (html === null) throw new Error("This snapshot format cannot be rendered as an area crop.");
	const crop = element.createDiv({ cls: "hpp-area-embed-crop" });
	element.addClass("hpp-area-embed");
	const frame = crop.createEl("iframe", {
		cls: "hpp-area-embed-frame",
		attr: { title: `Area crop from ${file.basename}`, sandbox: "allow-same-origin" },
	});
	frame.style.width = `${area.layoutWidth}px`;
	let cleanup = (): void => {};
	let disposed = false;
	frame.addEventListener("load", () => {
		if (disposed || !frame.isConnected || !element.isConnected) return;
		const doc = frame.contentDocument;
		const resolved = doc?.body ? resolveAreaMarker(doc.body, area) : null;
		if (!doc || !resolved) {
			crop.empty();
			crop.createDiv({ cls: "hpp-annotation-embed-error", text: "Area unavailable: saved marker or crop metadata does not match this snapshot." });
			return;
		}
		const clean = doc.createElement("style");
		clean.textContent = "body .single-file-highlight { background-color: transparent !important; color: inherit !important; } single-file-note { visibility: hidden !important; }";
		doc.head.append(clean);
		const currentWidth = doc.documentElement.clientWidth || doc.documentElement.scrollWidth;
		const bounds = areaClientRect(resolved.anchor, resolved.area, currentWidth);
		if (!(bounds.width > 0 && bounds.height > 0) || !Number.isFinite(bounds.left + bounds.top)) {
			crop.empty();
			crop.createDiv({ cls: "hpp-annotation-embed-error", text: "Area unavailable: the saved crop geometry is invalid." });
			return;
		}
		const documentHeight = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight, bounds.bottom);
		frame.style.height = `${documentHeight}px`;
		cleanup();
		cleanup = observeAreaEmbedSize(element, bounds.width / bounds.height, (width, height) => {
			const scale = width / bounds.width;
			crop.style.width = `${width}px`;
			crop.style.height = `${height}px`;
			element.style.width = `${width}px`;
			element.style.height = `${height}px`;
			frame.style.transform = `scale(${scale})`;
			frame.style.left = `${-bounds.left * scale}px`;
			frame.style.top = `${-bounds.top * scale}px`;
		}, null, bounds.width);
	});
	frame.srcdoc = html;
	crop.addEventListener("dblclick", (event) => {
		event.stopPropagation();
		void openPreviewTarget(plugin.app, file, subpath, win).catch((error: unknown) => {
			crop.createDiv({ cls: "hpp-annotation-embed-error", text: "HTML++ could not open area: " + String(error) });
		});
	});
	return () => { disposed = true; cleanup(); };
}

export function registerAnnotationEmbeds(plugin: Plugin): void {
	const pending = new WeakMap<HTMLElement, string>();
	const completed = new WeakMap<HTMLElement, string>();
	const areaDisposers = new Map<HTMLElement, () => void>();
	const disposeAreas = (root: HTMLElement | null): void => {
		for (const [element, dispose] of areaDisposers) {
			if (!element.isConnected || root?.contains(element)) {
				dispose();
				areaDisposers.delete(element);
			}
		}
	};
	plugin.register(() => {
		for (const dispose of areaDisposers.values()) dispose();
		areaDisposers.clear();
	});

	const render = async (element: HTMLElement, sourcePath: string): Promise<void> => {
		const link = element.getAttribute("src");
		if (!link || pending.get(element) === link || completed.get(element) === link) return;
		const parsed = parseLinktext(link);
		if (!/\.html?$/i.test(parsed.path) || !parseAnnotationSubpath(parsed.subpath)) return;
		pending.set(element, link);
		if (areaDisposers.has(element)) {
			areaDisposers.get(element)?.();
			areaDisposers.delete(element);
			element.removeClass("hpp-area-embed");
			element.style.removeProperty("width");
			element.style.removeProperty("height");
		}
		try {
			const file = plugin.app.metadataCache.getFirstLinkpathDest(parsed.path, sourcePath);
			if (!(file instanceof TFile)) throw new Error("Snapshot not found.");
			const source = await plugin.app.vault.cachedRead(file);
			if (!element.isConnected || element.getAttribute("src") !== link) return;
			const win = element.ownerDocument.defaultView as EmbedWindow | null;
			if (!win?.DOMParser) throw new Error("The document parser is unavailable.");
			const annotation = parseAnnotationSubpath(parsed.subpath);
			const area = annotation?.type === "area" ? annotation : null;
			if (area) {
				completed.set(element, link);
				element.empty();
				element.removeClass("mod-generic");
				element.addClass("hpp-annotation-embed");
				const dispose = renderAreaCrop(plugin, element, file, parsed.subpath, source, area, win);
				areaDisposers.set(element, dispose);
				return;
			}
			const parsedDocument = new win.DOMParser().parseFromString(textProjection(source), "text/html");
			const body = element.ownerDocument.importNode(parsedDocument.body, true);
			const target = resolveSubpathRange(createDocumentTextIndex(body), parsed.subpath, body);
			if (!target) throw new Error("Annotation not found in the snapshot.");
			const text = (target.note?.text ?? target.range.toString()).trim();
			if (!text) throw new Error("The annotation has no text.");
			completed.set(element, link);
			element.empty();
			element.removeClass("mod-generic");
			element.addClass("hpp-annotation-embed");
			element.style.removeProperty("--hpp-embed-color-light");
			element.style.removeProperty("--hpp-embed-color-dark");
			const palette = HIGHLIGHT_PALETTE.find((entry) => entry.name === target.color);
			if (palette) {
				element.style.setProperty("--hpp-embed-color-light", palette.light);
				element.style.setProperty("--hpp-embed-color-dark", palette.dark);
			}
			element.createEl("blockquote", { text });
			const button = element.createEl("button", {
				cls: "hpp-annotation-embed-open",
				text: `Open annotation in ${file.basename}`,
				attr: { type: "button" },
			});
			button.addEventListener("click", (event) => {
				event.stopPropagation();
				void openPreviewTarget(plugin.app, file, parsed.subpath, win).catch((error: unknown) => {
					button.setText("HTML++ could not open annotation: " + String(error));
				});
			});
		} catch (error) {
			if (!element.isConnected || element.getAttribute("src") !== link) return;
			completed.set(element, link);
			element.empty();
			element.removeClass("mod-generic");
			element.addClass("hpp-annotation-embed");
			element.createDiv({ cls: "hpp-annotation-embed-error", text: "HTML++ annotation unavailable: " + String(error) });
		} finally {
			if (pending.get(element) === link) pending.delete(element);
		}
	};

	const scan = (root: HTMLElement, sourcePath: string): void => {
		if (root.matches(".internal-embed[src]")) void render(root, sourcePath);
		root.querySelectorAll<HTMLElement>(".internal-embed[src]").forEach((element) => {
			void render(element, sourcePath);
		});
	};

	plugin.registerMarkdownPostProcessor((element, context) => {
		const child = new MarkdownRenderChild(element);
		child.register(() => disposeAreas(element));
		context.addChild(child);
		scan(element, context.sourcePath);
	});
	plugin.registerEditorExtension(ViewPlugin.fromClass(class {
		private observer: MutationObserver | null = null;
		constructor(private view: EditorView) {
			const win = view.dom.ownerDocument.defaultView as EmbedWindow | null;
			if (!win?.MutationObserver) return;
			this.observer = new win.MutationObserver((mutations) => {
				disposeAreas(null);
				const file = this.view.state.field(editorInfoField, false)?.file;
				if (!file) return;
				for (const mutation of mutations) {
					if (mutation.type === "attributes" && mutation.target.instanceOf(win.HTMLElement)) {
						scan(mutation.target, file.path);
					}
					for (const node of Array.from(mutation.addedNodes)) {
						if (node.instanceOf(win.HTMLElement)) scan(node, file.path);
					}
				}
			});
			this.observer.observe(view.dom, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "class"] });
			this.scan();
		}
		private scan(): void {
			const file = this.view.state.field(editorInfoField, false)?.file;
			if (file) scan(this.view.dom, file.path);
		}
		destroy(): void {
			this.observer?.disconnect();
			disposeAreas(this.view.dom);
		}
	}));
}
