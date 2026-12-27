import { getHighlightColor, type HighlightColorName } from "commons/color";

export interface AnnotationSidebarItem {
	label: string;
	detail: string;
	/** Optional backing value (for example a Markdown reference source) used by keyboard peek. */
	value?: unknown;
	color?: HighlightColorName;
	position?: number | null;
	orphan?: boolean;
	jump?: () => void;
	jumpTitle?: string;
	openSource?: () => void;
	dismiss?: () => void;
	dragLink?: () => string;
}

const sidebarItemValues = new WeakMap<Element, unknown>();

/** The backing value supplied for the sidebar row containing `element`, if any. */
export function annotationSidebarItemValue(element: Element | null | undefined): unknown {
	const row = element?.closest?.(".hpp-annotation-row");
	return row ? sidebarItemValues.get(row) : undefined;
}

export interface AnnotationSidebar {
	element: HTMLElement;
	render(annotations: AnnotationSidebarItem[], backlinks: AnnotationSidebarItem[], error?: string): void;
}

const ANNOTATION_SIDEBAR_HIDDEN_CLASS = "hpp-annotation-sidebar-hidden";

export function setAnnotationSidebarVisible(element: HTMLElement, visible: boolean): void {
	element.classList.toggle(ANNOTATION_SIDEBAR_HIDDEN_CLASS, !visible);
}

export function isAnnotationSidebarVisible(element: HTMLElement): boolean {
	return !element.classList.contains(ANNOTATION_SIDEBAR_HIDDEN_CLASS);
}

export function createAnnotationSidebar(container: HTMLElement, onError: (error: unknown) => void): AnnotationSidebar {
	const element = container.createEl("aside", {
		cls: "hpp-annotation-sidebar",
		attr: { "aria-label": "Annotations and backlinks" },
	});
	setAnnotationSidebarVisible(element, false);
	element.createEl("h2", { text: "Annotations and backlinks" });
	const filter = element.createEl("input", {
		cls: "hpp-annotation-filter",
		attr: { type: "search", placeholder: "Filter", "aria-label": "Filter annotations and backlinks" },
	});
	const results = element.createDiv({ cls: "hpp-annotation-results" });
	let annotations: AnnotationSidebarItem[] = [];
	let backlinks: AnnotationSidebarItem[] = [];
	let error: string | undefined;

	const render = (): void => {
		results.empty();
		if (error) results.createEl("p", { cls: "hpp-annotation-status", text: error });
		const query = filter.value.trim().toLocaleLowerCase();
		const matches = (item: AnnotationSidebarItem): boolean =>
			`${item.label} ${item.detail} ${item.color ?? ""} ${item.orphan ? "orphan" : ""}`.toLocaleLowerCase().includes(query);
		let count = 0;
		for (const [heading, items] of [["Backlinks", backlinks], ["Annotations", annotations]] as const) {
			const filtered = items.filter(matches).sort((a, b) =>
				Number(!!a.orphan) - Number(!!b.orphan) ||
				(a.position ?? Infinity) - (b.position ?? Infinity));
			if (!filtered.length) continue;
			count += filtered.length;
			const section = results.createEl("section");
			section.createEl("h3", { text: heading });
			for (const item of filtered) {
				const row = section.createDiv({ cls: item.color ? "hpp-annotation-row" : "hpp-annotation-row hpp-annotation-row-plain" });
				if (item.value !== undefined) sidebarItemValues.set(row, item.value);
				const theme = element.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
				if (item.color) {
					row.style.setProperty("--hpp-annotation-color", getHighlightColor(item.color, theme));
					row.createSpan({
						cls: "hpp-annotation-color",
						attr: { role: "img", "aria-label": `${item.color} annotation` },
					});
				}
				const button = row.createEl("button", {
					cls: "hpp-annotation-jump",
					attr: { type: "button", title: item.jump ? (item.jumpTitle ?? "Jump to annotation") : "No matching text found" },
				});
				button.disabled = !item.jump;
				button.createSpan({ cls: "hpp-annotation-label", text: item.label });
				button.createSpan({ cls: "hpp-annotation-detail", text: item.detail, attr: { title: item.detail } });
				if (item.orphan) button.createSpan({ cls: "hpp-annotation-orphan", text: "Orphan" });
				if (item.jump) button.addEventListener("click", item.jump);
				if (item.dragLink) {
					button.draggable = true;
					button.addEventListener("dragstart", (event) => {
						if (!event.dataTransfer || !item.dragLink) return;
						try {
							event.dataTransfer.setData("text/plain", item.dragLink());
							event.dataTransfer.effectAllowed = "copy";
						} catch (error) {
							event.preventDefault();
							onError(error);
						}
					});
				}
				const action = item.dismiss ?? item.openSource;
				if (action) {
					const button = row.createEl("button", {
						cls: "hpp-annotation-source",
						text: item.dismiss ? "Dismiss" : "Open",
						attr: { type: "button", "aria-label": `${item.dismiss ? "Dismiss orphan" : "Open source"}: ${item.detail}` },
					});
					button.addEventListener("click", () => {
						action();
						if (item.dismiss && !button.isConnected) filter.focus();
					});
				}
			}
		}
		if (!count && !error) {
			results.createEl("p", { cls: "hpp-annotation-status", text: query ? "No matching annotations or backlinks." : "No annotations or backlinks." });
		}
	};
	filter.addEventListener("input", render);
	return {
		element,
		render(nextAnnotations, nextBacklinks, nextError) {
			annotations = nextAnnotations;
			backlinks = nextBacklinks;
			error = nextError;
			render();
		},
	};
}
