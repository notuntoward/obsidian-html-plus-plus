import { expect, test, type Locator, type Page } from "@playwright/test";
import { INK_PENS } from "commons/ink";
import { createRequire } from "node:module";
import { buildAnnotationSubpath } from "../../../obsidian-commons/src/links/annotation";
import { buildPdfAnnotationSubpath } from "../../../obsidian-commons/src/pdf/pdf-plus-format";
import { launchObsidian } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { patchHasDarkInk, patchIsPageBackground, sampleScreenPatch } from "./screen-pixels";
import { applyPdfInkOps, readPdfInkRecords } from "commons/pdf/direct-edit";

async function open(page: Page, path: string, newLeaf = false): Promise<void> {
	await page.evaluate(async ({ path, newLeaf }) => {
		const app = (window as any).app;
		const old = app.workspace.activeLeaf;
		const leaf = newLeaf ? app.workspace.getLeaf(true) : app.workspace.getLeaf(false);
		await leaf.openFile(app.vault.getFileByPath(path));
		app.workspace.setActiveLeaf(leaf, { focus: true });
		if (newLeaf && old && old !== leaf) await old.detach();
	}, { path, newLeaf });
}

async function readVault(page: Page, path: string): Promise<string> {
	return page.evaluate(async (path) => {
		const app = (window as any).app;
		return app.vault.read(app.vault.getFileByPath(path));
	}, path);
}

async function readVaultBytes(page: Page, path: string): Promise<number[]> {
	return page.evaluate(async (path) => {
		const app = (window as any).app;
		return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath(path))));
	}, path);
}

async function openPdfVaultFile(page: Page, path: string, bytes: number[]): Promise<void> {
	await page.evaluate(async ({ path, bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary(path, Uint8Array.from(bytes).buffer);
		app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
		app.plugins.plugins["html-plus-plus"].refreshPdfRectangleActions?.();
	}, { path, bytes });
	await open(page, path);
}

function makePenClient(page: Page, origin: { x: number; y: number }) {
	return async (points: readonly [number, number][], pressure = 0.55): Promise<void> => {
		const client = await page.context().newCDPSession(page);
		try {
			const [start, ...rest] = points;
			await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: origin.x + start[0], y: origin.y + start[1], button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: pressure });
			for (const point of rest) {
				await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: origin.x + point[0], y: origin.y + point[1], button: "left", buttons: 1, pointerType: "pen", force: pressure });
				await page.waitForTimeout(4);
			}
			const last = points[points.length - 1];
			await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: origin.x + last[0], y: origin.y + last[1], button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
		} finally {
			await client.detach().catch(() => {});
		}
	};
}

async function touchTap(page: Page, point: { x: number; y: number }): Promise<void> {
	const client = await page.context().newCDPSession(page);
	try {
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} finally {
		await client.detach().catch(() => {});
	}
}

async function touchDrag(
	page: Page,
	contacts: ReadonlyArray<{ start: { x: number; y: number }; end: { x: number; y: number } }>,
	steps = 10,
	afterMove?: () => Promise<void>,
): Promise<void> {
	const client = await page.context().newCDPSession(page);
	try {
		const touchPoint = (index: number, progress: number) => {
			const contact = contacts[index];
			return {
				x: contact.start.x + (contact.end.x - contact.start.x) * progress,
				y: contact.start.y + (contact.end.y - contact.start.y) * progress,
				id: index + 1, radiusX: 25, radiusY: 25, force: 1,
			};
		};
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: contacts.map((_, index) => touchPoint(index, 0)) });
		for (let step = 1; step <= steps; step++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: contacts.map((_, index) => touchPoint(index, step / steps)) });
			await page.waitForTimeout(8);
			await afterMove?.();
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	} finally {
		await client.detach().catch(() => {});
	}
}

async function penEraserDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
	await page.evaluate(({ from, to }) => {
		const target = document.elementFromPoint(from.x, from.y);
		if (!(target instanceof Element)) throw new Error("No element under the eraser");
		const pointerId = 41;
		const fire = (type: string, x: number, y: number, buttons: number) => {
			target.dispatchEvent(new PointerEvent(type, {
				bubbles: true, cancelable: true, pointerId, pointerType: "pen", isPrimary: true,
				button: 0, buttons, clientX: x, clientY: y, pressure: 0.5,
			}));
		};
		fire("pointerdown", from.x, from.y, 1 | 32);
		for (let step = 1; step <= 6; step++) {
			fire("pointermove", from.x + (to.x - from.x) * step / 6, from.y + (to.y - from.y) * step / 6, 1 | 32);
		}
		fire("pointerup", to.x, to.y, 0);
	}, { from, to });
}

async function htmlStrokeScreenPoint(page: Page): Promise<{ x: number; y: number }> {
	return page.evaluate(() => {
		const view: any = (window as any).app.workspace.activeLeaf.view;
		const stroke = [...view.htmlInk.editor.strokes.values()][0] as any;
		const line = stroke.lines[0];
		const point = line[Math.floor(line.length / 2)];
		const frameRect = view.frame.getBoundingClientRect();
		const win = view.frame.contentWindow;
		return { x: frameRect.left + point.x - win.scrollX, y: frameRect.top + point.y - win.scrollY };
	});
}

function line(y: number): Array<[number, number]> {
	return Array.from({ length: 22 }, (_, index) => [50 + index * 4, y + Math.sin(index / 3) * 5]);
}

