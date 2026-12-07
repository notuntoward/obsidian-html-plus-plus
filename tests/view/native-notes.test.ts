import { describe, expect, it } from "vitest";
import { reflowNativeNoteOffsets, saveNativeNoteOffset } from "../../src/view/native-notes";

describe("native note geometry", () => {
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
