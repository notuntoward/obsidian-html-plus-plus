import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyBytePatches, type BytePatch } from "../../src/view/byte-patches";
import { patchInfobarContent, readInfobarContentFromDocument } from "../../src/view/infobar-patch";

const source = '<!doctype html><!--\n Page saved with SingleFile \n url: https://example.com/ \n saved date: Mon Dec 01 2026\n info: Original message\n--><html><head></head><body><single-file-infobar></single-file-infobar><p>Unchanged</p></body></html>';

describe("SingleFile infobar message patch", () => {
	it("updates only the recognized SingleFile comment and escapes comment terminators", () => {
		const patches: BytePatch[] = [];
		const updated = patchInfobarContent(source, "  New message -->\nsecond line  ", DOMParser,
			(value) => patches.push(...value));

		expect(readInfobarContentFromDocument(new DOMParser().parseFromString(updated, "text/html"))).toBe("New message -- >\nsecond line");
		expect(updated).toContain("New message -- >\nsecond line");
		expect(updated.slice(0, updated.indexOf("<!--"))).toBe(source.slice(0, source.indexOf("<!--")));
		expect(updated.slice(updated.indexOf("<html>"))).toBe(source.slice(source.indexOf("<html>")));
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(source), patches))).toBe(updated);
	});

	it("requires an existing editable infobar message rather than general page metadata", () => {
		const noInfobar = "<html><head></head><body><p>Page</p></body></html>";
		const noMessage = source.replace(" info: Original message\n", "");

		expect(readInfobarContentFromDocument(new DOMParser().parseFromString(noInfobar, "text/html"))).toBeNull();
		expect(readInfobarContentFromDocument(new DOMParser().parseFromString(noMessage, "text/html"))).toBeNull();
		expect(() => patchInfobarContent(noMessage, "New", DOMParser)).toThrow("recognized editable");
	});

	it("recognizes stock SingleFile infobar markup", () => {
		const stock = readFileSync("tests/fixtures/stock-singlefile/stock-resaved.html", "utf8");
		const doc = new DOMParser().parseFromString(stock, "text/html");

		expect(readInfobarContentFromDocument(doc)).toBeNull();
	});
});
