import {
	inkStrokeBounds,
	outlineInkStroke,
	pointInPolygon,
	strokeHitByPoint,
	type InkPoint,
	type InkStroke,
} from "commons/ink";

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
