import { Notice, setIcon, type App, type IconName, type Menu, type WorkspaceLeaf } from "obsidian";
import { HIGHLIGHT_PALETTE, getHighlightColor, type HighlightColorName } from "commons/color";
import { getActiveLeafInFocusedWindow } from "commons/workspace";
import { showHighlightToolbar, type HighlightActions } from "./highlight-actions";
import type { CopyPresetSettings, LinkTemplatePreset } from "./copy-presets";
import {
	INK_PENS,
	INK_WIDTHS,
	inkPen,
	type InkColorName,
	type InkTool,
} from "commons/ink";
import {
	DEFAULT_INK_PRESETS,
	MARKER_PRESET_WIDTHS,
	PEN_PRESET_WIDTHS,
	inkPresetLabel,
	normalizeInkPresets,
	type InkPreset,
	type InkToolbarState,
} from "./ink-presets";

export interface InkSelectionBarCallbacks {
	onColor(name: InkColorName): void;
	onCopyLink(preset?: LinkTemplatePreset): Promise<boolean>;
	onDelete(): void;
	onDeselect(): void;
	onSelectStrokes?(): void;
	strokePicking?(): boolean;
	annotationActions?(): Promise<Pick<HighlightActions, "noteLabel" | "note" | "copyNote" | "linkingNotes">>;
	settings?: CopyPresetSettings;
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
	options: { showCopyLink?: boolean; owner?: { app: App; leaf: WorkspaceLeaf } } = {},
): InkSelectionBar {
	const element = doc.createElement("div");
	element.className = "hpp-ink-selection-bar";
	element.setAttribute("data-hpp-ui", "");
	element.hidden = true;
	let generation = 0;
	let menu: Menu | undefined;
	const hide = (): void => {
		generation++; menu?.hide(); menu = undefined;
		element.hidden = true;
	};
	const { owner } = options;
	const sourceView = owner?.leaf.view;
	const ref = owner?.app.workspace.on("active-leaf-change", (leaf) => {
		if (leaf !== owner.leaf) hide();
	});
	const actions: HighlightActions = {
		kind: "drawing", showColors: false, showNote: false,
		label: (color) => color, recolor: () => {},
		inkColors: { pick: (name) => callbacks.onColor(name) },
		noteLabel: "Add note", note: () => {},
		copy: (preset) => callbacks.onCopyLink(preset), copyText: () => {}, remove: () => callbacks.onDelete(),
		clearSelection: () => callbacks.onDeselect(),
	};
	const render = (rect: { left: number; top: number; right: number; bottom: number }, dismiss: () => void): void => {
		if (callbacks.onSelectStrokes) actions.strokePicker = {
			label: "Select strokes", pressed: callbacks.strokePicking?.() ?? false, toggle: () => callbacks.onSelectStrokes?.(),
		};
		const win = doc.defaultView;
		const viewport = new DOMRect(0, 0, win?.innerWidth ?? 1000, win?.innerHeight ?? 800);
		showHighlightToolbar(element, doc.body, viewport, rect, callbacks.settings ?? { linkTemplate: "" }, actions, (next, position) => {
			menu?.hide(); menu = next; next.showAtPosition(position, doc);
		}, dismiss);
		element.querySelector<HTMLButtonElement>('[aria-label="Copy drawing link"]')!.dataset.action = "ink-copy-link";
		element.querySelector<HTMLButtonElement>(".hpp-annotation-delete")!.dataset.action = "ink-delete";
		if (options.showCopyLink === false) element.querySelector(".hpp-popup-split")?.remove();
		element.style.maxWidth = `${Math.max(0, viewport.width - 12)}px`;
		const width = element.offsetWidth || 220, height = element.offsetHeight || 44;
		element.style.left = `${Math.max(6, Math.min(rect.left, viewport.width - width - 6))}px`;
		element.style.top = `${Math.max(6, Math.min(rect.top - height - 8 < 6 ? rect.bottom + 8 : rect.top - height - 8, viewport.height - height - 6))}px`;
	};
	return {
		element,
		show(rect): void {
			if (owner && (owner.leaf.view !== sourceView ||
				getActiveLeafInFocusedWindow(owner.app, { window: doc.defaultView }) !== owner.leaf)) return;
			const dismiss = () => { if (request === generation) hide(); };
			if (element.parentNode !== doc.body) doc.body.append(element);
			element.hidden = false;
			const request = ++generation;
			actions.showNote = false; actions.linkingNotes = undefined; actions.copyNote = undefined;
			render(rect, dismiss);
			if (callbacks.annotationActions) void callbacks.annotationActions().then((details) => {
				if (request !== generation || element.hidden || !element.isConnected) return;
				Object.assign(actions, details); actions.showNote = true; render(rect, dismiss);
			}).catch((error: unknown) => {
				if (request === generation) new Notice("HTML++ could not load ink annotation actions: " + String(error), 0);
			});
		},
		hide,
		destroy(): void {
			if (ref) owner?.app.workspace.offref(ref);
			hide();
			element.remove();
		},
	};
}

