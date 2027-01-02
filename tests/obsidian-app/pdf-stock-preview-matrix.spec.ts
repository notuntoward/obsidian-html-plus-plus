import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "./shared";
import { inMatrix } from "./matrix";
import { buildSyntheticPdf, samplePdf } from "./fixtures/build-synthetic-pdf";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_NAME = "Synthetic Report 2026.pdf";
const NOTE_NAME = "Synthetic PDF Links.md";
const SEARCH_TEXT = "HIGHLIGHTED SENTENCE";
const RECT = [60, 180, 540, 420] as const;

type Kind = "page" | "selection" | "rectangle" | "offset" | "annotation" | "search";
type Syntax = "Markdown" | "wiki";
type Trigger = "keyboard" | "hover";

function hash(path: string): string {
	return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function linkFor(kind: Kind, syntax: Syntax, annotation: string): string {
	const subpaths: Record<Kind, string> = {
		page: "page=2",
		// Obsidian's selection= indices are PDF.js text items (data-idx), which skip line breaks.
		selection: "page=2&selection=4,0,4,20",
		rectangle: "page=2&rect=" + RECT.join(","),
		offset: "page=2&offset=0,300,1",
		annotation: "page=2&annotation=" + annotation,
		search: "page=2&search=" + encodeURIComponent(SEARCH_TEXT),
	};
	return syntax === "Markdown"
		? "[Target](Synthetic%20Report%202026.pdf#" + subpaths[kind] + ")"
		: "[[" + PDF_NAME + "#" + subpaths[kind] + "]]";
}

async function seed(page: Page): Promise<string> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes, pdfName }) => {
		const app = (window as any).app;
		await app.vault.createBinary(pdfName, Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(pdfName), { eState: { subpath: "#page=2" } });
	}, { bytes: Array.from(pdf), pdfName: PDF_NAME });
	const info = await page.waitForFunction((text) => {
		const pageEl = document.querySelector<HTMLElement>(".pdf-viewer-container .page[data-page-number=\"2\"]");
		const spans = Array.from(pageEl?.querySelectorAll<HTMLElement>(".textLayer > span") ?? []);
		const annotation = pageEl?.querySelector<HTMLElement>("section.highlightAnnotation[data-annotation-id]");
		const rect = annotation?.getBoundingClientRect();
		if (!annotation || !rect || rect.width <= 1 || rect.height <= 1 || spans.length < 3) return null;
		return { id: annotation.dataset.annotationId, spans: spans.map((span) => span.textContent), item: spans.find((span) => span.textContent?.includes(text))?.dataset.idx };
	}, SEARCH_TEXT, { timeout: 20_000 }).then((value) => value.jsonValue());
	if (!info) throw new Error("Synthetic PDF page 2 did not render its text and annotation");
	expect(info.item, "the selection link must name the synthetic highlighted sentence").toBe("4");
	expect(info.spans[0]).toContain("SYNTHETIC PAGE 2");
	expect(info.id).toBeTruthy();
	await page.evaluate(() => {
		for (const leaf of (window as any).app.workspace.getLeavesOfType("pdf")) leaf.detach();
	});
	return info.id!;
}

