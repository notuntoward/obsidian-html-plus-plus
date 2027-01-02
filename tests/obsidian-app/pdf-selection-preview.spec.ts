import { expect, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { type PinnedRelease } from "./harness";
import { test } from "./shared";
import { inMatrix } from "./matrix";
import { selectionPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const CASES = [
	{ name: "sentence", selection: "2,0,2,46", words: ["Page 2 of the disposable keyboard-peek fixture"] },
	{ name: "second repetition", selection: "8,0,8,15", words: ["REPEATED PHRASE"], occurrence: 1 },
	{ name: "ligature", selection: "10,0,10,6", words: ["office"] },
	{ name: "split tokens", selection: "11,0,13,6", words: ["SPLIT", "TOKENS"] },
	{ name: "two lines", selection: "14,0,15,14", words: ["MULTILINE FIRST", "MULTILINE LAST"] },
	{ name: "rotated", selection: "16,0,16,12", words: ["ROTATED TEXT"] },
];

async function paintedOutlinePixels(page: Page, screenshot: Buffer, rect: { left: number; top: number; right: number; bottom: number }): Promise<number> {
	return page.evaluate(async ({ bytes, rect }) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, image.width, image.height).data;
			const scale = image.width / innerWidth;
			let dark = 0;
			for (let y = Math.max(0, Math.floor((rect.top - 1) * scale)); y <= Math.min(image.height - 1, Math.ceil((rect.bottom + 1) * scale)); y++) {
				for (let x = Math.max(0, Math.floor((rect.left - 1) * scale)); x <= Math.min(image.width - 1, Math.ceil((rect.right + 1) * scale)); x++) {
					const edge = x / scale <= rect.left + 1 || x / scale >= rect.right - 1 || y / scale <= rect.top + 1 || y / scale >= rect.bottom - 1;
					if (!edge) continue;
					const index = (y * image.width + x) * 4;
					if (pixels[index] < 160 && pixels[index + 1] < 160 && pixels[index + 2] < 160) dark++;
				}
			}
			return dark;
		} finally {
			image.close();
		}
	}, { bytes: Array.from(screenshot), rect });
}

