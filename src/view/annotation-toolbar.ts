import { getIcon, Menu, setIcon, type IconName } from "obsidian";
import { paintToolbarNoteButton } from "./note-chrome";
import { createInkControls } from "./ink-toolbar";
import type { InkColorName, InkTool } from "commons/ink";
import { DEFAULT_INK_PRESETS, inkPresetLabel, type InkPreset, type InkToolbarState } from "./ink-presets";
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
	type LinkTemplatePreset,
} from "./copy-presets";

export const HIGHLIGHT_SLOT_ORDER = ["pink", "yellow", "blue", "green"] as const satisfies readonly HighlightColorName[];

export function styleAreaSelection(element: HTMLElement, name: HighlightColorName, theme: HighlightTheme): void {
	const color = getHighlightColor(name, theme);
	for (const [property, value] of Object.entries({
		border: `2px solid ${color}`,
		"background-color": color,
		opacity: "0.35",
	})) element.style.setProperty(property, value, "important");
}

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
	sidebarVisible?: boolean;
	thumbnailsVisible?: boolean;
	outlinePanelVisible?: boolean;
	linkedMarksShown?: boolean;
	infobarEditable: boolean;
	inkTool?: InkTool;
	inkColor?: InkColorName;
	inkWidth?: number;
	fingerDrawing?: boolean;
	inkState?: InkToolbarState;
}

export const toolbarActions = {
	removeElement: { label: "Remove elements", menuLabel: "Remove elements", icon: "scissors" },
	keepContent: { label: "Keep only…", menuLabel: "Keep only…", icon: "crop" },
	undo: { label: "Undo snapshot edit", menuLabel: "Undo", icon: "undo-2" },
	redo: { label: "Redo snapshot edit", menuLabel: "Redo", icon: "redo-2" },
	pointer: { label: "Select text (V)", menuLabel: "Select text", icon: "mouse-pointer-2" },
	highlighter: { label: "Toggle highlighter (H)", menuLabel: "Toggle highlighter", icon: "highlighter" },
	note: { label: "Add note (N)", menuLabel: "Add note", icon: "sticky-note" },
	copyMenu: { label: "Link format (L)", menuLabel: "Link format", icon: "link" },
	zoomOut: { label: "Zoom out", menuLabel: "Zoom out", icon: "minus" },
	fit: { label: "Fit width (0)", menuLabel: "Fit width", icon: "move-horizontal" },
	zoomIn: { label: "Zoom in", menuLabel: "Zoom in", icon: "plus" },
	visibility: { label: "Show or hide annotations (A)", menuLabel: "Hide annotations", icon: "eye-off" },
	sidebar: { label: "Annotations and backlinks (B)", menuLabel: "Annotations and backlinks", icon: "message-square-text" },
	editInfobar: { label: "Edit SingleFile infobar", menuLabel: "Edit infobar", icon: "info" },
	linkedMarks: { label: "Show linked highlight marks", menuLabel: "Linked highlight marks", icon: "bookmark" },
} satisfies Record<string, { label: string; menuLabel: string; icon: IconName }>;

type ToolbarActionId = keyof typeof toolbarActions;
export type AnnotationActions = Record<ToolbarActionId, () => void> & {
	armColor(color: HighlightColorName): void;
	selectColor(color: HighlightColorName, keepArmed?: boolean): void;
	highlight(color: HighlightColorName): Promise<void>;
	recolor(target: SelectedHighlight, color: HighlightColorName): void;
	copyPreset(target: SelectedHighlight): void;
	copyDestination(target: SelectedHighlight): void;
	attachedNote(target: SelectedHighlight): void;
	deleteHighlight(target: SelectedHighlight): void;
	copyHighlightLink(): void;
	editInfobar(): void;
	showOutlineMenu?(anchor: HTMLElement): void;
	toggleSidebar?(): void;
	toggleThumbnails?(): void;
	toggleOutline?(): void;
	selectInkPen?(name: InkColorName, anchor: HTMLElement): void;
	selectInkPreset?(preset: InkPreset, index: number): void;
	updateInkPreset?(index: number, preset: InkPreset): void;
	selectInkTool?(tool: "marker" | "eraser" | "lasso"): void;
	toggleFingerDrawing?(): void;
};

