import { expect, test, type Page, type Locator } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function dominantPaint(page: Page, target: Locator): Promise<number[]> {
	const box = await target.boundingBox();
	if (!box) throw new Error("Highlight is not visible for the painted color check");
	const png = await page.screenshot({ clip: box });
	return page.evaluate(async (bytes) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width; canvas.height = image.height;
			const ctx = canvas.getContext("2d")!;
			ctx.drawImage(image, 0, 0);
			const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			const colors = new Map<string, number>();
			for (let i = 0; i < pixels.length; i += 4) {
				const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
				if (Math.min(...rgb) < 70 || Math.min(...rgb) > 245) continue;
				const key = rgb.join(","); colors.set(key, (colors.get(key) ?? 0) + 1);
			}
			const best = [...colors.entries()].sort((a, b) => b[1] - a[1])[0];
			if (!best) throw new Error("No painted highlight color found");
			return best[0].split(",").map(Number);
		} finally { image.close(); }
	}, Array.from(png));
}

test("saved highlight category and note actions persist and undo", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		const pdf = buildSyntheticPdf([[{ text: "SAVED HIGHLIGHT TEXT", x: 72, y: 700, size: 14 }]]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("highlight-edit.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("highlight-edit.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			const descriptor = Object.getOwnPropertyDescriptor(navigator.clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
			Reflect.set(window, "highlightEditClipboardDescriptor", descriptor);
			Object.defineProperty(navigator.clipboard, "writeText", { ...descriptor, value: async () => {} });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const line = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "SAVED HIGHLIGHT TEXT" });
		const box = await line.boundingBox();
		if (!box) throw new Error("PDF selection text is not visible");
		await page.mouse.move(box.x + 1, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
		await page.mouse.up();
		await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("SAVED HIGHLIGHT TEXT");
		const toolbar = page.locator(".hpp-pdf-toolbar");
		await toolbar.locator('[data-highlight-color="yellow"]').click();
		const annotation = () => page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "highlight-edit.pdf")?.view;
			const pdf = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!pdf) return null;
			const item = (await (await pdf.getPage(1)).getAnnotations()).find((value: any) => value.subtype === "Highlight");
			return item ? { contents: item.contentsObj?.str ?? "", color: Array.from(item.color ?? []) } : null;
		});
		await expect.poll(annotation, { timeout: 15000 }).toEqual({ contents: "", color: [255, 255, 124] });
		const pdfYellow = await dominantPaint(page, line);
		await page.evaluate(async () => {
			const app = (window as any).app;
			Reflect.set(window, "highlightEditPdfLeaf", app.workspace.activeLeaf);
			const stock = await app.vault.read(app.vault.getFileByPath("Snapshot.html"));
			const stylesheet = new DOMParser().parseFromString(stock, "text/html").querySelector("style.single-file-highlights-stylesheet");
			if (!stylesheet) throw new Error("Stock SingleFile fixture has no highlight stylesheet");
			const file = await app.vault.create("highlight-colors.html", '<html><head>' + stylesheet.outerHTML + '</head><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">SAVED HIGHLIGHT TEXT</span></p><p><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">SAVED HIGHLIGHT TEXT</span></p></body></html>');
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const htmlFrame = page.locator(".workspace-leaf.mod-active .hpp-view").frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		const htmlYellow = await dominantPaint(page, htmlFrame.locator('[data-singlefile-highlight-id="1"]'));
		const htmlPink = await dominantPaint(page, htmlFrame.locator('[data-singlefile-highlight-id="2"]'));
		for (let i = 0; i < 3; i++) expect(Math.abs(pdfYellow[i] - htmlYellow[i]), "painted yellow PDF and HTML colors match").toBeLessThanOrEqual(12);
		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = Reflect.get(window, "highlightEditPdfLeaf");
			await app.workspace.revealLeaf(leaf);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		});
		const clickHighlight = async () => {
			await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached({ timeout: 15000 });
			const bounds = await line.boundingBox();
			if (!bounds) throw new Error("PDF highlight text is not visible");
			await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		};
		await clickHighlight();
		const popup = page.locator(".hpp-saved-highlight-actions:visible");
		await expect(popup).toBeVisible();
		await popup.getByRole("button", { name: /Change to Pink/ }).click();
		await expect.poll(annotation, { timeout: 15000 }).toEqual({ contents: "", color: [255, 187, 182] });
		const pdfPink = await dominantPaint(page, line);
		for (let i = 0; i < 3; i++) expect(Math.abs(pdfPink[i] - htmlPink[i]), "painted pink PDF and HTML colors match").toBeLessThanOrEqual(12);
		await clickHighlight();
		await popup.getByRole("button", { name: "Add note", exact: true }).click();
		const input = page.getByRole("textbox", { name: "PDF note" });
		await expect(input).toBeVisible();
		await expect(page.locator(".hpp-pdf-note-card").getByRole("textbox", { name: "PDF note" }),
			"attached PDF notes use an inline card rather than a modal").toBeVisible({ timeout: 2000 });
		await input.fill("Actual user note");
		await page.getByRole("button", { name: "Save note" }).click();
		await expect.poll(annotation, { timeout: 15000 }).toEqual({ contents: "Actual user note", color: [255, 187, 182] });
		await clickHighlight();
		await expect(popup.getByRole("button", { name: "Open attached note", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await toolbar.getByRole("button", { name: "Undo PDF edit" }).click();
		await expect.poll(annotation, { timeout: 15000 }).toEqual({ contents: "", color: [255, 187, 182] });
		await toolbar.getByRole("button", { name: "Redo PDF edit" }).click();
		await expect.poll(annotation, { timeout: 15000 }).toEqual({ contents: "Actual user note", color: [255, 187, 182] });
		await page.evaluate(() => {
			Object.defineProperty(navigator.clipboard, "writeText", Reflect.get(window, "highlightEditClipboardDescriptor"));
			Reflect.deleteProperty(window, "highlightEditClipboardDescriptor");
		});
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});
