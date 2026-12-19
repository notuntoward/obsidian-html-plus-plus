import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

test("rectangle annotation uses the chosen color and supports undo", async () => {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "Synthetic PDF text", x: 72, y: 700, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			app.plugins.plugins[id].settings.defaultHighlightColor = "blue";
			await app.vault.createBinary("rectangle.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("rectangle.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (text: string) => { Reflect.set(window, "rectangleOutput", text); } });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const page = run.page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await expect(page).toBeVisible({ timeout: 15000 });
		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-rectangle"]').click();
		const bounds = await page.boundingBox();
		if (!bounds) throw new Error("PDF page has no bounds");
		await run.page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
		await run.page.mouse.down();
		await run.page.mouse.move(bounds.x + bounds.width * .45, bounds.y + bounds.height * .35, { steps: 6 });
		await run.page.mouse.up();
		const square = () => run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "rectangle.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			const square = annotations.find((item: any) => item.subtype === "Square");
			return square ? { color: Array.from(square.color), id: square.id } : null;
		});
		await expect.poll(square, { timeout: 15000 }).toMatchObject({ color: [102, 153, 255] });
		await expect.poll(() => run.page.evaluate(() => Reflect.get(window, "rectangleOutput"))).toContain("color=blue");
		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-undo"]').click();
		await expect.poll(() => run.page.evaluate(async () => {
			const app = (window as any).app;
			return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("rectangle.pdf"))));
		})).toEqual(Array.from(pdf));
	} finally { await run.close(); }
	expect(run.errors).toEqual([]);
});
