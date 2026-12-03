export function nativeNoteCite(id: string): string {
	return `https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="${id}"])`;
}

export function splitNativeNoteRefs(value: string): string[] {
	return value.split(/[ \t\n\f\r]+/).filter(Boolean);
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
	return { x: Math.round(x + scrollX), y: Math.round(y + scrollY) };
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
