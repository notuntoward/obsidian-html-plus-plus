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
`;

export class FindMarkers {
	private host: HTMLDivElement | null = null;
	private shadow: ShadowRoot | null = null;
	private resizeObserver: ResizeObserver | null = null;
	private mutationObserver: MutationObserver | null = null;
	private frame: number | null = null;
	private ranges: Range[] = [];
	private current = -1;

	constructor(private readonly doc: Document) {}

	show(ranges: Range[], current: number): boolean {
		this.ranges = ranges;
		this.current = current;
		if (!ranges.length) {
			this.clear();
			return true;
		}
		const win = this.doc.defaultView;
		if (!win || !this.doc.body) return false;
		if (!this.host) {
			this.host = this.doc.createElement("div");
			this.host.dataset.hppUi = "";
			this.host.dataset.hppFindOverlay = "";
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
		this.ranges.forEach((range, index) => {
			if (index !== this.current) this.paintRange(range, false);
		});
		const active = this.ranges[this.current];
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
}
