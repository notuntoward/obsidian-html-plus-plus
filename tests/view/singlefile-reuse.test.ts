import { describe, expect, it } from "vitest";
import { insertHighlightsStylesheet } from "single-file-core/core/notes.js";
import { patchNewHighlight, patchNewNote } from "../../src/view/annotation-patches";

describe("SingleFile highlight stylesheet", () => {
	it("uses the complete upstream stylesheet without rewriting surrounding page bytes", () => {
		const source = "<!-- header --><html><head><title>Page</title></head><body><p>one &amp; two</p></body></html>";
		const display = document.implementation.createHTMLDocument();
		display.body.innerHTML = "<p>one &amp; two</p>";
		const range = display.createRange();
		range.selectNodeContents(display.querySelector("p")!);
		const expectedDocument = display.implementation.createHTMLDocument();
		insertHighlightsStylesheet(expectedDocument);
		const changed = patchNewHighlight(source, range, "blue");
		const stylesheet = expectedDocument.querySelector("style.single-file-highlights-stylesheet")!;
		expect(changed).toBe(source
			.replace("</head>", `${stylesheet.outerHTML}</head>`)
			.replace("one &amp; two", '<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">one &amp; two</span>'));
	});

	it("inserts highlight rules for a stock-style page with an inferred head", () => {
		const source = '<html><!-- Page saved with SingleFile --><title>Example</title><body><p>Page text</p>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("p")!);
		const changed = patchNewHighlight(source, range, "green");
		const result = new DOMParser().parseFromString(changed, "text/html");
		expect(result.documentElement.firstChild?.nodeType).toBe(Node.COMMENT_NODE);
		expect(result.head.querySelector(".single-file-highlights-stylesheet")).not.toBeNull();
		expect(result.querySelector(".single-file-highlight-green")?.textContent).toBe("Page text");
		expect(changed).toContain("<!-- Page saved with SingleFile -->");
	});
});

describe("note insertion boundaries", () => {
	it("rejects a note that HTML table parsing would move ahead of its source position", () => {
		const source = "<html><head></head><body><table><tr><td>unfinished";
		expect(() => patchNewNote(source, document)).toThrow("cannot be inserted safely");
	});
});
