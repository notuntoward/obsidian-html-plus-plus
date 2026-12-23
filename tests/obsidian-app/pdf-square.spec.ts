import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

test("captured PDF rectangle paste paints the crop at the embed, not the native document", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.setViewportSize({ width: 1280, height: 1600 });
		const pdf = buildSyntheticPdf(Array.from({ length: 14 }, () => []), {}, [1, 0, 0]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("captured.pdf", Uint8Array.from(bytes).buffer);
			await app.vault.create("Captured area.md", "\n\nCursor here\n");
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(app.vault.getFileByPath("captured.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			Object.defineProperty(navigator.clipboard, "writeText", {
				configurable: true, value: async (text: string) => { Reflect.set(window, "capturedAreaLink", text); },
			});
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const pdfPage = page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await expect(pdfPage).toBeVisible({ timeout: 15000 });
		await page.locator('.hpp-pdf-toolbar [data-action="pdf-rectangle"]').click();
		const bounds = await pdfPage.boundingBox();
		if (!bounds) throw new Error("Missing PDF page bounds");
		await page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
		await page.mouse.down();
		await page.mouse.move(bounds.x + bounds.width * .45, bounds.y + bounds.height * .35, { steps: 6 });
		await page.mouse.up();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "capturedAreaLink"))).toMatch(/!\[\[captured\.pdf#page=1&rect=.*&annotation=/);
		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(app.vault.getFileByPath("Captured area.md"));
			await leaf.setViewState({ type: "markdown", state: { file: "Captured area.md", mode: "source", source: false } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			leaf.view.editor.setCursor({ line: 0, ch: 0 });
			leaf.view.editor.focus();
		});
		const content = page.locator(".workspace-leaf.mod-active .markdown-source-view .cm-content");
		await expect(content).toBeFocused();
		await page.evaluate(() => {
			const root = document.querySelector(".workspace-leaf.mod-active")!;
			let created = 0;
			const count = (records: MutationRecord[]) => {
				for (const record of records) for (const node of record.addedNodes) {
					if (!(node instanceof Element)) continue;
					if (node.matches('.internal-embed[src^="captured.pdf#"]')) {
						created += node.querySelectorAll(".pdf-viewer-container").length;
					} else if (node.closest('.internal-embed[src^="captured.pdf#"]')) {
						created += Number(node.matches(".pdf-viewer-container"));
						created += node.querySelectorAll(".pdf-viewer-container").length;
					}
				}
			};
			const observer = new MutationObserver(count);
			observer.observe(root, { subtree: true, childList: true });
			Reflect.set(window, "stopNativeViewerProbe", () => {
				count(observer.takeRecords());
				observer.disconnect();
				return created;
			});
		});
		const pasteStart = Date.now();
		await content.evaluate(element => {
			const win = element.ownerDocument.defaultView!;
			if (element.ownerDocument.activeElement !== element) throw new Error("Paste editor is not focused");
			const clipboard = new win.DataTransfer();
			clipboard.setData("text/plain", String(Reflect.get(win, "capturedAreaLink")));
			element.dispatchEvent(new win.ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
		});
		await page.evaluate(() => (window as any).app.workspace.activeLeaf.view.editor.setCursor({ line: 2, ch: 5 }));
		const embed = page.locator('.workspace-leaf.mod-active .internal-embed[src^="captured.pdf#"]');
		const crop = embed.locator(".commons-pdf-rect-canvas[data-rendered]");
		await expect(crop).toBeAttached({ timeout: 15000 });
		expect(Date.now() - pasteStart, "pasting an area must not stall while rendering the complete PDF").toBeLessThan(10000);
		const geometry = await embed.evaluate(el => {
			const embed = el.getBoundingClientRect();
			const crop = el.querySelector(".commons-pdf-rect-canvas")!.getBoundingClientRect();
			const native = el.querySelector<HTMLElement>(".pdf-viewer-container");
			const style = native ? getComputedStyle(native) : null;
			const pages = Array.from(el.querySelectorAll(".page"));
			return { embedTop: embed.top, embedHeight: embed.height, cropTop: crop.top, cropHeight: crop.height,
				nativeVisible: !!native && style?.display !== "none" && style?.visibility !== "hidden" && native.getBoundingClientRect().height > 0,
				nativePageCount: pages.length,
				nativeRasterPixels: pages.flatMap(page => Array.from(page.querySelectorAll<HTMLCanvasElement>("canvas:not(.annotationContent)")))
					.reduce((sum, canvas) => sum + canvas.width * canvas.height, 0) };
		});
		expect(Math.abs(geometry.cropTop - geometry.embedTop), `the visible embed must start with the crop, not native PDF pages: ${JSON.stringify(geometry)}`).toBeLessThanOrEqual(4);
		const createdNativeViewers = await page.evaluate(() => Reflect.get(window, "stopNativeViewerProbe")());
		expect(createdNativeViewers, "a rectangle embed must never attach a native PDF viewer").toBe(0);
		expect(geometry.nativePageCount, `a rectangle embed must not build the full native PDF viewer: ${JSON.stringify(geometry)}`).toBe(0);
		const visible = await embed.boundingBox();
		if (!visible || visible.x < 0 || visible.y < 0 || visible.x + visible.width > 1280 || visible.y + visible.height > 1600) {
			throw new Error("The unscrolled embed is not fully within the test viewport");
		}
		const screenshot = await page.screenshot({ clip: visible, scale: "css" });
		const red = await page.evaluate(async data => {
			const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: "image/png" }));
			try {
				const canvas = document.createElement("canvas");
				canvas.width = image.width; canvas.height = image.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(image, 0, 0);
				const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
				let count = 0;
				for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 245 && pixels[i + 1] < 10 && pixels[i + 2] < 10) count++;
				return count / (pixels.length / 4);
			} finally { image.close(); }
		}, Array.from(screenshot));
		expect(red, "the embed position must paint only the selected red content, without the annotation tint").toBeGreaterThan(.97);
		expect(geometry.nativeVisible, "native PDF pages must not remain visible underneath the crop").toBe(false);
		expect(Math.abs(geometry.embedHeight - geometry.cropHeight)).toBeLessThanOrEqual(4);
	} finally { await run.close(); }
});
test("PDF area crops refresh when the source document changes", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const red = buildSyntheticPdf([[]], {}, [1, 0, 0]);
		const blue = buildSyntheticPdf([[]], {}, [0, 0, 1]);
		await page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			await app.vault.createBinary("refresh.pdf", Uint8Array.from(bytes).buffer);
			await app.vault.create("Refresh.md", "![[refresh.pdf#page=1&rect=100,150,260,230]]\n");
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(app.vault.getFileByPath("Refresh.md"), { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(red) });
		const crop = page.locator(".workspace-leaf.mod-active .markdown-preview-view .commons-pdf-rect-canvas[data-rendered]");
		await expect(crop).toHaveCount(1, { timeout: 15000 });
		const sample = () => crop.evaluate(canvas => {
			const image = canvas as HTMLCanvasElement;
			return Array.from(image.getContext("2d")!.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data);
		});
		expect(await sample()).toEqual([255, 0, 0, 255]);
		await page.evaluate(async bytes => {
			const app = (window as any).app;
			await app.vault.modifyBinary(app.vault.getFileByPath("refresh.pdf"), Uint8Array.from(bytes).buffer);
		}, Array.from(blue));
		await expect.poll(async () => {
			const canvas = page.locator(".workspace-leaf.mod-active .markdown-preview-view .commons-pdf-rect-canvas[data-rendered]");
			if (await canvas.count() !== 1) return null;
			return canvas.evaluate(element => {
				const image = element as HTMLCanvasElement;
				return Array.from(image.getContext("2d")!.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data);
			});
		}, { timeout: 15000 }).toEqual([0, 0, 255, 255]);
		await expect(page.locator(".workspace-leaf.mod-active .internal-embed .pdf-viewer-container")).toHaveCount(0);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


test("pasting a large PDF area does not build a native viewer or stall", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const pdf = buildSyntheticPdf(Array.from({ length: 14 }, () => []), {}, [1, 0, 0]);
		const trailer = pdf.subarray(pdf.lastIndexOf(Buffer.from("startxref")));
		const size = 23 * 1024 * 1024;
		await page.evaluate(async ({ prefix, tail, size }) => {
			const app = (window as any).app;
			const bytes = new Uint8Array(size);
			bytes.fill(32);
			bytes.set(prefix);
			bytes.set(tail, bytes.length - tail.length);
			await app.vault.createBinary("large.pdf", bytes.buffer);
			await app.vault.create("Large area.md", "\n\nCursor here\n");
			const leaf = app.workspace.getLeaf(false);
			await leaf.openFile(app.vault.getFileByPath("Large area.md"));
			await leaf.setViewState({ type: "markdown", state: { file: "Large area.md", mode: "source", source: false } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			leaf.view.editor.setCursor({ line: 0, ch: 0 });
			leaf.view.editor.focus();
		}, { prefix: Array.from(pdf), tail: Array.from(trailer), size });
		expect(await page.evaluate(() => (window as any).app.vault.getFileByPath("large.pdf").stat.size)).toBe(size);
		const content = page.locator(".workspace-leaf.mod-active .markdown-source-view .cm-content");
		await expect(content).toBeFocused();
		const start = Date.now();
		await content.evaluate(element => {
			const win = element.ownerDocument.defaultView!;
			if (element.ownerDocument.activeElement !== element) throw new Error("Paste editor is not focused");
			const clipboard = new win.DataTransfer();
			clipboard.setData("text/plain", "![[large.pdf#page=1&rect=100,150,260,230]]");
			element.dispatchEvent(new win.ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: clipboard }));
		});
		await page.evaluate(() => (window as any).app.workspace.activeLeaf.view.editor.setCursor({ line: 2, ch: 5 }));
		const embed = page.locator('.workspace-leaf.mod-active .internal-embed[src^="large.pdf#"]');
		const crop = embed.locator(".commons-pdf-rect-canvas[data-rendered]");
		await expect(crop).toHaveCount(1, { timeout: 15000 });
		expect(Date.now() - start, "a 23 MiB area embed must render without a long stall").toBeLessThan(10000);
		await expect(embed.locator(".pdf-viewer-container, .page")).toHaveCount(0);
		const pixel = await crop.evaluate(element => {
			const canvas = element as HTMLCanvasElement;
			return Array.from(canvas.getContext("2d")!.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data);
		});
		expect(pixel).toEqual([255, 0, 0, 255]);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("rectangle annotation uses the chosen color and supports undo", async () => {
	const run = await launchObsidian();
	try {
		const pdf = buildSyntheticPdf([[{ text: "Synthetic PDF text", x: 72, y: 700, size: 14 }]]);
		await run.page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			app.plugins.plugins[id].settings.defaultHighlightColor = "blue";
			await app.vault.createBinary("rectangle.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("rectangle.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async (text: string) => { Reflect.set(window, "rectangleOutput", text); } });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const page = run.page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await expect(page).toBeVisible({ timeout: 15000 });
		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-rectangle"]').click();
		const bounds = await page.boundingBox();
		if (!bounds) throw new Error("PDF page has no bounds");
		await run.page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
		await run.page.mouse.down();
		await run.page.mouse.move(bounds.x + bounds.width * .45, bounds.y + bounds.height * .35, { steps: 6 });
		await run.page.mouse.up();
		const square = () => run.page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "rectangle.pdf")?.view;
			const document = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!document) return null;
			const annotations = await (await document.getPage(1)).getAnnotations();
			const square = annotations.find((item: any) => item.subtype === "Square");
			return square ? { color: Array.from(square.color), id: square.id } : null;
		});
		await expect.poll(square, { timeout: 15000, message: "PDF areas must use the same Blue as HTML and recoloring" }).toMatchObject({ color: [149, 208, 255] });
		await expect.poll(() => run.page.evaluate(() => Reflect.get(window, "rectangleOutput"))).toContain("color=blue");
		await expect.poll(() => run.page.evaluate(() => Reflect.get(window, "rectangleOutput"))).toMatch(/!\[\[rectangle\.pdf#page=1&rect=[\d.,-]+&annotation=\d+R/);

		await run.page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("Area backlink.md", String(Reflect.get(window, "rectangleOutput")));
		});
		await expect.poll(() => run.page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Area backlink.md"]?.["rectangle.pdf"] ?? 0),
			{ timeout: 15000 }).toBeGreaterThan(0);
		const regionPixels = async () => {
			const region = run.page.locator(".commons-pdf-backlink-region").first();
			await expect(region).toBeVisible({ timeout: 15000 });
			const bounds = await region.boundingBox();
			if (!bounds) throw new Error("Area backlink has no painted bounds");
			const painted = await run.page.screenshot({ clip: bounds });
			await region.evaluate((el: HTMLElement) => { el.style.visibility = "hidden"; });
			let baseline: Buffer;
			try { baseline = await run.page.screenshot({ clip: bounds }); }
			finally { await region.evaluate((el: HTMLElement) => { el.style.visibility = ""; }); }
			return run.page.evaluate(async ({ painted, baseline }) => {
				const images = await Promise.all([painted, baseline].map((bytes) => createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }))));
				try {
					const canvas = document.createElement("canvas");
					canvas.width = images[0].width; canvas.height = images[0].height;
					const context = canvas.getContext("2d")!;
					context.drawImage(images[0], 0, 0); const a = context.getImageData(0, 0, canvas.width, canvas.height).data;
					context.clearRect(0, 0, canvas.width, canvas.height);
					context.drawImage(images[1], 0, 0); const b = context.getImageData(0, 0, canvas.width, canvas.height).data;
					let changed = 0, blue = 0, pink = 0;
					for (let i = 0; i < a.length; i += 4) {
						if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 10) changed++;
						if (a[i + 2] > a[i] + 25 && a[i + 2] > a[i + 1] + 15) blue++;
						if (a[i] > a[i + 2] + 25 && a[i] > a[i + 1] + 15) pink++;
					}
					return { changed, blue, pink };
				} finally { images.forEach((image) => image.close()); }
			}, { painted: Array.from(painted), baseline: Array.from(baseline) });
		};
		const bluePixels = await regionPixels();
		expect(bluePixels.changed, "native backlink overlay must not change the PDF pixels").toBe(0);
		expect(bluePixels.blue, "native blue Square border remains visible").toBeGreaterThan(10);

		const clickSquare = async () => {
			const section = run.page.locator("section.squareAnnotation[data-annotation-id]").first();
			await expect(section).toBeAttached({ timeout: 15000 });
			const rect = await section.boundingBox();
			if (!rect) throw new Error("PDF square has no bounds");
			await run.page.mouse.click(rect.x + 2, rect.y + 2);
		};
		await clickSquare();
		const actions = run.page.locator('.hpp-saved-highlight-actions[aria-label="Area actions"]:visible');
		await expect(actions).toBeVisible({ timeout: 5000 });
		await actions.getByRole("button", { name: /Change to Pink/ }).click();
		await expect.poll(square, { timeout: 15000 }).toMatchObject({ color: [255, 187, 182] });
		await run.page.mouse.move(0, 0);
		await expect.poll(async () => (await regionPixels()).pink, { timeout: 15000, message: "recolored native Square border must be visibly pink" }).toBeGreaterThan(10);
		const pinkPixels = await regionPixels();
		expect(pinkPixels.changed, "backlink overlay must not mask the recolored Square").toBe(0);
		expect(pinkPixels.blue, "the old blue border must not remain painted").toBeLessThan(bluePixels.blue);

		await clickSquare();
		await expect(actions).toBeVisible({ timeout: 5000 });
		await actions.getByRole("button", { name: "Delete area" }).click();
		await run.page.getByRole("button", { name: "Delete annotation", exact: true }).click();
		await expect.poll(square, { timeout: 15000 }).toBeNull();

		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-undo"]').click();
		await expect.poll(square, { timeout: 15000 }).toMatchObject({ color: [255, 187, 182] });
		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-undo"]').click();
		await expect.poll(square, { timeout: 15000 }).toMatchObject({ color: [149, 208, 255] });
		await run.page.locator('.hpp-pdf-toolbar [data-action="pdf-undo"]').click();
		await expect.poll(() => run.page.evaluate(async () => {
			const app = (window as any).app;
			return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath("rectangle.pdf"))));
		})).toEqual(Array.from(pdf));
	} finally { await run.close(); }
	expect(run.errors).toEqual([]);
});

