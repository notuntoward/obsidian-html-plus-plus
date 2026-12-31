import { describe, expect, it } from "vitest";
import { inkPen, inkStrokePathData, type InkPoint, type InkStroke } from "commons/ink";
import {
	applyHtmlInkScale,
	ensureAnchorId,
	htmlInkAnchorOrigin,
	patchHtmlInk,
	readHtmlInkDocument,
} from "../../src/view/ink-source";

const SOURCE = "<!doctype html><html><body><p id=\"first\">First paragraph</p><p id=\"second\">Second paragraph</p></body></html>";

function parse(source: string): Document {
	return new DOMParser().parseFromString(source, "text/html");
}

function stubAnchor(anchor: HTMLElement, rect: { left: number; top: number; width: number; height: number }): void {
	Object.defineProperty(anchor, "clientLeft", { configurable: true, value: 0 });
	Object.defineProperty(anchor, "clientTop", { configurable: true, value: 0 });
	Object.defineProperty(anchor, "clientWidth", { configurable: true, value: rect.width });
	Object.defineProperty(anchor, "clientHeight", { configurable: true, value: rect.height });
	anchor.getBoundingClientRect = () => ({
		left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height,
		width: rect.width, height: rect.height, x: rect.left, y: rect.top, toJSON: () => ({}),
	}) as DOMRect;
}

function stroke(lines: InkPoint[][], overrides: Partial<InkStroke> = {}): InkStroke {
	return {
		id: "ink-1", lines, color: inkPen("blue").rgb, width: 2, colorName: "blue", page: 1, ...overrides,
	};
}

const documentLine: InkPoint[] = [
	{ x: 30, y: 20, pressure: 0.25 },
	{ x: 60, y: 25, pressure: 0.75 },
	{ x: 100, y: 18, pressure: 1 },
];

