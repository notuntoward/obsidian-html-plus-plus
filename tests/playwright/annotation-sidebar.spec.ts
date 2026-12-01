import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { createAnnotationSidebar } from "./src/view/annotation-sidebar";
			const sidebar = createAnnotationSidebar(document.querySelector(".hpp-view"), (error) => { throw error; });
			sidebar.element.show();
			sidebar.render([
				{ label: "A very long annotation ".repeat(8), detail: "Highlight 1", color: "blue", jump: () => { document.body.dataset.jumped = "active"; }, dragLink: () => "[[page.html#hl=1]]" },
				{ label: "A missing annotation", detail: "Highlight 2", color: "yellow", orphan: true },
			], [
				{ label: "Linked text", detail: "A-very-long-folder-name/".repeat(4) + "source.md", color: "green", jump: () => { document.body.dataset.jumped = "backlink"; }, openSource: () => { document.body.dataset.opened = "source"; } },
			]);
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const width of [280, 760]) {
	for (const theme of ["light", "dark"]) {
		test(`annotation sidebar wraps at ${width}px in ${theme} theme`, async ({ page }) => {
			await page.setViewportSize({ width, height: 600 });
			await page.setContent(`<style>
				:root { --background-secondary: #eee; --background-primary: white; --background-modifier-border: #888; --text-muted: #555; --text-warning: #9a5700; --font-ui-small: 14px; --font-ui-smaller: 12px; --size-4-2: 8px; --size-2-1: 2px; }
				body { margin: 0; font: 16px sans-serif; } body.theme-dark { color: white; --background-secondary: #222; --background-primary: #111; --text-muted: #bbb; --text-warning: #ffc96a; }
				.hpp-view { height: 580px; } button, input { font: inherit; }
			</style><div class="hpp-view"><iframe class="hpp-frame"></iframe></div>`);
			await page.addStyleTag({ path: "styles.css" });
			await page.evaluate((name) => {
				document.body.className = `theme-${name}`;
				type Options = { cls?: string; text?: string; attr?: Record<string, string> };
				const create = function (this: HTMLElement, tag: string, options: Options = {}): HTMLElement {
					const child = this.ownerDocument.createElement(tag);
					if (options.cls) child.className = options.cls;
					if (options.text) child.textContent = options.text;
					for (const [key, value] of Object.entries(options.attr ?? {})) child.setAttribute(key, value);
					this.append(child);
					return child;
				};
				Reflect.set(HTMLElement.prototype, "createEl", create);
				Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: Options) { return create.call(this, "div", options); });
				Reflect.set(HTMLElement.prototype, "createSpan", function (this: HTMLElement, options: Options) { return create.call(this, "span", options); });
				Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
				Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.style.display = "none"; });
				Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.style.display = ""; });
			}, theme);
			await page.addScriptTag({ content: bundle });

			const sidebar = page.locator(".hpp-annotation-sidebar");
			await expect(sidebar.getByText("Orphan")).toBeVisible();
			expect(await sidebar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await expect(page).toHaveScreenshot(`sidebar-${width}-${theme}.png`);
			await sidebar.getByRole("button", { name: /A very long annotation/ }).click();
			await expect(page.locator("body")).toHaveAttribute("data-jumped", "active");
			await sidebar.getByRole("button", { name: /Open source/ }).click();
			await expect(page.locator("body")).toHaveAttribute("data-opened", "source");
			const transfer = await page.evaluate(() => {
				const data = new DataTransfer();
				document.querySelector<HTMLButtonElement>(".hpp-annotation-jump")!
					.dispatchEvent(new DragEvent("dragstart", { dataTransfer: data, bubbles: true }));
				return data.getData("text/plain");
			});
			expect(transfer).toBe("[[page.html#hl=1]]");
			await sidebar.getByRole("searchbox").fill("orphan");
			await expect(sidebar.getByText("Orphan")).toBeVisible();
			await expect(sidebar.getByText("Linked text")).toHaveCount(0);
		});
	}
}
