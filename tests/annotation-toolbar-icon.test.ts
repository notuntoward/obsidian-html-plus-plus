import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	icons: new Set<string>(["more-horizontal", "ellipsis", "more-vertical", "menu"]),
}));

vi.mock("obsidian", async (importOriginal) => ({
	...(await importOriginal<typeof import("obsidian")>()),
	getIcon: (icon: string) => state.icons.has(icon) ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : null,
}));

import { toolbarOverflowIcon } from "../src/view/annotation-toolbar";

afterEach(() => {
	state.icons = new Set(["more-horizontal", "ellipsis", "more-vertical", "menu"]);
});

describe("toolbar overflow icon", () => {
	it("uses horizontal dots without the circle, falling back only when unavailable", () => {
		expect(toolbarOverflowIcon()).toBe("more-horizontal");
		state.icons.delete("more-horizontal");
		expect(toolbarOverflowIcon()).toBe("ellipsis");
		state.icons.delete("ellipsis");
		expect(toolbarOverflowIcon()).toBe("more-vertical");
		state.icons.delete("more-vertical");
		expect(toolbarOverflowIcon()).toBe("menu");
	});
});