export interface ToolbarSettings extends Partial<Record<HighlightSlotLabelSettingKey, string>> {
	linkTemplate?: string;
	linkTemplatePreset?: LinkTemplatePreset;
	linkDisplayTemplates?: Partial<Record<LinkTemplatePreset, string>>;
	autoCopyHighlightLink?: boolean;
	autoFocusPasteTarget?: boolean;
	autoPasteHighlightLink?: boolean;
	inkPresets?: readonly InkPreset[];
}

export function copyStatusText(settings: ToolbarSettings): {
	formatLabel: string;
	description: string;
} {
	const formatLabel = COPY_PRESETS[activePreset(settings)].label;
	const copies = anySlotCopies(settings);
	const automatic = [
		...(copies ? ["copy highlight link"] : []),
		...(copies && settings.autoFocusPasteTarget ? ["switch to the last Markdown note"] : []),
		...(copies && settings.autoPasteHighlightLink ? ["paste the highlight link there"] : []),
	];
	return {
		formatLabel,
		description: `Link format: ${formatLabel}. ${automatic.length
			? `After each new highlight: ${automatic.join(", ")}.`
			: "No automatic actions after a new highlight."}`,
	};
}

export type ToolId = "select" | "pen" | "note" | "remove" | "keep";

export function activeTool(state: AnnotationToolbarState, placingNote: boolean): ToolId {
	if (placingNote) return "note";
	if (state.cleanupMode) return state.cleanupMode;
	return state.highlightMode ? "pen" : "select";
}

export interface ToolbarButtonOptions {
	label: string;
	title?: string;
	icon: IconName;
	action: () => void;
	className?: string;
	text?: string;
	textClass?: string;
	dataAction?: string;
	tabIndex?: number;
}

export function createToolbarRoot(host: HTMLElement, label: string, className = ""): HTMLDivElement {
	return host.createDiv({
		cls: ["hpp-top-toolbar", className].filter(Boolean).join(" "),
		attr: {
			role: "toolbar",
			"aria-label": label,
			"aria-orientation": "horizontal",
			"data-hpp-ui": "",
		},
	});
}

export function createToolbarScroll(element: HTMLElement): HTMLDivElement {
	return element.createDiv({ cls: "hpp-toolbar-scroll" });
}

export function toolbarOverflowIcon(): IconName {
	const has = (icon: IconName): boolean => typeof getIcon === "function" && !!getIcon(icon);
	// Obsidian's horizontal toolbar overflow convention is horizontal dots without a circle.
	return has("more-horizontal") ? "more-horizontal"
		: has("ellipsis") ? "ellipsis"
			: has("more-vertical") ? "more-vertical" : "menu";
}

export function createToolbarFit(
	element: HTMLElement,
	scroll: HTMLElement,
	fitLevels: readonly string[],
): { fit: () => void; destroy: () => void } {
	const fit = (): void => {
		if (!element.isConnected || !element.clientWidth) return;
		element.classList.remove(...fitLevels);
		for (const level of fitLevels) {
			if (scroll.scrollWidth <= scroll.clientWidth + 1) break;
			element.classList.add(level);
		}
	};
	const win = element.ownerDocument.defaultView;
	const observer = win?.ResizeObserver ? new win.ResizeObserver(fit) : null;
	observer?.observe(element);
	observer?.observe(scroll);
	fit();
	return { fit, destroy: () => observer?.disconnect() };
}

