import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function clickPreset(page: Page, index: number): Promise<void> {
	const toolbar = page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
	const button = toolbar.locator(`[data-ink-preset="${index}"]`);
	await expect(button).toBeAttached();
	if (await button.isVisible()) await button.click();
	else {
		const label = await button.getAttribute("aria-label");
		if (!label) throw new Error(`Preset ${index + 1} has no label.`);
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await page.locator(".menu:visible").getByText(label, { exact: true }).click();
	}
}

test("visible HTML and PDF preset controls share and persist customization", async () => {
	const run = await launchObsidian({ finePointer: true });
	const { page } = run;
	try {
		const pdf = buildSyntheticPdf([[{ text: "Preset parity", x: 72, y: 700, size: 20 }]]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.create("preset.html", "<html><body><p>Preset parity</p></body></html>");
			await app.vault.createBinary("preset.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("preset.html"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });

		const toolbar = page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
		await expect(toolbar).toBeVisible();
		const presets = toolbar.locator("[data-ink-preset]");
		await expect(presets).toHaveCount(7);
		expect(await presets.evaluateAll((buttons) => buttons.map((button) => ({
			tool: button.dataset.inkPresetTool,
			color: button.dataset.inkPresetColor,
			width: button.dataset.inkPresetWidth ?? null,
		})))).toEqual([
			{ tool: "highlight", color: "pink", width: null },
			{ tool: "highlight", color: "yellow", width: null },
			{ tool: "highlight", color: "blue", width: null },
			{ tool: "highlight", color: "green", width: null },
			{ tool: "pen", color: "black", width: "1.25" },
			{ tool: "pen", color: "blue", width: "1.25" },
			{ tool: "marker", color: "yellow", width: "12" },
		]);

		await clickPreset(page, 2);
		const blue = toolbar.locator('[data-ink-preset="2"]');
		const blueColor = await blue.evaluate((button) => button.style.getPropertyValue("--hpp-highlight-slot-color"));
		expect(blueColor).not.toBe("");
		const note = toolbar.locator('[data-action="note"]');
		await expect(note).toBeVisible();
		await expect.poll(() => note.evaluate((button) => button.style.getPropertyValue("--hpp-note-tint"))).toBe(blueColor);
		await clickPreset(page, 6);
		await expect.poll(() => note.evaluate((button) => button.style.getPropertyValue("--hpp-note-tint"))).toBe(blueColor);
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("aria-pressed", "true");
		await clickPreset(page, 6);
		const picker = page.getByRole("dialog", { name: "Customize drawing preset" });
		await expect(picker).toBeVisible();
		await picker.locator('[data-preset-color="green"]').click();
		await picker.locator('[data-preset-width="8"]').click();
		await page.keyboard.press("Escape");
		await expect(picker).toHaveCount(0);
		await expect.poll(() => page.evaluate(async (id) => (await (window as any).app.plugins.plugins[id].loadData()).inkPresets[6], PLUGIN_ID))
			.toMatchObject({ tool: "marker", color: "green", width: 8 });

		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("preset.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect(toolbar).toBeVisible();
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("data-ink-preset-color", "green");
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("data-ink-preset-width", "8");
		await clickPreset(page, 2);
		const pdfNote = toolbar.locator('[data-action="pdf-note"]');
		await expect(pdfNote).toBeVisible();
		await expect.poll(() => pdfNote.evaluate((button) => button.style.getPropertyValue("--hpp-note-tint"))).toBe(blueColor);
		await clickPreset(page, 6);
		await expect.poll(() => pdfNote.evaluate((button) => button.style.getPropertyValue("--hpp-note-tint"))).toBe(blueColor);
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("aria-pressed", "true");
		await clickPreset(page, 6);
		await expect(picker).toBeVisible();
		await picker.locator('[data-preset-type="pen"]').click();
		await picker.locator('[data-preset-color="blue"]').click();
		await picker.locator('[data-preset-width="2.5"]').click();
		await page.keyboard.press("Escape");
		await expect.poll(() => page.evaluate(async (id) => (await (window as any).app.plugins.plugins[id].loadData()).inkPresets[6], PLUGIN_ID))
			.toMatchObject({ tool: "pen", color: "blue", width: 2.5 });

		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("html-plus-plus").find((candidate: any) => candidate.view.file?.path === "preset.html");
			if (!leaf) throw new Error("The HTML view is no longer open.");
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("data-ink-preset-tool", "pen");
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("data-ink-preset-color", "blue");
		await expect(toolbar.locator('[data-ink-preset="6"]')).toHaveAttribute("data-ink-preset-width", "2.5");
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
