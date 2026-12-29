import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import path from "node:path";

const bundle = buildSync({
	stdin: {
		contents: `
			import { HtmlPlusPlusView } from "./src/view/html-view";
			import { MockApp } from "commons/testing/obsidian-mock";
			import { patchNewNote, patchNoteText } from "./src/view/annotation-patches";
			globalThis.noteThemeTest = {
				makeSource(source) { return patchNoteText(patchNewNote(source, document), "1", "An Obsidian note"); },
				mount(frame) {
					const view = new HtmlPlusPlusView({ app: new MockApp() }, { settings: { linkTemplate: "{{link}}" } });
					view.contentEl = document.querySelector(".hpp-view");
					view.containerEl = view.contentEl;
					view.frame = frame;
					view.file = {};
					view.searchableContentRequested = true;
					view.installFrameStyles = () => {};
					view.bindFrameEvents = () => {};
					view.refreshBacklinks = () => {};
					view.navigateToPendingSubpath = () => {};
					view.onFrameLoad();
					this.view = view;
				}

			};
		`,
		resolveDir: process.cwd(),
	},
	alias: { obsidian: path.resolve("tests/playwright/obsidian-editor-mock.ts") },
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

for (const theme of ["light", "dark"] as const) {
	for (const width of [280, 760]) {
		test(`native notes use the Obsidian ${theme} theme at ${width}px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 480 });
			const background = theme === "light" ? "#eee" : "#292929";
			const text = theme === "light" ? "#222" : "#eee";
			await page.setContent(`<style>
				body { margin: 0; --background-secondary: ${background}; --text-normal: ${text};
					--background-modifier-border: #888; --radius-m: 6px; --font-interface: sans-serif; }
				iframe { border: 0; width: 100%; height: 460px; }
			</style><body class="theme-${theme}"><div class="hpp-view"><iframe sandbox="allow-same-origin"></iframe></div></body>`);
			await page.addScriptTag({ content: bundle });
			const source = await page.evaluate(() => {
				const api = Reflect.get(window, "noteThemeTest");
				return Reflect.apply(Reflect.get(api, "makeSource"), api, ["<html><head></head><body><p>Snapshot</p></body></html>"]) as string;
			});
			await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
			const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
			await expect(frame.locator("single-file-note textarea")).toBeVisible();
			await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
				const api = Reflect.get(window, "noteThemeTest");
				Reflect.apply(Reflect.get(api, "mount"), api, [element]);
			});
			const note = frame.locator("single-file-note .note");
			await expect(note).toHaveCSS("background-color", theme === "light" ? "rgb(238, 238, 238)" : "rgb(41, 41, 41)");
			await expect(note).toHaveCSS("color", theme === "light" ? "rgb(34, 34, 34)" : "rgb(238, 238, 238)");
			await expect(frame.getByRole("button", { name: "Move or collapse note" })).toHaveCSS("color", theme === "light" ? "rgb(34, 34, 34)" : "rgb(238, 238, 238)");
			await expect(frame.getByRole("button", { name: "Move or collapse note" })).toHaveCSS(
				"background-color", theme === "light" ? "rgb(238, 238, 238)" : "rgb(41, 41, 41)",
			);
			const box = await note.boundingBox();
			expect(box).not.toBeNull();
			expect(box!.x + box!.width).toBeLessThanOrEqual(width);
			await expect(page).toHaveScreenshot(`note-${theme}-${width}.png`);
			await page.evaluate(() => {
				document.body.className = "theme-dark";
				document.body.style.setProperty("--background-secondary", "#292929");
				document.body.style.setProperty("--text-normal", "#eee");
				const view = Reflect.get(Reflect.get(window, "noteThemeTest"), "view");
				Reflect.apply(Reflect.get(view, "updateNoteStyles"), view, []);
			});
			await expect(note).toHaveCSS("background-color", "rgb(41, 41, 41)");
			await expect(frame.locator("single-file-note style[data-hpp-note-style]")).toHaveCount(1);
		});
	}
}

test("stock SingleFile note backgrounds follow the Obsidian theme", async ({ page }) => {
	await page.setContent(`<style>
		body { --background-secondary: #292929; --text-normal: #eee; }
		iframe { width: 400px; height: 300px; }
	</style><body class="theme-dark"><div class="hpp-view"><iframe sandbox="allow-same-origin"></iframe></div></body>`);
	await page.addScriptTag({ content: bundle });
	const source = await page.evaluate(() => {
		const api = Reflect.get(window, "noteThemeTest");
		return Reflect.apply(Reflect.get(api, "makeSource"), api, [
			"<html><body><p>Stock note</p></body></html>",
		]) as string;
	});
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
		const api = Reflect.get(window, "noteThemeTest");
		Reflect.apply(Reflect.get(api, "mount"), api, [element]);
	});
	await expect(frame.locator("single-file-note blockquote")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await expect(frame.locator("single-file-note textarea")).toHaveCSS("color", "rgb(238, 238, 238)");
});

test("note text uses Obsidian's Markdown text size, not the snapshot's font size", async ({ page }) => {
	await page.setContent(`<style>
		body { --font-text-size: 13px; }
		iframe { width: 400px; height: 300px; }
	</style><body><div class="hpp-view"><iframe sandbox="allow-same-origin"></iframe></div></body>`);
	await page.addScriptTag({ content: bundle });
	const source = await page.evaluate(() => {
		const api = Reflect.get(window, "noteThemeTest");
		return Reflect.apply(Reflect.get(api, "makeSource"), api, [
			"<html><head><style>body { font-size: 22px; }</style></head><body><p>Large page text</p></body></html>",
		]) as string;
	});
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	const frame = page.frameLocator("iframe:not(.hpp-frame-pending)");
	await expect(frame.locator("single-file-note textarea")).toBeVisible();
	await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
		const api = Reflect.get(window, "noteThemeTest");
		Reflect.apply(Reflect.get(api, "mount"), api, [element]);
	});
	await expect(frame.locator("single-file-note textarea")).toHaveCSS("font-size", "13px");
});

const legacyNote = `<single-file-note data-note-id="9"><template shadowrootmode="open"><style>:host{position:absolute;top:0;left:0;z-index:2147483646}</style><div class="note note-yellow note-anchored" style="position: absolute; left: 20px; top: 20px;"><header><img class="note-anchor"><img class="note-remove"></header><blockquote><textarea>Legacy</textarea></blockquote><div class="note-resize"></div></div></template></single-file-note>`;
test("the resize affordance stays inside the note", async ({ page }, testInfo) => {
	await page.setContent('<style>body { --text-normal: #222; --background-secondary: #eee; } iframe { width: 400px; height: 300px; }</style><div class="hpp-view"><iframe sandbox="allow-same-origin"></iframe></div>');
	await page.addScriptTag({ content: bundle });
	const source = await page.evaluate(() => {
		const api = Reflect.get(window, "noteThemeTest");
		return Reflect.apply(Reflect.get(api, "makeSource"), api, ["<html><body><p>Snapshot</p></body></html>"]) as string;
	});
	const iframe = page.locator("iframe");
	await iframe.evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
	await expect(page.frameLocator("iframe").locator("single-file-note textarea")).toBeVisible();
	await iframe.evaluate((element) => {
		const api = Reflect.get(window, "noteThemeTest");
		Reflect.apply(Reflect.get(api, "mount"), api, [element]);
	});
	const bounds = await page.frameLocator("iframe").locator("single-file-note .note").evaluate((panel) => {
		const note = panel.getBoundingClientRect();
		const handle = panel.querySelector(".note-resize")!.getBoundingClientRect();
		return { noteRight: note.right, noteBottom: note.bottom, right: handle.right, bottom: handle.bottom };
	});
	expect(bounds.right, "Resize handle must stay inside note").toBeLessThanOrEqual(bounds.noteRight);
	expect(bounds.bottom, "Resize handle must stay inside note").toBeLessThanOrEqual(bounds.noteBottom);
	await page.screenshot({ path: testInfo.outputPath("resize-affordance.png") });
	const result = await page.frameLocator("iframe").locator("single-file-note .note-resize").evaluate((handle) => {
		const doc = handle.ownerDocument;
		const win = doc.defaultView!;
		const panel = handle.parentElement!;
		const before = panel.getBoundingClientRect();
		const grip = handle.getBoundingClientRect();
		const event = (type: string, x: number, y: number) =>
			new win.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
		handle.dispatchEvent(event("mousedown", grip.left + 5, grip.top + 5));
		doc.documentElement.dispatchEvent(event("mousemove", before.right + 40, before.bottom + 30));
		doc.dispatchEvent(event("mouseup", before.right + 40, before.bottom + 30));
		const after = panel.getBoundingClientRect();
		return { before: { width: before.width, height: before.height }, after: { width: after.width, height: after.height } };
	});
	expect(result.after.width).toBeGreaterThan(result.before.width);
	expect(result.after.height).toBeGreaterThan(result.before.height);
});

for (const kind of ["new", "legacy"] as const) {
	test(`${kind} notes stay clickable above a fixed page sidebar`, async ({ page }) => {
		await page.setContent(`<body><div class="hpp-view"><iframe sandbox="allow-same-origin" style="width: 500px; height: 400px;"></iframe></div></body>`);
		await page.addScriptTag({ content: bundle });
		const snapshot = `<html><head><style>single-file-note { all: initial !important; }
			aside { position: fixed; z-index: 1; left: 0; top: 0; width: 300px; height: 300px; background: #111; }
			aside a { display: block; height: 300px; }</style></head><body><aside><a href="https://example.com/">logo</a></aside>${kind === "legacy" ? legacyNote : ""}</body></html>`;
		const source = kind === "new"
			? await page.evaluate((html) => {
				const api = Reflect.get(window, "noteThemeTest");
				return Reflect.apply(Reflect.get(api, "makeSource"), api, [html]) as string;
			}, snapshot)
			: snapshot;
		await page.locator("iframe:not(.hpp-frame-pending)").evaluate((frame, html) => { (frame as HTMLIFrameElement).srcdoc = html; }, source);
		await expect(page.frameLocator("iframe:not(.hpp-frame-pending)").locator("single-file-note textarea")).toBeVisible();
		await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
			const api = Reflect.get(window, "noteThemeTest");
			Reflect.apply(Reflect.get(api, "mount"), api, [element]);
		});
		const hit = await page.locator("iframe:not(.hpp-frame-pending)").evaluate((element) => {
			const doc = (element as HTMLIFrameElement).contentDocument!;
			const rect = doc.querySelector("single-file-note")!.shadowRoot!.querySelector(".note")!.getBoundingClientRect();
			return doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.tagName;
		});
		expect(hit).toBe("SINGLE-FILE-NOTE");
	});
}
