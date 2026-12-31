/**
 * Painted-pixel checks in a real disposable Obsidian. DOM attributes alone let
 * Obsidian's own button CSS and legacy circle pseudo-elements wreck the toolbar.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { decodePng, type Pixels, type Rgb } from "./screen-pixels";

const distance = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const luminance = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const shot = async (target: Locator): Promise<Pixels> => decodePng(await target.screenshot());
const centre = (image: Pixels): Rgb => image.at(image.width / 2, image.height / 2);

async function declared(page: Page, target: Locator, property: string): Promise<Rgb> {
	const value = await target.evaluate((el, property) => (el as HTMLElement).style.getPropertyValue(property), property);
	return page.evaluate((value) => {
		const ctx = document.createElement("canvas").getContext("2d")!;
		ctx.fillStyle = value;
		ctx.fillRect(0, 0, 1, 1);
		const d = ctx.getImageData(0, 0, 1, 1).data;
		return [d[0], d[1], d[2]] as [number, number, number];
	}, value);
}

/** Pixels of the icon that stand out from its top-left background pixel. */
function ink(image: Pixels): Array<{ x: number; y: number; rgb: Rgb }> {
	const background = image.at(0, 0);
	const found: Array<{ x: number; y: number; rgb: Rgb }> = [];
	for (let y = 0; y < image.height; y++) {
		for (let x = 0; x < image.width; x++) {
			const rgb = image.at(x, y);
			if (distance(rgb, background) > 40) found.push({ x, y, rgb });
		}
	}
	return found;
}

/** Positive when the shape climbs to the right, as a fraction of its width. */
function rise(image: Pixels): number {
	const painted = ink(image);
	const left = Math.min(...painted.map((p) => p.x));
	const span = Math.max(...painted.map((p) => p.x)) - left;
	const meanY = (from: number, to: number): number => {
		const part = painted.filter((p) => p.x >= left + from * span && p.x <= left + to * span);
		return part.reduce((sum, p) => sum + p.y, 0) / Math.max(1, part.length);
	};
	return (meanY(0, 1 / 3) - meanY(2 / 3, 1)) / span;
}

async function checkHighlightIcon(page: Page, button: Locator, name: string): Promise<void> {
	const color = await declared(page, button, "--hpp-ink-color");
	const image = await shot(button);
	const rows: number[] = [];
	for (let y = 0; y < image.height; y++) {
		let count = 0;
		for (let x = 0; x < image.width; x++) if (distance(image.at(x, y), color) < 30) count++;
		if (count > image.width * 0.25) rows.push(y);
	}
	expect.soft(rows.length, `${name}: a highlight band is painted`).toBeGreaterThan(image.height * 0.12);
	const bottom = rows.length ? rows[rows.length - 1] : image.height;
	expect.soft(bottom / image.height, `${name}: the color is a band over the top line, not a blob`).toBeLessThan(0.66);
	const below = ink(image).filter((p) => p.y > bottom + 2 && p.y < image.height * 0.9);
	expect.soft(below.length, `${name}: a plain text line sits under the band`).toBeGreaterThan(3);
}

async function noPseudoBlobs(button: Locator, name: string): Promise<void> {
	const content = await button.evaluate((el) => ["::before", "::after"].map((pseudo) => getComputedStyle(el, pseudo).content));
	expect.soft(content, `${name}: no decorative circles are drawn over the icon`).toEqual(["none", "none"]);
}

async function filledPopover(page: Page, popover: Locator, name: string, withWidths: boolean): Promise<void> {
	const swatches = popover.locator("[data-preset-color]");
	for (let i = 0; i < await swatches.count(); i++) {
		const swatch = swatches.nth(i);
		const expected = await declared(page, swatch, "--hpp-preset-swatch");
		expect.soft(distance(centre(await shot(swatch)), expected),
			`${name}: ${await swatch.getAttribute("data-preset-color")} swatch is filled`).toBeLessThan(30);
	}
	if (!withWidths) return;
	const color = await declared(page, popover.locator('[data-preset-color][aria-pressed="true"]'), "--hpp-preset-swatch");
	const dots = popover.locator(".hpp-ink-preset-width-dot");
	await expect(dots).toHaveCount(3);
	for (let i = 0; i < 3; i++) {
		expect.soft(distance(centre(await shot(dots.nth(i))), color),
			`${name}: width dot ${i + 1} is filled with the chosen color`).toBeLessThan(40);
	}
}

