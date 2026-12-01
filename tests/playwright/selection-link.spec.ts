import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import { readFileSync } from "node:fs";
import path from "node:path";

declare global {
	interface Window {
		htmlSelectionTest: {
			mount(frame: HTMLIFrameElement, toolbar: HTMLElement, external?: boolean): void;
			flash(): void;
			flashPersistent(): void;
			preview(root: HTMLElement, source: string, subpath: string): Promise<void>;
			markdownPreview(root: HTMLElement): void;
			sanitize(source: string): string | null;
			copied: string;
		};
	}
}

const bundle = buildSync({
	stdin: {
		contents: `
			import { HtmlPlusPlusView } from "./src/view/html-view";
			import { createDocumentTextIndex } from "./src/view/document-text";
			import { addPreviewHeader, markMarkdownReference, renderHtmlHoverPreview } from "./src/view/hover-preview";
			import { createSandboxedDocumentHtml } from "./src/view/sandbox";
			const state = {
				copied: "",
				view: null,
				sanitize(source) { return createSandboxedDocumentHtml(source, "example.html", DOMParser, () => null); },
				mount(frame, toolbar, external = false) {
					const view = new HtmlPlusPlusView(
						{ app: { vault: { getName: () => "Test Vault" } } },
						{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
					);
					view.frame = frame;
					view.containerEl = frame.parentElement;
					view.file = { path: external ? "file:C:/Examples/example.html" : "example.html", basename: "example" };
					view.toolbar = toolbar;
					view.textIndex = createDocumentTextIndex(frame.contentDocument.body);
					view.installFrameStyles(frame.contentDocument);
					view.bindFrameEvents(frame.contentDocument, frame.contentWindow);
					state.view = view;
					Object.defineProperty(frame.ownerDocument.defaultView.navigator, "clipboard", {
						value: { writeText: async (text) => { state.copied = text; } },
					});
					Object.defineProperty(frame.contentWindow.navigator, "clipboard", {
						value: { writeText: async () => { throw new Error("iframe document is not focused"); } },
					});
					toolbar.querySelector("button").addEventListener("click", () => {
						void view.createSelectionLink("green");
					});
				},
				flash() {
					state.view.scrollAndFlash(state.view.selectedRange, "green");
				},
				flashPersistent() {
					const doc = state.view.frame.contentDocument;
					const range = doc.createRange();
					range.selectNode(doc.querySelector(".single-file-highlight"));
					state.view.scrollAndFlash(range, "blue");
				},
				async preview(root, source, subpath) {
					const popover = { hoverEl: root };
					const parent = { hoverPopover: popover };
					const app = { vault: { cachedRead: async () => source, getAbstractFileByPath: () => null } };
					await renderHtmlHoverPreview(app, parent, popover, {
						path: "folder/example.html", basename: "example",
					}, subpath);
				},
				markdownPreview(root) {
					const reference = {
						link: "example.html#hl=1", original: "[[example.html#hl=1|Open highlight]]",
						displayText: "Open highlight",
						position: { start: { line: 4, col: 0, offset: 0 }, end: { line: 4, col: 35, offset: 35 } },
					};
					addPreviewHeader(root, "notes/source.md", async () => {}, reference);
					markMarkdownReference(root, reference, 0, 1, false);
				},
			};
			globalThis.htmlSelectionTest = state;
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

test("preserves SingleFile's hidden removed-content styling in the read-only snapshot", async ({ page }) => {
	const source = readFileSync("tests/fixtures/stock-singlefile/stock-resaved.html", "utf8");
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe>');
	await page.addScriptTag({ content: bundle });
	const rendered = await page.evaluate((html) => {
		const doc = new DOMParser().parseFromString(html, "text/html");
		const removed = doc.createElement("p");
		removed.className = "single-file-removed";
		removed.textContent = "Removed content";
		doc.body.append(removed);
		return window.htmlSelectionTest.sanitize(doc.documentElement.outerHTML);
	}, source);
	expect(rendered).not.toBeNull();
	await page.locator("iframe").evaluate((frame, html) => {
		(frame as HTMLIFrameElement).srcdoc = html!;
	}, rendered);
	const removed = page.frameLocator("iframe").locator(".single-file-removed");
	await expect(removed).toHaveCount(1);
	await expect(removed).toBeHidden();
	await expect(removed).toHaveCSS("display", "none");
});

for (const external of [false, true]) {
test(`selection in a script-disabled ${external ? "external" : "vault"} snapshot copies a quote link`, async ({ page }) => {
	await page.setContent(`
		<div id="view" style="position:relative">
			<iframe sandbox="allow-same-origin"></iframe>
			<div id="toolbar" style="display:none;position:absolute"><button>Green</button></div>
		</div>
	`);
	await page.evaluate(() => {
		Reflect.set(HTMLElement.prototype, "hide", function (this: HTMLElement) { this.style.display = "none"; });
		Reflect.set(HTMLElement.prototype, "show", function (this: HTMLElement) { this.style.display = ""; });
	});

	await page.addScriptTag({ content: bundle });
	await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
		frame.srcdoc = "<html><body><p>Example <b>documentation</b> text</p></body></html>";
	});
	await page.frameLocator("iframe").locator("b").waitFor();
	await page.evaluate((externalFile) => {
		const frame = document.querySelector<HTMLIFrameElement>("iframe")!;
		window.htmlSelectionTest.mount(frame, document.querySelector<HTMLElement>("#toolbar")!, externalFile);
		const doc = frame.contentDocument!;
		const text = doc.querySelector("b")!.firstChild!;
		const range = doc.createRange();
		range.selectNodeContents(text);
		const selection = frame.contentWindow!.getSelection()!;
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	}, external);

	await expect(page.locator("#toolbar")).toBeVisible({ timeout: 2000 });
	await page.getByRole("button", { name: "Green" }).click();
	await expect.poll(() => page.evaluate(() => window.htmlSelectionTest.copied))
		.toContain(external ? "obsidian://html-plus-plus?" : "[[example.html#q=documentation");
	if (external) {
		const copied = await page.evaluate(() => window.htmlSelectionTest.copied);
		const url = new URL(copied.slice(copied.indexOf("(") + 1, -1));
		expect(url.searchParams.get("file")).toBe("file:C:/Examples/example.html");
		expect(url.searchParams.get("subpath")).toContain("#q=documentation");
	}
	await page.evaluate(() => window.htmlSelectionTest.flash());
	const flashing = () => page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
		let found = false;
		frame.contentDocument!.defaultView!.CSS.highlights.forEach((_highlight, name) => {
			if (name === "hpp-flash-green") found = true;
		});
		return found;
	});
	await expect.poll(flashing).toBe(true);
	await expect.poll(flashing, { timeout: 2000 }).toBe(false);
});
}

for (const width of [280, 760]) {
	test(`HTML annotation preview shows the labeled target at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 600 });
		await page.setContent('<div id="popover" class="hover-popover"><div class="file-embed mod-generic">file fallback</div></div>');
		await page.addStyleTag({ content: ".hover-popover .file-embed { display: flex; align-items: center; }" });
		await page.addStyleTag({ content: readFileSync("styles.css", "utf8") });
		await page.evaluate(() => {
			Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
			Reflect.set(HTMLElement.prototype, "removeClass", function (this: HTMLElement, name: string) { this.classList.remove(name); });
			Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, name: string) { this.classList.add(name); });
			Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: { cls: string; text: string }) {
				const el = this.ownerDocument.createElement("div");
				el.className = options.cls;
				el.textContent = options.text;
				this.append(el);
				return el;
			});
			Reflect.set(HTMLElement.prototype, "createSpan", function (this: HTMLElement, options: { text: string }) {
				const el = this.ownerDocument.createElement("span");
				el.textContent = options.text;
				this.append(el);
				return el;
			});
			Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: { cls: string; attr: Record<string, string> }) {
				const el = this.ownerDocument.createElement(tag);
				el.className = options.cls;
				for (const [name, value] of Object.entries(options.attr)) el.setAttribute(name, value);
				this.append(el);
				return el;
			});
		});
		await page.addScriptTag({ content: bundle });
		await page.evaluate(() => window.htmlSelectionTest.preview(
			document.querySelector<HTMLElement>("#popover")!,
			'<div style="height:1000px"></div><p>Context <b class="single-file-highlight" data-singlefile-highlight-id="1">target phrase</b> after</p><div style="height:1000px"></div><script>window.executed = true</script>',
			"#hl=1",
		));
		const frame = page.frameLocator(".hpp-html-preview-frame");
		const target = frame.locator("b");
		await expect(target).toHaveText("target phrase");
		await expect(page.locator(".hpp-preview-title > span")).toHaveText("folder/example.html");
		await expect(page.getByRole("button", { name: "Open link" })).toBeVisible();
		const previewColors = await target.evaluate((el) => {
			const win = el.ownerDocument.defaultView!;
			const normal = win.getComputedStyle(el);
			const highlight = win.getComputedStyle(el, "::highlight(hpp-hover-target)");
			return { text: normal.color, highlightText: highlight.color, background: highlight.backgroundColor };
		});
		expect(previewColors.highlightText).toBe(previewColors.text);
		expect(previewColors.background).toMatch(/(?:\/|,) 0\.\d+\)$/);
		await expect.poll(() => target.evaluate((el) => {
			const rect = el.getBoundingClientRect();
			return Math.abs((rect.top + rect.bottom) / 2 - el.ownerDocument.defaultView!.innerHeight / 2);
		})).toBeLessThan(20);
		expect(await page.locator("iframe").evaluate((el: HTMLIFrameElement) =>
			Reflect.get(el.contentWindow!, "executed"))).toBeUndefined();
		const bounds = await page.locator("iframe").boundingBox();
		const titleBounds = await page.locator(".hpp-preview-title").boundingBox();
		expect(bounds).not.toBeNull();
		expect(titleBounds).not.toBeNull();
		expect(bounds!.y).toBeGreaterThanOrEqual(titleBounds!.y + titleBounds!.height);
		expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
		await expect(page).toHaveScreenshot(`preview-${width}.png`);
	});

	test(`Markdown backlink preview identifies the source link at ${width}px`, async ({ page }) => {
		await page.setViewportSize({ width, height: 600 });
		await page.setContent(`<style>body { --interactive-accent: #7642b6; --text-muted: #666; --background-modifier-border: #ccc; --font-ui-small: 14px; --font-semibold: 600; --size-4-2: 8px; }</style>
		<div class="hover-popover"><div id="preview" class="file-embed">
			<p><a data-href="example.html#hl=1">Open highlight</a></p><p><a data-href="other.html">Another link</a></p>
		</div></div>`);
		await page.addStyleTag({ content: readFileSync("styles.css", "utf8") });
		await page.evaluate(() => {
			Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: { cls: string; prepend?: boolean }) {
				const el = this.ownerDocument.createElement("div");
				el.className = options.cls;
				if (options.prepend) this.prepend(el); else this.append(el);
				return el;
			});
			Reflect.set(HTMLElement.prototype, "createSpan", function (this: HTMLElement, options: { cls?: string; text: string }) {
				const el = this.ownerDocument.createElement("span");
				el.className = options.cls ?? "";
				el.textContent = options.text;
				this.append(el);
				return el;
			});
			Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag: string, options: { cls: string; attr: Record<string, string> }) {
				const el = this.ownerDocument.createElement(tag);
				el.className = options.cls;
				for (const [name, value] of Object.entries(options.attr)) el.setAttribute(name, value);
				this.append(el);
				return el;
			});
		});
		await page.addScriptTag({ content: bundle });
		await page.evaluate(() => window.htmlSelectionTest.markdownPreview(document.querySelector<HTMLElement>("#preview")!));
		await expect(page.locator(".hpp-preview-reference")).toHaveText("Link: Open highlight (line 5)");
		await expect(page.locator("a.hpp-reference-marker")).toHaveText("Open highlight");
		await expect(page.getByRole("button", { name: "Open link" })).toBeVisible();
		const bounds = await page.locator(".hpp-preview-title").boundingBox();
		expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
		await expect(page).toHaveScreenshot(`markdown-preview-${width}.png`);
	});
}