export const TOOLBAR_FIT_LEVELS = [
	"hpp-fit-pdf-page", "hpp-fit-linked-marks", "hpp-fit-format-label", "hpp-fit-format", "hpp-fit-note-label",
	"hpp-fit-cleanup", "hpp-fit-zoom", "hpp-fit-sidebar", "hpp-fit-note", "hpp-fit-area",
	"hpp-fit-ink-preset-extras", "hpp-fit-ink-kind-extras", "hpp-fit-history", "hpp-fit-ink-tools",
	"hpp-fit-ink-presets", "hpp-fit-pointer",
] as const;

export interface ToolbarShellOptions {
	label: string;
	className?: string;
	prepend?: boolean;
	moreClass?: string;
	moreDataAction?: string;
	moreTabIndex?: number;
}

export interface ToolbarShell {
	element: HTMLDivElement;
	scroll: HTMLDivElement;
	more: HTMLButtonElement;
	fit: () => void;
	setOverflowHandler(handler: (anchor: HTMLButtonElement) => void): void;
	destroy(): void;
}

export function createToolbarShell(host: HTMLElement, options: ToolbarShellOptions): ToolbarShell {
	const element = createToolbarRoot(host, options.label, options.className);
	element.setAttribute("aria-label", options.label);
	if (options.prepend) host.prepend(element);
	const scroll = createToolbarScroll(element);
	let overflowHandler: ((anchor: HTMLButtonElement) => void) | null = null;
	const more = createToolbarButton(element, {
		label: "More",
		title: "More actions",
		icon: toolbarOverflowIcon(),
		className: ["hpp-toolbar-overflow", options.moreClass].filter(Boolean).join(" "),
		dataAction: options.moreDataAction,
		tabIndex: options.moreTabIndex ?? -1,
		action: () => overflowHandler?.(more),
	});
	more.setAttribute("aria-haspopup", "menu");
	const fitController = createToolbarFit(element, scroll, TOOLBAR_FIT_LEVELS);
	return {
		element,
		scroll,
		more,
		fit: fitController.fit,
		setOverflowHandler(handler) {
			overflowHandler = handler;
		},
		destroy: () => fitController.destroy(),
	};
}

export interface ToolbarDisplacements {
	history: Element;
	zoom: Element;
	undo: () => void;
	redo: () => void;
	zoomOut?: () => void;
	fitWidth: () => void;
	zoomIn?: () => void;
}

export function isToolbarControlVisible(element: Element | null | undefined): boolean {
	if (!element) return false;
	if (element.getClientRects().length) return true;
	const win = element.ownerDocument.defaultView;
	return win?.getComputedStyle(element).display === "contents"
		&& Array.from(element.children).some((child) => child.getClientRects().length > 0);
}

export function addDisplacedOverflowItems(menu: Menu, controls: ToolbarDisplacements): boolean {
	let added = false;
	if (!isToolbarControlVisible(controls.history)) {
		menu.addItem((item) => item.setTitle(toolbarActions.undo.menuLabel).setIcon(toolbarActions.undo.icon).onClick(controls.undo));
		menu.addItem((item) => item.setTitle(toolbarActions.redo.menuLabel).setIcon(toolbarActions.redo.icon).onClick(controls.redo));
		added = true;
	}
	if (!isToolbarControlVisible(controls.zoom)) {
		if (controls.zoomOut) {
			menu.addItem((item) => item.setTitle(toolbarActions.zoomOut.menuLabel).setIcon(toolbarActions.zoomOut.icon).onClick(controls.zoomOut!));
		}
		menu.addItem((item) => item.setTitle(toolbarActions.fit.menuLabel).setIcon(toolbarActions.fit.icon).onClick(controls.fitWidth));
		if (controls.zoomIn) {
			menu.addItem((item) => item.setTitle(toolbarActions.zoomIn.menuLabel).setIcon(toolbarActions.zoomIn.icon).onClick(controls.zoomIn!));
		}
		added = true;
	}
	return added;
}

