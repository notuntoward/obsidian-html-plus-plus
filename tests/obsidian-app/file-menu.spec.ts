import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { expect, test } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian, PLUGIN_ID } from "./harness";

test("renaming a literature note preserves the HTML tab and both files", async () => {
	const run = await launchObsidian();
	try {
		const snapshot = path.join(run.vault, "Snapshot.html");
		const before = readFileSync(snapshot);
		const loadedHash = await run.page.evaluate((id) => {
			const app = Reflect.get(window, "app");
			const file = app.vault.adapter.getFullPath(`${app.plugins.manifests[id].dir}/main.js`);
			return Reflect.get(window, "require")("crypto").createHash("sha256")
				.update(Reflect.get(window, "require")("fs").readFileSync(file)).digest("hex");
		}, PLUGIN_ID);
		expect(loadedHash).toBe(createHash("sha256").update(readFileSync(path.resolve(__dirname, "..", "..", "main.js"))).digest("hex"));
		const result = await run.page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("Snapshot.html");
			if (!file) throw new Error("The disposable snapshot is missing.");
			const htmlLeaf = app.workspace.getLeaf("tab");
			await htmlLeaf.openFile(file);
			const note = await app.vault.create("OldKey.md", "---\ncitekey: OldKey\n---\nLiterature note");
			const noteLeaf = app.workspace.getLeaf("tab");
			await noteLeaf.openFile(note);
			await app.fileManager.renameFile(note, "NewKey.md");
			await app.fileManager.processFrontMatter(note, (fm) => { fm.citekey = "NewKey"; });
			return {
				htmlState: htmlLeaf.getViewState(),
				noteState: noteLeaf.getViewState(),
				note: await app.vault.read(note),
			};
		});
		expect(result.htmlState.state?.file, "unrelated rename must preserve the HTML tab's file").toBe("Snapshot.html");
		expect(result.htmlState.type).toBe("html-plus-plus");
		expect(result.noteState.state?.file).toBe("NewKey.md");
		expect(result.noteState.type).toBe("markdown");
		expect(result.note).toContain("citekey: NewKey");
		expect(result.note).toContain("Literature note");
		expect(readFileSync(snapshot)).toEqual(before);
		const renamedState = await run.page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("Snapshot.html");
			if (!file) throw new Error("The disposable snapshot is missing.");
			const leaf = app.workspace.getLeavesOfType("html-plus-plus")[0];
			const standalone = await app.vault.create("Standalone.html", await app.vault.read(file));
			await leaf.openFile(standalone);
			await app.fileManager.renameFile(standalone, "Renamed snapshot.html");
			return leaf.getViewState();
		});
		expect(renamedState.state?.file).toBe("Renamed snapshot.html");
		expect(renamedState.type).toBe("html-plus-plus");
		expect(readFileSync(path.join(run.vault, "Renamed snapshot.html"))).toEqual(before);
	} finally {
		await run.close();
	}
});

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
