import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";

declare global {
	interface Window {
		htmlEditorFlow: {
			source: string;
			mount(frame: HTMLIFrameElement, source: string): void;
			addHighlight(): Promise<void>;
			addNote(): Promise<void>;
		};
	}
}

const viewPath = path.resolve("src/view/html-view.ts");
const viewSource = readFileSync(viewPath, "utf8");
const gate = "const ANNOTATION_WRITES_READY: boolean = false;";
if (viewSource.split(gate).length !== 2) throw new Error("Editor safety gate was not found exactly once");
const bundle = buildSync({
	stdin: {
		contents: `${viewSource.replace(gate, "const ANNOTATION_WRITES_READY: boolean = true;")}
			const state = {
				source: "",
				view: null,
				mount(frame, source) {
					state.source = source;
					const file = { path: "test.html", basename: "test" };
					const vault = {
						readBinary: async () => new TextEncoder().encode(state.source).buffer,
						process: async (_file, callback) => { state.source = callback(state.source); return state.source; },
						getAbstractFileByPath: () => null,
					};
					const view = new HtmlPlusPlusView({ app: { vault } }, { settings: { linkTemplate: "{{link}}", debugLogging: false } });
					state.view = view;
					view.frame = frame;
					view.file = file;
					view.sourceHtml = source;
					view.toolbar = document.createElement("div");
					view.annotationToolbar = document.createElement("div");
					document.body.append(view.toolbar, view.annotationToolbar);
					view.refreshBacklinks = () => {};
					view.navigateToPendingSubpath = () => {};
					view.searchableContentRequested = true;
					frame.addEventListener("load", () => view.onFrameLoad());
					view.onFrameLoad();
					view.toggleEditorMode();
				},
				async addHighlight() {
					const doc = state.view.frame.contentDocument;
					const p = doc.querySelectorAll("p")[1];
					const range = doc.createRange();
					range.setStart(p.firstChild, 0);
					range.setEnd(p.querySelector("b").firstChild, 4);
					state.view.selectedRange = range;
					await state.view.addNativeSelectionHighlight("blue");
				},
				async addNote() { await state.view.addEditorNote(); }
			};
			globalThis.htmlEditorFlow = state;
		`,
		loader: "ts",
		resolveDir: path.dirname(viewPath),
		sourcefile: viewPath,
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

test("the guarded editor path saves and reloads annotation actions", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			text?: string;
			attr?: Record<string, string>;
		}) {
			const element = this.ownerDocument.createElement(tag);
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = '<!-- header --><html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>';
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").first().waitFor();
	await page.locator("iframe").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	const frame = page.frameLocator("iframe");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await page.getByRole("button", { name: "Change highlight to pink" }).click();
	await expect(frame.locator(".single-file-highlight-pink")).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const move = await frame.getByRole("button", { name: "Move", exact: true }).boundingBox();
	expect(move).not.toBeNull();
	await page.mouse.move(move!.x + move!.width / 2, move!.y + move!.height / 2);
	await page.mouse.down();
	await page.mouse.move(move!.x + move!.width / 2 + 20, move!.y + move!.height / 2 + 15);
	await page.mouse.up();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain('data-note-offset-x="28"');
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await frame.locator("single-file-note textarea").fill("changed & <saved>");
	await frame.getByRole("button", { name: "Close", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("changed &amp; &lt;saved>");
	await expect(frame.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
	await frame.getByRole("button", { name: "Delete", exact: true }).click();
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await page.getByRole("button", { name: "Delete highlight" }).click();
	await expect(frame.locator("[data-singlefile-highlight-id]")).toHaveCount(0);
	const final = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(final.startsWith("<!-- header -->")).toBe(true);
	expect(final).not.toContain("data-hpp-");
});