export interface InkControlsOptions {
	label?: string;
	tabIndex?: number;
	presets?: readonly InkPreset[];
	presetLabel?(preset: InkPreset): string;
	onPreset?(index: number, preset: InkPreset): void;
	onPresetChange?(index: number, preset: InkPreset, anchor: HTMLElement): void;
	onPen?(name: InkColorName, anchor: HTMLElement): void;
	onEraser(): void;
	onLasso(): void;
	onFingerDrawing?(): void;
	fingerDrawing?(): boolean;
}

export interface InkControls {
	element: HTMLDivElement;
	presets: HTMLDivElement;
	pens: Map<InkColorName, HTMLButtonElement>;
	eraser: HTMLButtonElement;
	lasso: HTMLButtonElement;
	update(state: InkToolbarState): void;
	setPresets(presets: readonly InkPreset[]): void;
	addOverflowItems(menu: Menu, anchor: HTMLElement): void;
	destroy(): void;
}

export function inkWidthLabel(width: number): string {
	return `${width} pt`;
}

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
	for (const width of INK_WIDTHS) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-ink-width-choice";
		button.setAttribute("role", "menuitemradio");
		button.setAttribute("aria-checked", String(Math.abs(width - currentWidth) < 0.001));
		button.setAttribute("aria-label", inkWidthLabel(width));
		button.textContent = inkWidthLabel(width);
		button.addEventListener("click", () => { onPick(width); close(); });
		popover.append(button);
	}
	doc.body.append(popover);
	const rect = anchor.getBoundingClientRect();
	popover.style.left = `${Math.max(4, Math.min(rect.left, win.innerWidth - popover.offsetWidth - 4))}px`;
	popover.style.top = `${Math.max(4, Math.min(rect.bottom + 4, win.innerHeight - popover.offsetHeight - 4))}px`;
	let closed = false;
	const onOutside = (event: Event): void => {
		if (event.target instanceof win.Node && (popover.contains(event.target) || anchor.contains(event.target))) return;
		close();
	};
	const onKey = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		close();
	};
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

/** A preset glyph: one SVG with the given viewBox and shapes. */
function presetIcon(doc: Document, size: number, shapes: ReadonlyArray<readonly [string, Record<string, string>]>): SVGSVGElement {
	const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
	svg.setAttribute("width", "24");
	svg.setAttribute("height", "24");
	svg.setAttribute("fill", "none");
	svg.setAttribute("aria-hidden", "true");
	for (const [tag, attributes] of shapes) {
		const shape = doc.createElementNS("http://www.w3.org/2000/svg", tag);
		for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
		svg.append(shape);
	}
	return svg;
}

const line = (d: string, stroke: string, width: number): readonly [string, Record<string, string>] =>
	["path", { d, stroke, "stroke-width": String(width), "stroke-linecap": "round", "stroke-linejoin": "round" }];

/** A highlighted text line above a plain one. */
function textHighlightIcon(doc: Document): SVGSVGElement {
	return presetIcon(doc, 20, [
		["rect", { x: "2", y: "3", width: "16", height: "8", rx: "2", fill: "var(--hpp-ink-color)" }],
		// The band is pastel in the light theme and deep in the dark one, so the text on it follows the theme.
		line("M4.5 7h11", "var(--text-normal)", 1.8),
		line("M4.5 15h7", "var(--text-normal)", 1.8),
	]);
}

/** A level sine stroke whose thickness follows the pen width. */
function wavyPenIcon(doc: Document, width: number): SVGSVGElement {
	const stroke = Math.max(1.5, Math.min(3.5, width * 1.1 + 0.75));
	const d = "M2.5 11.5C5 5 8 5 10 10S15 15 17.5 8.5";
	return presetIcon(doc, 20, [line(d, "var(--hpp-ink-outline)", stroke + 1.5), line(d, "var(--hpp-ink-color)", stroke)]);
}

