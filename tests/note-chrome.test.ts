import { beforeEach, describe, expect, it, vi } from "vitest";

// Obsidian's real setIcon replaces the SVG and records nothing on the element (unlike the shared mock).
const setIcon = vi.hoisted(() => vi.fn((el: HTMLElement) => {
	el.replaceChildren(el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg"));
}));
vi.mock("obsidian", async (original) => ({ ...await original<typeof import("obsidian")>(), setIcon }));

const { groupNotePins, placeGroupedNotePins, setNotePinIcon } = await import("../src/view/note-chrome");

describe("note pin icons", () => {
	beforeEach(() => vi.clearAllMocks());

	it("leaves an unchanged pin icon alone, so layout does not mutate the DOM every frame", () => {
		const pin = document.createElement("button");
		setNotePinIcon(pin, null, "highlight");
		const svg = pin.firstElementChild;
		setNotePinIcon(pin, null, "highlight");
		expect(setIcon).toHaveBeenCalledTimes(1);
		expect(pin.firstElementChild).toBe(svg);
		setNotePinIcon(pin, "above", "highlight");
		expect(setIcon).toHaveBeenCalledTimes(2);
		expect(pin.getAttribute("data-hpp-linked-highlight-direction")).toBe("above");
		setNotePinIcon(pin, "above", "highlight");
		expect(setIcon).toHaveBeenCalledTimes(2);
	});

	describe("long-document pin allocation", () => {
		function items(above: number, current: number, below: number) {
			return [
				...Array.from({ length: above }, (_, index) => ({ top: (index - above) * 30, direction: "above" as const })),
				...Array.from({ length: current }, (_, index) => ({ top: 100 + index * 30, direction: null })),
				...Array.from({ length: below }, (_, index) => ({ top: 1000 + index * 30, direction: "below" as const })),
			];
		}

		it("does not group at the one-third threshold when every pin fits", () => {
			const layout = groupNotePins(items(3, 3, 3), 270);
			expect(layout.groups).toEqual([]);
			expect(layout.positions.every((top) => top !== null)).toBe(true);
		});

		it("keeps the nearest individual pins in proportion and includes group controls in the cap", () => {
			const layout = groupNotePins(items(30, 4, 10), 720);
			expect(layout.groups.map(({ direction, indices }) => [direction, indices.length])).toEqual([["above", 23], ["below", 8]]);
			expect(layout.positions.slice(0, 23).every((top) => top === null)).toBe(true);
			expect(layout.positions.slice(23, 36).every((top) => top !== null)).toBe(true);
			expect(layout.positions.slice(36).every((top) => top === null)).toBe(true);
			expect(layout.scrollable).toBe(false);
		});

		it("groups below the direction threshold when needed to preserve current-view pins", () => {
			const layout = groupNotePins(items(2, 21, 2), 720);
			expect(layout.groups).toHaveLength(2);
			expect(layout.positions.slice(2, 23).every((top) => top !== null)).toBe(true);
			expect(layout.positions.filter((top) => top !== null).length + layout.groups.length).toBe(24);
			expect(layout.scrollable).toBe(false);
		});

		it("apportions large unequal populations without exceeding either direction cap", () => {
			const layout = groupNotePins(items(1000, 3, 250), 900);
			expect(layout.positions.slice(0, 1000).filter((top) => top !== null)).toHaveLength(9);
			expect(layout.positions.slice(1003).filter((top) => top !== null)).toHaveLength(2);
			expect(layout.groups.reduce((sum, group) => sum + group.indices.length, 0)).toBe(1239);
		});

		it("retains every current-view pin when those pins alone require gutter scrolling", () => {
			const layout = groupNotePins(items(30, 40, 10), 720);
			expect(layout.positions.slice(30, 70).every((top) => top !== null)).toBe(true);
			expect(layout.groups).toHaveLength(2);
			expect(layout.scrollable).toBe(true);
		});

		it("uses scrolling instead of hiding access when the viewport cannot fit even three slots", () => {
			const layout = groupNotePins(items(4, 1, 4), 60);
			expect(layout.groups).toEqual([]);
			expect(layout.positions.every((top) => top !== null)).toBe(true);
			expect(layout.scrollable).toBe(true);
		});
	});

	it.each([
		{ kind: "highlight", icon: "highlighter" },
		{ kind: "image", icon: "image" },
		{ kind: "paragraph", icon: "sticky-note" },
	] as const)("retains its $kind icon when the direction badge appears and changes", ({ kind, icon }) => {
		const pin = document.createElement("button");
		setNotePinIcon(pin, null, kind);
		const anchorIcon = pin.firstElementChild;
		setNotePinIcon(pin, "above", kind);
		expect(pin.dataset.icon, "direction must not replace the anchor-type icon").toBe(icon);
		expect(pin.firstElementChild).toBe(anchorIcon);
		expect(pin.querySelector<HTMLElement>(".hpp-note-pin-direction")?.dataset.icon).toBe("arrow-up");
		setNotePinIcon(pin, "below", kind);
		expect(pin.firstElementChild).toBe(anchorIcon);
		expect(pin.querySelector<HTMLElement>(".hpp-note-pin-direction")?.dataset.icon).toBe("arrow-down");
		setNotePinIcon(pin, null, kind);
		expect(pin.firstElementChild).toBe(anchorIcon);
		expect(pin.querySelector(".hpp-note-pin-direction")).toBeNull();
	});

	it("does not rebuild group icons or counts during an unchanged layout", async () => {
		const margin = document.createElement("div");
		const items = Array.from({ length: 40 }, (_, index) => {
			const pin = document.createElement("button");
			margin.append(pin);
			setNotePinIcon(pin, "above", "paragraph");
			return { pin, top: index - 40, direction: "above" as const, kind: "paragraph" as const, label: `Note ${index}` };
		});
		placeGroupedNotePins(margin, items, 600);
		const mutations: MutationRecord[] = [];
		const observer = new MutationObserver((records) => mutations.push(...records));
		observer.observe(margin, { childList: true, subtree: true });
		try {
			placeGroupedNotePins(margin, items, 600);
			await Promise.resolve();
			expect(mutations).toEqual([]);
		} finally { observer.disconnect(); }
	});
});
