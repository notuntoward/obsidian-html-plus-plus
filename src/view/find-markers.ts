import { matchMarkerBoxes } from "commons/search";

const MARKER_STYLE = `
	:host {
		all: initial !important;
		position: fixed !important;
		inset: 0 !important;
		z-index: 2147483647 !important;
		pointer-events: none !important;
		overflow: hidden !important;
	}
	.marker {
		position: absolute;
		box-sizing: border-box;
		pointer-events: none;
		border-radius: var(--hpp-find-radius, 4px);
		background: color-mix(in srgb, var(--hpp-find-yellow, #eac54f) 22%, transparent);
	}
	.marker[data-current] {
		background: color-mix(in srgb, var(--hpp-find-accent, #8b5cf6) 22%, transparent);
	}
	.outline {
		height: 100%;
		left: 0;
		overflow: hidden;
		position: absolute;
		top: 0;
		width: 100%;
	}
	.outline rect {
		fill: none;
		stroke: var(--hpp-highlight-flash-color, var(--hpp-find-accent, #8b5cf6));
		stroke-width: 3px;
		vector-effect: non-scaling-stroke;
	}
`;

export class FindMarkers {
	private host: HTMLDivElement | null = null;
	private shadow: ShadowRoot | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private mutationObserver: MutationObserver | null = null;
	private frame: number | null = null;
	private ranges: Range[] = [];
	private outlineElements: HTMLElement[] = [];
	private current = -1;
	private shape: "boxes" | "outline" = "boxes";

	constructor(private readonly doc: Document) {}

	show(ranges: Range[], current: number, shape: "boxes" | "outline" = "boxes"): boolean {
		this.ranges = ranges;
		this.current = current;
		this.shape = shape;
		if (shape !== "outline") {
			this.outlineElements = [];
			this.host?.style.removeProperty("--hpp-highlight-flash-color");
		}
		if (!ranges.length) {
			this.clear();
			return true;
		}
		const win = this.doc.defaultView;
		if (!win || !this.doc.body) return false;
		if (!this.host) {
			this.host = this.doc.createElement("div");
			this.host.dataset.hppUi = "";
			this.host.setAttribute("aria-hidden", "true");
			this.shadow = this.host.attachShadow({ mode: "open" });
			const style = new win.CSSStyleSheet();
			style.replaceSync(MARKER_STYLE);
			this.shadow.adoptedStyleSheets = [style];
			this.doc.documentElement.append(this.host);
			win.addEventListener("resize", this.schedule);
			this.doc.addEventListener("scroll", this.schedule, true);
			this.doc.addEventListener("load", this.schedule, true);
			this.doc.fonts.addEventListener("loadingdone", this.schedule);
			this.resizeObserver = new win.ResizeObserver(this.schedule);
			this.mutationObserver = new win.MutationObserver(this.schedule);
			this.mutationObserver.observe(this.doc.body, { childList: true, subtree: true, characterData: true, attributes: true });
		}
		if (shape === "outline") {
			delete this.host.dataset.hppFindOverlay;
			this.host.dataset.hppHighlightFlash = "";
		} else {
			delete this.host.dataset.hppHighlightFlash;
			this.host.dataset.hppFindOverlay = "";
		}
		this.resizeObserver?.disconnect();
		this.resizeObserver?.observe(this.doc.body);
		for (const range of ranges) {
			for (let element = range.startContainer.parentElement; element && element !== this.doc.body; element = element.parentElement) {
				this.resizeObserver?.observe(element);
			}
			if (range.endContainer.parentElement) this.resizeObserver?.observe(range.endContainer.parentElement);
		}
		this.refresh();
		return true;
	}

	showOutline(range: Range, duration: number | null, color: string, elements: HTMLElement[] = []): boolean {
		this.outlineElements = elements;
		if (!this.show([range], 0, "outline")) return false;
		this.host?.style.setProperty("--hpp-highlight-flash-color", color);
		const outline = this.shadow?.querySelector("svg.outline");
		if (!outline?.querySelector("rect")) {
			this.clear();
			return false;
		}
		const win = this.doc.defaultView;
		if (duration !== null && win && !win.matchMedia("(prefers-reduced-motion: reduce)").matches &&
			typeof outline.animate === "function") {
			// The shadow host's important style reset would override animated opacity.
			outline.animate(
				[{ opacity: 0.15 }, { opacity: 1, offset: 0.1 }, { opacity: 0 }],
				{ duration, easing: "ease-out", fill: "forwards" },
			);
		}
		return true;
	}

