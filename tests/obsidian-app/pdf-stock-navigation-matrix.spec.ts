import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "./shared";
import { inMatrix } from "./matrix";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_NAME = "Synthetic Report 2026.pdf";
const NOTE_NAME = "Synthetic Navigation.md";
const SEARCH_TEXT = "HIGHLIGHTED SENTENCE";
// Obsidian's selection= indices are PDF.js text items (data-idx), which skip line breaks.
const TEXT_ITEM = "4";
const RECT = [60, 180, 540, 420] as const;
const OFFSET = [72, 300, 1] as const;

type Kind = "page" | "selection" | "annotation" | "rectangle" | "offset";
type Trigger = "source click" | "reading click" | "keyboard peek";
type Syntax = "Markdown" | "wiki";

function hash(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function subpathFor(kind: Kind, annotation: string): string {
	const subpaths: Record<Kind, string> = {
		page: "page=2",
		selection: "page=2&selection=" + TEXT_ITEM + ",0," + TEXT_ITEM + ",20",
		annotation: "page=2&annotation=" + annotation,
		rectangle: "page=2&rect=" + RECT.join(","),
		offset: "page=2&offset=" + OFFSET.join(","),
	};
	return subpaths[kind];
}

async function seed(page: Page): Promise<string> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes, pdfName }) => {
		const app = (window as any).app;
		await app.vault.createBinary(pdfName, Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(pdfName), { eState: { subpath: "#page=2" } });
	}, { bytes: Array.from(pdf), pdfName: PDF_NAME });
	const result = await page.waitForFunction((text) => {
		const pageEl = document.querySelector<HTMLElement>(".pdf-viewer-container .page[data-page-number=\"2\"]");
		const spans = Array.from(pageEl?.querySelectorAll<HTMLElement>(".textLayer > span") ?? []);
		const annotation = pageEl?.querySelector<HTMLElement>("section.highlightAnnotation[data-annotation-id]");
		const rect = annotation?.getBoundingClientRect();
		if (!annotation?.dataset.annotationId || !rect || rect.width <= 1 || rect.height <= 1 || spans.length < 3) return null;
		const selected = spans.find((span) => span.textContent?.startsWith(text));
		return { id: annotation.dataset.annotationId, first: spans[0]?.textContent, item: selected?.dataset.idx };
	}, SEARCH_TEXT, { timeout: 20_000 }).then((handle) => handle.jsonValue());
	if (!result) throw new Error("Synthetic PDF target did not render");
	expect(result.first).toContain("SYNTHETIC PAGE 2");
	expect(result.item, "the selection link must name the synthetic text item").toBe(TEXT_ITEM);
	await page.evaluate(() => {
		for (const leaf of (window as any).app.workspace.getLeavesOfType("pdf")) leaf.detach();
	});
	await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").length)).toBe(0);
	return result.id;
}

async function openNote(page: Page, subpath: string, syntax: Syntax, trigger: Trigger): Promise<void> {
	const link = syntax === "wiki"
		? "[[" + PDF_NAME + "#" + subpath + "]]"
		: "[Target](Synthetic%20Report%202026.pdf#" + subpath + ")";
	await page.evaluate(async ({ note, link, trigger }) => {
		const app = (window as any).app;
		await app.vault.create(note, "# Navigation\n\n" + link + "\n");
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(note), { state: { mode: trigger === "reading click" ? "preview" : "source", source: true } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { note: NOTE_NAME, link, trigger });
	await expect.poll(() => page.evaluate(({ pdf, note }) => (window as any).app.metadataCache.getFirstLinkpathDest(pdf, note)?.path ?? null, { pdf: PDF_NAME, note: NOTE_NAME })).toBe(PDF_NAME);
	const state = await page.evaluate((note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === note);
		return { mode: leaf?.view?.getMode?.(), pdfLeaves: app.workspace.getLeavesOfType("pdf").length };
	}, NOTE_NAME);
	expect(state).toEqual({ mode: trigger === "reading click" ? "preview" : "source", pdfLeaves: 0 });
}

async function navigate(page: Page, trigger: Trigger, syntax: Syntax): Promise<void> {
	if (trigger === "reading click") {
		const link = page.locator(".markdown-reading-view a.internal-link, .markdown-preview-view a.internal-link").filter({ hasText: syntax === "wiki" ? PDF_NAME : "Target" }).first();
		await expect(link).toBeVisible();
		await link.click();
	} else if (trigger === "source click") {
		const link = syntax === "wiki"
			? page.locator(".markdown-source-view .cm-hmd-internal-link").filter({ hasText: PDF_NAME }).first()
			: page.locator(".markdown-source-view .cm-link").filter({ hasText: "Target" }).first();
		await expect(link).toBeVisible();
		await link.click({ modifiers: ["Control"] });
	} else {
		await page.evaluate(({ note, syntax }) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === note);
			if (!leaf) throw new Error("Navigation note is not open");
			app.workspace.setActiveLeaf(leaf, { focus: true });
			const editor = leaf.view.editor;
			const index = editor.getValue().indexOf(syntax === "wiki" ? "[[" : "[Target]");
			if (index < 0) throw new Error("Navigation link is missing");
			editor.setCursor(editor.offsetToPos(index + 3));
			editor.focus();
		}, { note: NOTE_NAME, syntax });
		await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
		await page.mouse.move(8, 8);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toHaveCount(1, { timeout: 12_000 });
		await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 15_000 });
		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(popover).toHaveClass(/commons-peek-pinned/);
		await expect.poll(() => popover.evaluate((element) => element.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("Enter");
		await expect(popover).toHaveCount(0);
	}
	await expect.poll(() => page.evaluate((pdf) => {
		const app = (window as any).app;
		return app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view?.file?.path === pdf).length;
	}, PDF_NAME), { timeout: 15_000 }).toBe(1);
}

