import { inflateSync } from "node:zlib";
import type { Page } from "@playwright/test";

export type Rgb = [number, number, number];

export interface Pixels {
	width: number;
	height: number;
	at(x: number, y: number): Rgb;
}

export function decodePng(png: Buffer): Pixels {
	let offset = 8;
	let width = 0;
	let height = 0;
	let colorType = 0;
	let bitDepth = 0;
	const idat: Buffer[] = [];
	while (offset < png.length) {
		const length = png.readUInt32BE(offset);
		const type = png.toString("ascii", offset + 4, offset + 8);
		const chunk = png.subarray(offset + 8, offset + 8 + length);
		offset += 12 + length;
		if (type === "IHDR") {
			width = chunk.readUInt32BE(0);
			height = chunk.readUInt32BE(4);
			bitDepth = chunk[8];
			colorType = chunk[9];
		} else if (type === "IDAT") idat.push(chunk);
	}
	if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error("Unsupported screenshot PNG");
	const bytesPerPixel = colorType === 6 ? 4 : 3;
	const stride = width * bytesPerPixel;
	const raw = inflateSync(Buffer.concat(idat));
	const rows: Buffer[] = [];
	let cursor = 0;
	let previous = Buffer.alloc(stride);
	for (let rowIndex = 0; rowIndex < height; rowIndex++) {
		const filter = raw[cursor++];
		const row = Buffer.from(raw.subarray(cursor, cursor + stride));
		cursor += stride;
		for (let index = 0; index < stride; index++) {
			const left = index >= bytesPerPixel ? row[index - bytesPerPixel] : 0;
			const up = previous[index];
			const upLeft = index >= bytesPerPixel ? previous[index - bytesPerPixel] : 0;
			if (filter === 1) row[index] = (row[index] + left) & 255;
			else if (filter === 2) row[index] = (row[index] + up) & 255;
			else if (filter === 3) row[index] = (row[index] + ((left + up) >> 1)) & 255;
			else if (filter === 4) {
				const p = left + up - upLeft;
				const pa = Math.abs(p - left);
				const pb = Math.abs(p - up);
				const pc = Math.abs(p - upLeft);
				const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
				row[index] = (row[index] + predictor) & 255;
			}
		}
		rows.push(row);
		previous = row;
	}
	return {
		width,
		height,
		at(x, y) {
			const row = rows[Math.max(0, Math.min(height - 1, Math.round(y)))];
			const base = Math.max(0, Math.min(width - 1, Math.round(x))) * bytesPerPixel;
			return [row[base], row[base + 1], row[base + 2]];
		},
	};
}

export function decodePngPixel(png: Buffer, x: number, y: number): Rgb {
	return decodePng(png).at(x, y);
}

/** Samples composited screen pixels at viewport coordinates (what the user sees). */
export async function sampleScreenPixels(
	page: Page,
	points: readonly { x: number; y: number }[],
): Promise<Array<[number, number, number]>> {
	const minX = Math.floor(Math.min(...points.map((point) => point.x))) - 2;
	const minY = Math.floor(Math.min(...points.map((point) => point.y))) - 2;
	const maxX = Math.ceil(Math.max(...points.map((point) => point.x))) + 2;
	const maxY = Math.ceil(Math.max(...points.map((point) => point.y))) + 2;
	const clip = { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
	const png = await page.screenshot({ clip });
	const width = png.readUInt32BE(16);
	const height = png.readUInt32BE(20);
	const scaleX = width / clip.width;
	const scaleY = height / clip.height;
	const image = decodePng(png);
	return points.map((point) => image.at((point.x - clip.x) * scaleX, (point.y - clip.y) * scaleY));
}

export function isDarkInk(pixel: readonly [number, number, number]): boolean {
	return Math.max(...pixel) < 120;
}

export function isPageBackground(pixel: readonly [number, number, number]): boolean {
	return Math.min(...pixel) > 200;
}

export async function sampleScreenPatch(
	page: Page,
	point: { x: number; y: number },
	radius = 2,
): Promise<Array<[number, number, number]>> {
	const points: Array<{ x: number; y: number }> = [];
	for (let dy = -radius; dy <= radius; dy++) {
		for (let dx = -radius; dx <= radius; dx++) points.push({ x: point.x + dx, y: point.y + dy });
	}
	return sampleScreenPixels(page, points);
}

export function patchHasDarkInk(pixels: ReadonlyArray<readonly [number, number, number]>): boolean {
	return pixels.some(isDarkInk);
}

export function patchIsPageBackground(pixels: ReadonlyArray<readonly [number, number, number]>): boolean {
	return pixels.every(isPageBackground);
}
