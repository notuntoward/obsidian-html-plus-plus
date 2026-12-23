import { expect, test, type Page } from "@playwright/test";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { launchObsidian } from "./harness";

const HTML = '<!doctype html><html><head><style>body{margin:0;min-height:100vh;background:white}#panel{position:absolute;left:100px;top:150px;width:160px;height:80px;background:rgb(255,0,0)}</style></head><body><section id="panel" class="hpp-area-anchor" data-hpp-area-anchor-id="anchor"><mark class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1" style="display:block;width:100%;height:100%;background:yellow"></mark></section><template class="hpp-area-marker hpp-area-color-yellow" data-hpp-area-id="1" data-hpp-area-anchor="anchor" data-hpp-area-rect="0,0,160,80" data-hpp-area-width="920" data-hpp-area-color="yellow"></template></body></html>';
const HTML_LINK = "![[area.html#area=1&v=1&anchor=anchor&rect=0%2C0%2C160%2C80&width=920&color=yellow]]";

async function seed(page: Page) {
	const bytes = buildSyntheticPdf([[], [], []], {
		1: [
			{ rect: [100, 150, 260, 230], appearance: true },
			{ rect: [100, 150, 260, 230], quad: [100, 230, 260, 230, 100, 150, 260, 150] },
		],
	}, [1, 0, 0]);
	await page.evaluate(async ({ bytes, html, link }) => {
		const app = (window as any).app;
		await app.vault.createBinary("area.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("area.html", html);
		await app.vault.create("PDF crop.md", "![[area.pdf#page=1&rect=100,150,260,230&annotation=6R&color=yellow]]\n\nCursor here\n");
		await app.vault.create("HTML crop.md", link + "\n\nCursor here\n");
	}, { bytes: Array.from(bytes), html: HTML, link: HTML_LINK });
}

async function open(page: Page, path: string, mode = "preview") {
	await page.evaluate(async ({ path, mode }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(app.vault.getFileByPath(path), { state: { mode, source: false } });
		if (path.endsWith(".md")) await leaf.setViewState({ type: "markdown", state: { file: path, mode, source: false } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		if (mode === "source") leaf.view.editor.setCursor({ line: 2, ch: 5 });
	}, { path, mode });
}

test("double-clicking PDF and HTML area crops opens their source", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("PDF page two.md", "![[area.pdf#page=2&rect=100,150,260,230]]\n\nCursor here\n");
		});
		for (const mode of ["source", "preview"]) {
			for (const [note, selector, target] of [
				["PDF page two.md", ".commons-pdf-rect-canvas", "area.pdf"],
				["HTML crop.md", ".hpp-area-embed-crop", "area.html"],
			]) {
				await open(run.page, note, mode);
				const root = run.page.locator(`.workspace-leaf.mod-active .markdown-${mode === "source" ? "source" : "preview"}-view`);
				const crop = root.locator(selector).first();
				await expect(crop).toBeVisible({ timeout: 15000 });
				await crop.dblclick({ position: { x: 30, y: 30 } });
				await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path), {
					message: `${mode} ${note} should open its source`,
				}).toBe(target);
				await expect(run.page.locator(target.endsWith(".pdf")
					? ".workspace-leaf.mod-active .pdf-viewer-container .page"
					: ".workspace-leaf.mod-active .hpp-top-toolbar").first()).toBeVisible({ timeout: 15000 });
				if (target.endsWith(".pdf")) {
					await expect.poll(() => run.page.evaluate(() => {
						const container = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .pdf-viewer-container");
						const page = container?.querySelector<HTMLElement>('.page[data-page-number="2"]');
						if (!container || !page) return false;
						const viewport = container.getBoundingClientRect();
						const bounds = page.getBoundingClientRect();
						return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
					}), { timeout: 15000, message: "PDF crop should open on its linked page" }).toBe(true);
				}
			}
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
test("PDF++ area crops open their source on double-click", async () => {
	const run = await launchObsidian({ pdfPlus: {
		release: { repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json", version: "0.40.31" },
		hoverPDFLinkToOpen: false,
	} });
	try {
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("PDF plus page two.md", "![[area.pdf#page=2&rect=100,150,260,230]]\n\nCursor here\n");
		});
		await open(run.page, "PDF plus page two.md", "source");
		const crop = run.page.locator(".workspace-leaf.mod-active .markdown-source-view .pdf-cropped-embed img").first();
		await expect(crop).toBeVisible({ timeout: 15000 });
		await crop.dblclick({ position: { x: 30, y: 30 } });
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf?.view.file?.path), {
			message: "PDF++ crop should open its source",
		}).toBe("area.pdf");
		await expect.poll(() => run.page.evaluate(() => {
			const container = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .pdf-viewer-container");
			const page = container?.querySelector<HTMLElement>('.page[data-page-number="2"]');
			if (!container || !page) return false;
			const viewport = container.getBoundingClientRect();
			const bounds = page.getBoundingClientRect();
			return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
		}), { timeout: 15000, message: "PDF++ crop should open on its linked page" }).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("Area occupies the same labeled toolbar cell immediately after Note in both formats", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		for (const [file, selector] of [["area.pdf", ".hpp-pdf-toolbar [data-action='pdf-rectangle']"], ["area.html", ".hpp-top-toolbar [data-action='area']"]]) {
			await open(run.page, file);
			const area = run.page.locator(selector);
			await expect(area).toBeVisible();
			expect(await area.evaluate((el) => {
				const group = el.closest(".hpp-tool-group");
				const note = group?.querySelector("[data-action='note'],[data-action='pdf-note']");
				return {
					inTools: !!group, afterNote: note?.nextElementSibling === el,
					label: el.textContent?.trim(), icon: el.querySelector("svg")?.classList.contains("lucide-crop"),
				};
			})).toEqual({ inTools: true, afterNote: true, label: "Area", icon: true });
		}
	} finally { await run.close(); }
});

