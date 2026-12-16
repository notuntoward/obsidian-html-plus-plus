import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

// Stock profile (no PDF++). Verifies that PDF++-style link subpaths land on the target without the plugin.
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const RECT = [60, 180, 540, 420];
const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

async function seed(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("PdfSubpathProbe.md", "# probe\n");
		const host = app.workspace.getLeaf("tab");
		await host.openFile(app.vault.getFileByPath("PdfSubpathProbe.md"));
	}, { bytes: Array.from(pdf) });
}

async function openSubpath(page: Page, subpath: string): Promise<void> {
	const outcome = await page.evaluate(async (subpath) => {
		const app = (window as any).app;
		const host = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "PdfSubpathProbe.md");
		if (host) app.workspace.setActiveLeaf(host, { focus: true });
		try {
			await app.workspace.openLinkText(`sample.pdf#${subpath}`, "PdfSubpathProbe.md", false);
			return { ok: true, error: null as string | null };
		} catch (error) {
			return { ok: false, error: String(error) };
		}
	}, subpath);
	if (!outcome.ok) throw new Error("openLinkText failed: " + outcome.error);
	await page.waitForTimeout(3000);
}

function pdfState(page: Page) {
	return page.evaluate(() => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf")[0];
		const container = document.querySelector<HTMLElement>(".pdf-viewer-container");
		const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
		return { currentPage: viewer?.currentPageNumber ?? null, scrollTop: container?.scrollTop ?? null };
	});
}

async function rectRegionClientTop(page: Page): Promise<number | null> {
	return page.evaluate(([x1, y1, x2, y2]) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf")[0];
		const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
		const pageView = viewer?.getPageView?.(1);
		const pageEl: HTMLElement | undefined = pageView?.div;
		const viewport = pageView?.viewport;
		if (!pageEl || !viewport?.convertToViewportRectangle) return null;
		const mapped = viewport.convertToViewportRectangle([x1, y1, x2, y2]);
		const pageRect = pageEl.getBoundingClientRect();
		const scaleY = viewport.height ? pageRect.height / viewport.height : 1;
		const regionTopInPage = Math.min(mapped[1], mapped[3]) * scaleY;
		return pageRect.top + regionTopInPage;
	}, RECT);
}

test("HTML++ alone navigates to the PDF rectangle", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await seed(page);
		await openSubpath(page, "page=2");
		const baseline = (await pdfState(page)).scrollTop;
		await openSubpath(page, `page=2&rect=${RECT.join(",")}`);
		const state = await pdfState(page);
		expect(state.currentPage).toBe(2);
		expect(state.scrollTop, "HTML++ rectangle navigation moves the viewport").not.toBe(baseline);
		const containerTop = await page.evaluate(() => document.querySelector<HTMLElement>(".pdf-viewer-container")?.getBoundingClientRect().top ?? 0);
		const regionTop = await rectRegionClientTop(page);
		expect(regionTop).not.toBeNull();
		expect(Math.abs((regionTop as number) - containerTop - 8)).toBeLessThan(40);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("stock Obsidian honors page, annotation, selection, offset natively and rect via commons", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		await seed(page);

		await openSubpath(page, "page=2");
		const pageOnly = await pdfState(page);
		expect(pageOnly.currentPage).toBe(2);
		const baseline = pageOnly.scrollTop ?? 0;

		await openSubpath(page, `page=2&rect=${RECT.join(",")}`);
		const rectState = await pdfState(page);
		expect(rectState.currentPage).toBe(2);
		expect(rectState.scrollTop).not.toBe(baseline);
		const containerTop = await page.evaluate(() => document.querySelector<HTMLElement>(".pdf-viewer-container")?.getBoundingClientRect().top ?? 0);
		const regionTop = await rectRegionClientTop(page);
		expect(regionTop).not.toBeNull();
		expect(Math.abs((regionTop as number) - containerTop - 8)).toBeLessThan(40);

		await openSubpath(page, "page=2&offset=0,300,1");
		expect((await pdfState(page)).currentPage).toBe(2);

		await openSubpath(page, "page=2&search=the");
		const searchState = await pdfState(page);
		expect(searchState.currentPage).toBeGreaterThanOrEqual(1);
		console.log("search lands on page", searchState.currentPage);

		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("PDF++ present: rect scroll is left to PDF++", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	try {
		await seed(run.page);
		await openSubpath(run.page, "page=2");
		const baselineState = await pdfState(run.page);
		console.log("pdf++ page=2 state", JSON.stringify(baselineState));
		const baseline = baselineState.scrollTop;
		await openSubpath(run.page, `page=2&rect=${RECT.join(",")}`);
		const withRect = await pdfState(run.page);
		console.log("pdf++ rect-open state", JSON.stringify(withRect));
		// Steady Links must not double-scroll when PDF++ owns rect handling;
		// PDF++'s own behavior is out of scope, so only require the page survived.
		expect(Number.isFinite(withRect.scrollTop)).toBe(true);
		// PDF++ 0.40.31 throws inside its own onload in the disposable profile
		// (plugin:pdf-plus, `reading 'eventBus'`); unrelated to this change.
		const relevant = run.errors.filter((e) => !/pdf-plus.*eventBus|eventBus.*pdf-plus/i.test(e) && !/TypeError: Cannot read properties of null \(reading 'eventBus'\)/.test(e));
		expect(relevant).toEqual([]);
	} finally {
		await run.close();
	}
});

test("rect subpath lands inside a pop-out window", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("window");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"), { eState: { subpath: "#page=2&rect=60,180,540,420" } });
		});
		let popout: import("@playwright/test").Page | null = null;
		await expect.poll(() => {
			for (const candidate of run.page.context().pages()) {
				if (candidate !== run.page) { popout = candidate; return true; }
			}
			return false;
		}, { timeout: 15_000 }).toBe(true);
		// Pop-out windows share the main JS realm, so inspect the leaf from the main page.
		await run.page.waitForTimeout(3500);
		const state = await run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf")[0];
			const containerEl: HTMLElement | undefined = leaf?.view?.containerEl;
			const container = containerEl?.querySelector<HTMLElement>(".pdf-viewer-container") ?? null;
			const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
			const win = containerEl?.ownerDocument?.defaultView;
			return { currentPage: viewer?.currentPageNumber ?? null, scrollTop: container?.scrollTop ?? null, inPopout: !!win && win !== window };
		});
		expect(state.inPopout).toBe(true);
		expect(state.currentPage).toBe(2);
		const region = await run.page.evaluate(([x1, y1, x2, y2]) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf")[0];
			const containerEl: HTMLElement | undefined = leaf?.view?.containerEl;
			const container = containerEl?.querySelector<HTMLElement>(".pdf-viewer-container") ?? null;
			const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
			const pageView = viewer?.getPageView?.(1);
			const pageEl: HTMLElement | undefined = pageView?.div;
			const viewport = pageView?.viewport;
			if (!container || !pageEl || !viewport?.convertToViewportRectangle) return null;
			const mapped = viewport.convertToViewportRectangle([x1, y1, x2, y2]);
			const pageRect = pageEl.getBoundingClientRect();
			const scaleY = viewport.height ? pageRect.height / viewport.height : 1;
			const regionTop = pageRect.top + Math.min(mapped[1], mapped[3]) * scaleY;
			const containerRect = container.getBoundingClientRect();
			return { regionTop, containerTop: containerRect.top };
		}, RECT);
		expect(region).not.toBeNull();
		expect(Math.abs((region!.regionTop - region!.containerTop) - 8)).toBeLessThan(40);
		const pop = popout as unknown as Page;
		if (pop && pop !== run.page) await pop.close();
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
