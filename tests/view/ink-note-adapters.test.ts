import { App, FileView, type WorkspaceLeaf } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import type { InkStroke } from "commons/ink";
import { collectLinkOccurrences } from "commons/links";
import { discoverPdfBacklinks } from "commons/pdf";
import { openMarkdownReferenceSource } from "../../src/view/hover-preview";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS } from "../../src/main";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { patchMoveNoteAnchor, patchNewNote, patchNoteText } from "../../src/view/annotation-patches";

vi.mock("commons/links", async (original) => ({
	...await original<typeof import("commons/links")>(), collectLinkOccurrences: vi.fn(() => []),
}));
vi.mock("commons/pdf", async (original) => ({
	...await original<typeof import("commons/pdf")>(), discoverPdfBacklinks: vi.fn(() => ({ resolved: [], unresolved: [], ambiguous: [] })),
}));
vi.mock("../../src/view/hover-preview", async (original) => ({
	...await original<typeof import("../../src/view/hover-preview")>(), openMarkdownReferenceSource: vi.fn(),
}));

const stroke = (id: string): InkStroke => ({
	id, page: 2, saved: true, lines: [[{ x: 1, y: 1 }, { x: 2, y: 2 }]], color: [0, 0, 0], width: 1,
});
const reference = { original: "[[test#ink=a]]", position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 20, offset: 20 } } };

