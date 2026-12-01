// EXPERIMENTAL real-Obsidian checks; run with `npm run test:obsidian`.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type ObsidianRun } from "./harness";

const REPO = path.resolve(__dirname, "..", "..");
const COMMANDS = [
	"recover-note-drafts", "find-in-html", "insert-annotation-link", "toggle-annotation-sidebar", "edit-html-annotations",
	"undo-annotation-write", "save-page", "cancel-save-page", "reveal-last-capture",
	"highlight-selection-yellow", "highlight-selection-pink", "highlight-selection-blue", "highlight-selection-green",
	"highlight-selection-default", "copy-selection-link", "next-annotation", "previous-annotation",
];

let run: ObsidianRun;

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
	run = await launchObsidian();
	console.log(`[obsidian-app] plugin files linked by ${run.linkMode}`);
});
test.afterAll(async () => {
	await run?.close();
});

test("loads this checkout's build and registers its commands", async () => {
	const state = await run.page.evaluate((id) => {
		const app = (window as any).app;
		const manifest = app.plugins.manifests[id];
		const file = app.vault.adapter.getFullPath(`${manifest.dir}/main.js`);
		const bytes = (window as any).require("fs").readFileSync(file);
		return {
			sha: (window as any).require("crypto").createHash("sha256").update(bytes).digest("hex"),
			html: app.viewRegistry.typeByExtension.html,
			commands: Object.keys(app.commands.commands).filter((c: string) => c.startsWith(`${id}:`)),
		};
	}, PLUGIN_ID);
	expect(state.sha).toBe(createHash("sha256").update(readFileSync(path.join(REPO, "main.js"))).digest("hex"));
	expect(state.html).toBe(PLUGIN_ID);
	expect(state.commands.sort()).toEqual(COMMANDS.map((c) => `${PLUGIN_ID}:${c}`).sort());
});

test("opens a stock SingleFile snapshot in the HTML++ view", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(true).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
	});
	const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	await expect(view).toBeVisible();
	await expect(view.frameLocator("iframe").locator(".single-file-highlight").first()).toBeVisible();
});

test("renders an annotation embed in reading mode", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(true).setViewState({ type: "markdown", state: { file: "Embed.md", mode: "preview" }, active: true });
	});
	const embed = run.page.locator(".workspace-leaf.mod-active .markdown-reading-view .hpp-annotation-embed");
	await expect(embed).toBeVisible();
	await expect(embed.locator(".hpp-annotation-embed-error")).toHaveCount(0);
});

test("inserts an annotation link from the shared picker in a Markdown editor", async () => {
	await openSnapshot();
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).setViewState({
			type: "markdown",
			state: { file: "Suggestions.md", mode: "source" },
			active: true,
		});
	});

	const editor = run.page.locator(".workspace-leaf.mod-active .cm-content");
	await expect(editor).toBeVisible();
	await run.page.evaluate(() => {
		const editor = (window as any).app.workspace.activeLeaf.view.editor;
		editor.setValue("[[Snapshot.html#]]");
		editor.setCursor({ line: 0, ch: "[[Snapshot.html#".length });
	});
	await run.page.evaluate((id) => {
		const command = (window as any).app.commands.commands[`${id}:insert-annotation-link`];
		if (!command) throw new Error("The annotation-link command is not registered.");
		command.callback();
	}, PLUGIN_ID);

	let pickerPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByPlaceholder("Search cached annotations").count()) {
				pickerPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const pickerSearch = pickerPage.getByPlaceholder("Search cached annotations");
	await expect(pickerSearch).toBeVisible();
	const suggestion = pickerPage.getByText("This domain", { exact: true });
	await expect(suggestion).toBeVisible();
	await suggestion.click();

	const value = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.editor.getValue());
	expect(value).toBe("[[Snapshot.html#hl=1]]");
});

test("navigates a saved annotation through its registered command", async () => {
	await openSnapshot();
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe");
	await run.page.evaluate((id) => {
		const command = (window as any).app.commands.commands[`${id}:next-annotation`];
		if (!command?.checkCallback?.(false)) throw new Error("The annotation navigation command is unavailable.");
	}, PLUGIN_ID);
	await expect.poll(() => frame.locator("body").evaluate((body) => {
		const css = body.ownerDocument.defaultView?.CSS as (typeof CSS & { highlights?: { has(name: string): boolean } }) | undefined;
		return css?.highlights?.has("hpp-flash-yellow") ?? false;
	})).toBe(true);
});

