// EXPERIMENTAL real-Obsidian checks; run with `npm run test:obsidian`.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import * as path from "node:path";
import { chromium, expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type ObsidianRun } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";
import type { App, MarkdownView, Plugin } from "obsidian";

type AutomationPlugin = Plugin & {
	settings: {
		linkTemplatePreset: string;
		autoCopyHighlightLink: boolean;
		autoFocusPasteTarget: boolean;
		autoPasteHighlightLink: boolean;
	};
};
type AutomationClipboard = { readText(): string; writeText(text: string): void };

const REPO = path.resolve(__dirname, "..", "..");
const COMMANDS = [
	"recover-note-drafts", "find-in-html", "insert-annotation-link", "toggle-annotation-sidebar",
	"undo-annotation-write", "redo-annotation-write", "save-web-page-as-html", "cancel-save-page", "reveal-last-capture",
	"highlight-selection-yellow", "highlight-selection-pink", "highlight-selection-blue", "highlight-selection-green",
	"highlight-selection-default", "next-annotation", "previous-annotation", "zoom-in-html-view", "zoom-out-html-view",
	"add-note", "arm-highlighter-blue", "arm-highlighter-green", "arm-highlighter-pink", "arm-highlighter-yellow",
	"cleanup-keep-only", "cleanup-remove-elements", "copy-highlight-link", "fit-snapshot-width", "focus-html-toolbar",
	"open-link-format-menu", "select-tool", "toggle-annotations", "toggle-highlighter", "toggle-linked-highlight-marks",
	"copy-pdf-page-link", "copy-pdf-selection-link", "copy-pdf-view-link", "delete-selected-pdf-annotation",
	"edit-selected-pdf-annotation", "recover-staged-pdf", "resize-area-embed",
];

let run: ObsidianRun;
let captureServer: Server;
let resourceServer: Server;
let captureOrigin: string;
let resourceOrigin: string;
let pageLoads = 0;

test.describe.configure({ mode: "default" });
test.beforeAll(async () => {
	captureServer = createServer((request, response) => {
		if (request.url === "/cached-canvas") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end(`<html><head><title>Cached renderer</title></head><body><h1>Cached canvas dashboard</h1>
				<canvas id="cached-renderer" width="120" height="80"></canvas><script>
				const schedule = requestAnimationFrame.bind(window);
				const gl = document.querySelector('canvas').getContext('webgl', { preserveDrawingBuffer: false });
				if (!gl) throw new Error("WebGL is unavailable");
				function draw() {
					gl.clearColor(1, .25, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); schedule(draw);
				}
				schedule(draw);
			</script></body></html>`);
			return;
		}
		if (request.url === "/hydrated-dashboard") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end(`<html><head><title>Loading dashboard</title></head><body><div id="app" class="_dash-loading">Loading...</div><script>
				setTimeout(() => {
					document.title = "Dispatch dashboard";
					document.getElementById("app").outerHTML = '<main><h1>Cedar Valley Power</h1><p>Customers out: 20</p><svg width="120" height="60"><rect width="120" height="60" fill="blue"/></svg><span id="clock">0</span></main>';
					setInterval(() => document.getElementById("clock").textContent = String(Date.now()), 200);
				}, 1200);
			</script></body></html>`);
			return;
		}
		if (request.url === "/cross-origin-image") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end(`<html><head><title>Cross origin image</title></head><body><img alt="Cross origin image" src="${resourceOrigin}/image.svg"></body></html>`);
			return;
		}
		if (request.url === "/embedded-frame") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end(`<html><head><title>Embedded frame</title></head><body><iframe title="Embedded article" src="${resourceOrigin}/frame" width="600" height="300"></iframe></body></html>`);
			return;
		}
		if (request.url === "/plotly-svg") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end('<html><head><title>Plot fixture</title><style>.main-svg{width:100%;height:auto}.plotly-graph-div{width:100%}</style></head><body><div style="width:800px"><div class="plotly-graph-div"><div class="svg-container" style="width:800px"><svg class="main-svg" width="800" height="400"><circle cx="760" cy="200" r="10"/></svg></div></div></div></body></html>');
			return;
		}
		if (request.url === "/responsive-image") {
			response.writeHead(200, { "content-type": "text/html" });
			response.end('<html><head><title>Responsive image fixture</title></head><body><div style="position:relative"><img class="hide-when-no-script" aria-label="image unavailable" style="position:absolute" src="/small.svg"><picture><source media="(min-width: 1200px)" srcset="/large.svg"><img src="/small.svg"></picture></div></body></html>');
			return;
		}
		if (request.url === "/large.svg" || request.url === "/small.svg") {
			response.writeHead(200, { "content-type": "image/svg+xml" });
			const width = request.url === "/large.svg" ? 1280 : 320;
			response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100"><rect width="${width}" height="100" fill="green"/></svg>`);
			return;
		}
		if (request.url === "/blocked") {
			response.writeHead(403, { "content-type": "text/html" });
			response.end("<title>Access denied</title>");
			return;
		}
		if (request.url === "/slow") {
			setTimeout(() => {
				response.writeHead(200, { "content-type": "text/html" });
				response.end("<html><head><title>Slow page</title></head><body>Capture fixture</body></html>");
			}, 2500);
			return;
		}
		if (request.url === "/page") pageLoads += 1;
		response.writeHead(200, { "content-type": "text/html" });
		response.end('<html><head><title>Browser title</title><meta property="og:title" content="Example Domain"></head><body>Capture fixture</body></html>');
	});
	await new Promise<void>((resolve, reject) => {
		captureServer.once("error", reject);
		captureServer.listen(0, "127.0.0.1", resolve);
	});
	const address = captureServer.address();
	if (!address || typeof address === "string") throw new Error("Capture fixture server has no port.");
	captureOrigin = `http://127.0.0.1:${address.port}`;
	resourceServer = createServer((request, response) => {
		if (request.url === "/image.svg") {
			response.writeHead(200, { "content-type": "image/svg+xml" });
			response.end('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="blue"/></svg>');
			return;
		}
		response.writeHead(200, { "content-type": "text/html" });
		response.end("<html><body>Frame content from other origin</body></html>");
	});
	await new Promise<void>((resolve, reject) => {
		resourceServer.once("error", reject);
		resourceServer.listen(0, "127.0.0.1", resolve);
	});
	const resourceAddress = resourceServer.address();
	if (!resourceAddress || typeof resourceAddress === "string") throw new Error("Resource fixture server has no port.");
	resourceOrigin = `http://127.0.0.1:${resourceAddress.port}`;
	run = await launchObsidian();
	console.log(`[obsidian-app] plugin files linked by ${run.linkMode}`);
	// The toolbar moves buttons into its overflow menu in a narrow pane.
	await run.page.evaluate(() => (window as any).app.workspace.leftSplit.collapse());
});
test.afterAll(async () => {
	await run?.close();
	await new Promise<void>((resolve, reject) => captureServer.close((error) => error ? reject(error) : resolve()));
	await new Promise<void>((resolve, reject) => resourceServer.close((error) => error ? reject(error) : resolve()));
});
// Narrow-width tests cap `.hpp-view`, which Obsidian reuses for later files.
test.afterEach(async () => {
	await run.page.evaluate(() => (window as any).app.workspace.iterateAllLeaves((leaf: any) =>
		leaf.view.containerEl.querySelectorAll(".hpp-view").forEach((view: HTMLElement) => { view.style.maxWidth = ""; })));
});
test.afterEach(async ({}, testInfo) => {
	if (testInfo.status !== testInfo.expectedStatus && process.env.HPP_CAPTURE_PROBE_URL) {
		console.log("[capture diagnostics on failure]", await run.page.evaluate((id) =>
			(window as any).app.plugins.plugins[id]?.getCaptureDiagnostics()?.slice(-12),
		PLUGIN_ID));
	}
});

test("loads this checkout's build and registers its commands", async () => {
	const state = await run.page.evaluate((id) => {
		const app = (window as any).app;
		const manifest = app.plugins.manifests[id];
		const file = app.vault.adapter.getFullPath(`${manifest.dir}/main.js`);
		const bytes = (window as any).require("fs").readFileSync(file);
		return {
			sha: (window as any).require("crypto").createHash("sha256").update(bytes).digest("hex"),
			html: app.viewRegistry.typeByExtension.html,
			commands: Object.keys(app.commands.commands).filter((c: string) => c.startsWith(`${id}:`)),
		};
	}, PLUGIN_ID);
	expect(state.sha).toBe(createHash("sha256").update(readFileSync(path.join(REPO, "main.js"))).digest("hex"));
	expect(state.html).toBe(PLUGIN_ID);
	expect(state.commands.sort()).toEqual(COMMANDS.map((c) => `${PLUGIN_ID}:${c}`).sort());
});

test("opens a stock SingleFile snapshot in the HTML++ view", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(true).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
	});
	const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	await expect(view).toBeVisible();
	await expect(view.frameLocator(".hpp-frame").locator(".single-file-highlight").first()).toBeVisible();
});