test("ink selection clears with a pen or touch gesture without changing the ink", async () => {
	const run = await launchObsidian();
	try {
		const html = `<!doctype html><html><body style="margin:40px;font:20px sans-serif"><p id="sample">A paragraph to annotate with pen ink</p><p id="sample2">Second line with more content.</p><div style="width:1600px;height:1200px"></div></body></html>`;
		await run.page.evaluate(async (html) => { await (window as any).app.vault.create("selection-clear.html", html); }, html);
		const frameBox = await (async () => {
			await open(run.page, "selection-clear.html");
			await run.page.waitForFunction(() => {
				const view: any = (window as any).app.workspace.activeLeaf?.view;
				return !!view?.frameReady && !!view.htmlInk;
			}, undefined, { timeout: 15000 });
			await activateAnnotationTool(run.page, "ink-pen-black");
			return run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.frame.getBoundingClientRect().toJSON());
		})();
		const pen = makePenClient(run.page, frameBox);
		await pen(line(55));
		await activateAnnotationTool(run.page, "ink-lasso");
		const lasso: Array<[number, number]> = [[20, 25], [200, 25], [220, 80], [200, 125], [60, 125], [20, 95], [20, 25]];
		await pen(lasso);
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return view.htmlInk.editor.selection.size;
		}), { timeout: 5000 }).toBe(1);
		const inkPoint = await htmlStrokeScreenPoint(run.page);
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, inkPoint))).toBe(true);

		// A single-finger touch tap outside the selection clears it without panning or erasing.
		await touchTap(run.page, { x: frameBox.x + 600, y: frameBox.y + 400 });
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return { selection: view.htmlInk.editor.selection.size, barHidden: (document.querySelector(".hpp-ink-selection-bar") as HTMLElement | null)?.hidden !== false };
		}), { timeout: 5000 }).toEqual({ selection: 0, barHidden: true });
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, inkPoint))).toBe(true);

		// The selection bar exposes a pen/touch clear action.
		await pen(lasso);
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return view.htmlInk.editor.selection.size;
		}), { timeout: 5000 }).toBe(1);
		const clear = run.page.locator(".hpp-ink-selection-bar [data-action='ink-deselect']");
		await expect(clear).toBeVisible();
		const clearBox = (await clear.boundingBox())!;
		await pen([[clearBox.x + clearBox.width / 2 - frameBox.x, clearBox.y + clearBox.height / 2 - frameBox.y]]);
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return view.htmlInk.editor.selection.size;
		}), { timeout: 5000 }).toBe(0);
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, inkPoint))).toBe(true);

		// PDF stored ink selection has the same touch/pen dismissal paths.
		const bytes = buildSyntheticPdf([[{ text: "A page to select ink on", size: 18, x: 72, y: 760 }]]);
		await openPdfVaultFile(run.page, "selection-clear.pdf", Array.from(bytes));
		await run.page.waitForTimeout(1600);
		await activateAnnotationTool(run.page, "ink-pen-black");
		let rect = (await run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox())!;
		const pdfPen = makePenClient(run.page, rect);
		await pdfPen(line(160));
		await activateAnnotationTool(run.page, "ink-lasso");
		await pdfPen([[30, 130], [180, 130], [190, 195], [40, 200], [30, 130]]);
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.editor.selection.size;
		}), { timeout: 5000 }).toBe(1);
		const pdfInkPoint = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			const stroke = [...session.editor.strokes.values()][0] as any;
			const line = stroke.lines[0];
			const point = line[Math.floor(line.length / 2)];
			const geometry = session.geometry(stroke.page);
			const viewport = geometry.viewport;
			const converted = viewport.convertToViewportPoint(point.x, point.y);
			return {
				x: geometry.pageLeft + converted[0] * geometry.pageWidth / viewport.width,
				y: geometry.pageTop + converted[1] * geometry.pageHeight / viewport.height,
			};
		});
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, pdfInkPoint))).toBe(true);
		await touchTap(run.page, { x: rect.x + 430, y: rect.y + 330 });
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return { selection: session.editor.selection.size, barHidden: (document.querySelector(".hpp-ink-selection-bar") as HTMLElement | null)?.hidden !== false };
		}), { timeout: 5000 }).toEqual({ selection: 0, barHidden: true });
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, pdfInkPoint))).toBe(true);
		await pdfPen([[30, 130], [180, 130], [190, 195], [40, 200], [30, 130]]);
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.editor.selection.size;
		}), { timeout: 5000 }).toBe(1);
		const pdfClear = run.page.locator(".hpp-ink-selection-bar [data-action='ink-deselect']");
		await expect(pdfClear).toBeVisible();
		const pdfClearBox = (await pdfClear.boundingBox())!;
		await pdfPen([[pdfClearBox.x + pdfClearBox.width / 2 - rect.x, pdfClearBox.y + pdfClearBox.height / 2 - rect.y]]);
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.editor.selection.size;
		}), { timeout: 5000 }).toBe(0);
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, pdfInkPoint))).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("single-finger and two-finger pan and zoom work in every tool including select", async () => {
	const run = await launchObsidian();
	try {
		const html = `<!doctype html><html><body style="margin:40px;font:20px sans-serif"><p>Scrollable content for touch navigation.</p><div style="width:1800px;height:1600px"></div></body></html>`;
		await run.page.evaluate(async (html) => { await (window as any).app.vault.create("touch-every-tool.html", html); }, html);
		await open(run.page, "touch-every-tool.html");
		await run.page.waitForFunction(() => {
			const view: any = (window as any).app.workspace.activeLeaf?.view;
			return !!view?.frameReady && !!view.htmlInk;
		}, undefined, { timeout: 15000 });
		const viewState = () => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			const win = view.frame.contentWindow;
			return { left: win.scrollX, top: win.scrollY, zoom: view.toolbarState.zoomPercent, tool: view.htmlInk.getTool(), strokes: view.htmlInk.editor.strokes.size };
		});
		expect(await viewState()).toMatchObject({ left: 0, top: 0, zoom: 100, tool: "select", strokes: 0 });
		const frameBox = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.frame.getBoundingClientRect().toJSON());
		const start = { x: frameBox.x + 420, y: frameBox.y + 360 };
		await touchDrag(run.page, [{ start, end: { x: start.x - 90, y: start.y - 70 } }]);
		await expect.poll(async () => (await viewState()).left, { timeout: 5000 }).toBeGreaterThan(10);
		let state = await viewState();
		expect(state.left).toBeGreaterThan(80);
		expect(state.left).toBeLessThan(105);
		expect(state.top).toBeGreaterThan(60);
		expect(state.top).toBeLessThan(85);

		await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.frame.contentWindow.scrollTo(0, 0));
		await touchDrag(run.page, [
			{ start: { x: start.x, y: start.y }, end: { x: start.x - 70, y: start.y - 50 } },
			{ start: { x: start.x + 100, y: start.y }, end: { x: start.x + 30, y: start.y - 50 } },
		]);
		state = await viewState();
		expect(state.left).toBeGreaterThan(60);
		expect(state.left).toBeLessThan(85);
		expect(state.top).toBeGreaterThan(40);
		expect(state.top).toBeLessThan(65);
		expect(state.zoom).toBe(100);

		await touchDrag(run.page, [
			{ start: { x: start.x - 40, y: start.y }, end: { x: start.x - 60, y: start.y } },
			{ start: { x: start.x + 40, y: start.y }, end: { x: start.x + 60, y: start.y } },
		]);
		await expect.poll(async () => (await viewState()).zoom, { timeout: 5000 }).toBeGreaterThan(140);
		state = await viewState();
		expect(state.zoom).toBeLessThan(160);
		expect(state.tool).toBe("select");
		expect(state.strokes).toBe(0);

		const pdfBytes = buildSyntheticPdf([
			[{ text: "First page for touch navigation", size: 18, x: 72, y: 760 }],
			[{ text: "Second page for touch navigation", size: 18, x: 72, y: 760 }],
		]);
		await openPdfVaultFile(run.page, "touch-every-tool.pdf", Array.from(pdfBytes));
		await run.page.waitForTimeout(1800);
		const scroller = (await run.page.locator(".workspace-leaf.mod-active .pdf-viewer-container").boundingBox())!;
		const cx = scroller.x + scroller.width / 2;
		const cy = scroller.y + scroller.height / 2;
		const pdfState = () => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			const sc = document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container") as HTMLElement;
			return { scale: session.callbacks.viewer()?.pdfViewer?.currentScale ?? 0, left: sc.scrollLeft, top: sc.scrollTop, tool: session.editor.getTool(), strokes: session.editor.strokes.size };
		});
		const beforeZoom = await pdfState();
		expect(beforeZoom.tool).toBe("select");
		await touchDrag(run.page, [
			{ start: { x: cx - 40, y: cy }, end: { x: cx - 100, y: cy } },
			{ start: { x: cx + 40, y: cy }, end: { x: cx + 100, y: cy } },
		]);
		await expect.poll(async () => (await pdfState()).scale, { timeout: 5000 }).toBeGreaterThan(beforeZoom.scale * 1.3);
		await run.page.waitForTimeout(600);
		const centerScroll = () => run.page.evaluate(() => {
			const sc = document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container") as HTMLElement;
			sc.scrollLeft = Math.max(0, (sc.scrollWidth - sc.clientWidth) / 2);
			sc.scrollTop = Math.max(0, (sc.scrollHeight - sc.clientHeight) / 2);
			return { left: sc.scrollLeft, top: sc.scrollTop };
		});
		const centered = await centerScroll();
		await touchDrag(run.page, [{ start: { x: cx + 100, y: cy + 80 }, end: { x: cx - 20, y: cy - 10 } }]);
		let pdfNow = await pdfState();
		expect(pdfNow.left).toBeGreaterThan(centered.left + 20);
		expect(pdfNow.top).toBeGreaterThan(centered.top + 20);

		const beforeTwoFingerPan = await pdfState();
		const twoFingerCenter = await centerScroll();
		await touchDrag(run.page, [
			{ start: { x: cx - 40, y: cy + 20 }, end: { x: cx - 100, y: cy - 50 } },
			{ start: { x: cx + 40, y: cy + 20 }, end: { x: cx - 20, y: cy - 50 } },
		]);
		await run.page.waitForTimeout(250);
		pdfNow = await pdfState();
		expect(pdfNow.left).toBeGreaterThan(twoFingerCenter.left + 15);
		expect(pdfNow.top).toBeGreaterThan(twoFingerCenter.top + 15);
		expect(Math.abs(pdfNow.scale - beforeTwoFingerPan.scale)).toBeLessThan(0.02);

		const beforePinchPan = await pdfState();
		const pinchBase = await centerScroll();
		await touchDrag(run.page, [
			{ start: { x: cx - 40, y: cy + 60 }, end: { x: cx - 120, y: cy - 20 } },
			{ start: { x: cx + 40, y: cy + 60 }, end: { x: cx + 120, y: cy - 20 } },
		], 12);
		await expect.poll(async () => (await pdfState()).scale, { timeout: 5000 }).toBeGreaterThan(beforePinchPan.scale * 1.15);
		await run.page.waitForTimeout(250);
		pdfNow = await pdfState();
		expect(pdfNow.left).not.toBe(pinchBase.left);
		void pinchBase;
		expect(pdfNow.tool).toBe("select");
		expect(pdfNow.strokes).toBe(0);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

