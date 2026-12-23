import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchObsidian } from "./harness";
import { buildSyntheticPdf, samplePdf } from "./fixtures/build-synthetic-pdf";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const REAL_PDF = "C:/Users/scott/repos/pdf-link-smoke/Reliability Review 2026.pdf";
// Page 4 of the real PDF: the failure-rate chart occupies PDF y 393-631.
const CHART_RECT = "rect=56,393,556,631";
const RECT_SUB = "rect=60,180,540,420";

async function seedReal(page: Page): Promise<void> {
	const bytes = Array.from(readFileSync(REAL_PDF));
	await page.evaluate(async (bytes) => {
		const app = (window as any).app;
		await app.vault.createBinary("reliability.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("RealFull.md", "![[reliability.pdf#page=4]]\n");
		await app.vault.create("RealChart.md", "![[reliability.pdf#page=4&rect=56,393,556,631]]\n");
		await app.vault.create("RealChartSmall.md", "![[reliability.pdf#page=4&rect=56,393,556,631&width=300]]\n");
	}, bytes);
}

async function seedSynthetic(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes, rect }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("SynthFull.md", "![[sample.pdf#page=2]]\n");
		await app.vault.create("SynthRect.md", `![[sample.pdf#page=2&${rect}]]\n`);
	}, { bytes: Array.from(pdf), rect: RECT_SUB });
}