for (const { color, background } of [
	{ color: "green", background: "rgb(147, 239, 141)" },
	{ color: "yellow", background: "rgb(255, 255, 123)" },
]) {
test(`hovering a linked note pin keeps one enclosing ${color} outline painted`, async () => {
	const source = `<!doctype html><html><head><style>
		body { margin: 32px; background: white; }
		p { margin: 0; width: 230px; font: 24px/1.5 Arial, sans-serif; }
		.single-file-highlight-${color} { background: ${background} !important; color: black !important; }
	</style></head><body><p id="wrapped-mark">
		<span class="single-file-highlight single-file-highlight-${color}" data-singlefile-highlight-id="1">This saved highlight wraps across several lines and stays readable</span>
		<span class="single-file-highlight single-file-highlight-${color}" data-singlefile-highlight-id="1">past the final word.</span>
	</p></body></html>`;
	await run.page.emulateMedia({ reducedMotion: "no-preference" });
	try {
		await run.page.evaluate(async ({ html, color }) => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const file = await app.vault.create(`Wrapped ${color} highlight.html`, html);
			const leaf = app.workspace.getLeaf(true);
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { html: source, color });
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		const mark = frame.locator('[data-singlefile-highlight-id="1"]');
		await mark.first().click();
		await activateAnnotationTool(run.page, "note");
		await frame.locator("single-file-note textarea").fill("Fixture note");
		await frame.locator("single-file-note textarea").press("Escape");
		const pin = view.locator('.hpp-note-pin[data-note-id="1"]');
		const flash = frame.locator("[data-hpp-highlight-flash]");
		await expect(pin).toBeVisible();
		await run.page.mouse.move(0, 0);
		await expect(flash).toHaveCount(0);
		const bounds = await frame.locator("#wrapped-mark").boundingBox();
		if (!bounds) throw new Error("The wrapped highlight is not visible.");
		const clip = { x: Math.floor(bounds.x) - 8, y: Math.floor(bounds.y) - 8,
			width: Math.ceil(bounds.width) + 16, height: Math.ceil(bounds.height) + 16 };
		const capture = async (phase: string) => (await run.page.screenshot({
			clip, animations: "allow", scale: "css", path: test.info().outputPath(`${phase}.png`),
		})).toString("base64");
		const before = await capture("before");

		await pin.hover();
		const rect = flash.locator("rect");
		await expect(rect).toHaveCount(1);
		await run.page.waitForTimeout(2300);
		await expect(rect).toHaveCount(1);
		await expect(flash.locator("svg")).toHaveCSS("opacity", "1");
		expect(await flash.locator("svg").evaluate((svg) => svg.getAnimations().length)).toBe(0);
		const border = await rect.boundingBox();
		if (!border) throw new Error("The highlight flash has no painted area.");
		const strokeWidth = await rect.evaluate((element) =>
			parseFloat(element.ownerDocument.defaultView!.getComputedStyle(element).strokeWidth));
		const during = await capture("during");
		const paint = await run.page.evaluate(async ({ before, during, clip, border, strokeWidth }) => {
			const pixels = async (base64: string) => {
				const image = new Image();
				image.src = `data:image/png;base64,${base64}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(image, 0, 0);
				return context.getImageData(0, 0, canvas.width, canvas.height);
			};
			const a = await pixels(before);
			const b = await pixels(during);
			const { x, y, width, height } = border;
			let borderChanges = 0;
			let otherChanges = 0;
			// Allow for the stroke width and subpixel resampling in the CSS-scale screenshot.
			const tolerance = strokeWidth + 1;
			for (let i = 0; i < a.data.length; i += 4) {
				// GPU compositing shifts a few saved-fill pixels by 1-2 levels when the overlay layer appears.
				if ([0, 1, 2].every((channel) => Math.abs(a.data[i + channel]! - b.data[i + channel]!) <= 2)) continue;
				const px = clip.x + i / 4 % a.width + 0.5;
				const py = clip.y + Math.floor(i / 4 / a.width) + 0.5;
				const onVertical = py >= y - tolerance && py <= y + height + tolerance &&
					Math.min(Math.abs(px - x), Math.abs(px - x - width)) <= tolerance;
				const onHorizontal = px >= x - tolerance && px <= x + width + tolerance &&
					Math.min(Math.abs(py - y), Math.abs(py - y - height)) <= tolerance;
				if (onVertical || onHorizontal) borderChanges++;
				else otherChanges++;
			}
			return { borderChanges, otherChanges };
		}, { before, during, clip, border, strokeWidth });
		expect(paint.borderChanges).toBeGreaterThan(100);
		expect(paint.otherChanges, `the saved fill and pixels between fragments must remain unchanged: ${JSON.stringify({ clip, border, paint })}`).toBe(0);
		await expect(rect).toHaveCSS("stroke", background);
		await expect(rect).toHaveCSS("stroke-width", "3px");
		await run.page.mouse.move(0, 0);
		await expect(flash).toHaveCount(0);
		await pin.click({ button: "right" });
		await run.page.getByText("Go to highlight", { exact: true }).click();
		await expect(rect).toHaveCount(1);
		expect(await flash.locator("svg").evaluate((svg) =>
			svg.getAnimations()[0]?.effect?.getComputedTiming().duration)).toBe(3500);
		await run.page.waitForTimeout(2300);
		await expect(rect).toHaveCount(1);
		await expect(flash).toHaveCount(0);
	} finally {
		await run.page.emulateMedia({ reducedMotion: null });
	}
});
}

test("link-format automation toggles change what happens after each new highlight", async () => {
	try {
		await run.page.evaluate(async (id) => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const plugin = Reflect.get(app, "plugins").plugins[id] as AutomationPlugin;
			Reflect.set(globalThis, "automationSettingsBackup", { ...plugin.settings });
			Object.assign(plugin.settings, {
				linkTemplatePreset: "inline",
				autoCopyHighlightLink: false,
				autoFocusPasteTarget: false,
				autoPasteHighlightLink: false,
			});
			await plugin.saveData(plugin.settings);
			const markdown = await app.vault.create("Automation.md", "Notes\n");
			const target = app.workspace.getLeaf(true);
			await target.openFile(markdown);
			target.view.containerEl.setAttribute("data-hpp-automation-probe", "");
			app.workspace.setActiveLeaf(target, { focus: true });
			const snapshot = await app.vault.create(
				"Automation.html",
				"<html><body>" +
					["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]
						.map((word) => `<p>${word}</p>`)
						.join("") +
					"</body></html>"
			);
			const snapshotLeaf = app.workspace.getLeaf(true);
			await snapshotLeaf.openFile(snapshot);
			snapshotLeaf.view.containerEl.setAttribute("data-hpp-automation-probe", "");
			const clipboard = Reflect.get(globalThis, "require")("electron")
				.clipboard as AutomationClipboard;
			Reflect.set(globalThis, "automationClipboardBackup", clipboard.readText());
			clipboard.writeText("Automation sentinel");
		}, PLUGIN_ID);
		const view = run.page.locator("[data-hpp-automation-probe] .hpp-view");
		const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		const state = () =>
			run.page.evaluate(() => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				const target = app.workspace
					.getLeavesOfType("markdown")
					.find((leaf) => (leaf.view as MarkdownView).file?.path === "Automation.md");
				if (!target) throw new Error("Automation target is not open.");
				return {
					clipboard: (
						Reflect.get(globalThis, "require")("electron")
							.clipboard as AutomationClipboard
					).readText(),
					active: app.workspace.getActiveFile()?.path,
					markdown: (target.view as MarkdownView).editor.getValue(),
				};
			});
		const toggle = async (
			label: string,
			key: keyof AutomationPlugin["settings"],
			value: boolean
		) => {
			await view.locator('[data-action="copyMenu"]').click();
			await run.page.locator(".menu-item").filter({ hasText: label }).click();
			await expect
				.poll(() =>
					run.page.evaluate(
						async ({ id, key }) => {
							const app = (globalThis as typeof globalThis & { app: App }).app;
							const plugin = Reflect.get(app, "plugins").plugins[
								id
							] as AutomationPlugin;
							return (await plugin.loadData())[key] as boolean;
						},
						{ id: PLUGIN_ID, key }
					)
				)
				.toBe(value);
		};
		const highlight = async (word: string, count: number) => {
			await frame.getByText(word, { exact: true }).dblclick({ position: { x: 5, y: 8 } });
			await expect(frame.locator(".single-file-highlight")).toHaveCount(count);
		};
		await view.locator('.hpp-highlight-slot[data-highlight-color="pink"]').click();
		await highlight("Alpha", 1);
		expect(await state()).toEqual({
			clipboard: "Automation sentinel",
			active: "Automation.html",
			markdown: "Notes\n",
		});

		await toggle("Copy highlight link", "autoCopyHighlightLink", true);
		await highlight("Beta", 2);
		await expect
			.poll(async () => (await state()).clipboard)
			.toBe("[[Automation.html#hl=2&color=pink|Beta]]");
		expect(await state()).toEqual({
			clipboard: "[[Automation.html#hl=2&color=pink|Beta]]",
			active: "Automation.html",
			markdown: "Notes\n",
		});

		await toggle("Switch to last Markdown note", "autoFocusPasteTarget", true);
		await highlight("Gamma", 3);
		await expect.poll(async () => (await state()).active).toBe("Automation.md");
		expect((await state()).markdown).toBe("Notes\n");
		await run.page.evaluate(() => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const leaf = app.workspace.getLeavesOfType("html-plus-plus")
				.find((leaf) => leaf.view.containerEl.hasAttribute("data-hpp-automation-probe"));
			if (!leaf) throw new Error("Automation snapshot is not open.");
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});

		await toggle("Switch to last Markdown note", "autoFocusPasteTarget", false);
		await toggle("Paste highlight link there", "autoPasteHighlightLink", true);
		await highlight("Delta", 4);
		await expect
			.poll(async () => (await state()).markdown)
			.toContain("[[Automation.html#hl=4&color=pink|Delta]]");
		expect((await state()).active).toBe("Automation.html");

		await toggle("Copy highlight link", "autoCopyHighlightLink", false);
		const before = await state();
		await highlight("Epsilon", 5);
		expect(await state()).toEqual(before);
	} finally {
		await run.page.evaluate(async (id) => {
			const backup = Reflect.get(globalThis, "automationClipboardBackup");
			if (typeof backup === "string") {
				(
					Reflect.get(globalThis, "require")("electron").clipboard as AutomationClipboard
				).writeText(backup);
				Reflect.deleteProperty(globalThis, "automationClipboardBackup");
			}
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const plugin = Reflect.get(app, "plugins").plugins[id] as AutomationPlugin;
			const settings = Reflect.get(globalThis, "automationSettingsBackup");
			if (settings) {
				Object.assign(plugin.settings, settings);
				await plugin.saveData(plugin.settings);
				Reflect.deleteProperty(globalThis, "automationSettingsBackup");
			}
			for (const leaf of [...app.workspace.getLeavesOfType(id), ...app.workspace.getLeavesOfType("markdown")]) {
				if (leaf.view.containerEl.hasAttribute("data-hpp-automation-probe")) leaf.detach();
			}
		}, PLUGIN_ID);
	}
});

for (const popout of [false, true]) {
	test(`Escape keeps highlight actions closed with selected text in the ${popout ? "pop-out" : "main"} window`, async () => {
		const filePath = `Escape-highlight-${popout}.html`;
		const source = '<html><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Selected text</span></p></body></html>';
		await run.page.evaluate(async ({ filePath, source, popout }) => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const file = await app.vault.create(filePath, source);
			const leaf = app.workspace.getLeaf(popout ? "window" : false);
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { filePath, source, popout });
		let page = run.page;
		try {
			if (popout) {
				await expect.poll(async () => {
					for (const candidate of run.page.context().pages()) {
						if (candidate !== run.page && await candidate.locator(".hpp-view .hpp-frame").count()) {
							page = candidate;
							return true;
						}
					}
					return false;
				}).toBe(true);
			}
			const view = page.locator(".workspace-leaf.mod-active .hpp-view");
			const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
			const mark = frame.locator('[data-singlefile-highlight-id="1"]');
			await mark.evaluate((element) => {
				const doc = element.ownerDocument;
				doc.body.tabIndex = -1;
				doc.body.focus();
				const range = doc.createRange();
				range.setStart(element.firstChild!, 0);
				range.setEnd(element.firstChild!, element.textContent!.length);
				const selection = doc.defaultView!.getSelection()!;
				selection.removeAllRanges();
				selection.addRange(range);
				element.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
			});
			const popup = view.locator(".hpp-saved-highlight-actions");
			await expect(popup).toBeVisible();
			await page.keyboard.press("Escape");
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
			await expect(popup).toBeHidden();
			expect(await mark.evaluate((element) => element.ownerDocument.defaultView!.getSelection()!.toString()))
				.toBe("Selected text");
			await mark.evaluate((element) => {
				element.dispatchEvent(new element.ownerDocument.defaultView!.MouseEvent("mouseup", { bubbles: true }));
			});
			await expect(popup).toBeVisible();
			await popup.getByRole("button", { name: "Copy link as" }).click();
			await expect(page.locator(".menu:visible")).toBeVisible();
			await expect(popup).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(page.locator(".menu:visible")).toHaveCount(0);
			await mark.evaluate((element) => {
				element.dispatchEvent(new element.ownerDocument.defaultView!.MouseEvent("mouseup", { bubbles: true }));
			});
			await expect(popup).toBeVisible();
			await popup.getByRole("button", { name: "Copy highlight link" }).focus();
			await page.keyboard.press("Escape");
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
			await expect(popup).toBeHidden();
			expect(readFileSync(path.join(run.vault, filePath), "utf8")).toBe(source);
		} finally {
			if (popout && page !== run.page) await page.evaluate(() => window.close());
		}
	});
}

for (const popout of [false, true]) {
	test(`off-screen element note pin shows an arrow in the ${popout ? "pop-out" : "main"} window`, async () => {
		const filePath = `Element-pin-direction-${popout}.html`;
		await run.page.evaluate(async ({ filePath, popout }) => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const file = await app.vault.create(filePath,
				"<html><head><style>body{height:2400px}#target{position:absolute;top:80px;left:40px}</style></head><body><p id='target'>Element note anchor</p></body></html>");
			const leaf = app.workspace.getLeaf(popout ? "window" : false);
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { filePath, popout });
		let page = run.page;
		try {
			if (popout) {
				await expect.poll(async () => {
					for (const candidate of run.page.context().pages()) {
						if (candidate !== run.page && await candidate.locator(".hpp-view .hpp-frame").count()) {
							page = candidate;
							return true;
						}
					}
					return false;
				}).toBe(true);
			}
			const view = page.locator(".workspace-leaf.mod-active .hpp-view");
			const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
			await activateAnnotationTool(page, "note");
			await frame.locator("#target").click();
			await frame.locator("single-file-note textarea").press("Escape");
			const pin = view.locator('.hpp-note-pin[data-note-id="1"]');
			await expect(pin).toBeVisible();
			await expect.poll(async () => run.page.evaluate(async (path) => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				const file = app.vault.getFileByPath(path);
				if (!file) throw new Error("The note fixture is missing.");
				return await app.vault.read(file);
			}, filePath)).toContain("note-collapsed");
			await view.evaluate((element) => { (element as HTMLElement).style.maxWidth = "348px"; });
			await frame.locator("#target").evaluate((element) => element.ownerDocument.defaultView!.scrollTo(0, 900));
			expect(await frame.locator("#target").evaluate((element) => element.getBoundingClientRect().bottom)).toBeLessThan(0);
			await page.mouse.move(1, 1);
			const scroll = await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY);
			// The arrow is persistent while the anchor is off screen; hover must not scroll.
			await expect(pin).toHaveAttribute("data-hpp-note-anchor-direction", "above");
			await expect(pin.locator(".lucide-arrow-up")).toBeVisible();
			await pin.hover();
			expect(await frame.locator("html").evaluate((root) => root.ownerDocument.defaultView!.scrollY)).toBe(scroll);
			await view.screenshot({ path: test.info().outputPath(`element-pin-${popout ? "popout" : "main"}.png`) });
		} finally {
			if (popout && page !== run.page) await page.evaluate(() => window.close());
		}
	});
}

for (const popout of [false, true]) {
	test(`annotation controls fit stock Obsidian in the ${popout ? "pop-out" : "main"} window`, async () => {
		const filePath = `Annotation-controls-${popout}.html`;
		await run.page.evaluate(async ({ filePath, popout }) => {
			const app = (globalThis as typeof globalThis & { app: App }).app;
			const file = await app.vault.create(filePath,
				'<html><head><style>p{margin:20px 8px}#other{margin-top:180px}</style></head><body><p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">A linked highlight</span></p><p id="other">A new paragraph anchor</p></body></html>');
			const leaf = app.workspace.getLeaf(popout ? "window" : false);
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { filePath, popout });
		let page = run.page;
		if (popout) {
			await expect.poll(async () => {
				const found = await Promise.all(run.page.context().pages().map(async (candidate) =>
					candidate !== run.page && await candidate.locator(".hpp-view .hpp-frame").count() ? candidate : null));
				const target = found.find((candidate) => candidate !== null);
				if (target) page = target;
				return !!target;
			}).toBe(true);
		}
		const view = page.locator(".workspace-leaf.mod-active .hpp-view");
		await view.evaluate((element) => { (element as HTMLElement).style.maxWidth = "348px"; });
		const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		await frame.locator(".single-file-highlight").click();
		const popup = view.locator(".hpp-saved-highlight-actions");
		await expect(popup).toBeVisible();
		expect(await popup.getByRole("button").evaluateAll((buttons) => {
			const boxes = buttons.map((button) => button.getBoundingClientRect());
			return boxes.every((box, index) => boxes.slice(index + 1).every((other) =>
				Math.min(box.right, other.right) - Math.max(box.left, other.left) <= 1 ||
				Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) <= 1));
		})).toBe(true);
		await popup.getByRole("button", { name: "Add note", exact: true }).click();
		const note = frame.locator("single-file-note");
		await expect(note.getByRole("button", { name: "Show linked highlight" })).toBeVisible();
		for (const dark of [false, true]) {
			await page.evaluate((dark) => {
				document.body.classList.toggle("theme-dark", dark);
				document.body.classList.toggle("theme-light", !dark);
				document.body.dispatchEvent(new Event("css-change"));
			}, dark);
			// Trigger the plugin's normal theme refresh, without touching vault settings.
			await run.page.evaluate(() => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				app.workspace.trigger("css-change");
			});
			const geometry = await note.locator("header").evaluate((header) => {
				const rect = header.getBoundingClientRect();
				const children = Array.from(header.children).map((child) => child.getBoundingClientRect());
				const icons = Array.from(header.querySelectorAll("svg"));
				return {
					fits: children.every((box) => box.left >= rect.left - 1 && box.right <= rect.right + 1),
					separate: children.every((box, index) => children.slice(index + 1).every((other) =>
						Math.min(box.right, other.right) - Math.max(box.left, other.left) <= 1)),
					icons: icons.every((icon) => {
						const box = icon.getBoundingClientRect();
						const control = icon.closest("button, .hpp-note-drag-grip")!.getBoundingClientRect();
						return box.width > 0 && box.height > 0 && box.left >= control.left && box.right <= control.right &&
							box.top >= control.top && box.bottom <= control.bottom;
					}),
					count: icons.length,
				};
			});
			expect(geometry).toEqual({ fits: true, separate: true, icons: true, count: 4 });
			await expect(note.locator(".note-anchor")).toHaveCount(0);
			await expect(note.locator(".hpp-note-drag-grip .lucide-grip-vertical")).toBeVisible();
			expect((await note.locator(".hpp-note-drag-grip").boundingBox())!.width).toBeGreaterThanOrEqual(32);
			await expect(note.getByRole("button", { name: "Show linked highlight" }).locator(".lucide-highlighter")).toBeVisible();
			await expect(note.getByRole("button", { name: "Collapse note to margin" }).locator(".lucide-arrow-right-to-line")).toBeVisible();
			for (const swatch of await view.locator(".hpp-highlight-slot").all()) {
				if (await swatch.getAttribute("aria-pressed") === "true") await expect(swatch).not.toHaveCSS("box-shadow", "none");
				else await expect(swatch).toHaveCSS("box-shadow", "none");
				await expect(swatch).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			}
			await view.screenshot({ path: test.info().outputPath(`note-${dark ? "dark" : "light"}.png`) });
		}
		await expect(note.locator("header")).toHaveAttribute("aria-label", /Move or collapse note/);
		await note.getByRole("button", { name: "Move or collapse note" }).press("m");
		await frame.locator("#other").click();
		await expect(note.locator(".hpp-note-category-chip")).toBeVisible();
		await expect(note.locator(".hpp-note-category-icon .lucide-pin")).toBeVisible();
		await expect(note.getByRole("button", { name: "Show linked highlight" })).toHaveCount(0);
		await view.screenshot({ path: test.info().outputPath("element-note-dark.png") });
		await note.getByRole("button", { name: "Collapse note to margin" }).press("Space");
		await expect(view.locator(".hpp-note-pin")).toBeFocused();
		if (popout) await page.evaluate(() => window.close());
	});
}

for (const popout of [false, true]) {
	test(`toolbar pointer note drag tracks its anchor and tints the open note in the ${popout ? "pop-out" : "main"} window`, async () => {
		const filePath = `Pointer-note-${popout}.html`;
		let page = run.page;
		try {
			await run.page.evaluate(async ({ filePath, popout }) => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				const file = await app.vault.create(filePath, "<html><body><p id='first'>First paragraph</p><p id='second'>Second paragraph</p></body></html>");
				const leaf = app.workspace.getLeaf(popout ? "window" : false);
				await leaf.openFile(file);
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { filePath, popout });
			if (popout) {
				await expect.poll(async () => {
					for (const candidate of run.page.context().pages()) {
						if (candidate !== run.page && await candidate.locator(".hpp-view .hpp-frame").count()) {
							page = candidate;
							return true;
						}
					}
					return false;
				}).toBe(true);
			}
			const view = page.locator(".workspace-leaf.mod-active .hpp-view");
			const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
			await expect(frame.locator("#second")).toBeVisible();
			await activateAnnotationTool(page, "ink-preset-4");
			await expect(view.locator('.hpp-top-toolbar [data-action="note"]')).toBeVisible();
			const note = (await view.locator('.hpp-top-toolbar [data-action="note"]').boundingBox())!;
			const first = (await frame.locator("#first").boundingBox())!;
			const second = (await frame.locator("#second").boundingBox())!;
			await page.mouse.move(note.x + 10, note.y + 10);
			await page.mouse.down();
			await page.mouse.move(first.x + 10, first.y + 5);
			await expect(frame.locator("#first")).toHaveClass(/hpp-note-anchor-active/);
			await page.mouse.move(second.x + 10, second.y + 5);
			await expect(frame.locator("#second")).toHaveClass(/hpp-note-anchor-active/);
			await page.mouse.up();
			await expect(frame.locator("single-file-note textarea")).toBeFocused();
			await expect(frame.locator("single-file-note .note-green")).toBeVisible();
			const tint = await frame.locator("#second").evaluate((element) => getComputedStyle(element).backgroundColor);
			expect(tint).not.toBe("rgba(0, 0, 0, 0)");
			await view.screenshot({ path: test.info().outputPath("open-note-tint.png") });
			await frame.locator("single-file-note textarea").press("Escape");
			await expect(frame.locator("#second")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
			await view.locator('.hpp-note-pin[data-note-id="1"]').press("Enter");
			await expect(frame.locator("#second")).toHaveCSS("background-color", tint);
			const saved = await run.page.evaluate(async (filePath) => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				const file = app.vault.getFileByPath(filePath);
				if (!file) throw new Error("The pointer-note fixture is unavailable.");
				return app.vault.cachedRead(file);
			}, filePath);
			expect(saved).toContain('data-single-file-note-refs="1"');
			expect(saved).not.toContain("hpp-note-anchor-tint");
		} finally {
			await run.page.evaluate(async (filePath) => {
				const app = (globalThis as typeof globalThis & { app: App }).app;
				const snapshot = app.vault.getFileByPath("Snapshot.html");
				const mainLeaf = app.workspace.getLeavesOfType("html-plus-plus")
					.find((leaf) => leaf.view.containerEl.ownerDocument === document);
				if (!mainLeaf) throw new Error("The main-window fixture leaf is unavailable.");
				app.workspace.setActiveLeaf(mainLeaf, { focus: true });
				if (snapshot) await mainLeaf.openFile(snapshot);
				const file = app.vault.getFileByPath(filePath);
				if (file) await app.vault.delete(file);
			}, filePath);
			if (popout && page !== run.page) await page.evaluate(() => window.close());
		}
	});
}

test("keeps section links in the snapshot in real Obsidian", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const file = await app.vault.create("Section links.html",
			'<html><body><nav><a href="#section%20two"><span>Jump to section</span></a></nav><div style="height:1200px"></div><h2 id="section two">Target section</h2></body></html>');
		await app.workspace.getLeaf(true).openFile(file);
	});
	const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
	await frame.getByText("Jump to section").click();
	await expect(frame.getByRole("heading", { name: "Target section" })).toBeInViewport();
	await expect(frame.getByRole("heading", { name: "Target section" })).toBeVisible();
});

test("opens web links without navigating the snapshot in real Obsidian", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const file = await app.vault.create("Web links.html",
			'<html><body><a href="https://example.test/guide">Getting started</a><p>Snapshot content</p></body></html>');
		await app.workspace.getLeaf(true).openFile(file);
		(window as any).__hppOriginalOpen = window.open;
		(window as any).__hppOpenedLinks = [];
		window.open = ((url: string | URL | undefined, target?: string, features?: string) => {
			(window as any).__hppOpenedLinks.push({ url, target, features });
			return null;
		}) as typeof window.open;
	});
	try {
		const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
		await frame.getByText("Getting started").click();
		expect(await run.page.evaluate(() => (window as any).__hppOpenedLinks)).toEqual([
			{ url: "https://example.test/guide", target: "_blank", features: "noopener,noreferrer" },
		]);
		await expect(frame.getByText("Snapshot content")).toBeVisible();
	} finally {
		await run.page.evaluate(() => {
			window.open = (window as any).__hppOriginalOpen;
			Reflect.deleteProperty(window, "__hppOriginalOpen");
			Reflect.deleteProperty(window, "__hppOpenedLinks");
		});
	}
});

test("probes section navigation in an explicitly supplied snapshot", async () => {
	test.skip(!process.env.HPP_SNAPSHOT_PROBE_PATH, "Set HPP_SNAPSHOT_PROBE_PATH to check an explicitly supplied Plotly snapshot.");
	await run.page.setViewportSize({ width: 1600, height: 900 });
	const source = readFileSync(process.env.HPP_SNAPSHOT_PROBE_PATH!, "utf8");
	await run.page.evaluate(async (html) => {
		const app = (window as any).app;
		const file = await app.vault.create("Navigation probe.html", html);
		await app.workspace.getLeaf(true).openFile(file);
	}, source);
	const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
	const link = frame.locator('nav.--sidebar-body a[href="#animated-figures-in-dash"]');
	await expect(link).toBeVisible();
	await link.click();
	await expect(frame.locator("#animated-figures-in-dash")).toBeInViewport();
	await expect(frame.locator(".plotly-graph-div")).toHaveCount(6);
	await run.page.evaluate(() => {
		(window as any).__hppOriginalOpen = window.open;
		(window as any).__hppOpenedLinks = [];
		window.open = ((url: string | URL | undefined) => {
			(window as any).__hppOpenedLinks.push(url);
			return null;
		}) as typeof window.open;
	});
	try {
		await frame.locator("summary").filter({ hasText: "Quick Reference" }).click();
		await frame.getByRole("link", { name: "Getting Started", exact: true }).click();
		expect(await run.page.evaluate(() => (window as any).__hppOpenedLinks))
			.toEqual(["https://plotly.com/python/getting-started"]);
		await expect(frame.locator(".plotly-graph-div")).toHaveCount(6);
	} finally {
		await run.page.evaluate(() => {
			window.open = (window as any).__hppOriginalOpen;
			Reflect.deleteProperty(window, "__hppOriginalOpen");
			Reflect.deleteProperty(window, "__hppOpenedLinks");
		});
	}
});

test("capture settings persist and configure preparation and the default folder", async () => {
	await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		await app.vault.createFolder("Settings captures");
		app.setting.open();
		app.setting.openTabById(id);
	}, PLUGIN_ID);
	let settingsPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Capture folder", { exact: true }).count()) {
				settingsPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const folder = settingsPage.getByLabel("Capture folder", { exact: true });
	await expect(folder).toHaveValue("HTML++ Captures");
	await folder.fill("Settings cap");
	let suggestion = settingsPage.locator(".suggestion-item").filter({ hasText: "Settings captures" });
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			const candidate = page.locator(".suggestion-item").filter({ hasText: "Settings captures" });
			if (await candidate.isVisible()) {
				suggestion = candidate;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await suggestion.click();
	await expect.poll(() => run.page.evaluate((id) => (window as any).app.plugins.plugins[id].settings.captureFolder, PLUGIN_ID))
		.toBe("Settings captures");
	await folder.fill("Settings cap");
	await expect(suggestion).toBeVisible();
	await suggestion.click();
	await expect(folder).toHaveValue("Settings captures");
	await expect.poll(() => run.page.evaluate((id) => (window as any).app.plugins.plugins[id].settings.captureFolder, PLUGIN_ID))
		.toBe("Settings captures");
	const toggle = settingsPage.locator(".setting-item").filter({ hasText: "Prepare pages automatically" }).locator(".checkbox-container");
	await toggle.click();
	await expect.poll(() => run.page.evaluate(async (id) => (await (window as any).app.plugins.plugins[id].loadData()).autoPrepareCapture, PLUGIN_ID))
		.toBe(true);
	expect(await run.page.evaluate(async (id) => (await (window as any).app.plugins.plugins[id].loadData()).captureFolder, PLUGIN_ID))
		.toBe("Settings captures");
	const settingsClosed = settingsPage === run.page
		? folder.waitFor({ state: "hidden" })
		: settingsPage.waitForEvent("close");
	await run.page.evaluate(() => (window as any).app.setting.close());
	await settingsClosed;
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await expect(modalPage.getByLabel("Destination folder")).toHaveValue("Settings captures");
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/settings`);
	await expect(modalPage.getByLabel("Filename")).toHaveValue("Example Domain.html", { timeout: 20_000 });
	await modalPage.getByRole("button", { name: "Cancel" }).click();
	await run.page.evaluate(async (id) => {
		const plugin = (window as any).app.plugins.plugins[id];
		plugin.settings.captureFolder = "HTML++ Captures";
		plugin.settings.autoPrepareCapture = false;
		await plugin.saveSettings();
		Reflect.deleteProperty(navigator.clipboard, "readText");
	}, PLUGIN_ID);
});

test("capture preparation keeps Tab focus on visible modal controls", async () => {
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.plugins.plugins[id].settings.autoPrepareCapture = false;
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/slow`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect.poll(() => modalPage.locator("webview.hpp-capture-webview").count()).toBe(1);
	for (const key of ["Tab", "Shift+Tab"]) {
		await modalPage.getByRole("button", { name: "Save", exact: true }).focus();
		for (let index = 0; index < 8; index++) {
			await modalPage.keyboard.press(key);
			const focus = await modalPage.evaluate(() => {
				const active = document.activeElement;
				const captureModal = document.querySelector('[aria-label="Page URL"]')?.closest(".modal");
				return {
					tag: active?.tagName,
					label: active?.getAttribute("aria-label") ?? active?.textContent?.slice(0, 40),
					inModal: !!active && !!captureModal?.contains(active),
					visibleControl: !!active?.matches("button, input, [tabindex='0']") &&
						!!active.getClientRects().length,
				};
			});
			expect(focus.inModal, `Tab must remain on a visible modal control during capture (${key} ${index}): ${JSON.stringify(focus)}`).toBe(true);
			expect(focus.visibleControl, `Focused control must be visible: ${JSON.stringify(focus)}`).toBe(true);
		}
	}
	await modalPage.getByRole("button", { name: "Cancel", exact: true }).click();
	await run.page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, "readText"));
});

test("capture command separates source, suggested destination, and editable filename", async () => {
	test.setTimeout(90_000);
	await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		await app.vault.createFolder("Articles");
		await app.vault.create("Articles/Example Domain.html", "existing content");
		app.plugins.plugins[id].settings.companionNote = true;
		Object.defineProperty(navigator.clipboard, "readText", {
			configurable: true,
			value: async () => "> quoted note",
		});
		app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const url = modalPage.getByLabel("Page URL");
	const folder = modalPage.getByLabel("Destination folder");
	const filename = modalPage.getByLabel("Filename");
	await expect(url).toBeVisible();
	await expect(url).toHaveValue("");
	await expect(folder).toHaveValue("HTML++ Captures");
	await url.fill(`${captureOrigin}/page`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(filename).toHaveValue("Example Domain.html", { timeout: 20_000 });
	await expect(modalPage.locator('.hpp-capture-status[data-state="ready"] svg')).toBeVisible();
	expect(pageLoads).toBe(1);
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.exists("Articles/Example Domain-2.html"))).toBe(false);
	await folder.fill("Art");
	const suggestion = modalPage.locator(".suggestion-item").filter({ hasText: "Articles" });
	await expect(suggestion).toBeVisible();
	await folder.press("Escape");
	await expect(url).toBeVisible();
	await expect(suggestion).not.toBeVisible();
	await folder.fill("Ar");
	await folder.fill("Art");
	await expect(suggestion).toBeVisible();
	await folder.press("Enter");
	await expect(folder).toHaveValue("Articles");
	await expect(url).toBeVisible();
	const beforeTabs = await run.page.evaluate(() => (window as any).app.workspace.getLeavesOfType("html-plus-plus").length);
	await run.page.evaluate(() => {
		const vault = (window as any).app.vault;
		const lookup = vault.getAbstractFileByPath;
		const create = vault.create;
		let creating = false;
		Reflect.set(window, "__hppRestoreLookup", () => {
			vault.getAbstractFileByPath = lookup;
			vault.create = create;
		});
		vault.create = async function (...args: unknown[]) {
			creating = true;
			try {
				return await create.apply(this, args);
			} finally {
				creating = false;
				vault.getAbstractFileByPath = lookup;
				vault.create = create;
			}
		};
		vault.getAbstractFileByPath = function (path: string) {
			return !creating && path === "Articles/Example Domain-2.html" ? null : lookup.call(this, path);
		};
	});
	await folder.press("Enter");
	await expect.poll(() => run.page.evaluate(async () => {
		const app = (window as any).app;
		return await app.vault.adapter.exists("Articles/Example Domain-2.html");
	}), { timeout: 30_000 }).toBe(true);
	expect(await run.page.evaluate(async () => {
		const app = (window as any).app;
		return await app.vault.adapter.read("Articles/Example Domain.html");
	})).toBe("existing content");
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.read("Articles/Example Domain-2.html"))).toContain("Capture fixture");
	await expect.poll(
		() => run.page.evaluate((id) => (window as any).app.plugins.plugins[id].lastCapturedFile?.path ?? null, PLUGIN_ID),
		{ message: "Capture must register the saved file with Obsidian", timeout: 5000 },
	).toBe("Articles/Example Domain-2.html");
	await expect(modalPage.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
	await expect(modalPage.getByText("Example Domain-2.html", { exact: true })).toBeVisible();
	await expect(modalPage.getByText("Articles", { exact: true })).toBeVisible();
	await modalPage.evaluate(() => {
		const electron = (window as any).require("electron");
		const shell = electron.remote?.shell ?? electron.shell;
		const showItemInFolder = shell.showItemInFolder;
		Reflect.set(window, "__hppRestoreReveal", () => { shell.showItemInFolder = showItemInFolder; });
		shell.showItemInFolder = (target: string) => { Reflect.set(window, "__hppRevealedPath", target); };
	});
	try {
		await modalPage.getByRole("button", { name: "Show in folder", exact: true }).click();
		expect(await modalPage.evaluate(() => Reflect.get(window, "__hppRevealedPath")))
			.toBe(path.join(run.vault, "Articles", "Example Domain-2.html"));
	} finally {
		await modalPage.evaluate(() => {
			Reflect.get(window, "__hppRestoreReveal")();
			Reflect.deleteProperty(window, "__hppRestoreReveal");
			Reflect.deleteProperty(window, "__hppRevealedPath");
		});
	}
	await modalPage.getByRole("button", { name: "Open" }).click();
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path ?? null)).toBe("Articles/Example Domain-2.html");
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.getLeavesOfType("html-plus-plus").length)).toBe(beforeTabs + 1);
	await expect.poll(() => run.page.evaluate(async () => (window as any).app.vault.adapter.exists("Articles/Example Domain-2.md"))).toBe(true);
	expect(pageLoads).toBe(1);
	await run.page.evaluate((id) => {
		Reflect.deleteProperty(navigator.clipboard, "readText");
		(window as any).app.plugins.plugins[id].settings.companionNote = false;
		(window as any).__hppRestoreLookup();
		Reflect.deleteProperty(window, "__hppRestoreLookup");
	}, PLUGIN_ID);
});

test("choosing a folder cancels an Enter-queued save", async () => {
	await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		if (!app.vault.getAbstractFileByPath("Articles")) await app.vault.createFolder("Articles");
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const folder = modalPage.getByLabel("Destination folder");
	const url = modalPage.getByLabel("Page URL");
	await folder.fill("Art");
	await url.fill(`${captureOrigin}/slow`);
	await url.press("Enter");
	await expect(modalPage.locator(".hpp-capture-status")).toContainText("Will save when ready");
	await folder.focus();
	const suggestion = modalPage.locator(".suggestion-item").filter({ hasText: "Articles" });
	await expect(suggestion).toBeVisible();
	await suggestion.click();
	await expect(modalPage.locator(".hpp-capture-status")).not.toContainText("Will save when ready");
	await expect(modalPage.locator(".hpp-capture-status")).toHaveText("Page ready to save.", { timeout: 15_000 });
	await expect(url).toBeVisible();
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.exists("Articles/Slow page.html"))).toBe(false);
	await modalPage.getByRole("button", { name: "Cancel" }).click();
	await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
});

test("changing the URL while capture is preparing cancels its queued save", async () => {
	const previousAutoPrepare = await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		if (!app.vault.getAbstractFileByPath("Articles")) await app.vault.createFolder("Articles");
		const previous = app.plugins.plugins[id].settings.autoPrepareCapture;
		app.plugins.plugins[id].settings.autoPrepareCapture = true;
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		app.commands.executeCommandById(`${id}:save-web-page-as-html`);
		return previous;
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const url = modalPage.getByLabel("Page URL");
	const folder = modalPage.getByLabel("Destination folder");
	await modalPage.getByLabel("Filename").fill("URL changed.html");
	await folder.fill("Art");
	await modalPage.locator(".suggestion-item").filter({ hasText: "Articles" }).click();
	await url.fill(`${captureOrigin}/slow`);
	await url.press("Enter");
	await expect(modalPage.locator(".hpp-capture-status")).toContainText("Will save when ready");
	await modalPage.getByRole("button", { name: "Save", exact: true }).focus();
	await modalPage.keyboard.press("Tab");
	await expect(url).toBeFocused();
	await url.fill(`${captureOrigin}/page`);
	await expect(modalPage.locator(".hpp-capture-status"))
		.toHaveText("URL changed. Preparing the new page...");
	await expect(modalPage.locator(".hpp-capture-status"))
		.toHaveText("Page ready. Press Save again to capture the changed URL.", { timeout: 15_000 });
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.exists("Articles/URL changed.html"))).toBe(false);
	await modalPage.getByRole("button", { name: "Save", exact: true }).click();
	await expect(modalPage.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
	const captured = await run.page.evaluate(async () => {
		const app = (window as any).app;
		const file = app.vault.getAbstractFileByPath("Articles/URL changed.html");
		return file ? await app.vault.cachedRead(file) : "";
	});
	expect(captured).toContain("Example Domain");
	expect(captured).toContain(`href="${captureOrigin}/page"`);
	expect(captured).toContain("Capture fixture");
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.exists("Articles/Slow page.html"))).toBe(false);
	await modalPage.getByRole("button", { name: "Done" }).click();
	await run.page.evaluate(({ id, autoPrepare }) => {
		(window as any).app.plugins.plugins[id].settings.autoPrepareCapture = autoPrepare;
		Reflect.deleteProperty(navigator.clipboard, "readText");
	}, { id: PLUGIN_ID, autoPrepare: previousAutoPrepare });
});

test("does not overwrite a file created after capture name selection", async () => {
	const result = await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		const vault = app.vault;
		const originalCreate = vault.create;
		const path = "Capture race.html";
		vault.create = async function (name: string, data: string, options: unknown) {
			if (name === path) {
				(window as any).require("fs").writeFileSync(vault.adapter.getFullPath(path), "existing content", { flag: "wx" });
			}
			return originalCreate.call(this, name, data, options);
		};
		try {
			let error = "";
			await app.plugins.plugins[id].captureUrl({ url: "https://example.com/", folder: "", filename: path, content: "new content" })
				.catch((reason: unknown) => { error = String(reason); });
			return {
				error,
				content: (window as any).require("fs").readFileSync(vault.adapter.getFullPath(path), "utf8"),
				lastPath: app.plugins.plugins[id].lastCapturedFile?.path ?? null,
			};
		} finally {
			vault.create = originalCreate;
		}
	}, PLUGIN_ID);
	expect(result.content).toBe("existing content");
	expect(result.lastPath).not.toBe("Capture race.html");
	expect(result.error).toContain("HTML++ could not capture the page:");
});

test("reports HTTP errors without saving the error page", async () => {
	await run.page.evaluate((id) => (window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`), PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/blocked`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(modalPage.locator(".hpp-capture-status")).toContainText("HTTP 403", { timeout: 20_000 });
	await expect(modalPage.locator('.hpp-capture-status[data-state="error"] svg')).toBeVisible();
	await expect(modalPage.getByRole("button", { name: "Retry" })).toBeVisible();
	await modalPage.getByLabel("Page URL").press("Escape");
	await expect(modalPage.getByLabel("Page URL")).not.toBeVisible();
	expect(await run.page.evaluate(async () => (window as any).app.vault.adapter.exists("HTML++ Captures/Access denied.html"))).toBe(false);
});

test("opens a saved capture in a new tab from a pop-out", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("window");
		await leaf.openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
		app.workspace.setActiveLeaf(leaf, { focus: true });
	});
	let popout: typeof run.page | undefined;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (page !== run.page && await page.locator(".hpp-view iframe.hpp-frame").count()) {
				popout = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	if (!popout) throw new Error("The pop-out window did not open.");
	await popout.bringToFront();
	await popout.locator(".view-header-title-container").click();
	await popout.evaluate((id) => (window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`), PLUGIN_ID);
	let modalPage = popout;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/popout`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(modalPage.getByLabel("Filename")).toHaveValue("Example Domain.html", { timeout: 20_000 });
	await modalPage.getByLabel("Filename").fill("Popout capture.html");
	await modalPage.getByRole("button", { name: "Save" }).click();
	await expect(modalPage.locator(".hpp-capture-saved-status")).toHaveText("Saved to your vault");
	await expect(modalPage.getByText("Popout capture.html", { exact: true })).toBeVisible();
	await modalPage.getByRole("button", { name: "Open" }).click();
	await expect(popout.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame").locator("body"))
		.toContainText("Capture fixture");
	await popout.evaluate(() => (window as any).close());
});

test("undo and redo shortcuts work in the active HTML++ snapshot", async () => {
	const filePath = "Undo-shortcut.html";
	try {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			const file = await app.vault.create(path, "<html><body><p>Undo shortcut</p></body></html>");
			await app.workspace.getLeaf(false).openFile(file);
		}, filePath);
		const saved = await run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.activeLeaf.view;
			const save = Reflect.get(view, "saveNativeEditor");
			const write = (source: string, recordPatches: (
				patches: Array<{ start: number; expected: Uint8Array; replacement: Uint8Array }>,
			) => void) => {
				const addition = "\n<!-- shortcut undo test -->";
				recordPatches([{
					start: new TextEncoder().encode(source).length,
					expected: new Uint8Array(),
					replacement: new TextEncoder().encode(addition),
				}]);
				return source + addition;
			};
			const wrote = await Reflect.apply(save, view, [write]);
			return { wrote, source: await app.vault.cachedRead(view.file) };
		});
		expect(saved.wrote).toBe(true);
		const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
		await frame.locator("body").click();
		await run.page.keyboard.press("Control+z");
		await expect.poll(() => run.page.evaluate(async (path) => {
			const app = (window as any).app;
			return await app.vault.cachedRead(app.vault.getAbstractFileByPath(path));
		}, filePath)).toBe(saved.source.slice(0, saved.source.indexOf("\n<!-- shortcut undo test -->")));
		await frame.locator("body").click();
		await run.page.keyboard.press("Control+Shift+z");
		await expect.poll(() => run.page.evaluate(async (path) => {
			const app = (window as any).app;
			return await app.vault.cachedRead(app.vault.getAbstractFileByPath(path));
		}, filePath)).toBe(saved.source);
	} finally {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
			if (snapshot) await app.workspace.getLeaf(false).openFile(snapshot);
			const file = app.vault.getAbstractFileByPath(path);
			if (file) await app.vault.delete(file);
		}, filePath);
	}
});

for (const inPopout of [false, true]) {
	for (const action of ["highlight", "note", "collapse"] as const) {
		test(`${action} mouse controls support immediate undo/redo in the ${inPopout ? "pop-out" : "main"} window`, async () => {
			const filePath = `Mouse-history-${action}-${inPopout}.html`;
			const original = action === "highlight"
				? readFileSync(path.join(REPO, "tests", "fixtures", "declarative-shadow-root-highlight.html"), "utf8")
				: '<html><body><p><span id="target">Alpha beta gamma delta epsilon</span></p></body></html>';
			let page = run.page;
			const readSource = () => run.page.evaluate(async (path) => {
				const app = (window as any).app;
				return app.vault.cachedRead(app.vault.getAbstractFileByPath(path)) as Promise<string>;
			}, filePath);
			try {
				await run.page.evaluate(async ({ path, source, inPopout }) => {
					const app = (window as any).app;
					const file = await app.vault.create(path, source);
					const leaf = app.workspace.getLeaf(inPopout ? "window" : false);
					await leaf.openFile(file);
					app.workspace.setActiveLeaf(leaf, { focus: true });
				}, { path: filePath, source: original, inPopout });
				if (inPopout) {
					await expect.poll(async () => {
						for (const candidate of run.page.context().pages()) {
							if (candidate !== run.page && await candidate.locator(".hpp-view .hpp-frame").count()) {
								page = candidate;
								return true;
							}
						}
						return false;
					}).toBe(true);
				}
				const view = page.locator(".workspace-leaf.mod-active .hpp-view");
				const frame = view.frameLocator(".hpp-frame:not(.hpp-frame-pending)");
				const placeNote = async () => {
					await activateAnnotationTool(page, "note");
					await frame.locator("#target").click({ timeout: 5000 });
					await expect(frame.locator("single-file-note textarea")).toBeFocused();
				};
				await expect(frame.locator("#target")).toBeVisible();
				if (action === "highlight") {
					await frame.locator("#target").dblclick({ position: { x: 10, y: 8 } });
					await activateAnnotationTool(page, "ink-preset-2");
				} else {
					await placeNote();
					if (action === "collapse") {
						const note = frame.locator("single-file-note");
						const header = note.getByRole("button", { name: "Move or collapse note" });
						await note.getByRole("button", { name: "Collapse note to margin" }).click();
						const pin = view.locator(".hpp-note-pin");
						await expect(pin).toBeVisible();
						await pin.click();
						await expect(note).toHaveCount(1);
						await expect(header).toHaveAttribute("aria-expanded", "true");
						await expect(note.locator("textarea")).toBeVisible();
						await expect.poll(readSource).not.toMatch(/class="[^"]*\bnote-collapsed\b/);
						await note.getByRole("button", { name: "Delete note", exact: true }).click();
						await expect(note).toHaveCount(0);
						await page.keyboard.press("Control+z");
						await expect(note).toHaveCount(1);
						return;
					}
					await activateAnnotationTool(page, "pointer");
				}
				await page.keyboard.press("Control+z");
				await expect.poll(readSource).toBe(original);
				await expect(frame.locator("single-file-note, .single-file-highlight")).toHaveCount(0);
				await page.keyboard.press("Control+Shift+z");
				await expect.poll(readSource).not.toBe(original);
				const edited = await readSource();
				await expect(frame.locator(action === "note" ? "single-file-note" : ".single-file-highlight")).toHaveCount(1);
				await page.keyboard.press("Control+z");
				await expect.poll(readSource).toBe(original);
				await page.keyboard.press("Control+y");
				await expect.poll(readSource).toBe(edited);
				await view.getByRole("button", { name: "Undo snapshot edit", exact: true }).press("Enter", { timeout: 5000 });
				await expect.poll(readSource).toBe(original);
				await view.getByRole("button", { name: "Redo snapshot edit", exact: true }).press("Enter", { timeout: 5000 });
				await expect.poll(readSource).toBe(edited);
				// A new annotation after undo must discard the redo branch.
				await page.keyboard.press("Control+z");
				await expect.poll(readSource).toBe(original);
				await placeNote();
				await activateAnnotationTool(page, "pointer");
				await expect(frame.locator("single-file-note")).toHaveCount(1);
				const branch = await readSource();
				const redoNotices = async () => {
					const counts = await Promise.all(run.page.context().pages().map((candidate) =>
						candidate.locator(".notice").filter({ hasText: "There is no annotation write to redo" }).count()));
					return counts.reduce((total, count) => total + count, 0);
				};
				const previousNotices = await redoNotices();
				await page.keyboard.press("Control+Shift+z");
				await expect.poll(redoNotices).toBeGreaterThan(previousNotices);
				expect(await readSource()).toBe(branch);
			} finally {
				await run.page.evaluate(async () => {
					const app = (window as any).app;
					const leaf = app.workspace.getLeavesOfType("html-plus-plus")
						.find((leaf: any) => leaf.view.containerEl.ownerDocument === document);
					if (!leaf) throw new Error("The main-window HTML++ leaf is unavailable.");
					app.workspace.setActiveLeaf(leaf, { focus: true });
					const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
					if (snapshot) await leaf.openFile(snapshot);
				});
				if (inPopout && page !== run.page) await page.evaluate(() => window.close());
				await run.page.evaluate(async (path) => {
					const app = (window as any).app;
					const file = app.vault.getAbstractFileByPath(path);
					if (file) await app.vault.delete(file);
				}, filePath);
			}
		});
	}
}

for (const gesture of ["popover", "sticky", "keyboard", "shadow-root", "shadow-root-sticky"] as const) {
	test(`real ${gesture} highlight gesture persists a mark in a ${gesture.startsWith("shadow-root") ? "declarative shadow-root" : "stock SingleFile"} snapshot`, async () => {
		const filePath = `Gesture-${gesture}.html`;
		const isShadowRoot = gesture.startsWith("shadow-root");
		const original = readFileSync(path.join(
			REPO,
			"tests",
			"fixtures",
			isShadowRoot ? "declarative-shadow-root-highlight.html" : path.join("stock-singlefile", "stock-resaved.html"),
		), "utf8");
		const diskPath = path.join(run.vault, filePath);
		const readSource = () => readFileSync(diskPath, "utf8");
		const markIds = (source: string) => [...source.matchAll(/data-singlefile-highlight-id=["']?([^"'\s>]+)/g)].map((match) => match[1]);
		try {
			writeFileSync(diskPath, original);
			await run.page.evaluate(async (path) => {
				const app = (window as any).app;
				let file = app.vault.getAbstractFileByPath(path);
				for (let tries = 0; !file && tries < 100; tries++) {
					await new Promise((resolve) => setTimeout(resolve, 100));
					file = app.vault.getAbstractFileByPath(path);
				}
				if (!file) throw new Error("The vault did not index the test snapshot.");
				const leaf = app.workspace.getLeaf(true);
				await leaf.openFile(file);
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, filePath);
			await run.page.bringToFront();
			const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
			const frame = view.frameLocator(".hpp-frame");
			const paragraph = frame.locator(isShadowRoot ? "article p" : "p[lang=fr]");
			await expect(paragraph).toBeVisible();
			const frameBox = await view.locator(".hpp-frame").boundingBox();
			if (!frameBox) throw new Error("The snapshot frame is not visible.");
			// "usage de ce domaine" on the paragraph's first line.
			const points = await paragraph.evaluate((element) => {
				const text = element.querySelector("span")?.firstChild ?? element.firstChild!;
				const rectAt = (offset: number) => {
					const range = element.ownerDocument.createRange();
					range.setStart(text, offset);
					range.setEnd(text, offset + 1);
					return range.getBoundingClientRect();
				};
				const start = rectAt(2);
				const end = rectAt(20);
				return { x1: start.left + 1, x2: end.right - 1, y: (start.top + start.bottom) / 2, sameLine: start.top === end.top };
			});
			expect(points.sameLine).toBe(true);
			const x1 = frameBox.x + points.x1;
			const x2 = frameBox.x + points.x2;
			const y = frameBox.y + points.y;
			// Trusted CDP input: Playwright's drag interception never completes over Obsidian's CDP connection.
			const cdp = await run.page.context().newCDPSession(run.page);
			const mouse = async (type: "mouseMoved" | "mousePressed" | "mouseReleased", x: number, buttons: number) => {
				await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
			};
			let expectedText = "usage de ce domaine";
			const drag = async () => {
				await mouse("mouseMoved", x1, 0);
				await mouse("mousePressed", x1, 1);
				for (let step = 1; step <= 8; step++) await mouse("mouseMoved", x1 + (x2 - x1) * step / 8, 1);
				await mouse("mouseReleased", x2, 0);
			};

			if (gesture === "popover" || gesture === "shadow-root") {
				await drag();
				await activateAnnotationTool(run.page, "ink-preset-2");
			} else if (gesture === "sticky" || gesture === "shadow-root-sticky") {
				await activateAnnotationTool(run.page, "ink-preset-2");
				await expect(view.locator('.hpp-top-toolbar [data-action="ink-preset-2"]')).toHaveAttribute("aria-pressed", "true");
				await drag();
			} else {
				await run.page.mouse.dblclick(x1 + 2, y);
				for (let step = 0; step < 12; step++) await run.page.keyboard.press("Shift+ArrowRight");
				await expect.poll(() => run.page.evaluate(() =>
					(window as any).app.workspace.activeLeaf.view.selectedQuote?.exact ?? "")).toMatch(/^L’usage/);
				expectedText = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.selectedQuote.exact as string);
				await run.page.evaluate((id) => (window as any).app.commands.executeCommandById(`${id}:highlight-selection-yellow`), PLUGIN_ID);
			}
			await expect.poll(async () => markIds(readSource()).length, { timeout: 5000 }).toBe(markIds(original).length + 1);
			const saved = await readSource();
			const added = markIds(saved).filter((id) => !markIds(original).includes(id));
			expect(new Set(added).size).toBe(1);
			expect(saved).toMatch(/single-file-highlight-yellow/);
			const mark = frame.locator(`[data-singlefile-highlight-id="${added[0]}"]`);
			await expect(mark.first()).toBeVisible();
			expect((await mark.allTextContents()).join("")).toContain(expectedText);
			if (gesture === "shadow-root") {
				await run.page.evaluate(async (path) => {
					const app = (window as any).app;
					const leaf = app.workspace.activeLeaf;
					const file = app.vault.getAbstractFileByPath(path);
					const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
					if (!file || !snapshot) throw new Error("The test snapshot could not be reopened.");
					await leaf.openFile(snapshot);
					await leaf.openFile(file);
				}, filePath);
				await expect(mark.first()).toBeVisible();
				expect((await mark.allTextContents()).join("")).toContain(expectedText);
			}
		} finally {
			await run.page.evaluate(async (path) => {
				const app = (window as any).app;
				for (const leaf of app.workspace.getLeavesOfType("html-plus-plus")) {
					if (leaf.view.file?.path === path) leaf.detach();
				}
				const file = app.vault.getAbstractFileByPath(path);
				if (file) await app.vault.delete(file);
			}, filePath);
		}
	});
}

test("recovers and saves an unsaved note draft in real Obsidian", async () => {
	const filePath = "Draft-recovery.html";
	const source = readFileSync(path.join(REPO, "tests", "fixtures", "stock-singlefile", "stock-resaved.html"), "utf8");
	const draft = {
		token: "obsidian-recovery-test",
		path: filePath,
		noteId: "1",
		text: "Recovered note text",
	};
	try {
		await run.page.evaluate(async ({ path, source }) => {
			const app = (window as any).app;
			const file = await app.vault.create(path, source);
			await app.workspace.getLeaf(false).openFile(file);
		}, { path: filePath, source });
		const textarea = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame")
			.locator('single-file-note[data-note-id="1"] textarea');
		await expect(textarea).toHaveValue("HTML++ round-trip note");
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
		});

		await run.page.evaluate(async ({ draft, id }) => {
			const app = (window as any).app;
			app.saveLocalStorage("html-plus-plus-note-drafts", [draft]);
			const callback = app.commands.commands[`${id}:recover-note-drafts`]?.callback;
			if (typeof callback !== "function") throw new Error("The note recovery command is not registered.");
			await callback();
		}, { draft, id: PLUGIN_ID });

		await expect.poll(async () => run.page.evaluate((path) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("html-plus-plus")
				.map((leaf: any) => leaf.view)
				.find((candidate: any) => candidate.file?.path === path);
			const doc = view?.frame?.contentDocument as Document | undefined;
			const editor = doc
				?.querySelector<HTMLElement>('single-file-note[data-note-id="1"]')
				?.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
			return editor?.value ?? null;
		}, filePath), { timeout: 10_000 }).toBe(draft.text);
		const restoredEditable = await run.page.evaluate((path) => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("html-plus-plus")
				.map((leaf: any) => leaf.view)
				.find((candidate: any) => candidate.file?.path === path);
			const doc = view?.frame?.contentDocument as Document | undefined;
			return !doc
				?.querySelector<HTMLElement>('single-file-note[data-note-id="1"]')
				?.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.readOnly;
		}, filePath);
		expect(restoredEditable).toBe(true);
		await expect.poll(async () => run.page.evaluate(async (path) => {
			const app = (window as any).app;
			return app.vault.cachedRead(app.vault.getAbstractFileByPath(path));
		}, filePath)).toContain(draft.text);
		await expect(run.page.locator(".hpp-draft-recovery")).toHaveCount(0);
	} finally {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			app.saveLocalStorage("html-plus-plus-note-drafts", null);
			const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
			if (snapshot) await app.workspace.getLeaf(false).openFile(snapshot);
			const file = app.vault.getAbstractFileByPath(path);
			if (file) await app.vault.delete(file);
		}, filePath);
	}
});

test("reopens a closed note after annotation undo in real Obsidian", async () => {
	const filePath = "Note-close-undo.html";
	try {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			const file = await app.vault.create(path, '<html><body><p><a href="https://example.test/">Link</a></p><p>Snapshot</p></body></html>');
			await app.workspace.getLeaf(false).openFile(file);
		}, filePath);
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		await activateAnnotationTool(run.page, "note");
		const frame = view.frameLocator(".hpp-frame");
		await frame.locator("p").nth(1).click();
		const note = frame.locator("single-file-note");
		// A collapsed card is hidden in favor of its margin pin, so read its state from the DOM element.
		const header = note.locator("header");
		await note.getByRole("button", { name: "Move or collapse note" }).press("Enter");
		await expect(header).toHaveAttribute("aria-expanded", "false");
		await expect(header).toBeHidden();
		await expect.poll(() => run.page.evaluate(async (path) => {
			const app = (window as any).app;
			return app.vault.cachedRead(app.vault.getAbstractFileByPath(path));
		}, filePath)).toContain("note-collapsed");
		await run.page.evaluate(async () => {
			const view = (window as any).app.workspace.activeLeaf.view;
			const save = Reflect.get(view, "saveNativeEditor");
			const write = (source: string, record: (patches: Array<{
				start: number; expected: Uint8Array; replacement: Uint8Array;
			}>) => void) => {
				const addition = "\n<!-- note close undo test -->";
				record([{
					start: new TextEncoder().encode(source).length,
					expected: new Uint8Array(),
					replacement: new TextEncoder().encode(addition),
				}]);
				return source + addition;
			};
			if (!await Reflect.apply(save, view, [write])) throw new Error("Could not save the test annotation.");
		});
		await expect(header).toHaveAttribute("aria-expanded", "false");
		await run.page.evaluate((id) => (window as any).app.commands.executeCommandById(`${id}:undo-annotation-write`), PLUGIN_ID);
		await expect.poll(() => run.page.evaluate(async (path) => {
			const app = (window as any).app;
			return app.vault.cachedRead(app.vault.getAbstractFileByPath(path));
		}, filePath)).not.toContain("note close undo test");
		await expect(view.locator(".hpp-frame")).not.toHaveCSS("pointer-events", "none");
		await expect(header).toHaveAttribute("aria-expanded", "false");
		await view.locator(".hpp-note-margin button.hpp-note-pin").press("Enter");
		await expect(note.locator("textarea")).toBeEditable();
	} finally {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
			if (snapshot) await app.workspace.getLeaf(false).openFile(snapshot);
			const file = app.vault.getAbstractFileByPath(path);
			if (file) await app.vault.delete(file);
		}, filePath);
	}
});

test("zoomed notes track native dragging and preserve fluid-grid text gaps in real Obsidian", async () => {
	const filePath = "Zoom-note-geometry.html";
	await run.page.evaluate(async (path) => {
		const app = Reflect.get(window, "app") as App;
		const file = await app.vault.create(path, `<html><head><style>
			body { margin: 0; font-size: 18px; }
			.row { display: grid; grid-template-columns: 1fr 300px; max-width: 1350px; margin: auto; height: 220px; padding: 30px; box-sizing: border-box; }
			p { margin: 0 auto; width: 440px; height: 140px; }
		</style></head><body><div class="row" id="row1"><p>First synthetic row</p></div>
		<div class="row" id="row2"><p>Second synthetic row</p></div>
		<div class="row" id="row3"><p>Third synthetic row</p></div></body></html>`);
		await app.workspace.getLeaf(false).openFile(file);
	}, filePath);
	const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	const frame = view.frameLocator("iframe.hpp-frame");
	const read = () => run.page.evaluate(async (path) => {
		const app = Reflect.get(window, "app") as App;
		const file = app.vault.getFileByPath(path);
		if (!file) throw new Error("The synthetic zoom-note file is missing.");
		return app.vault.cachedRead(file);
	}, filePath);
	try {
		await activateAnnotationTool(run.page, "note");
		await frame.getByText("Second synthetic row", { exact: true }).click();
		await expect(frame.locator("single-file-note")).toHaveCount(1);
		await expect.poll(read).toContain("single-file-note");
		await frame.locator("html").evaluate((root) => {
			const win = root.ownerDocument.defaultView!;
			root.dispatchEvent(new win.WheelEvent("wheel", {
				bubbles: true, cancelable: true, ctrlKey: true, deltaY: Math.log(2) / 0.002,
				clientX: 0, clientY: 0,
			}));
		});
		await expect(frame.locator("html")).toHaveAttribute("data-hpp-zoom", "50");
		const header = frame.locator("single-file-note header");
		const start = await header.boundingBox();
		const row = await frame.locator("#row2").boundingBox();
		expect(start).not.toBeNull();
		expect(row).not.toBeNull();
		const target = { x: row!.x + row!.width - 40, y: row!.y + 30 };
		const baseline = await run.page.screenshot();
		const session = await run.page.context().newCDPSession(run.page);
		let during: { x: number; y: number };
		try {
			// The middle of the header holds controls, so drag by the grip.
			const grip = await header.locator(".hpp-note-drag-grip").boundingBox();
			const grab = { x: grip!.x + grip!.width / 2, y: grip!.y + grip!.height / 2 };
			await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...grab });
			await session.send("Input.dispatchMouseEvent", { type: "mousePressed", ...grab, button: "left", buttons: 1, clickCount: 1 });
			await session.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...target, button: "left", buttons: 1 });
			await expect(frame.locator("single-file-note .note-moving")).toHaveCount(1);
			await expect(frame.locator(".single-file-mask .note-mask-moving"))
				.toHaveCSS("background-color", "rgba(255, 255, 124, 0.3)");
			const moving = await header.boundingBox();
			expect(Math.abs(moving!.x - start!.x - (target.x - grab.x))).toBeLessThan(2);
			expect(Math.abs(moving!.y - start!.y - (target.y - grab.y))).toBeLessThan(2);
			during = { x: moving!.x, y: moving!.y };
			const painted = await run.page.screenshot();
			const paint = await run.page.evaluate(async ({ before, after, inside, outside }) => {
				const decode = async (image: string) => {
					const img = new Image();
					img.src = `data:image/png;base64,${image}`;
					await img.decode();
					const canvas = document.createElement("canvas");
					canvas.width = img.width;
					canvas.height = img.height;
					const context = canvas.getContext("2d")!;
					context.drawImage(img, 0, 0);
					return context;
				};
				const a = await decode(before);
				const b = await decode(after);
				const delta = (point: { x: number; y: number }) => {
					const x = Math.round(point.x * a.canvas.width / window.innerWidth);
					const y = Math.round(point.y * a.canvas.height / window.innerHeight);
					const first = a.getImageData(x, y, 1, 1).data;
					const second = b.getImageData(x, y, 1, 1).data;
					return Math.max(...[0, 1, 2].map((channel) => Math.abs(first[channel] - second[channel])));
				};
				return { inside: delta(inside), outside: delta(outside) };
			}, {
				before: baseline.toString("base64"), after: painted.toString("base64"),
				inside: { x: row!.x + 10, y: row!.y + 10 }, outside: { x: row!.x + 10, y: row!.y - 12 },
			});
			expect(paint.inside, "The accepted row must be visibly tinted").toBeGreaterThan(5);
			expect(paint.outside, "The row above must not receive the drag mask").toBeLessThan(3);
			await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...target, button: "left", buttons: 0, clickCount: 1 });
		} finally {
			await session.detach();
		}
		await expect.poll(read).toMatch(/<div[^>]*id="row2"[^>]*data-single-file-note-refs="1"/);
		await expect(frame.locator("single-file-note .note-moving")).toHaveCount(0);
		const dropped = await header.boundingBox();
		expect(Math.abs(dropped!.x - during.x)).toBeLessThan(2);
		expect(Math.abs(dropped!.y - during.y)).toBeLessThan(2);
		const measure = () => frame.locator("single-file-note .note").evaluate((panel) => {
			const doc = panel.ownerDocument;
			const rect = panel.getBoundingClientRect();
			const anchor = doc.querySelector('[data-single-file-note-refs~="1"]')!.getBoundingClientRect();
			const text = doc.querySelector("#row2 p")!.getBoundingClientRect();
			return { dx: rect.left - anchor.left, dy: rect.top - anchor.top, gap: rect.left - text.right };
		});
		const before = await measure();
		const saved = await read();
		await frame.locator("html").evaluate((root) => {
			const win = root.ownerDocument.defaultView!;
			root.dispatchEvent(new win.WheelEvent("wheel", {
				bubbles: true, cancelable: true, ctrlKey: true, deltaY: -Math.log(2) / 0.002,
				clientX: 280, clientY: 150,
			}));
		});
		await expect(frame.locator("html")).toHaveAttribute("data-hpp-zoom", "100");
		const after = await measure();
		for (const key of ["dx", "dy", "gap"] as const) expect(Math.abs(after[key] - before[key] * 2)).toBeLessThan(2);
		expect(await read()).toBe(saved);
	} finally {
		if (!run.page.isClosed()) {
			await run.page.evaluate(async (path) => {
				const app = Reflect.get(window, "app") as App;
				const snapshot = app.vault.getFileByPath("Snapshot.html");
				if (snapshot) await app.workspace.getLeaf(false).openFile(snapshot);
				const file = app.vault.getFileByPath(path);
				if (file) await app.vault.delete(file);
			}, filePath);
		}
	}
});

test("undoing mixed note and highlight edits restores the original snapshot", async () => {
	const filePath = "Mixed-undo.html";
	const original = '<html><head></head><body><p><a href="https://example.test/">Link</a></p><p>Alpha beta gamma delta epsilon</p></body></html>';
	const readFile = () => run.page.evaluate(async (path) => {
		const app = (window as any).app;
		return app.vault.cachedRead(app.vault.getAbstractFileByPath(path)) as Promise<string>;
	}, filePath);
	const undoDepth = () => run.page.evaluate((path) => {
		const app = (window as any).app;
		const view = app.workspace.activeLeaf.view;
		const history = Reflect.get(view, "annotationHistory");
		return history.files.get(app.vault.getAbstractFileByPath(path))?.undo.length ?? 0;
	}, filePath);
	try {
		await run.page.evaluate(async ({ path, html }) => {
			const app = (window as any).app;
			const file = await app.vault.create(path, html);
			await app.workspace.getLeaf(false).openFile(file);
		}, { path: filePath, html: original });
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		const frame = view.frameLocator(".hpp-frame");
		const notes = frame.locator("single-file-note");
		const steps: Array<{ step: string; depth: number }> = [];
		await expect(view.locator(".hpp-frame")).toBeVisible();
		const initialNotes = await notes.count();
		await activateAnnotationTool(run.page, "note");
		await frame.locator("p").nth(1).click();
		await expect(notes).toHaveCount(initialNotes + 1);
		const firstNote = notes.nth(initialNotes);
		steps.push({ step: "add note 1", depth: await undoDepth() });
		const move = firstNote.getByRole("button", { name: "Move or collapse note" });
		await move.evaluate((header) => {
			const doc = header.ownerDocument;
			const rect = header.getBoundingClientRect();
			const startX = rect.left + rect.width / 2;
			const startY = rect.top + rect.height / 2;
			const mouse = (type: string, clientX: number, clientY: number) =>
				new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
			header.dispatchEvent(mouse("mousedown", startX, startY));
			doc.documentElement.dispatchEvent(mouse("mousemove", startX + 120, startY + 90));
			doc.dispatchEvent(mouse("mouseup", startX + 120, startY + 90));
		});
		await expect.poll(undoDepth).toBe(2);
		steps.push({ step: "move note 1", depth: await undoDepth() });
		await move.press("Enter");
		await expect.poll(undoDepth).toBe(3);
		steps.push({ step: "collapse note 1", depth: await undoDepth() });
		await activateAnnotationTool(run.page, "note");
		await frame.locator("p").nth(1).click();
		await expect(notes).toHaveCount(initialNotes + 2);
		steps.push({ step: "add note 2", depth: await undoDepth() });
		const secondHeader = notes.nth(initialNotes + 1).getByRole("button", { name: "Move or collapse note" });
		await secondHeader.press("Enter");
		await expect.poll(undoDepth).toBe(5);
		steps.push({ step: "collapse note 2", depth: await undoDepth() });
		for (const word of ["beta", "delta"]) {
			await run.page.evaluate(async (target) => {
				const view = (window as any).app.workspace.activeLeaf.view;
				await Reflect.apply(Reflect.get(view, "waitForFrameReady"), view, []);
				const doc = view.frame.contentDocument as Document;
				const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
				let text: Node | null = null;
				while (!text && walker.nextNode()) {
					if (walker.currentNode.textContent?.includes(`${target} `) &&
						walker.currentNode.parentElement?.textContent?.includes("Alpha beta gamma delta")) text = walker.currentNode;
				}
				if (!text) throw new Error(`The word ${target} is unavailable.`);
				const start = text.textContent!.indexOf(target);
				const range = doc.createRange();
				range.setStart(text, start);
				range.setEnd(text, start + target.length);
				const selection = doc.defaultView!.getSelection()!;
				selection.removeAllRanges();
				selection.addRange(range);
				doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
				await new Promise((resolve) => setTimeout(resolve, 50));
				await view.addNativeSelectionHighlight("yellow");
			}, word);
			steps.push({ step: `highlight ${word}`, depth: await undoDepth() });
		}
		const edited = await readFile();
		expect(edited).toContain("single-file-highlight");
		// The visible snapshot must never go blank while undo re-renders it.
		await run.page.evaluate(() => {
			const win = window as any;
			win.hppBlankSamples = 0;
			win.hppSampling = true;
			const sample = (): void => {
				const doc = win.app.workspace.activeLeaf.view.frame?.contentDocument as Document | undefined;
				if (!doc?.body?.textContent?.includes("Alpha beta gamma delta")) win.hppBlankSamples++;
				if (win.hppSampling) requestAnimationFrame(sample);
			};
			requestAnimationFrame(sample);
		});
		// Rapid presses while the large snapshot re-renders must each undo one edit.
		await run.page.evaluate(({ id, count }) => {
			for (let press = 0; press < count; press++) {
				(window as any).app.commands.executeCommandById(`${id}:undo-annotation-write`);
			}
		}, { id: PLUGIN_ID, count: await undoDepth() });
		await expect.poll(undoDepth, { timeout: 60_000 }).toBe(0);
		await expect.poll(() => run.page.evaluate(() =>
			Reflect.get((window as any).app.workspace.activeLeaf.view, "historyRestoring")), { timeout: 60_000 }).toBeNull();
		expect({ steps, file: await readFile() }).toEqual({
			steps: [
				{ step: "add note 1", depth: 1 },
				{ step: "move note 1", depth: 2 },
				{ step: "collapse note 1", depth: 3 },
				{ step: "add note 2", depth: 4 },
				{ step: "collapse note 2", depth: 5 },
				{ step: "highlight beta", depth: 6 },
				{ step: "highlight delta", depth: 7 },
			],
			file: original,
		});
		await expect(notes).toHaveCount(initialNotes);
		expect(await run.page.evaluate(() => {
			const win = window as any;
			win.hppSampling = false;
			return win.hppBlankSamples as number;
		})).toBe(0);
		const savedClipboard = await run.page.evaluate(() => (window as any).require("electron").clipboard.readText() as string);
		try {
			await run.page.evaluate(() => (window as any).require("electron").clipboard.writeText("HPP sentinel"));
			await frame.getByText("gamma", { exact: false }).dblclick({ position: { x: 5, y: 5 } });
			await keepNativeCopyInTestClipboard();
			const selection = await frame.locator("body").evaluate((body) => body.ownerDocument.getSelection()?.toString());
			expect(selection?.trim()).toBeTruthy();
			await run.page.keyboard.press("Control+C");
			await expect.poll(() => run.page.evaluate(() => (window as any).require("electron").clipboard.readText()))
				.toBe(selection);
		} finally {
			await run.page.evaluate((text) => (window as any).require("electron").clipboard.writeText(text), savedClipboard);
		}
	} finally {
		if (!run.page.isClosed()) {
			await run.page.evaluate(async (path) => {
				const app = (window as any).app;
				const snapshot = app.vault.getAbstractFileByPath("Snapshot.html");
				if (snapshot) await app.workspace.getLeaf(false).openFile(snapshot);
				const file = app.vault.getAbstractFileByPath(path);
				if (file) await app.vault.delete(file);
			}, filePath);
		}
	}
});

test("shares annotation undo and redo history between main and pop-out views", async () => {
	const filePath = "Undo-redo.html";
	await run.page.evaluate(async (path) => {
		const app = (window as any).app;
		const file = await app.vault.create(path, "<html><body>Undo and redo</body></html>");
		await app.workspace.getLeaf(false).openFile(file);
	}, filePath);
	let popout: typeof run.page | undefined;
	try {
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("window");
			await leaf.openFile(app.vault.getAbstractFileByPath(path));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, filePath);
		await expect.poll(async () => {
			for (const page of run.page.context().pages()) {
				if (page !== run.page && await page.locator(".hpp-view iframe.hpp-frame").count()) {
					popout = page;
					return true;
				}
			}
			return false;
		}).toBe(true);
		if (!popout) throw new Error("The annotation pop-out did not open.");
		await expect.poll(() => popout!.evaluate(() =>
			(window as any).app.workspace.activeLeaf?.view.file?.path)).toBe(filePath);

		const writes = await run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.activeLeaf.view;
			const save = Reflect.get(view, "saveNativeEditor");
			const append = (label: string) => (
				source: string,
				recordPatches: (patches: Array<{ start: number; expected: Uint8Array; replacement: Uint8Array }>) => void,
			) => {
				const addition = `\n<!-- ${label} -->`;
				recordPatches([{
					start: new TextEncoder().encode(source).length,
					expected: new Uint8Array(),
					replacement: new TextEncoder().encode(addition),
				}]);
				return source + addition;
			};
			const first = await Reflect.apply(save, view, [append("phase10a-one")]);
			const second = await Reflect.apply(save, view, [append("phase10a-two")]);
			return {
				first,
				second,
				source: await app.vault.cachedRead(view.file),
			};
		});
		expect(writes.first).toBe(true);
		expect(writes.second).toBe(true);
		expect(writes.source).toContain("phase10a-two");

		const afterUndo = await popout.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.activeLeaf.view;
			await view.undoLastAnnotationWrite();
			return await app.vault.cachedRead(view.file);
		});
		expect(afterUndo).not.toContain("phase10a-two");
		expect(afterUndo).toContain("phase10a-one");
		await expect.poll(() => run.page.evaluate(() =>
			Reflect.get((window as any).app.workspace.activeLeaf.view, "sourceHtml"))).toContain("phase10a-one");

		const afterRedo = await run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.activeLeaf.view;
			await view.redoLastAnnotationWrite();
			return await app.vault.cachedRead(view.file);
		});
		expect(afterRedo).toContain("phase10a-two");
		await expect.poll(() => popout!.evaluate(() =>
			Reflect.get((window as any).app.workspace.activeLeaf.view, "sourceHtml"))).toContain("phase10a-two");
	} finally {
		await popout?.evaluate(() => (window as any).close());
		await run.page.evaluate(async (path) => {
			const app = (window as any).app;
			await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
			const file = app.vault.getAbstractFileByPath(path);
			if (file) await app.vault.delete(file);
		}, filePath);
	}
});

test("captures the desktop-sized responsive image", async () => {
	test.setTimeout(90_000);
	await run.page.evaluate((id) => {
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		(window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/responsive-image`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(modalPage.getByLabel("Filename")).toHaveValue("Responsive image fixture.html", { timeout: 30_000 });
	await modalPage.getByRole("button", { name: "Save", exact: true }).click();
	await modalPage.getByRole("button", { name: "Open", exact: true }).click();
	const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
	const image = frame.locator("picture img");
	await expect(image).toBeVisible();
	await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1280);
	const savedOverlay = await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		const html = await app.vault.cachedRead(app.plugins.plugins[id].lastCapturedFile);
		return !!new DOMParser().parseFromString(html, "text/html").querySelector('img[aria-label="image unavailable"]');
	}, PLUGIN_ID);
	expect(savedOverlay).toBe(false);
	await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
});

