import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";

const fixture = buildSync({
	stdin: {
		resolveDir: path.resolve("src/view"),
		contents: `
			import { mountAnnotationToolbar, createToolbarButton } from "./annotation-toolbar";
			import { mountPdfToolbar } from "./pdf-toolbar";
			import { DEFAULT_INK_PRESETS } from "./ink-presets";
			import { Menu } from "obsidian";
			window.toolbarMenuTitles = () => Menu.last.items.map(item => item.title);
			window.checkedPresetTitle = () => Menu.last.items.find(item => item.title.startsWith("Preset ") && item.checked)?.title;
			window.clickToolbarMenu = (title) => Menu.last.items.find(item => item.title === title)?.click();
			window.mountToolbar = (kind) => {
				const host = document.querySelector("#host");
				let highlightMode = false, highlightColor = "yellow";
				let inkState = { tool: "pen", color: "black", width: 1.25, activePresetIndex: 4, fingerDrawing: false, highlightColor: null };
				const savedPresets = DEFAULT_INK_PRESETS.map(preset => ({ ...preset }));
				let toolbar;
				const render = () => {
					if (kind === "pdf") {
						toolbar.setInkState(inkState);
						toolbar.setTool(highlightMode ? highlightColor : null);
					} else {
						Object.assign(state, { highlightMode, activeHighlightColor: highlightColor, inkState, inkTool: inkState.tool,
							inkColor: inkState.tool === "marker" ? undefined : inkState.color, inkWidth: inkState.width, fingerDrawing: inkState.fingerDrawing });
						toolbar.update(false);
					}
				};
				const choosePreset = (index, preset) => {
					if (preset.tool === "highlight") {
						highlightMode = true; highlightColor = preset.color; window.lastSelectedHighlight = preset.color;
						inkState = { tool: "select", color: "black", width: 1.25, activePresetIndex: index, fingerDrawing: false, highlightColor: preset.color };
					} else if (preset.tool === "marker") {
						highlightMode = false;
						inkState = { tool: "marker", color: preset.color, width: preset.width, activePresetIndex: index, fingerDrawing: false };
					} else {
						highlightMode = false;
						inkState = { tool: "pen", color: preset.color, width: preset.width, activePresetIndex: index, fingerDrawing: false, highlightColor: null };
					}
					render();
				};
				const choose = value => {
					if (value === "marker") inkState = { tool: "marker", color: "yellow", width: 12, activePresetIndex: null, fingerDrawing: false };
					else inkState = { tool: value, color: "black", width: 1.25, activePresetIndex: null, fingerDrawing: false, highlightColor: null };
					render();
				};
				const toggle = () => { inkState = { ...inkState, fingerDrawing: !inkState.fingerDrawing }; render(); };
				const noop = () => {};
				const actions = new Proxy({
					inkPresets: savedPresets,
					selectInkPreset: choosePreset,
					selectColor: value => { highlightMode = true; highlightColor = value; inkState = { tool: "select", color: "black", width: 1.25, activePresetIndex: null, fingerDrawing: false, highlightColor: value }; window.lastSelectedHighlight = value; render(); },
					updateInkPreset: (index, preset) => { savedPresets[index] = { ...preset }; window.lastSavedInkPreset = { index, ...preset }; },
					selectInkTool: choose, toggleFingerDrawing: toggle,
					colorLabel: name => name, annotationSidebarVisible: () => false,
					removeElement: () => { state.cleanupMode = null; render(); },
					keepContent: () => { state.cleanupMode = null; render(); },
				}, { get: (target, key) => target[key] ?? noop });
				const state = { highlightMode, activeHighlightColor: highlightColor, annotationsVisible: true,
					zoomPercent: 100, selectedHighlight: null, cleanupMode: null, infobarEditable: false };
				if (kind === "pdf") {
					host.innerHTML = '<div class="pdf-toolbar"><div class="pdf-toolbar-left"><button aria-label="Toggle sidebar"></button><button aria-label="Sidebar options"></button><input class="pdf-page-input" value="1"><span class="pdf-page-numbers">/ 10</span></div></div>';
					toolbar = mountPdfToolbar(host, actions);
					toolbar.setHistoryState(true, true);
				} else {
					toolbar = mountAnnotationToolbar(host, state, actions, { inkPresets: savedPresets }, (menu, position) => menu.showAtPosition(position));
					const note = toolbar.element.querySelector('[data-action="note"]');
					const area = createToolbarButton(note.parentElement, { label: "Select rectangular area", icon: "crop",
						className: "hpp-tool-cell hpp-area-tool", dataAction: "area", action: noop });
					note.after(area);
					window.setToolbarCleanup = () => { state.cleanupMode = "remove"; toolbar.update(false); };
				}
				render();
			};
		`,
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

test.use({ hasTouch: true });

for (const kind of ["html", "pdf"] as const) {
	for (const width of [320, 768]) {
		for (const theme of ["light", "dark"]) {
			test(`${kind} touch toolbar fits one usable row at ${width}px ${theme}`, async ({ page }) => {
				await page.setViewportSize({ width, height: 1000 });
				const pointerMedia = await page.context().newCDPSession(page);
				await pointerMedia.send("Emulation.setEmulatedMedia", { features: [
					{ name: "pointer", value: "coarse" },
					{ name: "any-pointer", value: "coarse" },
				] });
				await page.setContent(`<style>body{margin:0;--background-primary:${theme === "dark" ? "#222" : "#fff"};--text-normal:${theme === "dark" ? "#eee" : "#111"};--text-muted:#777;--background-modifier-border:#888;--interactive-accent:#7158a0}</style><div id="host"></div>`);
				await page.evaluate((name) => {
					document.body.className = `theme-${name}`;
					Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: { text?: string; cls?: string; attr?: Record<string, string> } = {}) {
						const element = this.ownerDocument.createElement(tag);
						if (options.cls) element.className = options.cls;
						if (options.text) element.textContent = options.text;
						for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
						this.append(element);
						return element;
					});
					Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: object = {}) { return this.createEl("div", options); });
					Reflect.set(HTMLElement.prototype, "createSpan", function (this: HTMLElement, options: object = {}) { return this.createEl("span", options); });
				}, theme);
				await page.addStyleTag({ path: path.resolve("styles.css") });
				await page.addScriptTag({ content: fixture });
				await page.evaluate((value) => (window as unknown as { mountToolbar(kind: string): void }).mountToolbar(value), kind);
				const toolbar = page.locator(".hpp-top-toolbar");
				const selectors = [
					kind === "html" ? '[data-action="pointer"]' : '[data-action="pdf-pointer"]',
					kind === "html" ? '[data-action="area"]' : '[data-action="pdf-rectangle"]',
					".hpp-highlight-slot", ".hpp-ink-preset[data-ink-active=true]",
					kind === "html" ? '[data-action="undo"]' : '[data-action="pdf-undo"]',
					kind === "html" ? '[data-action="redo"]' : '[data-action="pdf-redo"]',
					".hpp-toolbar-overflow",
				];
				const boxes = await toolbar.evaluate((root, queries) => queries.flatMap((query) =>
					Array.from(root.querySelectorAll<HTMLElement>(query)).filter((element) => element.getClientRects().length > 0).map((element) => {
						const r = element.getBoundingClientRect();
						return { query, x: r.x, y: r.y, width: r.width, height: r.height, right: r.right };
					})), selectors);
				expect(boxes.length, "essential controls must be visible").toBeGreaterThanOrEqual(3);
				for (const box of boxes) {
					expect(box.width, `${box.query} touch width`).toBeGreaterThanOrEqual(44);
					expect(box.height, `${box.query} touch height`).toBeGreaterThanOrEqual(44);
					expect(box.x, `${box.query} left edge`).toBeGreaterThanOrEqual(0);
					expect(box.right, `${box.query} right edge`).toBeLessThanOrEqual(width);
				}
				expect(new Set(boxes.map((box) => box.y)).size, "the grouped toolbar stays on one row").toBe(1);
				const visiblePresets = toolbar.locator(".hpp-ink-preset:visible");
				await expect(visiblePresets).not.toHaveCount(0);
				expect(await toolbar.locator("[data-ink-preset]").count()).toBe(7);
				expect(await toolbar.locator("[data-ink-preset]").evaluateAll((buttons) => buttons.map((button) => button.dataset.inkPresetTool)))
					.toEqual(["highlight", "highlight", "highlight", "highlight", "pen", "pen", "marker"]);
				expect(await toolbar.locator(".hpp-highlight-slot").count()).toBe(4);
				if (kind === "pdf") {
					let pageInput = toolbar.locator(".pdf-page-input");
					if (await pageInput.isVisible()) {
						const bounds = await pageInput.boundingBox();
						expect(bounds!.width).toBeGreaterThanOrEqual(44);
						expect(bounds!.height).toBeGreaterThanOrEqual(44);
						await pageInput.fill("3");
					} else {
						await toolbar.locator(".hpp-toolbar-overflow").click();
						await page.evaluate(() => (window as unknown as { clickToolbarMenu(title: string): void }).clickToolbarMenu("Go to PDF page"));
						const pagePicker = page.locator('[role="dialog"][aria-label="PDF page navigation"]');
						await expect(pagePicker).toBeVisible();
						pageInput = pagePicker.locator(".pdf-page-input");
						await pageInput.fill("3");
						await pageInput.press("Enter");
						await expect(pagePicker).toHaveCount(0);
					}
					await expect(toolbar.locator(".pdf-page-input")).toHaveValue("3");
				}
				const activePresetCount = await toolbar.locator('.hpp-ink-preset[data-ink-active="true"]:visible').count();
				expect(activePresetCount, "the active preset remains directly operable at narrow widths").toBeGreaterThan(0);
				const selectButton = toolbar.locator(kind === "pdf" ? '[data-action="pdf-pointer"]' : '[data-action="pointer"]');
				await expect(selectButton, "Select stays visible while any preset is visible").toBeVisible();
				await toolbar.locator('[data-ink-preset="1"]').evaluate((button) => { (button as HTMLButtonElement).hidden = true; });
				await toolbar.locator(".hpp-toolbar-overflow").click();
				const titles = await page.evaluate(() => (window as unknown as { toolbarMenuTitles(): string[] }).toolbarMenuTitles());
				expect(titles).toContain("Lasso ink to select or link");
				expect(titles).toContain("Draw with finger");
				const areaSelector = kind === "pdf" ? '[data-action="pdf-rectangle"]' : '[data-action="area"]';
				if (!await toolbar.locator(areaSelector).isVisible()) {
					expect(titles).toContain(kind === "pdf" ? "Select a PDF rectangle to output its embed link" : "Select rectangular area");
				}
				const pointerSelector = kind === "pdf" ? '[data-action="pdf-pointer"]' : '[data-action="pointer"]';
				if (!await toolbar.locator(pointerSelector).isVisible()) expect(titles).toContain(kind === "pdf" ? "Select PDF text" : "Select text");
				expect(titles.some((title) => title.startsWith("Preset "))).toBe(true);
				const noteSelector = kind === "pdf" ? '[data-action="pdf-note"]' : '[data-action="note"]';
				if (!await toolbar.locator(noteSelector).isVisible()) expect(titles).toContain(kind === "pdf" ? "Add PDF note" : "Add note");
				if (!await toolbar.locator(".hpp-link-format").isVisible()) expect(titles).toContain("Link format");
				if (kind === "pdf") {
					if (!await toolbar.locator('.pdf-toolbar [aria-label="Toggle sidebar"]').isVisible()) expect(titles).toContain("Toggle PDF sidebar");
				} else {
					if (!await toolbar.locator(".hpp-sidebar-toolbar-group").isVisible()) expect(titles).toContain("Toggle snapshot sidebar");
					await page.evaluate(() => (window as unknown as { setToolbarCleanup(): void }).setToolbarCleanup());
					const cleanup = toolbar.locator('.hpp-cleanup[aria-pressed="true"]');
					if (await cleanup.isVisible()) await expect(cleanup).toBeVisible();
					else {
						await toolbar.locator(".hpp-toolbar-overflow").click();
						const cleanupTitles = await page.evaluate(() => (window as unknown as { toolbarMenuTitles(): string[] }).toolbarMenuTitles());
						expect(cleanupTitles).toContain("Stop cleaning up");
						await page.evaluate(() => (window as unknown as { clickToolbarMenu(title: string): void }).clickToolbarMenu("Stop cleaning up"));
						await expect(toolbar.locator('.hpp-cleanup[aria-pressed="true"]')).toHaveCount(0);
					}
				}
				const firstHighlight = toolbar.locator('[data-ink-preset="0"]');
				const clickFirstHighlight = async (): Promise<void> => {
					if (await firstHighlight.isVisible()) await firstHighlight.click();
					else {
						await toolbar.locator(".hpp-toolbar-overflow").click();
						const menuTitles = await page.evaluate(() => (window as unknown as { toolbarMenuTitles(): string[] }).toolbarMenuTitles());
						const presetTitle = menuTitles.find((title) => title.startsWith("Preset 1: Highlight as"));
						expect(presetTitle, JSON.stringify(menuTitles)).toBeDefined();
						await page.evaluate((title) => (window as unknown as { clickToolbarMenu(title: string): void }).clickToolbarMenu(title!), presetTitle);
					}
				};
				await clickFirstHighlight();
				expect(await firstHighlight.getAttribute("data-ink-active")).toBe("true");
				expect(await page.evaluate(() => (window as unknown as { lastSelectedHighlight: string }).lastSelectedHighlight)).toBe("pink");
				const highlightGeometry = await firstHighlight.locator("svg").evaluate((svg) => {
					const band = svg.querySelector("rect");
					return {
						viewBox: svg.getAttribute("viewBox"),
						band: band && { width: band.getAttribute("width"), fill: getComputedStyle(band).fill },
						lines: Array.from(svg.querySelectorAll("path"), (path) => path.getAttribute("d")),
					};
				});
				expect(highlightGeometry.viewBox).toBe("0 0 20 20");
				expect(highlightGeometry.band?.width).toBe("16");
				expect(highlightGeometry.band?.fill).not.toBe("rgba(0, 0, 0, 0)");
							expect(highlightGeometry.lines).toEqual(["M4.5 7h11", "M4.5 15h7"]);
				const activePaint = await firstHighlight.evaluate((button) => ({
					background: getComputedStyle(button).backgroundColor,
					outline: getComputedStyle(button).boxShadow,
					iconWidths: Array.from(button.querySelectorAll("svg"), (svg) => svg.getBoundingClientRect().width),
				}));
				expect(activePaint.background).toBe("rgba(0, 0, 0, 0)");
				expect(activePaint.outline).not.toBe("none");
				expect(activePaint.iconWidths.every((iconWidth) => iconWidth >= 18 && iconWidth <= 26)).toBe(true);
				await clickFirstHighlight();
				const conversionPicker = page.locator('[role="dialog"][aria-label="Customize drawing preset"]');
				await expect(conversionPicker.locator(".hpp-ink-preset-type")).toHaveCount(3);
				await conversionPicker.locator('[data-preset-type="pen"]').click();
				await expect(conversionPicker.locator("[data-preset-current-width]")).toHaveText("Current width: 1.25 pt");
				await expect(conversionPicker.locator("[data-preset-width]")).toHaveCount(3);
				const penStrokeWidth = async (): Promise<number> => firstHighlight.locator("svg path").evaluateAll((paths) => {
					const colorStroke = paths.find((path) => path.getAttribute("stroke") === "var(--hpp-ink-color)");
					if (!colorStroke) throw new Error("The pen preset has no colored wavy stroke.");
					return Number(colorStroke.getAttribute("stroke-width"));
				});
				const defaultPenWidth = await penStrokeWidth();
				await conversionPicker.locator('[data-preset-width="0.75"]').click();
				await expect(conversionPicker.locator("[data-preset-current-width]")).toHaveText("Current width: 0.75 pt");
				const narrowPenWidth = await penStrokeWidth();
				expect(narrowPenWidth).toBeLessThan(defaultPenWidth);
				await conversionPicker.locator('[data-preset-width="2.5"]').click();
				await expect(conversionPicker.locator("[data-preset-current-width]")).toHaveText("Current width: 2.5 pt");
				const widePenWidth = await penStrokeWidth();
				expect(widePenWidth).toBeGreaterThan(narrowPenWidth);
				await conversionPicker.locator('[data-preset-color="blue"]').click();
				await expect.poll(() => page.evaluate(() => (window as unknown as { lastSavedInkPreset: { tool: string; color: string; width: number } }).lastSavedInkPreset))
					.toMatchObject({ index: 0, tool: "pen", color: "blue", width: 2.5 });
				await conversionPicker.locator('[data-preset-type="marker"]').click();
				await expect(conversionPicker.locator("[data-preset-current-width]")).toHaveText("Current width: 12 pt");
				expect(await conversionPicker.locator("[data-preset-width]").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))))
					.toEqual(["8 pt", "12 pt", "18 pt"]);
				await expect(firstHighlight).toHaveAttribute("aria-label", /12 pt/);
				await conversionPicker.locator('[data-preset-color="green"]').click();
				await conversionPicker.locator('[data-preset-width="18"]').click();
				await expect.poll(() => page.evaluate(() => (window as unknown as { lastSavedInkPreset: { tool: string; color: string; width: number } }).lastSavedInkPreset))
					.toMatchObject({ index: 0, tool: "marker", color: "green", width: 18 });
				await conversionPicker.locator('[data-preset-type="highlight"]').click();
				await conversionPicker.locator('[data-preset-color="blue"]').click();
				await expect(conversionPicker.locator('[data-preset-row="width"]')).toBeHidden();
				await expect.poll(() => page.evaluate(() => (window as unknown as { lastSavedInkPreset: { tool: string; color: string } }).lastSavedInkPreset))
					.toMatchObject({ index: 0, tool: "highlight", color: "blue" });
				expect(await page.evaluate(() => (window as unknown as { lastSelectedHighlight: string }).lastSelectedHighlight)).toBe("blue");
				await page.keyboard.press("Escape");
				await expect(conversionPicker).toHaveCount(0);
				const hiddenPreset = titles.find((title) => title.startsWith("Preset "))!;
				await page.evaluate((title) => (window as unknown as { clickToolbarMenu(title: string): void }).clickToolbarMenu(title), hiddenPreset);
				const activePreset = toolbar.locator('.hpp-ink-preset[data-ink-active="true"]');
				if (await activePreset.isVisible()) await activePreset.click();
				else {
					await toolbar.locator(".hpp-toolbar-overflow").click();
					const checked = await page.evaluate(() => (window as unknown as { checkedPresetTitle(): string | undefined }).checkedPresetTitle());
					expect(checked, JSON.stringify(await page.evaluate(() => ({
						titles: (window as unknown as { toolbarMenuTitles(): string[] }).toolbarMenuTitles(),
						buttons: Array.from(document.querySelectorAll<HTMLButtonElement>("[data-ink-preset]"), (button) => ({ index: button.dataset.inkPreset, pressed: button.getAttribute("aria-pressed") })),
					})))).toMatch(/^Preset /);
					await page.evaluate((title) => (window as unknown as { clickToolbarMenu(title: string): void }).clickToolbarMenu(title!), checked);
				}
				const picker = page.locator('[role="dialog"][aria-label="Customize drawing preset"]');
				await expect(picker).toBeVisible();
				await picker.locator('[data-preset-type="marker"]').click();
				await picker.locator('[data-preset-color="green"]').click();
				await picker.locator('[data-preset-width="18"]').click();
				await expect.poll(() => page.evaluate(() => (window as unknown as { lastSavedInkPreset: { tool: string; color: string; width: number } }).lastSavedInkPreset))
					.toMatchObject({ tool: "marker", color: "green", width: 18 });
				if (await activePreset.isVisible()) await expect(activePreset).toHaveAttribute("data-ink-preset-tool", "marker");
				await page.keyboard.press("Escape");
				await expect(picker).toHaveCount(0);
			});
		}
	}
}


