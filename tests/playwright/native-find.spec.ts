import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";
import type {
	createNativeFindBar,
	NativeFindBar,
	SnapshotFind,
} from "../../src/view/native-find";

type DomElementOptions = {
	cls?: string | string[];
	text?: string | DocumentFragment;
	attr?: Record<string, string | number | boolean | null>;
};

declare global {
	interface Window {
		htmlFindTest: {
			createNativeFindBar: typeof createNativeFindBar;
			selectFixtureText: (doc: Document, query: string, backwards: boolean) => boolean;
			SnapshotFind: typeof SnapshotFind;
		};
	}
}

const bundle = buildSync({
	stdin: {
		contents: `
			import { createNativeFindBar, SnapshotFind } from "./src/view/native-find";
			globalThis.htmlFindTest = {
				createNativeFindBar, SnapshotFind,
				selectFixtureText: (doc, query, backwards) =>
					doc.defaultView.find(query.trim(), false, backwards, true, false, false, false),
			};
		`,
		resolveDir: process.cwd(),
	},
	bundle: true,
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const [width, theme] of [[280, "dark"], [760, "light"]] as const) {
	test(`HTML find controls fit a native-selection fixture at ${width}px`, async ({ page }, testInfo) => {
		await page.setViewportSize({ width, height: 480 });
		await page.setContent(`
			<style>
				:root {
					--background-secondary: #f0f0f0;
					--background-modifier-border: #888;
					--background-modifier-form-field: #fff;
					--background-modifier-border-focus: #705dcf;
					--input-radius: 4px;
					--radius-m: 6px;
					--shadow-s: 0 1px 3px #0003;
					--size-2-1: 4px;
					--size-4-1: 4px;
					--size-4-2: 8px;
					--font-ui-smaller: 12px;
					--font-ui-small: 13px;
					--layer-popover: 20;
					--text-normal: #222;
					--text-muted: #666;
				}
				body { font: 14px sans-serif; margin: 0; }
				body.theme-dark {
					--background-secondary: #292929;
					--background-modifier-border: #777;
					--background-modifier-form-field: #202020;
					--text-normal: #eee;
					--text-muted: #aaa;
				}
				.hpp-view { height: 400px; position: relative; width: 100%; }
			</style>
			<div class="hpp-view" id="view">
				<iframe id="frame" sandbox="allow-same-origin"></iframe>
			</div>
		`);
		await page.evaluate((mode) => {
			document.body.classList.add(`theme-${mode}`);
			const create = function <T extends HTMLElement>(
				parent: HTMLElement,
				tag: string,
				options?: string | DomElementOptions,
			): T {
				const element = document.createElement(tag) as T;
				const details = typeof options === "string" ? { cls: options } : options;
				if (Array.isArray(details?.cls)) element.classList.add(...details.cls);
				else if (details?.cls) element.className = details.cls;
				if (typeof details?.text === "string") element.textContent = details.text;
				else if (details?.text) element.append(details.text);
				for (const [name, value] of Object.entries(details?.attr ?? {})) {
					if (value === null) element.removeAttribute(name);
					else element.setAttribute(name, String(value));
				}
				parent.appendChild(element);
				return element;
			};
			Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options) {
				return create<HTMLDivElement>(this, "div", options);
			});

			Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag, options) {
				return create<HTMLElement>(this, tag, options);
			});
		}, theme);
		await page.addStyleTag({ path: path.resolve("styles.css") });
		await page.addScriptTag({ content: bundle });
		await page.locator("#frame").evaluate((frame) => {
			if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
			frame.srcdoc = "<main><p>alpha <b>beta</b></p><p>beta again</p></main>";
		});
		await page.frameLocator("#frame").locator("main").waitFor();
		await page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>("#frame")!;
			let bar: NativeFindBar;
			bar = window.htmlFindTest.createNativeFindBar(
				document.querySelector<HTMLElement>("#view")!,
				(query, backwards) => {
					const found = window.htmlFindTest.selectFixtureText(
						frame.contentDocument!,
						query,
						backwards,
					);
					bar.status.textContent = found ? "Match found" : "No matches";
				},
				() => bar.element.remove(),
			);
		});

		const input = page.getByRole("searchbox", { name: "Find in HTML snapshot" });
		await input.fill("beta");
		const selectedParagraph = () =>
			page.locator("#frame").evaluate((frame) =>
				frame instanceof HTMLIFrameElement
					? frame.contentWindow?.getSelection()?.anchorNode?.parentElement?.closest("p")?.textContent
					: null,
			);
		await expect(selectedParagraph()).resolves.toBe("alpha beta");
		await expect(page.getByRole("status")).toHaveText("Match found");
		await page.getByRole("button", { name: "Next match" }).click();
		await expect(selectedParagraph()).resolves.toBe("beta again");
		await page.getByRole("button", { name: "Previous match" }).click();
		await expect(selectedParagraph()).resolves.toBe("alpha beta");

		await page.getByRole("status").evaluate((status) => { status.textContent = "2 of 12 matches"; });
		const layout = await page.locator(".hpp-find-bar").evaluate((bar) => {
			const rect = bar.getBoundingClientRect();
			const root = document.querySelector("#view")!.getBoundingClientRect();
			const inputRect = bar.querySelector("input")!.getBoundingClientRect();
			const statusRect = bar.querySelector(".hpp-find-status")!.getBoundingClientRect();
			return {
				width: rect.width,
				rootWidth: root.width,
				inputWidth: inputRect.width,
				overflow: bar.scrollWidth - bar.clientWidth,
				left: rect.left,
				rootLeft: root.left,
				right: rect.right,
				rootRight: root.right,
				statusRight: statusRect.right,
				inputLeft: inputRect.left,
				statusCenter: statusRect.top + statusRect.height / 2,
				inputCenter: inputRect.top + inputRect.height / 2,
			};
		});
		expect(layout.width).toBeLessThanOrEqual(layout.rootWidth);
		expect(layout.inputWidth).toBeGreaterThan(40);
		expect(layout.overflow).toBe(0);
		expect(layout.left).toBeGreaterThanOrEqual(layout.rootLeft);
		expect(layout.right).toBeLessThanOrEqual(layout.rootRight);
		expect(layout.statusRight).toBeLessThanOrEqual(layout.inputLeft);
		expect(Math.abs(layout.statusCenter - layout.inputCenter)).toBeLessThanOrEqual(1);
		await page.screenshot({ path: testInfo.outputPath("find-counter.png") });
		const controlsStyle = await page.addStyleTag({
			content: ".hpp-find-button { font: 14px sans-serif; padding: 6px 12px; }",
		});
		await expect.poll(() => page.locator(".hpp-find-bar").evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBe(0);
		await expect.poll(() => input.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(40);
		await expect.poll(() => page.getByRole("status").evaluate((status) => status.getBoundingClientRect().height)).toBeLessThan(20);
		await page.screenshot({ path: testInfo.outputPath("find-counter-large-controls.png") });
		await page.getByRole("status").evaluate((status) => { status.textContent = "No matches in this snapshot"; });
		await expect.poll(() => page.locator(".hpp-find-bar").evaluate((bar) => bar.scrollWidth - bar.clientWidth)).toBe(0);
		await expect.poll(() => input.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThanOrEqual(40);
		await expect.poll(() => page.getByRole("status").evaluate((status) => status.getBoundingClientRect().height)).toBeLessThan(60);
		await page.screenshot({ path: testInfo.outputPath("find-no-matches.png") });
		await controlsStyle.evaluate((style) => style.parentNode?.removeChild(style));
		await page.getByRole("status").evaluate((status) => { status.textContent = "2 of 12 matches"; });
		await expect(page).toHaveScreenshot(`html-find-${width}.png`);

		await page.getByRole("button", { name: "Close find" }).click();
		await expect(input).not.toBeVisible();
	});
}

