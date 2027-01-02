import { expect, test } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { openLinkFormatMenu } from "./toolbar-actions";
import { buildSyntheticPdf, samplePdf } from "./fixtures/build-synthetic-pdf";

async function openReviewPdf(pdf = samplePdf().pdf) {
	const run = await launchObsidian();
	try {
		await run.page.evaluate(
			async ({ bytes, id }) => {
				const app = (window as any).app;
				app.plugins.plugins[id].settings.linkTemplatePreset = "compactQuote";
				app.plugins.plugins[id].settings.openHighlightsInLeftGroup = false;
				await app.vault.createBinary("review.pdf", Uint8Array.from(bytes).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("review.pdf"));
				app.workspace.setActiveLeaf(leaf, { focus: true });
				Reflect.set(window, "reviewPdfLeaf", leaf);
				activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
				const clipboard = activeWindow.navigator.clipboard;
				const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
				if (!descriptor?.configurable)
					throw new Error("Cannot intercept the fixture clipboard");
				Object.defineProperty(clipboard, "writeText", {
					...descriptor,
					value: async (text: string) => Reflect.set(window, "pdfReviewOutput", text),
				});
			},
			{ bytes: Array.from(pdf), id: PLUGIN_ID }
		);
		await expect(run.page.locator(".hpp-pdf-toolbar")).toBeVisible();
		return run;
	} catch (error) {
		await run.close();
		throw error;
	}
}

