import { expect, test, type Page } from "@playwright/test";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { launchObsidian } from "./harness";

const HTML = '<!doctype html><html><head><style>body{margin:0;min-height:100vh}#panel{position:absolute;left:100px;top:150px;width:160px;height:80px;background:red}</style></head><body><section id="panel" data-hpp-area-anchor-id="anchor"></section><template class="hpp-area-marker hpp-area-color-blue" data-hpp-area-id="1" data-hpp-area-anchor="anchor" data-hpp-area-rect="0,0,160,80" data-hpp-area-width="920" data-hpp-area-color="blue"></template></body></html>';
const LINKS = {
	PDF: "![[area.pdf#page=1&rect=100,150,260,230]]",
	HTML: "![[area.html#area=1&v=1&anchor=anchor&rect=0%2C0%2C160%2C80&width=920&color=blue]]",
};

async function seed(page: Page) {
	const bytes = buildSyntheticPdf([[]], {}, [1, 0, 0]);
	await page.evaluate(async ({ bytes, html, links }) => {
		const app = (window as any).app;
		await app.vault.createBinary("area.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("area.html", html);
		for (const [kind, link] of Object.entries(links)) {
			const sized = link.slice(0, -2) + "|300]]";
			await app.vault.create(`${kind}.md`, sized + "\n" + sized + "\n\nCursor here\n");
		}
	}, { bytes: Array.from(bytes), html: HTML, links: LINKS });
}

async function contents(page: Page, file: string): Promise<string> {
	return page.evaluate(async path => {
		const app = (window as any).app;
		const view = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === path)?.view;
		return view?.file?.path === path && view.getMode() === "source"
			? view.editor.getValue() : await app.vault.read(app.vault.getFileByPath(path));
	}, file);
}

