import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { createPdfHighlight } from "commons/pdf/direct-edit";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

async function selectedOutlinePaints(page: Page, region: Locator): Promise<boolean> {
	const bounds = await region.boundingBox();
	if (!bounds) throw new Error("Selected highlight region is not visible");
	const clip = { x: Math.max(0, bounds.x), y: Math.max(0, bounds.y), width: bounds.width, height: bounds.height };
	const visible = await page.screenshot({ clip });
	await region.evaluate((el: HTMLElement) => { el.style.visibility = "hidden"; });
	let hidden: Buffer;
	try { hidden = await page.screenshot({ clip }); }
	finally { await region.evaluate((el: HTMLElement) => { el.style.removeProperty("visibility"); }); }
	return page.evaluate(async ({ before, after }) => {
		const images = await Promise.all([before, after].map((bytes) => createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }))));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = images[0].width; canvas.height = images[0].height;
			const ctx = canvas.getContext("2d")!;
			ctx.drawImage(images[0], 0, 0);
			const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(images[1], 0, 0);
			const b = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
			let changed = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= 5) changed++;
			}
			return changed > 10;
		} finally { images.forEach((image) => image.close()); }
	}, { before: Array.from(visible), after: Array.from(hidden) });
}

async function pickerAppearance(target: Locator) {
	return target.evaluate((element) => {
		const css = (node: Element) => {
			const style = getComputedStyle(node);
			return {
				display: style.display,
				background: style.backgroundColor,
				color: style.color,
				borderRadius: style.borderRadius,
				borderWidth: style.borderTopWidth,
				borderColor: style.borderTopColor,
				padding: style.padding,
				gap: style.gap,
				fontSize: style.fontSize,
				fontWeight: style.fontWeight,
				height: style.height,
				boxShadow: style.boxShadow,
			};
		};
		return {
			role: element.getAttribute("role"),
			ariaLabel: element.getAttribute("aria-label"),
			container: css(element),
			buttons: Array.from(element.querySelectorAll<HTMLButtonElement>("button")).map((button) => ({
				text: button.textContent,
				ariaLabel: button.getAttribute("aria-label"),
				title: button.title,
				color: button.getAttribute("data-highlight-color"),
				shortcut: button.getAttribute("aria-keyshortcuts"),
				pressed: button.getAttribute("aria-pressed"),
				style: css(button),
			})),
		};
	});
}

test("PDF drag-selection color picker matches the HTML picker", async () => {
	const run = await launchObsidian();
	const { page } = run;
	try {
		const pdf = buildSyntheticPdf([[{ text: "PICKER PARITY TEXT", x: 72, y: 700, size: 14 }]]);
		await page.evaluate(async ({ bytes }) => {
			const app = (window as any).app;
			await app.vault.createBinary("picker.pdf", Uint8Array.from(bytes).buffer);
			const html = await app.vault.create("picker.html",
				'<html><body><p><span id="pick">PICKER PARITY TEXT</span></p></body></html>');
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(html);
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, { bytes: Array.from(pdf) });
		const frame = page.locator(".workspace-leaf.mod-active .hpp-view").frameLocator(".hpp-frame:not(.hpp-frame-pending)");
		const span = frame.locator("#pick");
		await expect(span).toBeVisible();
		await span.evaluate((element) => {
			const doc = element.ownerDocument;
			const range = doc.createRange();
			const text = element.firstChild!;
			range.setStart(text, 0);
			range.setEnd(text, text.textContent!.length);
			const selection = doc.defaultView!.getSelection()!;
			selection.removeAllRanges();
			selection.addRange(range);
			element.dispatchEvent(new doc.defaultView!.MouseEvent("mouseup", { bubbles: true }));
		});
		const htmlPicker = page.locator(".hpp-highlight-picker:visible");
		await expect(htmlPicker).toBeVisible();
		const htmlAppearance = await pickerAppearance(htmlPicker);
		expect(htmlAppearance.buttons.map((button) => button.color)).toEqual(["pink", "yellow", "blue", "green"]);
		expect(htmlAppearance.buttons.every((button) => button.text && button.text !== button.color),
			"the gold-standard HTML picker labels every color").toBe(true);

		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("picker.pdf"));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		});
		const text = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "PICKER PARITY TEXT" });
		await expect(text).toBeVisible();
		const box = await text.boundingBox();
		if (!box) throw new Error("PDF text is not visible for selection");
		await page.mouse.move(box.x + 1, box.y + box.height / 2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2, { steps: 5 });
		await page.mouse.up();
		const pdfPicker = page.locator(".hpp-pdf-copy-palette:visible");
		await expect(pdfPicker).toBeVisible();
		expect(await pickerAppearance(pdfPicker)).toEqual(htmlAppearance);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

