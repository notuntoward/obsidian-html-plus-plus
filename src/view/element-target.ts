import { directionalNeighbor, type Direction, type Rect } from "commons/geometry";

const NOTE_ANCHOR_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, figcaption, dt, dd, div";
const SEMANTIC_ANCHOR_SELECTOR = "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th, figcaption, dt, dd";
const NOTE_UI_SELECTOR = "single-file-note, [data-hpp-ui], [data-hpp-note-placement]";
const NOTE_TARGET_SNAP_DISTANCE = 24;
const CLEANUP_EXCLUDED_TAGS = new Set([
	"html", "head", "body", "script", "style", "template", "title", "meta", "link", "base",
]);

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

export function getCleanupCandidates(doc: Document): HTMLElement[] {
	const win = doc.defaultView;
	if (!doc.body || !win) return [];
	return Array.from(doc.body.querySelectorAll<HTMLElement>("*")).filter((element) => {
		if (!element.isConnected || CLEANUP_EXCLUDED_TAGS.has(element.localName) ||
			element.closest("[data-hpp-ui]")) return false;
		const rect = element.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return false;
		const style = win.getComputedStyle(element);
		return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
	});
}

export function firstCleanupCandidate(candidates: HTMLElement[]): HTMLElement | null {
	return candidates[0] ?? null;
}

