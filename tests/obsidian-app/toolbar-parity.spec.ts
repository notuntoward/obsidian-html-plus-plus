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
	hasMore: boolean;
	hasPageInput: boolean;
	hasPageNumbers: boolean;
	hasCleanup: boolean;
	hasCopyOutput: boolean;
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
			hasMore: !!toolbar.querySelector('[aria-label="More"]'),
			hasPageInput: !!toolbar.querySelector(".pdf-page-input"),
			hasPageNumbers: !!toolbar.querySelector(".pdf-page-numbers"),
			hasCleanup: !!toolbar.querySelector('[data-action="clean"]'),
			hasCopyOutput: !!toolbar.querySelector('[data-action="pdf-output-mode"]'),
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
