export function makePlotlySnapshotsResponsive(doc: Document): void {
	let needsResponsiveStyle = false;
	doc.querySelectorAll<HTMLElement>(".plotly-graph-div").forEach((graph) => {
		const svgs = graph.querySelectorAll<SVGSVGElement>("svg.main-svg");
		if (!svgs.length) return;
		svgs.forEach((svg) => {
			if (svg.hasAttribute("viewBox")) return;
			const width = Number(svg.getAttribute("width"));
			const height = Number(svg.getAttribute("height"));
			if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) {
				svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
			}
		});
		const containers = Array.from(graph.querySelectorAll<HTMLElement>(".svg-container"));
		if (graph.parentElement) containers.push(graph.parentElement);
		for (const container of containers) {
			const width = container.style.width;
			if (width && !container.style.maxWidth && /^(?:\d+(?:\.\d+)?|\.\d+)px$/i.test(width)) {
				container.setAttribute("data-hpp-responsive-plot", "");
				needsResponsiveStyle = true;
			}
		}
	});
	if (needsResponsiveStyle && !doc.querySelector("style[data-hpp-responsive-plot-style]")) {
		const style = doc.createElement("style");
		style.setAttribute("data-hpp-responsive-plot-style", "");
		style.textContent = "[data-hpp-responsive-plot] { max-width: 100%; }";
		doc.head.appendChild(style);
	}
}
