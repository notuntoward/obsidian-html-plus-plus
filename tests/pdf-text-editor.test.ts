import { afterEach, describe, expect, it } from "vitest";
import { editPdfFreeTextInline } from "../src/view/pdf-text-editor";

afterEach(() => { document.body.innerHTML = ""; });

function open(initialText = "My conclusion") {
	const promise = editPdfFreeTextInline({
		doc: document,
		rect: { left: 120, top: 80, width: 90, height: 60 },
		fontSize: 12,
		initialText,
	});
	const textarea = document.querySelector<HTMLTextAreaElement>("textarea.hpp-pdf-text-editor");
	if (!textarea) throw new Error("editor was not created");
	return { promise, textarea };
}

describe("inline PDF text editor", () => {
	it("positions itself over the text box at the PDF font size and saves with Ctrl+Enter", async () => {
		const { promise, textarea } = open();
		expect(textarea.value).toBe("My conclusion");
		expect(textarea.style.left).toBe("120px");
		expect(textarea.style.top).toBe("80px");
		expect(textarea.style.width).toBe("90px");
		expect(textarea.style.fontSize).toBe("12px");
		expect(document.activeElement).toBe(textarea);
		textarea.value = "Updated text";
		const event = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true });
		textarea.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		await expect(promise).resolves.toBe("Updated text");
		expect(document.querySelector("textarea.hpp-pdf-text-editor")).toBeNull();
	});

	it("adds a newline with Enter and grows downward as the content scrolls", async () => {
		const { promise, textarea } = open();
		const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
		textarea.dispatchEvent(enter);
		expect(enter.defaultPrevented).toBe(false);
		Object.defineProperty(textarea, "scrollHeight", { configurable: true, get: () => 130 });
		textarea.dispatchEvent(new Event("input", { bubbles: true }));
		expect(textarea.style.height).toBe("130px");
		textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		await expect(promise).resolves.toBeNull();
	});

	it("saves when clicking outside and ignores clicks inside the editor", async () => {
		const { promise, textarea } = open("Start");
		textarea.value = "After outside";
		textarea.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
		let settled = false;
		void promise.then(() => { settled = true; });
		await Promise.resolve();
		expect(settled).toBe(false);
		const outside = document.createElement("div");
		document.body.append(outside);
		outside.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
		await expect(promise).resolves.toBe("After outside");
		expect(document.querySelector("textarea.hpp-pdf-text-editor")).toBeNull();
	});
});
