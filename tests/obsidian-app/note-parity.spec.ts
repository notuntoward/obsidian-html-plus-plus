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
	/** Viewport box of the fixture image. */
	imageBox(): Promise<Box>;
}

const IMAGE_RECT = [72, 300, 232, 400];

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

async function select(locator: Locator): Promise<void> {
	await locator.click();
	await locator.evaluate((element) => {
		const doc = element.ownerDocument;
		const text = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		doc.getSelection()!.removeAllRanges();
		doc.getSelection()!.addRange(range);
	});
}

const drafts = (page: Page) => page.evaluate(() =>
	((window as any).app.loadLocalStorage("html-plus-plus-note-drafts") ?? []) as { path: string; noteId: string; text: string }[]);

/** The note entry points other than the toolbar: N, the selection and image menus, and unsaved-draft recovery. */
async function observeEntryPoints(surface: Surface, path: string) {
	const { page } = surface;

	// N with nothing selected starts placement; Escape cancels it.
	await surface.paragraph(FIRST).click();
	await surface.paragraph(FIRST).evaluate((element) => element.ownerDocument.getSelection()!.removeAllRanges());
	await page.keyboard.press("n");
	await expect(surface.activeTarget).toHaveCount(1);
	const nPlacement = { label: (await surface.targetLabel.textContent())?.trim() };
	await page.keyboard.press("Escape");
	await expect(surface.activeTarget).toHaveCount(0);

	// N with text selected in a paragraph adds a note to that paragraph.
	await select(surface.paragraph(FIRST));
	await page.keyboard.press("n");
	await expect(surface.textarea, "N on a selection opens a focused card").toBeFocused({ timeout: 12000 });
	await page.keyboard.type("Selection note");
	await expect(surface.textarea, "typing N inside a note card types the letter").toHaveValue("Selection note");
	await page.keyboard.press("Escape");
	await expect.poll(() => surface.saved("Selection note"), { timeout: 15000 }).toBe(true);

	// The selection context menu offers "Add note to this paragraph".
	await select(surface.paragraph(SECOND));
	await surface.paragraph(SECOND).click({ button: "right", position: { x: 20, y: (await box(surface.paragraph(SECOND))).height / 2 } });
	const selectionMenu = page.locator(".menu:visible");
	await expect(selectionMenu).toBeVisible();
	const offersSelectionNote = await selectionMenu.locator(".menu-item-title", { hasText: "Add note to this paragraph" }).count();
	await selectionMenu.locator(".menu-item", { hasText: "Add note to this paragraph" }).click();
	await expect(surface.textarea, "the selection menu opens a focused card").toBeFocused({ timeout: 12000 });
	await page.keyboard.type("Menu note");
	await page.keyboard.press("Escape");
	await expect.poll(() => surface.saved("Menu note"), { timeout: 15000 }).toBe(true);

	// Right-clicking an image offers Copy image and Add note; typing keeps a draft until the save matches it.
	const image = await surface.imageBox();
	const imageMenu = page.locator(".menu:visible");
	await expect.poll(async () => {
		await page.mouse.click(image.x + image.width / 2, image.y + image.height / 2, { button: "right" });
		const found = await imageMenu.locator(".menu-item-title", { hasText: "Copy image" }).count();
		if (!found) await page.keyboard.press("Escape");
		return found;
	}, { timeout: 15000 }).toBe(1);
	const imageItems = await imageMenu.locator(".menu-item-title").allTextContents();
	await imageMenu.locator(".menu-item", { hasText: "Add note" }).click();
	await expect(surface.textarea, "the image menu opens a focused card").toBeFocused({ timeout: 12000 });
	await page.keyboard.type("Image note");
	const draftWhileTyping = (await drafts(page)).some((draft) => draft.path === path && draft.text === "Image note");
	await page.keyboard.press("Escape");
	await expect.poll(() => surface.saved("Image note"), { timeout: 15000 }).toBe(true);
	await expect.poll(async () => (await drafts(page)).length, { timeout: 15000 }).toBe(0);
	const imagePin = surface.pins.and(page.locator('[aria-label="Image note"]'));
	await expect(imagePin).toHaveCount(1);
	const imagePinBox = await box(imagePin);

	// A stored draft is restored into its note and saved by the recovery command.
	const noteId = await imagePin.getAttribute("data-note-id");
	await page.evaluate(({ path, noteId, id }) => {
		const app = (window as any).app;
		app.saveLocalStorage("html-plus-plus-note-drafts", [{ token: "parity-draft", path, noteId, text: "Recovered draft" }]);
		return app.commands.executeCommandById(`${id}:recover-note-drafts`);
	}, { path, noteId, id: PLUGIN_ID });
	await expect.poll(() => surface.saved("Recovered draft"), { timeout: 20000 }).toBe(true);
	await expect.poll(async () => (await drafts(page)).length, { timeout: 15000 }).toBe(0);
	await page.keyboard.press("Escape");

	return {
		nPlacement,
		offersSelectionNote,
		imageItems,
		draftWhileTyping,
		imagePin: { rightOfImage: imagePinBox.x >= image.x + image.width - 1, levelWithImage: Math.abs(imagePinBox.y - image.y) <= 12 },
	};
}

