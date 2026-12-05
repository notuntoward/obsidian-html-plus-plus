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