test("review: PDF toolbar has one sidebar and one control row", async ({}, testInfo) => {
	const run = await openReviewPdf();
	const page = run.page;
	try {
		const toolbar = page.locator(".hpp-pdf-toolbar");
		await expect(
			toolbar.locator('[data-action="pdf-thumbnails"], [data-action="pdf-outline"]')
		).toHaveCount(0);
		await expect(toolbar.locator(".pdf-toolbar")).toHaveCount(1);
		await expect(page.locator(".pdf-toolbar:not(.pdf-findbar)")).toHaveCount(1);
		await toolbar.evaluate((element) => {
			element.style.width = "1100px";
		});
		await expect(toolbar.locator(".pdf-page-input")).toBeVisible();
		await expect(toolbar.locator('[aria-label="Zoom out"] .lucide-minus')).toBeVisible();
		await expect(toolbar.locator('[aria-label="Zoom in"] .lucide-plus')).toBeVisible();
		for (const width of [720, 480]) {
			await toolbar.evaluate((element, width) => {
				element.style.width = `${width}px`;
			}, width);
			expect((await toolbar.boundingBox())!.height).toBeLessThanOrEqual(40);
			await toolbar.screenshot({ path: testInfo.outputPath(`toolbar-${width}.png`) });
		}
		await toolbar.evaluate((element) => {
			element.style.width = "1100px";
		});
		const format = toolbar.locator('[data-action="pdf-format"]');
		await expect(format).toHaveText("Compact quote");
		await format.click();
		await expect(page.locator(".menu-item.is-label").filter({ hasText: /^Links$/ })).toBeVisible();
		await expect(page.locator(".menu-item.is-label").filter({ hasText: /^Link format$/ })).toBeVisible();
		await expect(page.locator(".menu-item").filter({ hasText: /^Page link$/ })).toBeVisible();
		await expect(page.locator(".menu-item").filter({ hasText: /^View link$/ })).toBeVisible();
		await expect(page.locator(".menu").getByText("Inline link", { exact: true })).toBeVisible();
		await expect(page.locator(".menu .hpp-menu-example").first()).toBeVisible();
		await page.keyboard.press("Escape");
		await toolbar.locator('[aria-label="Sidebar options"]').click();
		await page
			.locator(".menu-item")
			.filter({ hasText: /^Thumbnails$/ })
			.click();
		await expect(
			page.locator('.pdf-sidebar-container[data-view="1"] .pdf-thumbnail-view')
		).toBeVisible();
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("review: PDF wheel scrolling does not scan the document for a selection palette", async () => {
	const run = await openReviewPdf(buildSyntheticPdf(Array.from({ length: 12 }, (_, index) => [
		{ text: `Page ${index + 1}`, x: 72, y: 700, size: 14 },
	])));
	try {
		const scroller = run.page.locator(".pdf-viewer-container");
		const line = scroller.locator('.page[data-page-number="1"] .textLayer span').getByText("Page 1", { exact: true });
		await expect(line).toBeVisible();
		const text = (await line.boundingBox())!;
		await run.page.mouse.move(text.x + 1, text.y + text.height / 2);
		await run.page.mouse.down();
		await run.page.mouse.move(text.x + text.width - 1, text.y + text.height / 2, { steps: 8 });
		await run.page.mouse.up();
		const palette = run.page.locator(".hpp-pdf-copy-palette");
		await expect(palette).toBeVisible();
		await run.page.mouse.wheel(0, 100);
		await expect(palette).toHaveCount(0);
		await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		const start = await scroller.evaluate((element) => element.scrollTop);
		const bounds = (await scroller.boundingBox())!;
		await run.page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		await scroller.evaluate((element) => {
			const doc = element.ownerDocument;
			const queryAll = doc.querySelectorAll.bind(doc);
			let scans = 0;
			doc.querySelectorAll = (selector: string) => {
				if (selector === ".hpp-pdf-copy-palette") scans++;
				return queryAll(selector);
			};
			element.addEventListener("scroll", () => {
				element.setAttribute("data-palette-scans", String(scans));
			}, { passive: true });
		});
		for (let move = 0; move < 3; move++) await run.page.mouse.wheel(0, 850);
		await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(start + 2000);
		await expect(scroller).toHaveAttribute("data-palette-scans", /\d+/);
		expect(await scroller.getAttribute("data-palette-scans"), "wheel and scroll must not search the document for the palette").toBe("0");
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("review: copying an existing PDF annotation obeys the toolbar format", async () => {
	const run = await openReviewPdf();
	const page = run.page;
	try {
		await openLinkFormatMenu(page);
		await page.locator(".menu").getByText("Inline link", { exact: true }).click();
		await expect(page.locator('[data-action="pdf-format"]')).toHaveText("Inline link");
		const annotation = page.locator(
			'.pdf-viewer-container .page[data-page-number="2"] .highlightAnnotation'
		);
		await annotation.scrollIntoViewIfNeeded();
		await annotation.click({ force: true });
		const actions = page.getByRole("toolbar", { name: "Highlight actions" });
		await expect(actions).toBeVisible();
		await expect(actions.getByRole("button", { name: "Add note" })).toBeVisible();
		await actions.getByRole("button", { name: "Copy highlight link", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => Reflect.get(window, "pdfReviewOutput")))
			.toMatch(/^\[\[review\.pdf#page=2&annotation=[^|]+\|HIGHLIGHTED/);
		await expect(actions, "copying a PDF highlight link dismisses its toolbar").toBeHidden({ timeout: 2000 });
		await openLinkFormatMenu(page);
		await page.locator(".menu").getByText("Compact quote", { exact: true }).click();
		await page.locator('.hpp-pdf-toolbar [data-highlight-color="pink"]').click();
		await annotation.click({ force: true });
		await actions.getByRole("button", { name: "Copy highlight link", exact: true }).click();
		await expect
			.poll(() => page.evaluate(() => Reflect.get(window, "pdfReviewOutput")))
			.toMatch(/^> HIGHLIGHTED/);
		await page.keyboard.press("Escape");
		await expect(actions).toBeHidden();
		await annotation.click({ button: "right", force: true });
		const menu = page.locator(".menu").filter({ hasText: "Delete highlight" });
		await expect(menu.getByText("Copy highlight link", { exact: true })).toBeVisible();
		await expect(menu.getByText("Copy text", { exact: true })).toBeVisible();
		await menu.getByText("Copy link as…", { exact: true }).click();
		await page.locator(".menu").getByText("Inline link", { exact: true }).click();
		await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfReviewOutput")))
			.toMatch(/^\[\[review\.pdf#page=2&annotation=[^|]+\|HIGHLIGHTED/);
		await annotation.click({ button: "right", force: true });
		await menu.getByText("Delete highlight", { exact: true }).click();
		await expect(page.getByText("Enable Direct PDF editing on desktop to delete PDF annotations.")).toBeVisible();
		await expect(annotation).toBeAttached();

		const note = page.locator('.hpp-pdf-toolbar [data-action="pdf-note"]');
		await note.click();
		await expect(note).toHaveAttribute("aria-pressed", "false");
		await expect(page.getByText("Enable Direct PDF editing on desktop to add a PDF note.")).toBeVisible();
		await expect(annotation).toBeAttached();
		await page.keyboard.press("Escape");
		await expect(actions).toBeHidden();
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("review: PDF rectangle embeds honor native image width syntax", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("review.pdf", Uint8Array.from(bytes).buffer);
			const note = await app.vault.create(
				"Crops.md",
				"![[review.pdf#page=2&rect=60,180,540,420|240]]"
			);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(note, { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, Array.from(samplePdf().pdf));
		const crop = page.locator(".markdown-preview-view .commons-pdf-rect-canvas");
		await expect(crop).toBeVisible({ timeout: 15000 });
		await expect(crop).toHaveCSS("width", "240px");
		await expect(crop).toHaveCSS("height", "120px");
	} finally {
		await run.close();
	}
});

test("review: reveal current page selects the nearest native outline entry", async () => {
	const pdf = buildSyntheticPdf(
		[
			[{ text: "FIRST", x: 72, y: 700, size: 14 }],
			[{ text: "SECOND", x: 72, y: 700, size: 14 }],
		],
		{},
		[1, 1, 1],
		842,
		{
			outline: { title: "Chapter Two", page: 2, child: { title: "Section Two", page: 2 } },
		}
	);
	const run = await openReviewPdf(pdf);
	try {
		await expect
			.poll(() =>
				run.page.evaluate(
					() =>
						Reflect.get(window, "reviewPdfLeaf").view.viewer.child.pdfViewer
							.pdfOutlineViewer.outline?.length ?? 0
				)
			)
			.toBe(1);
		await run.page.locator('[aria-label="Sidebar options"]').click({ timeout: 5000 });
		await run.page
			.locator(".menu-item")
			.filter({ hasText: /^Table of contents$/ })
			.click({ timeout: 5000 });
		await expect(run.page.locator(".pdf-outline-view .tree-item-self.mod-active")).toHaveText(
			/Chapter Two/
		);
		await expect(
			run.page.locator(".pdf-outline-view .tree-item-self.mod-active")
		).toBeVisible();
		expect(
			await run.page.evaluate(
				() =>
					Reflect.get(window, "reviewPdfLeaf").view.viewer.child.pdfViewer.pdfViewer
						.currentPageNumber
			)
		).toBe(1);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

test("review: opening a written-highlight preview settles page width before a sustained flash", async () => {
	const pdf = buildSyntheticPdf(
		[
			[{ text: "FIRST", x: 72, y: 700, size: 14 }],
			[{ text: "TARGET HIGHLIGHT", x: 72, y: 600, size: 14 }],
			[{ text: "THIRD", x: 72, y: 700, size: 14 }],
		],
		{ 2: [{ rect: [60, 588, 350, 612], quad: [60, 612, 350, 612, 60, 588, 350, 588], color: [0, 1, 0] }] },
		[1, 1, 1], 842, {
			outline: { title: "Target chapter", page: 2 },
			pageGeometry: { 2: { cropBox: [0, 0, 594.956, 842] } },
		}
	);
	const run = await openReviewPdf(pdf);
	try {
		const id = await run.page.evaluate(async () => {
			const leaf = Reflect.get(window, "reviewPdfLeaf");
			const viewer = leaf.view.viewer.child.pdfViewer.pdfViewer;
			viewer.currentScaleValue = "page-width";
			viewer.currentPageNumber = 2;
			const annotations = await (await viewer.pdfDocument.getPage(2)).getAnnotations();
			return annotations.find((item: { subtype: string }) => item.subtype === "Highlight").id as string;
		});
		await expect(run.page.locator(`section[data-annotation-id="${id}"]`)).toBeVisible();
		await run.page.evaluate(() => {
			Reflect.get(window, "reviewPdfLeaf").view.viewer.child.pdfViewer.pdfViewer.currentPageNumber = 3;
		});
		await run.page.waitForFunction(() => Reflect.get(window, "reviewPdfLeaf").view.viewer.child.pdfViewer.pdfViewer.getPageView(2).renderingState === 3);
		await run.page.locator('[aria-label="Sidebar options"]').click();
		await run.page.locator(".menu-item").filter({ hasText: /^Table of contents$/ }).click();
		await run.page.evaluate(async (id) => {
			const app = (window as any).app;
			const note = await app.vault.create("Preview arrival.md", `[[review.pdf#page=2&annotation=${id}|Written highlight]]`);
			const source = app.workspace.getLeaf("tab");
			await source.openFile(note, { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(source, { focus: true });
		}, id);
		await run.page.locator('.markdown-preview-view a.internal-link').hover();
		await run.page.keyboard.down("Control");
		const popup = run.page.locator(".popover.hover-popover.commons-pdf-preview-enhanced");
		await expect(popup.locator(".commons-target-outline")).toHaveCount(1, { timeout: 15000 });
		await run.page.evaluate((id) => {
			const leaf = Reflect.get(window, "reviewPdfLeaf");
			const samples: { time: number; center: number | null; opacity: number }[] = [];
			const start = performance.now();
			const sample = () => {
				const scroller = leaf.view.containerEl.querySelector(".pdf-viewer-container");
				const bounds = scroller?.getBoundingClientRect();
				if (bounds?.width > 0) {
					const target = scroller.querySelector(`section[data-annotation-id="${id}"]`)?.getBoundingClientRect();
					const flash = scroller.querySelector(".commons-pdf-link-flash");
					samples.push({
						time: performance.now() - start,
						center: target?.height ? (target.top + target.bottom - bounds.top - bounds.bottom) / 2 : null,
						opacity: flash ? Number(getComputedStyle(flash).opacity) : 0,
					});
				}
				if (performance.now() - start < 2600) requestAnimationFrame(sample);
			};
			Reflect.set(window, "writtenHighlightArrival", samples);
			requestAnimationFrame(sample);
		}, id);
		await popup.locator(".commons-preview-open").click();
		await run.page.keyboard.up("Control");
		await run.page.waitForTimeout(2800);
		const samples = await run.page.evaluate(() => Reflect.get(window, "writtenHighlightArrival") as { time: number; center: number | null; opacity: number }[]);
		const first = samples.findIndex((sample) => sample.opacity > 0);
		expect(first, "the destination must visibly flash").toBeGreaterThanOrEqual(0);
		const arrival = samples.slice(first);
		expect(arrival.every((sample) => sample.center !== null && Math.abs(sample.center) < 8), "the linked highlight must not move again after its first flash").toBe(true);
		const strong = arrival.filter((sample) => sample.opacity >= 0.95);
		expect(strong.length).toBeGreaterThan(1);
		expect(strong[strong.length - 1].time - strong[0].time, "the visible flash must remain strong for at least 1.1 seconds").toBeGreaterThanOrEqual(1100);
		expect(arrival[arrival.length - 1].opacity).toBe(0);
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});

for (const kind of ["annotation", "position"] as const) {
	test(`review: a source ${kind} link arrives in one scroll and reuses the PDF tab`, async () => {
		const run = await openReviewPdf();
		try {
			await run.page.evaluate(async (kind) => {
				const app = (window as any).app;
				const leaf = Reflect.get(window, "reviewPdfLeaf");
				const child = leaf.view.viewer.child;
				const annotations = await (
					await child.pdfViewer.pdfDocument.getPage(2)
				).getAnnotations();
				const id = annotations.find(
					(item: { subtype: string }) => item.subtype === "Highlight"
				).id;
				const destination = kind === "annotation" ? `annotation=${id}` : "offset=0,650";
				const note = await app.vault.create(
					"Arrival.md",
					`[[review.pdf#page=2&${destination}|Visit target]]`
				);
				const source = app.workspace.getLeaf("tab");
				await source.openFile(note, { state: { mode: "preview" } });
				app.workspace.setActiveLeaf(source, { focus: true });
				const scroller = leaf.view.contentEl.querySelector(".pdf-viewer-container");
				const samples: number[] = [];
				Reflect.set(window, "pdfArrivalScrolls", samples);
				scroller.addEventListener("scroll", () => {
					const section = leaf.view.contentEl.querySelector(
						`section[data-annotation-id="${id}"]`
					);
					if (!section || !scroller.clientHeight) return;
					const target = section.getBoundingClientRect();
					const bounds = scroller.getBoundingClientRect();
					samples.push((target.top + target.bottom - bounds.top - bounds.bottom) / 2);
				});
			}, kind);
			await run.page
				.locator('.markdown-preview-view a.internal-link[data-href^="review.pdf#"]')
				.click();
			if (kind === "annotation")
				await expect(run.page.locator(".commons-pdf-link-flash")).toBeVisible();
			else
				await expect
					.poll(() =>
						run.page.evaluate(() => {
							const view = Reflect.get(window, "reviewPdfLeaf").view;
							const scroller = view.contentEl.querySelector(".pdf-viewer-container");
							const page = view.viewer.child.pdfViewer.pdfViewer.getPageView(1);
							const y =
								(page.viewport.convertToViewportPoint(0, 650)[1] *
									page.div.clientHeight) /
								page.viewport.height;
							return Math.abs(
								page.div.getBoundingClientRect().top +
									page.div.clientTop +
									y -
									scroller.getBoundingClientRect().top -
									scroller.clientTop
							);
						})
					)
					.toBeLessThan(3);
			await expect
				.poll(() =>
					run.page.evaluate(
						() => Reflect.get(window, "pdfArrivalScrolls").length as number
					)
				)
				.toBeGreaterThan(0);
			const samples = await run.page.evaluate(
				() => Reflect.get(window, "pdfArrivalScrolls") as number[]
			);
			expect(samples.length).toBeGreaterThan(0);
			expect(
				samples.every((distance) => Math.abs(distance - samples[samples.length - 1]) < 8),
				JSON.stringify(samples)
			).toBe(true);
			if (kind === "annotation")
				expect(Math.abs(samples[samples.length - 1])).toBeLessThan(8);
			expect(
				await run.page.evaluate(
					() => (window as any).app.workspace.getLeavesOfType("pdf").length
				)
			).toBe(1);
		} finally {
			await run.close();
		}

		expect(run.errors).toEqual([]);
	});
}

test("review: an unopened PDF selection arrives without an intermediate page jump", async () => {
	const run = await launchObsidian();
	try {
		await run.page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("cold.pdf", Uint8Array.from(bytes).buffer);
			const note = await app.vault.create(
				"Cold.md",
				"[[cold.pdf#page=2&selection=2,0,2,20|Cold target]]"
			);
			const source = app.workspace.getLeaf("tab");
			await source.openFile(note, { state: { mode: "preview" } });
			app.workspace.setActiveLeaf(source, { focus: true });
			const samples: (number | null)[] = [];
			Reflect.set(window, "pdfColdArrivals", samples);
			const hooked = new WeakSet<Element>();
			const observe = () => {
				for (const scroller of document.querySelectorAll<HTMLElement>(
					".pdf-viewer-container"
				)) {
					if (hooked.has(scroller)) continue;
					hooked.add(scroller);
					scroller.addEventListener("scroll", () => {
						if (scroller.scrollTop < 2) return;
						const target = scroller.querySelector(
							'.page[data-page-number="2"] .highlightAnnotation'
						);
						const rect = target?.getBoundingClientRect();
						const bounds = scroller.getBoundingClientRect();
						samples.push(
							rect?.height
								? (rect.top + rect.bottom - bounds.top - bounds.bottom) / 2
								: null
						);
					});
				}
			};
			const observer = new MutationObserver(observe);
			observer.observe(app.workspace.containerEl, { childList: true, subtree: true });
			Reflect.set(window, "pdfColdObserver", observer);
			observe();
		}, Array.from(samplePdf().pdf));
		await run.page
			.locator('.markdown-preview-view a.internal-link[data-href^="cold.pdf#"]')
			.click();
		await expect(run.page.locator(".commons-pdf-link-flash")).toBeVisible();
		await expect
			.poll(() =>
				run.page.evaluate(() => Reflect.get(window, "pdfColdArrivals").length as number)
			)
			.toBeGreaterThan(0);
		const samples = await run.page.evaluate(
			() => Reflect.get(window, "pdfColdArrivals") as (number | null)[]
		);
		// Obsidian's own selection must survive, without moving the arrived view.
		await expect(run.page.locator('.page[data-page-number="2"] .textLayer .mod-focused').first()).not.toBeEmpty();
		expect(samples.length).toBeGreaterThan(0);
		expect(
			samples.every(
				(value) =>
					value !== null &&
					Math.abs(value - (samples[samples.length - 1] ?? Infinity)) < 8
			),
			JSON.stringify(samples)
		).toBe(true);
	} finally {
		try {
			await run.page.evaluate(() => Reflect.get(window, "pdfColdObserver")?.disconnect());
		} finally {
			await run.close();
		}
	}
	expect(run.errors).toEqual([]);
});
