import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { buildSync } from "esbuild";
import { paintedBlueHighlightBounds } from "../highlight-paint";

declare global {
	interface Window {
		htmlEditorFlow: {
			source: string;
			settledSource(): Promise<string>;
			mount(frame: HTMLIFrameElement, source: string): void;
			sandbox(source: string): string;
			initializeHighlightControls(): void;
			initializeOutlineSidebar(): void;
			outlineSidebarView(): "thumbnails" | "toc" | null;
			menuTitles(): string[];
			menuChecks(): Array<{ title: string; checked: boolean }>;
			setLinkedMarksShown(shown: boolean): void;
			menuHidden(): boolean;
			clickMenuItem(title: string): void;
			selectedText(): string;
			addHighlight(): Promise<void>;
			highlightSelection(): Promise<void>;
			addNote(): Promise<void>;
			addNoteAt(selector: string): Promise<void>;
			recolorHighlight(color: string): Promise<void>;
			removeHighlight(): Promise<void>;
			saveNote(value: string): Promise<void>;
			moveNote(x: number, y: number): Promise<boolean>;
			moveMultipleNotes(): Promise<boolean>;
			deleteNote(): Promise<void>;
			undo(): Promise<void>;
			redo(): Promise<void>;
			startCapacityPrompt(maxBytes?: number): Promise<void>;
			capacityResult(): boolean | null | undefined;
			refresh(): Promise<void>;
			notices(): string[];
			writes(): number;
			cleanupMode(): string | null;
			setDesktopCleanup(enabled: boolean): void;
			setExternalSource(source: string): void;
			pauseNextWrite(): void;
			waitUntilWritePaused(): Promise<void>;
			resumeWrite(): void;
			setBacklink(): void;
			showLinkedMark(): void;
			hideAnnotationActions(): void;
			openedBacklinks(): number;
			copies(): number;
			setNoteTheme(dark: boolean): void;
			setAnnotationsVisible(visible: boolean): void;
			setZoom(percent: number): void;
			zoomPercent(): number;
			setGreenLabel(label: string): void;
			setNoteTint(enabled: boolean): void;
			setNoteFlash(mode: string): void;
			setLinkAutomation(enabled: boolean): void;
			navigateHighlight(id: string): void;
			navigateNote(id: string): void;
		};
	}
}

const viewPath = path.resolve("src/view/html-view.ts");
const viewSource = readFileSync(viewPath, "utf8");
const captureBundle = buildSync({
	entryPoints: ["src/single-file-capture-entry.ts"],
	bundle: true,
	format: "iife",
	globalName: "HTMLPlusPlusCapture",
	write: false,
}).outputFiles[0].text;
const bundle = buildSync({
	stdin: {
		contents: `${viewSource}
			import { createSandboxedDocumentHtml } from "./sandbox";
			import { MockApp } from "commons/testing/obsidian-mock";
			const menuTitle = (item) => typeof item.title === "string" ? item.title : item.title?.textContent ?? "";
			const state = {
				source: "",
				view: null,
				storage: new Map(),
				pause: false,
				writeCount: 0,
				copyCount: 0,
				backlinkCount: 0,
				ready: Promise.resolve(),
				resume: () => {},
				pauseNextWrite() {
					state.pause = true;
					state.ready = new Promise(resolve => { state.signalReady = resolve; });
				},
				waitUntilWritePaused() { return state.ready; },
				resumeWrite() { state.resume(); },
				setBacklink() {
					const doc = state.view.frame.contentDocument;
					const range = doc.createRange();
					range.selectNodeContents(doc.querySelector('[data-singlefile-highlight-id="1"]'));
					state.view.hoverHighlights = [{ range, color: "pink", subpath: "#hl=1" }];
					state.view.openBacklink = () => { state.backlinkCount++; };
				},
				showLinkedMark() {
					state.view.plugin.linkedMarkVisibility = () => ({ shown: true, revealed: false });
					state.view.paintLinkedMarks();
				},
				hideAnnotationActions() { state.view.annotationToolbar.hide(); },
				openedBacklinks() { return state.backlinkCount; },
				copies() { return state.copyCount; },
				setAnnotationsVisible(visible) { state.view["setAnnotationsVisible"](visible); },
				setZoom(percent) { state.view["setSnapshotZoom"](percent); },
				zoomPercent() { return state.view.toolbarState.zoomPercent; },
				setLinkAutomation(enabled) {
					Object.assign(state.view.plugin.settings, {
						autoCopyHighlightLink: enabled,
						autoFocusPasteTarget: enabled,
						autoPasteHighlightLink: enabled,
					});
					state.view.refreshCopyControls();
				},
				menuTitles() { return Menu.last.items.map(menuTitle); },
				initializeOutlineSidebar() {
					let active = null;
					state.view.outlineSidebar = createOutlineSidebarController({
						thumbnailsVisible: () => active === "thumbnails",
						tocVisible: () => active === "toc",
						showThumbnails: () => { active = "thumbnails"; },
						hideThumbnails: () => { active = null; },
						showToc: () => { active = "toc"; },
						hideToc: () => { active = null; },
					});
				},
				outlineSidebarView() { return state.view.outlineSidebar?.active() ?? null; },
				menuChecks() { return Menu.last.items.map((item) => ({ title: menuTitle(item), checked: !!item.checked })); },
				setLinkedMarksShown(shown) { state.view.toolbarState.linkedMarksShown = shown; state.view.toolbar.update(false); },
				menuHidden() { return Menu.last.hidden; },
				clickMenuItem(title) {
					const menu = Menu.last;
					const item = menu.items.find((candidate) => menuTitle(candidate) === title);
					if (!item) throw new Error("Menu item not found: " + title);
					item.click();
					menu.hide();
				},
				setGreenLabel(label) {
					state.view.plugin.settings.highlightLabelGreen = label;
					state.view.refreshHighlightSlotLabels();
				},
				setNoteTint(enabled) {
					state.view.plugin.settings.tintOpenNoteAnchor = enabled;
					state.view.refreshNoteAnchorTint();
				},
				setNoteFlash(mode) { state.view.plugin.settings.noteHighlightFlash = mode; },
				navigateHighlight(id) {
					state.view.frameReady = true;
					state.view.pendingSubpath = "#hl=" + id;
					HtmlPlusPlusView.prototype.navigateToPendingSubpath.call(state.view);
				},
				navigateNote(id) {
					state.view.frameReady = true;
					state.view.pendingSubpath = "#note=" + id;
					HtmlPlusPlusView.prototype.navigateToPendingSubpath.call(state.view);
				},
				setNoteTheme(dark) {
					document.body.classList.toggle("theme-dark", dark);
					document.body.style.setProperty("--background-secondary", dark ? "#333" : "#eee");
					document.body.style.setProperty("--text-normal", dark ? "#eee" : "#222");
					document.body.style.setProperty("--background-modifier-border", dark ? "#777" : "#888");
					document.body.style.setProperty("--interactive-normal", dark ? "#444" : "#ddd");
					state.view.containerEl = document.body;
					state.view.updateNoteStyles();
				},
				async startCapacityPrompt(maxBytes = 2500) {
					const history = state.view.annotationHistory;
					const file = { ...state.view.file };
					history.maxBytes = maxBytes;
					const prepare = (before, after) => history.prepareNewWrite(file, before, after, [{
						start: new TextEncoder().encode(before).length,
						expected: new Uint8Array(),
						replacement: new TextEncoder().encode(after.slice(before.length)),
					}]);
					let before = "seed";
					for (let index = 0; index < 9; index++) {
						const after = before + "x";
						const prepared = await prepare(before, after);
						prepared?.commit();
						before = after;
					}
					state.capacityOutcome = undefined;
					state.capacityPending = prepare(before, before + "x").then((prepared) => {
						state.capacityOutcome = prepared ? prepared.commit() : null;
					});
				},
				capacityResult() { return state.capacityOutcome; },
				sandbox(source) {
					const html = createSandboxedDocumentHtml(source, "test.html", window.DOMParser, () => null);
					if (html === null) throw new Error("The test snapshot cannot be sandboxed.");
					return html;
				},
				mount(frame, source) {
					state.source = source;
					const file = { path: "test.html", basename: "test", stat: { size: source.length } };
					const vault = {
						readBinary: async () => new TextEncoder().encode(state.source).buffer,
						cachedRead: async () => state.source,
						process: async (_file, callback) => {
							const updated = callback(state.source);
							if (state.pause) {
								state.pause = false;
								await new Promise(resolve => { state.resume = resolve; state.signalReady(); });
							}
							state.source = updated;
							state.writeCount++;
							return state.source;
						},
						getAbstractFileByPath: () => null,
					};
					const app = Object.assign(new MockApp(), {
						vault,
						loadLocalStorage: key => state.storage.get(key) ?? null,
						saveLocalStorage: (key, value) => {
							if (value === null) state.storage.delete(key);
							else state.storage.set(key, value);
						},
					});
					const view = new HtmlPlusPlusView({ app }, { settings: { linkTemplate: "{{link}}" } });
					state.view = view;
					view["copyAnnotationLink"] = async () => {
						state.copyCount++;
						return true;
					};
					app.workspace.getActiveViewOfType = () => view;
					view.frame = frame;
					view.contentEl = document.querySelector(".hpp-view") ?? document.body;
					view.containerEl = view.contentEl;
					view.file = file;
					view.sourceHtml = source;
					view.annotationToolbar = document.createElement("div");
					view.annotationToolbar.className = "hpp-selection-toolbar";
					view.contentEl.append(view.annotationToolbar);
					view.refreshBacklinks = () => {};
					view.navigateToPendingSubpath = () => {};
					view.searchableContentRequested = true;
					frame.addEventListener("load", () => view.onFrameLoad());
					view.onFrameLoad();
					view.installHostKeydown();
				},
				initializeHighlightControls() {
					state.view.contentEl = document.querySelector(".hpp-view") ?? document.body;
					state.view.containerEl = state.view.contentEl;
					state.view.toolbar = mountAnnotationToolbar(state.view.contentEl, state.view.toolbarState,
						state.view.annotationActions, state.view.plugin.settings,
						(menu, position) => state.view.showSnapshotMenu(menu, position));
					state.view.contentEl.prepend(state.view.toolbar.element);
					state.view["createHighlightControls"]();
				},
				selectedText() { return state.view.selectedRange?.toString() ?? ""; },
				async addHighlight() {
					const doc = state.view.frame.contentDocument;
					const p = doc.querySelectorAll("p")[1];
					const range = doc.createRange();
					range.setStart(p.firstChild, 0);
					const walker = doc.createTreeWalker(p.querySelector("b"), NodeFilter.SHOW_TEXT);
					range.setEnd(walker.nextNode(), 4);
					state.view.selectedRange = range;
					await state.view.addNativeSelectionHighlight("blue");
				},
				async highlightSelection() {
					const index = state.view.textIndex;
					const start = index.text.indexOf("same text");
					state.view.selectedRange = index.rangeFor(start, start + "same text".length);
					state.view.selectedQuote = createTextQuoteSelector(index.text, start, start + "same text".length);
					await state.view.highlightSelection("green");
				},
				async addNote() {
					const doc = state.view.frame.contentDocument;
					const anchor = Array.from(doc.querySelectorAll("p")).find((element) => {
						const rect = element.getBoundingClientRect();
						return rect.bottom > 0 && rect.top < doc.defaultView.innerHeight;
					});
					if (!anchor) throw new Error("The note fixture needs a visible paragraph.");
					await state.view.placeEditorNote(anchor);
				},
				async addNoteAt(selector) {
					const anchor = state.view.frame.contentDocument.querySelector(selector);
					if (!anchor) throw new Error("The note fixture anchor is missing.");
					await state.view.placeEditorNote(anchor);
				},
				async recolorHighlight(color) { await state.view.changeNativeHighlight("1", color); },
				async removeHighlight() { await state.view.removeNativeHighlight("1"); },
				async settledSource() {
					await state.view.flushNotesBeforeQuit();
					await state.view.pendingEditorWrite;
					return state.source;
				},
				async undo() { await state.view.undoLastAnnotationWrite(); },
				async redo() { await state.view.redoLastAnnotationWrite(); },
				async refresh() { await state.view.refreshModifiedSnapshot(state.view.file); },
				notices() { return Notice.messages; },
				writes() { return state.writeCount; },
				cleanupMode() { return state.view.toolbarState.cleanupMode; },
				setDesktopCleanup(enabled) {
					state.view.plugin.settings.cleanupDesktopPreview = enabled;
					state.view.refreshCleanupPreview();
				},
				async moveNote(x, y) {
					const doc = state.view.frame.contentDocument;
					const host = doc.querySelector("single-file-note");
					const panel = host.shadowRoot.querySelector(".note");
					panel.style.left = x + "px";
					panel.style.top = y + "px";
					host.dataset.noteOffsetX = String(x);
					host.dataset.noteOffsetY = String(y);
					return await state.view.persistNoteControllerState(doc);
				},
				async moveMultipleNotes() {
					const doc = state.view.frame.contentDocument;
					const hosts = Array.from(doc.querySelectorAll("single-file-note"));
					for (const [index, host] of hosts.entries()) {
						const panel = host.shadowRoot.querySelector(".note");
						const x = 120 + index * 40;
						const y = 160 + index * 40;
						panel.style.left = x + "px";
						panel.style.top = y + "px";
						host.dataset.noteOffsetX = String(x);
						host.dataset.noteOffsetY = String(y);
					}
					return await state.view.persistNoteControllerState(doc);
				},
				async deleteNote() {
					const doc = state.view.frame.contentDocument;
					doc.querySelector("single-file-note").remove();
					await state.view.persistNoteControllerState(doc);
				},
				setExternalSource(source) { state.source = source; },
				async saveNote(value) {
					const textarea = state.view.frame.contentDocument.querySelector("single-file-note").shadowRoot.querySelector("textarea");
					textarea.value = value;
					await state.view.updateNativeNote("1", value, textarea);
				}
			};
			globalThis.htmlEditorFlow = state;
		`,
		loader: "ts",
		resolveDir: path.dirname(viewPath),
		sourcefile: viewPath,
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

async function mountHighlightFixture(page: Page, source: string, useSandbox = false): Promise<void> {
	await page.setContent('<style>body { margin: 0; } .hpp-view { width: 600px; max-width: 100vw; height: 400px; --background-primary: #fff; --background-secondary: #eee; --text-normal: #222; --interactive-normal: #ddd; --background-modifier-border: #888; --interactive-accent: #694bb4; --size-2-1: 4px; --layer-popover: 20; } button:not(.clickable-icon) { background-color: var(--interactive-normal); } button:not(.clickable-icon):hover { background-color: #ccc; }</style><div class="hpp-view"><div class="hpp-document"><iframe class="hpp-frame" sandbox="allow-same-origin"></iframe></div></div>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.style.display = "none"; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.style.removeProperty("display"); });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
		Reflect.set(HTMLElement.prototype, "createEl", function (
			this: HTMLElement,
			tag: string,
			options: { text?: string; cls?: string; attr?: Record<string, string> } = {},
		) {
			const element = this.ownerDocument.createElement(tag);
			if (options.text) element.textContent = options.text;
			if (options.cls) element.className = options.cls;
			for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value);
			this.append(element);
			return element;
		});
		Reflect.set(HTMLElement.prototype, "createDiv", function (
			this: HTMLElement,
			options: { cls?: string; attr?: Record<string, string> } = {},
		) {
			const element = this.ownerDocument.createElement("div");
			if (options.cls) element.className = options.cls;
			for (const [name, value] of Object.entries(options.attr ?? {})) element.setAttribute(name, value);
			this.append(element);
			return element;
		});
		Reflect.set(HTMLElement.prototype, "createSpan", function (
			this: HTMLElement,
			options: { text?: string; cls?: string; attr?: Record<string, string> },
		) {
			return this.createEl("span", options);
		});
	});
	await page.addStyleTag({ path: path.resolve("styles.css") });
	await page.addScriptTag({ content: bundle });
	const iframe = page.locator("iframe");
	const displaySource = useSandbox
		? await page.evaluate((html) => window.htmlEditorFlow.sandbox(html), source)
		: source;
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, displaySource);
	await page.frameLocator("iframe").locator("body").waitFor();
	await iframe.evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(() => window.htmlEditorFlow.initializeHighlightControls());
}

async function simulateSnapshotTextDrag(page: Page, selector = "span"): Promise<void> {
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator(selector).first().evaluate((element) => {
		const doc = element.ownerDocument;
		const selection = doc.defaultView!.getSelection()!;
		const text = element.firstChild!;
		const range = doc.createRange();
		element.dispatchEvent(new (doc.defaultView!.PointerEvent)("pointerdown", {
			bubbles: true, button: 0, buttons: 1, clientX: 1, clientY: 1, pointerId: 1,
		}));
		element.dispatchEvent(new (doc.defaultView!.PointerEvent)("pointermove", {
			bubbles: true, button: 0, buttons: 1, clientX: 10, clientY: 1, pointerId: 1,
		}));
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new (doc.defaultView!.MouseEvent)("mouseup", { bubbles: true, cancelable: true, button: 0 }));
	});
}

const gestureSource = `<html style="overflow:hidden"><head><style>
	body { margin: 0; width: 1800px; height: 2400px; overflow: hidden; }
	#point { position: absolute; left: 500px; top: 600px; width: 40px; height: 40px; background: blue; }
	p { position: absolute; left: 320px; top: 480px; }
	textarea { position: absolute; left: 320px; top: 530px; }
</style></head><body><div id="point"></div><p>Ordinary selection remains available.</p><textarea></textarea></body></html>`;

test("snapshot gestures zoom at the pointer and scroll horizontally without writing", async ({ page }) => {
	await mountHighlightFixture(page, gestureSource, true);
	const frame = page.frameLocator("iframe");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(300, 450));
	const point = frame.locator("#point");
	const before = await point.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return { x: rect.x, y: rect.y, width: rect.width };
	});
	const box = await page.locator("iframe").boundingBox();
	await page.mouse.move(box!.x + before.x, box!.y + before.y);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, -100);
	await page.keyboard.up("Control");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(122);
	const after = await point.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return { x: rect.x, y: rect.y, width: rect.width };
	});
	expect(after.width / before.width).toBeCloseTo(1.22, 2);
	expect(Math.abs(after.x - before.x)).toBeLessThan(2);
	expect(Math.abs(after.y - before.y)).toBeLessThan(2);
	const scrollX = await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollX);
	await page.mouse.wheel(120, 0);
	await expect.poll(() => frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollX))
		.toBeGreaterThan(scrollX + 100);
	const shifted = await frame.locator("html").evaluate((root) => {
		const win = root.ownerDocument.defaultView!;
		const before = win.scrollX;
		root.dispatchEvent(new win.WheelEvent("wheel", { bubbles: true, cancelable: true, shiftKey: true, deltaY: 80 }));
		return win.scrollX - before;
	});
	expect(shifted).toBe(80);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(gestureSource);
});

test("zoom magnifies a responsive snapshot instead of shrinking its reading width", async ({ page }) => {
	await mountHighlightFixture(page, `<html><head><style>
		body { margin: 0; } article { width: 100%; height: 1800px; background: #eee; }
	</style></head><body><article>Responsive article</article></body></html>`, true);
	const article = page.frameLocator("iframe").locator("article");
	const before = await article.evaluate((element) => element.getBoundingClientRect().width);
	await page.evaluate(() => window.htmlEditorFlow.setZoom(150));
	const after = await article.evaluate((element) => element.getBoundingClientRect().width);
	expect(after / before).toBeCloseTo(1.5, 1);
	const width = await article.evaluate((element) => ({
		content: element.ownerDocument.documentElement.scrollWidth,
		viewport: element.ownerDocument.documentElement.clientWidth,
	}));
	expect(width.content).toBeGreaterThan(width.viewport);
	await page.locator(".hpp-view").evaluate((element) => { (element as HTMLElement).style.width = "480px"; });
	await expect.poll(() => article.evaluate((element) => element.getBoundingClientRect().width)).toBe(720);
	await page.evaluate(() => window.htmlEditorFlow.setZoom(100));
	await expect.poll(() => article.evaluate((element) => element.getBoundingClientRect().width)).toBe(480);
});

