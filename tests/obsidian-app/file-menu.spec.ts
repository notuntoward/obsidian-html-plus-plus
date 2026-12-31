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

test("link format button uses the link icon without automation icons", async ({}, testInfo) => {
	const run = await launchObsidian();
	try {
		await run.page.evaluate(async (id) => {
			const app: App = Reflect.get(window, "app");
			const plugin = Reflect.get(Reflect.get(app, "plugins").plugins, id);
			Object.assign(plugin.settings, {
				autoCopyHighlightLink: true,
				autoFocusPasteTarget: true,
				autoPasteHighlightLink: true,
			});
			const file = app.vault.getFileByPath("Snapshot.html");
			if (!file) throw new Error("The disposable snapshot is missing.");
			await app.workspace.getLeaf(false).openFile(file);
		}, PLUGIN_ID);
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		const format = view.locator('[data-action="copyMenu"]');
		await expect(format).toHaveAttribute("title", /copy highlight link.*paste the highlight link there/);
		for (const width of [760, 348]) {
			await view.evaluate((element, size) => { element.style.width = `${size}px`; }, width);
			for (const theme of ["light", "dark"] as const) {
				await run.page.evaluate((value) => {
					document.body.classList.toggle("theme-light", value === "light");
					document.body.classList.toggle("theme-dark", value === "dark");
				}, theme);
				await expect(format.locator(".hpp-toolbar-auto-icon")).toHaveCount(0);
				// A narrow toolbar moves the control into the overflow menu; it must stay reachable there.
				if (await format.isVisible()) {
					await expect(format.locator(".hpp-link-format-icon svg")).toBeVisible();
					await format.screenshot({ path: testInfo.outputPath(`link-format-${width}-${theme}.png`) });
				} else {
					await view.locator(".hpp-toolbar-overflow").click();
					await expect(run.page.locator(".menu:visible").getByText("Link format", { exact: true })).toBeVisible();
					await run.page.keyboard.press("Escape");
				}
			}
		}
		await view.evaluate((element) => { element.style.width = "1400px"; });
		await expect(format.locator(".hpp-link-format-icon svg")).toBeVisible();
		await format.click();
		const menu = run.page.locator(".menu:visible");
		await expect(menu.getByText("Copy highlight link", { exact: true })).toBeVisible();
		await expect(menu.getByText("Paste highlight link there", { exact: true })).toBeVisible();
	} finally {
		await run.close();
	}
});

test("Escape closes snapshot context menus without changing the snapshot", async () => {
	const run = await launchObsidian();
	try {
		const source = '<html><head></head><body><p id="selection">Select this text for the context menu.</p><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Saved highlight</span></p><img alt="Example image" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></body></html>';
		await run.page.evaluate(async (html) => {
			const app: App = Reflect.get(window, "app");
			const file = await app.vault.create("Menu fixture.html", html);
			await app.workspace.getLeaf(false).openFile(file);
		}, source);
		const frame = run.page.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
		const paragraph = frame.locator("#selection");
		await expect(paragraph).toBeVisible();
		await paragraph.evaluate((element) => {
			const doc = element.ownerDocument;
			const selection = doc.defaultView!.getSelection()!;
			const range = doc.createRange();
			range.selectNodeContents(element);
			selection.removeAllRanges();
			selection.addRange(range);
		});
		await paragraph.click({ button: "right", position: { x: 20, y: 8 } });
		const menu = run.page.locator(".menu:visible");
		await expect(menu.getByText("Add note to this paragraph")).toBeVisible();
		await run.page.keyboard.press("Escape");
		await expect(menu, "Escape should close the selection context menu").toHaveCount(0);

		await frame.locator('[data-singlefile-highlight-id="1"]').click({ button: "right" });
		await expect(menu.getByText("Delete highlight")).toBeVisible();
		await run.page.keyboard.press("Escape");
		await expect(menu, "Escape should close the highlight context menu").toHaveCount(0);
		expect(readFileSync(path.join(run.vault, "Menu fixture.html"), "utf8")).toBe(source);

		await paragraph.evaluate((element) => {
			const doc = element.ownerDocument;
			const range = doc.createRange();
			range.setStart(element.firstChild!, 0);
			const highlight = doc.querySelector('[data-singlefile-highlight-id="1"]')!;
			range.setEnd(highlight.firstChild!, highlight.textContent!.length);
			const selection = doc.defaultView!.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
			element.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
		});
		const picker = run.page.locator(".hpp-highlight-picker");
		await expect(picker).toBeVisible();
		await paragraph.click({ button: "right", position: { x: 20, y: 8 } });
		await menu.getByText("Delete annotations", { exact: true }).click();
		await expect(picker).toBeHidden();
		let modalPage = run.page;
		await expect.poll(async () => {
			for (const page of run.page.context().pages()) {
				if (await page.getByText("Delete 1 highlight(s) and 0 note(s)?", { exact: false }).isVisible()) {
					modalPage = page;
					return true;
				}
			}
			return false;
		}).toBe(true);
		const modal = modalPage.locator(".modal:visible").filter({ hasText: "Delete selected annotations?" });
		await expect(modal.getByText("Delete 1 highlight(s) and 0 note(s)?", { exact: false })).toBeVisible();
		await modal.getByRole("button", { name: "Delete annotations" }).click();
		const snapshot = path.join(run.vault, "Menu fixture.html");
		await expect.poll(() => readFileSync(snapshot, "utf8")).not.toContain('data-singlefile-highlight-id="1"');
		await expect(picker).toBeHidden();
		await run.page.getByRole("button", { name: "Undo snapshot edit" }).click();
		await expect.poll(() => readFileSync(snapshot, "utf8")).toBe(source);

		await paragraph.click();
		await paragraph.evaluate((element) => {
			const doc = element.ownerDocument;
			const range = doc.createRange();
			range.setStart(element.firstChild!, 0);
			const highlight = doc.querySelector('[data-singlefile-highlight-id="1"]')!;
			range.setEnd(highlight.firstChild!, highlight.textContent!.length);
			const selection = doc.defaultView!.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
		});
		await run.page.keyboard.press("Backspace");
		await expect.poll(async () => {
			for (const page of run.page.context().pages()) {
				if (await page.getByText("Delete 1 highlight(s) and 0 note(s)?", { exact: false }).isVisible()) {
					modalPage = page;
					return true;
				}
			}
			return false;
		}).toBe(true);
		await modalPage.locator(".modal:visible").filter({ hasText: "Delete selected annotations?" })
			.getByRole("button", { name: "Delete annotations" }).click();
		await expect.poll(() => readFileSync(snapshot, "utf8")).not.toContain('data-singlefile-highlight-id="1"');
		await run.page.getByRole("button", { name: "Undo snapshot edit" }).click();
		await expect.poll(() => readFileSync(snapshot, "utf8")).toBe(source);
	} finally {
		await run.close();
	}
});
