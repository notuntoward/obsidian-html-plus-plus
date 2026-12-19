import { describe, expect, it, vi } from "vitest";

// Obsidian's real setIcon replaces the SVG and records nothing on the element (unlike the shared mock).
const setIcon = vi.hoisted(() => vi.fn((el: HTMLElement) => {
	el.replaceChildren(el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg"));
}));
vi.mock("obsidian", async (original) => ({ ...await original<typeof import("obsidian")>(), setIcon }));

const { setNotePinIcon } = await import("../src/view/note-chrome");

describe("note pin icons", () => {
	it("leaves an unchanged pin icon alone, so layout does not mutate the DOM every frame", () => {
		const pin = document.createElement("button");
		setNotePinIcon(pin, null, true);
		const svg = pin.firstElementChild;
		setNotePinIcon(pin, null, true);
		expect(setIcon).toHaveBeenCalledTimes(1);
		expect(pin.firstElementChild).toBe(svg);
		setNotePinIcon(pin, "above", true);
		expect(setIcon).toHaveBeenCalledTimes(2);
		expect(pin.getAttribute("data-hpp-linked-highlight-direction")).toBe("above");
	});
});
