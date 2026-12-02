import { setIcon } from "obsidian";
import { createDocumentTextIndex, findLiteralRanges } from "commons/search";
import { FindMarkers } from "./find-markers";

export class SnapshotFind {
	private ranges: Range[] = [];
	private index = -1;
	private query = "";
	private readonly markers: FindMarkers;

	constructor(private readonly doc: Document) {
		this.markers = new FindMarkers(doc);
	}

	search(query: string, backwards: boolean, restart: boolean): string {
		if (restart || query !== this.query) {
			this.query = query;
			const win = this.doc.defaultView;
			if (!win || !this.doc.body) return "Search is unavailable in this window.";
			const index = createDocumentTextIndex(this.doc.body, (element) => {
				if (element.closest("[data-hpp-ui], [hidden], script, style, template")) return true;
				for (let current: Element | null = element; current; current = current.parentElement) {
					const style = win.getComputedStyle(current);
					if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return true;
					if (current.tagName === "DETAILS" && !current.hasAttribute("open") &&
						!element.closest("summary")) return true;
				}
				return false;
			});
			this.ranges = query ? findLiteralRanges(index.text, query)
				.map(([start, end]) => index.rangeFor(start, end))
				.filter((range): range is Range => range !== null) : [];
			this.index = this.ranges.length ? 0 : -1;
		} else if (this.ranges.length) {
			this.index = (this.index + (backwards ? -1 : 1) + this.ranges.length) % this.ranges.length;
		}
		const active = this.ranges[this.index];
		if (active) {
			active.startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
			const rect = active.getBoundingClientRect();
			this.doc.defaultView?.scrollBy({ top: rect.top - (this.doc.defaultView.innerHeight / 2), behavior: "auto" });
			if (!this.markers.show(this.ranges, this.index)) {
				this.clear();
				return "Text highlighting is unavailable in this window.";
			}
			return `${this.index + 1} of ${this.ranges.length} ${this.ranges.length === 1 ? "match" : "matches"}`;
		}
		this.markers.clear();
		return query ? "No matches in this snapshot" : "";
	}

	refreshAppearance(): void {
		this.markers.refresh();
	}

	clear(): void {
		this.markers.clear();
		this.ranges = [];
		this.index = -1;
		this.query = "";
	}
}

export type NativeFindResult = "empty" | "found" | "not-found" | "unavailable";

interface NativeFindWindow extends Window {
	find?: (
		findString: string,
		caseSensitive?: boolean,
		backwards?: boolean,
		wrap?: boolean,
		wholeWord?: boolean,
		searchInFrames?: boolean,
		showDialog?: boolean
	) => boolean;
}

export interface NativeFindBar {
	element: HTMLDivElement;
	input: HTMLInputElement;
	status: HTMLDivElement;
}

export function clearNativeFindSelection(htmlDocument: Document): void {
	htmlDocument.defaultView?.getSelection()?.removeAllRanges();
}

export function findTextInDocument(
	htmlDocument: Document,
	query: string,
	backwards = false,
	restart = false
): NativeFindResult {
	const searchText = query.trim();
	if (!searchText) {
		clearNativeFindSelection(htmlDocument);
		return "empty";
	}

	const view = htmlDocument.defaultView as NativeFindWindow | null;
	if (typeof view?.find !== "function") return "unavailable";
	if (restart) {
		const selection = view.getSelection();
		selection?.removeAllRanges();
		const root = htmlDocument.body ?? htmlDocument.documentElement;
		if (selection && root) {
			const range = htmlDocument.createRange();
			range.setStart(root, 0);
			range.collapse(true);
			selection.addRange(range);
		}
	}
	return view.find(searchText, false, backwards, true, false, false, false)
		? "found"
		: "not-found";
}

export function createNativeFindBar(
	parent: HTMLElement,
	onFind: (query: string, backwards: boolean, restart?: boolean) => void,
	onClose: () => void
): NativeFindBar {
	const element = parent.createDiv({
		cls: "hpp-find-bar",
	});
	element.setAttribute("role", "search");
	element.setAttribute("aria-label", "Find in HTML snapshot");
	const input = element.createEl("input", {
		cls: "hpp-find-input",
		attr: {
			type: "search",
			"aria-label": "Find in HTML snapshot",
			placeholder: "Find in snapshot",
			autocomplete: "off",
		},
	});
	const previous = element.createEl("button", {
		cls: "hpp-find-button hpp-find-previous clickable-icon",
		attr: { type: "button", "aria-label": "Previous match", title: "Previous match" },
	});
	const next = element.createEl("button", {
		cls: "hpp-find-button hpp-find-next clickable-icon",
		attr: { type: "button", "aria-label": "Next match", title: "Next match" },
	});
	const close = element.createEl("button", {
		cls: "hpp-find-button hpp-find-close clickable-icon",
		attr: { type: "button", "aria-label": "Close find", title: "Close find" },
	});
	setIcon(previous, "arrow-up");
	setIcon(next, "arrow-down");
	setIcon(close, "x");
	const status = element.createDiv({
		cls: "hpp-find-status",
	});
	status.setAttribute("role", "status");
	status.setAttribute("aria-live", "polite");

	input.addEventListener("input", () => onFind(input.value, false, true));
	input.addEventListener("keydown", (event) => {
		if (event.key === "Escape") {
			event.preventDefault();
			onClose();
		} else if (event.key === "Enter") {
			event.preventDefault();
			onFind(input.value, event.shiftKey);
		}
	});
	previous.addEventListener("click", () => onFind(input.value, true));
	next.addEventListener("click", () => onFind(input.value, false));
	close.addEventListener("click", onClose);

	return { element, input, status };
}
