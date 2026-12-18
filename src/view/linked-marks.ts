import { createLinkedMark, linkedMarkCss, LINKED_MARKS_REVEALED_CLASS, LINKED_MARKS_SHOWN_CLASS, setLinkedMarksVisibility } from "commons/links";

const HOST_STYLE = `
	:host {
		all: initial !important;
		position: absolute !important;
		left: 0 !important;
		top: 0 !important;
		width: 0 !important;
		height: 0 !important;
		overflow: visible !important;
		z-index: 2147483646 !important;
		pointer-events: none !important;
		zoom: var(--hpp-mark-zoom, 100%) !important;
		color-scheme: var(--hpp-mark-scheme, light) !important;
		--commons-linked-mark-ink: light-dark(#171a21, #f0f4fa);
		--commons-linked-mark-halo: light-dark(#fff, #0c0e12);
	}
${linkedMarkCss(`:host(.${LINKED_MARKS_SHOWN_CLASS}), :host(.${LINKED_MARKS_REVEALED_CLASS})`)}
`;

export interface LinkedMarkTarget {
	range: Range;
	color: string;
}

/**
 * Linked-highlight corner brackets for a snapshot document. Marks sit in
 * document coordinates, so scrolling moves them with the page and never
 * repaints; geometry is read only when backlinks or the layout change.
 */
export class LinkedMarksLayer {
	private host: HTMLDivElement | null = null;
	private shadow: ShadowRoot | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private frame: number | null = null;
	private targets: LinkedMarkTarget[] = [];
	private shown = false;
	private revealed = false;
	private zoom = 100;

	constructor(private readonly doc: Document) {}

	setVisibility(shown: boolean, revealed: boolean): void {
		this.shown = shown;
		this.revealed = revealed;
		this.applyVisibility();
	}

	setZoom(percent: number): void {
		if (this.zoom === percent) return;
		this.zoom = percent;
		if (!this.host) return;
		this.applyZoom(this.host);
		this.schedule();
	}

	paint(targets: LinkedMarkTarget[], dark = false): void {
		this.targets = targets;
		if (!targets.length) {
			this.shadow?.querySelectorAll(".commons-linked-mark").forEach((mark) => mark.remove());
			return;
		}
		if (!this.ensureHost()) return;
		this.host?.style.setProperty("--hpp-mark-scheme", dark ? "dark" : "light");
		this.refresh();
	}

	clear(): void {
		const win = this.doc.defaultView;
		if (win && this.frame !== null) win.cancelAnimationFrame(this.frame);
		this.frame = null;
		this.resizeObserver?.disconnect();
		this.resizeObserver = null;
		this.host?.remove();
		this.host = null;
		this.shadow = null;
		this.targets = [];
	}

	private ensureHost(): boolean {
		if (this.host?.isConnected) return true;
		const win = this.doc.defaultView;
		if (!win || !this.doc.body) return false;
		this.host = this.doc.createElement("div");
		this.host.dataset.hppUi = "";
		this.host.dataset.hppLinkedMarks = "";
		this.applyZoom(this.host);
		this.host.setAttribute("aria-hidden", "true");
		this.shadow = this.host.attachShadow({ mode: "open" });
		const style = new win.CSSStyleSheet();
		style.replaceSync(HOST_STYLE);
		this.shadow.adoptedStyleSheets = [style];
		this.doc.documentElement.append(this.host);
		this.applyVisibility();
		// Zoom and reflow change geometry; scrolling does not.
		if (typeof win.ResizeObserver === "function") {
			this.resizeObserver = new win.ResizeObserver(this.schedule);
			this.resizeObserver.observe(this.doc.body);
		}
		return true;
	}

	private applyVisibility(): void {
		if (!this.host) return;
		setLinkedMarksVisibility(this.host, this.shown, this.revealed);
	}

	private applyZoom(host: HTMLElement): void {
		host.style.setProperty("--hpp-mark-zoom", `${10000 / this.zoom}%`);
		host.style.setProperty("--commons-linked-mark-scale", String(this.zoom / 100));
	}

	private readonly schedule = (): void => {
		const win = this.doc.defaultView;
		if (!win || this.frame !== null) return;
		this.frame = win.requestAnimationFrame(() => {
			this.frame = null;
			this.refresh();
		});
	};

	private refresh(): void {
		const win = this.doc.defaultView;
		const shadow = this.shadow;
		if (!win || !shadow) return;
		const originX = win.scrollX;
		const originY = win.scrollY;
		const corners: Array<{ right: number; top: number; color: string }> = [];
		for (const { range, color } of this.targets) {
			const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
			const last = rects[rects.length - 1];
			if (last) corners.push({ right: last.right + originX, top: last.top + originY, color });
		}
		shadow.querySelectorAll(".commons-linked-mark").forEach((mark) => mark.remove());
		for (const corner of corners) shadow.append(createLinkedMark(this.doc, corner, corner.color));
	}
}
