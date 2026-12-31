import { expect, test, type Locator, type Page } from "@playwright/test";
import { paintedBlueHighlightBounds } from "../highlight-paint";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function dragText(page: Page, target: Locator): Promise<void> {
	const box = await target.boundingBox();
	if (!box) throw new Error("The text is not visible.");
	const client = await page.context().newCDPSession(page);
	const y = box.y + box.height / 2;
	try {
		await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 1, y });
		await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + 1, y, button: "left", buttons: 1, clickCount: 1 });
		await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + box.width - 1, y, button: "left", buttons: 1 });
		await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + box.width - 1, y, button: "left", buttons: 0, clickCount: 1 });
	} finally {
		await client.detach();
	}
}

async function activateBlue(page: Page): Promise<void> {
	const toolbar = page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
	const blue = toolbar.locator('.hpp-highlight-slot[data-highlight-color="blue"]').first();
	await expect(blue).toBeAttached();
	if (await blue.isVisible()) await blue.click();
	else {
		const label = await blue.getAttribute("aria-label");
		if (!label) throw new Error("The blue highlight preset has no label.");
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await page.locator(".menu:visible").getByText(label, { exact: true }).click();
	}
}

async function paintBounds(page: Page, target: Locator): Promise<{ textBottom: number; highlightBottom: number }> {
	const bounds = await target.boundingBox();
	if (!bounds) throw new Error("The highlighted text is not visible.");
	return paintedBlueHighlightBounds(page, bounds);
}

test("visible HTML and PDF highlights both cover painted descenders", async () => {
	const run = await launchObsidian({ finePointer: true });
	const { page } = run;
	try {
		const pdf = buildSyntheticPdf([[{ text: "appear within the", x: 72, y: 700, size: 32 }]]);
		const html = `<html><head><style>
			@font-face { font-family: FixtureSerif; src: local('Georgia'), local('Times New Roman'), local('Liberation Serif'), local('DejaVu Serif'); ascent-override: 100%; descent-override: 0%; line-gap-override: 0%; }
			body { background: white; }
			p { margin: 35px; font: 32px/1.5 FixtureSerif; }
		</style></head><body><p><span id="passage">appear within the</span></p></body></html>`;
		await page.evaluate(async ({ bytes, html, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.create("paint.html", html);
			await app.vault.createBinary("paint.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("paint.html"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(pdf), html, id: PLUGIN_ID });

		const frame = page.locator(".workspace-leaf.mod-active .hpp-view").frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		const passage = frame.locator("#passage");
		await expect(passage).toBeVisible();
		await passage.evaluate(async (element) => { await element.ownerDocument.fonts.ready; });
		await activateBlue(page);
		await dragText(page, passage);
		const htmlMark = frame.locator(".single-file-highlight-blue");
		await expect(htmlMark).toBeVisible();
		const htmlPaint = await paintBounds(page, htmlMark);
		expect(htmlPaint.textBottom, "HTML text is painted").toBeGreaterThan(0);
		expect(htmlPaint.highlightBottom, "HTML highlight covers descenders").toBeGreaterThanOrEqual(htmlPaint.textBottom);

		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("paint.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const pdfText = page.locator('.workspace-leaf.mod-active .pdf-viewer-container .page[data-page-number="1"] .textLayer > span')
			.filter({ hasText: "appear within the" });
		await expect(pdfText).toBeVisible();
		await dragText(page, pdfText);
		await activateBlue(page);
		await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached({ timeout: 15_000 });
		const pdfPaint = await paintBounds(page, pdfText);
		expect(pdfPaint.textBottom, "PDF text is painted").toBeGreaterThan(0);
		expect(pdfPaint.highlightBottom, "PDF highlight covers descenders").toBeGreaterThanOrEqual(pdfPaint.textBottom);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
