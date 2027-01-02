import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type ObsidianRun } from "./harness";
import { selectionPdf } from "./fixtures/build-synthetic-pdf";
import { verifyReferencePreviewZoom } from "./reference-preview";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_NOTE = "Saved backlink.md";
const PDF_SOURCE = "[[sample.pdf#page=2&selection=2,0,2,46&color=blue|Saved selection]]\n";
const HTML_NOTE = "References.md";

async function openPdfBacklink(run: ObsidianRun): Promise<{ x: number; y: number }> {
	await run.page.evaluate(async ({ bytes, source }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		const note = await app.vault.create("Saved backlink.md", source);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(note, { state: { mode: "preview", source: true } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(selectionPdf([1, 1, 1])), source: PDF_SOURCE });
	await expect.poll(() => run.page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Saved backlink.md"]?.["sample.pdf"] ?? 0), { timeout: 15000 }).toBeGreaterThan(0);
	await run.page.locator('.markdown-reading-view a.internal-link[data-href^="sample.pdf#page=2"]').click();
	const highlight = run.page.locator('.workspace-leaf.mod-active .pdf-viewer-container .page[data-page-number="2"] .commons-pdf-backlink-highlight').first();
	await expect(highlight).toHaveCount(1, { timeout: 15000 });
	// PDF.js can redraw the highlight while the page settles, detaching the element just found.
	let box: { x: number; y: number; width: number; height: number } | null = null;
	await expect(async () => {
		await highlight.scrollIntoViewIfNeeded({ timeout: 1000 });
		box = await highlight.boundingBox({ timeout: 1000 });
		expect(box, "the PDF backlink highlight has bounds").not.toBeNull();
	}).toPass({ timeout: 15000 });
	return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

async function openHtmlBacklink(run: ObsidianRun): Promise<{ x: number; y: number }> {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const file = app.vault.getFileByPath("Snapshot.html");
		const embed = app.vault.getFileByPath("Embed.md");
		const reference = app.vault.getFileByPath("References.md");
		if (!file || !embed || !reference) throw new Error("Disposable backlink fixtures are missing.");
		await app.vault.modify(embed, "# No competing backlink\n");
		const context = "A paragraph of surrounding note content.\n\n".repeat(30);
		await app.vault.modify(reference, `${context}[[Snapshot.html#hl=1|This domain]]\n\n${context}`);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
	});
	const frame = run.page.frameLocator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)");
	const highlight = frame.locator('[data-singlefile-highlight-id="1"]').first();
	await expect(highlight).toBeVisible({ timeout: 10000 });
	const box = await highlight.boundingBox();
	if (!box) throw new Error("The HTML backlink highlight has no bounds.");
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function exerciseBacklinkPreview(page: Page, point: { x: number; y: number }, noteName: string) {
	const preview = page.locator(".hover-popover .hpp-backlink-preview");
	await page.mouse.move(point.x - 10, point.y);
	await page.mouse.move(point.x, point.y);
	await page.waitForTimeout(100);
	await page.keyboard.down("Control");
	try {
		await expect(preview, "holding Ctrl while resting over the highlight opens the Markdown reference preview").toBeVisible({ timeout: 8000 });
		await expect(preview.locator(".commons-preview-path")).toContainText(noteName);
		await page.keyboard.press("Escape");
		await expect(preview, "Escape dismisses the backlink preview").toBeHidden();

		// The pointer never leaves the highlight and Ctrl stays held, so only the preview's own cleanup can allow reopening.
		await page.mouse.move(point.x + 4, point.y + 1);
		await expect(preview, "re-hovering the same highlight after Escape reopens the preview").toBeVisible({ timeout: 2000 });
		await page.keyboard.press("Escape");
		await expect(preview).toBeHidden();

		await page.keyboard.up("Control");
		await page.keyboard.down("Control");
		await page.mouse.move(point.x + 8, point.y + 1);
		await expect(preview, "a fresh Ctrl hover on the same highlight reopens the preview").toBeVisible({ timeout: 2000 });
		await page.keyboard.press("Control+Enter");
		const popover = page.locator(".hover-popover:has(.hpp-backlink-preview)");
		await expect(popover, "Ctrl+Enter pins the hover preview like a keyboard peek").toHaveClass(/commons-peek-pinned/);
		await expect(popover.locator(".commons-peek-hint")).toBeVisible();
		await expect(popover.locator(".commons-preview-path .commons-peek-hint")).toHaveCount(1);
		await page.keyboard.up("Control");
		await expect(preview, "a pinned hover preview stays after Ctrl is released").toBeVisible();
		const zoom = await verifyReferencePreviewZoom(page, popover);
		await page.keyboard.press("Escape");
		await expect(preview).toBeHidden();
		return { opened: true, rested: true, dismissed: true, reopenedSameModifier: true, reopenedFresh: true, pinned: true, zoom };
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
	}
}

test("PDF and HTML linked-highlight previews behave identically after dismissal", async () => {
	test.setTimeout(180_000);
	const results: Record<string, Awaited<ReturnType<typeof exerciseBacklinkPreview>>> = {};
	for (const kind of ["html", "pdf"] as const) {
		const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
		try {
			const point = kind === "html" ? await openHtmlBacklink(run) : await openPdfBacklink(run);
			results[kind] = await exerciseBacklinkPreview(run.page, point, kind === "html" ? HTML_NOTE : PDF_NOTE);
		} finally {
			await run.page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	}
	expect(results.html).toEqual({ opened: true, rested: true, dismissed: true, reopenedSameModifier: true, reopenedFresh: true, pinned: true, zoom: { zoomed: true, visible: true, aligned: true, reflowed: true, singleOutline: true } });
	expect(results.pdf).toEqual(results.html);
});
