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

export function findTextInDocument(
	htmlDocument: Document,
	query: string,
	backwards = false
): NativeFindResult {
	const searchText = query.trim();
	if (!searchText) return "empty";

	const view = htmlDocument.defaultView as NativeFindWindow | null;
	if (typeof view?.find !== "function") return "unavailable";
	return view.find(searchText, false, backwards, true, false, false, false)
		? "found"
		: "not-found";
}

export function createNativeFindBar(
	parent: HTMLElement,
	onFind: (query: string, backwards: boolean) => void,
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
		cls: "hpp-find-button hpp-find-previous",
		text: "Prev",
		attr: { type: "button", "aria-label": "Previous match" },
	});
	const next = element.createEl("button", {
		cls: "hpp-find-button hpp-find-next",
		text: "Next",
		attr: { type: "button", "aria-label": "Next match" },
	});
	const close = element.createEl("button", {
		cls: "hpp-find-button hpp-find-close",
		text: "Close",
		attr: { type: "button", "aria-label": "Close find" },
	});
	const status = element.createDiv({
		cls: "hpp-find-status",
	});
	status.setAttribute("role", "status");
	status.setAttribute("aria-live", "polite");

	input.addEventListener("input", () => onFind(input.value, false));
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
