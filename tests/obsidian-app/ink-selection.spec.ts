import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, PDFName, PDFString } from "../../../obsidian-commons/node_modules/@cantoo/pdf-lib";
import { applyPdfInkOps, createPdfTextNote, readPdfInkRecords } from "commons/pdf/direct-edit";
import { launchObsidian } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { isDarkInk, sampleScreenPatch } from "./screen-pixels";

type Point = { x: number; y: number };
type Line = Array<[number, number]>;

// The lower loop encloses paper; the upper-right corner is open to the page.
const LOOP_AND_TAIL: Line[] = [
	Array.from({ length: 31 }, (_, i) => [100, 200 + i * 5] as [number, number]),
	Array.from({ length: 31 }, (_, i) => [100 + i * 6, 350] as [number, number]),
	Array.from({ length: 21 }, (_, i) => [100 + i * 5, 280] as [number, number]),
	Array.from({ length: 15 }, (_, i) => [200, 280 + i * 5] as [number, number]),
];
const INSIDE_LOOP = { x: 150, y: 315 };
const EMPTY_CORNER = { x: 230, y: 230 };

async function open(page: Page, path: string): Promise<void> {
	await page.evaluate(async (path) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(app.vault.getFileByPath(path));
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, path);
}

async function createPdf(page: Page, path: string, bytes: Uint8Array): Promise<void> {
	await page.evaluate(async ({ path, bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary(path, Uint8Array.from(bytes).buffer);
		app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
	}, { path, bytes: Array.from(bytes) });
	await open(page, path);
}

async function diskBytes(page: Page, path: string): Promise<Uint8Array> {
	return Uint8Array.from(await page.evaluate(async (path) => {
		const app = (window as any).app;
		return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath(path))));
	}, path));
}

async function penStroke(page: Page, points: Point[]): Promise<void> {
	const client = await page.context().newCDPSession(page);
	const send = (type: string, point: Point, buttons: number) => client.send("Input.dispatchMouseEvent", {
		type: type as never, x: point.x, y: point.y, button: "left", buttons, clickCount: 1, pointerType: "pen", force: buttons ? 0.55 : 0,
	});
	try {
		await send("mousePressed", points[0], 1);
		for (const point of points.slice(1)) await send("mouseMoved", point, 1);
		await send("mouseReleased", points[points.length - 1], 0);
	} finally {
		await client.detach().catch(() => {});
	}
}

async function mouseDrag(page: Page, start: Point, end: Point): Promise<void> {
	const client = await page.context().newCDPSession(page);
	const send = (type: string, point: Point, buttons: number) => client.send("Input.dispatchMouseEvent", {
		type: type as never, x: point.x, y: point.y, button: "left", buttons, clickCount: 1, pointerType: "mouse",
	});
	try {
		await send("mouseMoved", start, 0);
		await send("mousePressed", start, 1);
		for (let step = 1; step <= 12; step++) {
			await send("mouseMoved", {
				x: start.x + (end.x - start.x) * step / 12,
				y: start.y + (end.y - start.y) * step / 12,
			}, 1);
		}
		await send("mouseReleased", end, 0);
	} finally {
		await client.detach().catch(() => {});
	}
}

const at = (origin: Point, point: { x: number; y: number }): Point => ({ x: origin.x + point.x, y: origin.y + point.y });

/** Pixels in a patch that are neither paper nor ink: a selection tint or border. */
async function tinted(page: Page, point: Point, radius = 3): Promise<number> {
	return (await sampleScreenPatch(page, point, radius))
		.filter((pixel) => !isDarkInk(pixel) && Math.min(...pixel) < 253).length;
}

async function pdfPageOrigin(page: Page): Promise<Point> {
	const box = await page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox();
	return { x: box!.x, y: box!.y };
}

