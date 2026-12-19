import { setIcon } from "obsidian";
import { getHighlightColor, HIGHLIGHT_PALETTE } from "commons/color";

export function nativeNoteCite(id: string): string {
	return `https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="${id}"])`;
}

export function splitNativeNoteRefs(value: string): string[] {
	return value.split(/[ \t\n\f\r]+/).filter(Boolean);
}

export function snapshotNoteScale(doc: Document): number {
	return Number(doc.documentElement.dataset.hppZoom ?? 100) / 100;
}

export function nativeNoteAnchor(host: HTMLElement): HTMLElement {
	return host.ownerDocument.querySelector<HTMLElement>(`[data-single-file-note-refs~="${host.dataset.noteId}"]`) ??
		host.ownerDocument.documentElement;
}

export function nativeNoteInitialPosition(anchor: HTMLElement): { x: number; y: number } {
	const doc = anchor.ownerDocument;
	const win = doc.defaultView;
	if (!win) throw new Error("The note anchor is not in a displayed snapshot.");
	const rect = anchor.getBoundingClientRect();
	const scale = snapshotNoteScale(doc);
	return {
		x: Math.max(0, Math.round((rect.left + win.scrollX) / scale + 16)),
		y: Math.max(0, Math.round((rect.top + win.scrollY) / scale)),
	};
}

/** Reset attachment geometry like a new note, without changing its text or color. */
export function initializeNativeNoteAttachment(
	host: HTMLElement,
	anchor?: HTMLElement,
	position = anchor ? nativeNoteInitialPosition(anchor) : { x: 8, y: 64 },
	highlightId?: string,
): void {
	const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
	const win = host.ownerDocument.defaultView;
	if (!panel || !win) throw new Error("The note attachment could not be initialized.");
	panel.classList.remove("note-collapsed", "note-moving", "note-hidden");
	panel.classList.add("note-anchored");
	panel.setAttribute("style", `position: absolute; left: ${position.x}px; top: ${position.y}px;`);
	const rect = anchor?.getBoundingClientRect();
	const scale = anchor ? snapshotNoteScale(anchor.ownerDocument) : 1;
	host.dataset.noteOffsetX = String(rect ? position.x - (rect.left + win.scrollX) / scale : position.x);
	host.dataset.noteOffsetY = String(rect ? position.y - (rect.top + win.scrollY) / scale : position.y);
	if (highlightId === undefined) delete host.dataset.hppHighlightId;
	else host.dataset.hppHighlightId = highlightId;
}

/** Translate a viewport displacement back into the note's CSS positioning units. */
export function positionNativeNote(panel: HTMLElement, x: number, y: number): void {
	const rect = panel.getBoundingClientRect();
	if (!rect.width || !rect.height) return;
	const scale = snapshotNoteScale(panel.ownerDocument);
	panel.style.left = `${parseFloat(panel.style.left) + (x - rect.left) / scale}px`;
	panel.style.top = `${parseFloat(panel.style.top) + (y - rect.top) / scale}px`;
}

export function saveNativeNoteOffset(host: HTMLElement): void {
	const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
	if (!panel) return;
	const noteRect = panel.getBoundingClientRect();
	if (!noteRect.width || !noteRect.height) return;
	const anchor = nativeNoteAnchor(host);
	if (anchor === host.ownerDocument.documentElement) {
		delete host.dataset.noteOffsetX;
		delete host.dataset.noteOffsetY;
		return;
	}
	const anchorRect = anchor.getBoundingClientRect();
	const scale = snapshotNoteScale(host.ownerDocument);
	host.dataset.noteOffsetX = String((noteRect.left - anchorRect.left) / scale);
	host.dataset.noteOffsetY = String((noteRect.top - anchorRect.top) / scale);
}

export function reflowNativeNoteOffsets(doc: Document): void {
	const scale = snapshotNoteScale(doc);
	const updates: Array<{ panel: HTMLElement; left: number; top: number }> = [];
	for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		if (!panel || panel.classList.contains("note-moving")) continue;
		const anchor = nativeNoteAnchor(host);
		if (anchor === doc.documentElement || host.dataset.noteOffsetX === undefined || host.dataset.noteOffsetY === undefined) continue;
		const x = Number(host.dataset.noteOffsetX);
		const y = Number(host.dataset.noteOffsetY);
		if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("The saved note offset is invalid.");
		const anchorRect = anchor.getBoundingClientRect();
		const panelRect = panel.getBoundingClientRect();
		if (!panelRect.width || !panelRect.height) continue;
		updates.push({
			panel,
			left: parseFloat(panel.style.left) + (anchorRect.left + x * scale - panelRect.left) / scale,
			top: parseFloat(panel.style.top) + (anchorRect.top + y * scale - panelRect.top) / scale,
		});
	}
	for (const { panel, left, top } of updates) {
		panel.style.left = `${left}px`;
		panel.style.top = `${top}px`;
	}
}

/** SingleFile hit-tests in viewport pixels, but its fixed note and mask styles need document units. */
export function scaleMovingNativeNote(host: HTMLElement): void {
	const doc = host.ownerDocument;
	const scale = snapshotNoteScale(doc);
	const panel = host.shadowRoot!.querySelector<HTMLElement>(".note")!;
	for (const property of ["left", "top"] as const) {
		panel.style[property] = `${parseFloat(panel.style[property]) / scale}px`;
	}
	for (const mask of Array.from(doc.querySelectorAll(".single-file-mask"))) {
		const moving = mask.shadowRoot?.querySelector<HTMLElement>(".note-mask-moving");
		if (!moving) continue;
		for (const property of ["left", "top", "width", "height"] as const) {
			moving.style[property] = `${parseFloat(moving.style[property]) / scale}px`;
		}
	}
}

