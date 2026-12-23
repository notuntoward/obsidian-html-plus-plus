import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { HIGHLIGHT_PALETTE } from "commons/color";
import { MockNotice } from "commons/testing/obsidian-mock";
import {
	defaultPdfNotePopupRect, pdfAnnotationColor, pdfColorName, pdfNoteIconPoint, PdfNotesController, syncPdfNoteVisibility,
	type PdfNotesDocument,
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

describe("PDF.js managed annotation visibility", () => {
	it("hides only managed popups and unlinked icons, including after PDF.js rerenders", () => {
		const root = document.createElement("div");
		root.innerHTML = '<section class="popupAnnotation" aria-controls="pdfjs_internal_id_12R"></section>' +
			'<section class="popupAnnotation" data-annotation-id="13R"></section>' +
			'<div class="popupWrapper" data-annotation-id="12R"></div>' +
			'<section class="textAnnotation" data-annotation-id="12R"></section>' +
			'<section class="textAnnotation" data-annotation-id="20R"></section>' +
			'<div class="popupWrapper" data-annotation-id="unmanaged"></div>';
		const notes = [{ id: "12R", linked: false, popupId: "13R" }, { id: "20R", linked: true }];
		syncPdfNoteVisibility(root, notes);
		expect(root.querySelectorAll(".hpp-pdf-hidden-popup")).toHaveLength(3);
		expect(root.querySelectorAll(".hpp-pdf-hidden-icon")).toHaveLength(1);
		expect(root.querySelector('[data-annotation-id="20R"]')?.classList.contains("hpp-pdf-hidden-icon")).toBe(false);
		const late = root.appendChild(document.createElement("div"));
		late.className = "popupWrapper";
		late.dataset.annotationId = "20R";
		syncPdfNoteVisibility(root, notes);
		expect(late.classList.contains("hpp-pdf-hidden-popup")).toBe(true);
		const unusual = root.appendChild(document.createElement("div"));
		unusual.className = "popupWrapper";
		unusual.dataset.annotationId = 'a"b\\c';
		syncPdfNoteVisibility(root, [{ id: 'a"b\\c', linked: false }]);
		expect(unusual.classList.contains("hpp-pdf-hidden-popup")).toBe(true);
		expect(late.classList.contains("hpp-pdf-hidden-popup")).toBe(false);
		syncPdfNoteVisibility(root, []);
		expect(root.querySelectorAll(".hpp-pdf-hidden-popup, .hpp-pdf-hidden-icon")).toHaveLength(0);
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

	function fixture(width: number, height: number, annotationCanvas = false, pdfDocument?: PdfNotesDocument) {
		let triggerResize = (): void => undefined;
		vi.stubGlobal("ResizeObserver", class {
			constructor(callback: ResizeObserverCallback) { triggerResize = () => callback([], this); }
			observe() {} unobserve() {} disconnect() {}
		});
		vi.stubGlobal("ClipboardItem", class {
			constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
		});
		const write = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { clipboard: { write } });
		const contentEl = document.createElement("div");
		contentEl.innerHTML = `<div class="pdf-viewer-container"><div class="page" data-page-number="1">${annotationCanvas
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
			pdfDocument: () => pdfDocument ?? null,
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
		return { controller, page, canvas, drawImage, encode, write, triggerResize };
	}

	it("does not scan hidden PDF pages, but scans them when the viewer becomes visible", async () => {
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frames.push(callback); return frames.length; });
		const getPage = vi.fn(async () => ({ getTextContent: async () => ({ items: [] }) }));
		const { controller, page, triggerResize } = fixture(800, 400, false, { getPage });
		Object.defineProperty(page, "instanceOf", { value: (type: typeof Element) => page instanceof type });
		const scroller = page.closest<HTMLElement>(".pdf-viewer-container")!;
		const bounds = vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect());
		try {
			frames.shift()?.(0);
			await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
			expect(getPage, "hidden PDF pages should not be scanned").not.toHaveBeenCalled();
			bounds.mockReturnValue(new DOMRect(0, 0, 800, 400));
			triggerResize();
			frames.shift()?.(0);
			await vi.waitFor(() => expect(getPage).toHaveBeenCalledWith(1));
		} finally { controller.dispose(); }
	});

	it("keeps the UI responsive while detecting a dense PDF figure", async () => {
		vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
		const count = 10_000;
		const argsArray = Array.from({ length: count }, (_, index) => {
			const x = (index % 120) * 0.25;
			const y = Math.floor(index / 120) * 0.25;
			return [22, [], [x, y, x + 5, y + 5]];
		});
		const pdfDocument: PdfNotesDocument = { getPage: async () => ({
			getTextContent: async () => ({ items: [] }),
			getOperatorList: async () => ({ fnArray: new Uint8Array(count).fill(91), argsArray }),
		}) };
		const { controller, page } = fixture(800, 400, false, pdfDocument);
		Object.defineProperty(page, "instanceOf", { value: (type: typeof Element) => page instanceof type });
		try {
			expect(controller.imageBlocksPending(0, 0, page)).toBe(true);
			const start = performance.now();
			await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
			expect(performance.now() - start, "PDF figure detection blocked the UI timer").toBeLessThan(750);
			await vi.waitFor(() => expect(controller.imageBlocksPending(0, 0, page)).toBe(false), { timeout: 10_000 });
		} finally { controller.dispose(); }
	}, 20_000);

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
