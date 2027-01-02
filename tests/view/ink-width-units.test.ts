import { expect, it } from "vitest";
import { HtmlInkSession } from "../../src/view/html-ink";
import { PdfInkSession } from "../../src/view/pdf-ink";

it("keeps point-based widths consistent across defaults, tool changes and width updates", () => {
	const html = new HtmlInkSession({
		enabled: () => true,
		frame: () => null,
		zoom: () => {},
		save: async () => true,
		onToolState: () => {},
		onHistoryChange: () => {},
	});
	const pdf = new PdfInkSession({} as never, { path: "doc.pdf" } as never, {
		viewer: () => null,
		enabled: () => true,
		readStoredInk: async () => [],
		readDocumentBytes: async () => new Uint8Array(),
		save: async () => null,
		copyLink: async () => true,
		onToolState: () => {},
		onHistoryChange: () => {},
	});
	try {
		expect(html.getWidth()).toBe(1.25);
		expect(pdf.getWidth()).toBe(1.25);
		html.setWidth(2.5);
		pdf.setWidth(2.5);
		html.setPen("blue");
		pdf.setPen("blue");
		expect(html.getWidth()).toBe(2.5);
		expect(pdf.getWidth()).toBe(2.5);
		expect(html.editor.beginStroke({ x: 10, y: 10 })).toBe(true);
		expect(pdf.editor.beginStroke({ x: 10, y: 10 })).toBe(true);
		expect(html.editor.getActiveStroke()!.width).toBeCloseTo(2.5 * 96 / 72);
		expect(pdf.editor.getActiveStroke()!.width).toBe(2.5);
		html.editor.cancelStroke();
		pdf.editor.cancelStroke();

		html.setTool("marker");
		pdf.setTool("marker");
		expect(html.getWidth()).toBe(12);
		expect(pdf.getWidth()).toBe(12);
		html.setWidth(18);
		pdf.setWidth(18);
		html.setTool("select");
		pdf.setTool("select");
		html.setTool("marker");
		pdf.setTool("marker");
		expect(html.getWidth()).toBe(18);
		expect(pdf.getWidth()).toBe(18);
		expect(html.editor.beginStroke({ x: 10, y: 10 })).toBe(true);
		expect(pdf.editor.beginStroke({ x: 10, y: 10 })).toBe(true);
		expect(html.editor.getActiveStroke()!.width).toBe(24);
		expect(pdf.editor.getActiveStroke()!.width).toBe(18);
	} finally {
		html.dispose();
		pdf.dispose();
	}
});
