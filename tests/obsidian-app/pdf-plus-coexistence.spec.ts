import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

test("PDF++ keeps native selection, copy, and navigation alongside HTML++ direct-edit controls", async () => {
	const run = await launchObsidian({ pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	try {
		expect(run.releases?.pdfPlusRelease.version).toBe(PDF_PLUS.version);
		const pdf = buildSyntheticPdf([[{ text: "Coexistence selection text", x: 72, y: 700, size: 14 }]]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("coexistence.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("coexistence.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });

		const toolbar = page.locator(".hpp-pdf-toolbar");
		for (const selector of ['[data-action="pdf-pointer"]', '[data-action="pdf-output-mode"]', '[data-action="pdf-format"]', '[data-action="pdf-linked-marks"]']) {
			await expect(toolbar.locator(selector)).toBeHidden();
		}
		for (const selector of ['[data-action="pdf-note"]', '[data-action="pdf-rectangle"]', '[data-action="pdf-undo"]', '[data-action="pdf-redo"]', '[data-highlight-color="yellow"]']) {
			await expect(toolbar.locator(selector)).toBeVisible();
		}

		await page.evaluate((id) => { const plugin = (window as any).app.plugins.plugins[id]; plugin.settings.pdfDirectEditing = false; plugin.refreshPdfRectangleActions(); }, PLUGIN_ID);
		await expect(toolbar).toHaveCount(0);
		await page.evaluate((id) => { const plugin = (window as any).app.plugins.plugins[id]; plugin.settings.pdfDirectEditing = true; plugin.refreshPdfRectangleActions(); }, PLUGIN_ID);
		await expect(toolbar.locator('[data-action="pdf-note"]')).toBeVisible();

		const nativeToolbar = page.locator(".pdf-toolbar:not(.pdf-findbar)").first();
		await expect(nativeToolbar).toBeVisible();
		expect(await nativeToolbar.evaluate((el) => !!el.closest(".hpp-pdf-toolbar"))).toBe(false);
		const line = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "Coexistence selection text" });
		await expect(line).toHaveCount(1, { timeout: 15000 });
		const bounds = await line.boundingBox();
		if (!bounds) throw new Error("Synthetic PDF text is not visible");
		await page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
		await page.mouse.down();
		await page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("Coexistence selection text");
		const pdfPlusYellow = page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]');
		await expect(pdfPlusYellow).toBeVisible();
		await pdfPlusYellow.evaluate((item) => {
			const clipboard = navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
			Reflect.set(window, "coexistenceClipboardDescriptor", descriptor);
			item.addEventListener("pointerup", () => {
				Object.defineProperty(clipboard, "writeText", { ...descriptor, value: async (text: string) => { Reflect.set(window, "coexistenceCopiedLink", text); } });
			}, { capture: true, once: true });
		});
		try {
			await pdfPlusYellow.click();
			await expect.poll(() => page.evaluate(() => Reflect.get(window, "coexistenceCopiedLink"))).toContain("coexistence.pdf#page=1&selection=");
		} finally {
			await page.evaluate(() => {
				const descriptor = Reflect.get(window, "coexistenceClipboardDescriptor") as PropertyDescriptor;
				Object.defineProperty(navigator.clipboard, "writeText", descriptor);
				Reflect.deleteProperty(window, "coexistenceClipboardDescriptor");
			});
		}
		const pdfPage = page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await toolbar.locator('[data-action="pdf-note"]').click();
		await pdfPage.click({ position: { x: 80, y: 80 } });
		const input = page.getByRole("textbox", { name: "PDF note" });
		await expect(input).toBeVisible();
		await input.fill("PDF++ coexistence note");
		await page.getByRole("button", { name: "Save note" }).click();
		const undo = toolbar.getByRole("button", { name: "Undo PDF edit" });
		const redo = toolbar.getByRole("button", { name: "Redo PDF edit" });
		await expect(undo).toBeEnabled({ timeout: 15000 });
		const read = () => page.evaluate(async () => {
			const app = (window as any).app;
			return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("coexistence.pdf"))));
		});
		const edited = await read();
		expect(edited.length).toBeGreaterThan(pdf.length);
		const noteContents = () => page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "coexistence.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			return annotations.find((item: any) => item.subtype === "Text")?.contentsObj?.str ?? null;
		});
		await expect.poll(noteContents).toBe("PDF++ coexistence note");
		await undo.click();
		await expect.poll(read).toEqual(Array.from(pdf));
		await expect.poll(noteContents).toBeNull();
		await expect(redo).toBeEnabled();
		await redo.click();
		await expect.poll(read).toEqual(edited);
		await expect.poll(noteContents).toBe("PDF++ coexistence note");
		const note = page.locator("section.textAnnotation[data-annotation-id]").first();
		await expect(note).toBeVisible({ timeout: 15000 });
		await note.click({ button: "right" });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Control+P");
		await page.locator(".prompt-input").fill("Edit selected PDF annotation contents");
		await expect(page.locator(".suggestion-item.is-selected")).toContainText("Edit selected PDF annotation contents");
		await page.locator(".prompt-input").press("Enter");
		await expect(input).toHaveValue("PDF++ coexistence note");
		await input.fill("PDF++ revised note");
		await page.getByRole("button", { name: "Save note" }).click();

		await expect.poll(noteContents).toBe("PDF++ revised note");
		await expect(note).toBeVisible({ timeout: 15000 });
		await note.click({ button: "right" });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Control+P");
		await page.locator(".prompt-input").fill("Delete selected PDF annotation");
		await expect(page.locator(".suggestion-item.is-selected")).toContainText("Delete selected PDF annotation");
		await page.locator(".prompt-input").press("Enter");
		await page.getByRole("button", { name: "Delete annotation", exact: true }).click({ timeout: 5000 });

		await expect.poll(noteContents).toBeNull();
		await expect(undo).toBeEnabled();
		await undo.click();

		await expect.poll(noteContents).toBe("PDF++ revised note");
		await pdfPage.click({ position: { x: 10, y: 10 }, button: "right" });
		await page.keyboard.press("Escape");
		await page.keyboard.press("Control+P");
		await page.locator(".prompt-input").fill("Edit selected PDF annotation contents");
		await expect(page.locator(".suggestion-item").filter({ hasText: "Edit selected PDF annotation contents" })).toHaveCount(0);
		await page.locator(".prompt-input").press("Escape");
		await expect(page.locator(".prompt-input")).toBeHidden();
		await expect(line).toBeVisible();
		const secondBounds = await line.boundingBox();
		if (!secondBounds) throw new Error("Synthetic PDF text is not visible after redo");
		await page.mouse.move(secondBounds.x + 1, secondBounds.y + secondBounds.height / 2);
		await page.mouse.down();
		await page.mouse.move(secondBounds.x + secondBounds.width - 1, secondBounds.y + secondBounds.height / 2, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("Coexistence selection text");
		await page.evaluate(() => {
			const clipboard = navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
			Reflect.set(window, "coexistenceClipboardDescriptor", descriptor);
			Object.defineProperty(clipboard, "writeText", { ...descriptor, value: async () => {} });
		});
		try {

			await toolbar.locator('[data-highlight-color="yellow"]').click();
			await expect.poll(() => page.evaluate(async () => {
				const app = (window as any).app;
				const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "coexistence.pdf")?.view;
				const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
				if (!document) return null;
				const annotations = await (await document.getPage(1)).getAnnotations();
				const item = annotations.find((value: any) => value.subtype === "Highlight");
				return item ? (item.contentsObj?.str ?? "") : null;
			}), { timeout: 15000 }).toBe("");

			const highlight = page.locator("section.highlightAnnotation[data-annotation-id]").first();
			await expect(highlight).toBeVisible({ timeout: 15000 });


			const target = await line.boundingBox();
			if (!target) throw new Error("Synthetic PDF highlight is not visible");
			await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2, { button: "right" });
			await page.locator(".menu:visible").getByText("Add note", { exact: true }).click();
			await expect(input).toHaveValue("");
			await input.fill("PDF++ revised highlight");
			await page.getByRole("button", { name: "Save note" }).click();
			await expect.poll(() => page.evaluate(async () => {
				const app = (window as any).app;
				const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "coexistence.pdf")?.view;
				const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
				if (!document) return null;
				const annotations = await (await document.getPage(1)).getAnnotations();
				return annotations.find((item: any) => item.subtype === "Highlight")?.contentsObj?.str ?? null;
			})).toBe("PDF++ revised highlight");
		} finally {
			await page.evaluate(() => {
				const descriptor = Reflect.get(window, "coexistenceClipboardDescriptor") as PropertyDescriptor;
				Object.defineProperty(navigator.clipboard, "writeText", descriptor);
				Reflect.deleteProperty(window, "coexistenceClipboardDescriptor");
			});
		}
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});
