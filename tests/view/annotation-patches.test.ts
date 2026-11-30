import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	patchDeleteNote,
	patchHighlight,
	patchNewHighlight,
	patchNewNote,
	patchNotePosition,
	patchNoteText,
} from "../../src/view/annotation-patches";

describe("source-positioned highlight edits", () => {
	it("anchors a repeated selection across elements at its actual DOM position", () => {
		const source = '<!-- header --><html><head><style class="single-file-highlights-stylesheet"></style></head><body><p>same text</p><p>same <b>text</b> again</p></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const paragraph = doc.querySelectorAll("p")[1];
		const range = doc.createRange();
		range.setStart(paragraph.firstChild!, 0);
		range.setEnd(paragraph.querySelector("b")!.firstChild!, 4);
		const result = patchNewHighlight(source, range, "blue");
		expect(result).toBe(source.replace(
			"<p>same <b>text</b> again</p>",
			'<p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">same </span><b><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">text</span></b> again</p>',
		));
	});

	it("rejects a matching text node under a different source ancestor", () => {
		const source = "<html><head></head><body><p>same text</p></body></html>";
		const doc = new DOMParser().parseFromString(source.replace("<p>", "<div>").replace("</p>", "</div>"), "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("div")!);
		expect(() => patchNewHighlight(source, range, "blue")).toThrow("selection no longer matches");
	});

	it("maps an entity selection to its original source bytes", () => {
		const source = "<html><head></head><body><p>one &amp; two</p></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		const text = doc.querySelector("p")!.firstChild!;
		range.setStart(text, 4);
		range.setEnd(text, 5);
		expect(patchNewHighlight(source, range, "yellow")).toContain(
			'<p>one <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">&amp;</span> two</p>',
		);
	});

	it("rejects a selection that splits an entity with multiple characters", () => {
		const source = "<html><head></head><body><p>&NotEqualTilde;</p></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		const text = doc.querySelector("p")!.firstChild!;
		range.setStart(text, 0);
		range.setEnd(text, 1);
		expect(() => patchNewHighlight(source, range, "yellow")).toThrow("cannot be mapped safely");
	});

	it("recolors all fragments with the same id without reserializing the page", () => {
		const source = '<!-- header é --><p><span class="other single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">one</span><em class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">two</em></p>';
		expect(patchHighlight(source, "7", "pink")).toBe(
			'<!-- header é --><p><span class="other single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">one</span><em class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">two</em></p>',
		);
	});

	it("removes only native highlight attributes and retains unrelated markup", () => {
		const source = '<p><span class="single-file-highlight single-file-highlight-blue extra" data-singlefile-highlight-id="2" data-hpp-probe="yes">test</span></p>';
		expect(patchHighlight(source, "2", null)).toBe(
			'<p><span class="extra"  data-hpp-probe="yes">test</span></p>',
		);
	});

	it("refuses stale or absent marks and does not resurrect stale metadata", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		expect(() => patchHighlight(source, "999", "blue")).toThrow("not found");
		const changed = patchHighlight(source, "3", "pink");
		expect(changed).toBe(source.replace("single-file-highlight-blue", "single-file-highlight-pink"));
		expect(changed).toContain("data-hpp-probe=\"htmlpp-roundtrip\"");
	});

	it("refuses duplicate attributes that could become active after deletion", () => {
		const source = '<span class="single-file-highlight single-file-highlight-blue" class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="1">text</span>';
		expect(() => patchHighlight(source, "1", null)).toThrow("ambiguous source attributes");
	});

	it("preserves a UTF-8 BOM and rejects unpaired surrogates", () => {
		const source = '\ufeff<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">é</span>';
		expect(patchHighlight(source, "1", "green")).toBe(
			source.replace("single-file-highlight-blue", "single-file-highlight-green"),
		);
		expect(() => patchHighlight(`${source}\ud800`, "1", "green")).toThrow("unsupported text encoding");
	});

	it("updates a shadow-template textarea without changing other note bytes", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const changed = patchNoteText(source, "1", '\nA & <B>');
		expect(changed).toBe(source.replace("Example note", "\n\nA &amp; &lt;B>"));
		const doc = new DOMParser().parseFromString(changed, "text/html");
		expect(doc.querySelector<HTMLTemplateElement>("single-file-note template")?.content.querySelector("textarea")?.value)
			.toBe('\nA & <B>');
	});

	it("updates note offsets and deletes only the selected note and its references", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8")
			.replace('class="note note-anchored note-blue note-selected"', 'class="note note-anchored note-blue note-selected" style="left: 100px; top: 200px; position: absolute;"');
		const moved = patchNotePosition(source, "2", -5, 40, document);
		const movedDoc = new DOMParser().parseFromString(moved, "text/html");
		const host = movedDoc.querySelector<HTMLElement>('single-file-note[data-note-id="2"]')!;
		const panel = host.querySelector<HTMLTemplateElement>("template")!.content.querySelector<HTMLElement>(".note")!;
		expect([host.dataset.noteOffsetX, host.dataset.noteOffsetY, panel.style.left, panel.style.top])
			.toEqual(["-5", "40", "85px", "220px"]);
		const deleted = patchDeleteNote(source, "2");
		const doc = new DOMParser().parseFromString(deleted, "text/html");
		expect(doc.querySelector('single-file-note[data-note-id="2"]')).toBeNull();
		expect(doc.querySelector('[data-single-file-note-refs="2"]')).toBeNull();
		expect(doc.querySelectorAll("single-file-note")).toHaveLength(2);
		expect(deleted).toContain("data-hpp-probe=\"htmlpp-roundtrip\"");
	});

	it("creates a root-anchored note with a matching reference and unused ID", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const result = patchNewNote(source);
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1 4");
		const note = doc.querySelector<HTMLTemplateElement>('single-file-note[data-note-id="4"] template');
		expect(note?.content.querySelector("textarea")).not.toBeNull();
		expect(note?.content.querySelector("blockquote")?.getAttribute("cite")).toContain('[data-single-file-note-refs~="4"]');
		expect(note?.content.querySelector("header .note-anchor")).not.toBeNull();
		expect(note?.content.querySelector("header .note-remove")).not.toBeNull();
		expect(note?.content.querySelector(".note-resize")).not.toBeNull();
		expect(patchDeleteNote(result, "4")).toBe(source);
	});
});