test("standalone HTML find restarts from the first match when the query changes", async ({ page }) => {
	await page.setContent(`
		<div class="hpp-view" id="view">
			<iframe id="frame" sandbox="allow-same-origin"></iframe>
		</div>
	`);
	await page.evaluate(() => {
		const create = function <T extends HTMLElement>(
			parent: HTMLElement,
			tag: string,
			options?: string | DomElementOptions,
		): T {
			const element = document.createElement(tag) as T;
			const details = typeof options === "string" ? { cls: options } : options;
			if (Array.isArray(details?.cls)) element.classList.add(...details.cls);
			else if (details?.cls) element.className = details.cls;
			if (typeof details?.text === "string") element.textContent = details.text;
			for (const [name, value] of Object.entries(details?.attr ?? {})) {
				if (value === null) element.removeAttribute(name);
				else element.setAttribute(name, String(value));
			}
			parent.appendChild(element);
			return element;
		};
		Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options) {
			return create<HTMLDivElement>(this, "div", options);
		});
		Reflect.set(HTMLElement.prototype, "createEl", function (this: HTMLElement, tag, options) {
			return create<HTMLElement>(this, tag, options);
		});
	});
	await page.addStyleTag({ path: path.resolve("styles.css") });
	await page.addScriptTag({ content: bundle });
	await page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		frame.srcdoc = "<main><p>alpha beta</p><p>beta alpha</p></main>";
	});
	await page.frameLocator("#frame").locator("main").waitFor();
	await page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("#frame")!;
		const find = new window.htmlFindTest.SnapshotFind(frame.contentDocument!);
		let bar: NativeFindBar;
		bar = window.htmlFindTest.createNativeFindBar(
			document.querySelector<HTMLElement>("#view")!,
			(query, backwards, restart) => {
				bar.status.textContent = find.search(query, backwards, restart ?? false);
			},
			() => {},
		);
	});

	const input = page.getByRole("searchbox", { name: "Find in HTML snapshot" });
	await input.fill("beta");
	await page.getByRole("button", { name: "Next match" }).click();
	await expect(page.getByRole("status")).toHaveText("2 of 2 matches");
	await input.fill("alpha");
	await expect(page.getByRole("status")).toHaveText("1 of 2 matches");
	await expect(page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		const doc = frame.contentDocument!;
		const marker = doc.querySelector("[data-hpp-find-overlay]")!.shadowRoot!
			.querySelector("[data-current]")!.getBoundingClientRect();
		const first = doc.querySelector("p")!.getBoundingClientRect();
		return marker.top < first.bottom && marker.bottom > first.top;
	})).resolves.toBe(true);
});

