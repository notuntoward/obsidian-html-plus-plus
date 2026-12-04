import { expect, test, type Page } from "@playwright/test";
import * as path from "node:path";
import { launchObsidian, type ObsidianRun } from "./harness";

let run: ObsidianRun;
test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
	run = await launchObsidian({
		incrementalSearchRepo: path.resolve(__dirname, "..", "..", "..", "obsidian-incremental-search"),
	});
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.plugins.enablePluginAndSave("incremental-search");
		const source = `<html><body style="margin:16px;background:white;color:#222">
			${Array.from({ length: 60 }, (_, i) => `<p style="height:80px">progress number ${i}</p>`).join("\n")}
			</body></html>`;
		const file = await app.vault.create("Incremental.html", source);
		await app.workspace.getLeaf(true).openFile(file);
	});
	await expect(run.page.locator('iframe[data-commons-searchable="html"]')).toBeVisible();
});
test.afterAll(async () => { await run?.close(); });

async function openSearch(page: Page, mode: "compact" | "obsidian"): Promise<void> {
	await page.evaluate(async (mode) => {
		const plugin = (window as any).app.plugins.plugins["incremental-search"];
		plugin.settings.searchInterface = mode;
		await plugin.saveSettings();
		(window as any).app.commands.executeCommandById("incremental-search:forward");
	}, mode);
	await expect(page.locator(".incsearch-input")).toBeFocused();
}