function inkState(page: Page, kind: "pdf" | "html"): Promise<{ strokes: number; selected: number }> {
	return page.evaluate((kind) => {
		const app = (window as any).app;
		const session = kind === "html" ? app.workspace.activeLeaf.view.htmlInk
			: [...app.plugins.plugins["html-plus-plus"].pdfInkSessions.values()][0]?.session;
		return { strokes: session?.editor.strokes.size ?? -1, selected: session?.editor.selection.size ?? -1 };
	}, kind);
}

async function expectPolygonSelection(page: Page, origin: Point): Promise<void> {
	await expect.poll(() => tinted(page, at(origin, { x: 103, y: 260 })), { message: "selection tint beside the ink" }).toBeGreaterThan(0);
	await page.waitForTimeout(800);
	expect(await tinted(page, at(origin, EMPTY_CORNER)), "no oval or box fill in the empty corner of the drawing").toBe(0);
	await expect(page.locator(".hpp-saved-highlight-actions:visible, .hpp-ink-selection-bar:visible"), "exactly one selection toolbar").toHaveCount(1);
	await expect(page.locator(".notice", { hasText: "could not" })).toHaveCount(0);
}

function withAppNames(bytes: Uint8Array): Promise<Uint8Array> {
	return PDFDocument.load(bytes).then((pdf) => {
		let index = 0;
		for (const ref of pdf.getPage(0).node.Annots()!.asArray()) {
			const annotation = pdf.context.lookup(ref) as any;
			if (annotation.get(PDFName.of("Subtype")) !== PDFName.of("Ink")) continue;
			// One foreign UUID and one stale object number, both seen in real files.
			annotation.set(PDFName.of("NM"), PDFString.of(index++ ? "9999R" : "d9cbee03-2dea-4e07-b7f8-60986e693cbe"));
			annotation.delete(PDFName.of("HTMLPlusPlusAppearance"));
			annotation.delete(PDFName.of("AP"));
		}
		return pdf.save({ useObjectStreams: false });
	});
}

test("saved PDF ink from another app selects with one polygon and one toolbar, links by object ID and deletes with Delete", async () => {
	const run = await launchObsidian();
	try {
		const base = buildSyntheticPdf([[{ text: "A page with saved ink", size: 14, x: 72, y: 800 }]]);
		const added = await applyPdfInkOps(base, [{ kind: "add", strokes: [
			{ key: "v", page: 1, lines: [[{ x: 100, y: 600 }, { x: 100, y: 500 }]], color: [0, 0.1, 0.4], width: 2 },
			{ key: "h", page: 1, lines: [[{ x: 100, y: 500 }, { x: 220, y: 500 }]], color: [0, 0.1, 0.4], width: 2 },
		] }]);
		await createPdf(run.page, "foreign.pdf", await withAppNames(added.bytes));
		await run.page.waitForTimeout(2000);
		const geometry = await run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			const pageEl = view.contentEl.querySelector(".page[data-page-number='1']");
			const viewport = view.viewer.child.pdfViewer.pdfViewer.getPageView(0).viewport;
			const rect = pageEl.getBoundingClientRect();
			const scale = rect.width / viewport.width;
			const map = (x: number, y: number) => {
				const [vx, vy] = viewport.convertToViewportPoint(x, y);
				return { x: rect.left + vx * scale, y: rect.top + vy * scale };
			};
			return { onStroke: map(100, 550), corner: map(180, 570), beside: map(101.5, 550) };
		});
		await run.page.mouse.click(geometry.onStroke.x, geometry.onStroke.y);
		await expect.poll(() => inkState(run.page, "pdf")).toEqual({ strokes: 2, selected: 2 });
		await run.page.waitForTimeout(1500);
		await expect(run.page.locator(".notice", { hasText: "could not" })).toHaveCount(0);
		await expect(run.page.locator(".hpp-saved-highlight-actions:visible, .hpp-ink-selection-bar:visible"), "exactly one selection toolbar").toHaveCount(1);
		expect(await tinted(run.page, geometry.corner), "no oval or box fill in the empty corner").toBe(0);
		expect(await tinted(run.page, geometry.beside, 4), "selection tint beside the ink").toBeGreaterThan(0);

		await run.page.evaluate(() => navigator.clipboard.writeText(""));
		await run.page.locator(".hpp-ink-selection-bar [data-action='ink-copy-link']").click();
		await expect.poll(() => run.page.evaluate(() => navigator.clipboard.readText())).toMatch(/annotation=\d+R/);
		const link = decodeURIComponent(await run.page.evaluate(() => navigator.clipboard.readText()));
		expect(link).not.toContain("d9cbee03");
		expect(link).not.toContain("9999R");

		await run.page.keyboard.press("Delete");
		await expect.poll(() => inkState(run.page, "pdf")).toEqual({ strokes: 0, selected: 0 });
		await expect.poll(async () => (await readPdfInkRecords(await diskBytes(run.page, "foreign.pdf"))).length).toBe(0);
	} finally {
		await run.close();
	}
});