for (const theme of ["light", "dark"]) {
	test(`navigation highlight fades transparently over a saved highlight in ${theme} theme`, async ({ page }, testInfo) => {
		await page.setContent(`<style>body { --interactive-accent: ${theme === "light" ? "#8b20bc" : "#c478f0"}; }</style>
			<iframe sandbox="allow-same-origin"></iframe><div id="toolbar"><button>Green</button></div>`);
		await page.addScriptTag({ content: bundle });
		await page.locator("iframe").evaluate((frame: HTMLIFrameElement, dark) => {
			frame.srcdoc = `<style>body { background: ${dark ? "#222" : "#fff"}; } .single-file-highlight { background: ${dark ? "#174f75" : "#95d0ff"}; color: ${dark ? "#fff" : "#000"}; }</style><span class="single-file-highlight">persistent target</span>`;
		}, theme === "dark");
		await page.frameLocator("iframe").locator(".single-file-highlight").waitFor();
		const result = await page.evaluate(async () => {
			const frame = document.querySelector<HTMLIFrameElement>("iframe")!;
			window.htmlSelectionTest.mount(frame, document.querySelector<HTMLElement>("#toolbar")!);
			window.htmlSelectionTest.flashPersistent();
			const win = frame.contentWindow!;
			const target = frame.contentDocument!.querySelector<HTMLElement>(".single-file-highlight")!;
			const probe = document.createElement("span");
			probe.style.backgroundColor = "color-mix(in srgb, var(--interactive-accent) 55%, transparent)";
			document.body.append(probe);
			const accentColor = getComputedStyle(probe).backgroundColor;
			probe.remove();
			const read = () => {
				const normal = win.getComputedStyle(target);
				const flash = win.getComputedStyle(target, "::highlight(hpp-flash-blue)");
				return { text: normal.color, saved: normal.backgroundColor, flashText: flash.color, flash: flash.backgroundColor };
			};
			await new Promise((resolve) => setTimeout(resolve, 120));
			const early = read();
			await new Promise((resolve) => setTimeout(resolve, 250));
			return { accentColor, early, later: read() };
		});
		await page.screenshot({ path: testInfo.outputPath(`navigation-flash-${theme}.png`) });
		expect(result.early.saved).toBe(theme === "dark" ? "rgb(23, 79, 117)" : "rgb(149, 208, 255)");
		expect(result.early.flashText).toBe(result.early.text);
		const channels = (color: string): number[] =>
			color.split(" / ")[0].replace("color(srgb ", "").split(" ").map(Number);
		const actualChannels = channels(result.early.flash);
		const accentChannels = channels(result.accentColor);
		expect(actualChannels).toHaveLength(3);
		expect(accentChannels).toHaveLength(3);
		actualChannels.forEach((channel, index) => expect(channel).toBeCloseTo(accentChannels[index], 4));
		const earlyAlpha = Number(/(?:\/|,) ([\d.]+)\)$/.exec(result.early.flash)?.[1]);
		const laterAlpha = Number(/(?:\/|,) ([\d.]+)\)$/.exec(result.later.flash)?.[1]);
		expect(earlyAlpha).toBeGreaterThan(0.1);
		expect(earlyAlpha).toBeLessThan(0.8);
		expect(laterAlpha).toBeGreaterThan(0);
		expect(laterAlpha).toBeLessThan(earlyAlpha);
	});
}