for (const fixture of [
	{ path: "cross-origin-image", title: "Cross origin image", expected: "data:image/svg+xml" },
	{ path: "embedded-frame", title: "Embedded frame", expected: "Frame content from other origin" },
]) {
	test(`preserves ${fixture.path} in a saved capture`, async () => {
		test.skip(process.env.HPP_VERIFY_UNSUPPORTED_CAPTURE !== "1",
			"Known unsupported capture case; set HPP_VERIFY_UNSUPPORTED_CAPTURE=1 to reproduce the loss.");
		test.setTimeout(90_000);
		await run.page.evaluate((id) => {
			Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
			(window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`);
		}, PLUGIN_ID);
		let modalPage = run.page;
		try {
			await expect.poll(async () => {
				for (const page of run.page.context().pages()) {
					if (await page.getByLabel("Page URL").count()) {
						modalPage = page;
						return true;
					}
				}
				return false;
			}).toBe(true);
			await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/${fixture.path}`);
			await modalPage.getByRole("button", { name: "Prepare" }).click();
			await expect(modalPage.getByLabel("Filename")).toHaveValue(`${fixture.title}.html`, { timeout: 30_000 });
			await modalPage.getByRole("button", { name: "Save", exact: true }).click();
			await expect.poll(() => run.page.evaluate((id) =>
				(window as any).app.plugins.plugins[id].lastCapturedFile?.basename, PLUGIN_ID),
			{ timeout: 30_000 }).toBe(fixture.title);
			const html = await run.page.evaluate(async (id) => {
				const app = (window as any).app;
				return await app.vault.cachedRead(app.plugins.plugins[id].lastCapturedFile);
			}, PLUGIN_ID);
			expect(html).toContain(fixture.expected);
			await modalPage.getByRole("button", { name: "Done", exact: true }).click();
		} finally {
			await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
		}
	});
}

test("saves responsive Plotly SVG metadata", async () => {
	test.setTimeout(90_000);
	await run.page.evaluate((id) => {
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		(window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/plotly-svg`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(modalPage.getByLabel("Filename")).toHaveValue("Plot fixture.html", { timeout: 30_000 });
	await modalPage.getByRole("button", { name: "Save", exact: true }).click();
	await expect.poll(() => run.page.evaluate(async (id) => {
		const app = (window as any).app;
		const file = app.plugins.plugins[id].lastCapturedFile;
		if (!file) return null;
		const doc = new DOMParser().parseFromString(await app.vault.cachedRead(file), "text/html");
		return {
			viewBox: doc.querySelector(".plotly-graph-div svg.main-svg")?.getAttribute("viewBox"),
			wrapper: doc.querySelector<HTMLElement>(".plotly-graph-div")?.parentElement?.hasAttribute("data-hpp-responsive-plot"),
			inner: doc.querySelector(".plotly-graph-div .svg-container")?.hasAttribute("data-hpp-responsive-plot"),
			style: doc.querySelector("style[data-hpp-responsive-plot-style]")?.textContent?.includes("max-width"),
		};
	}, PLUGIN_ID)).toEqual({ viewBox: "0 0 800 400", wrapper: true, inner: true, style: true });
	await modalPage.getByRole("button", { name: "Done", exact: true }).click();
	await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
});

test("captures a dashboard rendered after load despite continuous updates", async () => {
	await run.page.evaluate((id) => {
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		(window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await modalPage.getByLabel("Page URL").fill(`${captureOrigin}/hydrated-dashboard`);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	await expect(modalPage.locator(".hpp-capture-status")).toContainText("Page ready to save", { timeout: 25_000 });
	await expect(modalPage.getByLabel("Filename")).toHaveValue("Dispatch dashboard.html");
	await modalPage.getByRole("button", { name: "Save", exact: true }).click();
	await modalPage.getByRole("button", { name: "Open", exact: true }).click();
	const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
	await expect(frame.getByRole("heading", { name: "Cedar Valley Power" })).toBeVisible();
	await expect(frame.getByText("Customers out: 20")).toBeVisible();
	await expect(frame.locator("main svg")).toBeVisible();
	await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
});

test("probes an explicitly requested capture URL in a disposable vault", async () => {
	test.skip(!process.env.HPP_CAPTURE_PROBE_URL, "Set HPP_CAPTURE_PROBE_URL for an optional live capture probe.");
	test.setTimeout(90_000);
	await run.page.evaluate((id) => {
		Object.defineProperty(navigator.clipboard, "readText", { configurable: true, value: async () => "" });
		(window as any).app.commands.executeCommandById(`${id}:save-web-page-as-html`);
	}, PLUGIN_ID);
	let modalPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByLabel("Page URL").count()) {
				modalPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const probeUrl = process.env.HPP_CAPTURE_PROBE_URL === "fixture:cached-canvas"
		? `${captureOrigin}/cached-canvas` : process.env.HPP_CAPTURE_PROBE_URL!;
	await modalPage.getByLabel("Page URL").fill(probeUrl);
	await modalPage.getByRole("button", { name: "Prepare" }).click();
	const status = modalPage.locator(".hpp-capture-status");
	await expect(status).toContainText(/Page ready to save|No page title found|Could not prepare page/, { timeout: 75_000 });
	const statusText = await status.textContent();
	const filename = await modalPage.getByLabel("Filename").inputValue();
	console.log("[capture probe]", statusText, "filename:", filename);
	if (statusText?.includes("Could not prepare page")) {
		expect(process.env.HPP_CAPTURE_PROBE_CANVAS).toBeUndefined();
		await modalPage.getByRole("button", { name: "Cancel" }).click();
	} else {
		await modalPage.getByRole("button", { name: "Save", exact: true }).click();
		const path = `HTML++ Captures/${filename}`;
		await expect.poll(
			() => run.page.evaluate((id) => (window as any).app.plugins.plugins[id].lastCapturedFile?.path ?? null, PLUGIN_ID),
			{ timeout: 30_000 },
		).toBe(path);
		const saved = await run.page.evaluate(async ({ capturePath, expectedText }) => {
			const html = await (window as any).app.vault.adapter.read(capturePath);
			const doc = new DOMParser().parseFromString(html, "text/html");
			const images = Array.from(doc.querySelectorAll("img"));
			const plotlySvgs = Array.from(doc.querySelectorAll(".plotly-graph-div svg.main-svg"));
			return {
				length: html.length, hasHtml: /<html\b/i.test(html), hasBody: /<body\b/i.test(html),
				images: images.length,
				embeddedImages: images.filter((image) => /^data:image\//i.test(image.getAttribute("src") || image.getAttribute("srcset") || "")).length,
				unavailableOverlays: doc.querySelectorAll('img.hide-when-no-script[aria-label="image unavailable"]').length,
				plotlySvgs: plotlySvgs.length,
				responsivePlotlySvgs: plotlySvgs.filter((svg) => svg.hasAttribute("viewBox")).length,
				constrainedPlotlyContainers: doc.querySelectorAll(".plotly-graph-div .svg-container[data-hpp-responsive-plot]").length,
				svgCharts: doc.querySelectorAll("svg.main-svg").length,
				canvases: doc.querySelectorAll("canvas").length,
				frameSnapshots: doc.querySelectorAll("canvas[data-hpp-canvas-snapshot]").length,
				title: doc.title,
				hasExpectedText: expectedText ? doc.body.textContent?.includes(expectedText) : null,
			};
		}, { capturePath: path, expectedText: process.env.HPP_CAPTURE_PROBE_TEXT });
		console.log("[capture probe saved]", saved);
		expect(saved.hasHtml && saved.hasBody).toBe(true);
		const forwarded = await run.page.evaluate((id) =>
			(window as any).app.plugins.plugins[id].getCaptureDiagnostics().some((record: {
				stage: string; details: { message?: string };
			}) => record.stage === "page" && record.details.message?.includes("canvas.begin")),
		PLUGIN_ID);
		expect(forwarded).toBe(true);
		if (process.env.HPP_CAPTURE_PROBE_CANVAS) {
			expect(saved.frameSnapshots).toBeGreaterThan(0);
			const canvas = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame")
				.locator("canvas[data-hpp-canvas-snapshot]").first();
			const pixels = await canvas.evaluate(async (element) => {
				const doc = element.ownerDocument;
				const win = doc.defaultView!;
				const background = win.getComputedStyle(element).backgroundImage;
				const image = new win.Image();
				image.src = background.slice(5, -2);
				await image.decode();
				const sample = doc.createElement("canvas");
				sample.width = sample.height = 64;
				const context = sample.getContext("2d")!;
				context.drawImage(image, 0, 0, 64, 64);
				const rgba = context.getImageData(0, 0, 64, 64).data;
				const colors = new Set<string>();
				let opaque = 0;
				for (let i = 0; i < rgba.length; i += 4) {
					if (rgba[i + 3]) {
						opaque += 1;
						colors.add(`${rgba[i]},${rgba[i + 1]},${rgba[i + 2]}`);
					}
				}
				return {
					opaque, colors: colors.size,
					center: Array.from(context.getImageData(32, 32, 1, 1).data),
				};
			});
			console.log("[capture probe canvas pixels]", pixels);
			expect(pixels.opaque).toBeGreaterThan(0);
			expect(pixels.colors).toBeGreaterThan(process.env.HPP_CAPTURE_PROBE_URL === "fixture:cached-canvas" ? 0 : 1);
			if (process.env.HPP_CAPTURE_PROBE_URL === "fixture:cached-canvas") {
				expect(pixels.center).toEqual([255, 64, 0, 255]);
			}
			if (process.env.HPP_OBSIDIAN_NATIVE_THROTTLING !== "1") {
				await canvas.screenshot({ path: test.info().outputPath("capture-canvas.png"), timeout: 5000 });
			}
		}
		if (process.env.HPP_CAPTURE_PROBE_TEXT) {
			expect(saved.hasExpectedText).toBe(true);
			const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
			await expect(frame.getByText(process.env.HPP_CAPTURE_PROBE_TEXT, { exact: true })).toBeVisible();
			if (saved.svgCharts) await expect(frame.locator("svg.main-svg").first()).toBeVisible();
			if (process.env.HPP_OBSIDIAN_NATIVE_THROTTLING !== "1") {
				await run.page.locator(".workspace-leaf.mod-active .hpp-view").screenshot({
					path: test.info().outputPath("capture-probe.png"), timeout: 5000,
				});
			}
		}
		if (process.env.HPP_CAPTURE_PROBE_TITLE) {
			expect(filename).toBe(`${process.env.HPP_CAPTURE_PROBE_TITLE}.html`);
			expect(saved.title).toBe(process.env.HPP_CAPTURE_PROBE_TITLE);
		}
	}
	await run.page.evaluate(() => { Reflect.deleteProperty(navigator.clipboard, "readText"); });
});

test("opens, searches, and closes standalone Find in the main window", async () => {
	await openSnapshot();
	await run.page.evaluate(() => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys("editor:open-search", [{ modifiers: ["Ctrl", "Alt"], key: "5" }]);
	});
	await run.page.bringToFront();
	await run.page.locator("[data-hpp-test-snapshot] .view-header-title-container").click();
	await run.page.keyboard.press("Control+Alt+5");
	const input = run.page.getByRole("searchbox", { name: "Find in HTML snapshot" });
	await expect(input).toBeVisible();
	await input.fill("This domain");
	await expect(run.page.locator(".hpp-find-bar").getByRole("status")).toHaveText(/\d+ of \d+ match(?:es)?/);
	const layout = await run.page.locator("[data-hpp-test-snapshot] .hpp-find-bar").evaluate((bar) => {
		const status = bar.querySelector(".hpp-find-status")!;
		const close = bar.querySelector(".hpp-find-close")!;
		const inputEl = bar.querySelector("input")!;
		return {
			statusFont: parseFloat(getComputedStyle(status).fontSize),
			inputFont: parseFloat(getComputedStyle(inputEl).fontSize),
			closeRightGap: bar.getBoundingClientRect().right - close.getBoundingClientRect().right,
			statusRight: status.getBoundingClientRect().right,
			inputLeft: inputEl.getBoundingClientRect().left,
		};
	});
	expect(layout.statusFont).toBeGreaterThanOrEqual(layout.inputFont);
	expect(layout.closeRightGap).toBeGreaterThanOrEqual(6);
	expect(layout.statusRight).toBeLessThanOrEqual(layout.inputLeft);
	await run.page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame")!;
		frame.style.setProperty("--color-accent", "rgb(16, 110, 150)");
		(window as any).app.workspace.trigger("css-change");
	});
	await expect.poll(() => run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("html").evaluate((html) => {
		const marker = html.querySelector("[data-hpp-find-overlay]")?.shadowRoot?.querySelector<HTMLElement>("[data-current]");
		return marker ? html.ownerDocument.defaultView!.getComputedStyle(marker).backgroundColor : null;
	})).toBe("color(srgb 0.0627451 0.431373 0.588235 / 0.22)");
	await input.press("Enter");
	await expect(run.page.locator(".hpp-find-bar").getByRole("status")).toHaveText(/\d+ of \d+ match(?:es)?/);
	await input.press("Escape");
	await expect(input).not.toBeVisible();
	await expect(run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("[data-hpp-find-overlay]")).toHaveCount(0);
	await run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("body").click();
	await run.page.keyboard.press("Control+Alt+5");
	await expect(input).toBeVisible();
	await input.press("Escape");
});

test("clicking an HTML snapshot activates it after searching a neighboring PDF", async () => {
	test.setTimeout(30_000);
	const browser = await chromium.launch();
	let pdf: Buffer;
	try {
		const page = await browser.newPage();
		await page.setContent("<h1>PDF test content</h1>");
		pdf = await page.pdf();
	} finally {
		await browser.close();
	}
	await openSnapshot();
	await run.page.evaluate(async ({ bytes, id }) => {
		const app = (window as any).app;
		app.setting.close();
		const file = await app.vault.createBinary("Focus-test.pdf", Uint8Array.from(bytes).buffer);
		const leaf = app.workspace.getLeaf("split", "vertical");
		await leaf.openFile(file);
		leaf.view.containerEl.setAttribute("data-hpp-test-pdf", "");
		app.workspace.setActiveLeaf(leaf, { focus: true });
		app.hotkeyManager.setHotkeys("editor:open-search", [
			{ modifiers: ["Mod"], key: "f" },
			{ modifiers: ["Ctrl", "Alt"], key: "5" },
		]);
		app.hotkeyManager.setHotkeys(`${id}:next-annotation`, [{ modifiers: ["Ctrl", "Alt"], key: "7" }]);
	}, { bytes: Array.from(pdf), id: PLUGIN_ID });
	const pdfView = run.page.locator("[data-hpp-test-pdf]");
	await expect(pdfView).toBeVisible();
	await run.page.bringToFront();
	await pdfView.locator(".view-header-title-container").click();
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path)).toBe("Focus-test.pdf");
	await run.page.evaluate(() => (window as any).app.commands.executeCommandById("editor:open-search"));
	const pdfSearch = pdfView.locator('input[type="search"]:not(.hpp-annotation-filter)');
	await expect(pdfSearch).toBeFocused();
	await pdfSearch.fill("PDF");
	await expect(pdfView.locator(".textLayer .highlight.selected")).toHaveCount(1);
	await run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("body").click();
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path)).toBe("Snapshot.html");
	await run.page.keyboard.press("Control+F");
	const input = run.page.getByRole("searchbox", { name: "Find in HTML snapshot" });
	await expect(input).toBeVisible();
	await input.fill("This domain");
	await expect(run.page.locator("[data-hpp-test-snapshot] .hpp-find-bar").getByRole("status"))
		.toHaveText(/\d+ of \d+ match(?:es)?/);
	await input.press("Escape");
	await pdfSearch.click();
	const text = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").getByText("documentation", { exact: true });
	await hideFixtureNotes();
	await text.dblclick();
	await expect.poll(() => text.evaluate((element) => element.ownerDocument.defaultView?.getSelection()?.toString())).toContain("document");
	const errorsBeforePalette = run.errors.length;
	await run.page.keyboard.press("Control+P");
	const palette = run.page.locator(".prompt-input");
	await expect(palette).toBeVisible();
	const searchName = await run.page.evaluate(() => (window as any).app.commands.commands["editor:open-search"].name as string);
	await palette.fill(searchName);
	await expect(run.page.locator(".suggestion-item.is-selected")).toContainText(searchName);
	await palette.press("Enter");
	await expect(input).toBeVisible();
	expect(run.errors.slice(errorsBeforePalette)).toEqual([]);
	await expect.poll(() => text.evaluate((element) => element.ownerDocument.defaultView?.getSelection()?.toString())).toContain("document");
	await input.press("Escape");
	expect(await run.page.evaluate((id) =>
		(window as any).app.commands.commands[`${id}:next-annotation`].checkCallback(true), PLUGIN_ID)).toBe(true);
	await run.page.keyboard.press("Control+Alt+7");
	await expect(run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame")
		.locator("[data-hpp-highlight-flash] rect")).toHaveCount(1);
	await pdfView.locator(".view-header-title-container").click();
	await run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("body").evaluate((body) => {
		const field = body.ownerDocument.createElement("input");
		field.id = "focus-test-input";
		field.style.cssText = "position:fixed;top:10px;left:10px;z-index:100";
		body.prepend(field);
	});
	const field = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("#focus-test-input");
	await field.click({ timeout: 5000 });
	await field.pressSequentially("typing remains in the snapshot");
	await expect(field).toBeFocused();
	await expect(field).toHaveValue("typing remains in the snapshot");
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path)).toBe("Snapshot.html");
	await text.scrollIntoViewIfNeeded();
	await text.evaluate((element) => element.ownerDocument.defaultView?.getSelection()?.removeAllRanges());
	await pdfView.locator(".view-header-title-container").click();
	await text.dblclick({ timeout: 5000 });
	await expect.poll(() => text.evaluate((element) => element.ownerDocument.defaultView?.getSelection()?.toString())).toContain("document");
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path)).toBe("Snapshot.html");
});

test("the core search command opens Find in a pop-out", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		app.setting.close();
		const leaf = app.workspace.getLeaf("window");
		await leaf.openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
		app.workspace.setActiveLeaf(leaf, { focus: true });
		app.hotkeyManager.setHotkeys("editor:open-search", [{ modifiers: ["Ctrl", "Alt"], key: "5" }]);
	});
	let popout: typeof run.page | undefined;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (page !== run.page && await page.locator(".hpp-view iframe.hpp-frame").count()) {
				popout = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	if (!popout) throw new Error("The pop-out window did not open.");
	await popout.bringToFront();
	await popout.locator(".view-header-title-container").click();
	await popout.keyboard.press("Control+Alt+5");
	const input = popout.getByRole("searchbox", { name: "Find in HTML snapshot" });
	await expect(input).toBeVisible();
	await input.fill("This domain");
	await expect(popout.locator(".hpp-find-bar").getByRole("status")).toHaveText(/\d+ of \d+ match(?:es)?/);
	await expect(popout.frameLocator(".hpp-view iframe.hpp-frame").locator("[data-hpp-find-overlay]")).toHaveCount(1);
	await input.press("Escape");
	await expect(input).not.toBeVisible();
	await popout.evaluate(() => (window as any).close());
});

test("renders an annotation embed in reading mode", async () => {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(true).setViewState({ type: "markdown", state: { file: "Embed.md", mode: "preview" }, active: true });
	});
	const embed = run.page.locator(".workspace-leaf.mod-active .markdown-reading-view .hpp-annotation-embed");
	await expect(embed).toBeVisible();
	await expect(embed.locator(".hpp-annotation-embed-error")).toHaveCount(0);
});

test("inserts an annotation link from the shared picker in a Markdown editor", async () => {
	await openSnapshot();
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).setViewState({
			type: "markdown",
			state: { file: "Suggestions.md", mode: "source" },
			active: true,
		});
	});

	const editor = run.page.locator(".workspace-leaf.mod-active .cm-content");
	await expect(editor).toBeVisible();
	await run.page.evaluate(() => {
		const editor = (window as any).app.workspace.activeLeaf.view.editor;
		editor.setValue("[[Snapshot.html#]]");
		editor.setCursor({ line: 0, ch: "[[Snapshot.html#".length });
	});
	await run.page.evaluate((id) => {
		const command = (window as any).app.commands.commands[`${id}:insert-annotation-link`];
		if (!command) throw new Error("The annotation-link command is not registered.");
		command.callback();
	}, PLUGIN_ID);

	let pickerPage = run.page;
	await expect.poll(async () => {
		for (const page of run.page.context().pages()) {
			if (await page.getByPlaceholder("Search cached annotations").count()) {
				pickerPage = page;
				return true;
			}
		}
		return false;
	}).toBe(true);
	const pickerSearch = pickerPage.getByPlaceholder("Search cached annotations");
	await expect(pickerSearch).toBeVisible();
	const suggestion = pickerPage.getByText("This domain", { exact: true });
	await expect(suggestion).toBeVisible();
	await suggestion.click();

	const value = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.editor.getValue());
	expect(value).toBe("[[Snapshot.html#hl=1]]");
});

test("navigates a saved annotation through its registered command", async () => {
	await openSnapshot();
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	await run.page.evaluate((id) => {
		const command = (window as any).app.commands.commands[`${id}:next-annotation`];
		if (!command?.checkCallback?.(false)) throw new Error("The annotation navigation command is unavailable.");
	}, PLUGIN_ID);
	await expect(frame.locator("[data-hpp-highlight-flash] rect")).toHaveCount(1);
});

test("dispatches an assigned annotation hotkey from the view header", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:next-annotation`, [{ modifiers: ["Ctrl", "Alt"], key: "9" }]);
	}, PLUGIN_ID);
	await run.page.bringToFront();
	await run.page.locator("[data-hpp-test-snapshot] .view-header-title-container").click();
	await run.page.keyboard.press("Control+Alt+9");
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	await expect(frame.locator("[data-hpp-highlight-flash] rect")).toHaveCount(1);
});

test("dispatches an assigned annotation hotkey while the snapshot iframe has focus", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:next-annotation`, [{ modifiers: ["Ctrl", "Alt"], key: "7" }]);
	}, PLUGIN_ID);
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	await frame.locator("body").click();
	await run.page.keyboard.press("Control+Alt+7");
	await expect(frame.locator("[data-hpp-highlight-flash] rect")).toHaveCount(1);
});

test("zooms the active leaf when the generic active-view lookup is stale", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		const workspace = app.workspace;
		const getActiveViewOfType = workspace.getActiveViewOfType;
		workspace.getActiveViewOfType = () => null;
		try {
			const command = app.commands.commands[`${id}:zoom-out-html-view`];
			if (!command?.checkCallback?.(false)) throw new Error("The focused HTML++ zoom command did not run.");
		} finally {
			workspace.getActiveViewOfType = getActiveViewOfType;
		}
	}, PLUGIN_ID);
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	await expect(frame.locator("html")).toHaveAttribute("data-hpp-zoom", "90");
});

test("dispatches the assigned Ctrl+- zoom hotkey", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		(window as any).__fontSizeHotkeyTriggered = false;
		app.commands.addCommand({
			id: "font-size-adjuster:decrement-font-size",
			name: "Decrement font size",
			checkCallback: (checking: boolean) => {
				if (!checking) (window as any).__fontSizeHotkeyTriggered = true;
				return true;
			},
		});
		app.hotkeyManager.setHotkeys("font-size-adjuster:decrement-font-size", [
			{ modifiers: ["Ctrl"], key: "-" },
		]);
		app.hotkeyManager.setHotkeys(`${id}:zoom-out-html-view`, [{ modifiers: ["Ctrl"], key: "-" }]);
	}, PLUGIN_ID);
	const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	const zoomBefore = Number(await frame.locator("html").getAttribute("data-hpp-zoom"));
	expect(Number.isFinite(zoomBefore)).toBe(true);
	await run.page.keyboard.press("Control+-");
	await expect(frame.locator("html")).toHaveAttribute("data-hpp-zoom", String(zoomBefore - 10));
	expect(await run.page.evaluate(() => (window as any).__fontSizeHotkeyTriggered)).toBe(false);
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const file = await app.vault.create("zoom-hotkey-conflict.md", "# Hotkey target");
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
	});
	await run.page.keyboard.press("Control+-");
	expect(await run.page.evaluate(() => (window as any).__fontSizeHotkeyTriggered)).toBe(true);
});

test("keeps a snapshot selection available to a highlight hotkey from the view header", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:highlight-selection-default`, [{ modifiers: ["Ctrl", "Alt"], key: "8" }]);
		const view = app.workspace.activeLeaf.view;
		view.addNativeSelectionHighlight = async (color: string) => {
			(window as any).copiedSelection = { color, quote: view.selectedQuote?.exact };
		};
		const doc = view.frame.contentDocument as Document;
		// Text inside a saved highlight opens that highlight's actions instead, so select unhighlighted text.
		const text = Array.from(doc.querySelectorAll("span")).find((span) => span.textContent === "documentation")?.firstChild;
		if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error("The snapshot text is unavailable.");
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		const selection = doc.defaultView?.getSelection();
		if (!selection) throw new Error("The snapshot selection is unavailable.");
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	}, PLUGIN_ID);
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.selectedQuote?.exact)).toBe("documentation");
	await run.page.bringToFront();
	await run.page.locator("[data-hpp-test-snapshot] .view-header-title-container").click();
	await run.page.keyboard.press("Control+Alt+8");
	await expect.poll(() => run.page.evaluate(() => (window as any).copiedSelection)).toEqual({
		color: "yellow",
		quote: "documentation",
	});
	await run.page.evaluate(() => {
		delete (window as any).app.workspace.activeLeaf.view.addNativeSelectionHighlight;
		delete (window as any).copiedSelection;
	});
});