test("deletes an existing owned Square linked by annotation only", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		const pdf = buildSyntheticPdf([[{ text: "Legacy owned Square", x: 72, y: 700, size: 14 }]]);
		await page.evaluate(async ({ bytes, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("legacy-square.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("legacy-square.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
			Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: async () => {} });
		}, { bytes: Array.from(pdf), id: PLUGIN_ID });
		const pdfPage = page.locator('.pdf-viewer-container .page[data-page-number="1"]');
		await expect(pdfPage).toBeVisible({ timeout: 15000 });
		await page.locator('.hpp-pdf-toolbar [data-action="pdf-rectangle"]').click();
		const bounds = await pdfPage.boundingBox();
		if (!bounds) throw new Error("PDF page has no bounds");
		await page.mouse.move(bounds.x + bounds.width * .2, bounds.y + bounds.height * .2);
		await page.mouse.down();
		await page.mouse.move(bounds.x + bounds.width * .45, bounds.y + bounds.height * .35, { steps: 6 });
		await page.mouse.up();
		const square = () => page.evaluate(async () => {
			const app = (window as any).app;
			const view = app.workspace.getLeavesOfType("pdf").find((leaf: any) => leaf.view.file?.path === "legacy-square.pdf")?.view;
			const pdfDocument = view?.viewer?.child?.pdfViewer?.pdfDocument;
			if (!pdfDocument) return null;
			const annotations = await (await pdfDocument.getPage(1)).getAnnotations();
			return annotations.find((item: any) => item.subtype === "Square")?.id ?? null;
		});
		await expect.poll(square, { timeout: 15000 }).toMatch(/^\d+R$/);
		const annotation = (await square())!;
		const legacyLink = `[[legacy-square.pdf#page=1&annotation=${annotation}]]`;
		await page.evaluate(async (legacyLink) => {
			const app = (window as any).app;
			await app.vault.create("Legacy area.md", legacyLink);
			const leaf = app.workspace.getLeavesOfType("pdf").find((candidate: any) => candidate.view.file?.path === "legacy-square.pdf");
			if (!leaf) throw new Error("Legacy PDF leaf is missing");
			await leaf.openFile(app.vault.getFileByPath("Legacy area.md"), { state: { mode: "preview" } });
			await leaf.openFile(app.vault.getFileByPath("legacy-square.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, legacyLink);
		await expect.poll(() => page.evaluate(() => (window as any).app.metadataCache.resolvedLinks["Legacy area.md"]?.["legacy-square.pdf"] ?? 0), { timeout: 15000 }).toBeGreaterThan(0);
		const section = page.locator(`section.squareAnnotation[data-annotation-id="${annotation}"]`).first();
		await expect(section).toBeVisible({ timeout: 15000 });
		const rect = await section.boundingBox();
		if (!rect) throw new Error("Legacy Square has no bounds");
		await page.mouse.click(rect.x + 2, rect.y + 2);
		const actions = page.locator('.hpp-saved-highlight-actions[aria-label="Area actions"]:visible');
		await expect(actions).toBeVisible({ timeout: 5000 });
		await actions.getByRole("button", { name: "Delete area" }).click();
		await page.getByRole("button", { name: "Delete annotation", exact: true }).click();
		await expect.poll(square, { timeout: 15000 }).toBeNull();
		expect(await page.evaluate(async () => {
			const app = (window as any).app;
			return app.vault.read(app.vault.getFileByPath("Legacy area.md"));
		})).toBe(legacyLink);
		expect(run.errors).toEqual([]);
	} finally { await run.close(); }
});
