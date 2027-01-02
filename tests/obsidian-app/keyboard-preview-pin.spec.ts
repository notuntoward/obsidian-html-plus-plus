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
		// Obsidian runs a preserved command before the peek sees the chord, so unbind it before pinning.
		await page.evaluate(() => Reflect.get(window, "app").hotkeyManager.removeHotkeys("editor:open-search"));
		await page.keyboard.press("Control+Enter");
		expect(await leafCount()).toBe(leavesBefore);
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
		const hint = popover.locator(".commons-peek-hint");
		await expect(hint).toBeVisible();
		await expect(hint.locator("svg.svg-icon")).toHaveCount(2);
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

for (const steady of [false, true]) {
test(`markdown preview${steady ? " (Steady Links provider)" : ""}: Ctrl+Enter pins, Ctrl+N scrolls the note, the Emacs editor does not move, Ctrl+G dismisses`, async () => {
	const run = await launchObsidian(steady ? { emacsTextEditorRepo: EMACS_REPO, steadyLinksRepo: STEADY_LINKS_REPO } : { emacsTextEditorRepo: EMACS_REPO });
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
		// HTML++'s markdown previews get its header (path, pill, open button); Steady Links' own preview has none and shows the pill on the popover root.
		const hint = steady
			? popover.locator(":scope > .commons-peek-hint")
			: popover.locator(".hpp-preview-title .commons-peek-hint");
		if (!steady) {
			const header = popover.locator(".hpp-preview-title");
			await expect(header).toBeVisible();
			await expect(header).toContainText("Long Target.md");
		}
		await expect(hint).toBeVisible();
		await expect(hint.locator("svg.svg-icon")).toHaveCount(2);
		await expect(hint).toContainText("Esc");
		expect((await hint.boundingBox())!.width).toBeLessThan(160);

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
}

test("pop-out: Ctrl+Enter pins the html preview, arrows scroll the iframe, Ctrl+G dismisses", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		await run.page.evaluate(async () => {
			const app = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("References.md");
			if (!file) throw new Error("missing References.md");
			const leaf = app.workspace.getLeaf("window");
			await leaf.openFile(file, { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		let popout: import("@playwright/test").Page | undefined;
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
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 8, box.y + box.height / 2);
		// Park the mouse away from the link before keyboard work.
		await page.mouse.move(box.x + 8, box.y + 400);
		await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path === "References.md");
			const editor = leaf.view.editor;
			const index = editor.getValue().indexOf("This domain");
			editor.setCursor(editor.offsetToPos(index + 2));
			editor.focus();
		});

		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		const preview = popover.locator(".hpp-html-preview");
		await expect(preview).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(500);
		await expect(preview).toBeVisible();
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");

		const frame = popover.locator("iframe.hpp-html-preview-frame");
		const scrollTop = () => frame.evaluate((el: HTMLIFrameElement) => el.contentDocument!.scrollingElement!.scrollTop);
		const before = await scrollTop();
		await page.keyboard.press("ArrowDown");
		await expect.poll(scrollTop).toBeGreaterThan(before);
		const afterArrow = await scrollTop();
		await page.keyboard.press("PageDown");
		await expect.poll(scrollTop).toBeGreaterThan(afterArrow);

		const cursorBefore = await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path === "References.md");
			return leaf.view.editor.posToOffset(leaf.view.editor.getCursor());
		});
		await page.keyboard.press("Control+G");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null)).toBe(true);
		expect(await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path === "References.md");
			return leaf.view.editor.posToOffset(leaf.view.editor.getCursor());
		})).toBe(cursorBefore);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