for (const kind of ["pdf", "html"] as const) {
	test(`new ${kind} ink selects with a solid polygon and Backspace deletes it`, async () => {
		const run = await launchObsidian();
		try {
			const noteTab = run.page.locator(".workspace-tab-header").filter({ hasText: "Ink link destination" });
			await run.page.evaluate(async () => {
				const app = (window as any).app;
				const note = await app.vault.create("Ink link destination.md", "Paste a drawing link here.");
				await app.workspace.getLeaf("tab").openFile(note);
				const drawing = app.workspace.getLeaf("tab");
				app.workspace.setActiveLeaf(drawing, { focus: true });
			});
			let origin: Point;
			if (kind === "html") {
				await run.page.evaluate(async () => {
					await (window as any).app.vault.create("select.html", "<!doctype html><html><body style='margin:0;background:#fff'><div style='height:1200px'></div></body></html>");
				});
				await open(run.page, "select.html");
				await run.page.waitForFunction(() => !!(window as any).app.workspace.activeLeaf?.view?.htmlInk);
				origin = await run.page.evaluate(() => {
					const rect = (window as any).app.workspace.activeLeaf.view.frame.getBoundingClientRect();
					return { x: rect.left, y: rect.top };
				});
			} else {
				await createPdf(run.page, "select.pdf", buildSyntheticPdf([[{ text: "A page to ink", size: 14, x: 72, y: 800 }]]));
				await run.page.waitForTimeout(2000);
				origin = await pdfPageOrigin(run.page);
			}
			await activateAnnotationTool(run.page, "ink-pen-black");
			for (const line of LOOP_AND_TAIL) await penStroke(run.page, line.map(([x, y]) => at(origin, { x, y })));
			await expect.poll(() => inkState(run.page, kind).then((state) => state.strokes)).toBe(4);
			await run.page.waitForTimeout(2500);
			await activateAnnotationTool(run.page, kind === "pdf" ? "pdf-pointer" : "pointer");
			const interior = at(origin, INSIDE_LOOP);
			expect(await tinted(run.page, interior), "the loop contains white paper before selection").toBe(0);
			await run.page.mouse.click(origin.x + 100, origin.y + 260);
			await expect.poll(() => inkState(run.page, kind)).toEqual({ strokes: 4, selected: 4 });
			await expectPolygonSelection(run.page, origin);
			expect(await tinted(run.page, interior), "selection tint fills the enclosed ink loop").toBe(49);
			const actions = run.page.getByRole("toolbar", { name: "Drawing actions" });
			const drawingTab = run.page.locator('.workspace-tab-header[aria-label="select"]');
			if (kind === "pdf") {
				await run.page.evaluate(async () => {
					const app = (window as any).app;
					const doc = app.vault.getFileByPath("select.pdf");
					const second = await app.vault.createBinary("second-drawing.pdf", await app.vault.readBinary(doc));
					const leaf = app.workspace.getLeaf("tab");
					await leaf.openFile(second);
					app.workspace.setActiveLeaf(leaf, { focus: true });
				});
				await expect.poll(() => run.page.evaluate(() => {
					const app = (window as any).app;
					return app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf)?.session.editor.strokes.size;
				})).toBe(4);
				const second = await pdfPageOrigin(run.page);
				await run.page.mouse.click(second.x + 100, second.y + 260);
				const selectStrokes = actions.last().getByRole("button", { name: "Select strokes" });
				await selectStrokes.click();
				await expect(selectStrokes).toHaveAttribute("aria-pressed", "true");
				await expect.soft(actions, "Select strokes shows only the active PDF drawing toolbar").toHaveCount(1, { timeout: 2000 });
				await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.detach());
				await drawingTab.click();
				await run.page.mouse.click(origin.x + 100, origin.y + 260);
				await expect(actions).toBeVisible();
			}
			await noteTab.click();
			await expect(run.page.locator(".workspace-leaf.mod-active .view-content")).toContainText("Paste a drawing link here.");
			await expect.soft(actions, "drawing toolbar closes when switching tabs independently of copy").toBeHidden({ timeout: 2000 });
			await drawingTab.click();
			await run.page.mouse.click(origin.x + 100, origin.y + 260);
			await expect(actions).toBeVisible();
			await run.page.evaluate(() => navigator.clipboard.writeText(""));
			await actions.getByRole("button", { name: "Copy drawing link" }).click();
			await expect.poll(() => run.page.evaluate(() => navigator.clipboard.readText())).toMatch(kind === "pdf" ? /#page=1&annotation=\d+R/ : /#ink=/);
			await expect.soft(actions, "successful Copy link closes the drawing toolbar").toBeHidden({ timeout: 2000 });
			await noteTab.click();
			await expect(run.page.locator(".workspace-leaf.mod-active .view-content")).toContainText("Paste a drawing link here.");
			await expect.soft(actions, "copied drawing toolbar never floats above Markdown").toBeHidden({ timeout: 2000 });
			await drawingTab.click();
			await run.page.mouse.click(origin.x + 100, origin.y + 260);
			await expect(actions).toBeVisible();
			await run.page.keyboard.press("Backspace");
			await expect.poll(() => inkState(run.page, kind)).toEqual({ strokes: 0, selected: 0 });
			await expect.poll(() => tinted(run.page, at(origin, { x: 103, y: 260 }))).toBe(0);
		} finally {
			await run.close();
		}
	});
}

