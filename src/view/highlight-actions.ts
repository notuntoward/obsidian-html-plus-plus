import { Menu, Notice, setIcon } from "obsidian";
import { getHighlightColor, type HighlightColorName } from "commons/color";
import { INK_PENS, type InkColorName } from "commons/ink";
import { createHighlightSwatch, HIGHLIGHT_SLOT_ORDER } from "./annotation-toolbar";
import { activePreset, CHOOSER_PRESETS, COPY_PRESETS, type CopyPresetSettings, type LinkTemplatePreset } from "./copy-presets";

type Point = { x: number; y: number };
type ShowMenu = (menu: Menu, position: Point) => void;

export type HighlightActionKind = "area" | "drawing" | "textbox" | "annotation";

export interface HighlightActionStrokePicker {
	label: string;
	pressed: boolean;
	toggle(): void;
}

export interface HighlightActions {
	kind?: HighlightActionKind;
	color?: HighlightColorName;
	label: (color: HighlightColorName) => string;
	recolor: (color: HighlightColorName) => void;
	noteLabel: string;
	note(): void;
	copyNote?: () => void;
	linkingNotes?: { path?: string; label: string; open(): void }[];
	copy(preset?: LinkTemplatePreset): Promise<boolean>;
	copyText(): void;
	remove(): void;
	addSelectionActions?(menu: Menu): void;
	showColors?: boolean;
	showNote?: boolean;
	editText?: () => void;
	strokePicker?: HighlightActionStrokePicker;
	inkColors?: { pick(name: InkColorName): void };
	clearSelection?: () => void;
}

function copyLinkLabel(actions: HighlightActions): string {
	switch (actions.kind) {
		case "area": return "Copy area link";
		case "drawing": return "Copy drawing link";
		case "textbox": return "Copy text box link";
		case "annotation": return "Copy annotation link";
		default: return "Copy highlight link";
	}
}

function deleteLabel(actions: HighlightActions): string {
	switch (actions.kind) {
		case "area": return "Delete area";
		case "drawing": return "Delete drawing";
		case "textbox": return "Delete text box";
		case "annotation": return "Delete annotation";
		default: return "Delete highlight";
	}
}

function toolbarLabel(actions: HighlightActions): string {
	switch (actions.kind) {
		case "area": return "Area actions";
		case "drawing": return "Drawing actions";
		case "textbox": return "Text box actions";
		case "annotation": return "Annotation actions";
		default: return "Highlight actions";
	}
}

function copyLink(actions: HighlightActions, preset?: LinkTemplatePreset, onCopied?: () => void): void {
	void (async () => {
		try {
			if (await actions.copy(preset)) onCopied?.();
		} catch (error) {
			new Notice("HTML++ could not copy the annotation link: " + String(error), 0);
		}
	})();
}

