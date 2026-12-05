import { Menu, setIcon, type IconName } from "obsidian";
import {
	getHighlightColor,
	getHighlightTextColor,
	type HighlightColorName,
	type HighlightTheme,
} from "commons/color";
import {
	activePreset,
	anySlotCopies,
	COPY_PRESETS,
	copyPresetActionLabel,
	slotHighlightAction,
	type LinkTemplatePreset,
	type SlotActionSettings,
} from "./copy-presets";

export const HIGHLIGHT_SLOT_ORDER = ["pink", "yellow", "blue", "green"] as const satisfies readonly HighlightColorName[];

export interface SelectedHighlight {
	element: HTMLElement;
	id: string;
}

export interface AnnotationToolbarState {
	highlightMode: boolean;
	activeHighlightColor: HighlightColorName;
	annotationsVisible: boolean;
	zoomPercent: number;
	selectedHighlight: SelectedHighlight | null;
	cleanupMode: "remove" | "keep" | null;
	infobarEditable: boolean;
}

const toolbarActions = {
	removeElement: { label: "Remove element", menuLabel: "Remove element", icon: "scissors" },
	keepContent: { label: "Keep only this content", menuLabel: "Keep only this content", icon: "crop" },
	undo: { label: "Undo snapshot edit", menuLabel: "Undo", icon: "undo-2" },
	redo: { label: "Redo snapshot edit", menuLabel: "Redo", icon: "redo-2" },
	pointer: { label: "Clear text selection", menuLabel: "Pointer", icon: "mouse-pointer-2" },
	highlighter: { label: "Toggle Highlighter", menuLabel: "Highlighter", icon: "highlighter" },
	note: { label: "Place a note", menuLabel: "Add note", icon: "sticky-note" },
	copy: { label: "Copy using the active preset", menuLabel: "Copy", icon: "link" },
	copyMenu: { label: "Choose what Copy copies", menuLabel: "Copy preset…", icon: "chevron-down" },
	zoomOut: { label: "Zoom out", menuLabel: "Zoom out", icon: "minus" },
	fit: { label: "Fit width", menuLabel: "Fit width", icon: "maximize" },
	zoomIn: { label: "Zoom in", menuLabel: "Zoom in", icon: "plus" },
	visibility: { label: "Hide annotations", menuLabel: "Hide annotations", icon: "eye" },
	sidebar: { label: "Toggle annotations and backlinks", menuLabel: "Toggle annotations and backlinks", icon: "message-square-text" },
	editInfobar: { label: "Edit SingleFile infobar", menuLabel: "Edit infobar", icon: "info" },
} satisfies Record<string, { label: string; menuLabel: string; icon: IconName }>;

type ToolbarActionId = keyof typeof toolbarActions;
export type AnnotationActions = Record<ToolbarActionId, () => void> & {
	selectColor(color: HighlightColorName): void;
	highlight(color: HighlightColorName): Promise<void>;
	recolor(target: SelectedHighlight, color: HighlightColorName): void;
	copyPreset(target: SelectedHighlight): void;
	copyDestination(target: SelectedHighlight): void;
	attachedNote(target: SelectedHighlight): void;
	deleteHighlight(target: SelectedHighlight): void;
	editInfobar(): void;
};

export interface ToolbarSettings extends Partial<Record<HighlightSlotLabelSettingKey, string>>, SlotActionSettings {
	linkTemplatePreset?: LinkTemplatePreset;
	autoFocusPasteTarget?: boolean;
	autoPasteHighlightLink?: boolean;
}

export function copyStatusText(settings: ToolbarSettings): string {
	const preset = COPY_PRESETS[activePreset(settings)].label;
	const copies = anySlotCopies(settings);
	const overridden = HIGHLIGHT_SLOT_ORDER.filter((slot) => slotHighlightAction(settings, slot).overridden);
	const automation = [
		settings.autoCopyHighlightLink ? "Auto-copy on" : "Auto-copy off",
		...(copies && settings.autoFocusPasteTarget ? ["Auto-focus on"] : []),
		...(copies && settings.autoPasteHighlightLink ? ["Auto-paste on"] : []),
		...(overridden.length ? [`Slot overrides: ${overridden.map((slot) => getHighlightSlotLabel(settings, slot)).join(", ")}`] : []),
	];
	return `Preset: ${preset} · ${automation.join(" · ")}`;
}

