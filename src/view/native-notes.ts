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
