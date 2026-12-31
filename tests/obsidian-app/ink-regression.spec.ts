import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { activateAnnotationTool } from "./toolbar-actions";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";
import { patchHasDarkInk, sampleScreenPatch, sampleScreenPixels } from "./screen-pixels";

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

async function pdfText(page: Page, path: string): Promise<string> {
	const bytes = await page.evaluate(async (path) => {
		const app = (window as any).app;
		return Array.from(new Uint8Array(await app.vault.readBinary(app.vault.getFileByPath(path))));
	}, path);
	return new TextDecoder().decode(new Uint8Array(bytes));
}

function inkCount(text: string): number {
	return (text.match(/\/Subtype\s*\/Ink/g) ?? []).length;
}

test("HTML pen ink draws live, survives palm contact, saves without reload, pans/pinchs, and lassos", async () => {
	const run = await launchObsidian();
	try {
		const html = `<!doctype html><html><body style="margin:40px;font:20px sans-serif"><p id="sample">A paragraph to annotate with pen ink</p><p id="sample2">Second line with more content.</p><p id="sample3">Third line.</p><div style="width:1600px;height:1200px"></div></body></html>`;
		await run.page.evaluate(async (html) => {
			const app = (window as any).app;
			await app.vault.create("ink-regression.html", html);
		}, html);
		await open(run.page, "ink-regression.html");
		await run.page.waitForFunction(() => {
			const view: any = (window as any).app.workspace.activeLeaf?.view;
			return !!view?.frameReady && !!view.htmlInk;
		}, undefined, { timeout: 15000 });
		await activateAnnotationTool(run.page, "ink-pen-black");
		const frameBox = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.frame.getBoundingClientRect().toJSON());
		const frameLocator = run.page.frameLocator(".workspace-leaf.mod-active iframe.hpp-frame:not(.hpp-frame-pending)");
		const client = await run.page.context().newCDPSession(run.page);
		const pen = async (points: [number, number][], beforeRelease?: () => Promise<void>): Promise<void> => {
			const [start, ...rest] = points;
			await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: frameBox.x + start[0], y: frameBox.y + start[1], button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.4 });
			for (const point of rest) {
				await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: frameBox.x + point[0], y: frameBox.y + point[1], button: "left", buttons: 1, pointerType: "pen", force: 0.6 });
				await run.page.waitForTimeout(5);
			}
			if (beforeRelease) await beforeRelease();
			const last = points[points.length - 1];
			await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: frameBox.x + last[0], y: frameBox.y + last[1], button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
		};
		const line = (y: number): [number, number][] => Array.from({ length: 22 }, (_, index) => [50 + index * 4, y + Math.sin(index / 3) * 5] as [number, number]);
		await run.page.evaluate(() => {
			(window as any).__inkFrame = (window as any).app.workspace.activeLeaf.view.frame;
		});
		await pen(line(55), async () => {
			const live = await run.page.evaluate(() => {
				const view: any = (window as any).app.workspace.activeLeaf.view;
				const doc = view.frame.contentDocument;
				const paths = Array.from(doc.querySelectorAll("svg.hpp-html-ink-overlay path")) as SVGPathElement[];
				return { active: !!view.htmlInk.editor.getActiveStroke(), paths: paths.length, drawn: paths.some((path) => (path.getAttribute("d") ?? "").length > 20) };
			});
			expect(live).toEqual({ active: true, paths: 1, drawn: true });
		});
		await expect(frameLocator.locator("svg.hpp-html-ink-overlay path")).toHaveCount(1);
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: frameBox.x + 260, y: frameBox.y + 200, id: 1, radiusX: 50, radiusY: 50, force: 1 }] });
		for (let index = 1; index <= 8; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: frameBox.x + 260, y: frameBox.y + 200 + index * 5, id: 1, radiusX: 50, radiusY: 50, force: 1 }] });
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		expect(await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.frame.contentWindow.scrollY)).toBe(0);
		await expect.poll(() => readVault(run.page, "ink-regression.html").then((text) => (text.match(/data-hpp-ink-id=/g) ?? []).length), { timeout: 8000 }).toBe(1);
		for (const [index, y] of [74, 94].entries()) {
			await pen(line(y));
			await expect.poll(() => readVault(run.page, "ink-regression.html").then((text) => (text.match(/data-hpp-ink-id=/g) ?? []).length), { timeout: 8000 }).toBe(index + 2);
		}
		expect(await run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return {
				sameFrame: view.frame === (window as any).__inkFrame,
				strokes: view.htmlInk.editor.strokes.size,
				overlayPaths: view.frame.contentDocument.querySelectorAll("svg.hpp-html-ink-overlay path").length,
				scrollY: view.frame.contentWindow.scrollY,
			};
		})).toEqual({ sameFrame: true, strokes: 3, overlayPaths: 3, scrollY: 0 });

		await activateAnnotationTool(run.page, "ink-lasso");
		await pen([[25, 25], [200, 25], [215, 70], [200, 115], [100, 120], [25, 110], [20, 65], [25, 25]]);
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return [...view.htmlInk.editor.selection].length;
		}), { timeout: 5000 }).toBe(3);
		await expect(run.page.locator(".hpp-ink-selection-bar:not([hidden])")).toBeVisible();

		// Touch gestures pan both axes and pinch-zoom while an ink tool is armed.
		const hx = frameBox.x + 200;
		const hy = frameBox.y + 220;
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: hx, y: hy, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
		for (let index = 1; index <= 10; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: hx - index * 10, y: hy - index * 10, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
			await run.page.waitForTimeout(5);
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect.poll(() => run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return { x: view.frame.contentWindow.scrollX, y: view.frame.contentWindow.scrollY };
		}), { timeout: 5000 }).toEqual({ x: 100, y: 100 });
		const htmlZoomBefore = await run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.toolbarState.zoomPercent);
		const pinchY = frameBox.y + frameBox.height / 2;
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: hx - 40, y: pinchY, id: 1, radiusX: 25, radiusY: 25, force: 1 }, { x: hx + 40, y: pinchY, id: 2, radiusX: 25, radiusY: 25, force: 1 }] });
		for (let index = 1; index <= 8; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: hx - 40 - index * 5, y: pinchY, id: 1, radiusX: 25, radiusY: 25, force: 1 }, { x: hx + 40 + index * 5, y: pinchY, id: 2, radiusX: 25, radiusY: 25, force: 1 }] });
			await run.page.waitForTimeout(15);
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect.poll(() => run.page.evaluate(() => (window as any).app.workspace.activeLeaf.view.toolbarState.zoomPercent), { timeout: 5000 }).toBeGreaterThan(htmlZoomBefore + 20);

		await open(run.page, "ink-regression.html", true);
		await run.page.waitForFunction(() => {
			const view: any = (window as any).app.workspace.activeLeaf?.view;
			return view?.frameReady && view.frame?.contentDocument?.querySelectorAll("svg[data-hpp-ink-id]").length === 3;
		}, undefined, { timeout: 15000 });
		const reopened = await run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			const doc = view.frame.contentDocument;
			const svgs = Array.from(doc.querySelectorAll("svg[data-hpp-ink-id]")) as SVGSVGElement[];
			const paths = svgs.map((svg) => svg.querySelector("path")?.getBoundingClientRect());
			const overlayPaths = Array.from(doc.querySelectorAll("svg.hpp-html-ink-overlay path")) as SVGPathElement[];
			return {
				svgs: svgs.length,
				strokes: view.htmlInk.editor.strokes.size,
				overlayPaths: overlayPaths.length,
				overlayDrawn: overlayPaths.every((path) => (path.getAttribute("d") ?? "").length > 20),
				sized: svgs.every((svg) => svg.style.width === "1px" && svg.style.height === "1px"),
				visiblePaths: paths.every((rect) => !!rect && rect.width > 5 && rect.height > 0.5),
			};
		});
		expect(reopened).toMatchObject({ svgs: 3, strokes: 3, overlayPaths: 3, overlayDrawn: true, sized: true, visiblePaths: true });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("PDF pen ink stays aligned, autosaves without reopening, lassos, and leaves the view editable", async () => {
	const run = await launchObsidian();
	try {
		const bytes = buildSyntheticPdf([[{ text: "A page to write on with a pen", size: 18, x: 72, y: 760 }]]);
		await run.page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("ink-regression.pdf", Uint8Array.from(bytes).buffer);
			app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
			app.plugins.plugins["html-plus-plus"].refreshPdfRectangleActions?.();
		}, Array.from(bytes));
		await open(run.page, "ink-regression.pdf");
		await run.page.waitForTimeout(1800);
		await activateAnnotationTool(run.page, "ink-pen-black");
		await run.page.evaluate(() => {
			(window as any).__pdfView = (window as any).app.workspace.activeLeaf.view;
			(window as any).__copiedInkLink = null;
			activeWindow = (window as any).app.workspace.activeLeaf.view.containerEl.ownerDocument.defaultView;
			const clipboard = navigator.clipboard;
			const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
			(window as any).__inkClipboard = { clipboard, descriptor };
			Object.defineProperty(clipboard, "writeText", { ...descriptor, configurable: true, value: async (text: string) => { (window as any).__copiedInkLink = text; } });
		});
		let rect = (await run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox())!;
		const client = await run.page.context().newCDPSession(run.page);
		const pen = async (points: [number, number][], origin: { x: number; y: number }, beforeRelease?: () => Promise<void>): Promise<void> => {
			const [start, ...rest] = points;
			await client.send("Input.dispatchMouseEvent", { type: "mousePressed", x: origin.x + start[0], y: origin.y + start[1], button: "left", buttons: 1, clickCount: 1, pointerType: "pen", force: 0.4 });
			for (const point of rest) {
				await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: origin.x + point[0], y: origin.y + point[1], button: "left", buttons: 1, pointerType: "pen", force: 0.6 });
				await run.page.waitForTimeout(4);
			}
			if (beforeRelease) await beforeRelease();
			const last = points[points.length - 1];
			await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: origin.x + last[0], y: origin.y + last[1], button: "left", buttons: 0, clickCount: 1, pointerType: "pen", force: 0 });
		};
		const line = (y: number): [number, number][] => Array.from({ length: 24 }, (_, index) => [80 + index * 4, y + Math.sin(index / 3) * 6] as [number, number]);
		const scrollBefore = await run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return ((view.contentEl.querySelector(".pdf-viewer-container") ?? view.contentEl) as HTMLElement).scrollTop;
		});
		const firstLine = line(160);
		await pen(firstLine, rect, async () => {
			const live = await run.page.evaluate(() => {
				const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
				const session: any = [...plugin.pdfInkSessions.values()][0].session;
				const canvas = document.querySelector(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)") as HTMLCanvasElement | null;
				const data = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
				const markerCanvas = document.querySelector(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas") as HTMLCanvasElement | null;
				const markerData = markerCanvas?.getContext("2d")?.getImageData(0, 0, markerCanvas.width, markerCanvas.height).data;
				let markerPixels = 0;
				if (markerData) for (let index = 3; index < markerData.length; index += 4) if (markerData[index] > 0) markerPixels++;
				let pixels = 0;
				let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
				if (data && canvas) {
					for (let index = 0; index < data.length; index += 4) {
						if (data[index + 3] === 0) continue;
						pixels++;
						const pixel = index / 4;
						const x = pixel % canvas.width;
						const y = Math.floor(pixel / canvas.width);
						minX = Math.min(minX, x);
						maxX = Math.max(maxX, x);
						minY = Math.min(minY, y);
						maxY = Math.max(maxY, y);
					}
					const cr = canvas.getBoundingClientRect();
					minX = minX * cr.width / canvas.width + cr.left;
					maxX = maxX * cr.width / canvas.width + cr.left;
					minY = minY * cr.height / canvas.height + cr.top;
					maxY = maxY * cr.height / canvas.height + cr.top;
				}
				return { active: !!session.editor.getActiveStroke(), pixels, markerPixels, markerCanvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas").length, minX, maxX, minY, maxY };
			});
			expect(live.active).toBe(true);
			expect(live.pixels).toBeGreaterThan(20);
			expect(live.markerCanvases).toBe(1);
			expect(live.markerPixels).toBe(0);
			expect(Math.abs(live.minX - (rect.x + Math.min(...firstLine.map((point) => point[0]))))).toBeLessThan(6);
			expect(Math.abs(live.maxX - (rect.x + Math.max(...firstLine.map((point) => point[0]))))).toBeLessThan(6);
			expect(Math.abs(live.minY - (rect.y + Math.min(...firstLine.map((point) => point[1]))))).toBeLessThan(8);
			expect(Math.abs(live.maxY - (rect.y + Math.max(...firstLine.map((point) => point[1]))))).toBeLessThan(8);
		});
		await pen(line(185), rect);
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: rect.x + 420, y: rect.y + 320, id: 1, radiusX: 50, radiusY: 50, force: 1 }] });
		for (let index = 1; index <= 10; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: rect.x + 420, y: rect.y + 320 + index * 6, id: 1, radiusX: 50, radiusY: 50, force: 1 }] });
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		expect(await run.page.evaluate(() => {
			const view: any = (window as any).app.workspace.activeLeaf.view;
			return ((view.contentEl.querySelector(".pdf-viewer-container") ?? view.contentEl) as HTMLElement).scrollTop;
		})).toBe(scrollBefore);
		await pen(line(210), rect);
		await pen(line(235), rect);
		await expect.poll(async () => inkCount(await pdfText(run.page, "ink-regression.pdf")), { timeout: 8000 }).toBe(4);
		expect(await run.page.evaluate(() => {
			const app = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return { strokes: session.editor.strokes.size, sameView: app.workspace.activeLeaf.view === (window as any).__pdfView };
		})).toEqual({ strokes: 4, sameView: true });

		await activateAnnotationTool(run.page, "ink-lasso");
		await pen([[60, 135], [190, 135], [200, 190], [195, 255], [100, 265], [55, 240], [55, 175], [60, 135]], rect);
		await expect.poll(() => run.page.evaluate(() => {
			const app: any = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.editor.selection.size;
		}), { timeout: 5000 }).toBe(4);
		await expect(run.page.locator(".hpp-ink-selection-bar:not([hidden])")).toBeVisible();

		// Switching to the pointer tool must not reload or clear the ink; tapping a stroke selects it immediately.
		await run.page.locator(".workspace-leaf.mod-active .hpp-pdf-toolbar [data-action='pdf-pointer']").click();
		await run.page.waitForTimeout(250);
		expect(inkCount(await pdfText(run.page, "ink-regression.pdf"))).toBe(4);
		await run.page.mouse.click(rect.x + 100, rect.y + 160);
		await expect.poll(() => run.page.evaluate(() => {
			const app: any = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return [...session.editor.selection].length;
		}), { timeout: 3000 }).toBe(1);
		await expect(run.page.locator(".hpp-ink-selection-bar:not([hidden])")).toBeVisible();
		await run.page.locator(".hpp-ink-selection-bar [data-action='ink-copy-link']").click();
		await expect.poll(() => run.page.evaluate(() => (window as any).__copiedInkLink), { timeout: 10000 }).toContain("annotation=");
		expect(inkCount(await pdfText(run.page, "ink-regression.pdf"))).toBe(4);
		await run.page.evaluate(() => {
			const saved = (window as any).__inkClipboard as { clipboard: Clipboard; descriptor?: PropertyDescriptor } | undefined;
			if (saved?.descriptor) Object.defineProperty(saved.clipboard, "writeText", saved.descriptor);
		});
		await run.page.waitForTimeout(800);
		rect = (await run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox())!;

		await run.page.locator(".workspace-leaf.mod-active .hpp-pdf-toolbar [data-action='pdf-rectangle']").click();
		await run.page.mouse.move(rect.x + 110, rect.y + 360);
		await run.page.mouse.down();
		await run.page.mouse.move(rect.x + 190, rect.y + 405, { steps: 5 });
		await run.page.mouse.up();
		await expect.poll(async () => {
			const text = await pdfText(run.page, "ink-regression.pdf");
			return { ink: inkCount(text), square: (text.match(/\/Subtype\s*\/Square/g) ?? []).length };
		}, { timeout: 10000 }).toEqual({ ink: 4, square: 1 });
		const noticesAfterArea = await run.page.evaluate(() => Array.from(document.querySelectorAll(".notice")).map((node) => node.textContent ?? ""));
		expect(noticesAfterArea.filter((text) => /could not|failed|error|unavailable|refused/i.test(text))).toEqual([]);
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			const sections = Array.from(document.querySelectorAll(".workspace-leaf.mod-active .page section.inkAnnotation")) as HTMLElement[];
			const canvas = document.querySelector(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)") as HTMLCanvasElement | null;
			const data = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
			let overlayPixels = 0;
			if (data) for (let index = 3; index < data.length; index += 4) if (data[index] > 0) overlayPixels++;
			return {
				strokes: session.editor.strokes.size,
				canvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)").length,
				markerCanvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas").length,
				cleanCovers: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-clean-canvas").length,
				nativeInkSections: sections.length,
				nativeInkVisible: sections.length >= 4 && sections.every((section) => getComputedStyle(section).visibility !== "hidden"),
				hasOverlayInk: overlayPixels > 0,
			};
		}), { timeout: 8000 }).toMatchObject({ strokes: 4, canvases: 1, markerCanvases: 1, cleanCovers: 1, nativeInkVisible: true, hasOverlayInk: true });
		const afterAreaPoint = await run.page.evaluate(() => {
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
		expect(patchHasDarkInk(await sampleScreenPatch(run.page, afterAreaPoint))).toBe(true);

		await activateAnnotationTool(run.page, "ink-pen-black");
		rect = (await run.page.locator(".workspace-leaf.mod-active .page[data-page-number='1']").boundingBox())!;
		await pen([[120, 460], [140, 470], [170, 478]], rect);
		await run.page.locator(".workspace-leaf.mod-active .hpp-pdf-toolbar [data-action='pdf-pointer']").click();
		await run.page.waitForTimeout(250);
		expect(inkCount(await pdfText(run.page, "ink-regression.pdf"))).toBe(4);
		// Window blur is a safety commit point for buffered ink.
		await run.page.evaluate(() => window.dispatchEvent(new Event("blur")));
		await expect.poll(async () => inkCount(await pdfText(run.page, "ink-regression.pdf")), { timeout: 10000 }).toBe(5);
		expect(await run.page.evaluate(() => {
			const app = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return { strokes: session.editor.strokes.size, canvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)").length, markerCanvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas").length };
		})).toEqual({ strokes: 5, canvases: 1, markerCanvases: 1 });
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("stored translucent ink displays once at its original opacity without overlay duplication", async () => {
	const run = await launchObsidian();
	try {
		const bytes = Array.from(new Uint8Array(readFileSync(resolve("tests/fixtures/ink-opacity.pdf"))));
		await run.page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("ink-opacity.pdf", Uint8Array.from(bytes).buffer);
			app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
			app.plugins.plugins["html-plus-plus"].refreshPdfRectangleActions?.();
		}, bytes);
		await open(run.page, "ink-opacity.pdf");
		await run.page.waitForFunction(() => {
			const app = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0]?.session;
			return session?.editor.strokes.size === 2;
		}, undefined, { timeout: 15000 });
		await run.page.waitForTimeout(800);
		const state = await run.page.evaluate(() => {
			const app = (window as any).app;
			const plugin: any = app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			const overlay = document.querySelector(".workspace-leaf.mod-active .hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)") as HTMLCanvasElement;
			const overlayData = overlay.getContext("2d")!.getImageData(0, 0, overlay.width, overlay.height).data;
			const markerOverlay = document.querySelector(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas") as HTMLCanvasElement;
			const markerData = markerOverlay.getContext("2d")!.getImageData(0, 0, markerOverlay.width, markerOverlay.height).data;
			let markerPixels = 0;
			for (let index = 3; index < markerData.length; index += 4) if (markerData[index] > 0) markerPixels++;
			let overlayPixels = 0;
			for (let index = 3; index < overlayData.length; index += 4) if (overlayData[index] > 0) overlayPixels++;
			const pageCanvas = document.querySelector(".workspace-leaf.mod-active .page canvas") as HTMLCanvasElement;
			const rect = pageCanvas.getBoundingClientRect();
			const sections = Array.from(document.querySelectorAll(".workspace-leaf.mod-active .page section.inkAnnotation")) as HTMLElement[];
			return {
				strokes: session.editor.strokes.size,
				overlayPixels,
				markerPixels,
				markerCanvases: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-ink-marker-canvas").length,
				cleanCovers: document.querySelectorAll(".workspace-leaf.mod-active .hpp-pdf-clean-canvas").length,
				screenPoint: {
					x: rect.left + rect.width * 180 / 400,
					y: rect.top + rect.height * (400 - 300) / 400,
				},
				sections: sections.length,
				sectionsVisible: sections.every((section) => getComputedStyle(section).visibility !== "hidden"),
			};
		});
		expect(state.strokes).toBe(2);
		expect(state.overlayPixels).toBeGreaterThan(0);
		expect(state.markerCanvases).toBe(1);
		expect(state.markerPixels).toBe(0);
		expect(state.cleanCovers).toBeGreaterThanOrEqual(1);
		expect(state.sections).toBeGreaterThanOrEqual(2);
		expect(state.sectionsVisible).toBe(true);
		const screenPixels = await sampleScreenPixels(run.page, [
			state.screenPoint,
			{ x: state.screenPoint.x, y: state.screenPoint.y - 4 },
			{ x: state.screenPoint.x, y: state.screenPoint.y + 4 },
		]);
		const highlighter = screenPixels.reduce((best, pixel) => pixel[2] < best[2] ? pixel : best);
		expect(highlighter[0]).toBeGreaterThan(235);
		expect(highlighter[2]).toBeGreaterThan(150);
		expect(highlighter[2]).toBeLessThan(230);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("touch gestures pan both axes and pinch-zoom without freezing", async () => {
	const run = await launchObsidian();
	try {
		const bytes = buildSyntheticPdf([[{ text: "First page for touch pan", size: 18, x: 72, y: 760 }], [{ text: "Second page for touch pan", size: 18, x: 72, y: 760 }]]);
		await run.page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("touch-pan.pdf", Uint8Array.from(bytes).buffer);
			app.plugins.plugins["html-plus-plus"].settings.pdfDirectEditing = true;
			app.plugins.plugins["html-plus-plus"].refreshPdfRectangleActions?.();
		}, Array.from(bytes));
		await open(run.page, "touch-pan.pdf");
		await run.page.waitForTimeout(1800);
		await activateAnnotationTool(run.page, "ink-pen-black");
		const client = await run.page.context().newCDPSession(run.page);
		const scroller = (await run.page.locator(".workspace-leaf.mod-active .pdf-viewer-container").boundingBox())!;
		const cx = scroller.x + scroller.width / 2;
		const cy = scroller.y + scroller.height / 2;
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx, y: cy + 80, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
		for (let index = 1; index <= 10; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx, y: cy + 80 - index * 12, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
			await run.page.waitForTimeout(5);
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect.poll(() => run.page.evaluate(() => (document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container") as HTMLElement).scrollTop), { timeout: 5000 }).toBeGreaterThan(50);

		const scaleBefore = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.callbacks.viewer()?.pdfViewer?.currentScale ?? 0;
		});
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx - 40, y: cy, id: 1, radiusX: 25, radiusY: 25, force: 1 }, { x: cx + 40, y: cy, id: 2, radiusX: 25, radiusY: 25, force: 1 }] });
		for (let index = 1; index <= 10; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx - 40 - index * 5, y: cy, id: 1, radiusX: 25, radiusY: 25, force: 1 }, { x: cx + 40 + index * 5, y: cy, id: 2, radiusX: 25, radiusY: 25, force: 1 }] });
			await run.page.waitForTimeout(15);
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await expect.poll(() => run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return session.callbacks.viewer()?.pdfViewer?.currentScale ?? 0;
		}), { timeout: 5000 }).toBeGreaterThan(scaleBefore * 1.25);
		await run.page.waitForTimeout(600);
		const zoomState = await run.page.evaluate(() => {
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			const scale = session.callbacks.viewer()?.pdfViewer?.currentScale ?? 0;
			const sc = document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container") as HTMLElement;
			sc.scrollLeft = Math.max(0, (sc.scrollWidth - sc.clientWidth) / 2);
			sc.scrollTop = Math.max(0, (sc.scrollHeight - sc.clientHeight) / 2);
			return { scale, left: sc.scrollLeft, top: sc.scrollTop, sw: sc.scrollWidth, cw: sc.clientWidth };
		});
		expect(zoomState.scale).toBeLessThan(scaleBefore * 4);
		expect(zoomState.sw).toBeGreaterThan(zoomState.cw + 20);
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx + 100, y: cy + 80, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
		for (let index = 1; index <= 8; index++) {
			await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx + 100 - index * 12, y: cy + 80 - index * 10, id: 1, radiusX: 25, radiusY: 25, force: 1 }] });
			await run.page.waitForTimeout(5);
		}
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await run.page.waitForTimeout(200);
		const panState = await run.page.evaluate(() => {
			const sc = document.querySelector(".workspace-leaf.mod-active .pdf-viewer-container") as HTMLElement;
			const view: any = (window as any).app.workspace.activeLeaf.view;
			const plugin: any = (window as any).app.plugins.plugins["html-plus-plus"];
			const session: any = [...plugin.pdfInkSessions.values()][0].session;
			return { left: sc.scrollLeft, top: sc.scrollTop, tool: session.editor.getTool(), canvases: view.contentEl.querySelectorAll(".hpp-pdf-ink-canvas:not(.hpp-pdf-ink-marker-canvas)").length, markerCanvases: view.contentEl.querySelectorAll(".hpp-pdf-ink-marker-canvas").length };
		});
		expect(panState.left).toBeGreaterThan(zoomState.left + 10);
		expect(panState.top).toBeGreaterThan(zoomState.top + 10);
		expect(panState.tool).toBe("pen");
		expect(panState.canvases).toBe(2);
		expect(panState.markerCanvases).toBe(2);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