export function mountAnnotationToolbar(
	host: HTMLElement,
	state: AnnotationToolbarState,
	actions: AnnotationActions,
	settings: ToolbarSettings,
) {
	const element = host.createDiv({
		cls: "hpp-top-toolbar",
		attr: { "aria-label": "HTML++ snapshot toolbar", "data-hpp-ui": "" },
	});
	const button = (parent: HTMLElement, id: ToolbarActionId, cls = "", text?: string): HTMLButtonElement => {
		const { label, menuLabel, icon } = toolbarActions[id];
		const control = parent.createEl("button", {
			cls: `hpp-toolbar-button ${cls}`,
			attr: { type: "button", "aria-label": label, title: menuLabel, "data-action": id },
		});
		if (id !== "fit") setIcon(control, icon);
		if (text) control.createSpan({ text });
		control.addEventListener("click", () => actions[id]());
		return control;
	};
	const divider = (cls: string): void => {
		element.createSpan({ cls: `hpp-toolbar-divider ${cls}`, attr: { "aria-hidden": "true" } });
	};
	const removeElement = button(element, "removeElement", "hpp-cleanup-wide");
	const keepContent = button(element, "keepContent", "hpp-cleanup-wide");
	const clean = element.createEl("button", {
		cls: "hpp-toolbar-button hpp-cleanup-compact",
		attr: { type: "button", "aria-label": "Clean snapshot", title: "Clean", "data-action": "clean" },
	});
	const cleanIcon = clean.createSpan();
	const cleanLabel = clean.createSpan({ text: "Clean" });
	setIcon(cleanIcon, "chevron-down");
	clean.addEventListener("click", () => {
		const activeMode = state.cleanupMode;
		if (activeMode) {
			if (activeMode === "remove") actions.removeElement();
			else actions.keepContent();
			return;
		}
		const menu = new Menu();
		for (const id of ["removeElement", "keepContent"] as const) {
			const { menuLabel, icon } = toolbarActions[id];
			menu.addItem((item) => item
				.setTitle(menuLabel)
				.setIcon(icon)
				.onClick(actions[id]));
		}
		const rect = clean.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
	});
	button(element, "undo", "hpp-top-history");
	button(element, "redo", "hpp-top-history");
	divider("hpp-top-history");
	const pointer = button(element, "pointer", "hpp-mode-toggle");
	const highlighter = button(element, "highlighter", "hpp-mode-toggle");
	highlighter.setAttribute("aria-keyshortcuts", "H");
	const theme = host.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
	const swatches = HIGHLIGHT_SLOT_ORDER.map((name, index) => {
		const description = getHighlightSlotDescription(settings, name);
		return createHighlightSwatch(element, name, {
			className: "hpp-highlight-slot", theme, text: "",
			label: `Next highlight color ${description}`, title: description,
			pressed: false, keyShortcut: String(index + 1), onClick: () => actions.selectColor(name),
		});
	});
	divider("hpp-top-secondary");
	const note = button(element, "note", "hpp-top-secondary hpp-mode-toggle", "Note");
	note.setAttribute("aria-keyshortcuts", "N");
	element.createSpan({ cls: "hpp-toolbar-spacer" });
	const copySplit = element.createDiv({ cls: "hpp-copy-split hpp-top-secondary" });
	const copy = button(copySplit, "copy", "hpp-copy-main");
	const copyLabel = copy.createSpan();
	button(copySplit, "copyMenu", "hpp-copy-chevron");
	divider("hpp-top-zoom");
	const zoom = element.createDiv({ cls: "hpp-zoom-controls hpp-top-zoom" });
	button(zoom, "zoomOut");
	const readout = button(zoom, "fit");
	button(zoom, "zoomIn");
	const visibility = button(element, "visibility", "hpp-annotation-visibility");
	button(element, "sidebar", "hpp-top-sidebar");
	const more = element.createEl("button", {
		cls: "hpp-toolbar-button hpp-top-overflow",
		attr: { type: "button", "aria-label": "More snapshot actions", title: "More actions" },
	});
	setIcon(more, "ellipsis");
	const displacedActions = () => ([
		"removeElement", "keepContent", "undo", "redo", "note", "copy", "copyMenu", "zoomOut", "fit",
		"zoomIn", "visibility", "sidebar", "editInfobar",
	] as const).filter((id) => {
		const control = element.querySelector<HTMLElement>(`[data-action="${id}"]`);
		if (control?.getClientRects().length) return false;
		if ((id === "removeElement" || id === "keepContent") && clean.getClientRects().length) return false;
		return id !== "editInfobar" || state.infobarEditable;
	});
	more.addEventListener("click", () => {
		const menu = new Menu();
		for (const id of displacedActions()) {
			const { menuLabel, icon } = toolbarActions[id];
			menu.addItem((item) => item
				.setTitle(id === "visibility" && !state.annotationsVisible ? "Show annotations"
					: id === "copy" ? copyPresetActionLabel(activePreset(settings)) : menuLabel)
				.setIcon(id === "visibility" && !state.annotationsVisible ? "eye-off" : icon)
				.onClick(() => actions[id]()));
		}
		const rect = more.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
	});
	// Show every control that fits; displaced ones appear in More. Least-needed controls collapse first.
	const fitLevels = [
		"hpp-fit-copy-label", "hpp-fit-visibility", "hpp-fit-cleanup", "hpp-fit-history", "hpp-fit-zoom", "hpp-fit-sidebar", "hpp-fit-secondary",
	];
	const fit = (): void => {
		if (!element.isConnected || !element.clientWidth) return;
		element.classList.remove(...fitLevels);
		more.hidden = false;
		for (const level of fitLevels) {
			if (element.scrollWidth <= element.clientWidth) break;
			element.classList.add(level);
		}
		more.hidden = displacedActions().length === 0;
	};
	const ownerWin = host.ownerDocument.defaultView;
	const resizeObserver = ownerWin ? new ownerWin.ResizeObserver(fit) : null;
	resizeObserver?.observe(element);
	return {
		element,
		note,
		fit,
		destroy(): void {
			resizeObserver?.disconnect();
			element.remove();
		},
		update(placingNote: boolean): void {
			removeElement.setAttribute("aria-pressed", String(state.cleanupMode === "remove"));
			keepContent.setAttribute("aria-pressed", String(state.cleanupMode === "keep"));
			clean.setAttribute("aria-pressed", String(state.cleanupMode !== null));
			cleanLabel.textContent = state.cleanupMode ? "Done" : "Clean";
			clean.setAttribute("aria-label", state.cleanupMode ? "Finish cleanup" : "Clean snapshot");
			clean.title = state.cleanupMode === "remove"
				? "Ctrl+click to stage targets, then press Enter to remove them together; click Done to finish"
				: state.cleanupMode === "keep"
					? "Finish cleanup and restore reading view (Esc)"
					: "Clean; Ctrl+click stages multiple targets, then press Enter to remove them together";
			setIcon(cleanIcon, state.cleanupMode ? "check" : "chevron-down");
			removeElement.title = state.cleanupMode === "remove"
				? "Ctrl+click to stage targets, then press Enter to remove them together; click again to finish"
				: "Remove element; Ctrl+click stages multiple targets, then press Enter to remove them together";
			keepContent.title = state.cleanupMode === "keep"
				? "Finish keeping content and restore reading view (Esc)" : "Keep only this content";
			pointer.setAttribute("aria-pressed", String(!state.highlightMode && !placingNote));
			highlighter.setAttribute("aria-pressed", String(state.highlightMode && !placingNote));
			highlighter.title = state.highlightMode
				? `Drag at least 3 px to highlight with ${state.activeHighlightColor}; press H or Escape to exit`
				: `Toggle drag-to-highlight mode; next color is ${state.activeHighlightColor}`;
			for (const swatch of swatches) {
				const active = swatch.dataset.highlightColor === state.activeHighlightColor;
				swatch.setAttribute("aria-pressed", String(active));
			}
			note.setAttribute("aria-pressed", String(placingNote));
			const copyAction = copyPresetActionLabel(activePreset(settings));
			const copyStatus = copyStatusText(settings);
			copyLabel.textContent = copyAction;
			copy.setAttribute("aria-label", `${copyAction}; ${copyStatus}`);
			copy.title = `${copyAction} for the selected highlight or text (${copyStatus})`;
			readout.textContent = `${state.zoomPercent}%`;
			readout.setAttribute("aria-label", `Fit width; current zoom ${state.zoomPercent}%`);
			readout.title = `Fit width (current zoom ${state.zoomPercent}%)`;
			const visibilityLabel = state.annotationsVisible ? "Hide annotations" : "Show annotations";
			visibility.setAttribute("aria-label", visibilityLabel);
			visibility.setAttribute("aria-pressed", String(state.annotationsVisible));
			visibility.title = visibilityLabel;
			setIcon(visibility, state.annotationsVisible ? "eye" : "eye-off");
			fit();
		},
	};
}

