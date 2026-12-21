import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { HIGHLIGHT_PALETTE } from "commons/color";
import { MockNotice } from "commons/testing/obsidian-mock";
import {
	defaultPdfNotePopupRect, pdfAnnotationColor, pdfColorName, pdfNoteHideCss, pdfNoteIconPoint, PdfNotesController,
} from "../src/view/pdf-notes";

const LETTER = [0, 0, 612, 792];

describe("PDF note geometry", () => {
	it("opens a new card at the anchor's top, against the page's right edge", () => {
		expect(defaultPdfNotePopupRect([100, 500, 300, 540], LETTER)).toEqual([404, 430, 604, 540]);
	});

	it("keeps a card for an anchor near the page bottom on the page", () => {
		expect(defaultPdfNotePopupRect([100, 20, 300, 50], LETTER)).toEqual([404, 0, 604, 110]);
	});

	it("draws the icon other annotators show just right of the block's first line, within the page", () => {
		expect(pdfNoteIconPoint([100, 500, 300, 540], LETTER)).toEqual([310, 530]);
		expect(pdfNoteIconPoint([100, 500, 605, 540], LETTER)).toEqual([602, 530]);
	});
});

describe("PDF.js note chrome hiding", () => {
	it("hides PDF.js's popup for every managed note and its icon only for unlinked notes", () => {
		const css = pdfNoteHideCss("[data-x]", [
			{ id: "12R", linked: false, popupId: "13R" },
			{ id: "20R", linked: true },
		]);
		expect(css).toContain('[data-x] .popupWrapper[data-annotation-id="12R"] { display: none !important; }');
		expect(css).toContain('[data-x] section.popupAnnotation[data-annotation-id="13R"] { display: none !important; }');
		expect(css).toContain('[data-x] section.textAnnotation[data-annotation-id="12R"] { visibility: hidden');
		expect(css).toContain('[data-x] section.popupAnnotation[aria-controls~="pdfjs_internal_id_20R"]');
		expect(css).not.toContain('textAnnotation[data-annotation-id="20R"]');
	});

	it("escapes annotation ids inside attribute selectors", () => {
		expect(pdfNoteHideCss("s", [{ id: 'a"b', linked: true }])).toContain('[data-annotation-id="a\\"b"]');
	});
});

describe("PDF note colors", () => {
	it("round-trips every palette color through the PDF /C value", () => {
		for (const { name } of HIGHLIGHT_PALETTE) {
			expect(pdfColorName(pdfAnnotationColor(name))).toBe(name);
		}
	});

	it("has no category for a missing or malformed color", () => {
		expect(pdfColorName(undefined)).toBeUndefined();
		expect(pdfColorName([1, 0])).toBeUndefined();
	});
});

describe("PDF figure clipboard", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	function fixture(width: number, height: number, annotationCanvas = false) {
		vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
		vi.stubGlobal("ClipboardItem", class {
			constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
		});
		const write = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { write } });
		const contentEl = document.createElement("div");
		contentEl.innerHTML = `<div class="pdf-viewer-container"><div class="page">${annotationCanvas
			? '<canvas class="annotationContent"></canvas>' : ""}<div class="canvasWrapper"><canvas></canvas></div></div></div>`;
		const page = contentEl.querySelector<HTMLElement>(".page")!;
		vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 400));
		const canvas = page.querySelector<HTMLCanvasElement>(".canvasWrapper > canvas")!;
		canvas.width = width;
		canvas.height = height;
		vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 400));
		const drawImage = vi.fn<(...args: unknown[]) => void>();
		const context: Partial<CanvasRenderingContext2D> = { drawImage };
		vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as CanvasRenderingContext2D);
		const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"])));
		const controller = new PdfNotesController({
			app: new App(), contentEl, filePath: () => "Figure.pdf", editable: () => true,
			pdfDocument: () => null,
			viewer: () => ({ getPageView: () => ({
				div: page, viewport: {
					width: 800, height: 400,
					convertToViewportRectangle: (rect) => rect,
					convertToPdfPoint: (x, y) => [x, y],
				},
			}) }),
			readNotes: async () => [], save: async () => null, noteColor: () => "yellow",
			colorLabel: (color) => color, flashSetting: () => "both", flashUnlinkedNoteOnHover: () => true,
			tintOpenAnchor: () => false, flashHighlight() {}, copyLink() {},
			clipboard: { copy: async () => true, paste: async () => null },
			beforePlacement() {}, placementChanged() {},
		});
		MockNotice.notices.length = 0;
		return { controller, canvas, drawImage, encode, write };
	}

	it("ignores annotation canvases preceding the rendered page canvas", async () => {
		const { controller, canvas, drawImage, write } = fixture(800, 400, true);
		try {
			await controller.copyImage(1, { kind: "image", index: 0, rect: [0, 0, 800, 400], text: "", size: 400 });
			expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 800, 400, 0, 0, 800, 400);
			expect(write).toHaveBeenCalledOnce();
		} finally { controller.dispose(); }
	});

	it("bounds the copied bitmap before drawing or encoding", async () => {
		const { controller, canvas, drawImage, encode, write } = fixture(8000, 4000);
		try {
			await controller.copyImage(1, { kind: "image", index: 0, rect: [0, 0, 800, 400], text: "", size: 400 });
			expect(drawImage).toHaveBeenCalledWith(canvas, 0, 0, 8000, 4000, 0, 0, 4096, 2048);
			expect(encode).toHaveBeenCalledOnce();
			expect(write).toHaveBeenCalledOnce();
		} finally { controller.dispose(); }
	});

	it("reports an unrendered page instead of allocating or encoding a crop", async () => {
		const { controller, canvas, drawImage, encode, write } = fixture(800, 400);
		vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect());
		try {
			await controller.copyImage(1, { kind: "image", index: 0, rect: [0, 0, 800, 400], text: "", size: 400 });
			expect(drawImage).not.toHaveBeenCalled();
			expect(encode).not.toHaveBeenCalled();
			expect(write).not.toHaveBeenCalled();
			expect(MockNotice.notices.at(-1)?.message).toContain("The PDF page canvas is not ready.");
		} finally { controller.dispose(); }
	});
});
