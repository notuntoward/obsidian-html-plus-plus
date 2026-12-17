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
	const start = await textPoint(startTarget, startText, false);
	const end = await textPoint(endTarget, endText, true);
	const length = Math.hypot(end.x - start.x, end.y - start.y) || 1;
	const dx = (end.x - start.x) / length;
	const dy = (end.y - start.y) / length;
	await page.mouse.move(start.x - dx * 2, start.y - dy * 2);
	await page.mouse.down();
	await page.mouse.move(end.x + dx * 2, end.y + dy * 2, { steps: 8 });
	await page.mouse.up();
	await expect.poll(() => page.evaluate(() => (window.getSelection()?.toString() ?? "").replace(/\s+/g, " ").trim())).toBe(expectedText);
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
	await prompt.fill("Copy PDF selection link");
	await expect(page.locator(".suggestion-item.is-selected")).toContainText("Copy PDF selection link");
	await page.keyboard.press("Enter");
	await expect(prompt).not.toBeVisible();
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
		await expect(run.page.getByText("PDF selection link copied. It becomes a durable backlink only after saving it in a note.")).toBeVisible();
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("reports clipboard denial and does not auto-paste the PDF link", async () => {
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
			await expect(run.page.getByText("PDF selection link copied. It becomes a durable backlink only after saving it in a note.")).toHaveCount(0);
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

test("leaves a closed auto-paste target untouched after copying a PDF link", async () => {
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
		await expect(run.page.getByText("PDF link copied. Auto-focus and Auto-paste left Markdown untouched: the note you last edited is no longer open.")).toBeVisible();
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
		const yellowBackgrounds: string[] = [];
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
						background: button.style.backgroundColor,
						color: button.style.color,
					})),
				};
			});
			expect(appearance.left).toBeGreaterThanOrEqual(0);
			expect(appearance.top).toBeGreaterThanOrEqual(0);
			expect(appearance.right).toBeLessThanOrEqual(appearance.width);
			expect(appearance.bottom).toBeLessThanOrEqual(appearance.height);
			expect(appearance.swatches).toHaveLength(4);
			expect(appearance.swatches.every((swatch) => swatch.background && swatch.color)).toBe(true);
			const yellow = popout.locator('.hpp-pdf-copy-palette button[data-highlight-color="yellow"]');
			yellowBackgrounds.push(await yellow.evaluate((button) => (button as HTMLButtonElement).style.backgroundColor));
			await expect(yellow).toBeFocused();
			await installClipboardSink(popout, "pdfSelectionKeyboardOutput");
			await popout.evaluate(() => Reflect.deleteProperty(window, "pdfSelectionKeyboardOutput"));
			try {
				await popout.keyboard.press("ArrowRight");
				await expect(palette.locator("button").nth(1)).toBeFocused();
				await popout.keyboard.press("ArrowLeft");
				await expect(yellow).toBeFocused();
				await popout.keyboard.press("Enter");
				await expect.poll(async () => typeof await popout.evaluate(() =>
					Reflect.get(window, "pdfSelectionKeyboardOutput")) === "string",
				{ timeout: 5000 }).toBe(true);
				expect(await popout.evaluate(() => Reflect.get(window, "pdfSelectionKeyboardOutput")))
					.toBe("[[sample.pdf#page=2&selection=2,0,2,46&color=yellow]]");
			} finally {
				await restoreClipboardProperty(popout);
			}
		}
		expect(yellowBackgrounds[0]).not.toBe(yellowBackgrounds[1]);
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
