import { describe, expect, it, vi } from "vitest";
import { App } from "obsidian";
import { createNativeFindBar, findTextInDocument } from "../../src/view/native-find";

describe("HTML++ native find", () => {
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
			["target", false],
			["target", true],
			["target", false],
			["target", true],
		]);
		expect(onClose).toHaveBeenCalledTimes(2);
	});
});
