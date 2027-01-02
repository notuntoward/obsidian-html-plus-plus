import { expect, test } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

test("PDF++ renders a combined rectangle and annotation embed as the expected crop", async () => {
	const run = await launchObsidian({ pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	try {
		expect(run.releases?.pdfPlusRelease.version).toBe("0.40.31");
		const pdf = buildSyntheticPdf([[]], { 1: [{ rect: [100, 150, 300, 250] }] }, [1, 1, 1], 842, {
			paths: { 1: [[110, 160, 180, 80], [400, 400, 100, 100]] },
		});
		await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("combined.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("combined.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, Array.from(pdf));
		let annotation = "";
		await expect.poll(async () => {
			annotation = await page.evaluate(async () => {
				const app = (window as any).app;
				const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "combined.pdf")?.view;
				const pdfDocument = view?.viewer?.child?.pdfViewer?.pdfDocument;
				if (!pdfDocument) return "";
				try {
					const items = await (await pdfDocument.getPage(1)).getAnnotations();
					return items.find((item: any) => item.subtype === "Square")?.id ?? "";
				} catch (error) {
					// PDF++ can reload the document mid-read; poll again.
					if (String(error).includes("Transport destroyed")) return "";
					throw error;
				}
			});
			return annotation;
		}, { timeout: 15000 }).toMatch(/^\d+R$/);
		await page.evaluate(async (id) => {
			const app = (window as any).app;
			await app.vault.create("Combined crop.md", `![[combined.pdf#page=1&rect=100,150,300,250&annotation=${id}]]\n`);
			const leaf = app.workspace.getLeavesOfType("markdown")[0] ?? app.workspace.getLeaf(true);
			await leaf.openFile(app.vault.getFileByPath("Combined crop.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, annotation);
		const crop = page.locator(".markdown-preview-view .pdf-cropped-embed img");
		await expect(crop).toHaveCount(1, { timeout: 25000 });
		const result = await crop.evaluate(async (image: HTMLImageElement) => {
			await image.decode();
			const canvas = document.createElement("canvas");
			canvas.width = image.naturalWidth;
			canvas.height = image.naturalHeight;
			const context = canvas.getContext("2d");
			if (!context || !canvas.width || !canvas.height) throw new Error("Crop canvas is empty");
			context.drawImage(image, 0, 0);
			const pixel = (x: number, y: number) => Array.from(context.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data);
			return { width: canvas.width, height: canvas.height, center: pixel(.5, .5), corner: pixel(.02, .02) };
		});
		expect(result.width / result.height, "crop must retain the 200-by-100 rectangle aspect ratio").toBeCloseTo(2, 1);
		expect(result.center[0]).toBeLessThan(80);
		expect(result.center[1]).toBeGreaterThan(90);
		expect(result.center[2]).toBeGreaterThan(150);
		expect(result.center[3]).toBe(255);
		expect(result.corner.slice(0, 3)).toEqual([255, 255, 255]);
		expect(run.errors).toEqual([]);
	} finally { await run.close(); }
});