test("keeps compact controls on a fine-pointer touchscreen laptop", async ({ browser }) => {
	const context = await browser.newContext({ viewport: { width: 320, height: 720 }, hasTouch: false, isMobile: false });
	await context.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 1 }));
	const page = await context.newPage();
	const session = await context.newCDPSession(page);
	try {
		await session.send("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: "fine" }] });
		await page.setContent('<style>body{margin:0;--background-primary:#fff;--text-normal:#111;--text-muted:#777;--background-modifier-border:#888;--interactive-accent:#7158a0}</style><div id="host"></div>');
		await page.evaluate(() => {
			Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: { text?: string; cls?: string; attr?: Record<string, string> } = {}) {
				const element = this.ownerDocument.createElement(tag);
				if (options.cls) element.className = options.cls;
				if (options.text) element.textContent = options.text;
				for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
				this.append(element);
				return element;
			});
			Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: object = {}) { return this.createEl("div", options); });
			Reflect.set(HTMLElement.prototype, "createSpan", function (this: HTMLElement, options: object = {}) { return this.createEl("span", options); });
		});
		await page.addStyleTag({ path: path.resolve("styles.css") });
		await page.addScriptTag({ content: fixture });
		await page.evaluate(() => (window as unknown as { mountToolbar(kind: string): void }).mountToolbar("html"));
		const media = await page.evaluate(() => ({
			fine: matchMedia("(pointer: fine)").matches,
			coarseAvailable: matchMedia("(any-pointer: coarse)").matches,
			touchPoints: navigator.maxTouchPoints,
		}));
		expect(media).toEqual({ fine: true, coarseAvailable: false, touchPoints: 1 });
		const toolbar = page.locator(".hpp-top-toolbar");
		await expect(toolbar.locator('.hpp-ink-preset[data-ink-active="true"]')).toBeVisible();
		await expect(toolbar.locator('[data-action="pointer"]')).toBeVisible();
		const density = await toolbar.evaluate((root) => ({
			height: root.getBoundingClientRect().height,
			buttonMinWidth: getComputedStyle(root.querySelector("button")!).minWidth,
		}));
		expect(density.height).toBeLessThan(44);
		expect(Number.parseFloat(density.buttonMinWidth)).toBeLessThan(44);
	} finally {
		await session.detach();
		await context.close();
	}
});