export function cleanupElementForPoint(
	doc: Document,
	candidates: HTMLElement[],
	target: EventTarget | null,
	x: number,
	y: number,
	mode: "remove" | "keep" = "remove",
): HTMLElement | null {
	const ElementConstructor = doc.defaultView?.Element;
	if (ElementConstructor && target instanceof ElementConstructor) {
		let current: Element | null = target;
		while (current) {
			if (candidates.includes(current as HTMLElement)) {
				const element = current as HTMLElement;
				const region = element.closest<HTMLElement>(mode === "keep"
					? 'aside, nav, header, footer, article, main, [role="complementary"], [role="navigation"]'
					: 'aside, nav, header, footer, [role="complementary"], [role="navigation"]');
				if (region && candidates.includes(region)) return region;
				const frame = doc.defaultView?.frameElement;
				const scale = frame && doc.defaultView
					? frame.getBoundingClientRect().width / doc.defaultView.innerWidth : 1;
				let selected = element;
				let parent = selected.parentElement;
				while (parent && candidates.includes(parent) && !parent.matches("main, article, section")) {
					const rect = selected.getBoundingClientRect();
					const bounds = parent.getBoundingClientRect();
					const small = Math.min(rect.width, rect.height) * scale < 24;
					const sameBounds = Math.max(
						Math.abs(rect.left - bounds.left), Math.abs(rect.right - bounds.right),
						Math.abs(rect.top - bounds.top), Math.abs(rect.bottom - bounds.bottom),
					) * scale <= 2;
					if (!small && !sameBounds) break;
					selected = parent;
					parent = selected.parentElement;
				}
				return selected;
			}
			current = current.parentElement;
		}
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

export function relatedCleanupElement(
	candidates: HTMLElement[],
	current: HTMLElement | null,
	direction: -1 | 1,
): HTMLElement | null {
	if (!current) return firstCleanupCandidate(candidates);
	if (direction < 0) {
		let parent = current.parentElement;
		while (parent && !candidates.includes(parent)) parent = parent.parentElement;
		return parent ?? current;
	}
	return candidates.find((candidate) => candidate !== current && current.contains(candidate)) ?? current;
}

export function cleanupRegionForElement(candidates: HTMLElement[], target: HTMLElement): HTMLElement[] {
	const win = target.ownerDocument.defaultView;
	if (!win) return [target];
	const visible = new Set(candidates);
	const shape = (element: HTMLElement): string => `${element.localName}.${Array.from(element.classList)
		.filter((name) => !name.startsWith("hpp-cleanup-")).sort().join(".")}`;
	const sameCellKind = (a: HTMLElement, b: HTMLElement): boolean => a.localName === b.localName &&
		a.getAttribute("role") === b.getAttribute("role") &&
		(shape(a) === shape(b) || Array.from(a.classList).some((name) =>
			!name.startsWith("hpp-cleanup-") && b.classList.contains(name)));
	const children = (row: HTMLElement): HTMLElement[] =>
		Array.from(row.children).filter((child): child is HTMLElement => visible.has(child as HTMLElement));
	const boxes = new Map<HTMLElement, Rect>();
	const rect = (element: HTMLElement): Rect => {
		const cached = boxes.get(element);
		if (cached) return cached;
		const bounds = element.getBoundingClientRect();
		const box = { x: bounds.left, y: bounds.top, w: bounds.width, h: bounds.height };
		boxes.set(element, box);
		return box;
	};
	const sideCell = (row: HTMLElement, cell: HTMLElement): boolean => {
		const display = win.getComputedStyle(row).display;
		if (!["grid", "inline-grid", "flex", "inline-flex"].includes(display)) return false;
		const cells = children(row).sort((a, b) => rect(a).x - rect(b).x);
		if (cells.length < 2 || (cells[0] !== cell && cells[cells.length - 1] !== cell) ||
			cell.matches('article, main, [role="main"]') || cell.querySelector('article, main, [role="main"]')) return false;
		const bounds = rect(cell);
		if (bounds.w > rect(row).w * 0.4) return false;
		return cells.every((other) => {
			const box = rect(other);
			return Math.abs(box.y - bounds.y) <= 2 &&
				(other === cell || box.x + box.w <= bounds.x + 2 || box.x >= bounds.x + bounds.w - 2);
		});
	};
	for (let cell: HTMLElement | null = target; cell && visible.has(cell); cell = cell.parentElement) {
		const row = cell.parentElement;
		if (!row || !sideCell(row, cell)) continue;
		const initial = rect(cell);
		const ordered = children(row).sort((a, b) => rect(a).x - rect(b).x);
		const rightSide = ordered[ordered.length - 1] === cell;
		const scope = row.closest('article, main, [role="main"]') ?? target.ownerDocument.body;
		const rowShape = shape(row);
		const rows = candidates.filter((candidate) => scope.contains(candidate) && shape(candidate) === rowShape);
		const result = [cell];
		for (const direction of ["above", "below"] as const) {
			let current = row;
			for (;;) {
				const next = directionalNeighbor(rows, rect, current, direction);
				if (!next) break;
				const previousBox = rect(current);
				const nextBox = rect(next);
				const gap = direction === "below"
					? nextBox.y - previousBox.y - previousBox.h
					: previousBox.y - nextBox.y - nextBox.h;
				if (gap < -2 || gap > 32 || Math.abs(nextBox.x - rect(row).x) > 2 ||
					Math.abs(nextBox.w - rect(row).w) > 2) break;
				const cells = children(next).sort((a, b) => rect(a).x - rect(b).x);
				const peer = rightSide ? cells[cells.length - 1] : cells[0];
				if (!peer || !sameCellKind(cell, peer) || !sideCell(next, peer)) break;
				const bounds = rect(peer);
				if (Math.abs(bounds.x - initial.x) > 2 || Math.abs(bounds.w - initial.w) > 2) break;
				if (direction === "above") result.unshift(peer);
				else result.push(peer);
				current = next;
			}
		}
		if (result.length > 1) return result;
	}
	return [target];
}

export function cleanupNodesRemovedByKeep(body: HTMLElement, target: HTMLElement): Node[] {
	if (!body.contains(target)) throw new Error("The selected element is no longer inside the snapshot body.");
	const removed: Node[] = [];
	let current: Node = target;
	while (current !== body) {
		const parent = current.parentNode;
		if (!parent) throw new Error("The selected element is no longer inside the snapshot body.");
		for (const sibling of Array.from(parent.childNodes)) {
			if (sibling !== current) removed.push(sibling);
		}
		current = parent;
	}
	return removed;
}
