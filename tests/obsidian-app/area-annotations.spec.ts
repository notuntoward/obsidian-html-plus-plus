// Real-Obsidian regression for area capture, unobstructed hit routing, crop embeds and actions.
import { expect, test, type Page } from "@playwright/test";
import type { App } from "obsidian";
import { launchObsidian, type ObsidianRun } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";

const FILE_PATH = "Area fixture.html";
const SOURCE = `<!doctype html><html><head><title>Area fixture</title><style>
body { margin: 0; font: 16px/24px Arial, sans-serif; }
#area-anchor { position: relative; box-sizing: border-box; margin: 40px; width: 520px; height: 260px; background: #fff; color: #111; }
#area-paint { position: absolute; left: 100px; top: 90px; width: 140px; height: 90px; background: #ff0000; }
#inside-link { position: absolute; left: 8px; top: 8px; display: block; width: 80px; height: 26px; background: #0000ff; color: #fff; }
#area-destination { margin-top: 900px; }
</style></head><body><p id="area-anchor">Anchor text<span id="area-paint"><a id="inside-link" href="#area-destination">Open destination</a></span></p>
<p id="area-destination">Area destination</p></body></html>`;

let run: ObsidianRun;
test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
	// Toolbar dragging is a mouse path; touch exposes Note through More.
	run = await launchObsidian({ finePointer: true });
	await expect.poll(() => run.page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(false);
});
test.afterAll(async () => { await run?.close(); });

async function readSource(path: string): Promise<string> {
	return run.page.evaluate(async (filePath) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		const file = app.vault.getFileByPath(filePath);
		if (!file) throw new Error(`Missing synthetic snapshot: ${filePath}`);
		return app.vault.read(file);
	}, path);
}

async function screenshotPixel(page: Page, x: number, y: number): Promise<number[]> {
	const image = (await page.screenshot({ scale: "css" })).toString("base64");
	return page.evaluate(async ({ image, x, y }) => {
		const bitmap = new Image();
		bitmap.src = `data:image/png;base64,${image}`;
		await bitmap.decode();
		const canvas = document.createElement("canvas");
		canvas.width = bitmap.naturalWidth;
		canvas.height = bitmap.naturalHeight;
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Could not sample the rendered screenshot.");
		context.drawImage(bitmap, 0, 0);
		return Array.from(context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data);
	}, { image, x, y });
}

