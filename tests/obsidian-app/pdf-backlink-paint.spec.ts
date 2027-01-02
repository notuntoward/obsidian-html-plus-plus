import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type ObsidianRun, type PinnedRelease } from "./harness";
import { selectionPdf } from "./fixtures/build-synthetic-pdf";
import { activateAnnotationTool } from "./toolbar-actions";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const source = "[[sample.pdf#page=2&selection=2,0,2,46&color=blue|Saved selection]]\n";
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

async function darkPixels(page: Page, png: Buffer, border = false): Promise<number> {
	return page.evaluate(async ({ bytes, border }) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
			const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
			let dark = 0;
			for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
				if (border && x > 5 && x < canvas.width - 6 && y > 5 && y < canvas.height - 6) continue;
				const i = (y * canvas.width + x) * 4;
				if ((pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3 < (border ? 160 : 105)) dark++;
			}
			return dark;
		} finally { image.close(); }
	}, { bytes: Array.from(png), border });
}

async function openSavedBacklink(run: ObsidianRun, pdf: Buffer) {
	expect(digest(readFileSync(join(run.vault, ".obsidian", "plugins", "obsidian-html-plus-plus", "main.js"))))
		.toBe(digest(readFileSync(join(process.cwd(), "main.js"))));
	await run.page.evaluate(async ({ bytes, source, id }) => {
		const app = (window as any).app;
		// Left-group routing (covered by highlight-left-group.spec.ts) keeps the source tab; this spec predates it.
		app.plugins.plugins[id].settings.openHighlightsInLeftGroup = false;
		await app.plugins.plugins[id].saveSettings();
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		const note = await app.vault.create("Saved backlink.md", source);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(note, { state: { mode: "preview", source: true } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(pdf), source, id: PLUGIN_ID });
	await expect.poll(() => run.page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Saved backlink.md"]?.["sample.pdf"] ?? 0), { timeout: 15000 }).toBeGreaterThan(0);
	const link = run.page.locator('.markdown-reading-view a.internal-link[data-href^="sample.pdf#page=2"]');
	await expect(link).toBeVisible(); await link.click();
	const page = run.page.locator('.pdf-viewer-container .page[data-page-number="2"]');
	const target = page.locator('.textLayerNode[data-idx="2"]');
	const highlight = page.locator('.commons-pdf-backlink-highlight');
	await expect(target).toContainText("Page 2 of the disposable keyboard-peek fixture", { timeout: 15000 });
	await expect(highlight).toHaveCount(1, { timeout: 15000 });
	await target.scrollIntoViewIfNeeded();
	return { page, target, highlight };
}

test("stock PDF paints the linked highlight corner at native and increased zoom", async () => {
	const run = await launchObsidian();
	try {
		const { page, target, highlight } = await openSavedBacklink(run, selectionPdf([1, 1, 1]));
		await expect(run.page.locator(".commons-pdf-link-flash")).toHaveCount(0);
		const mark = page.locator(".commons-linked-mark");
		const toggle = run.page.locator('.workspace-leaf.mod-active [data-action="pdf-linked-marks"]');
		await expect(mark).toHaveCount(1);
		await expect(mark).toBeHidden();
		let widthRatio: number | undefined;
		for (const zoom of [false, true]) {
			if (zoom) {
				const before = (await target.boundingBox())!.width;
				await activateAnnotationTool(run.page, '[aria-label="Zoom in"]', "Zoom in");
				await expect.poll(async () => (await target.boundingBox())?.width ?? 0).toBeGreaterThan(before);
				await target.scrollIntoViewIfNeeded();
			}
			await activateAnnotationTool(run.page, "pdf-linked-marks", "Show linked highlight marks");
			await expect(toggle).toHaveAttribute("aria-pressed", "true");
			await expect(mark).toBeVisible();
			await expect.poll(async () => {
				const [corner, fill] = await Promise.all([mark.boundingBox(), highlight.boundingBox()]);
				return corner && fill ? Math.max(Math.abs(corner.x + corner.width - fill.x - fill.width),
					Math.abs(corner.y - fill.y)) : Infinity;
			}).toBeLessThan(2);
			const corner = await mark.boundingBox();
			if (!corner) throw new Error("PDF backlink mark has no painted bounds");
			const ratio = corner.width / (await target.boundingBox())!.width;
			if (widthRatio === undefined) widthRatio = ratio;
			else expect(ratio / widthRatio, "PDF bracket scales with the text").toBeCloseTo(1, 1);
			const withMark = await darkPixels(run.page, await run.page.screenshot({ clip: corner }));
			await activateAnnotationTool(run.page, "pdf-linked-marks", "Hide linked highlight marks");
			await expect(mark).toBeHidden();
			const withoutMark = await darkPixels(run.page, await run.page.screenshot({ clip: corner }));
			expect(withMark - withoutMark).toBeGreaterThanOrEqual(8);
		}
	} finally {
		await run.close();
	}
});

test("Ctrl-hovering a PDF backlink opens the shared Markdown preview and Escape dismisses it", async () => {
	const run = await launchObsidian();
	try {
		const { highlight } = await openSavedBacklink(run, selectionPdf([1, 1, 1]));
		const box = await highlight.boundingBox();
		if (!box) throw new Error("PDF backlink has no bounds");
		await run.page.keyboard.down("Control");
		try {
			await run.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			const preview = run.page.locator(".hover-popover .hpp-backlink-preview");
			await expect(preview.locator(".commons-preview-path")).toContainText("Saved backlink.md");
			await expect(preview.locator(".commons-target-outline")).toBeVisible();
			await run.page.keyboard.press("Escape");
			await expect(preview).toBeHidden();
		} finally {
			await run.page.keyboard.up("Control");
		}
	} finally {
		await run.close();
	}
});

for (const pdfPlus of [false, true]) test(`PDF++ ${pdfPlus ? "on" : "off"}: saved backlink is readable, survives reopening and flashes`, async () => {
	const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
	const pdf = selectionPdf([1, 1, 1]);
	try {
		const { page, target, highlight } = await openSavedBacklink(run, pdf);
		await run.page.waitForTimeout(1500);
		const box = await target.boundingBox(); if (!box) throw new Error("PDF glyph target has no bounds");
		const painted = await run.page.screenshot({ clip: box });
		const withOverlay = await darkPixels(run.page, painted);
		await highlight.evaluate((el: HTMLElement) => { el.style.visibility = "hidden"; });
		const baseline = await run.page.screenshot({ clip: box });
		const withoutOverlay = await darkPixels(run.page, baseline);
		const glyphWash = await run.page.evaluate(async ({ painted, baseline }) => {
			const images = await Promise.all([painted, baseline].map((bytes) => createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }))));
			try {
				const canvas = document.createElement("canvas"); canvas.width = images[0].width; canvas.height = images[0].height;
				const context = canvas.getContext("2d")!;
				context.drawImage(images[0], 0, 0); const a = context.getImageData(0, 0, canvas.width, canvas.height).data;
				context.clearRect(0, 0, canvas.width, canvas.height);
				context.drawImage(images[1], 0, 0); const b = context.getImageData(0, 0, canvas.width, canvas.height).data;
				let dark = 0, delta = 0, light = 0, lightDelta = 0;
				for (let i = 0; i < a.length; i += 4) {
					const baselineValue = (b[i] + b[i + 1] + b[i + 2]) / 3;
					const paintedValue = (a[i] + a[i + 1] + a[i + 2]) / 3;
					if (baselineValue < 50) { dark++; delta += paintedValue - baselineValue; }
					if (b[i] > 245 && b[i + 1] > 245 && b[i + 2] > 245) {
						light++;
						lightDelta += Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
					}
				}
				return { dark, delta: delta / dark, light, lightDelta: lightDelta / light };
			} finally { images.forEach((image) => image.close()); }
		}, { painted: Array.from(painted), baseline: Array.from(baseline) });
		expect(glyphWash.dark, "fixture has dark glyph pixels").toBeGreaterThan(100);
		expect(glyphWash.delta, "backlink must not wash out the painted glyphs").toBeLessThan(12);
		if (pdfPlus) {
			expect(glyphWash.light, "fixture has light background pixels").toBeGreaterThan(100);
			expect(glyphWash.lightDelta, "blue tint must stay visible on a white PDF").toBeGreaterThan(2);
			expect(glyphWash.lightDelta, "blue tint must stay visible without overpowering PDF text").toBeGreaterThan(5);
			expect(glyphWash.lightDelta, "blue tint must stay controlled over a white PDF").toBeLessThan(35);
		}
		await highlight.evaluate((el: HTMLElement) => { el.style.visibility = ""; });
		expect(withoutOverlay, "fixture must contain visible dark glyphs").toBeGreaterThan(100);
		expect(withOverlay, "painted backlink must leave the glyphs readable").toBeGreaterThan(withoutOverlay * 0.5);
		const geometry = await run.page.evaluate(() => {
			const page = document.querySelector<HTMLElement>('.pdf-viewer-container .page[data-page-number="2"]')!;
			const item = page.querySelector<HTMLElement>('.textLayerNode[data-idx="2"]')!;
			const overlay = page.querySelector<HTMLElement>('.commons-pdf-backlink-highlight')!;
			const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
			const range = document.createRange();
			let remaining = 46; let started = false; let node: Node | null;
			while ((node = walker.nextNode())) {
				const length = node.textContent?.length ?? 0;
				if (!length) continue;
				if (!started) { range.setStart(node, 0); started = true; }
				if (remaining <= length) { range.setEnd(node, remaining); break; }
				remaining -= length;
			}
			if (!node) throw new Error("Missing selected text");
			const a = range.getBoundingClientRect(); const b = overlay.getBoundingClientRect();
			return { dx: Math.abs(a.left-b.left), dy: Math.abs(a.top-b.top), dw: Math.abs(a.width-b.width), dh: Math.abs(a.height-b.height) };
		});
		expect(geometry.dx).toBeLessThan(3); expect(geometry.dy).toBeLessThan(3);
		expect(geometry.dw).toBeLessThan(3); expect(geometry.dh).toBeLessThan(3);
		expect(readFileSync(join(run.vault, "Saved backlink.md"), "utf8")).toBe(source);
		expect(digest(readFileSync(join(run.vault, "sample.pdf")))).toBe(digest(pdf));

		await run.page.evaluate(async () => {
			const app = (window as any).app;
			const pdf = app.vault.getAbstractFileByPath("sample.pdf");
			const note = app.vault.getAbstractFileByPath("Saved backlink.md");
			if (!pdf || !note) throw new Error("Fixture file is missing");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note);
			for (const old of app.workspace.getLeavesOfType("pdf")) old.detach();
			await leaf.openFile(pdf);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await page.scrollIntoViewIfNeeded();
		await expect(highlight, "saved backlink survives closing and reopening the PDF").toHaveCount(1, { timeout: 15000 });
		if (!pdfPlus) {
			const points = await target.evaluate((element) => {
				const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
				const nodes: Text[] = [];
				while (walker.nextNode()) if ((walker.currentNode as Text).length) nodes.push(walker.currentNode as Text);
				const point = (index: number) => {
					for (const node of nodes) {
						if (index < node.length) {
							const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + 1);
							const rect = range.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
						}
						index -= node.length;
					}
					throw new Error("Missing selection endpoint");
				};
				return { start: point(0), end: point(45) };
			});
			await run.page.mouse.move(points.start.x - 2, points.start.y);
			await run.page.mouse.down();
			await run.page.mouse.move(points.end.x + 2, points.end.y, { steps: 8 });
			await run.page.mouse.up();
			await expect.poll(() => run.page.evaluate(() => (window.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim()), { timeout: 5000 })
				.toBe("Page 2 of the disposable keyboard-peek fixture");
		}
		await run.page.evaluate(() => {
			const leaf = (window as any).app.workspace.getLeavesOfType("pdf")[0];
			const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
			if (!viewer) throw new Error("PDF viewer unavailable");
			viewer.currentScaleValue = "1.5"; viewer.pagesRotation = 90;
		});
		await run.page.waitForTimeout(1000);
		await page.scrollIntoViewIfNeeded();
		await expect.poll(() => run.page.evaluate(() => {
			const leaf = (window as any).app.workspace.getLeavesOfType("pdf")[0];
			const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
			const page = document.querySelector<HTMLElement>('.pdf-viewer-container .page[data-page-number="2"]');
			const item = page?.querySelector<HTMLElement>('.textLayerNode[data-idx="2"]');
			const overlay = page?.querySelector<HTMLElement>('.commons-pdf-backlink-highlight');
			if (!viewer || !item || !overlay || viewer.pagesRotation !== 90 || Math.abs(viewer.currentScale - 1.5) > 0.01) return Infinity;
			const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
			const range = document.createRange(); let count = 0; let node: Node | null;
			while ((node = walker.nextNode())) {
				const length = node.textContent?.length ?? 0; if (!length) continue;
				if (!count) range.setStart(node, 0);
				if (count + length >= 46) { range.setEnd(node, 46 - count); break; }
				count += length;
			}
			if (!node) return Infinity;
			const a = range.getBoundingClientRect(), b = overlay.getBoundingClientRect();
			return Math.max(Math.abs(a.left-b.left), Math.abs(a.top-b.top), Math.abs(a.width-b.width), Math.abs(a.height-b.height));
		}), { timeout: 15000, message: "backlink follows PDF zoom and rotation" }).toBeLessThan(3);
		await run.page.evaluate(async () => { await (window as any).app.plugins.disablePlugin("html-plus-plus"); });
		await expect(highlight, "unloading the plugin removes its overlays").toHaveCount(0);
		await expect(page.locator('.commons-pdf-backlink-layer'), "unloading the plugin removes its overlay layers").toHaveCount(0);
		await run.page.evaluate(async () => { await (window as any).app.plugins.enablePlugin("html-plus-plus"); });
		await expect(highlight, "saved backlink survives reloading the plugin").toHaveCount(1, { timeout: 15000 });

		await run.page.evaluate(async () => {
			const app = (window as any).app;
			const note = app.vault.getAbstractFileByPath("Saved backlink.md");
			if (!note) throw new Error("Source note is missing");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await run.page.locator('.workspace-leaf.mod-active .markdown-reading-view a.internal-link').click();
		const flash = run.page.locator('.workspace-leaf.mod-active .commons-pdf-link-flash');
		await expect(flash, "revisiting the PDF selection must flash").toHaveCount(1, { timeout: 6000 });
		const clip = await flash.evaluate((el) => {
			const animation = el.getAnimations()[0]; if (!animation) throw new Error("Missing flash animation");
			animation.pause(); animation.currentTime = 100;
			const rect = el.querySelector('path.commons-target-outline')!.getBoundingClientRect();
			return { x: rect.left-2, y: rect.top-2, width: rect.width+4, height: rect.height+4 };
		});
		const peak = await darkPixels(run.page, await run.page.screenshot({ clip }), true);
		const revisitHighlight = run.page.locator('.workspace-leaf.mod-active .commons-pdf-backlink-highlight');
		await expect(revisitHighlight, "saved backlink appears on the revisited PDF").toHaveCount(1, { timeout: 15000 });
		const targetBox = await revisitHighlight.boundingBox();
		if (!targetBox) throw new Error("Revisited backlink has no bounds");
		expect(clip.x).toBeLessThanOrEqual(targetBox.x);
		expect(clip.y).toBeLessThanOrEqual(targetBox.y);
		expect(clip.x + clip.width).toBeGreaterThanOrEqual(targetBox.x + targetBox.width);
		expect(clip.y + clip.height).toBeGreaterThanOrEqual(targetBox.y + targetBox.height);
		// Sample inside the fade window recorded in docs/keyboard-peek/HANDOFF.md (hold 1.4 s, fade 0.6 s).
		await flash.evaluate((el) => {
			const animation = el.getAnimations()[0];
			animation.currentTime = Number(animation.effect!.getComputedTiming().endTime) - 100;
		});
		const faded = await darkPixels(run.page, await run.page.screenshot({ clip }), true);
		expect(peak, "arrival flash paints an outline over the backlink").toBeGreaterThan(10);
		expect(faded, "arrival flash visibly fades").toBeLessThan(peak / 2);
		await flash.evaluate((el) => el.getAnimations()[0].finish());
		const sourceLeaves = await run.page.evaluate(() => {
			const leaves = (window as any).app.workspace.getLeavesOfType("markdown").filter((candidate: any) => candidate.view.file?.path === "Saved backlink.md");
			Reflect.set(window, "savedSourceLeaves", leaves);
			return leaves.length;
		});
		// Stock PDF replaces the source tab; PDF++ opens the PDF in its own tab and leaves one more source tab.
		expect(sourceLeaves, "source-note tabs before reuse").toBe(pdfPlus ? 2 : 1);
		await run.page.mouse.click(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { button: "right" });
		await run.page.locator(".menu:visible .menu-item").filter({ hasText: /^Open linking note$/ }).click();
		await expect.poll(() => run.page.evaluate(() => {
			const app = (window as any).app;
			return { reused: (Reflect.get(window, "savedSourceLeaves") as unknown[]).includes(app.workspace.activeLeaf), count: app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file?.path === "Saved backlink.md").length };
		})).toEqual({ reused: true, count: sourceLeaves });
		const sourceFlash = run.page.locator("a.hpp-reference-flash");
		await expect(sourceFlash).toBeVisible();
		const paintedFlash = await sourceFlash.evaluate((element) => {
			const animation = element.getAnimations()[0];
			if (!animation) throw new Error("Source link has no flash animation");
			animation.pause();
			animation.currentTime = 0;
			const beginning = getComputedStyle(element).backgroundColor;
			animation.currentTime = 1199;
			const ending = getComputedStyle(element).backgroundColor;
			return { beginning, ending, width: element.getBoundingClientRect().width };
		});
		expect(paintedFlash.width).toBeGreaterThan(20);
		expect(paintedFlash.beginning).not.toBe(paintedFlash.ending);
		expect(paintedFlash.beginning).not.toBe("rgba(0, 0, 0, 0)");
		await expect.poll(() => run.page.evaluate(() => {
			const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((candidate: any) => candidate.view.file?.path === "Saved backlink.md");
			if (!leaf) return "";
			return leaf.view.editor?.getSelection() || leaf.view.containerEl.querySelector("a.hpp-reference-flash")?.getAttribute("data-href") || "";
		}), { timeout: 5000 }).toContain("sample.pdf#page=2&selection=2,0,2,46");
		expect(readFileSync(join(run.vault, "Saved backlink.md"), "utf8")).toBe(source);
		expect(digest(readFileSync(join(run.vault, "sample.pdf")))).toBe(digest(pdf));
	} finally { await run.close(); }
	expect(run.errors).toEqual([]);
});
