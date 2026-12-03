import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { patchHighlight, patchNewNote, patchNoteText } from "../../src/view/annotation-patches";

// Real files from the live Phase 4 round trip: HTML++ wrote the first file, then the stock SingleFile
// extension opened and re-saved it. Refresh both only when stock SingleFile changes its format.
const fixture = (name: string): string =>
	readFileSync(resolve("tests", "fixtures", "stock-singlefile", name), "utf8");
const written = fixture("htmlpp-written.html");
const stockResaved = fixture("stock-resaved.html");

const inventory = (source: string) => {
	const doc = new DOMParser().parseFromString(source, "text/html");
	return {
		highlights: Array.from(doc.querySelectorAll("[data-singlefile-highlight-id]")).map((element) => [
			element.getAttribute("data-singlefile-highlight-id"),
			Array.from(element.classList).filter((name) => /^single-file-highlight-/.test(name)).join(" "),
		]),
		noteRefs: Array.from(doc.querySelectorAll("[data-single-file-note-refs]"))
			.map((element) => element.getAttribute("data-single-file-note-refs")),
		notes: Array.from(doc.querySelectorAll("template"))
			.flatMap((template) => Array.from(template.content.querySelectorAll("textarea")))
			.map((textarea) => textarea.textContent),
	};
};

describe("stock SingleFile round trip", () => {
	it("keeps every HTML++ annotation when stock SingleFile re-saves HTML++ output", () => {
		const before = inventory(written);
		expect(before.highlights.length).toBeGreaterThan(0);
		expect(before.notes.length).toBe(2);
		expect(inventory(stockResaved)).toEqual(before);
	});

	it("patches a stock re-save byte-precisely", () => {
		const recolored = patchHighlight(stockResaved, "1", "pink");
		expect(recolored).toBe(stockResaved.replace(
			'class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id=1',
			'class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id=1',
		));
		expect(patchNoteText(recolored, "1", "Edited after stock save"))
			.toBe(recolored.replace(">HTML++ round-trip note<", ">Edited after stock save<"));
		const withNote = patchNewNote(recolored, document);
		expect(inventory(withNote).notes).toHaveLength(3);
		expect(inventory(withNote).highlights).toEqual(inventory(recolored).highlights);
	});
});
