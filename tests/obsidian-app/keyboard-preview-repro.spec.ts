import { expect, test } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian } from "./harness";

// Keyboard-only Ctrl-hold preview: caret inside the annotation link, mouse parked away.
test("ctrl-hold opens the html++ preview without a mouse hover", async () => {
	const run = await launchObsidian();
	try {
		await run.page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("References.md");
			if (!file) throw new Error("The disposable references note is missing.");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file, { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await run.page.evaluate(() => {
			const app: App = Reflect.get(window, "app");
			const leaf = app.workspace.getLeavesOfType("markdown")[0];
			const view = leaf.view as unknown as { editor: { getValue(): string; offsetToPos(n: number): { line: number; ch: number }; setCursor(p: { line: number; ch: number }): void } };
			const editor = view.editor;
			const text = editor.getValue();
			const index = text.indexOf("This domain");
			editor.setCursor(editor.offsetToPos(index + 2));
		});
		// Park the mouse somewhere away from the link, like a keyboard user.
		const box = await run.page.locator(".workspace-leaf.mod-active").boundingBox();
		await run.page.mouse.move(box!.x + 8, box!.y + box!.height - 8);

		await run.page.keyboard.down("Control");
		const preview = run.page.locator(".popover.hover-popover .hpp-html-preview");
		await expect(preview).toBeVisible({ timeout: 4000 });
		// The preview must survive while Ctrl is held and the mouse is still.
		await run.page.waitForTimeout(1500);
		await expect(preview).toBeVisible();

		await run.page.keyboard.up("Control");
		await expect(run.page.locator(".popover.hover-popover")).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});
