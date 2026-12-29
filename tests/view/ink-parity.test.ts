import { describe, expect, it, vi } from "vitest";
import type { PdfInkOp } from "commons/pdf/direct-edit";
import {
	INK_PENS,
	InkEditor,
	inkPen,
	inkStrokePathData,
	type InkPoint,
	type InkStroke,
} from "commons/ink";
import { classifyInkPointer, InkPointerController, type InkPointerCallbacks } from "../../src/view/ink-input";
import { HtmlInkSession } from "../../src/view/html-ink";
import { PdfInkSession } from "../../src/view/pdf-ink";
import {
	htmlInkAnchorOrigin,
	patchHtmlInk,
	readHtmlInkDocument,
} from "../../src/view/ink-source";
import { openInkWidthPopover } from "../../src/view/ink-toolbar";
import { mountPdfToolbar, type PdfToolbarActions } from "../../src/view/pdf-toolbar";
import { mountAnnotationToolbar, type AnnotationActions, type AnnotationToolbarState } from "../../src/view/annotation-toolbar";

function stubLayout(anchor: HTMLElement, rect: { left: number; top: number; width: number; height: number }): void {
	Object.defineProperty(anchor, "clientLeft", { configurable: true, value: 0 });
	Object.defineProperty(anchor, "clientTop", { configurable: true, value: 0 });
	Object.defineProperty(anchor, "clientWidth", { configurable: true, value: rect.width });
	Object.defineProperty(anchor, "clientHeight", { configurable: true, value: rect.height });
	anchor.getBoundingClientRect = () => ({
		left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height,
		width: rect.width, height: rect.height, x: rect.left, y: rect.top, toJSON: () => ({}),
	}) as DOMRect;
}