test("PDF and HTML use the same painted drag-selection style", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		const styles: unknown[] = [];
		for (const file of ["area.pdf", "area.html"]) {
			await open(run.page, file);
			const view = run.page.locator(".workspace-leaf.mod-active");
			const pdf = file.endsWith(".pdf");
			const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
			const target = pdf ? view.locator(".page").first() : frame.locator("#panel");
			await expect(target).toBeVisible();
			await view.locator(`[data-action='${pdf ? "pdf-rectangle" : "area"}']`).click();
			const bounds = await target.boundingBox();
			if (!bounds) throw new Error("Missing drag target");
			await run.page.mouse.move(bounds.x + 20, bounds.y + 20);
			await run.page.mouse.down();
			await run.page.mouse.move(bounds.x + 120, bounds.y + 60, { steps: 4 });
			const overlay = pdf ? run.page.locator(".hpp-pdf-rect-selection") : frame.locator("[data-hpp-area-selection]");
			await expect(overlay).toBeVisible();
			styles.push(await overlay.evaluate(el => {
				const style = getComputedStyle(el);
				return { border: style.borderTop, fill: style.backgroundColor, opacity: style.opacity };
			}));
			await run.page.keyboard.press("Escape");
			await run.page.mouse.up();
			await expect(overlay).toHaveCount(0);
		}
		expect(styles[1], "the HTML gesture must use PDF's category color, stroke and opacity").toEqual(styles[0]);
	} finally { await run.close(); }
});