export const HIGHLIGHT_SLOT_LABEL_KEYS = {
	pink: "highlightLabelPink",
	yellow: "highlightLabelYellow",
	blue: "highlightLabelBlue",
	green: "highlightLabelGreen",
} as const;

export const HIGHLIGHT_SLOT_APPEARANCE_KEYS = {
	pink: "highlightAppearancePink",
	yellow: "highlightAppearanceYellow",
	blue: "highlightAppearanceBlue",
	green: "highlightAppearanceGreen",
} as const;

export type HighlightSlotLabelSettingKey =
	(typeof HIGHLIGHT_SLOT_LABEL_KEYS)[HighlightColorName];

export type HighlightSlotAppearanceSettingKey =
	(typeof HIGHLIGHT_SLOT_APPEARANCE_KEYS)[HighlightColorName];

export const DEFAULT_HIGHLIGHT_SLOT_LABELS = {
	pink: "Pink",
	yellow: "Yellow",
	blue: "Blue",
	green: "Green",
} satisfies Record<HighlightColorName, string>;

export const DEFAULT_HIGHLIGHT_SLOT_APPEARANCES = {
	pink: "singlefile-default",
	yellow: "singlefile-default",
	blue: "singlefile-default",
	green: "singlefile-default",
} satisfies Record<HighlightColorName, string>;