for (const pdfPlus of [false, true]) {
	test(`PDF and HTML highlight actions match with PDF++ ${pdfPlus ? "enabled" : "disabled"}`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
		const { page } = run;
		try {
			const pdf = buildSyntheticPdf([[{ text: "SAVED HIGHLIGHT TEXT", x: 72, y: 700, size: 14 }]], {
				1: [{ rect: [72, 698, 260, 716], quad: [72, 716, 260, 716, 72, 698, 260, 698] }],
			});
			await page.evaluate(async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				await app.vault.createBinary("parity.pdf", Uint8Array.from(bytes).buffer);
				const file = await app.vault.create("parity.html", '<html><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">SAVED HIGHLIGHT TEXT</span></p></body></html>');
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(file);
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(pdf), id: PLUGIN_ID });
			const htmlView = page.locator(".workspace-leaf.mod-active .hpp-view");
			const htmlHighlight = htmlView.frameLocator(".hpp-frame:not(.hpp-frame-pending)").locator(".single-file-highlight");
			await htmlHighlight.click();
			const popup = page.locator(".hpp-saved-highlight-actions:visible");
			await expect(popup).toBeVisible();
			const htmlRegion = htmlView.frameLocator(".hpp-frame:not(.hpp-frame-pending)").locator("[data-hpp-selected-region]");
			await expect(htmlRegion).toBeVisible();
			expect(await selectedOutlinePaints(page, htmlRegion), "HTML outline changes painted pixels").toBe(true);
			const htmlStyle = await htmlRegion.evaluate((el) => {
				const css = getComputedStyle(el);
				return { border: css.borderTopColor, background: css.backgroundColor, width: css.borderTopWidth, style: css.borderTopStyle };
			});
			const controls = await popup.locator("button").evaluateAll((buttons) =>
				buttons.map((button) => ({ label: button.getAttribute("aria-label"), pressed: button.getAttribute("aria-pressed") })));
			await page.keyboard.press("Escape");
			await htmlHighlight.click({ button: "right" });
			const menu = page.locator(".menu:visible");
			await expect(menu).toBeVisible();
			const titles = await menu.locator(".menu-item-title").allTextContents();
			await page.keyboard.press("Escape");
			await htmlView.locator('.hpp-pens [data-highlight-color="green"]').click();
			await htmlHighlight.click();
			await expect(popup).toBeVisible();
			await htmlView.locator('[aria-label="Zoom in"]').click();
			const htmlActionsRemainVisible = await popup.isVisible();
			expect(htmlActionsRemainVisible, "HTML toolbar stays open during zoom").toBe(true);
			if (htmlActionsRemainVisible) {
				await page.keyboard.press("Escape");
			}
			await page.evaluate(async () => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("parity.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			});
			const text = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "SAVED HIGHLIGHT TEXT" });
			await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached();
			const box = await text.boundingBox();
			if (!box) throw new Error("PDF highlight text is not visible");
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			await expect(popup).toBeVisible();
			const pdfRegion = page.locator("[data-hpp-selected-region]");
			await expect(pdfRegion).toBeVisible();
			expect(await selectedOutlinePaints(page, pdfRegion), "PDF outline changes painted pixels").toBe(true);
			expect(await pdfRegion.evaluate((el) => {
				const css = getComputedStyle(el);
				return { border: css.borderTopColor, background: css.backgroundColor, width: css.borderTopWidth, style: css.borderTopStyle };
			}), "PDF and HTML use the same selected-highlight outline").toEqual(htmlStyle);
			const pdfBounds = await page.locator("section.highlightAnnotation[data-annotation-id]").boundingBox();
			const regionBounds = await pdfRegion.boundingBox();
			if (!pdfBounds || !regionBounds) throw new Error("PDF selected outline has no bounds");
			expect(Math.abs(regionBounds.x - pdfBounds.x + 3)).toBeLessThan(2);
			expect(Math.abs(regionBounds.y - pdfBounds.y + 3)).toBeLessThan(2);
			expect(Math.abs(regionBounds.width - pdfBounds.width - 6)).toBeLessThan(2);
			expect(Math.abs(regionBounds.height - pdfBounds.height - 6)).toBeLessThan(2);
			expect(await popup.locator("button").evaluateAll((buttons) =>
				buttons.map((button) => ({ label: button.getAttribute("aria-label"), pressed: button.getAttribute("aria-pressed") })))).toEqual(controls);
			await page.keyboard.press("Escape");
			await expect(pdfRegion).toHaveCount(0);
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
			await expect(menu).toBeVisible();
			expect(await menu.locator(".menu-item-title").allTextContents()).toEqual(titles);
			await page.keyboard.press("Escape");
			await page.locator('.hpp-pdf-toolbar [data-highlight-color="green"]').click();
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			await expect(popup).toBeVisible();
			for (let i = 0; i < 10; i++) {
				await page.locator('.workspace-leaf.mod-active [aria-label="Zoom in"]').click();
				await expect(page.locator('.pdf-viewer-container .popupWrapper:visible'),
					`native copy-only popup must not appear during zoom step ${i + 1}`).toHaveCount(0);
				if (i === 0) {
					expect(await popup.isVisible(), "PDF and HTML shared toolbar visibility after zoom").toBe(htmlActionsRemainVisible);
					await expect(pdfRegion, "selected PDF outline remains visible after zoom like HTML").toBeVisible();
					// The zoom re-render can replace the region between measurement and screenshot, so retry the whole probe.
					await expect(async () => {
						expect(await selectedOutlinePaints(page, pdfRegion), "PDF outline still paints after zoom").toBe(true);
					}).toPass({ timeout: 5000 });
				}
			}
			if (await popup.isVisible()) await page.keyboard.press("Escape");
			const section = page.locator("section.highlightAnnotation[data-annotation-id]");
			await section.scrollIntoViewIfNeeded();
			await expect(page.locator('.pdf-viewer-container .page[data-page-number="1"]')).not.toHaveClass(/loading/, { timeout: 15000 });
			// pdf.js redraws the annotation layer some time after zooming; click only once the same section
			// node has held its position and is what the pointer would actually hit.
			const settled: { box?: NonNullable<Awaited<ReturnType<typeof section.boundingBox>>> } = {};
			await expect.poll(async () => {
				const before = await section.boundingBox();
				if (!before) return false;
				await section.evaluate((el) => el.setAttribute("data-settled", ""));
				await page.waitForTimeout(500);
				const after = await section.boundingBox();
				if (JSON.stringify(after) !== JSON.stringify(before) || !await section.evaluate((el) => {
					const rect = el.getBoundingClientRect();
					const hit = el.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
					return el.hasAttribute("data-settled") && el.contains(hit);
				})) return false;
				settled.box = before;
				return true;
			}, { message: "PDF annotation settles after zoom", timeout: 15000 }).toBe(true);
			const zoomed = settled.box;
			if (!zoomed) throw new Error("PDF annotation is not visible after zoom");
			await page.mouse.click(zoomed.x + zoomed.width / 2, zoomed.y + zoomed.height / 2);
			await expect(popup, "zoomed PDF must use the HTML highlight toolbar").toBeVisible();
			expect(await popup.locator("button").evaluateAll((buttons) =>
				buttons.map((button) => ({ label: button.getAttribute("aria-label"), pressed: button.getAttribute("aria-pressed") })))).toEqual(controls);
			await expect(pdfRegion).toBeVisible();
			// Zoom re-renders the page layer; a node detached mid-read reports empty styles, so re-query until current.
			await expect.poll(() => pdfRegion.evaluate((el) => {
				const css = getComputedStyle(el);
				return { border: css.borderTopColor, background: css.backgroundColor, width: css.borderTopWidth, style: css.borderTopStyle };
			}), { message: "zoomed PDF outline must match HTML" }).toEqual(htmlStyle);
			await expect(page.locator(".pdf-viewer-container .popupWrapper:visible")).toHaveCount(0);
		} finally {
			await run.close();
		}
		expect(run.errors).toEqual([]);
	});
}

