import { setIcon, type IconName, type Menu } from "obsidian";
import {
	INK_PENS,
	INK_WIDTHS,
	inkPen,
	type InkColorName,
	type InkTool,
} from "commons/ink";

export interface InkSelectionBarCallbacks {
	onColor(name: InkColorName): void;
	onCopyLink(): void;
	onDelete(): void;
	onDeselect(): void;
}

export interface InkSelectionBar {
	element: HTMLDivElement;
	show(rect: { left: number; top: number; right: number; bottom: number }): void;
	hide(): void;
	destroy(): void;
}

/** Floating actions for selected ink, shared by the PDF and HTML views. */
export function createInkSelectionBar(
	doc: Document,
	callbacks: InkSelectionBarCallbacks,
	options: { showCopyLink?: boolean } = {},
): InkSelectionBar {
	const element = doc.createElement("div");
	element.className = "hpp-ink-selection-bar";
	element.setAttribute("role", "toolbar");
	element.setAttribute("aria-label", "Selected ink actions");
	element.setAttribute("data-hpp-ui", "");
	element.hidden = true;
	for (const pen of INK_PENS) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-ink-selection-color";
		button.dataset.inkColor = pen.name;
		button.style.setProperty("--hpp-ink-color", pen.hex);
		button.setAttribute("aria-label", `Recolor ink ${pen.name}`);
		button.title = `Recolor ${pen.name}`;
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			callbacks.onColor(pen.name);
		});
		element.append(button);
	}
	if (options.showCopyLink !== false) {
		const separator = doc.createElement("span");
		separator.className = "hpp-ink-selection-separator";
		separator.setAttribute("aria-hidden", "true");
		element.append(separator);
		const link = doc.createElement("button");
		link.type = "button";
		link.className = "hpp-ink-selection-action";
		link.dataset.action = "ink-copy-link";
		link.append("Copy ink link");
		link.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			callbacks.onCopyLink();
		});
		element.append(link);
	}
	const remove = doc.createElement("button");
	remove.type = "button";
	remove.className = "hpp-ink-selection-action hpp-ink-selection-delete";
	remove.dataset.action = "ink-delete";
	remove.setAttribute("aria-label", "Delete selected ink");
	remove.title = "Delete selected ink";
	setIcon(remove, "trash-2");
	remove.addEventListener("click", (event) => {
		event.preventDefault();
		event.stopPropagation();
		callbacks.onDelete();
	});
	element.append(remove);
	const deselect = doc.createElement("button");
	deselect.type = "button";
	deselect.className = "hpp-ink-selection-action hpp-ink-selection-deselect";
	deselect.dataset.action = "ink-deselect";
	deselect.setAttribute("aria-label", "Clear selection");
	deselect.title = "Clear selection (Esc)";
	setIcon(deselect, "x");
	deselect.addEventListener("click", (event) => {
		event.preventDefault();
		event.stopPropagation();
		callbacks.onDeselect();
	});
	element.append(deselect);
	return {
		element,
		show(rect): void {
			if (element.ownerDocument !== doc) return;
			if (element.parentNode !== doc.body) doc.body.append(element);
			element.hidden = false;
			const win = doc.defaultView;
			const width = element.offsetWidth || 220;
			const height = element.offsetHeight || 34;
			const left = rect.left + (rect.right - rect.left - width) / 2;
			const top = rect.top - height - 8;
			const maxLeft = (win?.innerWidth ?? 1000) - width - 6;
			const maxTop = (win?.innerHeight ?? 800) - height - 6;
			const desiredTop = top < 6 ? rect.bottom + 8 : top;
			element.style.left = `${Math.max(6, Math.min(left, maxLeft))}px`;
			element.style.top = `${Math.max(6, Math.min(desiredTop, maxTop))}px`;
		},
		hide(): void {
			element.hidden = true;
		},
		destroy(): void {
			element.remove();
		},
	};
}

export interface InkControlsOptions {
	label?: string;
	tabIndex?: number;
	onPen(name: InkColorName, anchor: HTMLElement): void;
	onEraser(): void;
	onLasso(): void;
}

export interface InkControls {
	element: HTMLDivElement;
	pens: Map<InkColorName, HTMLButtonElement>;
	eraser: HTMLButtonElement;
	lasso: HTMLButtonElement;
	update(tool: InkTool, colorName: InkColorName, width: number): void;
	addOverflowItems(menu: Menu, anchor: HTMLElement, includeSelectionTools: boolean): void;
	destroy(): void;
}

export function inkWidthLabel(width: number): string {
	return `${width} pt`;
}

function createSquiggle(doc: Document, width: number): SVGSVGElement {
	const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 38 24");
	svg.setAttribute("width", "38");
	svg.setAttribute("height", "24");
	svg.setAttribute("aria-hidden", "true");
	const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
	path.setAttribute("d", "M4 12 C9 3 13 21 18 12 S27 3 34 12");
	path.setAttribute("fill", "none");
	path.setAttribute("stroke", "currentColor");
	path.setAttribute("stroke-linecap", "round");
	path.setAttribute("stroke-width", String(Math.max(1, width * 1.25)));
	svg.append(path);
	return svg;
}

