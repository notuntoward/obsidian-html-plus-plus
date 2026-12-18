import { expect, test, type Page } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian } from "./harness";

// Stock Obsidian 1.14 Markdown previews ignore Escape and stay open after a click inside them; HTML++ previews match that.
test("keyboard-triggered snapshot preview renders in the pop-out and closes like a stock preview", async () => {
	const run = await launchObsidian();
	try {
		await run.page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("References.md");
			if (!file) throw new Error("The disposable references note is missing.");
			const leaf = app.workspace.getLeaf("window");
			await leaf.openFile(file, { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		let popout: Page | undefined;
		await expect.poll(async () => {
			for (const candidate of run.page.context().pages()) {
				if (candidate !== run.page && await candidate.locator(".markdown-source-view .cm-content").count()) {
					popout = candidate;
					return true;
				}
			}
			return false;
		}).toBe(true);
		const page = popout!;
		await page.bringToFront();
		const link = page.locator(".cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible();
		const preview = page.locator(".popover.hover-popover .hpp-html-preview");

		const open = async (): Promise<void> => {
			const box = (await link.boundingBox())!;
			await page.mouse.move(box.x + 4, box.y + box.height / 2);
			await page.keyboard.down("Control");
			await expect(preview).toBeVisible();
			await page.keyboard.up("Control");
			await expect(preview.locator(".hpp-preview-title")).toContainText("Snapshot.html");
		};

		const leave = async (): Promise<void> => {
			const view = (await page.locator(".workspace-leaf.mod-active .view-content").boundingBox())!;
			await page.mouse.move(view.x + view.width - 20, view.y + view.height - 20, { steps: 5 });
			await expect(preview).toHaveCount(0);
		};

		await open();
		expect(await run.page.locator(".popover.hover-popover").count()).toBe(0);
		await expect(preview.frameLocator("iframe.hpp-html-preview-frame").locator(".single-file-highlight").first()).toBeVisible();
		await leave();

	} finally {
		await run.close();
	}
});


test("visiting an HTML preview reuses the already open snapshot", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async () => {
			const app = Reflect.get(window, "app");
			const snapshot = app.workspace.getLeaf("tab");
			await snapshot.openFile(app.vault.getFileByPath("Snapshot.html"));
			Reflect.set(window, "existingSnapshotLeaf", snapshot);
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("References.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		});
		await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").hover();
		const preview = page.locator(".popover.hover-popover .hpp-html-preview");
		await expect(preview.locator(".hpp-preview-open")).toBeVisible({ timeout: 10000 });
		await preview.locator(".hpp-preview-open").click();
		await expect.poll(() => page.evaluate(() => {
			const app = Reflect.get(window, "app");
			return {
				reused: app.workspace.activeLeaf === Reflect.get(window, "existingSnapshotLeaf"),
				count: app.workspace.getLeavesOfType("html-plus-plus").filter((leaf: any) => leaf.view.file?.path === "Snapshot.html").length,
			};
		}), { timeout: 8000 }).toEqual({ reused: true, count: 1 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("ordinary HTML links reuse the existing snapshot tab", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async () => {
			const app = Reflect.get(window, "app");
			const snapshot = app.workspace.getLeaf("tab");
			await snapshot.openFile(app.vault.getFileByPath("Snapshot.html"));
			Reflect.set(window, "ordinaryHtmlLeaf", snapshot);
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("References.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		});
		await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").click();
		await expect.poll(() => page.evaluate(() => {
			const app = Reflect.get(window, "app");
			return {
				reused: app.workspace.activeLeaf === Reflect.get(window, "ordinaryHtmlLeaf"),
				count: app.workspace.getLeavesOfType("html-plus-plus").filter((leaf: any) => leaf.view.file?.path === "Snapshot.html").length,
			};
		}), { timeout: 8000 }).toEqual({ reused: true, count: 1 });
		await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const note = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === "References.md");
			app.workspace.setActiveLeaf(note, { focus: true });
		});
		await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").click({ modifiers: ["Control"] });
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("html-plus-plus")
			.filter((leaf: any) => leaf.view.file?.path === "Snapshot.html").length), { timeout: 8000 }).toBe(2);
	} finally {
		await run.close();
	}
});