test("basic search counts visible matches, wraps, and clears frame-local markers", async ({ page }) => {
	await page.setContent('<iframe id="frame" sandbox="allow-same-origin"></iframe>');
	await page.addScriptTag({ content: bundle });
	await page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		frame.srcdoc = '<style> .hidden { display:none }</style><p>İ Alpha <b>beta</b></p><p>beta again</p><p class="hidden">beta hidden</p><script>beta</script>';
	});

	await page.frameLocator("#frame").locator("p").first().waitFor();
	const result = await page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("#frame")!;
		const doc = frame.contentDocument!;
		const before = doc.documentElement.outerHTML;
		const selection = doc.defaultView!.getSelection()!;
		const selected = doc.createRange();
		selected.selectNodeContents(doc.querySelector("b")!);
		selection.addRange(selected);
		const find = new window.htmlFindTest.SnapshotFind(doc);
		const status = [find.search("BETA", false, true), find.search("BETA", false, false), find.search("BETA", false, false), find.search("BETA", true, false)];
		const overlay = doc.querySelector("[data-hpp-find-overlay]")!.shadowRoot!;
		const active = overlay.querySelector<HTMLElement>("[data-current]")!.getBoundingClientRect();
		const second = doc.querySelectorAll("p")[1].getBoundingClientRect();
		const markers = {
			other: overlay.querySelectorAll(".marker:not([data-current])").length,
			current: overlay.querySelectorAll("[data-current]").length,
			selectedSecond: active.top < second.bottom && active.bottom > second.top,
		};
		const missing = find.search("missing", false, true);
		find.clear();
		return { status, markers, missing, cleared: !doc.querySelector("[data-hpp-find-overlay]"), unchanged: before === doc.documentElement.outerHTML, selection: selection.toString() };
	});
	expect(result).toEqual({
		status: ["1 of 2 matches", "2 of 2 matches", "1 of 2 matches", "2 of 2 matches"],
		markers: { other: 1, current: 1, selectedSecond: true },
		missing: "No matches in this snapshot",
		cleared: true,
		unchanged: true,
		selection: "beta",
	});
});