for (const check of ["anchor", "bitmaps", "rasters"] as const) {
	test(`PDF touchscreen navigation preserves the deep-page ${check}`, async () => {
		const bytes = buildSyntheticPdf(Array.from({ length: 14 }, (_, index) => [
			{ text: `Page ${index + 1} for touchscreen navigation`, size: 18, x: 72, y: 760 },
		]), {}, undefined, 842, { paths: { 10: [[72, 350, 450, 250]] } });
		const stored = await applyPdfInkOps(bytes, [{
			kind: "add",
			strokes: [{ key: "ink", page: 10, lines: [[{ x: 260, y: 500 }, { x: 340, y: 500 }]], color: [0, 0, 0], width: 3 }],
		}]);
		const run = await launchObsidian();
		try {
			await openPdfVaultFile(run.page, `deep-${check}.pdf`, Array.from(stored.bytes));
			await run.page.waitForFunction(() => {
				const app = (window as any).app;
				return app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf)?.session?.loaded;
			});
			await run.page.evaluate(() => {
				const app = (window as any).app;
				const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
				const viewer = session.callbacks.viewer();
				viewer.pdfViewer.currentScale = 1.8;
				const geometry = session.geometry(10);
				const [x, y] = geometry.viewport.convertToViewportPoint(300, 500);
				const rect = viewer.scrollContainer.getBoundingClientRect();
				viewer.scrollContainer.scrollLeft += geometry.pageLeft + x - rect.left - rect.width / 2;
				viewer.scrollContainer.scrollTop += geometry.pageTop + y - rect.top - rect.height / 2;
			});
			await expect(run.page.locator(".page[data-page-number='10'] .hpp-pdf-clean-canvas")).toBeAttached({ timeout: 15000 });
			await run.page.waitForTimeout(500);
			const state = () => run.page.evaluate(() => {
				const app = (window as any).app;
				const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
				const viewer = session.callbacks.viewer();
				const geometry = session.geometry(10);
				const [x, y] = geometry.viewport.convertToViewportPoint(300, 500);
				const rect = viewer.scrollContainer.getBoundingClientRect();
				const canvases = [...session.canvases.values()] as HTMLCanvasElement[];
				return {
					x: geometry.pageLeft + x * geometry.pageWidth / geometry.viewport.width,
					y: geometry.pageTop + y * geometry.pageHeight / geometry.viewport.height,
					scale: viewer.pdfViewer.currentScale,
					offscreenPixels: canvases.reduce((total, canvas) => {
						const bounds = canvas.parentElement!.getBoundingClientRect();
						return total + (bounds.bottom <= rect.top || bounds.top >= rect.bottom ? canvas.width * canvas.height : 0);
					}, 0),
					canvasCount: canvases.length,
				};
			});
			const before = await state();
			if (check === "bitmaps") {
				expect(before.offscreenPixels, "invisible PDF pages must not retain full-size ink bitmaps").toBe(0);
				expect(before.canvasCount).toBeLessThanOrEqual(2);
				await run.page.evaluate(() => {
					const app = (window as any).app;
					const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
					session.__beforeEraseDocument = session.callbacks.documentToken();
				});
				await penEraserDrag(run.page, { x: before.x - 12, y: before.y }, { x: before.x + 12, y: before.y });
				await expect.poll(() => run.page.evaluate(() => {
					const app = (window as any).app;
					return app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session.editor.strokes.size;
				})).toBe(0);
				for (let sample = 0; sample < 12; sample++) {
					const pixels = await sampleScreenPatch(run.page, before);
					expect(pixels.every(([r, g, b]) => r < 90 && g > 80 && g < 150 && b > 140),
						"page content stays painted across erasing and idle autosave: " +
						JSON.stringify({ sample, pixel: pixels[0], before })).toBe(true);
					await run.page.waitForTimeout(160);
				}
				expect(await readPdfInkRecords(Uint8Array.from(await readVaultBytes(run.page, `deep-${check}.pdf`)))).toHaveLength(0);
				const after = await state();
				expect(after.scale).toBe(before.scale);
				expect(Math.abs(after.y - before.y)).toBeLessThan(2);
				expect(await run.page.evaluate(() => {
					const app = (window as any).app;
					const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
					return session.callbacks.documentToken() === session.__beforeEraseDocument;
				}), "idle ink saves must not close and reopen the native PDF document").toBe(true);
			} else {
				if (check === "rasters") {
					await run.page.evaluate(() => {
						const app = (window as any).app;
						const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
						const render = session.startCleanRender.bind(session);
						session.__cleanRenderCount = 0;
						session.startCleanRender = (...args: unknown[]) => {
							session.__cleanRenderCount++;
							return render(...args);
						};
					});
				}
				await touchDrag(run.page, [
					{ start: { x: before.x - 70, y: before.y }, end: { x: before.x + 40 - 87, y: before.y - 180 } },
					{ start: { x: before.x + 70, y: before.y }, end: { x: before.x + 40 + 87, y: before.y - 180 } },
				], 12);
				if (check === "rasters") {
					const renders = await run.page.evaluate(() => {
						const app = (window as any).app;
						return app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session.__cleanRenderCount;
					});
					expect(renders, "pinch previews must scale the painted cover, not repeatedly rasterize the PDF").toBeLessThanOrEqual(1);
					expect(run.errors).toEqual([]);
					return;
				}
				await run.page.waitForTimeout(500);
				const after = await state();
				expect(Math.abs(after.y - (before.y - 180)),
					"the PDF point under the fingers must follow their pan while pinch changes scale").toBeLessThan(8);
				expect(Math.abs(after.x - (before.x + 40))).toBeLessThan(8);
				expect(after.scale / before.scale).toBeCloseTo(87 / 70, 1);
			}
			expect(run.errors).toEqual([]);
		} finally {
			await run.close();
		}
	});
}