test("middle-button and Space-drag pan while ordinary selection and note typing remain available", async ({ page, context }) => {
	await mountHighlightFixture(page, gestureSource, true);
	const frame = page.frameLocator("iframe");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(300, 450));
	const box = await page.locator("iframe").boundingBox();
	await page.mouse.click(box!.x + 280, box!.y + 230);
	for (const mode of ["middle", "space"] as const) {
		if (mode === "space") {
			await toggleHighlightMode(page);
			await page.mouse.click(box!.x + 280, box!.y + 230);
		}
		const before = await frame.locator("html").evaluate((root) => {
			const win = root.ownerDocument.defaultView!;
			return { x: win.scrollX, y: win.scrollY };
		});
		await page.mouse.move(box!.x + 280, box!.y + 230);
		if (mode === "space") await page.keyboard.down("Space");
		await page.mouse.down({ button: mode === "middle" ? "middle" : "left" });
		await expect(frame.locator("body")).toHaveCSS("cursor", "grabbing");
		await page.mouse.move(box!.x + 200, box!.y + 170, { steps: 4 });
		await page.mouse.up({ button: mode === "middle" ? "middle" : "left" });
		if (mode === "space") await page.keyboard.up("Space");
		const after = await frame.locator("html").evaluate((root) => {
			const win = root.ownerDocument.defaultView!;
			return { x: win.scrollX, y: win.scrollY };
		});
		expect(after.x - before.x).toBe(80);
		expect(after.y - before.y).toBe(60);
		await expect(frame.locator("html")).not.toHaveClass(/hpp-panning/);
	}
	await page.locator('.hpp-top-toolbar [data-action="pointer"]').click();
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(300, 450));
	const text = await frame.locator("p").boundingBox();
	// Send native input directly: Playwright's drag interception injects scripts into the scriptless frame.
	const session = await context.newCDPSession(page);
	const y = text!.y + text!.height / 2;
	await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: text!.x + 1, y });
	await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x: text!.x + 1, y, button: "left", buttons: 1, clickCount: 1 });
	await session.send("Input.dispatchMouseEvent", {
		type: "mouseMoved", x: text!.x + text!.width - 1, y, button: "left", buttons: 1,
	});
	await session.send("Input.dispatchMouseEvent", {
		type: "mouseReleased", x: text!.x + text!.width - 1, y, button: "left", buttons: 0, clickCount: 1,
	});
	await session.detach();
	await expect.poll(() => frame.locator("p").evaluate((element) => element.ownerDocument.defaultView!.getSelection()!.toString()))
		.toContain("Ordinary selection");
	await frame.locator("textarea").fill("note");
	await frame.locator("textarea").press("End");
	await frame.locator("textarea").press("Space");
	await expect(frame.locator("textarea")).toHaveValue("note ");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("touchscreen pinch zooms and two-finger movement pans the snapshot", async ({ page, context }) => {
	await mountHighlightFixture(page, gestureSource, true);
	const frame = page.frameLocator("iframe");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(300, 450));
	const box = await page.locator("iframe").boundingBox();
	const session = await context.newCDPSession(page);
	await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
	const points = (spread: number, dx = 0, dy = 0) => [
		{ x: box!.x + 250 - spread + dx, y: box!.y + 200 + dy, id: 1 },
		{ x: box!.x + 250 + spread + dx, y: box!.y + 200 + dy, id: 2 },
	];
	await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(50) });
	await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(75) });
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(150);
	const before = await frame.locator("html").evaluate((root) => {
		const win = root.ownerDocument.defaultView!;
		return { x: win.scrollX, y: win.scrollY };
	});
	await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(75, -40, -30) });
	const after = await frame.locator("html").evaluate((root) => {
		const win = root.ownerDocument.defaultView!;
		return { x: win.scrollX, y: win.scrollY };
	});
	expect(after.x - before.x).toBe(40);
	expect(after.y - before.y).toBe(30);
	await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await session.detach();
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("gesture zoom stays bounded and is installed once after snapshot reload", async ({ page }) => {
	await mountHighlightFixture(page, gestureSource, true);
	const frame = page.frameLocator("iframe");
	const wheel = async (deltaY: number) => frame.locator("html").evaluate((root, delta) => {
		const win = root.ownerDocument.defaultView!;
		root.dispatchEvent(new win.WheelEvent("wheel", {
			bubbles: true, cancelable: true, ctrlKey: true, deltaY: delta, clientX: 200, clientY: 150,
		}));
	}, deltaY);
	await wheel(-10000);
	expect(await page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(200);
	await expect(frame.locator("html")).toHaveCSS("zoom", "2");
	await wheel(10000);
	expect(await page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(50);
	await expect(frame.locator("html")).toHaveCSS("zoom", "0.5");
	await page.evaluate(() => window.htmlEditorFlow.setZoom(100));
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await wheel(-100);
	expect(await page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(122);
	await expect(frame.locator("html")).toHaveCSS("zoom", "1.22");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

async function settleToolbarLayout(page: Page): Promise<void> {
	await page.locator(".hpp-top-toolbar").evaluate((element) => new Promise<void>((resolve) => {
		const win = element.ownerDocument.defaultView!;
		win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve()));
	}));
}

async function startCleanup(page: Page, mode: "Remove element" | "Keep only this content"): Promise<void> {
	const bar = page.locator(".hpp-top-toolbar");
	await settleToolbarLayout(page);
	await expect.poll(() => bar.evaluate((element) =>
		(element.querySelector<HTMLElement>(".hpp-toolbar-scroll")!.scrollWidth - element.querySelector<HTMLElement>(".hpp-toolbar-scroll")!.clientWidth))).toBeLessThanOrEqual(1);
	const clean = page.locator('.hpp-top-toolbar [data-action="clean"]');
	if (await clean.isVisible()) await clean.click();
	else await page.locator(".hpp-top-toolbar .hpp-top-overflow").click();
	const title = mode === "Remove element" ? "Remove elements" : "Keep only…";
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain(title);
	await page.evaluate((menuTitle) => window.htmlEditorFlow.clickMenuItem(menuTitle), title);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.cleanupMode()))
		.toBe(mode === "Remove element" ? "remove" : "keep");
}

async function clickMoreAction(page: Page, title: string): Promise<void> {
	const toolbar = page.locator(".hpp-top-toolbar");
	await toolbar.getByRole("button", { name: "More", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain(title);
	await page.evaluate((menuTitle) => window.htmlEditorFlow.clickMenuItem(menuTitle), title);
}

async function toggleHighlightMode(page: Page, color: "pink" | "yellow" | "blue" | "green" = "yellow"): Promise<void> {
	const preset = page.locator('.hpp-highlight-slot[data-highlight-color="' + color + '"]');
	if (await preset.isVisible()) await preset.click();
	else {
		const label = await preset.getAttribute("aria-label");
		if (!label) throw new Error("Missing preset label for " + color + " highlight.");
		await clickMoreAction(page, label);
	}
}

async function startNotePlacement(page: Page): Promise<void> {
	const note = page.locator('.hpp-top-toolbar [data-action="note"]');
	if (await note.isVisible()) await note.click();
	else await clickMoreAction(page, "Add note");
}

async function clickCleanupTarget(page: Page, selector: string, position?: { x: number; y: number }): Promise<void> {
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator(selector)
		.evaluate((element) => element.scrollIntoView({ block: "nearest", inline: "nearest" }));
	const point = await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element, target) => {
		const frame = element as HTMLIFrameElement;
		const selected = frame.contentDocument!.querySelector(target.selector);
		if (!selected) throw new Error(`Cleanup target not found: ${target.selector}`);
		const bounds = selected.getBoundingClientRect();
		const frameBounds = frame.getBoundingClientRect();
		const scale = frameBounds.width / frame.contentWindow!.innerWidth;
		return {
			x: frameBounds.left + (bounds.left + (target.position?.x ?? bounds.width / 2)) * scale,
			y: frameBounds.top + (bounds.top + (target.position?.y ?? bounds.height / 2)) * scale,
		};
	}, { selector, position });
	// Locator clicks do not account for CSS zoom on the iframe itself.
	await page.mouse.click(point.x, point.y);
}

for (const dark of [false, true]) {
	test(`linked highlight corner stays aligned and visible at reader zoom (${dark ? "dark" : "light"})`, async ({ page }) => {
		const source = `<style>body { margin: 32px; background: ${dark ? "#222" : "#fff"}; color: ${dark ? "#fff" : "#111"}; }
			.single-file-highlight { background: ${dark ? "#70252b" : "#ffbbb6"}; font: 20px/2 sans-serif; }</style>
			<p><span class="single-file-highlight" data-singlefile-highlight-id="1">linked text</span></p>`;
		await mountHighlightFixture(page, source);
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		const highlight = frame.locator(".single-file-highlight");
		await page.evaluate((dark) => {
			document.body.classList.toggle("theme-dark", dark);
			window.htmlEditorFlow.setBacklink();
			window.htmlEditorFlow.showLinkedMark();
		}, dark);
		const mark = frame.locator(".commons-linked-mark");
		for (const zoom of [100, 200, 75]) {
			await page.evaluate((zoom) => window.htmlEditorFlow.setZoom(zoom), zoom);
			await expect.poll(async () => {
				const [text, corner] = await Promise.all([highlight.boundingBox(), mark.boundingBox()]);
				return text && corner ? Math.max(
					Math.abs(text.x + text.width - corner.x - corner.width),
					Math.abs(text.y - corner.y),
				) : Infinity;
			}, { message: `linked mark stays at the highlight corner at ${zoom}%` }).toBeLessThan(2);
			const box = (await mark.boundingBox())!;
			expect(box.width, `bracket scales at ${zoom}%`).toBeCloseTo(9 * zoom / 100, 0);
			const width = Math.floor(box.width) - 2;
			expect(width).toBeGreaterThanOrEqual(4);
			const image = await page.screenshot({ clip: { x: Math.ceil(box.x) + 1, y: Math.ceil(box.y), width, height: 2 } });
			const inkPixels = await page.evaluate(async ({ data, dark }) => {
				const image = new Image();
				image.src = `data:image/png;base64,${data}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(image, 0, 0);
				const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
				let count = 0;
				for (let i = 0; i < pixels.length; i += 4) {
					const rgb = pixels.subarray(i, i + 3);
					if (dark ? rgb.every((value) => value > 185) : rgb.every((value) => value < 105)) count++;
				}
				return count;
			}, { data: image.toString("base64"), dark });
			expect(inkPixels, `painted contrast at ${zoom}%`).toBeGreaterThanOrEqual(width);
		}
	});
}

for (const width of [900, 320]) {
	for (const dark of [false, true]) {
		test(`touch annotation actions fit ${width}px in ${dark ? "dark" : "light"} theme`, async ({ page }, testInfo) => {
			await page.setViewportSize({ width, height: 600 });
			const client = await page.context().newCDPSession(page);
			try {
				await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
				await mountHighlightFixture(page, '<html><body style="margin:32px;font:18px Arial"><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Saved highlight</span></p></body></html>');
				await page.locator(".hpp-view").evaluate((view, { width, dark }) => {
					view.style.width = `${width}px`;
					view.ownerDocument.body.classList.toggle("theme-dark", dark);
					view.style.setProperty("--background-primary", dark ? "#222" : "#fff");
					view.style.setProperty("--text-normal", dark ? "#eee" : "#222");
					view.style.setProperty("--interactive-normal", dark ? "#444" : "#ddd");
				}, { width, dark });
				expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);
				const toolSizes = await page.locator(".hpp-top-toolbar button:visible").evaluateAll((buttons) =>
					buttons.map((button) => {
						const rect = button.getBoundingClientRect();
						return { label: button.getAttribute("aria-label"), width: rect.width, height: rect.height };
					}));
				for (const size of toolSizes) {
					expect(size.width, size.label ?? "tool width").toBeGreaterThanOrEqual(44);
					expect(size.height, size.label ?? "tool height").toBeGreaterThanOrEqual(44);
				}
				await page.frameLocator("iframe:not(.hpp-frame-pending)").locator(".single-file-highlight").click();
				const toolbar = page.locator(".hpp-saved-highlight-actions:visible");
				await expect(toolbar).toBeVisible();
				const bounds = await toolbar.boundingBox();
				if (!bounds) throw new Error("The touch annotation toolbar has no bounds.");
				expect(bounds.x).toBeGreaterThanOrEqual(0);
				expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
				const controls = await toolbar.locator("button").evaluateAll((buttons) =>
					buttons.map((button) => {
						const rect = button.getBoundingClientRect();
						return { width: rect.width, height: rect.height, right: rect.right };
					}));
				for (const control of controls) {
					expect(control.height).toBeGreaterThanOrEqual(44);
					expect(control.width).toBeGreaterThanOrEqual(44);
					expect(control.right).toBeLessThanOrEqual(width);
				}
				await toolbar.screenshot({ path: testInfo.outputPath(`touch-toolbar-${width}-${dark ? "dark" : "light"}.png`) });
			} finally { await client.detach(); }
		});
	}
}

test("toolbar keeps primary controls visible and exposes displaced actions in More", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Toolbar test</p></body></html>");
	await page.evaluate(() => window.htmlEditorFlow.initializeOutlineSidebar());
	const bar = page.locator(".hpp-top-toolbar");
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "280px"; });
	await settleToolbarLayout(page);
	await expect(bar.locator('[data-ink-primary="true"]')).toBeVisible();
	await expect(bar.locator('[data-action="pointer"]')).toHaveAttribute("aria-pressed", "true");
	await toggleHighlightMode(page);
	for (const width of [280, 348, 480, 560, 700, 900]) {
		await page.locator(".hpp-view").evaluate((leaf, width) => { leaf.style.width = width + "px"; }, width);
		await settleToolbarLayout(page);
		await expect.poll(() => bar.evaluate((element) =>
			element.querySelector<HTMLElement>(".hpp-toolbar-scroll")!.scrollWidth - element.querySelector<HTMLElement>(".hpp-toolbar-scroll")!.clientWidth)).toBe(0);
		const layout = await bar.evaluate((element) => {
			const visible = (selector: string): boolean => !!element.querySelector<HTMLElement>(selector)?.getClientRects().length;
			const presets = Array.from(element.querySelectorAll<HTMLButtonElement>("[data-ink-preset]"));
			const isVisible = (button: HTMLButtonElement): boolean => !!button.getClientRects().length;
			const secondaryVisible = ["[data-action=clean]", ".hpp-top-zoom", ".hpp-sidebar-toolbar-group", ".hpp-linked-marks-toggle", "[data-action=copyMenu]", "[data-action=note]", "[data-action=area]"]
				.some((selector) => visible(selector));
			return {
				height: element.getBoundingClientRect().height,
				width: element.getBoundingClientRect().width,
				select: visible('[data-action="pointer"]'),
				history: visible(".hpp-top-history"),
				zoom: visible(".hpp-top-zoom"),
				sidebar: visible(".hpp-sidebar-toolbar-group"),
				linkedMarks: visible(".hpp-linked-marks-toggle"),
				format: visible('[data-action="copyMenu"]'),
				note: visible('[data-action="note"]'),
				area: visible('[data-action="area"]'),
				hasArea: !!element.querySelector('[data-action="area"]'),
				clean: visible('[data-action="clean"]'),
				eraser: visible('[data-action="ink-eraser"]'),
				more: visible(".hpp-toolbar-overflow"),
				lasso: visible('[data-action="ink-lasso"]'),
				secondaryVisible,
				visiblePresets: presets.filter(isVisible).map((button) => button.dataset.inkPreset),
				hiddenPresetLabels: presets.filter((button) => !isVisible(button)).map((button) => button.getAttribute("aria-label") ?? ""),
				activePresetVisible: presets.some((button) => button.dataset.inkActive === "true" && isVisible(button)),
				visible: Array.from(element.querySelectorAll<HTMLButtonElement>("button"))
					.filter(isVisible)
					.map((button) => button.dataset.action ?? button.dataset.highlightColor ??
						(button.classList.contains("hpp-top-overflow") ? "more" : "")),
			};
		});
		expect(layout).toMatchObject({ height: 38, width });
		expect(layout.more).toBe(true);
		expect(layout.lasso).toBe(false);
		expect(layout.visiblePresets.length).toBeGreaterThan(0);
		expect(layout.activePresetVisible).toBe(true);
		expect(layout.select).toBe(true);
		if (layout.secondaryVisible) expect(layout.history).toBe(true);
		if (!layout.eraser) expect(layout.history).toBe(false);
		await bar.getByRole("button", { name: "More", exact: true }).click();
		const titles = await page.evaluate(() => window.htmlEditorFlow.menuTitles());
		expect(titles.filter((title) => title === "Lasso ink to select or link")).toHaveLength(1);
		for (const title of layout.hiddenPresetLabels) expect(titles).toContain(title);
		if (!layout.clean) expect(titles).toEqual(expect.arrayContaining(["Remove elements", "Keep only…"]));
		if (!layout.history) expect(titles).toEqual(expect.arrayContaining(["Undo", "Redo"]));
		if (!layout.zoom) expect(titles).toEqual(expect.arrayContaining(["Zoom out", "Fit width", "Zoom in"]));
		if (!layout.sidebar) expect(titles).toEqual(expect.arrayContaining(["Toggle snapshot sidebar", "Snapshot sidebar options"]));
		if (!layout.linkedMarks) expect(titles).toContain("Show linked highlight marks");
		if (!layout.format) expect(titles).toContain("Link format");
		if (!layout.note) expect(titles).toContain("Add note");
		if (layout.hasArea && !layout.area) expect(titles).toContain("Select rectangular area");
		if (!layout.eraser) expect(titles).toContain("Eraser pen: erase whole strokes");
	}
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "280px"; });
	await settleToolbarLayout(page);
	await clickMoreAction(page, "Toggle snapshot sidebar");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.outlineSidebarView())).toBe("thumbnails");
	await clickMoreAction(page, "Snapshot sidebar options");
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toEqual(["Thumbnails", "Table of contents"]);
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Table of contents"));
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.outlineSidebarView())).toBe("toc");
	await clickMoreAction(page, "Zoom in");
	await expect(page.frameLocator("iframe").locator("html")).toHaveCSS("zoom", "1.1");
	await page.evaluate(() => {
		window.htmlEditorFlow.setAnnotationsVisible(false);
		window.htmlEditorFlow.setLinkedMarksShown(true);
	});
	await bar.getByRole("button", { name: "More", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.menuTitles()))
		.toEqual(expect.arrayContaining(["Show annotations", "Hide linked highlight marks"]));
	const checks = await page.evaluate(() => window.htmlEditorFlow.menuChecks());
	expect(checks.find((item) => item.title === "Show annotations")?.checked).toBe(false);
	expect(checks.find((item) => item.title === "Hide linked highlight marks")?.checked).toBe(false);
	const bluePen = bar.locator('[data-ink-preset="5"]');
	if (await bluePen.isVisible()) await bluePen.click();
	else await clickMoreAction(page, (await bluePen.getAttribute("aria-label"))!);
	await expect(bluePen).toHaveAttribute("aria-pressed", "true");
	const eraser = bar.locator('[data-action="ink-eraser"]');
	if (await eraser.isVisible()) await eraser.click();
	else await clickMoreAction(page, "Eraser pen: erase whole strokes");
	await expect(eraser).toHaveAttribute("aria-pressed", "true");
	await clickMoreAction(page, "Lasso ink to select or link");
	await expect(bar.locator('[data-action="ink-lasso"]')).toHaveAttribute("aria-pressed", "true");
});
test("lasso stays out of the main toolbar and appears once in More", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Toolbar test</p></body></html>");
	const toolbar = page.locator(".hpp-top-toolbar");
	const lasso = toolbar.getByRole("button", { name: "Lasso ink to select or link", exact: true });
	await expect(lasso).toBeHidden();
	await toolbar.getByRole("button", { name: "More", exact: true }).click();
	const titles = await page.evaluate(() => window.htmlEditorFlow.menuTitles());
	expect(titles.filter((title) => title === "Lasso ink to select or link")).toHaveLength(1);
});

test("link format button omits automation icons while retaining its status", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Toolbar test</p></body></html>");
	const format = page.locator('.hpp-top-toolbar [data-action="copyMenu"]');
	for (const enabled of [false, true]) {
		await page.evaluate((value) => window.htmlEditorFlow.setLinkAutomation(value), enabled);
		await expect(format.locator('[data-icon="link"]')).toHaveCount(1);
		await expect(format.locator(".hpp-toolbar-auto-icon")).toHaveCount(0);
		await expect(format).toHaveAttribute("title", enabled
			? /copy highlight link, switch to the last Markdown note, paste the highlight link there/
			: /No automatic actions after a new highlight/);
	}
	if (await format.isVisible()) await format.click();
	else await clickMoreAction(page, "Link format");
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toEqual(expect.arrayContaining([
		"Copy highlight link", "Switch to last Markdown note", "Paste highlight link there",
	]));
});

test("toolbar groups annotation and viewing controls and fits width from More", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Toolbar test</p></body></html>");
	await page.setViewportSize({ width: 1600, height: 800 });
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "1400px"; });
	const bar = page.locator(".hpp-top-toolbar");
	await expect(bar.getByRole("group", { name: "Snapshot zoom controls" }).locator("button")).toHaveCount(3);
	await expect(bar.locator('[data-action="fit"]')).toHaveCount(1);
	await expect(bar.getByRole("group", { name: "Snapshot history" })).toBeVisible();
	await expect(bar.getByRole("group", { name: "Tools" })).toBeVisible();
	await expect(bar.locator('[data-action="clean"]')).toBeVisible();
	await expect(bar.locator('[data-action="copyMenu"]')).toBeVisible();
	await bar.getByRole("button", { name: "Zoom in" }).click();
	await expect(page.frameLocator("iframe").locator("html")).toHaveCSS("zoom", "1.1");
	await bar.getByRole("button", { name: "Zoom out" }).click();
	await expect(page.frameLocator("iframe").locator("html")).toHaveCSS("zoom", "1");
	await page.evaluate(() => window.htmlEditorFlow.setZoom(150));
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "280px"; });
	await bar.getByRole("button", { name: "More", exact: true }).click();
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Fit width"));
	await expect(page.frameLocator("iframe").locator("html")).toHaveCSS("zoom", "1");
});

for (const theme of ["light", "dark"] as const) {
	test(`toolbar tool group remains outlined in ${theme} theme`, async ({ page }, testInfo) => {
		await mountHighlightFixture(page, "<html><head></head><body><p>Toolbar test</p></body></html>");
		await page.locator(".hpp-view").evaluate((leaf, theme) => {
			leaf.style.width = "760px";
			leaf.style.setProperty("--background-primary", theme === "light" ? "#fff" : "#222");
			leaf.style.setProperty("--text-normal", theme === "light" ? "#222" : "#eee");
			leaf.style.setProperty("--background-modifier-border", theme === "light" ? "#e2e2e2" : "#454545");
			leaf.style.setProperty("--radius-m", "6px");
		}, theme);
		const bar = page.locator(".hpp-top-toolbar");
		const group = bar.locator(".hpp-tool-group");
		const style = await group.evaluate((element) => getComputedStyle(element));
		expect(style.boxShadow).toContain("inset");
		expect(style.borderRadius).not.toBe("0px");
		const barBounds = await bar.boundingBox();
		const groupBounds = await group.boundingBox();
		const screenshot = await bar.screenshot({ path: testInfo.outputPath(`toolbar-${theme}.png`) });
		const borderPixels = await page.evaluate(async ({ png, x, y }) => {
			const image = new Image();
			image.src = `data:image/png;base64,${png}`;
			await image.decode();
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			return Array.from({ length: 5 }, (_, offset) =>
				Array.from(context.getImageData(x, y + offset - 2, 1, 1).data));
		}, {
			png: screenshot.toString("base64"),
			x: Math.floor(groupBounds!.x - barBounds!.x + groupBounds!.width / 2),
			y: Math.round(groupBounds!.y - barBounds!.y),
		});
		expect(borderPixels).toContainEqual(theme === "light" ? [226, 226, 226, 255] : [69, 69, 69, 255]);
	});
}

test("wide Remove stays armed for repeated cuts and each cut is undoable and redoable", async ({ page }) => {
	const source = '<html><head><style>article{display:block}</style></head><body><header id="banner">Ad</header><main><article id="story"><p>Reading</p></article><aside id="nav">Links</aside></main></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "760px"; });
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const remove = page.locator('.hpp-top-toolbar [data-action="clean"]');

	await startCleanup(page, "Remove element");
	expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBe("remove");
	for (const selector of ["#banner", "#nav"]) {
		const target = frame.locator(selector);
		await target.dispatchEvent("pointermove", {
			bubbles: true, clientX: 10, clientY: 10, pointerId: 1,
		});
		await expect(target).toHaveClass(/hpp-cleanup-target-active/);
		await expect(target).toHaveCount(1);
		await clickCleanupTarget(page, selector);
		await expect(target).toHaveCount(0);
		await expect(remove).toHaveAttribute("aria-pressed", "true");
	}
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator("#nav")).toHaveCount(1);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator("#banner")).toHaveCount(1);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	await expect(frame.locator("#banner")).toHaveCount(0);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	await expect(frame.locator("#nav")).toHaveCount(0);
});

for (const width of [348, 760]) test(`cleanup targets a whole sidebar through its tiny children at ${width}px`, async ({ page }, testInfo) => {
	const sidebar = '<aside id="sidebar"><div class="card"><span id="small">Ad</span></div><div>More advertising</div></aside>';
	const source = `<html><head><style>body{margin:0;display:flex;gap:40px}main{width:900px}aside{width:300px;height:400px}.card{height:180px}span{font-size:12px}</style></head><body><main><p>Keep this article</p></main>${sidebar}</body></html>`;
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((leaf, size) => { leaf.style.width = size + "px"; }, width);
	await startCleanup(page, "Remove element");
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("#small").dispatchEvent("pointermove", {
		bubbles: true, clientX: 941, clientY: 2, pointerId: 1,
	});
	await expect(frame.locator("#sidebar"), "whole sidebar should be the initial removal target")
		.toHaveClass(/hpp-cleanup-target-active/);
	await page.screenshot({ path: testInfo.outputPath(`cleanup-outline-${width}.png`) });
	await page.locator(".hpp-view").evaluate((element) => {
		element.style.setProperty("--background-primary", "#222");
		element.style.setProperty("--text-normal", "#eee");
		element.style.setProperty("--interactive-normal", "#333");
	});
	await page.screenshot({ path: testInfo.outputPath(`cleanup-outline-${width}-dark.png`) });
	await clickCleanupTarget(page, "#small");
	await expect(frame.locator("#sidebar")).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source.replace(sidebar, ""));
	await expect(frame.locator("main p")).toHaveText("Keep this article");
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

for (const width of [348, 760]) {
	for (const target of ["paragraph", "caption"]) test(`cleanup keeps the clicked ${target} at ${width}px`, async ({ page }) => {
		const paragraph = '<p id="paragraph">Keep this paragraph, not the entire article.</p>';
		const caption = '<p id="caption">Keep just this image caption.</p>';
		const source = `<html><head><style>body{margin:0}article{width:630px}p{font-size:12px}figure{margin:0}img{width:630px;height:400px}</style></head><body><main><article><h1>Article heading</h1>${paragraph}<aside><figure><img alt="Article illustration" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"><figcaption>${caption}</figcaption></figure></aside></article><footer>Other content</footer></main></body></html>`;
		await mountHighlightFixture(page, source);
		await page.locator(".hpp-view").evaluate((leaf, size) => { leaf.style.width = size + "px"; }, width);
		await startCleanup(page, "Keep only this content");
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		await frame.locator(`#${target}`).dispatchEvent("pointermove", {
			bubbles: true, clientX: 10, clientY: 10, pointerId: 1,
		});
		await expect(frame.locator(`#${target}`), "the clicked content should not expand to main or aside")
			.toHaveClass(/hpp-cleanup-target-active/);
		await clickCleanupTarget(page, `#${target}`);
		await page.getByRole("button", { name: "Keep this content" }).click();
		await expect(frame.locator(`#${target}`)).toHaveCount(1);
		await expect(frame.locator("h1, img, footer")).toHaveCount(0);
		await expect(frame.locator(`#${target === "paragraph" ? "caption" : "paragraph"}`)).toHaveCount(0);
		const saved = await page.evaluate(() => window.htmlEditorFlow.source);
		expect(saved).toContain(target === "paragraph" ? paragraph : caption);
		expect(saved).not.toContain("Article heading");
		expect(saved).not.toContain('alt="Article illustration"');
		await page.evaluate(() => window.htmlEditorFlow.undo());
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	});

	test(`cleanup removes small controls at ${width}px without cutting the image`, async ({ page }) => {
		const google = '<button id="google"><span id="google-label">Add publisher on Google</span></button>';
		const share = '<button id="share" aria-label="Share"><span id="share-icon">&nearr;</span></button>';
		const source = `<html><head><style>body{margin:0}article{width:630px}#controls{display:flex;gap:8px}button{height:34px}span{font-size:12px}figure{margin:0}img{width:630px;height:400px}</style></head><body><main><article><p>Article author</p><div id="wrapper"><div id="controls">${google}${share}</div><figure><img alt="Retain this image" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"><figcaption>Retain this caption</figcaption></figure></div><p>Retain the article text</p></article></main></body></html>`;
		await mountHighlightFixture(page, source);
		await page.locator(".hpp-view").evaluate((leaf, size) => { leaf.style.width = size + "px"; }, width);
		await startCleanup(page, "Remove element");
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		for (const [label, button] of [["google-label", "google"], ["share-icon", "share"]]) {
			await frame.locator(`#${label}`).dispatchEvent("pointermove", {
				bubbles: true, clientX: 10, clientY: 10, pointerId: 1,
			});
			await expect(frame.locator(`#${button}`), "small controls should not expand into the image wrapper")
				.toHaveClass(/hpp-cleanup-target-active/);
			await clickCleanupTarget(page, `#${label}`);
			await expect(frame.locator(`#${button}`)).toHaveCount(0);
		}
		await expect(frame.locator("img")).toHaveCount(1);
		await expect(frame.locator("figcaption")).toHaveText("Retain this caption");
		await expect(frame.locator("article > p").last()).toHaveText("Retain the article text");
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source.replace(google, "").replace(share, ""));
		await page.evaluate(() => window.htmlEditorFlow.undo());
		await page.evaluate(() => window.htmlEditorFlow.undo());
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	});
}

test("cleanup expands tiny generic targets but keyboard refinement can keep a smaller cut", async ({ page }) => {
	const cut = '<div id="card"><span id="small">Ad</span></div>';
	const source = `<html><head><style>body{margin:0;display:flex;gap:40px}main{width:900px}#panel,#card{width:300px;height:300px}</style></head><body><main>Keep this article</main><div id="panel">${cut}</div></body></html>`;
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await startCleanup(page, "Remove element");
	await frame.locator("#small").dispatchEvent("pointermove", {
		bubbles: true, clientX: 941, clientY: 2, pointerId: 1,
	});
	await expect(frame.locator("#panel")).toHaveClass(/hpp-cleanup-target-active/);
	await page.locator("iframe:not(.hpp-frame-pending)").focus();
	await page.keyboard.press("ArrowDown");
	await expect(frame.locator("#card")).toHaveClass(/hpp-cleanup-target-active/);
	await page.keyboard.press("Enter");
	await expect(frame.locator("#card")).toHaveCount(0);
	await expect(frame.locator("#panel")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source.replace(cut, ""));
});

test("removing a grid item keeps its slot and Ctrl+click removes multiple targets together", async ({ page }) => {
	const source = `<html><head></head><body>
		<main class="row"><div id="left-slot"></div><article>Article column stays wide</article><aside id="ad-one">First ad</aside></main>
		<main class="row"><div></div><article>Second article stays aligned</article><aside id="ad-two">Second ad</aside></main>
		<style>.row{display:grid;grid-template-columns:120px 400px 120px;gap:12px;margin-bottom:20px;align-items:start}#left-slot{width:100%;min-height:120px}article{min-height:120px}</style>
	</body></html>`;
	await mountHighlightFixture(page, source);
	const frame = page.locator("iframe:not(.hpp-frame-pending)");
	const frameContent = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const clean = page.locator('.hpp-top-toolbar [data-action="clean"]');
	await startCleanup(page, "Remove element");
	await expect(clean)
		.toHaveAttribute("title", /^Ctrl\+click to stage targets/);
	const articleLeft = () => frameContent.locator("article").first()
		.evaluate((element) => element.getBoundingClientRect().left);
	const initialLeft = await articleLeft();
	await clickCleanupTarget(page, "#left-slot");
	await expect.poll(articleLeft).toBe(initialLeft);
	await expect(frameContent.locator("#left-slot")).toHaveAttribute("data-hpp-cleanup-layout-slot");
	await expect(frameContent.locator("#left-slot")).toBeEmpty();

	await frameContent.locator("#ad-one").dispatchEvent("click", {
		bubbles: true, cancelable: true, ctrlKey: true,
	});
	await frameContent.locator("#ad-two").dispatchEvent("click", {
		bubbles: true, cancelable: true, ctrlKey: true,
	});
	await expect(frameContent.locator("#ad-one")).toHaveClass(/hpp-cleanup-target-selected/);
	await expect(frameContent.locator("#ad-two")).toHaveClass(/hpp-cleanup-target-selected/);
	await frame.evaluate((element) => (element as HTMLIFrameElement).focus());
	await page.keyboard.press("Enter");
	await expect(frameContent.locator("#ad-one, #ad-two")).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).not.toContain('id="ad-one"');
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).not.toContain('id="ad-two"');
	await expect(frameContent.locator("article")).toHaveCount(2);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(
		source
			.replace("<head></head>", '<head><style data-hpp-cleanup-layout-slots>[data-hpp-cleanup-layout-slot]{visibility:hidden!important;pointer-events:none!important}</style></head>')
			.replace('<div id="left-slot"></div>', '<div id="left-slot" data-hpp-cleanup-layout-slot=""></div>'),
	);
	await expect(frameContent.locator("#ad-one, #ad-two")).toHaveCount(2);
});

test("cleanup spans aligned side columns across rows without selecting the article or an unrelated rail", async ({ page }, testInfo) => {
	const source = `<html><head><style>
		body{margin:0}.row{display:grid;grid-template-columns:240px 800px 240px;gap:20px;margin-bottom:12px}
		.row>div{min-height:180px}.rail{background:#eee}.copy{font:18px serif}
		.wide{grid-template-columns:300px 740px 240px}
	</style></head><body><main><div class="public-content">
		<section><div class="row"><div class="rail" id="left-one">Left ad one</div><div class="copy">Article one</div><div class="rail" id="right-one">Right ad one</div></div></section>
	</div><div class="private-content">
		<section><div class="row"><div class="rail centered" id="left-two">Left ad two</div><div class="copy">Article two</div><div class="rail centered" id="right-two">Right ad two</div></div></section>
		<section><div class="row wide"><div class="rail" id="different">Different width; keep me</div><div class="copy">Article three</div><div class="rail">Other rail</div></div></section>
		<section><div class="row"><div class="rail" id="after-break">Do not jump past the different row</div><div class="copy">Article four</div><div class="rail">Last rail</div></div></section>
	</div></main></body></html>`;
	await mountHighlightFixture(page, source);
	await startCleanup(page, "Remove element");
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const originalColumns = await frame.locator(".copy").evaluateAll((elements) =>
		elements.map((element) => ({ left: element.getBoundingClientRect().left, width: element.getBoundingClientRect().width })),
	);
	await frame.locator("#left-one").dispatchEvent("pointermove", { bubbles: true });
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(2);
	await expect(frame.locator("#left-one, #left-two")).toHaveClass([/hpp-cleanup-target-active/, /hpp-cleanup-target-active/]);
	const region = frame.locator("[data-hpp-cleanup-region]");
	await expect(region).toBeVisible();
	const height = await region.evaluate((element) => element.getBoundingClientRect().height);
	expect(height).toBe(372);
	await frame.locator("#left-one").dispatchEvent("pointermove", { bubbles: true, ctrlKey: true });
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(1);
	await expect(region).toBeHidden();
	await frame.locator("#left-one").dispatchEvent("pointermove", { bubbles: true });
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(2);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => (element as HTMLIFrameElement).focus());
	await page.keyboard.press("ArrowDown");
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(1);
	await expect(region).toBeHidden();
	for (const [width, dark] of [[760, false], [348, true]] as const) {
		await page.locator(".hpp-view").evaluate((element, width) => { element.style.width = `${width}px`; }, width);
		await page.evaluate((dark) => window.htmlEditorFlow.setNoteTheme(dark), dark);
		await frame.locator("#left-one").dispatchEvent("pointermove", { bubbles: true });
		await expect(region).toBeVisible();
		await page.screenshot({ path: testInfo.outputPath(`cross-row-${width}-${dark ? "dark" : "light"}.png`) });
	}
	await clickCleanupTarget(page, "#left-one");
	await expect(frame.locator("#left-one")).toBeEmpty();
	await expect(frame.locator("#left-two")).toBeEmpty();
	await expect(frame.locator("#right-one")).toHaveText("Right ad one");
	await expect(frame.locator("#right-two")).toHaveText("Right ad two");
	await expect(frame.locator("#different")).toHaveText("Different width; keep me");
	await expect(frame.locator("#after-break")).toHaveText("Do not jump past the different row");
	const updatedColumns = await frame.locator(".copy").evaluateAll((elements) =>
		elements.map((element) => ({ left: element.getBoundingClientRect().left, width: element.getBoundingClientRect().width })),
	);
	for (const [index, column] of updatedColumns.entries()) {
		expect(Math.abs(column.left - originalColumns[index].left)).toBeLessThan(0.1);
		expect(Math.abs(column.width - originalColumns[index].width)).toBeLessThan(0.1);
	}
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await expect(frame.locator("#left-one")).toHaveText("Left ad one");
	await expect(frame.locator("#left-two")).toHaveText("Left ad two");
});