async function openNote(page: Page, link: string, trigger: Trigger, openPdfLeaves = 0): Promise<void> {
	await page.evaluate(async ({ noteName, link, mode }) => {
		const app = (window as any).app;
		await app.vault.create(noteName, ["# Synthetic PDF links", "", "| Link | Kind |", "| --- | --- |", "| " + link + " | target |", ""].join("\n"));
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(noteName), { state: { mode } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const trace: Array<{ linktext: string; tag: string; inEditor: boolean }> = [];
		app.workspace.on("hover-link", (data: any) => trace.push({
			linktext: String(data?.linktext ?? ""),
			tag: String(data?.targetEl?.tagName ?? ""),
			inEditor: !!data?.targetEl?.closest?.(".cm-editor"),
		}));
		(window as any).__stockPdfTrace = trace;
	}, { noteName: NOTE_NAME, link, mode: trigger === "keyboard" ? "source" : "preview" });
	const conditions = await page.evaluate(({ pdfName, noteName }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((item: any) => item.view?.file?.path === noteName);
		return { resolved: app.metadataCache.getFirstLinkpathDest(pdfName, noteName)?.path, mode: leaf?.view?.getMode?.(), openPdfLeaves: app.workspace.getLeavesOfType("pdf").length };
	}, { pdfName: PDF_NAME, noteName: NOTE_NAME });
	expect(conditions).toEqual({ resolved: PDF_NAME, mode: trigger === "keyboard" ? "source" : "preview", openPdfLeaves });
}

async function triggerPreview(page: Page, trigger: Trigger, syntax: Syntax): Promise<void> {
	if (trigger === "keyboard") {
		const cell = page.locator(".cm-table-widget tbody td").first();
		const box = await cell.boundingBox();
		expect(box).not.toBeNull();
		await cell.click({ position: { x: box!.width - 8, y: box!.height / 2 } });
		await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-table-widget .cm-editor"))).toBe(true);
		await page.keyboard.press("ArrowLeft");
		const activeText = await page.evaluate(() => document.activeElement?.textContent ?? "");
		if (syntax === "Markdown") expect(activeText).toBe("Target");
		else expect(activeText).toContain(PDF_NAME + "#page=2");
		await page.mouse.move(8, 8);
		await page.keyboard.down("Control");
	} else {
		const link = page.locator(".markdown-reading-view a.internal-link").filter({ hasText: syntax === "Markdown" ? "Target" : PDF_NAME }).first();
		await expect(link).toBeVisible();
		await page.mouse.move(8, 8);
		await page.keyboard.down("Control");
		await link.hover();
	}
}

async function inspect(page: Page) {
	return page.evaluate(() => {
		const pop = document.querySelector<HTMLElement>(".popover.hover-popover");
		const scroller = pop?.querySelector<HTMLElement>(".pdf-viewer-container");
		const viewport = scroller?.getBoundingClientRect();
		const pages = Array.from(pop?.querySelectorAll<HTMLElement>(".page[data-page-number]") ?? []);
		const center = viewport ? viewport.top + viewport.height / 2 : 0;
		const nearest = pages.reduce<HTMLElement | null>((best, element) => {
			const rect = element.getBoundingClientRect();
			const old = best?.getBoundingClientRect();
			return !old || Math.abs(rect.top + rect.height / 2 - center) < Math.abs(old.top + old.height / 2 - center) ? element : best;
		}, null);
		const targetPage = pop?.querySelector<HTMLElement>(".page[data-page-number=\"2\"]");
		const pageRect = targetPage?.getBoundingClientRect();
		const canvas = targetPage?.querySelector<HTMLCanvasElement>("canvas");
		const ctx = canvas?.getContext("2d");
		let colored = 0;
		if (canvas && ctx && canvas.width && canvas.height) {
			const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			for (let i = 0; i < pixels.length; i += 64) {
				if (pixels[i] > 220 && pixels[i + 1] > 150 && pixels[i + 1] < 230 && pixels[i + 2] > 150 && pixels[i + 2] < 230 && pixels[i + 3] > 200) colored++;
			}
		}
		const outline = pop?.querySelector<SVGPathElement>("path.commons-target-outline");
		const outlineRect = outline?.getBoundingClientRect();
		const outlineStyle = outline ? getComputedStyle(outline) : null;
		const text = Array.from(targetPage?.querySelectorAll<HTMLElement>(".textLayer > span") ?? []).find((span) => span.textContent?.includes("HIGHLIGHTED SENTENCE"));
		let selectedText: DOMRect | undefined;
		if (text) {
			// Highlighting splits the span into child nodes.
			const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
			const range = document.createRange();
			let remaining = 20;
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const length = node.textContent?.length ?? 0;
				if (remaining === 20) range.setStart(node, 0);
				if (length >= remaining) {
					range.setEnd(node, remaining);
					selectedText = range.getBoundingClientRect();
					break;
				}
				remaining -= length;
			}
		}
		const annotation = targetPage?.querySelector<HTMLElement>("section.highlightAnnotation[data-annotation-id]");
		const toRect = (r: DOMRect | undefined) => r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null;
		return {
			header: pop?.querySelector(".commons-preview-path")?.textContent ?? null,
			open: !!pop?.querySelector("button.commons-preview-open"),
			centeredPage: nearest?.dataset.pageNumber ?? null,
			visible: !!scroller && getComputedStyle(scroller).visibility === "visible" && getComputedStyle(scroller).display !== "none",
			viewport: toRect(viewport), page: toRect(pageRect), colored,
			outline: toRect(outlineRect), text: toRect(text?.getBoundingClientRect()), selectedText: toRect(selectedText), annotation: toRect(annotation?.getBoundingClientRect()),
			outlinePainted: !!outlineStyle && outlineStyle.visibility === "visible" && outlineStyle.display !== "none" && Number(outlineStyle.opacity) > 0 && outlineStyle.stroke !== "none" && parseFloat(outlineStyle.strokeWidth) > 0,
			trace: (window as any).__stockPdfTrace as Array<{ linktext: string; tag: string; inEditor: boolean }>,
		};
	});
}