test("copies selected snapshot text despite a conflicting Ctrl+C command", async () => {
	test.skip(process.platform !== "win32", "The clipboard round trip is verified on Windows.");
	// The system clipboard is shared with the user's session, so its text is restored afterwards.
	const savedClipboard = await run.page.evaluate(() => (window as any).require("electron").clipboard.readText() as string);
	try {
		await openSnapshot();
		await run.page.evaluate(() => {
			const app = (window as any).app;
			app.setting.close();
			app.plugins.plugins["html-plus-plus"].addCommand({
				id: "copy-probe", name: "Copy probe",
				checkCallback: (checking: boolean) => { if (!checking) Reflect.set(window, "copyProbeFired", true); return true; },
			});
			app.hotkeyManager.setHotkeys("html-plus-plus:copy-probe", [{ modifiers: ["Ctrl"], key: "C" }]);
			(window as any).require("electron").clipboard.writeText("HTML++ clipboard test sentinel");
		});
		await run.page.bringToFront();
		const frame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
		await hideFixtureNotes();
		await frame.getByText("documentation", { exact: true }).dblclick();
		const selection = await frame.locator("body").evaluate((body) => body.ownerDocument.getSelection()?.toString());
		if (!selection?.trim()) throw new Error("Mouse selection is empty.");
		await keepNativeCopyInTestClipboard();
		await run.page.keyboard.press("Control+C");
		await expect.poll(() => run.page.evaluate(() => (window as any).require("electron").clipboard.readText()))
			.toBe(selection);
		expect(await run.page.evaluate(() => Reflect.get(window, "copyProbeFired"))).toBeUndefined();
	} finally {
		await run.page.evaluate((text) => {
			const app = (window as any).app;
			app.hotkeyManager.setHotkeys("html-plus-plus:copy-probe", []);
			(window as any).require("electron").clipboard.writeText(text);
		}, savedClipboard);
	}
});