describe("HTML ink source format", () => {
	it("writes script-free inline SVG inside the anchor and round-trips it to document coordinates", () => {
		const displayDoc = parse(SOURCE);
		const anchor = displayDoc.getElementById("first")!;
		stubAnchor(anchor, { left: 20, top: 30, width: 200, height: 30 });
		const item = stroke([documentLine]);
		const origin = htmlInkAnchorOrigin(anchor);
		expect(origin).toEqual({ x: 20, y: 60, width: 200 });
		const updated = patchHtmlInk(SOURCE, displayDoc, [{ stroke: item, anchor }]);
		expect(updated).toContain('data-hpp-ink-id="ink-1"');
		expect(updated).toContain('data-hpp-ink-anchor="hpp-ink-anchor-1"');
		expect(updated).not.toContain("<script");
		expect(updated).toContain("<p id=\"second\">Second paragraph</p>");

		const reparsed = parse(updated);
		const svg = reparsed.querySelector("svg.hpp-ink") as SVGSVGElement;
		expect(svg.parentElement?.id).toBe("first");
		expect(svg.dataset.hppInkColor).toBe("#1f5fd1");
		expect(svg.dataset.hppInkWidth).toBe("2");
		expect(svg.dataset.hppInkLayoutWidth).toBe("200");
		const relative = documentLine.map((point) => ({ ...point, x: point.x - 20, y: point.y - 60 }));
		expect(svg.querySelector("path")?.getAttribute("d")).toBe(inkStrokePathData({ lines: [relative], width: 2 }));
		expect(svg.getAttribute("style")).toContain("position:absolute");
		expect(svg.getAttribute("style")).not.toContain("left:");
		expect(svg.getAttribute("style")).not.toContain("top:");

		const savedAnchor = reparsed.getElementById("first")!;
		stubAnchor(savedAnchor, { left: 20, top: 30, width: 200, height: 30 });
		const read = readHtmlInkDocument(reparsed, window);
		expect(read.strokes).toHaveLength(1);
		expect(read.strokes[0].id).toBe("ink-1");
		expect(read.strokes[0].color).toEqual(expect.arrayContaining([expect.closeTo(inkPen("blue").rgb[0], 2)]));
		expect(read.strokes[0].width).toBeCloseTo(2, 2);
		expect(read.strokes[0].lines[0][0].x).toBeCloseTo(30, 2);
		expect(read.strokes[0].lines[0][0].y).toBeCloseTo(20, 2);
		expect(read.strokes[0].lines[0][0].pressure).toBeCloseTo(0.25, 2);
		expect(read.strokes[0].lines[0][1].pressure).toBeCloseTo(0.75, 2);
		expect(read.anchors.get("ink-1")?.anchorId).toBe("hpp-ink-anchor-1");
	});

	it("persists marker multiply blending and restores it when reopening saved HTML", () => {
		const displayDoc = parse(SOURCE);
		const anchor = displayDoc.getElementById("first")!;
		stubAnchor(anchor, { left: 20, top: 30, width: 200, height: 30 });
		const marker = stroke([documentLine], {
			width: 12, opacity: 0.35,
			...( { blendMode: "multiply" } as object ),
		});
		const updated = patchHtmlInk(SOURCE, displayDoc, [{ stroke: marker, anchor }]);
		const reopened = parse(updated);
		const svg = reopened.querySelector<SVGSVGElement>("svg.hpp-ink")!;
		expect(svg.getAttribute("data-hpp-ink-blend-mode")).toBe("multiply");
		expect(svg.querySelector("path")?.getAttribute("style")).toContain("mix-blend-mode:multiply");
		stubAnchor(reopened.getElementById("first")!, { left: 20, top: 30, width: 200, height: 30 });
		const restored = readHtmlInkDocument(reopened, window).strokes[0];
		expect((restored as InkStroke & { blendMode?: string }).blendMode).toBe("multiply");
	});

	it("replaces prior SVG ink without touching unrelated markup", () => {
		const displayDoc = parse(SOURCE);
		const first = displayDoc.getElementById("first")!;
		const second = displayDoc.getElementById("second")!;
		stubAnchor(first, { left: 20, top: 30, width: 200, height: 30 });
		stubAnchor(second, { left: 20, top: 70, width: 200, height: 30 });
		const one = patchHtmlInk(SOURCE, displayDoc, [{ stroke: stroke([documentLine]), anchor: first }]);
		expect(one.match(/data-hpp-ink-id=/g)).toHaveLength(1);
		const moved = stroke([documentLine.map((point) => ({ ...point, x: point.x + 100 }))], {
			color: inkPen("red").rgb, colorName: "red", width: 3,
		});
		const two = patchHtmlInk(one, displayDoc, [
			{ stroke: moved, anchor: first },
			{ stroke: stroke([[{ x: 40, y: 50 }, { x: 70, y: 55 }]], { id: "ink-2" }), anchor: second },
		]);
		expect(two.match(/data-hpp-ink-id=/g)).toHaveLength(2);
		const parsed = parse(two);
		expect(parsed.querySelectorAll("p")).toHaveLength(2);
		expect(parsed.querySelectorAll("svg.hpp-ink")).toHaveLength(2);
		expect(parsed.querySelector('#first svg.hpp-ink')?.getAttribute("data-hpp-ink-color")).toBe("#cf2e2e");
		expect(parsed.querySelector('#first svg.hpp-ink')?.getAttribute("data-hpp-ink-width")).toBe("3");
		expect(parsed.querySelector('#second svg.hpp-ink')?.getAttribute("data-hpp-ink-id")).toBe("ink-2");
		expect(parsed.querySelector("#first")?.textContent).toBe("First paragraph");
	});

	it("scales saved ink with its anchor width after reflow", () => {
		const displayDoc = parse(SOURCE);
		const anchor = displayDoc.getElementById("first")!;
		stubAnchor(anchor, { left: 20, top: 30, width: 200, height: 30 });
		const updated = patchHtmlInk(SOURCE, displayDoc, [{ stroke: stroke([documentLine]), anchor }]);
		const reparsed = parse(updated);
		const saved = reparsed.getElementById("first")!;
		stubAnchor(saved, { left: 20, top: 30, width: 400, height: 30 });
		const read = readHtmlInkDocument(reparsed, window);
		expect(read.strokes[0].lines[0][0].x).toBeCloseTo(20 + 10 * 2, 2);
		expect(read.strokes[0].width).toBeCloseTo(4, 2);
		const svg = reparsed.querySelector("svg.hpp-ink") as SVGSVGElement;
		expect(svg.style.transform).toBe("scale(2)");
		stubAnchor(saved, { left: 20, top: 30, width: 100, height: 30 });
		applyHtmlInkScale(saved, 200, svg);
		expect(svg.style.transform).toBe("scale(0.5)");
	});

	it("assigns unique anchor ids and preserves pressure encoding safety", () => {
		const displayDoc = parse(SOURCE);
		const first = displayDoc.getElementById("first")!;
		const second = displayDoc.getElementById("second")!;
		expect(ensureAnchorId(displayDoc, first)).toBe("hpp-ink-anchor-1");
		expect(ensureAnchorId(displayDoc, first)).toBe("hpp-ink-anchor-1");
		expect(ensureAnchorId(displayDoc, second)).toBe("hpp-ink-anchor-2");
	});
});
