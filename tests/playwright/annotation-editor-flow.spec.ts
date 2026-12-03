import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";

declare global {
	interface Window {
		htmlEditorFlow: {
			source: string;
			mount(frame: HTMLIFrameElement, source: string): void;
			addHighlight(): Promise<void>;
			highlightSelection(): Promise<void>;
			addNote(): Promise<void>;
			recolorHighlight(color: string): Promise<void>;
			removeHighlight(): Promise<void>;
			saveNote(value: string): Promise<void>;
			moveNote(x: number, y: number): Promise<boolean>;
			deleteNote(): Promise<void>;
			undo(): Promise<void>;
			redo(): Promise<void>;
			startCapacityPrompt(): Promise<void>;
			capacityResult(): boolean | null | undefined;
			refresh(): Promise<void>;
			notices(): string[];
			writes(): number;
			setExternalSource(source: string): void;
			pauseNextWrite(): void;
			waitUntilWritePaused(): Promise<void>;
			resumeWrite(): void;
			setBacklink(): void;
			hideAnnotationActions(): void;
			openedBacklinks(): number;
			setNoteTheme(dark: boolean): void;
		};
	}
}

const viewPath = path.resolve("src/view/html-view.ts");
const viewSource = readFileSync(viewPath, "utf8");
const gate = /const ANNOTATION_WRITES_READY: boolean = (?:true|false);/g;
if (viewSource.match(gate)?.length !== 1) throw new Error("Editor safety gate was not found exactly once");
const makeBundle = (writeEnabled: boolean): string => buildSync({
	stdin: {
		contents: `${viewSource.replace(gate, `const ANNOTATION_WRITES_READY: boolean = ${writeEnabled};`)}
			const state = {
				source: "",
				view: null,
				storage: new Map(),
				pause: false,
				writeCount: 0,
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
					state.view.hoverHighlights = [{ range }];
					state.view.openBacklink = () => { state.backlinkCount++; };
				},
				hideAnnotationActions() { state.view.annotationToolbar.hide(); },
				openedBacklinks() { return state.backlinkCount; },
				setNoteTheme(dark) {
					document.body.classList.toggle("theme-dark", dark);
					document.body.style.setProperty("--background-secondary", dark ? "#333" : "#eee");
					document.body.style.setProperty("--text-normal", dark ? "#eee" : "#222");
					document.body.style.setProperty("--background-modifier-border", dark ? "#777" : "#888");
					document.body.style.setProperty("--interactive-normal", dark ? "#444" : "#ddd");
					state.view.containerEl = document.body;
					state.view.updateNoteStyles();
				},
				async startCapacityPrompt() {
					const history = state.view.annotationHistory;
					const file = state.view.file;
					const prepare = (before, after) => history.prepareNewWrite(file, before, after, [{
						start: new TextEncoder().encode(before).length,
						expected: new Uint8Array(),
						replacement: new TextEncoder().encode(after.slice(before.length)),
					}]);
					let before = "seed";
					for (let index = 0; index < 10; index++) {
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
					const app = {
						vault,
						loadLocalStorage: key => state.storage.get(key) ?? null,
						saveLocalStorage: (key, value) => {
							if (value === null) state.storage.delete(key);
							else state.storage.set(key, value);
						},
					};
					const view = new HtmlPlusPlusView({ app }, { settings: { linkTemplate: "{{link}}", debugLogging: false } });
					state.view = view;
					view.frame = frame;
					view.file = file;
					view.sourceHtml = source;
					view.toolbar = document.createElement("div");
					view.annotationToolbar = document.createElement("div");
					document.body.append(view.toolbar, view.annotationToolbar);
					view.refreshBacklinks = () => {};
					view.navigateToPendingSubpath = () => {};
					view.searchableContentRequested = true;
					frame.addEventListener("load", () => view.onFrameLoad());
					view.onFrameLoad();
				},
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
				async addNote() { await state.view.addEditorNote(); },
				async recolorHighlight(color) { await state.view.changeNativeHighlight("1", color); },
				async removeHighlight() { await state.view.removeNativeHighlight("1"); },
				async undo() { await state.view.undoLastAnnotationWrite(); },
				async redo() { await state.view.redoLastAnnotationWrite(); },
				async refresh() { await state.view.refreshModifiedSnapshot(state.view.file); },
				notices() { return Notice.messages; },
				writes() { return state.writeCount; },
				async moveNote(x, y) { return state.view.moveNativeNote("1", x, y, state.view.frame.contentDocument); },
				async deleteNote() { await state.view.deleteNativeNote("1"); },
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
const bundle = makeBundle(true);
const disabledBundle = makeBundle(false);

test("new notes appear in the visible viewport without stacking and close outside edit mode", async ({ page }) => {
	await page.setContent('<style>iframe { width: 100%; height: 360px; border: 0; }</style><iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = '<html><head></head><body><p>same <b>text</b></p><div style="height:3000px"></div><p id="deep">Deep paragraph</p></body></html>';
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	const scrollY = () => page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame) => (frame as HTMLIFrameElement).contentWindow!.scrollY);
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame) => (frame as HTMLIFrameElement).contentWindow!.scrollTo(0, 1500));
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note")).toHaveCount(1);
	await expect.poll(scrollY).toBe(1500);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(frame.locator("single-file-note")).toHaveCount(2);
	await expect.poll(scrollY).toBe(1500);
	const boxes = await frame.locator("single-file-note .note").evaluateAll((panels) =>
		panels.map((panel) => { const rect = panel.getBoundingClientRect(); return { x: rect.x, y: rect.y }; }));
	for (const box of boxes) {
		expect(box.y).toBeGreaterThanOrEqual(0);
		expect(box.y).toBeLessThan(360);
	}
	expect(boxes[1].x !== boxes[0].x || boxes[1].y !== boxes[0].y).toBe(true);

	const first = frame.locator("single-file-note").first();
	await first.getByRole("button", { name: "Close" }).click();
	await expect(first.getByRole("button", { name: "Open note" })).toBeVisible();
	await expect(first.locator("textarea")).toBeHidden();
});

test("notes cannot be dragged out of reach, and notes saved out of reach are brought back", async ({ page }) => {
	await page.setContent('<style>iframe { width: 100%; height: 360px; border: 0; }</style><iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = '<html><head></head><body><p>same <b>text</b></p><div style="height:1000px"></div></body></html>';
	const iframe = page.locator("iframe:not(.hpp-frame-pending)");
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await iframe.evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const controlsBox = () => frame.locator("single-file-note [data-hpp-note-controls]").evaluate((controls) => {
		const rect = controls.getBoundingClientRect();
		const win = controls.ownerDocument.defaultView!;
		return { left: rect.left + win.scrollX, top: rect.top + win.scrollY };
	});
	const move = await frame.getByRole("button", { name: "Move", exact: true }).boundingBox();
	expect(move).not.toBeNull();
	const writes = await page.evaluate(() => window.htmlEditorFlow.writes());
	await page.mouse.move(move!.x + move!.width / 2, move!.y + move!.height / 2);
	await page.mouse.down();
	await page.mouse.move(move!.x - 3000, move!.y - 3000);
	await page.mouse.up();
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
	await frame.getByRole("button", { name: "Close", exact: true }).click();
	await expect(frame.getByRole("button", { name: "Open note", exact: true })).toBeVisible();
});

test("closed notes remain reopenable after another annotation is undone", async ({ page }, testInfo) => {
	await page.setContent('<style>iframe { width: 100%; height: 360px; border: 0; } .hpp-history-restoring { pointer-events: none; }</style><iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
	});
	await page.addScriptTag({ content: bundle });
	const source = '<html><head></head><body><p><a href="https://example.test/">Link beneath note</a></p><p>same <b>text</b></p></body></html>';
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	const note = frame.locator("single-file-note");
	await note.getByRole("button", { name: "Close" }).click();
	await expect(note.getByRole("button", { name: "Open note" })).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.addHighlight());
	await expect(note.getByRole("button", { name: "Open note" })).toBeVisible();
	await page.evaluate(() => {
		window.htmlEditorFlow.pauseNextWrite();
		void window.htmlEditorFlow.undo();
	});
	await page.evaluate(() => window.htmlEditorFlow.waitUntilWritePaused());
	expect(await page.evaluate(() => window.htmlEditorFlow.notices())).toContain("Undoing annotation edit...");
	expect(await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
	await page.evaluate(() => window.htmlEditorFlow.resumeWrite());
	await expect(note.getByRole("button", { name: "Open note" })).toBeVisible();
	await expect(page.locator("iframe:not(.hpp-frame-pending)")).not.toHaveCSS("pointer-events", "none");
	for (const dark of [false, true]) {
		await page.evaluate((value) => window.htmlEditorFlow.setNoteTheme(value), dark);
		for (const width of [320, 760]) {
			await page.setViewportSize({ width, height: 440 });
			await page.screenshot({ path: testInfo.outputPath(`collapsed-note-${dark ? "dark" : "light"}-${width}.png`) });
			const bounds = await note.getByRole("button", { name: "Open note" }).boundingBox();
			expect(bounds).not.toBeNull();
			expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
		}
	}
	await note.getByRole("button", { name: "Open note" }).click();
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

	const actions = page.getByRole("button", { name: "Change highlight to blue" });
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

test("highlights and notes do not write while annotation editing is disabled", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
	});
	await page.addScriptTag({ content: disabledBundle });
	const source = "<html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>";
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe:not(.hpp-frame-pending)").locator("p").first().waitFor();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(async () => {
		await window.htmlEditorFlow.highlightSelection();
		await window.htmlEditorFlow.addHighlight();
		await window.htmlEditorFlow.addNote();
	});
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices()))
		.toContain("Annotation editing is unavailable until safe SingleFile writes are verified.");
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
	await page.getByRole("button", { name: "Change highlight to pink" }).click();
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
			.replace("<p>same text</p>", '<p>same <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="2">text</span></p>')
			.replace('<textarea dir="auto"></textarea>', '<textarea dir="auto">stock edit</textarea>');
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
	const move = await frame.getByRole("button", { name: "Move", exact: true }).boundingBox();
	expect(move).not.toBeNull();
	await page.mouse.move(move!.x + move!.width / 2, move!.y + move!.height / 2);
	await page.mouse.down();
	await page.mouse.move(move!.x + move!.width / 2 + 20, move!.y + move!.height / 2 + 15);
	await page.mouse.up();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain('data-note-offset-x="40"');
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	const beforeTyping = await page.evaluate(() => window.htmlEditorFlow.source);
	const beforeTypingWrites = await page.evaluate(() => window.htmlEditorFlow.writes());
	await frame.locator("single-file-note textarea").fill("");
	await frame.locator("single-file-note textarea").pressSequentially("changed & <saved>");
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(beforeTyping);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(beforeTypingWrites);
	await frame.getByRole("button", { name: "Close", exact: true }).click();
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("changed &amp; &lt;saved>");
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(beforeTypingWrites + 1);
	await frame.getByRole("button", { name: "Open note", exact: true }).click();
	await expect(frame.getByRole("button", { name: "Delete", exact: true })).toBeVisible();
	await frame.getByRole("button", { name: "Delete", exact: true }).click();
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

	await page.evaluate(() => window.htmlEditorFlow.startCapacityPrompt());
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
