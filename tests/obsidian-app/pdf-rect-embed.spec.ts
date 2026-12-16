import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchObsidian } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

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
					const crop = embed.querySelector(".steady-links-pdf-rect-canvas");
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
		const crop = embed.querySelector<HTMLCanvasElement>(".steady-links-pdf-rect-canvas");
		return {
			embedH: Math.round(embed.getBoundingClientRect().height),
			toolbarVisible: toolbar ? getComputedStyle(toolbar).display !== "none" : false,
			crop: crop ? { cssW: Math.round(parseFloat(crop.style.width)), cssH: Math.round(parseFloat(crop.style.height)) } : null,
		};
	});
}

/** Colour classes inside the crop canvas: near-white page, orange/blue bars, dark text. */
function cropContent(page: Page) {
	return page.evaluate(() => {
		const canvas = document.querySelector<HTMLCanvasElement>(".markdown-preview-view .steady-links-pdf-rect-canvas");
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
		// The chart region is 500 x 238 pt.
		expect(Math.abs(chart.crop!.cssW - 500)).toBeLessThanOrEqual(6);
		expect(Math.abs(chart.crop!.cssH - 238)).toBeLessThanOrEqual(6);
		expect(chart.embedH).toBeLessThanOrEqual(270);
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