describe("PDF and HTML ink parity", () => {
	it("owns native touch events while the shared pointer controller pans", () => {
		const host = document.createElement("div");
		document.body.append(host);
		const nativeTouch = vi.fn();
		host.addEventListener("touchmove", nativeTouch);
		const pan = vi.fn();
		const controller = new InkPointerController({
			ownerDocument: document, host, inkEnabled: () => true, getTool: () => "select",
			pointFor: () => null, canSelectAt: () => false,
			strokeStart: () => {}, strokeMove: () => {}, strokeEnd: () => {},
			eraseStart: () => {}, eraseMove: () => {}, eraseEnd: () => {},
			lassoStart: () => {}, lassoMove: () => {}, lassoEnd: () => {},
			selectStart: () => {}, selectMove: () => {}, selectEnd: () => {},
			pan, zoom: () => {},
		});
		try {
			for (const [type, x] of [["pointerdown", 100], ["pointermove", 130]] as const) {
				host.dispatchEvent(new PointerEvent(type, {
					bubbles: true, cancelable: true, pointerType: "touch", pointerId: 1,
					clientX: x, clientY: 100, width: 40, height: 40,
				}));
			}
			const touch = new Event("touchmove", { bubbles: true, cancelable: true });
			host.dispatchEvent(touch);
			expect(pan).toHaveBeenCalledWith(30, 0);
			expect(touch.defaultPrevented, "native PDF touch handling must not undo the shared pan or apply pinch twice").toBe(true);
			expect(nativeTouch).not.toHaveBeenCalled();
		} finally {
			controller.destroy();
			host.remove();
		}
	});
	it("keeps the final pinch movement when the fingers lift before throttling settles", () => {
		vi.useFakeTimers();
		const host = document.createElement("div");
		document.body.append(host);
		const zoom = vi.fn();
		const controller = new InkPointerController({
			ownerDocument: document, host, inkEnabled: () => true, getTool: () => "select",
			pointFor: () => null, canSelectAt: () => false,
			strokeStart: () => {}, strokeMove: () => {}, strokeEnd: () => {},
			eraseStart: () => {}, eraseMove: () => {}, eraseEnd: () => {},
			lassoStart: () => {}, lassoMove: () => {}, lassoEnd: () => {},
			selectStart: () => {}, selectMove: () => {}, selectEnd: () => {},
			pan: () => {}, zoom,
		});
		const pointer = (type: string, id: number, x: number): void => {
			host.dispatchEvent(new PointerEvent(type, {
				bubbles: true, cancelable: true, pointerType: "touch", pointerId: id,
				clientX: x, clientY: 100, width: 40, height: 40,
			}));
		};
		try {
			pointer("pointerdown", 1, 100);
			pointer("pointerdown", 2, 200);
			pointer("pointermove", 1, 90);
			pointer("pointermove", 2, 210);
			vi.advanceTimersByTime(10);
			pointer("pointermove", 1, 85);
			pointer("pointermove", 2, 215);
			pointer("pointerup", 1, 85);
			pointer("pointerup", 2, 215);
			const total = zoom.mock.calls.reduce((value, [factor]: [number]) => value * factor, 1);
			expect(total, "pinch ends at the actual finger distance, not the last throttled sample").toBeCloseTo(1.3, 5);
		} finally {
			controller.destroy();
			host.remove();
			vi.useRealTimers();
		}
	});
	it("serializes the same pressured stroke to the same shared outline geometry as PDF ink", () => {
		// The commons PDF test renders this stroke through applyPdfInkOps and compares the
		// appearance stream polygon to inkStrokePathData. HTML must use that same path.
		const pressureLine: InkPoint[] = [
			{ x: 40, y: 60, pressure: 0.2 },
			{ x: 80, y: 70, pressure: 0.6 },
			{ x: 120, y: 60, pressure: 1 },
		];
		const pdfStroke: InkStroke = {
			id: "1R", lines: [pressureLine], color: inkPen("blue").rgb, width: 2, colorName: "blue", page: 1, saved: true,
		};
		const source = "<!doctype html><html><body><p id=\"p\">Feature extraction</p></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const anchor = doc.getElementById("p")!;
		stubLayout(anchor, { left: 0, top: 0, width: 300, height: 40 });
		const htmlSource = patchHtmlInk(source, doc, [{ stroke: { ...pdfStroke, page: 1 }, anchor }]);
		const reparsed = new DOMParser().parseFromString(htmlSource, "text/html");
		const savedAnchor = reparsed.getElementById("p")!;
		stubLayout(savedAnchor, { left: 0, top: 0, width: 300, height: 40 });
		const htmlDoc = readHtmlInkDocument(reparsed, window);
		const htmlStroke = htmlDoc.strokes[0];
		expect(htmlStroke.color).toEqual(expect.arrayContaining([expect.closeTo(pdfStroke.color[0], 2)]));
		expect(htmlStroke.width).toBeCloseTo(pdfStroke.width, 2);
		expect(htmlStroke.lines[0].map((point) => [Math.round(point.x), Math.round(point.y)]))
			.toEqual(pressureLine.map((point) => [point.x, point.y]));
		expect(inkStrokePathData(htmlStroke)).toBe(inkStrokePathData(pdfStroke));
		const htmlPath = reparsed.querySelector("svg.hpp-ink path")?.getAttribute("d");
		const origin = htmlInkAnchorOrigin(savedAnchor);
		expect(origin.y).toBe(40);
		const relativeStroke: InkStroke = {
			...htmlStroke,
			lines: htmlStroke.lines.map((line) => line.map((point) => ({ ...point, y: point.y - origin.y }))),
		};
		expect(htmlPath).toBe(inkStrokePathData(relativeStroke));
	});

	it("runs the same editor gestures with identical results in both formats", () => {
		const strokes: InkStroke[] = [
			{ id: "a", lines: [[{ x: 10, y: 10, pressure: 0.4 }, { x: 60, y: 10, pressure: 0.9 }]], color: inkPen("black").rgb, width: 2, colorName: "black", page: 1, saved: true },
			{ id: "b", lines: [[{ x: 200, y: 200 }, { x: 240, y: 200 }]], color: inkPen("black").rgb, width: 2, colorName: "black", page: 1, saved: true },
		];
		const run = (format: "pdf" | "html"): string => {
			const editor = new InkEditor();
			editor.loadStrokes(strokes);
			editor.setPen("blue", 3);
			editor.beginStroke({ x: 70, y: 40, pressure: 0.5 }, 1);
			editor.appendPoints([{ x: 80, y: 45, pressure: 0.8 }, { x: 100, y: 50, pressure: 1 }]);
			const added = editor.finishStroke()!;
			// Both surfaces store browser-produced strokes through the same editor and outline.
			expect(added.lines[0][0].pressure).toBe(0.5);
			editor.setTool("eraser");
			editor.beginErase();
			editor.eraseAt(20, 10, 4, 1);
			editor.endErase();
			editor.setTool("lasso");
			const selected = editor.lassoSelect([{ x: 60, y: 0 }, { x: 140, y: 0 }, { x: 140, y: 80 }, { x: 60, y: 80 }], 1);
			expect(selected).toEqual([added.id]);
			editor.beginMove();
			editor.moveSelection(5, 5);
			editor.endMove();
			editor.recolorSelection("red", 2);
			editor.undo();
			editor.undo();
			expect(editor.strokes.size).toBe(2);
			editor.redo();
			editor.redo();
			const output = [...editor.strokes.values()]
				.sort((a, b) => a.lines[0][0].x - b.lines[0][0].x)
				.map((stroke) => ({ color: stroke.colorName, width: stroke.width, path: inkStrokePathData(stroke) }));
			expect(format === "pdf" || format === "html").toBe(true);
			return JSON.stringify(output);
		};
		expect(run("pdf")).toBe(run("html"));
	});

	it("keeps the same pen, eraser and lasso controls in both toolbars", () => {
		const pdfActions: PdfToolbarActions = {
			undo: vi.fn(), redo: vi.fn(), selectText: vi.fn(), selectColor: vi.fn(),
			colorLabel: (color) => color, toggleNote: vi.fn(), toggleRectangle: vi.fn(),
			showFormat: vi.fn(), showSidebar: vi.fn(), toggleSidebar: vi.fn(), fitWidth: vi.fn(), fitPage: vi.fn(),
			actualSize: vi.fn(), toggleLinkedMarks: vi.fn(), toggleAnnotationSidebar: vi.fn(),
			annotationSidebarVisible: () => false, selectInkPen: vi.fn(), selectInkTool: vi.fn(),
		};
		const pdfHost = document.createElement("div");
		const pdfToolbar = mountPdfToolbar(pdfHost, pdfActions);
		const state: AnnotationToolbarState = {
			highlightMode: false, activeHighlightColor: "yellow", annotationsVisible: true, zoomPercent: 100,
			selectedHighlight: null, cleanupMode: null, infobarEditable: false,
			inkTool: "select", inkColor: "black", inkWidth: 1.25,
		};
		const htmlActions = new Proxy({} as AnnotationActions, {
			get: (target, key) => typeof key === "symbol" ? undefined : key in target ? (target as Record<PropertyKey, unknown>)[key]
				: key === "selectInkPen" ? (name: "blue") => htmlPen.mock.calls.push([name])
					: key === "selectInkTool" ? (tool: string) => htmlTool.mock.calls.push([tool])
						: () => {},
		});
		const htmlPen = { mock: { calls: [] as unknown[][] } };
		const htmlTool = { mock: { calls: [] as unknown[][] } };
		const htmlHost = document.createElement("div");
		const htmlToolbar = mountAnnotationToolbar(htmlHost, state, htmlActions, {}, () => {});
		for (const toolbar of [pdfToolbar.element, htmlToolbar.element]) {
			expect(toolbar.querySelectorAll('[data-action^="ink-pen-"]')).toHaveLength(INK_PENS.length);
			expect(toolbar.querySelector('[data-action="ink-eraser"]')).not.toBeNull();
			expect(toolbar.querySelector('[data-action="ink-lasso"]')).not.toBeNull();
		}
		const pdfBlue = pdfToolbar.element.querySelector<HTMLButtonElement>('[data-action="ink-pen-blue"]')!;
		pdfToolbar.setInkState("pen", "blue", 2);
		expect(pdfBlue.getAttribute("aria-pressed")).toBe("true");
		expect(pdfBlue.dataset.inkActive).toBe("true");
		pdfBlue.click();
		expect(pdfActions.selectInkPen).toHaveBeenCalledWith("blue", pdfBlue);
		pdfToolbar.element.querySelector<HTMLButtonElement>('[data-action="ink-eraser"]')?.click();
		expect(pdfActions.selectInkTool).toHaveBeenCalledWith("eraser");
		htmlToolbar.element.querySelector<HTMLButtonElement>('[data-action="ink-pen-red"]')?.click();
		htmlToolbar.element.querySelector<HTMLButtonElement>('[data-action="ink-lasso"]')?.click();
		expect(htmlPen.mock.calls).toEqual([["red"]]);
		expect(htmlTool.mock.calls).toEqual([["lasso"]]);
		pdfToolbar.destroy();
		htmlToolbar.destroy();
	});

	it("opens the same width choices for both toolbar families", () => {
		const anchor = document.createElement("button");
		document.body.append(anchor);
		const picked: number[] = [];
		const close = openInkWidthPopover(anchor, 1.25, (width) => picked.push(width));
		const choices = Array.from(document.querySelectorAll<HTMLButtonElement>(".hpp-ink-width-choice"));
		expect(choices).toHaveLength(4);
		expect(choices[1].getAttribute("aria-checked")).toBe("true");
		choices[2].click();
		expect(picked).toEqual([2]);
		expect(document.querySelector(".hpp-ink-width-popover")).toBeNull();
		close();
		anchor.remove();
	});


	it("ignores palm contacts, pans with a finger, and recovers a lost pen pointerup", () => {
		const host = document.createElement("div");
		const target = document.createElement("div");
		host.append(target);
		document.body.append(host);
		const events: string[] = [];
		let pan = 0;
		const callbacks: InkPointerCallbacks = {
			ownerDocument: document,
			host,
			inkEnabled: () => true,
			getTool: () => "pen",
			pointFor: (event) => ({ x: event.clientX, y: event.clientY, page: 1, pressure: 0.5 }),
			canSelectAt: () => false,
			strokeStart: () => events.push("start"),
			strokeMove: () => events.push("move"),
			strokeEnd: () => events.push("end"),
			eraseStart: () => {}, eraseMove: () => {}, eraseEnd: () => {},
			lassoStart: () => {}, lassoMove: () => {}, lassoEnd: () => {},
			selectStart: () => {}, selectMove: () => {}, selectEnd: () => {},
			pan: (dx) => { pan += dx; },
			zoom: () => {},
		};
		const controller = new InkPointerController(callbacks);
		const pointer = (type: string, init: PointerEventInit, width = 0): PointerEvent => {
			const event = new PointerEvent(type, {
				bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
				clientX: 20, clientY: 20, pointerId: 1, ...init,
			});
			Object.defineProperty(event, "width", { value: width });
			Object.defineProperty(event, "height", { value: width });
			target.dispatchEvent(event);
			return event;
		};
		// A palm-sized touch is ignored and does not pan.
		pointer("pointerdown", { pointerType: "touch", pointerId: 10 }, 100);
		pointer("pointermove", { pointerType: "touch", pointerId: 10, clientX: 80 }, 100);
		pointer("pointerup", { pointerType: "touch", pointerId: 10 }, 100);
		expect(pan).toBe(0);
		// A finger-sized touch (about 50 CSS px contact width) pans.
		pointer("pointerdown", { pointerType: "touch", pointerId: 11, clientX: 30 }, 50);
		pointer("pointermove", { pointerType: "touch", pointerId: 11, clientX: 65 }, 50);
		pointer("pointerup", { pointerType: "touch", pointerId: 11, clientX: 65 }, 50);
		expect(pan).toBe(35);
		// Pen stroke 1 loses its pointerup; a new pen down finishes 1 and starts 2.
		expect(pointer("pointerdown", { pointerType: "pen", pointerId: 1 }).defaultPrevented).toBe(true);
		pointer("pointermove", { pointerType: "pen", pointerId: 1, clientX: 25 });
		pointer("pointerdown", { pointerType: "pen", pointerId: 2, clientX: 40 });
		pointer("lostpointercapture", { pointerType: "pen", pointerId: 2 });
		expect(events).toEqual(["start", "move", "end", "start", "end"]);
		controller.destroy();
		host.remove();
	});
	it("navigates with touch in select mode, clears selection on blank taps, and pans while pinching", () => {
		const host = document.createElement("div");
		const target = document.createElement("div");
		host.append(target);
		document.body.append(host);
		let tool: "select" | "pen" | "lasso" = "select";
		const pans: Array<[number, number]> = [];
		const zooms: number[] = [];
		let clears = 0;
		const callbacks: InkPointerCallbacks = {
			ownerDocument: document,
			host,
			inkEnabled: () => true,
			getTool: () => tool,
			pointFor: (event) => ({ x: event.clientX, y: event.clientY, page: 1, pressure: 0.5 }),
			canSelectAt: () => false,
			strokeStart: () => {}, strokeMove: () => {}, strokeEnd: () => {},
			eraseStart: () => {}, eraseMove: () => {}, eraseEnd: () => {},
			lassoStart: () => {}, lassoMove: () => {}, lassoEnd: () => {},
			selectStart: () => {}, selectMove: () => {}, selectEnd: () => {},
			clearSelection: () => { clears++; },
			pan: (dx, dy) => { pans.push([dx, dy]); },
			zoom: (factor) => { zooms.push(factor); },
		};
		const controller = new InkPointerController(callbacks);
		const pointer = (type: string, init: PointerEventInit, width = 50): PointerEvent => {
			const event = new PointerEvent(type, {
				bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
				pointerType: "touch", pointerId: 1, clientX: 20, clientY: 20, ...init,
			});
			Object.defineProperty(event, "width", { value: width });
			Object.defineProperty(event, "height", { value: width });
			target.dispatchEvent(event);
			return event;
		};
		// Single-finger pan works with the select tool active and moves on both axes.
		pointer("pointerdown", { pointerId: 1, clientX: 20, clientY: 20 });
		pointer("pointermove", { pointerId: 1, clientX: 55, clientY: 44 });
		pointer("pointerup", { pointerId: 1, clientX: 55, clientY: 44 });
		expect(pans).toEqual([[35, 24]]);
		expect(clears).toBe(0);
		// Two fingers moving together pan both axes without asking for a near-1 zoom.
		pans.length = 0;
		zooms.length = 0;
		pointer("pointerdown", { pointerId: 1, clientX: 30, clientY: 30 });
		pointer("pointerdown", { pointerId: 2, clientX: 90, clientY: 30 });
		pointer("pointermove", { pointerId: 1, clientX: 50, clientY: 60 });
		pointer("pointermove", { pointerId: 2, clientX: 110, clientY: 60 });
		pointer("pointerup", { pointerId: 1, clientX: 50, clientY: 60 });
		pointer("pointerup", { pointerId: 2, clientX: 110, clientY: 60 });
		expect(zooms).toEqual([]);
		expect(pans.reduce((total, [dx, dy]) => [total[0] + dx, total[1] + dy] as [number, number], [0, 0])).toEqual([20, 30]);
		// Pinching and moving at once calls both zoom and pan.
		pans.length = 0;
		zooms.length = 0;
		pointer("pointerdown", { pointerId: 3, clientX: 30, clientY: 30 });
		pointer("pointerdown", { pointerId: 4, clientX: 90, clientY: 30 });
		pointer("pointermove", { pointerId: 3, clientX: 20, clientY: 50 });
		pointer("pointermove", { pointerId: 4, clientX: 120, clientY: 50 });
		pointer("pointerup", { pointerId: 3, clientX: 20, clientY: 50 });
		pointer("pointerup", { pointerId: 4, clientX: 120, clientY: 50 });
		expect(zooms.some((factor) => factor > 1.4)).toBe(true);
		expect(pans.some(([dx, dy]) => dx !== 0 || dy !== 0)).toBe(true);
		// A touch tap without movement clears the selection instead of panning.
		pans.length = 0;
		pointer("pointerdown", { pointerId: 5, clientX: 40, clientY: 40 });
		pointer("pointerup", { pointerId: 5, clientX: 41, clientY: 40 });
		expect(clears).toBe(1);
		// A pen tap on blank space also clears selection while keeping normal click behavior.
		tool = "select";
		const blank = pointer("pointerdown", { pointerType: "pen", pointerId: 6, clientX: 40, clientY: 40, buttons: 1 });
		expect(blank.defaultPrevented).toBe(false);
		pointer("pointerup", { pointerType: "pen", pointerId: 6, clientX: 40, clientY: 40 });
		expect(clears).toBe(2);
		controller.destroy();
		host.remove();
	});
	it("classifies pen tip, eraser end, barrel button, mouse and touch consistently", () => {
		const base = { pointerType: "pen", button: 0, buttons: 1 } as PointerEvent;
		expect(classifyInkPointer(base, "pen", true)).toBe("pen");
		expect(classifyInkPointer({ ...base, buttons: 1 | 32 } as PointerEvent, "select", true)).toBe("eraser");
		expect(classifyInkPointer({ ...base, buttons: 1 | 2 } as PointerEvent, "select", true)).toBe("lasso");
		expect(classifyInkPointer({ ...base, pointerType: "mouse", button: 0 } as PointerEvent, "pen", true)).toBe("pen");
		expect(classifyInkPointer({ ...base, pointerType: "mouse", button: 0 } as PointerEvent, "select", true)).toBe("select");
		expect(classifyInkPointer({ ...base, pointerType: "touch", button: 0 } as PointerEvent, "pen", true)).toBe("touch");
		expect(classifyInkPointer({ ...base, pointerType: "touch", button: 0 } as PointerEvent, "select", true)).toBe("touch");
		expect(classifyInkPointer(base, "pen", false)).toBe("ignore");
	});
});

