import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

// PDF++ is loaded from a pinned official release, copied into a temp folder, never from a mutable checkout.
const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const NOTE = "AnnotProbe.md";

async function discoverAnnotationId(page: Page): Promise<string> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
	}, { bytes: Array.from(pdf) });
	// Force every page to render so page 2's annotations exist in the DOM.
	await page.evaluate(() => {
		const scroller = document.querySelector<HTMLElement>(".pdf-viewer-container");
		if (scroller) scroller.scrollTop = scroller.scrollHeight;
	});
	// The fixture has two Square annotations on page 2; the text-highlight one is the short one.
	const id = await page.waitForFunction(
		() => {
			const sections = Array.from(document.querySelectorAll<HTMLElement>("section[data-annotation-id]"));
			if (sections.length < 2) return null;
			let best: HTMLElement | null = null;
			for (const section of sections) {
				const parent = section.closest(".page");
				if (parent?.getAttribute("data-page-number") !== "2") continue;
				if (!best || section.getBoundingClientRect().height < best.getBoundingClientRect().height) best = section;
			}
			return best?.getAttribute("data-annotation-id") ?? null;
		},
		undefined,
		{ timeout: 15000 },
	).then((handle) => handle.jsonValue() as Promise<string>);
	// Close the discovery tab; the peek tests open the PDF in a popover instead.
	const closed = await page.evaluate(() => {
		const leaves = (window as any).app.workspace.getLeavesOfType("pdf");
		for (const leaf of leaves) leaf.detach();
		return leaves.length;
	});
	expect(closed).toBeGreaterThan(0);
	return id;
}

async function seedNote(page: Page, annotationId: string): Promise<void> {
	const note = `# annot\n\n[[sample.pdf#page=2&annotation=${annotationId}]] annotated link\n`;
	await page.evaluate(async ({ note }) => {
		const app = (window as any).app;
		await app.vault.create("AnnotProbe.md", note);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("AnnotProbe.md"), { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { note });
	const placed = await page.evaluate(() => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "AnnotProbe.md");
		if (!leaf) return false;
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const at = editor.getValue().indexOf("[[sample.pdf");
		editor.setCursor(editor.offsetToPos(at + 4));
		editor.focus();
		return true;
	});
	expect(placed).toBe(true);
	await page.waitForTimeout(400);
}

test("PDF annotation backlinks retain the native fill instead of adding a second tint", async () => {
	const run = await launchObsidian();
	try {
		const annotationId = await discoverAnnotationId(run.page);
		await seedNote(run.page, annotationId);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
		});
		const page = run.page.locator('.workspace-leaf.mod-active .page[data-page-number="2"]');
		await page.scrollIntoViewIfNeeded();
		await expect(page.locator(`section.highlightAnnotation[data-annotation-id="${annotationId}"]`)).toBeAttached();
		const backlink = page.locator(".commons-pdf-backlink-highlight").first();
		await expect(backlink).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		await expect(page.locator(".commons-linked-mark")).toHaveCount(1);
		await backlink.scrollIntoViewIfNeeded();
		const box = await backlink.boundingBox();
		if (!box) throw new Error("The annotation backlink has no bounds.");
		await run.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
		await expect(run.page.locator(".menu").getByText("Open linking note", { exact: true })).toBeVisible();
		await run.page.keyboard.press("Escape");
		await expect(run.page.locator(".menu").getByText("Open linking note", { exact: true })).toBeHidden();
		await run.page.keyboard.down("Control");
		try {
			await run.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			const preview = run.page.locator(".hover-popover .hpp-backlink-preview");
			await expect(preview.locator(".commons-preview-path")).toContainText(NOTE);
			await run.page.keyboard.press("Escape");
			await expect(preview).toBeHidden();
		} finally {
			await run.page.keyboard.up("Control");
		}
	} finally {
		await run.close();
	}
});

function measurePreview(page: Page) {
	return page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const container = pop?.querySelector(".pdf-viewer-container");
		const viewer = container ? (window as any).pdfPlus?.lib?.getPDFViewerChildAssociatedWithNode?.(container)?.pdfViewer?.pdfViewer : undefined;
		const section = pop?.querySelector<HTMLElement>(".annotationLayer section[data-annotation-id]");
		const sectionRect = section?.getBoundingClientRect();
		const outline = pop?.querySelector<SVGPathElement>("path.commons-target-outline");
		const outlineRect = outline?.getBoundingClientRect();
		const focusedBox = pop?.querySelector<HTMLElement>(".annotationLayer .boundingRect");
		return {
			scale: viewer?.currentScale as number | undefined,
			section: !!section,
			sectionClass: section?.getAttribute("class") ?? "",
			sectionRect: sectionRect ? { left: sectionRect.left, top: sectionRect.top, right: sectionRect.right, bottom: sectionRect.bottom } : null,
			outline: outlineRect ? { left: outlineRect.left, top: outlineRect.top, right: outlineRect.right, bottom: outlineRect.bottom } : null,
			focusedBoxVisible: !!focusedBox && getComputedStyle(focusedBox).display !== "none",
			pinned: !!pop?.classList.contains("commons-peek-pinned"),
			pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
		};
	});
}

