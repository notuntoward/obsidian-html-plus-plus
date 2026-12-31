/**
 * The contract for outlines and thumbnails, checked on painted pixels:
 * current location = light accent tint; a pointed-at candidate = light gray;
 * clicking the candidate turns it into the accent one.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { decodePng, type Rgb } from "./screen-pixels";

type Tint = "accent" | "gray" | "none" | "other";

const chroma = (c: Rgb): number => Math.max(...c) - Math.min(...c);

async function pixelAt(page: Page, x: number, y: number): Promise<Rgb> {
	const image = decodePng(await page.screenshot({ clip: { x: x - 1, y: y - 1, width: 3, height: 3 } }));
	return image.at(image.width / 2, image.height / 2);
}

function classify(pixel: Rgb, plain: Rgb): Tint {
	const change = Math.abs(pixel[0] - plain[0]) + Math.abs(pixel[1] - plain[1]) + Math.abs(pixel[2] - plain[2]);
	if (change < 12) return "none";
	if (chroma(pixel) - chroma(plain) >= 12 && pixel[2] > pixel[1]) return "accent";
	return chroma(pixel) <= chroma(plain) + 8 ? "gray" : "other";
}

/** Samples an element's own background, clear of its text or page image. */
async function tintOf(page: Page, target: Locator, side: "row" | "thumb", plain: Rgb): Promise<Tint> {
	const box = (await target.boundingBox())!;
	// A thumbnail's corner padding is clear of its page image and that image's shadow.
	const [x, y] = side === "row" ? [box.x + box.width - 4, box.y + box.height / 2] : [box.x + 2, box.y + 2];
	return classify(await pixelAt(page, x, y), plain);
}