for (const pdfPlus of [false, true]) {
	test(`PDF highlight actions survive zoom with PDF++ ${pdfPlus ? "enabled" : "disabled"}`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
		const { page } = run;
		try {
			const source = buildSyntheticPdf([[{ text: "SAVED HIGHLIGHT TEXT", x: 72, y: 700, size: 14 }]]);
			const { bytes: pdf } = await createPdfHighlight(source, {
				page: 1, rect: [72, 698, 260, 716], quads: [72, 716, 260, 716, 72, 698, 260, 698],
				selectedText: "SAVED HIGHLIGHT TEXT", contents: "Highlight note", color: [1, 1, 124 / 255],
			});
			await page.evaluate(async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				await app.vault.createBinary("zoom-parity.pdf", Uint8Array.from(bytes).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("zoom-parity.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(pdf), id: PLUGIN_ID });
			const text = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "SAVED HIGHLIGHT TEXT" });
			await expect(text).toBeVisible();
			await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached();

			const toolbar = page.locator('[aria-label="Zoom in"]');
			for (let i = 0; i < 10; i++) await toolbar.click({ timeout: 5000 });
			await text.scrollIntoViewIfNeeded();
			await expect(page.locator('.pdf-viewer-container .page[data-page-number="1"]')).not.toHaveClass(/loading/, { timeout: 15000 });
			await expect(text).toBeVisible();
			await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached();
			const box = await text.boundingBox();
			if (!box) throw new Error("PDF highlight text is not visible after zoom");
			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.waitForTimeout(1200);
			await expect(page.locator(".pdf-viewer-container .popupWrapper:visible"), "native PDF popup must not replace the shared highlight actions").toHaveCount(0);
			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			await expect(page.locator('.hpp-saved-highlight-actions:visible'), 'shared PDF toolbar must appear after zoom').toBeVisible({ timeout: 5000 });
			await expect(page.locator('[data-hpp-selected-region]:visible'), 'selected PDF highlight must have the shared outline').toBeVisible();
		} finally {
			await run.close();
		}
		expect(run.errors).toEqual([]);
	});
}

