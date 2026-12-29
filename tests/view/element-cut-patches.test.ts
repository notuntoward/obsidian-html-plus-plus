import { describe, expect, it } from "vitest";
import { applyBytePatches } from "../../src/view/byte-patches";
import { planKeepOnlyElements, planRemoveElement, planRemoveElements } from "../../src/view/element-cut-patches";
import { cleanupNodesRemovedByKeep } from "../../src/view/element-target";

describe("source-mapped element cleanup", () => {
	it("removes one unambiguous element and preserves every byte outside its patch", () => {
		const source = '<!doctype html><html><head><style>body{color:red}</style></head><body><!--keep--><header id="banner">Delete 🎨</header><main>Read this</main></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const plan = planRemoveElement(source, doc.querySelector("header")!);
		const bytes = new TextEncoder().encode(source);
		const patch = plan.patches[0];

		expect(plan.after).toBe(source.replace('<header id="banner">Delete 🎨</header>', ""));
		expect(new TextDecoder().decode(applyBytePatches(bytes, plan.patches))).toBe(plan.after);
		expect(bytes.slice(0, patch.start)).toEqual(new TextEncoder().encode(source.slice(0, source.indexOf("<header"))));
		expect(bytes.slice(patch.start + patch.expected.length)).toEqual(
			new TextEncoder().encode(source.slice(source.indexOf("</header>") + "</header>".length)),
		);
		expect(plan.removedElements).toEqual([{ tagName: "header", id: "banner", className: "" }]);
	});

	it("keeps an empty grid slot when removing an auto-placed item ahead of remaining items", () => {
		const source = '<html><head></head><body><main style="display:grid;grid-template-columns:100px 200px 100px"><div id="slot"><span>Remove</span></div><article>Keep this</article><aside>Also keep this</aside></main></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const plan = planRemoveElement(source, doc.querySelector("#slot")!);
		const result = new DOMParser().parseFromString(plan.after, "text/html");
		const slot = result.querySelector("#slot")!;

		expect(slot.hasAttribute("data-hpp-cleanup-layout-slot")).toBe(true);
		expect(slot.childNodes).toHaveLength(0);
		expect(result.head.querySelector("style[data-hpp-cleanup-layout-slots]")?.textContent)
			.toContain("visibility:hidden!important");
		expect(result.querySelector("article")?.textContent).toBe("Keep this");
	});

	it("removes several independent targets with one source-mapped plan", () => {
		const source = '<html><head></head><body><main style="display:grid;grid-template-columns:100px 200px 100px"><div></div><article>First row</article><aside id="ad-1">First ad</aside></main><main style="display:grid;grid-template-columns:100px 200px 100px"><div></div><article>Second row</article><aside id="ad-2">Second ad</aside></main></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const plan = planRemoveElements(source, [
			doc.querySelector("#ad-1")!,
			doc.querySelector("#ad-2")!,
		]);

		expect(plan.after).not.toContain('id="ad-1"');
		expect(plan.after).not.toContain('id="ad-2"');
		expect(plan.after).toContain("First row");
		expect(plan.after).toContain("Second row");
		expect(plan.patches).toHaveLength(2);
	});

	it("rejects overlapping multi-target selections", () => {
		const source = "<html><head></head><body><aside><span>Remove</span></aside></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");

		expect(() => planRemoveElements(source, [
			doc.querySelector("aside")!,
			doc.querySelector("span")!,
		])).toThrow("parent or its child");
	});

	it("keeps the document shell, head resources, selected element and its ancestors", () => {
		const source = '<!doctype html>\n<html>\n<head><style>.article{color:blue}</style></head>\n<body>\n  <header>Header</header>\n  <main>\n    <aside>Sidebar</aside>\n    <article class="article"><p>Keep this</p></article>\n    <footer>Footer</footer>\n  </main>\n</body>\n</html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const target = doc.querySelector("article")!;
		const plan = planKeepOnlyElements(source, [target]);
		const result = new DOMParser().parseFromString(plan.after, "text/html");

		expect(result.doctype?.name).toBe("html");
		expect(result.head.querySelector("style")?.textContent).toBe(".article{color:blue}");
		expect(result.body.querySelector("main > article p")?.textContent).toBe("Keep this");
		expect(result.body.querySelector("header, aside, footer")).toBeNull();
		expect(plan.removedElements.map(({ tagName }) => tagName)).toEqual(["header", "aside", "footer"]);
		expect(cleanupNodesRemovedByKeep(doc.body, target).some((node) => node === target)).toBe(false);
	});

	it("reports saved highlights and notes affected by a cut for explicit refusal", () => {
		const source = '<html><head></head><body><aside><span class="single-file-highlight" data-singlefile-highlight-id="7">mark</span><single-file-note data-note-id="3"></single-file-note></aside><article>Keep</article></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const plan = planRemoveElement(source, doc.querySelector("aside")!);

		expect(plan.affectedAnnotations).toEqual(["Highlight 7", "Note 3"]);
	});

	it("keeps content without trying to remove transient ink and selection overlays", () => {
		const source = '<html><head></head><body><aside>Remove</aside><article>Keep</article></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const ink = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
		ink.setAttribute("data-hpp-ui", "");
		doc.body.append(ink);
		const selection = doc.createElement("div");
		selection.setAttribute("data-hpp-ui", "");
		doc.body.append(selection);

		const plan = planKeepOnlyElements(source, [doc.querySelector("article")!]);

		expect(plan.after).toBe(source.replace("<aside>Remove</aside>", ""));
		expect(plan.removedElements).toEqual([{ tagName: "aside", id: "", className: "" }]);
		expect(ink.isConnected).toBe(true);
		expect(selection.isConnected).toBe(true);
	});

	it("refuses duplicate attributes and mismatched displayed structure", () => {
		const duplicate = '<html><head></head><body><aside id="one" id="two">Delete</aside></body></html>';
		const duplicateDoc = new DOMParser().parseFromString(duplicate, "text/html");
		expect(() => planRemoveElement(duplicate, duplicateDoc.querySelector("aside")!))
			.toThrow("ambiguous source attributes");

		const source = "<html><head></head><body><aside>Delete</aside><article>Keep</article></body></html>";
		const changedDoc = new DOMParser().parseFromString(source.replace("<aside>", "<header>").replace("</aside>", "</header>"), "text/html");
		expect(() => planRemoveElement(source, changedDoc.querySelector("header")!)).toThrow("selection");
	});
});