export function addDisplacedLinkedMarksItem(
	menu: Menu,
	linkedMarks: Element,
	shown: boolean,
	toggle: (() => void) | undefined,
): boolean {
	if (isToolbarControlVisible(linkedMarks) || !toggle) return false;
	menu.addItem((item) => item
		.setTitle(shown ? "Hide linked highlight marks" : "Show linked highlight marks")
		.setIcon(toolbarActions.linkedMarks.icon)
		.onClick(toggle));
	return true;
}

export function createToolbarButton(parent: HTMLElement, options: ToolbarButtonOptions): HTMLButtonElement {
	const { label, title = label, icon, action, className = "", text, textClass, dataAction, tabIndex = -1 } = options;
	const control = parent.createEl("button", {
		cls: ["hpp-toolbar-button", className].filter(Boolean).join(" "),
		attr: {
			type: "button",
			"aria-label": label,
			title,
			...(dataAction ? { "data-action": dataAction } : {}),
			tabindex: String(tabIndex),
		},
	});
	setIcon(control, icon);
	if (text) control.createSpan(textClass ? { cls: textClass, text } : { text });
	control.addEventListener("click", action);
	return control;
}

export function createHistoryControls(
	host: HTMLElement,
	kind: "snapshot" | "PDF",
	actions: { undo(): void; redo(): void },
	tabIndex = -1,
) {
	const group = host.createDiv({ cls: "hpp-top-history", attr: { role: "group", "aria-label": `${kind === "PDF" ? "PDF" : "Snapshot"} history` } });
	const button = (direction: "undo" | "redo") => createToolbarButton(group, {
		label: `${direction === "undo" ? "Undo" : "Redo"} ${kind} edit`,
		title: direction === "undo" ? "Undo" : "Redo",
		icon: toolbarActions[direction].icon,
		action: () => actions[direction](),
		dataAction: kind === "PDF" ? `pdf-${direction}` : direction,
		tabIndex,
	});
	return { group, undo: button("undo"), redo: button("redo") };
}

export function updateLinkedMarksButton(button: HTMLButtonElement, shown: boolean): void {
	button.setAttribute("aria-pressed", String(shown));
	button.title = shown ? "Hide linked highlight marks" : "Show linked highlight marks";
}

export function createLinkFormatButton(host: HTMLElement, actionId: string, tabIndex: number, activate: () => void) {
	const button = host.createEl("button", {
		cls: "hpp-toolbar-button hpp-link-format",
		attr: { type: "button", "aria-label": "Link format", title: "Link format",
			"aria-haspopup": "menu", "data-action": actionId, tabindex: String(tabIndex) },
	});
	setIcon(button.createSpan({ cls: "hpp-link-format-icon", attr: { "aria-hidden": "true" } }), "link");
	const label = button.createSpan({ cls: "hpp-link-format-name" });
	setIcon(button.createSpan({ cls: "hpp-toolbar-chevron", attr: { "aria-hidden": "true" } }), "chevron-down");
	button.addEventListener("click", activate);
	return { button, label };
}