test("PDF annotation link: keyboard peek opens a readable, controllable preview", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const read = () => measurePreview(page);
	try {
		expect(run.releases?.pdfPlusRelease.version).toBe(PDF_PLUS.version);
		const annotationId = await discoverAnnotationId(page);
		console.log("annotation id:", annotationId);
		await seedNote(page, annotationId);
		await page.evaluate(() => {
			const trace = { earlyFrames: 0, readyFrames: 0 };
			Object.assign(window, { pdfPreviewPaintTrace: trace });
			const deadline = performance.now() + 6000;
			const sample = () => {
				const root = document.querySelector(".popover.hover-popover");
				const canvas = root?.querySelector(".pdf-viewer-container canvas");
				const viewer = canvas?.closest(".pdf-viewer-container");
				if (canvas && viewer && getComputedStyle(viewer).opacity !== "0" && getComputedStyle(canvas).visibility === "visible" && canvas.getBoundingClientRect().width > 0) {
					if (root?.classList.contains("commons-pdf-preview-enhanced")) trace.readyFrames++;
					else trace.earlyFrames++;
				}
				if (performance.now() < deadline && trace.readyFrames === 0) requestAnimationFrame(sample);
			};
			requestAnimationFrame(sample);
		});
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.locator(".pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
		await expect(popover.locator(".commons-preview-path")).toHaveText("sample.pdf");
		const header = (await popover.locator(".commons-preview-path").boundingBox())!;
		const viewer = (await popover.locator(".pdf-viewer-container").boundingBox())!;
		expect(header.y + header.height).toBeLessThanOrEqual(viewer.y + 2);
		expect(header.width).toBeGreaterThan(viewer.width * 0.9);
		await expect(popover.locator(".pdf-viewer-container")).toBeVisible();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfPreviewPaintTrace"))).toEqual({ earlyFrames: 0, readyFrames: 1 });
		const auto = await read();
		console.log("after auto-zoom wait:", JSON.stringify(auto));
		expect(auto.section).toBe(true);
		expect(auto.sectionClass).toContain("highlightAnnotation");
		expect(auto.outline).not.toBeNull();
		expect(Math.abs(auto.outline!.left - auto.sectionRect!.left)).toBeLessThan(4);
		expect(Math.abs(auto.outline!.top - auto.sectionRect!.top)).toBeLessThan(3);
		expect(Math.abs(auto.outline!.right - auto.sectionRect!.right)).toBeLessThan(4);
		expect(Math.abs(auto.outline!.bottom - auto.sectionRect!.bottom)).toBeLessThan(3);
		// PDF++/Obsidian's yellow focus box is suppressed inside previews.
		expect(auto.focusedBoxVisible).toBe(false);
		expect(auto.scale).toBeGreaterThan(0.65);

		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(popover.locator(".commons-peek-hint")).toBeVisible({ timeout: 5000 });
		const pinned = await read();
		console.log("after pin:", JSON.stringify(pinned));
		expect(pinned.pinned).toBe(true);

		const scaleBefore = pinned.scale ?? 0;
		await page.keyboard.press("=");
		await page.waitForTimeout(600);
		const zoomed = await read();
		console.log("after zoom in:", JSON.stringify(zoomed));
		expect(zoomed.scale).toBeGreaterThan(scaleBefore);
		expect(zoomed.pill).not.toBeNull();
		await page.keyboard.press("Escape");
		await expect(popover).toHaveCount(0);
		await page.keyboard.down("Control");
		await expect(popover).toHaveClass(/commons-pdf-preview-enhanced/);
		await expect(popover.locator(".pdf-viewer-container")).toBeVisible();
		const reopened = await read();
		expect(reopened.scale).toBeCloseTo(auto.scale!, 3);
		expect(reopened.outline?.top).toBeCloseTo(auto.outline!.top, 0);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("PDF annotation link: reading-view mouse hover gets the readable zoom, then Mod+Enter pins it", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const read = () => measurePreview(page);
	try {
		const annotationId = await discoverAnnotationId(page);
		const note = `# annot read\n\n[[sample.pdf#page=2&annotation=${annotationId}]] annotated link\n`;
		await page.evaluate(async ({ note }) => {
			const app = (window as any).app;
			await app.vault.create("AnnotRead.md", note);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("AnnotRead.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { note });
		const link = page.locator(".markdown-reading-view a.internal-link, .markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.waitForTimeout(250);
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toHaveCount(1, { timeout: 8000 });
		await expect.poll(async () => (await read()).section, { timeout: 8000 }).toBe(true);
		await expect(popover.locator(".commons-preview-path")).toHaveText("sample.pdf");
		const header = (await popover.locator(".commons-preview-path").boundingBox())!;
		const viewer = (await popover.locator(".pdf-viewer-container").boundingBox())!;
		expect(header.y + header.height).toBeLessThanOrEqual(viewer.y + 2);
		expect(header.width).toBeGreaterThan(viewer.width * 0.9);
		await expect(popover.locator(".pdf-viewer-container")).toBeVisible();
		const auto = await read();
		console.log("reading-view hover:", JSON.stringify(auto));
		expect(auto.sectionClass).toContain("highlightAnnotation");
		expect(auto.outline).not.toBeNull();
		expect(Math.abs(auto.outline!.left - auto.sectionRect!.left)).toBeLessThan(4);
		expect(Math.abs(auto.outline!.top - auto.sectionRect!.top)).toBeLessThan(3);
		expect(Math.abs(auto.outline!.right - auto.sectionRect!.right)).toBeLessThan(4);
		expect(auto.focusedBoxVisible).toBe(false);
		expect(auto.scale).toBeGreaterThan(0.65);
		await page.keyboard.press("Control+Enter");
		await page.waitForTimeout(600);
		const pinned = await read();
		expect(pinned.pinned).toBe(true);
		await expect(popover.locator(".commons-peek-hint")).toBeVisible();
		await page.keyboard.press("Escape");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
