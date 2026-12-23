import { expect, test, type Page } from "@playwright/test";
import { createPdfHighlight } from "commons/pdf/direct-edit";
import { launchObsidian, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";

async function hoverLink(page: Page, note: string, link: string): Promise<void> {
	await page.keyboard.up("Control").catch(() => undefined);
	await page.keyboard.press("Escape").catch(() => undefined);
	await expect.poll(() => page.locator(".popover.hover-popover").count(), { timeout: 5000 }).toBe(0);
	await page.evaluate(({ note, link }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === note);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const at = editor.getValue().indexOf(`[[${link}]]`);
		if (at < 0) throw new Error(`Missing link ${link}`);
		editor.setCursor(editor.offsetToPos(at + 4));
		editor.focus();
	}, { note, link });
	await page.mouse.move(1200, 700);
	await page.keyboard.down("Control");
}

async function openPdfPreview(page: Page, note: string, link: string): Promise<void> {
	await hoverLink(page, note, link);
	await expect(page.locator(".popover.hover-popover .pdf-viewer-container")).toHaveCount(1, { timeout: 12000 });
	await expect.poll(() => page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover");
		return !!pop && pop.classList.contains("commons-pdf-preview-enhanced") && !pop.classList.contains("commons-pdf-preview-pending");
	}), { timeout: 12000 }).toBe(true);
	await page.keyboard.press("Control+Enter");
	await page.keyboard.up("Control");
	await expect(page.locator(".popover.hover-popover .commons-peek-hint")).toBeVisible({ timeout: 5000 });
}

type PdfTarget = { name: string; link: string; kind: "shape" | "page" | "offset" | "search"; annotationId?: string };

function readPdf(page: Page, target: PdfTarget) {
	return page.evaluate(({ kind, annotationId }) => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const scroller = pop?.querySelector<HTMLElement>(".pdf-viewer-container");
		if (!pop || !scroller) return null;
		const viewer = (window as any).pdfPlus?.lib?.getPDFViewerChildAssociatedWithNode?.(scroller)?.pdfViewer?.pdfViewer;
		const box = (elements: Element[]) => {
			const rects = elements.map((element) => element.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
			if (!rects.length) return null;
			const left = Math.min(...rects.map((rect) => rect.left));
			const top = Math.min(...rects.map((rect) => rect.top));
			const right = Math.max(...rects.map((rect) => rect.right));
			const bottom = Math.max(...rects.map((rect) => rect.bottom));
			return { left, top, right, bottom, cx: (left + right) / 2, cy: (top + bottom) / 2 };
		};
		const scrollerRect = {
			left: scroller.getBoundingClientRect().left + scroller.clientLeft,
			top: scroller.getBoundingClientRect().top + scroller.clientTop,
			width: scroller.clientWidth,
			height: scroller.clientHeight,
		};
		const pageRect = pop.querySelector<HTMLElement>('.page[data-page-number="2"]')?.getBoundingClientRect();
		const landing = pop.querySelector<HTMLElement>(".commons-pdf-landing-marker")?.getBoundingClientRect();
		const shape = kind === "shape"
			? box(annotationId
				? [pop.querySelector(`section[data-annotation-id="${annotationId}"]`)!].filter(Boolean)
				: Array.from(pop.querySelectorAll(".textLayer .selected, path.commons-target-outline")))
			: kind === "search"
				? box(Array.from(pop.querySelectorAll(".textLayer .highlight.selected")))
				: null;
		return {
			scale: viewer?.currentScale as number | undefined,
			dx: shape ? shape.cx - (scrollerRect.left + scrollerRect.width / 2) : null,
			dy: shape ? shape.cy - (scrollerRect.top + scrollerRect.height / 2) : null,
			pageTop: pageRect ? pageRect.top - scrollerRect.top : null,
			landingTop: landing ? landing.top - scrollerRect.top : null,
			marker: pop.querySelectorAll(".commons-pdf-landing-marker").length,
		};
	}, { kind: target.kind, annotationId: target.annotationId });
}

async function readPdfSettled(page: Page, target: PdfTarget) {
	await page.waitForTimeout(650);
	return (await readPdf(page, target))!;
}

function expectCentered(state: { dx: number | null; dy: number | null }, label: string, tolerance = 5): void {
	expect(state.dx, `${label} horizontal center`).not.toBeNull();
	expect(state.dy, `${label} vertical center`).not.toBeNull();
	expect(Math.abs(state.dx ?? Number.POSITIVE_INFINITY), `${label} horizontal center ${JSON.stringify(state)}`).toBeLessThan(tolerance);
	expect(Math.abs(state.dy ?? Number.POSITIVE_INFINITY), `${label} vertical center ${JSON.stringify(state)}`).toBeLessThan(tolerance);
}

