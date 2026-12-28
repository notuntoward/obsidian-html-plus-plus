export interface HighlightOutline {
	/** Path in client CSS coordinates. */
	path: string;
	bounds: { left: number; top: number; right: number; bottom: number };
}

export function drawSelectedHighlightRegion(
	doc: Document,
	rects: DOMRect[],
	accent: string,
	outline?: HighlightOutline | null,
): void {
	let region = doc.querySelector<HTMLElement | SVGSVGElement>("[data-hpp-selected-region]");
	let style = doc.querySelector<HTMLStyleElement>("style[data-hpp-selected-region-style]");
	if ((!rects.length && !outline) || (outline && (!outline.path || !outline.bounds))) {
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
	const wantsSvg = !!outline;
	if (region && region.tagName.toLowerCase() !== (wantsSvg ? "svg" : "div")) {
		region.remove();
		region = null;
	}
	if (!region) {
		region = wantsSvg ? doc.createElementNS("http://www.w3.org/2000/svg", "svg") : doc.createElement("div");
		region.dataset.hppSelectedRegion = "true";
		region.dataset.hppUi = "true";
		region.setAttribute("aria-hidden", "true");
		// Obsidian's contained body creates its own stacking context; appending to
		// <html> would put this layer above every popover (z-index 30) inside it.
		(doc.body ?? doc.documentElement).append(region);
	}
	const base = [
		`[data-hpp-selected-region] { position: absolute !important; display: block !important; pointer-events: none !important; z-index: calc(var(--layer-popover, 30) - 1) !important; box-sizing: border-box !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; }`,
		`[data-hpp-selected-region]:not(svg) { border: 1px solid color-mix(in srgb, ${accent} 45%, transparent) !important; border-radius: 3px !important; background: color-mix(in srgb, ${accent} 7%, transparent) !important; }`,
		`svg[data-hpp-selected-region] path { fill: color-mix(in srgb, ${accent} 7%, transparent) !important; stroke: color-mix(in srgb, ${accent} 45%, transparent) !important; stroke-width: 1px !important; vector-effect: non-scaling-stroke !important; }`,
		"html.hpp-annotations-hidden [data-hpp-selected-region] { display: none !important; }",
	].join("\n");
	// Measure the box's own origin and zoom so placement stays correct at any reader zoom or scroll position.
	style.textContent = `${base}\n[data-hpp-selected-region] { left: 0 !important; top: 0 !important; width: 100px !important; height: 100px !important; }`;
	const origin = region.getBoundingClientRect();
	const zoom = origin.width > 0 ? origin.width / 100 : 1;
	const px = (value: number): string => `${Math.round(value * 100) / 100}px`;
	if (outline) {
		const { bounds } = outline;
		const width = Math.max(1, bounds.right - bounds.left);
		const height = Math.max(1, bounds.bottom - bounds.top);
		const svg = region as SVGSVGElement;
		svg.setAttribute("viewBox", `${bounds.left} ${bounds.top} ${width} ${height}`);
		svg.setAttribute("preserveAspectRatio", "none");
		const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
		path.setAttribute("d", outline.path);
		path.setAttribute("fill-rule", "nonzero");
		svg.replaceChildren(path);
		style.textContent = `${base}\n[data-hpp-selected-region] { left: ${px((bounds.left - origin.left) / zoom)} !important; top: ${px((bounds.top - origin.top) / zoom)} !important; width: ${px(width / zoom)} !important; height: ${px(height / zoom)} !important; }`;
		return;
	}
	const pad = 3;
	const left = Math.min(...rects.map((rect) => rect.left));
	const top = Math.min(...rects.map((rect) => rect.top));
	const right = Math.max(...rects.map((rect) => rect.right));
	const bottom = Math.max(...rects.map((rect) => rect.bottom));
	style.textContent = `${base}\n[data-hpp-selected-region] { left: ${px((left - origin.left) / zoom - pad)} !important; top: ${px((top - origin.top) / zoom - pad)} !important; width: ${px((right - left) / zoom + pad * 2)} !important; height: ${px((bottom - top) / zoom + pad * 2)} !important; }`;
}

export function clearSelectedHighlightRegion(doc: Document): void {
	doc.querySelector("[data-hpp-selected-region]")?.remove();
	doc.querySelector("style[data-hpp-selected-region-style]")?.remove();
}