for (const pdfPlus of [false, true]) {
	test(`new PDF highlight retains shared actions after zoom with PDF++ ${pdfPlus ? "enabled" : "disabled"}`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
		const { page } = run;
		try {
			const pdf = buildSyntheticPdf([[{ text: "SAVED HIGHLIGHT TEXT", x: 72, y: 700, size: 14 }]]);
			await page.evaluate(async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				await app.vault.createBinary("created-zoom.pdf", Uint8Array.from(bytes).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("created-zoom.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(pdf), id: PLUGIN_ID });
			const text = page.locator('.pdf-viewer-container .page[data-page-number="1"] .textLayer > span').filter({ hasText: "SAVED HIGHLIGHT TEXT" });
			await expect(text).toBeVisible();
			const first = await text.boundingBox();
			if (!first) throw new Error("PDF text is not visible for selection");
			await page.mouse.move(first.x + 1, first.y + first.height / 2);
			await page.mouse.down();
			await page.mouse.move(first.x + first.width - 1, first.y + first.height / 2, { steps: 5 });
			await page.mouse.up();
			await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain("SAVED HIGHLIGHT TEXT");
			await page.locator('.hpp-pdf-toolbar [data-highlight-color="yellow"]').click();
			await expect(page.locator("section.highlightAnnotation[data-annotation-id]")).toBeAttached({ timeout: 15000 });
			const zoom = page.locator('[aria-label="Zoom in"]');
			for (let i = 0; i < 10; i++) await zoom.click();
			await expect(text).toBeVisible();
			await text.scrollIntoViewIfNeeded();
			await expect(page.locator('.pdf-viewer-container .page[data-page-number="1"]')).not.toHaveClass(/loading/, { timeout: 15000 });
			const box = await text.boundingBox();
			if (!box) throw new Error("PDF highlight text is not visible after zoom");

			await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
			await page.waitForTimeout(1200);

			await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			await expect(page.locator('.hpp-saved-highlight-actions:visible'), 'new PDF highlight must use the shared toolbar after zoom').toBeVisible({ timeout: 5000 });
			await expect(page.locator('.pdf-viewer-container .popupWrapper:visible')).toHaveCount(0);
		} finally {
			await run.close();
		}
		expect(run.errors).toEqual([]);
	});
}

for (const pdfPlus of [false, true]) {
	test(`adjacent PDF highlights use the shared toolbar with PDF++ ${pdfPlus ? "enabled" : "disabled"}`, async () => {
		const run = await launchObsidian(pdfPlus ? { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } : {});
		const { page } = run;
		try {
			const pdf = buildSyntheticPdf([[{ text: "AAA BBB CCC", x: 72, y: 700, size: 14 }]], { 1: [
				{ rect: [72, 698, 99, 716], quad: [72, 716, 99, 716, 72, 698, 99, 698] },
				{ rect: [105, 698, 132, 716], quad: [105, 716, 132, 716, 105, 698, 132, 698] },
				{ rect: [138, 698, 165, 716], quad: [138, 716, 165, 716, 138, 698, 165, 698] },
			] });
			await page.evaluate(async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				await app.vault.createBinary("adjacent.pdf", Uint8Array.from(bytes).buffer);
				const file = await app.vault.create("adjacent.html", '<html><body><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">AAA</span></body></html>');
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(file);
				app.workspace.setActiveLeaf(leaf, { focus: true });
			}, { bytes: Array.from(pdf), id: PLUGIN_ID });
			await page.locator(".workspace-leaf.mod-active .hpp-view").frameLocator(".hpp-frame:not(.hpp-frame-pending)").locator(".single-file-highlight").click();
			const popup = page.locator(".hpp-saved-highlight-actions:visible");
			await expect(popup).toBeVisible();
			const htmlControls = await popup.locator("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
			await page.keyboard.press("Escape");
			await page.evaluate(async () => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("adjacent.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
			});
			const highlights = page.locator("section.highlightAnnotation[data-annotation-id]");
			await expect(highlights).toHaveCount(3);
			await expect(page.locator(".textLayer span").filter({ hasText: "AAA BBB CCC" })).toBeVisible();
			await page.evaluate(() => {
				for (const el of document.querySelectorAll<HTMLElement>("section.highlightAnnotation")) el.style.pointerEvents = "none";
				const text = Array.from(document.querySelectorAll(".textLayer span")).find((el) => el.textContent?.includes("AAA BBB CCC"));
				if (!text) throw new Error("Synthetic PDF text layer is missing");
				text.setAttribute("aria-owns", "unrelated-annotation");
			});
			for (let index = 0; index < 3; index++) {
				const rect = await highlights.nth(index).boundingBox();
				if (!rect) throw new Error(`Highlight ${index} has no bounds`);
				const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
				expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".textLayer"), point), "click must hit the PDF text layer").toBe(true);
				await page.mouse.click(point.x, point.y);
				await expect(popup, `highlight ${index} must use shared actions`).toBeVisible();
				expect(await popup.locator("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))), "PDF and HTML toolbar controls match").toEqual(htmlControls);
				await expect(page.locator(".pdf-viewer-container .popupWrapper:visible")).toHaveCount(0);
				await page.keyboard.press("Escape");
			}
		} finally { await run.close(); }
		expect(run.errors).toEqual([]);
	});
}
