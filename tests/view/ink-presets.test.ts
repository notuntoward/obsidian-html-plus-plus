import { describe, expect, it } from "vitest";
import { createInkControls } from "../../src/view/ink-toolbar";
import { HIGHLIGHT_PALETTE } from "commons/color";
import {
	DEFAULT_INK_PRESETS,
	MARKER_PRESET_WIDTHS,
	PEN_PRESET_WIDTHS,
	inkPresetLabel,
	inkPresetMatches,
	inkPresetRgb,
	normalizeInkPresets,
} from "../../src/view/ink-presets";

describe("shared drawing presets", () => {
	it("defines exactly seven shared slots with the agreed highlight and ink defaults", () => {
		expect(DEFAULT_INK_PRESETS).toEqual([
			{ tool: "highlight", color: "pink" },
			{ tool: "highlight", color: "yellow" },
			{ tool: "highlight", color: "blue" },
			{ tool: "highlight", color: "green" },
			{ tool: "pen", color: "black", width: 1.25 },
			{ tool: "pen", color: "blue", width: 1.25 },
			{ tool: "marker", color: "yellow", width: 12 },
		]);
		expect(DEFAULT_INK_PRESETS).toHaveLength(7);
		expect(PEN_PRESET_WIDTHS).toEqual([0.75, 1.25, 2.5]);
		expect(MARKER_PRESET_WIDTHS).toEqual([8, 12, 18]);
	});

	it("uses the actual highlight palette values for marker presets", () => {
		for (const name of ["pink", "yellow", "blue", "green"] as const) {
			const hex = HIGHLIGHT_PALETTE.find((entry) => entry.name === name)!.light;
			const expected = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
			expect(inkPresetRgb({ tool: "marker", color: name, width: 12 })).toEqual(expected);
		}
	});

	it("migrates invalid persisted slots independently and reports changed data", () => {
		const partial = [
			{ tool: "pen", color: "purple", width: 2.5 },
			{ tool: "marker", color: "orange", width: 12 },
		];
		const result = normalizeInkPresets(partial);
		expect(result.changed).toBe(true);
		expect(result.presets).toHaveLength(7);
		expect(result.presets[0]).toEqual(partial[0]);
		expect(result.presets[1]).toEqual(DEFAULT_INK_PRESETS[1]);
		expect(result.presets[6]).toEqual(DEFAULT_INK_PRESETS[6]);
		expect(normalizeInkPresets(result.presets).changed).toBe(false);
	});

	it("keeps a customized width-8 marker when settings refresh and reopen", () => {
		const host = document.createElement("div");
		document.body.append(host);
		let saved = DEFAULT_INK_PRESETS.map((preset) => ({ ...preset }));
		let controls: ReturnType<typeof createInkControls>;
		controls = createInkControls(host, {
			presets: saved,
			onPreset: () => {},
			onPresetChange: (index, preset) => {
				saved[index] = { ...preset };
				controls.setPresets(saved);
			},
			onEraser: () => {}, onLasso: () => {},
		});
		try {
			const slot = controls.element.querySelector<HTMLButtonElement>('[data-ink-preset="0"]')!;
			slot.click();
			slot.click();
			const picker = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Customize drawing preset"]')!;
			picker.querySelector<HTMLButtonElement>('[data-preset-type="marker"]')!.click();
			const width = picker.querySelector<HTMLButtonElement>('[data-preset-width="8"]')!;
			width.click();
			expect(slot.dataset.inkPresetTool).toBe("marker");
			expect(slot.dataset.inkPresetWidth).toBe("8");
			expect(saved[0]).toEqual({ tool: "marker", color: "pink", width: 8 });
			const reopened = normalizeInkPresets(saved);
			expect(reopened.presets[0]).toEqual({ tool: "marker", color: "pink", width: 8 });
			expect(reopened.changed).toBe(false);
		} finally {
			controls.destroy();
			host.remove();
		}
	});

	it("keeps only the selected duplicate pen preset active", () => {
		const host = document.createElement("div");
		document.body.append(host);
		const presets = DEFAULT_INK_PRESETS.map((preset) => ({ ...preset }));
		presets[0] = { tool: "pen", color: "black", width: 1.25 };
		const controls = createInkControls(host, {
			presets, onPreset: () => {}, onEraser: () => {}, onLasso: () => {},
		});
		try {
			const first = controls.element.querySelector<HTMLButtonElement>('[data-ink-preset="0"]')!;
			const selected = controls.element.querySelector<HTMLButtonElement>('[data-ink-preset="4"]')!;
			selected.click();
			expect(selected.getAttribute("aria-pressed")).toBe("true");
			expect(first.getAttribute("aria-pressed")).toBe("false");
			selected.click();
			expect(document.querySelector('[role="dialog"][aria-label="Customize drawing preset"]')).not.toBeNull();
		} finally {
			controls.destroy();
			host.remove();
		}
	});

	it("matches pen presets without making marker color depend on the last pen", () => {
		expect(inkPresetMatches(DEFAULT_INK_PRESETS[4]!, { tool: "pen", color: "black", width: 1.25, activePresetIndex: null, fingerDrawing: false, highlightColor: null })).toBe(true);
		expect(inkPresetMatches(DEFAULT_INK_PRESETS[0]!, { tool: "marker", color: "yellow", width: 8, activePresetIndex: null, fingerDrawing: false })).toBe(false);
		expect(inkPresetLabel(DEFAULT_INK_PRESETS[6]!)).toBe("Yellow marker, 12 pt");
	});
});
