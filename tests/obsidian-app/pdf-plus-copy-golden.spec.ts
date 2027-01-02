import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { buildSyntheticPdf, selectionPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const TEXT_LAYER = '.pdf-viewer-container .page[data-page-number="2"] .textLayer > span';
const COPY_NOTE = "PDF++ Copy Goldens.md";
const OUTPUTS_SELECTOR = ".markdown-reading-view a.internal-link, .markdown-preview-view a.internal-link";

function hash(file: string): string {
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

interface CopyCase {
	name: string;
	target: Locator;
	start: string;
	endTarget?: Locator;
	end: string;
	expectedText: string;
	expectedOutput: string;
}

async function textPoint(target: Locator, text: string, last: boolean): Promise<{ x: number; y: number }> {
	return target.evaluate((span, { text, last }) => {
		const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
		const nodes: Text[] = [];
		while (walker.nextNode()) nodes.push(walker.currentNode as Text);
		const combined = nodes.map((node) => node.data).join("");
		const match = combined.indexOf(text as string);
		if (match < 0) throw new Error("Synthetic selection text was not found");
		let remaining = match + (last ? (text as string).length - 1 : 0);
		const node = nodes.find((candidate) => {
			if (remaining < candidate.data.length) return true;
			remaining -= candidate.data.length;
			return false;
		});
		if (!node) throw new Error("Synthetic selection endpoint was not found");
		const range = document.createRange();
		range.setStart(node, remaining);
		range.setEnd(node, remaining + 1);
		const rect = range.getBoundingClientRect();
		return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
	}, { text, last });
}

async function selectTextByMouse(
	page: Page,
	startTarget: Locator,
	startText: string,
	endTarget: Locator,
	endText: string,
	expectedText: string,
): Promise<void> {
	await startTarget.scrollIntoViewIfNeeded();
	await endTarget.scrollIntoViewIfNeeded();
	// The text layer can still be re-laid out under load; press only once the start is settled and uncovered.
	await expect.poll(async () => {
		const before = await textPoint(startTarget, startText, false);
		await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
		const after = await textPoint(startTarget, startText, false);
		if (Math.abs(after.x - before.x) > 0.5 || Math.abs(after.y - before.y) > 0.5) return "moving";
		return startTarget.evaluate((element, point) => {
			const hit = document.elementFromPoint(point.x, point.y);
			return element.contains(hit) ? "ready" : "covered by " + (hit?.className ?? "nothing");
		}, after);
	}).toBe("ready");
	await waitForStableToolbar(page);
	const start = await textPoint(startTarget, startText, false);
	const end = await textPoint(endTarget, endText, true);
	const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
	const dx = (end.x - start.x) / length;
	const dy = (end.y - start.y) / length;
	await page.mouse.move(start.x - dx * 2, start.y - dy * 2);
	await page.mouse.down();
	const selected = (): Promise<string> => page.evaluate(() => (window.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim());
	await page.mouse.move(end.x + dx * 2, end.y + dy * 2, { steps: 8 });
	// Keep the button down until the selection catches up.
	await expect.poll(async () => {
		await page.mouse.move(end.x + dx * 2, end.y + dy * 2);
		return selected();
	}).toBe(expectedText);
	await page.mouse.up();
	await expect.poll(selected).toBe(expectedText);
}

// After a copy, PDF++ shows "Link copied" in the native toolbar. It overflows the
// toolbar into a scrollbar, and the page jumps 12px when the label clears.
async function waitForStableToolbar(page: Page): Promise<void> {
	await expect(page.locator(".pdf-plus-color-palette", { hasText: "Link copied" })).toHaveCount(0, { timeout: 15_000 });
}

async function installClipboardCapture(page: Page): Promise<void> {
	await page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]').evaluate((item) => {
		const clipboard = navigator.clipboard;
		const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
		if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
		Reflect.set(window, "pdfPlusClipboardWriteDescriptor", descriptor);
		item.addEventListener("pointerup", (event) => {
			const writeText = async (text: string) => { Reflect.set(window, "pdfPlusCopyOutput", text); };
			try {
				Object.defineProperty(clipboard, "writeText", { ...descriptor, value: writeText });
				if (clipboard.writeText !== writeText) throw new Error("Clipboard interception did not take effect");
			} catch (error) {
				Reflect.set(window, "pdfPlusClipboardPatchError", String(error));
				event.stopImmediatePropagation();
			}
		}, { capture: true, once: true });
	});
}

async function restoreClipboardCapture(page: Page): Promise<void> {
	await page.evaluate(() => {
		const descriptor = Reflect.get(window, "pdfPlusClipboardWriteDescriptor") as PropertyDescriptor | undefined;
		if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
		Reflect.deleteProperty(window, "pdfPlusClipboardWriteDescriptor");
	});
}

async function copyWithYellowPalette(page: Page): Promise<string> {
	await page.evaluate(() => {
		Reflect.deleteProperty(window, "pdfPlusCopyOutput");
		Reflect.deleteProperty(window, "pdfPlusClipboardPatchError");
	});
	await installClipboardCapture(page);
	try {
		await page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]').click();
		const state = await page.evaluate(() => ({
			output: Reflect.get(window, "pdfPlusCopyOutput"),
			patchError: Reflect.get(window, "pdfPlusClipboardPatchError"),
		}));
		expect(state.patchError).toBeUndefined();
		if (typeof state.output !== "string") throw new Error("PDF++ palette did not write a link through the clipboard API");
		return state.output;
	} finally {
		await restoreClipboardCapture(page);
	}
}

async function copyWithHtmlPalette(page: Page): Promise<string> {
	await page.evaluate(() => {
		Reflect.deleteProperty(window, "pdfSelectionCopyOutput");
		Reflect.deleteProperty(window, "pdfSelectionClipboardError");
		const clipboard = navigator.clipboard;
		const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
		if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
		Reflect.set(window, "pdfSelectionClipboardDescriptor", descriptor);
		Object.defineProperty(clipboard, "writeText", {
			...descriptor,
			value: async (text: string) => {
				Reflect.set(window, "pdfSelectionCopyOutput", text);
			},
		});
	});
	try {
		await page.locator('.hpp-pdf-copy-palette button[data-highlight-color="yellow"]').click();
		const output = await page.evaluate(() => Reflect.get(window, "pdfSelectionCopyOutput"));
		if (typeof output !== "string") throw new Error("HTML++ PDF palette did not write a link through the clipboard API");
		return output;
	} finally {
		await page.evaluate(() => {
			const descriptor = Reflect.get(window, "pdfSelectionClipboardDescriptor") as PropertyDescriptor | undefined;
			if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
			Reflect.deleteProperty(window, "pdfSelectionClipboardDescriptor");
		});
	}
}

async function copyWithHtmlCommand(page: Page): Promise<string> {
	await page.evaluate(() => {
		const clipboard = navigator.clipboard;
		const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
		if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
		Reflect.set(window, "pdfSelectionClipboardDescriptor", descriptor);
		Reflect.deleteProperty(window, "pdfSelectionCommandOutput");
		Object.defineProperty(clipboard, "writeText", {
			...descriptor,
			value: async (text: string) => { Reflect.set(window, "pdfSelectionCommandOutput", text); },
		});
		window.getSelection()?.removeAllRanges();
	});
	try {
		await runHtmlCopyCommand(page);
		await expect.poll(async () =>
			typeof await page.evaluate(() => Reflect.get(window, "pdfSelectionCommandOutput")) === "string",
		{ timeout: 5000 }).toBe(true);
		const output = await page.evaluate(() => Reflect.get(window, "pdfSelectionCommandOutput"));
		if (typeof output !== "string") throw new Error("HTML++ PDF command did not write the cached selection through the clipboard API");
		return output;
	} finally {
		await page.evaluate(() => {
			const descriptor = Reflect.get(window, "pdfSelectionClipboardDescriptor") as PropertyDescriptor | undefined;
			if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
			Reflect.deleteProperty(window, "pdfSelectionClipboardDescriptor");
		});
	}
}

