import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { applyPdfInkOps, readPdfInkRecords } from "commons/pdf/direct-edit";
import { launchObsidian } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { patchHasDarkInk, sampleScreenPatch } from "./screen-pixels";

async function openPdf(page: Page, bytes: Uint8Array, name: string): Promise<void> {
	await page.evaluate(async ({ bytes, name }) => {
		const app = (window as any).app;
		app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
		await app.vault.createBinary(name, Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(name));
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(bytes), name });
	await expect(page.locator(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)")).toBeAttached({ timeout: 15000 });
	const markerCanvas = page.locator(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas");
	await expect(markerCanvas).toBeAttached({ timeout: 15000 });
	await expect(markerCanvas).toHaveCSS("mix-blend-mode", "multiply");
}

async function pdfPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
	return page.evaluate(({ x, y }) => {
		const app = (window as any).app;
		const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
		const geometry = session.geometry(1);
		const [vx, vy] = geometry.viewport.convertToViewportPoint(x, y);
		return { x: geometry.pageLeft + vx * geometry.pageWidth / geometry.viewport.width, y: geometry.pageTop + vy * geometry.pageHeight / geometry.viewport.height };
	}, { x, y });
}

test("saved ink does not hide standard PDF highlights after reopening", async () => {
	const bytes = buildSyntheticPdf([[{ text: "Highlight and ink on the same page", x: 72, y: 700, size: 18 }]], {
		1: [{ rect: [72, 600, 300, 625], color: [1, 1, 0], appearance: true, quad: [72, 625, 300, 625, 72, 600, 300, 600] }],
	});
	const ink = await applyPdfInkOps(bytes, [{
		kind: "add",
		strokes: [{ key: "ink", page: 1, lines: [[{ x: 72, y: 550 }, { x: 200, y: 550 }]], color: [0, 0, 0], width: 3 }],
	}]);
	const run = await launchObsidian();
	try {
		await openPdf(run.page, ink.bytes, "ink-and-highlight.pdf");
		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-pdf-clean-canvas")).toBeAttached({ timeout: 15000 });
		const point = await pdfPoint(run.page, 150, 612);
		const pixels = await sampleScreenPatch(run.page, point);
		expect(pixels.some(([r, g, b]) => r > 180 && g > 180 && b < 150), "standard highlight remains painted above the ink clean cover").toBe(true);

		const line = run.page.locator('.workspace-leaf.mod-active .textLayer > span').filter({ hasText: "Highlight and ink on the same page" });
		const bounds = await line.boundingBox();
		if (!bounds) throw new Error("The new highlight text is not visible.");
		await run.page.mouse.move(bounds.x + 1, bounds.y + bounds.height / 2);
		await run.page.mouse.down();
		await run.page.mouse.move(bounds.x + bounds.width - 1, bounds.y + bounds.height / 2, { steps: 6 });
		await run.page.mouse.up();
		await run.page.locator('.workspace-leaf.mod-active .hpp-pdf-toolbar [data-highlight-color="yellow"]').click();
		await expect.poll(() => run.page.evaluate(async () => {
			const view = (window as any).app.workspace.activeLeaf.view;
			const pdf = view.viewer.child.pdfViewer.pdfDocument;
			if (!pdf) return 0;
			return (await (await pdf.getPage(1)).getAnnotations()).filter((value: any) => value.subtype === "Highlight").length;
		}), { timeout: 15000 }).toBe(2);
		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-pdf-clean-canvas")).toBeAttached({ timeout: 15000 });
		const newPoint = await pdfPoint(run.page, 150, 701);
		const newPixels = await sampleScreenPatch(run.page, newPoint);
		expect(newPixels.some(([r, g, b]) => r > 180 && g > 180 && b < 180), "new standard highlight remains painted after the document reload").toBe(true);
		const oldPixels = await sampleScreenPatch(run.page, await pdfPoint(run.page, 150, 612));
		expect(oldPixels.some(([r, g, b]) => r > 180 && g > 180 && b < 150)).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("ink reaches disk without blur and reopens from those bytes in a fresh Obsidian process", async () => {
	const bytes = buildSyntheticPdf([[{ text: "Ink survives an abrupt stop", x: 72, y: 760, size: 18 }]]);
	const first = await launchObsidian();
	let persisted: Uint8Array;
	try {
		await openPdf(first.page, bytes, "durable-ink.pdf");
		await activateAnnotationTool(first.page, "ink-pen-black");
		const start = await pdfPoint(first.page, 100, 650);
		const end = await pdfPoint(first.page, 200, 650);
		const client = await first.page.context().newCDPSession(first.page);
		try {
			await client.send("Input.dispatchMouseEvent", { type: "mousePressed", ...start, button: "left", buttons: 1, pointerType: "pen", force: 0.6 });
			await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...end, button: "left", buttons: 1, pointerType: "pen", force: 0.6 });
			await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...end, button: "left", buttons: 0, pointerType: "pen", force: 0 });
		} finally {
			await client.detach();
		}
		const diskPath = path.join(first.vault, "durable-ink.pdf");
		await expect.poll(async () => (await readPdfInkRecords(await readFile(diskPath))).length, { timeout: 8000 }).toBe(1);
		// Capture persisted bytes before any shutdown lifecycle can flush in-memory ink.
		persisted = new Uint8Array(await readFile(diskPath));
		expect((await readPdfInkRecords(persisted))[0].stroke.lines[0]).toEqual(expect.arrayContaining([
			expect.objectContaining({ x: expect.closeTo(100, 0), y: expect.closeTo(650, 0) }),
			expect.objectContaining({ x: expect.closeTo(200, 0), y: expect.closeTo(650, 0) }),
		]));
		expect(first.errors).toEqual([]);
	} finally {
		await first.close();
	}
	const reopened = await launchObsidian();
	try {
		await openPdf(reopened.page, persisted, "reopened-ink.pdf");
		await expect(reopened.page.locator(".workspace-leaf.mod-active .hpp-pdf-clean-canvas")).toBeAttached({ timeout: 15000 });
		expect(patchHasDarkInk(await sampleScreenPatch(reopened.page, await pdfPoint(reopened.page, 150, 650)))).toBe(true);
		expect(reopened.errors).toEqual([]);
	} finally {
		await reopened.close();
	}
});