test("both wide cleanup buttons toggle off and restore the preview width", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><main>Reading</main></body></html>");
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "760px"; });
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	const viewportWidth = () => iframe.evaluate((element) => (element as HTMLIFrameElement).contentWindow!.innerWidth);

	const button = page.locator('.hpp-top-toolbar [data-action="clean"]');
	for (const [label, mode] of [["Remove element", "remove"], ["Keep only this content", "keep"]] as const) {
		await startCleanup(page, label);
		expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBe(mode);
		await expect.poll(viewportWidth).toBe(1440);
		await expect(button).toHaveAttribute("aria-pressed", "true");

		await button.click();
		expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBeNull();
		await expect.poll(viewportWidth).toBe(760);
		await expect(button).toHaveAttribute("aria-pressed", "false");
	}
});

test("narrow Clean previews Keep, Escape cancels, and confirmation keeps only the selected branch", async ({ page }) => {
	const source = '<html><head><style>article{display:block}</style></head><body><header id="banner">Ad</header><main><aside id="nav">Links</aside><article id="story"><p>Reading</p></article></main></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "348px"; });
	const bar = page.locator(".hpp-top-toolbar");
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const viewportWidth = () => page.locator("iframe:not(.hpp-frame-pending)")
		.evaluate((element) => (element as HTMLIFrameElement).contentWindow!.innerWidth);

	await startCleanup(page, "Keep only this content");
	expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBe("keep");
	const article = frame.locator("#story");
	await article.dispatchEvent("pointermove", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 });
	await expect(article).toHaveClass(/hpp-cleanup-target-active/);
	await clickCleanupTarget(page, "#story");
	await expect(page.getByText("Keep only this content", { exact: true })).toBeVisible();
	await expect(page.getByText("<header> #banner", { exact: true })).toBeVisible();
	await expect(page.getByText("<aside> #nav", { exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Keep this content" })).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);

	const articleAgain = frame.locator("#story");
	await articleAgain.dispatchEvent("pointermove", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 });
	await clickCleanupTarget(page, "#story");
	await page.getByRole("button", { name: "Keep this content" }).click();
	await expect(frame.locator("body > main > article#story p")).toHaveText("Reading");
	await expect(frame.locator("#banner, #nav")).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBeNull();
	await expect.poll(viewportWidth).toBe(348);
});

test("Keep targets an article's center column across rows and keeps its position", async ({ page }) => {
	const source = `<html><head><style>
		body{margin:0}.row{display:grid;grid-template-columns:240px 800px 240px;gap:20px}
		.row>div{min-height:160px}.copy{font:18px serif}
	</style></head><body><header id="banner">Site banner</header><div class="content">
		<div class="row"><div class="rail" id="left-one">Left ad</div><div class="copy" id="center-one"><p id="lead">Article lead</p></div><div class="rail" id="right-one">Right ad</div></div>
		<div class="row"><div class="rail" id="left-two">Left ad two</div><div class="copy" id="center-two"><p>Article body</p></div><div class="rail" id="right-two">Right ad two</div></div>
	</div><footer id="footer">Site footer</footer></body></html>`;
	await mountHighlightFixture(page, source);
	await startCleanup(page, "Keep only this content");
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const centerLeft = () => frame.locator("#center-two").evaluate((element) => element.getBoundingClientRect().left);
	const initialLeft = await centerLeft();

	await frame.locator("#lead").dispatchEvent("pointermove", { bubbles: true });
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(2);
	await expect(frame.locator("#center-one, #center-two"))
		.toHaveClass([/hpp-cleanup-target-active/, /hpp-cleanup-target-active/]);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => (element as HTMLIFrameElement).focus());
	await page.keyboard.press("ArrowDown");
	await expect(frame.locator(".hpp-cleanup-target-active")).toHaveCount(1);
	await expect(frame.locator("#lead")).toHaveClass(/hpp-cleanup-target-active/);

	await clickCleanupTarget(page, "#lead");
	await page.getByRole("button", { name: "Keep this content" }).click();
	await expect(frame.locator("#lead")).toHaveText("Article lead");
	await expect(frame.locator("#center-two")).toHaveText("Article body");
	await expect(frame.locator("#banner, #footer, #right-one, #right-two")).toHaveCount(0);
	await expect(frame.locator("#left-one")).toBeEmpty();
	await expect(frame.locator("#left-one")).toHaveAttribute("data-hpp-cleanup-layout-slot");
	await expect.poll(async () => Math.abs(await centerLeft() - initialLeft)).toBeLessThan(0.5);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

test("cleanup refuses a stale source after preview without overwriting the external edit", async ({ page }) => {
	const source = '<html><head><style>article{display:block}</style></head><body><header>Ad</header><main><article id="story"><p>Reading</p></article><aside>Links</aside></main></body></html>';
	const external = source.replace("Links", "External update");
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "348px"; });
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const bar = page.locator(".hpp-top-toolbar");

	await startCleanup(page, "Keep only this content");
	const article = frame.locator("#story");
	await article.dispatchEvent("pointermove", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 });
	await clickCleanupTarget(page, "#story");
	await page.evaluate((updated) => window.htmlEditorFlow.setExternalSource(updated), external);
	await page.getByRole("button", { name: "Keep this content" }).click();

	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(external);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices()))
		.toContain("HTML++ could not save annotation changes: Error: The snapshot changed or is not lossless UTF-8. Reload it before editing.");
});

test("cleanup previews annotated cuts but blocks confirmation", async ({ page }) => {
	const source = '<html><head><style>article{display:block}</style></head><body><header id="banner"><span class="single-file-highlight" data-singlefile-highlight-id="7">Ad</span></header><main><article id="story"><p>Reading</p></article></main></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "760px"; });
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");

	await startCleanup(page, "Remove element");
	const header = frame.locator("#banner");
	await header.dispatchEvent("pointermove", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 });
	await clickCleanupTarget(page, "#banner");
	await expect(page.getByText("Affected saved annotations")).toBeVisible();
	await expect(page.getByText("Highlight 7", { exact: true })).toBeVisible();
	await expect(page.locator(".modal-button-container").getByRole("button", { name: "Remove element" }))
		.toHaveCount(0);
	await page.getByRole("button", { name: "Close" }).click();

	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("cleanup shares byte-exact undo and redo with highlight and note writes", async ({ page }) => {
	const source = '<html><head><style>article{display:block}</style></head><body><header id="banner">Ad</header><main><p>Read first</p><p><b>same text</b></p></main></body></html>';
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	const afterHighlight = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(afterHighlight).toContain('data-singlefile-highlight-id="1"');
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const afterNote = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(afterNote).toContain("<single-file-note");
	const afterCut = afterNote.replace('<header id="banner">Ad</header>', "");
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "760px"; });
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");

	await startCleanup(page, "Remove element");
	const header = frame.locator("#banner");
	await header.dispatchEvent("pointermove", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 });
	await clickCleanupTarget(page, "#banner");
	await expect(header).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(afterCut);

	for (const expected of [afterNote, afterHighlight, source]) {
		await page.evaluate(() => window.htmlEditorFlow.undo());
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(expected);
	}
	for (const expected of [afterHighlight, afterNote, afterCut]) {
		await page.evaluate(() => window.htmlEditorFlow.redo());
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(expected);
	}
});

test("recognized SingleFile infobar editing uses the same undo history", async ({ page }) => {
	const source = '<!--\n Page saved with SingleFile \n url: https://example.com/ \n saved date: Mon Dec 01 2026\n info: Original message\n--><html><head></head><body><single-file-infobar></single-file-infobar><p>Unchanged</p></body></html>';
	await mountHighlightFixture(page, source);
	const bar = page.locator(".hpp-top-toolbar");

	await bar.getByRole("button", { name: "More", exact: true }).click();
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Edit infobar");
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Edit infobar"));
	const input = page.getByRole("textbox", { name: "Infobar message" });
	await expect(input).toHaveValue("Original message");
	await input.fill("Updated --> message");
	await page.getByRole("button", { name: "Save message" }).click();

	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toContain("info: Updated -- > message");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

test("desktop cleanup reveals responsive ad wrappers and restores the pane after a cut", async ({ page }) => {
	const ad = '<aside id="ad" class="desktop" data-ad-label="Advertisement"><div>Empty ad slot</div></aside>';
	const source = `<html><head><style>.desktop{display:none;height:200px;width:280px;margin-left:1000px}.desktop::before{content:attr(data-ad-label);display:block;height:24px}@media(min-width:1200px){.desktop{display:block}}</style></head><body><main>Reading</main>${ad}</body></html>`;
	await mountHighlightFixture(page, source);
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const viewportWidth = () => iframe.evaluate((element) => (element as HTMLIFrameElement).contentWindow!.innerWidth);
	await expect(frame.locator("#ad")).toBeHidden();
	await startCleanup(page, "Remove element");

	await expect.poll(viewportWidth).toBe(1440);
	const cleanup = page.locator('.hpp-top-toolbar [data-action="clean"]');
	if (await cleanup.isVisible()) await expect(cleanup).toHaveAttribute("aria-pressed", "true");
	else {
		await page.locator(".hpp-top-toolbar .hpp-top-overflow").click();
		expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Stop cleaning up");
	}
	await expect(frame.locator("[data-hpp-cleanup-target-label]")).toHaveCount(0);
	await expect(frame.locator("#ad")).toBeVisible();
	expect(await frame.locator("#ad").evaluate((element) =>
		element.ownerDocument.defaultView!.getComputedStyle(element, "::before").content))
		.toBe('"Advertisement"');
	await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "348px"; });
	await expect.poll(() => iframe.evaluate((element) => Math.round(element.getBoundingClientRect().width))).toBe(348);
	await expect.poll(viewportWidth).toBe(1440);
	await frame.locator("#ad").dispatchEvent("pointermove", {
		bubbles: true, clientX: 1010, clientY: 10, pointerId: 1,
	});
	const outline = await iframe.evaluate((element) => {
		const frameElement = element as HTMLIFrameElement;
		const win = frameElement.contentWindow!;
		const target = frameElement.contentDocument!.querySelector("#ad")!;
		const style = win.getComputedStyle(target);
		return {
			width: parseFloat(style.outlineWidth) * frameElement.getBoundingClientRect().width / win.innerWidth,
			background: style.backgroundColor,
		};
	});
	expect(outline.width).toBeCloseTo(2, 1);
	expect(outline.background).toBe("rgba(0, 0, 0, 0)");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);

	await clickCleanupTarget(page, "#ad", { x: 10, y: 10 });
	await expect(frame.locator("#ad")).toHaveCount(0);
	await expect.poll(viewportWidth).toBe(1440);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source.replace(ad, ""));
	if (await cleanup.isVisible()) await cleanup.click();
	else await clickMoreAction(page, "Stop cleaning up");
	expect(await page.evaluate(() => window.htmlEditorFlow.cleanupMode())).toBeNull();
	await expect.poll(viewportWidth).toBe(348);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await expect(frame.locator("#ad")).toBeHidden();
});

test("desktop cleanup can be disabled and changed in an already armed view without saving", async ({ page }) => {
	const source = '<html><head><style>aside{display:none;height:200px}@media(min-width:1200px){aside{display:block}}</style></head><body><main>Reading</main><aside>Desktop ad</aside></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const viewportWidth = () => page.locator("iframe:not(.hpp-frame-pending)")
		.evaluate((element) => (element as HTMLIFrameElement).contentWindow!.innerWidth);
	await page.evaluate(() => window.htmlEditorFlow.setDesktopCleanup(false));
	await startCleanup(page, "Keep only this content");
	await expect.poll(viewportWidth).toBe(600);
	await expect(frame.locator("aside")).toBeHidden();
	await page.evaluate(() => window.htmlEditorFlow.setDesktopCleanup(true));
	await expect.poll(viewportWidth).toBe(1440);
	await expect(frame.locator("aside")).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.setDesktopCleanup(false));
	await expect.poll(viewportWidth).toBe(600);
	await expect(frame.locator("aside")).toBeHidden();
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("ten alternating sticky highlights stay in the reading flow without copying", async ({ page }) => {
	const passages = Array.from({ length: 10 }, (_, index) => `<p><span id="passage-${index}">Passage ${index + 1}</span></p>`).join("");
	await mountHighlightFixture(page, `<html><head></head><body>${passages}</body></html>`);
	await toggleHighlightMode(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	for (let index = 0; index < 10; index++) {
		const color = index % 2 ? "pink" : "green";
		await page.locator(`.hpp-highlight-slot[data-highlight-color="${color}"]`).click();
		await simulateSnapshotTextDrag(page, `#passage-${index}`);
		await expect(frame.locator(`#passage-${index} .single-file-highlight-${color}`)).toHaveText(`Passage ${index + 1}`);
		await expect(page.locator(".hpp-highlight-picker, .hpp-saved-highlight-actions").filter({ visible: true })).toHaveCount(0);
		await expect(page.locator(".hpp-pens")).toHaveAttribute("data-pressed", "true");
	}
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	expect(await page.evaluate(() => ({ writes: window.htmlEditorFlow.writes(), copies: window.htmlEditorFlow.copies() })))
		.toEqual({ writes: 10, copies: 0 });
});

test("painted HTML highlights cover descenders with unusual font metrics", async ({ page, context }) => {
	const source = `<html><head><style>
		@font-face { font-family: FixtureSerif; src: local('Georgia'), local('Times New Roman'), local('Liberation Serif'), local('DejaVu Serif'); ascent-override: 100%; descent-override: 0%; line-gap-override: 0%; }
		body { background: white; }
		p { margin: 35px; font: 32px/1.5 FixtureSerif; }
	</style></head><body><p><span id="passage">appear within the</span></p></body></html>`;
	await mountHighlightFixture(page, source, true);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("body").evaluate(async (body) => { await body.ownerDocument.fonts.ready; });
	await toggleHighlightMode(page, "blue");
	const passage = frame.locator("#passage");
	const box = await passage.boundingBox();
	if (!box) throw new Error("The passage is not visible.");
	const session = await context.newCDPSession(page);
	const y = box.y + box.height / 2;
	try {
		await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 1, y });
		await session.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + 1, y, button: "left", buttons: 1, clickCount: 1 });
		await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + box.width - 1, y, button: "left", buttons: 1 });
		await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + box.width - 1, y, button: "left", buttons: 0, clickCount: 1 });
	} finally {
		await session.detach();
	}
	const mark = frame.locator("#passage .single-file-highlight-blue");
	await expect(mark).toBeVisible();
	const bounds = await mark.boundingBox();
	if (!bounds) throw new Error("The saved highlight is not visible.");
	const paint = await paintedBlueHighlightBounds(page, bounds);
	expect(paint.textBottom, "the rendered sample has visible dark text").toBeGreaterThan(0);
	expect(paint.highlightBottom, "the blue highlight covers the painted descenders").toBeGreaterThanOrEqual(paint.textBottom + 1);
});

test("wrapped highlighted lines cover descenders and respect annotation visibility", async ({ page }) => {
	const source = `<html><head><style>
		@font-face { font-family: FixtureSerif; src: local('Georgia'), local('Times New Roman'), local('Liberation Serif'), local('DejaVu Serif'); ascent-override: 100%; descent-override: 0%; line-gap-override: 0%; }
		body { background: white; }
		p { margin: 35px; width: 150px; font: 32px/1.5 FixtureSerif; }
	</style></head><body><p><span id="passage">peggy peggy peggy</span></p></body></html>`;
	await mountHighlightFixture(page, source, true);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("body").evaluate(async (body) => { await body.ownerDocument.fonts.ready; });
	await toggleHighlightMode(page, "blue");
	await simulateSnapshotTextDrag(page, "#passage");
	const mark = frame.locator("#passage .single-file-highlight-blue");
	await expect(mark).toBeVisible();
	await mark.evaluate((element) => element.ownerDocument.defaultView!.getSelection()!.removeAllRanges());
	const iframe = await page.locator("iframe:not(.hpp-frame-pending)").boundingBox();
	if (!iframe) throw new Error("The snapshot is not visible.");
	const fragments = await mark.evaluate((element) => Array.from(element.getClientRects(), (rect) => ({
		x: rect.x, y: rect.y, width: rect.width, height: rect.height,
	})));
	expect(fragments.length).toBeGreaterThan(1);
	for (let index = 0; index < fragments.length; index++) {
		const rect = fragments[index];
		const next = fragments[index + 1];
		const bounds = {
			x: iframe.x + rect.x, y: iframe.y + rect.y, width: rect.width,
			height: next ? Math.min(rect.height, next.y - rect.y - 16) : rect.height,
		};
		const paint = await paintedBlueHighlightBounds(page, bounds);
		expect(paint.textBottom, `line ${index + 1} has painted text`).toBeGreaterThan(0);
		expect(paint.highlightBottom, `line ${index + 1} covers its descenders`).toBeGreaterThanOrEqual(paint.textBottom);
	}
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(false));
	await expect(frame.locator("html")).toHaveClass(/hpp-annotations-hidden/);
	await expect(mark).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	const first = fragments[0];
	const hidden = await paintedBlueHighlightBounds(page, {
		x: iframe.x + first.x, y: iframe.y + first.y, width: first.width, height: Math.min(first.height, fragments[1].y - first.y - 16),
	});
	expect(hidden.highlightBottom, "hidden annotations leave no blue background").toBe(-1);
});

test("selecting text opens the color picker and saves the chosen highlight", async ({ page }, testInfo) => {
	const source = '<html><head></head><body><noscript>This site requires JavaScript to run.</noscript><div>' +
		'<img class="hide-when-no-script" aria-label="image unavailable">' +
		'<img src="data:image/png;base64,AAAA"><p><span>Select me to color it</span></p></div></body></html>';
	await mountHighlightFixture(page, source, true);
	await simulateSnapshotTextDrag(page);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.selectedText()))
		.toBe("Select me to color it");
	await expect(page.locator(".hpp-highlight-picker")).toBeVisible();
	await page.locator(".hpp-view").screenshot({ path: testInfo.outputPath("one-off-picker.png") });
	await page.locator('.hpp-highlight-picker [data-highlight-color="blue"]').click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
		.toContain("single-file-highlight-blue");
	await expect(page.locator(".hpp-highlight-picker")).toBeHidden();
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator(".single-file-highlight-blue").click();
	const savedActions = page.locator(".hpp-saved-highlight-actions");
	await expect(savedActions).toBeVisible();
	expect((await savedActions.boundingBox())!.y).toBeGreaterThanOrEqual((await page.locator("iframe").boundingBox())!.y);
	await page.locator(".hpp-view").screenshot({ path: testInfo.outputPath("selected-mark.png") });
});

test("highlight mapping accounts for declarative shadow-root templates removed from the display DOM", async ({ page }) => {
	const source = readFileSync(path.resolve("tests/fixtures/declarative-shadow-root-highlight.html"), "utf8");
	await mountHighlightFixture(page, source, true);
	await simulateSnapshotTextDrag(page);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.selectedText()))
		.toBe("L’usage de ce domaine");
	await page.locator('.hpp-highlight-picker [data-highlight-color="blue"]').click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
		.toContain("single-file-highlight-blue");
});

test("clicks and canceled drags in highlight mode do not write", async ({ page }) => {
	const source = readFileSync(path.resolve("tests/fixtures/declarative-shadow-root-highlight.html"), "utf8");
	await mountHighlightFixture(page, source, true);
	await toggleHighlightMode(page);
	await page.frameLocator("iframe").locator("#target").evaluate((element) => {
		const doc = element.ownerDocument;
		const pointer = (type: string, clientX: number, buttons: number, pointerId: number) =>
			new PointerEvent(type, { bubbles: true, button: 0, buttons, clientX, clientY: 1, pointerId });
		element.dispatchEvent(pointer("pointerdown", 1, 1, 1));
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
		element.dispatchEvent(pointer("pointerdown", 1, 1, 2));
		doc.dispatchEvent(pointer("pointermove", 12, 1, 2));
		doc.dispatchEvent(pointer("pointercancel", 12, 0, 2));
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

test("toolbar highlight mode applies the active color after a completed selection", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p><span>Drag to highlight</span></p></body></html>");
	const highlightButton = page.locator('.hpp-highlight-slot[data-highlight-color="blue"]');
	const nextColor = highlightButton;
	await nextColor.click();
	await expect(nextColor).toHaveAttribute("aria-pressed", "true");
	await simulateSnapshotTextDrag(page);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
		.toContain("single-file-highlight-blue");
	await expect(page.locator(".hpp-pens")).toHaveAttribute("data-pressed", "true");
});

test("number keys arm a color slot and H toggles highlight mode", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p><span>Drag to highlight</span></p></body></html>");
	const highlighter = page.locator(".hpp-pens");
	const snapshot = page.frameLocator("iframe").locator("body");
	await snapshot.evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true, cancelable: true }));
	});
	await expect(page.locator('.hpp-highlight-slot[data-highlight-color="green"]')).toHaveAttribute("aria-pressed", "true");
	await snapshot.evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
	});
	await expect(highlighter).toHaveAttribute("data-pressed", "false");
	await snapshot.evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
	});
	await expect(highlighter).toHaveAttribute("data-pressed", "true");
	await snapshot.evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
	});
	await expect(highlighter).toHaveAttribute("data-pressed", "false");
});

test("saving a highlight with the fresh-install default does not change the clipboard", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>First paragraph</p><p>same <b>text</b></p></body></html>");
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	expect(await page.evaluate(() => window.htmlEditorFlow.copies())).toBe(0);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
		.toContain("single-file-highlight-blue");
});

test("recoloring a selected saved mark does not change the active next color", async ({ page }) => {
	const source = '<html><head></head><body><p><span>Fresh text</span></p><p><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="1">Saved </span><b><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="1">mark</span></b></p></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator('.hpp-highlight-slot[data-highlight-color="green"]').click();
	const frame = page.frameLocator("iframe");
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await expect(frame.locator(".hpp-selected-highlight")).toHaveCount(2);
	await page.locator('.hpp-saved-highlight-actions .hpp-annotation-color[data-highlight-color="blue"]').click();
	await expect(frame.locator(".single-file-highlight-blue")).toHaveCount(2);
	await expect(page.locator('.hpp-highlight-slot[data-highlight-color="green"]')).toHaveAttribute("aria-pressed", "true");
	await simulateSnapshotTextDrag(page);
	await expect(frame.locator(".single-file-highlight-green")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	expect(await page.evaluate(() => window.htmlEditorFlow.copies())).toBe(0);
});

test("selecting words inside a saved highlight opens its actions instead of the new-highlight picker", async ({ page }) => {
	const source = '<html><head></head><body><p>Before <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">saved highlighted words</span> after</p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').evaluate((mark) => {
		const doc = mark.ownerDocument;
		const text = mark.firstChild!;
		const range = doc.createRange();
		mark.dispatchEvent(new (doc.defaultView!.PointerEvent)("pointerdown", {
			bubbles: true, button: 0, buttons: 1, clientX: 1, clientY: 1, pointerId: 1,
		}));
		mark.dispatchEvent(new (doc.defaultView!.PointerEvent)("pointermove", {
			bubbles: true, button: 0, buttons: 1, clientX: 10, clientY: 1, pointerId: 1,
		}));
		range.setStart(text, 6);
		range.setEnd(text, 17);
		const selection = doc.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new (doc.defaultView!.MouseEvent)("mouseup", { bubbles: true, cancelable: true, button: 0 }));
	});
	const blue = page.locator('.hpp-saved-highlight-actions .hpp-annotation-color[data-highlight-color="blue"]');
	await expect(blue).toBeVisible();
	await expect(page.locator(".hpp-highlight-picker")).toBeHidden();
	const yellow = page.locator('.hpp-saved-highlight-actions .hpp-annotation-color[data-highlight-color="yellow"]');
	await expect(yellow).toHaveAttribute("aria-label", "Yellow category");
	await expect(yellow).toHaveAttribute("aria-pressed", "true");
	await blue.click();
	await expect(frame.locator(".single-file-highlight-blue")).toHaveCount(1);
	await expect(frame.locator(".single-file-highlight")).toHaveCount(1);
});