test("leaves area capture when selecting another tool or pressing Escape", async () => {
	const path = "Area tool switching.html";
	await run.page.evaluate(async ({ path, source }) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		const file = await app.vault.create(path, source);
		await app.workspace.getLeaf(true).openFile(file);
	}, { path, source: SOURCE });

	const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
	const area = view.locator('.hpp-top-toolbar [data-action="area"]');
	const pointer = view.locator('.hpp-top-toolbar [data-action="pointer"]');
	const paint = frame.locator("#area-paint");
	await expect(paint).toBeVisible();
	for (const tool of ["pointer", "highlighter", "note", "remove", "keep"] as const) {
		await pointer.click();
		await area.click();
		await expect(area).toHaveAttribute("aria-pressed", "true");
		await expect(pointer).toHaveAttribute("aria-pressed", "false");
		if (tool === "pointer") await pointer.click();
		else if (tool === "highlighter") await view.locator('.hpp-top-toolbar [data-highlight-color="pink"]').click();
		else if (tool === "note") await activateAnnotationTool(run.page, "note", "Add note");
		else {
			const clean = view.locator('.hpp-top-toolbar [data-action="clean"]');
			if (await clean.isVisible()) await clean.click();
			else await view.locator(".hpp-toolbar-overflow").click();
			await run.page.locator(".menu:visible").getByText(tool === "remove" ? "Remove elements" : "Keep only…", { exact: true }).click();
		}
		await expect(area).toHaveAttribute("aria-pressed", "false");
		const box = await frame.locator("#area-anchor").boundingBox();
		if (!box) throw new Error("The synthetic area target is not visible.");
		await run.page.mouse.move(box.x + 320, box.y + 210);
		await run.page.mouse.down();
		await expect(frame.locator("[data-hpp-area-selection]")).toHaveCount(0);
		await run.page.keyboard.press("Escape");
		await run.page.mouse.up();
		expect(await readSource(path)).not.toContain("data-hpp-area-id=");
	}

	await pointer.click();
	await area.click();
	await frame.locator("#inside-link").focus();
	await run.page.keyboard.press("h");
	await expect(area).toHaveAttribute("aria-pressed", "false");
	await expect(view.locator('.hpp-top-toolbar [data-highlight-color="pink"]')).toHaveAttribute("aria-pressed", "true");

	await pointer.click();
	await area.click();
	const note = view.locator('.hpp-top-toolbar [data-action="note"]');
	await expect(note).toBeVisible();
	const noteBox = await note.boundingBox();
	const paintBox = await paint.boundingBox();
	if (!noteBox || !paintBox) throw new Error("The toolbar drag source or synthetic target is not visible.");
	await run.page.mouse.move(noteBox.x + noteBox.width / 2, noteBox.y + noteBox.height / 2);
	await run.page.mouse.down();
	await run.page.mouse.move(paintBox.x + 20, paintBox.y + 40, { steps: 4 });
	await expect(area).toHaveAttribute("aria-pressed", "false");
	await expect(frame.locator("[data-hpp-area-selection]")).toHaveCount(0);
	await run.page.mouse.move(2, 2);
	await run.page.mouse.up();
	expect(await readSource(path)).not.toContain("data-hpp-area-id=");

	await pointer.click();
	await area.click();
	await expect(area).toHaveAttribute("aria-pressed", "true");
	await run.page.keyboard.press("Escape");
	await expect(area).toHaveAttribute("aria-pressed", "false");
	await expect(pointer).toHaveAttribute("aria-pressed", "true");
	await area.click();
	await frame.locator("#inside-link").focus();
	await run.page.keyboard.press("Escape");
	await expect(area).toHaveAttribute("aria-pressed", "false");
	await expect(pointer).toHaveAttribute("aria-pressed", "true");
});

