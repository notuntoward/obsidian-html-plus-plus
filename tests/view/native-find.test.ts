import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { createNativeFindBar, findTextInDocument, SnapshotFind } from "../../src/view/native-find";

describe("HTML++ native find", () => {
	it("schedules and clears search markers in the snapshot's window, not the active pop-out", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const snapshot = document.implementation.createHTMLDocument("snapshot");
		const frame = popout.createElement("iframe");
		popout.body.append(frame);
		snapshot.body.innerHTML = "<p>needle</p>";
		const paragraph = snapshot.querySelector("p")!;
		Object.defineProperty(paragraph, "scrollIntoView", { value: vi.fn() });
		Object.defineProperty(popout, "activeElement", { value: frame });
		const activeRaf = vi.fn();
		vi.stubGlobal("activeDocument", popout);
		vi.stubGlobal("activeWindow", { requestAnimationFrame: activeRaf });
		Object.defineProperty(popout, "defaultView", {
			value: { getComputedStyle: () => ({ getPropertyValue: () => "#705dcf" }) },
		});
		const fonts = new EventTarget();
		Object.defineProperty(snapshot, "fonts", { value: fonts });
		const requestAnimationFrame = vi.fn(() => 17);
		const cancelAnimationFrame = vi.fn();
		const owner = {
			frameElement: frame,
			innerWidth: 800,
			innerHeight: 600,
			requestAnimationFrame,
			cancelAnimationFrame,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			scrollBy: vi.fn(),
			NodeFilter,
			getComputedStyle: () => ({
				display: "block", visibility: "visible", font: "16px sans-serif", lineHeight: "normal",
				overflowX: "visible", overflowY: "visible",
			}),
			ResizeObserver: class { observe() {} disconnect() {} },
			MutationObserver: class { observe() {} disconnect() {} },
			CSSStyleSheet: class { replaceSync() {} },
			CSS: { highlights: { set: vi.fn(), delete: vi.fn() } },
			Highlight: class {},
		};
		Object.defineProperty(snapshot, "defaultView", { value: owner });
		const createRange = snapshot.createRange.bind(snapshot);
		vi.spyOn(snapshot, "createRange").mockImplementation(() => {
			const range = createRange();
			const rect = new DOMRect(10, 10, 40, 16);
			Object.defineProperty(range, "getClientRects", { value: () => [rect] });
			Object.defineProperty(range, "getBoundingClientRect", { value: () => rect });
			return range;
		});
		const context: CanvasRenderingContext2D = Object.create(null);
		context.font = "";
		Object.defineProperty(context, "measureText", {
			value: () => ({
				fontBoundingBoxAscent: 12, fontBoundingBoxDescent: 4,
				actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 4,
			}),
		});
		const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
		try {
			const find = new SnapshotFind(snapshot);
			expect(find.search("needle", false, true)).toBe("1 of 1 match");
			expect(snapshot.querySelector("[data-hpp-find-overlay]")).not.toBeNull();
			snapshot.dispatchEvent(new Event("scroll"));
			expect(requestAnimationFrame).toHaveBeenCalledOnce();
			expect(activeRaf).not.toHaveBeenCalled();
			find.clear();
			expect(cancelAnimationFrame).toHaveBeenCalledWith(17);
			expect(snapshot.querySelector("[data-hpp-find-overlay]")).toBeNull();
		} finally {
			canvas.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it("uses the frame's native find with literal, case-insensitive, wrapping options", () => {
		const frame = window.document.createElement("iframe");
		window.document.body.appendChild(frame);
		const document = frame.contentDocument!;
		const find = vi.fn(() => true);
		Object.defineProperty(document.defaultView, "find", {
			configurable: true,
			value: find,
		});

		expect(findTextInDocument(document, "  target phrase  ", true)).toBe("found");
		expect(find).toHaveBeenCalledWith("target phrase", false, true, true, false, false, false);
		frame.remove();
	});

	it("reports empty, unavailable, and unsuccessful searches distinctly", () => {
		const frame = window.document.createElement("iframe");
		window.document.body.appendChild(frame);
		const emptyDocument = frame.contentDocument!;
		const find = vi.fn(() => false);
		Object.defineProperty(emptyDocument.defaultView, "find", {
			configurable: true,
			value: find,
		});

		expect(findTextInDocument(emptyDocument, " \n ")).toBe("empty");
		expect(find).not.toHaveBeenCalled();
		expect(findTextInDocument(window.document, "target")).toBe("unavailable");
		expect(findTextInDocument(emptyDocument, "missing")).toBe("not-found");
		frame.remove();
	});

	it("restarts a changed query from the start of the snapshot", () => {
		const frame = window.document.createElement("iframe");
		window.document.body.appendChild(frame);
		const document = frame.contentDocument!;
		document.body.innerHTML = "<p>alpha beta</p><p>beta alpha</p>";
		const find = vi.fn(() => true);
		Object.defineProperty(document.defaultView, "find", {
			configurable: true,
			value: find,
		});
		const removeAllRanges = vi.spyOn(document.defaultView!.getSelection()!, "removeAllRanges");
		const addRange = vi.spyOn(document.defaultView!.getSelection()!, "addRange");

		expect(findTextInDocument(document, "alpha", false, true)).toBe("found");
		expect(removeAllRanges).toHaveBeenCalled();
		expect(addRange).toHaveBeenCalledOnce();
		expect(find).toHaveBeenCalledWith("alpha", false, false, true, false, false, false);
		frame.remove();
	});

	it("wires the accessible find controls to search direction and close actions", () => {
		new App();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const onFind = vi.fn();
		const onClose = vi.fn();
		const bar = createNativeFindBar(container, onFind, onClose);

		expect(bar.input.getAttribute("aria-label")).toBe("Find in HTML snapshot");
		expect(bar.status.getAttribute("aria-live")).toBe("polite");

		bar.input.value = "target";
		bar.input.dispatchEvent(new Event("input", { bubbles: true }));
		bar.input.dispatchEvent(
			new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }),
		);
		container.querySelector<HTMLButtonElement>(".hpp-find-next")!.click();
		container.querySelector<HTMLButtonElement>(".hpp-find-previous")!.click();
		bar.input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		container.querySelector<HTMLButtonElement>(".hpp-find-close")!.click();

		expect(onFind.mock.calls).toEqual([
			["target", false, true],
			["target", true],
			["target", false],
			["target", true],
		]);
		expect(onClose).toHaveBeenCalledTimes(2);
	});
});
