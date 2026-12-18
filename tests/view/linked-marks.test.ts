import { describe, expect, it, vi } from "vitest";
import { LinkedMarksLayer } from "../../src/view/linked-marks";

function snapshotDocument(scrollY = 0): Document {
	const doc = document.implementation.createHTMLDocument("snapshot");
	doc.body.innerHTML = "<p>first line second line</p><p>other</p>";
	const win = {
		scrollX: 0,
		scrollY,
		requestAnimationFrame: vi.fn(() => 1),
		cancelAnimationFrame: vi.fn(),
		ResizeObserver: class { observe() {} disconnect() {} },
		CSSStyleSheet: class { replaceSync() {} },
	};
	Object.defineProperty(doc, "defaultView", { value: win });
	return doc;
}

function rangeWithRects(doc: Document, rects: DOMRect[]): Range {
	const range = doc.createRange();
	Object.defineProperty(range, "getClientRects", { value: () => rects });
	return range;
}

function marks(doc: Document): HTMLElement[] {
	const host = doc.querySelector<HTMLElement>("[data-hpp-linked-marks]");
	return Array.from(host?.shadowRoot?.querySelectorAll<HTMLElement>(".commons-linked-mark") ?? []);
}

describe("linked highlight marks in a snapshot", () => {
	it("marks only the final visible fragment, in document coordinates", () => {
		const doc = snapshotDocument(200);
		const layer = new LinkedMarksLayer(doc);
		layer.paint([{
			range: rangeWithRects(doc, [new DOMRect(10, 20, 300, 16), new DOMRect(10, 40, 120, 16), new DOMRect(0, 0, 0, 0)]),
			color: "#ffd400",
		}]);
		const [mark, ...rest] = marks(doc);
		expect(rest).toHaveLength(0);
		expect(mark?.style.left).toBe("130px");
		expect(mark?.style.top).toBe("240px");
	});

	it("is excluded from snapshot UI handling and toggles visibility without repainting", () => {
		const doc = snapshotDocument();
		const layer = new LinkedMarksLayer(doc);
		layer.paint([{ range: rangeWithRects(doc, [new DOMRect(0, 0, 10, 10)]), color: "#ffd400" }]);
		const host = doc.querySelector<HTMLElement>("[data-hpp-linked-marks]");
		expect(host?.hasAttribute("data-hpp-ui")).toBe(true);
		const before = marks(doc)[0];
		layer.setVisibility(false, true);
		expect(host?.classList.contains("commons-linked-marks-revealed")).toBe(true);
		expect(host?.classList.contains("commons-linked-marks-shown")).toBe(false);
		expect(marks(doc)[0]).toBe(before);
		layer.clear();
		expect(doc.querySelector("[data-hpp-linked-marks]")).toBeNull();
	});
});
