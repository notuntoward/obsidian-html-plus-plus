import { describe, expect, it, vi } from "vitest";
import { App, MarkdownView, Plugin, TFile, type Editor, type HoverParent, type HoverPopover, type LinkCache } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { editorViewOf } from "commons/editor";
import { flashEditorLine } from "commons/flash";
import { MockNotice } from "commons/testing/obsidian-mock";
import { openFileInLeaf } from "commons/workspace";
import { markMarkdownReference, openMarkdownReference, openPreviewTarget, registerHtmlHoverPreviews } from "../../src/view/hover-preview";

vi.mock("commons/workspace", () => ({ openFileInLeaf: vi.fn() }));
vi.mock("commons/editor", () => ({ editorViewOf: vi.fn(() => null) }));
vi.mock("commons/flash", () => ({
	flashEditorLine: vi.fn(() => document.createElement("div")),
	LINE_FLASH_DEFAULT_PROFILE: { mode: "centered", durationMs: 1000, sizeChars: 15, opacity: 0.8 },
}));

class TestPlugin extends Plugin {}

const manifest = {
	id: "html-plus-plus",
	name: "HTML++",
	author: "",
	version: "0.0.0",
	minAppVersion: "1.14.0",
	description: "",
	isDesktopOnly: true,
};

describe("HTML snapshot hover preview", () => {
	it("opens the preview target through the shared reuse-and-focus helper", async () => {
		const app = new App();
		const file = new TFile();

		await openPreviewTarget(app, file, "#hl=1", window);

		expect(openFileInLeaf).toHaveBeenCalledWith(app, file, {
			eState: { subpath: "#hl=1" },
			preferredWindow: window,
		});
	});

	it.each(["main", "pop-out"])("marks the matching Markdown reference in the %s document after rendering", async (location) => {
		const frame = location === "pop-out" ? document.createElement("iframe") : null;
		if (frame) document.body.append(frame);
		const doc = frame?.contentDocument ?? document;
		const content = doc.createElement("div");
		doc.body.append(content);
		const reference: LinkCache = {
			link: "page.html#hl=1", original: "[[page.html#hl=1|Target]]", displayText: "Target",
			position: { start: { line: 1, col: 0, offset: 10 }, end: { line: 1, col: 26, offset: 36 } },
		};
		markMarkdownReference(content, reference, 1, 2, false);
		for (const text of ["Other", "Target", "Target"]) {
			const anchor = doc.createElement("a");
			anchor.setAttribute("data-href", reference.link);
			anchor.textContent = text;
			anchor.scrollIntoView = vi.fn();
			content.append(anchor);
		}
		await vi.waitFor(() => expect(content.querySelectorAll(".hpp-reference-marker")).toHaveLength(1));
		const links = content.querySelectorAll("a");
		expect(links[2].classList.contains("hpp-reference-marker")).toBe(true);
		expect(links[1].classList.contains("hpp-reference-marker")).toBe(false);
		content.remove();
		frame?.remove();
	});

	it("flashes the Markdown reference without a CodeMirror selection-background element", async () => {
		const app = new App();
		const file = new TFile();
		const reference: LinkCache = {
			link: "page.html#hl=1", original: "[[page.html#hl=1|Target]]", displayText: "Target",
			position: { start: { line: 1, col: 2, offset: 10 }, end: { line: 1, col: 27, offset: 35 } },
		};
		vi.mocked(openFileInLeaf).mockClear();
		await openMarkdownReference(app, file, reference, 0, 1, window);
		const options = vi.mocked(openFileInLeaf).mock.calls[0][2];
		expect(options?.onReady).toBeDefined();
		expect(options?.preferredWindow).toBe(window);
		const leaf = app.workspace.getLeaf("tab");
		const view = Object.create(MarkdownView.prototype) as MarkdownView;
		const content = document.createElement("div");
		content.innerHTML = '<div class="cm-content"></div>';
		Object.defineProperties(view, {
			getMode: { value: () => "source" },
			contentEl: { value: content },
		});
		Object.defineProperty(leaf, "view", { value: view });
		const editor = {
			getRange: vi.fn(() => reference.original),
			setSelection: vi.fn(),
			scrollIntoView: vi.fn(),
			posToOffset: vi.fn(() => 12),
		} as unknown as Editor;
		const coords = { top: 10, bottom: 30, left: 20, right: 40 };
		const cm = {
			coordsAtPos: vi.fn(() => coords),
			requestMeasure: vi.fn((request: { read: (view: EditorView) => typeof coords; write: (value: typeof coords) => void }) => {
				request.write(request.read(cm));
			}),
		} as unknown as EditorView;
		const findEditor = vi.mocked(editorViewOf).mockReturnValue(cm);
		vi.mocked(flashEditorLine).mockClear();
		MockNotice.notices.length = 0;

		await options!.onReady!(leaf, editor);

		expect(editor.setSelection).toHaveBeenCalledWith({ line: 1, ch: 2 }, { line: 1, ch: 27 });
		expect(editor.scrollIntoView).toHaveBeenCalledWith({
			from: { line: 1, ch: 2 }, to: { line: 1, ch: 27 },
		}, true);
		await vi.waitFor(() => expect(flashEditorLine).toHaveBeenCalledWith(
			cm, coords, expect.objectContaining({ mode: "centered", color: "var(--interactive-accent)" }),
		));
		expect(cm.coordsAtPos).toHaveBeenCalledWith(12);
		expect(MockNotice.notices).toHaveLength(0);
		findEditor.mockReturnValue(null);
	});

	it.each(["main", "pop-out"])("waits for the Markdown editor to acquire a width in the %s document", async (location) => {
		const frame = location === "pop-out" ? document.createElement("iframe") : null;
		if (frame) document.body.append(frame);
		const doc = frame?.contentDocument ?? document;
		const win = doc.defaultView!;
		const content = doc.createElement("div");
		content.innerHTML = '<div class="cm-content"></div>';
		doc.body.append(content);
		const editorContent = content.querySelector<HTMLElement>(".cm-content")!;
		let width = 0;
		editorContent.getBoundingClientRect = vi.fn(() => ({ width }) as DOMRect);
		const app = new App();
		const file = new TFile();
		const reference: LinkCache = {
			link: "page.html#hl=1", original: "[[page.html#hl=1]]",
			position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 18, offset: 18 } },
		};
		vi.mocked(openFileInLeaf).mockClear();
		await openMarkdownReference(app, file, reference, 0, 1, win);
		const leaf = app.workspace.getLeaf("tab");
		const view = Object.create(MarkdownView.prototype) as MarkdownView;
		Object.defineProperties(view, {
			getMode: { value: () => "source" },
			contentEl: { value: content },
		});
		Object.defineProperty(leaf, "view", { value: view });
		const editor = {
			getRange: vi.fn(() => reference.original),
			setSelection: vi.fn(),
			scrollIntoView: vi.fn(),
			posToOffset: vi.fn(() => 0),
		} as unknown as Editor;
		const coords = { top: 10, bottom: 30, left: 20, right: 40 };
		const cm = {
			contentDOM: editorContent,
			coordsAtPos: vi.fn(() => coords),
			requestMeasure: vi.fn((request: { read: (view: EditorView) => typeof coords; write: (value: typeof coords) => void }) => {
				request.write(request.read(cm));
			}),
		} as unknown as EditorView;
		const findEditor = vi.mocked(editorViewOf).mockReturnValue(cm);
		const overlay = doc.createElement("div");
		vi.mocked(flashEditorLine).mockImplementation(() => width ? overlay : null);
		MockNotice.notices.length = 0;

		await vi.mocked(openFileInLeaf).mock.calls[0][2]!.onReady!(leaf, editor);
		await vi.waitFor(() => expect(cm.requestMeasure).toHaveBeenCalled());
		width = 500;
		await vi.waitFor(() => expect(overlay.classList.contains("hpp-markdown-flash")).toBe(true));
		expect(MockNotice.notices).toHaveLength(0);

		vi.mocked(flashEditorLine).mockReset().mockImplementation(() => document.createElement("div"));
		findEditor.mockReturnValue(null);
		content.remove();
		frame?.remove();
	});

	it.each(["main", "pop-out"])("replaces the native file fallback in the %s document", async (location) => {
		const app = new App();
		const plugin = new TestPlugin(app, manifest);
		const popout = location === "pop-out" ? document.createElement("iframe") : null;
		if (popout) document.body.append(popout);
		const doc = popout?.contentDocument ?? document;
		const file = new TFile();
		file.path = "page.html";
		file.basename = "page";
		file.extension = "html";
		Object.defineProperty(app, "vault", {
			value: {
				cachedRead: vi.fn().mockResolvedValue("<html><body>before <b>target</b> after</body></html>"),
				getAbstractFileByPath: () => null,
			},
		});
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: () => file });
		registerHtmlHoverPreviews(plugin);

		const target = doc.createElement("a");
		doc.body.append(target);
		const parent: HoverParent = { hoverPopover: null };
		app.workspace.trigger("hover-link", {
			linktext: "page.html#q=target&p=&s=",
			sourcePath: "notes/source.md",
			targetEl: target,
			hoverParent: parent,
		});

		const hoverEl = doc.createElement("div");
		const content = doc.createElement("div");
		content.className = "file-embed mod-generic";
		content.textContent = "file fallback";
		Object.defineProperties(content, {
			empty: { value: () => content.replaceChildren() },
			removeClass: { value: (name: string) => content.classList.remove(name) },
			addClass: { value: (name: string) => content.classList.add(name) },
			createDiv: {
				value: (options: { cls: string }) => {
					const title = doc.createElement("div");
					title.className = options.cls;
					Object.defineProperties(title, {
						createSpan: {
							value: (spanOptions: { text: string }) => {
								const span = doc.createElement("span");
								span.textContent = spanOptions.text;
								title.append(span);
								return span;
							},
						},
						createEl: {
							value: (tag: string, buttonOptions: { cls: string; attr: Record<string, string> }) => {
								const button = doc.createElement(tag);
								button.className = buttonOptions.cls;
								for (const [key, value] of Object.entries(buttonOptions.attr)) button.setAttribute(key, value);
								title.append(button);
								return button;
							},
						},
					});
					content.append(title);
					return title;
				},
			},
			createEl: {
				value: (_tag: string, options: { cls: string; attr: Record<string, string> }) => {
					const frame = doc.createElement("iframe");
					frame.className = options.cls;
					for (const [key, value] of Object.entries(options.attr)) frame.setAttribute(key, value);
					content.append(frame);
					return frame;
				},
			},
		});
		hoverEl.append(content);
		const popover: HoverPopover = Object.assign(Object.create(null), { hoverEl });
		parent.hoverPopover = popover;
		doc.body.append(hoverEl);

		await vi.waitFor(() => expect(content.querySelector("iframe")).not.toBeNull());
		const frame = content.querySelector("iframe")!;
		expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
		expect(frame.srcdoc).toContain("<b>target</b>");
		expect(frame.srcdoc).toContain("script-src 'none'");
		expect(content.querySelector(".hpp-preview-title")?.textContent).toBe("page.html");
		expect(content.querySelector("button")?.getAttribute("aria-label")).toBe("Open link");
		vi.mocked(openFileInLeaf).mockClear();
		content.querySelector("button")!.click();
		expect(openFileInLeaf).toHaveBeenCalledWith(app, file, {
			eState: { subpath: "#q=target&p=&s=" },
			preferredWindow: doc.defaultView,
		});
		expect(content.textContent).not.toContain("file fallback");
		plugin.unload();
		target.remove();
		hoverEl.remove();
		popout?.remove();
	});

	it("leaves ordinary heading previews unchanged", () => {
		const app = new App();
		const plugin = new TestPlugin(app, manifest);
		const resolve = vi.fn();
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: resolve });
		registerHtmlHoverPreviews(plugin);
		const target = document.createElement("a");

		app.workspace.trigger("hover-link", {
			linktext: "page.html#heading",
			sourcePath: "notes/source.md",
			targetEl: target,
			hoverParent: { hoverPopover: null },
		});

		expect(resolve).not.toHaveBeenCalled();
		plugin.unload();
	});
});