async function inspect(page: Page, annotation: string, pageNumber = 2, searchText = SEARCH_TEXT) {
	return page.evaluate(({ pdf, annotation, rect, offset, searchText, pageNumber }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view?.file?.path === pdf);
		const root: HTMLElement | undefined = leaf?.view?.containerEl;
		const scroller = root?.querySelector<HTMLElement>(".pdf-viewer-container");
		const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
		const pageView = viewer?.getPageView?.(pageNumber - 1);
		const pageEl: HTMLElement | undefined = pageView?.div;
		const viewport = pageView?.viewport;
		const toRect = (r: DOMRect | undefined) => r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null;
		const pageRect = pageEl?.getBoundingClientRect();
		const containerRect = scroller?.getBoundingClientRect();
		const span = Array.from(pageEl?.querySelectorAll<HTMLElement>(".textLayer > span") ?? []).find((item) => item.textContent?.startsWith(searchText));
		const section = Array.from(pageEl?.querySelectorAll<HTMLElement>("section[data-annotation-id]") ?? []).find((item) => item.dataset.annotationId === annotation);
		let selectionRect: DOMRect | undefined;
		if (span) {
			// Highlighting splits the span into child nodes.
			const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
			const range = document.createRange();
			let remaining = searchText.length;
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const length = node.textContent?.length ?? 0;
				if (remaining === searchText.length) range.setStart(node, 0);
				if (length >= remaining) {
					range.setEnd(node, remaining);
					selectionRect = range.getBoundingClientRect();
					break;
				}
				remaining -= length;
			}
		}
		let region: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null = null;
		let point: { x: number; y: number } | null = null;
		if (pageRect && viewport?.width && viewport?.height && viewport.convertToViewportRectangle && viewport.convertToViewportPoint) {
			const scaleX = pageRect.width / viewport.width;
			const scaleY = pageRect.height / viewport.height;
			const mapped = viewport.convertToViewportRectangle(rect);
			const left = pageRect.left + Math.min(mapped[0], mapped[2]) * scaleX;
			const right = pageRect.left + Math.max(mapped[0], mapped[2]) * scaleX;
			const top = pageRect.top + Math.min(mapped[1], mapped[3]) * scaleY;
			const bottom = pageRect.top + Math.max(mapped[1], mapped[3]) * scaleY;
			region = { left, top, right, bottom, width: right - left, height: bottom - top };
			const mappedPoint = viewport.convertToViewportPoint(offset[0], offset[1]);
			point = { x: pageRect.left + mappedPoint[0] * scaleX, y: pageRect.top + mappedPoint[1] * scaleY };
		}
		const match = Array.from(pageEl?.querySelectorAll<HTMLElement>(".textLayer .highlight.selected") ?? []).find((item) => item.textContent?.includes(searchText));
		const selection = pageEl?.ownerDocument.getSelection();
		let selectedRange: DOMRect | undefined;
		if (selection && selection.rangeCount > 0 && selection.toString() === searchText && pageEl?.contains(selection.anchorNode)) selectedRange = selection.getRangeAt(0).getBoundingClientRect();
		const matchStyle = match ? getComputedStyle(match) : null;
		return {
			currentPage: viewer?.currentPageNumber ?? null,
			firstPage: toRect(viewer?.getPageView?.(0)?.div?.getBoundingClientRect()),
			visible: !!scroller && getComputedStyle(scroller).display !== "none" && getComputedStyle(scroller).visibility === "visible",
			scrollTop: scroller?.scrollTop ?? null,
			container: toRect(containerRect), page: toRect(pageRect), selection: toRect(selectionRect),
			selectionText: span?.textContent ?? null, annotation: toRect(section?.getBoundingClientRect()), region, point,
			match: toRect(match?.getBoundingClientRect()), matchText: match?.textContent ?? null, selectedRange: toRect(selectedRange),
			matchVisible: !!matchStyle && matchStyle.display !== "none" && matchStyle.visibility === "visible" && Number(matchStyle.opacity) > 0,
		};
	}, { pdf: PDF_NAME, annotation, rect: RECT, offset: OFFSET, searchText, pageNumber });
}

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function intersects(target: Rect | null, viewport: Rect | null): boolean {
	return !!target && !!viewport && target.width > 1 && target.height > 1 && target.right > viewport.left && target.left < viewport.right && target.bottom > viewport.top && target.top < viewport.bottom;
}

