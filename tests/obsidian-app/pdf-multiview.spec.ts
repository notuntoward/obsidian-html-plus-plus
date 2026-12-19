import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function expectBothViewsRefresh(secondPane: "split" | "tab"): Promise<void> {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "Two synthetic PDF views", x: 72, y: 700, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id, secondPane }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("two-views.pdf", Uint8Array.from(bytes).buffer);
			const file = app.vault.getFileByPath("two-views.pdf");
			const first = app.workspace.getLeaf("tab");
			await first.openFile(file);
			const second = app.workspace.getLeaf(secondPane);
			await second.openFile(file);
			first.view.containerEl.setAttribute("data-synthetic-pdf-view", "first");
			second.view.containerEl.setAttribute("data-synthetic-pdf-view", "second");
			app.workspace.setActiveLeaf(first, { focus: true });
			activeWindow = first.view.containerEl.ownerDocument.defaultView;
			Reflect.set(window, "pdfMultiviewLeaves", { first, second });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID, secondPane });
		const first = run.page.locator('[data-synthetic-pdf-view="first"]');
		const second = run.page.locator('[data-synthetic-pdf-view="second"]');
		if (secondPane === "tab") await expect(second).toBeHidden();
		else await expect(second).toBeVisible();
		const toolbar = first.locator(".hpp-pdf-toolbar");
		await expect(toolbar).toBeVisible();
		await toolbar.locator('[data-action="pdf-note"]').click();
		await first.locator('.pdf-viewer-container .page[data-page-number="1"]').click({ position: { x: 80, y: 80 } });
		const input = run.page.getByRole("textbox", { name: "PDF note" });
		await expect(input).toBeVisible();
		await input.fill("Both views refresh");
		await run.page.getByRole("button", { name: "Save note" }).click();
		const contents = () => run.page.evaluate(async () => {
			const app = (window as any).app;
			const leaves = app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view.file?.path === "two-views.pdf");
			return Promise.all(leaves.map(async (leaf: any) => {
				const document = leaf.view.viewer?.child?.pdfViewer?.pdfDocument;
				if (!document) return null;
				const annotations = await (await document.getPage(1)).getAnnotations();
				return annotations.find((item: any) => item.subtype === "Text")?.contentsObj?.str ?? null;
			}));
		});
		await expect(run.page.getByText("PDF annotation saved.", { exact: true }), "save completes without waiting for a hidden canvas").toBeVisible({ timeout: 6000 });
		const show = (name: "first" | "second") => run.page.evaluate(async (key) => {
			const app = (window as any).app;
			const leaf = Reflect.get(window, "pdfMultiviewLeaves")[key];
			await app.workspace.revealLeaf(leaf);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, name);
		if (secondPane === "tab") await show("second");
		await expect(second.locator("section.textAnnotation[data-annotation-id]")).toBeVisible();
		await expect.poll(contents, { timeout: 15000 }).toEqual(["Both views refresh", "Both views refresh"]);
		if (secondPane === "tab") await show("first");
		await toolbar.getByRole("button", { name: "Undo PDF edit" }).click();
		await expect(run.page.getByText("PDF edit undone.", { exact: true })).toBeVisible({ timeout: 6000 });
		if (secondPane === "tab") await show("second");
		await expect.poll(contents, { timeout: 15000 }).toEqual([null, null]);
		await expect(run.page.getByText(/open views? could not refresh/)).toHaveCount(0);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
}

test("saving and undoing a PDF note refreshes both visible split views", () => expectBothViewsRefresh("split"));
test("saving and undoing a PDF note refreshes both tabs even when one is hidden", () => expectBothViewsRefresh("tab"));