for (const [s, syntax] of (["Markdown", "wiki"] as const).entries()) {
	for (const [t, trigger] of (["keyboard", "hover"] as const).entries()) {
		for (const [k, kind] of (["page", "selection", "rectangle", "offset", "annotation", "search"] as const).entries()) {
			if (!inMatrix(s, t, k)) continue;
			test("stock " + syntax + " " + trigger + " " + kind + " preview", async ({ launch }) => {
				test.setTimeout(90_000);
				const bundleHash = hash(join(STEADY_LINKS_REPO, "main.js"));
				const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
				const page = run.page;
				try {
					expect(hash(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(bundleHash);
					expect(existsSync(join(run.vault, ".obsidian", "plugins", "pdf-plus"))).toBe(false);
					expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
					const annotation = await seed(page);
					await openNote(page, linkFor(kind, syntax, annotation), trigger);
					await triggerPreview(page, trigger, syntax);
					const popover = page.locator(".popover.hover-popover");
					await expect(popover).toHaveCount(1, { timeout: 12_000 });
					await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 15_000 });
					await expect.poll(async () => (await inspect(page)).colored, { timeout: 15_000 }).toBeGreaterThan(100);
					await expect.poll(async () => (await inspect(page)).centeredPage, { timeout: 12_000 }).toBe("2");
					if (["selection", "rectangle", "annotation"].includes(kind)) {
						await expect.poll(async () => (await inspect(page)).outlinePainted, { timeout: 12_000 }).toBe(true);
					}
					const state = await inspect(page);
					expect(state).toMatchObject({ header: PDF_NAME, open: true, centeredPage: "2", visible: true });
					expect(state.viewport!.width).toBeGreaterThan(100);
					expect(state.viewport!.height).toBeGreaterThan(100);
					expect(state.page!.bottom).toBeGreaterThan(state.viewport!.top);
					expect(state.page!.top).toBeLessThan(state.viewport!.bottom);
					if (kind === "offset") {
						const targetY = state.page!.top + state.page!.height * (842 - 300) / 842;
						expect(Math.abs(targetY - state.viewport!.top - 8), "saved point sits near the preview top").toBeLessThan(12);
					}
					if (kind === "selection" || kind === "annotation" || kind === "rectangle") {
						const outline = state.outline!;
						expect(outline.width).toBeGreaterThan(10);
						expect(outline.height).toBeGreaterThan(3);
						expect(outline.right).toBeGreaterThan(state.viewport!.left);
						expect(outline.left).toBeLessThan(state.viewport!.right);
						expect(outline.bottom).toBeGreaterThan(state.viewport!.top);
						expect(outline.top).toBeLessThan(state.viewport!.bottom);
						const target = kind === "selection" ? state.selectedText! : kind === "annotation" ? state.annotation! : {
							left: state.page!.left + state.page!.width * RECT[0] / 595,
							right: state.page!.left + state.page!.width * RECT[2] / 595,
							top: state.page!.top + state.page!.height * (842 - RECT[3]) / 842,
							bottom: state.page!.top + state.page!.height * (842 - RECT[1]) / 842,
						};
						expect(outline.right).toBeGreaterThan(target.left);
						expect(outline.left).toBeLessThan(target.right);
						expect(outline.bottom).toBeGreaterThan(target.top);
						expect(outline.top).toBeLessThan(target.bottom);
						if (kind === "selection") {
							expect(Math.abs(outline.left - target.left)).toBeLessThan(8);
							expect(Math.abs(outline.right - target.right)).toBeLessThan(8);
							expect(Math.abs(outline.top - target.top)).toBeLessThan(20);
							expect(Math.abs(outline.bottom - target.bottom)).toBeLessThan(20);
						}
					} else {
						expect(state.outline).toBeNull();
					}
					expect(state.trace.some((entry) => entry.linktext.includes("page=2") && (trigger === "keyboard" ? entry.inEditor : entry.tag === "A" && !entry.inEditor))).toBe(true);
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

for (const [number, y] of [[3, 600], [4, 400]] as const) {
	test("table offset on page " + number + " previews the point near the top and preserves the full-viewer XYZ destination", async ({ launch }) => {
		test.setTimeout(60_000);
		const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
		const page = run.page;
		try {
			expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
			const pdf = buildSyntheticPdf(Array.from({ length: 8 }, (_, index) => [
				{ text: "PAGE " + (index + 1) + " TOP", x: 56, y: 790, size: 28 },
				{ text: "LINKED POSITION " + (index + 1), x: 56, y: index === 2 ? 600 : 400, size: 22 },
			]), {}, [1, 0.9, 0.8]);
			await page.evaluate(async ({ bytes, name }) => {
				await (window as any).app.vault.createBinary(name, Uint8Array.from(bytes).buffer);
			}, { bytes: Array.from(pdf), name: PDF_NAME });
			await openNote(page, "[Target](Synthetic%20Report%202026.pdf#page=" + number + "&offset=56," + y + ",1)", "keyboard");
			await triggerPreview(page, "keyboard", "Markdown");
			const pop = page.locator(".popover.hover-popover");
			await expect(pop).toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 12_000 });
			await expect.poll(() => pop.evaluate((root, { number, y }) => {
				const scroller = root.querySelector(".pdf-viewer-container");
				const target = root.querySelector(".page[data-page-number=\"" + number + "\"]");
				if (!scroller || !target) return Infinity;
				const box = target.getBoundingClientRect();
				const viewport = scroller.getBoundingClientRect();
				return Math.abs(box.top + box.height * (842 - y) / 842 - viewport.top - 8);
			}, { number, y }), { timeout: 3000, message: "preview starts at the XYZ point" }).toBeLessThan(6);
			await page.keyboard.press("Control+Enter");
			await page.keyboard.up("Control");
			await page.keyboard.press("Enter");
			await expect.poll(() => page.evaluate(({ number, y }) => {
				const scroller = document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container");
				const target = scroller?.querySelector(".page[data-page-number=\"" + number + "\"]");
				if (!scroller || !target) return Infinity;
				const box = target.getBoundingClientRect();
				return Math.abs(box.top + box.height * (842 - y) / 842 - scroller.getBoundingClientRect().top);
			}, { number, y }), { timeout: 10_000, message: "following the pinned preview preserves the XYZ destination" }).toBeLessThan(12);
			expect(run.errors).toEqual([]);
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	});
}

test("rectangle keyboard peek works with the stock PDF already open", async ({ launch }) => {
	test.setTimeout(60_000);
	const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		const { pdf } = samplePdf();
		await page.evaluate(async ({ bytes, name }) => {
			const app = (window as any).app;
			const file = await app.vault.createBinary(name, Uint8Array.from(bytes).buffer);
			await app.workspace.getLeaf("tab").openFile(file);
		}, { bytes: Array.from(pdf), name: PDF_NAME });
		await openNote(page, linkFor("rectangle", "Markdown", ""), "keyboard", 1);
		await triggerPreview(page, "keyboard", "Markdown");
		const pop = page.locator(".popover.hover-popover");
		await expect(pop, "rectangle peek appears without switching to the existing PDF tab").toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 5000 });
		await expect.poll(async () => (await inspect(page)).outlinePainted).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

for (const trigger of ["caret", "exposed caret", "exposed mouse"] as const) {
	test("inline crop opens a clean rectangle peek via " + trigger, async ({ launch }) => {
		const run = await launch({ steadyLinksRepo: STEADY_LINKS_REPO });
		try {
			const { page } = run;
			await page.evaluate(async ({ bytes, name, rect }) => {
				const app = (window as any).app;
				await app.vault.createBinary(name, Uint8Array.from(bytes).buffer);
				const note = await app.vault.create("Crop.md", ["Before the crop", "![[" + name + "#page=2&rect=" + rect.join(",") + "|Cover stats]]", "After the crop"].join("\n"));
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(note, { state: { mode: "source" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(samplePdf().pdf), name: PDF_NAME, rect: RECT });
			await expect(page.locator(".commons-pdf-rect-canvas")).toBeVisible();
			if (trigger === "caret") {
				await page.getByText("Before the crop", { exact: true }).click();
				await page.keyboard.press("Home");
				await page.keyboard.press("ArrowDown");
			} else {
				await page.locator(".internal-embed .edit-block-button, .cm-embed-block .edit-block-button").first().click();
				await page.keyboard.press("ArrowRight");
			}
			if (trigger !== "exposed mouse") {
				await expect.poll(() => page.evaluate(() => {
					const editor = (window as any).app.workspace.activeLeaf.view.editor;
					return editor.getLine(editor.getCursor().line);
				})).toContain("![[");
			}
			await page.mouse.move(8, 8);
			await page.keyboard.down("Control");
			if (trigger === "exposed mouse") await page.locator(".cm-editor .cm-hmd-internal-link").filter({ hasText: "Cover stats" }).first().hover({ timeout: 4000 });
			const popover = page.locator(".popover.hover-popover");
			await expect(popover, "embed uses the unified rectangle preview").toHaveClass(/commons-pdf-preview-enhanced/, { timeout: 7000 });
			await expect(popover).toHaveCount(1);
			await expect(popover.locator(".pdf-viewer-container")).toHaveCount(1);
			await expect(popover.locator(".commons-pdf-rect-canvas, .steady-links-pdf-rect-open")).toHaveCount(0);
			await expect.poll(async () => (await inspect(page)).outlinePainted).toBe(true);
			await expect(page.locator(".steady-links-pdf-rect-open")).toHaveCount(0);
			if (trigger !== "exposed mouse") {
				await page.keyboard.press("Control+Enter");
				await page.keyboard.up("Control");
				await page.keyboard.press("Enter");
				await expect(page.locator(".workspace-leaf.mod-active .page[data-page-number=\"2\"] .commons-pdf-navigation-outline")).toBeVisible();
			}
			expect(run.errors).toEqual([]);
		} finally {
			await run.page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	});
}
