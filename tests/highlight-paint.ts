import type { Page } from "@playwright/test";

export async function paintedBlueHighlightBounds(
	page: Page,
	bounds: { x: number; y: number; width: number; height: number },
): Promise<{ textBottom: number; highlightBottom: number }> {
	const clip = { x: Math.floor(bounds.x), y: Math.floor(bounds.y - 2), width: Math.ceil(bounds.width), height: Math.ceil(bounds.height + 16) };
	const screenshot = await page.screenshot({ clip });
	return page.evaluate(async (data) => {
		const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: "image/png" }));
		try {
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
			let textBottom = -1;
			let highlightBottom = -1;
			for (let y = 0; y < canvas.height; y++) {
				let blue = 0;
				for (let x = 1; x < canvas.width - 1; x++) {
					const offset = (y * canvas.width + x) * 4;
					const [r, g, b] = [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
					if (Math.max(r, g, b) < 100) textBottom = y;
					if (b > r + 30 && b > g + 10 && b > 180) blue++;
				}
				if (blue >= canvas.width * 0.2) highlightBottom = y;
			}
			return { textBottom, highlightBottom };
		} finally { image.close(); }
	}, Array.from(screenshot));
}
