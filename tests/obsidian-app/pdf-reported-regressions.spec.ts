import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { highlightContextPdf, samplePdf } from "./fixtures/build-synthetic-pdf";

const STEADY = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

async function darkBorderPixels(page: Page, png: Buffer): Promise<number> {
	return page.evaluate(async (bytes) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
			let dark = 0;
			for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
				if (x > 5 && x < canvas.width - 6 && y > 5 && y < canvas.height - 6) continue;
				const i = (y * canvas.width + x) * 4;
				if (pixels[i] < 160 && pixels[i + 1] < 160 && pixels[i + 2] < 160) dark++;
			}
			return dark;
		} finally {
			image.close();
		}
	}, Array.from(png));
}

async function seed(page: Page, content: string, mode = "preview", pdf = samplePdf({ background: [1, 1, 1], cropTarget: true }).pdf): Promise<void> {
	await page.evaluate(async ({ bytes, content, mode }) => {
		const app = (window as any).app;
		await app.vault.createBinary("preview.pdf", Uint8Array.from(bytes).buffer);
		const file = await app.vault.create("Links.md", content);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file, { state: { mode } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(pdf), content, mode });
}

async function sampledColors(page: Page, points: { x: number; y: number }[]): Promise<number[][]> {
	const png = await page.screenshot();
	return page.evaluate(async ({ bytes, points }) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			const scale = image.width / innerWidth;
			return points.map(({ x, y }) => Array.from(context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data).slice(0, 3));
		} finally {
			image.close();
		}
	}, { bytes: Array.from(png), points });
}

async function visibleWords(page: Page, selector: string, words: string): Promise<boolean> {
	return page.locator(selector).evaluate((root, words) => {
		const node = Array.from(root.querySelectorAll<HTMLElement>(".textLayerNode[data-idx]")).find((el) => el.textContent?.startsWith(words));
		const viewport = root.querySelector(".pdf-viewer-container")?.getBoundingClientRect();
		if (!node || !viewport) return false;
		const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
		const texts: Text[] = [];
		while (walker.nextNode()) if (walker.currentNode.textContent?.length) texts.push(walker.currentNode as Text);
		if (!texts.length) return false;
		const range = document.createRange();
		range.setStart(texts[0], 0);
		let remaining = words.length;
		for (const text of texts) {
			if (remaining <= text.length) {
				range.setEnd(text, remaining);
				break;
			}
			remaining -= text.length;
		}
		if (range.toString() !== words) throw new Error("Incorrect expected glyph range");
		const bounds = range.getBoundingClientRect();
		return bounds.width > 0 && bounds.height > 0 && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom &&
			bounds.left >= viewport.left && bounds.right <= viewport.right;
	}, words);
}

async function seedHtml(page: Page, mode = "preview"): Promise<void> {
	await page.evaluate(async (mode) => {
		const app = Reflect.get(window, "app");
		await app.vault.create("Colors.html", '<!doctype html><html><body><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">BLUE TARGET</span></p><p><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">PINK CONTEXT</span></p></body></html>');
		const note = await app.vault.create("Colors.md", "[[Colors.html#hl=1|Blue target]]");
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(note, { state: { mode } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, mode);
}

for (const trigger of ["click", "preview open"]) test(`HTML highlight arrival flashes through ${trigger}`, async () => {
	const run = await launchObsidian();
	try {
		await seedHtml(run.page, trigger === "click" ? "preview" : "source");
		if (trigger === "click") await run.page.locator(".markdown-preview-view a.internal-link").click();
		else {
			await run.page.evaluate(() => {
				const editor = Reflect.get(window, "app").workspace.activeLeaf.view.editor;
				editor.setCursor({ line: 0, ch: 5 });
				editor.focus();
			});
			await run.page.mouse.move(8, 8);
			await run.page.keyboard.down("Control");
			const popover = run.page.locator(".popover.hover-popover");
			await expect(popover.locator("iframe")).toBeVisible({ timeout: 8000 });
			await run.page.keyboard.press("Control+Enter");
			await run.page.keyboard.up("Control");
			await run.page.keyboard.press("Enter");
		}
		await expect.poll(() => run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)");
			const flash = frame?.contentDocument?.querySelector<SVGSVGElement>(".commons-link-flash");
			return !!flash?.getAnimations().length;
		}), { timeout: 10000, message: "linked HTML highlight shows the shared commons arrival flash" }).toBe(true);
		const arrival = await run.page.evaluateHandle(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)")!;
			const flash = frame.contentDocument!.querySelector<SVGSVGElement>(".commons-link-flash")!;
			const animation = flash.getAnimations()[0];
			animation.pause();
			animation.currentTime = 100;
			const rect = flash.querySelector("path.commons-target-outline")!.getBoundingClientRect();
			const target = frame.contentDocument!.querySelector(".single-file-highlight")!.getBoundingClientRect();
			const box = frame.getBoundingClientRect();
			return { animation, x: box.left + rect.left + rect.width / 2, y: box.top + rect.top + rect.height / 2,
				enclosed: rect.left <= target.left + 1 && rect.right >= target.right - 1 && rect.top <= target.top + 1 && rect.bottom >= target.bottom - 1 };
		});
		const point = await arrival.evaluate(({ x, y, enclosed }) => ({ x, y, enclosed }));
		expect(point.enclosed, "arrival outline encloses the linked highlight").toBe(true);
		const [peak] = await sampledColors(run.page, [point]);
		await arrival.evaluate(({ animation }) => {
			animation.currentTime = Number(animation.effect!.getComputedTiming().endTime) - 1;
		});
		const [faded] = await sampledColors(run.page, [point]);
		expect(Math.max(...peak.map((channel, i) => Math.abs(channel - faded[i]))), "painted arrival fill visibly fades").toBeGreaterThan(20);
		await arrival.dispose();
	} finally {
		await run.close();
	}
});

