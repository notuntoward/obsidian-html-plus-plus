import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const NOTE = "PdfZoomProbe.md";
const TEXT = ["# probe", "", "[[sample.pdf#page=2&selection=2,0,2,41]] selection link", ""].join("\n");

async function seedPdfNote(page: Page): Promise<void> {
	const { samplePdf } = await import("./fixtures/build-synthetic-pdf");
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes, note }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("PdfZoomProbe.md", note);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("PdfZoomProbe.md"), { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(pdf), note: TEXT });
	await expect.poll(() => page.evaluate(() => !!document.querySelector(".cm-editor"))).toBe(true);
	await page.evaluate((note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const lines = editor.getValue().split("\n");
		const line = lines.findIndex((v: string) => v.includes("[[sample.pdf"));
		editor.setCursor(editor.offsetToPos(editor.posToOffset({ line, ch: 0 }) + 5));
		editor.focus();
	}, NOTE);
	await page.waitForTimeout(500);
}

test("PDF highlight preview zooms to readable text, outlines the target, and owns pinned zoom/pan", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const read = () => page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const viewer = (window as any).pdfPlus?.lib?.getPDFViewerChildAssociatedWithNode?.(pop?.querySelector(".pdf-viewer-container"))?.pdfViewer?.pdfViewer;
		const span = pop?.querySelector<HTMLElement>(".textLayer .selected");
		const outline = pop?.querySelector<SVGPathElement>("path.commons-target-outline");
		const container = pop?.querySelector<HTMLElement>(".pdf-viewer-container");
		const section = pop?.querySelector<HTMLElement>(".annotationLayer section[data-annotation-id]");
		const targetBox = span?.getBoundingClientRect();
		const centerY = container && targetBox
			? targetBox.top + targetBox.height / 2 - (container.getBoundingClientRect().top + container.clientTop + container.clientHeight / 2)
			: null;
		return {
			scale: viewer?.currentScale as number | undefined,
			font: span ? Number.parseFloat(getComputedStyle(span).fontSize) : null,
			target: span?.getBoundingClientRect().toJSON() ?? null,
			centerY,
			outline: outline?.getBoundingClientRect().toJSON() ?? null,
			outlineStyle: outline ? { dash: getComputedStyle(outline).strokeDasharray, stroke: getComputedStyle(outline).stroke } : null,
			spotlight: !!pop?.querySelector(".page.commons-preview-spotlight-page"),
			fadedOpacity: section ? getComputedStyle(section).opacity : null,
			scrollLeft: container?.scrollLeft ?? null,
			pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
			hint: pop?.querySelector(".commons-peek-hint")?.getAttribute("title") ?? null,
		};
	});
	try {
		await seedPdfNote(page);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.evaluate((el) => !!el.querySelector(".textLayer .selected")), { timeout: 12000 }).toBe(true);
		await page.waitForTimeout(1800);
		const auto = await read();
		expect(auto.scale).toBeGreaterThan(0.6);
		expect(auto.font).toBeGreaterThanOrEqual(11);
		expect(auto.outline).not.toBeNull();
		expect(auto.target).not.toBeNull();
		expect(Math.abs((auto.outline?.left ?? 0) - (auto.target?.left ?? 0))).toBeLessThan(4);
		expect(Math.abs((auto.outline?.top ?? 0) - (auto.target?.top ?? 0))).toBeLessThan(4);
		expect(auto.centerY, "initial target stays vertically centered").not.toBeNull();
		expect(Math.abs(auto.centerY ?? Number.POSITIVE_INFINITY)).toBeLessThan(5);

		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(popover.locator(".commons-peek-hint")).toBeVisible();
		expect(await popover.locator(".commons-peek-hint").getAttribute("title")).toContain("zoom");
		expect(await popover.locator(".commons-peek-hint").getAttribute("title")).toContain("pan");

		await page.keyboard.press("=");
		await page.waitForTimeout(400);
		const zoomed = await read();
		expect(zoomed.scale).toBeGreaterThan(auto.scale ?? 0);
		expect(zoomed.pill).not.toBeNull();
		expect(Math.abs(zoomed.centerY ?? Number.POSITIVE_INFINITY), "zoom keeps target centered").toBeLessThan(5);

		const viewerBox = (await popover.locator(".pdf-viewer-container").boundingBox())!;
		await page.mouse.move(viewerBox.x + viewerBox.width / 2, viewerBox.y + viewerBox.height / 2);
		await page.keyboard.down("Control");
		await page.mouse.wheel(0, -120);
		await page.keyboard.up("Control");
		await page.waitForTimeout(400);
		const wheeled = await read();
		expect(wheeled.scale).toBeGreaterThan(zoomed.scale ?? 0);
		expect(Math.abs(wheeled.centerY ?? Number.POSITIVE_INFINITY), "wheel zoom keeps target centered").toBeLessThan(5);

		await page.keyboard.press("0");
		await page.waitForTimeout(400);
		const reset = await read();
		expect(Math.abs((reset.scale ?? 0) - (auto.scale ?? 0))).toBeLessThan(0.02);
		expect(Math.abs(reset.centerY ?? Number.POSITIVE_INFINITY), "reset keeps target centered").toBeLessThan(5);

		const before = reset.scrollLeft ?? 0;
		await page.keyboard.press("ArrowRight");
		await page.waitForTimeout(200);
		expect((await read()).scrollLeft ?? 0).toBeGreaterThan(before);
		await page.keyboard.press("Escape");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("HTML highlight preview zooms to readable text, outlines the target, and owns pinned zoom/pan", async () => {
	const run = await launchObsidian();
	const page = run.page;
	const read = () => page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const frame = pop?.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame");
		const doc = frame?.contentDocument;
		const win = frame?.contentWindow;
		const span = doc?.querySelector<HTMLElement>(".single-file-highlight, mark, [data-singlefile-highlight-id]");
		const outline = doc?.querySelector<SVGPathElement>("path.commons-target-outline");
		const targetBox = span?.getBoundingClientRect();
		return {
			zoom: Number(doc?.documentElement.dataset.hppZoom ?? 100),
			target: span?.getBoundingClientRect().toJSON() ?? null,
			centerY: win && targetBox ? targetBox.top + targetBox.height / 2 - win.innerHeight / 2 : null,
			outline: outline?.getBoundingClientRect().toJSON() ?? null,
			scrollX: win?.scrollX ?? null,
			pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
			hint: pop?.querySelector(".commons-peek-hint")?.getAttribute("title") ?? null,
		};
	});
	try {
		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("References.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			document.body.style.setProperty("--font-text-size", "32px");
		});
		const link = page.locator(".cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible();
		await page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "References.md");
			const editor = leaf.view.editor;
			editor.setCursor(editor.offsetToPos(editor.getValue().indexOf("[[Snapshot.html") + 4));
			editor.focus();
		});
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.evaluate(() => {
			const states = new Set<string>();
			const start = performance.now();
			const sample = () => {
				for (const el of document.querySelectorAll<HTMLElement>(".popover.hover-popover, .notice")) {
					const box = el.getBoundingClientRect();
					const style = getComputedStyle(el);
					if (box.width && box.height && style.visibility === "visible" && Number(style.opacity) >= 0.1) {
						const frame = el.querySelector<HTMLIFrameElement>("iframe.hpp-html-preview-frame");
						states.add(JSON.stringify({ kind: el.matches(".notice") ? "notice" : frame?.contentDocument?.body?.textContent?.trim() ? "rendered" : "placeholder", text: el.textContent?.trim().slice(0, 100), box: [Math.round(box.width), Math.round(box.height)] }));
					}
				}
				if (performance.now() - start < 2000) requestAnimationFrame(sample);
			};
			(window as any).__previewFrameStates = states;
			requestAnimationFrame(sample);
		});
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover iframe.hpp-html-preview-frame")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(1200);
		expect(await page.evaluate(() => [...(window as any).__previewFrameStates].map((state: string) => JSON.parse(state).kind)), "filename-only placeholder must not paint before the HTML preview").toEqual(["rendered"]);
		const auto = await read();
		expect(auto.zoom).toBeGreaterThanOrEqual(140);
		expect(auto.target).not.toBeNull();
		expect(auto.outline).not.toBeNull();
		expect(Math.abs((auto.outline?.left ?? 0) - (auto.target?.left ?? 0))).toBeLessThan(4);
		expect(Math.abs((auto.outline?.top ?? 0) - (auto.target?.top ?? 0))).toBeLessThan(4);
		expect(auto.centerY, "HTML auto preview exposes a measured center").not.toBeNull();

		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover.locator(".commons-peek-hint")).toBeVisible();
		expect(await popover.locator(".commons-peek-hint").getAttribute("title")).toContain("zoom");
		await page.keyboard.press("=");
		await page.waitForTimeout(300);
		const zoomed = await read();
		expect(zoomed.zoom).toBeGreaterThan(auto.zoom);
		expect(Math.abs((zoomed.centerY ?? Number.POSITIVE_INFINITY) - (auto.centerY ?? 0)), "HTML zoom keeps target centered like Markdown zoom").toBeLessThan(4);
		await page.keyboard.press("0");
		await page.waitForTimeout(300);
		const reset = await read();
		expect(Math.abs(reset.zoom - auto.zoom)).toBeLessThan(2);
		expect(Math.abs((reset.centerY ?? Number.POSITIVE_INFINITY) - (auto.centerY ?? 0)), "HTML reset keeps target centered").toBeLessThan(4);
		const before = (await read()).scrollX ?? 0;
		await page.keyboard.press("ArrowRight");
		await page.waitForTimeout(200);
		expect((await read()).scrollX ?? 0).toBeGreaterThan(before);
		await page.keyboard.press("Control+a");
		await expect(popover).toBeVisible();
		const iframe = popover.locator("iframe.hpp-html-preview-frame");
		const viewport = (await iframe.boundingBox())!;
		await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
		const beforeGesture = (await read()).scrollX ?? 0;
		await page.mouse.wheel(-180, 0);
		await expect.poll(async () => (await read()).scrollX ?? 0).toBeLessThan(beforeGesture);
		await page.keyboard.press("Escape");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("readable HTML preview centers a far highlight even when no zoom is needed", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async () => {
			const app = (window as any).app;
			document.body.style.setProperty("--font-text", "Arial");
			document.body.style.setProperty("--font-text-size", "16px");
			const paragraphs = Array.from({ length: 80 }, (_, i) => `<p>Filler paragraph ${i + 1} keeps the linked highlight well below the preview's first screen.</p>`).join("");
			const html = `<!doctype html><html><head><title>Far target</title><style>body{font-family:Arial;font-size:16px;margin:0;padding:12px}</style></head><body><h1>Far target article</h1>${paragraphs}<p>Before the target. <mark class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="far12345">TARGET PHRASE FAR DOWN THE PAGE</mark> After the target.</p><p>Another highlight: <mark class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="other123">OTHER HIGHLIGHT</mark>.</p></body></html>`;
			await app.vault.create("Far.html", html);
			const note = `# far

[[Far.html#hl=far12345]]
`;
			await app.vault.create("FarNote.md", note);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("FarNote.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const link = page.locator(".cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible();
		await page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "FarNote.md");
			const editor = leaf.view.editor;
			editor.setCursor(editor.offsetToPos(editor.getValue().indexOf("[[Far.html") + 4));
			editor.focus();
		});
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover iframe.hpp-html-preview-frame")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(900);
		const view = await page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".popover.hover-popover iframe.hpp-html-preview-frame");
			const doc = frame?.contentDocument;
			const win = frame?.contentWindow;
			const target = doc?.querySelector<HTMLElement>('.single-file-highlight[data-singlefile-highlight-id="far12345"]');
			const other = doc?.querySelector<HTMLElement>('.single-file-highlight[data-singlefile-highlight-id="other123"]');
			const outlinePath = doc?.querySelector<SVGPathElement>("path.commons-target-outline");
			const pixel = (element: HTMLElement | null | undefined, original: boolean) => {
				if (!element || !doc) return null;
				const canvas = doc.createElement("canvas");
				canvas.width = canvas.height = 1;
				const ctx = canvas.getContext("2d")!;
				const style = getComputedStyle(element);
				ctx.fillStyle = original ? style.getPropertyValue("--commons-preview-original-highlight") : style.backgroundColor;
				ctx.fillRect(0, 0, 1, 1);
				return Array.from(ctx.getImageData(0, 0, 1, 1).data);
			};
			return {
				zoom: Number(doc?.documentElement.dataset.hppZoom ?? 100),
				spotlight: !!doc?.documentElement.hasAttribute("data-commons-spotlight"),
				targetPaint: pixel(target, false), targetOriginal: pixel(target, true),
				otherPaint: pixel(other, false), otherOriginal: pixel(other, true),
				outlineStyle: outlinePath ? { dash: getComputedStyle(outlinePath).strokeDasharray, stroke: getComputedStyle(outlinePath).stroke } : null,
				scrollY: win?.scrollY ?? 0,
				outline: !!doc?.querySelector('path.commons-target-outline'),
				scroller: doc?.scrollingElement?.tagName ?? null,
				viewport: win?.innerHeight ?? 0,
				targetTop: target?.getBoundingClientRect().top ?? null,
			};
		});
		expect(view.zoom).toBe(100);
		expect(view.outline).toBe(true);
		expect(view.outlineStyle?.dash).toBe("none");
		expect(view.outlineStyle?.stroke).toBe("rgba(23, 26, 33, 0.85)");
		expect(view.spotlight).toBe(true);
		expect(view.targetPaint).toEqual(view.targetOriginal);
		expect(view.targetPaint?.[3]).toBeGreaterThan(0);
		expect(view.otherPaint?.[3]).toBeLessThan((view.otherOriginal?.[3] ?? 0) / 2);
		expect(view.scrollY).toBeGreaterThan(300);
		expect(view.targetTop).not.toBeNull();
		expect((view.targetTop ?? 0) > 0 && (view.targetTop ?? 0) < view.viewport).toBe(true);
		await page.keyboard.up("Control");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("readable HTML preview outlines each wrapped line of a long highlight", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async () => {
			const app = (window as any).app;
			const html = `<!doctype html><html><head><style>body{font-family:serif;font-size:16px;margin:0;padding:12px}p{line-height:1.4}</style></head><body><h1>Wrapped</h1><p>Lead-in text before the highlight <mark class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="wrap1234">losing 10 percent of our body weight, our skeletal muscles become more efficient, and we burn 15 to 20 percent fewer calories during the same everyday physical activities.</mark> trailing text after the highlight.</p></body></html>`;
			await app.vault.create("Wrapped.html", html);
			await app.vault.create("WrappedNote.md", `# wrapped\n\n[[Wrapped.html#hl=wrap1234]]\n`);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("WrappedNote.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect.poll(() => page.evaluate(() => {
			const app = (window as any).app;
			return !!(app.metadataCache.getFirstLinkpathDest("Wrapped.html", "WrappedNote.md"));
		})).toBe(true);
		const link = page.locator(".cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible();
		await page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "WrappedNote.md");
			const editor = leaf.view.editor;
			editor.setCursor(editor.offsetToPos(editor.getValue().indexOf("[[Wrapped.html") + 4));
			editor.focus();
		});
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover iframe.hpp-html-preview-frame")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(900);
		const info = await page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".popover.hover-popover iframe.hpp-html-preview-frame");
			const doc = frame?.contentDocument;
			const mark = doc?.querySelector<HTMLElement>('[data-singlefile-highlight-id="wrap1234"]');
			const path = doc?.querySelector<SVGPathElement>("path.commons-target-outline");
			const lineRects = Array.from(mark?.getClientRects() ?? []).filter((r) => r.width > 1 && r.height > 1);
			const union = lineRects.reduce(
				(acc, r) => ({ left: Math.min(acc.left, r.left), top: Math.min(acc.top, r.top), right: Math.max(acc.right, r.right), bottom: Math.max(acc.bottom, r.bottom) }),
				{ left: Number.POSITIVE_INFINITY, top: Number.POSITIVE_INFINITY, right: 0, bottom: 0 },
			);
			const box = path?.getBoundingClientRect();
			return {
				lineCount: lineRects.length,
				union,
				d: path?.getAttribute("d") ?? "",
				outline: box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : null,
			};
		});
		expect(info.lineCount).toBeGreaterThan(1);
		// One joined outline for the wrapped target (no separate underline).
		expect((info.d.match(/M/g) ?? []).length).toBe(1);
		expect(info.outline).not.toBeNull();
		// The painted outline is padded around the glyph edges: first and last line fragments included.
		expect(Math.abs((info.outline?.left ?? 0) - info.union.left)).toBeLessThan(4);
		expect(Math.abs((info.outline?.right ?? 0) - info.union.right)).toBeLessThan(4);
		expect(Math.abs((info.outline?.top ?? 0) - info.union.top)).toBeLessThan(3);
		expect(Math.abs((info.outline?.bottom ?? 0) - info.union.bottom)).toBeLessThan(3);
		await page.keyboard.up("Control");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("reading-view PDF hover gets readable zoom and pinned controls", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const read = () => page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const viewer = (window as any).pdfPlus?.lib?.getPDFViewerChildAssociatedWithNode?.(pop?.querySelector(".pdf-viewer-container"))?.pdfViewer?.pdfViewer;
		const span = pop?.querySelector<HTMLElement>(".textLayer .selected");
		return {
			scale: viewer?.currentScale as number | undefined,
			font: span ? Number.parseFloat(getComputedStyle(span).fontSize) : null,
			outline: !!pop?.querySelector("path.commons-target-outline"),
			hint: pop?.querySelector(".commons-peek-hint")?.getAttribute("title") ?? null,
			pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
			enhanced: !!pop?.hasAttribute("data-commons-pdf-preview"),
		};
	});
	try {
		const { samplePdf } = await import("./fixtures/build-synthetic-pdf");
		const { pdf } = samplePdf();
		await page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			await app.vault.create("ReadPdf.md", "# read\n\n[[sample.pdf#page=2&selection=2,0,2,41]]\n");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("ReadPdf.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(pdf) });
		const link = page.locator(".markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover .pdf-viewer-container")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(1600);
		const auto = await read();
		expect(auto.scale).toBeGreaterThan(0.6);
		expect(auto.font).toBeGreaterThanOrEqual(11);
		expect(auto.outline).toBe(true);
		expect(auto.enhanced).toBe(true);

		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(page.locator(".popover.hover-popover .commons-peek-hint")).toBeVisible({ timeout: 5000 });
		expect(await page.locator(".popover.hover-popover .commons-peek-hint").getAttribute("title")).toContain("zoom");
		await page.keyboard.press("=");
		await page.waitForTimeout(400);
		const zoomed = await read();
		expect(zoomed.scale).toBeGreaterThan(auto.scale ?? 0);
		expect(zoomed.pill).not.toBeNull();
		await page.keyboard.press("0");
		await page.waitForTimeout(400);
		expect(Math.abs((await read()).scale ?? 0) - (auto.scale ?? 0)).toBeLessThan(0.02);
		await page.keyboard.press("Escape");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
