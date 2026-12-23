import { Menu, setIcon } from "obsidian";
import { getHighlightColor, type HighlightColorName } from "commons/color";
import { createHighlightSwatch, HIGHLIGHT_SLOT_ORDER } from "./annotation-toolbar";
import { activePreset, CHOOSER_PRESETS, COPY_PRESETS, type CopyPresetSettings, type LinkTemplatePreset } from "./copy-presets";

type Point = { x: number; y: number };
type ShowMenu = (menu: Menu, position: Point) => void;

export interface HighlightActions {
	kind?: "area";
	color?: HighlightColorName;
	label: (color: HighlightColorName) => string;
	recolor: (color: HighlightColorName) => void;
	noteLabel: string;
	note(): void;
	copyNote?: () => void;
	linkingNotes?: { label: string; open(): void }[];
	copy(preset?: LinkTemplatePreset): void;
	copyText(): void;
	remove(): void;
	addSelectionActions?(menu: Menu): void;
}

export function showHighlightCopyMenu(settings: CopyPresetSettings, actions: HighlightActions, show: ShowMenu, position: Point): void {
	const menu = new Menu();
	menu.addItem((item) => item.setTitle("Copy link as").setIsLabel(true));
	const presets: LinkTemplatePreset[] = [...CHOOSER_PRESETS, "custom"];
	if (activePreset(settings) === "quote") presets.push("quote");
	for (const preset of presets) {
		menu.addItem((item) => item.setTitle(COPY_PRESETS[preset].label).setIcon("link").onClick(() => actions.copy(preset)));
	}
	show(menu, position);
}

export function addHighlightCategories(menu: Menu, doc: Document, color: HighlightColorName | undefined,
	label: HighlightActions["label"], pick: HighlightActions["recolor"], heading = "Category"): void {
	menu.addItem((item) => item.setTitle(heading).setIsLabel(true));
	const theme = doc.body.classList.contains("theme-dark") ? "dark" : "light";
	for (const slot of HIGHLIGHT_SLOT_ORDER) {
		const fragment = doc.createDocumentFragment();
		const dot = doc.createElement("span");
		dot.className = "hpp-menu-dot";
		dot.style.setProperty("--hpp-menu-dot-color", getHighlightColor(slot, theme));
		const text = doc.createElement("span");
		text.textContent = label(slot);
		fragment.append(dot, text);
		menu.addItem((item) => item.setTitle(fragment).setChecked(slot === color).onClick(() => pick(slot)));
	}
}

export function showHighlightMenu(doc: Document, settings: CopyPresetSettings, actions: HighlightActions, show: ShowMenu, position: Point): void {
	const menu = new Menu();
	addHighlightCategories(menu, doc, actions.color, actions.label, actions.recolor);
	menu.addSeparator();
	menu.addItem((item) => item.setTitle(actions.noteLabel).setIcon("sticky-note").onClick(() => actions.note()));
	if (actions.copyNote) menu.addItem((item) => item.setTitle("Copy note link").setIcon("link").onClick(() => actions.copyNote?.()));
	for (const note of actions.linkingNotes ?? []) {
		menu.addItem((item) => item.setTitle(note.label).setIcon("file-symlink").onClick(() => note.open()));
	}
	menu.addSeparator();
	menu.addItem((item) => item.setTitle(actions.kind === "area" ? "Copy area link" : "Copy highlight link").setIcon("link").onClick(() => actions.copy()));
	menu.addItem((item) => item.setTitle("Copy link as…").setIcon("copy").onClick(() => showHighlightCopyMenu(settings, actions, show, position)));
	if (actions.kind !== "area") menu.addItem((item) => item.setTitle("Copy text").setIcon("clipboard-copy").onClick(() => actions.copyText()));
	menu.addSeparator();
	actions.addSelectionActions?.(menu);
	menu.addItem((item) => item.setTitle(actions.kind === "area" ? "Delete area" : "Delete highlight").setIcon("trash-2").setWarning(true).onClick(() => actions.remove()));
	show(menu, position);
}

export function showHighlightToolbar(toolbar: HTMLElement, host: HTMLElement, viewport: DOMRect,
	target: { left: number; top: number; bottom: number }, settings: CopyPresetSettings, actions: HighlightActions, show: ShowMenu): void {
	toolbar.empty();
	toolbar.addClass("hpp-saved-highlight-actions");
	toolbar.setAttribute("role", "toolbar");
	toolbar.setAttribute("aria-label", actions.kind === "area" ? "Area actions" : "Highlight actions");
	const theme = toolbar.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
	const colors = toolbar.createDiv({ cls: "hpp-annotation-action-group hpp-annotation-colors" });
	for (const [index, color] of HIGHLIGHT_SLOT_ORDER.entries()) {
		const current = color === actions.color;
		const label = actions.label(color);
		const change = `Change to ${label} (${index + 1})`;
		const chip = createHighlightSwatch(colors, color, {
			className: `hpp-annotation-color ${current ? "hpp-category-current" : "hpp-category-dot"}`,
			theme, text: "", label: current ? `${label} category` : change, title: current ? label : change,
			pressed: current, onClick: () => actions.recolor(color),
		});
		if (current) {
			chip.createSpan({ cls: "hpp-category-label", text: label });
			setIcon(chip.createSpan({ attr: { "aria-hidden": "true" } }), "check");
		}
	}
	const separator = () => toolbar.createSpan({ cls: "hpp-popup-sep", attr: { "aria-hidden": "true" } });
	const button = (parent: HTMLElement, label: string, icon: string, click: (button: HTMLButtonElement) => void, extra = "", text = false) => {
		const el = parent.createEl("button", {
			cls: `hpp-popup-button ${extra}`, attr: { type: "button", "aria-label": label },
		});
		setIcon(el, icon);
		if (text) el.createSpan({ text: label });
		el.addEventListener("click", () => click(el));
		return el;
	};
	separator();
	const split = toolbar.createDiv({ cls: "hpp-popup-split" });
	button(split, actions.kind === "area" ? "Copy area link" : "Copy highlight link", "link", () => actions.copy(), "", true);
	button(split, "Copy link as", "chevron-down", (el) => {
		const rect = el.getBoundingClientRect();
		showHighlightCopyMenu(settings, actions, show, { x: rect.left, y: rect.bottom });
	}, "hpp-popup-chevron").setAttribute("aria-haspopup", "menu");
	button(toolbar, actions.noteLabel, "sticky-note", () => actions.note(), "", true);
	separator();
	button(toolbar, actions.kind === "area" ? "Delete area" : "Delete highlight", "trash-2", () => actions.remove(), "hpp-annotation-delete");
	toolbar.show();
	positionHighlightToolbar(toolbar, host, viewport, target);
}

export function positionHighlightToolbar(toolbar: HTMLElement, host: HTMLElement, viewport: DOMRect,
	target: { left: number; top: number; bottom: number }): void {
	const content = host.getBoundingClientRect();
	const left = Math.max(0, viewport.left - content.left);
	const right = Math.min(content.width, viewport.right - content.left);
	const top = Math.max(0, viewport.top - content.top);
	const bottom = Math.min(content.height, viewport.bottom - content.top);
	toolbar.style.maxWidth = `${Math.max(0, right - left)}px`;
	const above = target.top - content.top - toolbar.offsetHeight - 8;
	const y = above >= top ? above : target.bottom - content.top + 8;
	toolbar.style.left = `${Math.max(left, Math.min(target.left - content.left, right - toolbar.offsetWidth))}px`;
	toolbar.style.top = `${Math.max(top, Math.min(y, bottom - toolbar.offsetHeight))}px`;
}
