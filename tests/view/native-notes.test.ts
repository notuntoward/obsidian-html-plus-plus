import { describe, expect, it } from "vitest";
import { newNativeNotePosition } from "../../src/view/native-notes";

function addNote(doc: Document, rect: { left: number; top: number; width: number; height: number }): void {
	const host = doc.createElement("single-file-note");
	const panel = doc.createElement("div");
	panel.className = "note";
	panel.getBoundingClientRect = () => DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
	host.attachShadow({ mode: "open" }).append(panel);
	doc.body.append(host);
}

describe("newNativeNotePosition", () => {
	it("places a new note inside the scrolled viewport and cascades past existing notes", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(doc, "defaultView", { value: { scrollX: 0, scrollY: 1500 } });
		expect(newNativeNotePosition(doc)).toEqual({ x: 20, y: 1520 });

		addNote(doc, { left: 20, top: 20, width: 150, height: 100 });
		addNote(doc, { left: 40, top: 40, width: 150, height: 100 });
		addNote(doc, { left: 60, top: 60, width: 150, height: 100 });
		expect(newNativeNotePosition(doc)).toEqual({ x: 160, y: 1660 });
	});
});
