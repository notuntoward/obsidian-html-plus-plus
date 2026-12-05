import { readFileSync } from "node:fs";
import * as path from "node:path";
import { expect, test } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian } from "./harness";

test("HTML tab menu exposes native file actions without writing the snapshot", async () => {
	const run = await launchObsidian();
	try {
		const snapshot = path.join(run.vault, "Snapshot.html");
		const before = readFileSync(snapshot);
		await run.page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("Snapshot.html");
			if (!file) throw new Error("The disposable snapshot is missing.");
			await app.workspace.getLeaf(false).openFile(file);
		});
		await run.page.locator(".workspace-tab-header").filter({ hasText: "Snapshot" }).last().click({ button: "right" });
		await expect.poll(() => run.page.locator(".menu:visible .menu-item-title").allTextContents()).toEqual(
			expect.arrayContaining([
				"Rename...", expect.stringMatching(/^Delete\b/), "Move file to...",
				expect.stringMatching(/^Copy path\b/), "Show in system explorer", "Bookmark...",
			]),
		);
		expect(readFileSync(snapshot)).toEqual(before);
	} finally {
		await run.close();
	}
});
