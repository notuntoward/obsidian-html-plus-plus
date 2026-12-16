import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { launchObsidian } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_NAME = "Synthetic Popout.pdf";
const NOTE_NAME = "Synthetic Popout Links.md";
const RECT = [60, 180, 540, 420] as const;

type Kind = "rectangle" | "annotation";
type Trigger = "keyboard" | "hover";

function hash(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function seed(page: Page): Promise<string> {
	const { pdf, highlightText } = samplePdf();
	await page.evaluate(async ({ pdfName, bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary(pdfName, Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(pdfName), { eState: { subpath: "#page=2" } });
	}, { pdfName: PDF_NAME, bytes: Array.from(pdf) });
	const fixture = await page.waitForFunction((text) => {
		const pageEl = document.querySelector<HTMLElement>(".pdf-viewer-container .page[data-page-number=\"2\"]");
		const annotation = pageEl?.querySelector<HTMLElement>("section.highlightAnnotation[data-annotation-id]");
		const rect = annotation?.getBoundingClientRect();
		const content = pageEl?.querySelector(".textLayer")?.textContent ?? "";
		return annotation?.dataset.annotationId && rect && rect.width > 1 && rect.height > 1 && content.includes(text)
			? { id: annotation.dataset.annotationId, content }
			: null;
	}, highlightText, { timeout: 20_000 }).then((value) => value.jsonValue());
	if (!fixture) throw new Error("Synthetic page 2 text and annotation did not render");
	expect(fixture.content).toContain("SYNTHETIC PAGE 2");
	await page.evaluate(() => {
		for (const leaf of (window as any).app.workspace.getLeavesOfType("pdf")) leaf.detach();
	});
	return fixture.id;
}

async function openPopout(main: Page, kind: Kind, trigger: Trigger, annotation: string): Promise<Page> {
	const subpath = kind === "rectangle" ? "rect=" + RECT.join(",") : "annotation=" + annotation;
	const link = "[[" + PDF_NAME + "#page=2&" + subpath + "]]";
	await main.evaluate(async ({ note, pdfName, link, mode }) => {
		const app = (window as any).app;
		await app.vault.create(note, "# Synthetic pop-out\n\n" + link + "\n");
		if (app.metadataCache.getFirstLinkpathDest(pdfName, note)?.path !== pdfName) throw new Error("Synthetic PDF link does not resolve");
		const leaf = app.workspace.getLeaf("window");
		await leaf.openFile(app.vault.getFileByPath(note), { state: { mode } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { note: NOTE_NAME, pdfName: PDF_NAME, link, mode: trigger === "keyboard" ? "source" : "preview" });
	let popout: Page | undefined;
	await expect.poll(async () => {
		for (const candidate of main.context().pages()) {
			if (candidate === main || candidate.isClosed()) continue;
			const matches = await candidate.evaluate((note) => {
				const app = (window as any).app;
				const leaf = app?.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === note && item.view.containerEl.ownerDocument === document);
				return !!leaf;
			}, NOTE_NAME).catch(() => false);
			if (matches) { popout = candidate; return true; }
		}
		return false;
	}, { timeout: 15_000 }).toBe(true);
	if (!popout) throw new Error("Disposable pop-out was not found");
	await popout.bringToFront();
	const mode = await popout.evaluate((note) => {
		const app = (window as any).app;
		return app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === note && leaf.view.containerEl.ownerDocument === document)?.view.getMode();
	}, NOTE_NAME);
	expect(mode).toBe(trigger === "keyboard" ? "source" : "preview");
	return popout;
}

async function triggerPreview(page: Page, trigger: Trigger): Promise<void> {
	await page.mouse.move(8, 8);
	if (trigger === "keyboard") {
		const link = page.locator(".markdown-source-view .cm-hmd-internal-link").filter({ hasText: PDF_NAME }).first();
		await expect(link).toBeVisible();
		const line = page.locator(".markdown-source-view .cm-line").filter({ hasText: PDF_NAME }).first();
		const box = await line.boundingBox();
		expect(box).not.toBeNull();
		await line.click({ position: { x: box!.width - 8, y: box!.height / 2 } });
		await page.keyboard.press("ArrowLeft");
		await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
		const cursor = await page.evaluate((note) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === note && item.view.containerEl.ownerDocument === document);
			const editor = leaf?.view.editor;
			if (!editor) return null;
			const offset = editor.posToOffset(editor.getCursor());
			const value = editor.getValue();
			const start = value.indexOf("[[Synthetic Popout.pdf");
			const end = value.indexOf("]]", start);
			return { offset, start, end };
		}, NOTE_NAME);
		expect(cursor).not.toBeNull();
		expect(cursor!.offset).toBeGreaterThan(cursor!.start);
		expect(cursor!.offset).toBeLessThan(cursor!.end + 2);
		await page.mouse.move(8, 8);
		await page.keyboard.down("Control");
	} else {
		const link = page.locator(".markdown-reading-view a.internal-link").filter({ hasText: PDF_NAME }).first();
		await expect(link).toBeVisible();
		await page.keyboard.down("Control");
		await link.hover();
	}
}

async function previewState(page: Page, kind: Kind, annotationId: string) {
	return page.evaluate(({ kind, annotationId, targetRect }) => {
		const popover = document.querySelector<HTMLElement>(".popover.hover-popover");
		const viewer = popover?.querySelector<HTMLElement>(".pdf-viewer-container");
		const targetPage = popover?.querySelector<HTMLElement>(".page[data-page-number=\"2\"]");
		const outline = targetPage?.querySelector<SVGPathElement>("path.commons-target-outline") ?? popover?.querySelector<SVGPathElement>("path.commons-target-outline");
		const annotation = targetPage?.querySelector<HTMLElement>("section.highlightAnnotation[data-annotation-id]");
		const rect = (element: Element | null | undefined) => {
			if (!element) return null;
			const r = element.getBoundingClientRect();
			return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
		};
		const canvas = targetPage?.querySelector<HTMLCanvasElement>("canvas");
		const context = canvas?.getContext("2d");
		let colored = 0;
		if (canvas && context && canvas.width && canvas.height) {
			const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
			for (let i = 0; i < pixels.length; i += 64) {
				if (pixels[i] > 220 && pixels[i + 1] > 150 && pixels[i + 1] < 230 && pixels[i + 2] > 150 && pixels[i + 2] < 230 && pixels[i + 3] > 200) colored++;
			}
		}
		const pageBox = targetPage?.getBoundingClientRect();
		const viewportBox = viewer?.getBoundingClientRect();
		const outlineBox = outline?.getBoundingClientRect();
		const annotationIdMatches = annotation?.dataset.annotationId === annotationId;
		const expected = kind === "annotation" ? annotation?.getBoundingClientRect() : pageBox ? { left: pageBox.left + pageBox.width * targetRect[0] / 595, right: pageBox.left + pageBox.width * targetRect[2] / 595, top: pageBox.top + pageBox.height * (842 - targetRect[3]) / 842, bottom: pageBox.top + pageBox.height * (842 - targetRect[1]) / 842 } : null;
		const intersects = (a: { left: number; right: number; top: number; bottom: number } | null | undefined, b: { left: number; right: number; top: number; bottom: number } | null | undefined) => !!a && !!b && a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
		const style = outline ? getComputedStyle(outline) : null;
		const own = (element: Element | null | undefined) => !!element && element.ownerDocument === document && element.ownerDocument.defaultView === window;
		const button = popover?.querySelector<HTMLButtonElement>("button.commons-preview-open");
		return {
			owner: own(popover) && own(viewer) && own(outline) && own(button),
			colored,
			geometryReady: !!outlineBox && outlineBox.width > 10 && outlineBox.height > 3 && intersects(outlineBox, viewportBox) && intersects(outlineBox, expected) && (kind !== "annotation" || annotationIdMatches),
			isPopout: !!window.opener && window.opener !== window,
			header: popover?.querySelector(".commons-preview-path")?.textContent ?? null,
			buttonLabel: button?.getAttribute("aria-label") ?? null,
			viewerVisible: !!viewer && getComputedStyle(viewer).visibility === "visible" && getComputedStyle(viewer).display !== "none",
			outlinePainted: !!style && style.visibility === "visible" && style.display !== "none" && Number(style.opacity) > 0 && style.stroke !== "none" && parseFloat(style.strokeWidth) > 0,
			viewer: rect(viewer), page: rect(targetPage), outline: rect(outline), annotation: rect(annotation),
		};
	}, { kind, annotationId, targetRect: RECT });
}

async function assertPreview(main: Page, page: Page, kind: Kind, annotationId: string): Promise<void> {
	const popover = page.locator(".popover.hover-popover");
	await expect(popover).toHaveCount(1, { timeout: 12_000 });
	await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 15_000 });
	await expect.poll(async () => (await previewState(page, kind, annotationId)).outlinePainted, { timeout: 15_000 }).toBe(true);
	await expect.poll(async () => (await previewState(page, kind, annotationId)).colored, { timeout: 15_000 }).toBeGreaterThan(100);
	await expect.poll(async () => (await previewState(page, kind, annotationId)).geometryReady, { timeout: 15_000 }).toBe(true);
	await expect(page.locator("button.commons-preview-open")).toBeVisible();
	await expect(main.locator(".popover.hover-popover")).toHaveCount(0);
	let total = 0;
	for (const candidate of page.context().pages()) total += await candidate.locator(".popover.hover-popover").count();
	expect(total, "exactly one preview across the disposable instance").toBe(1);
	const state = await previewState(page, kind, annotationId);
	expect(state).toMatchObject({ owner: true, isPopout: true, header: PDF_NAME, buttonLabel: "Open link", viewerVisible: true, outlinePainted: true });
	expect(state.viewer).not.toBeNull();
	expect(state.page).not.toBeNull();
	expect(state.outline).not.toBeNull();
	const viewport = state.viewer!;
	const outline = state.outline!;
	const target = kind === "annotation" ? state.annotation : {
		left: state.page!.left + state.page!.width * RECT[0] / 595,
		right: state.page!.left + state.page!.width * RECT[2] / 595,
		top: state.page!.top + state.page!.height * (842 - RECT[3]) / 842,
		bottom: state.page!.top + state.page!.height * (842 - RECT[1]) / 842,
	};
	expect(target).not.toBeNull();
	expect(outline.width).toBeGreaterThan(10);
	expect(outline.height).toBeGreaterThan(3);
	expect(outline.right).toBeGreaterThan(viewport.left);
	expect(outline.left).toBeLessThan(viewport.right);
	expect(outline.bottom).toBeGreaterThan(viewport.top);
	expect(outline.top).toBeLessThan(viewport.bottom);
	expect(outline.right).toBeGreaterThan(target!.left);
	expect(outline.left).toBeLessThan(target!.right);
	expect(outline.bottom).toBeGreaterThan(target!.top);
	expect(outline.top).toBeLessThan(target!.bottom);
}

