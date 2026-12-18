import { describe, expect, it } from "vitest";
import { reflowNativeNoteOffsets, saveNativeNoteOffset } from "../../src/view/native-notes";

describe("native note geometry", () => {
	it("measures every anchored note before moving any note panels", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		const firstAnchor = doc.createElement("p");
		firstAnchor.dataset.singleFileNoteRefs = "1";
		firstAnchor.getBoundingClientRect = () => DOMRect.fromRect({ x: 100, y: 120, width: 20, height: 20 });
		const firstHost = doc.createElement("single-file-note");
		firstHost.dataset.noteId = "1";
		firstHost.dataset.noteOffsetX = "10";
		firstHost.dataset.noteOffsetY = "20";
		const firstPanel = doc.createElement("div");
		firstPanel.className = "note";
		firstPanel.style.cssText = "position:absolute;left:0px;top:0px";
		firstPanel.getBoundingClientRect = () => DOMRect.fromRect({
			x: Number.parseFloat(firstPanel.style.left), y: Number.parseFloat(firstPanel.style.top), width: 30, height: 20,
		});
		firstHost.attachShadow({ mode: "open" }).append(firstPanel);

		const secondAnchor = doc.createElement("p");
		secondAnchor.dataset.singleFileNoteRefs = "2";
		secondAnchor.getBoundingClientRect = () => {
			expect(firstPanel.style.left, "the first panel must not move until all anchors are measured").toBe("0px");
			return DOMRect.fromRect({ x: 200, y: 220, width: 20, height: 20 });
		};
		const secondHost = doc.createElement("single-file-note");
		secondHost.dataset.noteId = "2";
		secondHost.dataset.noteOffsetX = "5";
		secondHost.dataset.noteOffsetY = "15";
		const secondPanel = doc.createElement("div");
		secondPanel.className = "note";
		secondPanel.style.cssText = "position:absolute;left:0px;top:0px";
		secondPanel.getBoundingClientRect = () => DOMRect.fromRect({
			x: Number.parseFloat(secondPanel.style.left), y: Number.parseFloat(secondPanel.style.top), width: 30, height: 20,
		});
		secondHost.attachShadow({ mode: "open" }).append(secondPanel);
		doc.body.append(firstAnchor, firstHost, secondAnchor, secondHost);

		reflowNativeNoteOffsets(doc);

		expect(firstPanel.style.left).toBe("110px");
		expect(firstPanel.style.top).toBe("140px");
		expect(secondPanel.style.left).toBe("205px");
		expect(secondPanel.style.top).toBe("235px");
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
