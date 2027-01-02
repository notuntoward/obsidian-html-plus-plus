import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf, samplePdf } from "./fixtures/build-synthetic-pdf";
import { openLinkFormatMenu } from "./toolbar-actions";

async function runCopyToolbarAction(page: Page, action: "page" | "view"): Promise<string> {
	await page.evaluate(() => Reflect.deleteProperty(window, "pdfPageViewCopy"));
	await openLinkFormatMenu(page);
	await page.locator(".menu-item").filter({ hasText: action === "page" ? /^Page link$/ : /^View link$/ }).click();
	await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfPageViewCopy")), { timeout: 5000 }).toEqual(expect.any(String));
	return page.evaluate(() => Reflect.get(window, "pdfPageViewCopy") as string);
}

async function pdfPosition(page: Page, active: boolean): Promise<{ page: number; left: number; top: number; zoom: number }> {
	return page.evaluate((active) => {
		const leaf = active ? (window as any).app.workspace.activeLeaf : Reflect.get(window, "pdfCopyLeaf");
		const viewer = leaf.view.viewer.child.pdfViewer.pdfViewer;
		const scroller = leaf.view.containerEl.querySelector(".pdf-viewer-container") as HTMLElement;
		const pageView = viewer.getPageView(1);
		const element = pageView.div as HTMLElement;
		const box = element.getBoundingClientRect();
		const scrollBox = scroller.getBoundingClientRect();
		const x = Math.max(0, scrollBox.left + scroller.clientLeft - box.left - element.clientLeft);
		const y = Math.max(0, scrollBox.top + scroller.clientTop - box.top - element.clientTop);
		const [left, top] = pageView.viewport.convertToPdfPoint(
			x * pageView.viewport.width / (element.clientWidth || box.width),
			y * pageView.viewport.height / (element.clientHeight || box.height),
		);
		return { page: viewer.currentPageNumber as number, left: left as number, top: top as number, zoom: viewer.currentScale as number };
	}, active);
}