test("reduced motion keeps the translucent navigation highlight steady until it clears", async ({ page }) => {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.setContent('<iframe sandbox="allow-same-origin"></iframe><div id="toolbar"><button>Green</button></div>');
	await page.addScriptTag({ content: bundle });
	await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
		frame.srcdoc = '<span class="single-file-highlight">persistent target</span>';
	});
	await page.frameLocator("iframe").locator(".single-file-highlight").waitFor();
	const colors = await page.evaluate(async () => {
		const frame = document.querySelector<HTMLIFrameElement>("iframe")!;
		window.htmlSelectionTest.mount(frame, document.querySelector<HTMLElement>("#toolbar")!);
		window.htmlSelectionTest.flashPersistent();
		const target = frame.contentDocument!.querySelector<HTMLElement>(".single-file-highlight")!;
		const color = () => frame.contentWindow!.getComputedStyle(target, "::highlight(hpp-flash-blue)").backgroundColor;
		await new Promise((resolve) => setTimeout(resolve, 100));
		const first = color();
		await new Promise((resolve) => setTimeout(resolve, 250));
		return [first, color()];
	});
	expect(colors[0]).toMatch(/(?:\/|,) 0\.55\)$/);
	expect(colors[1]).toBe(colors[0]);
	await expect.poll(() => page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
		let found = false;
		frame.contentDocument!.defaultView!.CSS.highlights.forEach((_highlight, name) => {
			if (name === "hpp-flash-blue") found = true;
		});
		return found;
	}), { timeout: 2000 }).toBe(false);
});