test("basic search scrolls a match inside a nested scrolling container into view", async ({ page }) => {
	await page.setContent('<iframe id="frame" sandbox="allow-same-origin"></iframe>');
	await page.addScriptTag({ content: bundle });
	await page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		frame.srcdoc = '<div id="scroller" style="height:80px;overflow:auto"><div style="height:500px"></div><p>needle</p></div>';
	});
	await page.frameLocator("#frame").locator("#scroller").waitFor();
	const result = await page.evaluate(() => {
		const doc = document.querySelector<HTMLIFrameElement>("#frame")!.contentDocument!;
		const find = new window.htmlFindTest.SnapshotFind(doc);
		const status = find.search("needle", false, true);
		return { status, scrollTop: doc.querySelector<HTMLElement>("#scroller")!.scrollTop };
	});
	expect(result.status).toBe("1 of 1 match");
	expect(result.scrollTop).toBeGreaterThan(0);
});

test("basic search marker covers overflowing descenders and uses the theme accent", async ({ page }, testInfo) => {
	await page.setContent('<style>iframe { --color-accent: rgb(112, 93, 207); --color-yellow: rgb(220, 180, 0); --radius-s: 6px; }</style><iframe id="frame" sandbox="allow-same-origin" style="width:700px;height:200px;border:0"></iframe>');
	await page.addScriptTag({ content: bundle });
	await page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		frame.srcdoc = '<style>@font-face{font-family:OverflowingSerif;src:local("Georgia");ascent-override:70%;descent-override:0%}body{font:42px/1.3 OverflowingSerif,serif}</style><p>from progressive activists</p>';
	});
	await page.frameLocator("#frame").locator("p").waitFor();
	const result = await page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("#frame")!;
		const doc = frame.contentDocument!;
		const find = new window.htmlFindTest.SnapshotFind(doc);
		Reflect.set(window, "findForMarkerTest", find);
		find.search("progressive", false, true);
		const text = doc.querySelector("p")!.firstChild!;
		const range = doc.createRange();
		range.setStart(text, 5);
		range.setEnd(text, 16);
		const canvas = doc.createElement("canvas");
		const context = canvas.getContext("2d")!;
		context.font = doc.defaultView!.getComputedStyle(range.startContainer.parentElement!).font;
		const metrics = context.measureText("progressive");
		const marker = doc.querySelector("[data-hpp-find-overlay]")?.shadowRoot?.querySelector<HTMLElement>("[data-current]");
		if (!marker) return null;
		return {
			bottom: marker.getBoundingClientRect().bottom,
			glyphBottom: range.getBoundingClientRect().top + metrics.fontBoundingBoxAscent + metrics.actualBoundingBoxDescent,
			background: doc.defaultView!.getComputedStyle(marker).backgroundColor,
			radius: doc.defaultView!.getComputedStyle(marker).borderRadius,
		};
	});
	expect(result).not.toBeNull();
	expect(result!.bottom).toBeGreaterThanOrEqual(result!.glyphBottom);
	expect(result!.background).toBe("color(srgb 0.439216 0.364706 0.811765 / 0.22)");
	expect(result!.radius).not.toBe("0px");
	await page.screenshot({ path: testInfo.outputPath("find-descenders.png") });
	const updated = await page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("#frame")!;
		const find: SnapshotFind = Reflect.get(window, "findForMarkerTest");
		frame.style.setProperty("--color-accent", "rgb(16, 110, 150)");
		find.refreshAppearance();
		const marker = frame.contentDocument!.querySelector("[data-hpp-find-overlay]")!.shadowRoot!.querySelector<HTMLElement>("[data-current]")!;
		const background = frame.contentWindow!.getComputedStyle(marker).backgroundColor;
		find.clear();
		return { background, removed: !frame.contentDocument!.querySelector("[data-hpp-find-overlay]") };
	});
	expect(updated.background).toBe("color(srgb 0.0627451 0.431373 0.588235 / 0.22)");
	expect(updated.removed).toBe(true);
});