test("copies the active PDF page and view links and reopens the view", async ({}, testInfo) => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const commands = await page.evaluate((id) => {
			const registered = (window as any).app.commands.commands;
			return {
				page: !!registered[`${id}:copy-pdf-page-link`],
				view: !!registered[`${id}:copy-pdf-view-link`],
			};
		}, PLUGIN_ID);
		expect(commands, "PDF page and view copy commands must be registered").toEqual({ page: true, view: true });

		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins[id];
			Object.assign(plugin.settings, { linkTemplatePreset: "destination", autoFocusPasteTarget: true, autoPasteHighlightLink: true, pdfLinkOutputMode: "clipboard" });
			await app.vault.create("copy-target.md", "unchanged");
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("copy-target.md"));
			app.workspace.setActiveLeaf(note, { focus: true });
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfCopyLeaf", leaf);

		}, { bytes: Array.from(samplePdf({ background: [1, 1, 1] }).pdf), id: PLUGIN_ID });
		await expect.poll(() => page.evaluate((id) =>
			(window as any).app.plugins.plugins[id].recentMarkdownTarget()?.path ?? null, PLUGIN_ID)).toBe("copy-target.md");
		const toolbar = page.locator('.hpp-pdf-toolbar[aria-label="PDF editor toolbar"]');
		await expect(toolbar).toBeVisible();
		await expect(toolbar).toHaveCSS("height", "38px");
		await toolbar.screenshot({ path: testInfo.outputPath("pdf-toolbar-normal.png") });
		await expect(toolbar.locator(".hpp-highlight-slot")).toHaveCount(4);
		await expect(toolbar.locator('[data-action="pdf-output-mode"]')).toHaveCount(0);
		// A narrow compact toolbar must not clip controls; controls that no longer fit move into More.
		const narrowLayout = await toolbar.evaluate(async (element) => {
			element.style.width = "180px";
			await new Promise((resolve) => setTimeout(resolve, 100));
			const box = element.getBoundingClientRect();
			const clipped = Array.from(element.querySelectorAll<HTMLElement>("button, input"))
				.filter((control) => control.getClientRects().length)
				.filter((control) => {
					const rect = control.getBoundingClientRect();
					return rect.left < box.left - 0.5 || rect.right > box.right + 0.5;
				})
				.map((control) => control.getAttribute("aria-label") ?? control.className);
			const zoom = element.querySelector<HTMLElement>('[aria-label="Zoom in"]');
			return { width: element.clientWidth, clipped, zoomShown: !!zoom?.getClientRects().length };
		});
		await toolbar.screenshot({ path: testInfo.outputPath("pdf-toolbar-narrow.png") });
		expect(narrowLayout).toEqual({ width: 180, clipped: [], zoomShown: false });
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await expect(page.locator(".menu:visible .menu-item").filter({ hasText: /^Zoom in$/ }), "Zoom in is reachable from More").toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.locator(".menu:visible")).toHaveCount(0);
		await toolbar.evaluate((element) => element.style.removeProperty("width"));
		await expect(page.locator('.pdf-viewer-container .page[data-page-number="2"]')).toBeVisible({ timeout: 15000 });
		const pdfPage = page.locator('.pdf-viewer-container .page[data-page-number="2"]');
		await pdfPage.click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentPageNumber)).toBe(2);
		const zoomBefore = await page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentScale as number);
		await toolbar.locator('[aria-label="Zoom in"]').click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentScale as number)).toBeGreaterThan(zoomBefore);
		const zoomed = await page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentScale as number);
		await toolbar.locator('[aria-label="Zoom out"]').click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentScale as number)).toBeLessThan(zoomed);
		const pageBox = await pdfPage.boundingBox();
		if (!pageBox) throw new Error("Visible PDF page has no bounding box");
		await page.mouse.move(pageBox.x + pageBox.width / 2, pageBox.y + pageBox.height / 2);
		await page.keyboard.down("Control");
		try {
			await page.mouse.wheel(0, -100);
		} finally {
			await page.keyboard.up("Control");
		}
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentScale as number)).toBeGreaterThan(zoomBefore);
		await page.evaluate(() => {
			const owner = Reflect.get(window, "pdfCopyLeaf").view.containerEl.ownerDocument.defaultView as Window | null;
			if (!owner) throw new Error("PDF fixture has no owner window");
			Reflect.set(window, "pdfCopyPreviousActiveWindow", { value: activeWindow });
			// The disposable harness does not synchronize this Obsidian global after a page click.
			activeWindow = owner;
			const clipboard = owner.navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Owner-window clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfCopyClipboardRestore", { clipboard, descriptor });
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async (text: string) => { Reflect.set(window, "pdfPageViewCopy", text); },
			});
		});

		expect(await runCopyToolbarAction(page, "page")).toBe("[[sample.pdf#page=2]]");
		const expected = await pdfPosition(page, false);
		const viewLink = await runCopyToolbarAction(page, "view");
		expect(viewLink).toBe(`[[sample.pdf#page=2&offset=${expected.left},${expected.top},${expected.zoom}]]`);
		expect(await page.evaluate(async () => {
			const app = (window as any).app;
			const note = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "copy-target.md");
			return {
				saved: await app.vault.read(app.vault.getFileByPath("copy-target.md")),
				editor: note.view.editor.getValue(),
				pdfStillActive: app.workspace.activeLeaf === Reflect.get(window, "pdfCopyLeaf"),
			};
		})).toEqual({ saved: "unchanged", editor: "unchanged", pdfStillActive: true });

		await page.evaluate((id) => {
			(window as any).app.plugins.plugins[id].settings.autoFocusPasteTarget = false;
		}, PLUGIN_ID);
		await page.evaluate((id) => (window as any).app.plugins.plugins[id].setPdfLinkOutputMode("note"), PLUGIN_ID);
		await expect.poll(() => page.evaluate((id) =>
			(window as any).app.plugins.plugins[id].settings.pdfLinkOutputMode, PLUGIN_ID)).toBe("note");
		await openLinkFormatMenu(page);
		await page.locator(".menu-item").filter({ hasText: /^Page link$/ }).click();
		await expect.poll(() => page.evaluate(() => {
			const note = (window as any).app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "copy-target.md");
			return note.view.editor.getValue().includes("[[sample.pdf#page=2]]");
		})).toBe(true);
		expect(await page.evaluate(() => Reflect.get(window, "pdfPageViewCopy"))).toBe(viewLink);

		await page.locator('.pdf-viewer-container .page[data-page-number="1"]').click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfCopyLeaf").view.viewer.child.pdfViewer.pdfViewer.currentPageNumber)).toBe(1);
		await page.evaluate(async (link) => {
			const app = (window as any).app;
			const note = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "copy-target.md");
			app.workspace.setActiveLeaf(note, { focus: true });
			await app.workspace.openLinkText(link.slice(2, -2), "copy-target.md", false);
		}, viewLink);
		await expect.poll(async () => {
			try {
				const actual = await pdfPosition(page, true);
				return actual.page === 2 && actual.zoom === expected.zoom &&
					Math.abs(actual.left - expected.left) < 3 && Math.abs(actual.top - expected.top) < 3;
			} catch {
				return false;
			}
		}, { timeout: 15000 }).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		try {
			await page.evaluate(() => {
				try {
					const restore = Reflect.get(window, "pdfCopyClipboardRestore") as { clipboard: Clipboard; descriptor: PropertyDescriptor } | undefined;
					if (restore) Object.defineProperty(restore.clipboard, "writeText", restore.descriptor);
				} finally {
					const previous = Reflect.get(window, "pdfCopyPreviousActiveWindow") as { value: Window } | undefined;
					if (previous) activeWindow = previous.value;
					Reflect.deleteProperty(window, "pdfCopyClipboardRestore");
					Reflect.deleteProperty(window, "pdfCopyPreviousActiveWindow");
					Reflect.deleteProperty(window, "pdfPageViewCopy");
				}
			});
		} finally {
			await run.close();
		}
	}
});