/** Opens the pen-width choices under the armed pen and returns a close function. */
export function openInkWidthPopover(
	anchor: HTMLElement,
	currentWidth: number,
	onPick: (width: number) => void,
): () => void {
	const doc = anchor.ownerDocument;
	const win = doc.defaultView;
	if (!win) return () => {};
	const popover = doc.createElement("div");
	popover.className = "hpp-ink-width-popover";
	popover.setAttribute("role", "menu");
	popover.setAttribute("aria-label", "Pen width");
	popover.setAttribute("data-hpp-ui", "");
	for (const width of INK_WIDTHS) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-ink-width-choice";
		button.dataset.inkWidth = String(width);
		button.setAttribute("role", "menuitemradio");
		button.setAttribute("aria-checked", String(Math.abs(width - currentWidth) < 0.001));
		button.setAttribute("aria-label", inkWidthLabel(width));
		button.title = inkWidthLabel(width);
		button.append(createSquiggle(doc, width));
		button.addEventListener("pointerdown", (event) => event.stopPropagation());
		button.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			onPick(width);
			close();
		});
		popover.append(button);
	}
	const rect = anchor.getBoundingClientRect();
	popover.style.left = `${Math.max(4, Math.min(rect.left, win.innerWidth - 200))}px`;
	popover.style.top = `${Math.min(rect.bottom + 4, win.innerHeight - 56)}px`;
	doc.body.append(popover);
	const onOutside = (event: Event): void => {
		if (event.target instanceof win.Node && (popover.contains(event.target) || anchor.contains(event.target))) return;
		close();
	};
	const onKey = (event: KeyboardEvent): void => {
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			close();
		}
	};
	let closed = false;
	const close = (): void => {
		if (closed) return;
		closed = true;
		popover.remove();
		doc.removeEventListener("pointerdown", onOutside, true);
		doc.removeEventListener("keydown", onKey, true);
		anchor.removeAttribute("aria-expanded");
	};
	doc.addEventListener("pointerdown", onOutside, true);
	doc.addEventListener("keydown", onKey, true);
	anchor.setAttribute("aria-expanded", "true");
	popover.querySelector<HTMLButtonElement>("button")?.focus();
	return close;
}

export function createInkControls(parent: HTMLElement, options: InkControlsOptions): InkControls {
	const doc = parent.ownerDocument;
	const tabIndex = options.tabIndex ?? 0;
	const element = doc.createElement("div");
	element.className = "hpp-ink-tools";
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", options.label ?? "Ink tools");
	const pens = new Map<InkColorName, HTMLButtonElement>();
	for (const pen of INK_PENS) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-tool-cell hpp-ink-pen";
		button.dataset.inkColor = pen.name;
		button.dataset.action = `ink-pen-${pen.name}`;
		button.tabIndex = tabIndex;
		button.style.setProperty("--hpp-ink-color", pen.hex);
		button.setAttribute("aria-label", `${pen.label} pen`);
		button.setAttribute("aria-pressed", "false");
		button.title = `${pen.label} pen`;
		setIcon(button, "pencil");
		button.addEventListener("click", () => options.onPen(pen.name, button));
		pens.set(pen.name, button);
		element.append(button);
	}
	const toolButton = (cls: string, action: string, label: string, icon: IconName, activate: () => void): HTMLButtonElement => {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = `hpp-tool-cell ${cls}`;
		button.dataset.action = action;
		button.tabIndex = tabIndex;
		button.setAttribute("aria-label", label);
		button.setAttribute("aria-pressed", "false");
		button.title = label;
		if (icon) setIcon(button, icon);
		button.addEventListener("click", activate);
		element.append(button);
		return button;
	};
	const eraser = toolButton("hpp-ink-eraser", "ink-eraser", "Eraser pen: erase whole strokes", "eraser", () => options.onEraser());
	const lasso = toolButton("hpp-ink-lasso", "ink-lasso", "Lasso ink to select or link", "lasso", () => options.onLasso());
	return {
		element,
		pens,
		eraser,
		lasso,
		update(tool: InkTool, colorName: InkColorName, width: number): void {
			const pen = inkPen(colorName);
			for (const [name, button] of pens) {
				const active = tool === "pen" && name === colorName;
				button.setAttribute("aria-pressed", String(active));
				button.dataset.inkActive = String(name === colorName);
				button.classList.toggle("hpp-pen-armed", active);
				button.title = active ? `${pen.label} pen, ${inkWidthLabel(width)}. Tap again for widths.` : `${inkPen(name).label} pen`;
			}
			eraser.setAttribute("aria-pressed", String(tool === "eraser"));
			lasso.setAttribute("aria-pressed", String(tool === "lasso"));
			element.style.setProperty("--hpp-ink-active-color", pen.hex);
		},
		addOverflowItems(menu: Menu, anchor: HTMLElement, includeSelectionTools: boolean): void {
			menu.addSeparator();
			for (const pen of INK_PENS) {
				menu.addItem((item) => item
					.setTitle(`${pen.label} pen`)
					.setIcon("pencil")
					.setChecked(pens.get(pen.name)?.getAttribute("aria-pressed") === "true")
					.onClick(() => options.onPen(pen.name, anchor)));
			}
			if (includeSelectionTools) {
				for (const [button, icon, activate] of [
					[eraser, "eraser", () => options.onEraser()],
					[lasso, "lasso", () => options.onLasso()],
				] as const) {
					menu.addItem((item) => item
						.setTitle(button.getAttribute("aria-label")!)
						.setIcon(icon)
						.setChecked(button.getAttribute("aria-pressed") === "true")
						.onClick(activate));
				}
			}
		},
		destroy(): void {
			element.remove();
		},
	};
}