for (const kind of ["pdf", "html"] as const) {
	for (const gesture of ["mouse drag", "pen lasso"] as const) {
		for (const key of ["Delete", "Backspace"] as const) {
			test(`${kind} ${gesture} selects mixed pen and marker ink; ${key} deletes every selected stroke`, async () => {
				const run = await launchObsidian();
				const path = kind === "html" ? "mixed-ink.html" : "mixed-ink.pdf";
				try {
					let origin: Point;
					if (kind === "html") {
						await run.page.evaluate(async () => {
							await (window as any).app.vault.create("mixed-ink.html", "<!doctype html><html><body style='margin:0;background:#fff'><div style='height:1200px'></div></body></html>");
						});
						await open(run.page, path);
						await run.page.waitForFunction(() => !!(window as any).app.workspace.activeLeaf?.view?.htmlInk);
						const frame = await run.page.locator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)").boundingBox();
						if (!frame) throw new Error("The HTML ink surface is not visible.");
						origin = { x: frame.x, y: frame.y };
					} else {
						await createPdf(run.page, path, buildSyntheticPdf([[{ text: "Mixed ink selection", size: 14, x: 72, y: 800 }]]));
						await run.page.waitForTimeout(1000);
						origin = await pdfPageOrigin(run.page);
					}

					await activateAnnotationTool(run.page, "ink-pen-black");
					await penStroke(run.page, [{ x: origin.x + 100, y: origin.y + 220 }, { x: origin.x + 210, y: origin.y + 220 }]);
					await activateAnnotationTool(run.page, "ink-marker");
					await penStroke(run.page, [{ x: origin.x + 100, y: origin.y + 280 }, { x: origin.x + 210, y: origin.y + 280 }]);
					await expect.poll(() => inkState(run.page, kind).then((state) => state.strokes)).toBe(2);
					await run.page.waitForTimeout(2500);

					const pathPoints = [
						{ x: origin.x + 50, y: origin.y + 170 },
						{ x: origin.x + 260, y: origin.y + 170 },
						{ x: origin.x + 260, y: origin.y + 330 },
						{ x: origin.x + 50, y: origin.y + 330 },
						{ x: origin.x + 50, y: origin.y + 170 },
					];
					if (gesture === "pen lasso") {
						await activateAnnotationTool(run.page, "ink-lasso");
						await penStroke(run.page, pathPoints);
					} else {
						await activateAnnotationTool(run.page, kind === "pdf" ? "pdf-pointer" : "pointer");
						await mouseDrag(run.page, pathPoints[0], pathPoints[2]);
					}

					await expect.poll(() => inkState(run.page, kind), { message: `${gesture} selects both pen and marker strokes` })
						.toEqual({ strokes: 2, selected: 2 });
					await run.page.keyboard.press(key);
					await expect.poll(() => inkState(run.page, kind)).toEqual({ strokes: 0, selected: 0 });
					if (kind === "html") {
						await run.page.evaluate(async () => await (window as any).app.workspace.activeLeaf.view.htmlInk.flush());
						const saved = await run.page.evaluate(async (filePath) => {
							const app = (window as any).app;
							return app.vault.read(app.vault.getFileByPath(filePath));
						}, path);
						expect(saved).not.toContain("data-hpp-ink-id");
					} else {
						await run.page.evaluate(async () => {
							const session = [...(window as any).app.plugins.plugins["html-plus-plus"].pdfInkSessions.values()][0]?.session;
							await session?.flush();
						});
						expect(await readPdfInkRecords(await diskBytes(run.page, path))).toHaveLength(0);
					}
				} finally {
					await run.close();
				}
			});
		}
	}
}

