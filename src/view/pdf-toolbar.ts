import { createHistoryControls, createHighlightSwatch, createLinkFormatButton, createToolbarButton, createToolbarRoot, HIGHLIGHT_SLOT_ORDER, updateLinkedMarksButton } from "./annotation-toolbar";
import type { HighlightColorName } from "commons/color";

export type PdfLinkOutputMode = "clipboard" | "note";

export interface PdfToolbarActions {
	undo(): void;
	redo(): void;
	selectText(): void;
	selectColor(color: HighlightColorName): void;
	colorLabel(color: HighlightColorName): string;
	toggleNote(): void;
	showFormat(anchor: HTMLElement): void;
	showSidebar(anchor: HTMLElement): void;
	toggleRectangle(): void;
	toggleLinkedMarks(): void;
	outputMode: PdfLinkOutputMode;
	changeOutputMode(mode: PdfLinkOutputMode): void;
}

export interface PdfToolbarOptions {
	pdfPlusCoexistence?: boolean;
}

export function mountPdfToolbar(host: HTMLElement, actions: PdfToolbarActions, options: PdfToolbarOptions = {}) {
	const pdfPlusCoexistence = options.pdfPlusCoexistence === true;
	const win = host.ownerDocument.defaultView;
	if (!win) throw new Error("The PDF toolbar requires its owner window.");
	const label = pdfPlusCoexistence ? "PDF direct editing toolbar" : "PDF editor toolbar";
	const element = createToolbarRoot(host, label, "hpp-pdf-toolbar");
	element.setAttribute("aria-label", label);
	if (pdfPlusCoexistence) element.classList.add("hpp-pdf-plus-coexistence");
	host.prepend(element);
	host.classList.add("hpp-pdf-toolbar-host");
	element.addEventListener("pointerdown", (event) => {
		if (!(event.target instanceof win.HTMLInputElement)) event.preventDefault();
	});
	const history = createHistoryControls(element, "PDF", actions, 0);
	history.undo.disabled = true;
	history.redo.disabled = true;
	const group = element.createDiv({
		cls: "hpp-tool-group",
		attr: { role: "group", "aria-label": pdfPlusCoexistence ? "PDF direct editing tools" : "PDF annotation and link tools" },
	});
	const pointer = createToolbarButton(group, {
		label: "Select PDF text", icon: "mouse-pointer-2", className: "hpp-tool-cell", dataAction: "pdf-pointer", tabIndex: 0,
		action: () => actions.selectText(),
	});
	pointer.setAttribute("aria-pressed", "true");
	pointer.hidden = pdfPlusCoexistence;
	const pens = group.createDiv({ cls: "hpp-tool-cell hpp-pens", attr: { role: "group", "aria-label": "PDF selection link colors" } });
	const theme = host.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
	for (const color of HIGHLIGHT_SLOT_ORDER) {
		const label = "Highlight as " + actions.colorLabel(color);
		createHighlightSwatch(pens, color, { className: "hpp-highlight-slot", theme, text: "", label, title: label, pressed: false, onClick: () => actions.selectColor(color) });
	}
	const note = createToolbarButton(group, {
		label: "Add PDF note", icon: "sticky-note", text: "Note", className: "hpp-tool-cell", dataAction: "pdf-note", tabIndex: 0,
		action: () => actions.toggleNote(),
	});
	note.setAttribute("aria-pressed", "false");
	const rectangleButton = createToolbarButton(group, {
		label: "Select a PDF rectangle to output its embed link", icon: "crop", text: "Area", className: "hpp-tool-cell",
		dataAction: "pdf-rectangle", tabIndex: 0, action: () => actions.toggleRectangle(),
	});
	rectangleButton.setAttribute("data-hpp-pdf-rect-select", "");
	rectangleButton.setAttribute("aria-pressed", "false");
	let outputMode = actions.outputMode;
	const outputButton = createToolbarButton(group, {
		label: "PDF link output: copy to clipboard", icon: "clipboard", className: "hpp-tool-cell", dataAction: "pdf-output-mode", tabIndex: 0,
		action: () => {
			const next = outputMode === "clipboard" ? "note" : "clipboard";
			updateOutputMode(next);
			actions.changeOutputMode(next);
		},
	});
	const outputLabel = outputButton.createSpan({ cls: "hpp-pdf-output-mode-label" });
	function updateOutputMode(mode: PdfLinkOutputMode): void {
		outputMode = mode;
		const label = mode === "note" ? "PDF link output: write to note" : "PDF link output: copy to clipboard";
		outputButton.setAttribute("aria-label", label);
		outputButton.title = label;
		outputButton.setAttribute("aria-pressed", String(mode === "note"));
		outputButton.dataset.outputMode = mode;
		outputLabel.setText(mode === "note" ? "Note" : "Copy");
	}
	updateOutputMode(outputMode);
	outputButton.hidden = pdfPlusCoexistence;
	element.createSpan({ cls: "hpp-toolbar-spacer", attr: { "aria-hidden": "true" } });
	const { button: formatButton, label: formatLabel } = createLinkFormatButton(element, "pdf-format", 0, () => actions.showFormat(formatButton));
	formatButton.hidden = pdfPlusCoexistence;
	const linkedMarks = createToolbarButton(element, {
		label: "Show linked highlight marks", icon: "bookmark", className: "hpp-linked-marks-toggle",
		dataAction: "pdf-linked-marks", tabIndex: 0, action: () => actions.toggleLinkedMarks(),
	});
	linkedMarks.hidden = pdfPlusCoexistence;
	const zoom = element.createDiv({ cls: "hpp-pdf-native-zoom", attr: { role: "group", "aria-label": "PDF zoom controls" } });
	let restoreNative: (() => void) | null = null;
	function integrateNative(): void {
		if (restoreNative) return;
		const native = host.querySelector<HTMLElement>(".pdf-toolbar:not(.pdf-findbar)");
		const left = native?.querySelector<HTMLElement>(".pdf-toolbar-left");
		if (!native || !left) return;
		const parent = native.parentNode;
		const next = native.nextSibling;
		const children = Array.from(left.childNodes);
		const input = left.querySelector(".pdf-page-input");
		const count = left.querySelector(".pdf-page-numbers");
		const options = left.querySelector('[aria-label="Display options"]');
		const sidebarOptions = left.querySelector<HTMLElement>('[aria-label="Sidebar options"]');
		const showSidebar = (event: Event): void => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (sidebarOptions) actions.showSidebar(sidebarOptions);
		};
		sidebarOptions?.addEventListener("click", showSidebar, true);
		for (const control of [left.querySelector('[aria-label="Zoom out"]'), left.querySelector('[aria-label="Zoom in"]'), options]) {
			if (control) zoom.appendChild(control);
		}
		for (const spacer of left.querySelectorAll(".pdf-toolbar-spacer, .pdf-toolbar-divider")) spacer.remove();
		if (input && count) left.append(input, count);
		left.setAttribute("role", "group");
		left.setAttribute("aria-label", "PDF pages and table of contents");
		element.insertBefore(native, formatButton);
		restoreNative = () => {
			sidebarOptions?.removeEventListener("click", showSidebar, true);
			left.append(...children);
			left.removeAttribute("role");
			left.removeAttribute("aria-label");
			parent?.insertBefore(native, next?.parentNode === parent ? next : null);
		};
	}
	const observer = new win.MutationObserver(() => {
		if (pdfPlusCoexistence) {
			if (element.parentNode !== host) host.prepend(element);
		} else integrateNative();
	});
	observer.observe(host, { childList: true, subtree: !pdfPlusCoexistence });
	if (!pdfPlusCoexistence) integrateNative();
	return {
		element,
		note,
		setOutputMode: updateOutputMode,
		setHistoryState: (undo: boolean, redo: boolean): void => {
			history.undo.disabled = !undo;
			history.redo.disabled = !redo;
		},
		setFormatLabel: (label: string): void => {
			formatLabel.textContent = label;
			formatButton.title = `Link format: ${label}`;
		},
		setLinkedMarksShown: (shown: boolean) => updateLinkedMarksButton(linkedMarks, shown),
		setTool(tool: HighlightColorName | "note" | "area" | null): void {
			const color = tool === "note" || tool === "area" ? null : tool;
			pointer.setAttribute("aria-pressed", String(tool === null));
			note.setAttribute("aria-pressed", String(tool === "note"));
			rectangleButton.setAttribute("aria-pressed", String(tool === "area"));
			if (color) host.style.setProperty("--hpp-pdf-selection-color", getSelectionColor(color));
			else host.style.removeProperty("--hpp-pdf-selection-color");
			for (const swatch of Array.from(pens.querySelectorAll<HTMLButtonElement>("button"))) {
				const active = swatch.dataset.highlightColor === color;
				swatch.setAttribute("aria-pressed", String(active));
				swatch.classList.toggle("hpp-pen-armed", active);
			}
		},
		destroy(): void {
			observer.disconnect();
			restoreNative?.();
			host.style.removeProperty("--hpp-pdf-selection-color");
			host.classList.remove("hpp-pdf-toolbar-host");
			element.remove();
		},
	};
	function getSelectionColor(color: HighlightColorName): string {
		return pens.querySelector<HTMLButtonElement>(`[data-highlight-color="${color}"]`)?.style.getPropertyValue("--hpp-highlight-slot-color") ?? "";
	}
}