test("dispatches an assigned annotation hotkey from the view header", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:next-annotation`, [{ modifiers: ["Ctrl", "Alt"], key: "9" }]);
	}, PLUGIN_ID);
	await run.page.bringToFront();
	await run.page.locator("[data-hpp-test-snapshot] .view-header-title-container").click();
	await run.page.keyboard.press("Control+Alt+9");
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe");
	await expect.poll(() => frame.locator("body").evaluate((body) => {
		const css = body.ownerDocument.defaultView?.CSS as (typeof CSS & { highlights?: { has(name: string): boolean } }) | undefined;
		return css?.highlights?.has("hpp-flash-yellow") ?? false;
	})).toBe(true);
});

test("dispatches an assigned annotation hotkey while the snapshot iframe has focus", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:next-annotation`, [{ modifiers: ["Ctrl", "Alt"], key: "7" }]);
	}, PLUGIN_ID);
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe");
	await frame.locator("body").click();
	await run.page.keyboard.press("Control+Alt+7");
	await expect.poll(() => frame.locator("body").evaluate((body) => {
		const css = body.ownerDocument.defaultView?.CSS as (typeof CSS & { highlights?: { has(name: string): boolean } }) | undefined;
		return css?.highlights?.has("hpp-flash-yellow") ?? false;
	})).toBe(true);
});

test("keeps a snapshot selection available to a copy hotkey from the view header", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:copy-selection-link`, [{ modifiers: ["Ctrl", "Alt"], key: "8" }]);
		const view = app.workspace.activeLeaf.view;
		view.createSelectionLink = async (color: string) => {
			(window as any).copiedSelection = { color, quote: view.selectedQuote?.exact };
		};
		const doc = view.frame.contentDocument as Document;
		const text = doc.querySelector('[data-singlefile-highlight-id="1"]')?.firstChild;
		if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error("The snapshot text is unavailable.");
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		const selection = doc.defaultView?.getSelection();
		if (!selection) throw new Error("The snapshot selection is unavailable.");
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	}, PLUGIN_ID);
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.selectedQuote?.exact)).toBe("This domain");
	await run.page.bringToFront();
	await run.page.locator("[data-hpp-test-snapshot] .view-header-title-container").click();
	await run.page.keyboard.press("Control+Alt+8");
	await expect.poll(() => run.page.evaluate(() => (window as any).copiedSelection)).toEqual({
		color: "yellow",
		quote: "This domain",
	});
	await run.page.evaluate(() => {
		delete (window as any).app.workspace.activeLeaf.view.createSelectionLink;
		delete (window as any).copiedSelection;
	});
});

test("dispatches an assigned copy hotkey while the snapshot iframe has focus", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:copy-selection-link`, [{ modifiers: ["Ctrl", "Alt"], key: "6" }]);
		const view = app.workspace.activeLeaf.view;
		const doc = view.frame.contentDocument as Document;
		const text = doc.querySelector('[data-singlefile-highlight-id="1"]')?.firstChild;
		if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error("The snapshot text is unavailable.");
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		const selection = doc.defaultView?.getSelection();
		if (!selection) throw new Error("The snapshot selection is unavailable.");
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	}, PLUGIN_ID);
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe");
	await frame.locator("body").click();
	await run.page.keyboard.press("Control+Alt+6");
	await expect.poll(() => run.page.evaluate(async () => {
		try {
			return await navigator.clipboard.readText();
		} catch {
			return "";
		}
	})).toContain("This domain");
});