export function mountAnnotationToolbar(
	host: HTMLElement,
	state: AnnotationToolbarState,
	actions: AnnotationActions,
	settings: ToolbarSettings,
	showSnapshotMenu: (menu: Menu, position: { x: number; y: number }) => void,
) {
	const shell = createToolbarShell(host, {
		label: "HTML++ snapshot toolbar",
		moreClass: "hpp-top-overflow",
		moreTabIndex: -1,
	});
	const { element, scroll } = shell;
	const button = (parent: HTMLElement, id: ToolbarActionId, cls = "", text?: string): HTMLButtonElement => {
		const { label, menuLabel, icon } = toolbarActions[id];
		return createToolbarButton(parent, {
			label,
			title: menuLabel,
			icon: id === "fit" && !getIcon("move-horizontal") ? "maximize" : icon,
			action: () => actions[id](),
			className: cls,
			text,
			dataAction: id,
		});
	};
	if (actions.showOutlineMenu) {
		const group = scroll.createDiv({
			cls: "hpp-sidebar-toolbar-group",
			attr: { role: "group", "aria-label": "Snapshot pages and table of contents" },
		});
		const sidebarToggle = group.createEl("button", {
			cls: "clickable-icon hpp-sidebar-toggle",
			attr: { type: "button", "aria-label": "Toggle sidebar", "data-action": "sidebarToggle", tabindex: "-1" },
		});
		setIcon(sidebarToggle, "layout-list");
		sidebarToggle.addEventListener("click", () => actions.toggleSidebar?.());
		const sidebarOptions = group.createEl("button", {
			cls: "clickable-icon hpp-sidebar-options",
			attr: {
				type: "button", "aria-label": "Sidebar options", "aria-haspopup": "menu",
				"data-action": "outlineMenu", tabindex: "-1",
			},
		});
		setIcon(sidebarOptions, "chevron-down");
		sidebarOptions.addEventListener("click", () => actions.showOutlineMenu?.(sidebarOptions));
	}
	const history = createHistoryControls(scroll, "snapshot", actions).group;
	const tools = scroll.createDiv({
		cls: "hpp-tool-group",
		attr: { role: "group", "aria-label": "Tools" },
	});
	const pointer = button(tools, "pointer", "hpp-tool-cell");
	pointer.setAttribute("aria-keyshortcuts", "V");
	const theme = host.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
	const note = button(tools, "note", "hpp-tool-cell");
	const noteLabel = note.createSpan({ cls: "hpp-note-label hpp-tool-label", text: "Note" });
	note.setAttribute("aria-keyshortcuts", "N");
	const inkControls = createInkControls(tools, {
		label: "Snapshot ink presets",
		tabIndex: -1,
		presets: settings.inkPresets ?? DEFAULT_INK_PRESETS,
		presetLabel: (preset) => preset.tool === "highlight" ? `Highlight as ${getHighlightSlotLabel(settings, preset.color)} (${HIGHLIGHT_SLOT_ORDER.indexOf(preset.color) + 1})` : inkPresetLabel(preset),
		onPreset: (index, preset) => preset.tool === "highlight"
			? actions.selectColor(preset.color, true)
			: actions.selectInkPreset?.(preset, index),
		onPresetChange: (index, preset) => actions.updateInkPreset?.(index, preset),
		onEraser: () => actions.selectInkTool?.("eraser"),
		onLasso: () => actions.selectInkTool?.("lasso"),
		onFingerDrawing: () => actions.toggleFingerDrawing?.(),
	});
	const pens = inkControls.presets;
	tools.append(inkControls.element);
	inkControls.element.after(note);
	const clean = tools.createEl("button", {
		cls: "hpp-toolbar-button hpp-tool-cell hpp-cleanup",
		attr: {
			type: "button", "aria-label": "Clean up the page", title: "Clean up the page",
			"aria-haspopup": "menu", "aria-pressed": "false", "aria-keyshortcuts": "X Shift+X",
			"data-action": "clean", tabindex: "-1",
		},
	});
	const cleanIcon = clean.createSpan({ cls: "hpp-cleanup-icon" });
	const cleanLabel = clean.createSpan({ cls: "hpp-cleanup-label" });
	const cleanChevron = clean.createSpan({ cls: "hpp-toolbar-chevron", attr: { "aria-hidden": "true" } });
	setIcon(cleanIcon, "scissors");
	setIcon(cleanChevron, "chevron-down");
	const showAnnotations = button(scroll, "visibility", "hpp-show-annotations", "Show annotations");
	showAnnotations.hidden = true;
	showAnnotations.setAttribute("aria-keyshortcuts", "A");
	scroll.createSpan({ cls: "hpp-toolbar-spacer", attr: { "aria-hidden": "true" } });
	const { button: format, label: formatLabel } = createLinkFormatButton(scroll, "copyMenu", -1, () => actions.copyMenu());
	format.setAttribute("aria-keyshortcuts", "L");
	const linkedMarks = button(scroll, "linkedMarks", "hpp-linked-marks-toggle");
	const zoom = scroll.createDiv({
		cls: "hpp-zoom-controls hpp-top-zoom",
		attr: { role: "group", "aria-label": "Snapshot zoom controls" },
	});
	button(zoom, "zoomOut");
	const fitButton = button(zoom, "fit");
	button(zoom, "zoomIn");
	fitButton.setAttribute("aria-keyshortcuts", "0");
	for (const [id, shortcut] of [["zoomOut", "-"], ["zoomIn", "+"]] as const) {
		zoom.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)?.setAttribute("aria-keyshortcuts", shortcut);
	}
	const showMenu = (anchor: HTMLElement, menu: Menu): void => {
		const rect = anchor.getBoundingClientRect();
		showSnapshotMenu(menu, { x: rect.left, y: rect.bottom });
	};
	shell.setOverflowHandler((anchor) => {
		const menu = new Menu();
		let displaced = false;
		if (!isToolbarControlVisible(clean)) {
			if (state.cleanupMode) {
				const id = state.cleanupMode === "remove" ? "removeElement" : "keepContent";
				menu.addItem((item) => item.setTitle("Stop cleaning up").setIcon(toolbarActions[id].icon).onClick(actions[id]));
			} else {
				for (const id of ["removeElement", "keepContent"] as const) {
					const { menuLabel, icon } = toolbarActions[id];
					menu.addItem((item) => item.setTitle(menuLabel).setIcon(icon).onClick(actions[id]));
				}
			}
			displaced = true;
		}
		displaced = addDisplacedOverflowItems(menu, {
			history,
			zoom,
			undo: () => actions.undo(),
			redo: () => actions.redo(),
			zoomOut: () => actions.zoomOut(),
			fitWidth: () => actions.fit(),
			zoomIn: () => actions.zoomIn(),
		}) || displaced;
		if (!isToolbarControlVisible(pointer)) {
			menu.addItem((item) => item.setTitle(toolbarActions.pointer.menuLabel).setIcon(toolbarActions.pointer.icon).onClick(actions.pointer));
			displaced = true;
		}
		const representedHighlightColors = new Set(Array.from(
			pens.querySelectorAll<HTMLButtonElement>('[data-ink-preset-tool="highlight"]'),
			(button) => button.dataset.inkPresetColor,
		));
		for (const color of HIGHLIGHT_SLOT_ORDER) {
			if (representedHighlightColors.has(color)) continue;
			const label = getHighlightSlotLabel(settings, color);
			menu.addItem((item) => item.setTitle(`Highlight as ${label}`).setIcon("highlighter").onClick(() => actions.selectColor(color)));
			displaced = true;
		}
		const area = element.querySelector<HTMLButtonElement>('[data-action="area"]');
		if (area && !isToolbarControlVisible(area)) {
			menu.addItem((item) => item.setTitle("Select rectangular area").setIcon("crop").onClick(() => area.click()));
			displaced = true;
		}
		if (displaced) menu.addSeparator();
		if (!isToolbarControlVisible(note)) {
			menu.addItem((item) => item.setTitle(toolbarActions.note.menuLabel).setIcon(toolbarActions.note.icon).onClick(actions.note));
		}
		if (!isToolbarControlVisible(format)) {
			menu.addItem((item) => item.setTitle(toolbarActions.copyMenu.menuLabel).setIcon(toolbarActions.copyMenu.icon).onClick(actions.copyMenu));
		}
		const sidebarGroup = scroll.querySelector(".hpp-sidebar-toolbar-group");
		if (sidebarGroup && !isToolbarControlVisible(sidebarGroup)) {
			menu.addItem((item) => item.setTitle("Toggle snapshot sidebar").setIcon("panel-left").onClick(() => actions.toggleSidebar?.()));
			menu.addItem((item) => item.setTitle("Snapshot sidebar options").setIcon("list").onClick(() => actions.showOutlineMenu?.(anchor)));
		}
		menu.addItem((item) => item
			.setTitle(state.annotationsVisible ? "Hide annotations" : "Show annotations")
			.setIcon(state.annotationsVisible ? "eye-off" : "eye")
			.onClick(actions.visibility));
		menu.addItem((item) => item
			.setTitle(toolbarActions.sidebar.menuLabel)
			.setIcon(toolbarActions.sidebar.icon)
			.setChecked(!!state.sidebarVisible)
			.onClick(actions.sidebar));
		menu.addItem((item) => item
			.setTitle("Edit infobar")
			.setIcon("info")
			.setChecked(state.infobarEditable)
			.onClick(() => actions.editInfobar()));
		addDisplacedLinkedMarksItem(menu, linkedMarks, !!state.linkedMarksShown, actions.linkedMarks);
		inkControls.addOverflowItems(menu, shell.more);
		showMenu(anchor, menu);
	});
	clean.addEventListener("click", () => {
		if (state.cleanupMode === "remove") {
			actions.removeElement();
			return;
		}
		if (state.cleanupMode === "keep") {
			actions.keepContent();
			return;
		}
		const menu = new Menu();
		menu.addItem((item) => item.setTitle("Clean up the page").setIsLabel(true));
		for (const id of ["removeElement", "keepContent"] as const) {
			const { menuLabel, icon } = toolbarActions[id];
			menu.addItem((item) => item
				.setTitle(menuLabel)
				.setIcon(icon)
				.onClick(actions[id]));
		}
		showMenu(clean, menu);
	});
	// Least-used controls move to the overflow menu first.
	const fit = shell.fit;
	const controls = (): HTMLButtonElement[] => Array.from(element.querySelectorAll<HTMLButtonElement>(
		"button[data-action], .hpp-highlight-slot, .hpp-top-overflow",
	));
	const setRovingControl = (target: HTMLButtonElement): void => {
		for (const control of controls()) control.tabIndex = control === target ? 0 : -1;
	};
	element.addEventListener("keydown", (event) => {
		const targets = controls().filter((control) =>
			!control.hidden && !control.disabled && control.getClientRects().length > 0);
		const current = event.target instanceof host.ownerDocument.defaultView!.HTMLElement
			? event.target.closest<HTMLButtonElement>("button") : null;
		if (!current || !targets.includes(current)) return;
		let next: HTMLButtonElement | undefined;
		if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
			const index = targets.indexOf(current);
			const delta = event.key === "ArrowRight" ? 1 : -1;
			next = targets[(index + delta + targets.length) % targets.length];
		} else if (event.key === "Home") next = targets[0];
		else if (event.key === "End") next = targets.at(-1);
		else if (event.key === "ArrowDown" && current.getAttribute("aria-haspopup") === "menu") {
			event.preventDefault();
			current.click();
			return;
		}
		if (!next) return;
		event.preventDefault();
		event.stopPropagation();
		setRovingControl(next);
		next.focus();
	});
	const activeControl = (tool: ToolId): HTMLButtonElement => {
		switch (tool) {
			case "pen": return pens.querySelector<HTMLButtonElement>(`[data-ink-preset-tool="highlight"][data-ink-preset-color="${state.activeHighlightColor}"]`) ?? pointer;
			case "note": return note;
			case "remove":
			case "keep": return clean;
			default: return pointer;
		}
	};
	const toolbar = {
		element,
		note,
		fit,
		focus(placingNote = false): void {
			activeControl(activeTool(state, placingNote)).focus();
		},
		destroy(): void {
			inkControls.destroy();
			shell.destroy();
			element.remove();
		},
		update(placingNote: boolean): void {
			const tool = activeTool(state, placingNote);
			const inkTool = state.inkState?.tool ?? state.inkTool ?? "select";
			const inkColor = state.inkColor ?? "black";
			const inkWidth = state.inkWidth ?? 1.25;
			const inkActive = inkTool !== "select";
			const fallbackState: InkToolbarState = inkTool === "marker"
				? { tool: "marker", color: "yellow", width: inkWidth, activePresetIndex: null, fingerDrawing: state.fingerDrawing ?? false }
				: {
					tool: inkTool, color: inkColor, width: inkWidth, activePresetIndex: null,
					fingerDrawing: state.fingerDrawing ?? false,
					highlightColor: state.highlightMode && !inkActive ? state.activeHighlightColor : null,
				};
			let inkState: InkToolbarState = state.inkState ?? fallbackState;
			if (state.inkState && state.inkState.tool !== "marker" && state.inkState.tool === "select" && state.highlightMode) {
				inkState = { ...state.inkState, highlightColor: state.activeHighlightColor };
			}
			inkControls.update(inkState);
			element.classList.toggle("hpp-cleanup-active", tool === "remove" || tool === "keep");
			pointer.setAttribute("aria-pressed", String(tool === "select" && !inkActive));
			pens.dataset.pressed = String(state.highlightMode && !inkActive);
			paintToolbarNoteButton(note, getHighlightColor(state.activeHighlightColor, theme),
				getHighlightSlotLabel(settings, state.activeHighlightColor), "N");
			note.setAttribute("aria-pressed", String(tool === "note"));
			noteLabel.textContent = "Note";
			clean.setAttribute("aria-pressed", String(tool === "remove" || tool === "keep"));
			cleanLabel.textContent = tool === "remove" ? "Removing" : tool === "keep" ? "Keeping" : "";
			setIcon(cleanIcon, tool === "keep" ? "crop" : "scissors");
			clean.setAttribute("aria-label", tool === "remove" ? "Clean up: removing elements"
				: tool === "keep" ? "Clean up: keeping selected content" : "Clean up the page");
			clean.title = tool === "remove" ? "Ctrl+click to stage targets; Enter to remove; Escape to cancel"
				: tool === "keep" ? "Ctrl+click to adjust targets; Enter to keep; Escape to cancel" : "Clean up the page";
			showAnnotations.hidden = state.annotationsVisible;
			const visibilityLabel = state.annotationsVisible ? "Hide annotations" : "Show annotations";
			showAnnotations.setAttribute("aria-label", visibilityLabel);
			showAnnotations.setAttribute("aria-pressed", String(!state.annotationsVisible));
			showAnnotations.title = `${visibilityLabel} (A)`;
			updateLinkedMarksButton(linkedMarks, !!state.linkedMarksShown);
			const status = copyStatusText(settings);
			formatLabel.textContent = status.formatLabel;
			format.setAttribute("aria-label", status.description);
			format.title = `${status.description} (L)`;
			setRovingControl(activeControl(tool));
			fit();
		},
		setInkPresets(presets: readonly InkPreset[]): void {
			inkControls.setPresets(presets);
			fit();
		},
	};
	toolbar.update(false);
	return toolbar;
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

export function mountHighlightPickerButtons(
	parent: HTMLElement,
	settings: Partial<Record<HighlightSlotLabelSettingKey, string>>,
	theme: HighlightTheme,
	onPick: (color: HighlightColorName) => void,
): HTMLButtonElement[] {
	return HIGHLIGHT_SLOT_ORDER.map((color, index) => {
		const label = getHighlightSlotLabel(settings, color);
		return createHighlightSwatch(parent, color, {
			className: "hpp-highlight-picker-color",
			theme,
			text: label,
			label: `Highlight as ${label} (${index + 1})`,
			title: `Highlight as ${label} (${index + 1})`,
			pressed: false,
			keyShortcut: String(index + 1),
			onClick: () => onPick(color),
		});
	});
}
