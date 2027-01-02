import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { activateAnnotationTool } from "./toolbar-actions";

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
		// A PDF view focuses itself once its first page loads; activate the first view only after that.
		await expect(first.locator(".page .textLayer").first()).toBeAttached();
		if (secondPane === "split") await expect(second.locator(".page .textLayer").first()).toBeAttached();
		await run.page.evaluate(() => {
			const app = (window as any).app;
			app.workspace.setActiveLeaf(Reflect.get(window, "pdfMultiviewLeaves").first, { focus: true });
		});
		const toolbar = first.locator(".hpp-pdf-toolbar");
		await expect(toolbar).toBeVisible();
		// Split panes are narrow enough for the compact toolbar to move Note and Undo into More.
		await activateAnnotationTool(run.page, "pdf-note", "Add PDF note");
		await run.page.keyboard.press("Enter");
		const input = first.getByRole("textbox", { name: "PDF note" });
		await expect(input).toBeVisible();
		await input.fill("Both views refresh");
		await input.press("Escape");
		const contents = () => run.page.evaluate(async () => {
			const app = (window as any).app;
			const leaves = app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view.file?.path === "two-views.pdf");
			const result: Record<string, string | null> = {};
			for (const leaf of leaves) {
				const key = leaf.view.containerEl.getAttribute("data-synthetic-pdf-view") as "first" | "second";
				const document = leaf.view.viewer?.child?.pdfViewer?.pdfDocument;
				if (!document) { result[key] = null; continue; }
				const annotations = await (await document.getPage(1)).getAnnotations();
				result[key] = annotations.find((item: any) => item.subtype === "Text")?.contentsObj?.str ?? null;
			}
			return result;
		});
		const show = (name: "first" | "second") => run.page.evaluate(async (key) => {
			const app = (window as any).app;
			const leaf = Reflect.get(window, "pdfMultiviewLeaves")[key];
			await app.workspace.revealLeaf(leaf);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, name);
		await expect.poll(async () => (await contents()).first, { timeout: 15000 }).toBe("Both views refresh");
		if (secondPane === "tab") await show("second");
		await expect(second.locator(".hpp-pdf-note-margin .hpp-note-pin")).toBeVisible();
		await expect.poll(contents, { timeout: 15000 }).toEqual({ first: "Both views refresh", second: "Both views refresh" });
		if (secondPane === "tab") await show("first");
		await activateAnnotationTool(run.page, "[aria-label=\"Undo PDF edit\"]", "Undo");
		await expect(run.page.getByText("PDF edit undone.", { exact: true })).toBeVisible({ timeout: 6000 });
		if (secondPane === "tab") await show("second");
		await expect.poll(contents, { timeout: 15000 }).toEqual({ first: "", second: "" });
		if (secondPane === "tab") await show("first");
		await expect(toolbar.getByRole("button", { name: "Undo PDF edit" })).toBeEnabled({ timeout: 15000 });
		await activateAnnotationTool(run.page, "[aria-label=\"Undo PDF edit\"]", "Undo");
		await expect.poll(async () => (await contents()).first, { timeout: 15000 }).toBe(null);
		if (secondPane === "tab") await show("second");
		await expect.poll(contents, { timeout: 15000 }).toEqual({ first: null, second: null });
		await expect(run.page.getByText(/open views? could not refresh/)).toHaveCount(0);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
}

test("saving and undoing a PDF note refreshes both visible split views", () => expectBothViewsRefresh("split"));
test("saving and undoing a PDF note refreshes both tabs even when one is hidden", () => expectBothViewsRefresh("tab"));
