import { directionalNeighbor, type Direction, type Rect } from "commons/geometry";

const NOTE_ANCHOR_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, figcaption, dt, dd, div";
const SEMANTIC_ANCHOR_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, figcaption, dt, dd";
const NOTE_UI_SELECTOR = "single-file-note, [data-hpp-ui], [data-hpp-note-placement]";
const NOTE_TARGET_SNAP_DISTANCE = 24;

export function getNoteAnchorCandidates(doc: Document): HTMLElement[] {
	return Array.from(doc.querySelectorAll<HTMLElement>(NOTE_ANCHOR_SELECTOR)).filter((element) => {
		if (!element.isConnected || element.closest(NOTE_UI_SELECTOR) || !element.textContent?.trim()) return false;
		if (element.tagName === "DIV" &&
			(element.querySelector(SEMANTIC_ANCHOR_SELECTOR) ||
				!Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.textContent?.trim()))) {
			return false;
		}
		const rect = element.getBoundingClientRect();
		const win = doc.defaultView;
		if (!win || rect.width <= 0 || rect.height <= 0) return false;
		const style = win.getComputedStyle(element);
		return style.display !== "none" && style.visibility !== "hidden";
	});
}

export function firstVisibleNoteAnchor(doc: Document, candidates: HTMLElement[]): HTMLElement | null {
	const win = doc.defaultView;
	return candidates.find((candidate) => {
		const rect = candidate.getBoundingClientRect();
		return !!win && rect.bottom > 0 && rect.top < win.innerHeight &&
			rect.right > 0 && rect.left < win.innerWidth;
	}) ?? null;
}

export function noteAnchorForPoint(
	doc: Document,
	candidates: HTMLElement[],
	target: EventTarget | null,
	x: number,
	y: number,
): HTMLElement | null {
	const ElementConstructor = doc.defaultView?.Element;
	if (ElementConstructor && target instanceof ElementConstructor) {
		const direct = target.closest<HTMLElement>(NOTE_ANCHOR_SELECTOR);
		if (direct && candidates.includes(direct)) return direct;
	}
	let nearest: HTMLElement | null = null;
	let nearestDistance = NOTE_TARGET_SNAP_DISTANCE + 1;
	for (const candidate of candidates) {
		const rect = candidate.getBoundingClientRect();
		if (rect.bottom < 0 || rect.top > (doc.defaultView?.innerHeight ?? 0) ||
			rect.right < 0 || rect.left > (doc.defaultView?.innerWidth ?? 0)) continue;
		const dx = Math.max(rect.left - x, 0, x - rect.right);
		const dy = Math.max(rect.top - y, 0, y - rect.bottom);
		const distance = Math.hypot(dx, dy);
		if (distance < nearestDistance) {
			nearest = candidate;
			nearestDistance = distance;
		}
	}
	return nearestDistance <= NOTE_TARGET_SNAP_DISTANCE ? nearest : null;
}

export function noteAnchorForRange(range: Range, candidates: HTMLElement[]): HTMLElement | null {
	const start = range.startContainer.nodeType === 1
		? range.startContainer as Element
		: range.startContainer.parentElement;
	const end = range.endContainer.nodeType === 1
		? range.endContainer as Element
		: range.endContainer.parentElement;
	const startAnchor = start?.closest<HTMLElement>(NOTE_ANCHOR_SELECTOR) ?? null;
	const endAnchor = end?.closest<HTMLElement>(NOTE_ANCHOR_SELECTOR) ?? null;
	const valid = (anchor: HTMLElement | null): anchor is HTMLElement => !!anchor && candidates.includes(anchor) &&
		(anchor.tagName !== "DIV" || !anchor.querySelector(SEMANTIC_ANCHOR_SELECTOR));
	return valid(startAnchor) && startAnchor === endAnchor ? startAnchor : null;
}

export function nextNoteAnchor(
	candidates: HTMLElement[],
	current: HTMLElement | null,
	direction: -1 | 1,
): HTMLElement | null {
	if (!candidates.length) return null;
	const index = current ? candidates.indexOf(current) : -1;
	const next = index < 0 ? (direction > 0 ? 0 : candidates.length - 1) : index + direction;
	return candidates[Math.max(0, Math.min(candidates.length - 1, next))];
}

export function spatialNoteAnchor(
	candidates: HTMLElement[],
	current: HTMLElement | null,
	direction: Direction,
): HTMLElement | null {
	if (!current || !candidates.includes(current)) {
		return nextNoteAnchor(candidates, null, direction === "above" || direction === "left" ? -1 : 1);
	}
	const rect = (element: HTMLElement): Rect => {
		const box = element.getBoundingClientRect();
		return { x: box.left, y: box.top, w: box.width, h: box.height };
	};
	return directionalNeighbor(candidates, rect, current, direction) ?? current;
}

export function relatedNoteAnchor(
	candidates: HTMLElement[],
	current: HTMLElement | null,
	direction: -1 | 1,
): HTMLElement | null {
	if (!current) return nextNoteAnchor(candidates, null, direction);
	if (direction < 0) {
		let parent = current.parentElement?.closest<HTMLElement>(NOTE_ANCHOR_SELECTOR) ?? null;
		while (parent && !candidates.includes(parent)) {
			parent = parent.parentElement?.closest<HTMLElement>(NOTE_ANCHOR_SELECTOR) ?? null;
		}
		return parent ?? current;
	}
	return candidates.find((candidate) => candidate !== current && current.contains(candidate)) ?? current;
}
