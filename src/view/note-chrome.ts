import { setIcon, setTooltip, type IconName, type Menu } from "obsidian";
import { getHighlightColor, getHighlightTextColor, type HighlightColorName } from "commons/color";
import type { Direction } from "commons/geometry";

/**
 * Note chrome shared by HTML snapshot notes and PDF notes: margin pins, the card header and its controls,
 * note menus, anchor placement styling and keys, the linked-note flash, and the toolbar note drag.
 * Each format supplies only its storage and its anchors through callbacks.
 */

export const NOTE_SAVE_DEBOUNCE_MS = 750;
export const LINKED_FLASH_DURATION = 2000;
export const NOTE_PIN_SLOT = 30;
const NOTE_PIN_HEIGHT = 28;
const NOTE_DRAG_THRESHOLD = 3;
const NOTE_HEADER_DRAG_THRESHOLD = 5;
const AUTO_SCROLL_EDGE = 48;

export type NoteTheme = "light" | "dark";

export function noteThemeOf(element: HTMLElement): NoteTheme {
	return element.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
}

export function notePreview(text: string, id: string): string {
	return text.trim().replace(/\s+/g, " ").slice(0, 160) || `Note ${id}`;
}

export type NotePinAnchor = { kind: "highlight"; text: string } | { kind: "image" } | { kind: "paragraph" };

export function notePinLabel(anchor: NotePinAnchor): string {
	if (anchor.kind !== "highlight") return `Open note on ${anchor.kind}`;
	const text = anchor.text.replace(/\s+/g, " ").trim();
	const excerpt = text.length > 60 ? `${text.slice(0, 59)}…` : text;
	return excerpt ? `Open note on highlight "${excerpt}"` : "Open note on highlight";
}

/** Slot tops for pins sorted by anchor top; every later pin keeps a slot so bottom-edge notes cannot pile up. */
export function layoutNotePins(tops: readonly number[], frameHeight: number): { positions: number[]; height: number; scrollable: boolean } {
	const height = Math.max(frameHeight, tops.length * NOTE_PIN_SLOT);
	let nextTop = 0;
	const positions = tops.map((top, index) => {
		const max = Math.max(0, height - NOTE_PIN_HEIGHT - (tops.length - index - 1) * NOTE_PIN_SLOT);
		const position = Math.min(Math.max(Math.max(nextTop, top), 0), max);
		nextTop = position + NOTE_PIN_SLOT;
		return position;
	});
	return { positions, height, scrollable: height > frameHeight };
}

export interface NotePinCallbacks {
	open(): void;
	hoverChanged(hovered: boolean): void;
	focusChanged(focused: boolean): void;
	menu(event: MouseEvent): void;
	remove(): void;
	move(): void;
	escape(): void;
	/** True while anchor placement owns the keyboard. */
	placing(): boolean;
}

export function createNotePin(margin: HTMLElement, id: string, callbacks: NotePinCallbacks): HTMLButtonElement {
	const pin = margin.createEl("button", { cls: "hpp-note-pin", attr: { type: "button", "data-note-id": id } });
	pin.addEventListener("click", () => callbacks.open());
	pin.addEventListener("mouseenter", () => callbacks.hoverChanged(true));
	pin.addEventListener("mouseleave", () => callbacks.hoverChanged(false));
	pin.addEventListener("focus", () => callbacks.focusChanged(true));
	pin.addEventListener("blur", () => callbacks.focusChanged(false));
	pin.addEventListener("contextmenu", (event) => {
		event.preventDefault();
		event.stopPropagation();
		if (event.button === 2) callbacks.focusChanged(false);
		callbacks.menu(event);
	});
	pin.addEventListener("keydown", (event) => {
		if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey || callbacks.placing()) return;
		const action = event.key === "Delete" || event.key === "Backspace" ? callbacks.remove
			: event.key.toLowerCase() === "m" ? callbacks.move
				: event.key === "Escape" ? callbacks.escape : null;
		if (!action) return;
		event.preventDefault();
		event.stopPropagation();
		action();
	});
	return pin;
}

export function paintNotePin(
	pin: HTMLElement, color: HighlightColorName, theme: NoteTheme, preview: string, label: string,
): void {
	pin.setAttribute("aria-label", label);
	pin.style.setProperty("--hpp-note-pin-color", getHighlightColor(color, theme));
	pin.style.setProperty("--hpp-note-pin-text", getHighlightTextColor(color, theme));
	setTooltip(pin, preview, { placement: "left", delay: 0 });
}

