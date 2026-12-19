export function drawSelectedHighlightRegion(doc: Document, rects: DOMRect[], accent: string): void {
	let region = doc.querySelector<HTMLElement>("[data-hpp-selected-region]");
	let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-selected-region-style]");
	if (!rects.length) {
		region?.remove();
		style?.remove();
		return;
	}
	if (!style) {
		style = doc.createElement("style");
		style.dataset.hppSelectedRegionStyle = "true";
		style.dataset.hppUi = "true";
		doc.head?.append(style);
	}
	if (!region) {
		region = doc.createElement("div");
		region.dataset.hppSelectedRegion = "true";
		region.dataset.hppUi = "true";
		region.setAttribute("aria-hidden", "true");
		doc.documentElement.append(region);
	}
	const base = [
		`[data-hpp-selected-region] { position: absolute !important; display: block !important; pointer-events: none !important; z-index: 2147483645 !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important; border: 1px solid color-mix(in srgb, ${accent} 45%, transparent) !important; border-radius: 3px !important; background: color-mix(in srgb, ${accent} 7%, transparent) !important; }`,
		"html.hpp-annotations-hidden [data-hpp-selected-region] { display: none !important; }",
	].join("\n");
	// Measure the box's own origin and zoom so placement stays correct at any reader zoom or scroll position.
	style.textContent = `${base}\n[data-hpp-selected-region] { left: 0 !important; top: 0 !important; width: 100px !important; height: 100px !important; }`;
	const origin = region.getBoundingClientRect();
	const zoom = origin.width > 0 ? origin.width / 100 : 1;
	const pad = 3;
	const left = Math.min(...rects.map((rect) => rect.left));
	const top = Math.min(...rects.map((rect) => rect.top));
	const right = Math.max(...rects.map((rect) => rect.right));
	const bottom = Math.max(...rects.map((rect) => rect.bottom));
	const px = (value: number): string => `${Math.round(value * 100) / 100}px`;
	style.textContent = `${base}\n[data-hpp-selected-region] { left: ${px((left - origin.left) / zoom - pad)} !important; top: ${px((top - origin.top) / zoom - pad)} !important; width: ${px((right - left) / zoom + pad * 2)} !important; height: ${px((bottom - top) / zoom + pad * 2)} !important; }`;
}

export function clearSelectedHighlightRegion(doc: Document): void {
	doc.querySelector("[data-hpp-selected-region]")?.remove();
	doc.querySelector("style[data-hpp-selected-region-style]")?.remove();
}