test("writes a PDF outline destination to the last note in note output mode", async () => {
	const run = await launchObsidian();
	const page = run.page;
	const pdfBytes = Array.from(buildSyntheticPdf([
		[{ text: "OUTLINE PAGE ONE", size: 20, x: 72, y: 1600 }],
		[
			{ text: "OUTLINE CHAPTER TWO", size: 20, x: 72, y: 1600 },
			{ text: "OUTLINE TARGET HEADING", size: 20, x: 72, y: 900 },
		],
	], {}, [1, 1, 1], 1684, { outline: { title: "Chapter Two", page: 2, offset: { left: 54, top: 930 }, child: { title: "Section Two", page: 2 } } }));
	try {
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins[id];
			Object.assign(plugin.settings, {
				linkTemplatePreset: "destination",
				pdfLinkOutputMode: "note",
				autoFocusPasteTarget: false,
				openHighlightsInLeftGroup: false,
			});
			await app.vault.create("outline-target.md", "unchanged");
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("outline-target.md"));
			app.workspace.setActiveLeaf(note, { focus: true });
			await app.vault.createBinary("outline-sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("outline-sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfOutlineLeaf", leaf);
			const owner = leaf.view.containerEl.ownerDocument.defaultView as Window | null;
			if (!owner) throw new Error("PDF fixture has no owner window");
			Reflect.set(window, "pdfOutlinePreviousActiveWindow", { value: activeWindow });
			activeWindow = owner;
			const clipboard = owner.navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Owner-window clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfOutlineClipboardRestore", { clipboard, descriptor });
			Reflect.deleteProperty(window, "pdfOutlineCopy");
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async (text: string) => { Reflect.set(window, "pdfOutlineCopy", text); },
			});
		}, { bytes: pdfBytes, id: PLUGIN_ID });

		const toolbar = page.locator('.hpp-pdf-toolbar[aria-label="PDF editor toolbar"]');
		await expect(toolbar).toBeVisible();
		await toolbar.locator('[aria-label="Sidebar options"]').click();
		await page.locator(".menu-item").filter({ hasText: /^Table of contents$/ }).click();
		const outline = page.locator(".pdf-outline-view");
		const chapter = outline.locator(".tree-item-self").filter({ hasText: /^Chapter Two2$/ });
		await chapter.locator(".collapse-icon").click();
		await expect(outline.locator(".tree-item .tree-item")).toHaveCount(1);
		await chapter.locator(".tree-item-inner").click();
		await expect.poll(() => page.evaluate(() => {
			const leaf = Reflect.get(window, "pdfOutlineLeaf");
			const target = Array.from((leaf.view.containerEl as HTMLElement).querySelectorAll<HTMLElement>(".textLayer span")).find((element) => element.textContent === "OUTLINE TARGET HEADING") as HTMLElement | undefined;
			const viewport = leaf.view.containerEl.querySelector(".pdf-viewer-container")?.getBoundingClientRect();
			const bounds = target?.getBoundingClientRect();
			return !!bounds && !!viewport && bounds.top >= viewport.top && bounds.top <= viewport.top + 120;
		}), { timeout: 8000 }).toBe(true);
		await chapter.click({ button: "right" });
		await page.locator(".menu-item").filter({ hasText: /^Output link to Chapter Two$/ }).click();
		await expect.poll(() => page.evaluate(() => {
			const note = (window as any).app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "outline-target.md");
			return note.view.editor.getValue().includes("[[outline-sample.pdf#page=2&offset=54,930]]");
		}), { timeout: 5000 }).toBe(true);
		expect(await page.evaluate(() => Reflect.get(window, "pdfOutlineCopy"))).toBeUndefined();
		const unchanged = await page.evaluate(async (expected) => {
			const app = (window as any).app;
			const file = app.vault.getFileByPath("outline-sample.pdf");
			return JSON.stringify(Array.from(new Uint8Array(await app.vault.readBinary(file)))) === JSON.stringify(expected);
		}, pdfBytes);
		expect(unchanged).toBe(true);
		await page.evaluate(async () => {
			const app = (window as any).app;
			const note = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "outline-target.md");
			await note.setViewState({ type: "markdown", state: { file: "outline-target.md", mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		});
		await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").click();
		await expect.poll(() => page.evaluate(() => {
			const app = (window as any).app;
			return {
				reused: app.workspace.activeLeaf === Reflect.get(window, "pdfOutlineLeaf"),
				count: app.workspace.getLeavesOfType("pdf").length,
			};
		}), { timeout: 8000, message: "outline link reuses the already open PDF" }).toEqual({ reused: true, count: 1 });
		await expect.poll(() => page.evaluate(() => {
			const leaf = Reflect.get(window, "pdfOutlineLeaf");
			const target = Array.from((leaf.view.containerEl as HTMLElement).querySelectorAll<HTMLElement>(".textLayer span"))
				.find((element) => element.textContent === "OUTLINE TARGET HEADING") as HTMLElement | undefined;
			const viewport = leaf.view.containerEl.querySelector(".pdf-viewer-container")?.getBoundingClientRect();
			const bounds = target?.getBoundingClientRect();
			return !!bounds && !!viewport && bounds.top >= viewport.top && bounds.top <= viewport.top + 120 && bounds.bottom <= viewport.bottom;
		}), { timeout: 8000, message: "outline link reveals its exact target" }).toBe(true);
		await page.evaluate(() => {
			const app = (window as any).app;
			const note = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "outline-target.md");
			app.workspace.setActiveLeaf(note, { focus: true });
		});
		await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").click({ modifiers: ["Control"] });
		await expect.poll(() => page.evaluate(() =>
			(window as any).app.workspace.getLeavesOfType("pdf").length
		), { timeout: 8000, message: "explicit new-tab navigation remains available" }).toBe(2);
		expect(run.errors).toEqual([]);
	} finally {
		try {
			await page.evaluate(() => {
				try {
					const restore = Reflect.get(window, "pdfOutlineClipboardRestore") as { clipboard: Clipboard; descriptor: PropertyDescriptor } | undefined;
					if (restore) Object.defineProperty(restore.clipboard, "writeText", restore.descriptor);
				} finally {
					const previous = Reflect.get(window, "pdfOutlinePreviousActiveWindow") as { value: Window } | undefined;
					if (previous) activeWindow = previous.value;
					Reflect.deleteProperty(window, "pdfOutlineClipboardRestore");
					Reflect.deleteProperty(window, "pdfOutlinePreviousActiveWindow");
					Reflect.deleteProperty(window, "pdfOutlineCopy");
					Reflect.deleteProperty(window, "pdfOutlineLeaf");
				}
			});
		} finally {
			await run.close();
		}
	}
});