for (const mode of ["source", "preview"]) for (const viewportWidth of [1280, 980]) {
	test(`PDF and HTML ${mode} embeds show only matching unannotated crop pixels at ${viewportWidth}px`, async () => {
		const run = await launchObsidian();
		try {
			await run.page.setViewportSize({ width: viewportWidth, height: 900 });
			await seed(run.page);
			const sizes: number[][] = [];
			for (const [file, selector] of [["PDF crop.md", ".commons-pdf-rect-canvas[data-rendered]"], ["HTML crop.md", ".hpp-area-embed-crop"]]) {
				await open(run.page, file, mode);
				const root = run.page.locator(`.workspace-leaf.mod-active .markdown-${mode === "source" ? "source" : "preview"}-view`);
				const crop = root.locator(selector).first();
				await expect(crop, `${file} must crop in ${mode}, not show the full document`).toBeVisible({ timeout: 15000 });
				await crop.scrollIntoViewIfNeeded();
				const state = await crop.evaluate((el) => {
					const rect = el.getBoundingClientRect();
					const embed = el.closest<HTMLElement>(".internal-embed")!;
					const bounds = embed.getBoundingClientRect();
					return { width: rect.width, height: rect.height, embedHeight: bounds.height,
						parent: embed.parentElement!.clientWidth, text: embed.innerText.trim(),
						border: getComputedStyle(el).borderTopWidth,
						toolbars: Array.from(embed.querySelectorAll<HTMLElement>(".pdf-toolbar")).filter(x => getComputedStyle(x).display !== "none").length };
				});
				expect(state.toolbars).toBe(0);
				expect(state.text, "crop must not add an Open area button or other content").toBe("");
				expect(state.border, "crop must not add the annotation's colored frame").toBe("0px");
				expect(Math.abs(state.width - state.parent), "both formats use available Markdown width").toBeLessThanOrEqual(4);
				expect(Math.abs(state.width / state.height - 2)).toBeLessThan(.03);
				expect(state.embedHeight).toBeLessThanOrEqual(state.height + 4);
				sizes.push([state.width, state.height]);
				const clip = await crop.boundingBox();
				if (!clip) throw new Error("Missing painted crop");
				const image = await run.page.screenshot({ clip, scale: "css" });
				await test.info().attach(`${mode}-${file}`, { body: image, contentType: "image/png" });
				const pixels = await run.page.evaluate(async (data) => {
					const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: "image/png" }));
					try {
						const canvas = document.createElement("canvas");
						canvas.width = bitmap.width; canvas.height = bitmap.height;
						const ctx = canvas.getContext("2d")!;
						ctx.drawImage(bitmap, 0, 0);
						const p = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
						let red = 0;
						for (let i = 0; i < p.length; i += 4) if (p[i] > 245 && p[i + 1] < 10 && p[i + 2] < 10) red++;
						return red / (p.length / 4);
					} finally { bitmap.close(); }
				}, Array.from(image));
				expect(pixels, `${file}: all crop pixels must come from the red source, without yellow tint or borders`).toBeGreaterThan(.98);
			}
			expect(Math.abs(sizes[0][0] - sizes[1][0])).toBeLessThanOrEqual(4);
			expect(Math.abs(sizes[0][1] - sizes[1][1])).toBeLessThanOrEqual(4);
		} finally { await run.close(); }
	});
}

test("HTML captures empty page regions and Escape and outside click dismiss area actions", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("empty.html", '<html><body style="margin:0;min-height:1200px;background:white"><section style="margin:100px;width:400px;height:300px;background:red"></section></body></html>');
		});

		await open(run.page, "empty.html");
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
		const panel = frame.locator("section");
		await expect(panel).toBeVisible();
		const box = await panel.boundingBox();
		if (!box) throw new Error("Missing panel");
		await view.locator("[data-action='area']").click();
		await run.page.mouse.move(box.x + 30, box.y + 30);
		await run.page.mouse.down();
		await run.page.mouse.move(box.x + 190, box.y + 110, { steps: 5 });
		await run.page.mouse.up();
		await expect(frame.locator("template.hpp-area-marker")).toHaveCount(1, { timeout: 8000 });
		const actions = view.locator(".hpp-saved-highlight-actions");
		await expect(actions).toBeVisible();
		await run.page.keyboard.press("Escape");
		await expect(actions).toBeHidden();
		await frame.locator("[data-hpp-area-edge='top']").click({ position: { x: 20, y: 1 } });
		await expect(actions).toBeVisible();
		await panel.click({ position: { x: 280, y: 220 } });
		await expect(actions).toBeHidden();
	} finally { await run.close(); }
});

test("saved HTML area uses the chosen border color and dismisses its actions", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await open(run.page, "area.html");
		const view = run.page.locator(".workspace-leaf.mod-active .hpp-view");
		const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
		const edge = frame.locator("[data-hpp-area-edge='top']");
		await expect(edge).toBeVisible();
		expect.soft(await edge.evaluate(el => getComputedStyle(el).borderTopColor), "yellow area must not paint a black border").toBe("rgb(255, 255, 124)");
		await edge.click({ position: { x: 20, y: 1 } });
		const actions = view.locator(".hpp-saved-highlight-actions");
		await expect(actions).toBeVisible();
		await run.page.keyboard.press("Escape");
		await expect(actions).toBeHidden();
		await edge.click({ position: { x: 20, y: 1 } });
		await expect(actions).toBeVisible();
		await frame.locator("html").click({ position: { x: 350, y: 350 }, timeout: 5000 });
		await expect(actions).toBeHidden();
	} finally { await run.close(); }
});

