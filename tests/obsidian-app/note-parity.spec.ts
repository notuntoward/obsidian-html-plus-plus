import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { createPdfHighlight } from "commons/pdf/direct-edit";
import { launchObsidian, PLUGIN_ID, type ObsidianRun } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

/**
 * HTML and PDF notes share their chrome; this spec drives the same user actions on an HTML snapshot and on a PDF
 * with the same paragraphs and highlight, and requires the PDF observation to equal the HTML one.
 */

const FIRST = "First paragraph of the parity fixture.";
const SECOND = "Second paragraph of the parity fixture.";
const HIGHLIGHT = "A highlighted phrase";
const NOTE = "Parity note";
const LINKED_NOTE = "Linked parity note";

interface Surface {
	page: Page;
	toolbarNote: Locator;
	/** Text the user drags a note onto. */
	paragraph(text: string): Locator;
	highlight: Locator;
	/** The element painted as the active placement target, the pin-hover outline, and the target label. */
	activeTarget: Locator;
	pinOutline: Locator;
	targetLabel: Locator;
	textarea: Locator;
	pins: Locator;
	/** Opens a note on the highlight, if the format does not already store one. */
	linkHighlightNote(): Promise<void>;
	saved(text: string): Promise<boolean>;
}

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
	const value = await locator.boundingBox();
	if (!value) throw new Error("The element is not visible.");
	return value;
}

const outline = (locator: Locator) => locator.evaluate((element) => {
	const style = element.ownerDocument.defaultView!.getComputedStyle(element);
	return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
});

async function menuItems(page: Page): Promise<string[]> {
	const menu = page.locator(".menu:visible");
	await expect(menu).toBeVisible();
	const items = await menu.locator(".menu-item-title").allTextContents();
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	return items;
}

async function observe(surface: Surface) {
	const { page } = surface;
	const toolbar = {
		title: (await surface.toolbarNote.getAttribute("title"))?.replace(" (N)", ""),
		tint: await surface.toolbarNote.locator(".svg-icon path").first().evaluate((path) =>
			path.ownerDocument.defaultView!.getComputedStyle(path).fill),
	};

	// Drag the toolbar note icon onto the second paragraph.
	const button = await box(surface.toolbarNote);
	const start = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + 2, start.y + 2);
	const belowThreshold = await surface.activeTarget.count();
	const target = await box(surface.paragraph(SECOND));
	await page.mouse.move(target.x + 10, target.y + target.height / 2, { steps: 8 });
	await expect(surface.activeTarget).toHaveCount(1);
	const placement = {
		belowThreshold,
		label: (await surface.targetLabel.textContent())?.trim(),
		target: await outline(surface.activeTarget),
	};
	await page.mouse.up();

	await expect(surface.textarea, "dropping on a paragraph opens a focused card").toBeFocused({ timeout: 12000 });
	const card = await surface.textarea.evaluate((textarea) => {
		const panel = textarea.closest(".note")!;
		const header = panel.querySelector("header")!;
		return {
			color: Array.from(panel.classList).find((name) => /^note-(yellow|green|blue|pink|red|orange|purple)$/.test(name)),
			buttons: Array.from(header.querySelectorAll("button")).map((element) => element.getAttribute("aria-label")),
			headerTitle: (header.getAttribute("title") ?? header.getAttribute("aria-label"))?.replace(/:.*/, ""),
		};
	});
	await page.keyboard.type(NOTE);
	await page.keyboard.press("Escape");
	await expect(surface.textarea).toBeHidden();
	const pin = surface.pins.filter({ has: page.locator(".lucide-sticky-note") });
	await expect(pin, "Escape collapses the note to a margin pin").toHaveCount(1);
	await expect.poll(() => surface.saved(NOTE), { timeout: 15000 }).toBe(true);

	const pinBox = await box(pin);
	const anchorBox = await box(surface.paragraph(SECOND));
	const pinState = {
		label: await pin.getAttribute("aria-label"),
		rightOfAnchor: pinBox.x >= anchorBox.x + anchorBox.width - 1,
		levelWithAnchor: Math.abs(pinBox.y - anchorBox.y) <= 12,
		fill: await pin.evaluate((element) => getComputedStyle(element).getPropertyValue("--hpp-note-pin-color").trim()),
	};

	await pin.hover();
	const tooltip = page.locator(".tooltip");
	await expect(tooltip).toBeVisible();
	await expect(surface.pinOutline).toHaveCount(1);
	const hover = { tooltip: (await tooltip.textContent())?.trim(), outline: await outline(surface.pinOutline) };
	await page.mouse.move(1, 1);
	await expect(surface.pinOutline).toHaveCount(0);

	await pin.click({ button: "right" });
	const pinMenu = await menuItems(page);

	await pin.click();
	await expect(surface.textarea).toBeVisible();
	const reopened = { value: await surface.textarea.inputValue() };
	await page.keyboard.press("Escape");
	await expect(surface.textarea).toBeHidden();

	// A note on a highlight: its pin, its menu, and hovering the highlight flashes the pin.
	await surface.linkHighlightNote();
	const linkedPin = surface.pins.filter({ has: page.locator(".lucide-highlighter") });
	await expect(linkedPin).toHaveCount(1);
	await expect.poll(() => surface.saved(LINKED_NOTE), { timeout: 15000 }).toBe(true);
	const linked = {
		label: await linkedPin.getAttribute("aria-label"),
		flash: false,
		menu: [] as string[],
	};
	await page.mouse.move(1, 1);
	// Move the pointer over it as a user would; in PDF the text layer above the highlight receives the events.
	const mark = await box(surface.highlight);
	await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2, { steps: 4 });
	linked.flash = await linkedPin.evaluate((element) => new Promise<boolean>((resolve) => {
		const win = element.ownerDocument.defaultView!;
		const end = win.performance.now() + 1500;
		const check = (): void => {
			if (element.getAnimations().length) resolve(true);
			else if (win.performance.now() > end) resolve(false);
			else win.requestAnimationFrame(check);
		};
		check();
	}));
	await linkedPin.click({ button: "right" });
	linked.menu = await menuItems(page);

	return { toolbar, placement, card, pin: pinState, hover, pinMenu, reopened, linked };
}

