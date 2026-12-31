import { expect, test, type Page } from "@playwright/test";
import { readPdfInkRecords } from "commons/pdf/direct-edit";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function drawMarker(page: Page, origin: { x: number; y: number }, y: number): Promise<void> {
	const client = await page.context().newCDPSession(page);
	try {
		await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: origin.x + 70, y: origin.y + y, button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 1 });
		for (const x of [100, 140, 180, 210]) {
			await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: origin.x + x, y: origin.y + y, button: "left", buttons: 1, pointerType: "pen", force: 1 });
			await page.waitForTimeout(8);
		}
		await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: origin.x + 210, y: origin.y + y, button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
	} finally {
		await client.detach();
	}
}

async function markerHeight(page: Page, origin: { x: number; y: number }, y: number): Promise<number> {
	const screenshot = await page.screenshot({
		clip: { x: Math.floor(origin.x + 132), y: Math.floor(origin.y + y - 25), width: 16, height: 50 },
	});
	return page.evaluate(async (data) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
			let rows = 0;
			for (let row = 0; row < canvas.height; row++) {
				let yellow = 0;
				for (let column = 0; column < canvas.width; column++) {
					const offset = (row * canvas.width + column) * 4;
					const [r, g, b] = [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
					if (r > 190 && g > 190 && b < 240 && r - b > 12) yellow++;
				}
				if (yellow >= canvas.width / 2) rows++;
			}
			return rows;
		} finally { image.close(); }
	}, Array.from(screenshot));
}

async function activateMarker(page: Page): Promise<void> {
	const toolbar = page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
	const marker = toolbar.locator('[data-ink-preset-tool="marker"][data-ink-preset-color="yellow"]').first();
	await expect(marker).toBeAttached();
	if (await marker.isVisible()) await marker.click();
	else {
		const label = await marker.getAttribute("aria-label");
		if (!label) throw new Error("The marker preset has no label.");
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await page.locator(".menu:visible").getByText(label, { exact: true }).click();
	}
}

test("the same marker width paints consistently in HTML CSS pixels and PDF points", async () => {
	const run = await launchObsidian({ finePointer: true });
	const { page } = run;
	try {
		const pdf = buildSyntheticPdf([[{ text: "Marker width", x: 72, y: 760, size: 18 }]]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.create("width.html", '<html><body style="margin:0;background:white"><div style="width:1600px;height:1200px">Marker width</div></body></html>');
			await app.vault.createBinary("width.pdf", Uint8Array.from(bytes).buffer);
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const heights: Record<string, number> = {};
		let pdfScale = 0;
		for (const kind of ["html", "pdf"] as const) {
			await page.evaluate(async (kind) => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath(`width.${kind}`));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, kind);
			const surface = kind === "html"
				? page.locator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)")
				: page.locator(".workspace-leaf.mod-active .page[data-page-number='1']");
			await expect(surface).toBeVisible();
			await activateMarker(page);
			const box = await surface.boundingBox();
			if (!box) throw new Error(`The ${kind} surface is not visible.`);
			if (kind === "pdf") pdfScale = box.width / 595;
			const y = kind === "html" ? 150 : 190;
			await drawMarker(page, box, y);
			await expect.poll(() => page.evaluate((kind) => {
				const app = (window as any).app;
				const session = kind === "html" ? app.workspace.activeLeaf.view.htmlInk
					: [...app.plugins.plugins["html-plus-plus"].pdfInkSessions.values()][0].session;
				const strokes = [...session.editor.strokes.values()] as Array<{ width: number }>;
				return strokes.length === 1 ? strokes[0].width : null;
			}, kind)).toBe(kind === "html" ? 16 : 12);
			if (kind === "html") {
				await expect.poll(() => page.evaluate(async () => {
					const app = (window as any).app;
					const text = await app.vault.read(app.vault.getFileByPath("width.html"));
					return /data-hpp-ink-width="16(?:\.0+)?"/.test(text);
				}), { timeout: 10_000 }).toBe(true);
			} else {
				await expect.poll(async () => {
					const bytes = await page.evaluate(async () => {
						const app = (window as any).app;
						return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("width.pdf"))));
					});
					const records = await readPdfInkRecords(Uint8Array.from(bytes));
					return records.length === 1 ? records[0].stroke.width : null;
				}, { timeout: 10_000 }).toBe(12);
			}
			await expect.poll(async () => markerHeight(page, box, y), { timeout: 10_000 }).toBeGreaterThan(3);
			heights[kind] = await markerHeight(page, box, y);
		}
		expect(pdfScale).toBeGreaterThan(0);
		expect(Math.abs(heights.html / (heights.pdf / pdfScale) - 96 / 72), "HTML and PDF painted widths in CSS pixels per point").toBeLessThan(0.25);
		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("width.html"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect.poll(() => page.evaluate(() => {
			const session = (window as any).app.workspace.activeLeaf?.view?.htmlInk;
			const strokes = session ? [...session.editor.strokes.values()] as Array<{ width: number }> : [];
			return strokes.length === 1 ? strokes[0].width : null;
		}), { timeout: 15_000 }).toBeCloseTo(16, 1);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