async function openNote(page: Page, path: string, cropped: boolean): Promise<void> {
	await page.evaluate(async (path) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown")[0] ?? app.workspace.getLeaf(true);
		await leaf.openFile(app.vault.getFileByPath(path), { state: { mode: "preview" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, path);
	await expect
		.poll(
			() =>
				page.evaluate((cropped) => {
					const embed = document.querySelector(".markdown-preview-view .internal-embed.pdf-embed");
					if (!embed) return false;
					if (!cropped) return !!embed.querySelector(".page canvas");
					const crop = embed.querySelector(".commons-pdf-rect-canvas");
					return !!crop && !!crop.getAttribute("data-rendered");
				}, cropped),
			{ timeout: 25_000 },
		)
		.toBe(true);
}

function geometry(page: Page) {
	return page.evaluate(() => {
		const embed = document.querySelector<HTMLElement>(".markdown-preview-view .internal-embed.pdf-embed")!;
		const toolbar = embed.querySelector<HTMLElement>(".pdf-toolbar");
		const crop = embed.querySelector<HTMLCanvasElement>(".commons-pdf-rect-canvas");
		return {
			embedH: Math.round(embed.getBoundingClientRect().height),
			parentW: embed.parentElement?.clientWidth ?? 0,
			toolbarVisible: toolbar ? getComputedStyle(toolbar).display !== "none" : false,
			crop: crop ? { cssW: Math.round(parseFloat(crop.style.width)), cssH: Math.round(parseFloat(crop.style.height)) } : null,
		};
	});
}

/** Colour classes inside the crop canvas: near-white page, orange/blue bars, dark text. */
function cropContent(page: Page) {
	return page.evaluate(() => {
		const canvas = document.querySelector<HTMLCanvasElement>(".markdown-preview-view .commons-pdf-rect-canvas");
		if (!canvas) return null;
		const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
		let dark = 0;
		let white = 0;
		let orange = 0;
		let blue = 0;
		for (let i = 0; i < data.length; i += 4) {
			const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
			if (a < 30) continue;
			if (r > 245 && g > 245 && b > 245) white++;
			else if (r < 90 && g < 90 && b < 90) dark++;
			else if (r > 150 && g < 110 && b < 90) orange++;
			else if (r < 110 && g < 130 && b > 130) blue++;
		}
		return { dark, white, orange, blue, total: canvas.width * canvas.height };
	});
}

test("synthetic PDF text is visible against its colored background", async () => {
	const run = await launchObsidian();
	try {
		await seedSynthetic(run.page);
		await openNote(run.page, "SynthFull.md", false);
		await expect.poll(() => run.page.evaluate(() => {
			const canvas = document.querySelector<HTMLCanvasElement>(".markdown-preview-view .pdf-embed .page[data-page-number='2'] canvas");
			if (!canvas || !canvas.width || !canvas.height) return null;
			const x = Math.floor(canvas.width * 70 / 595);
			const y = Math.floor(canvas.height * 50 / 842);
			const width = Math.ceil(canvas.width * 350 / 595);
			const height = Math.ceil(canvas.height * 50 / 842);
			const pixels = canvas.getContext("2d")!.getImageData(x, y, width, height).data;
			let dark = 0;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100 && pixels[i + 3] > 200) dark++;
			}
			return dark;
		}), { timeout: 15000, message: "dark text pixels must be visible in the page heading" }).toBeGreaterThan(20);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("HTML++ alone renders the synthetic PDF rectangle crop", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await seedSynthetic(page);
		await openNote(page, "SynthRect.md", true);
		const state = await geometry(page);
		expect(state.toolbarVisible, "HTML++ crop hides the full-page toolbar").toBe(false);
		const crop = state.crop;
		expect(crop).not.toBeNull();
		expect(state.embedH, "HTML++ crop does not retain full-page height").toBeLessThanOrEqual(crop!.cssH + 2);
		expect(Math.abs(crop!.cssW - state.parentW)).toBeLessThanOrEqual(2);
		expect(Math.abs(crop!.cssH - crop!.cssW / 2)).toBeLessThanOrEqual(1);
		const pixel = await page.evaluate(() => {
			const canvas = document.querySelector<HTMLCanvasElement>(".markdown-preview-view .commons-pdf-rect-canvas")!;
			return Array.from(canvas.getContext("2d")!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data);
		});
		expect(pixel[0]).toBeGreaterThan(240);
		expect(pixel[1]).toBeGreaterThan(180);
		expect(pixel[1]).toBeLessThan(230);
		expect(pixel[3]).toBe(255);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("HTML++ renders a Square area embed as a crop without PDF++", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const pdf = buildSyntheticPdf([[]], { 1: [{ rect: [100, 150, 300, 250] }] }, [1, 1, 1], 842, {
			paths: { 1: [[110, 160, 180, 80], [400, 400, 100, 100]] },
		});
		await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			if (!app.plugins.plugins["html-plus-plus"] || app.plugins.plugins["pdf-plus"]) throw new Error("Expected HTML++ without PDF++");
			await app.vault.createBinary("area.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("area.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, Array.from(pdf));
		let annotation = "";
		await expect.poll(async () => {
			annotation = await page.evaluate(async () => {
				const app = (window as any).app;
				const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "area.pdf")?.view;
				const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
				if (!document) return "";
				const annotations = await (await document.getPage(1)).getAnnotations();
				return annotations.find((item: any) => item.subtype === "Square")?.id ?? "";
			});
			return annotation;
		}, { timeout: 15000 }).toMatch(/^\d+R$/);
		await page.evaluate(async (id) => {
			const app = (window as any).app;
			await app.vault.create("Area.md", `![[area.pdf#page=1&rect=100,150,300,250&annotation=${id}&color=blue]]\n`);
		}, annotation);
		await openNote(page, "Area.md", true);
		const state = await geometry(page);
		expect(state.toolbarVisible, "the full PDF toolbar is hidden").toBe(false);
		expect(state.crop).not.toBeNull();
		expect(state.embedH, "area embed must not retain full-page height").toBeLessThanOrEqual(state.crop!.cssH + 2);
		expect(Math.abs(state.crop!.cssH - state.crop!.cssW / 2), "the crop is 200 by 100 PDF points").toBeLessThanOrEqual(1);
		const pixels = await page.locator(".markdown-preview-view .commons-pdf-rect-canvas[data-rendered]").evaluate((canvas: HTMLCanvasElement) => {
			const context = canvas.getContext("2d");
			if (!context || !canvas.width || !canvas.height) throw new Error("Area crop canvas is empty");
			const pixel = (x: number, y: number) => Array.from(context.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data);
			return { center: pixel(.5, .5), corner: pixel(.02, .02) };
		});
		expect(pixels.center[0]).toBeLessThan(80);
		expect(pixels.center[1]).toBeGreaterThan(90);
		expect(pixels.center[2]).toBeGreaterThan(150);
		expect(pixels.center[3]).toBe(255);
		expect(pixels.corner).toEqual([255, 255, 255, 255]);
		expect(run.errors).toEqual([]);
	} finally { await run.close(); }
});

test("an existing PDF crop survives plugin ownership changes", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await seedSynthetic(page);
		await openNote(page, "SynthRect.md", true);
		const crop = page.locator(".markdown-preview-view .commons-pdf-rect-canvas[data-rendered]");
		await expect(crop).toHaveCount(1);
		await page.evaluate(async () => (window as any).app.plugins.enablePluginAndSave("steady-links"));
		await expect(crop, "existing crop survives enabling Steady Links").toHaveCount(1, { timeout: 5000 });
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("html-plus-plus"));
		await expect(crop, "existing crop survives disabling HTML++").toHaveCount(1, { timeout: 5000 });
		await page.evaluate(async () => (window as any).app.plugins.enablePluginAndSave("html-plus-plus"));
		await expect(crop, "existing crop survives re-enabling HTML++").toHaveCount(1, { timeout: 5000 });
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await expect(crop, "existing crop survives disabling Steady Links").toHaveCount(1, { timeout: 5000 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("stock Obsidian renders rect embeds as a crop and honors width", async () => {
	test.setTimeout(240_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		await seedReal(page);
		await seedSynthetic(page);

		await openNote(page, "RealFull.md", false);
		const full = await geometry(page);
		expect(full.crop).toBeNull();
		expect(full.toolbarVisible).toBe(true);
		expect(full.embedH).toBeGreaterThan(600);

		await openNote(page, "RealChart.md", true);
		const chart = await geometry(page);
		expect(chart.crop).not.toBeNull();
		// PDF++ fills the available width while preserving the 500 x 238 pt aspect ratio.
		expect(Math.abs(chart.crop!.cssW - chart.parentW)).toBeLessThanOrEqual(6);
		expect(Math.abs(chart.crop!.cssH - chart.crop!.cssW * 238 / 500)).toBeLessThanOrEqual(6);
		expect(chart.embedH).toBeLessThanOrEqual(chart.crop!.cssH + 32);
		expect(chart.toolbarVisible).toBe(false);
		const content = await cropContent(page);
		expect(content).not.toBeNull();
		expect(content!.orange).toBeGreaterThan(500);
		expect(content!.blue).toBeGreaterThan(500);
		expect(content!.dark).toBeGreaterThan(500);
		expect(content!.white).toBeGreaterThan(content!.total / 2);

		await openNote(page, "RealChartSmall.md", true);
		const small = await geometry(page);
		expect(Math.abs(small.crop!.cssW - 300)).toBeLessThanOrEqual(6);
		expect(Math.abs(small.crop!.cssH - 143)).toBeLessThanOrEqual(6);

		await openNote(page, "SynthRect.md", true);
		await openNote(page, "SynthFull.md", false);

		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