for (const kind of ["rectangle", "annotation"] as const) {
	for (const trigger of ["keyboard", "hover"] as const) {
		test("stock pop-out " + kind + " " + trigger + " preview pins and dismisses", async () => {
			test.setTimeout(90_000);
			const bundleHash = hash(join(STEADY_LINKS_REPO, "main.js"));
			const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
			let page: Page | undefined;
			try {
				expect(hash(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(bundleHash);
				expect(existsSync(join(run.vault, ".obsidian", "plugins", "pdf-plus"))).toBe(false);
				expect(await run.page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
				const annotation = await seed(run.page);
				page = await openPopout(run.page, kind, trigger, annotation);
				expect(await run.page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").length)).toBe(0);
				await triggerPreview(page, trigger);
				await assertPreview(run.page, page, kind, annotation);
				await page.keyboard.press("Control+Enter");
				await page.keyboard.up("Control");
				const popover = page.locator(".popover.hover-popover");
				await expect(popover).toHaveClass(/commons-peek-pinned/);
				await expect.poll(() => page!.evaluate(() => !!document.activeElement?.closest(".popover.hover-popover"))).toBe(true);
				await expect(run.page.locator(".popover.hover-popover")).toHaveCount(0);
				await page.keyboard.press("Escape");
				await expect(popover).toHaveCount(0);
				if (trigger === "keyboard") {
					await expect.poll(() => page!.evaluate(() => !!document.activeElement?.closest(".markdown-source-view .cm-editor")), { message: "focus returns to the pop-out editor" }).toBe(true);
				} else {
					await expect.poll(() => page!.evaluate(() => !!document.activeElement?.matches(".markdown-reading-view a.internal-link")), { message: "focus returns to the pop-out link" }).toBe(true);
				}
				expect(await run.page.locator(".popover.hover-popover").count()).toBe(0);
				expect(await run.page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").length)).toBe(0);
				expect(run.errors).toEqual([]);
				expect(hash(join(STEADY_LINKS_REPO, "main.js"))).toBe(bundleHash);
			} finally {
				if (page && !page.isClosed()) await page.keyboard.up("Control").catch(() => undefined);
				await run.close();
			}
		});
	}
}

test("stock pop-out rectangle keyboard preview open button opens the linked PDF", async () => {
	test.setTimeout(90_000);
	const bundleHash = hash(join(STEADY_LINKS_REPO, "main.js"));
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	let page: Page | undefined;
	try {
		expect(hash(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(bundleHash);
		expect(existsSync(join(run.vault, ".obsidian", "plugins", "pdf-plus"))).toBe(false);
		expect(await run.page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
		const annotation = await seed(run.page);
		page = await openPopout(run.page, "rectangle", "keyboard", annotation);
		await triggerPreview(page, "keyboard");
		await assertPreview(run.page, page, "rectangle", annotation);
		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(page.locator(".popover.hover-popover")).toHaveClass(/commons-peek-pinned/);
		await page.locator("button.commons-preview-open").click({ timeout: 10000 });
		await expect.poll(() => run.page.evaluate((name) => {
			const app = (window as any).app;
			return app.workspace.getLeavesOfType("pdf").filter((leaf: any) => leaf.view?.file?.path === name).length;
		}, PDF_NAME), { timeout: 15_000 }).toBe(1);
		await expect.poll(() => page!.evaluate((name) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view?.file?.path === name);
			const viewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
			return {
				owner: leaf?.view?.containerEl?.ownerDocument === document,
				active: app.workspace.activeLeaf === leaf,
				currentPage: viewer?.currentPageNumber ?? null,
			};
		}, PDF_NAME), { timeout: 15_000 }).toEqual({ owner: true, active: true, currentPage: 2 });
		await expect(page.locator(".popover.hover-popover")).toHaveCount(0);
		await expect(run.page.locator(".popover.hover-popover")).toHaveCount(0);
		expect(run.errors).toEqual([]);
		expect(hash(join(STEADY_LINKS_REPO, "main.js"))).toBe(bundleHash);
	} finally {
		if (page && !page.isClosed()) await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
