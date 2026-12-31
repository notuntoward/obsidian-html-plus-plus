import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function penGesture(
	page: Page,
	origin: { x: number; y: number },
	points: readonly [number, number][],
	barrel = false,
): Promise<void> {
	const client = await page.context().newCDPSession(page);
	const button = barrel ? "right" : "left";
	const buttons = barrel ? 2 : 1;
	try {
		const [start, ...rest] = points;
		await client.send("Input.dispatchMouseEvent", {
			type: "mousePressed", x: origin.x + start[0], y: origin.y + start[1],
			button, buttons, clickCount: 1, pointerType: "pen", force: 0.55,
		});
		for (const point of rest) {
			await client.send("Input.dispatchMouseEvent", {
				type: "mouseMoved", x: origin.x + point[0], y: origin.y + point[1],
				button, buttons, pointerType: "pen", force: 0.55,
			});
			await page.waitForTimeout(8);
		}
		const last = points[points.length - 1];
		await client.send("Input.dispatchMouseEvent", {
			type: "mouseReleased", x: origin.x + last[0], y: origin.y + last[1],
			button, buttons: 0, clickCount: 1, pointerType: "pen", force: 0,
		});
	} finally {
		await client.detach();
	}
}

for (const kind of ["html", "pdf"] as const) {
test(`holding a pen barrel button lassos visible ${kind} ink and returns to the pen`, async () => {
	const run = await launchObsidian({ finePointer: true });
	run.page.setDefaultTimeout(20_000);
	try {
		const pdf = buildSyntheticPdf([[{ text: "Pen button lasso", size: 18, x: 72, y: 760 }]]);
		await run.page.evaluate(async ({ pdf }) => {
			const app = (window as any).app;
			const html = '<!doctype html><html><body style="margin:40px"><p>Pen button lasso</p><div style="width:1600px;height:1200px"></div></body></html>';
			await app.vault.create("barrel.html", html);
			await app.vault.createBinary("barrel.pdf", Uint8Array.from(pdf).buffer);
			app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
		}, { pdf: Array.from(pdf) });

			await run.page.evaluate(async (kind) => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf(false);
				await leaf.openFile(app.vault.getFileByPath(`barrel.${kind}`));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, kind);
			const toolbar = run.page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
			await expect(toolbar).toBeVisible();
			if (kind === "html") await expect(run.page.locator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)")).toBeVisible();
			else await expect(run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']")).toBeVisible();
			const pen = toolbar.locator('[data-ink-preset-tool="pen"][data-ink-preset-color="black"]').first();
			await expect(pen).toBeAttached();
			if (await pen.isVisible()) await pen.click();
			else {
				const label = await pen.getAttribute("aria-label");
				if (!label) throw new Error("The black pen preset has no label.");
				await toolbar.locator(".hpp-toolbar-overflow").click();
				await run.page.locator(".menu:visible").getByText(label, { exact: true }).click();
			}
			const state = () => run.page.evaluate((kind) => {
				const app = (window as any).app;
				const session = kind === "html" ? app.workspace.activeLeaf.view.htmlInk
					: [...app.plugins.plugins["html-plus-plus"].pdfInkSessions.values()][0].session;
				return { tool: session.editor.getTool(), strokes: session.editor.strokes.size, selected: session.editor.selection.size };
			}, kind);
			await expect.poll(state).toMatchObject({ tool: "pen", strokes: 0 });
			const surface = kind === "html"
				? run.page.locator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)")
				: run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']");
			const box = await surface.boundingBox();
			if (!box) throw new Error(`The ${kind} annotation surface is not visible.`);
			const y = kind === "html" ? 65 : 160;
			await penGesture(run.page, box, [[55, y], [80, y], [110, y], [140, y]]);
			await expect.poll(state).toMatchObject({ tool: "pen", strokes: 1 });
			await penGesture(run.page, box, [
				[30, y - 25], [170, y - 25], [180, y + 30],
				[35, y + 30], [30, y - 25],
			], true);
			await expect.poll(state).toMatchObject({ tool: "pen", strokes: 1, selected: 1 });
			await expect(run.page.locator(".hpp-ink-selection-bar")).toBeVisible();
			await expect(run.page.locator(".menu:visible")).toHaveCount(0);
			await penGesture(run.page, box, [[220, y + 50], [250, y + 50], [280, y + 50]]);
			await expect.poll(state).toMatchObject({ tool: "pen", strokes: 2 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
}