/** Types into a new note and quits before the debounced autosave runs; Obsidian awaits quit tasks before exiting. */
async function observeQuit(surface: Surface, path: string) {
	const { page } = surface;
	await select(surface.paragraph(FIRST));
	await page.keyboard.press("n");
	await expect(surface.textarea).toBeFocused({ timeout: 12000 });
	await page.keyboard.type("Quit note");
	const tasks = await page.evaluate(async () => {
		const pending: (() => Promise<unknown>)[] = [];
		(window as any).app.workspace.trigger("quit", {
			add: (callback: () => Promise<unknown>) => pending.push(callback),
			addPromise: (promise: Promise<unknown>) => pending.push(() => promise),
		});
		await Promise.all(pending.map((callback) => callback()));
		return pending.length;
	});
	return {
		awaitedQuitTasks: tasks > 0,
		savedBeforeExit: await surface.saved("Quit note"),
		draftsLeft: (await drafts(page)).filter((draft) => draft.path === path).length,
	};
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

function htmlSurface(run: ObsidianRun, path = "Parity.html"): Surface {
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
		saved: (text) => page.evaluate(async ({ text, path }) => {
			const app = (window as any).app;
			return (await app.vault.read(app.vault.getFileByPath(path))).includes(text);
		}, { text, path }),
		imageBox: () => box(frame.locator("img")),
	};
}

function pdfSurface(run: ObsidianRun, path = "Parity.pdf"): Surface {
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
		saved: (text) => page.evaluate(async ({ text, path }) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path)?.view;
			const pdf = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!pdf) return false;
			const annotations = await (await pdf.getPage(1)).getAnnotations();
			return annotations.some((item: any) => item.contentsObj?.str === text);
		}, { text, path }),
		imageBox: () => page.evaluate(({ path, rect }) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path)?.view;
			const wrapper = view.viewer.child.pdfViewer;
			const pageView = (wrapper.pdfViewer ?? wrapper).getPageView(0);
			const [x1, y1, x2, y2] = pageView.viewport.convertToViewportRectangle(rect);
			const div = pageView.div.getBoundingClientRect();
			const left = div.left + pageView.div.clientLeft;
			const top = div.top + pageView.div.clientTop;
			return { x: left + Math.min(x1, x2), y: top + Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
		}, { path, rect: IMAGE_RECT }),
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

test("PDF note shortcuts, menus, image notes and draft recovery match HTML", async ({}, testInfo) => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
	]], {}, undefined, 842, { images: { 1: [[IMAGE_RECT[0], IMAGE_RECT[1], IMAGE_RECT[2] - IMAGE_RECT[0], IMAGE_RECT[3] - IMAGE_RECT[1]]] } });
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
	test.setTimeout(240000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Entry.html", `<!doctype html><html><head><style>
			body { margin: 32px; font: 16px/1.5 Arial, sans-serif; background: white; }
			p { margin: 0 0 48px; } img { display: block; width: 160px; height: 100px; }
		</style></head><body><p>${FIRST}</p><p>${SECOND}</p><img alt="" src="data:image/png;base64,${png}"></body></html>`);
		const html = htmlSurface(run, "Entry.html");
		await expect(html.paragraph(SECOND)).toBeVisible();
		const htmlObservation = await observeEntryPoints(html, "Entry.html");
		await run.page.screenshot({ path: testInfo.outputPath("html-entry-points.png") });

		await open(run, "Entry.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Entry.pdf");
		await expect(pdf.paragraph(SECOND)).toBeVisible({ timeout: 15000 });
		const pdfObservation = await observeEntryPoints(pdf, "Entry.pdf");
		await run.page.screenshot({ path: testInfo.outputPath("pdf-entry-points.png") });

		expect(pdfObservation).toEqual(htmlObservation);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("quitting saves pending HTML and PDF note edits instead of leaving drafts", async () => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
	]]);
	test.setTimeout(180000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Quit.html", `<!doctype html><html><body><p>${FIRST}</p><p>${SECOND}</p></body></html>`);
		const html = htmlSurface(run, "Quit.html");
		await expect(html.paragraph(SECOND)).toBeVisible();
		expect(await observeQuit(html, "Quit.html")).toEqual({ awaitedQuitTasks: true, savedBeforeExit: true, draftsLeft: 0 });

		await open(run, "Quit.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Quit.pdf");
		await expect(pdf.paragraph(SECOND)).toBeVisible({ timeout: 15000 });
		expect(await observeQuit(pdf, "Quit.pdf")).toEqual({ awaitedQuitTasks: true, savedBeforeExit: true, draftsLeft: 0 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
