import { describe, expect, it, vi } from "vitest";
import { buildOutlineFromHeadings, flattenOutline } from "commons/outline";
import type { PdfOutlineNode, PdfOutlineTarget } from "commons/pdf";
import { buildHtmlOutline, currentHtmlOutlineNode, currentPdfOutlineNode, htmlOutlineActivationLine, navigateToHtmlOutlineNode } from "../../src/view/outline";

function htmlDocument(html: string): Document {
	return new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
}

describe("HTML outline adapter", () => {
	it("extracts headings from the snapshot DOM and navigates to the element reference", () => {
		const doc = htmlDocument(`
			<nav><h2>Navigation</h2></nav>
			<main>
				<h1>Paper title</h1>
				<h2>Methods</h2>
				<h3>Study design</h3>
				<h2>Results</h2>
			</main>
		`);
		const nodes = buildHtmlOutline(doc);
		expect(flattenOutline(nodes).map((node) => node.label)).toEqual(["Paper title", "Methods", "Study design", "Results"]);
		const study = nodes[0].items[0].items[0];
		const scroll = vi.fn();
		study.target!.scrollIntoView = scroll;
		expect(navigateToHtmlOutlineNode(study, doc)).toBe(true);
		expect(scroll).toHaveBeenCalledWith({ block: "start" });
	});

	it("selects the last heading at or above the viewport threshold", () => {
		const doc = htmlDocument("<main><h1>One</h1><h2>Two</h2><h2>Three</h2></main>");
		const headings = Array.from(doc.querySelectorAll("h1, h2"));
		headings[0].getBoundingClientRect = () => ({ top: -100, width: 200, height: 24 } as DOMRect);
		headings[1].getBoundingClientRect = () => ({ top: 40, width: 200, height: 24 } as DOMRect);
		headings[2].getBoundingClientRect = () => ({ top: 300, width: 200, height: 24 } as DOMRect);
		const nodes = buildHtmlOutline(doc);
		expect(currentHtmlOutlineNode(nodes, doc)?.label).toBe("Two");
		headings[1].getBoundingClientRect = () => ({ top: 500, width: 200, height: 24 } as DOMRect);
		expect(currentHtmlOutlineNode(nodes, doc)?.label).toBe("One");
	});

	it("activates a heading that has entered the top of a tall viewport, not only the 72px line", () => {
		const doc = htmlDocument("<main><h1>One</h1><h2>Two</h2></main>");
		Object.defineProperty(doc.documentElement, "clientHeight", { configurable: true, value: 1000 });
		const headings = Array.from(doc.querySelectorAll("h1, h2"));
		headings[0].getBoundingClientRect = () => ({ top: -300, width: 200, height: 24 } as DOMRect);
		headings[1].getBoundingClientRect = () => ({ top: 120, width: 200, height: 24 } as DOMRect);
		const nodes = buildHtmlOutline(doc);
		expect(htmlOutlineActivationLine(doc)).toBe(150);
		expect(currentHtmlOutlineNode(nodes, doc)?.label).toBe("Two");
		headings[1].getBoundingClientRect = () => ({ top: 210, width: 200, height: 24 } as DOMRect);
		expect(currentHtmlOutlineNode(nodes, doc)?.label).toBe("One");
	});

	it("ignores responsive-hidden headings whose boxes have collapsed", () => {
		const doc = htmlDocument("<main><h1>One</h1><h2>Hidden</h2></main>");
		const headings = Array.from(doc.querySelectorAll("h1, h2"));
		headings[0].getBoundingClientRect = () => ({ top: -20, width: 200, height: 24 } as DOMRect);
		headings[1].getBoundingClientRect = () => ({ top: 0, width: 0, height: 0 } as DOMRect);
		const nodes = buildHtmlOutline(doc);
		expect(currentHtmlOutlineNode(nodes, doc)?.label).toBe("One");
	});
});

describe("PDF outline current-entry selection", () => {
	it("uses the same last-at-or-before-position rule as HTML, preferring a parent on the same page", () => {
		const nodes = buildOutlineFromHeadings<PdfOutlineTarget>([
			{ label: "Chapter One", level: 1, target: { page: 1 } },
			{ label: "Section", level: 2, target: { page: 2 } },
			{ label: "Subsection", level: 3, target: { page: 2 } },
		]) as unknown as PdfOutlineNode[];
		expect(currentPdfOutlineNode(nodes, 1)?.label).toBe("Chapter One");
		expect(currentPdfOutlineNode(nodes, 2)?.label).toBe("Section");
		expect(currentPdfOutlineNode(nodes, 3)?.label).toBe("Section");
	});
});