export function placeNotePin(pin: HTMLElement, top: number): void {
	const value = `${top}px`;
	if (pin.style.getPropertyValue("--hpp-note-pin-top") !== value) pin.style.setProperty("--hpp-note-pin-top", value);
}

export function setNotePinIcon(pin: HTMLElement, direction: Direction | null, linked: boolean): void {
	const icons: Record<Direction, IconName> = {
		above: "arrow-up", below: "arrow-down", left: "arrow-left", right: "arrow-right",
	};
	const icon = direction ? icons[direction] : linked ? "highlighter" : "sticky-note";
	const attribute = linked ? "data-hpp-linked-highlight-direction" : "data-hpp-note-anchor-direction";
	const other = linked ? "data-hpp-note-anchor-direction" : "data-hpp-linked-highlight-direction";
	if (pin.getAttribute(attribute) === direction && !pin.hasAttribute(other) && pin.dataset.icon === icon) return;
	if (direction) pin.setAttribute(attribute, direction);
	else pin.removeAttribute(attribute);
	pin.removeAttribute(other);
	setIcon(pin, icon);
	pin.dataset.icon = icon;
}

export const NOTE_PIN_FOCUS_CSS =
	".hpp-note-pin-focus-target { outline: 3px solid var(--hpp-note-pin-focus-color) !important; outline-offset: 2px !important; }";

export function revealNotePinInMargin(margin: HTMLElement, pin: HTMLElement): void {
	const top = pin.offsetTop;
	const bottom = top + pin.offsetHeight;
	if (top < margin.scrollTop) margin.scrollTop = top;
	else if (bottom > margin.scrollTop + margin.clientHeight) margin.scrollTop = bottom - margin.clientHeight;
}

/** The outline pulse that points out a note or pin linked to a hovered highlight. */
export function animateNoteFlash(target: HTMLElement, accent: string, duration: number): Animation | null {
	const win = target.ownerDocument.defaultView;
	if (!win || target.hidden || typeof target.animate !== "function") return null;
	const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const end = reduced ? accent : "transparent";
	return target.animate(
		[
			{ outline: `4px solid ${accent}`, outlineOffset: "-4px", filter: "brightness(1.7)", offset: 0 },
			{ outline: `4px solid ${accent}`, outlineOffset: "-4px", filter: "brightness(1.7)", offset: 0.6 },
			{ outline: `4px solid ${end}`, outlineOffset: "-4px", filter: reduced ? "brightness(1.7)" : "none" },
		],
		{ duration, easing: "ease-out" },
	);
}

export interface NoteHeaderCallbacks {
	toggle(): void;
	collapse(): void;
	remove(): void;
	move(): void;
	nudge(dx: number, dy: number): void;
	placing(): boolean;
	/** Present on notes linked to a highlight. */
	showHighlight?: () => void;
}

/** Header semantics, grip, show-highlight button, keys and the collapse and delete controls. */
export function installNoteHeader(
	owner: HTMLElement, shadow: ShadowRoot, header: HTMLElement, preview: string, callbacks: NoteHeaderCallbacks,
): void {
	header.tabIndex = 0;
	header.setAttribute("role", "button");
	header.setAttribute("aria-label", "Move or collapse note");
	setTooltip(header, `Move or collapse note: ${preview}`);
	if (!header.querySelector(".hpp-note-drag-grip")) {
		const grip = owner.createSpan({ cls: "hpp-note-drag-grip", attr: { "aria-hidden": "true" } });
		setIcon(grip, "grip-vertical");
		header.append(grip);
	}
	if (callbacks.showHighlight && !header.querySelector(".hpp-show-linked-highlight")) {
		header.append(createNoteHighlightButton(owner, callbacks.showHighlight));
	}
	header.addEventListener("keydown", (event) => {
		if (event.composedPath()[0] !== header || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
		if (callbacks.placing()) return;
		if (event.key === "Enter" || event.key === " ") callbacks.toggle();
		else if (event.key === "Escape") callbacks.collapse();
		else if (event.key === "Delete" || event.key === "Backspace") callbacks.remove();
		else if (event.key.toLowerCase() === "m") callbacks.move();
		else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
			const distance = event.shiftKey ? 50 : 10;
			callbacks.nudge(
				event.key === "ArrowLeft" ? -distance : event.key === "ArrowRight" ? distance : 0,
				event.key === "ArrowUp" ? -distance : event.key === "ArrowDown" ? distance : 0,
			);
		} else return;
		event.preventDefault();
		event.stopPropagation();
	});
	shadow.querySelector(".note-anchor")?.remove();
	for (const [className, name, icon, action] of [
		["hpp-note-collapse", "Collapse note to margin", "arrow-right-to-line", callbacks.collapse],
		["note-remove", "Delete note", "trash-2", callbacks.remove],
	] as const) {
		shadow.querySelector(`.${className}`)?.remove();
		const control = owner.createEl("button", {
			cls: `${className} hpp-note-control`,
			attr: { type: "button", "aria-label": name, title: name },
		});
		setIcon(control, icon);
		header.append(control);
		control.addEventListener("mousedown", (event) => event.stopPropagation());
		control.addEventListener("click", (event) => {
			event.stopPropagation();
			action();
		});
	}
}

