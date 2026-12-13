import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";

const EMACS_REPO = "C:/Users/scott/repos/obsidian-emacs-text-editor";
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";

async function openNoteAtText(page: Page, path: string, text: string, offsetInText: number): Promise<void> {
	await page.evaluate(async ({ path, text, offsetInText }) => {
		const app = Reflect.get(window, "app");
		const file = app.vault.getFileByPath(path);
		if (!file) throw new Error(`missing ${path}`);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file, { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const index = editor.getValue().indexOf(text);
		editor.setCursor(editor.offsetToPos(index + offsetInText));
		editor.focus();
	}, { path, text, offsetInText });
}

async function cursorOffset(page: Page): Promise<number> {
	return page.evaluate(() => {
		const app = Reflect.get(window, "app");
		const editor = app.workspace.activeLeaf.view.editor;
		return editor.posToOffset(editor.getCursor());
	});
}

test("html preview: Ctrl+Enter pins, Ctrl+N/P scroll inside the snapshot, Ctrl+G dismisses", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO, steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "References.md", "This domain", 2);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		const leafCount = () => page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("markdown").length);
		const leavesBefore = await leafCount();

		const modEnterBaked = () => page.evaluate(() => {
			const manager = Reflect.get(Reflect.get(window, "app"), "hotkeyManager");
			const ids: string[] = manager?.bakedIds ?? [];
			const hotkeys: Array<{ modifiers?: string[]; key?: string }> = manager?.bakedHotkeys ?? [];
			return ids.some((id, index) => {
				const hotkey = hotkeys[index];
				return id === "editor:open-link-in-new-leaf" && hotkey?.key === "Enter";
			});
		});
		const unrelatedModEnterBaked = () => page.evaluate(() => {
			const manager = Reflect.get(Reflect.get(window, "app"), "hotkeyManager");
			const ids: string[] = manager?.bakedIds ?? [];
			const hotkeys: Array<{ modifiers?: string[]; key?: string }> = manager?.bakedHotkeys ?? [];
			const hasMod = (modifiers: unknown): boolean => {
				const list = Array.isArray(modifiers) ? modifiers : typeof modifiers === "string" ? modifiers.split(",") : [];
				return list.map(String).map((m) => m.trim()).some((m) => m === "Mod" || m === "Ctrl" || m === "Meta");
			};
			return ids.some((id, index) => {
				const hotkey = hotkeys[index];
				return id === "editor:open-search" && hotkey?.key === "Enter" && hasMod(hotkey?.modifiers);
			});
		});
		await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			app.hotkeyManager.setHotkeys("editor:open-search", [{ modifiers: ["Mod"], key: "Enter" }]);
			// Obsidian rebakes lazily; force a rebuild so the custom binding is visible in bakedIds.
			app.hotkeyManager.bake();
		});
		expect(await modEnterBaked()).toBe(true);
		await expect.poll(unrelatedModEnterBaked).toBe(true);

		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		const preview = popover.locator(".hpp-html-preview");
		await expect(preview).toBeVisible({ timeout: 4000 });
		await expect.poll(modEnterBaked).toBe(false);
		// The exact conflicting binding is suppressed; unrelated Mod+Enter commands are preserved.
		expect(await unrelatedModEnterBaked()).toBe(true);
		await page.keyboard.press("Control+Enter");
		expect(await leafCount()).toBe(leavesBefore);
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
		await page.keyboard.up("Control");
		await page.waitForTimeout(1500);
		await expect(preview).toBeVisible();

		const frame = popover.locator("iframe.hpp-html-preview-frame");
		const scrollTop = () => frame.evaluate((el: HTMLIFrameElement) => el.contentDocument!.scrollingElement!.scrollTop);
		const before = await scrollTop();
		await page.keyboard.press("Control+N");
		await page.keyboard.press("Control+N");
		await expect.poll(scrollTop).toBeGreaterThan(before);
		const afterDown = await scrollTop();
		await page.keyboard.press("Control+P");
		await expect.poll(scrollTop).toBeLessThan(afterDown);

		const cursorBefore = await cursorOffset(page);
		await page.keyboard.press("Control+G");
		await expect(popover).toHaveCount(0);
		await expect.poll(modEnterBaked).toBe(true);
		await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null)).toBe(true);
		expect(await cursorOffset(page)).toBe(cursorBefore);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("markdown preview: Ctrl+Enter pins, Ctrl+N scrolls the note, the Emacs editor does not move, Ctrl+G dismisses", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);

		const leafCount = () => page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("markdown").length);
		const leavesBefore = await leafCount();
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toHaveCount(1, { timeout: 4000 });
		await page.keyboard.press("Control+Enter");
		expect(await leafCount()).toBe(leavesBefore);
		await page.keyboard.up("Control");
		await page.waitForTimeout(1200);
		await expect(popover).toHaveCount(1);
		await expect.poll(() => page.evaluate(() => {
			const pop = document.querySelector(".popover.hover-popover");
			return pop ? document.activeElement !== document.body && pop.contains(document.activeElement) : false;
		})).toBe(true);

		const scrollTop = () => page.evaluate(() => {
			const pop = document.querySelector(".popover.hover-popover");
			const el = pop ? [pop, ...Array.from(pop.querySelectorAll<HTMLElement>("*"))]
				.find((e) => e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)) : undefined;
			return el ? el.scrollTop : -1;
		});
		const before = await scrollTop();
		expect(before).toBeGreaterThanOrEqual(0);
		const cursorBefore = await cursorOffset(page);
		await page.keyboard.press("Control+N");
		await page.keyboard.press("Control+N");
		await expect.poll(scrollTop).toBeGreaterThan(before);
		expect(await cursorOffset(page)).toBe(cursorBefore);

		await page.keyboard.press("Control+G");
		await expect(popover).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});
