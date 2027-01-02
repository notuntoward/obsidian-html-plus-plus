import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchObsidian } from "./harness";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_PATH = "C:/Users/scott/repos/pdf-link-smoke/Reliability Review 2026.pdf";
const LINK_CASES = [
	{ name: "Page 4", expectedPage: "4", outline: false },
	{ name: "Selection", expectedPage: "4", outline: true },
	{ name: "Rectangle", expectedPage: "4", outline: true },
	{ name: "Offset", expectedPage: "3", outline: false },
] as const;

async function seed(page: Page): Promise<void> {
	const bytes = Array.from(readFileSync(PDF_PATH));
	await page.evaluate(async (bytes) => {
		const app = (window as any).app;
		await app.vault.createBinary("Reliability Review 2026.pdf", Uint8Array.from(bytes).buffer);
		const links = [
			"| [Page 4](Reliability%20Review%202026.pdf#page=4) | page |",
			"| [Selection](Reliability%20Review%202026.pdf#page=4&selection=0,0,0,23) | selection |",
			"| [Rectangle](Reliability%20Review%202026.pdf#page=4&rect=56,393,556,631) | rectangle |",
			"| [Offset](Reliability%20Review%202026.pdf#page=3&offset=56,600,1) | offset |",
		];
		const text = ["# PDF link test sheet", "", "| Link | Kind |", "| --- | --- |", ...links, ""].join("\n");
		await app.vault.create("Real Markdown Links.md", text);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("Real Markdown Links.md"), { state: { mode: "preview" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const trace: unknown[] = [];
		app.workspace.on("hover-link", (data: any) => {
			trace.push({
				source: String(data?.source ?? ""),
				linktext: String(data?.linktext ?? ""),
				targetTag: data?.targetEl?.tagName ?? null,
				targetClass: String(data?.targetEl?.className ?? ""),
				hoverParentType: data?.hoverParent?.getViewType?.() ?? null,
			});
		});
		(window as any).__previewTrace = trace;
	}, bytes);
}

async function inspect(page: Page) {
	return page.evaluate(() => {
		const pop = document.querySelector<HTMLElement>(".popover.hover-popover");
		if (!pop) return null;
		const pages = Array.from(pop.querySelectorAll<HTMLElement>(".page[data-page-number]"));
		const scroller = pop.querySelector<HTMLElement>(".pdf-viewer-container");
		const sr = scroller?.getBoundingClientRect();
		const viewerCenter = sr ? sr.top + sr.height / 2 : window.innerHeight / 2;
		const centeredPage = sr ? pages.reduce<HTMLElement | null>((best, el) => {
			const r = el.getBoundingClientRect();
			return !best || Math.abs(r.top + r.height / 2 - viewerCenter) < Math.abs(best.getBoundingClientRect().top + best.getBoundingClientRect().height / 2 - viewerCenter) ? el : best;
		}, null) : null;
		const outline = pop.querySelector<SVGPathElement>("path.commons-target-outline")?.getBoundingClientRect();
		const viewer = (window as any).app.workspace.getLeavesOfType("pdf")[0]?.view;
		const inner = viewer?.viewer?.child?.pdfViewer?.pdfViewer;
		return {
			classes: pop.className,
			header: pop.querySelector(".commons-preview-path")?.textContent ?? null,
			openButton: !!pop.querySelector("button.commons-preview-open"),
			centeredPage: centeredPage?.dataset.pageNumber ?? null,
			pages: pages.map((el) => { const r = el.getBoundingClientRect(); return { n: el.dataset.pageNumber, top: Math.round(r.top - (sr?.top ?? 0)), h: Math.round(r.height), width: Math.round(r.width), loaded: el.hasAttribute("data-loaded") }; }),
			currentPage: inner?.currentPageNumber ?? null,
			scrollTop: scroller?.scrollTop ?? null,
			viewerRect: sr ? { top: Math.round(sr.top), height: Math.round(sr.height) } : null,
			outline: outline ? { left: Math.round(outline.left), top: Math.round(outline.top), width: Math.round(outline.width), height: Math.round(outline.height) } : null,
			viewerVisible: pop.querySelector<HTMLElement>(".pdf-viewer-container") ? getComputedStyle(pop.querySelector<HTMLElement>(".pdf-viewer-container")!).visibility : null,
		};
	});
}

test("actual Markdown links in reading view preview every PDF subpath without PDF++", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
		await seed(page);
		for (const item of LINK_CASES) {
			const link = page.locator(`.markdown-reading-view a.internal-link:has-text("${item.name}")`).first();
			await expect(link).toBeVisible();
			await link.scrollIntoViewIfNeeded();
			const box = await link.boundingBox();
			expect(box, `${item.name} actual link geometry`).not.toBeNull();
			await page.keyboard.up("Control").catch(() => undefined);
			await page.keyboard.down("Control");
			await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
			const pop = page.locator(".popover.hover-popover");
			await expect(pop).toHaveCount(1, { timeout: 10_000 });
			await expect.poll(async () => (await inspect(page))?.header ?? null, { timeout: 15_000 }).toBe("Reliability Review 2026.pdf");
			// The header is added before the asynchronous PDF enhancement finishes.
			await expect.poll(async () => (await inspect(page))?.classes, { timeout: 15_000 }).toContain("commons-pdf-preview-enhanced");
			const state = await inspect(page);
			const trace = await page.evaluate(() => (window as any).__previewTrace as unknown[]);
			console.log(`actual reading-view ${item.name}:`, JSON.stringify({ state, lastEvent: trace.at(-1) }));
			expect(state?.openButton).toBe(true);
			expect(state?.viewerVisible).toBe("visible");
			expect(state?.centeredPage).toBe(item.expectedPage);
			expect(Boolean(state?.outline)).toBe(item.outline);
			await page.keyboard.up("Control");
			await page.mouse.move(8, 8);
			await page.keyboard.press("Escape");
			await expect(pop).toHaveCount(0, { timeout: 8_000 });
		}
		const errors = run.errors.filter((e) => !(/Request failed, status 403/.test(e) && /checkForUpdates/.test(e)));
		expect(errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