export function createNoteHighlightButton(parent: HTMLElement, activate: () => void): HTMLButtonElement {
	const button = parent.createEl("button", {
		cls: "hpp-show-linked-highlight",
		attr: { type: "button", "aria-label": "Show linked highlight", title: "Show linked highlight" },
	});
	setIcon(button, "highlighter");
	button.createSpan({ text: "Highlight" });
	button.addEventListener("mousedown", (event) => event.stopPropagation());
	button.addEventListener("click", (event) => { event.stopPropagation(); activate(); });
	return button;
}

/** The category chip on element-attached notes; linked notes take the highlight's category instead. */
export function updateNoteCategoryChip(
	header: HTMLElement, linked: boolean, label: string, open: (chip: HTMLElement) => void,
): void {
	let chip = header.querySelector<HTMLElement>(".hpp-note-category-chip");
	if (linked) {
		chip?.remove();
		return;
	}
	if (!chip) {
		const doc = header.ownerDocument;
		const categoryChip = doc.createElement("span");
		chip = categoryChip;
		categoryChip.className = "hpp-note-category-chip";
		categoryChip.setAttribute("role", "button");
		categoryChip.tabIndex = 0;
		categoryChip.setAttribute("aria-haspopup", "menu");
		categoryChip.setAttribute("aria-keyshortcuts", "Enter Space");
		const attachment = doc.createElement("span");
		attachment.className = "hpp-note-category-icon";
		attachment.setAttribute("aria-hidden", "true");
		setIcon(attachment, "pin");
		const text = doc.createElement("span");
		text.className = "hpp-note-category-label";
		const chevron = doc.createElement("span");
		chevron.className = "hpp-note-category-chevron";
		chevron.setAttribute("aria-hidden", "true");
		setIcon(chevron, "chevron-down");
		categoryChip.append(attachment, text, chevron);
		header.append(categoryChip);
		categoryChip.addEventListener("mousedown", (event) => event.stopPropagation());
		categoryChip.addEventListener("pointerdown", (event) => event.stopPropagation());
		categoryChip.addEventListener("click", (event) => {
			event.stopPropagation();
			open(categoryChip);
		});
		categoryChip.addEventListener("keydown", (event) => {
			if (event.composedPath()[0] !== categoryChip || event.isComposing || event.ctrlKey ||
				event.metaKey || event.altKey || (event.key !== "Enter" && event.key !== " ")) return;
			event.preventDefault();
			event.stopPropagation();
			open(categoryChip);
		});
	}
	chip.querySelector(".hpp-note-category-label")!.textContent = label;
	chip.setAttribute("aria-label", `Change note category; currently ${label}`);
	chip.title = `Element-attached note; change category (currently ${label})`;
}

export interface NoteHeaderGesture {
	toggle(): void;
	/** Starts moving the card once the pointer has moved past the click threshold. */
	beginMouseDrag(startX: number, startY: number, event: MouseEvent): void;
	beginTouchDrag?: (startEvent: TouchEvent, event: TouchEvent) => void;
	/** Re-dispatched start events must pass through untouched. */
	passThrough(event: Event): boolean;
}