export function findUnanchoredNativeNotes(doc: Document): string[] {
	const refs = new Set<string>();
	doc.querySelectorAll("[data-single-file-note-refs]").forEach((element) => {
		for (const ref of splitNativeNoteRefs(element.getAttribute("data-single-file-note-refs") ?? "")) {
			refs.add(ref);
		}
	});
	const missing = new Set<string>();
	doc.querySelectorAll<HTMLElement>("single-file-note").forEach((host) => {
		const id = host.dataset.noteId;
		if (!id || !/^\d+$/.test(id) || refs.has(id)) return;
		const quotes = host.shadowRoot?.querySelectorAll("blockquote");
		if (quotes?.length === 1 && quotes[0].getAttribute("cite") === nativeNoteCite(id)) missing.add(id);
	});
	return [...missing];
}

export function noteCardCss(host: HTMLElement): string | null {
	const win = host.ownerDocument.defaultView;
	if (!win) return null;
	const theme = host.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
	const computed = win.getComputedStyle(host);
	const properties = [
		"--background-secondary", "--background-modifier-border", "--text-normal",
		"--interactive-normal", "--radius-m", "--shadow-s", "--font-interface", "--font-text-size",
	];
	const variables = properties
		.map((property) => [property, computed.getPropertyValue(property).trim()] as const)
		.filter(([, value]) => value && !/[;{}]/.test(value))
		.map(([property, value]) => `${property}: ${value};`)
		.join(" ");
	return [
		`:host { ${variables} }`,
		".note { z-index: 2147483646; width: 14em; height: auto; padding: 0.5em; background: var(--background-secondary, #eee) !important; color: var(--text-normal, #222) !important; border: 1px solid var(--background-modifier-border, #888); border-left-width: 4px; border-radius: var(--radius-m, 6px); box-shadow: var(--shadow-s, 0 1px 3px #0003) !important; box-sizing: border-box; font-family: var(--font-interface, sans-serif); font-size: var(--font-text-size, 16px); max-width: calc(100vw - 16px); }",
		...HIGHLIGHT_PALETTE.map((color) =>
			`.note.note-${color.name} { border-left-color: ${getHighlightColor(color.name, theme)}; }`),
		".note header { display: flex !important; align-items: center; gap: 4px; position: relative; box-sizing: border-box; width: 100%; min-height: 30px; padding: 0 0 5px; background: var(--background-secondary, #eee) !important; color: inherit !important; font: inherit; border-bottom: 1px solid var(--background-modifier-border, #888); cursor: grab; }",
		".note .hpp-note-drag-grip { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 32px; height: 24px; opacity: .65; pointer-events: none; }",
		".note .hpp-note-control { position: static; display: inline-flex !important; align-items: center; justify-content: center; flex: 0 0 24px; box-sizing: border-box; width: 24px; height: 24px; padding: 4px; border: 0; border-radius: 4px; background: transparent; box-shadow: none; color: inherit; opacity: .65; cursor: pointer; }",
		".note .hpp-note-control:hover, .note .hpp-note-control:focus-visible { opacity: 1; background: var(--background-modifier-hover, #8882); }",
		".note header svg { display: block; width: 14px; height: 14px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.75; }",
		".note .hpp-note-collapse { order: 1; } .note .note-remove { order: 2; }",
		".note .hpp-note-collapse svg { width: 16px; height: 16px; stroke-width: 2; }",
		".note .hpp-note-category-chip, .note .hpp-show-linked-highlight { position: static; order: -1; display: inline-flex; align-items: center; gap: 4px; flex: 1 1 0; min-width: 0; margin: 0 auto 0 0; padding: 3px 4px; box-sizing: border-box; border: 0; border-radius: 4px; background: transparent; box-shadow: none; color: inherit; font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }",
		".note .hpp-note-category-chip:hover, .note .hpp-show-linked-highlight:hover { background: var(--background-modifier-hover, #8882); }",
		".note .hpp-note-category-chip:focus-visible { outline: 2px solid var(--interactive-accent, currentColor); outline-offset: 1px; }",
		".note .hpp-note-category-icon { display: inline-flex; flex: 0 0 14px; }",
		".note .hpp-note-category-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
		".note .hpp-note-category-chevron { display: inline-flex; flex: 0 0 auto; width: .9em; height: .9em; }",
		".note .hpp-note-control:focus-visible, .note .hpp-show-linked-highlight:focus-visible, .note header:focus-visible { outline: 2px solid var(--interactive-accent, currentColor); outline-offset: 1px; }",
		".note .note-resize { display: block !important; right: 2px; bottom: 2px; color: var(--text-normal, #222); background: linear-gradient(135deg, transparent 62%, currentColor 62% 69%, transparent 69% 78%, currentColor 78% 85%, transparent 85%); opacity: .5; }",
		".note blockquote { background: transparent !important; color: inherit !important; font: inherit; margin: 0; }",
		".note textarea { background: transparent !important; color: inherit !important; border: 0; box-sizing: border-box; font: inherit; width: 100%; min-height: 5em; max-width: 100%; }",
		".note.note-collapsed { height: auto !important; min-height: 0 !important; max-height: none !important; }",
		".note.note-collapsed blockquote { height: 0 !important; min-height: 0 !important; visibility: hidden !important; overflow: hidden !important; }",
		".note.note-collapsed textarea { visibility: hidden !important; }",
		".note.note-collapsed .note-resize { display: none !important; }",
		":host([data-hpp-annotations-hidden]) .note, :host([data-hpp-note-in-margin]) .note { display: none !important; }",
	].join("\n");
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