test("class-only HTML highlight preserves its blue fill and dims competing pink highlights in preview", async () => {
	const run = await launchObsidian();
	try {
		await seedHtml(run.page);
		await run.page.locator(".markdown-preview-view a.internal-link").hover();
		await run.page.keyboard.down("Control");
		const frame = run.page.frameLocator(".popover.hover-popover iframe");
		await expect(frame.locator("path.commons-target-outline")).toHaveCount(1, { timeout: 10000 });
		const colors = await frame.locator("body").evaluate((body) => {
			const color = (id: string) => body.ownerDocument.defaultView!.getComputedStyle(body.querySelector(`[data-singlefile-highlight-id="${id}"]`)!).backgroundColor;
			return { target: color("1"), other: color("2") };
		});
		expect(colors.target, "blue saved highlight is painted, not transparent").not.toMatch(/transparent|rgba\(0, 0, 0, 0\)/);
		expect(colors.target).not.toBe(colors.other);
		const frameBox = await run.page.locator(".popover.hover-popover iframe").boundingBox();
		const points = await frame.locator(".single-file-highlight").evaluateAll((spans) => spans.map((span) => {
			const box = span.getBoundingClientRect();
			return { x: box.right - 1, y: box.bottom - 1 };
		}));
		const [targetPixel, contextPixel] = await sampledColors(run.page, points.map(({ x, y }) => ({ x: x + frameBox!.x, y: y + frameBox!.y })));
		expect(targetPixel[2] - targetPixel[0], "blue fill is visible in the screenshot").toBeGreaterThan(15);
		expect(255 - Math.min(...contextPixel), "other highlight is visibly de-emphasized").toBeLessThan((255 - Math.min(...targetPixel)) / 2);
		await run.page.keyboard.up("Control");
	} finally {
		await run.close();
	}
});