/** A click on the header toggles collapse; a drag of five pixels or more moves the card. Returns a cleanup. */
export function installNoteHeaderGesture(header: HTMLElement, gesture: NoteHeaderGesture): () => void {
	const doc = header.ownerDocument;
	let cancelGesture: (() => void) | null = null;
	const clearGesture = (): void => {
		cancelGesture?.();
		cancelGesture = null;
	};
	header.addEventListener("mousedown", (startEvent) => {
		if (gesture.passThrough(startEvent)) return;
		if (startEvent.button !== 0 || startEvent.target !== header) return;
		startEvent.preventDefault();
		startEvent.stopImmediatePropagation();
		clearGesture();
		const startX = startEvent.clientX;
		const startY = startEvent.clientY;
		let dragging = false;
		const move = (event: MouseEvent): void => {
			if (dragging || Math.hypot(event.clientX - startX, event.clientY - startY) < NOTE_HEADER_DRAG_THRESHOLD) return;
			dragging = true;
			gesture.beginMouseDrag(startX, startY, event);
		};
		const finish = (): void => {
			cleanup();
			if (!dragging) gesture.toggle();
		};
		const cleanup = (): void => {
			doc.removeEventListener("mousemove", move);
			doc.removeEventListener("mouseup", finish);
			if (cancelGesture === cleanup) cancelGesture = null;
		};
		cancelGesture = cleanup;
		doc.addEventListener("mousemove", move);
		doc.addEventListener("mouseup", finish, { once: true });
	}, true);
	if (gesture.beginTouchDrag) {
		const beginTouchDrag = gesture.beginTouchDrag;
		header.addEventListener("touchstart", (startEvent) => {
			if (gesture.passThrough(startEvent)) return;
			const startTouch = startEvent.touches[0];
			if (!startTouch || startEvent.target !== header) return;
			startEvent.preventDefault();
			startEvent.stopImmediatePropagation();
			clearGesture();
			let dragging = false;
			const move = (event: TouchEvent): void => {
				const touch = event.touches[0];
				if (!touch || dragging ||
					Math.hypot(touch.clientX - startTouch.clientX, touch.clientY - startTouch.clientY) < NOTE_HEADER_DRAG_THRESHOLD) return;
				dragging = true;
				beginTouchDrag(startEvent, event);
			};
			const finish = (): void => {
				cleanup();
				if (!dragging) gesture.toggle();
			};
			const cleanup = (): void => {
				doc.removeEventListener("touchmove", move);
				doc.removeEventListener("touchend", finish);
				if (cancelGesture === cleanup) cancelGesture = null;
			};
			cancelGesture = cleanup;
			doc.addEventListener("touchmove", move, { passive: false });
			doc.addEventListener("touchend", finish, { once: true });
		}, true);
	}
	return clearGesture;
}

/** Scroll step while a dragged note is within 48 pixels of the top or bottom edge, or 0. */
export function noteDragScrollStep(pointerY: number, top: number, bottom: number): number {
	const fromTop = pointerY - top;
	const fromBottom = bottom - pointerY;
	if (fromTop < AUTO_SCROLL_EDGE) return -Math.ceil(22 * Math.min(1, (AUTO_SCROLL_EDGE - fromTop) / AUTO_SCROLL_EDGE));
	if (fromBottom < AUTO_SCROLL_EDGE) return Math.ceil(22 * Math.min(1, (AUTO_SCROLL_EDGE - fromBottom) / AUTO_SCROLL_EDGE));
	return 0;
}

export interface NoteMenuActions {
	open(): void;
	copyLink(): void;
	/** Linked notes go to their highlight; other notes offer categories instead. */
	goToHighlight?: () => void;
	addCategories?: (menu: Menu) => void;
	move(): void;
	remove(): void;
}

export function addNoteMenuItems(menu: Menu, actions: NoteMenuActions): void {
	menu.addItem((item) => item.setTitle("Open note").setIcon("sticky-note").onClick(() => actions.open()));
	menu.addItem((item) => item.setTitle("Copy note link").setIcon("link").onClick(() => actions.copyLink()));
	menu.addSeparator();
	if (actions.goToHighlight) {
		const goToHighlight = actions.goToHighlight;
		menu.addItem((item) => item.setTitle("Go to highlight").setIcon("highlighter").onClick(() => goToHighlight()));
	} else actions.addCategories?.(menu);
	menu.addSeparator();
	menu.addItem((item) => item.setTitle("Move note").setIcon("move").onClick(() => actions.move()));
	menu.addItem((item) => item.setTitle("Delete note").setIcon("trash-2").setWarning(true).onClick(() => actions.remove()));
}