	refresh(): void {
		const win = this.doc.defaultView;
		if (!win || !this.host || !this.shadow) return;
		const frame = win.frameElement;
		if (frame) {
			const theme = frame.ownerDocument.defaultView?.getComputedStyle(frame);
			for (const [source, target] of [
				["--color-accent", "--hpp-find-accent"],
				["--color-yellow", "--hpp-find-yellow"],
				["--radius-s", "--hpp-find-radius"],
			]) {
				const value = theme?.getPropertyValue(source).trim();
				if (value) this.host.style.setProperty(target, value);
				else this.host.style.removeProperty(target);
			}
		}
		this.shadow.querySelectorAll(".marker").forEach((marker) => marker.remove());
		const active = this.ranges[this.current];
		if (this.shape === "outline") {
			if (active) this.paintOutline(active);
			return;
		}
		this.shadow.querySelector(".outline")?.remove();
		this.ranges.forEach((range, index) => {
			if (index !== this.current) this.paintRange(range, false);
		});
		if (active) this.paintRange(active, true);
	}

	clear(): void {
		const win = this.doc.defaultView;
		if (win && this.frame !== null) win.cancelAnimationFrame(this.frame);
		this.frame = null;
		win?.removeEventListener("resize", this.schedule);
		this.doc.removeEventListener("scroll", this.schedule, true);
		this.doc.removeEventListener("load", this.schedule, true);
		this.doc.fonts.removeEventListener("loadingdone", this.schedule);
		this.resizeObserver?.disconnect();
		this.mutationObserver?.disconnect();
		this.resizeObserver = null;
		this.mutationObserver = null;
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.ranges = [];
		this.outlineElements = [];
		this.current = -1;
	}

	private readonly schedule = (): void => {
		const win = this.doc.defaultView;
		if (!win || this.frame !== null) return;
		this.frame = win.requestAnimationFrame(() => {
			this.frame = null;
			this.refresh();
		});
	};

	private paintRange(range: Range, current: boolean): void {
		for (const box of matchMarkerBoxes(range, { padX: 2, padY: 2, ink: true })) {
			const marker = this.doc.createElement("div");
			marker.className = "marker";
			if (current) marker.dataset.current = "";
			marker.style.left = `${box.left}px`;
			marker.style.top = `${box.top}px`;
			marker.style.width = `${box.right - box.left}px`;
			marker.style.height = `${box.bottom - box.top}px`;
			this.shadow?.append(marker);
		}
	}

	private paintOutline(range: Range): void {
		const win = this.doc.defaultView;
		const shadow = this.shadow;
		if (!win || !shadow) return;
		let svg = shadow.querySelector<SVGSVGElement>("svg.outline");
		if (!svg) {
			svg = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
			svg.classList.add("outline");
			svg.setAttribute("preserveAspectRatio", "none");
			shadow.append(svg);
		}
		const elements = this.outlineElements.filter((element) =>
			element.isConnected && element.ownerDocument === this.doc);
		const sourceRects = elements.length
			? elements.flatMap((element) => Array.from(element.getClientRects()))
			: Array.from(range.getClientRects());
		const rects = sourceRects.filter((rect) => rect.width > 0 && rect.height > 0);
		const viewport = svg.getBoundingClientRect();
		if (!rects.length || !viewport.width || !viewport.height || !win.innerWidth || !win.innerHeight) {
			svg.replaceChildren();
			return;
		}
		svg.setAttribute("viewBox", `0 0 ${win.innerWidth} ${win.innerHeight}`);
		const scaleX = viewport.width / win.innerWidth;
		const scaleY = viewport.height / win.innerHeight;
		const padding = 4;
		const left = Math.min(...rects.map((rect) => rect.left)) - padding;
		const top = Math.min(...rects.map((rect) => rect.top)) - padding;
		const right = Math.max(...rects.map((rect) => rect.right)) + padding;
		const bottom = Math.max(...rects.map((rect) => rect.bottom)) + padding;
		const outline = svg.querySelector("rect") ??
			svg.appendChild(this.doc.createElementNS("http://www.w3.org/2000/svg", "rect"));
		outline.setAttribute("x", String((left - viewport.left) / scaleX));
		outline.setAttribute("y", String((top - viewport.top) / scaleY));
		outline.setAttribute("width", String((right - left) / scaleX));
		outline.setAttribute("height", String((bottom - top) / scaleY));
	}
}