async function park(page: Page): Promise<void> {
	const box = (await page.locator(".workspace-leaf.mod-active .view-header").boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

async function open(page: Page, path: string, data: number[] | string): Promise<void> {
	await page.evaluate(async ({ path, data }) => {
		const app = (window as any).app;
		const file = typeof data === "string"
			? await app.vault.create(path, data)
			: await app.vault.createBinary(path, Uint8Array.from(data).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { path, data });
}

async function sidebar(page: Page, title: "Thumbnails" | "Table of contents"): Promise<void> {
	await page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]').click();
	await page.locator(".menu-item").filter({ hasText: new RegExp(`^${title}$`) }).click();
	await page.waitForFunction(() => !document.querySelector(".menu"));
}

interface OutlineDom { panel: Locator; row: string; label: string; active: RegExp }

async function checkOutline(page: Page, dom: OutlineDom, kind: string, scrollToHeading: (n: number) => Promise<void>): Promise<void> {
	const rows = dom.panel.locator(dom.row);
	await expect(rows).toHaveCount(4);
	const row = (i: number): Locator => rows.nth(i);
	await row(0).locator(dom.label).click();
	await park(page);
	await expect(row(0)).toHaveClass(dom.active);
	const panelBox = (await dom.panel.boundingBox())!;
	const plain = await pixelAt(page, panelBox.x + panelBox.width - 8, panelBox.y + panelBox.height - 8);
	const tint = (i: number) => () => tintOf(page, row(i), "row", plain);
	const becomes = async (i: number, expected: Tint, message: string): Promise<void> => {
		await expect.soft.poll(tint(i), { message: `${kind} ${message}`, timeout: 3000 }).toBe(expected);
	};
	await becomes(0, "accent", "current heading is accent tinted");
	await becomes(2, "none", "other headings are untinted");
	const box = (await row(2).boundingBox())!;
	await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
	await becomes(2, "gray", "pointed-at heading is gray");
	await becomes(0, "accent", "current heading stays accent");
	await row(2).locator(dom.label).click();
	await park(page);
	await becomes(2, "accent", "clicked heading becomes accent");
	await becomes(0, "none", "previous heading clears");
	await scrollToHeading(4);
	await becomes(3, "accent", "heading follows scrolling");
	await becomes(2, "none", "heading left behind by scrolling clears");
}

const PAGES = 4;
const pdfFixture = (): number[] => Array.from(buildSyntheticPdf(
	// One page more than headings, so the last heading can be scrolled to the top.
	Array.from({ length: PAGES + 1 }, (_, i) => [{ text: `PDF page ${i + 1}`, size: 14, x: 72, y: 720 }]),
	{}, undefined, 842,
	{ outlines: Array.from({ length: PAGES }, (_, i) => ({ title: `Heading ${i + 1}`, page: i + 1, offset: { left: 54, top: 760 } })) },
));
const htmlFixture = (): string => "<!doctype html><html><body>" +
	Array.from({ length: PAGES }, (_, i) => `<h1>Heading ${i + 1}</h1><div style="height:900px">body ${i + 1}</div>`).join("") +
	"</body></html>";

for (const theme of ["moonstone", "obsidian"] as const) {
	test(`PDF outline and thumbnails: accent is current, gray is the candidate (${theme})`, async () => {
		test.setTimeout(120000);
		const run = await launchObsidian({ finePointer: true });
		const { page } = run;
		page.setDefaultTimeout(15000);
		try {
			await page.evaluate((theme) => (window as any).app.changeTheme(theme), theme);
			await open(page, "tint.pdf", pdfFixture());
			await expect(page.locator(".workspace-leaf.mod-active .hpp-pdf-toolbar")).toBeVisible();
			await expect(page.locator(".workspace-leaf.mod-active .textLayer").first()).toContainText("PDF page 1");
			await sidebar(page, "Thumbnails");
			const thumbs = page.locator(".workspace-leaf.mod-active .pdf-thumbnail-view .thumbnail");
			await expect(thumbs.first()).toBeVisible();
			await sidebar(page, "Table of contents");
			await checkOutline(page, {
				panel: page.locator(".workspace-leaf.mod-active .pdf-outline-view"),
				row: ".tree-item-self", label: ".tree-item-inner", active: /mod-active/,
			}, "PDF", (n) => page.evaluate((n) => {
				const scroller = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .pdf-viewer-container")!;
				const target = scroller.querySelector<HTMLElement>(`.page[data-page-number="${n}"]`)!;
				const page = target.getBoundingClientRect();
				// The headings sit 82pt down the 842pt page; scroll to the heading, not the page edge.
				scroller.scrollTop += page.top - scroller.getBoundingClientRect().top + page.height * 82 / 842;
			}, n));

			await sidebar(page, "Thumbnails");
			await expect(thumbs.first()).toBeVisible();
			await thumbs.nth(0).click();
			await park(page);
			await expect(thumbs.nth(0)).toHaveClass(/selected/);
			const view = (await page.locator(".workspace-leaf.mod-active .pdf-thumbnail-view").boundingBox())!;
			const plain = await pixelAt(page, view.x + 4, (await thumbs.nth(1).boundingBox())!.y - 2);
			const tint = (i: number) => () => tintOf(page, thumbs.nth(i), "thumb", plain);
			await expect.soft.poll(tint(0), { message: "PDF current thumbnail is accent tinted", timeout: 3000 }).toBe("accent");
			await expect.soft.poll(tint(1), { message: "PDF other thumbnail is untinted", timeout: 3000 }).toBe("none");
			await thumbs.nth(1).hover();
			await expect.soft.poll(tint(1), { message: "PDF pointed-at thumbnail is gray", timeout: 3000 }).toBe("gray");
			await expect.soft.poll(tint(0), { message: "PDF current thumbnail stays accent", timeout: 3000 }).toBe("accent");
			await thumbs.nth(1).click();
			await park(page);
			await expect.soft.poll(tint(1), { message: "PDF clicked thumbnail becomes accent", timeout: 3000 }).toBe("accent");
			await expect.soft.poll(tint(0), { message: "PDF previous thumbnail clears", timeout: 3000 }).toBe("none");
			expect(run.errors).toEqual([]);
		} finally {
			await run.close();
		}
	});

	test(`HTML outline and thumbnails: accent is current, gray is the candidate (${theme})`, async () => {
		test.setTimeout(120000);
		const run = await launchObsidian({ finePointer: true });
		const { page } = run;
		page.setDefaultTimeout(15000);
		try {
			await page.evaluate((theme) => (window as any).app.changeTheme(theme), theme);
			await open(page, "tint.html", htmlFixture());
			await expect(page.locator(".workspace-leaf.mod-active .hpp-top-toolbar")).toBeVisible();
			await sidebar(page, "Table of contents");
			const panel = page.locator(".workspace-leaf.mod-active .hpp-outline-panel");
			await checkOutline(page, { panel, row: ".commons-outline-row", label: ".commons-outline-label", active: /is-active/ }, "HTML",
				(n) => page.locator(".workspace-leaf.mod-active iframe.hpp-frame").first().evaluate((frame: HTMLIFrameElement, n) => {
					frame.contentDocument!.querySelectorAll("h1")[n - 1].scrollIntoView();
				}, n));

			await panel.locator(".commons-outline-label").first().click();
			await sidebar(page, "Thumbnails");
			const stage = page.locator(".workspace-leaf.mod-active .hpp-html-thumbnail-stage");
			const indicator = page.locator(".workspace-leaf.mod-active .hpp-html-thumbnail-viewport");
			await expect(indicator).toBeVisible();
			await park(page);
			// As with PDF thumbnails, the tint surrounds the page image and never covers it.
			const stageBox = (await stage.boundingBox())!;
			const pageBox = (await page.locator(".workspace-leaf.mod-active .hpp-html-thumbnail-clone").boundingBox())!;
			const visible = Math.min(stageBox.height, await page.evaluate(() => innerHeight) - stageBox.y);
			const plain = await pixelAt(page, pageBox.x - 3, stageBox.y + visible - 40);
			const paper: Rgb = [255, 255, 255];
			const frameAt = async (y: number): Promise<Tint> => classify(await pixelAt(page, pageBox.x - 3, y), plain);
			const middle = async (): Promise<number> => {
				const box = (await indicator.boundingBox())!;
				return box.y + box.height / 2;
			};
			const current = async (): Promise<Tint> => frameAt(await middle());
			await expect.soft.poll(current, { message: "HTML frame beside the current viewport is accent tinted", timeout: 3000 }).toBe("accent");
			const inside = { x: pageBox.x + pageBox.width - 30, y: (await indicator.boundingBox())!.y + 4 };
			expect.soft(classify(await pixelAt(page, inside.x, inside.y), paper), "HTML current page image is not tinted").toBe("none");
			const target = { x: pageBox.x + pageBox.width / 2, y: stageBox.y + visible * 0.6 };
			await page.mouse.move(target.x, target.y);
			await expect.soft.poll(() => frameAt(target.y), { message: "HTML frame beside the pointed-at position is gray", timeout: 3000 }).toBe("gray");
			await expect.soft.poll(current, { message: "HTML current frame stays accent while pointing", timeout: 3000 }).toBe("accent");
			await page.mouse.click(target.x, target.y);
			await park(page);
			await expect.soft.poll(current, { message: "HTML clicked position becomes accent", timeout: 3000 }).toBe("accent");
			await expect.soft.poll(async () => (await indicator.boundingBox())!.y, { message: "HTML current marker moved to the click", timeout: 3000 })
				.toBeGreaterThan(stageBox.y + visible * 0.4);
			expect(run.errors).toEqual([]);
		} finally {
			await run.close();
		}
	});
}