test("captures, embeds, navigates, recolors and deletes a rectangular HTML area", async () => {
	await run.page.evaluate(async ({ path, source }) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		const file = await app.vault.create(path, source);
		await app.workspace.getLeaf(true).openFile(file);
	}, { path: FILE_PATH, source: SOURCE });

	const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
	await expect(view).toBeVisible();
	await expect(frame.locator("#area-paint")).toBeVisible();
	await view.locator('.hpp-top-toolbar [data-action="area"]').click();

	const paint = frame.locator("#area-paint");
	const paintBox = await paint.boundingBox();
	if (!paintBox) throw new Error("The synthetic paint target is not visible.");
	await run.page.mouse.move(paintBox.x + 2, paintBox.y + 2);
	await run.page.mouse.down();
	await run.page.mouse.move(paintBox.x + paintBox.width - 2, paintBox.y + paintBox.height - 2, { steps: 6 });
	await run.page.mouse.up();

	const marker = frame.locator("template.hpp-area-marker[data-hpp-area-id='1']");
	await expect(marker).toHaveCount(1);
	await expect.poll(() => readSource(FILE_PATH)).toContain('data-hpp-area-id="1"');
	const saved = await readSource(FILE_PATH);
	expect(saved).toContain('data-hpp-area-anchor-id="hpp-area-anchor-1"');
	expect(saved).toContain('data-hpp-area-rect="');
	expect(saved).not.toContain('data-singlefile-highlight-id="1"');

	const overlay = frame.locator('[data-hpp-area-overlay="1"]');
	await expect(overlay).toBeVisible();
	const overlayBox = await overlay.boundingBox();
	if (!overlayBox) throw new Error("The saved area overlay has no painted bounds.");
	const painted = await screenshotPixel(run.page, overlayBox.x + overlayBox.width * 0.8, overlayBox.y + overlayBox.height * 0.75);
	expect(painted).toEqual([255, 0, 0, 255]);

	const captureCopy = () => run.page.evaluate(() => (window as any).require("electron").clipboard.readText() as string);
	await expect.poll(captureCopy).toMatch(/^!\[\[Area fixture\.html#area=1&v=1&anchor=hpp-area-anchor-1&rect=[^&]+&width=[^&]+&color=yellow\]\]$/);
	const actions = view.locator(".hpp-saved-highlight-actions");
	await expect(actions).toBeVisible();
	const link = frame.locator("#inside-link");
	const destination = frame.locator("#area-destination");
	await expect(destination).not.toBeInViewport();
	const fragmentBefore = await link.evaluate((element) => element.ownerDocument.defaultView!.location.hash);
	await link.click();
	await expect(destination).toBeInViewport();
	await expect.poll(() => link.evaluate((element) => element.ownerDocument.defaultView!.location.hash)).toBe(fragmentBefore);
	await expect(actions).toBeHidden();
	await frame.locator('[data-hpp-area-edge="top"]').scrollIntoViewIfNeeded();
	await frame.locator('[data-hpp-area-edge="top"]').click({ position: { x: 10, y: 2 } });
	await expect(actions).toBeVisible();
	await expect(actions.getByRole("button", { name: "Add note to anchor" })).toBeVisible();
	const actionBox = await actions.boundingBox();
	if (!actionBox) throw new Error("The area actions toolbar has no painted bounds.");
	expect(Math.abs(actionBox.x + actionBox.width / 2 - (overlayBox.x + overlayBox.width / 2))).toBeLessThan(240);
	await actions.getByRole("button", { name: "Copy area link" }).click();
	const embeddedLink = await run.page.evaluate(() => (window as any).require("electron").clipboard.readText() as string);
	expect(embeddedLink).toMatch(/^!\[\[Area fixture\.html#area=1&v=1&anchor=hpp-area-anchor-1&rect=[^&]+&width=[^&]+&color=yellow\]\]$/);
	await expect(actions, "copying an HTML area link dismisses its toolbar").toBeHidden({ timeout: 2000 });
	await frame.locator('[data-hpp-area-edge="top"]').click({ position: { x: 10, y: 2 } });
	await actions.getByRole("button", { name: "Copy link as" }).click();
	const copyMenu = run.page.locator(".menu:visible");
	await expect(copyMenu).toBeVisible();
	await expect(actions, "opening the format chooser keeps its parent toolbar visible").toBeVisible();
	await copyMenu.getByText("Link only", { exact: true }).click();
	await expect(actions, "copying a chosen format dismisses its toolbar").toBeHidden();
	const explicitLink = await run.page.evaluate(() => (window as any).require("electron").clipboard.readText() as string);
	expect(explicitLink).toMatch(/^\[\[Area fixture\.html#area=1&v=1&anchor=hpp-area-anchor-1&rect=[^&]+&width=[^&]+&color=yellow\]\]$/);

	await run.page.evaluate(async ({ path, link }) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		const note = await app.vault.create(path, `# Area embed\n\n${link}\n`);
		await app.workspace.getLeaf(true).setViewState({ type: "markdown", state: { file: note.path, mode: "preview" }, active: true });
	}, { path: "Area Embed.md", link: embeddedLink });
	const crop = run.page.locator(".workspace-leaf.mod-active .markdown-preview-view .hpp-area-embed-crop");
	await expect(crop).toBeVisible();
	await expect(crop.locator(".hpp-annotation-embed-error")).toHaveCount(0);
	const cropBox = await crop.boundingBox();
	if (!cropBox) throw new Error("The area crop embed has no painted bounds.");
	expect(cropBox.width).toBeGreaterThan(300);
	expect(cropBox.width / cropBox.height).toBeCloseTo(136 / 86, 1);
	await expect(crop.locator("button")).toHaveCount(0);
	const cropPixel = await screenshotPixel(run.page, cropBox.x + cropBox.width * 0.8, cropBox.y + cropBox.height * 0.75);
	expect(cropPixel).toEqual([255, 0, 0, 255]);

	const target = embeddedLink.slice(3, -2);
	await run.page.evaluate(async ({ path, target }) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		await app.vault.create(path, "Area navigation target.");
		await app.workspace.openLinkText(target, path, false);
	}, { path: "Area Navigation.md", target });
	const navigationView = run.page.locator(".workspace-leaf.mod-active .hpp-view");
	const navigationFrame = navigationView.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
	await expect(navigationFrame.locator('[data-hpp-area-overlay="1"]')).toBeVisible();
	await expect(navigationFrame.locator("#area-anchor")).toBeInViewport();

	await navigationFrame.locator('[data-hpp-area-edge="top"]').click({ position: { x: 10, y: 2 } });
	const navigationActions = navigationView.locator(".hpp-saved-highlight-actions");
	await expect(navigationActions).toBeVisible();
	await navigationActions.getByRole("button", { name: "Change to Blue (3)" }).click();
	await expect(navigationActions).toBeHidden();
	await expect.poll(() => readSource(FILE_PATH)).toContain('data-hpp-area-color="blue"');
	const recolored = await readSource(FILE_PATH);
	expect(recolored).toContain('class="hpp-area-marker hpp-area-color-blue"');
	expect(recolored).toContain('Anchor text');

	await run.page.evaluate(async () => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		await app.workspace.getLeaf(true).setViewState({ type: "markdown", state: { file: "Area Embed.md", mode: "preview" }, active: true });
	});
	const recoloredCrop = run.page.locator(".workspace-leaf.mod-active .markdown-preview-view .hpp-area-embed-crop");
	await expect(recoloredCrop).toBeVisible();
	await expect(recoloredCrop.locator(".hpp-annotation-embed-error")).toHaveCount(0);
	const recoloredCropBox = await recoloredCrop.boundingBox();
	if (!recoloredCropBox) throw new Error("The recolored area crop has no painted bounds.");
	expect(await screenshotPixel(run.page, recoloredCropBox.x + recoloredCropBox.width * 0.8,
		recoloredCropBox.y + recoloredCropBox.height * 0.75)).toEqual([255, 0, 0, 255]);
	await run.page.evaluate(async ({ path, target }) => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		await app.workspace.openLinkText(target, path, false);
	}, { path: "Area Navigation.md", target });
	const recoloredNavigationFrame = run.page.frameLocator(".workspace-leaf.mod-active .hpp-view iframe.hpp-frame:not(.hpp-frame-pending)");
	await expect(recoloredNavigationFrame.locator('[data-hpp-area-overlay="1"]')).toBeVisible();

	await recoloredNavigationFrame.locator('[data-hpp-area-edge="top"]').click({ position: { x: 10, y: 2 } });
	await navigationView.getByRole("button", { name: "Delete area" }).click();
	await expect.poll(() => readSource(FILE_PATH)).not.toContain('data-hpp-area-id="1"');
	const deleted = await readSource(FILE_PATH);
	expect(deleted).toContain('Anchor text');
	expect(deleted).not.toContain('data-hpp-area-anchor-id="hpp-area-anchor-1"');
	await run.page.evaluate(async () => {
		const app = (globalThis as typeof globalThis & { app: App }).app;
		await app.workspace.getLeaf(true).setViewState({ type: "markdown", state: { file: "Area Embed.md", mode: "preview" }, active: true });
	});
	const unavailable = run.page.locator(".workspace-leaf.mod-active .markdown-preview-view .hpp-annotation-embed-error");
	await expect(unavailable).toContainText("Area unavailable: saved marker or crop metadata does not match this snapshot.");
	await expect(run.page.locator(".workspace-leaf.mod-active .markdown-preview-view .hpp-area-embed-crop iframe")).toHaveCount(0);
});