test("hides standalone JavaScript warnings without changing the saved snapshot", async () => {
	const source = '<html><body><p>Saved article content</p><noscript><style>#nojs-banner { position: fixed }</style><div id="nojs-banner">This site requires JavaScript to run correctly. Please <a href="https://example.com">turn on JavaScript</a> or unblock scripts</div></noscript></body></html>';
	await run.page.evaluate(async (html) => {
		const app = (window as any).app;
		const file = await app.vault.create("Warning-probe.html", html);
		await app.workspace.getLeaf(true).openFile(file);
	}, source);
	const frame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame");
	await expect(frame.getByText("Saved article content")).toBeVisible();
	// The warning stays in the document and is hidden, as the sandbox unit test specifies.
	await expect(frame.locator("#nojs-banner")).toHaveCount(1);
	await expect(frame.locator("#nojs-banner")).toBeHidden();
	const saved = await run.page.evaluate(async () => {
		const app = (window as any).app;
		return await app.vault.cachedRead(app.vault.getAbstractFileByPath("Warning-probe.html"));
	});
	expect(saved).toBe(source);
});

test("dispatches an assigned highlight hotkey while the snapshot iframe has focus", async () => {
	await openSnapshot();
	await run.page.evaluate((id) => {
		const app = (window as any).app;
		app.setting.close();
		app.hotkeyManager.setHotkeys(`${id}:highlight-selection-default`, [{ modifiers: ["Ctrl", "Alt"], key: "6" }]);
		const view = app.workspace.activeLeaf.view;
		view.addNativeSelectionHighlight = async (color: string) => {
			(window as any).highlightedSelection = { color, quote: view.selectedQuote?.exact };
		};
		const doc = view.frame.contentDocument as Document;
		// Text inside a saved highlight opens that highlight's actions instead, so select unhighlighted text.
		const text = Array.from(doc.querySelectorAll("span")).find((span) => span.textContent === "documentation")?.firstChild;
		if (!text || text.nodeType !== Node.TEXT_NODE) throw new Error("The snapshot text is unavailable.");
		const range = doc.createRange();
		range.setStart(text, 0);
		range.setEnd(text, text.textContent!.length);
		const selection = doc.defaultView?.getSelection();
		if (!selection) throw new Error("The snapshot selection is unavailable.");
		selection.removeAllRanges();
		selection.addRange(range);
		doc.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	}, PLUGIN_ID);
	await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.selectedQuote?.exact))
		.toBe("documentation");
	await run.page.locator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").evaluate((frame) => {
		(frame as HTMLIFrameElement).focus();
	});
	await run.page.keyboard.press("Control+Alt+6");
	await expect.poll(() => run.page.evaluate(() => (window as any).highlightedSelection)).toEqual({
		color: "yellow",
		quote: "documentation",
	});
	await run.page.evaluate(() => {
		delete (window as any).app.workspace.activeLeaf.view.addNativeSelectionHighlight;
		delete (window as any).highlightedSelection;
	});
});