test("routes a rectangular PDF embed link to the clipboard or note without modifying the PDF", async () => {
	const run = await launchObsidian();
	const page = run.page;
	const pdfBytes = Array.from(samplePdf({ background: [1, 1, 1] }).pdf);
	try {
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins[id];
			Reflect.set(window, "pdfRectInitialMarkdownFiles", app.vault.getFiles().filter((file: any) => file.extension === "md").map((file: any) => file.path));
			Object.assign(plugin.settings, { defaultHighlightColor: "yellow", pdfLinkOutputMode: "clipboard", autoFocusPasteTarget: false });
			await app.vault.create("rect-target.md", "unchanged");
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("rect-target.md"));
			app.workspace.setActiveLeaf(note, { focus: true });
			await app.vault.createBinary("rect-sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("rect-sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfRectLeaf", leaf);
			const owner = leaf.view.containerEl.ownerDocument.defaultView as Window | null;
			if (!owner) throw new Error("PDF fixture has no owner window");
			Reflect.set(window, "pdfRectPreviousActiveWindow", { value: activeWindow });
			activeWindow = owner;
			const clipboard = owner.navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Owner-window clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfRectClipboardRestore", { clipboard, descriptor });
			Reflect.deleteProperty(window, "pdfRectCopy");
			Reflect.set(window, "pdfRectClipboardWriteCount", 0);
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async (text: string) => {
					Reflect.set(window, "pdfRectCopy", text);
					Reflect.set(window, "pdfRectClipboardWriteCount", Number(Reflect.get(window, "pdfRectClipboardWriteCount")) + 1);
				},
			});
		}, { bytes: pdfBytes, id: PLUGIN_ID });

		const pdfPage = page.locator('.pdf-viewer-container .page[data-page-number="2"]');
		await expect(pdfPage).toBeVisible({ timeout: 15000 });
		const action = page.locator('button[data-hpp-pdf-rect-select]');
		await expect(action).toBeVisible({ timeout: 10000 });
		await action.click();
		await expect(action).toHaveAttribute("aria-pressed", "true");
		await expect(pdfPage).toHaveCSS("cursor", "crosshair");
		await page.keyboard.press("Escape");
		await expect(action).toHaveAttribute("aria-pressed", "false");
		await expect(pdfPage).not.toHaveCSS("cursor", "crosshair");
		expect(await page.evaluate(() => Reflect.get(window, "pdfRectCopy"))).toBeUndefined();
		await expect(page.locator(".hpp-pdf-rect-selection")).toHaveCount(0);

		await action.click();
		await pdfPage.scrollIntoViewIfNeeded();
		const pageBox = await pdfPage.boundingBox();
		if (!pageBox) throw new Error("Visible PDF page has no bounding box");
		const start = { x: pageBox.x + pageBox.width * 0.25, y: pageBox.y + pageBox.height * 0.25 };
		const end = { x: pageBox.x + pageBox.width * 0.6, y: pageBox.y + pageBox.height * 0.6 };
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(end.x, end.y, { steps: 5 });
		await expect(page.locator(".hpp-pdf-rect-selection")).toBeVisible();
		await page.mouse.up();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfRectCopy")), { timeout: 5000 })
			.toEqual(expect.any(String));

		const expectedRect = await page.evaluate(({ left, top, right, bottom }) => {
			const leaf = Reflect.get(window, "pdfRectLeaf");
			const pageView = leaf.view.viewer.child.pdfViewer.pdfViewer.getPageView(1);
			const element = pageView.div as HTMLElement;
			const bounds = element.getBoundingClientRect();
			const pageLeft = bounds.left + element.clientLeft;
			const pageTop = bounds.top + element.clientTop;
			const pageWidth = element.clientWidth || bounds.width;
			const pageHeight = element.clientHeight || bounds.height;
			const viewport = pageView.viewport;
			const convert = (x: number, y: number) => viewport.convertToPdfPoint(
				(x - pageLeft) * viewport.width / pageWidth,
				(y - pageTop) * viewport.height / pageHeight,
			);
			const points = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => convert(x, y));
			return [
				Math.round(Math.min(...points.map(([x]: number[]) => x))),
				Math.round(Math.min(...points.map(([, y]: number[]) => y))),
				Math.round(Math.max(...points.map(([x]: number[]) => x))),
				Math.round(Math.max(...points.map(([, y]: number[]) => y))),
			];
		}, { left: start.x, top: start.y, right: end.x, bottom: end.y });
		expect(await page.evaluate(() => Reflect.get(window, "pdfRectCopy")))
			.toBe(`![[rect-sample.pdf#page=2&rect=${expectedRect.join(",")}&color=yellow]]`);
		expect(await page.evaluate(() => Reflect.get(window, "pdfRectClipboardWriteCount"))).toBe(1);

		await page.evaluate((id) => (window as any).app.plugins.plugins[id].setPdfLinkOutputMode("note"), PLUGIN_ID);
		await expect.poll(() => page.evaluate((id) =>
			(window as any).app.plugins.plugins[id].settings.pdfLinkOutputMode, PLUGIN_ID)).toBe("note");
		await expect(action).toHaveAttribute("aria-pressed", "true");
		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(end.x, end.y, { steps: 5 });
		await page.mouse.up();
		const rectangleLink = `![[rect-sample.pdf#page=2&rect=${expectedRect.join(",")}&color=yellow]]`;
		await expect.poll(() => page.evaluate((link) => {
			const note = (window as any).app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view?.file?.path === "rect-target.md");
			return note.view.editor.getValue().includes(link);
		}, rectangleLink), { timeout: 5000 }).toBe(true);
		expect(await page.evaluate(() => Reflect.get(window, "pdfRectCopy")))
			.toBe(rectangleLink);
		expect(await page.evaluate(() => Reflect.get(window, "pdfRectClipboardWriteCount"))).toBe(1);

		const result = await page.evaluate(async () => {
			const app = (window as any).app;
			const pdf = app.vault.getFileByPath("rect-sample.pdf");
			const target = app.vault.getFileByPath("rect-target.md");
			return {
				pdfBytes: Array.from(new Uint8Array(await app.vault.readBinary(pdf))),
				note: await app.vault.read(target),
				markdownFiles: app.vault.getFiles().filter((file: any) => file.extension === "md").map((file: any) => file.path),
			};
		});
		const originalMarkdownFiles = await page.evaluate(() => Reflect.get(window, "pdfRectInitialMarkdownFiles") as string[]);
		expect(result.pdfBytes).toEqual(pdfBytes);
		expect(result.note).toContain(rectangleLink);
		expect(result.note).toContain("unchanged");
		expect(result.markdownFiles.sort()).toEqual([...originalMarkdownFiles, "rect-target.md"].sort());
		expect(run.errors).toEqual([]);
	} finally {
		try {
			await page.evaluate(() => {
				try {
					const restore = Reflect.get(window, "pdfRectClipboardRestore") as { clipboard: Clipboard; descriptor: PropertyDescriptor } | undefined;
					if (restore) Object.defineProperty(restore.clipboard, "writeText", restore.descriptor);
				} finally {
					const previous = Reflect.get(window, "pdfRectPreviousActiveWindow") as { value: Window } | undefined;
					if (previous) activeWindow = previous.value;
					Reflect.deleteProperty(window, "pdfRectClipboardRestore");
					Reflect.deleteProperty(window, "pdfRectPreviousActiveWindow");
					Reflect.deleteProperty(window, "pdfRectCopy");
					Reflect.deleteProperty(window, "pdfRectClipboardWriteCount");
					Reflect.deleteProperty(window, "pdfRectInitialMarkdownFiles");
				}
			});
		} finally {
			await run.close();
		}
	}
});


