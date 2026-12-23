import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { patchNewHighlight } from "./src/view/annotation-patches";
			import { insertHighlightsStylesheet } from "single-file-core/core/notes.js";
			globalThis.singleFileStyleTest = { patchNewHighlight, insertHighlightsStylesheet };
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

test("the stock editor retains its complete stylesheet after HTML++ creates a highlight", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.addScriptTag({ content: bundle });
	const source = '<html><!-- Page saved with SingleFile --><body><p>Example text</p>';
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").waitFor();
	const result = await page.locator("iframe").evaluate((frame, html) => {
		const api = Reflect.get(window, "singleFileStyleTest") as {
			patchNewHighlight(source: string, range: Range, color: "blue"): string;
			insertHighlightsStylesheet(doc: Document): void;
		};
		const doc = (frame as HTMLIFrameElement).contentDocument!;
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("p")!);
		const patched = api.patchNewHighlight(html, range, "blue");
		const parsed = new DOMParser().parseFromString(patched, "text/html");
		const before = parsed.querySelector("style.single-file-highlights-stylesheet")!.textContent;
		api.insertHighlightsStylesheet(parsed);
		return {
			count: parsed.querySelectorAll("style.single-file-highlights-stylesheet").length,
			unchanged: parsed.querySelector("style.single-file-highlights-stylesheet")!.textContent === before,
			hasRemovalRule: before!.includes(".single-file-removed"),
			hasEditorRule: before!.includes(".single-file-cut-mode"),
		};
	}, source);
	expect(result).toEqual({ count: 1, unchanged: true, hasRemovalRule: true, hasEditorRule: true });
});