test("filters and jumps to annotations, then opens a backlink on double-click", async () => {
	await openSnapshot();
	await run.page.waitForFunction(() =>
		(window as any).app.metadataCache.resolvedLinks?.["References.md"]?.["Snapshot.html"] === 1);
	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		if (view.contentEl.querySelector(".hpp-annotation-sidebar")?.classList.contains("hpp-annotation-sidebar-hidden")) {
			view.toggleAnnotationSidebar();
		}
	});

	const sidebar = run.page.locator("[data-hpp-test-snapshot] .hpp-annotation-sidebar");
	const annotation = sidebar.getByRole("button", { name: /This domain.*Highlight 1/ });
	await expect(annotation).toBeVisible();
	await sidebar.getByRole("searchbox").fill("References.md");
	const backlink = sidebar.locator(".hpp-annotation-row");
	await expect(backlink).toHaveCount(1);
	await expect(backlink).toContainText("References.md");
	await sidebar.getByRole("searchbox").clear();
	await annotation.click();

	const snapshotFrame = run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame");
	await expect(snapshotFrame.locator("[data-hpp-highlight-flash] rect")).toHaveCount(1);

	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		view.toggleAnnotationSidebar();
	});
	const handled = await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		const doc = view.file?.path === "Snapshot.html" ? view.frame?.contentDocument as Document | null : null;
		const target = doc?.querySelector<HTMLElement>('[data-singlefile-highlight-id="1"]');
		const win = doc?.defaultView;
		if (!doc || !target || !win) throw new Error("The highlighted backlink target is unavailable.");
		const range = doc.createRange();
		range.selectNodeContents(target);
		const rect = range.getBoundingClientRect();
		return !target.dispatchEvent(new win.MouseEvent("dblclick", {
			bubbles: true,
			cancelable: true,
			clientX: rect.left + rect.width / 2,
			clientY: rect.top + rect.height / 2,
		}));
	});
	expect(handled).toBe(true);
	const sourceChoice = run.page.getByText("References.md (line 3)", { exact: true });
	await expect(sourceChoice).toBeVisible();
	await sourceChoice.click();
	await run.page.waitForFunction(() => (window as any).app.workspace.activeLeaf.view?.file?.path === "References.md");
	const selected = await run.page.evaluate(() => {
		return (window as any).app.workspace.activeLeaf.view.editor.getSelection();
	});
	expect(selected).toBe("[[Snapshot.html#hl=1|This domain]]");
});

