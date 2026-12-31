import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import { createPdfHighlight, createPdfTextNote } from "commons/pdf/direct-edit";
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
	card: Locator;
	header: Locator;
	chip: Locator;
	dragGrip: Locator;
	candidate: Locator;
	/** Opens a note on the highlight, if the format does not already store one. */
	linkHighlightNote(): Promise<void>;
	saved(text: string): Promise<boolean>;
	/** Detaches the file's leaf and opens the file fresh in a new leaf. */
	reload(): Promise<void>;
	/** Viewport box of the fixture image. */
	imageBox(): Promise<Box>;
	/** Drags the open note card header onto the fixture image. */
	dragCardToImage(): Promise<void>;
	/** Scrolls the `#pin-target` / page-3 anchor into view or off-screen above or below. */
	scrollAnchorIntoView(): Promise<void>;
	scrollAnchorOffscreen(direction: "above" | "below"): Promise<void>;
	anchorFlashState(): Promise<{ inView: boolean; flashing: boolean }>;
	/** Which element currently carries the note reference for the note containing this text. */
	imageAnchorState(text: string): Promise<{ imageAnchored: boolean; paragraphAnchored: boolean }>;
}

const IMAGE_RECT = [72, 300, 232, 400];

type Box = { x: number; y: number; width: number; height: number };

async function box(locator: Locator): Promise<Box> {
	const value = await locator.boundingBox();
	if (!value) throw new Error("The element is not visible.");
	return value;
}

/** Waits for PDF document rewrites to finish re-rendering notes before the next interaction. */
async function settleSurface(surface: Surface): Promise<void> {
	let previous = "";
	let matches = 0;
	await expect.poll(async () => {
		const cards = await surface.card.count();
		const pins = await surface.pins.count();
		const value = cards ? await surface.textarea.inputValue().catch(() => "") : "";
		const state = `${cards}|${pins}|${value}`;
		matches = state === previous ? matches + 1 : 0;
		previous = state;
		return matches >= 2;
	}, { timeout: 10000, intervals: [100] }).toBe(true);
}

/** Hovers an unlinked note's paragraph anchor and reports whether the note (card or pin) flashes. */
async function anchorHoverFlash(page: Page, target: Locator, watch: Locator): Promise<boolean> {
	await page.mouse.move(1, 1);
	await watch.evaluate((element) => { for (const animation of element.getAnimations()) animation.cancel(); });
	await target.hover({ position: { x: 4, y: 8 } });
	const end = Date.now() + 800;
	while (Date.now() < end) {
		if (await watch.evaluate((element) => element.getAnimations().length > 0).catch(() => false)) return true;
		await page.waitForTimeout(40);
	}
	return false;
}

const outline = (locator: Locator) => locator.evaluate((element) => {
	const style = element.ownerDocument.defaultView!.getComputedStyle(element);
	return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
});

