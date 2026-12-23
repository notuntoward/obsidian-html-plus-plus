import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { TFile } from "obsidian";
			import { editorInfoField } from "obsidian";
			import { EditorView } from "@codemirror/view";
			import { registerAnnotationEmbeds } from "./src/view/annotation-embed";
			const file = Object.assign(new TFile(), { path: "page.html", basename: "page" });
			const plugin = {
				app: {
					metadataCache: { getFirstLinkpathDest: () => file },
					vault: { cachedRead: async () => '<img src="https://example.invalid/leak"><p><mark class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">' + "long quoted text ".repeat(20) + '</mark></p>' },
				},
				register(callback) {
					window.addEventListener("pagehide", callback, { once: true });
				},
				registerMarkdownPostProcessor(callback) {
					const section = document.querySelector(".section");
					if (section) callback(section, { sourcePath: "source.md", addChild: child => plugin.register(() => child.unload()) });
				},
				registerEditorExtension(extension) {
					const host = document.querySelector(".editor-host");
					if (!host) return;
					const view = new EditorView({ parent: host, extensions: [editorInfoField.init(() => ({ file })), extension] });
					const embed = document.createElement("div");
					embed.className = "internal-embed file-embed mod-generic";
					embed.setAttribute("src", "page.html#hl=1");
					view.dom.append(embed);
				},
			};
			registerAnnotationEmbeds(plugin);
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

function installDom(name: string): void {
	document.body.className = `theme-${name}`;
	type Options = { cls?: string; text?: string; attr?: Record<string, string> };
	const create = function (this: HTMLElement, tag: string, options: Options = {}): HTMLElement {
		const child = this.ownerDocument.createElement(tag);
		if (options.cls) child.className = options.cls;
		if (options.text) child.textContent = options.text;
		for (const [key, value] of Object.entries(options.attr ?? {})) child.setAttribute(key, value);
		this.append(child);
		return child;
	};
	Reflect.set(HTMLElement.prototype, "createEl", create);
	Reflect.set(HTMLElement.prototype, "createDiv", function (this: HTMLElement, options: Options) { return create.call(this, "div", options); });
	Reflect.set(HTMLElement.prototype, "empty", function (this: HTMLElement) { this.replaceChildren(); });
	Reflect.set(HTMLElement.prototype, "hasClass", function (this: HTMLElement, value: string) { return this.classList.contains(value); });
	Reflect.set(HTMLElement.prototype, "addClass", function (this: HTMLElement, value: string) { this.classList.add(value); });
	Reflect.set(HTMLElement.prototype, "removeClass", function (this: HTMLElement, value: string) { this.classList.remove(value); });
	Reflect.set(Node.prototype, "instanceOf", function (this: Node, type: typeof HTMLElement) { return this instanceof type; });
}

for (const width of [280, 760]) {
	for (const theme of ["light", "dark"]) {
		test(`annotation embed wraps at ${width}px in ${theme} theme`, async ({ page }) => {
			await page.setViewportSize({ width, height: 500 });
			await page.setContent(`<style>
				:root { --size-4-2: 8px; --interactive-accent: purple; --text-error: red; }
				body { margin: 0; font: 16px sans-serif; } body.theme-dark { color: white; background: #222; }
				button { font: inherit; max-width: 100%; white-space: normal; }
			</style><div class="section"><span class="internal-embed file-embed mod-generic" src="page.html#hl=1"></span></div>`);
			await page.addStyleTag({ path: "styles.css" });
			await page.evaluate(installDom, theme);
			let requests = 0;
			await page.route("https://example.invalid/**", async (route) => { requests++; await route.abort(); });
			await page.addScriptTag({ content: bundle });
			const embed = page.locator(".hpp-annotation-embed");
			await expect(embed.locator("blockquote")).toContainText("long quoted text");
			await expect(embed.getByRole("button", { name: "Open annotation in page" })).toBeVisible();
			expect(await embed.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			expect(requests).toBe(0);
			await expect(page).toHaveScreenshot(`embed-${width}-${theme}.png`);
		});
	}
}

test("renders a dynamically inserted Live Preview embed", async ({ page }) => {
	await page.setContent('<div class="editor-host"></div>');
	await page.evaluate(installDom, "light");
	await page.addScriptTag({ content: bundle });
	await expect(page.locator(".editor-host .hpp-annotation-embed blockquote")).toContainText("long quoted text");
});