/** A broad diagonal chisel swoosh, edged in a darker shade of its own color. */
function markerIcon(doc: Document): SVGSVGElement {
	return presetIcon(doc, 24, [["path", {
		d: "M2.5 17.1C5.8 11.4 11.7 6.9 19.3 5.1L21 10.3C14.3 11.8 9.5 15.1 6.4 20.1Z",
		fill: "var(--hpp-ink-color)", stroke: "var(--hpp-ink-outline)", "stroke-width": ".9", "stroke-linejoin": "round",
	}]]);
}

function presetWidthOptions(preset: InkPreset): readonly number[] {
	return preset.tool === "pen" ? PEN_PRESET_WIDTHS : preset.tool === "marker" ? MARKER_PRESET_WIDTHS : [];
}

/** An anchored, keyboard-accessible editor for one shared preset slot. */
export function openInkPresetPopover(
	anchor: HTMLElement,
	initial: InkPreset,
	onChange: (preset: InkPreset) => void,
	onClose?: () => void,
): () => void {
	const doc = anchor.ownerDocument;
	const win = doc.defaultView;
	if (!win) return () => {};
	const popover = doc.createElement("div");
	popover.className = "hpp-ink-preset-popover";
	popover.setAttribute("role", "dialog");
	popover.setAttribute("aria-label", "Customize drawing preset");
	popover.dataset.hppUi = "";
	let preset: InkPreset = { ...initial };
	const colorRow = doc.createElement("div");
	colorRow.className = "hpp-ink-preset-colors";
	colorRow.dataset.presetRow = "color";
	colorRow.setAttribute("role", "group");
	colorRow.setAttribute("aria-label", "Color");
	const widthRow = doc.createElement("div");
	widthRow.className = "hpp-ink-preset-widths";
	widthRow.dataset.presetRow = "width";
	widthRow.setAttribute("role", "group");
	widthRow.setAttribute("aria-label", "Width");
	const currentWidth = doc.createElement("span");
	currentWidth.className = "hpp-ink-preset-current-width";
	currentWidth.dataset.presetCurrentWidth = "";
	currentWidth.setAttribute("aria-live", "polite");
	const typeGroup = doc.createElement("div");
	typeGroup.className = "hpp-ink-preset-types";
	typeGroup.dataset.presetRow = "type";
	typeGroup.setAttribute("role", "group");
	typeGroup.setAttribute("aria-label", "Preset type");
	const typeButtons = new Map<InkPreset["tool"], HTMLButtonElement>();
	for (const [tool, label] of [["highlight", "Highlight"], ["pen", "Pen"], ["marker", "Marker"]] as const) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-ink-preset-type";
		button.dataset.presetType = tool;
		button.textContent = label;
		button.setAttribute("aria-pressed", "false");
		typeButtons.set(tool, button);
		typeGroup.append(button);
	}
	popover.append(colorRow, widthRow, typeGroup);
	const isPenColor = (value: string): value is InkColorName => INK_PENS.some((pen) => pen.name === value);
	const isHighlightColorName = (value: string): value is HighlightColorName => HIGHLIGHT_PALETTE.some((entry) => entry.name === value);
	const colorsFor = (): readonly string[] => preset.tool === "pen"
		? INK_PENS.map((pen) => pen.name)
		: HIGHLIGHT_PALETTE.map((entry) => entry.name);
	const fallback = (tool: InkPreset["tool"], color: string, width: number): InkPreset => {
		if (tool === "highlight") return { tool, color: isHighlightColorName(color) ? color : "yellow" };
		if (tool === "pen") return {
			tool, color: isPenColor(color) ? color : "black",
			width: PEN_PRESET_WIDTHS.includes(width as typeof PEN_PRESET_WIDTHS[number]) ? width : 1.25,
		};
		return {
			tool, color: isHighlightColorName(color) ? color : "yellow",
			width: MARKER_PRESET_WIDTHS.includes(width as typeof MARKER_PRESET_WIDTHS[number]) ? width : 12,
		};
	};
	const emit = (): void => onChange({ ...preset });
	const syncSelection = (): void => {
		// Width dots preview the chosen color.
		const chosen = colorRow.querySelector<HTMLElement>(`[data-preset-color="${preset.color}"]`);
		if (chosen) popover.style.setProperty("--hpp-preset-selected", chosen.style.getPropertyValue("--hpp-preset-swatch"));
		if (preset.tool === "highlight") {
			currentWidth.textContent = "";
			currentWidth.removeAttribute("aria-label");
		} else {
			const label = `${preset.width} pt`;
			currentWidth.textContent = `Current width: ${label}`;
			currentWidth.setAttribute("aria-label", `Current width: ${label}`);
		}
		for (const [tool, button] of typeButtons) button.setAttribute("aria-pressed", String(tool === preset.tool));
		for (const button of colorRow.querySelectorAll<HTMLButtonElement>("[data-preset-color]")) {
			button.setAttribute("aria-pressed", String(button.dataset.presetColor === preset.color));
		}
		for (const button of widthRow.querySelectorAll<HTMLButtonElement>("[data-preset-width]")) {
			button.setAttribute("aria-pressed", String(preset.tool !== "highlight" && Number(button.dataset.presetWidth) === preset.width));
		}
	};
	const renderColors = (): void => {
		colorRow.replaceChildren();
		const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
		for (const color of colorsFor()) {
			const button = doc.createElement("button");
			button.type = "button";
			button.className = "hpp-ink-preset-color";
			button.dataset.presetColor = color;
			const label = color[0].toLocaleUpperCase() + color.slice(1);
			button.setAttribute("aria-label", label);
			button.title = label;
			button.setAttribute("aria-pressed", String(color === preset.color));
			const swatch = preset.tool === "pen" && isPenColor(color)
				? inkPen(color).hex
				: isHighlightColorName(color) ? getHighlightColor(color, theme) : "transparent";
			button.style.setProperty("--hpp-preset-swatch", swatch);
			button.addEventListener("click", () => {
				preset = fallback(preset.tool, color, preset.tool === "highlight" ? 1.25 : preset.width);
				syncSelection();
				emit();
			});
			colorRow.append(button);
		}
	};
	const renderWidths = (): void => {
		widthRow.replaceChildren();
		const widths = presetWidthOptions(preset);
		widthRow.hidden = widths.length === 0;
		if (widths.length) widthRow.append(currentWidth);
		for (const width of widths) {
			const button = doc.createElement("button");
			button.type = "button";
			button.className = "hpp-ink-preset-width";
			button.dataset.presetWidth = String(width);
			const unit = "pt";
			button.setAttribute("aria-label", String(width) + " " + unit);
			button.title = String(width) + " " + unit;
			button.setAttribute("aria-pressed", String(preset.tool !== "highlight" && width === preset.width));
			const dot = doc.createElement("span");
			dot.className = "hpp-ink-preset-width-dot";
			dot.setAttribute("aria-hidden", "true");
			const diameter = preset.tool === "pen" ? Math.max(4, Math.round(width * 5)) : width;
			dot.style.setProperty("--hpp-preset-width-dot", String(diameter) + "px");
			button.append(dot);
			button.addEventListener("click", () => {
				preset = fallback(preset.tool, preset.color, width);
				syncSelection();
				emit();
			});
			widthRow.append(button);
		}
	};
	const render = (): void => {
		renderColors();
		renderWidths();
		syncSelection();
	};
	for (const [tool, button] of typeButtons) {
		button.addEventListener("click", () => {
			preset = fallback(tool, preset.color, preset.tool === "highlight" ? 1.25 : preset.width);
			render();
			emit();
		});
	}
	render();
	doc.body.append(popover);
	const rect = anchor.getBoundingClientRect();
	const bounds = popover.getBoundingClientRect();
	popover.style.left = String(Math.max(4, Math.min(rect.left, win.innerWidth - bounds.width - 4))) + "px";
	popover.style.top = String(Math.max(4, Math.min(rect.bottom + 4, win.innerHeight - bounds.height - 4))) + "px";
	let closed = false;
	const onOutside = (event: Event): void => {
		if (event.target instanceof win.Node && (popover.contains(event.target) || anchor.contains(event.target))) return;
		close();
	};
	const onKey = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		close();
	};
	const close = (): void => {
		if (closed) return;
		closed = true;
		popover.remove();
		doc.removeEventListener("pointerdown", onOutside, true);
		doc.removeEventListener("keydown", onKey, true);
		anchor.removeAttribute("aria-expanded");
		onClose?.();
	};
	doc.addEventListener("pointerdown", onOutside, true);
	doc.addEventListener("keydown", onKey, true);
	anchor.setAttribute("aria-expanded", "true");
	typeButtons.get(preset.tool)?.focus();
	return close;
}