/** Samples the pixels painted by an outline: screenshot with it, hide it inline, screenshot again. */
async function outlinePaint(page: Page, target: Locator): Promise<{ count: number; color: number[]; expected: number[]; distance: number }> {
	const bounds = await box(target);
	const viewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
	const left = Math.max(0, Math.floor(bounds.x - 8));
	const top = Math.max(0, Math.floor(bounds.y - 8));
	const right = Math.min(viewport.width, Math.ceil(bounds.x + bounds.width + 8));
	const bottom = Math.min(viewport.height, Math.ceil(bounds.y + bounds.height + 8));
	const clip = { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
	const painted = await page.screenshot({ clip });
	await target.evaluate((element) => {
		const style = (element as HTMLElement).style;
		style.setProperty("outline", "none", "important");
		style.setProperty("outline-offset", "0px", "important");
	});
	let baseline: Buffer;
	try { baseline = await page.screenshot({ clip }); }
	finally {
		await target.evaluate((element) => {
			(element as HTMLElement).style.removeProperty("outline");
			(element as HTMLElement).style.removeProperty("outline-offset");
		});
	}
	const expectedCss = await target.evaluate((element) => getComputedStyle(element).outlineColor);
	const diff = await page.evaluate(async ({ before, after }) => {
		const decode = async (bytes: number[]) => {
			const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
			try {
				const canvas = document.createElement("canvas");
				canvas.width = bitmap.width;
				canvas.height = bitmap.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(bitmap, 0, 0);
				return context.getImageData(0, 0, canvas.width, canvas.height).data;
			} finally { bitmap.close(); }
		};
		const a = await decode(before);
		const b = await decode(after);
		let count = 0; let red = 0; let green = 0; let blue = 0;
		for (let i = 0; i < a.length; i += 4) {
			if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) < 40) continue;
			count++; red += b[i]; green += b[i + 1]; blue += b[i + 2];
		}
		return { count, color: count ? [Math.round(red / count), Math.round(green / count), Math.round(blue / count)] : [0, 0, 0] };
	}, { before: Array.from(baseline), after: Array.from(painted) });
	const numbers = expectedCss.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
	const expected = numbers.slice(0, 3);
	const distance = Math.round(Math.hypot(diff.color[0] - expected[0], diff.color[1] - expected[1], diff.color[2] - expected[2]));
	return { count: diff.count, color: diff.color, expected, distance };
}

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

	// A toast left by an earlier step can cover the toolbar; a user would let it fade first.
	await page.evaluate(() => document.querySelectorAll(".notice").forEach((notice) => notice.remove()));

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
	await expect(surface.candidate.first()).toBeVisible();
	const candidate = {
		style: await outline(surface.candidate.first()),
		background: await surface.candidate.first().evaluate((element) => getComputedStyle(element).backgroundColor),
	};
	const placement = {
		belowThreshold,
		label: (await surface.targetLabel.textContent())?.trim(),
		target: {
			...(await outline(surface.activeTarget)),
			background: await surface.activeTarget.evaluate((element) => getComputedStyle(element).backgroundColor),
		},
		candidate,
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
	const anchorFlash = { collapsed: false, open: false, disabled: false };
	anchorFlash.collapsed = await anchorHoverFlash(page, surface.paragraph(SECOND), pin);
	await page.mouse.move(1, 1);
	await pin.evaluate((element) => { for (const animation of element.getAnimations()) animation.cancel(); });

	await pin.hover();
	const tooltip = page.locator(".tooltip");
	await expect(tooltip).toBeVisible();
	await expect(surface.pinOutline).toHaveCount(1);
	const pinPaint = await outlinePaint(page, surface.pinOutline);
	expect(pinPaint.count, "hovering a pin paints its outline").toBeGreaterThan(10);
	expect(pinPaint.distance, `painted outline ${pinPaint.color} should match ${pinPaint.expected}`).toBeLessThan(60);
	const hover = {
		tooltip: (await tooltip.textContent())?.trim(),
		outline: await outline(surface.pinOutline),
		painted: { pixels: pinPaint.count > 10, matches: true },
	};
	await page.mouse.move(1, 1);
	await expect(surface.pinOutline).toHaveCount(0);

	await pin.click({ button: "right" });
	const pinMenu = await menuItems(page);
	expect(pinMenu.slice(0, 3), "pin menu starts with open, copy link and the category heading")
		.toEqual(["Open note", "Copy note link", "Category"]);
	expect(pinMenu.slice(-2), "pin menu ends with move and delete").toEqual(["Move note", "Delete note"]);

	await pin.click();
	await expect(surface.textarea).toBeVisible();
	const reopened = { value: await surface.textarea.inputValue() };
	const enableAnchorFlash = (enabled: boolean) => page.evaluate(({ id, enabled }) => {
		const plugin = (window as any).app.plugins.plugins[id];
		plugin.settings.flashUnlinkedNoteOnHover = enabled;
	}, { id: PLUGIN_ID, enabled });
	await enableAnchorFlash(true);
	anchorFlash.open = await anchorHoverFlash(page, surface.paragraph(SECOND), surface.card);
	await page.mouse.move(1, 1);
	await enableAnchorFlash(false);
	anchorFlash.disabled = await anchorHoverFlash(page, surface.paragraph(SECOND), surface.card);
	expect(anchorFlash, "the anchor-hover setting flashes the note unless turned off")
		.toEqual({ collapsed: true, open: true, disabled: false });
	await enableAnchorFlash(true);
	await surface.card.evaluate((element) => { for (const animation of element.getAnimations()) animation.cancel(); });

	await surface.textarea.click({ button: "right", position: { x: 16, y: 12 } });
	const textMenu = await menuItems(page);
	expect(textMenu, "the note text box exposes the same editing menu").toEqual(["Cut", "Copy", "Paste", "Select all"]);

	const chipLabel = surface.chip.locator(".hpp-note-category-label");
	await expect(surface.chip).toBeVisible();
	const chipBefore = {
		text: (await chipLabel.textContent())?.trim(),
		aria: await surface.chip.getAttribute("aria-label"),
	};
	await surface.chip.click();
	const categoryMenu = page.locator(".menu:visible");
	await expect(categoryMenu).toBeVisible();
	const categoryItems = await categoryMenu.locator(".menu-item-title").allTextContents();
	const currentColor = (card.color ?? "note-yellow").replace(/^note-/, "");
	const targetColor = currentColor === "green" ? "blue" : "green";
	const targetLabel = targetColor[0].toUpperCase() + targetColor.slice(1);
	await categoryMenu.locator(".menu-item", { hasText: targetLabel }).click();
	await expect.poll(() => page.locator(".notice", { hasText: `Note changed to ${targetColor} and saved.` }).count())
		.toBe(1);
	await expect(chipLabel).toHaveText(targetLabel);
	await expect(surface.card).toHaveClass(new RegExp(`(^|\\s)note-${targetColor}(\\s|$)`));
	const category = {
		before: chipBefore,
		items: categoryItems,
		changedTo: targetColor,
		notice: `Note changed to ${targetColor} and saved.`,
	};
	await settleSurface(surface);

	const quietBox = (locator: Locator) => locator.boundingBox().catch(() => null);
	const beforeKeys = await box(surface.card);
	await surface.header.focus();
	await surface.header.press("ArrowLeft");
	await expect.poll(async () => (await quietBox(surface.card))?.x ?? beforeKeys.x, { timeout: 10000 })
		.toBeLessThan(beforeKeys.x - 5);
	await settleSurface(surface);
	const afterLeft = await box(surface.card);
	await surface.header.focus();
	await surface.header.press("Shift+ArrowUp");
	await expect.poll(async () => (await quietBox(surface.card))?.y ?? afterLeft.y, { timeout: 10000 })
		.toBeLessThan(afterLeft.y - 20);
	await settleSurface(surface);
	const afterShift = await box(surface.card);
	const keyMove = {
		left: Math.abs(beforeKeys.x - afterLeft.x - 10) <= 2,
		up: Math.abs(afterLeft.y - afterShift.y - 50) <= 2,
		level: Math.abs(afterLeft.y - beforeKeys.y) <= 1,
	};
	const toggle = async (key: string) => {
		await surface.header.focus();
		await surface.header.press(key);
		await expect(surface.textarea).toBeHidden();
		await settleSurface(surface);
		await expect(pin).toBeVisible();
		await pin.click();
		await expect(surface.textarea).toBeVisible();
	};
	await toggle("Enter");
	await toggle("Space");
	await toggle("Escape");

	await surface.header.focus();
	await surface.header.press("m");
	await expect(surface.activeTarget).toHaveCount(1);
	const moveMode = { label: (await surface.targetLabel.textContent())?.trim() };
	await page.keyboard.press("Escape");
	await expect(surface.activeTarget).toHaveCount(0);
	await expect(surface.textarea).toBeVisible();

	const beforeDrag = await box(surface.card);
	await surface.header.evaluate((header) => {
		const doc = header.ownerDocument;
		const win = doc.defaultView!;
		const rect = header.getBoundingClientRect();
		const startX = rect.left + rect.width / 2;
		const startY = rect.top + rect.height / 2;
		const mouse = (type: string, x: number, y: number) =>
			new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "mouseup" ? 0 : 1, clientX: x, clientY: y });
		header.dispatchEvent(mouse("mousedown", startX, startY));
		doc.documentElement.dispatchEvent(mouse("mousemove", startX - 6, startY - 4));
		doc.documentElement.dispatchEvent(mouse("mousemove", startX - 8, startY - 5));
		doc.documentElement.dispatchEvent(mouse("mousemove", startX - 8, startY - 5));
		doc.dispatchEvent(mouse("mouseup", startX - 8, startY - 5));
	});
	const afterDrag = await box(surface.card);
	const drag = {
		left: Math.abs(afterDrag.x - beforeDrag.x + 8) <= 2,
		up: Math.abs(afterDrag.y - beforeDrag.y + 5) <= 2,
	};
	await settleSurface(surface);

	await surface.header.focus();
	await surface.header.press("Delete");
	const deletedPin = surface.pins.filter({ has: page.locator(".lucide-sticky-note") });
	await expect(deletedPin).toHaveCount(0);
	await expect.poll(() => page.locator(".notice", { hasText: "Note deleted and saved." }).count()).toBe(1);
	await expect.poll(() => surface.saved(NOTE), { timeout: 15000 }).toBe(false);
	const deletion = { pinGone: true, savedGone: true, notice: "Note deleted and saved." };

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
	expect(linked.menu, "a linked note menu goes to its highlight and offers no category").toEqual([
		"Open note", "Copy note link", "Go to highlight", "Move note", "Delete note",
	]);

	return {
		toolbar, placement, card, pin: pinState, anchorFlash, hover, pinMenu, reopened,
		textMenu, category, keyMove, moveMode, drag, deletion, linked,
	};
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