test("selecting a PDF page thumbnail only navigates to that page", async ({}, testInfo) => {
	const run = await launchObsidian();
	const page = run.page;
	const pdfBytes = Array.from(buildSyntheticPdf(
		Array.from({ length: 30 }, (_, index) => [{ text: `PAGE ${index + 1}`, size: 28, x: 72, y: 760 }]),
		{},
		[1, 1, 1],
	));
	try {
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins[id];
			await app.vault.create("thumb-target.md", "unchanged");
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("thumb-target.md"));
			app.workspace.setActiveLeaf(note, { focus: true });
			const markdownBefore = app.vault.getFiles().filter((file: any) => file.extension === "md").map((file: any) => file.path);
			await app.vault.createBinary("thumb-sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("thumb-sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfThumbLeaf", leaf);
			Reflect.set(window, "pdfThumbMarkdownBefore", markdownBefore);
			Reflect.set(window, "pdfThumbCopyWrites", []);
			const owner = leaf.view.containerEl.ownerDocument.defaultView as Window | null;
			if (!owner) throw new Error("PDF fixture has no owner window");
			Reflect.set(window, "pdfThumbPreviousActiveWindow", { value: activeWindow });
			activeWindow = owner;
			const clipboard = owner.navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Owner-window clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfThumbClipboardRestore", { clipboard, descriptor });
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async (text: string) => {
					(Reflect.get(window, "pdfThumbCopyWrites") as string[]).push(text);
				},
			});
		}, { bytes: pdfBytes, id: PLUGIN_ID });

		const toolbar = page.locator('.hpp-pdf-toolbar[aria-label="PDF editor toolbar"]');
		await expect(toolbar).toBeVisible();
		const thumbnailsButton = toolbar.locator('[aria-label="Sidebar options"]');
		await expect(thumbnailsButton).toBeVisible();
		await thumbnailsButton.click();
		await page.locator(".menu-item").filter({ hasText: /^Thumbnails$/ }).click();
		const sidebar = page.locator('.pdf-sidebar-container[data-view="1"]');
		await expect(sidebar).toBeVisible();
		await expect.poll(() => sidebar.locator(".pdf-thumbnail-view").evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
		const layout = await sidebar.evaluate((element) => {
			const host = element.parentElement;
			const list = element.querySelector<HTMLElement>(".pdf-thumbnail-view");
			const viewer = host?.querySelector<HTMLElement>(".pdf-viewer-container");
			if (!host || !list || !viewer) throw new Error("Missing PDF thumbnail layout elements");
			const sidebarBox = element.getBoundingClientRect();
			const hostBox = host.getBoundingClientRect();
			const viewerBox = viewer.getBoundingClientRect();
			return {
				sidebarBottom: sidebarBox.bottom,
				hostBottom: hostBox.bottom,
				sidebarRight: sidebarBox.right,
				viewerLeft: viewerBox.left,
				listHeight: list.clientHeight,
				listScrollHeight: list.scrollHeight,
			};
		});
		expect(layout.sidebarBottom, "Thumbnail pane stays within the PDF view").toBeLessThanOrEqual(layout.hostBottom + 1);
		expect(layout.listScrollHeight, "Thumbnail list scrolls within the pane").toBeGreaterThan(layout.listHeight);
		expect(layout.viewerLeft, "Thumbnail pane does not cover the PDF viewer").toBeGreaterThanOrEqual(layout.sidebarRight - 1);
		const pageThree = sidebar.locator('.thumbnail[data-page-number="3"]');
		await expect(pageThree).toBeVisible();
		await pageThree.click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfThumbLeaf").view.viewer.child.pdfViewer.pdfViewer.currentPageNumber)).toBe(3);
		await expect(pageThree).toHaveClass(/selected/);
		await expect.poll(() => pageThree.locator("img").evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
		await expect(toolbar.locator('[aria-label="Toggle sidebar"]')).toBeVisible();
		const result = await page.evaluate(async () => {
			const app = (window as any).app;
			const pdf = app.vault.getFileByPath("thumb-sample.pdf");
			const note = app.vault.getFileByPath("thumb-target.md");
			return {
				pdfBytes: Array.from(new Uint8Array(await app.vault.readBinary(pdf))),
				note: await app.vault.read(note),
				markdownFiles: app.vault.getFiles().filter((file: any) => file.extension === "md").map((file: any) => file.path),
				copyWrites: Reflect.get(window, "pdfThumbCopyWrites"),
			};
		});
		expect(result.pdfBytes).toEqual(pdfBytes);
		expect(result.note).toBe("unchanged");
		expect(result.markdownFiles.sort()).toEqual((await page.evaluate(() => Reflect.get(window, "pdfThumbMarkdownBefore") as string[])).sort());
		expect(result.copyWrites).toEqual([]);
		await sidebar.screenshot({ path: testInfo.outputPath("pdf-thumbnail-sidebar.png") });
		const narrowLayout = await sidebar.evaluate((element) => {
			element.style.width = "150px";
			const list = element.querySelector<HTMLElement>(".pdf-thumbnail-view");
			if (!list) throw new Error("PDF thumbnail list is missing");
			return { width: list.clientWidth, scrollWidth: list.scrollWidth };
		});
		expect(narrowLayout.scrollWidth).toBeLessThanOrEqual(narrowLayout.width + 1);
		await sidebar.screenshot({ path: testInfo.outputPath("pdf-thumbnail-sidebar-narrow.png") });
		expect(run.errors).toEqual([]);
	} finally {
		try {
			await page.evaluate(() => {
				try {
					const restore = Reflect.get(window, "pdfThumbClipboardRestore") as { clipboard: Clipboard; descriptor: PropertyDescriptor } | undefined;
					if (restore) Object.defineProperty(restore.clipboard, "writeText", restore.descriptor);
				} finally {
					const previous = Reflect.get(window, "pdfThumbPreviousActiveWindow") as { value: Window } | undefined;
					if (previous) activeWindow = previous.value;
					for (const key of ["pdfThumbClipboardRestore", "pdfThumbPreviousActiveWindow", "pdfThumbCopyWrites", "pdfThumbMarkdownBefore", "pdfThumbLeaf"]) {
						Reflect.deleteProperty(window, key);
					}
				}
			});
		} finally {
			await run.close();
		}
	}
});