test("annotation visibility and reader zoom are view-only", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Marked text</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe");
	const before = await frame.locator(".single-file-highlight").evaluate((mark) => getComputedStyle(mark).backgroundColor);
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(false));
	await expect(frame.locator("html")).toHaveClass(/hpp-annotations-hidden/);
	await expect.poll(() => frame.locator(".single-file-highlight").evaluate((mark) => getComputedStyle(mark).backgroundColor))
		.toBe("rgba(0, 0, 0, 0)");
	await page.evaluate(() => window.htmlEditorFlow.setZoom(130));
	await expect(frame.locator("html")).toHaveCSS("zoom", "1.3");
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(true));
	await expect(frame.locator("html")).not.toHaveClass(/hpp-annotations-hidden/);
	await expect(frame.locator(".single-file-highlight")).toHaveCSS("background-color", before);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(130);
});

test("hidden annotations hide note contents, not just the host", async ({ page }) => {
	const source = "<html><head></head><body><p>First paragraph</p><p>Second paragraph</p></body></html>";
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(false));
	await expect(frame.locator("single-file-note textarea")).toBeHidden();
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(true));
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(saved);
});

test("saved-mark popup stays selected and fits in the leaf", async ({ page }, testInfo) => {
	const source = '<html><head></head><body><p>Before <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">first fragment</span> and <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">second fragment</span>.</p></body></html>';
	for (const width of [348, 760]) {
		await page.setViewportSize({ width, height: 440 });
		for (const dark of [false, true]) {
			await mountHighlightFixture(page, source);
			await page.evaluate((enabled) => window.htmlEditorFlow.setNoteTheme(enabled), dark);
			await page.evaluate(() => window.htmlEditorFlow.setZoom(130));
			const mark = page.frameLocator("iframe").locator('[data-singlefile-highlight-id="7"]').first();
			await mark.click();
			const popup = page.locator(".hpp-selection-toolbar:not(.hpp-highlight-picker)");
			await expect(popup).toBeVisible();
			await expect(page.frameLocator("iframe").locator(".hpp-selected-highlight")).toHaveCount(2);
			const region = await page.frameLocator("iframe").locator("html").evaluate((root) => {
				const box = root.querySelector<HTMLElement>("[data-hpp-selected-region]");
				const fragments = Array.from(root.querySelectorAll<HTMLElement>(".hpp-selected-highlight"))
					.flatMap((fragment) => Array.from(fragment.getClientRects()));
				const rect = box?.getBoundingClientRect();
				const style = box ? getComputedStyle(box) : null;
				return {
					inBody: !!box?.closest("body"),
					encloses: !!rect && fragments.every((fragment) => fragment.left >= rect.left - 0.5 &&
						fragment.right <= rect.right + 0.5 && fragment.top >= rect.top - 0.5 && fragment.bottom <= rect.bottom + 0.5),
					tight: !!rect && rect.width - (Math.max(...fragments.map((f) => f.right)) - Math.min(...fragments.map((f) => f.left))) < 20,
					borderAlpha: Number(/(?:,|\/)\s*([\d.]+)\)\s*$/.exec(style?.borderTopColor ?? "")?.[1] ?? 1),
					fragmentOutline: getComputedStyle(fragments.length ? root.querySelector(".hpp-selected-highlight")! : root).outlineStyle,
				};
			});
			expect(region.inBody).toBe(true);
			expect(region.encloses).toBe(true);
			expect(region.tight).toBe(true);
			expect(region.borderAlpha).toBeLessThan(0.6);
			expect(region.fragmentOutline).toBe("none");
			const boxes = await popup.locator(".hpp-annotation-color").evaluateAll((buttons) =>
				buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })));
			expect(boxes).toHaveLength(4);
			for (const box of boxes) {
				expect(box.width).toBeGreaterThanOrEqual(24);
				expect(box.height).toBeGreaterThanOrEqual(24);
			}
			const leaf = await page.locator(".hpp-view").boundingBox();
			const bounds = await popup.boundingBox();
			const overlap = await popup.getByRole("button").evaluateAll((buttons) => {
				const boxes = buttons.map((button) => button.getBoundingClientRect());
				return boxes.some((box, index) => boxes.slice(index + 1).some((other) =>
					Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1 &&
					Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1));
			});
			expect(overlap, "Popup actions and swatches must not overlap").toBe(false);
			const frameBox = await page.locator("iframe").boundingBox();
			const fragmentRects = await page.frameLocator("iframe").locator(".hpp-selected-highlight").evaluateAll((fragments) =>
				fragments.flatMap((fragment) => Array.from(fragment.getClientRects()).map((r) => ({ top: r.top, bottom: r.bottom }))));
			for (const fragment of fragmentRects) {
				const overlaps = frameBox!.y + fragment.bottom > bounds!.y && frameBox!.y + fragment.top < bounds!.y + bounds!.height;
				expect(overlaps).toBe(false);
			}
			expect(bounds!.x).toBeGreaterThanOrEqual(leaf!.x);
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(leaf!.x + leaf!.width);
			await expect(popup.getByRole("button", { name: "Delete highlight" })).toBeVisible();
			await page.screenshot({ path: testInfo.outputPath(`saved-mark-${width}-${dark ? "dark" : "light"}.png`) });
		}
	}
});

for (const editable of [false, true]) {
test(`Escape dismisses highlight actions from the snapshot and toolbar${editable ? " inside editable page content" : ""}`, async ({ page }) => {
	const source = `<html><head></head><body><article contenteditable="${editable}"><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Selected text</span></article></body></html>`;
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	const popup = page.locator(".hpp-saved-highlight-actions");
	await mark.click();
	await expect(popup).toBeVisible();
	await mark.press("Escape");
	await expect(popup).toBeHidden();
	await expect(frame.locator(".hpp-selected-highlight, [data-hpp-selected-region]")).toHaveCount(0);
	await mark.click();
	await page.getByRole("button", { name: "Copy link as", exact: true }).focus();
	await page.keyboard.press("Escape");
	await expect(popup).toBeHidden();
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});
}

for (const { highlighted, editable } of [
	{ highlighted: false, editable: false },
	{ highlighted: false, editable: true },
	{ highlighted: true, editable: false },
]) {
test(`Escape keeps the ${highlighted ? "saved highlight actions" : "selection picker"} closed with selected text${editable ? " in editable content" : ""}`, async ({ page }) => {
	const selected = highlighted
		? '<span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Selected text</span>'
		: '<span>Selected text</span>';
	const source = `<html><head></head><body><p contenteditable="${editable}">${selected}</p></body></html>`;
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const text = frame.locator("p span");
	await text.evaluate((element) => {
		const doc = element.ownerDocument;
		const target = element.parentElement!;
		target.tabIndex = -1;
		target.focus();
		const selection = doc.defaultView!.getSelection()!;
		const range = doc.createRange();
		range.setStart(element.firstChild!, 0);
		range.setEnd(element.firstChild!, element.textContent!.length);
		selection.removeAllRanges();
		selection.addRange(range);
		element.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
	});
	const popup = page.locator(highlighted ? ".hpp-saved-highlight-actions" : ".hpp-highlight-picker");
	await expect(popup).toBeVisible();
	await page.keyboard.press("Escape");
	await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
	await expect(popup).toBeHidden();
	await expect(frame.locator(".hpp-selected-highlight, [data-hpp-selected-region]")).toHaveCount(0);
	expect(await text.evaluate((element) => element.ownerDocument.defaultView!.getSelection()!.toString())).toBe("Selected text");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});
}

for (const name of ["Clean up the page", "More"] as const) {
test(`Escape in the snapshot closes the ${name} menu`, async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Snapshot</p></body></html>");
	if (name === "Clean up the page") {
		await page.locator(".hpp-view").evaluate((leaf) => { leaf.style.width = "900px"; });
	}
	await page.locator(".hpp-top-toolbar").getByRole("button", { name, exact: true }).click();
	expect(await page.evaluate(() => window.htmlEditorFlow.menuHidden())).toBe(false);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("body").evaluate((body) => {
		body.tabIndex = -1;
		body.focus();
	});
	await page.keyboard.press("Escape");
	expect(await page.evaluate(() => window.htmlEditorFlow.menuHidden())).toBe(true);
});
}

test("selection deletion confirms and removes only selected annotations as one undoable edit", async ({ page }) => {
	await mountHighlightFixture(page, '<html><head></head><body><p id="first"><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Yellow</span> <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">Pink</span></p><p id="second">Anchor for a blue note.</p><p id="third">Anchor for a green note.</p><p id="outside">Outside note.</p></body></html>');
	for (const selector of ["#outside", "#second", "#third"]) {
		await page.evaluate((value) => window.htmlEditorFlow.addNoteAt(value), selector);
	}
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('single-file-note[data-note-id="3"] textarea').press("Escape");
	await expect.poll(() => page.evaluate(() => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		return doc.querySelector<HTMLTemplateElement>('single-file-note[data-note-id="3"] template')
			?.content.querySelector(".note")?.classList.contains("note-collapsed");
	})).toBe(true);
	const source = await page.evaluate(() => window.htmlEditorFlow.source);
	const selectAndOpen = async (): Promise<void> => {
		await frame.locator("body").evaluate((body) => {
			const doc = body.ownerDocument;
			const range = doc.createRange();
			range.setStart(doc.querySelector('[data-singlefile-highlight-id="1"]')!.firstChild!, 0);
			const end = doc.querySelectorAll("p")[2].firstChild!;
			range.setEnd(end, end.textContent!.length);
			const selection = doc.defaultView!.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
			doc.body.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
		});
		await expect(page.locator(".hpp-highlight-picker")).toBeVisible();
		await frame.locator("body").evaluate((body) => {
			const doc = body.ownerDocument;
			const range = doc.defaultView!.getSelection()!.getRangeAt(0);
			const rect = range.getClientRects()[0];
			const target = doc.querySelector('[data-singlefile-highlight-id="1"]')!;
			target.dispatchEvent(new doc.defaultView!.MouseEvent("contextmenu", {
				bubbles: true, cancelable: true, button: 2, clientX: rect.left + 1, clientY: rect.top + 1,
			}));
		});
		await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Delete annotations");
		await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Delete annotations"));
		await expect(page.locator(".hpp-highlight-picker")).toBeHidden();
	};
	await selectAndOpen();
	await expect(page.getByText("Delete 2 highlight(s) and 2 note(s)?", { exact: false })).toBeVisible();
	await page.getByRole("button", { name: "Cancel", exact: true }).click();
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await selectAndOpen();
	await page.getByRole("button", { name: "Delete annotations", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).not.toContain('data-note-id="2"');
	await expect(page.locator(".hpp-highlight-picker")).toBeHidden();
	const result = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(result).not.toContain('data-note-id="3"');
	expect(result).toContain('data-note-id="1"');
	expect(result).toContain("Anchor for a blue note.");
	expect(result).toContain(">Yellow</span>");
	expect(result).not.toContain('data-singlefile-highlight-id="1"');
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

test("deleting annotations dismisses saved highlight actions", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Selected text</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	await mark.evaluate((element) => {
		const doc = element.ownerDocument;
		const range = doc.createRange();
		range.setStart(element.firstChild!, 0);
		range.setEnd(element.firstChild!, element.textContent!.length);
		const selection = doc.defaultView!.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		element.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
	});
	const popup = page.locator(".hpp-saved-highlight-actions");
	await expect(popup).toBeVisible();
	await mark.dispatchEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Delete annotations"));
	await expect(popup).toBeHidden();
	await page.getByRole("button", { name: "Delete annotations", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).not.toContain('data-singlefile-highlight-id="1"');
	await expect(popup).toBeHidden();
});

for (const mode of ["select", "highlight"] as const) {
	for (const key of ["Delete", "Backspace"] as const) {
		test(`${key} deletes selected annotations in ${mode} mode`, async ({ page }) => {
			await mountHighlightFixture(page, '<html><head></head><body><p id="first">Text <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Yellow</span> <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">Pink</span></p><p id="second">First note anchor.</p><p id="third">Second note anchor.</p><p id="outside">Outside note.</p></body></html>', true);
			for (const selector of ["#outside", "#second", "#third"]) {
				await page.evaluate((value) => window.htmlEditorFlow.addNoteAt(value), selector);
			}
			const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
			await frame.locator('single-file-note[data-note-id="3"] textarea').press("Escape");
			await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-collapsed");
			if (mode === "highlight") await toggleHighlightMode(page);
			await frame.locator("#first").click({ position: { x: 2, y: 8 } });
			await frame.locator("body").evaluate((body, mode) => {
				const doc = body.ownerDocument;
				const range = doc.createRange();
				range.setStart(doc.querySelector("#first")!.firstChild!, 0);
				const end = doc.querySelector("#third")!.firstChild!;
				range.setEnd(end, end.textContent!.length);
				const selection = doc.defaultView!.getSelection()!;
				selection.removeAllRanges();
				selection.addRange(range);
				if (mode === "select") body.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
			}, mode);
			if (mode === "select") await expect(page.locator(".hpp-highlight-picker")).toBeVisible();
			await page.keyboard.press(key);
			await expect(page.getByText("Delete 2 highlight(s) and 2 note(s)?", { exact: false }),
				"selected annotation deletion confirmation").toBeVisible();
			await expect(page.locator(".hpp-highlight-picker")).toBeHidden();
			// Deletion flushes pending note state before writing its undo entry.
			const source = await page.evaluate(() => window.htmlEditorFlow.settledSource());
			await page.getByRole("button", { name: "Delete annotations", exact: true }).click();
			await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).not.toContain('data-note-id="2"');
			const result = await page.evaluate(() => window.htmlEditorFlow.source);
			expect(result).not.toContain('data-note-id="3"');
			expect(result).not.toContain('data-singlefile-highlight-id="1"');
			expect(result).not.toContain('data-singlefile-highlight-id="2"');
			expect(result).toContain('data-note-id="1"');
			expect(result).toContain("First note anchor.");
			await page.evaluate(() => window.htmlEditorFlow.undo());
			expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
		});
	}
}

test("selection deletion leaves note text editing alone and reports an unannotated selection", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p id=\"plain\">Unannotated text.</p><p id=\"note\">Note anchor.</p></body></html>", true);
	await page.evaluate(() => window.htmlEditorFlow.addNoteAt("#note"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const textarea = frame.locator("single-file-note textarea");
	await textarea.fill("abc");
	await textarea.press("End");
	await textarea.press("Backspace");
	await expect(textarea).toHaveValue("ab");
	await expect(page.getByText("Delete selected annotations?", { exact: true })).toHaveCount(0);
	await textarea.press("Escape");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("ab");
	const before = await page.evaluate(() => window.htmlEditorFlow.source);
	await frame.locator("#plain").click();
	await frame.locator("#plain").evaluate((element) => {
		const range = element.ownerDocument.createRange();
		range.selectNodeContents(element);
		const selection = element.ownerDocument.defaultView!.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
	});
	await page.keyboard.press("Delete");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.notices()))
		.toContain("No annotations found in the selected text.");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(before);
});

test("Delete and Backspace remove the whole selected highlight and undo restores it", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">first</span> <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">second</span></p></body></html>';
	await mountHighlightFixture(page, source);
	for (const key of ["Backspace", "Delete"]) {
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		const mark = frame.locator('[data-singlefile-highlight-id="7"]').first();
		await mark.click();
		await expect(frame.locator(".hpp-selected-highlight")).toHaveCount(2);
		await mark.press(key);
		await expect(frame.locator('[data-singlefile-highlight-id="7"]')).toHaveCount(0);
		await expect(frame.locator("[data-hpp-selected-region]")).toHaveCount(0);
		await page.evaluate(() => window.htmlEditorFlow.undo());
		await expect(frame.locator('[data-singlefile-highlight-id="7"]')).toHaveCount(2);
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	}
});

test("collapsed notes appear as keyboard-accessible margin pins", async ({ page }) => {
	const source = "<html><head></head><body><p>First paragraph</p><p>Second paragraph</p></body></html>";
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	await header.press("Enter");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toBeVisible();
	await expect(pin).not.toHaveAttribute("title");
	await expect(pin).toHaveAttribute("aria-description", "Note 1");
	await expect(pin).toHaveCSS("background-color", "rgb(255, 255, 124)");
	await expect(pin).toHaveCSS("color", "rgb(0, 0, 0)");
	await pin.hover();
	await expect(pin).toHaveCSS("background-color", "rgb(255, 255, 124)");
	await expect(frame.locator("single-file-note .note")).toBeHidden();
	const pinBounds = await pin.boundingBox();
	const frameBounds = await page.locator("iframe:not(.hpp-frame-pending)").boundingBox();
	expect(pinBounds!.x).toBeGreaterThanOrEqual(frameBounds!.x + frameBounds!.width);
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(false));
	await expect(pin).toBeHidden();
	await page.evaluate(() => window.htmlEditorFlow.setAnnotationsVisible(true));
	await pin.press("Enter");
	await expect(frame.locator("single-file-note textarea")).toBeFocused();
	const restored = await page.evaluate(() => window.htmlEditorFlow.source);
	const offsets = (html: string) => [...html.matchAll(/data-note-offset-[xy]="[^"]*"/g)].map((match) => match[0]);
	expect(offsets(restored)).toEqual(offsets(saved));
});

test("keyboard note controls save, close, move, reattach and delete without losing text", async ({ page }) => {
	const source = "<html><head></head><body><p>First anchor</p><p>Second anchor</p></body></html>";
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("body").evaluate((body) => { body.tabIndex = -1; body.focus(); });
	await frame.locator("body").press("n");
	await frame.locator("body").press("Enter");
	const textarea = frame.locator("single-file-note textarea");
	await expect(textarea).toBeFocused();
	await textarea.fill("Preserve my draft");
	await textarea.press("Escape");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toBeFocused();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("Preserve my draft");
	await pin.press("Enter");
	await expect(textarea).toBeFocused();
	await expect(textarea).toHaveValue("Preserve my draft");
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	const before = await textarea.evaluate((element) => {
		const panel = element.getRootNode() as ShadowRoot;
		return panel.querySelector<HTMLElement>(".note")!.style.left;
	});
	await header.press("ArrowRight");
	await expect(header).toBeFocused();
	await expect.poll(() => textarea.evaluate((element) =>
		(element.getRootNode() as ShadowRoot).querySelector<HTMLElement>(".note")!.style.left)).not.toBe(before);
	const movedLeft = await textarea.evaluate((element) =>
		(element.getRootNode() as ShadowRoot).querySelector<HTMLElement>(".note")!.style.left);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain(`left: ${movedLeft};`);
	const beforeReattachment = await page.evaluate(() => window.htmlEditorFlow.source);
	await header.press("m");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toMatch(/<p data-single-file-note-refs="1">Second anchor/);
	await expect(textarea).toBeFocused();
	await expect(textarea).toHaveValue("Preserve my draft");
	const afterReattachment = await page.evaluate(() => window.htmlEditorFlow.source);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toBe(beforeReattachment);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toBe(afterReattachment);
	await textarea.press("Escape");
	await expect(pin).toBeFocused();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toMatch(/class="[^"]*\bnote-collapsed\b/);
	const writesBeforeCancel = await page.evaluate(() => window.htmlEditorFlow.writes());
	await pin.press("m");
	await page.keyboard.press("Escape");
	await expect(pin).toBeFocused();
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(writesBeforeCancel);
	await pin.press("m");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("Enter");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toMatch(/<p\s+data-single-file-note-refs="1">First anchor/);
	await expect(textarea).toBeFocused();
	await frame.getByRole("button", { name: "Delete note", exact: true }).press("Enter");
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator("single-file-note textarea")).toHaveValue("Preserve my draft");
});

test("deleting a highlight in HTML++ forgets it, while an outside removal leaves an orphan", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Mine</span> and <span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">theirs</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const records = () => page.evaluate(() => {
		const store = Reflect.get(window.htmlEditorFlow, "storage").get("html-plus-plus-annotation-selectors") as
			{ files: Record<string, { id: string; status: string }[]> } | undefined;
		return (store?.files["test.html"] ?? []).map(({ id, status }) => `${id}:${status}`);
	});
	await expect.poll(records).toEqual(["1:active", "2:active"]);
	await page.evaluate(() => window.htmlEditorFlow.removeHighlight());
	await expect.poll(records).toEqual(["2:active"]);
	await page.evaluate(() => {
		window.htmlEditorFlow.setExternalSource('<html><head></head><body><p>Mine and theirs</p></body></html>');
	});
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await expect.poll(records).toEqual(["2:orphan"]);
});

test("renaming a color slot updates its accessible meaning without editing the snapshot", async ({ page }) => {
	const source = "<html><head></head><body><p>Snapshot</p></body></html>";
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.setGreenLabel("Definition"));
	const green = page.locator('.hpp-highlight-slot[data-highlight-color="green"]');
	await expect(green).toHaveAttribute("title", "Highlight as Definition (4). Click to activate; click again to customize.");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("note placement previews valid anchors and persists the clicked paragraph", async ({ page }) => {
	const source = readFileSync(path.resolve("tests/fixtures/declarative-shadow-root-highlight.html"), "utf8");
	await mountHighlightFixture(page, source, true);
	await startNotePlacement(page);
	const frame = page.frameLocator("iframe");
	await expect(frame.locator("p.hpp-note-anchor-candidate")).toHaveCount(1);
	await expect(frame.locator("[data-hpp-note-target-label]")).toHaveText("Attach note here");
	await frame.locator("#target").click();
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	await expect(frame.locator("single-file-note textarea")).toBeFocused();
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(saved).toMatch(/<p lang="fr" data-single-file-note-refs="1">/);
	expect(saved).not.toMatch(/<html[^>]*data-single-file-note-refs=/);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
});

test("paragraph notes retain all four native colors and anchors when reopened", async ({ page }) => {
	const colors = ["pink", "yellow", "blue", "green"];
	const source = `<html><head></head><body>${colors.map((color) => `<p id="${color}">Paragraph for ${color}</p>`).join("")}</body></html>`;
	await mountHighlightFixture(page, source, true);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	for (const [index, color] of colors.entries()) {
		await page.locator(`.hpp-highlight-slot[data-highlight-color="${color}"]`).click();
		await startNotePlacement(page);
		await frame.locator(`#${color}`).click();
		await expect(frame.locator(`single-file-note[data-note-id="${index + 1}"] .note-${color}`)).toBeVisible();
	}
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(4);
	await mountHighlightFixture(page, saved, true);
	for (const [index, color] of colors.entries()) {
		const id = String(index + 1);
		await expect(frame.locator(`#${color}`)).toHaveAttribute("data-single-file-note-refs", id);
		await expect(frame.locator(`single-file-note[data-note-id="${id}"] .note-${color}`)).toBeVisible();
	}
});

test("keyboard placement can choose an anchor, Enter places it, and Escape cancels without writing", async ({ page }) => {
	const source = "<html><head></head><body><p>First paragraph</p><p>Second paragraph</p></body></html>";
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe");
	await startNotePlacement(page);
	await frame.locator("body").evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
	});
	await expect(frame.locator("p").nth(1)).toHaveClass(/hpp-note-anchor-active/);
	await frame.locator("body").evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
	});
	await expect(frame.locator(".hpp-note-anchor-candidate")).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);

	await startNotePlacement(page);
	await frame.locator("body").evaluate((body) => {
		const doc = body.ownerDocument;
		doc.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
		doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
	});
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.source))
		.toContain('<p data-single-file-note-refs="1">Second paragraph</p>');
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(1);
});

test("placement arrows follow the page layout across columns and out of link rows", async ({ page }) => {
	const source = '<html><head><style>body{margin:0;font:16px sans-serif}p,td,li{margin:0;height:40px;padding:0}table{border-spacing:0}.row{display:flex;gap:4px;list-style:none;margin:0;padding:0}</style></head><body><div style="display:flex;width:520px"><div style="width:300px"><p>Article one</p><p>Article two</p></div><table style="width:200px"><tr><td>Info one</td></tr><tr><td>Info two</td></tr></table></div><ul class="row"><li>Link one</li><li>Link two</li><li>Link three</li></ul><p>After links</p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe");
	const press = (key: string) => frame.locator("body").evaluate((body, pressed) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: pressed, bubbles: true, cancelable: true }));
	}, key);
	const active = frame.locator(".hpp-note-anchor-active");
	await startNotePlacement(page);
	await expect(active).toHaveText("Article one");
	await press("ArrowRight");
	await expect(active).toHaveText("Info one");
	await press("ArrowDown");
	await expect(active).toHaveText("Info two");
	await press("ArrowLeft");
	await expect(active).toHaveText("Article two");
	await press("ArrowDown");
	await expect(active).toHaveText(/^Link /);
	await press("ArrowLeft");
	await press("ArrowLeft");
	await expect(active).toHaveText("Link one");
	await press("ArrowRight");
	await expect(active).toHaveText("Link two");
	await press("ArrowDown");
	await expect(active).toHaveText("After links");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("placement targets use the active note color instead of a fixed accent", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Colored target</p></body></html>");
	const green = page.locator('.hpp-top-toolbar .hpp-highlight-slot[data-highlight-color="green"]');
	await green.click();
	const expected = await green.locator("svg rect").evaluate((band) => getComputedStyle(band).fill);
	await startNotePlacement(page);
	const label = page.frameLocator("iframe").locator("[data-hpp-note-target-label]");
	await expect(label).toHaveText("Attach note here");
	expect(await label.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(expected);
});

test("Highlighter cancels armed note placement and highlights a pending selection", async ({ page }) => {
	await mountHighlightFixture(page, '<html><head></head><body style="padding-top:200px"><p>Highlight this text</p></body></html>');
	const frame = page.frameLocator("iframe");
	const highlighter = page.locator('.hpp-highlight-slot[data-highlight-color="yellow"]');
	await startNotePlacement(page);
	await expect(frame.locator(".hpp-note-anchor-candidate")).toHaveCount(1);
	await highlighter.click();
	await expect(frame.locator(".hpp-note-anchor-candidate")).toHaveCount(0);
	await expect(highlighter).toHaveAttribute("aria-pressed", "true");
	await highlighter.click();
	const presetPicker = page.locator('[role="dialog"][aria-label="Customize drawing preset"]');
	await expect(presetPicker).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(presetPicker).toHaveCount(0);
	await frame.locator("body").evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true, cancelable: true }));
	});
	await expect(highlighter).toHaveAttribute("aria-pressed", "false");
	await frame.locator("p").evaluate((paragraph) => {
		const doc = paragraph.ownerDocument;
		const range = doc.createRange();
		range.setStart(paragraph.firstChild!, 0);
		range.setEnd(paragraph.firstChild!, 9);
		doc.defaultView!.getSelection()!.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.selectedText())).toBe("Highlight");
	await highlighter.click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toMatch(/single-file-highlight-\w+[^>]*>Highlight</);
});

