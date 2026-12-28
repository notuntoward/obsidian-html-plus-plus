import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";

const regionBundle = buildSync({
	entryPoints: ["src/view/highlight-region.ts"],
	bundle: true,
	format: "iife",
	globalName: "HPPRegion",
	write: false,
}).outputFiles[0].text;

async function sampleCenterPixel(page: import("@playwright/test").Page, x: number, y: number): Promise<number[]> {
	const shot = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
	const base64 = shot.toString("base64");
	return page.evaluate(async (pngBase64) => {
		const image = new Image();
		image.src = `data:image/png;base64,${pngBase64}`;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = 1;
		canvas.height = 1;
		const context = canvas.getContext("2d")!;
		context.drawImage(image, 0, 0);
		return Array.from(context.getImageData(0, 0, 1, 1).data);
	}, base64);
}

test("selected region paints below an Obsidian hover popover inside the contained body", async ({ page }) => {
	await page.setContent(`<!doctype html>
		<html>
			<head>
				<style>
					html, body { margin: 0; width: 100%; height: 100%; background: #ffffff; }
					body { --layer-popover: 30; contain: strict; }
					.popover { position: absolute; left: 120px; top: 80px; width: 240px; height: 160px; z-index: var(--layer-popover); background: #ffffff; border: 1px solid #999999; box-sizing: border-box; }
				</style>
			</head>
			<body><div class="popover"></div></body>
		</html>`);
	await page.addScriptTag({ content: regionBundle });
	await page.evaluate(() => {
		(window as unknown as { HPPRegion: { drawSelectedHighlightRegion: (doc: Document, rects: DOMRect[], accent: string, outline: { path: string; bounds: { left: number; top: number; right: number; bottom: number } }) => void } })
			.HPPRegion.drawSelectedHighlightRegion(document, [], "hsl(250 70% 55%)", {
				path: "M60 40 L360 40 L360 260 L60 260 Z",
				bounds: { left: 60, top: 40, right: 360, bottom: 260 },
			});
	});

	const layers = await page.evaluate(() => {
		const region = document.querySelector<Element>("[data-hpp-selected-region]")!;
		const popover = document.querySelector<Element>(".popover")!;
		return {
			regionParent: region.parentElement?.tagName,
			popoverParent: popover.parentElement?.tagName,
			regionZ: getComputedStyle(region).zIndex,
			popoverZ: getComputedStyle(popover).zIndex,
		};
	});
	expect(layers.regionParent).toBe(layers.popoverParent);
	expect(Number(layers.regionZ)).toBeLessThan(Number(layers.popoverZ));
	await expect.poll(async () => (await sampleCenterPixel(page, 240, 160)).slice(0, 3)).toEqual([255, 255, 255]);
});
