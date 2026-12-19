import { describe, expect, it } from "vitest";
import { HIGHLIGHT_PALETTE } from "commons/color";
import {
	defaultPdfNotePopupRect, pdfAnnotationColor, pdfColorName, pdfNoteHideCss, pdfNoteIconPoint,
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