test("filters and jumps to annotations, then opens a backlink on double-click", async () => {
	await openSnapshot();
	await run.page.waitForFunction(() =>
		(window as any).app.metadataCache.resolvedLinks?.["References.md"]?.["Snapshot.html"] === 1);
	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		if (view.contentEl.querySelector(".hpp-annotation-sidebar")?.style.display === "none") {
			view.toggleAnnotationSidebar();
		}
	});

	const sidebar = run.page.locator("[data-hpp-test-snapshot] .hpp-annotation-sidebar");
	const annotation = sidebar.getByRole("button", { name: /This domain.*Highlight 1/ });
	await expect(annotation).toBeVisible();
	await sidebar.getByRole("searchbox").fill("References.md");
	const backlink = sidebar.locator(".hpp-annotation-row");
	await expect(backlink).toHaveCount(1);
	await expect(backlink).toContainText("References.md");
	await sidebar.getByRole("searchbox").clear();
	await annotation.click();

	const snapshotFrame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe");
	await expect.poll(() => snapshotFrame.locator("body").evaluate((body) => {
		const css = body.ownerDocument.defaultView?.CSS as (typeof CSS & { highlights?: { has(name: string): boolean } }) | undefined;
		return css?.highlights?.has("hpp-flash-blue") ?? false;
	})).toBe(true);

	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		view.toggleAnnotationSidebar();
	});
	const handled = await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		const doc = view.file?.path === "Snapshot.html" ? view.frame?.contentDocument as Document | null : null;
		const target = doc?.querySelector<HTMLElement>('[data-singlefile-highlight-id="1"]');
		const win = doc?.defaultView;
		if (!doc || !target || !win) throw new Error("The highlighted backlink target is unavailable.");
		const range = doc.createRange();
		range.selectNodeContents(target);
		const rect = range.getBoundingClientRect();
		return !target.dispatchEvent(new win.MouseEvent("dblclick", {
			bubbles: true,
			cancelable: true,
			clientX: rect.left + rect.width / 2,
			clientY: rect.top + rect.height / 2,
		}));
	});
	expect(handled).toBe(true);
	const sourceChoice = run.page.getByText("References.md (line 3)", { exact: true });
	await expect(sourceChoice).toBeVisible();
	await sourceChoice.click();
	await run.page.waitForFunction(() => (window as any).app.workspace.activeLeaf.view?.file?.path === "References.md");
	const selected = await run.page.evaluate(() => {
		return (window as any).app.workspace.activeLeaf.view.editor.getSelection();
	});
	expect(selected).toBe("[[Snapshot.html#hl=1|This domain]]");
});

test("drags an annotation link into another Markdown editor", async () => {
	await openSnapshot();
	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		if (view.contentEl.querySelector(".hpp-annotation-sidebar")?.style.display === "none") {
			view.toggleAnnotationSidebar();
		}
	});
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("split");
		await leaf.setViewState({
			type: "markdown",
			state: { file: "Insert.md", mode: "source" },
			active: true,
		});
	});

	const source = run.page.locator("[data-hpp-test-snapshot] .hpp-sidebar-open .hpp-annotation-sidebar .hpp-annotation-jump").first();
	const target = run.page.locator(".cm-content");
	await expect(source).toBeVisible();
	await expect(source).toHaveAttribute("draggable", "true");
	await expect(target).toBeVisible();
	await source.dragTo(target);

	const value = await run.page.evaluate(() => {
		const leaf = (window as any).app.workspace.getLeavesOfType("markdown")
			.find((candidate: any) => candidate.view.file?.path === "Insert.md");
		if (!leaf) throw new Error("The Insert.md editor is not open.");
		return leaf.view.editor.getValue();
	});
	expect(value).toContain('> "This domain"');
	expect(value).toContain("[[Snapshot.html#hl=1]]");
});

test("logs no errors", () => {
	expect(run.errors).toEqual([]);
});

async function openSnapshot(): Promise<void> {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
		document.querySelectorAll("[data-hpp-test-snapshot]").forEach((element) => element.removeAttribute("data-hpp-test-snapshot"));
		const view = app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html" || view.getViewType() !== "html-plus-plus") {
			throw new Error("The HTML++ snapshot view did not become active.");
		}
		const leaf = view.contentEl.closest(".workspace-leaf");
		if (!leaf) throw new Error("The active workspace leaf is unavailable.");
		leaf.setAttribute("data-hpp-test-snapshot", "");
	});
	await expect(run.page.locator("[data-hpp-test-snapshot] .hpp-view")).toBeVisible();
	await expect(run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe").locator('[data-singlefile-highlight-id="1"]')).toBeVisible();
}