test("N anchors a note immediately to a single selected paragraph", async ({ page }) => {
	const source = "<html><head></head><body><p>Selected paragraph text</p></body></html>";
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe");
	await frame.locator("p").evaluate((paragraph) => {
		const doc = paragraph.ownerDocument;
		const range = doc.createRange();
		const text = paragraph.firstChild!;
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		doc.defaultView!.getSelection()!.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.selectedText())).toBe("Selected paragraph text");
	await frame.locator("body").evaluate((body) => {
		body.ownerDocument.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true, cancelable: true }));
	});
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.source))
		.toContain('<p data-single-file-note-refs="1">Selected paragraph text</p>');
});

for (const zoom of [100, 130]) {
test(`dragging Note onto an eligible paragraph creates one anchor at ${zoom}% zoom`, async ({ page }) => {
	const source = "<html><head></head><body><p>Drop the note here</p><p>Another target</p></body></html>";
	await mountHighlightFixture(page, source);
	await page.evaluate((percent) => window.htmlEditorFlow.setZoom(percent), zoom);
	const noteButton = page.locator('.hpp-top-toolbar [data-action="note"]');
	const frame = page.frameLocator("iframe");
	const origin = (await noteButton.boundingBox())!;
	const first = (await frame.locator("p").first().boundingBox())!;
	const second = (await frame.locator("p").nth(1).boundingBox())!;
	await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
	await page.mouse.down();
	await page.mouse.move(second.x + 10, second.y + 5);
	await expect(frame.locator("p").nth(1)).toHaveClass(/hpp-note-anchor-active/);
	const synchronousTarget = await noteButton.evaluate((button, point) => {
		const doc = (button.ownerDocument.querySelector("iframe") as HTMLIFrameElement).contentDocument!;
		const style = doc.querySelector<HTMLStyleElement>("style[data-hpp-note-placement]")!;
		const observer = new MutationObserver(() => {});
		observer.observe(style, { childList: true });
		for (let index = 0; index < 10; index++) {
			button.dispatchEvent(new PointerEvent("pointermove", {
				bubbles: true, pointerId: 1, isPrimary: true, buttons: 1,
				clientX: point.x, clientY: point.y,
			}));
		}
		const result = {
			active: doc.querySelector(".hpp-note-anchor-active")?.textContent,
			styleWrites: observer.takeRecords().length,
		};
		observer.disconnect();
		return result;
	}, { x: second.x + 10, y: second.y + 5 });
	expect(synchronousTarget).toEqual({ active: "Another target", styleWrites: 0 });
	await page.mouse.move(first.x + 10, first.y + 5);
	await expect(frame.locator("p").first()).toHaveClass(/hpp-note-anchor-active/);
	await expect(page.locator(".hpp-note-drag-preview")).toBeVisible();
	await page.mouse.up();
	await expect(page.locator(".hpp-note-drag-preview")).toHaveCount(0);
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.source))
		.toContain('<p data-single-file-note-refs="1">Drop the note here</p>');
});
}

test("dragging Note onto a photo anchors the note to the image, not its caption", async ({ page }) => {
	const pixel = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
	const photo = `<img id="photo" src="${pixel}" width="300" height="200" alt="">`;
	const icon = `<img id="icon" src="${pixel}" width="12" height="12" alt="">`;
	const source = `<html><head></head><body><figure>${photo}<figcaption>${icon} Photo caption</figcaption></figure></body></html>`;
	await mountHighlightFixture(page, source);
	const noteButton = page.locator('.hpp-top-toolbar [data-action="note"]');
	const frame = page.frameLocator("iframe");
	const origin = (await noteButton.boundingBox())!;
	const image = (await frame.locator("#photo").boundingBox())!;
	await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
	await page.mouse.down();
	await page.mouse.move(image.x + image.width / 2, image.y + image.height / 2);
	await expect(frame.locator("#photo")).toHaveClass(/hpp-note-anchor-active/);
	await expect(frame.locator("#icon")).not.toHaveClass(/hpp-note-anchor-candidate/);
	await page.mouse.up();
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices())).not.toContain("Note placement canceled; the snapshot was not changed.");
	expect(await page.evaluate(() => window.htmlEditorFlow.source))
		.toContain(`<img id="photo" src="${pixel}" width="300" height="200" alt="" data-single-file-note-refs="1">`);
});

test("Escape cancels a toolbar note drag without writing or leaving its preview", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Cancel here</p></body></html>");
	const note = (await page.locator('.hpp-top-toolbar [data-action="note"]').boundingBox())!;
	const target = (await page.frameLocator("iframe").locator("p").boundingBox())!;
	await page.mouse.move(note.x + 10, note.y + 10);
	await page.mouse.down();
	await page.mouse.move(target.x + 10, target.y + 5);
	await expect(page.locator(".hpp-note-drag-preview")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.locator(".hpp-note-drag-preview")).toHaveCount(0);
	await page.mouse.up();
	await expect(page.frameLocator("iframe").locator(".hpp-note-anchor-active")).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
});

test("open note anchor tint follows its color, collapse and the live setting without writing", async ({ page }) => {
	const source = "<html><head></head><body><p id='anchor'>Attach here</p><p id='other'>Leave alone</p></body></html>";
	await mountHighlightFixture(page, source);
	await page.locator('.hpp-highlight-slot[data-highlight-color="green"]').click();
	await startNotePlacement(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("#anchor").click();
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	const tint = await frame.locator("#anchor").evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(tint).not.toBe("rgba(0, 0, 0, 0)");
	await expect(frame.locator("#other")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await frame.locator("single-file-note textarea").press("Escape");
	await expect(frame.locator("#anchor")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await page.locator('.hpp-note-pin[data-note-id="1"]').click();
	await expect(frame.locator("#anchor")).toHaveCSS("background-color", tint);
	const before = await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }));
	await page.evaluate(() => window.htmlEditorFlow.setNoteTint(false));
	await expect(frame.locator("#anchor")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await page.evaluate(() => window.htmlEditorFlow.setNoteTint(true));
	await expect(frame.locator("#anchor")).toHaveCSS("background-color", tint);
	expect(await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }))).toEqual(before);
	expect(saved).not.toContain("hpp-note-anchor-tint");
});

test("context-menu recolor is visible while the highlight's attached note is open", async ({ page }) => {
	const source = '<html><head><style>.single-file-highlight-yellow { background-color: rgb(255, 255, 124); } .single-file-highlight-pink { background-color: rgb(255, 156, 250); }</style></head><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">noted mark</span></p><p><span class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="2">reference</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	await mark.click({ button: "right" });
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Add note");
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Add note"));
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await expect(mark).toHaveAttribute("data-single-file-note-refs", "1");
	await mark.dispatchEvent("contextmenu", { button: 2, bubbles: true, cancelable: true });
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Pink");
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Pink"));
	await expect(mark).toHaveClass(/single-file-highlight-pink/);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await expect(frame.locator('[data-singlefile-highlight-id="2"]')).toHaveCSS("background-color", "rgb(255, 156, 250)");
	await expect(mark).toHaveCSS("background-color", "rgb(255, 156, 250)");
});

const zoomedNoteSource = `<html><head><style>
	body { margin: 0; width: 1100px; font-size: 18px; }
	.row { position: relative; height: 220px; padding: 30px 180px; box-sizing: border-box; }
	p { margin: 0; width: 440px; height: 140px; }
</style></head><body><div class="row" id="row1"><p id="paragraph1">First row</p></div>
<div class="row" id="row2"><p id="paragraph2">Second row</p></div><div class="row" id="row3"><p id="paragraph3">Third row</p></div></body></html>`;

for (const zoom of [50, 75, 130]) {
test(`a zoomed-out note stays under the dragging pointer and does not jump on drop at ${zoom}%`, async ({ page }) => {
	await mountHighlightFixture(page, zoomedNoteSource, true);
	await page.locator(".hpp-view").evaluate((element) => {
		(element as HTMLElement).style.width = "420px";
		(element as HTMLElement).style.height = "280px";
	});
	await page.evaluate((percent) => window.htmlEditorFlow.setZoom(percent), zoom);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(40, 40));
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const result = await frame.locator("single-file-note header").evaluate((header) => {
		const doc = header.ownerDocument;
		const win = doc.defaultView!;
		const panel = header.closest<HTMLElement>(".note")!;
		const start = header.getBoundingClientRect();
		const grab = { x: start.left + start.width / 2, y: start.top + start.height / 2 };
		const rect = panel.getBoundingClientRect();
		const offset = { x: grab.x - rect.left, y: grab.y - rect.top };
		const second = doc.querySelector("#row2")!.getBoundingClientRect();
		const row = second.top + 40 < win.innerHeight - 48 ? second : doc.querySelector("#row1")!.getBoundingClientRect();
		const target = { x: Math.min(win.innerWidth - 60, row.right - 40), y: Math.max(60, row.top + 40) };
		const mouse = (type: string, point: { x: number; y: number }) =>
			new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: point.x, clientY: point.y });
		header.dispatchEvent(mouse("mousedown", grab));
		doc.documentElement.dispatchEvent(mouse("mousemove", target));
		doc.documentElement.dispatchEvent(mouse("mousemove", target));
		const during = panel.getBoundingClientRect();
		const host = panel.getRootNode() as ShadowRoot;
		const anchor = doc.querySelector(`[data-single-file-note-refs~="${host.host.getAttribute("data-note-id")}"]`)!;
		const anchorRect = anchor.getBoundingClientRect();
		const mask = Array.from(doc.querySelectorAll(".single-file-mask"))
			.map((element) => element.shadowRoot?.querySelector(".note-mask-moving")).find(Boolean);
		if (!mask) throw new Error(`No drag mask for anchor ${anchor.localName}#${anchor.id} at ${target.x},${target.y}`);
		const maskRect = mask.getBoundingClientRect();
		doc.dispatchEvent(mouse("mouseup", target));
		const dropped = panel.getBoundingClientRect();
		return {
			expected: { x: target.x - offset.x, y: target.y - offset.y },
			during: { x: during.x, y: during.y },
			dropped: { x: dropped.x, y: dropped.y },
			anchorId: anchor.id,
			maskError: Math.max(Math.abs(anchorRect.left - maskRect.left), Math.abs(anchorRect.top - maskRect.top),
				Math.abs(anchorRect.width - maskRect.width), Math.abs(anchorRect.height - maskRect.height)),
		};
	});
	expect(Math.abs(result.during.x - result.expected.x), "Drag left must track the pointer").toBeLessThan(2);
	expect(Math.abs(result.during.y - result.expected.y), "Drag top must track the pointer").toBeLessThan(2);
	expect(Math.abs(result.dropped.x - result.during.x), "Drop must preserve the dragged left").toBeLessThan(2);
	expect(Math.abs(result.dropped.y - result.during.y), "Drop must preserve the dragged top").toBeLessThan(2);
	expect(result.maskError, "The painted drop preview must follow the chosen row").toBeLessThanOrEqual(4);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	const saved = await frame.locator("single-file-note .note").evaluate((panel) => {
		const rect = panel.getBoundingClientRect();
		return { x: rect.x, y: rect.y };
	});
	expect(Math.abs(saved.x - result.during.x)).toBeLessThan(2);
	expect(Math.abs(saved.y - result.during.y)).toBeLessThan(2);
	await expect(frame.locator(`#${result.anchorId}`)).toHaveAttribute("data-single-file-note-refs", "1");
});
}

for (const grid of [false, true]) {
test(`pinch zoom preserves a note's scaled displacement from its anchor and text margin${grid ? " inside a fluid grid" : ""}`, async ({ page }) => {
	const source = grid ? zoomedNoteSource
		.replace("width: 1100px", "width: auto")
		.replace("position: relative;", "display: grid; grid-template-columns: 1fr 300px; max-width: 1350px; margin: auto;")
		.replace("padding: 30px 180px", "padding: 30px")
		.replace("p { margin: 0;", "p { margin: 0 auto;") : zoomedNoteSource
		.replace("width: 1100px", "width: auto")
		.replace("position: relative; height:", "max-width: 1000px; margin: auto; height:");
	await mountHighlightFixture(page, source, true);
	await page.locator(".hpp-view").evaluate((element) => { (element as HTMLElement).style.width = "1100px"; });
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("single-file-note header").evaluate((header) => {
		const doc = header.ownerDocument;
		const win = doc.defaultView!;
		const rect = header.getBoundingClientRect();
		const mouse = (type: string, x: number, y: number) =>
			new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
		header.dispatchEvent(mouse("mousedown", rect.left + rect.width / 2, rect.top + rect.height / 2));
		doc.documentElement.dispatchEvent(mouse("mousemove", 850, 280));
		doc.documentElement.dispatchEvent(mouse("mousemove", 850, 280));
		doc.dispatchEvent(mouse("mouseup", 850, 280));
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	const measure = () => frame.locator("single-file-note .note").evaluate((panel) => {
		const doc = panel.ownerDocument;
		const host = panel.getRootNode() as ShadowRoot;
		const anchor = doc.querySelector(`[data-single-file-note-refs~="${host.host.getAttribute("data-note-id")}"]`)!;
		const rect = panel.getBoundingClientRect();
		const anchorRect = anchor.getBoundingClientRect();
		const textRect = doc.querySelector("#row2 p")!.getBoundingClientRect();
		return { dx: rect.left - anchorRect.left, dy: rect.top - anchorRect.top, gap: rect.left - textRect.right, width: rect.width };
	});
	const before = await measure();
	const writes = await page.evaluate(() => window.htmlEditorFlow.writes());
	const sourceBeforeZoom = await page.evaluate(() => window.htmlEditorFlow.source);
	for (const percent of [50, 75, 130, 100]) {
		const current = await page.evaluate(() => window.htmlEditorFlow.zoomPercent());
		await frame.locator("html").evaluate((root, deltaY) => {
			const win = root.ownerDocument.defaultView!;
			root.dispatchEvent(new win.WheelEvent("wheel", {
				bubbles: true, cancelable: true, ctrlKey: true, deltaY, clientX: 280, clientY: 150,
			}));
		}, -Math.log(percent / current) / 0.002);
		await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.zoomPercent())).toBe(percent);
		const after = await measure();
		const ratio = percent / 100;
		expect(Math.abs(after.dx - before.dx * ratio), "Zoom must scale the saved horizontal offset").toBeLessThan(2);
		expect(Math.abs(after.dy - before.dy * ratio), "Zoom must scale the saved vertical offset").toBeLessThan(2);
		expect(Math.abs(after.gap - before.gap * ratio), "Zoom must preserve the scaled text-margin gap").toBeLessThan(2);
		expect(after.width / before.width).toBeCloseTo(ratio, 2);
		expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(writes);
		expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(sourceBeforeZoom);
	}
});
}

for (const target of ["p", "img"] as const) {
test(`the note drag grip reattaches to a ${target} on release`, async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 900, height: 720 });
	const destination = target === "p"
		? '<p id="destination"><span>Destination paragraph</span></p>'
		: '<img id="destination" alt="Destination" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'150\' height=\'80\'/%3E">';
	const source = `<html><head><style>body{margin:0;height:1000px}#original{position:absolute;left:40px;top:80px;width:180px;height:60px}#destination{position:absolute;left:350px;top:180px;width:150px;height:80px}</style></head><body><p id="original">Original</p>${destination}</body></html>`;
	await mountHighlightFixture(page, source, true);
	await page.evaluate(() => window.htmlEditorFlow.addNoteAt("#original"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const note = frame.locator("single-file-note");
	const grip = note.locator(".hpp-note-drag-grip");
	expect(await grip.count(), "visible note drag grip").toBe(1);
	await expect(grip).toBeVisible();
	const gripBox = await grip.boundingBox();
	expect(gripBox!.width).toBeGreaterThanOrEqual(32);
	await page.screenshot({ path: testInfo.outputPath(`note-grip-${target}.png`) });
	const hit = await grip.evaluate((element) => {
		const doc = element.ownerDocument;
		const win = doc.defaultView!;
		const root = element.getRootNode() as ShadowRoot;
		const bounds = element.getBoundingClientRect();
		const start = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
		const target = doc.querySelector("#destination")!.getBoundingClientRect();
		const end = { x: target.left + target.width / 2, y: target.top + target.height / 2 };
		const hit = root.elementFromPoint(start.x, start.y);
		const mouse = (type: string, point: { x: number; y: number }) =>
			new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: point.x, clientY: point.y });
		hit!.dispatchEvent(mouse("mousedown", start));
		doc.documentElement.dispatchEvent(mouse("mousemove", end));
		doc.documentElement.dispatchEvent(mouse("mousemove", end));
		doc.dispatchEvent(mouse("mouseup", end));
		return { tag: hit?.tagName, cursor: hit ? win.getComputedStyle(hit).cursor : "" };
	});
	expect(hit).toEqual({ tag: "HEADER", cursor: "grab" });
	await expect(frame.locator("#destination")).toHaveAttribute("data-single-file-note-refs", "1");
	await expect(frame.locator("#original")).not.toHaveAttribute("data-single-file-note-refs", "1");
	await expect.poll(() => page.evaluate(() => new DOMParser()
		.parseFromString(window.htmlEditorFlow.source, "text/html")
		.querySelector("#destination")?.getAttribute("data-single-file-note-refs"))).toBe("1");
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await expect(frame.locator("#destination")).toHaveAttribute("data-single-file-note-refs", "1");
	await expect(note.locator("textarea")).toBeVisible();
});
}

for (const legacy of [false, true]) {
test(`dragging a ${legacy ? "legacy" : "new"} highlight note onto another element clears its link after reload`, async ({ page }) => {
	const source = '<html><head><style>body{margin:0}article{margin-left:280px;width:350px}p{margin:0 0 100px}</style></head><body><article><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Highlighted text</span></p><p id="other">Another paragraph</p></article></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	await mark.click();
	await startNotePlacement(page);
	const textarea = frame.locator("single-file-note textarea");
	await textarea.fill("added from green");
	await textarea.press("Tab");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("added from green");
	if (legacy) {
		await page.evaluate(async () => {
			window.htmlEditorFlow.setExternalSource(window.htmlEditorFlow.source.replace(' data-hpp-highlight-id="1"', ""));
			await window.htmlEditorFlow.refresh();
		});
	}
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	await header.evaluate((element) => {
		const doc = element.ownerDocument;
		const rect = element.getBoundingClientRect();
		const mouse = (type: string, x: number, y: number) =>
			new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
		element.dispatchEvent(mouse("mousedown", rect.left + rect.width / 2, rect.top + rect.height / 2));
		doc.documentElement.dispatchEvent(mouse("mousemove", 55, 80));
		doc.documentElement.dispatchEvent(mouse("mousemove", 55, 80));
		doc.dispatchEvent(mouse("mouseup", 55, 80));
	});
	await expect(frame.locator("single-file-note")).not.toHaveAttribute("data-hpp-highlight-id");
	const writesBeforeCollapse = await page.evaluate(() => window.htmlEditorFlow.writes());
	await frame.getByRole("button", { name: "Collapse note to margin" }).click();
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toBeVisible();
	await expect(pin).toHaveAttribute("aria-label", "Open note on paragraph");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBeGreaterThan(writesBeforeCollapse);
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await pin.click();
	await expect(textarea).toHaveValue("added from green");
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(saved).not.toContain('data-hpp-highlight-id="1"');
	if (!legacy) {
		await page.setContent(saved);
		await page.addScriptTag({ content: captureBundle });
		const captured = await page.evaluate(async () => {
			const api = Reflect.get(window, "HTMLPlusPlusCapture") as {
				capture(doc: Document, options: Record<string, unknown>): Promise<string>;
			};
			return api.capture(document, { removeFrames: true });
		});
		await mountHighlightFixture(page, captured, true);
		const capturedFrame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		await expect(capturedFrame.locator("single-file-note textarea")).toHaveValue("added from green");
	}
});
}

test("recoloring a highlight and its attached note is undone in one step", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Highlighted text</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.saveNote("attached note"));
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("attached note");
	const beforeRecolor = await page.evaluate(() => window.htmlEditorFlow.source);
	const writesBeforeRecolor = await page.evaluate(() => window.htmlEditorFlow.writes());
	const recolorResult = await page.evaluate(async () => {
		await window.htmlEditorFlow.recolorHighlight("blue");
		return {
			source: window.htmlEditorFlow.source,
			notices: window.htmlEditorFlow.notices().slice(-1),
			writes: window.htmlEditorFlow.writes(),
		};
	});
	const recoloredSource = recolorResult.source;
	expect(recolorResult.notices).toEqual(["Highlight changed to blue and saved."]);
	expect(recolorResult.writes).toBe(writesBeforeRecolor + 1);
	expect(recoloredSource).toContain("single-file-highlight-blue");
	expect(recoloredSource).toContain("note-blue");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveClass(/single-file-highlight-blue/);
	await expect(frame.locator("single-file-note .note")).toHaveClass(/note-blue/);
	expect(recoloredSource).not.toBe(beforeRecolor);

	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(beforeRecolor);
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveClass(/single-file-highlight-green/);
	await expect(frame.locator("single-file-note .note")).toHaveClass(/note-green/);
});

test("a moved note remains linked only to its original highlight", async ({ page }) => {
	const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">First highlight</span></p><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="2">Second highlight</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		doc.querySelector('[data-singlefile-highlight-id="1"]')!.removeAttribute("data-single-file-note-refs");
		doc.querySelector('[data-singlefile-highlight-id="2"]')!.setAttribute("data-single-file-note-refs", "1");
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await frame.getByRole("button", { name: "Move or collapse note" }).press("Enter");
	await frame.locator('[data-singlefile-highlight-id="2"]').click();
	await expect(page.locator('.hpp-top-toolbar [data-action="note"]')).toBeVisible();
	await frame.locator('[data-singlefile-highlight-id="1"]').press("Enter");
	await expect(page.getByRole("button", { name: "Open attached note", exact: true })).toBeVisible();
});

for (const mode of ["none", "highlight", "note", "both"] as const) {
	test(`linked highlight and open or collapsed note flash according to ${mode}`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		const source = '<html><head><style>body{margin:0}article{margin-left:280px;width:280px}</style></head><body><article><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="2">Unlinked text</span></p></article></body></html>';
		await mountHighlightFixture(page, source);
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		const mark = frame.locator('[data-singlefile-highlight-id="1"]');
		await mark.click();
		await startNotePlacement(page);
		const panel = frame.locator("single-file-note .note");
		await expect(panel).toBeVisible();
		await page.evaluate((value) => window.htmlEditorFlow.setNoteFlash(value), mode);
		await page.mouse.move(0, 0);
		await page.waitForTimeout(2100);
		const before = await panel.screenshot({ animations: "allow" });
		await mark.click();
		const noteFlashes = mode === "note" || mode === "both";
		const highlightFlashes = mode === "highlight" || mode === "both";
		expect(await panel.evaluate((element) => element.getAnimations().length > 0)).toBe(noteFlashes);
		if (noteFlashes) expect((await panel.screenshot({ animations: "allow" })).equals(before)).toBe(false);
		await page.waitForTimeout(2100);
		await frame.getByRole("button", { name: "Collapse note to margin" }).click();
		const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
		await expect(pin).toBeVisible();
		const pinBefore = await pin.screenshot({ animations: "allow" });
		await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
		await expect(frame.locator(".commons-link-flash path.commons-target-outline"))
			.toHaveCount(highlightFlashes ? 1 : 0);
		expect(await frame.locator("html").evaluate((root) => {
			const registry = root.ownerDocument.defaultView!.CSS.highlights as HighlightRegistry & { has(name: string): boolean };
			return registry.has("hpp-flash-green");
		})).toBe(false);
		await expect.poll(() => pin.evaluate((element) => element.getAnimations().length > 0)).toBe(noteFlashes);
		if (noteFlashes) expect((await pin.screenshot({ animations: "allow" })).equals(pinBefore)).toBe(false);
		await page.waitForTimeout(2100);
		await pin.click();
		await page.waitForTimeout(150);
		await expect(frame.locator("[data-hpp-highlight-flash] rect")).toHaveCount(highlightFlashes ? 1 : 0);
		await page.waitForTimeout(2100);
		await frame.locator('[data-singlefile-highlight-id="2"]').click();
		expect(await panel.evaluate((element) => element.getAnimations().length)).toBe(0);
	});
}

async function mountDistantLinkedNote(page: Page): Promise<void> {
	const source = '<html><head><style>body{margin:0;height:2400px}#distant{position:absolute;top:1800px}</style></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p><p id="distant">Distant anchor</p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.evaluate(async () => {
		await window.htmlEditorFlow.saveNote("A helpful note preview with more text");
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		doc.querySelector('[data-singlefile-highlight-id="1"]')!.removeAttribute("data-single-file-note-refs");
		doc.querySelector("#distant")!.setAttribute("data-single-file-note-refs", "1");
		const host = doc.querySelector("single-file-note")!;
		host.setAttribute("data-note-offset-x", "20");
		host.setAttribute("data-note-offset-y", "0");
		host.querySelector<HTMLTemplateElement>("template")!.content.querySelector(".note")!.classList.add("note-collapsed");
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await expect(page.locator('.hpp-note-pin[data-note-id="1"]')).toBeVisible();
}

for (const { direction, x, y, icon } of [
	{ direction: "above", x: 560, y: 100, icon: "arrow-up" },
	{ direction: "below", x: 560, y: 2100, icon: "arrow-down" },
	{ direction: "left", x: 40, y: 1100, icon: "arrow-left" },
	{ direction: "right", x: 1600, y: 1100, icon: "arrow-right" },
]) {
test(`a note pin indicates its off-screen linked highlight is ${direction} without hover or navigation`, async ({ page }, testInfo) => {
	await mountDistantLinkedNote(page);
	if (direction === "above") await page.evaluate(() => window.htmlEditorFlow.setNoteFlash("none"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	const before = await pin.screenshot({ animations: "allow" });
	await frame.locator('[data-singlefile-highlight-id="1"]').evaluate((element, position) => {
		const doc = element.ownerDocument;
		doc.body.style.width = "2400px";
		const parent = element.parentElement!;
		parent.style.cssText = `position:absolute;left:${position.x}px;top:${position.y}px;margin:0`;
		doc.defaultView!.scrollTo(500, 900);
	}, { x, y });
	await page.mouse.move(700, 450);
	const state = await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }));
	const scroll = await frame.locator("html").evaluate((root) => ({ x: root.ownerDocument.defaultView!.scrollX, y: root.ownerDocument.defaultView!.scrollY }));
	await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", direction);
	await expect(pin).toHaveAttribute("data-icon", "highlighter");
	await expect(pin.locator(".hpp-note-pin-direction")).toHaveAttribute("data-icon", icon);
	expect((await pin.screenshot({ animations: "allow" })).equals(before)).toBe(false);
	await pin.hover();
	expect(await frame.locator("html").evaluate((root) => ({ x: root.ownerDocument.defaultView!.scrollX, y: root.ownerDocument.defaultView!.scrollY }))).toEqual(scroll);
	expect(await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }))).toEqual(state);
	await page.screenshot({ path: testInfo.outputPath("offscreen-highlight-direction.png"), animations: "allow" });
	await frame.locator('[data-singlefile-highlight-id="1"]').evaluate((element) => element.ownerDocument.defaultView!.scrollTo(0, 0));
	const newDirection = x > 600 ? "right" : y > 682 ? "below" : undefined;
	if (newDirection) await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", newDirection);
	else await expect(pin).not.toHaveAttribute("data-hpp-linked-highlight-direction");
	await page.mouse.move(700, 450);
	if (newDirection) await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", newDirection);
	else await expect(pin).toHaveAttribute("data-icon", "highlighter");
	await pin.focus();
	if (newDirection) await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", newDirection);
	else await expect(pin).toHaveAttribute("data-icon", "highlighter");
});
}