test("PDF pinch preserves painted pages and follows finger scale in both directions", async () => {
	const bytes = buildSyntheticPdf([[{ text: "Painted pinch target", size: 18, x: 72, y: 760 }]], {}, undefined, 842, {
		paths: { 1: [[72, 350, 450, 250]] },
	});
	const ink = await applyPdfInkOps(bytes, [{
		kind: "add",
		strokes: [{ key: "ink", page: 1, lines: [[{ x: 100, y: 650 }, { x: 200, y: 650 }]], color: [0, 0, 0], width: 3 }],
	}]);
	const run = await launchObsidian();
	try {
		await openPdfVaultFile(run.page, "painted-pinch.pdf", Array.from(ink.bytes));
		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-pdf-clean-canvas")).toBeAttached({ timeout: 15000 });
		const state = () => run.page.evaluate(() => {
			const app = (window as any).app;
			const session = app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(app.workspace.activeLeaf).session;
			const geometry = session.geometry(1);
			const [x, y] = geometry.viewport.convertToViewportPoint(300, 500);
			return {
				scale: session.callbacks.viewer().pdfViewer.currentScale,
				x: geometry.pageLeft + x * geometry.pageWidth / geometry.viewport.width,
				y: geometry.pageTop + y * geometry.pageHeight / geometry.viewport.height,
			};
		});
		const assertPainted = async (): Promise<void> => {
			const point = await state();
			const pixels = await sampleScreenPatch(run.page, point);
			expect(pixels.every(([r, g, b]) => r < 90 && g > 80 && g < 150 && b > 140),
				"the blue page content must remain painted during pinch, including while rasterization is deferred: " + JSON.stringify({ point, pixel: pixels[0] })).toBe(true);
		};
		await assertPainted();
		for (const factor of [1.5, 1 / 1.5]) {
			const before = await state();
			let previous = before.scale;
			await touchDrag(run.page, [
				{ start: { x: before.x - 60, y: before.y }, end: { x: before.x - 60 * factor, y: before.y } },
				{ start: { x: before.x + 60, y: before.y }, end: { x: before.x + 60 * factor, y: before.y } },
			], 6, async () => {
				const current = await state();
				expect(Math.max(current.scale / previous, previous / current.scale), "no multi-page zoom jump between input samples").toBeLessThan(1.2);
				previous = current.scale;
				await assertPainted();
			});
			await expect.poll(async () => (await state()).scale / before.scale).toBeCloseTo(factor, 1);
			await run.page.waitForTimeout(500);
			await assertPainted();
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

async function reloadObsidian(page: Page, path: string): Promise<void> {
	await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
	await page.waitForFunction(() => {
		const app = (window as any).app;
		return !!app?.workspace?.layoutReady && !!app?.plugins?.plugins?.["html-plus-plus"] && document.querySelectorAll(".workspace-leaf").length > 0;
	}, undefined, { timeout: 30000 });
	await page.waitForTimeout(400);
	await page.evaluate(() => {
		const plugin = (window as any).app.plugins.plugins["html-plus-plus"];
		plugin.settings.pdfDirectEditing = true;
		plugin.refreshPdfRectangleActions?.();
	});
	await open(page, path, true);
}

test("pen eraser removes reopened PDF ink immediately without refresh, specks, or freeze", async () => {
	const run = await launchObsidian();
	try {
		const bytes = buildSyntheticPdf([[{ text: "A page to erase stored ink from", size: 18, x: 72, y: 760 }]]);
		await openPdfVaultFile(run.page, "reopen-erase.pdf", Array.from(bytes));
		await run.page.waitForTimeout(1700);
		await activateAnnotationTool(run.page, "ink-pen-black");
		const rect = (await run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox())!;
		const pen = makePenClient(run.page, rect);
		for (const points of [line(150), line(180), line(210)]) await pen(points, 0.65);
		await run.page.evaluate(() => window.dispatchEvent(new Event("blur")));
		await expect.poll(() => readVaultBytes(run.page, "reopen-erase.pdf").then((value) => {
			const text = new TextDecoder().decode(new Uint8Array(value));
			return (text.match(/\/Subtype\s*\/Ink/g) ?? []).length;
		}), { timeout: 12000 }).toBe(3);

		// Reload the Obsidian renderer and open the saved PDF fresh, like after restarting Obsidian.
		await reloadObsidian(run.page, "reopen-erase.pdf");
		await run.page.waitForFunction(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()].find((entry: any) => entry.session.callbacks.viewer())?.session;
			return session?.editor?.strokes?.size === 3;
		}, undefined, { timeout: 15000 });
		await run.page.waitForTimeout(1200);
		await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const entry = [...plugin.pdfInkSessions.values()].find((value: any) => value.session.callbacks.viewer());
			(window as any).__inkDocumentToken = entry.session.callbacks.viewer()?.pdfViewer?.pdfDocument ?? null;
			(window as any).__inkView = (window as any).app.workspace.activeLeaf.view;
		});
		const points = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const entry = [...plugin.pdfInkSessions.values()].find((value: any) => value.session.callbacks.viewer());
			const session = entry.session;
			return [...session.editor.strokes.values()].map((stroke: any) => {
				const strokeLine = stroke.lines[0];
				const point = strokeLine[Math.floor(strokeLine.length / 2)];
				const geometry = session.geometry(stroke.page);
				const viewport = geometry.viewport;
				const converted = viewport.convertToViewportPoint(point.x, point.y);
				return {
					x: geometry.pageLeft + converted[0] * geometry.pageWidth / viewport.width,
					y: geometry.pageTop + converted[1] * geometry.pageHeight / viewport.height,
				};
			});
		});
		expect(points).toHaveLength(3);
		const before = await Promise.all(points.map((point) => sampleScreenPatch(run.page, point)));
		expect(before.every(patchHasDarkInk)).toBe(true);

		const eraseAcross = async (point: { x: number; y: number }): Promise<void> => {
			await penEraserDrag(run.page, { x: point.x - 12, y: point.y }, { x: point.x + 12, y: point.y });
		};
		await eraseAcross(points[0]);
		let pixels = await Promise.all(points.map((point) => sampleScreenPatch(run.page, point)));
		expect(patchIsPageBackground(pixels[0])).toBe(true);
		expect(patchHasDarkInk(pixels[1])).toBe(true);
		expect(patchHasDarkInk(pixels[2])).toBe(true);

		await run.page.waitForTimeout(260);
		await eraseAcross(points[1]);
		pixels = await Promise.all(points.map((point) => sampleScreenPatch(run.page, point)));
		expect(patchIsPageBackground(pixels[0])).toBe(true);
		expect(patchIsPageBackground(pixels[1])).toBe(true);
		expect(patchHasDarkInk(pixels[2])).toBe(true);

		await run.page.waitForTimeout(80);
		await eraseAcross(points[2]);
		pixels = await Promise.all(points.map((point) => sampleScreenPatch(run.page, point)));
		expect(pixels.every(patchIsPageBackground)).toBe(true);
		const duringState = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const entry = [...plugin.pdfInkSessions.values()].find((value: any) => value.session.callbacks.viewer());
			return {
				strokes: entry?.session?.editor?.strokes?.size ?? -1,
				sameToken: (window as any).__inkDocumentToken === (entry?.session?.callbacks?.viewer?.()?.pdfViewer?.pdfDocument ?? null),
				sameView: (window as any).__inkView === (window as any).app.workspace.activeLeaf.view,
			};
		});
		expect(duringState).toEqual({ strokes: 0, sameToken: true, sameView: true });

		// Commit the erase session (window blur) and let the save settle.
		await run.page.evaluate(() => window.dispatchEvent(new Event("blur")));
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const entry = [...plugin.pdfInkSessions.values()].find((value: any) => value.session.callbacks.viewer());
			const session = entry?.session;
			return {
				strokes: session?.editor?.strokes?.size ?? -1,
				synced: session?.synced?.size ?? -1,
				pageReady: !!document.querySelector(".workspace-leaf.mod-active .page canvas"),
			};
		}), { timeout: 8000 }).toEqual({ strokes: 0, synced: 0, pageReady: true });
		await run.page.waitForTimeout(500);
		const afterPixels = await Promise.all(points.map((point) => sampleScreenPatch(run.page, point)));
		expect(afterPixels.every(patchIsPageBackground)).toBe(true);
		const notices = await run.page.evaluate(() => Array.from(document.querySelectorAll(".notice"))
			.map((node) => node.textContent ?? "").filter((text) => /could not|failed|error|unavailable|refused/i.test(text)));
		expect(notices).toEqual([]);

		await reloadObsidian(run.page, "reopen-erase.pdf");
		await run.page.waitForTimeout(1400);
		const persisted = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const entry = [...plugin.pdfInkSessions.values()].find((value: any) => value.session.callbacks.viewer());
			return entry?.session?.editor?.strokes?.size ?? 0;
		});
		expect(persisted).toBe(0);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

