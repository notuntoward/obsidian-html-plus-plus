import { describe, expect, it, vi } from "vitest";
import { installSnapshotGestures } from "../../src/view/snapshot-gestures";

function secondDocument(): Document {
	const doc = document.implementation.createHTMLDocument("snapshot");
	Object.defineProperty(doc, "defaultView", { value: document.defaultView });
	return doc;
}

describe("snapshot gestures in a second document", () => {
	it("accumulates small pinch deltas and follows toolbar zoom changes", () => {
		const doc = secondDocument();
		let percent = 100;
		const cleanup = installSnapshotGestures(doc, window, () => percent, (value) => { percent = Math.round(value); });
		const wheel = () => doc.body.dispatchEvent(new WheelEvent("wheel", {
			bubbles: true, cancelable: true, ctrlKey: true, deltaY: -0.5,
		}));
		for (let index = 0; index < 20; index++) wheel();
		expect(percent).toBe(102);
		percent = 150;
		for (let index = 0; index < 20; index++) wheel();
		expect(percent).toBe(153);
		cleanup();
	});
	it("normalizes wheel units, leaves normal scrolling native, and removes listeners", () => {
		const doc = secondDocument();
		const zoom = vi.fn();
		const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
		const cleanup = installSnapshotGestures(doc, window, () => 100, zoom);
		const plain = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 30 });
		doc.body.dispatchEvent(plain);
		expect(plain.defaultPrevented).toBe(false);
		expect(zoom).not.toHaveBeenCalled();
		const pinch = new WheelEvent("wheel", {
			bubbles: true, cancelable: true, ctrlKey: true, deltaMode: 1, deltaY: -2, clientX: 80, clientY: 60,
		});
		doc.body.dispatchEvent(pinch);
		expect(pinch.defaultPrevented).toBe(true);
		expect(zoom).toHaveBeenCalledWith(100 * Math.exp(0.064), { x: 80, y: 60 });
		doc.body.dispatchEvent(new WheelEvent("wheel", {
			bubbles: true, cancelable: true, shiftKey: true, deltaMode: 1, deltaY: 2,
		}));
		expect(scroll).toHaveBeenCalledWith({ left: 32, behavior: "instant" });
		cleanup();
		zoom.mockClear();
		doc.body.dispatchEvent(pinch);
		expect(zoom).not.toHaveBeenCalled();
		scroll.mockRestore();
	});

	it("skips touch pan and zoom when another controller owns touch gestures", () => {
		const doc = secondDocument();
		const root = doc.documentElement;
		const zoom = vi.fn();
		const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
		const cleanup = installSnapshotGestures(doc, window, () => 100, zoom, { handleTouch: () => false });
		const touch = (type: string, points: Array<{ clientX: number; clientY: number }>): Event => {
			const event = new Event(type, { bubbles: true, cancelable: true });
			Object.defineProperty(event, "touches", { value: points });
			doc.body.dispatchEvent(event);
			return event;
		};
		const start = touch("touchstart", [{ clientX: 100, clientY: 100 }, { clientX: 180, clientY: 100 }]);
		expect(start.defaultPrevented).toBe(false);
		touch("touchmove", [{ clientX: 80, clientY: 120 }, { clientX: 200, clientY: 120 }]);
		touch("touchend", []);
		expect(zoom).not.toHaveBeenCalled();
		expect(scroll).not.toHaveBeenCalled();
		expect(root.classList.contains("hpp-panning")).toBe(false);
		cleanup();
		scroll.mockRestore();
	});
	it("releases a captured pan on blur and does not intercept editable Space keys", () => {
		const doc = secondDocument();
		const root = doc.documentElement;
		root.setPointerCapture = vi.fn();
		root.hasPointerCapture = vi.fn(() => true);
		root.releasePointerCapture = vi.fn();
		const cleanup = installSnapshotGestures(doc, window, () => 100, vi.fn());
		const input = doc.createElement("textarea");
		doc.body.append(input);
		const space = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space" });
		input.dispatchEvent(space);
		expect(space.defaultPrevented).toBe(false);
		doc.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code: "Space" }));
		doc.body.dispatchEvent(new PointerEvent("pointerdown", {
			bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: 0,
		}));
		expect(root.classList.contains("hpp-panning")).toBe(true);
		window.dispatchEvent(new Event("blur"));
		expect(root.releasePointerCapture).toHaveBeenCalledWith(7);
		expect(root.classList.contains("hpp-panning")).toBe(false);
		const next = new PointerEvent("pointerdown", {
			bubbles: true, cancelable: true, pointerId: 8, pointerType: "mouse", button: 0,
		});
		doc.body.dispatchEvent(next);
		expect(next.defaultPrevented).toBe(false);
		cleanup();
	});
});
