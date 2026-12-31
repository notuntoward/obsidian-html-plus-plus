import { HIGHLIGHT_PALETTE, type HighlightColorName } from "commons/color";
import { inkHexToRgb, isInkColorName, type InkColorName, type InkRgb, type InkTool } from "commons/ink";

export type InkPreset =
	| { tool: "highlight"; color: HighlightColorName }
	| { tool: "pen"; color: InkColorName; width: number }
	| { tool: "marker"; color: HighlightColorName; width: number };

export type InkToolbarState =
	| { tool: "marker"; color: HighlightColorName; width: number; activePresetIndex: number | null; fingerDrawing: boolean }
	| { tool: Exclude<InkTool, "marker">; color: InkColorName; width: number; activePresetIndex: number | null; fingerDrawing: boolean; highlightColor: HighlightColorName | null };

export const PEN_PRESET_WIDTHS = [0.75, 1.25, 2.5] as const;
export const MARKER_PRESET_WIDTHS = [8, 12, 18] as const;

export const DEFAULT_INK_PRESETS: readonly InkPreset[] = [
	{ tool: "highlight", color: "pink" },
	{ tool: "highlight", color: "yellow" },
	{ tool: "highlight", color: "blue" },
	{ tool: "highlight", color: "green" },
	{ tool: "pen", color: "black", width: 1.25 },
	{ tool: "pen", color: "blue", width: 1.25 },
	{ tool: "marker", color: "yellow", width: 12 },
];

const isHighlightColor = (value: unknown): value is HighlightColorName =>
	HIGHLIGHT_PALETTE.some((entry) => entry.name === value);

export function isInkPreset(value: unknown): value is InkPreset {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const preset = value as Record<string, unknown>;
	if (preset.tool === "highlight") return isHighlightColor(preset.color);
	if (preset.tool === "pen") {
		return isInkColorName(preset.color) && PEN_PRESET_WIDTHS.includes(preset.width as typeof PEN_PRESET_WIDTHS[number]);
	}
	if (preset.tool === "marker") {
		return isHighlightColor(preset.color) && MARKER_PRESET_WIDTHS.includes(preset.width as typeof MARKER_PRESET_WIDTHS[number]);
	}
	return false;
}

export function normalizeInkPresets(value: unknown): { presets: InkPreset[]; changed: boolean } {
	if (!Array.isArray(value)) {
		return { presets: DEFAULT_INK_PRESETS.map((preset) => ({ ...preset })), changed: value !== undefined };
	}
	const savedPresets: unknown[] = value;
	const presets = DEFAULT_INK_PRESETS.map((fallback, index) => {
		const candidate = savedPresets[index];
		return isInkPreset(candidate) ? { ...candidate } : { ...fallback };
	});
	return {
		presets,
		changed: savedPresets.length !== DEFAULT_INK_PRESETS.length || savedPresets.some((preset, index) =>
			!isInkPreset(preset) || JSON.stringify(preset) !== JSON.stringify(presets[index])),
	};
}

export function inkPresetRgb(preset: Extract<InkPreset, { tool: "marker" }>): InkRgb {
	const palette = HIGHLIGHT_PALETTE.find((entry) => entry.name === preset.color);
	const rgb = palette ? inkHexToRgb(palette.light) : null;
	if (!rgb) throw new RangeError("The marker preset color is not in the highlight palette.");
	return rgb;
}

export function inkPresetLabel(preset: InkPreset): string {
	const name = preset.color[0].toLocaleUpperCase() + preset.color.slice(1);
	return preset.tool === "highlight" ? `${name} highlight`
		: `${name} ${preset.tool}, ${preset.width} pt`;
}

export function inkPresetMatches(preset: InkPreset, state: InkToolbarState): boolean {
	if (preset.tool === "highlight") return state.tool !== "marker" && state.highlightColor === preset.color;
	if (preset.tool === "marker") {
		return state.tool === "marker" && preset.color === state.color && Math.abs(preset.width - state.width) < 0.001;
	}
	return state.tool === "pen" && preset.color === state.color && Math.abs(preset.width - state.width) < 0.001;
}