export function createInkControls(parent: HTMLElement, options: InkControlsOptions): InkControls {
	const doc = parent.ownerDocument;
	const tabIndex = options.tabIndex ?? 0;
	const element = doc.createElement("div");
	element.className = "hpp-ink-tools";
	element.setAttribute("role", "group");
	element.setAttribute("aria-label", options.label ?? "Ink tools");
	const presets = doc.createElement("div");
	presets.className = "hpp-ink-presets hpp-pens";
	presets.setAttribute("role", "group");
	presets.setAttribute("aria-label", "Drawing presets");
	presets.dataset.pressed = "false";
	element.append(presets);
	const presetButtons: HTMLButtonElement[] = [];
	const pens = new Map<InkColorName, HTMLButtonElement>();
	let configured = normalizeInkPresets(options.presets ?? DEFAULT_INK_PRESETS).presets;
	let activeTool: InkTool = "select";
	let activeColor: InkColorName = "black";
	let activeMarkerColor: HighlightColorName = "yellow";
	let activeWidth = 1.25;
	let activeHighlightColor: HighlightColorName | null = null;
	let activePresetKind: InkPreset["tool"] | null = "pen";
	let fingerDrawing = false;
	let activePresetIndex = Math.max(0, configured.findIndex((preset) => preset.tool === "pen" && preset.color === "black"));
	const lastUsedByKind: Record<InkPreset["tool"], number> = {
		highlight: configured.findIndex((preset) => preset.tool === "highlight"),
		pen: configured.findIndex((preset) => preset.tool === "pen"),
		marker: configured.findIndex((preset) => preset.tool === "marker"),
	};
	// The slot the user last chose; survives transient tool states so duplicates stay told apart.
	let preferredIndex = activePresetIndex;
	let closePopover: (() => void) | null = null;
	const clearPopover = (): void => {
		closePopover?.();
		closePopover = null;
	};
	const labelForPreset = (preset: InkPreset): string => options.presetLabel?.(preset) ?? inkPresetLabel(preset);
	const drawPresetIcon = (button: HTMLButtonElement, preset: InkPreset, index: number): void => {
		button.replaceChildren();
		button.classList.toggle("hpp-highlight-slot", preset.tool === "highlight");
		if (preset.tool === "highlight") {
			button.append(textHighlightIcon(doc));
			const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
			const color = getHighlightColor(preset.color, theme);
			button.style.setProperty("--hpp-highlight-slot-color", color);
			button.style.setProperty("--hpp-ink-color", color);
			button.dataset.highlightColor = preset.color;
		} else {
			delete button.dataset.highlightColor;
			button.style.removeProperty("--hpp-highlight-slot-color");
			if (preset.tool === "marker") button.append(markerIcon(doc));
			else button.append(wavyPenIcon(doc, preset.width));
			const dark = doc.body.classList.contains("theme-dark");
			const color = preset.tool === "pen" ? inkPen(preset.color).hex : getHighlightColor(preset.color, dark ? "dark" : "light");
			button.style.setProperty("--hpp-ink-color", color);
			// A black pen needs a halo to show on a dark toolbar; a marker is edged in its own hue.
			button.style.setProperty("--hpp-ink-outline", preset.tool === "marker" ? `hsl(from ${color} h 100% ${dark ? 77 : 28}%)`
				: dark && preset.color === "black" ? "var(--text-muted)" : "transparent");
		}
		button.dataset.inkPresetTool = preset.tool;
		button.dataset.inkPresetColor = preset.color;
		if (preset.tool === "highlight") delete button.dataset.inkPresetWidth;
		else button.dataset.inkPresetWidth = String(preset.width);
		button.dataset.inkPreset = String(index);
		button.dataset.action = "ink-preset-" + String(index + 1);
		button.setAttribute("aria-label", "Preset " + String(index + 1) + ": " + labelForPreset(preset));
		button.title = labelForPreset(preset) + ". Click to activate; click again to customize.";
	};
	const matchesState = (preset: InkPreset | undefined): boolean => {
		if (!preset) return false;
		if (preset.tool === "highlight") return activeTool === "select" && activeHighlightColor === preset.color;
		if (preset.tool === "marker") return activeTool === "marker" && activeMarkerColor === preset.color && Math.abs(preset.width - activeWidth) < 0.001;
		return activeTool === "pen" && activeColor === preset.color && Math.abs(preset.width - activeWidth) < 0.001;
	};
	const isActive = (index: number): boolean => activePresetIndex === index && activePresetKind === configured[index]?.tool && matchesState(configured[index]);
	const syncButtons = (): void => {
		const fallback = [lastUsedByKind.highlight, lastUsedByKind.pen, lastUsedByKind.marker]
			.find((index) => index >= 0) ?? 0;
		const primary = isActive(activePresetIndex) ? activePresetIndex : fallback;
		for (const [index, button] of presetButtons.entries()) {
			const preset = configured[index];
			if (!preset) continue;
			drawPresetIcon(button, preset, index);
			const active = isActive(index);
			button.dataset.inkActive = String(active);
			button.dataset.inkLastUsedKind = String(lastUsedByKind[preset.tool] === index);
			button.dataset.inkPrimary = String(primary === index);
			button.classList.toggle("hpp-pen-armed", active && preset.tool === "highlight");
			button.setAttribute("aria-pressed", String(active));
		}
		presets.dataset.pressed = String(activeHighlightColor !== null);
		for (const button of pens.values()) {
			button.dataset.inkWidth = inkWidthLabel(activeWidth);
			button.dataset.fingerDrawing = String(fingerDrawing);
		}
	};
	const setActivePreset = (index: number, preset: InkPreset): void => {
		activePresetIndex = preferredIndex = index;
		activePresetKind = preset.tool;
		activeHighlightColor = preset.tool === "highlight" ? preset.color : null;
		if (preset.tool === "highlight") activeTool = "select";
		else {
			activeTool = preset.tool;
			activeWidth = preset.width;
			if (preset.tool === "pen") activeColor = preset.color;
			else activeMarkerColor = preset.color;
		}
		lastUsedByKind[preset.tool] = index;
	};
	const activate = (index: number): void => {
		const preset = configured[index];
		if (!preset) return;
		clearPopover();
		setActivePreset(index, preset);
		options.onPreset?.(index, { ...preset });
		syncButtons();
	};
	const customize = (index: number, anchor: HTMLElement): void => {
		const initial = configured[index];
		if (!initial) return;
		if (closePopover) {
			clearPopover();
			anchor.removeAttribute("aria-expanded");
			return;
		}
		closePopover = openInkPresetPopover(anchor, initial, (next) => {
			configured[index] = { ...next };
			setActivePreset(index, next);
			syncButtons();
			options.onPresetChange?.(index, { ...next }, presetButtons[index]);
			options.onPreset?.(index, { ...next });
		}, () => { closePopover = null; });
	};
	for (let index = 0; index < DEFAULT_INK_PRESETS.length; index++) {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-tool-cell hpp-ink-preset";
		button.dataset.inkPreset = String(index);
		button.tabIndex = tabIndex;
		button.setAttribute("aria-pressed", "false");
		presetButtons.push(button);
		presets.append(button);
		button.addEventListener("click", () => {
			if (isActive(index)) customize(index, button);
			else activate(index);
		});
	}
	for (const [index, preset] of configured.entries()) {
		if (preset.tool === "pen" && !pens.has(preset.color)) pens.set(preset.color, presetButtons[index]);
	}
	const toolButton = (cls: string, action: string, label: string, icon: IconName, activateTool: () => void): HTMLButtonElement => {
		const button = doc.createElement("button");
		button.type = "button";
		button.className = "hpp-tool-cell " + cls;
		button.dataset.action = action;
		button.tabIndex = tabIndex;
		button.setAttribute("aria-label", label);
		button.setAttribute("aria-pressed", "false");
		button.title = label;
		setIcon(button, icon);
		button.addEventListener("click", activateTool);
		element.append(button);
		return button;
	};
	const eraser = toolButton("hpp-ink-eraser", "ink-eraser", "Eraser pen: erase whole strokes", "eraser", () => options.onEraser());
	const lasso = toolButton("hpp-ink-lasso", "ink-lasso", "Lasso ink to select or link", "lasso", () => options.onLasso());
	lasso.hidden = true;
	const update = (state: InkToolbarState): void => {
		activeTool = state.tool;
		activeWidth = state.width;
		fingerDrawing = state.fingerDrawing;
		if (state.tool === "marker") {
			activeMarkerColor = state.color;
			activeHighlightColor = null;
			activePresetKind = "marker";
		} else {
			activeColor = state.color;
			activeHighlightColor = state.highlightColor;
			activePresetKind = state.highlightColor ? "highlight" : state.tool === "pen" ? "pen" : null;
		}
		const stateMatches = (preset: InkPreset | undefined): boolean => {
			if (!preset) return false;
			if (state.tool === "marker") return preset.tool === "marker" && preset.color === state.color && Math.abs(preset.width - state.width) < 0.001;
			if (state.highlightColor) return preset.tool === "highlight" && preset.color === state.highlightColor;
			return state.tool === "pen" && preset.tool === "pen" && preset.color === state.color && Math.abs(preset.width - state.width) < 0.001;
		};
		activePresetIndex = [state.activePresetIndex, preferredIndex, activePresetIndex]
			.find((index): index is number => index !== null && stateMatches(configured[index]))
			?? configured.findIndex(stateMatches);
		if (activePresetIndex >= 0 && activePresetKind) lastUsedByKind[activePresetKind] = activePresetIndex;
		syncButtons();
		eraser.setAttribute("aria-pressed", String(state.tool === "eraser"));
		lasso.setAttribute("aria-pressed", String(state.tool === "lasso"));
		const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
		const color = state.tool === "marker" ? getHighlightColor(state.color, theme) : inkPen(state.color).hex;
		element.style.setProperty("--hpp-ink-active-color", color);
	};
	syncButtons();
	return {
		element,
		presets,
		pens,
		eraser,
		lasso,
		update,
		setPresets(next): void {
			configured = normalizeInkPresets(next).presets;
			pens.clear();
			for (const [kind, index] of Object.entries(lastUsedByKind) as Array<[InkPreset["tool"], number]>) {
				if (configured[index]?.tool !== kind) lastUsedByKind[kind] = configured.findIndex((preset) => preset.tool === kind);
			}
			for (const [index, preset] of configured.entries()) {
				if (preset.tool === "pen" && !pens.has(preset.color)) pens.set(preset.color, presetButtons[index]);
			}
			if (!matchesState(configured[activePresetIndex])) activePresetIndex = configured.findIndex(matchesState);
			syncButtons();
		},
		addOverflowItems(menu: Menu, anchor: HTMLElement): void {
			const presetGroupVisible = !presets.hidden && doc.defaultView?.getComputedStyle(presets).display !== "none";
			const hidden = presetButtons.flatMap((button, index) => {
				const visible = presetGroupVisible && !button.hidden && doc.defaultView?.getComputedStyle(button).display !== "none";
				return visible ? [] : [{ button, preset: configured[index], index }];
			});
			const eraserVisible = !eraser.hidden && doc.defaultView?.getComputedStyle(eraser).display !== "none";
			if (hidden.length || !eraserVisible || lasso.hidden) menu.addSeparator();
			for (const { button, preset, index } of hidden) {
				menu.addItem((item) => item
					.setTitle("Preset " + String(index + 1) + ": " + labelForPreset(preset))
					.setIcon(preset.tool === "pen" ? "pencil" : "highlighter")
					.setChecked(button.getAttribute("aria-pressed") === "true")
					.onClick(() => isActive(index) ? customize(index, anchor) : activate(index)));
			}
			if (!eraserVisible) {
				menu.addItem((item) => item.setTitle("Eraser pen: erase whole strokes").setIcon("eraser")
					.setChecked(eraser.getAttribute("aria-pressed") === "true").onClick(() => options.onEraser()));
			}
			menu.addItem((item) => item.setTitle("Lasso ink to select or link").setIcon("lasso")
				.setChecked(lasso.getAttribute("aria-pressed") === "true").onClick(() => options.onLasso()));
			menu.addItem((item) => item.setTitle("Draw with finger").setIcon("hand")
				.setChecked(options.fingerDrawing?.() ?? fingerDrawing).onClick(() => options.onFingerDrawing?.()));
		},
		destroy(): void {
			clearPopover();
			element.remove();
		},
	};
}
