import { expect, test, type Page } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian, PLUGIN_ID } from "./harness";

test("Ctrl-hovering an HTML backlink keeps its fill and opens the marked Markdown reference", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.evaluate(async () => {
			const app: App = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("Snapshot.html");
			const embed = app.vault.getFileByPath("Embed.md");
			const reference = app.vault.getFileByPath("References.md");
			if (!file || !embed || !reference) throw new Error("Disposable backlink fixtures are missing.");
			await app.vault.modify(embed, "# No competing backlink\n");
			const context = "A paragraph of surrounding note content.\n\n".repeat(30);
			await app.vault.modify(reference, `${context}[[Snapshot.html#hl=1|This domain]]\n\n${context}`);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const frame = page.frameLocator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)");
		const highlight = frame.locator('[data-singlefile-highlight-id="1"]').first();
		await expect(highlight).toBeVisible();
		await expect(frame.locator(".commons-linked-mark").first()).toBeAttached();
		const box = await highlight.boundingBox();
		if (!box) throw new Error("The linked text has no bounds.");
		await page.mouse.click(box.x - 5, box.y + box.height / 2);
		const fill = await highlight.evaluate((element) => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor);
		expect(fill).not.toBe("rgba(0, 0, 0, 0)");
		await page.keyboard.down("Control");
		try {
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			const preview = page.locator(".hover-popover .hpp-backlink-preview");
			await expect(preview.getByRole("button", { name: "Open link" })).toBeVisible({ timeout: 8000 });
			await expect(preview.locator(".commons-preview-path")).toContainText("References.md");
			await expect(preview.locator("a.hpp-reference-marker")).toHaveText("This domain");
			await expect(preview.locator(".commons-target-outline")).toBeVisible();
			await expect.poll(() => preview.locator("a.hpp-reference-marker").evaluate((link) => {
				const viewport = link.closest(".markdown-embed-content");
				if (!viewport) return Infinity;
				const target = link.getBoundingClientRect();
				const bounds = viewport.getBoundingClientRect();
				return Math.abs((target.top + target.bottom - bounds.top - bounds.bottom) / 2);
			})).toBeLessThan(15);
			await expect(highlight).toHaveCSS("background-color", fill);
			await expect(frame.locator("html")).not.toHaveClass(/hpp-annotations-hidden/);
			await page.keyboard.press("Escape");
			await expect(preview, "Escape dismisses the Markdown backlink preview").toBeHidden();
		} finally {
			await page.keyboard.up("Control");
		}
	} finally {
		await run.close();
	}
});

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
		await page.evaluate(async (id) => {
			const app = Reflect.get(window, "app");
			app.plugins.plugins[id].settings.openHighlightsInLeftGroup = false;
			const snapshot = app.workspace.getLeaf("tab");
			await snapshot.openFile(app.vault.getFileByPath("Snapshot.html"));
			Reflect.set(window, "ordinaryHtmlLeaf", snapshot);
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("References.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		}, PLUGIN_ID);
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
