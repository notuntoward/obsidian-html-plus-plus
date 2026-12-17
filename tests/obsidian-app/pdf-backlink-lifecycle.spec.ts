import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { launchObsidian } from "./harness";
import { selectionPdf } from "./fixtures/build-synthetic-pdf";

const first = "[[sample.pdf#page=2&selection=2,0,2,46&color=yellow|First]]";
const second = "[[sample.pdf#page=2&selection=2,0,2,46&color=blue|Second]]";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");

test("overlapping backlinks update independently in simultaneous PDF views", async () => {
	const run = await launchObsidian({ incrementalSearchRepo: resolve(process.cwd(), "..", "obsidian-incremental-search") });
	const pdf = selectionPdf([1, 0.8, 0.8]);
	try {
		await run.page.setViewportSize({ width: 1500, height: 900 });
		await run.page.evaluate(async ({ bytes, text }) => {
			const app = (window as any).app;
			await app.plugins.enablePluginAndSave("incremental-search");
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const note = await app.vault.create("Sources.md", text);
			const markdown = app.workspace.getLeaf("tab");
			await markdown.openFile(note, { state: { mode: "source" } });
			app.workspace.setActiveLeaf(markdown, { focus: true });
			const pdf = app.vault.getFileByPath("sample.pdf");
			for (const id of ["one", "two"]) {
				const leaf = app.workspace.getLeaf("split");
				await leaf.openFile(pdf);
				leaf.view.containerEl.dataset.fixturePdf = id;
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}
		}, { bytes: Array.from(pdf), text: `${first}\n${second}\n` });
		await expect.poll(() => run.page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Sources.md"]?.["sample.pdf"] ?? 0), { timeout: 15000 }).toBe(2);
		for (const id of ["one", "two"]) {
			const page = run.page.locator(`[data-fixture-pdf="${id}"] .page[data-page-number="2"]`);
			await page.scrollIntoViewIfNeeded();
			await expect(page.locator(".commons-pdf-backlink-highlight")).toHaveCount(2, { timeout: 15000 });
		}
		const pdfPage = run.page.locator('[data-fixture-pdf="two"] .page[data-page-number="2"]');
		await pdfPage.locator('.textLayerNode[data-idx="2"]').click({ position: { x: 10, y: 4 } });
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view?.containerEl?.dataset.fixturePdf)).toBe("two");
		await run.page.evaluate(() => { (window as any).app.commands.executeCommandById("incremental-search:forward"); });
		const input = run.page.locator(".incsearch-input");
		await expect(input).toBeFocused();
		await input.fill("keyboard-peek");
		const match = pdfPage.locator('.textLayer .highlight').filter({ hasText: "keyboard-peek" });
		await expect(match).toHaveCount(1, { timeout: 15000 });
		for (const color of ["yellow", "blue"]) await expect.poll(() => pdfPage.locator(`.commons-pdf-backlink-highlight[data-subpath*="${color}"]`).count()).toBeGreaterThan(0);
		const matchBox = await match.boundingBox();
		if (!matchBox) throw new Error("Search match is not painted in the PDF viewport");
		const withSearch = await run.page.screenshot({ clip: matchBox });
		await input.press("Control+g");
		for (const color of ["yellow", "blue"]) await expect.poll(() => pdfPage.locator(`.commons-pdf-backlink-highlight[data-subpath*="${color}"]`).count()).toBeGreaterThan(0);
		const withoutSearch = await run.page.screenshot({ clip: matchBox });
		const changedPixels = await run.page.evaluate(async ({ before, after }) => {
			const images = await Promise.all([before, after].map((bytes) => createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }))));
			try {
				const canvas = document.createElement("canvas"); canvas.width = images[0].width; canvas.height = images[0].height;
				const context = canvas.getContext("2d")!;
				context.drawImage(images[0], 0, 0); const a = context.getImageData(0, 0, canvas.width, canvas.height).data;
				context.clearRect(0, 0, canvas.width, canvas.height); context.drawImage(images[1], 0, 0);
				const b = context.getImageData(0, 0, canvas.width, canvas.height).data;
				let changed = 0;
				for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]-b[i]) + Math.abs(a[i+1]-b[i+1]) + Math.abs(a[i+2]-b[i+2]) > 30) changed++;
				return changed;
			} finally { images.forEach((image) => image.close()); }
		}, { before: Array.from(withSearch), after: Array.from(withoutSearch) });
		expect(changedPixels, "native PDF search visibly paints over saved backlinks").toBeGreaterThan(10);
		for (const [label, expected] of [["Sources.md (line 1)", first], ["Sources.md (line 2)", second]]) {
			await pdfPage.locator('.textLayerNode[data-idx="2"]').dblclick({ position: { x: 10, y: 4 }, timeout: 15000 });
			const menu = run.page.locator('.menu:visible');
			await expect(menu.locator('.menu-item-title')).toHaveText(["Sources.md (line 1)", "Sources.md (line 2)"], { timeout: 5000 });
			await menu.getByText(label, { exact: true }).click();
			await expect.poll(() => run.page.evaluate(() => {
				const leaf = (window as any).app.workspace.getLeavesOfType("markdown").find((item: any) => item.view.file?.path === "Sources.md");
				return leaf?.view.editor?.getSelection() ?? "";
			}), { timeout: 6000 }).toBe(expected);
		}
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.fileManager.renameFile(app.vault.getFileByPath("Sources.md"), "Renamed.md");
		});
		for (const id of ["one", "two"]) {
			await expect(run.page.locator(`[data-fixture-pdf="${id}"] .commons-pdf-backlink-highlight[data-source="Renamed.md"]`)).toHaveCount(2, { timeout: 15000 });
		}
		await run.page.evaluate(async (text) => {
			const app = (window as any).app;
			await app.vault.modify(app.vault.getFileByPath("Renamed.md"), text);
		}, `${first}\n`);
		for (const id of ["one", "two"]) {
			await expect(run.page.locator(`[data-fixture-pdf="${id}"] .page[data-page-number="2"] .commons-pdf-backlink-highlight`)).toHaveCount(1, { timeout: 15000 });
		}
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.modify(app.vault.getFileByPath("Renamed.md"), "No backlinks remain.\n");
		});
		for (const id of ["one", "two"]) {
			await expect(run.page.locator(`[data-fixture-pdf="${id}"] .commons-pdf-backlink-highlight`)).toHaveCount(0, { timeout: 15000 });
		}
		expect(readFileSync(join(run.vault, "Renamed.md"), "utf8")).toBe("No backlinks remain.\n");
		expect(hash(readFileSync(join(run.vault, "sample.pdf")))).toBe(hash(pdf));
	} finally { await run.close(); }
	expect(run.errors).toEqual([]);
});
