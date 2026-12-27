import { expect, type Locator, type Page } from "@playwright/test";

export interface ReferencePreviewZoomResult {
	zoomed: boolean;
	visible: boolean;
	aligned: boolean;
	reflowed: boolean;
	singleOutline: boolean;
}

/**
 * Pin-preview zoom parity check for Markdown reference previews: the target
 * must stay visible, the outline must track it in client coordinates despite
 * ancestor CSS zoom, text must reflow without horizontal clipping, and only
 * one outline layer may exist.
 */
export async function verifyReferencePreviewZoom(page: Page, popover: Locator): Promise<ReferencePreviewZoomResult> {
	const view = popover.locator(".hpp-backlink-full-note, .markdown-embed-content .markdown-preview-view").first();
	for (let step = 0; step < 3; step++) await page.keyboard.press("=");
	await expect(popover.locator(".commons-peek-zoom")).toBeVisible();
	await expect.poll(() => view.evaluate((el) => Number.parseFloat((el as HTMLElement).style.zoom || "1"))).toBeGreaterThan(1.3);
	await expect.poll(async () => popover.evaluate((root) => {
		const viewEl = root.querySelector<HTMLElement>(".hpp-backlink-full-note")
			?? root.querySelector<HTMLElement>(".markdown-embed-content .markdown-preview-view");
		const scrollerEl = root.querySelector<HTMLElement>(".hpp-backlink-preview > .markdown-embed-content");
		const marker = root.querySelector<HTMLElement>(".hpp-reference-marker");
		const outline = root.querySelector<SVGPathElement>(".commons-target-outline");
		const layers = root.querySelectorAll(".commons-target-outline-layer").length;
		if (!viewEl || !scrollerEl || !marker || !outline) {
			return { layers, visible: false, aligned: false, reflowed: false, zoom: 1 };
		}
		const markerRect = marker.getBoundingClientRect();
		const scrollerRect = scrollerEl.getBoundingClientRect();
		const outlineRect = outline.getBoundingClientRect();
		const visible = markerRect.width > 0 && markerRect.height > 0
			&& markerRect.top >= scrollerRect.top - 2 && markerRect.bottom <= scrollerRect.bottom + 2;
		const aligned = outlineRect.width > 0 && outlineRect.height > 0
			&& outlineRect.left <= markerRect.left + 1 && outlineRect.right >= markerRect.right - 1
			&& outlineRect.top <= markerRect.top + 1 && outlineRect.bottom >= markerRect.bottom - 1
			&& outlineRect.left >= markerRect.left - 16 && outlineRect.right <= markerRect.right + 16
			&& outlineRect.top >= markerRect.top - 16 && outlineRect.bottom <= markerRect.bottom + 16;
		const reflowed = scrollerEl.scrollWidth - scrollerEl.clientWidth <= 1;
		return { layers, visible, aligned, reflowed, zoom: Number.parseFloat(viewEl.style.zoom || "1") };
	}), { timeout: 5000 }).toEqual({ layers: 1, visible: true, aligned: true, reflowed: true, zoom: expect.any(Number) });
	await page.keyboard.press("0");
	await expect.poll(() => view.evaluate((el) => (el as HTMLElement).style.zoom)).toBe("");
	await expect(popover.locator(".commons-target-outline-layer")).toHaveCount(1);
	return { zoomed: true, visible: true, aligned: true, reflowed: true, singleOutline: true };
}