/** Types a note, recolours it, moves the card, lets autosave finish without closing, then reopens the file. */
async function observeReload(surface: Surface) {
	const { page } = surface;
	await select(surface.paragraph(FIRST));
	await page.keyboard.press("n");
	await expect(surface.textarea).toBeFocused({ timeout: 12000 });
	await surface.chip.click();
	const menu = page.locator(".menu:visible");
	await expect(menu).toBeVisible();
	const labelBefore = (await surface.chip.locator(".hpp-note-category-label").textContent())?.trim();
	const targetColor = labelBefore === "Green" ? "blue" : "green";
	const targetLabel = targetColor === "green" ? "Green" : "Blue";
	await expect(menu.locator(".menu-item", { hasText: targetLabel })).toBeVisible();
	await menu.locator(".menu-item", { hasText: targetLabel }).click();
	await expect.poll(() => page.locator(".notice", { hasText: `Note changed to ${targetColor} and saved.` }).count())
		.toBe(1);
	await expect(surface.chip.locator(".hpp-note-category-label")).toHaveText(targetLabel);
	await settleSurface(surface);
	await surface.header.focus();
	await surface.header.press("ArrowRight");
	await surface.header.press("Shift+ArrowDown");
	await settleSurface(surface);
	await surface.textarea.fill("Reload note");
	await expect.poll(() => surface.saved("Reload note"), { timeout: 15000 }).toBe(true);
	await expect(surface.textarea, "autosave leaves the card open").toBeVisible();
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
	const anchorBefore = await box(surface.paragraph(FIRST));
	const cardBefore = await box(surface.card);
	const relativeBefore = {
		x: Math.round(cardBefore.x - anchorBefore.x),
		y: Math.round(cardBefore.y - anchorBefore.y),
	};
	await surface.reload();
	await expect(surface.paragraph(FIRST)).toBeVisible({ timeout: 15000 });
	await expect(surface.card, "the saved note reopens as a card").toBeVisible({ timeout: 15000 });
	await expect(surface.textarea).toHaveValue("Reload note", { timeout: 15000 });
	await expect(surface.chip.locator(".hpp-note-category-label")).toHaveText(targetLabel);
	await expect(surface.card).toHaveClass(new RegExp(`(^|\\s)note-${targetColor}(\\s|$)`));
	const anchorAfter = await box(surface.paragraph(FIRST));
	const cardAfter = await box(surface.card);
	const relativeAfter = {
		x: Math.round(cardAfter.x - anchorAfter.x),
		y: Math.round(cardAfter.y - anchorAfter.y),
	};
	return {
		autosavedWhileOpen: true,
		value: await surface.textarea.inputValue(),
		color: targetColor,
		positionPreserved: Math.abs(relativeAfter.x - relativeBefore.x) <= 3 &&
			Math.abs(relativeAfter.y - relativeBefore.y) <= 3,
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
		card: frame.locator("single-file-note .note:visible"),
		header: frame.locator("single-file-note .note:visible header"),
		chip: frame.locator("single-file-note .note:visible .hpp-note-category-chip"),
		dragGrip: frame.locator("single-file-note .note:visible .hpp-note-drag-grip"),
		candidate: frame.locator(".hpp-note-anchor-candidate:not(.hpp-note-anchor-active)"),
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
		reload: () => page.evaluate(async (filePath) => {
			const app = (window as any).app;
			const dummy = app.vault.getFileByPath("__reload__.md") ?? await app.vault.create("__reload__.md", "");
			const active = app.workspace.getMostRecentLeaf();
			if (active) await active.openFile(dummy);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath(filePath));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, path),
		imageBox: () => box(frame.locator("img")),
		scrollAnchorIntoView: () => frame.locator("#pin-target").evaluate((element) => {
			element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
		}),
		scrollAnchorOffscreen: (direction) => frame.locator("#pin-target").evaluate((element, direction) => {
			const win = element.ownerDocument.defaultView!;
			const rect = element.getBoundingClientRect();
			const top = rect.top + win.scrollY;
			const bottom = rect.bottom + win.scrollY;
			win.scrollTo({
				top: direction === "above" ? bottom + win.innerHeight : Math.max(0, top - win.innerHeight - 200),
				behavior: "instant",
			});
		}, direction),
		anchorFlashState: () => frame.locator("#pin-target").evaluate((element) => {
			const win = element.ownerDocument.defaultView!;
			const rect = element.getBoundingClientRect();
			return {
				inView: rect.bottom > 0 && rect.top < win.innerHeight && rect.right > 0 && rect.left < win.innerWidth,
				flashing: element.getAnimations().length > 0 ||
					Array.from(element.ownerDocument.querySelectorAll("[data-hpp-highlight-flash]")).some((host) => {
						const outline = host.shadowRoot?.querySelector("svg.outline");
						return !!outline?.querySelector("rect") && outline.getAnimations().some((animation) => animation.playState === "running");
					}),
			};
		}),
		async dragCardToImage() {
			await frame.locator("single-file-note .note:visible header").evaluate((header) => {
				const doc = header.ownerDocument;
				const win = doc.defaultView!;
				const image = doc.querySelector("img")!;
				const headerRect = header.getBoundingClientRect();
				const imageRect = image.getBoundingClientRect();
				const startX = headerRect.left + headerRect.width / 2;
				const startY = headerRect.top + headerRect.height / 2;
				const endX = imageRect.left + imageRect.width / 2;
				const endY = imageRect.top + imageRect.height / 2;
				const fire = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(
					new win.MouseEvent(type, {
						bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
						buttons: type === "mouseup" ? 0 : 1,
					}));
				fire(header, "mousedown", startX, startY);
				for (let step = 1; step <= 6; step++) {
					fire(doc.documentElement, "mousemove", startX + (endX - startX) * step / 6, startY + (endY - startY) * step / 6);
				}
				fire(doc, "mouseup", endX, endY);
			});
		},
		imageAnchorState: (text) => frame.locator("body").evaluate((body, text) => {
			const doc = body.ownerDocument;
			const host = Array.from(doc.querySelectorAll("single-file-note"))
				.find((item) => item.shadowRoot?.querySelector("textarea"));
			const noteId = host?.getAttribute("data-note-id") ?? "";
			const image = doc.querySelector("img")!;
			const paragraph = Array.from(doc.querySelectorAll("p")).find((item) => item.textContent?.includes("First paragraph"))!;
			const anchored = (element: Element) =>
				(element.getAttribute("data-single-file-note-refs") ?? "").split(" ").includes(noteId);
			return { imageAnchored: anchored(image), paragraphAnchored: anchored(paragraph) };
		}, text),
	};
}