async function runHtmlCopyCommand(page: Page): Promise<void> {
	await page.keyboard.press("Control+P");
	const prompt = page.locator(".prompt-input");
	await expect(prompt).toBeVisible();
	await prompt.fill("Output PDF selection link");
	await expect(page.locator(".suggestion-item.is-selected")).toContainText("Output PDF selection link");
	await page.keyboard.press("Enter");
	await expect(prompt).not.toBeVisible();
}

async function installClipboardWriteCapture(page: Page, outputKey: string): Promise<void> {
	await page.evaluate((key) => {
		const clipboard = navigator.clipboard;
		const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
		if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
		Reflect.set(window, "pdfRectWriteTextDescriptor", descriptor);
		Object.defineProperty(clipboard, "writeText", {
			...descriptor,
			value: async (text: string) => { Reflect.set(window, key, text); },
		});
	}, outputKey);
}

async function restoreClipboardWriteCapture(page: Page): Promise<void> {
	await page.evaluate(() => {
		const descriptor = Reflect.get(window, "pdfRectWriteTextDescriptor") as PropertyDescriptor | undefined;
		if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
		Reflect.deleteProperty(window, "pdfRectWriteTextDescriptor");
	});
}

async function installClipboardSink(page: Page, outputKey: string): Promise<void> {
	await page.evaluate((outputKey) => {
		const descriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
		if (descriptor && !descriptor.configurable) throw new Error("Clipboard property cannot be safely intercepted");
		Reflect.set(window, "pdfSelectionClipboardProperty", descriptor ?? null);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: async (text: string) => { Reflect.set(window, outputKey, text); } },
		});
	}, outputKey);
}

async function restoreClipboardProperty(page: Page): Promise<void> {
	await page.evaluate(() => {
		const descriptor = Reflect.get(window, "pdfSelectionClipboardProperty") as PropertyDescriptor | null;
		if (descriptor) Object.defineProperty(navigator, "clipboard", descriptor);
		else Reflect.deleteProperty(navigator, "clipboard");
		Reflect.deleteProperty(window, "pdfSelectionClipboardProperty");
	});
}

