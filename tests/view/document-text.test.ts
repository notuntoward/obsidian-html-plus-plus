import { describe, expect, it } from "vitest";
import { createDocumentTextIndex } from "../../src/view/document-text";

describe("HTML++ document text index", () => {
	it("normalizes whitespace across text nodes and excludes scripts, styles, and view UI", () => {
		const root = document.createElement("div");
		root.innerHTML = '  first <b>blue</b>\n phrase<script>hidden</script><style>also hidden</style><span data-hpp-ui>toolbar</span> end ';

		const index = createDocumentTextIndex(root);

		expect(index.text).toBe("first blue phrase end");
	});

	it("maps normalized ranges back to the original text nodes", () => {
		const root = document.createElement("div");
		root.innerHTML = "before <b>blue</b> after";
		const index = createDocumentTextIndex(root);
		const range = index.rangeFor(7, 11);

		expect(range?.toString()).toBe("blue");
		expect(index.offsetAt(range!.startContainer, range!.startOffset)).toBe(7);
	});

	it("returns no range for invalid or empty offsets", () => {
		const root = document.createElement("div");
		root.textContent = "text";
		const index = createDocumentTextIndex(root);

		expect(index.rangeFor(-1, 2)).toBeNull();
		expect(index.rangeFor(1, 1)).toBeNull();
	});
});