function pdfSurface(run: ObsidianRun, path = "Parity.pdf", annotationPage = 1): Surface {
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
		card: leaf.locator(".hpp-pdf-note:not([hidden]) .note"),
		header: leaf.locator(".hpp-pdf-note:not([hidden]) .note header"),
		chip: leaf.locator(".hpp-pdf-note:not([hidden]) .note .hpp-note-category-chip"),
		dragGrip: leaf.locator(".hpp-pdf-note:not([hidden]) .note .hpp-note-drag-grip"),
		candidate: leaf.locator(".hpp-pdf-note-candidate.hpp-note-anchor-candidate:not(.hpp-note-anchor-active)"),
		// The PDF fixture already stores this note on its highlight, collapsed, as another annotator would.
		async linkHighlightNote() {},
		saved: (text) => page.evaluate(async ({ text, path, annotationPage }) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path)?.view;
			const pdf = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!pdf) return false;
			const annotations = await (await pdf.getPage(annotationPage)).getAnnotations();
			return annotations.some((item: any) => item.contentsObj?.str === text);
		}, { text, path, annotationPage }),
		reload: () => page.evaluate(async (filePath) => {
			const app = (window as any).app;
			const dummy = app.vault.getFileByPath("__reload__.md") ?? await app.vault.create("__reload__.md", "");
			const active = app.workspace.getMostRecentLeaf();
			if (active) await active.openFile(dummy);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath(filePath));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, path),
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
		scrollAnchorIntoView: () => page.evaluate((path) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path);
			const wrapper = leaf.view.viewer.child.pdfViewer;
			(wrapper.pdfViewer ?? wrapper).scrollPageIntoView({ pageNumber: 3 });
		}, path),
		scrollAnchorOffscreen: (direction) => page.evaluate(({ path, direction }) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path);
			const wrapper = leaf.view.viewer.child.pdfViewer;
			(wrapper.pdfViewer ?? wrapper).scrollPageIntoView({ pageNumber: direction === "above" ? 6 : 1 });
		}, { path, direction }),
		anchorFlashState: () => page.evaluate((path) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			const note = controller ? Array.from(controller.notes.values())[0] as any : null;
			const scroller = leaf.view.contentEl.querySelector(".pdf-viewer-container") as HTMLElement | null;
			if (!note || !scroller) return { inView: false, flashing: false };
			const rect = note.anchorBox.getBoundingClientRect();
			const view = scroller.getBoundingClientRect();
			return {
				inView: rect.bottom > view.top && rect.top < view.bottom && rect.right > view.left && rect.left < view.right,
				flashing: note.anchorBox.getAnimations().length > 0,
			};
		}, path),
		async dragCardToImage() {
			await page.locator(".hpp-pdf-note:not([hidden]) .note header").evaluate((header, rect) => {
				const doc = header.ownerDocument;
				const win = doc.defaultView as any;
				const view = win.app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file)?.view;
				const wrapper = view.viewer.child.pdfViewer;
				const pageView = (wrapper.pdfViewer ?? wrapper).getPageView(0);
				const [x1, y1, x2, y2] = pageView.viewport.convertToViewportRectangle(rect as number[]);
				const div = pageView.div.getBoundingClientRect();
				const endX = div.left + pageView.div.clientLeft + Math.min(x1, x2) + Math.abs(x2 - x1) / 2;
				const endY = div.top + pageView.div.clientTop + Math.min(y1, y2) + Math.abs(y2 - y1) / 2;
				const headerRect = header.getBoundingClientRect();
				const startX = headerRect.left + headerRect.width / 2;
				const startY = headerRect.top + headerRect.height / 2;
				const fire = (target: EventTarget, type: string, x: number, y: number) => target.dispatchEvent(
					new win.MouseEvent(type, {
						bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y,
						buttons: type === "mouseup" ? 0 : 1,
					}));
				fire(header, "mousedown", startX, startY);
				for (let step = 1; step <= 6; step++) {
					fire(doc.documentElement, "mousemove", startX + (endX - startX) * step / 6, startY + (endY - startY) * step / 6);
				}
				fire(doc, "mouseup", endX, endY);
			}, IMAGE_RECT);
		},
		imageAnchorState: (text) => page.evaluate(({ text, path }) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			const note = controller ? Array.from(controller.notes.values()).find((item: any) => item.textarea.value === text || item.saved === text) : null;
			const anchor = (note as any)?.record.anchor ?? "";
			return { imageAnchored: anchor.startsWith("image:"), paragraphAnchored: anchor.startsWith("block:") };
		}, { text, path }),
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

