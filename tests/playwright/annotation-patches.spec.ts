import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";
import type * as Patches from "../../src/view/annotation-patches";

declare global {
	interface Window {
		htmlPatchTest: typeof Patches;
		htmlEditorTest: {
			mount(frame: HTMLIFrameElement): void;
			events: string[];
		};
	}
}

const bundle = buildSync({
	stdin: {
		contents: 'import * as patches from "./src/view/annotation-patches"; globalThis.htmlPatchTest = patches;',
		resolveDir: process.cwd(),
	},
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

const viewBundle = buildSync({
	stdin: {
		contents: `
			import { HtmlPlusPlusView } from "./src/view/html-view";
			const events = [];
			globalThis.htmlEditorTest = {
				events,
				mount(frame) {
					const view = new HtmlPlusPlusView({ app: {} }, { settings: { linkTemplate: "{{link}}", debugLogging: false } });
					view.frame = frame;
					view.file = {};
					view.editorMode = true;
					view.searchableContentRequested = true;
					view.installFrameStyles = () => {};
					view.bindFrameEvents = () => {};
					view.refreshBacklinks = () => {};
					view.navigateToPendingSubpath = () => {};
					view.updateNativeNote = async (id, value) => events.push("text:" + id + ":" + value);
					view.deleteNativeNote = async (id) => events.push("delete:" + id);
					view.openHighlightActions = (element, id) => events.push("highlight:" + id);
					view.onFrameLoad();
				}
			};
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const width of [280, 760]) {
	test(`source patches render a highlight and a note at ${width}px`, async ({ page }, testInfo) => {
		await page.setViewportSize({ width, height: 480 });
		await page.setContent(`<style>
			:root { --background-primary: white; --background-secondary: #eee; --background-modifier-border: #888; --radius-m: 4px; --shadow-s: 0 1px 3px #0003; --size-2-1: 4px; --size-4-2: 8px; --layer-popover: 20; }
			body { margin: 0; font: 14px sans-serif; }
			.hpp-view { height: 460px; }
		</style><div class="hpp-view"><div class="hpp-editor-bar"><button>Edit annotations</button><button>Add note</button></div><iframe class="hpp-frame" sandbox="allow-same-origin"></iframe></div>`);
		await page.addStyleTag({ path: path.resolve("styles.css") });
		await page.addScriptTag({ content: bundle });
		await page.addScriptTag({ content: viewBundle });
		const source = '<!-- header --><html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>';
		await page.locator("iframe").evaluate((frame, html) => {
			(frame as HTMLIFrameElement).srcdoc = html;
		}, source);
		await page.frameLocator("iframe").locator("p").first().waitFor();
		const changed = await page.locator("iframe").evaluate((frame, html) => {
			const doc = (frame as HTMLIFrameElement).contentDocument!;
			const second = doc.querySelectorAll("p")[1];
			const range = doc.createRange();
			range.setStart(second.firstChild!, 0);
			range.setEnd(second.querySelector("b")!.firstChild!, 4);
			return window.htmlPatchTest.patchNewNote(window.htmlPatchTest.patchNewHighlight(html, range, "blue"));
		}, source);
		expect(changed.startsWith("<!-- header -->")).toBe(true);
		await page.locator("iframe").evaluate((frame, html) => {
			(frame as HTMLIFrameElement).srcdoc = html;
		}, changed);
		const frame = page.frameLocator("iframe");
		await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
		await expect(frame.locator("single-file-note textarea")).toBeVisible();
		await page.locator("iframe").evaluate((element) => {
			window.htmlEditorTest.mount(element as HTMLIFrameElement);
		});
		await expect(frame.getByRole("button", { name: "Close", exact: true })).toBeVisible();
		await expect(frame.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
		await expect(frame.getByRole("button", { name: "Move", exact: true })).toBeVisible();
		const background = await frame.locator('[data-singlefile-highlight-id="1"]').first()
			.evaluate((element) => getComputedStyle(element).backgroundColor);
		expect(background).toBe("rgb(149, 208, 255)");
		const layout = await page.locator(".hpp-editor-bar").evaluate((bar) => ({
			overflow: bar.scrollWidth - bar.clientWidth,
			right: bar.getBoundingClientRect().right,
			viewport: bar.ownerDocument.defaultView!.innerWidth,
		}));
		expect(layout.overflow).toBeLessThanOrEqual(1);
		expect(layout.right).toBeLessThanOrEqual(layout.viewport);
		const bar = await page.locator(".hpp-editor-bar").boundingBox();
		const note = await frame.locator("single-file-note .note").boundingBox();
		expect(bar).not.toBeNull();
		expect(note).not.toBeNull();
		expect(note!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
		expect(note!.x + note!.width).toBeLessThanOrEqual(width);
		await page.screenshot({ path: testInfo.outputPath("annotation-editor.png") });
		await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
		await frame.locator("single-file-note textarea").fill("changed");
		await frame.getByRole("button", { name: "Close", exact: true }).click();
		expect(await page.evaluate(() => window.htmlEditorTest.events)).toEqual([
			"highlight:1", "text:1:changed",
		]);
	});
}