for (const [p, pdfPlus] of [false, true].entries()) {
	for (const [g, gesture] of (["hover", "editor hover", "keyboard"] as const).entries()) {
		for (const [i, item] of CASES.entries()) {
			if (!inMatrix(p, g, i)) continue;
			test(`PDF++ ${pdfPlus ? "on" : "off"} ${gesture}: encloses ${item.name}`, async ({ launch }, testInfo) => {
				const run = await launch({
					steadyLinksRepo: "C:/Users/scott/repos/obsidian-steady-links",
					...(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {}),
				});
				const page = run.page;
				try {
					await page.setViewportSize({ width: 768, height: 1024 });
					await page.evaluate(async ({ bytes, selection, gesture }) => {
						const app = (window as any).app;
						await app.vault.createBinary("selection.pdf", Uint8Array.from(bytes).buffer);
						await app.vault.create("Selection.md", `[[selection.pdf#page=2&selection=${selection}&color=yellow|Open case]]\n\nCursor parking place.`);
						const leaf = app.workspace.getLeaf("tab");
						await leaf.openFile(app.vault.getFileByPath("Selection.md"), { state: { mode: gesture === "hover" ? "preview" : "source" } });
						app.workspace.setActiveLeaf(leaf, { focus: true });
						if (gesture === "keyboard") {
							leaf.view.editor.setCursor({ line: 0, ch: 5 });
							leaf.view.editor.focus();
						} else if (gesture === "editor hover") {
							leaf.view.editor.setCursor({ line: 2, ch: 0 });
							leaf.view.editor.focus();
						}
					}, { bytes: Array.from(selectionPdf()), selection: item.selection, gesture });
					await page.waitForTimeout(400);
					await page.mouse.move(70, 900);
					await page.keyboard.down("Control");
					if (gesture === "hover") await page.locator(".markdown-preview-view a.internal-link").hover();
					if (gesture === "editor hover") await page.locator(".cm-content .cm-hmd-internal-link").first().hover();
					const popup = page.locator(".popover.hover-popover");
					await expect(popup).toHaveCount(1, { timeout: 15000 });
					await expect(popup.locator('.page[data-page-number="2"] .textLayer')).toHaveCount(1, { timeout: 15000 });
					// Observe the settled result, including late PDF++ selection and scale changes.
					await expect(popup).not.toHaveClass(/commons-pdf-preview-pending/, { timeout: 8000 });
					await page.waitForTimeout(500);
					const geometry = await page.evaluate(({ words, occurrence }) => {
						const pop = document.querySelector<HTMLElement>(".popover.hover-popover")!;
						const layer = pop.querySelector<HTMLElement>('.page[data-page-number="2"] .textLayer')!;
						const bounds = (el: Element | DOMRect) => {
							const r = el instanceof Element ? el.getBoundingClientRect() : el;
							return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
						};
						const nodes = Array.from(layer.querySelectorAll<HTMLElement>(":scope > span"));
						const fragments = words.map((word) => {
							const el = nodes.filter((node) => node.textContent?.startsWith(word))[occurrence ?? 0];
							if (!el) throw new Error(`Missing expected text: ${word}`);
							const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
							const textNodes: Text[] = [];
							while (walker.nextNode()) {
								const text = walker.currentNode as Text;
								if (text.length) textNodes.push(text);
							}
							if (!textNodes.length) throw new Error(`Missing glyphs: ${word}`);
							const range = document.createRange();
							// PDF.js adds padded highlight wrappers; enclose the glyphs,
							// not the padding of the viewer's own selection decoration.
							range.setStart(textNodes[0], 0);
							let remaining = word.length;
							for (const text of textNodes) {
								if (remaining <= text.length) {
									range.setEnd(text, remaining);
									break;
								}
								remaining -= text.length;
							}
							if (range.toString() !== word) throw new Error(`Incorrect expected glyph range: ${word}`);
							return bounds(range.getBoundingClientRect());
						});
						const outline = pop.querySelector<SVGPathElement>("path.commons-target-outline");
						const inverse = outline?.getScreenCTM()?.inverse();
						const glyphsInside = !!outline && !!inverse && fragments.every((rect) =>
							[[rect.left, rect.top], [rect.right, rect.top], [rect.left, rect.bottom], [rect.right, rect.bottom]]
								.every(([x, y]) => outline.isPointInFill(new DOMPoint(x, y).matrixTransform(inverse))));
						return {
							fragments,
							glyphsInside,
							outline: outline ? bounds(outline) : null,
							viewport: bounds(pop.querySelector(".pdf-viewer-container")!),
							pending: !!pop.querySelector(".commons-pdf-preview-pending") || pop.classList.contains("commons-pdf-preview-pending"),
							nodes: nodes.map((node) => ({ text: node.textContent, index: node.dataset.idx, selected: node.className })),
						};
					}, { words: item.words, occurrence: item.occurrence });
					const geometryPath = testInfo.outputPath("geometry.json");
					writeFileSync(geometryPath, JSON.stringify(geometry, null, 2));
					await testInfo.attach("geometry", { path: geometryPath, contentType: "application/json" });
					const screenshot = await page.screenshot({ path: testInfo.outputPath("preview.png") });
					expect(geometry.pending).toBe(false);
					expect(geometry.glyphsInside, "joined contour encloses every glyph corner, not just the overall bounding box").toBe(true);
					expect(geometry.outline, "selection preview must paint its target outline").not.toBeNull();
					expect(await paintedOutlinePixels(page, screenshot, geometry.outline!), "black outline must be painted").toBeGreaterThan(10);
					for (const fragment of geometry.fragments) {
						const outline = geometry.outline!;
						expect(outline.left, "outline encloses target left").toBeLessThanOrEqual(fragment.left);
						expect(outline.right, "outline encloses target right").toBeGreaterThanOrEqual(fragment.right);
						expect(outline.top, "outline encloses target top").toBeLessThanOrEqual(fragment.top);
						expect(outline.bottom, "outline encloses target bottom").toBeGreaterThanOrEqual(fragment.bottom);
						expect(fragment.top, "complete target visible at top").toBeGreaterThanOrEqual(geometry.viewport.top);
						expect(fragment.bottom, "complete target visible at bottom").toBeLessThanOrEqual(geometry.viewport.bottom);
						expect(fragment.left, "complete target visible at left").toBeGreaterThanOrEqual(geometry.viewport.left);
						expect(fragment.right, "complete target visible at right").toBeLessThanOrEqual(geometry.viewport.right);
					}
					const errors = run.errors.filter((error) => !(/Request failed, status 403/.test(error) && /checkForUpdates/.test(error)));
					expect(errors).toEqual([]);
				} finally {
					await page.keyboard.up("Control").catch(() => undefined);
					await run.close();
				}
			});
		}
	}
}