test("a persistent highlight visibly flashes and scrolls the actual target into view", async ({ page }) => {
	await page.setContent('<iframe sandbox="allow-same-origin" style="width:600px;height:300px"></iframe><div id="toolbar"><button>Green</button></div>');
	await page.addScriptTag({ content: bundle });
	await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => {
		frame.srcdoc = `<style>.single-file-highlight { background: #95d0ff !important; color: #000 !important; }</style>
			<div style="height:1000px"></div><span class="single-file-highlight">persistent target</span><div style="height:1000px"></div>`;
	});
	const target = page.frameLocator("iframe").locator(".single-file-highlight");
	await target.waitFor();
	await page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("iframe")!;
		window.htmlSelectionTest.mount(frame, document.querySelector<HTMLElement>("#toolbar")!);
	});
	await target.scrollIntoViewIfNeeded();
	const before = await target.screenshot();
	await page.evaluate(() => window.htmlSelectionTest.flashPersistent());
	const during = await target.screenshot();
	expect(during.equals(before)).toBe(false);
	await expect.poll(async () => (await target.screenshot()).equals(before), { timeout: 3000 }).toBe(true);
	await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => frame.contentWindow!.scrollTo(0, 0));
	await page.evaluate(() => window.htmlSelectionTest.flashPersistent());
	await expect.poll(() => target.evaluate((el) => {
		const rect = el.getBoundingClientRect();
		return Math.abs((rect.top + rect.bottom) / 2 - el.ownerDocument.defaultView!.innerHeight / 2);
	})).toBeLessThan(10);
});