async function openPdfInMain(page: Page, pdf: Buffer): Promise<void> {
	await page.evaluate(async ({ bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
		app.workspace.setActiveLeaf(leaf, { focus: true });
		Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
	}, { bytes: Array.from(pdf) });
	await focusPdf(page);
	await scrollPdfPageIntoView(page, 2);
}

async function scrollPdfPageIntoView(page: Page, pageNumber: number): Promise<void> {
	const pdfPage = page.locator(`.pdf-viewer-container .page[data-page-number="${pageNumber}"]`);
	await expect(pdfPage).toHaveCount(1, { timeout: 15_000 });
	await pdfPage.evaluate((element) => {
		const viewer = element.closest<HTMLElement>(".pdf-viewer-container");
		if (!viewer) throw new Error("PDF page has no viewer container");
		viewer.scrollTop += element.getBoundingClientRect().top - viewer.getBoundingClientRect().top - 8;
	});
}

async function openPdfInPopout(main: Page, pdf: Buffer): Promise<Page> {
	await main.evaluate(async ({ bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("window");
		await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const win = leaf.view.containerEl.ownerDocument.defaultView;
		if (!win) throw new Error("PDF pop-out window is unavailable");
		Reflect.set(win, "pdfPlusSelectionLeaf", leaf);
	}, { bytes: Array.from(pdf) });
	let popout: Page | undefined;
	await expect.poll(async () => {
		for (const candidate of main.context().pages()) {
			if (candidate !== main && await candidate.locator(".pdf-viewer-container").count()) {
				popout = candidate;
				return true;
			}
		}
		return false;
	}, { timeout: 15_000 }).toBe(true);
	if (!popout) throw new Error("PDF pop-out was not found");
	await focusPdf(popout);
	await scrollPdfPageIntoView(popout, 2);
	return popout;
}

async function closeStartupSettings(page: Page): Promise<void> {
	for (const candidate of page.context().pages()) {
		if (candidate !== page && candidate.url() === "about:blank" && (await candidate.title()).startsWith("Settings - ")) await candidate.close();
	}
	await page.bringToFront();
}

async function focusPdf(page: Page): Promise<void> {
	await closeStartupSettings(page);
	await page.evaluate(() => {
		const app = (window as any).app;
		const leaf = Reflect.get(window, "pdfPlusSelectionLeaf");
		app.workspace.setActiveLeaf(leaf, { focus: true });
		leaf.view.containerEl.ownerDocument.defaultView?.focus();
	});
}

async function setSteadyLinksEnabled(page: Page, enabled: boolean): Promise<void> {
	await page.evaluate(async (enabled) => {
		const plugins = (window as any).app.plugins;
		if (enabled) await plugins.enablePluginAndSave("steady-links");
		else await plugins.disablePluginAndSave("steady-links");
	}, enabled);
	await expect.poll(() => page.evaluate(() => !!(window as any).app.plugins.plugins["steady-links"])).toBe(enabled);
}

async function verifyPageOnlyControl(page: Page, outputs: string[]): Promise<void> {
	await page.addStyleTag({ content: ".pdf-viewer-container { max-height: 120px !important; }" });
	const link = page.locator('a.internal-link[data-href="sample.pdf#page=2"]').last();
	await expect(link).toBeVisible();
	await link.click();
	const ranges = outputs.map((output) => {
		const params = new URLSearchParams(output.slice(output.indexOf("#") + 1, output.indexOf("|")));
		const values = params.get("selection")?.split(",").map(Number);
		if (values?.length !== 4 || !values.every(Number.isFinite)) throw new Error("Expected a PDF text-selection range");
		return { first: values[0], last: values[2] };
	});
	await expect.poll(() => page.evaluate((ranges) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view?.file?.path === "sample.pdf");
		const root = leaf?.view?.containerEl as HTMLElement | undefined;
		const scroller = root?.querySelector<HTMLElement>(".pdf-viewer-container");
		const page = root?.querySelector<HTMLElement>('.page[data-page-number="2"]');
		const nodes = Array.from(page?.querySelectorAll<HTMLElement>(".textLayerNode[data-idx]") ?? []);
		const viewport = scroller?.getBoundingClientRect();
		const pageRect = page?.getBoundingClientRect();
		if (!viewport || viewport.height === 0 || !pageRect || pageRect.bottom <= viewport.top || pageRect.top >= viewport.bottom ||
			!ranges.every((range) => nodes.some((node) => Number(node.dataset.idx) === range.first) && nodes.some((node) => Number(node.dataset.idx) === range.last))) return null;
		return ranges.map((range) => nodes
			.filter((node) => Number(node.dataset.idx) >= range.first && Number(node.dataset.idx) <= range.last)
			.some((node) => {
				const rect = node.getBoundingClientRect();
				return rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom && rect.right > viewport.left && rect.left < viewport.right;
			}));
	}, ranges), { timeout: 15_000, message: "page-only navigation must leave every selection outside the constrained viewport" }).toEqual(outputs.map(() => false));
	await page.evaluate(async (note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(note), { state: { mode: "preview", source: true } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, COPY_NOTE);
}

async function verifyCopiedLink(page: Page, expectedText: string, expectedOutput: string, outputIndex: number): Promise<void> {
	if (outputIndex > 0) {
		await page.evaluate(async (note) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath(note), { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, COPY_NOTE);
	}
	const fragmentEnd = expectedOutput.includes("|")
		? expectedOutput.indexOf("|")
		: expectedOutput.indexOf("]]");
	const params = new URLSearchParams(expectedOutput.slice(expectedOutput.indexOf("#") + 1, fragmentEnd));
	const pageNumber = Number(params.get("page"));
	const values = params.get("selection")?.split(",").map(Number);
	if (values?.length !== 4 || !values.every(Number.isFinite) || !Number.isInteger(pageNumber)) throw new Error("Expected a PDF page and text-selection range");
	const expectedRange = [[values[0], values[1]], [values[2], values[3]]];
	const expectedHref = expectedOutput.slice(2, fragmentEnd);
	const link = page.locator('a.internal-link[data-href="' + expectedHref + '"]').last();
	await expect(link).toBeVisible();
	await link.click();
	await expect.poll(() => page.evaluate(({ pageNumber, expectedRange }) => {
		const app = (window as any).app;
		return app.workspace.getLeavesOfType("pdf").some((leaf: any) => {
			const highlight = leaf.view?.viewer?.child?.subpathHighlight;
			return leaf.view?.file?.path === "sample.pdf" && highlight?.type === "text" && highlight.page === pageNumber && JSON.stringify(highlight.range) === JSON.stringify(expectedRange);
		});
	}, { pageNumber, expectedRange })).toBe(true);
	await expect.poll(() => page.evaluate(({ pageNumber, expectedRange }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => {
			const highlight = item.view?.viewer?.child?.subpathHighlight;
			return item.view?.file?.path === "sample.pdf" && highlight?.type === "text" && highlight.page === pageNumber && JSON.stringify(highlight.range) === JSON.stringify(expectedRange);
		});
		const root = leaf?.view?.containerEl as HTMLElement | undefined;
		const page = root?.querySelector<HTMLElement>('.page[data-page-number="' + pageNumber + '"]');
		const scroller = root?.querySelector<HTMLElement>(".pdf-viewer-container");
		const nodes = Array.from(page?.querySelectorAll<HTMLElement>(".textLayerNode[data-idx]") ?? []);
		const [[beginIndex, beginOffset], [endIndex, endOffset]] = expectedRange as [[number, number], [number, number]];
		const selectedNodes = nodes.filter((node) => Number(node.dataset.idx) >= beginIndex && Number(node.dataset.idx) <= endIndex);
		const selectedText = selectedNodes.map((node, index) => {
			let value = node.textContent ?? "";
			if (beginIndex === endIndex) return value.slice(beginOffset, endOffset);
			if (index === 0) value = value.slice(beginOffset);
			if (index === selectedNodes.length - 1) value = value.slice(0, endOffset);
			return value;
		}).join(" ").replace(/\s+/g, " ").trim();
		const viewport = scroller?.getBoundingClientRect();
		const visible = selectedNodes.length > 0 && !!viewport && selectedNodes.every((node) => {
			const rect = node.getBoundingClientRect();
			return rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom && rect.right > viewport.left && rect.left < viewport.right;
		});
		const textPointAt = (element: HTMLElement | undefined, offset: number) => {
			if (!element) return null;
			const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
			while (walker.nextNode()) {
				const node = walker.currentNode as Text;
				if (offset <= node.length) return { node, offset };
				offset -= node.length;
			}
			return null;
		};
		const start = textPointAt(nodes.find((node) => Number(node.dataset.idx) === beginIndex), beginOffset);
		const end = textPointAt(nodes.find((node) => Number(node.dataset.idx) === endIndex), endOffset);
		const range = start && end ? start.node.ownerDocument.createRange() : null;
		if (range && start && end) {
			range.setStart(start.node, start.offset);
			range.setEnd(end.node, end.offset);
		}
		const fragments = Array.from(range?.getClientRects() ?? []).filter((rect) => rect.width > 0 && rect.height > 0);
		const rangeVisible = !!viewport && fragments.length > 0 && fragments.every((rect) =>
			rect.bottom > viewport.top && rect.top < viewport.bottom && rect.right > viewport.left && rect.left < viewport.right);
		const repeated = expectedRange[0][0] === 8
			? nodes.filter((node) => node.textContent === "REPEATED PHRASE")
			: [];
		const competingOffscreen = expectedRange[0][0] !== 8 || (repeated.length === 2 && !!viewport && repeated.some((node) => {
			if (Number(node.dataset.idx) === expectedRange[0][0]) return false;
			const rect = node.getBoundingClientRect();
			return rect.bottom <= viewport.top || rect.top >= viewport.bottom || rect.right <= viewport.left || rect.left >= viewport.right;
		}));
		return {
			file: leaf?.view?.file?.path,
			page: leaf?.view?.viewer?.child?.subpathHighlight?.page,
			range: leaf?.view?.viewer?.child?.subpathHighlight?.range,
			selectedText,
			visible,
			rangeVisible,
			competingOffscreen,
		};
	}, { pageNumber, expectedRange }), { timeout: 15_000 }).toMatchObject({ file: "sample.pdf", page: pageNumber, range: expectedRange, selectedText: expectedText, visible: true, rangeVisible: true, competingOffscreen: true });
}

test("copies an ordinary PDF text selection through the HTML++ fallback palette", async () => {
	test.setTimeout(180_000);
	const steadyLinksHash = hash(join(STEADY_LINKS_REPO, "main.js"));
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const pdf = selectionPdf([1, 0.8, 0.8]);
	const stockRun = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(stockRun.page, false);
		await stockRun.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
		}, { bytes: Array.from(pdf) });
		await focusPdf(stockRun.page);
		const target = stockRun.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(stockRun.page, target, expectedText, target, expectedText, expectedText);
		await expect(stockRun.page.locator('.hpp-pdf-copy-palette')).toBeVisible({ timeout: 15_000 });
		const output = await copyWithHtmlPalette(stockRun.page);
		expect(output).toBe("[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]]");
		await stockRun.page.evaluate(async ({ note, output }) => {
			const app = (window as any).app;
			for (const leaf of app.workspace.getLeavesOfType("pdf")) leaf.detach();
			const noteFile = await app.vault.create(note, output);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(noteFile, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { note: COPY_NOTE, output });
		await verifyCopiedLink(stockRun.page, expectedText, output, 0);
		expect(await stockRun.page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
		expect(hash(join(STEADY_LINKS_REPO, "main.js"))).toBe(steadyLinksHash);
	} finally {
		await stockRun.close();
	}
	expect(stockRun.errors).toEqual([]);
});

test("writes a selected PDF text link to the note in note output mode", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		await run.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			const note = await app.vault.create("PDF selection target.md", "before AFTER");
			const noteLeaf = app.workspace.getLeaf("tab");
			await noteLeaf.openFile(note);
			noteLeaf.view.editor.setCursor({ line: 0, ch: 6 });
			app.workspace.setActiveLeaf(noteLeaf, { focus: true });
			const plugin = app.plugins.plugins["html-plus-plus"];
			Object.assign(plugin.settings, {
				linkTemplatePreset: "destination",
				pdfLinkOutputMode: "note",
				autoFocusPasteTarget: false,
			});
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const pdfLeaf = app.workspace.getLeaf("tab");
			await pdfLeaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(pdfLeaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", pdfLeaf);
		}, { bytes: Array.from(selectionPdf([1, 0.8, 0.8])) });
		await focusPdf(run.page);
		await scrollPdfPageIntoView(run.page, 2);
		await expect.poll(() => run.page.evaluate(() =>
			(window as any).app.plugins.plugins["html-plus-plus"].recentMarkdownTarget()?.path ?? null,
		)).toBe("PDF selection target.md");
		const target = run.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(run.page, target, expectedText, target, expectedText, expectedText);
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toBeVisible({ timeout: 15_000 });
		await installClipboardWriteCapture(run.page, "pdfSelectionNoteModeClipboard");
		try {
			await run.page.locator('.hpp-pdf-toolbar button[data-highlight-color="yellow"]').click();
			await expect.poll(() => run.page.evaluate(() => {
				const app = (window as any).app;
				return app.workspace.getLeavesOfType("markdown").find((leaf: any) =>
					leaf.view?.file?.path === "PDF selection target.md")?.view.editor.getValue();
			})).toContain("before[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]] AFTER");
			const result = await run.page.evaluate(async () => {
				const app = (window as any).app;
				const file = app.vault.getFileByPath("PDF selection target.md");
				return {
					saved: await app.vault.read(file),
					clipboard: Reflect.get(window, "pdfSelectionNoteModeClipboard"),
				};
			});
			expect(result).toEqual({
				saved: "before[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]] AFTER",
				clipboard: undefined,
			});
		} finally {
			await restoreClipboardWriteCapture(run.page);
		}
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("copies the last valid PDF selection when the command palette collapses the browser range", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const pdf = selectionPdf([1, 0.8, 0.8]);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		await run.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
		}, { bytes: Array.from(pdf) });
		await focusPdf(run.page);
		const target = run.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(run.page, target, expectedText, target, expectedText, expectedText);
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toBeVisible({ timeout: 15_000 });
		const output = await copyWithHtmlCommand(run.page);
		expect(output).toBe("[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]]");
		await expect(run.page.getByText("PDF selection link copied to the clipboard.")).toBeVisible();
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("reports PDF clipboard denial without writing to the note", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		const pdf = selectionPdf([1, 0.8, 0.8]);
		await run.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			const note = await app.vault.create("Clipboard target.md", "LEAVE THIS NOTE UNCHANGED\n");
			const noteLeaf = app.workspace.getLeaf("tab");
			await noteLeaf.openFile(note);
			app.workspace.setActiveLeaf(noteLeaf, { focus: true });
			const plugin = app.plugins.plugins["html-plus-plus"];
			Object.assign(plugin.settings, { autoFocusPasteTarget: true, autoPasteHighlightLink: true });
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const pdfLeaf = app.workspace.getLeaf("tab");
			await pdfLeaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(pdfLeaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", pdfLeaf);
		}, { bytes: Array.from(pdf) });
		await focusPdf(run.page);
		await scrollPdfPageIntoView(run.page, 2);
		await expect.poll(() => run.page.evaluate(() =>
			(window as any).app.plugins.plugins["html-plus-plus"].recentMarkdownTarget()?.path ?? null,
		)).toBe("Clipboard target.md");
		const target = run.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(run.page, target, expectedText, target, expectedText, expectedText);
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toBeVisible({ timeout: 15_000 });
		await run.page.evaluate(() => {
			const clipboard = navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfSelectionClipboardDescriptor", descriptor);
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async () => { throw new DOMException("Clipboard denied", "NotAllowedError"); },
			});
		});
		try {
			await run.page.locator('.hpp-pdf-copy-palette button[data-highlight-color="yellow"]').click();
			await expect(run.page.getByText("HTML++ could not access the clipboard in this window.")).toBeVisible();
			await expect(run.page.getByText("PDF selection link copied to the clipboard.")).toHaveCount(0);
			const state = await run.page.evaluate(async () => {
				const app = (window as any).app;
				const file = app.vault.getFileByPath("Clipboard target.md");
				return {
					note: await app.vault.cachedRead(file),
					active: app.workspace.activeLeaf?.view?.file?.path,
				};
			});
			expect(state).toEqual({ note: "LEAVE THIS NOTE UNCHANGED\n", active: "sample.pdf" });
		} finally {
			await run.page.evaluate(() => {
				const descriptor = Reflect.get(window, "pdfSelectionClipboardDescriptor") as PropertyDescriptor | undefined;
				if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
				Reflect.deleteProperty(window, "pdfSelectionClipboardDescriptor");
			});
		}
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("rejects a stale PDF selection without replacing existing clipboard content", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		await openPdfInMain(run.page, selectionPdf([1, 0.8, 0.8]));
		const target = run.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(run.page, target, expectedText, target, expectedText, expectedText);
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toBeVisible({ timeout: 15_000 });
		const page = run.page.locator('.pdf-viewer-container .page[data-page-number="2"]');
		await page.scrollIntoViewIfNeeded();
		const [pageRect, viewerRect] = await Promise.all([
			page.boundingBox(),
			run.page.locator(".pdf-viewer-container").boundingBox(),
		]);
		if (!pageRect || !viewerRect) throw new Error("Synthetic PDF page has no visible bounds");
		const clickPoint = {
			x: Math.max(viewerRect.x + 8, Math.min(pageRect.x + pageRect.width / 2, viewerRect.x + viewerRect.width - 8)),
			y: viewerRect.y + viewerRect.height - 40,
		};
		expect(await run.page.evaluate(({ x, y }) =>
			!!document.elementFromPoint(x, y)?.closest(".pdf-viewer-container"), clickPoint)).toBe(true);
		await run.page.mouse.click(clickPoint.x, clickPoint.y);
		expect(await run.page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toHaveCount(0);
		await run.page.evaluate(() => {
			Reflect.set(window, "pdfSelectionCommandOutput", "clipboard sentinel");
			const clipboard = navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
			Reflect.set(window, "pdfSelectionClipboardDescriptor", descriptor);
			Object.defineProperty(clipboard, "writeText", {
				...descriptor,
				value: async (text: string) => { Reflect.set(window, "pdfSelectionCommandOutput", text); },
			});
		});
		try {
			await runHtmlCopyCommand(run.page);
			await expect(run.page.getByText("Select PDF text first; unsupported or stale selections cannot create a link.")).toBeVisible();
			expect(await run.page.evaluate(() => Reflect.get(window, "pdfSelectionCommandOutput"))).toBe("clipboard sentinel");
		} finally {
			await run.page.evaluate(() => {
				const descriptor = Reflect.get(window, "pdfSelectionClipboardDescriptor") as PropertyDescriptor | undefined;
				if (descriptor) Object.defineProperty(navigator.clipboard, "writeText", descriptor);
				Reflect.deleteProperty(window, "pdfSelectionClipboardDescriptor");
			});
		}
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("copies PDF links without writing to a closed note target", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		await run.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			const note = await app.vault.create("Closed target.md", "DO NOT PASTE HERE\n");
			const noteLeaf = app.workspace.getLeaf("tab");
			await noteLeaf.openFile(note);
			app.workspace.setActiveLeaf(noteLeaf, { focus: true });
			const plugin = app.plugins.plugins["html-plus-plus"];
			Object.assign(plugin.settings, { autoFocusPasteTarget: true, autoPasteHighlightLink: true });
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const pdfLeaf = app.workspace.getLeaf("tab");
			await pdfLeaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(pdfLeaf, { focus: true });
			noteLeaf.detach();
			Reflect.set(window, "pdfPlusSelectionLeaf", pdfLeaf);
		}, { bytes: Array.from(selectionPdf([1, 0.8, 0.8])) });
		await focusPdf(run.page);
		await scrollPdfPageIntoView(run.page, 2);
		const target = run.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		await selectTextByMouse(run.page, target, expectedText, target, expectedText, expectedText);
		await expect(run.page.locator(".hpp-pdf-copy-palette")).toBeVisible({ timeout: 15_000 });
		const output = await copyWithHtmlPalette(run.page);
		expect(output).toBe("[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]]");
		await expect(run.page.getByText("PDF selection link copied to the clipboard.")).toBeVisible();
		const noteText = await run.page.evaluate(async () => {
			const app = (window as any).app;
			return app.vault.cachedRead(app.vault.getFileByPath("Closed target.md"));
		});
		expect(noteText).toBe("DO NOT PASTE HERE\n");
		expect(await run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view?.file?.path)).toBe("sample.pdf");
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("supports keyboard PDF copying in a pop-out in both themes", async () => {
	test.setTimeout(180_000);
	const expectedText = "Page 2 of the disposable keyboard-peek fixture";
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		await setSteadyLinksEnabled(run.page, false);
		const popout = await openPdfInPopout(run.page, selectionPdf([1, 0.8, 0.8]));
		const target = popout.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: expectedText });
		await expect(target).toHaveCount(1, { timeout: 15_000 });
		const pinkBackgrounds: string[] = [];
		for (const theme of ["theme-light", "theme-dark"] as const) {
			await popout.evaluate(() => document.getSelection()?.removeAllRanges());
			await popout.evaluate((theme) => {
				document.body.classList.remove("theme-light", "theme-dark");
				document.body.classList.add(theme);
			}, theme);
			await selectTextByMouse(popout, target, expectedText, target, expectedText, expectedText);
			const palette = popout.locator(".hpp-pdf-copy-palette");
			await expect(palette).toBeVisible({ timeout: 15_000 });
			await expect(run.page.locator(".hpp-pdf-copy-palette")).toHaveCount(0);
			const appearance = await palette.evaluate((element) => {
				const rect = element.getBoundingClientRect();
				const win = element.ownerDocument.defaultView;
				return {
					left: rect.left,
					top: rect.top,
					right: rect.right,
					bottom: rect.bottom,
					width: win?.innerWidth ?? 0,
					height: win?.innerHeight ?? 0,
					swatches: Array.from(element.querySelectorAll<HTMLButtonElement>("[data-highlight-color]")).map((button) => ({
						background: getComputedStyle(button).backgroundColor,
						color: getComputedStyle(button).color,
					})),
				};
			});
			expect(appearance.left).toBeGreaterThanOrEqual(0);
			expect(appearance.top).toBeGreaterThanOrEqual(0);
			expect(appearance.right).toBeLessThanOrEqual(appearance.width);
			expect(appearance.bottom).toBeLessThanOrEqual(appearance.height);
			expect(appearance.swatches).toHaveLength(4);
			expect(appearance.swatches.every((swatch) => swatch.background && swatch.color)).toBe(true);
			const pink = popout.locator('.hpp-pdf-copy-palette button[data-highlight-color="pink"]');
			pinkBackgrounds.push(await pink.evaluate((button) => getComputedStyle(button).backgroundColor));
			await expect(pink).toBeFocused();
			await popout.locator(".pdf-viewer-container").evaluate((container) => {
				container.dispatchEvent(new Event("scroll"));
			});
			await expect(pink).toBeFocused();
			await installClipboardSink(popout, "pdfSelectionKeyboardOutput");
			await popout.evaluate(() => Reflect.deleteProperty(window, "pdfSelectionKeyboardOutput"));
			try {
				await popout.keyboard.press("ArrowRight");
				await expect(palette.locator("button").nth(1)).toBeFocused();
				await popout.keyboard.press("ArrowLeft");
				await expect(pink).toBeFocused();
				await popout.keyboard.press("ArrowRight");
				await popout.keyboard.press("Enter");
				await expect.poll(async () => typeof await popout.evaluate(() =>
					Reflect.get(window, "pdfSelectionKeyboardOutput")) === "string",
				{ timeout: 5000 }).toBe(true);
				expect(await popout.evaluate(() => Reflect.get(window, "pdfSelectionKeyboardOutput")))
					.toBe("[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]]");
			} finally {
				await restoreClipboardProperty(popout);
			}
			await popout.evaluate(() => document.getSelection()?.removeAllRanges());
			await selectTextByMouse(popout, target, expectedText, target, expectedText, expectedText);
			await expect(palette).toBeVisible();
			await popout.mouse.wheel(0, 100);
			await expect(palette).toHaveCount(0);
		}
		expect(pinkBackgrounds[0]).not.toBe(pinkBackgrounds[1]);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("captures PDF++ 0.40.31 outputs and verifies each copied text range in both viewer paths", async () => {
	test.setTimeout(180_000);
	const steadyLinksHash = hash(join(STEADY_LINKS_REPO, "main.js"));
	const baselineText = "Page 2 of the disposable keyboard-peek fixture";
	const repeatedText = "REPEATED PHRASE";
	const splitText = "SPLIT TOKENS";
	const multilineText = "MULTILINE FIRST MULTILINE LAST";
	const rotatedText = "ROTATED TEXT";
	const pdf = selectionPdf([1, 0.8, 0.8]);
	const plainPdf = buildSyntheticPdf([[{ text: "PLAIN TEXT", size: 14, x: 72, y: 700 }]]).toString("latin1");
	expect(plainPdf).not.toContain("/ToUnicode");
	expect(pdf.toString("latin1")).toContain("/ToUnicode");

	const outputs: string[] = [];
	let caseNames: string[] = [];
	const combinedRun = await launchObsidian({
		steadyLinksRepo: STEADY_LINKS_REPO,
		pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false },
	});
	try {
		expect(combinedRun.releases?.pdfPlusRelease.version).toBe(PDF_PLUS.version);
		expect(hash(join(combinedRun.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(steadyLinksHash);
		await combinedRun.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			const plugin = app.plugins.plugins["pdf-plus"];
			plugin.settings.defaultColorPaletteActionIndex = 1;
			await app.plugins.disablePluginAndSave("steady-links");
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
		}, { bytes: Array.from(pdf) });
		await expect.poll(() => combinedRun.page.evaluate(() => !!(window as any).app.plugins.plugins["steady-links"])).toBe(false);
		await focusPdf(combinedRun.page);
		const baselineTarget = combinedRun.page.locator('.pdf-viewer-container .page[data-page-number="2"] .textLayer > span').filter({ hasText: baselineText });
		await expect(baselineTarget).toHaveCount(1, { timeout: 15_000 });
		await expect(combinedRun.page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]')).toBeVisible({ timeout: 15_000 });
		const repeatedTargets = combinedRun.page.locator(TEXT_LAYER).filter({ hasText: repeatedText });
		await expect(repeatedTargets).toHaveCount(2, { timeout: 15_000 });
		const cases: CopyCase[] = [
			{ name: "baseline", target: baselineTarget, start: baselineText, end: baselineText, expectedText: baselineText, expectedOutput: "[[sample.pdf#page=2&selection=2,0,2,46&color=yellow|sample, p.2]]" },
			{ name: "repeated text (second occurrence)", target: repeatedTargets.nth(1), start: repeatedText, end: repeatedText, expectedText: repeatedText, expectedOutput: "[[sample.pdf#page=2&selection=8,0,8,15&color=yellow|sample, p.2]]" },
			{ name: "ligature", target: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: "office" }), start: "office", end: "office", expectedText: "office", expectedOutput: "[[sample.pdf#page=2&selection=10,0,10,6&color=yellow|sample, p.2]]" },
			{ name: "split text-layer items", target: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: "SPLIT" }), start: "SPLIT", endTarget: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: "TOKENS" }), end: "TOKENS", expectedText: splitText, expectedOutput: "[[sample.pdf#page=2&selection=11,0,13,6&color=yellow|sample, p.2]]" },
			{ name: "multi-line selection", target: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: "MULTILINE FIRST" }), start: "MULTILINE FIRST", endTarget: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: "MULTILINE LAST" }), end: "MULTILINE LAST", expectedText: multilineText, expectedOutput: "[[sample.pdf#page=2&selection=14,0,15,14&color=yellow|sample, p.2]]" },
			{ name: "rotated selection", target: combinedRun.page.locator(TEXT_LAYER).filter({ hasText: rotatedText }), start: rotatedText, end: rotatedText, expectedText: rotatedText, expectedOutput: "[[sample.pdf#page=2&selection=16,0,16,12&color=yellow|sample, p.2]]" },
		];
		caseNames = cases.map((copyCase) => copyCase.name);
		for (const copyCase of cases) await test.step("Copy: " + copyCase.name, async () => {
			await expect(copyCase.target).toHaveCount(1, { timeout: 15_000 });
			await selectTextByMouse(combinedRun.page, copyCase.target, copyCase.start, copyCase.endTarget ?? copyCase.target, copyCase.end, copyCase.expectedText);
			const output = await copyWithYellowPalette(combinedRun.page);
			expect(output).toBe(copyCase.expectedOutput);
			outputs.push(output);
		});
		await combinedRun.page.evaluate(async ({ note, outputs }) => {
			const app = (window as any).app;
			for (const leaf of app.workspace.getLeavesOfType("pdf")) leaf.detach();
			const noteFile = await app.vault.create(note, ["[[sample.pdf#page=2|Page-only control]]", ...outputs].join("\n\n"));
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(noteFile, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { note: COPY_NOTE, outputs });
		await expect.poll(() => combinedRun.page.evaluate(({ pdf, note }) => (window as any).app.metadataCache.getFirstLinkpathDest(pdf, note)?.path ?? null, { pdf: "sample.pdf", note: COPY_NOTE })).toBe("sample.pdf");
		await setSteadyLinksEnabled(combinedRun.page, true);
		await test.step("PDF++ and Steady Links: page-only control", () => verifyPageOnlyControl(combinedRun.page, outputs));
		for (let i = 0; i < cases.length; i++) await test.step("PDF++ and Steady Links: " + cases[i].name, () => verifyCopiedLink(combinedRun.page, cases[i].expectedText, outputs[i], i));
	} finally {
		await restoreClipboardCapture(combinedRun.page);
		await combinedRun.close();
	}

	const stockRun = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	try {
		expect(hash(join(stockRun.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(steadyLinksHash);
		await setSteadyLinksEnabled(stockRun.page, false);
		await stockRun.page.evaluate(async ({ bytes, note, outputs }) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const noteFile = await app.vault.create(note, ["[[sample.pdf#page=2|Page-only control]]", ...outputs].join("\n\n"));
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(noteFile, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(pdf), note: COPY_NOTE, outputs });
		await closeStartupSettings(stockRun.page);
		await expect.poll(() => stockRun.page.evaluate(({ pdf, note }) => (window as any).app.metadataCache.getFirstLinkpathDest(pdf, note)?.path ?? null, { pdf: "sample.pdf", note: COPY_NOTE })).toBe("sample.pdf");
		await test.step("Stock Obsidian: page-only control", () => verifyPageOnlyControl(stockRun.page, outputs));
		const expectedTexts = [baselineText, repeatedText, "office", splitText, multilineText, rotatedText];
		for (let i = 0; i < expectedTexts.length; i++) await test.step("Stock Obsidian: " + caseNames[i], () => verifyCopiedLink(stockRun.page, expectedTexts[i], outputs[i], i));
		expect(await stockRun.page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"])).toBe(false);
		expect(hash(join(STEADY_LINKS_REPO, "main.js"))).toBe(steadyLinksHash);
	} finally {
		await stockRun.close();
	}
	expect(combinedRun.errors).toEqual([]);
	expect(stockRun.errors).toEqual([]);
});


async function readCropPixels(page: Page, selector: string): Promise<Array<{ width: number; height: number; cssWidth: number; cssHeight: number; pixels: number[]; darkPixels: number }>> {
	return page.evaluate(async (selector) => {
		const elements = Array.from(document.querySelectorAll(selector)) as Array<HTMLImageElement | HTMLCanvasElement>;
		await Promise.all(elements.filter((element): element is HTMLImageElement => element instanceof HTMLImageElement).map((image) => image.decode()));
		return elements.map((element) => {
			const width = element instanceof HTMLImageElement ? element.naturalWidth : element.width;
			const height = element instanceof HTMLImageElement ? element.naturalHeight : element.height;
			const bounds = element.getBoundingClientRect();
			const sample = document.createElement("canvas");
			sample.width = Math.max(1, Math.round(bounds.width));
			sample.height = Math.max(1, Math.round(bounds.height));
			const context = sample.getContext("2d");
			if (!context || !width || !height) throw new Error("Cropped PDF embed did not render pixels");
			context.drawImage(element, 0, 0, sample.width, sample.height);
			const normalized = document.createElement("canvas");
			normalized.width = 64;
			normalized.height = 64;
			const normalizedContext = normalized.getContext("2d", { willReadFrequently: true });
			if (!normalizedContext) throw new Error("Could not normalize the rendered crop pixels");
			normalizedContext.drawImage(sample, 0, 0, normalized.width, normalized.height);
			const pixels = Array.from(normalizedContext.getImageData(0, 0, normalized.width, normalized.height).data);
			let darkPixels = 0;
			for (let i = 0; i < pixels.length; i += 4) {
				if (pixels[i] < 120 && pixels[i + 1] < 120 && pixels[i + 2] < 120) darkPixels++;
			}
			return { width, height, cssWidth: bounds.width, cssHeight: bounds.height, pixels, darkPixels };
		});
	}, selector);
}

test("matches PDF++ rectangle links and crop pixels across zoom, rotation, and crop boxes", async () => {
	test.setTimeout(240_000);
	const pdf = buildSyntheticPdf([
		[{ text: "SYNTHETIC PAGE ONE", size: 20, x: 72, y: 760 }],
		[
			{ text: "CROP PIXEL TARGET", size: 56, x: 145, y: 565 },
			{ text: "SECOND CENTER LINE", size: 32, x: 170, y: 515 },
		],
		[
			{ text: "CROP PIXEL TARGET", size: 56, x: 145, y: 565 },
			{ text: "SECOND CENTER LINE", size: 32, x: 170, y: 515 },
		],
		[
			{ text: "CROP PIXEL TARGET", size: 56, x: 145, y: 565 },
			{ text: "SECOND CENTER LINE", size: 32, x: 170, y: 515 },
		],
	], {}, [1, 1, 1], 842, {
		pageGeometry: {
			2: { cropBox: [40, 60, 555, 780], rotation: 90 },
			3: { cropBox: [75, 85, 530, 750], rotation: 270 },
		},
	});
	const scenarios = [
		{ page: 2, scale: 1.15, rotation: 90 },
		{ page: 3, scale: 0.9, rotation: 270 },
		{ page: 4, scale: 1.3, rotation: 0 },
	];
	const targetRect: [number, number, number, number] = [150, 450, 430, 610];
	const destinationWithoutAlias = (link: string): string => {
		const aliasStart = link.indexOf("|");
		return aliasStart < 0 ? link : link.slice(0, aliasStart) + "]]";
	};
	const pdfPlusRun = await launchObsidian({ pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const pdfPlusOutputs: string[] = [];
	let referencePixels: Awaited<ReturnType<typeof readCropPixels>> = [];
	const screenRect = async (page: Page, leafKey: string, pageNumber: number, scale: number, rotation: number) => {
		const pageElement = page.locator('.pdf-viewer-container .page[data-page-number="' + pageNumber + '"]');
		await expect(pageElement).toBeVisible({ timeout: 15_000 });
		await pageElement.scrollIntoViewIfNeeded();
		await pageElement.click({ timeout: 8000 });
		await expect.poll(() => page.evaluate((args) =>
			Reflect.get(window, args.leafKey).view.viewer.child.pdfViewer.pdfViewer.currentPageNumber === args.pageNumber,
			{ leafKey, pageNumber })).toBe(true);
		await page.evaluate((args) => {
			Reflect.get(window, args.leafKey).view.viewer.child.pdfViewer.pdfViewer.currentScale = args.scale;
		}, { leafKey, scale });
		await pageElement.scrollIntoViewIfNeeded();
		await expect.poll(() => page.evaluate((args) =>
			Reflect.get(window, args.leafKey).view.viewer.child.pdfViewer.pdfViewer.currentPageNumber,
			{ leafKey })).toBe(pageNumber);
		await expect.poll(() => page.evaluate((args) => {
			const viewer = Reflect.get(window, args.leafKey).view.viewer.child.pdfViewer.pdfViewer;
			const pageView = viewer.getPageView(args.pageNumber - 1);
			return pageView?.viewport ? { page: viewer.currentPageNumber, scale: viewer.currentScale, rotation: pageView.viewport.rotation } : null;
		}, { leafKey, pageNumber, scale, rotation })).toEqual({ page: pageNumber, scale, rotation });
		return page.evaluate((args) => {
			const leaf = Reflect.get(window, args.leafKey);
			const pageView = leaf.view.viewer.child.pdfViewer.pdfViewer.getPageView(args.pageNumber - 1);
			const element = pageView.div as HTMLElement;
			const viewport = pageView.viewport;
			const viewer = leaf.view.containerEl.querySelector(".pdf-viewer-container") as HTMLElement;
			const measure = () => {
				const bounds = element.getBoundingClientRect();
				const xScale = element.clientWidth / viewport.width;
				const yScale = element.clientHeight / viewport.height;
				const points = [
					viewport.convertToViewportPoint(args.rect[0], args.rect[1]),
					viewport.convertToViewportPoint(args.rect[0], args.rect[3]),
					viewport.convertToViewportPoint(args.rect[2], args.rect[1]),
					viewport.convertToViewportPoint(args.rect[2], args.rect[3]),
				];
				return {
					left: bounds.left + element.clientLeft + Math.min(...points.map(([x]: number[]) => x)) * xScale,
					top: bounds.top + element.clientTop + Math.min(...points.map(([, y]: number[]) => y)) * yScale,
					right: bounds.left + element.clientLeft + Math.max(...points.map(([x]: number[]) => x)) * xScale,
					bottom: bounds.top + element.clientTop + Math.max(...points.map(([, y]: number[]) => y)) * yScale,
				};
			};
			const initial = measure();
			const viewerBounds = viewer.getBoundingClientRect();
			viewer.scrollLeft += (initial.left + initial.right) / 2 - (viewerBounds.left + viewer.clientWidth / 2);
			viewer.scrollTop += (initial.top + initial.bottom) / 2 - (viewerBounds.top + viewer.clientHeight / 2);
			const { left, top, right, bottom } = measure();
			const updatedViewerBounds = viewer.getBoundingClientRect();
			if (left < updatedViewerBounds.left || top < updatedViewerBounds.top || right > updatedViewerBounds.right || bottom > updatedViewerBounds.bottom) {
				throw new Error("Target PDF rectangle is outside the visible viewer area after centering");
			}
			return { left, top, right, bottom };
		}, { leafKey, pageNumber, rect: targetRect });
	};
	const copyRect = async (page: Page, selector: string, outputKey: string, bounds: { left: number; top: number; right: number; bottom: number }): Promise<string> => {
		await page.evaluate((key) => Reflect.deleteProperty(window, key), outputKey);
		await installClipboardWriteCapture(page, outputKey);
		try {
			await expect(page.locator(selector)).toBeVisible({ timeout: 8000 });
			// Area stays armed after a capture; clicking it again would turn it off.
			if (await page.locator(selector).getAttribute("aria-pressed") !== "true") await page.locator(selector).click({ timeout: 8000 });
			await page.mouse.move(bounds.left, bounds.top);
			await page.mouse.down();
			await page.mouse.move(bounds.right, bounds.bottom, { steps: 8 });
			await page.mouse.up();
			await expect.poll(() => page.evaluate((key) => Reflect.get(window, key), outputKey), { timeout: 10_000 })
				.toEqual(expect.any(String));
			const output = await page.evaluate((key) => Reflect.get(window, key), outputKey);
			if (typeof output !== "string") throw new Error("Rectangle selection did not copy a link");
			return output;
		} finally {
			await restoreClipboardWriteCapture(page);
		}
	};
	try {
		await pdfPlusRun.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			app.plugins.plugins["pdf-plus"].settings.includeColorWhenCopyingRectLink = true;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
		}, { bytes: Array.from(pdf) });
		await focusPdf(pdfPlusRun.page);
		await expect(pdfPlusRun.page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]')).toBeVisible({ timeout: 15_000 });
		await pdfPlusRun.page.locator('.pdf-plus-color-palette-item[data-highlight-color="yellow"]').click({ timeout: 8000 });
		await expect(pdfPlusRun.page.locator(".pdf-plus-rect-select")).toBeVisible({ timeout: 15_000 });

		for (const scenario of scenarios) {
			await test.step("PDF++ page " + scenario.page + " at zoom " + scenario.scale, async () => {
				await waitForStableToolbar(pdfPlusRun.page);
				const bounds = await screenRect(pdfPlusRun.page, "pdfPlusSelectionLeaf", scenario.page, scenario.scale, scenario.rotation);
				const output = await copyRect(pdfPlusRun.page, ".pdf-plus-rect-select", "pdfPlusRectOutput", bounds);
				expect(output).toContain("#page=" + scenario.page + "&rect=");
				pdfPlusOutputs.push(output);
			});
		}

		await pdfPlusRun.page.evaluate(async ({ outputs }) => {
			const app = (window as any).app;
			const note = await app.vault.create("Rect Crop Reference.md", outputs.join("\n\n"));
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { outputs: pdfPlusOutputs });
		await expect(pdfPlusRun.page.locator(".pdf-cropped-embed img")).toHaveCount(pdfPlusOutputs.length, { timeout: 30_000 });
		referencePixels = await readCropPixels(pdfPlusRun.page, ".pdf-cropped-embed img");
		for (const crop of referencePixels) expect(crop.darkPixels, "PDF++ crop should include synthetic dark text").toBeGreaterThan(0);
	} finally {
		await pdfPlusRun.close();
	}
	expect(pdfPlusRun.errors).toEqual([]);

	const htmlRun = await launchObsidian();
	try {
		await htmlRun.page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			app.plugins.plugins["html-plus-plus"].settings.defaultHighlightColor = "yellow";
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "htmlRectSelectionLeaf", leaf);
			const owner = leaf.view.containerEl.ownerDocument.defaultView as Window | null;
			if (!owner) throw new Error("PDF fixture has no owner window");
			activeWindow = owner;
		}, { bytes: Array.from(pdf) });
		await closeStartupSettings(htmlRun.page);
		const htmlOutputs: string[] = [];
		for (const scenario of scenarios) {
			await test.step("HTML++ page " + scenario.page + " at zoom " + scenario.scale, async () => {
				await waitForStableToolbar(htmlRun.page);
				const bounds = await screenRect(htmlRun.page, "htmlRectSelectionLeaf", scenario.page, scenario.scale, scenario.rotation);
				const output = await copyRect(htmlRun.page, '.hpp-pdf-toolbar [data-action="pdf-rectangle"]', "htmlRectOutput", bounds);
				expect(destinationWithoutAlias(output)).toBe(destinationWithoutAlias(pdfPlusOutputs[htmlOutputs.length]));
				htmlOutputs.push(output);
			});
		}
		await expect.poll(() => htmlRun.page.evaluate(() => {
			const viewer = Reflect.get(window, "htmlRectSelectionLeaf").view.viewer.child.pdfViewer.pdfViewer;
			return [2, 3, 4].every((page) => {
				const pageView = viewer.getPageView(page - 1);
				return pageView.renderingState === 3 && !!pageView.div.querySelector("canvas") &&
					!!pageView.div.querySelector(".annotationLayer");
			});
		})).toBe(true);

		const embeddedOutputs = htmlOutputs.map(destinationWithoutAlias);
		await htmlRun.page.evaluate(async ({ outputs }) => {
			const app = (window as any).app;
			const note = await app.vault.create("Rect Crop Comparison.md", outputs.join("\n\n"));
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note, { state: { mode: "preview", source: true } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { outputs: embeddedOutputs });
		await expect(htmlRun.page.locator(".commons-pdf-rect-canvas")).toHaveCount(embeddedOutputs.length, { timeout: 30_000 });
		const commonsPixels = await readCropPixels(htmlRun.page, ".commons-pdf-rect-canvas");
		expect(commonsPixels).toHaveLength(referencePixels.length);
		for (let i = 0; i < referencePixels.length; i++) {
			const actual = commonsPixels[i];
			const reference = referencePixels[i];
			expect(actual.darkPixels, "Commons crop should include synthetic dark text").toBeGreaterThan(0);
			expect(Math.abs(actual.cssWidth - reference.cssWidth)).toBeLessThan(1);
			expect(Math.abs(actual.cssHeight - reference.cssHeight)).toBeLessThan(1);
			let close = 0;
			for (let p = 0; p < actual.pixels.length; p += 4) {
				const expected = reference.pixels;
				if (Math.max(Math.abs(actual.pixels[p] - expected[p]), Math.abs(actual.pixels[p + 1] - expected[p + 1]), Math.abs(actual.pixels[p + 2] - expected[p + 2])) <= 12) close++;
			}
			expect(close / (64 * 64), "Commons crop pixels should match the PDF++ crop").toBeGreaterThan(0.97);
		}
		expect(htmlRun.errors).toEqual([]);
	} finally {
		await htmlRun.close();
	}
});


test("review regression: PDF color tools arm before dragging and pointer palette keeps its chosen color", async () => {
	const run = await launchObsidian();
	const page = run.page;
	const text = "Page 2 of the disposable keyboard-peek fixture";
	try {
		await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			Reflect.set(window, "pdfPlusSelectionLeaf", leaf);
			Object.assign(app.plugins.plugins["html-plus-plus"].settings, { linkTemplatePreset: "destination", pdfLinkOutputMode: "clipboard" });
		}, Array.from(selectionPdf([1, 1, 1])));
		await focusPdf(page);
		await scrollPdfPageIntoView(page, 2);
		await installClipboardWriteCapture(page, "reviewColorOutput");
		const toolbar = page.locator(".hpp-pdf-toolbar");
		const green = toolbar.locator('[data-highlight-color="green"]');
		await green.click();
		await expect(green, "choosing a color before selection arms the PDF pen").toHaveAttribute("aria-pressed", "true");
		const target = page.locator(TEXT_LAYER).filter({ hasText: text });
		expect(await target.evaluate((element) => getComputedStyle(element, "::selection").backgroundColor))
			.toBe(await green.locator("svg rect").evaluate((element) => getComputedStyle(element).fill));
		await selectTextByMouse(page, target, text, target, text, text);
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "reviewColorOutput"))).toContain("&color=green");
		await expect(page.locator(".hpp-pdf-copy-palette")).toHaveCount(0);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.evaluate(() => getSelection()?.toString())).toBe(text);
		const liveColor = await target.evaluate((element) => getComputedStyle(element, "::selection").backgroundColor);
		expect(liveColor).toBe(await green.locator("svg rect").evaluate((element) => getComputedStyle(element).fill));
		await toolbar.locator('[data-action="pdf-pointer"]').click();
		await page.evaluate(() => { window.getSelection()?.removeAllRanges(); Reflect.deleteProperty(window, "reviewColorOutput"); });
		await selectTextByMouse(page, target, text, target, text, text);
		const palette = page.locator(".hpp-pdf-copy-palette");
		await expect(palette).toBeVisible();
		expect(await page.evaluate(() => Reflect.get(window, "reviewColorOutput"))).toBeUndefined();
		await palette.locator('[data-highlight-color="blue"]').click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "reviewColorOutput"))).toContain("&color=blue");
		await expect(palette).toHaveCount(0);
		await page.evaluate(() => window.getSelection()?.removeAllRanges());
		await selectTextByMouse(page, target, text, target, text, text);
		await expect(palette).toBeVisible();
		await page.evaluate(async () => {
			const app = (window as any).app;
			const note = await app.vault.create("other.md", "An unrelated document");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		await expect(palette, "selection popup must not leak into another document").toHaveCount(0);
		const copied = await page.evaluate(() => Reflect.get(window, "reviewColorOutput") as string);
		await page.evaluate(async (link) => {
			const app = (window as any).app;
			await app.vault.create("Selection preview.md", link);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("Selection preview.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, copied);
		await page.locator(".workspace-leaf.mod-active a.internal-link").hover();
		const preview = page.locator(".popover.hover-popover.commons-pdf-preview-enhanced");
		const outline = preview.locator(".commons-target-outline");
		await expect(outline).toBeVisible({ timeout: 15000 });
		await expect(preview.locator(".pdf-sidebar-container")).toBeHidden();
		await expect(preview.locator(".pdf-toolbar").first()).toBeHidden();
		const geometry = await outline.evaluate((element) => {
			const viewport = element.closest(".hover-popover")!.querySelector(".pdf-viewer-container")!.getBoundingClientRect();
			const bounds = element.getBoundingClientRect();
			return { visible: bounds.width > 20 && bounds.height > 4 && bounds.bottom > viewport.top && bounds.top < viewport.bottom };
		});
		expect(geometry.visible, "selection preview outlines the linked document text").toBe(true);
		expect(run.errors).toEqual([]);
	} finally { await restoreClipboardWriteCapture(page); await run.close(); }
});