for (const [label, note, linkText] of [
	["markdown", "KeyboardMd.md", "[[Long Target]]"],
	["html", "References.md", "This domain"],
] as const) {
	test(`holding Mod and pressing Enter never edits the note (${label} preview)`, async () => {
		const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
		try {
			await run.page.evaluate(async ({ note, linkText }) => {
				const app = Reflect.get(window, "app");
				const file = app.vault.getFileByPath(note);
				if (!file) throw new Error(`missing ${note}`);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(file, { state: { mode: "source" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
				const editor = leaf.view.editor;
				const index = editor.getValue().indexOf(linkText);
				editor.setCursor(editor.offsetToPos(index + 2));
				editor.focus();
			}, { note, linkText });
			const box = await run.page.locator(".workspace-leaf.mod-active").boundingBox();
			await run.page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
			const before = await run.page.evaluate(() => {
				const app = Reflect.get(window, "app");
				const editor = app.workspace.activeLeaf.view.editor;
				return { value: editor.getValue(), cursor: editor.posToOffset(editor.getCursor()) };
			});
			await run.page.keyboard.down("Control");
			const popover = run.page.locator(".popover.hover-popover");
			await expect(popover).toBeVisible({ timeout: 4000 });
			await run.page.keyboard.press("Enter");
			await run.page.waitForTimeout(400);
			expect(await popover.count()).toBe(1);
			const after = await run.page.evaluate(() => {
				const app = Reflect.get(window, "app");
				const editor = app.workspace.activeLeaf.view.editor;
				return { value: editor.getValue(), cursor: editor.posToOffset(editor.getCursor()) };
			});
			expect(after.value).toBe(before.value);
			expect(after.cursor).toBe(before.cursor);
			expect((await run.page.evaluate(() => Reflect.get(window, "app").workspace.activeLeaf.view.editor.getValue())).endsWith("\n\n")).toBe(false);
			if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
		} finally {
			await run.close();
		}
	});
}

test("a short note preview still pins and scroll keys are simply no-ops", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Short]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		await expect(popover).toHaveCount(1);
		await expect(popover.locator(".commons-peek-hint")).toBeVisible();
		await expect.poll(() => page.evaluate(() => {
			const pop = document.querySelector(".popover.hover-popover");
			return pop ? document.activeElement !== document.body && pop.contains(document.activeElement) : false;
		})).toBe(true);
		const cursorBefore = await cursorOffset(page);
		await page.keyboard.press("PageDown");
		await page.keyboard.press("ArrowDown");
		expect(await cursorOffset(page)).toBe(cursorBefore);
		await page.keyboard.press("Control+G");
		await expect(popover).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join(String.fromCharCode(10)));
	} finally {
		await run.close();
	}
});

test("switching tabs while pinned hides the preview", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		await expect(popover).toHaveCount(1);
		await page.evaluate(async () => {
			const app = Reflect.get(window, "app");
			const file = app.vault.getFileByPath("References.md");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file, { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect(popover).toHaveCount(0);
		await expect(page.locator(".commons-peek-hint")).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join(String.fromCharCode(10)));
	} finally {
		await run.close();
	}
});

test("a fast Mod+Enter opens one peek and never edits the note or opens a tab", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		const before = await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const editor = app.workspace.activeLeaf.view.editor;
			return {
				value: editor.getValue(),
				cursor: editor.posToOffset(editor.getCursor()),
				leafs: app.workspace.getLeavesOfType("markdown").length,
			};
		});
		await page.keyboard.down("Control");
		await page.waitForTimeout(50);
		await page.keyboard.press("Enter");
		const popover = page.locator(".popover.hover-popover");
		// The chord opens the peek immediately instead of waiting out the hold.
		await expect(popover).toHaveCount(1, { timeout: 1500 });
		// Well past the hold delay: still exactly one preview, still no tab, no edits.
		await page.waitForTimeout(700);
		await expect(popover).toHaveCount(1);
		const after = await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			const editor = app.workspace.activeLeaf.view.editor;
			return {
				value: editor.getValue(),
				cursor: editor.posToOffset(editor.getCursor()),
				leafs: app.workspace.getLeavesOfType("markdown").length,
			};
		});
		expect(after).toEqual(before);
		await page.keyboard.up("Control");
		await expect(popover).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join(String.fromCharCode(10)));
	} finally {
		await run.close();
	}
});

test("plain Enter replaces the source tab with the destination", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		await expect(popover).toHaveCount(1);
		await page.keyboard.press("Enter");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "app").workspace.activeLeaf?.view?.file?.path)).toBe("Long Target.md");
		const state = await page.evaluate(() => {
			const app = Reflect.get(window, "app");
			return {
				paths: app.workspace.getLeavesOfType("markdown").map((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path),
			};
		});
		// Same tab replaced: the source note is gone from the tab set.
		expect(state.paths).not.toContain("KeyboardMd.md");
		expect(state.paths).toContain("Long Target.md");
		// The destination editor takes focus shortly after its file is reported.
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("DIV");
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join(String.fromCharCode(10)));
	} finally {
		await run.close();
	}
});