for (const kind of ["html", "pdf"] as const) {
	test(`${kind.toUpperCase()} preset toolbar looks as designed and every preset stays editable`, async () => {
		test.setTimeout(120000);
		const run = await launchObsidian({ finePointer: true });
		const { page } = run;
		page.setDefaultTimeout(15000);
		try {
			const pdf = buildSyntheticPdf([[{ text: "Preset looks", x: 72, y: 700, size: 20 }]]);
			await page.evaluate(async ({ bytes, id, kind }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				const file = kind === "html"
					? await app.vault.create("looks.html", "<html><body><p>Preset looks</p></body></html>")
					: await app.vault.createBinary("looks.pdf", Uint8Array.from(bytes).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(file);
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(pdf), id: PLUGIN_ID, kind });

			const toolbar = page.locator(".workspace-leaf.mod-active " + (kind === "html" ? ".hpp-top-toolbar" : ".hpp-pdf-toolbar"));
			await expect(toolbar).toBeVisible();
			const preset = (i: number): Locator => toolbar.locator(`[data-ink-preset="${i}"]`);
			const icon = (i: number): Locator => preset(i).locator("svg");
			await expect(preset(6)).toBeVisible();

			for (let i = 0; i < 7; i++) await noPseudoBlobs(preset(i), `preset ${i + 1}`);
			for (let i = 0; i < 4; i++) await checkHighlightIcon(page, preset(i), `highlight ${i + 1}`);
			for (const i of [4, 5]) {
				expect.soft(Math.abs(rise(await shot(icon(i)))), `pen ${i + 1} stroke is horizontal`).toBeLessThan(0.14);
			}
			const marker = await shot(icon(6));
			expect.soft(rise(marker), "marker stroke climbs diagonally").toBeGreaterThan(0.25);
			const markerInk = ink(marker);
			expect.soft(markerInk.filter((p) => luminance(p.rgb) < 90).length, "marker edge is not black").toBe(0);
			expect.soft(markerInk.filter((p) => p.rgb[0] - p.rgb[2] > 60 && luminance(p.rgb) < 170).length,
				"marker edge is a darker shade of the marker color").toBeGreaterThan(5);

			const popover = page.getByRole("dialog", { name: "Customize drawing preset" });
			const type = (name: string): Locator => popover.locator(`[data-preset-type="${name}"]`);
			await preset(6).click();
			await preset(6).click();
			await expect(popover).toBeVisible();
			await filledPopover(page, popover, "marker popover", true);
			await type("pen").click();
			await filledPopover(page, popover, "pen popover", true);

			// Marker -> Highlight must stay selected, painted and editable.
			await type("marker").click();
			await popover.locator('[data-preset-color="yellow"]').click();
			await type("highlight").click();
			await filledPopover(page, popover, "highlight popover", false);
			await popover.locator('[data-preset-color="yellow"]').click();
			await page.keyboard.press("Escape");
			await expect(popover).toHaveCount(0);
			await expect.soft(preset(6), "converted preset stays active").toHaveAttribute("aria-pressed", "true");
			await checkHighlightIcon(page, preset(6), "converted highlight");
			await preset(6).click();
			await expect.soft(popover, "clicking the converted preset reopens its editor").toBeVisible();
			if (!await popover.isVisible()) await preset(6).click();
			await expect(popover, "a converted preset can still be edited").toBeVisible();
			// Closing by clicking elsewhere must not swallow the next click.
			await page.locator(".workspace-leaf.mod-active .view-header").click({ position: { x: 5, y: 5 } });
			await expect(popover).toHaveCount(0);
			await preset(6).click();
			await expect.soft(popover, "one click reopens the editor after an outside click").toBeVisible();
			if (!await popover.isVisible()) await preset(6).click();
			await type("marker").click();
			await page.keyboard.press("Escape");
			await expect(preset(6)).toHaveAttribute("data-ink-preset-tool", "marker");
			await expect(preset(6)).toHaveAttribute("aria-pressed", "true");

			// A plain highlight preset opens its editor the same way.
			await preset(2).click();
			await expect.soft(preset(2)).toHaveAttribute("aria-pressed", "true");
			await preset(2).click();
			await expect.soft(popover, "an active highlight preset opens its editor").toBeVisible();
			expect(run.errors).toEqual([]);
		} finally {
			await run.close();
		}
	});
}
