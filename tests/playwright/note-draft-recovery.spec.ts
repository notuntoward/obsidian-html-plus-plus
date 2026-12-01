import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { NoteDraftRecoveryModal } from "./src/view/note-draft-recovery";
			const app = { loadLocalStorage: () => [{
				token: "test", path: "A-very-long-folder-name/".repeat(4) + "snapshot.html",
				noteId: "1", text: "Unsaved note text\\nCopy this text before removing the draft.",
			}] };
			new NoteDraftRecoveryModal(app).open();
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const width of [280, 760]) {
	test(`draft recovery fits at ${width}px`, async ({ page }, testInfo) => {
		await page.setViewportSize({ width, height: 600 });
		await page.setContent(`<style>
			body { margin: 0; padding: 16px; font: 16px sans-serif; color: #222; background: #eee; }
			.hpp-draft-recovery { box-sizing: border-box; padding: 16px; max-width: 600px; margin: auto; background: white; }
			button, textarea { font: inherit; }
		</style>`);
		await page.addStyleTag({ path: "styles.css" });
		await page.evaluate(() => {
			Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
			Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
			Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
				text?: string;
				attr?: Record<string, string>;
			} = {}) {
				const element = this.ownerDocument.createElement(tag);
				element.textContent = options.text ?? "";
				for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
				this.append(element);
				return element;
			});
		});
		await page.addScriptTag({ content: bundle });
		const dialog = page.locator(".hpp-draft-recovery");
		await expect(dialog.locator("textarea")).toHaveValue("Unsaved note text\nCopy this text before removing the draft.");
		expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await page.screenshot({ path: testInfo.outputPath(`recovery-${width}.png`) });
	});
}