for (const pdfPlus of [false, true]) {
	const options = { steadyLinksRepo: STEADY, ...(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {}) };
	const prefix = `PDF++ ${pdfPlus ? "on" : "off"}`;

	test(`${prefix} PDF highlight preview dims a nearby nonmatching highlight`, async () => {
		const run = await launchObsidian(options);
		try {
			await seed(run.page, "[[preview.pdf#page=1&selection=0,0,0,20|Highlighted target]]", "preview", highlightContextPdf());
			await run.page.locator(".markdown-preview-view a.internal-link").hover();
			await run.page.keyboard.down("Control");
			const popover = run.page.locator(".popover.hover-popover");
			await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 10000 });
			const points = await popover.locator("section.highlightAnnotation").evaluateAll((sections) => sections.map((section) => {
				const box = section.getBoundingClientRect();
				return { x: box.left + 3, y: box.top + box.height / 2 };
			}));
			expect(points).toHaveLength(2);
			const [target, other] = await sampledColors(run.page, points);
			expect(target[0], "target retains its yellow fill").toBeGreaterThan(245);
			expect(target[1]).toBeGreaterThan(245);
			// The fixture's /CA 0.5 blends yellow halfway into the white page.
			expect(target[2]).toBeGreaterThanOrEqual(120);
			expect(target[2]).toBeLessThanOrEqual(145);
			expect(other[2], "nonmatching yellow is visibly whitened").toBeGreaterThan(210);
		} finally {
			await run.close();
		}
	});

	test(`${prefix} annotation link arrival flashes the linked highlight`, async () => {
		test.setTimeout(30000);
		const run = await launchObsidian(options);
		try {
			await seed(run.page, "[[preview.pdf#page=2|Warmup]]");
			await run.page.locator(".markdown-preview-view a.internal-link").click();
			const annotation = run.page.locator(".workspace-leaf.mod-active section.highlightAnnotation");
			await expect(annotation).toHaveCount(1, { timeout: 10000 });
			const id = await annotation.getAttribute("data-annotation-id");
			await run.page.evaluate(async (id) => {
				const app = Reflect.get(window, "app");
				const file = app.vault.getFileByPath("Links.md");
				await app.vault.process(file, () => `[[preview.pdf#page=2&annotation=${id}|Highlight]]`);
				const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view.file?.path === "Links.md") ?? app.workspace.getLeaf("tab");
				await leaf.openFile(file, { state: { mode: "preview" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, id);
			await run.page.locator(".markdown-preview-view a.internal-link").filter({ hasText: "Highlight" }).click();
			await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-link-flash"), "linked PDF annotation flashes on arrival").toHaveCount(1, { timeout: 6000 });
		} finally {
			await run.close();
		}
	});

	test(`${prefix} rectangle embed peek fits every outline edge at either inline width`, async () => {
		const run = await launchObsidian(options);
		try {
			await run.page.setViewportSize({ width: 768, height: 1024 });
			await seed(run.page, "Before\n![[preview.pdf#page=2&rect=60,180,540,420]]\n\nBefore narrow\n![[preview.pdf#page=2&rect=60,180,540,420&width=300]]", "source");
			for (const line of [1, 4]) {
				await run.page.evaluate((line) => {
					const editor = Reflect.get(window, "app").workspace.activeLeaf.view.editor;
					editor.setCursor({ line, ch: 0 });
					editor.focus();
				}, line);
				await run.page.mouse.move(8, 8);
				await run.page.keyboard.down("Control");
				const popover = run.page.locator(".popover.hover-popover");
				await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 10000 });
				const fit = await popover.evaluate((root) => {
					const path = root.querySelector("path.commons-target-outline")!.getBoundingClientRect();
					const scroller = root.querySelector<HTMLElement>(".pdf-viewer-container")!;
					const viewport = scroller.getBoundingClientRect();
					return { left: path.left - viewport.left, right: viewport.left + scroller.clientWidth - path.right,
						top: path.top - viewport.top, bottom: viewport.top + scroller.clientHeight - path.bottom };
				});
				for (const [edge, gap] of Object.entries(fit)) expect(gap, `whole rectangle ${edge} edge is visible`).toBeGreaterThanOrEqual(0);
				await expect.poll(() => visibleWords(run.page, ".popover.hover-popover", "CROP TARGET")).toBe(true);
				await run.page.keyboard.up("Control");
				await expect(popover).toHaveCount(0);
			}
		} finally {
			await run.close();
		}
	});

	for (const kind of ["page", "selection", "offset"] as const) {
		test(`${prefix} manual ${kind} preview shows useful complete text`, async () => {
			const run = await launchObsidian(options);
			try {
				await run.page.setViewportSize({ width: 768, height: 1024 });
				// An offset link saves where the content begins: just above the 18pt text at baseline 300.
				const subpath = kind === "page" ? "page=2" : kind === "selection" ? "page=2&selection=4,0,4,20" : "page=2&offset=0,320,1";
				await seed(run.page, `[[preview.pdf#${subpath}|Target]]`);
				await run.page.locator(".markdown-preview-view a.internal-link").hover();
				await run.page.keyboard.down("Control");
				const popup = run.page.locator(".popover.hover-popover");
				await expect(popup).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 12000 });
				await expect.poll(() => visibleWords(run.page, ".popover.hover-popover", kind === "page" ? "SYNTHETIC PAGE 2" : kind === "selection" ? "HIGHLIGHTED SENTENCE" : "CROP TARGET"), {
					message: `${kind} preview must show the complete reference text, not a clipped sliver`,
				}).toBe(true);
				await popup.screenshot({ path: test.info().outputPath(`${kind}-preview.png`) });
			} finally {
				await run.close();
			}

		});
	}

	test(`${prefix} clicked search link searches and reveals its result without Enter`, async () => {
		const run = await launchObsidian(options);
		try {
			await seed(run.page, "[[preview.pdf#search=CROP%20TARGET|Search target]]");
			await run.page.locator(".markdown-preview-view a.internal-link").click();
			await expect(run.page.locator(".pdf-viewer-container .textLayer .textLayerNode").first()).toBeVisible({ timeout: 10000 });
			await expect.poll(() => run.page.evaluate(() => {
				const root = document.querySelector(".workspace-leaf.mod-active");
				const match = Array.from(root?.querySelectorAll<HTMLElement>(".textLayer .highlight.selected") ?? []).find((el) => el.textContent === "CROP TARGET");
				const bounds = match?.getBoundingClientRect();
				const viewport = root?.querySelector(".pdf-viewer-container")?.getBoundingClientRect();
				return !!bounds && !!viewport && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom && bounds.width > 0;
			}), { timeout: 12000, message: "clicked search link must execute and reveal CROP TARGET without an extra Enter" }).toBe(true);
		} finally {
			await run.close();
		}
	});

	test(`${prefix} clicked rectangle flashes and then fades`, async () => {
		const run = await launchObsidian(options);
		try {
			await seed(run.page, "[[preview.pdf#page=2&rect=60,180,540,420|Rectangle]]");
			await run.page.locator(".markdown-preview-view a.internal-link").click();
			const flash = run.page.locator(".workspace-leaf.mod-active .commons-pdf-link-flash");
			await expect(flash, "rectangle arrival must flash as well as navigate").toHaveCount(1, { timeout: 6000 });
			const opacity = await flash.evaluate((el) => {
				const animation = el.getAnimations()[0];
				animation.pause();
				animation.currentTime = 100;
				const peak = Number(getComputedStyle(el).opacity);
				// The shared flash holds before fading (commons docs/keyboard-peek/HANDOFF.md, 2026-12-18).
				animation.currentTime = Number(animation.effect!.getComputedTiming().endTime) - 100;
				const difference = peak - Number(getComputedStyle(el).opacity);
				animation.currentTime = 100;
				return difference;
			});
			expect(opacity).toBeGreaterThan(0.5);
			const bounds = await flash.locator("path.commons-target-outline").evaluate((path) => {
				const outline = path.getBoundingClientRect();
				const page = path.closest(".page")!.getBoundingClientRect();
				return {
					enclosed: outline.left <= page.left + page.width * 60 / 595 && outline.right >= page.left + page.width * 540 / 595 &&
						outline.top <= page.top + page.height * (842 - 420) / 842 && outline.bottom >= page.top + page.height * (842 - 180) / 842,
					clip: { x: outline.left - 2, y: outline.top - 2, width: outline.width + 4, height: outline.height + 4 },
				};
			});
			expect(bounds.enclosed, "arrival flash surrounds the linked rectangle").toBe(true);
			const peakPixels = await darkBorderPixels(run.page, await run.page.screenshot({ clip: bounds.clip }));
			await flash.evaluate((el) => {
				const animation = el.getAnimations()[0];
				animation.currentTime = Number(animation.effect!.getComputedTiming().endTime) - 100;
			});
			const fadedPixels = await darkBorderPixels(run.page, await run.page.screenshot({ clip: bounds.clip }));
			expect(peakPixels, "rectangle border is painted").toBeGreaterThan(20);
			expect(fadedPixels, "painted rectangle border fades").toBeLessThan(peakPixels / 2);
			await flash.evaluate((el) => el.getAnimations()[0].finish());
			await expect(flash).toHaveCount(0);
		} finally {
			await run.close();
		}
	});

	test(`${prefix} keyboard enters an unexposed rectangle embed and peeks`, async () => {
		const run = await launchObsidian(options);
		try {
			await seed(run.page, "Before the crop\n![[preview.pdf#page=2&rect=60,180,540,420]]\nAfter the crop", "source");
			await expect(run.page.locator(".internal-embed")).toBeVisible();
			await run.page.evaluate(() => {
				const editor = (window as any).app.workspace.activeLeaf.view.editor;
				editor.setCursor({ line: 0, ch: 0 });
				editor.focus();
			});
			await run.page.mouse.move(8, 8);
			await run.page.keyboard.press("ArrowDown");
			await run.page.keyboard.down("Control");
			await expect(run.page.locator(".popover.hover-popover"), "keyboard must peek the rendered embed without its edit button").toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 8000 });
		} finally {
			await run.close();
		}
	});
}
