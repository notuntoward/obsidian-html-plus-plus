import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { CaptureUrlModal } from "./src/capture";
			const app = { vault: { getAllFolders: () => [{ path: "Articles" }, { path: "Research/Papers" }] } };
			const startCapture = url => {
				window.captureStarts = (window.captureStarts || 0) + 1;
				(window.captureUrls ||= []).push(url);
				let cancel;
				const cancelled = new Promise((_, reject) => {
					cancel = () => { window.captureCancels = (window.captureCancels || 0) + 1; reject(new Error("Capture cancelled.")); };
				});
				const work = new Promise((resolve, reject) => setTimeout(() => {
					if (url.includes("failure")) reject(new Error("HTTP 403"));
					else resolve({ title: url.includes("untitled") ? "" : "Example Page: A title", content: "<html>captured</html>" });
				}, url.includes("slow") ? 1200 : 20));
				return { result: Promise.race([work, cancelled]), cancel: async () => cancel() };
			};
			window.openCapture = (active, clipboard, autoPrepare = true) => {
				window.captureResult = undefined;
				new CaptureUrlModal(app, active, clipboard, "Articles", autoPrepare, startCapture,
					async request => {
						window.captureSaveAttempts = (window.captureSaveAttempts || 0) + 1;
						if (window.failNextSave) {
							window.failNextSave = false;
							throw new Error("Vault is read-only");
						}
						window.captureResult = request;
						const fullPath = request.folder
							? request.folder + "/" + request.filename : request.filename;
						return {
							filename: request.filename,
							folder: request.folder,
							open: async () => { window.captureOpened = fullPath; },
							reveal: async () => { window.captureRevealed = fullPath; },
						};
					}).open();
			};
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/capture-modal-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const width of [320, 760]) {
	for (const theme of ["light", "dark"]) {
		test(`capture form fits at ${width}px in ${theme} theme`, async ({ page }, testInfo) => {
			await page.setViewportSize({ width, height: 700 });
			await page.setContent(`<style>
				:root { --size-4-2: 8px; --size-4-3: 12px; --size-4-4: 16px; --font-ui-medium: 16px;
					--font-ui-small: 13px; --font-ui-smaller: 12px; --font-normal: 400;
					--font-semibold: 600; --input-height: 36px;
					--font-monospace: monospace; --text-error: #c44;
					--text-normal: ${theme === "light" ? "#222" : "#eee"};
					--text-muted: ${theme === "light" ? "#555" : "#bbb"};
					--background-primary: ${theme === "light" ? "#fff" : "#333"};
					--background-modifier-border: ${theme === "light" ? "#aaa" : "#888"};
					--interactive-accent: #6951cc; }
				body { margin: 0; padding: 16px; font: 16px sans-serif; color: var(--text-normal);
					background: ${theme === "light" ? "#eee" : "#222"}; }
				.modal { box-sizing: border-box; padding: 16px; margin: auto;
					max-width: 100%; background: ${theme === "light" ? "#fff" : "#333"}; }
				input, button { box-sizing: border-box; font: inherit; max-width: 100%; }
			</style>`);
			await page.addStyleTag({ path: "styles.css" });
			await page.evaluate(() => {
				Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
				Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
					text?: string; cls?: string; attr?: Record<string, string>;
				} = {}) {
					const child = this.ownerDocument.createElement(tag);
					if (options.text) child.textContent = options.text;
					if (options.cls) child.className = options.cls;
					for (const [key, value] of Object.entries(options.attr ?? {})) child.setAttribute(key, value);
					this.appendChild(child);
					return child;
				});
				Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: { cls?: string } = {}) {
					return (this as HTMLElement & { createEl: (tag: string, opts: unknown) => HTMLElement }).createEl("div", options);
				});
			});
			await page.addScriptTag({ content: bundle });
			await page.evaluate(() => (window as any).openCapture("", "www.example.com/slow", false));
			const hints = page.locator(".hpp-capture-hint-line");
			await expect(hints).toHaveText("Tab next control Enter save or select folder Esc dismiss");
			await expect(hints).toBeVisible();
			expect(await hints.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await expect(page.getByLabel("Page URL")).toHaveValue("https://www.example.com/slow");
			await page.waitForTimeout(700);
			expect(await page.evaluate(() => (window as any).captureStarts ?? 0)).toBe(0);
			await page.screenshot({ path: testInfo.outputPath(`capture-manual-${width}-${theme}.png`) });
			await page.getByRole("button", { name: "Prepare" }).click();
			await expect(page.locator(".hpp-capture-status")).toContainText("Preparing page");
			expect(await page.evaluate(() => (window as any).captureUrls[0])).toBe("https://www.example.com/slow");
			await expect(page.getByLabel("Filename")).toHaveValue("Example Page A title.html");
			expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
			if (width === 760 && theme === "light") {
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await page.getByRole("button", { name: "Prepare" }).click();
				const cancels = await page.evaluate(() => (window as any).captureCancels ?? 0);
				await page.getByLabel("Page URL").fill("www.example.com/new");
				expect(await page.evaluate(() => (window as any).captureCancels)).toBe(cancels + 1);
				await page.waitForTimeout(1400);
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
				await page.getByLabel("Page URL").fill("www.example.com/typed");
				await page.getByRole("button", { name: "Prepare" }).click();
				await expect(page.locator(".hpp-capture-status")).toHaveText("Page ready to save.");
				expect(await page.evaluate(() => (window as any).captureUrls.at(-1))).toBe("https://www.example.com/typed");
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
			}
			await page.getByLabel("Page URL").fill("www.example.com/new");
			const manualStarts = await page.evaluate(() => (window as any).captureStarts);
			await page.waitForTimeout(700);
			expect(await page.evaluate(() => (window as any).captureStarts)).toBe(manualStarts);
			await page.getByLabel("Page URL").press("Enter");
			await expect.poll(() => page.evaluate(() => (window as any).captureResult?.url))
				.toBe("https://www.example.com/new");
			await expect(page.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
			await page.getByRole("button", { name: "Done" }).click();
			await page.evaluate(() => (window as any).openCapture("", "> quoted note"));
			await expect(page.getByLabel("Page URL")).toHaveValue("");
			await expect(page.getByLabel("Destination folder")).toHaveValue("Articles");
			await page.getByLabel("Page URL").fill("https://example.com/slow");
			const status = page.locator(".hpp-capture-status");
			await expect(status).toContainText("Preparing page");
			await expect(status).toHaveAttribute("data-state", "loading");
			const loadingIcon = status.locator('[data-icon="loader-circle"]');
			await expect(loadingIcon).toBeVisible();
			await expect(loadingIcon).toHaveAttribute("aria-hidden", "true");
			if (width === 760 && theme === "light") {
				await page.emulateMedia({ reducedMotion: "reduce" });
				await expect(loadingIcon.locator("svg")).toHaveCSS("animation-name", "none");
				await page.emulateMedia({ reducedMotion: "no-preference" });
			}
			expect(await page.locator(".modal").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await page.screenshot({ path: testInfo.outputPath(`capture-${width}-${theme}-loading.png`) });
			await expect(page.getByLabel("Filename")).toHaveValue("Example Page A title.html");
			await expect(status).toHaveAttribute("data-state", "ready");
			await expect(status.locator('[data-icon="circle-check"]')).toBeVisible();
			await page.getByLabel("Page URL").fill("not a URL");
			await page.getByLabel("Page URL").press("Enter");
			await expect(page.getByRole("alert")).toContainText("valid http:// or https://");
			await page.getByLabel("Page URL").fill("https://example.com/");
			await expect(page.getByLabel("Filename")).toHaveValue("Example Page A title.html");
			if (width === 760 && theme === "light") {
				await page.getByLabel("Page URL").fill("https://example.com/failure");
				await expect(page.locator(".hpp-capture-status")).toContainText("HTTP 403");
				await expect(status.locator('[data-icon="circle-alert"]')).toBeVisible();
				await page.getByRole("button", { name: "Retry" }).click();
				await expect(page.locator(".hpp-capture-status")).toContainText("HTTP 403");
				await page.getByLabel("Page URL").fill("https://example.com/untitled");
				await expect(page.getByLabel("Filename")).toHaveValue("example.com.html");
				await expect(page.locator(".hpp-capture-status")).toContainText("No page title found");
				const starts = await page.evaluate(() => (window as any).captureStarts);
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await expect(page.locator(".hpp-capture-status")).toContainText("Preparing page");
				await expect.poll(() => page.evaluate(() => (window as any).captureStarts)).toBe(starts + 1);
				await page.getByLabel("Filename").fill("User choice.html");
				await expect(page.locator(".hpp-capture-status")).toContainText("Preparing page");
				await page.getByLabel("Page URL").fill("https://example.com/new");
				await expect(page.locator(".hpp-capture-status")).toHaveText("Page ready to save.");
				await page.waitForTimeout(1400);
				await expect(page.getByLabel("Filename")).toHaveValue("User choice.html");
				expect(await page.evaluate(() => (window as any).captureCancels)).toBeGreaterThan(0);
			}
			const modal = page.locator(".modal");
			expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await page.screenshot({ path: testInfo.outputPath(`capture-${width}-${theme}.png`) });
			await page.getByLabel("Filename").fill("My filename.html");
			await page.getByLabel("Page URL").fill("https://example.com/other");
			await expect(page.locator(".hpp-capture-status")).toHaveText("Page ready to save.");
			await expect(page.getByLabel("Filename")).toHaveValue("My filename.html");
			await page.getByLabel("Destination folder").fill("Research/Papers");
			await page.getByLabel("Destination folder").fill("../outside");
			await page.getByRole("button", { name: "Save" }).click();
			await expect(page.getByRole("alert")).toContainText("vault-relative");
			const savedFilename = width === 320 ? `${"LongCaptureName".repeat(8)}.html` : "My filename.html";
			const savedFolder = width === 320 ? `Research/${"LongFolder".repeat(8)}` : "Research/Papers";
			await page.getByLabel("Filename").fill(savedFilename);
			await page.getByLabel("Destination folder").fill(savedFolder);
			await page.evaluate(() => { (window as any).failNextSave = true; });
			await page.getByRole("button", { name: "Save" }).click();
			await expect(page.getByRole("alert")).toContainText("Vault is read-only");
			await expect(page.locator(".hpp-capture-status")).toHaveText("Page ready to save.");
			await expect(page.getByLabel("Filename")).toHaveValue(savedFilename);
			await page.getByRole("button", { name: "Save" }).click();
			expect(await page.evaluate(() => (window as any).captureResult)).toEqual({
				url: "https://example.com/other",
				folder: savedFolder,
				filename: savedFilename,
				content: "<html>captured</html>",
			});
			await expect(page.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
			await expect(page.locator(".hpp-capture-saved-details dt")).toHaveText(["Filename", "Folder"]);
			await expect(page.locator(".hpp-capture-saved-details dd").nth(0)).toHaveText(savedFilename);
			await expect(page.locator(".hpp-capture-saved-details dd").nth(1)).toHaveText(savedFolder);
			expect(await page.locator(".hpp-capture-saved").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			await page.getByRole("button", { name: "Show in folder" }).click();
			await expect.poll(() => page.evaluate(() => (window as any).captureRevealed))
				.toBe(`${savedFolder}/${savedFilename}`);
			await expect(page.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
			await page.getByRole("button", { name: "Done" }).click();
			await expect(page.locator(".modal")).toHaveCount(0);
			if (width === 760 && theme === "light") {
				await page.evaluate(() => (window as any).openCapture("", ""));
				const queuedStarts = await page.evaluate(() => (window as any).captureStarts);
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await page.getByLabel("Page URL").press("Enter");
				await expect(page.locator(".hpp-capture-status")).toContainText("Will save when ready");
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
				await expect.poll(() => page.evaluate(() => (window as any).captureStarts)).toBe(queuedStarts + 1);
				await expect(page.locator(".hpp-capture-status")).toContainText("Will save when ready");
				await expect.poll(() => page.evaluate(() => (window as any).captureResult?.filename)).toBe("Example Page A title.html");
				await expect(page.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
				await page.getByRole("button", { name: "Open" }).click();
				await expect(page.locator(".modal")).toHaveCount(0);
				expect(await page.evaluate(() => (window as any).captureOpened)).toBe("Articles/Example Page A title.html");
				await page.evaluate(() => (window as any).openCapture("", ""));
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await page.getByLabel("Page URL").press("Enter");
				await page.getByLabel("Filename").fill("Edited.html");
				await expect(page.locator(".hpp-capture-status")).toHaveText("Page ready to save.");
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
				await page.getByLabel("Filename").press("Enter");
				expect(await page.evaluate(() => (window as any).captureResult?.filename)).toBe("Edited.html");
				await expect(page.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
				await page.getByRole("button", { name: "Done" }).click();
				const cancels = await page.evaluate(() => (window as any).captureCancels);
				const starts = await page.evaluate(() => (window as any).captureStarts);
				await page.evaluate(() => (window as any).openCapture("", ""));
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await expect(page.locator(".hpp-capture-status")).toContainText("Preparing page");
				await expect.poll(() => page.evaluate(() => (window as any).captureStarts)).toBe(starts + 1);
				await page.getByRole("button", { name: "Cancel" }).click();
				expect(await page.evaluate(() => (window as any).captureCancels)).toBe(cancels + 1);
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
				await page.evaluate(() => (window as any).openCapture("", ""));
				await page.getByLabel("Page URL").fill("https://example.com/slow");
				await page.getByLabel("Page URL").press("Enter");
				await expect(page.locator(".hpp-capture-status")).toContainText("Will save when ready");
				await page.getByLabel("Page URL").fill("https://example.com/new");
				await expect(page.locator(".hpp-capture-status"))
					.toHaveText("URL changed. Preparing the new page...");
				await expect(page.locator(".hpp-capture-status"))
					.toHaveText("Page ready. Press Save again to capture the changed URL.");
				expect(await page.evaluate(() => (window as any).captureResult)).toBeUndefined();
				expect(await page.evaluate(() => (window as any).captureUrls.at(-1)))
					.toBe("https://example.com/new");
				await page.getByRole("button", { name: "Save", exact: true }).click();
				await expect.poll(() => page.evaluate(() => (window as any).captureResult?.url))
					.toBe("https://example.com/new");
				await page.getByRole("button", { name: "Done" }).click();
			}
		});
	}
}