test("Mod+Enter opens the destination in a new tab", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.waitForTimeout(300);
		await expect(popover).toHaveCount(1);
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "app").workspace.activeLeaf?.view?.file?.path)).toBe("Long Target.md");
		const paths = await page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("markdown").map((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path));
		expect(paths).toContain("KeyboardMd.md");
		expect(paths).toContain("Long Target.md");
	} finally {
		await run.close();
	}
});

test("repeat Enter never opens the target", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "References.md", "This domain", 2);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		const dispatched = await page.evaluate(() => {
			const frame = document.querySelector(".popover.hover-popover iframe") as HTMLIFrameElement | null;
			const doc = frame?.contentDocument;
			if (!doc) return false;
			const event = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", repeat: true, bubbles: true, cancelable: true });
			doc.body.dispatchEvent(event);
			return event.defaultPrevented;
		});
		expect(dispatched).toBe(true);
		await page.waitForTimeout(400);
		await expect(popover).toHaveCount(1);
		const leafs = await page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("markdown").map((l: { view?: { file?: { path?: string } } }) => l.view?.file?.path));
		expect(leafs).toEqual(["References.md"]);
		await page.keyboard.press("Escape");
		await expect(popover).toHaveCount(0);
	} finally {
		await run.close();
	}
});

test("the header open button works while pinned (iframe and markdown)", async () => {
	for (const [note, linkText] of [["References.md", "This domain"], ["KeyboardMd.md", "[[Long Target]]"]] as const) {
		const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
		try {
			const page = run.page;
			await openNoteAtText(page, note, linkText, 2);
			const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
			await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
			await page.keyboard.down("Control");
			const popover = page.locator(".popover.hover-popover");
			await expect(popover).toBeVisible({ timeout: 4000 });
			await page.keyboard.press("Enter");
			await page.keyboard.up("Control");
			await page.waitForTimeout(300);
			await popover.locator(".hpp-preview-open").click();
			await expect(popover).toHaveCount(0);
			const active = await page.evaluate(() => Reflect.get(window, "app").workspace.activeLeaf?.view?.file?.path);
			expect(active).not.toBe(note);
			expect(active?.length).toBeGreaterThan(0);
		} finally {
			await run.close();
		}
	}
});

test("Escape from the popover chrome dismisses the pinned preview", async () => {
	const run = await launchObsidian({ emacsTextEditorRepo: EMACS_REPO });
	try {
		const page = run.page;
		await openNoteAtText(page, "KeyboardMd.md", "[[Long Target]]", 4);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await page.waitForTimeout(300);
		await popover.locator(".hpp-preview-open").focus();
		await expect(popover).toHaveCount(1);
		await page.keyboard.press("Escape");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("markdown").length)).toBe(1);
	} finally {
		await run.close();
	}
});


test("Enter reuses an open HTML preview target and preserves its source note", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async () => {
			const app = Reflect.get(window, "app");
			const snapshot = app.workspace.getLeaf("tab");
			await snapshot.openFile(app.vault.getFileByPath("Snapshot.html"));
			Reflect.set(window, "existingSnapshotLeaf", snapshot);
		});
		await openNoteAtText(page, "References.md", "This domain", 2);
		const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
		if (!box) throw new Error("Source note is not visible");
		await page.mouse.move(box.x + 8, box.y + box.height - 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover.locator(".hpp-html-preview")).toBeVisible({ timeout: 8000 });
		await page.keyboard.press("Enter");
		await page.keyboard.up("Control");
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
		await page.keyboard.press("Enter");
		await expect.poll(() => page.evaluate(() => {
			const app = Reflect.get(window, "app");
			return {
				reused: app.workspace.activeLeaf === Reflect.get(window, "existingSnapshotLeaf"),
				notes: app.workspace.getLeavesOfType("markdown").filter((leaf: any) => leaf.view.file?.path === "References.md").length,
			};
		}), { timeout: 8000 }).toEqual({ reused: true, notes: 1 });
		expect(run.errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