test("drags an annotation link into another Markdown editor", async () => {
	await openSnapshot();
	await run.page.evaluate(() => {
		const view = (window as any).app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html") throw new Error("The HTML++ snapshot view is not active.");
		if (view.contentEl.querySelector(".hpp-annotation-sidebar")?.classList.contains("hpp-annotation-sidebar-hidden")) {
			view.toggleAnnotationSidebar();
		}
	});
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("split");
		await leaf.setViewState({
			type: "markdown",
			state: { file: "Insert.md", mode: "source" },
			active: true,
		});
	});

	const source = run.page.locator("[data-hpp-test-snapshot] .hpp-sidebar-open .hpp-annotation-sidebar .hpp-annotation-row", { hasText: "Highlight 1" }).locator(".hpp-annotation-jump").first();
	const target = run.page.locator(".cm-content");
	await expect(source).toBeVisible();
	await expect(source).toHaveAttribute("draggable", "true");
	await expect(target).toBeVisible();
	// The default preset copies only the destination; this checks the quote-and-link drag payload.
	const preset = await run.page.evaluate((id) => {
		const settings = (window as any).app.plugins.plugins[id].settings;
		const previous = settings.linkTemplatePreset;
		settings.linkTemplatePreset = "quote";
		return previous;
	}, PLUGIN_ID);
	try {
		await source.dragTo(target);

		const value = await run.page.evaluate(() => {
			const leaf = (window as any).app.workspace.getLeavesOfType("markdown")
				.find((candidate: any) => candidate.view.file?.path === "Insert.md");
			if (!leaf) throw new Error("The Insert.md editor is not open.");
			return leaf.view.editor.getValue();
		});
		expect(value).toContain('> "This domain"');
		expect(value).toContain("[[Snapshot.html#hl=1]]");
	} finally {
		await run.page.evaluate(([id, value]) => {
			(window as any).app.plugins.plugins[id!].settings.linkTemplatePreset = value;
		}, [PLUGIN_ID, preset]);
	}
});

