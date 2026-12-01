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
			copySelection(): Promise<void>;
			copySelectionCommand(): Promise<void>;
			addNote(): Promise<void>;
			recolorHighlight(color: string): Promise<void>;
			removeHighlight(): Promise<void>;
			saveNote(value: string): Promise<void>;
			moveNote(x: number, y: number): Promise<boolean>;
			deleteNote(): Promise<void>;
			undo(): Promise<void>;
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
					view.toggleEditorMode();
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
				async copySelection() {
					const index = state.view.textIndex;
					const start = index.text.indexOf("same text");
					state.view.selectedRange = index.rangeFor(start, start + "same text".length);
					state.view.selectedQuote = createTextQuoteSelector(index.text, start, start + "same text".length);
					await state.view.createSelectionLink("green");
				},
				async copySelectionCommand() {
					const index = state.view.textIndex;
					const start = index.text.indexOf("same text");
					state.view.selectedRange = index.rangeFor(start, start + "same text".length);
					state.view.selectedQuote = createTextQuoteSelector(index.text, start, start + "same text".length);
					state.view.plugin.settings.defaultHighlightColor = "blue";
					await state.view.copySelectionLink();
				},
				async addNote() { await state.view.addEditorNote(); },
				async recolorHighlight(color) { await state.view.changeNativeHighlight("1", color); },
				async removeHighlight() { await state.view.removeNativeHighlight("1"); },
				async undo() { await state.view.undoLastAnnotationWrite(); },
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

test("double-clicking a linked highlight opens its backlink without leaving annotation actions open", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = '<p><span class="single-file-highlight" data-singlefile-highlight-id="1">linked text</span> <span class="single-file-highlight" data-singlefile-highlight-id="2">unlinked text</span></p>';
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	const linked = page.frameLocator("iframe").locator('[data-singlefile-highlight-id="1"]');
	await linked.waitFor();
	await page.locator("iframe").evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.setBacklink());

	const actions = page.getByRole("button", { name: "Change highlight to blue" });
	await linked.click();
	await expect(actions).toBeVisible();
	await page.evaluate(() => window.htmlEditorFlow.hideAnnotationActions());
	await linked.dblclick();
	expect(await page.evaluate(() => window.htmlEditorFlow.openedBacklinks())).toBe(1);
	await expect(actions).toBeHidden();

	await page.frameLocator("iframe").locator('[data-singlefile-highlight-id="2"]').dblclick();
	await expect(actions).toBeVisible();
	expect(await page.evaluate(() => window.htmlEditorFlow.openedBacklinks())).toBe(1);
});

test("selection links work without writes while annotation editing is disabled", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
		});
	});
	await page.addScriptTag({ content: disabledBundle });
	const source = "<html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>";
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").first().waitFor();
	await page.locator("iframe").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(async () => {
		await window.htmlEditorFlow.copySelection();
		await window.htmlEditorFlow.addHighlight();
		await window.htmlEditorFlow.addNote();
	});
	await expect(page.locator("body")).toHaveAttribute("data-copied", /#q=same\+text/);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
	expect(await page.evaluate(() => window.htmlEditorFlow.notices()))
		.toContain("Annotation editing is unavailable until safe SingleFile writes are verified.");
});

test("the copy-selection command remains read-only in annotation edit mode", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText: async (value: string) => { document.body.dataset.copied = value; } },
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>";
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").first().waitFor();
	await page.locator("iframe").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	await page.evaluate(() => window.htmlEditorFlow.copySelectionCommand());
	await expect(page.locator("body")).toHaveAttribute("data-copied", /#q=same\+text.*color=blue/);
	expect(await page.evaluate(() => window.htmlEditorFlow.writes())).toBe(0);
	expect(await page.evaluate(() => window.htmlEditorFlow.source)).toBe(source);
});

test("the guarded editor path saves and reloads annotation actions", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = '<!-- header --><html><head></head><body><p>same text</p><p>same <b>text</b></p></body></html>';
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").first().waitFor();
	await page.locator("iframe").evaluate((frame, html) => {
		window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html);
	}, source);
	const externalCreationSource = source.replace("<!-- header -->", "<!-- external creation header -->");
	await page.evaluate(async (external) => {
		window.htmlEditorFlow.setExternalSource(external);
		await window.htmlEditorFlow.addHighlight();
	}, externalCreationSource);
	const frame = page.frameLocator("iframe");
	await expect(frame.locator('[data-singlefile-highlight-id="1"]')).toHaveCount(2, { timeout: 1000 });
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
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain('data-note-offset-x="28"');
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
	const secondFrame = page.locator("iframe").last();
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

test("note typing is debounced without interrupting focus or losing later input", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.hidden = true; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.hidden = false; });
		Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
		Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: {
			text?: string;
			attr?: Record<string, string>;
		} = {}) {
			const element = this.ownerDocument.createElement(tag);
			element.textContent = options.text ?? "";
			for (const [key, value] of Object.entries(options.attr ?? {})) element.setAttribute(key, value);
			this.append(element);
			return element;
		});
	});
	await page.addScriptTag({ content: bundle });
	const source = "<html><head></head><body><p>Text</p></body></html>";
	await page.locator("iframe").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await page.frameLocator("iframe").locator("p").waitFor();
	await page.locator("iframe").evaluate((frame, html) => window.htmlEditorFlow.mount(frame as HTMLIFrameElement, html), source);
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	const note = page.frameLocator("iframe").locator("single-file-note textarea");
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
	await page.evaluate(() => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		Reflect.apply(Reflect.get(view, "toggleEditorMode"), view, []);
	});
	await expect.poll(() => page.evaluate(() => window.htmlEditorFlow.source)).toContain("save after closing editor");
	await expect(note).toHaveAttribute("readonly", "");

	await page.evaluate(() => {
		const view = Reflect.get(window.htmlEditorFlow, "view");
		Reflect.apply(Reflect.get(view, "toggleEditorMode"), view, []);
	});
	await page.evaluate(() => window.htmlEditorFlow.addNote());
	await expect(page.frameLocator("iframe").locator("single-file-note textarea")).toHaveCount(2);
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
	const detachedFrame = page.locator("iframe").last();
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
	await page.locator("iframe").last().evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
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
	await page.locator("iframe").last().evaluate((iframe, html) => window.htmlEditorFlow.mount(iframe as HTMLIFrameElement, html), source);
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