test("an unhovered focused pin keeps its off-screen arrow even after hover ends", async ({ page }) => {
	await mountDistantLinkedNote(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(0, 900));
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await page.mouse.move(700, 450);
	await pin.focus();
	await expect(pin).toBeFocused();
	await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", "above");
	await expect(pin).toHaveAttribute("data-icon", "highlighter");
	await expect(pin.locator(".hpp-note-pin-direction")).toHaveAttribute("data-icon", "arrow-up");
	await pin.hover();
	await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", "above");
	await page.mouse.move(700, 450);
	await expect(pin).toBeFocused();
	await expect(pin).toHaveAttribute("data-hpp-linked-highlight-direction", "above");
	await expect(pin).toHaveAttribute("data-icon", "highlighter");
	await expect(pin.locator(".hpp-note-pin-direction")).toHaveAttribute("data-icon", "arrow-up");
});

test("a visible linked highlight fragment keeps the normal pin icon and the margin has no tooltip", async ({ page }) => {
	await mountDistantLinkedNote(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').evaluate((element) => {
		const clone = element.cloneNode(true) as HTMLElement;
		element.parentElement!.style.cssText = "position:absolute;top:2000px";
		clone.style.cssText = "position:absolute;top:100px;left:40px";
		element.ownerDocument.body.append(clone);
	});
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await pin.hover();
	await expect(pin).not.toHaveAttribute("data-hpp-linked-highlight-direction");
	await expect(pin).toHaveAttribute("data-icon", "highlighter");
	const margin = page.locator(".hpp-note-margin");
	await expect(margin).not.toHaveAttribute("aria-label");
	await expect(margin).not.toHaveAttribute("title");
	await expect(margin).not.toHaveAttribute("aria-description");
});

for (const { direction, x, y, icon, target, width } of [
	{ direction: "above", x: 560, y: 100, icon: "arrow-up", target: "p", width: 900 },
	{ direction: "below", x: 560, y: 2100, icon: "arrow-down", target: "p", width: 320 },
	{ direction: "left", x: 40, y: 1100, icon: "arrow-left", target: "img", width: 320 },
	{ direction: "right", x: 1600, y: 1100, icon: "arrow-right", target: "img", width: 900 },
]) {
test(`a note pin indicates its off-screen ${target} anchor is ${direction} without hover`, async ({ page }, testInfo) => {
	await page.setViewportSize({ width, height: 720 });
	const anchor = target === "p"
		? '<p id="target">Note anchor</p>'
		: '<img id="target" alt="Note anchor" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'140\' height=\'60\'/%3E">';
	const source = `<html><head><style>body{margin:0;width:2400px;height:2400px}#target{position:absolute;left:40px;top:80px;width:140px;height:60px}</style></head><body>${anchor}</body></html>`;
	await mountHighlightFixture(page, source, true);
	await page.evaluate(() => window.htmlEditorFlow.addNoteAt("#target"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("single-file-note textarea").press("Escape");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toBeVisible();
	const anchorIcon = target === "img" ? "image" : "sticky-note";
	await expect(pin).toHaveAttribute("data-icon", anchorIcon);
	const before = await pin.screenshot({ animations: "allow" });
	await frame.locator("#target").evaluate((element, position) => {
		const anchor = element as HTMLElement;
		anchor.style.left = `${position.x}px`;
		anchor.style.top = `${position.y}px`;
		anchor.ownerDocument.defaultView!.scrollTo(500, 900);
	}, { x, y });
	await page.mouse.move(width - 1, 700);
	const state = await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }));
	const scroll = await frame.locator("html").evaluate((root) => ({
		x: root.ownerDocument.defaultView!.scrollX, y: root.ownerDocument.defaultView!.scrollY,
	}));
	await expect(pin, "off-screen element anchor direction").toHaveAttribute("data-hpp-note-anchor-direction", direction);
	await expect(pin).toHaveAttribute("data-icon", anchorIcon);
	await expect(pin.locator(".hpp-note-pin-direction")).toHaveAttribute("data-icon", icon);
	expect((await pin.screenshot({ animations: "allow" })).equals(before)).toBe(false);
	await pin.hover();
	await expect(frame.locator("#target")).toHaveCSS("outline-style", "solid");
	await page.screenshot({ path: testInfo.outputPath("offscreen-element-anchor.png"), animations: "allow" });
	expect(await frame.locator("html").evaluate((root) => ({
		x: root.ownerDocument.defaultView!.scrollX, y: root.ownerDocument.defaultView!.scrollY,
	}))).toEqual(scroll);
	expect(await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }))).toEqual(state);
	await frame.locator("#target").evaluate((element) => element.scrollIntoView());
	await expect(pin).not.toHaveAttribute("data-hpp-note-anchor-direction");
	await expect(pin).toHaveAttribute("data-icon", anchorIcon);
	await page.mouse.move(width - 1, 700);
	await pin.focus();
	await expect(pin).not.toHaveAttribute("data-hpp-note-anchor-direction");
	await expect(pin).toHaveAttribute("data-icon", anchorIcon);
	await expect(frame.locator("#target")).toHaveCSS("outline-style", "solid");
});
}

test("recoloring a paragraph note from its pin does not leave a mouse-focus outline after hover or scrolling", async ({ page }) => {
	await mountHighlightFixture(page, '<html><head><style>body{height:2400px}#target{margin-top:100px}</style></head><body><p id="target">Paragraph note anchor</p></body></html>', true);
	await page.evaluate(() => window.htmlEditorFlow.addNoteAt("#target"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("single-file-note textarea").press("Escape");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	const anchor = frame.locator("#target");
	await pin.click({ button: "right" });
	await expect(pin).toBeFocused();
	await expect(anchor).toHaveCSS("outline-style", "solid");
	await page.mouse.move(0, 0);
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Blue"));
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-blue");
	await expect(pin).toBeFocused();
	await expect(pin).toHaveCSS("background-color", "rgb(149, 208, 255)");
	await expect(anchor).toHaveCSS("outline-style", "none");
	await expect(anchor).not.toHaveClass(/hpp-note-pin-focus-target/);
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(0, 1600));
	await expect(anchor).not.toBeInViewport();
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(0, 0));
	await expect(anchor).toBeInViewport();
	await expect(anchor).toHaveCSS("outline-style", "none");
	await pin.hover();
	await expect(anchor).toHaveCSS("outline-color", "rgb(149, 208, 255)");
	await expect(anchor).toHaveCSS("outline-width", "3px");
	await page.mouse.move(0, 0);
	await expect(anchor).toHaveCSS("outline-style", "none");
	// Keyboard focus still identifies the anchor without requiring a pointer hover.
	await pin.press("Escape");
	await page.keyboard.press("Tab");
	await expect(pin).toBeFocused();
	await expect(anchor).toHaveCSS("outline-style", "solid");
	await pin.press("Escape");
	await expect(anchor).toHaveCSS("outline-style", "none");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).not.toContain("hpp-note-pin-focus-target");
});

test("a note without a resolvable element anchor keeps its normal pin on hover", async ({ page }) => {
	await mountHighlightFixture(page, '<html><head><style>body{height:2400px}</style></head><body><p id="target">Note anchor</p></body></html>', true);
	await page.evaluate(() => window.htmlEditorFlow.addNoteAt("#target"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("single-file-note textarea").press("Escape");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-collapsed");
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		doc.querySelector("#target")!.removeAttribute("data-single-file-note-refs");
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(0, 900));
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await pin.hover();
	await expect(pin).not.toHaveAttribute("data-hpp-note-anchor-direction");
	await expect(pin).not.toHaveAttribute("data-hpp-linked-highlight-direction");
	await expect(pin).toHaveAttribute("data-icon", "sticky-note");
});

for (const { width, dark } of [{ width: 600, dark: false }, { width: 320, dark: true }]) {
test(`long-document pin groups preserve visible pins and proportional direction caps at ${width}px`, async ({ page }, testInfo) => {
	await page.setViewportSize({ width, height: 720 });
	await mountDistantLinkedNote(page);
	await page.evaluate((value) => window.htmlEditorFlow.setNoteTheme(value), dark);
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		const prototype = doc.querySelector("single-file-note")!.cloneNode(true) as HTMLElement;
		doc.body.replaceChildren();
		doc.body.style.cssText = "margin:0;height:5000px";
		for (let index = 0; index < 64; index++) {
			const id = String(index + 1);
			const anchor = doc.createElement("p");
			anchor.id = `anchor-${id}`;
			anchor.textContent = `Anchor ${id}`;
			const top = index < 50 ? 100 + index * 10 : index < 54 ? 1700 + (index - 50) * 40 : 4000 + (index - 54) * 10;
			anchor.style.cssText = `position:absolute;top:${top}px;margin:0`;
			anchor.setAttribute("data-single-file-note-refs", id);
			const note = prototype.cloneNode(true) as HTMLElement;
			note.dataset.noteId = id;
			const textarea = note.querySelector<HTMLTemplateElement>("template")!.content.querySelector("textarea")!;
			textarea.textContent = `Grouped note ${id}`;
			doc.body.append(anchor, note);
		}
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollTo(0, 1500));
	const groups = page.locator(".hpp-note-pin-group");
	await expect(groups).toHaveCount(2);
	const state = await page.locator(".hpp-note-margin").evaluate((margin) => {
		const pins = Array.from(margin.querySelectorAll<HTMLElement>(".hpp-note-pin:not([hidden])"));
		const ordinary = pins.filter((pin) => !pin.classList.contains("hpp-note-pin-group"));
		const count = (direction: string) => ordinary.filter((pin) => pin.getAttribute("data-hpp-note-anchor-direction") === direction).length;
		const group = (direction: string) => Number(margin.querySelector<HTMLElement>(`.hpp-note-pin-group[data-direction="${direction}"]`)?.dataset.count);
		const rects = pins.map((pin) => pin.getBoundingClientRect()).sort((a, b) => a.top - b.top);
		return {
			cap: Math.floor(margin.clientHeight / 30 / 3), above: count("above"), below: count("below"),
			hiddenAbove: group("above"), hiddenBelow: group("below"),
			current: ordinary.filter((pin) => !pin.hasAttribute("data-hpp-note-anchor-direction")).map((pin) => pin.dataset.noteId),
			overlap: rects.slice(1).some((rect, index) => rect.top < rects[index].bottom),
		};
	});
	expect(state.above + 1).toBeLessThanOrEqual(state.cap);
	expect(state.below + 1).toBeLessThanOrEqual(state.cap);
	expect(state.above + state.hiddenAbove).toBe(50);
	expect(state.below + state.hiddenBelow).toBe(10);
	expect(Math.abs(state.above - (state.above + state.below) * 50 / 60)).toBeLessThanOrEqual(1);
	expect(state.current.sort()).toEqual(["51", "52", "53", "54"]);
	expect(state.overlap).toBe(false);
	await expect(page.locator(".hpp-note-pin[data-note-id][hidden]").first()).toBeHidden();
	await expect(page.locator(".hpp-note-pin:visible")).toHaveCount(state.above + state.below + 6);
	await page.screenshot({ path: testInfo.outputPath("long-document-groups.png") });
	await page.locator('.hpp-note-pin-group[data-direction="above"]').click();
	const choices = await page.evaluate(() => window.htmlEditorFlow.menuTitles());
	expect(choices).toHaveLength(state.hiddenAbove);
	await page.evaluate((title) => window.htmlEditorFlow.clickMenuItem(title), choices[0]);
	await expect(frame.locator("single-file-note textarea:visible")).toBeFocused();
	await expect.poll(() => frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY)).toBeLessThan(600);
});
}

for (const { width, zoom, dark } of [{ width: 600, zoom: 100, dark: false }, { width: 320, zoom: 130, dark: true }]) {
test(`off-screen note pins follow note position rather than creation order and never overlap at ${width}px and ${zoom}% zoom`, async ({ page }, testInfo) => {
	await page.setViewportSize({ width, height: 720 });
	const source = `<html><head><style>body{margin:0;height:2800px}p{position:absolute;margin:0}#above{top:100px}#below{top:2200px}#below2{top:2300px}#marks{top:1000px}</style></head><body><p id="above">Above</p><p id="below">Below</p><p id="below2">Below again</p><p id="marks">${[1, 2, 3, 4].map((id) => `<span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="${id}">Linked ${id}</span>`).join(" ")}</p></body></html>`;
	await mountHighlightFixture(page, source);
	await page.evaluate((value) => window.htmlEditorFlow.setNoteTheme(value), dark);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	for (const id of [4, 3, 2, 1]) {
		await frame.locator(`[data-singlefile-highlight-id="${id}"]`).click();
		await startNotePlacement(page);
		await expect(frame.locator("single-file-note")).toHaveCount(5 - id);
		await expect(frame.locator("single-file-note").last().locator("textarea")).toBeFocused();
		await frame.locator("single-file-note").last().locator("header").press("Enter");
		await expect(page.locator(`.hpp-note-pin[data-note-id="${5 - id}"]`)).toBeVisible();
	}
	await expect.poll(() => page.evaluate(() => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		return Array.from(doc.querySelectorAll<HTMLTemplateElement>("single-file-note template"))
			.filter((template) => template.content.querySelector(".note-collapsed")).length;
	})).toBe(4);
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		doc.querySelectorAll("[data-single-file-note-refs]").forEach((element) => element.removeAttribute("data-single-file-note-refs"));
		doc.querySelector("#above")!.setAttribute("data-single-file-note-refs", "3");
		doc.querySelector("#below")!.setAttribute("data-single-file-note-refs", "1 2");
		doc.querySelector("#below2")!.setAttribute("data-single-file-note-refs", "4");
		for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
			host.dataset.noteOffsetX = "20";
			host.dataset.noteOffsetY = host.dataset.noteId === "2" ? "-2100" : "0";
		}
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await expect(frame.locator('single-file-note[data-note-id="2"]')).toHaveAttribute("data-note-offset-y", "-2100");
	await page.evaluate((value) => window.htmlEditorFlow.setZoom(value), zoom);
	await frame.locator("html").evaluate((root, value) => root.ownerDocument.defaultView!.scrollTo(0, 900 * value / 100), zoom);
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toBeInViewport();
	const bounds = await page.locator("iframe:not(.hpp-frame-pending)").boundingBox();
	await expect.poll(() => page.locator('.hpp-note-pin[data-note-id="2"]').boundingBox().then((rect) => rect!.y))
		.toBeLessThan(bounds!.y + 60);
	await expect.poll(() => page.locator('.hpp-note-pin[data-note-id="3"]').boundingBox().then((rect) => rect!.y))
		.toBeLessThan(bounds!.y + 60);
	await expect(page.locator(".hpp-note-pin")).toHaveCount(4);
	const pins = await page.locator(".hpp-note-pin").evaluateAll((elements) => elements.map((element) => ({
		id: element.getAttribute("data-note-id"), top: element.getBoundingClientRect().top, bottom: element.getBoundingClientRect().bottom,
	})).sort((a, b) => a.top - b.top));
	expect(pins.slice(0, 2).map(({ id }) => id)).toEqual(["2", "3"]);
	expect(pins.slice(2).map(({ id }) => id)).toEqual(["1", "4"]);
	expect(pins[2].top).toBeGreaterThan(bounds!.y + bounds!.height - 64);
	for (let index = 1; index < pins.length; index++) expect(pins[index].top).toBeGreaterThanOrEqual(pins[index - 1].bottom + 3);
	for (const id of [1, 2, 3, 4]) {
		await frame.locator(`[data-singlefile-highlight-id="${id}"]`).click();
		const pin = page.locator(`.hpp-note-pin[data-note-id="${5 - id}"]`);
		expect(await pin.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
		expect(await pin.evaluate((element) => {
			const rect = element.getBoundingClientRect();
			return element.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest(".hpp-note-pin") === element;
		})).toBe(true);
	}
	await page.screenshot({ path: testInfo.outputPath("ordered-margin-pins.png"), animations: "allow" });
});
}

test("crowded note margins scroll a flashing pin into view without scrolling the snapshot", async ({ page }, testInfo) => {
	const source = `<html><head><style>body{margin:0;height:2400px}</style></head><body><p>${Array.from({ length: 32 }, (_, index) => `<span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="${index + 1}">Link ${index + 1}</span>`).join(" ")}</p></body></html>`;
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		const original = doc.querySelector<HTMLElement>("single-file-note")!;
		doc.querySelectorAll("[data-single-file-note-refs]").forEach((element) => element.removeAttribute("data-single-file-note-refs"));
		const ids = Array.from({ length: 32 }, (_, index) => String(index + 1));
		doc.documentElement.setAttribute("data-single-file-note-refs", ids.join(" "));
		for (const id of ids) {
			const host = original.cloneNode(true) as HTMLElement;
			host.dataset.noteId = id;
			host.dataset.hppHighlightId = id;
			delete host.dataset.noteOffsetX;
			delete host.dataset.noteOffsetY;
			const shadow = host.querySelector<HTMLTemplateElement>("template")!.content;
			shadow.querySelector(".note")!.classList.add("note-collapsed");
			shadow.querySelector("blockquote")!.setAttribute("cite",
				`https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="${id}"])`);
			doc.body.append(host);
		}
		original.remove();
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await expect(page.locator(".hpp-note-pin")).toHaveCount(32);
	await expect(page.locator(".hpp-note-margin")).toHaveClass(/hpp-note-margin-scrollable/);
	await page.mouse.move(700, 450);
	await page.waitForTimeout(2100);
	const scroll = await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY);
	await frame.locator('[data-singlefile-highlight-id="32"]').click();
	const pin = page.locator('.hpp-note-pin[data-note-id="32"]');
	await expect(pin).toBeInViewport();
	expect(await pin.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return element.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest(".hpp-note-pin") === element;
	})).toBe(true);
	expect(await pin.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
	expect(await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY)).toBe(scroll);
	const positions = await page.locator(".hpp-note-pin").evaluateAll((elements) =>
		elements.map((element) => ({ top: (element as HTMLElement).offsetTop, height: (element as HTMLElement).offsetHeight }))
			.sort((a, b) => a.top - b.top));
	for (let index = 1; index < positions.length; index++) expect(positions[index].top).toBeGreaterThanOrEqual(positions[index - 1].top + positions[index - 1].height + 3);
	await page.screenshot({ path: testInfo.outputPath("scrollable-margin.png"), animations: "allow" });
});

test("distant linked margin pins flash on every click and survive snapshot replacement", async ({ page }, testInfo) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await mountDistantLinkedNote(page);
	await page.mouse.move(0, 0);
	await page.waitForTimeout(2100);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	const before = await pin.screenshot({ animations: "allow" });
	for (let count = 0; count < 3; count++) {
		await frame.locator('[data-singlefile-highlight-id="1"]').click();
		expect(await pin.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
		await page.waitForTimeout(250);
	}
	await page.mouse.move(700, 450);
	await frame.locator("html").evaluate((root) => root.setAttribute("data-test-frame", "original"));
	await page.evaluate(async () => {
		await window.htmlEditorFlow.saveNote("An updated note preview with more text");
	});
	await expect(frame.locator("html")).not.toHaveAttribute("data-test-frame", "original");
	await expect(frame.locator("single-file-note textarea")).toHaveValue("An updated note preview with more text");
	await expect(pin).toBeVisible();
	expect(await pin.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
	expect((await pin.screenshot({ animations: "allow" })).equals(before)).toBe(false);
	await page.screenshot({ path: testInfo.outputPath("linked-pin-flash.png"), animations: "allow" });
});

for (const mode of ["none", "highlight", "note", "both"] as const) {
test(`hover previews linked notes without scrolling or writing in ${mode} mode`, async ({ page }) => {
	await mountDistantLinkedNote(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toHaveAttribute("aria-description", "A helpful note preview with more text");
	await page.evaluate((value) => window.htmlEditorFlow.setNoteFlash(value), mode);
	await page.mouse.move(0, 0);
	await page.waitForTimeout(2100);
	const baseline = await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }));
	const scroll = await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY);
	await frame.locator('[data-singlefile-highlight-id="1"]').hover();
	expect(await pin.evaluate((element) => element.getAnimations().length > 0)).toBe(mode === "note" || mode === "both");
	await pin.hover();
	await page.waitForTimeout(150);
	await expect(frame.locator("[data-hpp-highlight-flash] rect"))
		.toHaveCount(mode === "highlight" || mode === "both" ? 1 : 0);
	await page.waitForTimeout(2200);
	await expect(frame.locator("[data-hpp-highlight-flash] rect"))
		.toHaveCount(mode === "highlight" || mode === "both" ? 1 : 0);
	if (mode === "highlight" || mode === "both") {
		await expect(frame.locator("[data-hpp-highlight-flash] svg")).toHaveCSS("opacity", "1");
		expect(await frame.locator("[data-hpp-highlight-flash] svg").evaluate((svg) => svg.getAnimations().length)).toBe(0);
	}
	await page.mouse.move(0, 0);
	await expect(frame.locator("[data-hpp-highlight-flash]")).toHaveCount(0);
	expect(await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY)).toBe(scroll);
	expect(await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }))).toEqual(baseline);
});
}

test("opening a distant margin note preserves its return jump after saving", async ({ page }, testInfo) => {
	await mountDistantLinkedNote(page);
	const writes = await page.evaluate(() => window.htmlEditorFlow.writes());
	await page.locator('.hpp-note-pin[data-note-id="1"]').click();
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBeGreaterThan(writes);
	await page.mouse.move(700, 450);
	await frame.locator("html").evaluate((root) => root.setAttribute("data-test-frame", "original"));
	await page.evaluate(async () => {
		await window.htmlEditorFlow.saveNote("An updated note preview with more text");
	});
	await expect(frame.locator("html")).not.toHaveAttribute("data-test-frame", "original");
	await expect(frame.locator("single-file-note textarea")).toHaveValue("An updated note preview with more text");
	const button = frame.getByRole("button", { name: "Show linked highlight", exact: true });
	await expect(button).toBeVisible();
	expect(await button.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		return rect.top >= -1 && rect.bottom <= element.ownerDocument.defaultView!.innerHeight + 1;
	})).toBe(true);
	await page.screenshot({ path: testInfo.outputPath("linked-note-navigation.png") });
	await button.click();
	await expect.poll(() => frame.locator('[data-singlefile-highlight-id="1"]').evaluate((element) => {
		const rect = element.getBoundingClientRect();
		const win = element.ownerDocument.defaultView!;
		return rect.top >= -1 && rect.bottom <= win.innerHeight + 1;
	})).toBe(true);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).not.toContain("hpp-show-linked-highlight");
});

for (const { color, background, dark } of [
	{ color: "green", background: "rgb(147, 239, 141)", dark: false },
	{ color: "yellow", background: "rgb(255, 255, 123)", dark: false },
	{ color: "yellow", background: "rgb(255, 255, 123)", dark: true },
]) {
test(`note-linked highlight outlines use one padded ${color} box at 50% zoom in ${dark ? "dark" : "light"} theme`, async ({ page }, testInfo) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	const source = `<html><head><style>body{margin:0}.single-file-highlight-${color}{background-color:${background}!important;color:black!important}article{margin-left:24px;width:520px;font:28px/1.3 Georgia,serif}</style></head><body><article><p><span class="single-file-highlight single-file-highlight-${color}" data-singlefile-highlight-id="1">A longer saved note highlight should wrap naturally across several lines while its full text remains visible</span> <span class="single-file-highlight single-file-highlight-${color}" data-singlefile-highlight-id="1">including the final word and punctuation without clipping at the far right.</span></p></article></body></html>`;
	await mountHighlightFixture(page, source);
	await page.evaluate((value) => window.htmlEditorFlow.setNoteTheme(value), dark);
	await page.evaluate(() => window.htmlEditorFlow.setZoom(50));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await startNotePlacement(page);
	await page.evaluate(async () => {
		window.htmlEditorFlow.setExternalSource(window.htmlEditorFlow.source.replace(' data-hpp-highlight-id="1"', ""));
		await window.htmlEditorFlow.refresh();
	});
	await frame.getByRole("button", { name: "Collapse note to margin" }).click();
	const outline = frame.locator("[data-hpp-highlight-flash]");
	const assertSingleOutline = async () => {
		await expect(outline.locator("rect")).toHaveCount(1);
		const box = await outline.evaluate((host) => {
			const win = host.ownerDocument.defaultView!;
			const rect = host.shadowRoot!.querySelector("svg rect")!;
			const marks = Array.from(host.ownerDocument.querySelectorAll<HTMLElement>(
				'[data-singlefile-highlight-id="1"]',
			));
			const markRects = marks.flatMap((mark) => Array.from(mark.getClientRects()))
				.filter((item) => item.width > 0 && item.height > 0);
			const bounds = rect.getBoundingClientRect();
			return {
				left: bounds.left,
				top: bounds.top,
				right: bounds.right,
				bottom: bounds.bottom,
				markLeft: Math.min(...markRects.map((item) => item.left)),
				markTop: Math.min(...markRects.map((item) => item.top)),
				markRight: Math.max(...markRects.map((item) => item.right)),
				markBottom: Math.max(...markRects.map((item) => item.bottom)),
				stroke: win.getComputedStyle(rect).stroke,
				strokeWidth: win.getComputedStyle(rect).strokeWidth,
				backgrounds: marks.map((mark) => win.getComputedStyle(mark).backgroundColor),
				markOutlines: marks.map((mark) => win.getComputedStyle(mark).outlineStyle),
				fragmentCount: markRects.length,
				fill: win.getComputedStyle(rect).fill,
				markers: host.shadowRoot!.querySelectorAll(".marker").length,
				hasTextHighlight: (win.CSS.highlights as HighlightRegistry & { has(name: string): boolean })
					.has("hpp-flash-green"),
			};
		});
		expect(box.left).toBeLessThan(box.markLeft);
		expect(box.top).toBeLessThan(box.markTop);
		expect(box.right).toBeGreaterThan(box.markRight);
		expect(box.bottom).toBeGreaterThan(box.markBottom);
		expect(box.stroke).toBe(background);
		expect(box.strokeWidth).toBe("3px");
		expect(box.fragmentCount).toBeGreaterThan(2);
		expect(box.backgrounds).toEqual([background, background]);
		expect(box.markOutlines, "individual marks must not draw an outline during the flash").toEqual(["none", "none"]);
		expect(box.fill).toBe("none");
		expect(box.markers).toBe(0);
		expect(box.hasTextHighlight).toBe(false);
	};
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await page.mouse.move(700, 450);
	await expect(outline).toHaveCount(0);
	await pin.hover();
	await assertSingleOutline();
	await page.waitForTimeout(2200);
	await assertSingleOutline();
	await page.screenshot({ path: testInfo.outputPath("persistent-pin-outline.png") });
	await page.mouse.move(700, 450);
	await expect(outline).toHaveCount(0);
	await expect(frame.locator('[data-singlefile-highlight-id="1"]').first()).toHaveCSS("outline-style", "none");
	await page.mouse.move(700, 450);
	await page.keyboard.press("Tab");
	await pin.focus();
	await expect(pin).toBeFocused();
	await assertSingleOutline();
	await page.evaluate(() => window.htmlEditorFlow.navigateNote("1"));
	await expect(frame.locator("single-file-note .note")).toBeVisible();
	await assertSingleOutline();
	await frame.getByRole("button", { name: "Show linked highlight", exact: true }).click();
	await assertSingleOutline();
	await expect.poll(() => frame.locator('[data-singlefile-highlight-id="1"]').first()
		.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(background);
});
}