// Click navigation centers linked fragments (commons Stage 13 contract).
function centered(target: Rect | null, viewport: Rect | null): boolean {
	return intersects(target, viewport) && Math.abs((target!.top + target!.bottom) / 2 - (viewport!.top + viewport!.bottom) / 2) < 15;
}

async function assertLanding(page: Page, kind: Kind, annotation: string): Promise<void> {
	await expect.poll(async () => (await inspect(page, annotation)).currentPage, { timeout: 15_000 }).toBe(2);
	await expect.poll(async () => {
		const state = await inspect(page, annotation);
		if (!state.visible || !intersects(state.page, state.container)) return false;
		if (kind === "selection") return state.selectionText?.startsWith(SEARCH_TEXT) === true && centered(state.selection, state.container);
		if (kind === "annotation") return centered(state.annotation, state.container);
		if (kind === "rectangle") return centered(state.region, state.container);
		if (kind === "offset") return !!state.point && !!state.container && Math.abs(state.point.y - state.container.top) < 50 && state.point.x >= state.container.left - 50 && state.point.x <= state.container.right;
		return true;
	}, { timeout: 15_000, message: kind + " must land on its visible target, not just page 2" }).toBe(true);
	const state = await inspect(page, annotation);
	expect(state.container).not.toBeNull();
	expect(state.container!.width).toBeGreaterThan(100);
	expect(state.container!.height).toBeGreaterThan(100);
	expect(state.scrollTop).not.toBeNull();
	expect(state.scrollTop!).toBeGreaterThan(0);
	if (kind === "rectangle") {
		const usable = Math.min(state.container!.width - 16, (state.container!.height - 16) * state.region!.width / state.region!.height);
		expect(state.region!.width / usable, "opened rectangle fits the available viewer at readable scale").toBeGreaterThan(0.93);
	}
}

for (const [s, syntax] of (["Markdown", "wiki"] as const).entries()) {
	for (const [t, trigger] of (["source click", "reading click", "keyboard peek"] as const).entries()) {
		for (const [k, kind] of (["page", "selection", "annotation", "rectangle", "offset"] as const).entries()) {
			if (!inMatrix(s, t, k)) continue;
			test("stock PDF navigation: " + syntax + " " + trigger + " " + kind, async ({ launch }) => {
				test.setTimeout(90_000);
				const bundleHash = hash(join(STEADY_LINKS_REPO, "main.js"));
				const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
				const page = run.page;
				try {
					expect(hash(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(bundleHash);
					expect(existsSync(join(run.vault, ".obsidian", "plugins", "pdf-plus"))).toBe(false);
					expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
					const annotation = await seed(page);
					await openNote(page, subpathFor(kind, annotation), syntax, trigger);
					await navigate(page, trigger, syntax);
					await assertLanding(page, kind, annotation);
					expect(run.errors).toEqual([]);
					expect(hash(join(STEADY_LINKS_REPO, "main.js")), "bundle must not change during a case").toBe(bundleHash);
				} finally {
					await page.keyboard.up("Control").catch(() => undefined);
					await run.close();
				}
			});
		}
	}
}

test("stock PDF search resolves a known-present match or explicitly falls back to page 1", async ({ launch }) => {
	test.setTimeout(90_000);
	const bundleHash = hash(join(STEADY_LINKS_REPO, "main.js"));
	const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		expect(hash(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(bundleHash);
		expect(existsSync(join(run.vault, ".obsidian", "plugins", "pdf-plus"))).toBe(false);
		expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
		const annotation = await seed(page);
		await openNote(page, "search=" + encodeURIComponent("SYNTHETIC PAGE 3"), "wiki", "reading click");
		await navigate(page, "reading click", "wiki");
		await expect.poll(async () => {
			const state = await inspect(page, annotation, 3, "SYNTHETIC PAGE 3");
			const match = state.currentPage === 3 && ((state.matchText === "SYNTHETIC PAGE 3" && state.matchVisible && intersects(state.match, state.container)) || intersects(state.selectedRange, state.container));
			const fallback = state.currentPage === 1 && state.visible && intersects(state.firstPage, state.container) && state.scrollTop !== null && state.scrollTop < 100;
			return match || fallback;
		}, { timeout: 15_000, message: "search must show the known match or fall back to the start of the document" }).toBe(true);
		expect(run.errors).toEqual([]);
		expect(hash(join(STEADY_LINKS_REPO, "main.js")), "bundle must not change during the case").toBe(bundleHash);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
