import type { InkStroke } from "commons/ink";

export type InkBlendMode = "multiply";

/** Legacy markers are identifiable by their historical width and opacity; new records carry the explicit mode. */
export function inkBlendMode(stroke: Pick<InkStroke, "blendMode" | "opacity" | "width">): InkBlendMode | undefined {
	if (stroke.blendMode === "multiply") return stroke.blendMode;
	if (stroke.opacity !== undefined && Math.abs(stroke.opacity - 0.35) < 0.001 && stroke.width >= 8) return "multiply";
	return undefined;
}