test("keeps the core command unchanged after HTML++ is disabled", async () => {
	await run.page.evaluate(async (id) => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).setViewState({
			type: "markdown", state: { file: "Suggestions.md", mode: "source" }, active: true,
		});
		const command = app.commands.commands["editor:open-search"];
		const original = command.checkCallback;
		await app.plugins.disablePluginAndSave(id);
		if (command.checkCallback !== original) throw new Error("The core search command changed when HTML++ was disabled.");
		if (!command.checkCallback(false)) throw new Error("Core search is unavailable in Markdown after disabling HTML++.");
		await app.plugins.enablePluginAndSave(id);
	}, PLUGIN_ID);
});

test("logs no errors", () => {
	expect(run.errors).toEqual([]);
});

async function hideFixtureNotes(): Promise<void> {
	// The fixture's saved note covers some words at the default window size.
	await run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator("body").evaluate((body) => {
		for (const note of Array.from(body.querySelectorAll<HTMLElement>("single-file-note"))) note.style.setProperty("display", "none", "important");
	});
}

/** Native copy writes the system clipboard, which the test clipboard replaces, so redirect it. */
async function keepNativeCopyInTestClipboard(): Promise<void> {
	await run.page.evaluate(() => {
		const doc = (window as any).app.workspace.activeLeaf.view.frame.contentDocument as Document;
		doc.addEventListener("copy", (event) => {
			event.preventDefault();
			(window as any).require("electron").clipboard.writeText(doc.getSelection()!.toString());
		}, { once: true });
	});
}

async function openSnapshot(): Promise<void> {
	await run.page.evaluate(async () => {
		const app = (window as any).app;
		await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Snapshot.html"));
		document.querySelectorAll("[data-hpp-test-snapshot]").forEach((element) => element.removeAttribute("data-hpp-test-snapshot"));
		const view = app.workspace.activeLeaf.view;
		if (view.file?.path !== "Snapshot.html" || view.getViewType() !== "html-plus-plus") {
			throw new Error("The HTML++ snapshot view did not become active.");
		}
		const leaf = view.contentEl.closest(".workspace-leaf");
		if (!leaf) throw new Error("The active workspace leaf is unavailable.");
		leaf.setAttribute("data-hpp-test-snapshot", "");
		// Reopening the same file re-renders it into a hidden frame that replaces the visible one when ready.
		await Reflect.apply(Reflect.get(view, "waitForFrameReady"), view, []);
	});
	await expect(run.page.locator("[data-hpp-test-snapshot] .hpp-view")).toBeVisible();
	await expect(run.page.frameLocator("[data-hpp-test-snapshot] .hpp-view iframe.hpp-frame").locator('[data-singlefile-highlight-id="1"]')).toBeVisible();
}
