import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_NAME = "sidebar-paper.pdf";
const ANCHORED_NOTE = "sidebar-anchored.md";
const WHOLE_NOTE = "sidebar-whole.md";
const HTML_NAME = "sidebar-page.html";
const HTML_NOTE = "sidebar-html-link.md";

test("HTML and PDF annotations/backlinks panes list annotations and whole-file backlinks", async () => {
	const pdf = buildSyntheticPdf(
		[
			[{ text: "HIGHLIGHTED LINE", size: 14, x: 72, y: 700 }, { text: "Second line here", size: 12, x: 72, y: 670 }],
			[{ text: "Page two target line", size: 14, x: 72, y: 720 }],
		],
		{ 1: [{ rect: [72, 698, 260, 716], quad: [72, 716, 260, 716, 72, 698, 260, 698], color: [1, 1, 0] }] },
		undefined,
		842,
	);
	const html = "<!doctype html><html><body><main><h1>Sidebar page</h1><p>Body text.</p></main></body></html>";
	const run = await launchObsidian();
	run.page.setDefaultTimeout(30000);
	try {
		await run.page.evaluate(async ({ data, id, pdfName, anchoredNote, wholeNote, html, htmlName, htmlNote }) => {
			const app = (window as any).app;
			void id;
			await app.vault.createBinary(pdfName, Uint8Array.from(data).buffer);
			await app.vault.create(anchoredNote, `[[${pdfName}#page=2&selection=0,0,0,10|Anchored ref]]\n`);
			await app.vault.create(wholeNote, `[[${pdfName}|Whole PDF]]\n`);
			await app.vault.create(htmlName, html);
			await app.vault.create(htmlNote, `[[${htmlName}|HTML page ref]]\n`);
			const file = app.vault.getAbstractFileByPath(pdfName);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, { data: Array.from(pdf), id: PLUGIN_ID, pdfName: PDF_NAME, anchoredNote: ANCHORED_NOTE, wholeNote: WHOLE_NOTE, html, htmlName: HTML_NAME, htmlNote: HTML_NOTE });

		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-pdf-toolbar")).toBeVisible();
		await expect(run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1'] section[data-annotation-id]")).toBeVisible();
		await expect.poll(() => run.page.evaluate(({ anchoredNote, wholeNote, pdfName, htmlNote, htmlName }) => {
			const resolved = (window as any).app.metadataCache.resolvedLinks;
			return !!resolved[anchoredNote]?.[pdfName] && !!resolved[wholeNote]?.[pdfName] && !!resolved[htmlNote]?.[htmlName];
		}, { anchoredNote: ANCHORED_NOTE, wholeNote: WHOLE_NOTE, pdfName: PDF_NAME, htmlNote: HTML_NOTE, htmlName: HTML_NAME })).toBe(true);

		const more = run.page.locator('.workspace-leaf.mod-active .hpp-pdf-toolbar [aria-label="More"]');
		await more.click();
		const pdfItems = (await run.page.locator(".menu-item").allTextContents()).map((text) => text.trim());
		expect(pdfItems).toContain("Annotations and backlinks");
		await run.page.locator(".menu-item").filter({ hasText: /^Annotations and backlinks$/ }).click();

		const pdfSidebar = run.page.locator(".workspace-leaf.mod-active .hpp-annotation-sidebar");
		await expect(pdfSidebar).toBeVisible();
		await expect(pdfSidebar).toHaveAttribute("aria-label", "Annotations and backlinks");
		await expect(pdfSidebar.getByRole("heading", { name: "Annotations", exact: true })).toBeVisible();
		await expect(pdfSidebar.getByRole("heading", { name: "Backlinks", exact: true })).toBeVisible();
		const sidebarLayout = await pdfSidebar.evaluate((element) => {
			const headings = Array.from(element.querySelectorAll("h3")).map((heading) => heading.textContent?.trim());
			const jump = getComputedStyle(element.querySelector(".hpp-annotation-jump")!);
			const source = getComputedStyle(element.querySelector(".hpp-annotation-source")!);
			return {
				headings,
				jumpBackground: jump.backgroundColor,
				jumpBorder: jump.borderTopWidth,
				jumpPadding: jump.paddingTop,
				sourcePadding: parseFloat(source.paddingTop),
				sourceFont: parseFloat(source.fontSize),
				rowHeight: element.querySelector(".hpp-annotation-row")!.getBoundingClientRect().height,
			};
		});
		expect(sidebarLayout.headings.slice(0, 2)).toEqual(["Backlinks", "Annotations"]);
		expect(sidebarLayout.jumpBackground).toBe("rgba(0, 0, 0, 0)");
		expect(sidebarLayout.jumpBorder).toBe("0px");
		expect(sidebarLayout.jumpPadding).toBe("0px");
		expect(sidebarLayout.sourcePadding).toBeLessThan(2);
		expect(sidebarLayout.sourceFont).toBeLessThan(16);
		expect(sidebarLayout.rowHeight).toBeLessThan(120);
		await expect.poll(async () => pdfSidebar.innerText()).toContain("HIGHLIGHTED LINE");
		const annotationRow = pdfSidebar.locator(".hpp-annotation-row", { hasText: "HIGHLIGHTED LINE" });
		await expect(annotationRow).toContainText("Page 1");
		await expect(pdfSidebar.locator(".hpp-annotation-row", { hasText: ANCHORED_NOTE })).toBeVisible();
		await expect(pdfSidebar.locator(".hpp-annotation-row", { hasText: WHOLE_NOTE })).toContainText("Whole PDF");

		const layout = await run.page.evaluate(() => {
			const content = (window as any).app.workspace.activeLeaf.view.contentEl as HTMLElement;
			const side = content.querySelector<HTMLElement>(".hpp-annotation-sidebar")!.getBoundingClientRect();
			const container = content.querySelector<HTMLElement>(".pdf-container")!.getBoundingClientRect();
			const host = content.getBoundingClientRect();
			return {
				sideWidth: side.width,
				pdfWidth: container.width,
				hostWidth: host.width,
				sideRightOfPdf: side.left >= container.right - 1,
				sameTop: Math.abs(side.top - container.top) < 2,
			};
		});
		expect(layout.sideWidth).toBeGreaterThan(100);
		expect(layout.pdfWidth).toBeLessThan(layout.hostWidth - 100);
		expect(layout.sideRightOfPdf).toBe(true);
		expect(layout.sameTop).toBe(true);

		await annotationRow.locator(".hpp-annotation-jump").click();
		await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-link-flash")).toHaveCount(1);

		await more.click();
		await run.page.locator(".menu-item").filter({ hasText: /^Annotations and backlinks$/ }).click();
		await expect(pdfSidebar).toBeHidden();
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.contentEl.classList.contains("hpp-pdf-annotations-open"))).toBe(false);

		await more.click();
		await run.page.locator(".menu-item").filter({ hasText: /^Annotations and backlinks$/ }).click();
		await expect(pdfSidebar).toBeVisible();
		await expect.poll(async () => pdfSidebar.innerText()).toContain(WHOLE_NOTE);
		await pdfSidebar.locator(".hpp-annotation-row", { hasText: WHOLE_NOTE }).locator(".hpp-annotation-source").click();
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view?.file?.path)).toBe(WHOLE_NOTE);

		await run.page.evaluate(async (htmlName) => {
			const app = (window as any).app;
			const file = app.vault.getAbstractFileByPath(htmlName);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, HTML_NAME);
		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-frame[data-commons-searchable='html']")).toBeVisible();

		await run.page.locator('.workspace-leaf.mod-active .hpp-top-toolbar [aria-label="More"]').click();
		const htmlItems = (await run.page.locator(".menu-item").allTextContents()).map((text) => text.trim());
		expect(htmlItems).toContain("Annotations and backlinks");
		await run.page.locator(".menu-item").filter({ hasText: /^Annotations and backlinks$/ }).click();

		const htmlSidebar = run.page.locator(".workspace-leaf.mod-active .hpp-annotation-sidebar");
		await expect(htmlSidebar).toBeVisible();
		await expect(htmlSidebar.getByRole("heading", { name: "Backlinks", exact: true })).toBeVisible();
		const plainRow = htmlSidebar.locator(".hpp-annotation-row", { hasText: HTML_NOTE });
		await 		expect(plainRow).toContainText("HTML page ref");
		await expect(plainRow).toHaveClass(/hpp-annotation-row-plain/);
		await expect(plainRow.locator(".hpp-annotation-color")).toHaveCount(0);
		const htmlCompact = await htmlSidebar.evaluate((element) => {
			const jump = getComputedStyle(element.querySelector(".hpp-annotation-jump")!);
			const source = getComputedStyle(element.querySelector(".hpp-annotation-source")!);
			return {
				jumpBackground: jump.backgroundColor,
				jumpBorder: jump.borderTopWidth,
				jumpPadding: jump.paddingTop,
				sourceFont: parseFloat(source.fontSize),
			};
		});
		expect(htmlCompact).toMatchObject({
			jumpBackground: sidebarLayout.jumpBackground,
			jumpBorder: sidebarLayout.jumpBorder,
			jumpPadding: sidebarLayout.jumpPadding,
			sourceFont: sidebarLayout.sourceFont,
		});
		await plainRow.locator(".hpp-annotation-source").click();
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view?.file?.path)).toBe(HTML_NOTE);

		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