for (const pdfPlus of [false, true]) for (const mode of ["source", "preview"]) {
	test(`PDF and HTML area sizes persist from native-style drag, keyboard and menus in ${mode} ${pdfPlus ? "with" : "without"} PDF++`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: {
			release: { repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json", version: "0.40.31" },
			hoverPDFLinkToOpen: false,
		} } : undefined);
		try {
			run.page.setDefaultTimeout(10_000);
			for (const candidate of run.page.context().pages()) {
				if (candidate !== run.page && candidate.url() === "about:blank" && (await candidate.title()).startsWith("Settings - ")) await candidate.close();
			}
			await run.page.bringToFront();
			await seed(run.page);
			for (const kind of ["PDF", "HTML"] as const) {
				const file = `${kind}.md`;
				await run.page.evaluate(async ({ file, mode }) => {
					const app = (window as any).app;
					const leaf = app.workspace.getLeaf(false);
					await leaf.openFile(app.vault.getFileByPath(file));
					await leaf.setViewState({ type: "markdown", state: { file, mode, source: false } });
					if (mode === "source") leaf.view.editor.setCursor({ line: 3, ch: 5 });
					app.workspace.setActiveLeaf(leaf, { focus: true });
					leaf.view.containerEl.ownerDocument.defaultView?.focus();
				}, { file, mode });
				const root = run.page.locator(`.workspace-leaf.mod-active .markdown-${mode === "source" ? "source" : "preview"}-view`);
				const handles = root.getByRole("slider", { name: "Resize area embed" });
				await expect(handles).toHaveCount(2);
				const crops = root.locator('.internal-embed[src^="area."]').first().locator(kind === "PDF" ? ".commons-pdf-rect-canvas, img" : ".hpp-area-embed-crop");
				await expect(crops.first()).toHaveJSProperty("clientWidth", 300);
				await crops.first().hover({ position: { x: 30, y: 30 } });
				expect(await handles.first().evaluate(el => ({
					target: getComputedStyle(el).width,
					grip: getComputedStyle(el, "::after").width,
					visible: getComputedStyle(el, "::after").opacity,
				}))).toEqual({ target: "30px", grip: "10px", visible: "1" });
				const box = await crops.first().boundingBox();
				if (!box) throw new Error("Missing crop bounds");
				await run.page.mouse.move(box.x + box.width - 8, box.y + box.height - 8);
				await run.page.mouse.down();
				await run.page.mouse.move(box.x + box.width + 72, box.y + box.height + 32, { steps: 5 });
				await run.page.mouse.up();
				await expect.poll(async () => (await contents(run.page, file)).split("\n").slice(0, 2))
					.toEqual([LINKS[kind].slice(0, -2) + "|380]]", LINKS[kind].slice(0, -2) + "|300]]"]);
				await handles.nth(1).focus();
				await handles.nth(1).press("ArrowLeft");
				await expect.poll(async () => (await contents(run.page, file)).split("\n")[1]).toContain("|290]]");
				await expect(handles.nth(1)).toBeFocused();
				await handles.nth(1).press("Shift+ArrowRight");
				await expect.poll(async () => (await contents(run.page, file)).split("\n")[1]).toContain("|340]]");
				await handles.first().focus();
				await expect(handles.first()).toBeFocused();
				await handles.first().press("Enter");
				const input = run.page.getByRole("spinbutton", { name: "Width in pixels" });
				await expect(input).toBeVisible();
				await input.fill("420");
				await expect(input).toHaveValue("420");
				if (mode === "preview") {
					// A rerender while the dialog is open replaces the embed it was opened from.
					const replaced = await handles.first().elementHandle();
					await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.previewMode.rerender(true));
					await expect.poll(() => replaced!.evaluate(element => element.isConnected)).toBe(false);
					await expect(handles).toHaveCount(2);
				}
				await run.page.getByRole("button", { name: "Apply", exact: true }).click();
				await expect.poll(async () => (await contents(run.page, file)).split("\n")[0]).toContain("|420]]");
				await expect(crops.first()).toHaveJSProperty("clientWidth", 420);
				const cancelBox = await crops.first().boundingBox();
				if (!cancelBox) throw new Error("Missing crop for cancelled resize");
				await run.page.mouse.move(cancelBox.x + cancelBox.width - 8, cancelBox.y + cancelBox.height - 8);
				await run.page.mouse.down();
				await run.page.mouse.move(cancelBox.x + cancelBox.width + 32, cancelBox.y + cancelBox.height + 12);
				await run.page.keyboard.press("Escape");
				await run.page.mouse.up();
				await expect(crops.first()).toHaveJSProperty("clientWidth", 420);
				expect((await contents(run.page, file)).split("\n")[0]).toContain("|420]]");
				await crops.first().click({ button: "right", position: { x: 30, y: 30 } });
				await run.page.getByText("Small (200 px)", { exact: true }).click();
				await expect.poll(async () => ({
					lines: (await contents(run.page, file)).split("\n").slice(0, 2),
					notices: await run.page.locator(".notice").allTextContents(),
				})).toEqual({ lines: [LINKS[kind].slice(0, -2) + "|200]]", LINKS[kind].slice(0, -2) + "|340]]"], notices: [] });
				await expect(handles).toHaveCount(2);
				await expect(crops.first()).toHaveJSProperty("clientWidth", 200);
				await crops.first().click({ button: "right", position: { x: 30, y: 30 } });
				await run.page.getByText("Fit available width", { exact: true }).click();
				await expect.poll(async () => (await contents(run.page, file)).split("\n")[0]).toBe(LINKS[kind]);
				await run.page.setViewportSize({ width: 900, height: 900 });
				await expect.poll(async () => crops.first().evaluate(el => {
					const embed = el.closest<HTMLElement>(".internal-embed")!;
					return Math.abs(el.clientWidth - embed.parentElement!.clientWidth);
				})).toBeLessThan(4);
				expect(await crops.first().evaluate(el => el.clientWidth / el.clientHeight)).toBeCloseTo(2, 1);
				await run.page.setViewportSize({ width: 1280, height: 900 });
				if (mode === "source") {
					const editor = root.locator(".cm-content");
					await editor.focus();
					await expect(editor).toBeFocused();
					await run.page.keyboard.press("Control+z");
					await expect.poll(async () => (await contents(run.page, file)).split("\n")[0]).toContain("|200]]");
					await run.page.evaluate(path => {
						const app = (window as any).app;
						const editor = app.workspace.getLeavesOfType("markdown").find((leaf: any) => leaf.view.file?.path === path).view.editor;
						editor.setCursor({ line: 0, ch: 10 });
						editor.focus();
					}, file);
					await expect(editor).toBeFocused();
					await run.page.keyboard.press("Escape");
					await expect(editor).toBeFocused();
					await run.page.keyboard.press("Control+p");
					const command = run.page.locator(".prompt-input");
					await expect(command).toBeVisible();
					await command.fill("HTML++: Resize area embed");
					await expect(command).toHaveValue("HTML++: Resize area embed");
					await command.press("Enter");
					const width = run.page.getByRole("spinbutton", { name: "Width in pixels" });
					await expect(width).toHaveValue("200");
					await width.fill("260");
					await expect(width).toHaveValue("260");
					await width.press("Enter");
					await expect.poll(async () => (await contents(run.page, file)).split("\n")[0]).toContain("|260]]");
				}
				await handles.nth(1).focus();
				await handles.nth(1).press("Home");
				await expect.poll(async () => (await contents(run.page, file)).split("\n")[1]).toBe(LINKS[kind]);
				expect(await run.page.evaluate(async () => (window as any).app.vault.read((window as any).app.vault.getFileByPath("area.html")))).toBe(HTML);
			}
		} finally { await run.close(); }
	});
}
test("focus follows a newly selected area through a delayed resize rerender", async () => {
	const run = await launchObsidian();
	try {
		for (const candidate of run.page.context().pages()) {
			if (candidate !== run.page && candidate.url() === "about:blank" && (await candidate.title()).startsWith("Settings - ")) await candidate.close();
		}
		await run.page.bringToFront();
		await seed(run.page);
		await run.page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(app.vault.getFileByPath("HTML.md"));
			await leaf.setViewState({ type: "markdown", state: { file: "HTML.md", mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const root = run.page.locator(".workspace-leaf.mod-active .markdown-preview-view");
		const handles = root.getByRole("slider", { name: "Resize area embed" });
		await expect(handles).toHaveCount(2);
		await expect(root.locator(".hpp-area-embed-crop").first()).toHaveJSProperty("clientWidth", 300);
		await root.evaluate((element) => {
			const [first, second] = Array.from(element.querySelectorAll<HTMLElement>(".commons-area-resize-handle"));
			second.focus();
			second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
			first.focus();
			first.setAttribute("data-test-old-handle", "true");
			(window as any).app.workspace.activeLeaf.view.previewMode.rerender(true);
		});
		await expect(root.locator("[data-test-old-handle]")).toHaveCount(0);
		await expect(handles.first()).toBeFocused();
		await handles.first().press("Enter");
		await expect(run.page.getByRole("spinbutton", { name: "Width in pixels" })).toBeVisible();
	} finally { await run.close(); }
});

test("reading-view area keyboard resize survives a rerender before key release", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		for (const file of ["PDF.md", "HTML.md"]) {
			await run.page.evaluate(async file => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf(false);
				await leaf.openFile(app.vault.getFileByPath(file));
				await leaf.setViewState({ type: "markdown", state: { file, mode: "preview" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, file);
			const handles = run.page.locator(".workspace-leaf.mod-active .markdown-preview-view").getByRole("slider", { name: "Resize area embed" });
			await expect(handles).toHaveCount(2);
			const handle = handles.nth(1);
			await handle.focus();
			await expect(handle).toBeFocused();
			await handle.evaluate(element => element.setAttribute("data-test-old-handle", "true"));
			await run.page.keyboard.down("ArrowLeft");
			await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.previewMode.rerender(true));
			await expect(run.page.locator("[data-test-old-handle]")).toHaveCount(0);
			await run.page.keyboard.up("ArrowLeft");
			await expect.poll(async () => (await contents(run.page, file)).split("\n").slice(0, 2), {
				message: `${file} key press must survive the reading-view rerender`,
			}).toEqual([LINKS[file === "PDF.md" ? "PDF" : "HTML"].slice(0, -2) + "|300]]", LINKS[file === "PDF.md" ? "PDF" : "HTML"].slice(0, -2) + "|290]]"]);
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("area hover grips match native image grips in light/dark themes at normal and narrow widths", async () => {
	const run = await launchObsidian();
	try {
		await seed(run.page);
		await run.page.evaluate(async links => {
			const app = (window as any).app;
			const canvas = document.createElement("canvas");
			canvas.width = 160; canvas.height = 80;
			const context = canvas.getContext("2d")!;
			context.fillStyle = "red"; context.fillRect(0, 0, 160, 80);
			await app.vault.createBinary("native.png", await (await fetch(canvas.toDataURL())).arrayBuffer());
			const note = await app.vault.create("Resize visuals.md", `PDF\n\n${links.PDF.slice(0, -2)}|300]]\n\nHTML\n\n${links.HTML.slice(0, -2)}|300]]\n\nNative image\n\n![[native.png|300]]\n\nCursor\n`);
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(note);
			await leaf.setViewState({ type: "markdown", state: { file: note.path, mode: "source", source: false } });
			leaf.view.editor.setCursor({ line: 12, ch: 3 });
		}, LINKS);
		const root = run.page.locator(".workspace-leaf.mod-active .markdown-source-view");
		const native = root.locator(".image-embed .image-resize-corner");
		const areas = root.getByRole("slider", { name: "Resize area embed" });
		await expect(areas).toHaveCount(2);
		for (const theme of ["light", "dark"]) for (const width of [1280, 900]) {
			await run.page.setViewportSize({ width, height: 1000 });
			await run.page.evaluate(theme => {
				document.body.classList.toggle("theme-dark", theme === "dark");
				document.body.classList.toggle("theme-light", theme === "light");
			}, theme);
			// The reference grip must actually be hovered before it is sampled.
			await expect.poll(async () => {
				await native.hover();
				return native.evaluate(el => getComputedStyle(el, "::after").opacity);
			}).toBe("1");
			const reference = await native.screenshot({ path: test.info().outputPath(`grip-native-${theme}-${width}.png`) });
			const properties = (el: Element) => {
				const grip = getComputedStyle(el, "::after");
				return { width: grip.width, height: grip.height, boxSizing: grip.boxSizing, border: grip.borderBottom, radius: grip.borderEndEndRadius, opacity: grip.opacity, parentBorder: getComputedStyle(el.parentElement!).borderWidth, parentPadding: getComputedStyle(el.parentElement!).padding };
			};
			const expected = await native.evaluate(properties);
			for (let index = 0; index < 2; index++) {
				await areas.nth(index).hover();
				expect(await areas.nth(index).evaluate(el => getComputedStyle(el.parentElement!).borderRadius), "area crops preserve rectangular corners").toBe("0px");
				expect(await areas.nth(index).evaluate(properties)).toEqual(expected);
				const painted = await areas.nth(index).screenshot({ path: test.info().outputPath(`grip-area-${index}-${theme}-${width}.png`) });
				const match = await run.page.evaluate(async images => {
					const masks: boolean[][] = [];
					const masses: number[] = [];
					for (const data of images) {
						const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: "image/png" }));
						try {
							const canvas = document.createElement("canvas"); canvas.width = 30; canvas.height = 30;
							const ctx = canvas.getContext("2d")!; ctx.drawImage(bitmap, 0, 0);
							const pixels = ctx.getImageData(0, 0, 30, 30).data;
							masks.push(Array.from({ length: 900 }, (_, i) => i % 30 >= 3 && i % 30 < 27 && Math.floor(i / 30) >= 3 && Math.floor(i / 30) < 27 && (pixels[i * 4 + 1] > 15 || pixels[i * 4 + 2] > 15)));
							let mass = 0;
							for (let y = 3; y < 27; y++) for (let x = 3; x < 27; x++) {
								const i = (y * 30 + x) * 4;
								mass += pixels[i + 1] + pixels[i + 2];
							}
							masses.push(mass);
						} finally { bitmap.close(); }
					}
					const counts = masks.map(mask => mask.filter(Boolean).length);
					const agreement = masks.map((mask, side) => mask.reduce((sum, painted, i) => {
						if (!painted) return sum;
						const x = i % 30, y = Math.floor(i / 30);
						for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
							if (x + dx >= 0 && x + dx < 30 && y + dy >= 0 && y + dy < 30 && masks[1 - side][(y + dy) * 30 + x + dx]) return sum + 1;
						}
						return sum;
					}, 0) / counts[side]);
					return { counts, masses, agreement };
				}, [Array.from(reference), Array.from(painted)]);
				expect(match.counts[0]).toBeGreaterThan(10);
				// Fractional Markdown positions affect antialiasing, not total grip coverage.
				expect(match.masses[1] / match.masses[0]).toBeGreaterThan(.95);
				expect(match.masses[1] / match.masses[0]).toBeLessThan(1.05);
				expect(Math.min(...match.agreement)).toBeGreaterThan(.95);
			}
			await root.locator(".cm-scroller").evaluate(el => { el.scrollTop = 0; });
			await run.page.screenshot({ path: test.info().outputPath(`resize-${theme}-${width}.png`) });
		}
	} finally { await run.close(); }
});
