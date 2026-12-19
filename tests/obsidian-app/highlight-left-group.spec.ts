import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

for (const pdfPlus of [false, true]) {
	test(`Markdown highlight links reuse one left group with PDF++ ${pdfPlus ? "enabled" : "disabled"}`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
		const { page } = run;
		try {
			const pdf = buildSyntheticPdf([[{ text: "PDF LINK TEXT", x: 72, y: 700, size: 14 }]], {
				1: [{ rect: [72, 698, 180, 716], quad: [72, 716, 180, 716, 72, 698, 180, 698] }],
			});
			await page.evaluate(async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.openHighlightsInLeftGroup = true;
				await app.vault.createBinary("left.pdf", Uint8Array.from(bytes).buffer);
				await app.vault.create("left.html", '<html><body><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">HTML LINK TEXT</span></body></html>');
				await app.vault.create("disabled.html", '<html><body><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">DISABLED</span></body></html>');
				const note = await app.vault.create("left-links.md", "[[left.pdf#page=1&annotation=5R|first pdf]]\n\n[[left.html#hl=1|first html]]\n\n[[left.pdf#page=1&annotation=5R|second pdf]]\n\n[[disabled.html#hl=1|disabled html]]");
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(note, { state: { mode: "preview" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
				Reflect.set(window, "leftSourceLeaf", leaf);
			}, { bytes: Array.from(pdf), id: PLUGIN_ID });
			const note = page.locator(".markdown-preview-view").filter({ hasText: "first pdf" });
			await note.locator("a.internal-link").filter({ hasText: "first pdf" }).click({ timeout: 5000 });
			await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view.file?.path === "left.pdf").length)).toBe(1);
			const first = await page.evaluate(() => {
				const app = (window as any).app;
				const source = Reflect.get(window, "leftSourceLeaf");
				const pdf = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "left.pdf");
				Reflect.set(window, "leftPdfLeaf", pdf);
				return { differentGroup: source.parent !== pdf.parent, left: pdf.containerEl.getBoundingClientRect().left < source.containerEl.getBoundingClientRect().left };
			});
			expect(first).toEqual({ differentGroup: true, left: true });
			await note.locator("a.internal-link").filter({ hasText: "first html" }).click({ timeout: 5000 });
			await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getLeavesOfType("html-plus-plus").filter((leaf: any) => leaf.view.file?.path === "left.html").length)).toBe(1);
			expect(await page.evaluate(() => {
				const app = (window as any).app;
				const html = app.workspace.getLeavesOfType("html-plus-plus").find((leaf: any) => leaf.view.file?.path === "left.html");
				return html.parent === Reflect.get(window, "leftPdfLeaf").parent;
			})).toBe(true);
			await note.locator("a.internal-link").filter({ hasText: "second pdf" }).click({ timeout: 5000 });
			await expect.poll(() => page.evaluate(() => {
				const app = (window as any).app;
				const pdfs = app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view.file?.path === "left.pdf");
				return pdfs.length === 1 && pdfs[0] === Reflect.get(window, "leftPdfLeaf");
			})).toBe(true);
			await page.evaluate((id) => { (window as any).app.plugins.plugins[id].settings.openHighlightsInLeftGroup = false; }, PLUGIN_ID);
			await note.locator("a.internal-link").filter({ hasText: "disabled html" }).click({ timeout: 5000 });
			await expect.poll(() => page.evaluate(() => Reflect.get(window, "leftSourceLeaf").view.file?.path)).toBe("disabled.html");
		} finally {
			await run.close();
		}
		expect(run.errors).toEqual([]);
	});
}