async function open(run: ObsidianRun, path: string, data: string | number[]): Promise<void> {
	await run.page.evaluate(async ({ path, data, id }) => {
		const app = (window as any).app;
		app.plugins.plugins[id].settings.pdfDirectEditing = true;
		const file = typeof data === "string" ? await app.vault.create(path, data)
			: await app.vault.createBinary(path, Uint8Array.from(data).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { path, data, id: PLUGIN_ID });
}

function htmlSurface(run: ObsidianRun): Surface {
	const { page } = run;
	const view = page.locator(".workspace-leaf.mod-active .hpp-view");
	const frame: FrameLocator = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
	const highlight = frame.locator(".single-file-highlight");
	const textarea = frame.locator("single-file-note textarea:visible");
	return {
		page,
		toolbarNote: view.locator('.hpp-top-toolbar [data-action="note"]'),
		paragraph: (text) => frame.locator("p", { hasText: text }),
		highlight,
		activeTarget: frame.locator(".hpp-note-anchor-active"),
		pinOutline: frame.locator(".hpp-note-pin-focus-target"),
		targetLabel: frame.locator("[data-hpp-note-target-label].hpp-note-target-label-visible"),
		textarea,
		pins: view.locator(".hpp-note-pin:visible"),
		async linkHighlightNote() {
			await highlight.click();
			await view.locator(".hpp-saved-highlight-actions").getByRole("button", { name: "Add note", exact: true }).click();
			await expect(textarea).toBeFocused();
			await page.keyboard.type(LINKED_NOTE);
			await page.keyboard.press("Escape");
			await expect(textarea).toBeHidden();
		},
		saved: (text) => page.evaluate(async (text) => {
			const app = (window as any).app;
			return (await app.vault.read(app.vault.getFileByPath("Parity.html"))).includes(text);
		}, text),
	};
}

function pdfSurface(run: ObsidianRun): Surface {
	const { page } = run;
	const leaf = page.locator(".workspace-leaf.mod-active");
	return {
		page,
		toolbarNote: leaf.locator('.hpp-pdf-toolbar [data-action="pdf-note"]'),
		paragraph: (text) => leaf.locator(".textLayer span", { hasText: text }).first(),
		highlight: leaf.locator("section.highlightAnnotation"),
		activeTarget: leaf.locator(".hpp-pdf-note-candidate.hpp-note-anchor-active"),
		pinOutline: leaf.locator(".hpp-pdf-note-anchor.hpp-note-pin-focus-target"),
		targetLabel: leaf.locator("[data-hpp-note-target-label].hpp-note-target-label-visible"),
		textarea: leaf.locator(".hpp-pdf-note textarea:visible"),
		pins: leaf.locator(".hpp-pdf-note-margin .hpp-note-pin:visible"),
		// The PDF fixture already stores this note on its highlight, collapsed, as another annotator would.
		async linkHighlightNote() {},
		saved: (text) => page.evaluate(async (text) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === "Parity.pdf")?.view;
			const pdf = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!pdf) return false;
			const annotations = await (await pdf.getPage(1)).getAnnotations();
			return annotations.some((item: any) => item.contentsObj?.str === text);
		}, text),
	};
}

test("PDF notes match HTML notes in appearance and behavior", async ({}, testInfo) => {
	const { bytes } = await createPdfHighlight(buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
		{ text: HIGHLIGHT, x: 72, y: 540, size: 14 },
	]]), {
		page: 1, rect: [72, 538, 220, 556], quads: [72, 556, 220, 556, 72, 538, 220, 538],
		selectedText: HIGHLIGHT, contents: LINKED_NOTE, color: [1, 1, 0.48],
	});
	test.setTimeout(240000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	await run.page.emulateMedia({ reducedMotion: "no-preference" });
	try {
		await open(run, "Parity.html", `<!doctype html><html><head><style>
			body { margin: 32px; font: 16px/1.5 Arial, sans-serif; background: white; }
			p { margin: 0 0 48px; }
		</style></head><body><p>${FIRST}</p><p>${SECOND}</p>
		<p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">${HIGHLIGHT}</span></p></body></html>`);
		const html = htmlSurface(run);
		await expect(html.paragraph(SECOND)).toBeVisible();
		const htmlObservation = await observe(html);
		await run.page.screenshot({ path: testInfo.outputPath("html-notes.png") });

		await open(run, "Parity.pdf", Array.from(bytes));
		const pdf = pdfSurface(run);
		await expect(pdf.paragraph(SECOND)).toBeVisible({ timeout: 15000 });
		await expect(pdf.pins, "a stored highlight note starts as a margin pin").toHaveCount(1, { timeout: 15000 });
		const pdfObservation = await observe(pdf);
		await run.page.screenshot({ path: testInfo.outputPath("pdf-notes.png") });

		expect(pdfObservation).toEqual(htmlObservation);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
