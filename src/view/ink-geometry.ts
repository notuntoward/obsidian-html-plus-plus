import {
	type InkEditor,
	inkStrokeBounds,
	outlineInkStroke,
	pointInPolygon,
	strokeHitByPoint,
	type InkPoint,
	type InkStroke,
} from "commons/ink";

import { coverInkBoxes, groupPdfInk, inkGroupOutlinePath, unionBox } from "commons/pdf";
import { drawSelectedHighlightRegion } from "./highlight-region";

/** Live ink in the shape commons' saved-annotation grouping and outline functions take. */
function inkAnnotations(strokes: readonly InkStroke[]) {
	return strokes.flatMap((stroke) => {
		const rect = inkStrokeBounds(stroke);
		return rect ? [{
			id: stroke.id, subtype: "Ink", rect, color: stroke.color, opacity: stroke.opacity,
			borderStyle: { rawWidth: stroke.width },
			inkLists: stroke.lines.map((line) => line.flatMap((point) => [point.x, point.y])),
		}] : [];
	});
}

export function selectInkDrawingAt(editor: InkEditor, hit: InkStroke, refining: boolean): void {
	if (refining) {
		if (!editor.selection.has(hit.id) || editor.selection.size > 1) editor.selectStroke(hit.id, true);
		return;
	}
	if (editor.selection.has(hit.id)) return;
	const annotations = inkAnnotations([...editor.strokes.values()].filter((stroke) => stroke.page === hit.page));
	const members = groupPdfInk(annotations).find((group) => group.some((annotation) => annotation.id === hit.id));
	if (!members?.length) throw new Error("The selected ink drawing has no valid geometry.");
	editor.clearSelection();
	for (const member of members) editor.selectStroke(member.id, true);
}

export function findInkStrokeAt(
	strokes: Iterable<InkStroke>,
	x: number,
	y: number,
	radius: number,
	page?: number,
): InkStroke | null {
	const list = [...strokes];
	for (let index = list.length - 1; index >= 0; index--) {
		const stroke = list[index];
		if (page !== undefined && stroke.page !== page) continue;
		const bounds = inkStrokeBounds(stroke);
		if (!bounds) continue;
		if (x < bounds[0] - radius || x > bounds[2] + radius || y < bounds[1] - radius || y > bounds[3] + radius) continue;
		if (strokeHitByPoint(stroke, x, y, radius)) return stroke;
	}
	return null;
}

export function inkSelectionContains(
	selected: readonly InkStroke[],
	point: Pick<InkPoint, "x" | "y">,
	page?: number,
): boolean {
	for (const stroke of selected) {
		if (page !== undefined && stroke.page !== page) continue;
		if (outlineInkStroke(stroke).some((polygon) => pointInPolygon(point, polygon.points))) return true;
		const bounds = inkStrokeBounds(stroke);
		if (bounds && point.x >= bounds[0] && point.x <= bounds[2] && point.y >= bounds[1] && point.y <= bounds[3]) return true;
	}
	return false;
}

/** Outlines selected ink with the drawing polygon and selection style used for saved annotations. */
export function drawInkSelection(
	doc: Document,
	strokes: readonly InkStroke[],
	toClient: (point: InkPoint) => { x: number; y: number },
	accent: string,
): boolean {
	const annotations = inkAnnotations(strokes.map((stroke) => ({
		...stroke, lines: stroke.lines.map((line) => line.map((point) => ({ ...point, ...toClient(point) }))),
	})));
	// Boxes narrower than the outline's 5px edge snapping would vanish from it.
	const options = { pad: 3, fillHoles: true };
	const boxes = coverInkBoxes(annotations, options);
	if (!boxes.length) return false;
	drawSelectedHighlightRegion(doc, [], accent, { path: inkGroupOutlinePath(annotations, options), bounds: boxes.reduce(unionBox) });
	return true;
}