for (const format of ["html", "pdf"] as const) {
	test(`${format} touch ink drawing notes and linked sources persist after reopening`, async () => {
		const run = await launchObsidian();
		const file = `ink-note-actions.${format}`;
		const sourcePath = `Ink drawing references ${format}.md`;
		const noteText = `Persistent ${format} whole drawing note`;
		try {
			if (format === "html") {
				await run.page.evaluate(async (file) => {
					const app = (window as any).app;
					await app.vault.create(file, '<!doctype html><html><head></head><body style="margin:40px;font:20px/2 Arial;background:white;color:black"><h1>Ink notes</h1><div id="ink-note-pad" style="width:620px;height:1000px">Drawing pad</div></body></html>');
				}, file);
				await open(run.page, file);
			} else {
				await openPdfVaultFile(run.page, file, Array.from(buildSyntheticPdf([[{ text: "Ink drawing notes", size: 18, x: 72, y: 760 }]])));
			}
			const view = run.page.locator(".workspace-leaf.mod-active");
			const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
			const surface = format === "html" ? frame.locator("#ink-note-pad") : view.locator(".page[data-page-number='1']");
			await expect(surface).toBeVisible();
			await expect.poll(() => run.page.evaluate((format) => {
				const app = (window as any).app;
				const leaf = app.workspace.activeLeaf;
				const session = format === "html" ? leaf.view.htmlInk : app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(leaf)?.session;
				return format === "html" ? !!leaf.view.frameReady && !!session
					: session?.loaded === true && !!leaf.view.contentEl.querySelector(".page canvas");
			}, format)).toBe(true);
			await activateAnnotationTool(run.page, "ink-pen-black");
			const picker = run.page.locator(".hpp-ink-width-popover:visible");
			if (await picker.count()) {
				await picker.locator('.hpp-ink-width-choice[aria-checked="true"]').click();
			}
			await expect(view.locator('[data-ink-preset-tool="pen"][data-ink-preset-color="black"]')).toHaveAttribute("aria-pressed", "true");
			await expect(picker).toHaveCount(0);
			const origin = await surface.boundingBox();
			if (!origin) throw new Error("The drawing pad has no screen bounds.");
			const pen = makePenClient(run.page, origin);
			await pen(line(120));
			await pen(line(134));
			const savedIds = async (): Promise<string[]> => format === "html"
				? [...(await readVault(run.page, file)).matchAll(/data-hpp-ink-id="([^"]+)"/g)].map((match) => match[1]).sort()
				: (await readPdfInkRecords(Uint8Array.from(await readVaultBytes(run.page, file)))).map((record) => record.id).sort();
			await expect.poll(savedIds, { timeout: 10000 }).toHaveLength(2);
			const ids = await savedIds();
			const subpath = format === "html" ? buildAnnotationSubpath({ type: "ink", id: ids[0], strokes: ids })
				: buildPdfAnnotationSubpath(1, ids[0], ids);
			if (!subpath) throw new Error("The saved drawing has no link destination.");
			const link = `[[${file}${subpath}]]`;
			const selectedCount = () => run.page.evaluate((format) => {
				const app = (window as any).app;
				const leaf = app.workspace.activeLeaf;
				const session = format === "html" ? leaf.view.htmlInk : app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(leaf)?.session;
				return session?.editor.selection.size ?? 0;
			}, format);
			const tapStroke = async () => {
				await expect.poll(() => run.page.evaluate((format) => {
					const app = (window as any).app;
					const leaf = app.workspace.activeLeaf;
					const session = format === "html" ? leaf.view.htmlInk : app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(leaf)?.session;
					return session?.editor.strokes.size ?? 0;
				}, format)).toBe(2);
				const point = await run.page.evaluate((format) => {
					const app = (window as any).app;
					const leaf = app.workspace.activeLeaf;
					const session = format === "html" ? leaf.view.htmlInk : app.plugins.plugins["html-plus-plus"].pdfInkSessions.get(leaf)?.session;
					const stroke = [...session.editor.strokes.values()][0] as any;
					if (!stroke) throw new Error("No saved stroke is available to tap.");
					const line = stroke.lines[0];
					const point = line[Math.floor(line.length / 2)];
					if (format === "html") {
						const rect = leaf.view.frame.getBoundingClientRect();
						const win = leaf.view.frame.contentWindow;
						return { x: rect.left + point.x - win.scrollX, y: rect.top + point.y - win.scrollY };
					}
					const geometry = session.geometry(stroke.page);
					const converted = geometry.viewport.convertToViewportPoint(point.x, point.y);
					return { x: geometry.pageLeft + converted[0] * geometry.pageWidth / geometry.viewport.width,
						y: geometry.pageTop + converted[1] * geometry.pageHeight / geometry.viewport.height };
				}, format);
				await touchTap(run.page, point);
				await expect.poll(selectedCount).toBe(2);
			};
			const actions = run.page.locator(".hpp-ink-selection-bar:visible, .hpp-saved-highlight-actions:visible");
			const touchAction = async (button: Locator) => {
				await expect(button).toBeVisible();
				const box = await button.boundingBox();
				if (!box) throw new Error("The drawing action has no screen bounds.");
				await touchTap(run.page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
			};
			const assertActions = async (noteLabel: "Add note" | "Note", linked: boolean) => {
				await expect(actions).toHaveCount(1);
				expect(await actions.locator("[data-ink-color]").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-ink-color"))))
					.toEqual(INK_PENS.map((pen) => pen.name));
				await expect(actions.getByRole("button", { name: "Copy drawing link", exact: true })).toHaveText("Copy link");
				await expect(actions.getByRole("button", { name: "Copy link as", exact: true })).toHaveAttribute("aria-haspopup", "menu");
				await expect(actions.getByRole("button", { name: noteLabel, exact: true })).toBeVisible();
				await expect(actions.getByRole("button", { name: "Select strokes", exact: true })).toHaveAttribute("aria-pressed", "false");
				await expect(actions.getByRole("button", { name: "Clear selection", exact: true })).toBeVisible();
				await expect(actions.locator('[data-action="linked-note"]')).toHaveCount(linked ? 1 : 0);
				if (linked) await expect(actions.locator('[data-action="linked-note"]')).toHaveText("Linked note");
			};
			const persistedNote = async (): Promise<string> => {
				if (format === "html") return readVault(run.page, file);
				const { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } =
					createRequire(require.resolve("commons/pdf/direct-edit"))("@cantoo/pdf-lib");
				const pdf = await PDFDocument.load(Uint8Array.from(await readVaultBytes(run.page, file)));
				const reference = /^(\d+)R(\d+)?$/.exec(ids[0]);
				if (!reference) throw new Error("The primary saved ink ID is not a PDF reference.");
				const annotation = pdf.context.lookup(PDFRef.of(Number(reference[1]), Number(reference[2] ?? 0)), PDFDict);
				return annotation.lookupMaybe(PDFName.of("Contents"), PDFString, PDFHexString)?.decodeText() ?? "";
			};
			await run.page.waitForTimeout(750);
			await tapStroke();
			await assertActions("Add note", false);
			await touchAction(actions.getByRole("button", { name: "Add note", exact: true }));
			if (format === "html") {
				const input = frame.locator("single-file-note textarea:visible");
				await expect(input).toBeFocused();
				await input.fill(noteText);
				await input.press("Escape");
			} else {
				const input = run.page.locator(".modal").getByRole("textbox", { name: "PDF note", exact: true });
				await expect(input).toBeFocused();
				await input.fill(noteText);
				await run.page.locator(".modal").getByRole("button", { name: "Save note", exact: true }).click();
			}
			await expect.poll(persistedNote, { timeout: 10000 }).toContain(noteText);
			if (format === "html") {
				const saved = await readVault(run.page, file);
				expect(saved).toContain(`data-hpp-ink-ids="${ids.join(" ")}"`);
				expect(saved).toContain("data-single-file-note-refs=");
			}
			await run.page.evaluate(async ({ sourcePath, link }) => {
				await (window as any).app.vault.create(sourcePath, `# Exact drawing source\n\n${link}\n\nRepeated reference: ${link}\n`);
			}, { sourcePath, link });
			await expect.poll(() => run.page.evaluate(({ sourcePath, file }) => {
				const app = (window as any).app;
				if ((app.metadataCache.resolvedLinks[sourcePath]?.[file] ?? 0) < 2) return 0;
				return app.metadataCache.getFileCache(app.vault.getFileByPath(sourcePath))?.links?.length ?? 0;
			}, { sourcePath, file })).toBe(2);
			await tapStroke();
			await assertActions("Note", true);
			await touchAction(actions.getByRole("button", { name: "Copy link as", exact: true }));
			await expect(run.page.locator(".menu:visible").getByText("Link only", { exact: true })).toBeVisible();
			await run.page.locator(".menu:visible").getByText("Link only", { exact: true }).click();
			await expect(run.page.locator(".menu:visible")).toHaveCount(0);
			await open(run.page, sourcePath, true);
			await open(run.page, file, true);
			await expect(surface).toBeVisible();
			await expect.poll(savedIds).toEqual(ids);
			await tapStroke();
			await assertActions("Note", true);
			await touchAction(actions.getByRole("button", { name: "Note", exact: true }));
			const reopenedInput = format === "html" ? frame.locator("single-file-note textarea:visible")
				: run.page.locator(".modal").getByRole("textbox", { name: "PDF note", exact: true });
			await expect(reopenedInput).toHaveValue(noteText);
			if (format === "html") await reopenedInput.press("Escape");
			else await run.page.locator(".modal").getByRole("button", { name: "Cancel", exact: true }).click();
			await tapStroke();
			await assertActions("Note", true);
			await touchAction(actions.locator('[data-action="linked-note"]'));
			await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path)).toBe(sourcePath);
			await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.editor?.getSelection() ?? "")).toBe(link);
			expect(run.errors).toEqual([]);
		} finally { await run.close(); }
	});

	test(`${format} touch opens complete actions and creates persistent Marker ink and regions`, async () => {
		const run = await launchObsidian();
		const file = `touch-tools.${format}`;
		try {
			if (format === "html") {
				await run.page.evaluate(async ({ file }) => {
					const app = (window as typeof window & { app: import("obsidian").App }).app;
					await app.vault.create(file, `<!doctype html><html><body style="margin:40px;font:20px/2 Arial;background:white;color:black">
						<p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Saved touch highlight</span></p>
						<p id="touch-text">Ordinary pen highlighting remains selectable.</p>
						<div id="touch-pad" style="width:620px;height:1200px">Annotation pad</div></body></html>`);
				}, { file });
				await open(run.page, file);
			} else {
				const bytes = buildSyntheticPdf([[
					{ text: "Saved touch highlight", size: 18, x: 72, y: 760 },
					{ text: "Ordinary pen highlighting remains selectable.", size: 18, x: 72, y: 720 },
				]], {
					1: [{ rect: [72, 756, 310, 778], quad: [72, 778, 310, 778, 72, 756, 310, 756] }],
				});
				await openPdfVaultFile(run.page, file, Array.from(bytes));
			}
			const view = run.page.locator(".workspace-leaf.mod-active");
			const frame = view.frameLocator("iframe.hpp-frame:not(.hpp-frame-pending)");
			const highlight = format === "html" ? frame.locator('[data-singlefile-highlight-id="1"]')
				: view.locator("section.highlightAnnotation").first();
			await expect(highlight).toBeVisible();
			const tapHighlight = async () => {
				const box = await highlight.boundingBox();
				if (!box) throw new Error("The saved highlight has no screen bounds.");
				await touchTap(run.page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
			};
			await tapHighlight();
			const actions = run.page.locator(".hpp-saved-highlight-actions:visible");
			await expect(actions).toBeVisible();
			await expect(actions.getByRole("button", { name: "Copy highlight link", exact: true })).toHaveText("Copy link");
			await expect(actions.locator('[data-action="linked-note"]')).toHaveCount(0);
			const subpath = format === "html" ? "#hl=1" : `#page=1&annotation=${await highlight.getAttribute("data-annotation-id")}`;
			await run.page.evaluate(async ({ file, subpath }) => {
				const app = (window as typeof window & { app: import("obsidian").App }).app;
				await app.vault.create("Touch references.md", `# References\n\n[[${file}${subpath}]]\n\n[[${file}${subpath}]]\n`);
			}, { file, subpath });
			const marks = format === "html" ? frame.locator(".commons-linked-mark") : view.locator(".commons-linked-mark");
			await expect(marks.first()).toBeAttached();
			await tapHighlight();
			const linked = actions.locator('[data-action="linked-note"]');
			await expect(linked).toHaveText("Linked note");
			const linkedBox = await linked.boundingBox();
			if (!linkedBox) throw new Error("The linking-note action has no screen bounds.");
			await touchTap(run.page, { x: linkedBox.x + linkedBox.width / 2, y: linkedBox.y + linkedBox.height / 2 });
			// The note becomes active before it is revealed; the selected link marks the end of that navigation.
			await expect.poll(() => run.page.evaluate(() => {
				const app = (window as typeof window & { app: import("obsidian").App }).app;
				const view = app.workspace.activeLeaf?.view as import("obsidian").MarkdownView | undefined;
				return view?.file?.path === "Touch references.md" && view.editor.somethingSelected();
			})).toBe(true);
			await open(run.page, file);

			const toolbar = view.locator(".hpp-top-toolbar");
			const tool = (action: string, label: string) => activateAnnotationTool(run.page, action, label);
			const origin = async () => {
				const box = await (format === "html" ? frame.locator("#touch-pad") : view.locator(".page").first()).boundingBox();
				if (!box) throw new Error("The annotation pad has no screen bounds.");
				return box;
			};
			const savedInk = async () => {
				if (format === "pdf") return readPdfInkRecords(Uint8Array.from(await readVaultBytes(run.page, file)));
				const html = await readVault(run.page, file);
				return [...html.matchAll(/data-hpp-ink-id="/g)];
			};
			await tool("ink-marker", "Marker: translucent freehand ink");
			const pad = await origin();
			await touchDrag(run.page, [{ start: { x: pad.x + 180, y: pad.y + 250 }, end: { x: pad.x + 180, y: pad.y + 230 } }]);
			expect(await savedInk(), "fingers navigate by default, even with Marker armed").toHaveLength(0);
			const penOrigin = await origin();
			await makePenClient(run.page, penOrigin)([[140, 230], [220, 230], [300, 230]]);
			await expect.poll(savedInk).toHaveLength(1);
			if (format === "pdf") {
				const records = await readPdfInkRecords(Uint8Array.from(await readVaultBytes(run.page, file)));
				expect(records[0].opacity).toBeCloseTo(0.35, 3);
			} else {
				expect(await readVault(run.page, file)).toContain('fill-opacity="0.35"');
				await expect(frame.locator("svg.hpp-html-ink-overlay path").first()).toHaveAttribute("fill-opacity", "0.35");
			}
			await expect(toolbar.locator('[data-ink-preset-tool="marker"]').first()).toHaveAttribute("aria-pressed", "true");
			await tool("ink-finger", "Draw with finger");
			await expect(toolbar.locator('[data-ink-preset-tool="marker"]').first()).toHaveAttribute("aria-pressed", "true");
			const fingerOrigin = await origin();
			const start = { x: fingerOrigin.x + 140, y: fingerOrigin.y + 300 };
			await touchDrag(run.page, [{ start, end: { x: start.x + 150, y: start.y } }]);
			await expect.poll(savedInk).toHaveLength(2);
			const client = await run.page.context().newCDPSession(run.page);
			try {
				const contact = (id: number, x: number) => ({ id, x, y: start.y + 50, radiusX: 25, radiusY: 25, force: 1 });
				await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [contact(1, start.x)] });
				await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [contact(1, start.x + 30)] });
				await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [contact(1, start.x + 30), contact(2, start.x + 100)] });
				await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
			} finally { await client.detach(); }
			await run.page.waitForTimeout(1000);
			expect(await savedInk(), "a second finger must discard unfinished finger ink").toHaveLength(2);

			await tool(format === "html" ? "area" : "pdf-rectangle", format === "html" ? "Capture area" : "Select rectangle");
			const regionOrigin = await origin();
			await touchDrag(run.page, [{
				start: { x: regionOrigin.x + 160, y: regionOrigin.y + 400 },
				end: { x: regionOrigin.x + 290, y: regionOrigin.y + 470 },
			}]);
			if (format === "html") {
				await expect.poll(() => readVault(run.page, file)).toContain("data-hpp-area-id=");
				await expect(frame.locator("[data-hpp-area-overlay]")).toHaveCount(1);
			} else await expect(view.locator("section.squareAnnotation")).toHaveCount(1);
			await expect(toolbar.locator(`[data-action="${format === "html" ? "area" : "pdf-rectangle"}"]`)).toHaveAttribute("aria-pressed", "true");
			await toolbar.locator('.hpp-highlight-slot[data-highlight-color="pink"]').click();
			const text = format === "html" ? frame.locator("#touch-text") : view.locator(".textLayer span").filter({ hasText: "Ordinary pen highlighting" });
			const textBox = await text.boundingBox();
			if (!textBox) throw new Error("The ordinary text has no screen bounds.");
			await makePenClient(run.page, textBox)([
				[2, textBox.height / 2], [textBox.width / 3, textBox.height / 2],
				[2 * textBox.width / 3, textBox.height / 2], [textBox.width - 2, textBox.height / 2],
			]);
			if (format === "html") {
				await expect.poll(async () => new Set([...((await readVault(run.page, file)).matchAll(/data-singlefile-highlight-id="([^"]+)"/g))].map((match) => match[1])).size).toBe(2);
			} else await expect(view.locator("section.highlightAnnotation")).toHaveCount(2);
			await open(run.page, "Touch references.md");
			await open(run.page, file);
			if (format === "html") {
				await expect(frame.locator("svg[data-hpp-ink-id]")).toHaveCount(2);
				await expect(frame.locator("svg[data-hpp-ink-id] path").first()).toHaveAttribute("fill-opacity", "0.35");
				await expect(frame.locator("[data-hpp-area-overlay]")).toHaveCount(1);
			} else {
				await expect(view.locator("section.inkAnnotation")).toHaveCount(2);
				await expect(view.locator("section.squareAnnotation")).toHaveCount(1);
			}
			expect(run.errors).toEqual([]);
		} finally { await run.close(); }
	});
}
