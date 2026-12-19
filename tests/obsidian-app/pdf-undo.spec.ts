import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { readPdfHighlightSelectedText } from "commons/pdf/direct-edit";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

test("PDF toolbar undo and redo restore the saved PDF bytes", async ({}, testInfo) => {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "Synthetic PDF text", x: 72, y: 700, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins[id];
			plugin.settings.pdfDirectEditing = true;
			await app.vault.createBinary("history.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("history.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const toolbar = run.page.locator(".hpp-pdf-toolbar");
		await expect(toolbar).toBeVisible();
		const undo = toolbar.getByRole("button", { name: "Undo PDF edit" });
		const redo = toolbar.getByRole("button", { name: "Redo PDF edit" });
		await expect(undo).toBeDisabled();
		await expect(redo).toBeDisabled();
		for (const width of [720, 480]) {
			await toolbar.evaluate((el, size) => { (el as HTMLElement).style.width = `${size}px`; }, width);
			await toolbar.screenshot({ path: testInfo.outputPath(`pdf-history-${width}.png`) });
			for (const button of [undo, redo]) {
				const inside = await button.evaluate((el) => {
					const buttonRect = el.getBoundingClientRect();
					const toolbarRect = el.closest(".hpp-pdf-toolbar")!.getBoundingClientRect();
					return buttonRect.left >= toolbarRect.left && buttonRect.right <= toolbarRect.right;
				});
				expect(inside).toBe(true);
			}
		}
		await toolbar.evaluate((el) => { (el as HTMLElement).style.removeProperty("width"); });
		await toolbar.locator('[data-action="pdf-note"]').click();
		const page = run.page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await expect(page).toBeVisible();
		await page.click({ position: { x: 80, y: 80 }, button: "right" });
		await expect(run.page.getByRole("textbox", { name: "PDF note" })).toHaveCount(0);
		await expect(toolbar.locator('[data-action="pdf-note"]')).toHaveAttribute("aria-pressed", "true");
		await page.click({ position: { x: 80, y: 80 } });
		const noteInput = run.page.getByRole("textbox", { name: "PDF note" });
		await expect(noteInput).toBeVisible({ timeout: 4000 });
		await expect(run.page.locator(".hpp-pdf-note-card").getByRole("textbox", { name: "PDF note" }), "standalone PDF notes open in a card on the page").toBeFocused();
		await noteInput.fill("Discarded note");
		await run.page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(noteInput).toHaveCount(0);
		await expect(run.page.locator(".modal-container")).toHaveCount(0);
		expect(await run.page.evaluate(async () => {
			const app = (window as any).app;
			return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("history.pdf"))));
		})).toEqual(Array.from(pdf));
		await expect(undo).toBeDisabled();
		await toolbar.locator('[data-action="pdf-note"]').click();
		await page.click({ position: { x: 80, y: 80 } });
		await expect(noteInput).toBeVisible({ timeout: 4000 });
		await noteInput.fill("Synthetic note contents");
		await run.page.getByRole("button", { name: "Save note" }).click();
		await expect(undo).toBeEnabled({ timeout: 12000 });
		const read = () => run.page.evaluate(async () => {
			const app = (window as any).app;
			return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("history.pdf"))));
		});
		const edited = await read();
		expect(edited.length).toBeGreaterThan(pdf.length);
		await expect.poll(() => run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "history.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			return annotations.find((item: any) => item.subtype === "Text")?.contentsObj?.str ?? null;
		})).toBe("Synthetic note contents");
		for (let repeat = 0; repeat < 6; repeat++) {
			await undo.click();
			await expect(redo).toBeEnabled();
			expect(await read()).toEqual(Array.from(pdf));
			await redo.click();
			await expect(undo).toBeEnabled();
			expect(await read()).toEqual(edited);
		}
		expect(run.errors).toEqual([]);
		const note = run.page.locator("section.textAnnotation[data-annotation-id]").first();
		await expect(note).toBeVisible({ timeout: 15000 });
		await note.click({ button: "right" });
		await run.page.getByText("Edit PDF annotation contents", { exact: true }).click();
		await expect(noteInput).toHaveValue("Synthetic note contents");
		await noteInput.fill("Revised synthetic note");
		await run.page.getByRole("button", { name: "Save note" }).click();
		await expect.poll(() => run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "history.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			return annotations.find((item: any) => item.subtype === "Text")?.contentsObj?.str ?? null;
		})).toBe("Revised synthetic note");
		await undo.click();
		await expect.poll(read).toEqual(edited);
		await expect(note).toBeVisible({ timeout: 15000 });
		await note.click({ button: "right" });
		await run.page.getByText("Delete PDF annotation", { exact: true }).click();
		await run.page.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(run.page.locator(".modal-container")).toHaveCount(0);
		expect(await read()).toEqual(edited);
		await note.click({ button: "right" });
		await run.page.getByText("Delete PDF annotation", { exact: true }).click();
		await run.page.getByRole("button", { name: "Delete annotation", exact: true }).click();
		await expect.poll(read).not.toEqual(edited);
		await expect(note).toHaveCount(0, { timeout: 15000 });
		await undo.click();
		await expect.poll(read).toEqual(edited);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});


test("PDF highlights preserve separate selected lines", async () => {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "First synthetic line", x: 72, y: 700, size: 14 }, { text: "Second synthetic line", x: 72, y: 680, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("multiline.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("multiline.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const first = run.page.locator(".textLayer > span").filter({ hasText: "First synthetic line" });
		const second = run.page.locator(".textLayer > span").filter({ hasText: "Second synthetic line" });
		await expect(first).toHaveCount(1, { timeout: 15000 });
		await expect(second).toHaveCount(1, { timeout: 15000 });
		const a = await first.boundingBox();
		const b = await second.boundingBox();
		if (!a || !b) throw new Error("Synthetic PDF text is not visible");
		await run.page.mouse.move(a.x + 1, a.y + a.height / 2);
		await run.page.mouse.down();
		await run.page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 12 });
		await run.page.mouse.up();
		await expect.poll(() => run.page.evaluate(() => getSelection()?.toString().replace(/\s+/g, " ").trim())).toContain("Second synthetic line");
		await run.page.locator('.hpp-pdf-toolbar [data-highlight-color="yellow"]').click();
		let annotationId = "";
		await expect.poll(() => run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "multiline.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			const highlight = annotations.find((item: any) => item.subtype === "Highlight");
			return highlight ? { id: highlight.id, quads: highlight.quadPoints?.length, appearance: highlight.hasAppearance, contents: highlight.contentsObj?.str } : null;
		}).then((result) => { annotationId = result?.id ?? ""; return result; }), { timeout: 15000 })
			.toMatchObject({ id: expect.any(String), quads: 16, appearance: true, contents: "" });
		const saved = await readFile(path.join(run.vault, "multiline.pdf"));
		expect(annotationId).not.toBe("");
		expect(await readPdfHighlightSelectedText(saved, annotationId)).toContain("Second synthetic line");
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});