function expectSameAnchor(actual: { pageTop: number | null; landingTop: number | null }, baseline: { pageTop: number | null; landingTop: number | null }, kind: "page" | "offset", label: string): void {
	if (kind === "offset") {
		expect(actual.landingTop, `${label} landing marker`).not.toBeNull();
		expect(Math.abs((actual.landingTop ?? 0) - (baseline.landingTop ?? 0)), `${label} landing shift ${JSON.stringify({ actual, baseline })}`).toBeLessThan(3);
	} else {
		expect(actual.pageTop, `${label} page top`).not.toBeNull();
		expect(Math.abs((actual.pageTop ?? 0) - (baseline.pageTop ?? 0)), `${label} page shift ${JSON.stringify({ actual, baseline })}`).toBeLessThan(3);
	}
}

test("PDF preview zoom keeps every linked target anchored like the Markdown preview", async () => {
	test.setTimeout(300_000);
	const { bytes, id } = await createPdfHighlight(buildSyntheticPdf([
		[{ text: "PAGE ONE", x: 72, y: 700, size: 16 }],
		[{ text: "CENTER TARGET TEXT", x: 201, y: 400, size: 16 }],
		[{ text: "PAGE THREE", x: 72, y: 700, size: 16 }],
	]), {
		page: 2,
		rect: [240, 384, 360, 416],
		quads: [240, 416, 360, 416, 240, 384, 360, 384],
		selectedText: "CENTER TARGET TEXT",
		contents: "",
		color: [1, 0.73, 0.71],
	});
	const targets: PdfTarget[] = [
		{ name: "annotation", link: `zoom-targets.pdf#page=2&annotation=${id}`, kind: "shape", annotationId: id },
		{ name: "selection", link: "zoom-targets.pdf#page=2&selection=0,0,0,18", kind: "shape" },
		{ name: "rect", link: "zoom-targets.pdf#page=2&rect=240,380,360,420", kind: "shape" },
		{ name: "page", link: "zoom-targets.pdf#page=2", kind: "page" },
		{ name: "offset", link: "zoom-targets.pdf#page=2&offset=0,400,1", kind: "offset" },
		{ name: "search", link: "zoom-targets.pdf#page=2&search=CENTER%20TARGET%20TEXT", kind: "search" },
	];
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const { page } = run;
	try {
		await page.evaluate(async ({ data, targets }) => {
			const app = (window as any).app;
			await app.vault.createBinary("zoom-targets.pdf", Uint8Array.from(data).buffer);
			await app.vault.create("ZoomTargets.md", "# zoom targets\n\n" + targets.map(({ name, link }) => `[[${link}]] ${name}`).join("\n\n") + "\n");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("ZoomTargets.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { data: Array.from(bytes), targets });
		await expect.poll(() => page.evaluate(() => !!(window as any).app.metadataCache.getFirstLinkpathDest("zoom-targets.pdf", "ZoomTargets.md"))).toBe(true);
		for (const target of targets) {
			await openPdfPreview(page, "ZoomTargets.md", target.link);
			const baseline = await readPdfSettled(page, target);
			if (target.kind === "shape" || target.kind === "search") {
				expectCentered(baseline, `${target.name} initial`);
			} else {
				expect(target.kind === "offset" ? baseline.landingTop : baseline.pageTop, `${target.name} initial anchor`).not.toBeNull();
			}
			for (const [key, label] of [["=", "zoom in"], ["-", "zoom out"], ["0", "reset"], ["-", "zoom out below base"], ["0", "reset again"]] as const) {
				await page.keyboard.press(key);
				const state = await readPdfSettled(page, target);
				expect(state.scale, `${target.name} ${label} scale`).toBeGreaterThan(0);
				if (target.kind === "shape" || target.kind === "search") expectCentered(state, `${target.name} ${label}`);
				else expectSameAnchor(state, baseline, target.kind, `${target.name} ${label}`);
			}
			await page.keyboard.press("Escape");
			await expect.poll(() => page.locator(".popover.hover-popover").count()).toBe(0);
		}
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

type HtmlTarget = { name: string; link: string; selector: string };

function readHtml(page: Page, target: HtmlTarget) {
	return page.evaluate(({ selector }) => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const frame = pop?.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame");
		const doc = frame?.contentDocument;
		const win = frame?.contentWindow;
		const host = doc?.querySelector<HTMLElement>(selector);
		const panel = selector === "single-file-note" ? host?.shadowRoot?.querySelector<HTMLElement>(".note") : host;
		const rect = panel?.getBoundingClientRect();
		if (!doc || !win || !rect) return null;
		return {
			zoom: Number(doc.documentElement.dataset.hppZoom ?? 100),
			dx: rect.left + rect.width / 2 - win.innerWidth / 2,
			dy: rect.top + rect.height / 2 - win.innerHeight / 2,
			outline: !!doc.querySelector("path.commons-target-outline"),
		};
	}, { selector: target.selector });
}

async function openHtmlPreview(page: Page, note: string, link: string): Promise<void> {
	await hoverLink(page, note, link);
	await expect(page.locator(".popover.hover-popover iframe.hpp-html-preview-frame")).toHaveCount(1, { timeout: 12000 });
	await expect.poll(() => page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>(".popover.hover-popover iframe.hpp-html-preview-frame");
		const doc = frame?.contentDocument;
		return !!doc?.querySelector("path.commons-target-outline");
	}), { timeout: 12000 }).toBe(true);
	await page.keyboard.press("Control+Enter");
	await page.keyboard.up("Control");
	await expect(page.locator(".popover.hover-popover .commons-peek-hint")).toBeVisible({ timeout: 5000 });
	await page.waitForTimeout(400);
}

test("HTML preview zoom keeps highlight, quote and note targets centered", async () => {
	test.setTimeout(180_000);
	const cite = `https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="1"])`;
	const quoteSubpath = "#" + new URLSearchParams({
		q: "CENTER QUOTE TARGET",
		p: "Quote prefix ",
		s: " quote suffix",
	}).toString();
	const targets: HtmlTarget[] = [
		{ name: "highlight", link: "HtmlZoom.html#hl=zoomhl01", selector: '[data-singlefile-highlight-id="zoomhl01"]' },
		{ name: "quote", link: `HtmlZoom.html${quoteSubpath}`, selector: "#quote-target" },
		{ name: "note", link: "HtmlZoom.html#note=1", selector: "single-file-note" },
	];
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.evaluate(async ({ targets, cite }) => {
			const app = (window as any).app;
			const before = Array.from({ length: 60 }, (_, i) => `<p>Before paragraph ${i + 1} keeps every linked target well below the preview's first screen.</p>`).join("");
			const after = Array.from({ length: 60 }, (_, i) => `<p>After paragraph ${i + 1} leaves enough content below the targets for centering and zoom.</p>`).join("");
			const html = `<!doctype html><html><head><style>body{font-family:serif;font-size:16px;margin:0;padding:12px}single-file-note{position:absolute;top:0;left:0}.note{position:absolute;left:145px;top:1750px;width:160px;height:100px;background:#ffff7c;color:#000;box-shadow:0 2px 6px #0006}.note header{display:flex;justify-content:space-between}</style></head><body><h1>Zoom targets</h1>${before}<p style="text-align:center"><mark class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="zoomhl01">CENTER HIGHLIGHT TARGET</mark></p><p style="text-align:center">Quote prefix <span id="quote-target">CENTER QUOTE TARGET</span> quote suffix</p><single-file-note data-note-id="1"><template shadowrootmode="open"><style>.note{position:absolute;left:145px;top:1750px;width:160px;height:100px;background:#ffff7c;color:#000;box-shadow:0 2px 6px #0006}.note header{display:flex;justify-content:space-between}</style><div class="note note-yellow note-anchored"><header><img class="note-anchor"><img class="note-remove"></header><blockquote cite='${cite}'><textarea>NOTE TARGET TEXT</textarea></blockquote><div class="note-resize"></div></div></template></single-file-note>${after}</body></html>`;
			await app.vault.create("HtmlZoom.html", html);
			await app.vault.create("HtmlZoom.md", "# zoom targets\n\n" + targets.map(({ name, link }) => `[[${link}]] ${name}`).join("\n\n") + "\n");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("HtmlZoom.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { targets, cite });
		await expect.poll(() => page.evaluate(() => !!(window as any).app.metadataCache.getFirstLinkpathDest("HtmlZoom.html", "HtmlZoom.md"))).toBe(true);
		for (const target of targets) {
			await openHtmlPreview(page, "HtmlZoom.md", target.link);
			const baseline = (await readHtml(page, target))!;
			expect(baseline, `${target.name} initial state`).not.toBeNull();
			expect(baseline.outline, `${target.name} outlined`).toBe(true);
			expect(Math.abs(baseline.dx), `${target.name} initial horizontal center ${JSON.stringify(baseline)}`).toBeLessThan(12);
			expect(Math.abs(baseline.dy), `${target.name} initial vertical center ${JSON.stringify(baseline)}`).toBeLessThan(6);
			for (const key of ["=", "-", "0", "-", "0"]) {
				await page.keyboard.press(key);
				await page.waitForTimeout(450);
				const state = (await readHtml(page, target))!;
				expect(Math.abs(state.dx), `${target.name} zoom ${key} horizontal center ${JSON.stringify(state)}`).toBeLessThan(12);
				expect(Math.abs(state.dy), `${target.name} zoom ${key} vertical center ${JSON.stringify(state)}`).toBeLessThan(6);
			}
			await page.keyboard.press("Escape");
			await expect.poll(() => page.locator(".popover.hover-popover").count()).toBe(0);
		}
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
