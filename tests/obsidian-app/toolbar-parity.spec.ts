import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function createAndOpen(run: Awaited<ReturnType<typeof launchObsidian>>, path: string, data: number[] | string): Promise<void> {
	await run.page.evaluate(async ({ path, data, id }) => {
		const app = (window as any).app;
		const file = typeof data === "string"
			? await app.vault.create(path, data)
			: await app.vault.createBinary(path, Uint8Array.from(data).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		void id;
	}, { path, data, id: PLUGIN_ID });
}

async function toolbarState(page: Page): Promise<{
	toolbar: string;
	tokens: string[];
	rightTokens: string[];
	toolOrder: string[];
	hasMore: boolean;
	hasPageInput: boolean;
	hasPageNumbers: boolean;
	hasCleanup: boolean;
	hasCopyOutput: boolean;
	moreIcon: string | null;
	moreItems: string[];
}> {
	const more = page.locator('.workspace-leaf.mod-active .hpp-top-toolbar [aria-label="More"], .workspace-leaf.mod-active .hpp-pdf-toolbar [aria-label="More"]');
	const moreVisible = await more.count() > 0 && await more.first().isVisible();
	let moreItems: string[] = [];
	if (moreVisible) {
		await more.first().click();
		moreItems = (await page.locator(".menu-item").allTextContents()).map((text) => text.trim());
		await page.keyboard.press("Escape");
	}
	return page.evaluate(() => {
		const root = (window as any).app.workspace.activeLeaf.view.containerEl as HTMLElement;
		const toolbar = root.querySelector<HTMLElement>(".hpp-top-toolbar, .hpp-pdf-toolbar")!;
		const normalize = (element: Element): string | null => {
			if (element.matches(".hpp-toolbar-spacer")) return "spacer";
			if (element.matches("input.pdf-page-input")) return "page-input";
			if (element.matches(".pdf-page-numbers")) return "page-numbers";
			if (element.matches('[data-action="clean"]')) return "html-cleanup";
			if (element.matches('[data-action="pdf-output-mode"]')) return "pdf-output-mode";
			const label = (element.getAttribute("aria-label") ?? element.getAttribute("title") ?? element.textContent ?? "").trim();
			if (/^Toggle sidebar/i.test(label)) return "sidebar-toggle";
			if (/^Sidebar options/i.test(label)) return "sidebar-options";
			if (/^Undo/i.test(label)) return "undo";
			if (/^Redo/i.test(label)) return "redo";
			if (/^Select (?:PDF )?text/i.test(label)) return "pointer";
			const color = /^Highlight as (.+?)(?: \()/i.exec(label) ?? /^Highlight as (.+)$/i.exec(label);
			if (color) return `color:${color[1].split(" ")[0].toLowerCase()}`;
			if (/^Add (?:PDF )?note/i.test(label)) return "note";
			if (/^Select a (?:PDF )?rectangle/i.test(label)) return "area";
			if (/^Link format/i.test(label)) return "link-format";
			if (/^Show linked highlight marks/i.test(label)) return "linked-marks";
			if (/^Zoom out/i.test(label)) return "zoom-out";
			if (/^Zoom in/i.test(label)) return "zoom-in";
			if (/^Fit width/i.test(label)) return "fit-width";
			if (/^More(?:$| )/i.test(label)) return "more";
			if (/^Display options/i.test(label)) return "display-options";
			return label ? label.toLowerCase().replace(/\s+/g, "-") : null;
		};
		const toolOrder = Array.from(toolbar.querySelectorAll<HTMLElement>(
			'[data-action="pointer"], [data-action="pdf-pointer"], [data-ink-preset], .hpp-ink-eraser, [data-action="note"], [data-action="pdf-note"], [data-action="area"], [data-action="pdf-rectangle"]',
		)).filter((element) => !element.hidden && element.getClientRects().length > 0).map((element) => {
			if (element.matches('[data-action="pointer"], [data-action="pdf-pointer"]')) return "select";
			if (element.matches("[data-ink-preset]")) return `preset-${element.dataset.inkPreset}`;
			if (element.matches(".hpp-ink-eraser")) return "eraser";
			if (element.matches('[data-action="note"], [data-action="pdf-note"]')) return "note";
			return "area";
		});
		const elements = Array.from(toolbar.querySelectorAll<HTMLElement>("button, input, [role='button'], .clickable-icon, .pdf-page-numbers, .hpp-toolbar-spacer"))
			.filter((element) => element.matches(".hpp-toolbar-spacer") || (!element.hidden && !element.closest('[aria-hidden="true"]')))
			.filter((element) => !element.closest(".hpp-pens .hpp-highlight-slot") || element.matches(".hpp-highlight-slot"));
		const unique = elements.filter((element, index) => elements.indexOf(element) === index);
		const tokens = unique.map(normalize).filter((token): token is string => !!token && token !== "spacer");
		const spacerIndex = unique.findIndex((element) => element.matches(".hpp-toolbar-spacer"));
		const rightTokens = unique.slice(spacerIndex + 1).map(normalize).filter((token): token is string => !!token);
		return {
			toolbar: toolbar.classList.contains("hpp-pdf-toolbar") ? "pdf" : "html",
			tokens,
			rightTokens,
			toolOrder,
			hasMore: !!toolbar.querySelector('[aria-label="More"]'),
			hasPageInput: !!toolbar.querySelector(".pdf-page-input"),
			hasPageNumbers: !!toolbar.querySelector(".pdf-page-numbers"),
			hasCleanup: !!toolbar.querySelector('[data-action="clean"]'),
			hasCopyOutput: !!toolbar.querySelector('[data-action="pdf-output-mode"]'),
			moreIcon: (() => {
				const button = toolbar.querySelector('[aria-label="More"]');
				if (!button) return null;
				const data = button.getAttribute("data-icon") ?? button.querySelector("[data-icon]")?.getAttribute("data-icon");
				if (data) return data;
				return Array.from(button.querySelector("svg")?.classList ?? []).find((name) => name.startsWith("lucide-"))?.slice(7) ?? null;
			})(),
		};
	}).then((state) => ({ ...state, moreItems }));
}

test("PDF toolbar has no copy/output-mode control while the allowed page and cleanup differences remain", async () => {
	const pdf = buildSyntheticPdf([[{ text: "Page 1", size: 14, x: 72, y: 720 }]], {}, undefined, 842);
	const html = "<!doctype html><html><body><main><h1>One</h1><p>Two</p></main></body></html>";
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	try {
		await createAndOpen(run, "toolbar.pdf", Array.from(pdf));
		await expect(run.page.locator(".hpp-pdf-toolbar")).toBeVisible();
		const pdfState = await toolbarState(run.page);
		expect(pdfState.hasCopyOutput).toBe(false);
		expect(pdfState.tokens).not.toContain("pdf-output-mode");
		expect(pdfState.hasPageInput).toBe(true);
		expect(pdfState.hasPageNumbers).toBe(true);
		expect(pdfState.hasCleanup).toBe(false);

		await createAndOpen(run, "toolbar.html", html);
		await expect(run.page.locator(".hpp-frame[data-commons-searchable='html']")).toBeVisible();
		const htmlState = await toolbarState(run.page);
		expect(htmlState.hasCopyOutput).toBe(false);
		expect(htmlState.hasCleanup).toBe(true);
		expect(htmlState.hasPageInput).toBe(false);
		expect(htmlState.hasPageNumbers).toBe(false);

		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("HTML and PDF toolbars share the same right-side control group and overflow rules", async () => {
	const pdf = buildSyntheticPdf([[{ text: "Page 1", size: 14, x: 72, y: 720 }]], {}, undefined, 842);
	const html = "<!doctype html><html><body><main><h1>One</h1><p>Two</p></main></body></html>";
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	try {
		await createAndOpen(run, "toolbar-layout.pdf", Array.from(pdf));
		await expect(run.page.locator(".hpp-pdf-toolbar")).toBeVisible();
		const pdfState = await toolbarState(run.page);
		await createAndOpen(run, "toolbar-layout.html", html);
		await expect(run.page.locator(".hpp-frame[data-commons-searchable='html']")).toBeVisible();
		const htmlState = await toolbarState(run.page);

		const expectedRight = ["link-format", "linked-marks", "zoom-out", "fit-width", "zoom-in", "more"];
		expect(pdfState.rightTokens).toEqual(expectedRight);
		expect(htmlState.rightTokens).toEqual(expectedRight);
		expect(pdfState.hasMore).toBe(true);
		expect(htmlState.hasMore).toBe(true);
		expect(pdfState.moreIcon).toBe(htmlState.moreIcon);
		expect(["more-horizontal", "ellipsis", "menu"]).toContain(pdfState.moreIcon);
		expect(pdfState.moreIcon).not.toBe("circle-ellipsis");
		expect(pdfState.moreIcon).not.toBe("more-vertical");
		const expectedToolOrder = ["select", ...Array.from({ length: 7 }, (_, index) => `preset-${index}`), "eraser", "note", "area"];
		expect(pdfState.toolOrder).toEqual(expectedToolOrder);
		expect(htmlState.toolOrder).toEqual(expectedToolOrder);
		for (const state of [pdfState, htmlState]) {
			expect(state.moreItems).not.toContain("Thumbnails");
			expect(state.moreItems).not.toContain("Table of contents");
		}
		expect(pdfState.moreItems).not.toContain("Edit infobar");
		expect(pdfState.moreItems).toContain("Annotations and backlinks");
		expect(htmlState.moreItems).toContain("Annotations and backlinks");
		const stripAllowed = (state: typeof pdfState) => state.tokens.filter((token) =>
			!["page-input", "page-numbers", "html-cleanup"].includes(token));
		expect(stripAllowed(pdfState)).toEqual(stripAllowed(htmlState));
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("visible PDF zoom controls use the same glyphs and sizing as HTML", async () => {
	const run = await launchObsidian();
	const { page } = run;
	const zoom = () => page.locator(".workspace-leaf.mod-active .hpp-top-toolbar .hpp-top-zoom");
	const readZoom = async () => {
		await expect(zoom().locator("svg:visible")).toHaveCount(3);
		return zoom().locator("svg").evaluateAll((icons) => icons.map((icon) => {
			const button = icon.parentElement!;
			const { width, height } = icon.getBoundingClientRect();
			return { glyph: icon.innerHTML, width, height,
				buttonWidth: button.getBoundingClientRect().width, buttonHeight: button.getBoundingClientRect().height };
		}));
	};
	try {
		await createAndOpen(run, "zoom.html", "<!doctype html><html><body><p>Zoom example</p></body></html>");
		await expect(zoom().locator(".lucide-minus, .lucide-move-horizontal, .lucide-plus")).toHaveCount(3);
		const html = await readZoom();
		const pdf = buildSyntheticPdf([[{ text: "Zoom example", size: 14, x: 72, y: 720 }]]);
		await createAndOpen(run, "zoom.pdf", Array.from(pdf));
		expect(await readZoom(), "PDF zoom glyphs and sizing match HTML").toEqual(html);

		const scale = () => page.evaluate(() => (window as any).app.workspace.activeLeaf.view.viewer.child.pdfViewer.pdfViewer.currentScale as number);
		const before = await scale();
		await zoom().getByLabel("Zoom in").click();
		await expect.poll(scale).toBeGreaterThan(before);
		const enlarged = await scale();
		await zoom().getByLabel("Zoom out").click();
		await expect.poll(scale).toBeLessThan(enlarged);
	} finally {
		await run.close();
	}
});

test("both toolbars keep the overflow menu available in narrow panes with matching displaced actions", async () => {
	const pdf = buildSyntheticPdf([[{ text: "Page 1", size: 14, x: 72, y: 720 }]], {}, undefined, 842);
	const html = "<!doctype html><html><body><main><h1>One</h1><p>Two</p></main></body></html>";
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	const sharedTitles = ["Annotations and backlinks", "Show linked highlight marks"];
	const measureNarrow = async (width: number) => {
		await run.page.evaluate((width) => {
			const root = (window as any).app.workspace.activeLeaf.view.containerEl as HTMLElement;
			const toolbar = root.querySelector<HTMLElement>(".hpp-top-toolbar, .hpp-pdf-toolbar")!;
			toolbar.style.width = `${width}px`;
		}, width);
		await expect.poll(() => run.page.evaluate(() => {
			const root = (window as any).app.workspace.activeLeaf.view.containerEl as HTMLElement;
			const toolbar = root.querySelector<HTMLElement>(".hpp-top-toolbar, .hpp-pdf-toolbar")!;
			const labels = Array.from(toolbar.querySelectorAll(".hpp-tool-label"));
			return labels.length > 0 && labels.every((label) => !label.getClientRects().length);
		})).toBe(true);
		const more = run.page.locator('.workspace-leaf.mod-active .hpp-top-toolbar [aria-label="More"], .workspace-leaf.mod-active .hpp-pdf-toolbar [aria-label="More"]').first();
		await expect(more).toBeVisible();
		const geometry = await run.page.evaluate(() => {
			const root = (window as any).app.workspace.activeLeaf.view.containerEl as HTMLElement;
			const toolbar = root.querySelector<HTMLElement>(".hpp-top-toolbar, .hpp-pdf-toolbar")!;
			const button = toolbar.querySelector<HTMLElement>('[aria-label="More"]')!;
			const scroll = toolbar.querySelector<HTMLElement>(".hpp-toolbar-scroll")!;
			const bar = toolbar.getBoundingClientRect();
			const box = button.getBoundingClientRect();
			return {
				moreInBounds: box.width > 0 && box.left >= bar.left - 1 && box.right <= bar.right + 1,
				moreIcon: (() => {
					const data = button.getAttribute("data-icon") ?? button.querySelector("[data-icon]")?.getAttribute("data-icon");
					if (data) return data;
					return Array.from(button.querySelector("svg")?.classList ?? []).find((name) => name.startsWith("lucide-"))?.slice(7) ?? null;
				})(),
				sharedOverflowClass: button.classList.contains("hpp-toolbar-overflow"),
				scrollBesideMore: scroll.getBoundingClientRect().right <= box.left + 1,
				labelsHidden: Array.from(toolbar.querySelectorAll(".hpp-tool-label")).every((label) => !label.getClientRects().length),
				historyHidden: !toolbar.querySelector(".hpp-top-history")?.getClientRects().length,
				zoomHidden: !toolbar.querySelector(".hpp-top-zoom")?.getClientRects().length,
			};
		});
		expect(geometry).toMatchObject({
			moreInBounds: true, sharedOverflowClass: true, scrollBesideMore: true,
			labelsHidden: true,
		});
		await more.evaluate((button) => {
			button.addEventListener("click", () => {
				const toolbar = button.closest(".hpp-top-toolbar")!;
				button.dataset.testHistoryHidden = String(!toolbar.querySelector(".hpp-top-history")?.getClientRects().length);
				button.dataset.testZoomHidden = String(!toolbar.querySelector(".hpp-top-zoom")?.getClientRects().length);
			}, { capture: true, once: true });
		});
		await more.click();
		const items = (await run.page.locator(".menu:visible .menu-item").allTextContents()).map((text) => text.trim());
		const atClick = await more.evaluate((button) => {
			const result = {
				historyHidden: button.dataset.testHistoryHidden === "true",
				zoomHidden: button.dataset.testZoomHidden === "true",
			};
			delete button.dataset.testHistoryHidden;
			delete button.dataset.testZoomHidden;
			return result;
		});
		await run.page.keyboard.press("Escape");
		return { ...geometry, ...atClick, items };
	};
	try {
		await createAndOpen(run, "toolbar-narrow.pdf", Array.from(pdf));
		await expect(run.page.locator(".hpp-pdf-toolbar")).toBeVisible();
		const pdfNarrow = await measureNarrow(320);
		await createAndOpen(run, "toolbar-narrow.html", html);
		await expect(run.page.locator(".hpp-frame[data-commons-searchable='html']")).toBeVisible();
		const htmlNarrow = await measureNarrow(320);

		expect(pdfNarrow.moreIcon).toBe(htmlNarrow.moreIcon);
		expect(["more-horizontal", "ellipsis", "menu"]).toContain(pdfNarrow.moreIcon);
		expect(pdfNarrow.moreIcon).not.toBe("circle-ellipsis");
		const sharedOnly = (items: string[]) => items.filter((title) => sharedTitles.includes(title));
		expect(sharedOnly(pdfNarrow.items)).toEqual(sharedOnly(htmlNarrow.items));
		for (const title of sharedTitles) {
			expect(pdfNarrow.items).toContain(title);
			expect(htmlNarrow.items).toContain(title);
		}
		for (const result of [pdfNarrow, htmlNarrow]) {
			expect(result.items.includes("Undo")).toBe(result.historyHidden);
			expect(result.items.includes("Redo")).toBe(result.historyHidden);
			for (const title of ["Zoom out", "Fit width", "Zoom in"]) {
				expect(result.items.includes(title)).toBe(result.zoomHidden);
			}
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