for (const pdfPlus of [false, true]) {
	test(`PDF++ ${pdfPlus ? "on" : "off"} click navigation flashes every selected fragment`, async ({ launch }, testInfo) => {
		test.setTimeout(120000);
		const run = await launch({
			...(pdfPlus ? { steadyLinksRepo: "C:/Users/scott/repos/obsidian-steady-links", pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {}),
		});
		const page = run.page;
		try {
			await page.setViewportSize({ width: 768, height: 1024 });
			await page.evaluate(async ({ bytes, cases }) => {
				const app = (window as any).app;
				await app.vault.createBinary("selection.pdf", Uint8Array.from(bytes).buffer);
				await app.vault.create("Clicks.md", cases.map((item) => `[[selection.pdf#page=2&selection=${item.selection}&color=yellow|${item.name}]]`).join("\n\n"));
			}, { bytes: Array.from(selectionPdf()), cases: CASES });
			for (const item of CASES) {
				await test.step(item.name, async () => {
					await page.evaluate(async () => {
						const app = (window as any).app;
						const existing = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === "Clicks.md");
						const leaf = existing ?? app.workspace.getLeaf("tab");
						if (!existing) await leaf.openFile(app.vault.getFileByPath("Clicks.md"), { state: { mode: "preview" } });
						app.workspace.setActiveLeaf(leaf, { focus: true });
					});
					await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").filter({ hasText: item.name }).click();
					const flash = page.locator(".workspace-leaf.mod-active .commons-pdf-link-flash");
					await expect(flash, "navigation must visibly flash the exact target").toHaveCount(1, { timeout: 6000 });
					const result = await flash.evaluate((el, item) => {
						const animations = el.getAnimations();
						if (animations.length !== 1) throw new Error("Missing target flash animation");
						const animation = animations[0];
						const duration = Number(animation.effect?.getTiming().duration ?? 2000);
						const peakTime = duration * 0.5;
						const fadeTime = duration * 0.95;
						animation.pause();
						animation.currentTime = peakTime;
						const peak = Number(getComputedStyle(el).opacity);
						animation.currentTime = fadeTime;
						const faded = Number(getComputedStyle(el).opacity);
						animation.currentTime = peakTime;
						const outline = el.querySelector("path.commons-target-outline")!.getBoundingClientRect();
						const page = el.closest(".page")!;
						const nodes = Array.from(page.querySelectorAll<HTMLElement>(".textLayer > span"));
						const targets = item.words.map((word) => {
							const node = nodes.filter((node) => node.textContent?.startsWith(word))[item.occurrence ?? 0];
							if (!node) throw new Error(`Missing target ${word}`);
							const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
							const texts: Text[] = [];
							while (walker.nextNode()) {
								const text = walker.currentNode as Text;
								if (text.length) texts.push(text);
							}
							const range = document.createRange();
							range.setStart(texts[0], 0);
							let remaining = word.length;
							for (const text of texts) {
								if (remaining <= text.length) {
									range.setEnd(text, remaining);
									break;
								}
								remaining -= text.length;
							}
							if (range.toString() !== word) throw new Error(`Incorrect expected glyph range: ${word}`);
							const rect = range.getBoundingClientRect();
							const viewport = el.closest(".pdf-viewer-container")!.getBoundingClientRect();
							return {
								enclosed: outline.left <= rect.left && outline.right >= rect.right && outline.top <= rect.top && outline.bottom >= rect.bottom,
								visible: rect.top >= viewport.top && rect.bottom <= viewport.bottom && rect.left >= viewport.left && rect.right <= viewport.right,
							};
						});
						return { peak, faded, fadeTime, targets, outline: { left: outline.left, top: outline.top, right: outline.right, bottom: outline.bottom } };
					}, item);
					expect(result.peak - result.faded, "target flash must visibly fade").toBeGreaterThan(0.5);
					expect(result.targets).toEqual(item.words.map(() => ({ enclosed: true, visible: true })));
					const bright = await page.screenshot({ path: testInfo.outputPath(`${item.name}-flash.png`) });
					const brightPixels = await paintedOutlinePixels(page, bright, result.outline);
					await flash.evaluate((el, time) => { el.getAnimations()[0].currentTime = time; }, result.fadeTime);
					const faded = await page.screenshot();
					const fadedPixels = await paintedOutlinePixels(page, faded, result.outline);
					expect(brightPixels, "arrival flash must paint a visible outline").toBeGreaterThan(10);
					expect(fadedPixels, "arrival flash must fade in the painted result").toBeLessThan(brightPixels / 2);
					await flash.evaluate((el) => el.getAnimations().forEach((animation) => animation.finish()));
					await expect(flash).toHaveCount(0);
				});
			}
			const errors = run.errors.filter((error) => !(/Request failed, status 403/.test(error) && /checkForUpdates/.test(error)));
			expect(errors).toEqual([]);
		} finally {
			await run.close();
		}
	});
}