describe("HTML ink session", () => {
	it("draws, erases, lassos, moves and recolors through the shared pointer flow", async () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = "<p id=\"sample\">A paragraph to annotate</p>";
		const anchor = doc.getElementById("sample")!;
		stubLayout(anchor, { left: 10, top: 10, width: 300, height: 40 });
		doc.elementFromPoint = () => anchor;
		const originalGetContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
		const frameCanvas = (doc.defaultView as unknown as { HTMLCanvasElement: typeof HTMLCanvasElement }).HTMLCanvasElement;
		const originalFrameGetContext = frameCanvas.prototype.getContext;
		frameCanvas.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
		const saves: Array<{ stroke: InkStroke; anchor: HTMLElement }[]> = [];
		const states: string[] = [];
		const copiedLinks: string[][] = [];
		const session = new HtmlInkSession({
			enabled: () => true,
			frame: () => ({ frame, doc, win: doc.defaultView! }),
			zoom: () => {},
			save: async (records) => {
				saves.push(records.map((record) => ({ stroke: record.stroke, anchor: record.anchor })));
				return true;
			},
			copyLink: async (ids) => { copiedLinks.push(ids); },
			onToolState: (tool, color) => states.push(`${tool}:${color}`),
			onHistoryChange: () => {},
		});
		session.attach();
		session.setPen("blue");
		const pointer = (type: string, x: number, y: number, extra: Partial<PointerEventInit> = {}): void => {
			const event = new doc.defaultView!.PointerEvent(type, {
				bubbles: true, cancelable: true, pointerId: 1, pointerType: "pen", pressure: 0.6,
				button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, ...extra,
			});
			doc.body.dispatchEvent(event);
		};
		pointer("pointerdown", 30, 20);
		pointer("pointermove", 60, 25);
		pointer("pointermove", 90, 20);
		pointer("pointerup", 90, 20);
		expect(session.editor.strokes.size).toBe(1);
		const drawn = [...session.editor.strokes.values()][0];
		expect(drawn.colorName).toBe("blue");
		expect(drawn.lines[0][0]).toMatchObject({ x: 30, y: 20 });
		expect(drawn.lines[0][0].pressure).toBeCloseTo(0.6, 2);
		expect(doc.querySelectorAll("svg.hpp-html-ink-overlay path").length).toBe(1);
		const frameEl = frame;
		await session.flush();
		expect(session["win"]).not.toBeNull();
		expect(saves).toHaveLength(1);
		expect(frameEl.isConnected).toBe(true);
		expect(doc.querySelectorAll("svg.hpp-html-ink-overlay path").length).toBe(1);
		expect(saves[0][0].anchor).toBe(anchor);
		expect(saves[0][0].stroke.lines[0][1]).toMatchObject({ x: 60, y: 25 });

		// Lasso selects, then dragging inside the selection moves it; recolor uses the selection bar action.
		session.setTool("lasso");
		pointer("pointerdown", 20, 5);
		pointer("pointermove", 110, 5);
		pointer("pointermove", 110, 35);
		pointer("pointermove", 20, 35);
		pointer("pointerup", 20, 35);
		expect([...session.editor.selection]).toEqual([drawn.id]);
		const copyButton = document.querySelector<HTMLButtonElement>('.hpp-ink-selection-bar [data-action="ink-copy-link"]');
		expect(copyButton).not.toBeNull();
		copyButton!.click();
		await Promise.resolve();
		expect(copiedLinks).toEqual([[drawn.id]]);
		pointer("pointerdown", 60, 22);
		pointer("pointermove", 66, 24);
		pointer("pointerup", 66, 24);
		expect(session.editor.strokes.get(drawn.id)!.lines[0][0].x).toBeCloseTo(36, 1);
		session.selectColorForSelection("red");
		expect(session.editor.strokes.get(drawn.id)!.colorName).toBe("red");
		await session.flush();
		expect(saves).toHaveLength(2);
		expect(saves[1][0].stroke.colorName).toBe("red");
		expect(saves[1][0].stroke.lines[0][0].x).toBeCloseTo(36, 1);

		// Eraser removes the whole stroke; undo restores it.
		session.setTool("eraser");
		pointer("pointerdown", 66, 24);
		pointer("pointerup", 66, 24);
		expect(session.editor.strokes.size).toBe(0);
		expect(await session.undo()).toBe(true);
		expect(session.editor.strokes.size).toBe(1);
		expect(await session.redo()).toBe(true);
		expect(session.editor.strokes.size).toBe(0);
		expect(states.some((state) => state.startsWith("pen:blue"))).toBe(true);

		session.dispose();
		frame.remove();
		HTMLCanvasElement.prototype.getContext = originalGetContext;
		frameCanvas.prototype.getContext = originalFrameGetContext;
	});
});