test("Go to highlight keeps its enclosing box visible beyond two seconds and then clears it", async ({ page }) => {
	await mountDistantLinkedNote(page);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await pin.click({ button: "right" });
	await page.mouse.move(0, 0);
	const before = await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }));
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Go to highlight"));
	const outline = frame.locator("[data-hpp-highlight-flash]");
	await expect(outline.locator("rect")).toHaveCount(1);
	const animationDuration = await outline.locator("svg").evaluate((svg) =>
		svg.getAnimations()[0]?.effect?.getComputedTiming().duration);
	expect(animationDuration).toBe(3500);
	await expect(outline.locator("rect")).toHaveCSS("stroke-width", "3px");
	await page.waitForTimeout(2300);
	await expect(outline.locator("rect")).toHaveCount(1);
	expect(await outline.locator("svg").evaluate((svg) =>
		Number(svg.ownerDocument.defaultView!.getComputedStyle(svg).opacity))).toBeGreaterThan(0.05);
	await expect(outline).toHaveCount(0);
	expect(await page.evaluate(() => ({ source: window.htmlEditorFlow.source, writes: window.htmlEditorFlow.writes() }))).toEqual(before);
});

test("highlight jumps flash with one enclosing outline instead of word boxes", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "no-preference" });
	const source = '<html><head><style>body{margin:0}.single-file-highlight-green{background-color:#93ef8d!important;color:black!important}article{width:190px;font:28px/1.3 Georgia,serif}</style></head><body><article><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Nvidia</span> <span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">CEO</span> <span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Jenson</span> <span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Huang</span></article></body></html>';
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const flash = frame.locator(".commons-link-flash");
	await expect(flash.locator("path.commons-target-outline")).toHaveCount(1);
	const state = await flash.evaluate((svg) => {
		const doc = svg.ownerDocument;
		const win = doc.defaultView!;
		const animation = svg.getAnimations()[0];
		if (!animation?.effect) throw new Error("The enclosing highlight outline is not animated.");
		const duration = Number(animation.effect.getComputedTiming().endTime);
		animation.pause();
		const opacityAt = (time: number) => {
			animation.currentTime = time;
			return Number(win.getComputedStyle(svg).opacity);
		};
		const mark = doc.querySelector<HTMLElement>(".single-file-highlight")!;
		const marks = Array.from(doc.querySelectorAll<HTMLElement>(".single-file-highlight"));
		const outline = svg.querySelector("path.commons-target-outline")!.getBoundingClientRect();
		const registry = win.CSS.highlights as HighlightRegistry & { has(name: string): boolean };
		return {
			visibleMarks: marks.reduce((count, element) => count + element.getClientRects().length, 0),
			enclosed: marks.every((element) => Array.from(element.getClientRects()).every((rect) =>
				rect.left >= outline.left - 1 && rect.right <= outline.right + 1 && rect.top >= outline.top - 1 && rect.bottom <= outline.bottom + 1)),
			paths: svg.querySelectorAll("path").length,
			textHighlight: registry.has("hpp-flash-green"),
			peakOpacity: opacityAt(100),
			holdOpacity: opacityAt(duration * 0.6),
			lateOpacity: opacityAt(duration - 1),
			background: win.getComputedStyle(mark).backgroundColor,
		};
	});
	expect(state.visibleMarks).toBeGreaterThan(1);
	expect(state.enclosed, "one outline encloses every wrapped highlight fragment").toBe(true);
	expect(state.textHighlight).toBe(false);
	expect(state.peakOpacity).toBeGreaterThan(0.9);
	expect(state.holdOpacity, "the arrival flash holds before fading").toBeGreaterThan(0.9);
	expect(state.lateOpacity, "painted outline opacity must fall at the end").toBeLessThan(0.2);
	expect(state.background).toBe("rgb(147, 239, 141)");
	await flash.evaluate((svg) => svg.getAnimations()[0]?.play());
	await expect(flash).toHaveCount(0);
});

test("linked note flash remains visible in the dark theme and fades normally", async ({ page }) => {
	const source = '<html><head><style>body{margin:0}article{margin-left:280px;width:280px}</style></head><body><article><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p></article></body></html>';
	await mountHighlightFixture(page, source);
	await page.evaluate(() => window.htmlEditorFlow.setNoteTheme(true));
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	await mark.click();
	await startNotePlacement(page);
	const panel = frame.locator("single-file-note .note");
	await page.waitForTimeout(900);
	const before = await panel.screenshot({ animations: "allow" });
	await mark.click();
	const early = await panel.evaluate((element) => getComputedStyle(element).outlineColor);
	expect((await panel.screenshot({ animations: "allow" })).equals(before)).toBe(false);
	await page.waitForTimeout(1500);
	const late = await panel.evaluate((element) => getComputedStyle(element).outlineColor);
	expect(late).not.toBe(early);
	await expect.poll(() => panel.evaluate((element) => element.getAnimations().length)).toBe(0);
});

for (const zoom of [100, 130]) {
for (const destination of ["highlight", "note"] as const) {
test(`opening a linked ${destination} pans to show both items at ${zoom}% zoom`, async ({ page }) => {
	const source = '<html><head><style>body{margin:0;width:1800px;height:2000px}p{position:absolute;left:1000px;top:900px;margin:0}</style></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	const mark = frame.locator('[data-singlefile-highlight-id="1"]');
	await mark.click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note .note")).toBeVisible();
	await page.evaluate(async (percent) => {
		await window.htmlEditorFlow.moveNote(220, -400);
		window.htmlEditorFlow.setZoom(percent);
	}, zoom);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) =>
		(element as HTMLIFrameElement).contentWindow!.scrollTo(0, 0));
	await page.evaluate((target) => {
		if (target === "highlight") window.htmlEditorFlow.navigateHighlight("1");
		else window.htmlEditorFlow.navigateNote("1");
	}, destination);
	await page.waitForTimeout(1000);
	const visible = await frame.locator("html").evaluate((root) => {
		const doc = root.ownerDocument;
		const win = doc.defaultView!;
		const mark = doc.querySelector(".single-file-highlight")!.getBoundingClientRect();
		const note = doc.querySelector("single-file-note")!.shadowRoot!.querySelector(".note")!.getBoundingClientRect();
		const within = (rect: DOMRect) => rect.left >= -0.5 && rect.top >= -0.5 &&
			rect.right <= win.innerWidth + 0.5 && rect.bottom <= win.innerHeight + 0.5;
		return { mark: within(mark), note: within(note),
			fits: Math.max(mark.right, note.right) - Math.min(mark.left, note.left) <= win.innerWidth &&
				Math.max(mark.bottom, note.bottom) - Math.min(mark.top, note.top) <= win.innerHeight,
			markRect: mark.toJSON(), noteRect: note.toJSON(),
			viewport: { width: win.innerWidth, height: win.innerHeight, x: win.scrollX, y: win.scrollY } };
	});
	expect(visible.fits, `Fixture must actually fit: ${JSON.stringify(visible)}`).toBe(true);
	expect(visible.mark && visible.note, `Both linked items must fit in the viewport: ${JSON.stringify(visible)}`).toBe(true);
});
}
}

test("linked highlight navigation also scrolls a nested page container", async ({ page }) => {
	const source = '<html><head><style>body{margin:0;width:1800px;height:2000px}#scroller{position:absolute;left:800px;top:800px;width:250px;height:180px;overflow:auto}#content{width:500px;height:700px;position:relative}p{position:absolute;left:300px;top:400px;margin:0}</style></head><body><div id="scroller"><div id="content"><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p></div></div></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await expect(frame.locator("single-file-note .note")).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.moveNote(120, -140));
	await frame.locator("#scroller").evaluate((scroller) => {
		scroller.scrollTo(0, 0);
		scroller.ownerDocument.defaultView!.scrollTo(0, 0);
	});
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	await page.waitForTimeout(1000);
	const result = await frame.locator("html").evaluate((root) => {
		const doc = root.ownerDocument;
		const win = doc.defaultView!;
		const mark = doc.querySelector(".single-file-highlight")!.getBoundingClientRect();
		const scroller = doc.querySelector("#scroller")!.getBoundingClientRect();
		const note = doc.querySelector("single-file-note")!.shadowRoot!.querySelector(".note")!.getBoundingClientRect();
		const inViewport = (rect: DOMRect) => rect.left >= -1 && rect.top >= -1 &&
			rect.right <= win.innerWidth + 1 && rect.bottom <= win.innerHeight + 1;
		return { mark: inViewport(mark), note: inViewport(note),
			inScroller: mark.left >= scroller.left - 1 && mark.right <= scroller.right + 1 &&
				mark.top >= scroller.top - 1 && mark.bottom <= scroller.bottom + 1 };
	});
	expect(result).toEqual({ mark: true, note: true, inScroller: true });
});

test("opening a highlight reveals its collapsed linked note in the margin after scrolling", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	const source = '<html><head><style>body{margin:0;width:1800px;height:2000px}p{position:absolute;margin:0}#anchor{left:40px;top:400px}#mark{left:1000px;top:900px}</style></head><body><p id="anchor">Other anchor</p><p id="mark"><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p></body></html>';
	await mountHighlightFixture(page, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	await frame.locator('[data-singlefile-highlight-id="1"]').click();
	await startNotePlacement(page);
	await frame.getByRole("button", { name: "Collapse note to margin" }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-collapsed");
	await page.evaluate(async () => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		doc.querySelector('[data-singlefile-highlight-id="1"]')!.removeAttribute("data-single-file-note-refs");
		doc.querySelector("#anchor")!.setAttribute("data-single-file-note-refs", "1");
		window.htmlEditorFlow.setExternalSource(doc.documentElement.outerHTML);
		await window.htmlEditorFlow.refresh();
	});
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) =>
		(element as HTMLIFrameElement).contentWindow!.scrollTo(0, 0));
	await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await expect(pin).toBeVisible();
	await expect.poll(() => pin.evaluate((element) => element.getAnimations().length)).toBeGreaterThan(0);
	const visible = await frame.locator('[data-singlefile-highlight-id="1"]').evaluate((element) => {
		const rect = element.getBoundingClientRect();
		const win = element.ownerDocument.defaultView!;
		return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: win.innerWidth, height: win.innerHeight };
	});
	expect(visible.left).toBeGreaterThanOrEqual(-1);
	expect(visible.right).toBeLessThanOrEqual(visible.width + 1);
	expect(visible.top).toBeGreaterThanOrEqual(-1);
	expect(visible.bottom).toBeLessThanOrEqual(visible.height + 1);
});

for (const destination of ["highlight", "note"] as const) {
	test(`when linked items cannot fit, opening the ${destination} keeps it visible`, async ({ page }) => {
		const source = '<html><head><style>body{margin:0;width:1800px;height:2200px}p{position:absolute;left:1000px;top:1200px;margin:0}</style></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p></body></html>';
		await mountHighlightFixture(page, source);
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		await page.evaluate(() => window.htmlEditorFlow.navigateHighlight("1"));
		await frame.locator('[data-singlefile-highlight-id="1"]').click();
		await startNotePlacement(page);
		await expect(frame.locator("single-file-note .note")).toBeVisible();
		await page.evaluate(() => window.htmlEditorFlow.moveNote(100, -1000));
		await page.evaluate((target) => {
			if (target === "highlight") window.htmlEditorFlow.navigateHighlight("1");
			else window.htmlEditorFlow.navigateNote("1");
		}, destination);
		await page.waitForTimeout(1000);
		const result = await frame.locator("html").evaluate((root) => {
			const doc = root.ownerDocument;
			const win = doc.defaultView!;
			const mark = doc.querySelector(".single-file-highlight")!.getBoundingClientRect();
			const note = doc.querySelector("single-file-note")!.shadowRoot!.querySelector(".note")!.getBoundingClientRect();
			const within = (rect: DOMRect) => rect.left >= -1 && rect.top >= -1 &&
				rect.right <= win.innerWidth + 1 && rect.bottom <= win.innerHeight + 1;
			return { mark: within(mark), note: within(note), height: win.innerHeight,
				span: Math.max(mark.bottom, note.bottom) - Math.min(mark.top, note.top),
				markRect: mark.toJSON(), noteRect: note.toJSON(), width: win.innerWidth };
		});
		expect(result.span).toBeGreaterThan(result.height);
		expect(destination === "highlight" ? result.mark : result.note, JSON.stringify(result)).toBe(true);
	});
}

for (const action of ["context menu", "keyboard"] as const) {
	test(`${action} handles a legacy note's highlight association`, async ({ page }) => {
		const source = '<html><head></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">First highlight</span></p><p id="other">Another paragraph</p></body></html>';
		await mountHighlightFixture(page, source);
		const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
		await frame.locator('[data-singlefile-highlight-id="1"]').click();
		await startNotePlacement(page);
		await expect(frame.locator("single-file-note textarea")).toBeVisible();
		await page.evaluate(async () => {
			window.htmlEditorFlow.setExternalSource(window.htmlEditorFlow.source.replace(' data-hpp-highlight-id="1"', ""));
			await window.htmlEditorFlow.refresh();
		});
		if (action === "context menu") {
			await frame.locator("single-file-note header").click({ button: "right" });
			await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Move note"));
			await frame.locator("#other").click();
		} else {
			await frame.getByRole("button", { name: "Move or collapse note" }).press("m");
			await page.keyboard.press("ArrowDown");
			await page.keyboard.press("Enter");
			await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
				.toContain('<p id="other" data-single-file-note-refs="1">');
		}
		await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
			.not.toContain('data-hpp-highlight-id="1"');
		await page.evaluate(() => window.htmlEditorFlow.refresh());
		await frame.getByRole("button", { name: "Move or collapse note" }).press("Enter");
		await frame.locator('[data-singlefile-highlight-id="1"]').click();
		await expect(page.locator('.hpp-top-toolbar [data-action="note"]')).toBeVisible();
		await expect(frame.locator("single-file-note .note")).toHaveClass(/note-green/);
		await expect(frame.locator("single-file-note .hpp-note-category-chip"))
			.toHaveAttribute("aria-label", "Change note category; currently Green");
		await expect(page.locator('.hpp-note-pin[data-note-id="1"]'))
			.toHaveAttribute("aria-label", "Open note on paragraph");
	});
}

test("pen double-click highlights the word using the armed swatch", async ({ page }) => {
	await mountHighlightFixture(page, "<html><head></head><body><p>Choose this word</p></body></html>", true);
	await page.locator('.hpp-highlight-slot[data-highlight-color="blue"]').click();
	await page.frameLocator("iframe").locator("p").dblclick({ position: { x: 20, y: 8 } });
	const mark = page.frameLocator("iframe:not(.hpp-frame-pending)").locator(".single-file-highlight-blue");
	await expect(mark).toHaveText("Choose");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toContain("single-file-highlight-blue");
});

for (const dark of [false, true]) {
test(`note controls fit without clipping and pens have no button boxes in ${dark ? "dark" : "light"} theme`, async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 348, height: 440 });
	await mountHighlightFixture(page, "<html><head></head><body><p>Paragraph note</p></body></html>", true);
	await page.addStyleTag({ content: "button:not(.clickable-icon) { box-shadow: 0 1px 2px #888; }" });
	await page.evaluate((enabled) => window.htmlEditorFlow.setNoteTheme(enabled), dark);
	await page.evaluate(() => window.htmlEditorFlow.setGreenLabel("A long category label that should truncate"));
	await toggleHighlightMode(page, "green");
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const header = frame.locator("single-file-note header");
	const layout = await header.evaluate((element) => {
		const bounds = element.getBoundingClientRect();
		const controls = Array.from(element.children).map((child) => child.getBoundingClientRect());
		return { contained: controls.every((box) => box.left >= bounds.left - 1 && box.right <= bounds.right + 1),
			overlap: controls.some((box, index) => controls.slice(index + 1).some((other) =>
				Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1)),
			font: getComputedStyle(element).fontFamily };
	});
	expect(layout.contained).toBe(true);
	expect(layout.overlap).toBe(false);
	expect(layout.font).not.toContain("Times");
	const swatches = page.locator(".hpp-highlight-slot");
	for (const swatch of await swatches.all()) {
		if (await swatch.getAttribute("aria-pressed") === "true") await expect(swatch).not.toHaveCSS("box-shadow", "none");
		else await expect(swatch).toHaveCSS("box-shadow", "none");
		await expect(swatch).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	}
	await frame.getByRole("button", { name: "Collapse note to margin" }).press("Enter");
	await expect(page.locator(".hpp-note-pin")).toBeFocused();
	await page.locator(".hpp-note-pin").press("Enter");
	await frame.getByRole("button", { name: "Move or collapse note" }).press("m");
	await page.keyboard.press("Escape");
	await page.screenshot({ path: testInfo.outputPath("note-controls.png") });
});
}

for (const target of ["p", "img"]) {
test(`reattached highlight notes initialize as standalone notes on ${target}`, async ({ page }) => {
	const source = '<html><head><style>p { margin: 20px; } #target { margin-top: 170px; width: 140px; height: 60px; }</style></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Linked text</span></p>' +
		(target === "img" ? '<img id="target" alt="Photo" src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'140\' height=\'60\'/%3E">' : '<p id="target">Other paragraph</p>') + '</body></html>';
	await mountHighlightFixture(page, source, true);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await frame.locator(".single-file-highlight").click();
	await startNotePlacement(page);
	const note = frame.locator("single-file-note");
	await expect(note.getByRole("button", { name: "Show linked highlight" })).toBeVisible();
	await note.locator("textarea").fill("Retain my text & color");
	await note.locator("textarea").press("Escape");
	await page.locator(".hpp-note-pin").press("Enter");
	await note.getByRole("button", { name: "Move or collapse note" }).press("m");
	await frame.locator("#target").click();
	await expect(note.locator("textarea")).toBeFocused();
	await expect(note.locator("textarea")).toHaveValue("Retain my text & color");
	await expect(note.locator(".note")).toHaveClass(/note-anchored/);
	await expect(note.locator(".note")).toHaveClass(/note-green/);
	await expect(note.getByRole("button", { name: "Show linked highlight" })).toHaveCount(0);
	await expect(note.locator(".hpp-note-category-chip")).toBeVisible();
	await expect(frame.locator("#target")).toHaveAttribute("data-single-file-note-refs", "1");
	const saved = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(saved).not.toContain("data-hpp-highlight-id");
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await expect(note.locator("textarea")).toHaveValue("Retain my text & color");
	await expect(note.locator(".hpp-note-category-chip")).toBeVisible();
	await note.getByRole("button", { name: "Collapse note to margin" }).press("Space");
	await expect(note.locator("textarea")).toBeHidden();
	await expect(page.locator(".hpp-note-pin")).toHaveAttribute("aria-label", `Open note on ${target === "img" ? "image" : "paragraph"}`);
	await expect(page.locator(".hpp-note-pin")).toBeFocused();
});
}

test("image context menu copies decoded image pixels and reports clipboard rejection", async ({ page }) => {
	const image = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8'%3E%3Cpath fill='red' d='M0 0h12v8H0z'/%3E%3C/svg%3E";
	await mountHighlightFixture(page, `<html><head></head><body><img src="${image}"></body></html>`, true);
	await page.evaluate(() => {
		Object.defineProperty(window, "ClipboardItem", { configurable: true, value: class {
			constructor(public data: Record<string, Blob>) {}
		} });
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
			async write(items: { data: Record<string, Blob> }[]) {
				const bitmap = await createImageBitmap(items[0].data["image/png"]);
				const canvas = document.createElement("canvas");
				canvas.width = bitmap.width;
				canvas.height = bitmap.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(bitmap, 0, 0);
				Reflect.set(window, "copiedPixels", { width: canvas.width, height: canvas.height,
					pixel: [...context.getImageData(0, 0, 1, 1).data] });
				bitmap.close();
			},
		} });
	});
	await page.frameLocator("iframe").locator("img").click({ button: "right" });
	expect(await page.evaluate(() => window.htmlEditorFlow.menuTitles())).toContain("Copy image");
	await page.evaluate(() => window.htmlEditorFlow.clickMenuItem("Copy image"));
	await expect.poll(() => page.evaluate(() => Reflect.get(window, "copiedPixels")))
		.toEqual({ width: 12, height: 8, pixel: [255, 0, 0, 255] });
	await page.evaluate(() => {
		Object.defineProperty(navigator, "clipboard", { value: { write: () => Promise.reject(new Error("Clipboard denied")) } });
		window.htmlEditorFlow.clickMenuItem("Copy image");
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.notices().join("\n"))).toContain("Clipboard denied");
});

test("new anchored notes stay visible and use SingleFile's collapse controls", async ({ page }) => {
	const source = '<html><head></head><body><p>same <b>text</b></p><div style="height:3000px"></div><p id="deep">Deep paragraph</p><div style="height:360px"></div></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((element) => { (element as HTMLElement).style.height = "360px"; });
	const scrollY = () => page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame) => (frame as HTMLIFrameElement).contentWindow!.scrollY);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame) =>
		(frame as HTMLIFrameElement).contentDocument!.querySelector("#deep")!.scrollIntoView());
	const originalScrollY = await scrollY();
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	await expect.poll(scrollY).toBe(originalScrollY);
	const boxes = await frame.locator("single-file-note .note").evaluateAll((panels) =>
		panels.map((panel) => { const rect = panel.getBoundingClientRect(); return { x: rect.x, y: rect.y }; }));
	for (const box of boxes) {
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.y).toBeLessThan(360);
	}
	await expect(frame.locator("#deep")).toHaveAttribute("data-single-file-note-refs", "1");
	const persisted = await page.evaluate(() => {
		const doc = new DOMParser().parseFromString(window.htmlEditorFlow.source, "text/html");
		const host = doc.querySelector<HTMLElement>("single-file-note")!;
		return [host.dataset.noteOffsetX, host.dataset.noteOffsetY];
	});
	expect(persisted).toEqual(["16", "0"]);

	const first = frame.locator("single-file-note").first();
	const header = first.getByRole("button", { name: "Move or collapse note" });
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await first.getByRole("button", { name: "Collapse note to margin" }).click();
	await expect(first.locator("header")).toHaveAttribute("aria-expanded", "false");
	await expect(pin).toBeVisible();
	await expect(first.locator("textarea")).toBeHidden();
	await pin.click();
	await expect(header).toHaveAttribute("aria-expanded", "true");
	await expect(first.locator("textarea")).toBeVisible();
	await header.focus();
	await page.keyboard.press("Enter");
	await expect(first.locator("header")).toHaveAttribute("aria-expanded", "false");
	await expect(first.locator("textarea")).toBeHidden();
	await expect(pin).toBeFocused();
	await pin.press("Enter");
	await expect(header).toHaveAttribute("aria-expanded", "true");
	await expect(first.locator("textarea")).toBeVisible();
	await first.locator(".note").evaluate((panel) => panel.classList.add("note-collapsed"));
	await expect(first.locator("header")).toHaveAttribute("aria-expanded", "false");
	await expect(pin).toBeVisible();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-collapsed");
});

test("notes cannot be dragged out of reach, and notes saved out of reach are brought back", async ({ page }) => {
	const source = '<html><head></head><body><p>same <b>text</b></p><div style="height:1000px"></div></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((element) => { (element as HTMLElement).style.height = "360px"; });
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const controlsBox = () => frame.locator("single-file-note header").evaluate((controls) => {
		const rect = controls.getBoundingClientRect();
		const win = controls.ownerDocument.defaultView!;
		return { left: rect.left + win.scrollX, top: rect.top + win.scrollY };
	});
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	const writes = await page.evaluate(() => window.htmlEditorFlow.writes());
	await header.evaluate((element) => {
		const doc = element.ownerDocument;
		const rect = element.getBoundingClientRect();
		const startX = rect.left + rect.width / 2;
		const startY = rect.top + rect.height / 2;
		const mouse = (type: string, clientX: number, clientY: number) =>
			new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
		element.dispatchEvent(mouse("mousedown", startX, startY));
		doc.documentElement.dispatchEvent(mouse("mousemove", 1, 1));
		doc.documentElement.dispatchEvent(mouse("mousemove", 1, 1));
	});
	await expect(frame.locator("single-file-note .note-moving")).toHaveCount(1);
	await header.evaluate((element) => {
		const doc = element.ownerDocument;
		const mouse = (type: string) =>
			new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 1, clientY: 1 });
		doc.dispatchEvent(mouse("mouseup"));
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBe(writes + 1);
	const dragged = await controlsBox();
	expect(dragged.left).toBeGreaterThanOrEqual(0);
	expect(dragged.top).toBeGreaterThanOrEqual(0);

	// A note saved above and left of the page, as older versions allowed.
	await page.evaluate(async () => {
		const saved = window.htmlEditorFlow.source
			.replace(/left: -?[\d.]+px; top: -?[\d.]+px;/, "left: -900px; top: -900px;")
			.replace(/data-note-offset-x="-?[\d.]+"/, 'data-note-offset-x="-900"')
			.replace(/data-note-offset-y="-?[\d.]+"/, 'data-note-offset-y="-900"');
		window.htmlEditorFlow.setExternalSource(saved);
		await window.htmlEditorFlow.refresh();
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("left: -900px; top: -900px;");
	const rescued = await controlsBox();
	expect(rescued.left).toBeGreaterThanOrEqual(0);
	expect(rescued.top).toBeGreaterThanOrEqual(0);
	await header.press("Enter");
	await expect(frame.locator("single-file-note header")).toHaveAttribute("aria-expanded", "false");
	await expect(page.locator('.hpp-note-pin[data-note-id="1"]')).toBeVisible();
});

test("dragging a note near the snapshot edge autoscrolls the iframe", async ({ page }) => {
	await page.setViewportSize({ width: 520, height: 480 });
	await page.setContent('<style>html,body{margin:0} iframe{width:100%;height:240px;border:0}</style><iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = '<html><head></head><body><p>Drag here</p><div style="height:1800px"></div></body></html>';
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await iframe.evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());

	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	const headerBox = await header.boundingBox();
	expect(headerBox).not.toBeNull();
	await header.evaluate((element) => {
		const doc = element.ownerDocument;
		const win = doc.defaultView!;
		const rect = element.getBoundingClientRect();
		const mouse = (type: string, clientX: number, clientY: number) =>
			new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
		element.dispatchEvent(mouse("mousedown", rect.left + rect.width / 2, rect.top + rect.height / 2));
		doc.documentElement.dispatchEvent(mouse("mousemove", win.innerWidth / 2, win.innerHeight - 12));
		doc.documentElement.dispatchEvent(mouse("mousemove", win.innerWidth / 2, win.innerHeight - 12));
	});
	const scrollY = () => iframe.evaluate((element) => (element as HTMLIFrameElement).contentWindow!.scrollY);
	await expect.poll(scrollY, { timeout: 3000 }).toBeGreaterThan(0);
	await iframe.evaluate((element) => {
		const frame = element as HTMLIFrameElement;
		frame.contentDocument!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: 0 }));
	});
});

