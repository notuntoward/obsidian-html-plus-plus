import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import { readFileSync } from "node:fs";
import path from "node:path";
import type * as Patches from "../../src/view/annotation-patches";

declare global {
	interface Window {
		htmlPatchTest: typeof Patches;
		htmlEditorTest: {
			mount(frame: HTMLIFrameElement): void;
			events: string[];
		};
		stockNotes: {
			init(doc: Document, options: { editable: boolean }): { attachNoteListeners(host: HTMLElement): void };
			restoreShadowRoots(doc: Document): void;
			serializeNotes(doc: Document): void;
		};
	}
}

const bundle = buildSync({
	stdin: {
		contents: 'import * as patches from "./src/view/annotation-patches"; globalThis.htmlPatchTest = patches;',
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

const stockNotesBundle = buildSync({
	stdin: {
		contents: 'import * as notes from "single-file-core/core/notes.js"; globalThis.stockNotes = notes;',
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
			import { MockApp } from "commons/testing/obsidian-mock";
			const events = [];
			globalThis.htmlEditorTest = {
				events,
				mount(frame) {
					const view = new HtmlPlusPlusView({ app: new MockApp() }, { settings: { linkTemplate: "{{link}}" } });
					view.frame = frame;
					view.file = {};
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
	test(`source patches render a highlight and a note at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 480 });
		await page.setContent(`<style>
			:root { --background-primary: white; --background-secondary: #eee; --background-modifier-border: #888; --radius-m: 4px; --shadow-s: 0 1px 3px #0003; --size-2-1: 4px; --size-4-2: 8px; --layer-popover: 20; }
			body { margin: 0; font: 14px sans-serif; }
			.hpp-view { height: 460px; }
			.hpp-top-toolbar.hpp-fit-secondary .hpp-top-secondary { display: none; }
		</style><div class="hpp-view"><div class="hpp-top-toolbar${width <= 280 ? " hpp-fit-secondary" : ""}"><button>Pointer</button><button>Highlight</button><button class="hpp-top-secondary">Add note</button><button class="hpp-top-secondary">Copy link</button><button class="hpp-top-overflow">More</button></div><div class="hpp-document"><iframe class="hpp-frame" sandbox="allow-same-origin"></iframe></div></div>`);
		await page.addStyleTag({ path: path.resolve("styles.css") });
		await page.addScriptTag({ content: bundle });
		await page.addScriptTag({ content: viewBundle });
		const source = '<!-- header --><html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>';
		await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
			(frame as HTMLIFrameElement).srcdoc = html;
		}, source);
		await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
		const changed = await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
			const doc = (frame as HTMLIFrameElement).contentDocument!;
			const second = doc.querySelectorAll("p")[1];
			const range = doc.createRange();
			range.setStart(second.firstChild!, 0);
			range.setEnd(second.querySelector("b")!.firstChild!, 4);
			return window.htmlPatchTest.patchNewNote(window.htmlPatchTest.patchNewHighlight(html, range, "blue"), document);
		}, source);
		expect(changed.startsWith("<!-- header -->")).toBe(true);
		await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
			(frame as HTMLIFrameElement).srcdoc = html;
		}, changed);
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
		await expect(frame.locator("single-file-note textarea")).toBeVisible();
		await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
			window.htmlEditorTest.mount(element as HTMLIFrameElement);
		});
		await expect(frame.getByRole("button", { name: "Move or collapse note" })).toBeVisible();
		await expect(frame.getByRole("button", { name: "Delete note" })).toBeVisible();
		await expect(frame.locator("single-file-note .note-anchor")).toHaveCount(0);
		await expect(frame.getByRole("button", { name: "Collapse note to margin" })).toBeVisible();
		const background = await frame.locator('[data-singlefile-highlight-id="1"]').first()
			.evaluate((element) => getComputedStyle(element).backgroundColor);
		expect(background).toBe("rgb(149, 208, 255)");
		const layout = await page.locator(".hpp-top-toolbar").evaluate((bar) => ({
			overflow: bar.scrollWidth - bar.clientWidth,
			right: bar.getBoundingClientRect().right,
			viewport: bar.ownerDocument.defaultView!.innerWidth,
		}));
		expect(layout.overflow).toBeLessThanOrEqual(1);
		expect(layout.right).toBeLessThanOrEqual(layout.viewport);
		const secondary = page.locator(".hpp-top-toolbar .hpp-top-secondary").first();
		const overflow = page.locator(".hpp-top-toolbar .hpp-top-overflow");
		if (width <= 280) {
			await expect(secondary).toBeHidden();
			await expect(overflow).toBeVisible();
		} else {
			await expect(secondary).toBeVisible();
			await expect(overflow).toBeVisible();
		}
		const bar = await page.locator(".hpp-top-toolbar").boundingBox();
		const note = await frame.locator("single-file-note .note").boundingBox();
		expect(bar).not.toBeNull();
		expect(note).not.toBeNull();
		expect(note!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
		expect(note!.x + note!.width).toBeLessThanOrEqual(width);
		await frame.locator('[data-singlefile-highlight-id="1"]').first().dispatchEvent("click");
		await frame.locator("single-file-note textarea").fill("changed");
		await frame.locator("single-file-note textarea").evaluate((textarea: HTMLTextAreaElement) => textarea.blur());
		expect(await page.evaluate(() => window.htmlEditorTest.events)).toEqual([
			"highlight:1", "text:1:changed",
		]);
	});
}

test("unchanged textarea values preserve carriage-return entities", async ({ page }) => {
	await page.addScriptTag({ content: bundle });
	const result = await page.evaluate(() => {
		const source = "<single-file-note data-note-id='1'><template><textarea>A&#13;B</textarea></template></single-file-note>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const value = doc.querySelector<HTMLTemplateElement>("template")!.content.querySelector("textarea")!.value;
		return { value, unchanged: window.htmlPatchTest.patchNoteText(source, "1", value) === source };
	});
	expect(result).toEqual({ value: "A\nB", unchanged: true });
});

test("SingleFile note serialization preserves a moved highlight association", async ({ page }) => {
	await page.addScriptTag({ content: bundle });
	await page.addScriptTag({ content: stockNotesBundle });
	const result = await page.evaluate(() => {
		const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Highlighted</span></p></body></html>';
		const saved = window.htmlPatchTest.patchNewNote(source, document, "1");
		const doc = new DOMParser().parseFromString(saved, "text/html");
		const highlight = doc.querySelector<HTMLElement>('[data-singlefile-highlight-id="1"]')!;
		highlight.removeAttribute("data-single-file-note-refs");
		doc.body.setAttribute("data-single-file-note-refs", "1");
		const template = doc.querySelector<HTMLTemplateElement>("single-file-note template")!;
		template.append(...Array.from(template.content.childNodes));
		template.querySelector("textarea")!.value = "Saved by SingleFile";
		window.stockNotes.serializeNotes(doc);
		return {
			highlightId: doc.querySelector("single-file-note")!.getAttribute("data-hpp-highlight-id"),
			anchor: doc.body.getAttribute("data-single-file-note-refs"),
			text: template.querySelector("textarea")!.textContent,
		};
	});
	expect(result).toEqual({ highlightId: "1", anchor: "1", text: "Saved by SingleFile" });
});

test("refuses text merged across a declarative shadow root", async ({ page }) => {
	const source = readFileSync(path.resolve("tests/fixtures/declarative-shadow-root-highlight.html"), "utf8");
	await page.setContent("<iframe></iframe>");
	await page.addScriptTag({ content: bundle });
	await page.locator("iframe").evaluate((frame, html) => {
		(frame as HTMLIFrameElement).srcdoc = html;
	}, source);
	await page.frameLocator("iframe").locator("article").waitFor();
	const message = await page.evaluate((html) => {
		const doc = document.querySelector("iframe")!.contentDocument!;
		const text = doc.querySelector("article")!.firstChild!;
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, 1);
		try {
			window.htmlPatchTest.patchNewHighlight(html, range, "blue");
			return null;
		} catch (error) {
			return error instanceof Error ? error.message : String(error);
		}
	}, source);
	expect(message).toBe("This selection cannot be safely mapped across a declarative shadow root.");
});

test("upstream SingleFile restores and removes an HTML++ note", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.addScriptTag({ content: bundle });
	await page.addScriptTag({ content: stockNotesBundle });
	const source = '<!-- header --><html><head></head><body><p>Example</p></body></html>';
	const changed = await page.evaluate((html) => {
		const withNote = window.htmlPatchTest.patchNewNote(html, document);
		return window.htmlPatchTest.patchNoteText(withNote, "1", "HTML++ & note");
	}, source);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		(frame as HTMLIFrameElement).srcdoc = html.replace('shadowrootmode="open"', 'data-test-shadowrootmode="open"');
	}, changed);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame) => {
		const doc = (frame as HTMLIFrameElement).contentDocument!;
		const template = doc.querySelector("single-file-note template")!;
		template.setAttribute("shadowrootmode", "open");
		template.removeAttribute("data-test-shadowrootmode");
		window.stockNotes.restoreShadowRoots(doc);
		const host = doc.querySelector<HTMLElement>("single-file-note")!;
		window.stockNotes.init(doc, { editable: true }).attachNoteListeners(host);
	});
	await expect(frame.locator("single-file-note textarea")).toHaveValue("HTML++ & note");
	await frame.locator("single-file-note textarea").fill("Updated by SingleFile");
	await frame.locator("single-file-note .note-remove").click();
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await expect(frame.locator("html")).not.toHaveAttribute("data-single-file-note-refs", /(?:^|\s)1(?:\s|$)/);

	const serialized = await page.evaluate((html) => {
		const doc = new DOMParser().parseFromString(html, "text/html");
		const template = doc.querySelector<HTMLTemplateElement>("single-file-note template")!;
		template.append(...Array.from(template.content.childNodes));
		template.querySelector("textarea")!.value = "Updated & saved";
		window.stockNotes.serializeNotes(doc);
		return template.querySelector("textarea")!.textContent;
	}, changed);
	expect(serialized).toBe("Updated & saved");
});