export function getHighlightSlotLabel(
	settings: Partial<Record<HighlightSlotLabelSettingKey, string>>,
	color: HighlightColorName,
): string {
	const key = HIGHLIGHT_SLOT_LABEL_KEYS[color];
	const value = settings[key]?.trim();
	return value || DEFAULT_HIGHLIGHT_SLOT_LABELS[color];
}

export function getHighlightSlotDescription(
	settings: Partial<Record<HighlightSlotLabelSettingKey, string>>,
	color: HighlightColorName,
): string {
	const stockLabel = DEFAULT_HIGHLIGHT_SLOT_LABELS[color];
	const label = getHighlightSlotLabel(settings, color);
	const meaning = label.toLocaleLowerCase() === stockLabel.toLocaleLowerCase() ? "" : `${label} · `;
	return `${meaning}${stockLabel} · ${HIGHLIGHT_SLOT_ORDER.indexOf(color) + 1}`;
}

export interface HighlightSwatchOptions {
	className: string;
	theme: HighlightTheme;
	text: string;
	label: string;
	title: string;
	pressed: boolean;
	keyShortcut?: string;
	onClick: () => void;
}

export function createHighlightSwatch(
	parent: HTMLElement,
	color: HighlightColorName,
	options: HighlightSwatchOptions,
): HTMLButtonElement {
	const button = parent.createEl("button", {
		cls: options.className,
		text: options.text,
		attr: {
			type: "button",
			"aria-label": options.label,
			"aria-pressed": String(options.pressed),
			"data-highlight-color": color,
			title: options.title,
			...(options.keyShortcut ? { "aria-keyshortcuts": options.keyShortcut } : {}),
		},
	});
	const background = getHighlightColor(color, options.theme);
	const foreground = getHighlightTextColor(color, options.theme);
	button.style.setProperty("--hpp-highlight-slot-color", background);
	button.style.setProperty("--hpp-highlight-slot-text-color", foreground);
	button.style.setProperty("--hpp-selection-color", background);
	button.style.setProperty("--hpp-selection-text-color", foreground);
	button.addEventListener("click", options.onClick);
	return button;
}