test("autosaved HTML and PDF notes keep text, category and position after reopening the file", async () => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
	]]);
	test.setTimeout(240000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Reload.html", `<!doctype html><html><head><style>
			body { margin: 32px; font: 16px/1.5 Arial, sans-serif; background: white; }
			p { margin: 0 0 48px; }
		</style></head><body><p>${FIRST}</p><p>${SECOND}</p></body></html>`);
		const html = htmlSurface(run, "Reload.html");
		await expect(html.paragraph(FIRST)).toBeVisible();
		const htmlObservation = await observeReload(html);

		await open(run, "Reload.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Reload.pdf");
		await expect(pdf.paragraph(FIRST)).toBeVisible({ timeout: 15000 });
		const pdfObservation = await observeReload(pdf);

		expect(pdfObservation).toEqual(htmlObservation);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("dragging an existing note onto an image reanchors it in HTML and PDF", async () => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
	]], {}, undefined, 842, { images: { 1: [[IMAGE_RECT[0], IMAGE_RECT[1], IMAGE_RECT[2] - IMAGE_RECT[0], IMAGE_RECT[3] - IMAGE_RECT[1]]] } });
	const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
	test.setTimeout(240000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Move.html", `<!doctype html><html><head><style>
			body { margin: 32px; font: 16px/1.5 Arial, sans-serif; background: white; }
			p { margin: 0 0 48px; } img { display: block; width: 160px; height: 100px; }
		</style></head><body><p>${FIRST}</p><p>${SECOND}</p><img alt="" src="data:image/png;base64,${png}"></body></html>`);
		const html = htmlSurface(run, "Move.html");
		await expect(html.paragraph(FIRST)).toBeVisible();
		await select(html.paragraph(FIRST));
		await run.page.keyboard.press("n");
		await expect(html.textarea).toBeFocused({ timeout: 12000 });
		await run.page.keyboard.type("Moved note");
		await html.dragCardToImage();
		await expect.poll(() => html.imageAnchorState("Moved note")).toEqual({ imageAnchored: true, paragraphAnchored: false });
		const htmlObservation = {
			...(await html.imageAnchorState("Moved note")),
			cardOpen: await html.textarea.isVisible(),
			value: await html.textarea.inputValue(),
		};
		await expect.poll(() => html.saved("Moved note"), { timeout: 15000 }).toBe(true);
		await run.page.keyboard.press("Escape");

		await open(run, "Move.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Move.pdf");
		await expect(pdf.paragraph(FIRST)).toBeVisible({ timeout: 15000 });
		await select(pdf.paragraph(FIRST));
		await run.page.keyboard.press("n");
		await expect(pdf.textarea).toBeFocused({ timeout: 12000 });
		await run.page.keyboard.type("Moved note");
		await pdf.dragCardToImage();
		await expect.poll(() => pdf.imageAnchorState("Moved note")).toEqual({ imageAnchored: true, paragraphAnchored: false });
		const pdfObservation = {
			...(await pdf.imageAnchorState("Moved note")),
			cardOpen: await pdf.textarea.isVisible(),
			value: await pdf.textarea.inputValue(),
		};
		expect(pdfObservation).toEqual(htmlObservation);
		await expect.poll(() => pdf.saved("Moved note"), { timeout: 15000 }).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("PDF image context menu and toolbar note drag wait for cold page geometry", async () => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
		{ text: SECOND, x: 72, y: 620, size: 14 },
	]], {}, undefined, 842, { images: { 1: [[IMAGE_RECT[0], IMAGE_RECT[1], IMAGE_RECT[2] - IMAGE_RECT[0], IMAGE_RECT[3] - IMAGE_RECT[1]]] } });
	test.setTimeout(180000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Cold.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Cold.pdf");
		await expect(pdf.paragraph(SECOND)).toBeVisible({ timeout: 15000 });
		const clearGeometry = () => run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			controller.blocks.clear();
		});
		await clearGeometry();
		const image = await pdf.imageBox();
		await run.page.mouse.click(image.x + image.width / 2, image.y + image.height / 2, { button: "right" });
		const menu = run.page.locator(".menu:visible");
		await expect(menu).toBeVisible();
		expect(await menu.locator(".menu-item-title").allTextContents()).toEqual(["Copy image", "Add note"]);
		await run.page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);

		await clearGeometry();
		const noteButton = run.page.locator('.hpp-pdf-toolbar [data-action="pdf-note"]');
		const buttonBox = await noteButton.boundingBox();
		if (!buttonBox) throw new Error("The PDF note button is not visible.");
		await run.page.mouse.move(buttonBox.x + buttonBox.width / 2, buttonBox.y + buttonBox.height / 2);
		await run.page.mouse.down();
		await run.page.mouse.move(buttonBox.x + buttonBox.width / 2 + 20, buttonBox.y + 20, { steps: 2 });
		await run.page.mouse.move(image.x + image.width / 2, image.y + image.height / 2, { steps: 4 });
		await run.page.mouse.up();
		await expect.poll(() => run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			return controller ? Array.from(controller.notes.values()).map((note: any) => note.record.anchor ?? "") : [];
		}), { timeout: 15000 }).toContainEqual(expect.stringMatching(/^image:/));
		await expect(pdf.textarea).toBeVisible({ timeout: 15000 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("PDF add note to a text selection anchors its column paragraph, not a page-wide block", async () => {
	const LEFT = "Left column sentence that spans the column width nicely";
	const RIGHT = "Right column sentence that spans the other column";
	const bytes = buildSyntheticPdf([[
		{ text: LEFT, size: 10, x: 40, y: 700 },
		{ text: RIGHT, size: 10, x: 301.2, y: 700 },
		{ text: LEFT, size: 10, x: 40, y: 688 },
		{ text: RIGHT, size: 10, x: 301.2, y: 688 },
	]]);
	test.setTimeout(180000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Columns.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Columns.pdf");
		const span = run.page.locator(".textLayer span", { hasText: RIGHT }).first();
		await expect(span).toBeVisible({ timeout: 15000 });
		await select(span);
		const spanBox = await box(span);
		await span.click({ button: "right", position: { x: 20, y: spanBox.height / 2 } });
		const menu = run.page.locator(".menu:visible");
		await expect(menu).toBeVisible();
		const item = menu.locator(".menu-item", { hasText: "Add note to this paragraph" });
		await expect(item).toBeVisible();
		await item.click();
		await expect(pdf.textarea).toBeFocused({ timeout: 12000 });
		await run.page.keyboard.type("Column note");
		await run.page.keyboard.press("Escape");
		await expect.poll(() => pdf.saved("Column note"), { timeout: 15000 }).toBe(true);
		const anchor = await run.page.evaluate((path) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file?.path === path);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			const notes = controller ? Array.from(controller.notes.values()) : [];
			if (!notes.length) return "NO-NOTES";
			const note = notes.find((entry: any) => entry.saved === "Column note" || entry.textarea?.value === "Column note");
			return note ? (note as any).record.anchor ?? "NO-ANCHOR" : "NOT-FOUND:" + notes.map((entry: any) => entry.saved + "/" + entry.textarea?.value).join(",");
		}, "Columns.pdf");
		expect(anchor).toMatch(/^block:Right column sentence/);
		expect(anchor).not.toContain("Left column");
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


for (const linked of [false, true]) {
test(`clicking an off-screen pin arrow scrolls to its ${linked ? "highlight" : "paragraph"} anchor and flashes it in HTML and PDF`, async () => {
	const PIN = "Pinned anchor paragraph";
	let bytes: Uint8Array = buildSyntheticPdf(Array.from({ length: 6 }, (_, index) => [{
		text: index === 2 ? PIN : `Page ${index + 1}`,
		x: 72, y: 700, size: 14,
	}]));
	if (linked) ({ bytes } = await createPdfHighlight(bytes, {
		page: 3, rect: [72, 698, 230, 716], quads: [72, 716, 230, 716, 72, 698, 230, 698],
		selectedText: PIN, color: [1, 1, 0],
	}));
	const observeOffscreen = async (surface: Surface) => {
		await surface.scrollAnchorIntoView();
		await expect(surface.paragraph(PIN)).toBeVisible({ timeout: 15000 });
		if (linked) {
			await surface.highlight.click();
			await surface.page.locator(".hpp-saved-highlight-actions").getByRole("button", { name: "Add note", exact: true }).click();
		} else {
			await select(surface.paragraph(PIN));
			await surface.page.keyboard.press("n");
		}
		await expect(surface.textarea).toBeFocused({ timeout: 12000 });
		await surface.page.keyboard.type("Off-screen pin note");
		await surface.page.keyboard.press("Escape");
		await expect(surface.textarea).toBeHidden();
		await expect.poll(() => surface.saved("Off-screen pin note"), { timeout: 15000 }).toBe(true);
		await surface.reload();
		await settleSurface(surface);
		await expect(surface.pins.first()).toBeVisible();
		const observations: { direction: string; icon: string | null; inView: boolean; flashing: boolean }[] = [];
		const directionAttribute = linked ? "data-hpp-linked-highlight-direction" : "data-hpp-note-anchor-direction";
		for (const direction of ["above", "below"] as const) {
			const pin = surface.pins.first();
			await surface.page.mouse.move(1, 1);
			await surface.scrollAnchorIntoView();
			await expect.poll(async () => (await surface.anchorFlashState()).inView).toBe(true);
			await expect(pin).not.toHaveAttribute(directionAttribute);
			await expect(pin.locator(`svg.lucide-${linked ? "highlighter" : "sticky-note"}`)).toBeVisible();
			const normal = await pin.screenshot({ animations: "allow" });
			await surface.scrollAnchorOffscreen(direction);
			await expect.poll(async () => (await surface.anchorFlashState()).inView, { timeout: 5000 }).toBe(false);
			expect(await pin.evaluate((element) => element.matches(":hover"))).toBe(false);
			await expect(pin).toHaveAttribute(directionAttribute, direction);
			await expect(pin.locator(`:scope > svg.lucide-${linked ? "highlighter" : "sticky-note"}`)).toBeVisible();
			await expect(pin.locator(`.hpp-note-pin-direction svg.lucide-arrow-${direction === "above" ? "up" : "down"}`)).toBeVisible();
			expect((await pin.screenshot({ animations: "allow" })).equals(normal), "the arrow must actually paint").toBe(false);
			const icon = await pin.locator(".hpp-note-pin-direction").getAttribute("data-icon");
			await pin.click();
			await expect.poll(async () => (await surface.anchorFlashState()).inView, { timeout: 5000 }).toBe(true);
			await expect.poll(async () => (await surface.anchorFlashState()).flashing, { timeout: 3000 }).toBe(true);
			observations.push({ direction, icon, inView: true, flashing: true });
			await surface.textarea.press("Escape");
			await expect(surface.textarea).toBeHidden();
			await settleSurface(surface);
			await expect(surface.pins.first()).toBeVisible();
		}
		return observations;
	};
	test.setTimeout(240000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		await open(run, "Pins.html", `<!doctype html><html><head><style>
			body { margin: 0; height: 3200px; font: 16px/1.5 Arial, sans-serif; background: white; }
			#pin-target { position: absolute; left: 40px; top: 1500px; width: 420px; margin: 0; }
		</style></head><body><p id="pin-target">${linked
			? `<span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">${PIN}</span>`
			: PIN}</p></body></html>`);
		const html = htmlSurface(run, "Pins.html");
		const htmlObservation = await observeOffscreen(html);

		await open(run, "Pins.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Pins.pdf", 3);
		const pdfObservation = await observeOffscreen(pdf);

		expect(pdfObservation).toEqual(htmlObservation);
		expect(htmlObservation).toEqual([
			{ direction: "above", icon: "arrow-up", inView: true, flashing: true },
			{ direction: "below", icon: "arrow-down", inView: true, flashing: true },
		]);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
}


test("long PDF documents group offscreen pins proportionally and group choices navigate to their anchors", async ({}, testInfo) => {
	let bytes: Uint8Array = buildSyntheticPdf(Array.from({ length: 7 }, (_, index) => [{
		text: `Long page ${index + 1}`, x: 72, y: 700, size: 14,
	}]));
	let count = 0;
	for (const [page, length] of [[1, 30], [4, 4], [7, 10]]) {
		for (let index = 0; index < length; index++) {
			({ bytes } = await createPdfTextNote(bytes, {
				page, point: [72, 700 - index * 8], contents: `Long note ${++count}`, open: false,
			}));
		}
	}
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.setViewportSize({ width: 960, height: 760 });
		await open(run, "Long.pdf", Array.from(bytes));
		const content = page.locator('.workspace-leaf.mod-active .workspace-leaf-content[data-type="pdf"]');
		await expect(content.locator('.hpp-note-pin[data-note-id]')).toHaveCount(44);
		await content.locator('.page[data-page-number="4"]').evaluate((element) => element.scrollIntoView({ block: "start" }));
		const margin = content.locator(".hpp-note-margin");
		await expect(margin.locator(".hpp-note-pin-group")).toHaveCount(2);
		const allocation = await margin.evaluate((element) => {
			const pins = Array.from(element.querySelectorAll<HTMLElement>(".hpp-note-pin[data-note-id]:not([hidden])"));
			const above = pins.filter((pin) => pin.getAttribute("data-hpp-note-anchor-direction") === "above").length;
			const below = pins.filter((pin) => pin.getAttribute("data-hpp-note-anchor-direction") === "below").length;
			return {
				above, below, cap: Math.floor(element.clientHeight / 30 / 3),
				current: pins.filter((pin) => !pin.hasAttribute("data-hpp-note-anchor-direction")).length,
				hiddenAbove: Number(element.querySelector<HTMLElement>('[data-direction="above"]')?.dataset.count),
				hiddenBelow: Number(element.querySelector<HTMLElement>('[data-direction="below"]')?.dataset.count),
			};
		});
		expect(allocation.above + 1).toBeLessThanOrEqual(allocation.cap);
		expect(allocation.below + 1).toBeLessThanOrEqual(allocation.cap);
		expect(allocation.above + allocation.hiddenAbove).toBe(30);
		expect(allocation.below + allocation.hiddenBelow).toBe(10);
		expect(allocation.current).toBe(4);
		expect(Math.abs(allocation.above - (allocation.above + allocation.below) * 30 / 40)).toBeLessThanOrEqual(1);
		await expect(margin.locator(".hpp-note-pin[data-note-id][hidden]").first()).toBeHidden();
		await expect(margin.locator(".hpp-note-pin:visible")).toHaveCount(allocation.above + allocation.below + 6);
		for (const direction of ["above", "below"] as const) {
			const group = margin.locator(`.hpp-note-pin-group[data-direction="${direction}"]`);
			await expect(group).toBeInViewport({ ratio: 1 });
			await expect(group.locator(":scope > svg.lucide-sticky-note")).toBeVisible();
			await expect(group.locator(`.hpp-note-pin-direction svg.lucide-arrow-${direction === "above" ? "up" : "down"}`)).toBeVisible();
		}
		await margin.screenshot({ path: testInfo.outputPath("pdf-long-document-pins.png") });
		await margin.locator('[data-direction="above"]').click();
		const menu = page.locator(".menu:visible");
		await expect(menu.locator(".menu-item")).toHaveCount(allocation.hiddenAbove);
		const choice = await menu.locator(".menu-item-title").first().innerText();
		await menu.locator(".menu-item").first().click();
		const textarea = content.locator(".hpp-pdf-note textarea:visible");
		await expect(textarea).toBeFocused();
		await expect(textarea).toHaveValue(choice);
		await expect.poll(() => page.evaluate((text) => {
			const app = (window as any).app;
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(app.workspace.activeLeaf);
			const note = Array.from<{ textarea: HTMLTextAreaElement; anchorBox: HTMLElement }>(controller.notes.values())
				.find((entry) => entry.textarea.value === text);
			if (!note) throw new Error("The selected grouped note is missing.");
			const rect = note.anchorBox.getBoundingClientRect();
			const view = controller.scroller().getBoundingClientRect();
			return rect.bottom > view.top && rect.top < view.bottom;
		}, choice)).toBe(true);
		expect(run.errors).toEqual([]);
	} finally { await run.close(); }
});

test("PDF vector figure regions offer Copy image and Add note like HTML images", async () => {
	const bytes = buildSyntheticPdf([[
		{ text: FIRST, x: 72, y: 700, size: 14 },
	]], {}, undefined, 842, { paths: { 1: [
		[80, 300, 40, 100], [130, 300, 40, 60], [180, 300, 40, 120], [80, 280, 140, 8],
	] } });
	test.setTimeout(180000);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(15000);
	try {
		const supplied = process.env.HPP_FIGURE_TEST_PDF;
		if (supplied) {
			await copyFile(supplied, join(run.vault, "Figure.pdf"));
			await expect.poll(() => run.page.evaluate(() => !!(window as any).app.vault.getFileByPath("Figure.pdf"))).toBe(true);
			await run.page.evaluate(async (id) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("Figure.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, PLUGIN_ID);
		} else await open(run, "Figure.pdf", Array.from(bytes));
		const pdf = pdfSurface(run, "Figure.pdf", supplied ? 3 : 1);
		if (supplied) await pdf.scrollAnchorIntoView();
		else await expect(pdf.paragraph(FIRST)).toBeVisible({ timeout: 15000 });
		await expect(run.page.locator(`.page[data-page-number="${supplied ? 3 : 1}"] .canvasWrapper > canvas`)).toBeVisible();
		await run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file);
			app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf).blocks.clear();
		});
		const point = await run.page.evaluate((real) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file);
			const wrapper = leaf.view.viewer.child.pdfViewer;
			const pageView = (wrapper.pdfViewer ?? wrapper).getPageView(real ? 2 : 0);
			const [x1, y1, x2, y2] = pageView.viewport.convertToViewportRectangle(real ? [300, 560, 300, 560] : [130, 340, 130, 340]);
			const div = pageView.div.getBoundingClientRect();
			return { x: div.left + pageView.div.clientLeft + (x1 + x2) / 2, y: div.top + pageView.div.clientTop + (y1 + y2) / 2 };
		}, !!supplied);
		await run.page.mouse.click(point.x, point.y, { button: "right" });
		const menu = run.page.locator(".menu:visible");
		await expect(menu).toBeVisible();
		expect(await menu.locator(".menu-item-title").allTextContents()).toEqual(["Copy image", "Add note"]);
		await run.page.evaluate((pageNumber) => {
			const wrapper = document.querySelector(`.page[data-page-number="${pageNumber}"] .canvasWrapper`)!;
			const annotation = document.createElement("canvas");
			annotation.className = "annotationContent";
			annotation.width = annotation.height = 44;
			annotation.style.display = "none";
			wrapper.before(annotation);
			Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: async ([item]: ClipboardItem[]) => {
				const bitmap = await createImageBitmap(await item.getType("image/png"));
				try {
					const canvas = document.createElement("canvas");
					canvas.width = bitmap.width;
					canvas.height = bitmap.height;
					const context = canvas.getContext("2d")!;
					context.drawImage(bitmap, 0, 0);
					const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
					Reflect.set(window, "copiedFigure", {
						width: bitmap.width, height: bitmap.height,
						colored: pixels.some((value, index) => index % 4 === 0 && value !== pixels[index + 2]),
					});
				} finally { bitmap.close(); }
			} });
		}, supplied ? 3 : 1);
		await menu.getByText("Copy image", { exact: true }).click();
		await expect.poll(() => run.page.evaluate(() => Reflect.get(window, "copiedFigure")))
			.toMatchObject({ width: expect.any(Number), height: expect.any(Number), colored: true });
		await expect(menu).toBeHidden();
		const copied = await run.page.evaluate(() => Reflect.get(window, "copiedFigure") as { width: number; height: number });
		expect(copied.width).toBeGreaterThan(30);
		expect(copied.height).toBeGreaterThan(24);
		expect(Math.max(copied.width, copied.height)).toBeLessThanOrEqual(4096);
		await run.page.mouse.click(point.x, point.y, { button: "right" });
		await menu.getByText("Add note", { exact: true }).click();
		await expect(pdf.textarea).toBeFocused({ timeout: 12000 });
		await run.page.keyboard.type("Figure note");
		await run.page.keyboard.press("Escape");
		await expect.poll(() => pdf.saved("Figure note"), { timeout: 15000 }).toBe(true);
		await expect(pdf.pins.filter({ has: run.page.locator("svg.lucide-image") })).not.toHaveCount(0);
		const anchor = await run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("pdf").find((item: any) => item.view.file);
			const controller = app.plugins.plugins["html-plus-plus"].pdfNotes.get(leaf);
			const notes = controller ? Array.from(controller.notes.values()) : [];
			const note = notes.find((entry: any) => entry.saved === "Figure note" || entry.textarea?.value === "Figure note");
			return note ? (note as any).record.anchor ?? "" : "";
		});
		if (supplied) expect(anchor).toMatch(/^image:/);
		else expect(anchor).toBe("image:80,280,220,420");
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