for (const mode of ["compact", "obsidian"] as const) {
	test(`${mode} search keeps HTML visible, preserves its match while typing, and clears on cancel`, async ({}, testInfo) => {
		const page = run.page;
		await page.locator('iframe[data-commons-searchable="html"]').evaluate((frame: HTMLIFrameElement) => {
			frame.contentWindow!.getSelection()?.removeAllRanges();
			frame.contentWindow!.scrollTo(0, 1000);
		});
		const initial = await page.locator("iframe.hpp-frame").evaluate((frame: HTMLIFrameElement) => frame.contentWindow!.scrollY);
		await openSearch(page, mode);
		const frame = page.locator("iframe.hpp-frame");
		const box = await frame.boundingBox();
		expect(box!.width).toBeGreaterThan(300);
		expect(box!.height).toBeGreaterThan(200);
		if (mode === "obsidian") {
			const bar = await page.locator(".incsearch-widget").boundingBox();
			expect(box!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
			const toolbar = await page.locator(".hpp-top-toolbar").boundingBox();
			expect(toolbar!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
		} else await expect(page.locator(".hpp-top-toolbar")).toBeVisible();
		const anchors: number[] = [];
		const scroll: number[] = [];
		for (const text of ["p", "pr", "prog", "progress"]) {
			await page.locator(".incsearch-input").fill(text);
			const state = await page.evaluate(() => {
				const c = (window as any).app.plugins.plugins["incremental-search"].htmlController;
				return { from: c.state.matches[c.state.activeIndex].from, y: c.adapter.document.defaultView.scrollY };
			});
			anchors.push(state.from);
			scroll.push(state.y);
		}
		expect(new Set(anchors).size).toBe(1);
		expect(new Set(scroll).size).toBe(1);
		await page.screenshot({ path: testInfo.outputPath(`${mode}-html-search.png`) });
		const view = page.locator(".hpp-view");
		await view.evaluate((element: HTMLElement) => { element.style.maxWidth = "280px"; });
		try {
			const narrow = await view.boundingBox();
			const input = await page.locator(".incsearch-input").boundingBox();
			expect(input!.width).toBeGreaterThan(60);
			expect(input!.x).toBeGreaterThanOrEqual(narrow!.x);
			expect(input!.x + input!.width).toBeLessThanOrEqual(narrow!.x + narrow!.width);
			const narrowFrame = await frame.boundingBox();
			expect(narrowFrame!.width).toBeGreaterThan(150);
			expect(narrowFrame!.height).toBeGreaterThan(200);
			expect(narrowFrame!.x).toBeGreaterThanOrEqual(narrow!.x);
			expect(narrowFrame!.x + narrowFrame!.width).toBeLessThanOrEqual(narrow!.x + narrow!.width);
			expect(narrowFrame!.y + narrowFrame!.height).toBeLessThanOrEqual(narrow!.y + narrow!.height);
			if (mode === "obsidian") {
				const bar = await page.locator(".incsearch-widget").boundingBox();
				const toolbar = await page.locator(".hpp-top-toolbar").boundingBox();
				expect(toolbar!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height);
			}
			await view.screenshot({ path: testInfo.outputPath(`${mode}-html-search-narrow.png`) });
		} finally {
			await view.evaluate((element: HTMLElement) => { element.style.removeProperty("max-width"); });
		}
		const markers = page.frameLocator("iframe.hpp-frame").locator("[data-incsearch-html-overlay]");
		await expect(markers.locator(".current")).toHaveCount(1);
		await page.locator(".incsearch-input").press("Control+Enter");
		expect(await markers.locator(".secondary").count()).toBeGreaterThan(1);
		await page.locator(".incsearch-input").press("Control+g");
		await expect(page.locator(".incsearch-widget")).toHaveCount(0);
		await expect(markers).toHaveCount(0);
		await expect(frame).toHaveCount(1);
		expect(await frame.evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBe(initial);
	});
}

test("accepting an HTML match leaves a caret and does not open the highlight toolbar", async () => {
	const page = run.page;
	await openSearch(page, "compact");
	await page.locator(".incsearch-input").pressSequentially("progress");
	await page.locator(".incsearch-input").press("Enter");
	await expect(page.locator(".incsearch-widget")).toHaveCount(0);
	const selection = await page.locator("iframe.hpp-frame").evaluate((frame: HTMLIFrameElement) => {
		const current = frame.contentWindow!.getSelection()!;
		return { collapsed: current.isCollapsed, rangeCount: current.rangeCount };
	});
	expect(selection).toEqual({ collapsed: true, rangeCount: 1 });
	await page.waitForTimeout(400);
	await expect(page.locator(".hpp-selection-toolbar").first()).toBeHidden();
});

test("live interface and highlight settings preserve the HTML session and document geometry", async () => {
	const page = run.page;
	await openSearch(page, "compact");
	await page.locator(".incsearch-input").fill("progress");
	const before = await page.evaluate(() => {
		const c = (window as any).app.plugins.plugins["incremental-search"].htmlController;
		return c.state.activeIndex;
	});
	await page.evaluate(async () => {
		const p = (window as any).app.plugins.plugins["incremental-search"];
		p.settings.searchInterface = "obsidian";
		p.settings.allMatchesDisplayMode = "always";
		p.settings.secondaryHighlightStyle = "underline";
		await p.saveSettings();
	});
	await expect(page.locator(".incsearch-widget-obsidian .incsearch-input")).toHaveValue("progress");
	const state = await page.evaluate(() => {
		const c = (window as any).app.plugins.plugins["incremental-search"].htmlController;
		const frame = c.adapter.iframe.getBoundingClientRect();
		const bar = document.querySelector(".incsearch-widget")!.getBoundingClientRect();
		return { index: c.state.activeIndex, width: frame.width, height: frame.height,
			top: frame.top, barBottom: bar.bottom };
	});
	expect(state.index).toBe(before);
	expect(state.width).toBeGreaterThan(300);
	expect(state.height).toBeGreaterThan(200);
	expect(state.top).toBeGreaterThanOrEqual(state.barBottom);
	expect(await page.frameLocator("iframe.hpp-frame").locator("[data-incsearch-html-overlay] .underline").count()).toBeGreaterThan(1);
	await page.locator(".incsearch-input").press("Control+g");
});

test("search and cancel use the pop-out's frame without affecting the main window", async () => {
	const page = run.page;
	await page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.openPopoutLeaf().openFile(app.vault.getAbstractFileByPath("Incremental.html"));
	});
	let popout: Page | undefined;
	await expect.poll(async () => {
		for (const candidate of page.context().pages()) {
			if (candidate !== page && await candidate.locator('iframe[data-commons-searchable="html"]').count()) {
				popout = candidate;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await popout!.bringToFront();
	await popout!.locator(".view-header-title-container").click();
	await popout!.frameLocator("iframe.hpp-frame").getByText("progress number 0", { exact: true }).click();
	await openSearch(popout!, "obsidian");
	await popout!.locator(".incsearch-input").fill("progress");
	await expect(popout!.frameLocator("iframe.hpp-frame").locator("[data-incsearch-html-overlay] .current")).toHaveCount(1);
	await expect(page.locator(".incsearch-widget")).toHaveCount(0);
	await popout!.locator(".incsearch-input").press("Control+g");
	await expect(popout!.locator(".incsearch-widget")).toHaveCount(0);
	expect(run.errors).toEqual([]);
});
