import { describe, expect, it } from "vitest";
import { newNativeNotePosition, reflowNativeNoteOffsets, saveNativeNoteOffset } from "../../src/view/native-notes";

function addNote(doc: Document, rect: { left: number; top: number; width: number; height: number }): void {
	const host = doc.createElement("single-file-note");
	const panel = doc.createElement("div");
	panel.className = "note";
	panel.getBoundingClientRect = () => DOMRect.fromRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
	host.attachShadow({ mode: "open" }).append(panel);
	doc.body.append(host);
}

describe("newNativeNotePosition", () => {
	it("converts the scrolled viewport position to document units at reduced zoom", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.documentElement.dataset.hppZoom = "50";
		Object.defineProperty(doc, "defaultView", { value: { scrollX: 100, scrollY: 1500 } });
		expect(newNativeNotePosition(doc)).toEqual({ x: 240, y: 3040 });
	});
	it("places a new note inside the scrolled viewport and cascades past existing notes", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(doc, "defaultView", { value: { scrollX: 0, scrollY: 1500 } });
		expect(newNativeNotePosition(doc)).toEqual({ x: 20, y: 1520 });

		addNote(doc, { left: 20, top: 20, width: 150, height: 100 });
		addNote(doc, { left: 40, top: 40, width: 150, height: 100 });
		addNote(doc, { left: 60, top: 60, width: 150, height: 100 });
		expect(newNativeNotePosition(doc)).toEqual({ x: 160, y: 1660 });
	});

	describe("native note offsets in a second document", () => {
		it("leaves hidden notes' saved offsets and CSS positions unchanged during reflow", () => {
			const doc = document.implementation.createHTMLDocument("snapshot");
			doc.documentElement.dataset.hppZoom = "50";
			const anchor = doc.createElement("p");
			anchor.dataset.singleFileNoteRefs = "1";
			anchor.getBoundingClientRect = () => DOMRect.fromRect({ x: 100, y: 200, width: 200, height: 40 });
			doc.body.append(anchor);
			const host = doc.createElement("single-file-note");
			host.dataset.noteId = "1";
			host.dataset.noteOffsetX = "500";
			host.dataset.noteOffsetY = "60";
			const panel = doc.createElement("div");
			panel.className = "note";
			panel.style.cssText = "position:absolute;left:700px;top:460px;display:none";
			host.attachShadow({ mode: "open" }).append(panel);
			doc.body.append(host);
			saveNativeNoteOffset(host);
			reflowNativeNoteOffsets(doc);
			expect(host.dataset.noteOffsetX).toBe("500");
			expect(host.dataset.noteOffsetY).toBe("60");
			expect(panel.style.left).toBe("700px");
			expect(panel.style.top).toBe("460px");
		});
		it("saves and reapplies document-unit offsets without clamping them inside the anchor", () => {
			const doc = document.implementation.createHTMLDocument("snapshot");
			doc.documentElement.dataset.hppZoom = "50";
			const anchor = doc.createElement("p");
			anchor.dataset.singleFileNoteRefs = "1";
			anchor.getBoundingClientRect = () => DOMRect.fromRect({ x: 100, y: 200, width: 200, height: 40 });
			doc.body.append(anchor);
			const host = doc.createElement("single-file-note");
			host.dataset.noteId = "1";
			const panel = doc.createElement("div");
			panel.className = "note";
			panel.style.cssText = "position:absolute;left:700px;top:460px";
			panel.getBoundingClientRect = () => DOMRect.fromRect({
				x: parseFloat(panel.style.left) * 0.5, y: parseFloat(panel.style.top) * 0.5, width: 100, height: 70,
			});
			host.attachShadow({ mode: "open" }).append(panel);
			doc.body.append(host);
			saveNativeNoteOffset(host);
			expect(host.dataset.noteOffsetX).toBe("500");
			expect(host.dataset.noteOffsetY).toBe("60");
			panel.style.left = "0px";
			panel.style.top = "0px";
			reflowNativeNoteOffsets(doc);
			expect(panel.style.left).toBe("700px");
			expect(panel.style.top).toBe("460px");
			panel.classList.add("note-moving");
			panel.style.left = "20px";
			reflowNativeNoteOffsets(doc);
			expect(panel.style.left).toBe("20px");
		});
	});
});