describe("ink note adapters", () => {
	it("persists sorted whole-drawing metadata and native note text on the saved HTML anchor", () => {
		const source = '<html><head></head><body><p data-hpp-ink-anchor="anchor">Text<svg data-hpp-ink-id="a"></svg></p></body></html>';
		const display = new DOMParser().parseFromString(source, "text/html");
		Object.defineProperty(display, "defaultView", { value: window });
		const result = patchNewNote(source, display, undefined, undefined, undefined, display.querySelector("p")!,
			undefined, "yellow", ["b", "a", "a"]);
		const reopened = new DOMParser().parseFromString(patchNoteText(result, "1", "Drawing note"), "text/html");
		expect(reopened.querySelector("single-file-note")?.getAttribute("data-hpp-ink-ids")).toBe("a b");
		expect(reopened.querySelector("p")?.getAttribute("data-single-file-note-refs")).toBe("1");
		expect(reopened.querySelector("svg")?.hasAttribute("data-single-file-note-refs")).toBe(false);
		expect(reopened.querySelector("template")?.content.querySelector("textarea")?.textContent).toBe("Drawing note");
		Object.defineProperty(reopened, "defaultView", { value: window });
		const moved = patchMoveNoteAnchor(patchNoteText(result, "1", "Drawing note"), reopened, "1", reopened.querySelector("p")!);
		expect(new DOMParser().parseFromString(moved, "text/html").querySelector("single-file-note")?.getAttribute("data-hpp-ink-ids")).toBe("a b");
		expect(() => patchNewNote(source, display, undefined, undefined, undefined, display.querySelector("p")!,
			undefined, "yellow", ['a" unsafe'])).toThrow("ink");
	});

	it("wires HTML callbacks to create once, reopen, copy note and distinct matching Markdown sources", async () => {
		const app = new App();
		app.metadataCache.resolvedLinks = {};
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		let source = '<html><head></head><body><p data-hpp-ink-anchor="anchor">Text<svg data-hpp-ink-id="a"></svg><svg data-hpp-ink-id="b"></svg></p></body></html>';
		doc.body.innerHTML = new DOMParser().parseFromString(source, "text/html").body.innerHTML;
		doc.querySelectorAll("svg").forEach((svg) => svg.remove());
		const view = new HtmlPlusPlusView(app.workspace.getLeaf("tab"), { settings: { linkTemplate: "{{link}}" } });
		view.app = app;
		view["sourceHtml"] = source;
		Object.defineProperty(view, "file", { configurable: true, value: { path: "test.html" } });
		view["frame"] = frame;
		view["frameReady"] = true;
		const focus = vi.spyOn(view as unknown as { focusNativeNote(id: string): Promise<void> }, "focusNativeNote").mockResolvedValue(undefined);
		const copy = vi.spyOn(view as unknown as { copyNativeNoteLink(id: string): Promise<void> }, "copyNativeNoteLink").mockResolvedValue(undefined);
		view["saveNativeEditor"] = vi.fn(async (transform) => {
			source = transform(source, () => {});
			view["sourceHtml"] = source;
			doc.body.innerHTML = new DOMParser().parseFromString(source, "text/html").body.innerHTML;
			return true;
		});
		vi.mocked(collectLinkOccurrences).mockReturnValue([
			{ destination: { path: "test.html" }, source: { path: "linked.md" }, subpath: "#ink=a&strokes=a,b", reference, occurrence: 0, matchCount: 1 },
			{ destination: { path: "test.html" }, source: { path: "linked.md" }, subpath: "#ink=b", reference, occurrence: 1, matchCount: 1 },
			{ destination: { path: "test.html" }, source: { path: "other.md" }, subpath: "#ink=other", reference, occurrence: 0, matchCount: 1 },
		] as never);
		try {
			const copyDrawing = vi.spyOn(view as unknown as { copyAnnotationLink(...args: unknown[]): Promise<boolean> }, "copyAnnotationLink").mockResolvedValue(true);
			view["ensureHtmlInk"]();
			const callbacks = view["htmlInk"]!["callbacks"];
			await callbacks.copyLink!(["b", "a"], "destination");
			expect(copyDrawing).toHaveBeenCalledWith("#ink=a&strokes=a%2Cb", "Ink annotation", "yellow", "a", "destination");
			const actions = await callbacks.annotationActions!([stroke("b"), stroke("a")]);
			expect(actions.noteLabel).toBe("Add note");
			expect(actions.linkingNotes?.map((note) => note.path)).toEqual(["linked.md"]);
			actions.note();
			await vi.waitFor(() => expect(focus).toHaveBeenCalledWith("1"));
			const existing = await callbacks.annotationActions!([stroke("a"), stroke("b")]);
			expect(existing.noteLabel).toBe("Note");
			existing.note();
			existing.copyNote!();
			existing.linkingNotes![0].open();
			await vi.waitFor(() => expect(copy).toHaveBeenCalledWith("1"));
			expect(view["saveNativeEditor"]).toHaveBeenCalledTimes(1);
			expect(openMarkdownReferenceSource).toHaveBeenCalledWith(app, expect.objectContaining({ sourcePath: "linked.md" }), view.contentEl.ownerDocument.defaultView);
		} finally { view["htmlInk"]?.dispose(); frame.remove(); }
	});

	it("uses PDF object IDs, reads Ink Contents and opens only distinct matching sources", async () => {
		const app = new App();
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus" } as never);
		plugin.settings = { ...DEFAULT_SETTINGS, pdfDirectEditing: true };
		const content = document.createElement("div");
		const view = Object.create(FileView.prototype);
		Object.defineProperties(view, {
			file: { value: { path: "test.pdf" } }, contentEl: { value: content },
			pdfViewer: { value: { currentScale: 1, pdfDocument: { numPages: 2, getPage: async () => ({ getAnnotations: async () => [{ id: "1R", subtype: "Ink", contentsObj: { str: "Saved drawing note" } }] }) } } },
		});
		const leaf = { view } as WorkspaceLeaf;
		const edit = vi.spyOn(plugin as unknown as { editPdfAnnotationContents(...args: unknown[]): Promise<void> }, "editPdfAnnotationContents").mockResolvedValue(undefined);
		vi.mocked(discoverPdfBacklinks).mockReturnValue({ resolved: [
			{ sourcePath: "linked.md", subpath: "#page=2&annotation=2R&strokes=1R,2R", reference, occurrence: 0, matchCount: 1 },
			{ sourcePath: "linked.md", subpath: "#page=2&annotation=1R", reference, occurrence: 1, matchCount: 1 },
			{ sourcePath: "other.md", subpath: "#page=1&annotation=1R", reference, occurrence: 0, matchCount: 1 },
		], unresolved: [], ambiguous: [] } as never);
		const readContents = vi.spyOn(plugin as unknown as { readPdfInkAnnotationContents(...args: unknown[]): Promise<{ contents: string; expectedHash: string }> },
			"readPdfInkAnnotationContents").mockResolvedValue({ contents: "Saved drawing note", expectedHash: "hash" });
		const actions = await plugin.pdfInkAnnotationActions(leaf, [stroke("2R"), stroke("1R")]);
		const copy = vi.spyOn(plugin as unknown as { copyPdfHighlightLink(...args: unknown[]): Promise<boolean> }, "copyPdfHighlightLink").mockResolvedValue(true);
		expect(actions.noteLabel).toBe("Note");
		expect(actions.linkingNotes?.map((note) => note.path)).toEqual(["linked.md"]);
		actions.note();
		expect(edit).toHaveBeenCalledWith(leaf, 2, "1R", true);
		actions.copyNote!();
		actions.linkingNotes![0].open();
		expect(copy).toHaveBeenCalledWith(document, view.file, "#page=2&annotation=1R&strokes=1R,2R", "Saved drawing note");
		expect(openMarkdownReferenceSource).toHaveBeenCalledWith(app, expect.objectContaining({ sourcePath: "linked.md" }), document.defaultView);
		readContents.mockResolvedValue({ contents: "", expectedHash: "hash" });
		const empty = await plugin.pdfInkAnnotationActions(leaf, [stroke("1R")]);
		expect(empty.noteLabel).toBe("Add note");
		expect(empty.copyNote).toBeUndefined();
		expect(empty.linkingNotes).toHaveLength(1);
	});
});
