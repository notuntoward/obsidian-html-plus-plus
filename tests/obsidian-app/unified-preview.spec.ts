import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { selectionPdf } from "./fixtures/build-synthetic-pdf";
import { verifyReferencePreviewZoom } from "./reference-preview";

async function pinAndDismiss(page: Page, pathText: string): Promise<void> {
	const preview = page.locator(".hover-popover .hpp-backlink-preview");
	await expect(preview, "Ctrl-hold opens the Markdown reference preview").toBeVisible({ timeout: 8000 });
	const popover = page.locator(".hover-popover:has(.hpp-backlink-preview)");
	await expect(popover.locator(".commons-preview-path")).toContainText(pathText);
	await page.keyboard.press("Control+Enter");
	await expect(popover, "Ctrl+Enter pins the reverse preview").toHaveClass(/commons-peek-pinned/);
	const hint = popover.locator(".commons-preview-path .commons-peek-hint");
	await expect(hint).toBeVisible();
	await page.keyboard.up("Control");
	await expect(preview, "the pinned reverse preview stays after Ctrl is released").toBeVisible();
	await verifyReferencePreviewZoom(page, popover);
	await page.keyboard.press("Escape");
	await expect(preview).toBeHidden();
}

test("Markdown source: Ctrl-hover on an annotation link gets the pinned peek interface", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.evaluate(async () => {
			const app: any = Reflect.get(window, "app");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("References.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const link = page.locator(".cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.keyboard.down("Control");
		try {
			const preview = page.locator(".popover.hover-popover .hpp-html-preview");
			await expect(preview).toBeVisible({ timeout: 8000 });
			const popover = page.locator(".popover.hover-popover:has(.hpp-html-preview)");
			await page.keyboard.press("Control+Enter");
			await expect(popover, "Ctrl+Enter pins the mouse hover").toHaveClass(/commons-peek-pinned/);
			await expect(popover.locator(".commons-preview-path .commons-peek-hint")).toBeVisible();
			await page.keyboard.up("Control");
			await expect(preview).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(preview).toHaveCount(0);
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("HTML snapshot: Ctrl-hold on a focused linked highlight peeks its Markdown source", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.evaluate(async () => {
			const app: any = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("Snapshot.html");
			const embed = app.vault.getFileByPath("Embed.md");
			const reference = app.vault.getFileByPath("References.md");
			if (!file || !embed || !reference) throw new Error("Disposable fixtures are missing.");
			await app.vault.modify(embed, "# No competing backlink\n");
			const context = "A paragraph of surrounding note content.\n\n".repeat(30);
			await app.vault.modify(reference, `${context}[[Snapshot.html#hl=1|This domain]]\n\n${context}`);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const frame = page.frameLocator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)");
		const highlight = frame.locator('[data-singlefile-highlight-id="1"]').first();
		await expect(highlight).toBeVisible();
		await expect.poll(() => page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("html-plus-plus")[0];
			const iframe = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active iframe.hpp-frame");
			const element = iframe?.contentDocument?.querySelector('[data-singlefile-highlight-id="1"]') ?? null;
			return !!(element && leaf?.view?.markdownReferenceForElement?.(element));
		}), { timeout: 10000 }).toBe(true);
		await highlight.focus();
		await expect.poll(() => page.evaluate(() => {
			const iframe = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active iframe.hpp-frame");
			return iframe?.contentDocument?.activeElement?.getAttribute("data-singlefile-highlight-id") ?? null;
		})).toBe("1");
		await page.keyboard.down("Control");
		try {
			await pinAndDismiss(page, "References.md");
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("PDF: Ctrl-hold on a focused linked highlight peeks its Markdown source", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		const bytes = Array.from(selectionPdf([1, 1, 1]));
		await page.evaluate(async ({ bytes }) => {
			const app: any = Reflect.get(window, "app");
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const note = await app.vault.create("Saved backlink.md", "[[sample.pdf#page=2&selection=2,0,2,46&color=blue|Saved selection]]\n");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes });
		await expect.poll(() => page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Saved backlink.md"]?.["sample.pdf"] ?? 0), { timeout: 15000 }).toBeGreaterThan(0);
		await page.locator('.markdown-reading-view a.internal-link[data-href^="sample.pdf#page=2"]').click();
		const highlight = page.locator('.workspace-leaf.mod-active .pdf-viewer-container .page[data-page-number="2"] .commons-pdf-backlink-highlight').first();
		await expect(highlight).toHaveCount(1, { timeout: 15000 });
		// PDF.js can redraw the highlight while the page settles, detaching the element just found.
		await expect(async () => {
			await highlight.scrollIntoViewIfNeeded({ timeout: 1000 });
			await highlight.focus({ timeout: 1000 });
			expect(await page.evaluate(() => document.activeElement?.classList.contains("commons-pdf-backlink-highlight") ?? false)).toBe(true);
		}).toPass({ timeout: 15000 });
		await page.keyboard.down("Control");
		try {
			await pinAndDismiss(page, "Saved backlink.md");
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
