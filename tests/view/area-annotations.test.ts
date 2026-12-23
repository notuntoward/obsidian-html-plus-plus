import { readFileSync } from "node:fs";
import { applyBytePatches, type BytePatch } from "../../src/view/byte-patches";
import { buildAnnotationSubpath, parseAnnotationSubpath } from "commons/links";
import { describe, expect, it } from "vitest";
import {
	areaClientRect,
	areaMetadataMatches,
	captureAreaRect,
	patchAreaColor,
	patchDeleteArea,
	patchNewArea,
	readSavedAreas,
	resolveAreaMarker,
} from "../../src/view/area-annotations";

function positioned(element: HTMLElement, rect: { left: number; top: number; width: number; height: number }): void {
	Object.defineProperty(element, "offsetWidth", { configurable: true, value: rect.width });
	Object.defineProperty(element, "offsetHeight", { configurable: true, value: rect.height });
	element.getBoundingClientRect = () => new DOMRect(rect.left, rect.top, rect.width, rect.height);
}

const source = '<!doctype html><html><head></head><body><main><p>Anchor text</p></main></body></html>';

describe("saved HTML area annotations", () => {
	it("generates the synthetic SingleFile round-trip fixture exactly", () => {
		const display = new DOMParser().parseFromString(source, "text/html");
		const generated = patchNewArea(source, display, display.querySelector("p")!, {
			rect: { left: 8, top: 12, right: 58, bottom: 72 }, layoutWidth: 920, color: "yellow",
		});
		const fixture = readFileSync("tests/fixtures/area-annotation-roundtrip.html", "utf8").trim();
		expect(generated).toBe(fixture);
	});

	it("captures geometry in anchor coordinates and reapplies it at another layout width", () => {
		const anchor = document.createElement("p");
		positioned(anchor, { left: 100, top: 200, width: 200, height: 100 });
		const rect = captureAreaRect(anchor, { x: 120, y: 210 }, { x: 180, y: 250 });
		expect(rect).toEqual({ left: 20, top: 10, right: 80, bottom: 50 });
		const target = areaClientRect(anchor, { rect, layoutWidth: 800 }, 1600);
		expect(target).toMatchObject({ left: 140, top: 220, right: 260, bottom: 300, width: 120, height: 80 });
	});

	it("persists a stable marker, recolors it, and deletes it without disturbing its anchor", () => {
		const display = new DOMParser().parseFromString(source, "text/html");
		const anchor = display.querySelector("p")!;
		let created = undefined as ReturnType<typeof readSavedAreas>[number] | undefined;
		const marked = patchNewArea(source, display, anchor, {
			rect: { left: 8, top: 12, right: 58, bottom: 72 }, layoutWidth: 920, color: "yellow",
		}, (area) => { created = area; });
		expect(created).toMatchObject({ id: "1", anchor: "hpp-area-anchor-1", layoutWidth: 920, color: "yellow" });
		const markedDoc = new DOMParser().parseFromString(marked, "text/html");
		const saved = readSavedAreas(markedDoc.body);
		expect(saved).toEqual([created]);
		expect(markedDoc.querySelector("[data-hpp-area-anchor-id='hpp-area-anchor-1']")).not.toBeNull();
		const marker = markedDoc.querySelector("template.hpp-area-marker");
		expect(marker?.getAttribute("data-hpp-area-id")).toBe("1");
		expect(marker?.hasAttribute("data-singlefile-highlight-id")).toBe(false);
		expect(resolveAreaMarker(markedDoc.body, created!)).not.toBeNull();

		let recolorPatches: BytePatch[] = [];
		const recolored = patchAreaColor(marked, "1", "blue", (patches) => { recolorPatches = patches; });
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(marked), recolorPatches))).toBe(recolored);
		const recoloredBody = new DOMParser().parseFromString(recolored, "text/html").body;
		expect(readSavedAreas(recoloredBody)[0].color).toBe("blue");
		expect(resolveAreaMarker(recoloredBody, created!)).not.toBeNull();
		let deletePatches: BytePatch[] = [];
		const deleted = patchDeleteArea(recolored, "1", (patches) => { deletePatches = patches; });
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(recolored), deletePatches))).toBe(deleted);
		const deletedDoc = new DOMParser().parseFromString(deleted, "text/html");
		expect(readSavedAreas(deletedDoc.body)).toEqual([]);
		expect(deletedDoc.querySelector("[data-hpp-area-anchor-id]")).toBeNull();
		expect(deletedDoc.querySelector("p")?.textContent).toBe("Anchor text");
	});

	it("rejects missing, duplicate, or metadata-mismatched area targets", () => {
		const display = new DOMParser().parseFromString(source, "text/html");
		let created = undefined as ReturnType<typeof readSavedAreas>[number] | undefined;
		const marked = patchNewArea(source, display, display.querySelector("p")!, {
			rect: { left: 0, top: 0, right: 10, bottom: 10 }, layoutWidth: 500, color: "pink",
		}, (area) => { created = area; });
		const parsed = new DOMParser().parseFromString(marked, "text/html");
		expect(resolveAreaMarker(parsed.body, { ...created!, rect: { ...created!.rect, right: 11 } })).toBeNull();
		parsed.querySelector("[data-hpp-area-anchor-id]")?.remove();
		expect(resolveAreaMarker(parsed.body, created!)).toBeNull();

		const duplicate = new DOMParser().parseFromString(marked, "text/html");
		duplicate.body.append(duplicate.querySelector("template.hpp-area-marker")!.cloneNode(true));
		expect(resolveAreaMarker(duplicate.body, created!)).toBeNull();
	});

	it("builds and parses a versioned area link before resolving the saved crop metadata", () => {
		const display = new DOMParser().parseFromString(source, "text/html");
		let created = undefined as ReturnType<typeof readSavedAreas>[number] | undefined;
		const marked = patchNewArea(source, display, display.querySelector("p")!, {
			rect: { left: 8, top: 12, right: 58, bottom: 72 }, layoutWidth: 920, color: "yellow",
		}, (area) => { created = area; });
		const subpath = buildAnnotationSubpath({ type: "area", ...created! });
		expect(subpath).toBe("#area=1&v=1&anchor=hpp-area-anchor-1&rect=8%2C12%2C58%2C72&width=920&color=yellow");
		const parsed = parseAnnotationSubpath(subpath);
		expect(parsed).toEqual({ type: "area", ...created! });
		if (!parsed || parsed.type !== "area") throw new Error("The area subpath did not parse as an area.");
		expect(resolveAreaMarker(new DOMParser().parseFromString(marked, "text/html").body, parsed)).not.toBeNull();
	});

	it("resolves parsed crop links against real stock-resaved markup after recoloring", () => {
		const stockSource = readFileSync("tests/fixtures/stock-singlefile/area-highlight-roundtrip.html", "utf8");
		const original = new DOMParser().parseFromString(stockSource, "text/html");
		const saved = readSavedAreas(original.body)[0];
		expect(saved).toMatchObject({
			id: "1", anchor: "hpp-area-anchor-1",
			rect: { left: 8, top: 12, right: 58, bottom: 72 }, layoutWidth: 920, color: "yellow",
		});
		const marker = original.querySelector("template.hpp-area-marker");
		expect(marker?.getAttribute("data-hpp-area-id")).toBe("1");
		expect(marker?.hasAttribute("data-singlefile-highlight-id")).toBe(false);
		expect(original.querySelector('.single-file-highlight[data-singlefile-highlight-id="1"]')).not.toBeNull();
		const subpath = buildAnnotationSubpath({ type: "area", ...saved });
		const parsed = parseAnnotationSubpath(subpath);
		if (!parsed || parsed.type !== "area") throw new Error("The area subpath did not parse as an area.");
		expect(resolveAreaMarker(original.body, parsed)).not.toBeNull();

		const recolored = patchAreaColor(stockSource, saved.id, "blue");
		const recoloredBody = new DOMParser().parseFromString(recolored, "text/html").body;
		expect(resolveAreaMarker(recoloredBody, parsed)?.area.color).toBe("blue");
		const deleted = patchDeleteArea(recolored, saved.id);
		const deletedDocument = new DOMParser().parseFromString(deleted, "text/html");
		expect(resolveAreaMarker(deletedDocument.body, parsed)).toBeNull();
		expect(deletedDocument.querySelector('.single-file-highlight[data-singlefile-highlight-id="1"]')).not.toBeNull();
	});

	it("keeps area IDs independent of existing SingleFile highlight IDs", () => {
		const sourceWithHighlight = '<html><body><p><span class="single-file-highlight" data-singlefile-highlight-id="1">Existing mark</span> Anchor text</p></body></html>';
		const display = new DOMParser().parseFromString(sourceWithHighlight, "text/html");
		let created = undefined as ReturnType<typeof readSavedAreas>[number] | undefined;
		const marked = patchNewArea(sourceWithHighlight, display, display.querySelector("p")!, {
			rect: { left: 1, top: 1, right: 9, bottom: 9 }, layoutWidth: 920, color: "yellow",
		}, (area) => { created = area; });
		const parsed = new DOMParser().parseFromString(marked, "text/html");
		expect(created?.id).toBe("1");
		expect(parsed.querySelector(".single-file-highlight")?.getAttribute("data-singlefile-highlight-id")).toBe("1");
		expect(parsed.querySelector("template.hpp-area-marker")?.getAttribute("data-hpp-area-id")).toBe("1");
		expect(parsed.querySelector("template.hpp-area-marker")?.hasAttribute("data-singlefile-highlight-id")).toBe(false);
	});

	it("compares complete link crop metadata rather than accepting an ID alone", () => {
		const area = { id: "3", anchor: "a", rect: { left: 1, top: 2, right: 3, bottom: 4 }, layoutWidth: 600, color: "green" as const };
		expect(areaMetadataMatches(area, { ...area, rect: { ...area.rect, bottom: 5 } })).toBe(false);
		expect(areaMetadataMatches(area, { ...area, layoutWidth: 601 })).toBe(false);
	});
});