test("undo requested while adding a note waits for its write and retains redo", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>Text</p></body></html>";
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").waitFor();
	await iframe.evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => {
		window.htmlEditorFlow.pauseNextWrite();
		void window.htmlEditorFlow.addNote();
	});
	await page.evaluate(() => window.htmlEditorFlow.waitUntilWritePaused());
	await page.evaluate(() => { void window.htmlEditorFlow.undo(); });
	await page.evaluate(() => window.htmlEditorFlow.resumeWrite());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.writes())).toBe(2);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	await expect(page.frameLocator("iframe:not(.hpp-frame-pending)").locator("single-file-note")).toHaveCount(1);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toContain("<single-file-note");
});

test("multiple note changes persist and undo as one reversible write", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>Two notes</p></body></html>";
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await iframe.evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note")).toHaveCount(2);
	const beforeMove = await page.evaluate(() => window.htmlEditorFlow.source);

	expect(await page.evaluate(() => window.htmlEditorFlow.moveMultipleNotes())).toBe(true);
	const afterMove = await page.evaluate(() => window.htmlEditorFlow.source);
	const noteOffsets = await page.evaluate((html) => {
		const moved = new DOMParser().parseFromString(html, "text/html");
		return Array.from(moved.querySelectorAll("single-file-note")).map((host) => [
			host.getAttribute("data-note-offset-x"), host.getAttribute("data-note-offset-y"),
		]);
	}, afterMove);
	expect(noteOffsets).toEqual([["120", "160"], ["160", "200"]]);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices()))
		.not.toContain("HTML++ could not save annotation changes: Multiple note changes cannot be mapped safely.");

	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toBe(beforeMove);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toBe(afterMove);
});

test("closed notes remain reopenable after another annotation is undone", async ({ page }, testInfo) => {
	const source = '<html><head></head><body><p><a href="https://example.test/">Link beneath note</a></p><p>same <b>text</b></p></body></html>';
	await mountHighlightFixture(page, source);
	await page.locator(".hpp-view").evaluate((element) => { (element as HTMLElement).style.height = "360px"; });
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const note = frame.locator("single-file-note");
	const header = note.getByRole("button", { name: "Move or collapse note" });
	const pin = page.locator('.hpp-note-pin[data-note-id="1"]');
	await header.press("Enter");
	await expect(pin).toBeVisible();
	await expect(note.locator("textarea")).toBeHidden();
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(pin).toBeVisible();
	await expect(note.locator("textarea")).toBeHidden();
	await page.evaluate(() => {
		window.htmlEditorFlow.pauseNextWrite();
		void window.htmlEditorFlow.undo();
	});
	await page.evaluate(() => window.htmlEditorFlow.waitUntilWritePaused());
	expect(await page.evaluate(() => window.htmlEditorFlow.notices())).toContain("Undoing snapshot edit...");
	expect(await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
	await page.evaluate(() => window.htmlEditorFlow.resumeWrite());
	await expect(pin).toBeVisible();
	await expect(note.locator("textarea")).toBeHidden();
	await expect(page.locator("iframe:not(.hpp-frame-pending)")).not.toHaveCSS("pointer-events", "none");
	for (const dark of [false, true]) {
		await page.evaluate((value) => window.htmlEditorFlow.setNoteTheme(value), dark);
		for (const width of [320, 760]) {
			await page.setViewportSize({ width, height: 440 });
			await page.screenshot({ path: testInfo.outputPath(`collapsed-note-${dark ? "dark" : "light"}-${width}.png`) });
			const bounds = await pin.boundingBox();
			expect(bounds).not.toBeNull();
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
		}
	}
	await pin.press("Enter");
	await expect(note.locator("textarea")).toBeVisible();
	await expect(note.locator("textarea")).toBeEditable();
});

test("double-clicking a linked highlight opens its backlink without leaving annotation actions open", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			cls?: string;
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			if (options.cls) element.className = options.cls;
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = '<p><span class="single-file-highlight" data-singlefile-highlight-id="1">linked text</span> <span class="single-file-highlight" data-singlefile-highlight-id="2">unlinked text</span></p>';
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	const linked = page.frameLocator("iframe:not(.hpp-frame-pending)").locator('[data-singlefile-highlight-id="1"]');
	await linked.waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.setBacklink());

	const actions = page.locator('.hpp-saved-highlight-actions .hpp-annotation-color[data-highlight-color="blue"]');
	await linked.click();
	await expect(actions).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.hideAnnotationActions());
	await linked.dblclick();
	expect(await page.evaluate(() => window.htmlEditorFlow.openedBacklinks())).toBe(1);
	await expect(actions).toBeHidden();

	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator('[data-singlefile-highlight-id="2"]').dblclick();
	await expect(actions).toBeVisible();
	expect(await page.evaluate(() => window.htmlEditorFlow.openedBacklinks())).toBe(1);
});

test("the guarded editor path saves and reloads annotation actions", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			cls?: string;
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			if (options.cls) element.className = options.cls;
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = '<!-- header --><html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>';
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	const externalCreationSource = source.replace("<!-- header -->", "<!-- external creation header -->");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.addHighlight();
	}, externalCreationSource);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2, { timeout: 1000 });
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalCreationSource);
	await page.evaluate(() => window.htmlEditorFlow.redo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).not.toBe(externalCreationSource);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalCreationSource);
	await page.evaluate(async (previous) => {
		window.htmlEditorFlow.setExternalSource(previous);
		await window.htmlEditorFlow.refresh();
	}, source);
	await expect(frame.locator("p")).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await frame.locator("p").first().click();
	await page.keyboard.press("Control+z");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await page.keyboard.press("Control+Shift+z");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator("p")).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	const staleUndo = await page.evaluate(async () => {
		const saved = window.htmlEditorFlow.source;
		window.htmlEditorFlow.setExternalSource(saved + "<!-- external -->");
		await window.htmlEditorFlow.undo();
		const preserved = window.htmlEditorFlow.source === saved + "<!-- external -->";
		window.htmlEditorFlow.setExternalSource(saved);
		return preserved;
	});
	expect(staleUndo).toBe(true);
	const reloads = await page.evaluate(async () => {
		const iframe = document.querySelector("iframe")!;
		let count = 0;
		const observer = new MutationObserver((records) => { count += records.length; });
		observer.observe(iframe, { attributes: true, attributeFilter: ["srcdoc"] });
		await window.htmlEditorFlow.recolorHighlight("blue");
		count += observer.takeRecords().length;
		observer.disconnect();
		return count;
	});
	expect(reloads).toBe(0);
	const recolored = await page.evaluate(() => window.htmlEditorFlow.source);
	await page.evaluate(() => window.htmlEditorFlow.recolorHighlight("blue"));
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(recolored);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices().slice(-1)))
		.toEqual(["Highlight is already blue; nothing was saved."]);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	const beforeHighlightRetry = await page.evaluate(() => window.htmlEditorFlow.source);
	const externalHighlightSource = beforeHighlightRetry.replace("<!-- header -->", "<!-- highlight retry header -->");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.recolorHighlight("green");
	}, externalHighlightSource);
	await expect(frame.locator(".single-file-highlight-green")).toHaveCount(2, { timeout: 1000 });
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalHighlightSource);
	await page.evaluate(async (previous) => {
		window.htmlEditorFlow.setExternalSource(previous);
		await window.htmlEditorFlow.refresh();
	}, beforeHighlightRetry);
	await expect(frame.locator(".single-file-highlight-blue")).toHaveCount(2);
	const conflictingHighlight = externalHighlightSource.replace(/single-file-highlight-blue/g, "single-file-highlight-pink");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.recolorHighlight("green");
	}, conflictingHighlight);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(conflictingHighlight);
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.removeHighlight();
	}, externalHighlightSource);
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(0);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalHighlightSource);
	await page.evaluate(async (previous) => {
		window.htmlEditorFlow.setExternalSource(previous);
		await window.htmlEditorFlow.refresh();
	}, beforeHighlightRetry);
	await expect(frame.locator(".single-file-highlight-blue")).toHaveCount(2);
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await page.locator('.hpp-saved-highlight-actions .hpp-annotation-color[data-highlight-color="pink"]').click();
	await expect(frame.locator(".single-file-highlight-pink")).toHaveCount(2);
	const beforeNoteCreation = await page.evaluate(() => window.htmlEditorFlow.source);
	const externalNoteCreation = beforeNoteCreation.replace("<!-- header -->", "<!-- external note header -->");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.addNote();
	}, externalNoteCreation);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalNoteCreation);
	await page.evaluate(async (previous) => {
		window.htmlEditorFlow.setExternalSource(previous);
		await window.htmlEditorFlow.refresh();
	}, beforeNoteCreation);
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const externalSource = await page.evaluate(() => {
		const external = window.htmlEditorFlow.source.replace("<!-- header -->", "<!-- external header -->");
		window.htmlEditorFlow.setExternalSource(external);
		return external;
	});
	await page.evaluate(() => window.htmlEditorFlow.saveNote("rebased note"));
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("rebased note");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toContain("<!-- external header -->");
	await expect(frame.locator("single-file-note textarea")).toHaveValue("rebased note");
	await page.evaluate(() => window.htmlEditorFlow.undo());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalSource);
	await expect(frame.locator("single-file-note textarea")).toHaveValue("");
	const externalMoveSource = externalSource.replace("<!-- external header -->", "<!-- external move header -->");
	const moved = await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		return window.htmlEditorFlow.moveNote(30, 40);
	}, externalMoveSource);
	expect(moved).toBe(true);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain('data-note-offset-x="30"');
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalMoveSource);
	await page.evaluate(async (source) => {
		window.htmlEditorFlow.setExternalSource(source);
		await window.htmlEditorFlow.refresh();
	}, externalSource);
	await expect(frame.locator("single-file-note textarea")).toHaveValue("");
	const externalDeleteSource = externalSource.replace("<!-- external header -->", "<!-- external delete header -->");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.deleteNote();
	}, externalDeleteSource);
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await page.evaluate(() => window.htmlEditorFlow.undo());
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(externalDeleteSource);
	await page.evaluate(async (source) => {
		window.htmlEditorFlow.setExternalSource(source);
		await window.htmlEditorFlow.refresh();
	}, externalSource);
	await expect(frame.locator("single-file-note textarea")).toHaveValue("");
	await page.evaluate(async () => {
		const external = window.htmlEditorFlow.source
			.replace(/single-file-highlight-pink/g, "single-file-highlight-green")
			.replace(/(<p\b[^>]*>)same text<\/p>/, '$1same <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="2">text</span></p>')
			.replace('<textarea dir="auto"></textarea>', '<textarea dir="auto">stock edit</textarea>');
		if (!external.includes('data-singlefile-highlight-id="2"')) throw new Error("The stock-edit fixture did not add its highlight.");
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.refresh();
	});
	await expect(frame.locator(".single-file-highlight-green")).toHaveCount(2);
	await expect(frame.locator('[data-singlefile-highlight-id="2"]')).toHaveCount(1);
	await expect(frame.locator("single-file-note textarea")).toHaveValue("stock edit");
	await page.evaluate(async () => {
		window.htmlEditorFlow.setExternalSource(window.htmlEditorFlow.source.replace(' data-single-file-note-refs="1"', ""));
		await window.htmlEditorFlow.refresh();
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.notices()))
		.toContain("SingleFile notes without matching anchors: 1. Their content remains in the snapshot.");
	await expect(frame.locator("single-file-note textarea")).toHaveValue("stock edit");
	const unanchoredNoticeCount = await page.evaluate(() => window.htmlEditorFlow.notices()
		.filter((message) => message.startsWith("SingleFile notes without matching anchors:")).length);
	await frame.getByRole("button", { name: "Move or collapse note" }).press("m");
	await page.keyboard.press("Enter");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source))
		.toContain('data-single-file-note-refs="1"');
	await page.evaluate(() => window.htmlEditorFlow.refresh());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.notices()
		.filter((message) => message.startsWith("SingleFile notes without matching anchors:")).length))
		.toBe(unanchoredNoticeCount);
	await page.evaluate(async (source) => {
		window.htmlEditorFlow.setExternalSource(source);
		await window.htmlEditorFlow.refresh();
	}, externalSource);
	await expect(frame.locator(".single-file-highlight-pink")).toHaveCount(2);
	await expect(frame.locator("single-file-note textarea")).toHaveValue("");
	const preserved = await page.evaluate(async () => {
		const iframe = document.querySelector("iframe")!;
		const textarea = iframe.contentDocument!.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		textarea.value = "unsaved draft";
		const source = window.htmlEditorFlow.source;
		await window.htmlEditorFlow.recolorHighlight("green");
		return { unchanged: window.htmlEditorFlow.source === source, draft: textarea.value };
	});
	expect(preserved).toEqual({ unchanged: true, draft: "unsaved draft" });
	await frame.locator("single-file-note textarea").evaluate((textarea: HTMLTextAreaElement) => {
		textarea.value = textarea.defaultValue;
	});
	const header = frame.getByRole("button", { name: "Move or collapse note" });
	const dragStart = await header.evaluate((element) => {
		const doc = element.ownerDocument;
		const host = doc.querySelector<HTMLElement>("single-file-note")!;
		const panel = element.closest<HTMLElement>(".note")!;
		const before = { offsetX: Number(host.dataset.noteOffsetX), left: parseFloat(panel.style.left) };
		const rect = element.getBoundingClientRect();
		const startX = rect.left + rect.width / 2;
		const startY = rect.top + rect.height / 2;
		const mouse = (type: string, clientX: number, clientY: number) =>
			new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
		element.dispatchEvent(mouse("mousedown", startX, startY));
		doc.documentElement.dispatchEvent(mouse("mousemove", startX + 20, startY + 15));
		doc.documentElement.dispatchEvent(mouse("mousemove", startX + 20, startY + 15));
		doc.dispatchEvent(mouse("mouseup", startX + 20, startY + 15));
		return before;
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain(`data-note-offset-x="${dragStart.offsetX + 20}"`);
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain(`left: ${dragStart.left + 20}px;`);
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const beforeTyping = await page.evaluate(() => window.htmlEditorFlow.source);
	const beforeTypingWrites = await page.evaluate(() => window.htmlEditorFlow.writes());
	await frame.locator("single-file-note textarea").fill("");
	await frame.locator("single-file-note textarea").pressSequentially("changed & <saved>");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(beforeTyping);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(beforeTypingWrites);
	await frame.getByRole("button", { name: "Move or collapse note" }).press("Enter");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("changed &amp; &lt;saved>");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("note-collapsed");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBeGreaterThan(beforeTypingWrites);
	await frame.getByRole("button", { name: "Delete note" }).click();
	await expect(frame.locator("single-file-note")).toHaveCount(0);
	await frame.locator('[data-singlefile-highlight-id="1"]').first().click();
	await page.getByRole("button", { name: "Delete highlight" }).click();
	await expect(frame.locator("[data-singlefile-highlight-id]")).toHaveCount(0);
	const final = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(final.startsWith("<!-- external header -->")).toBe(true);
	expect(final).not.toContain("data-hpp-");

	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const pending = await page.evaluate(async () => {
		const iframe = document.querySelector("iframe")!;
		const doc = iframe.contentDocument!;
		const textarea = doc.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		let reloads = 0;
		const observer = new MutationObserver((records) => { reloads += records.length; });
		observer.observe(iframe, { attributes: true, attributeFilter: ["srcdoc"] });
		window.htmlEditorFlow.pauseNextWrite();
		const write = window.htmlEditorFlow.recolorHighlight("green");
		await window.htmlEditorFlow.waitUntilWritePaused();
		textarea.value = "draft during save";
		window.htmlEditorFlow.resumeWrite();
		await write;
		const saved = window.htmlEditorFlow.source;
		const draft = textarea.value;
		textarea.value = textarea.defaultValue;
		await window.htmlEditorFlow.recolorHighlight("yellow");
		reloads += observer.takeRecords().length;
		observer.disconnect();
		return {
			greenSaved: saved.includes("single-file-highlight-green"),
			blockedAfterwards: window.htmlEditorFlow.source === saved,
			sameDocument: iframe.contentDocument === doc,
			draft,
			reloads,
		};
	});
	expect(pending).toEqual({ greenSaved: true, blockedAfterwards: true, sameDocument: true, draft: "draft during save", reloads: 0 });

	await page.evaluate((html) => {
		const iframe = document.createElement("iframe");
		iframe.sandbox.add("allow-same-origin");
		iframe.srcdoc = html;
		document.body.append(iframe);
	}, source);
	const secondFrame = page.locator("iframe:not(.hpp-frame-pending)").last();
	await page.frameLocator("iframe >> nth=1").locator("p").first().waitFor();
	await secondFrame.evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe >> nth=1").locator("single-file-note textarea")).toBeVisible();
	const pendingNote = await page.evaluate(async () => {
		const iframe = document.querySelectorAll("iframe")[1];
		const doc = iframe.contentDocument!;
		const textarea = doc.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		let reloads = 0;
		const observer = new MutationObserver((records) => { reloads += records.length; });
		observer.observe(iframe, { attributes: true, attributeFilter: ["srcdoc"] });
		window.htmlEditorFlow.pauseNextWrite();
		const write = window.htmlEditorFlow.saveNote("first draft");
		await window.htmlEditorFlow.waitUntilWritePaused();
		textarea.value = "later draft";
		window.htmlEditorFlow.resumeWrite();
		await write;
		reloads += observer.takeRecords().length;
		observer.disconnect();
		return { saved: window.htmlEditorFlow.source.includes("first draft"), value: textarea.value, baseline: textarea.defaultValue, reloads };
	});
	expect(pendingNote).toEqual({ saved: true, value: "later draft", baseline: "first draft", reloads: 0 });

});

test("history limit modal explains the cleanup and respects cancel or minimal eviction", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: { cls?: string } = {}) {
			const element = this.ownerDocument.createElement("div");
			element.className = options.cls ?? "";
			this.append(element);
			return element;
		});
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			cls?: string;
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			if (options.cls) element.className = options.cls;
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>same text</p></body></html>";
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(() => window.htmlEditorFlow.startCapacityPrompt());

	await expect(page.getByRole("heading", { name: "Annotation undo history limit reached" })).toBeVisible();
	await expect(page.getByText(/This edit needs about/)).toBeVisible();
	await expect(page.getByText(/discard 1 undo step/)).toBeVisible();
	await expect(page.getByRole("button", { name: "Delete just enough" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Clear all history" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Cancel edit" })).toBeVisible();
	await page.getByRole("button", { name: "Cancel edit" }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.capacityResult())).toBeNull();

	await page.evaluate(() => window.htmlEditorFlow.startCapacityPrompt(5000));
	await page.getByRole("button", { name: "Delete just enough" }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.capacityResult())).toBe(true);
});

test("note typing is debounced without interrupting focus or losing later input", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			cls?: string;
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			if (options.cls) element.className = options.cls;
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>Text</p></body></html>";
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const note = page.frameLocator("iframe:not(.hpp-frame-pending)").locator("single-file-note textarea");
	await expect(note).toBeVisible();
	const initialWrites = await page.evaluate(() => window.htmlEditorFlow.writes());
	await note.fill("first");
	await page.waitForTimeout(150);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(initialWrites);
	await note.pressSequentially(" draft");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("first draft");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(initialWrites + 1);
	await expect(note).toBeFocused();

	await page.evaluate(() => window.htmlEditorFlow.pauseNextWrite());
	await note.fill("in-flight draft");
	await page.evaluate(() => window.htmlEditorFlow.waitUntilWritePaused());
	await note.fill("later draft");
	await page.waitForTimeout(900);
	await page.evaluate(() => window.htmlEditorFlow.resumeWrite());
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("later draft");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(initialWrites + 3);
	await expect(note).toHaveValue("later draft");
	await expect(note).toBeFocused();
	await note.fill("save after closing editor");
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("save after closing editor");
	await expect(note).not.toHaveAttribute("readonly", "");

	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe:not(.hpp-frame-pending)").locator("single-file-note textarea")).toHaveCount(2);
	const closeConflict = await page.evaluate(async () => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		const doc = (document.querySelector("iframe") as HTMLIFrameElement).contentDocument!;
		const notes = Array.from(doc.querySelectorAll("single-file-note"));
		for (const [index, host] of notes.entries()) {
			const textarea = host.shadowRoot!.querySelector("textarea")!;
			textarea.value = `closing draft ${index + 1}`;
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
		}
		const original = window.htmlEditorFlow.source;
		const external = original.replace("save after closing editor", "external edit");
		window.htmlEditorFlow.setExternalSource(external);
		let failed = false;
		try {
			await Reflect.apply(Reflect.get(view, "onUnloadFile"), view, [Reflect.get(view, "file")]);
		} catch {
			failed = true;
		}
		const drafts = notes.map((host) => host.shadowRoot!.querySelector("textarea")!.value);
		const unchanged = window.htmlEditorFlow.source === external;
		window.htmlEditorFlow.setExternalSource(original);
		return { failed, drafts, unchanged };
	});
	expect(closeConflict).toEqual({ failed: true, drafts: ["closing draft 1", "closing draft 2"], unchanged: true });
	await page.evaluate(async () => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		await Reflect.apply(Reflect.get(view, "onUnloadFile"), view, [Reflect.get(view, "file")]);
	});
	const closedSource = await page.evaluate(() => window.htmlEditorFlow.source);
	expect(closedSource).toContain("closing draft 1");
	expect(closedSource).toContain("closing draft 2");

	await page.evaluate((html) => {
		const iframe = document.createElement("iframe");
		iframe.sandbox.add("allow-same-origin");
		iframe.srcdoc = html;
		document.body.append(iframe);
	}, source);
	const detachedFrame = page.locator("iframe:not(.hpp-frame-pending)").last();
	await page.frameLocator("iframe >> nth=1").locator("p").waitFor();
	await detachedFrame.evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe >> nth=1").locator("single-file-note textarea")).toBeVisible();
	const detachedResult = await page.evaluate(async () => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		const iframe = document.querySelectorAll("iframe")[1];
		const textarea = iframe.contentDocument!.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		textarea.value = "draft after detached frame";
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
		const file = Reflect.get(view, "file");
		iframe.remove();
		const results = await Promise.allSettled([
			Reflect.apply(Reflect.get(view, "onClose"), view, []),
			Reflect.apply(Reflect.get(view, "onUnloadFile"), view, [file]),
		]);
		return { saved: window.htmlEditorFlow.source.includes("draft after detached frame"), results: results.map((result) => result.status) };
	});
	expect(detachedResult.saved).toBe(true);
	expect(detachedResult.results).toEqual(["fulfilled", "fulfilled"]);

	await page.evaluate((html) => {
		const iframe = document.createElement("iframe");
		iframe.sandbox.add("allow-same-origin");
		iframe.srcdoc = html;
		document.body.append(iframe);
	}, source);
	await page.frameLocator("iframe >> nth=1").locator("p").waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").last().evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe >> nth=1").locator("single-file-note textarea")).toBeVisible();
	const detachedConflict = await page.evaluate(async () => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		const iframe = document.querySelectorAll("iframe")[1];
		const textarea = iframe.contentDocument!.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		textarea.value = "recover detached conflict";
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
		const external = window.htmlEditorFlow.source.replace('<textarea dir="auto"></textarea>', '<textarea dir="auto">external change</textarea>');
		window.htmlEditorFlow.setExternalSource(external);
		const file = Reflect.get(view, "file");
		const previousRecoveryNotices = window.htmlEditorFlow.notices().filter((message) =>
			message.startsWith("HTML++ could not save note drafts;")).length;
		iframe.remove();
		const results = [
			...(await Promise.allSettled([Reflect.apply(Reflect.get(view, "onClose"), view, [])])),
			...(await Promise.allSettled([Reflect.apply(Reflect.get(view, "onUnloadFile"), view, [file])])),
		];
		return {
			unchanged: window.htmlEditorFlow.source === external,
			stored: Reflect.get(window.htmlEditorFlow, "storage").get("html-plus-plus-note-drafts") ?? null,
			results: results.map((result) => result.status),
			recoveryNotices: window.htmlEditorFlow.notices().filter((message) =>
				message.startsWith("HTML++ could not save note drafts;")).length - previousRecoveryNotices,
		};
	});
	expect(detachedConflict.unchanged).toBe(true);
	expect(detachedConflict.results).toEqual(["fulfilled", "fulfilled"]);
	expect(detachedConflict.recoveryNotices).toBe(1);
	expect(detachedConflict.stored).toEqual([expect.objectContaining({ path: "test.html", text: "recover detached conflict" })]);
	await expect(page.getByRole("textbox", { name: "Draft for test.html, note 1" }).last()).toHaveValue("recover detached conflict");
	await page.getByRole("button", { name: "Remove recovered draft" }).last().click();
	expect(await page.evaluate(() =>
		Reflect.get(window.htmlEditorFlow, "storage").get("html-plus-plus-note-drafts") ?? null))
		.toBeNull();

	await page.evaluate((html) => {
		const iframe = document.createElement("iframe");
		iframe.sandbox.add("allow-same-origin");
		iframe.srcdoc = html;
		document.body.append(iframe);
	}, source);
	await page.frameLocator("iframe >> nth=1").locator("p").waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").last().evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe >> nth=1").locator("single-file-note textarea")).toBeVisible();
	const storageFailure = await page.evaluate(async () => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		const app = Reflect.get(view, "app");
		Reflect.set(app, "saveLocalStorage", () => { throw new Error("storage unavailable"); });
		const iframe = document.querySelectorAll("iframe")[1];
		const textarea = iframe.contentDocument!.querySelector("single-file-note")!.shadowRoot!.querySelector("textarea")!;
		textarea.value = "draft despite storage failure";
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
		const external = window.htmlEditorFlow.source.replace('<textarea dir="auto"></textarea>', '<textarea dir="auto">external change</textarea>');
		window.htmlEditorFlow.setExternalSource(external);
		const file = Reflect.get(view, "file");
		iframe.remove();
		await Reflect.apply(Reflect.get(view, "onClose"), view, []);
		await Reflect.apply(Reflect.get(view, "onUnloadFile"), view, [file]);
		return {
			unchanged: window.htmlEditorFlow.source === external,
			warned: window.htmlEditorFlow.notices().some((message) =>
				message.includes("could not preserve this note draft locally: Error: storage unavailable")),
		};
	});
	expect(storageFailure).toEqual({ unchanged: true, warned: true });
	await expect(page.getByRole("textbox", { name: "Draft for test.html, note 1" }).last()).toHaveValue("draft despite storage failure");
});
