import { expect, test } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

test("recovers a staged PDF copy without touching the original or existing copy", async () => {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "Recovery original", x: 72, y: 700, size: 14 }]]);
		const candidate = buildSyntheticPdf([[{ text: "Recovered PDF", x: 72, y: 700, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("recovery.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("recovery.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const stage = path.join(run.vault, `.recovery.pdf.html-plus-plus-${"a".repeat(32)}.ready`);
		const existing = path.join(run.vault, "recovery copy.pdf");
		await writeFile(stage, candidate, { flag: "wx" });
		await writeFile(existing, "existing copy", { flag: "wx" });
		await run.page.keyboard.press("Control+P");
		const prompt = run.page.locator(".prompt-input");
		await expect(prompt).toBeVisible();
		await prompt.fill("Recover staged PDF edits");
		await expect(run.page.locator(".suggestion-item.is-selected")).toContainText("Recover staged PDF edits");
		await run.page.keyboard.press("Enter");
		await run.page.getByRole("button", { name: "Recover completed stage 1" }).click();
		const copy = path.join(run.vault, "recovery copy 2.pdf");
		await expect.poll(async () => {
			try { return Array.from(await readFile(copy)); } catch { return null; }
		}).toEqual(Array.from(candidate));
		expect(await readFile(stage)).toEqual(Buffer.from(candidate));
		expect(await readFile(existing, "utf8")).toBe("existing copy");
		expect(await readFile(path.join(run.vault, "recovery.pdf"))).toEqual(Buffer.from(pdf));
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});