test("rounded markers follow wrapped text and nested scrolling", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 320, height: 360 });
	await page.setContent('<style>iframe { --color-accent: rgb(185, 165, 255); --radius-s: 6px; }</style><iframe id="frame" sandbox="allow-same-origin" style="width:240px;height:230px;border:0"></iframe>');
	await page.addScriptTag({ content: bundle });
	await page.locator("#frame").evaluate((frame) => {
		if (!(frame instanceof HTMLIFrameElement)) throw new Error("Expected an iframe");
		frame.srcdoc = '<style>body{background:#202020;color:#eee;font:24px/1.2 sans-serif}#scroll{width:100px;height:120px;overflow:auto}.spacer{height:220px}</style><div id="scroll"><div class="spacer"></div><p>alpha <b>beta</b> and alpha beta</p></div>';
	});
	await page.frameLocator("#frame").locator("#scroll").waitFor();
	const initial = await page.evaluate(() => {
		const doc = document.querySelector<HTMLIFrameElement>("#frame")!.contentDocument!;
		const find = new window.htmlFindTest.SnapshotFind(doc);
		Reflect.set(window, "findForScrollTest", find);
		const status = find.search("alpha beta", false, true);
		const overlay = doc.querySelector("[data-hpp-find-overlay]")!.shadowRoot!;
		const scroll = doc.querySelector<HTMLElement>("#scroll")!;
		const bounds = scroll.getBoundingClientRect();
		const markers = Array.from(overlay.querySelectorAll<HTMLElement>("[data-current]"), (marker) => {
			const rect = marker.getBoundingClientRect();
			return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
		});
		return { status, markers, bounds: { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right } };
	});
	expect(initial.status).toBe("1 of 2 matches");
	expect(initial.markers.length).toBeGreaterThan(1);
	for (const marker of initial.markers) {
		expect(marker.top).toBeGreaterThanOrEqual(initial.bounds.top);
		expect(marker.bottom).toBeLessThanOrEqual(initial.bounds.bottom);
		expect(marker.left).toBeGreaterThanOrEqual(initial.bounds.left);
		expect(marker.right).toBeLessThanOrEqual(initial.bounds.right);
	}
	await page.screenshot({ path: testInfo.outputPath("find-wrapped-dark.png") });
	await page.frameLocator("#frame").locator("#scroll").evaluate((scroll) => { scroll.scrollTop = 0; });
	await expect.poll(() => page.evaluate(() => {
		const doc = document.querySelector<HTMLIFrameElement>("#frame")!.contentDocument!;
		return doc.querySelector("[data-hpp-find-overlay]")!.shadowRoot!.querySelectorAll("[data-current]").length;
	})).toBe(0);
	await page.evaluate(() => {
		const find: SnapshotFind = Reflect.get(window, "findForScrollTest");
		find.clear();
	});
});
