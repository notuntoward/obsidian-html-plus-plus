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
	for (const host of Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))) {
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		if (!panel || panel.classList.contains("note-moving")) continue;
		const anchor = nativeNoteAnchor(host);
		if (anchor === doc.documentElement || host.dataset.noteOffsetX === undefined || host.dataset.noteOffsetY === undefined) continue;
		const x = Number(host.dataset.noteOffsetX);
		const y = Number(host.dataset.noteOffsetY);
		if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("The saved note offset is invalid.");
		const rect = anchor.getBoundingClientRect();
		positionNativeNote(panel, rect.left + x * scale, rect.top + y * scale);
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

const NOTE_INITIAL_OFFSET = 20;
const NOTE_CASCADE_LIMIT = 50;

/** Places a new note like stock SingleFile: inside the visible viewport, cascading past existing notes. */
export function newNativeNotePosition(doc: Document): { x: number; y: number } {
	const win = doc.defaultView;
	const scrollX = win?.scrollX ?? 0;
	const scrollY = win?.scrollY ?? 0;
	const occupied = Array.from(doc.querySelectorAll<HTMLElement>("single-file-note"))
		.map((host) => host.shadowRoot?.querySelector<HTMLElement>(".note")?.getBoundingClientRect())
		.filter((rect): rect is DOMRect => !!rect && (rect.width > 0 || rect.height > 0));
	let x = NOTE_INITIAL_OFFSET;
	let y = NOTE_INITIAL_OFFSET;
	for (let step = 0; step < NOTE_CASCADE_LIMIT; step++) {
		const probeX = x + 4;
		const probeY = y + 4;
		if (!occupied.some((rect) => probeX >= rect.left && probeX <= rect.right &&
			probeY >= rect.top && probeY <= rect.bottom)) break;
		x += NOTE_INITIAL_OFFSET;
		y += NOTE_INITIAL_OFFSET;
	}
	const scale = snapshotNoteScale(doc);
	return { x: Math.round((x + scrollX) / scale), y: Math.round((y + scrollY) / scale) };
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