export interface NoteClipboard {
	copy(text: string): Promise<boolean>;
	/** Resolves null after reporting why the clipboard could not be read. */
	paste(): Promise<string | null>;
}

export function addNoteTextMenuItems(menu: Menu, textarea: HTMLTextAreaElement, clipboard: NoteClipboard): void {
	const start = textarea.selectionStart;
	const end = textarea.selectionEnd;
	const selectedText = textarea.value.slice(start, end);
	const replace = (text: string): void => {
		textarea.setRangeText(text, start, end, "end");
		const win = textarea.ownerDocument.defaultView;
		if (win) textarea.dispatchEvent(new win.InputEvent("input", { bubbles: true }));
		textarea.focus();
	};
	menu.addItem((item) => item.setTitle("Cut").setIcon("scissors").setDisabled(start === end).onClick(async () => {
		if (await clipboard.copy(selectedText)) replace("");
	}));
	menu.addItem((item) => item.setTitle("Copy").setIcon("clipboard-copy").setDisabled(start === end)
		.onClick(() => void clipboard.copy(selectedText)));
	menu.addItem((item) => item.setTitle("Paste").setIcon("clipboard-paste").onClick(async () => {
		const text = await clipboard.paste();
		if (text !== null) replace(text);
	}));
	menu.addSeparator();
	menu.addItem((item) => item.setTitle("Select all").setIcon("select-all").onClick(() => {
		textarea.select();
		textarea.focus();
	}));
}

/** Tints the toolbar note icon with the next note's color and names its category in the tooltip. */
export function paintToolbarNoteButton(button: HTMLElement, color: string, categoryLabel: string, shortcut?: string): void {
	button.style.setProperty("--hpp-note-tint", color);
	button.title = `Add note${shortcut ? ` (${shortcut})` : ""}; category ${categoryLabel}`;
}

export const NOTE_PLACEMENT_PROMPT =
	"Choose a marked paragraph, text block or image. Use the arrow keys to select one; press Enter to place a note or Escape to cancel.";

export function noteAnchorStatus(index: number, count: number): string {
	return `Anchor ${index + 1} of ${count}. Press Enter to place a note or Escape to cancel.`;
}

export function notePlacementLabel(moving: boolean): string {
	return moving ? "Move note here" : "Attach note here";
}

/**
 * Placement styling: dashed candidates, a solid active target and a target label, all in the note's color.
 * `root` scopes the cursor rules to the placement surface.
 */
export function notePlacementCss(color: HighlightColorName, theme: NoteTheme, root = "html"): string {
	// Match SingleFile's own drag target: a 30% wash of the note's color, with a darker edge of the same hue.
	const fill = getHighlightColor(color, theme);
	const edge = `color-mix(in srgb, ${fill} 65%, ${theme === "dark" ? "#fff" : "#000"})`;
	return [
		`${root}.hpp-note-placement-active, ${root}.hpp-note-placement-active * { cursor: not-allowed !important; }`,
		`.hpp-note-anchor-candidate { outline: 1px dashed color-mix(in srgb, ${edge} 55%, transparent) !important; outline-offset: 2px !important; background-color: color-mix(in srgb, ${fill} 8%, transparent) !important; }`,
		`${root}.hpp-note-placement-active .hpp-note-anchor-candidate { cursor: pointer !important; }`,
		`${root}.hpp-note-placement-active .hpp-note-anchor-active { cursor: copy !important; outline: 2px solid ${edge} !important; outline-offset: 2px !important; background-color: color-mix(in srgb, ${fill} 30%, transparent) !important; }`,
		`[data-hpp-note-target-label] { display: none !important; position: fixed !important; z-index: 2147483647 !important; pointer-events: none !important; padding: 3px 7px !important; border-radius: 4px !important; background: ${fill} !important; color: ${getHighlightTextColor(color, theme)} !important; border: 1px solid ${edge} !important; font: 12px sans-serif !important; white-space: nowrap !important; left: 0 !important; top: 0 !important; }`,
		"[data-hpp-note-target-label].hpp-note-target-label-visible { display: block !important; }",
	].join("\n");
}