function showHighlightCopyMenu(settings: CopyPresetSettings, copy: (preset: LinkTemplatePreset) => void,
	show: ShowMenu, position: Point): void {
	const menu = new Menu();
	menu.addItem((item) => item.setTitle("Copy link as").setIsLabel(true));
	const presets: LinkTemplatePreset[] = [...CHOOSER_PRESETS, "custom"];
	if (activePreset(settings) === "quote") presets.push("quote");
	for (const preset of presets) {
		menu.addItem((item) => item.setTitle(COPY_PRESETS[preset].label).setIcon("link").onClick(() => copy(preset)));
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
	if (actions.showColors !== false) {
		addHighlightCategories(menu, doc, actions.color, actions.label, actions.recolor);
		menu.addSeparator();
	}
	if (actions.editText) menu.addItem((item) => item.setTitle("Edit text").setIcon("pencil").onClick(() => actions.editText?.()));
	if (actions.inkColors) {
		for (const pen of INK_PENS) menu.addItem((item) =>
			item.setTitle(`Recolor ink ${pen.name}`).setIcon("pencil").onClick(() => actions.inkColors?.pick(pen.name)));
		menu.addSeparator();
	}
	if (actions.clearSelection) menu.addItem((item) => item.setTitle("Clear selection").setIcon("x").onClick(() => actions.clearSelection?.()));
	if (actions.strokePicker) {
		menu.addItem((item) => item.setTitle(actions.strokePicker?.label ?? "Select strokes")
			.setIcon("pen-tool").setChecked(actions.strokePicker?.pressed ?? false)
			.onClick(() => actions.strokePicker?.toggle()));
	}
	if (actions.showNote !== false) {
		menu.addItem((item) => item.setTitle(actions.noteLabel).setIcon("sticky-note").onClick(() => actions.note()));
		if (actions.copyNote) menu.addItem((item) => item.setTitle("Copy note link").setIcon("link").onClick(() => actions.copyNote?.()));
	}
	for (const note of actions.linkingNotes ?? []) {
		menu.addItem((item) => item.setTitle(note.label).setIcon("file-symlink").onClick(() => note.open()));
	}
	if (actions.showNote !== false || actions.linkingNotes?.length || actions.editText || actions.strokePicker) menu.addSeparator();
	menu.addItem((item) => item.setTitle(copyLinkLabel(actions)).setIcon("link").onClick(() => copyLink(actions)));
	menu.addItem((item) => item.setTitle("Copy link as…").setIcon("copy")
		.onClick(() => showHighlightCopyMenu(settings, (preset) => copyLink(actions, preset), show, position)));
	if (actions.kind === undefined) menu.addItem((item) => item.setTitle("Copy text").setIcon("clipboard-copy").onClick(() => actions.copyText()));
	menu.addSeparator();
	actions.addSelectionActions?.(menu);
	menu.addItem((item) => item.setTitle(deleteLabel(actions)).setIcon("trash-2").setWarning(true).onClick(() => actions.remove()));
	show(menu, position);
}

const toolbarDismissals = new WeakMap<HTMLElement, () => void>();

export function showHighlightToolbar(toolbar: HTMLElement, host: HTMLElement, viewport: DOMRect,
	target: { left: number; top: number; bottom: number }, settings: CopyPresetSettings, actions: HighlightActions,
	show: ShowMenu, dismiss: () => void): void {
	toolbarDismissals.set(toolbar, dismiss);
	const isCurrent = () => toolbarDismissals.get(toolbar) === dismiss && toolbar.isConnected &&
		!toolbar.hidden && toolbar.style.display !== "none";
	const copy = (preset?: LinkTemplatePreset) => {
		if (isCurrent()) copyLink(actions, preset, () => { if (isCurrent()) dismiss(); });
	};
	toolbar.empty();
	toolbar.addClass("hpp-saved-highlight-actions");
	toolbar.setAttribute("role", "toolbar");
	toolbar.setAttribute("aria-label", toolbarLabel(actions));
	const separator = () => toolbar.createSpan({ cls: "hpp-popup-sep", attr: { "aria-hidden": "true" } });
	const button = (parent: HTMLElement, label: string, icon: string, click: (button: HTMLButtonElement) => void, extra = "", text = false) => {
		const el = parent.createEl("button", {
			cls: `hpp-popup-button ${extra}`, attr: { type: "button", "aria-label": label },
		});
		setIcon(el, icon);
		if (text) el.createSpan({ text: label.startsWith("Copy ") && label.endsWith(" link") ? "Copy link" : label === "Open attached note" ? "Note" : label });
		el.addEventListener("click", () => click(el));
		return el;
	};
	if (actions.showColors !== false) {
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
		separator();
	}
	const split = toolbar.createDiv({ cls: "hpp-popup-split" });
	if (actions.inkColors) {
		const colors = toolbar.createDiv({ cls: "hpp-annotation-action-group hpp-ink-colors" });
		toolbar.insertBefore(colors, split);
		for (const pen of INK_PENS) {
			const color = button(colors, `Recolor ink ${pen.name}`, "circle", () => actions.inkColors?.pick(pen.name), "hpp-ink-selection-color");
			color.dataset.inkColor = pen.name;
			color.style.setProperty("--hpp-ink-color", pen.hex);
		}
	}
	button(split, copyLinkLabel(actions), "link", () => copy(), "", true);
	button(split, "Copy link as", "chevron-down", (el) => {
		const rect = el.getBoundingClientRect();
		showHighlightCopyMenu(settings, copy, show, { x: rect.left, y: rect.bottom });
	}, "hpp-popup-chevron").setAttribute("aria-haspopup", "menu");
	if (actions.editText) {
		button(toolbar, "Edit text", "pencil", () => actions.editText?.(), "hpp-annotation-edit-text", true);
	}
	if (actions.strokePicker) {
		const picker = actions.strokePicker;
		const control = button(toolbar, picker.label, "pen-tool", () => picker.toggle(), "hpp-annotation-stroke-count", true);
		control.title = "Add or remove strokes from this drawing";
		control.setAttribute("aria-pressed", String(picker.pressed));
		control.classList.toggle("is-active", picker.pressed);
	}
	if (actions.showNote !== false) button(toolbar, actions.noteLabel, "sticky-note", () => actions.note(), "", true);
	const linking = (actions.linkingNotes ?? []).filter((note, index, notes) =>
		!note.path || notes.findIndex((other) => other.path === note.path) === index);
	if (linking.length) {
		const linked = button(toolbar, linking.length === 1 ? "Linked note" : "Linked notes", "file-symlink", (el) => {
			if (linking.length === 1) { linking[0].open(); return; }
			const menu = new Menu();
			for (const note of linking) menu.addItem((item) => item.setTitle(note.label).setIcon("file-text").onClick(() => note.open()));
			const rect = el.getBoundingClientRect();
			show(menu, { x: rect.left, y: rect.bottom });
		}, "hpp-linked-note-action", true);
		linked.dataset.action = "linked-note";
		if (linking.length > 1) linked.setAttribute("aria-haspopup", "menu");
	}
	separator();
	button(toolbar, deleteLabel(actions), "trash-2", () => actions.remove(), "hpp-annotation-delete");
	if (actions.clearSelection) {
		button(toolbar, "Clear selection", "x", () => actions.clearSelection?.(), "hpp-ink-selection-deselect")
			.dataset.action = "ink-deselect";
	}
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