test("Live Preview crops combined rectangle links when Steady Links installs the shared renderer first", async () => {
	const run = await launchObsidian({ steadyLinksRepo: "C:\\Users\\scott\\repos\\obsidian-steady-links" });
	try {
		await run.page.evaluate(async () => {
			const plugins = (window as any).app.plugins;
			await plugins.disablePlugin("html-plus-plus");
			await plugins.disablePlugin("steady-links");
			await plugins.enablePlugin("steady-links");
			await plugins.enablePlugin("html-plus-plus");
		});
		await seed(run.page);
		await open(run.page, "PDF crop.md", "source");
		await expect(run.page.locator(".workspace-leaf.mod-active .markdown-source-view .commons-pdf-rect-canvas[data-rendered]"),
			"existing plugins must not leave the full-document renderer active").toBeVisible({ timeout: 15000 });
	} finally { await run.close(); }
});

test("replacing a full PDF embed with an area link updates the existing Live Preview widget", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("Replace.md", "![[area.pdf#page=1]]\n\nCursor here\n");
		});
		await open(run.page, "Replace.md", "source");
		await expect(run.page.locator(".workspace-leaf.mod-active .pdf-embed .page")).toHaveCount(3);
		await run.page.evaluate(() => {
			const editor = (window as any).app.workspace.activeLeaf.view.editor;
			editor.replaceRange("![[area.pdf#page=1&rect=100,150,260,230&annotation=6R&color=yellow]]", { line: 0, ch: 0 }, { line: 0, ch: editor.getLine(0).length });
			editor.setCursor({ line: 2, ch: 5 });
		});
		await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-rect-canvas[data-rendered]"),
			"reused native embed must become a crop").toBeVisible({ timeout: 15000 });
	} finally { await run.close(); }
});

test("reloading the crop service repairs an already mounted native Live Preview embed", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await open(run.page, "PDF crop.md", "source");
		await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-rect-canvas")).toBeVisible();
		await run.page.evaluate(async () => { await (window as any).app.plugins.disablePlugin("html-plus-plus"); });
		await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-rect-canvas")).toHaveCount(0);
		await run.page.evaluate(async () => { await (window as any).app.plugins.enablePlugin("html-plus-plus"); });
		await expect(run.page.locator(".workspace-leaf.mod-active .commons-pdf-rect-canvas[data-rendered]")).toBeVisible();
	} finally { await run.close(); }
});

test("pasting PDF and HTML area links into the focused Live Preview editor persists cropped embeds", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		for (const [file, link, selector] of [
			["Pasted PDF.md", "![[area.pdf#page=1&rect=100,150,260,230&annotation=6R&color=yellow]]", ".commons-pdf-rect-canvas[data-rendered]"],
			["Pasted HTML.md", HTML_LINK, ".hpp-area-embed-crop"],
		]) {
			await run.page.evaluate(async file => { await (window as any).app.vault.create(file, "\n\nCursor here\n"); }, file);
			await open(run.page, file, "source");
			await run.page.evaluate(() => {
				const editor = (window as any).app.workspace.activeLeaf.view.editor;
				editor.setCursor({ line: 0, ch: 0 });
				editor.focus();
			});
			const content = run.page.locator(".workspace-leaf.mod-active .markdown-source-view .cm-content");
			await expect(content).toBeFocused();
			await content.evaluate((element, link) => {
				const win = element.ownerDocument.defaultView!;
				if (element.ownerDocument.activeElement !== element) throw new Error("The synthetic paste editor lost focus.");
				const data = new win.DataTransfer();
				data.setData("text/plain", link);
				element.dispatchEvent(new win.ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
			}, link);
			await run.page.evaluate(() => { (window as any).app.workspace.activeLeaf.view.editor.setCursor({ line: 2, ch: 5 }); });
			await expect(run.page.locator(`.workspace-leaf.mod-active .markdown-source-view ${selector}`)).toBeVisible({ timeout: 5000 });
			await expect.poll(() => run.page.evaluate(async file => {
				const app = (window as any).app;
				return app.vault.read(app.vault.getFileByPath(file));
			}, file)).toContain(link);
		}
	} finally { await run.close(); }
});