/** Positions the target label above the active target, kept within the viewport. */
export function notePlacementLabelCss(baseStyle: string, rect: DOMRect, viewportWidth: number, origin = { left: 0, top: 0 }): string {
	const left = Math.max(0, Math.min(Math.round(rect.left - origin.left), viewportWidth - 150)) + origin.left;
	const top = Math.max(0, Math.round(rect.top - origin.top - 28)) + origin.top;
	return `${baseStyle}\n[data-hpp-note-target-label].hpp-note-target-label-visible { left: ${left}px !important; top: ${top}px !important; }`;
}

export type NotePlacementKey =
	| { kind: "swallow" } | { kind: "cancel" } | { kind: "place" }
	| { kind: "spatial"; direction: Direction } | { kind: "related"; step: 1 | -1 };

/** Keys during anchor placement: arrows move spatially, Alt+Up/Down by document order. */
export function notePlacementKey(event: KeyboardEvent): NotePlacementKey | null {
	if (event.key.toLowerCase() === "n") return { kind: "swallow" };
	if (event.key === "Escape") return { kind: "cancel" };
	if (event.key === "Enter") return { kind: "place" };
	const arrow = ({ ArrowDown: "below", ArrowUp: "above", ArrowLeft: "left", ArrowRight: "right" } as const)[
		event.key as "ArrowDown" | "ArrowUp" | "ArrowLeft" | "ArrowRight"];
	if (!arrow) return null;
	if (event.altKey && (arrow === "below" || arrow === "above")) return { kind: "related", step: arrow === "below" ? 1 : -1 };
	return { kind: "spatial", direction: arrow };
}

export interface ToolbarNoteDragOptions<T> {
	/** Where the drag preview icon is created. */
	owner: HTMLElement;
	/** Starts placement; returns false when no anchors are available. */
	start(): boolean;
	active(): boolean;
	placing(): boolean;
	targetAt(event: PointerEvent): T | null;
	update(target: T | null): void;
	place(target: T): void;
	cancel(): void;
}

/** Drag the toolbar note icon onto an anchor; a plain click keeps its normal action. Returns a cancel. */
export function installToolbarNoteDrag<T>(button: HTMLElement, options: ToolbarNoteDragOptions<T>): () => void {
	let drag: { pointerId: number; x: number; y: number; started: boolean } | null = null;
	let preview: HTMLDivElement | null = null;
	let suppressClick = false;
	const finish = (cancel: boolean): void => {
		const current = drag;
		drag = null;
		preview?.remove();
		preview = null;
		if (current && button.hasPointerCapture(current.pointerId)) button.releasePointerCapture(current.pointerId);
		if (cancel && current?.started && options.active() && !options.placing()) options.cancel();
	};
	button.addEventListener("pointerdown", (event) => {
		if (event.button !== 0 || !event.isPrimary) return;
		suppressClick = false;
		drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false };
		button.setPointerCapture(event.pointerId);
	});
	button.addEventListener("pointermove", (event) => {
		if (!drag || drag.pointerId !== event.pointerId) return;
		if (!drag.started) {
			if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < NOTE_DRAG_THRESHOLD) return;
			drag.started = true;
			suppressClick = true;
			if (!options.start()) return;
			preview = options.owner.createDiv({ cls: "hpp-note-drag-preview", attr: { "aria-hidden": "true", "data-hpp-ui": "" } });
			setIcon(preview, "sticky-note");
		}
		if (!options.active()) return;
		event.preventDefault();
		options.update(options.targetAt(event));
		preview?.style.setProperty("left", `${event.clientX + 12}px`);
		preview?.style.setProperty("top", `${event.clientY + 12}px`);
	});
	button.addEventListener("pointerup", (event) => {
		if (!drag || drag.pointerId !== event.pointerId) return;
		const target = drag.started && options.active() ? options.targetAt(event) : null;
		if (target) {
			finish(false);
			options.place(target);
		} else finish(true);
	});
	button.addEventListener("pointercancel", () => finish(true));
	button.addEventListener("lostpointercapture", () => finish(true));
	button.addEventListener("click", (event) => {
		if (!suppressClick) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		suppressClick = false;
	}, true);
	return () => finish(true);
}