test("an open PDF note paints above ink", async () => {
	const run = await launchObsidian();
	try {
		const base = buildSyntheticPdf([[{ text: "A page with a note over ink", size: 14, x: 72, y: 800 }]]);
		const inked = await applyPdfInkOps(base, [{ kind: "add", strokes: Array.from({ length: 30 }, (_, i) => (
			{ key: `s${i}`, page: 1, lines: [[{ x: 100, y: 450 + i * 6 }, { x: 450, y: 450 + i * 6 }]], color: [0, 0, 0] as [number, number, number], width: 3 }
		)) }]);
		const noted = await createPdfTextNote(inked.bytes, {
			page: 1, point: [120, 640], contents: "Note above the ink", open: true, popupRect: [140, 460, 420, 620],
		});
		await createPdf(run.page, "note.pdf", noted.bytes);
		const card = run.page.locator(".workspace-leaf.mod-active .hpp-pdf-note:not([hidden]) .note");
		await expect(card).toBeVisible({ timeout: 15000 });
		await run.page.waitForTimeout(1500);
		const box = (await card.boundingBox())!;
		const column: Point[] = Array.from({ length: 40 }, (_, i) => ({ x: box.x + box.width * 0.8, y: box.y + box.height * 0.45 + i }));
		const pixels = await Promise.all(column.map((point) => sampleScreenPatch(run.page, point, 0)));
		expect(pixels.flat().filter(isDarkInk), "ink drawn across the note card").toHaveLength(0);
	} finally {
		await run.close();
	}
});
