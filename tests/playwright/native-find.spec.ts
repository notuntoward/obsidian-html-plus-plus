import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";
import type {
	createNativeFindBar,
	findTextInDocument,
	NativeFindBar,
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
			findTextInDocument: typeof findTextInDocument;
		};
	}
}

const bundle = buildSync({
	stdin: {
		contents: `
			import { createNativeFindBar, findTextInDocument } from "./src/view/native-find";
			globalThis.htmlFindTest = { createNativeFindBar, findTextInDocument };
		`,
		resolveDir: process.cwd(),
	},
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const [width, theme] of [[280, "dark"], [760, "light"]] as const) {
	test(`standalone HTML find works in a sandboxed frame at ${width}px`, async ({ page }, testInfo) => {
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
					const result = window.htmlFindTest.findTextInDocument(
						frame.contentDocument!,
						query,
						backwards,
					);
					bar.status.textContent =
						result === "found"
							? "Match found"
							: result === "not-found"
								? "No matches"
								: result === "unavailable"
									? "Native find is unavailable in this window."
									: "";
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

		const layout = await page.locator(".hpp-find-bar").evaluate((bar) => {
			const rect = bar.getBoundingClientRect();
			const root = document.querySelector("#view")!.getBoundingClientRect();
			const inputRect = bar.querySelector("input")!.getBoundingClientRect();
			return {
				width: rect.width,
				rootWidth: root.width,
				inputWidth: inputRect.width,
				overflow: bar.scrollWidth - bar.clientWidth,
				right: rect.right,
				rootRight: root.right,
			};
		});
		expect(layout.width).toBeLessThanOrEqual(layout.rootWidth);
		expect(layout.inputWidth).toBeGreaterThan(40);
		expect(layout.overflow).toBe(0);
		expect(layout.right).toBeLessThanOrEqual(layout.rootRight);
		await page.screenshot({ path: testInfo.outputPath("html-find.png") });

		await page.getByRole("button", { name: "Close find" }).click();
		await expect(input).not.toBeVisible();
	});
}