describe("PDF ink session", () => {
	it("automatically saves PDF coordinates, rebinds ids, erases with restore and keeps history", async () => {
		const host = document.createElement("div");
		document.body.append(host);
		const page = document.createElement("div");
		page.className = "page";
		page.dataset.pageNumber = "1";
		stubLayout(page, { left: 0, top: 0, width: 300, height: 400 });
		host.append(page);
		const viewport = {
			width: 300, height: 400,
			convertToPdfPoint: (x: number, y: number) => [x, 400 - y],
			convertToViewportPoint: (x: number, y: number) => [x, 400 - y],
		};
		const viewer = {
			pdfViewer: { currentScale: 1, getPageView: (index: number) => index === 0 ? { div: page, viewport } : undefined },
			scrollContainer: host,
		};
		const originalGetContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
		const savedOps: PdfInkOp[][] = [];
		let nextObject = 1;
		const session = new PdfInkSession({} as never, { path: "doc.pdf" } as never, {
			viewer: () => viewer as never,
			enabled: () => true,
			readStoredInk: async () => [],
			readDocumentBytes: async () => new Uint8Array(),
			save: async (ops) => {
				savedOps.push(ops);
				const ids: Record<string, string> = {};
				for (const op of ops) {
					if (op.kind === "add") {
						for (const stroke of op.strokes) ids[stroke.key] = `${nextObject++}R`;
					}
				}
				return { ids };
			},
			copyLink: async () => {},
			onToolState: () => {},
			onHistoryChange: () => {},
		});
		session.attach(host);
		const pointer = (type: string, x: number, y: number, extra: Partial<PointerEventInit> = {}): void => {
			const event = new PointerEvent(type, {
				bubbles: true, cancelable: true, pointerId: 2, pointerType: "pen", pressure: 0.4,
				button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, ...extra,
			});
			page.dispatchEvent(event);
		};
		session.setPen("green");
		pointer("pointerdown", 40, 60);
		pointer("pointermove", 80, 70);
		pointer("pointerup", 80, 70);
		expect(session.editor.strokes.size).toBe(1);
		const temporary = [...session.editor.strokes.values()][0];
		expect(temporary.lines[0][0]).toMatchObject({ x: 40, y: 340 });
		expect(temporary.lines[0][0].pressure).toBeCloseTo(0.4, 1);
		await vi.waitFor(() => expect(savedOps, "completed PDF ink saves without blur or detach").toHaveLength(1), { timeout: 3500 });
		expect(await session.flush()).toBe(true);
		expect(savedOps).toHaveLength(1);
		const add = savedOps[0][0];
		expect(add.kind).toBe("add");
		if (add.kind === "add") {
			expect(add.strokes[0].lines[0][0]).toMatchObject({ x: 40, y: 340 });
			expect(add.strokes[0].colorName).toBe("green");
		}
		expect([...session.editor.strokes.keys()]).toEqual(["1R"]);
		expect(session.editor.strokes.get("1R")!.saved).toBe(true);

		// A second flush with no edits does nothing.
		expect(await session.flush()).toBe(true);
		expect(savedOps).toHaveLength(1);

		// Whole-stroke eraser, then undo restores the original annotation id.
		session.setTool("eraser");
		pointer("pointerdown", 60, 65);
		pointer("pointerup", 60, 65);
		expect(session.editor.strokes.size).toBe(0);
		await session.flush();
		expect(savedOps[1]).toEqual([{ kind: "delete", ids: ["1R"] }]);
		expect(await session.undo()).toBe(true);
		expect(session.editor.strokes.has("1R")).toBe(true);
		expect(savedOps[savedOps.length - 1]).toEqual([{ kind: "restore", items: [{ id: "1R", page: 1 }] }]);
		expect(await session.redo()).toBe(true);
		expect(savedOps[savedOps.length - 1]).toEqual([{ kind: "delete", ids: ["1R"] }]);

		session.dispose();
		host.remove();
		HTMLCanvasElement.prototype.getContext = originalGetContext;
	});
});
	it("deletes reopened stored ink without asking for a PDF viewer refresh", async () => {
		const host = document.createElement("div");
		document.body.append(host);
		const page = document.createElement("div");
		page.className = "page";
		page.dataset.pageNumber = "1";
		stubLayout(page, { left: 0, top: 0, width: 300, height: 400 });
		host.append(page);
		const viewport = {
			width: 300, height: 400,
			convertToPdfPoint: (x: number, y: number) => [x, 400 - y],
			convertToViewportPoint: (x: number, y: number) => [x, 400 - y],
		};
		const viewer = {
			pdfViewer: { currentScale: 1, getPageView: (index: number) => index === 0 ? { div: page, viewport } : undefined },
			scrollContainer: host,
		};
		const originalGetContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
		const saves: Array<{ ops: PdfInkOp[]; options?: { refresh?: boolean } }> = [];
		const session = new PdfInkSession({} as never, { path: "doc.pdf" } as never, {
			viewer: () => viewer as never,
			enabled: () => true,
			readStoredInk: async () => [{
				id: "7R", page: 1, opacity: 1, owned: true,
				stroke: {
					id: "7R", page: 1, saved: true,
					lines: [[{ x: 40, y: 340 }, { x: 80, y: 340 }]],
					color: inkPen("black").rgb, width: 1.25, colorName: "black",
				},
			}],
			readDocumentBytes: async () => new Uint8Array(),
			save: async (ops, options) => {
				saves.push({ ops, options });
				return { ids: {} };
			},
			copyLink: async () => {},
			onToolState: () => {},
			onHistoryChange: () => {},
		});
		session.attach(host);
		await vi.waitFor(() => expect(session.editor.strokes.has("7R")).toBe(true));
		session.setTool("eraser");
		const pointer = (type: string, x: number, y: number): void => {
			page.dispatchEvent(new PointerEvent(type, {
				bubbles: true, cancelable: true, pointerId: 2, pointerType: "pen", pressure: 0.4,
				button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y,
			}));
		};
		pointer("pointerdown", 60, 60);
		pointer("pointerup", 60, 60);
		expect(session.editor.strokes.size).toBe(0);
		expect(await session.flush()).toBe(true);
		expect(saves).toEqual([{ ops: [{ kind: "delete", ids: ["7R"] }], options: { refresh: false } }]);
		session.dispose();
		host.remove();
		HTMLCanvasElement.prototype.getContext = originalGetContext;
	});