for (const steady of [false, true]) test(`visits a rectangle from its reading preview in the existing PDF tab${steady ? " with Steady Links" : ""}`, async () => {
	const run = await launchObsidian(steady ? { steadyLinksRepo: "C:/Users/scott/repos/obsidian-steady-links" } : {});
	const page = run.page;
	const bytes = Array.from(samplePdf({ background: [1, 1, 1] }).pdf);
	try {
		await page.evaluate(async (pdfBytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("arrival.pdf", Uint8Array.from(pdfBytes).buffer);
			await app.vault.create("arrival.md", "[[arrival.pdf#page=2&rect=60,180,540,420|Rectangle]]");
			const pdf = app.workspace.getLeaf("tab");
			await pdf.openFile(app.vault.getFileByPath("arrival.pdf"));
			Reflect.set(window, "arrivalPdfLeaf", pdf);
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("arrival.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		}, bytes);
		const link = page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link");
		await expect(link).toBeVisible();
		await link.hover();
		const preview = page.locator(".popover.hover-popover.commons-pdf-preview-enhanced");
		await expect(preview.locator("button.commons-preview-open")).toBeVisible({ timeout: 15000 });
		await preview.locator("button.commons-preview-open").click();
		await expect.poll(() => page.evaluate(() => {
			const app = (window as any).app;
			return { reused: app.workspace.activeLeaf === Reflect.get(window, "arrivalPdfLeaf"), count: app.workspace.getLeavesOfType("pdf").length };
		}), { timeout: 8000 }).toEqual({ reused: true, count: 1 });
		await expect.poll(() => page.evaluate(() => {
			const leaf = Reflect.get(window, "arrivalPdfLeaf");
			const outline = leaf.view.containerEl.querySelector(".commons-pdf-link-flash .commons-target-outline");
			if (!(outline instanceof SVGElement)) return false;
			const bounds = outline.getBoundingClientRect();
			const viewport = leaf.view.containerEl.querySelector(".pdf-viewer-container").getBoundingClientRect();
			return Number(getComputedStyle(outline.closest(".commons-pdf-link-flash")!).opacity) > 0 &&
				bounds.width > 0 && bounds.height > 0 && bounds.bottom > viewport.top && bounds.top < viewport.bottom;
		}), { timeout: 8000, intervals: [20, 40, 80] }).toBe(true);
		const flash = page.locator(".workspace-leaf.mod-active .commons-pdf-link-flash .commons-target-outline");
		const flashBox = await flash.boundingBox();
		const viewport = await page.locator(".workspace-leaf.mod-active .pdf-viewer-container").boundingBox();
		if (!flashBox || !viewport) throw new Error("Rectangle flash has no visible bounds");
		const left = Math.max(flashBox.x, viewport.x, 0);
		const top = Math.max(flashBox.y, viewport.y, 0);
		const right = Math.min(flashBox.x + flashBox.width, viewport.x + viewport.width);
		const bottom = Math.min(flashBox.y + flashBox.height, viewport.y + viewport.height);
		if (right - left < 2 || bottom - top < 2) throw new Error("Rectangle flash is outside the viewport");
		const clip = { x: left, y: top, width: right - left, height: bottom - top };
		const during = await page.screenshot({ clip });
		await expect(flash).toHaveCount(0, { timeout: 5000 });
		const after = await page.screenshot({ clip });
		const changedPixels = await page.evaluate(async ({ first, second }) => {
			const pixels = async (data: string): Promise<Uint8ClampedArray> => {
				const image = new Image();
				image.src = "data:image/png;base64," + data;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.naturalWidth;
				canvas.height = image.naturalHeight;
				const context = canvas.getContext("2d");
				if (!context) throw new Error("Cannot inspect flash screenshot pixels");
				context.drawImage(image, 0, 0);
				return context.getImageData(0, 0, canvas.width, canvas.height).data;
			};
			const a = await pixels(first);
			const b = await pixels(second);
			if (a.length !== b.length) throw new Error("Flash screenshots have different sizes");
			let count = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) count++;
			}
			return count;
		}, { first: during.toString("base64"), second: after.toString("base64") });
		expect(changedPixels, "the rectangle flash must change painted pixels before fading").toBeGreaterThan(50);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("review regression: view link preserves a two-page viewport without viewer chrome", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const pdfBytes = Array.from(buildSyntheticPdf([
			[{ text: "FIRST PAGE", size: 20, x: 72, y: 700 }],
			[{ text: "SECOND PAGE", size: 20, x: 72, y: 700 }],
		], {}, [1, 1, 1], 842, { outline: { title: "First section", page: 1 } }));
		await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("review.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("review.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "reviewLeaf", leaf);
			app.plugins.plugins["html-plus-plus"].settings.linkTemplatePreset = "destination";
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			const clipboard = activeWindow.navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw Error("clipboard not configurable");
			Object.defineProperty(clipboard, "writeText", { ...descriptor, value: async (text: string) => Reflect.set(window, "pdfPageViewCopy", text) });
		}, pdfBytes);
		await expect(page.locator('.pdf-viewer-container .page[data-page-number="1"] canvas')).toBeVisible();
		await page.evaluate(() => {
			const leaf = Reflect.get(window, "reviewLeaf");
			const viewer = leaf.view.viewer.child.pdfViewer.pdfViewer;
			viewer.currentScaleValue = "0.7";
		});
		await page.waitForTimeout(500);
		await page.evaluate(() => {
			const leaf = Reflect.get(window, "reviewLeaf");
			const viewer = leaf.view.viewer.child.pdfViewer.pdfViewer;
			viewer.currentPageNumber = 2;
			const scroller = leaf.view.containerEl.querySelector(".pdf-viewer-container");
			const first = viewer.getPageView(0).div;
			scroller.scrollTop += first.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top - 180;
		});
		await page.waitForTimeout(500);
		const savedBottom = await page.evaluate(() => {const l=Reflect.get(window,"reviewLeaf"),c=l.view.containerEl.querySelector(".pdf-viewer-container");return l.view.viewer.child.pdfViewer.pdfViewer.getPageView(0).div.getBoundingClientRect().bottom-c.getBoundingClientRect().top;});
		const savedHeight = await page.evaluate(() => Reflect.get(window, "reviewLeaf").view.viewer.child.pdfViewer.pdfViewer.getPageView(0).div.getBoundingClientRect().height as number);
		const link = await runCopyToolbarAction(page, "view");
		await page.evaluate(async (link) => {
			const app = (window as any).app;
			await app.vault.create("review.md", link);
			const note = app.workspace.getLeaf("tab");
			await note.openFile(app.vault.getFileByPath("review.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(note, { focus: true });
		}, link);
		await page.locator('.workspace-leaf.mod-active a.internal-link').hover();
		const preview = page.locator('.popover.hover-popover.commons-pdf-preview-enhanced');
		await expect(preview.locator('button.commons-preview-open')).toBeVisible({timeout:15000});
		// Exercise the native open-sidebar state even though the preview hides its controls.
		await preview.locator('.pdf-toolbar [aria-label="Toggle sidebar"]').evaluate((button: HTMLElement) => button.click());
		await expect(preview.locator(".pdf-sidebar-container"), "preview must hide an open native sidebar").toBeHidden();
		await expect(preview.locator(".pdf-toolbar").first()).toBeHidden();
		expect(link).toContain("#page=1&offset=");
		const expectedFraction = savedBottom / savedHeight;
		expect(Number.isFinite(expectedFraction)).toBe(true);
		await expect.poll(() => preview.evaluate((root) => {
			const scroller = root.querySelector<HTMLElement>(".pdf-viewer-container")!;
			const first = scroller.querySelector('.page[data-page-number="1"]')!.getBoundingClientRect();
			return (first.bottom - scroller.getBoundingClientRect().top - 8) / first.height;
		}), { message: "offset previews must put the saved point near the top" }).toBeCloseTo(expectedFraction, 2);
		await page.evaluate(() => {const l=Reflect.get(window,"reviewLeaf"); l.view.containerEl.querySelector(".pdf-viewer-container").scrollTop=0;});
		await preview.locator("button.commons-preview-open").click();
		await expect.poll(() => page.evaluate(() => {const l=Reflect.get(window,"reviewLeaf"),c=l.view.containerEl.querySelector(".pdf-viewer-container");return l.view.viewer.child.pdfViewer.pdfViewer.getPageView(0).div.getBoundingClientRect().bottom-c.getBoundingClientRect().top;}), {timeout:10000}).toBeCloseTo(savedBottom, -1);
		expect(run.errors).toEqual([]);
	} finally { await run.close(); }
});
