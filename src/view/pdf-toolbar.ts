import { Menu } from "obsidian";
import { addDisplacedLinkedMarksItem, addDisplacedOverflowItems, createHistoryControls, createHighlightSwatch, createLinkFormatButton, createToolbarButton, createToolbarShell, HIGHLIGHT_SLOT_ORDER, toolbarActions, updateLinkedMarksButton } from "./annotation-toolbar";
import { createInkControls } from "./ink-toolbar";
import type { InkColorName, InkTool } from "commons/ink";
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
	toggleSidebar(): void;
	fitWidth(): void;
	fitPage(): void;
	actualSize(): void;
	toggleRectangle(): void;
	toggleLinkedMarks(): void;
	toggleAnnotationSidebar(): void;
	annotationSidebarVisible(): boolean;
	selectInkPen(colorName: InkColorName, anchor: HTMLElement): void;
	selectInkTool(tool: "eraser" | "lasso"): void;
}

export interface PdfToolbarOptions {
	pdfPlusCoexistence?: boolean;
}

export function mountPdfToolbar(host: HTMLElement, actions: PdfToolbarActions, options: PdfToolbarOptions = {}) {
	const pdfPlusCoexistence = options.pdfPlusCoexistence === true;
	const win = host.ownerDocument.defaultView;
	if (!win) throw new Error("The PDF toolbar requires its owner window.");
	const label = pdfPlusCoexistence ? "PDF direct editing toolbar" : "PDF editor toolbar";
	const shell = createToolbarShell(host, {
		label,
		className: "hpp-pdf-toolbar",
		prepend: true,
		moreClass: "hpp-pdf-overflow",
		moreDataAction: "pdf-more",
		moreTabIndex: 0,
	});
	const { element, scroll } = shell;
	if (pdfPlusCoexistence) element.classList.add("hpp-pdf-plus-coexistence");
	host.classList.add("hpp-pdf-toolbar-host");
	element.addEventListener("pointerdown", (event) => {
		if (!(event.target instanceof win.HTMLInputElement)) event.preventDefault();
	});
	const history = createHistoryControls(scroll, "PDF", actions, 0);
	history.undo.disabled = true;
	history.redo.disabled = true;
	const group = scroll.createDiv({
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
		label: "Add PDF note", icon: "sticky-note", text: "Note", textClass: "hpp-tool-label", className: "hpp-tool-cell", dataAction: "pdf-note", tabIndex: 0,
		action: () => actions.toggleNote(),
	});
	note.setAttribute("aria-pressed", "false");
	const inkControls = createInkControls(group, {
		label: "PDF ink pens",
		tabIndex: 0,
		onPen: (name, anchor) => actions.selectInkPen(name, anchor),
		onEraser: () => actions.selectInkTool("eraser"),
		onLasso: () => actions.selectInkTool("lasso"),
	});
	group.append(inkControls.element);
	const rectangleButton = createToolbarButton(group, {
		label: "Select a PDF rectangle to output its embed link", icon: "crop", text: "Area", textClass: "hpp-tool-label", className: "hpp-tool-cell",
		dataAction: "pdf-rectangle", tabIndex: 0, action: () => actions.toggleRectangle(),
	});
	rectangleButton.setAttribute("data-hpp-pdf-rect-select", "");
	rectangleButton.setAttribute("aria-pressed", "false");
	scroll.createSpan({ cls: "hpp-toolbar-spacer", attr: { "aria-hidden": "true" } });
	const { button: formatButton, label: formatLabel } = createLinkFormatButton(scroll, "pdf-format", 0, () => actions.showFormat(formatButton));
	formatButton.hidden = pdfPlusCoexistence;
	const linkedMarks = createToolbarButton(scroll, {
		label: "Show linked highlight marks", icon: "bookmark", className: "hpp-linked-marks-toggle",
		dataAction: "pdf-linked-marks", tabIndex: 0, action: () => actions.toggleLinkedMarks(),
	});
	linkedMarks.hidden = pdfPlusCoexistence;
	const zoom = scroll.createDiv({ cls: "hpp-pdf-native-zoom hpp-zoom-controls hpp-top-zoom", attr: { role: "group", "aria-label": "PDF zoom controls" } });
	const fitWidthButton = createToolbarButton(zoom, {
		label: "Fit width", icon: "move-horizontal", className: "hpp-toolbar-button",
		dataAction: "pdf-fit-width", tabIndex: 0, action: () => actions.fitWidth(),
	});
	if (pdfPlusCoexistence) fitWidthButton.hidden = true;
	let nativeZoomOut: HTMLElement | null = null;
	let nativeZoomIn: HTMLElement | null = null;
	const showMoreMenu = (anchor: HTMLElement): void => {
		const menu = new Menu();
		const displaced = addDisplacedOverflowItems(menu, {
			history: history.group,
			zoom,
			undo: () => actions.undo(),
			redo: () => actions.redo(),
			zoomOut: nativeZoomOut ? () => nativeZoomOut?.click() : undefined,
			fitWidth: () => actions.fitWidth(),
			zoomIn: nativeZoomIn ? () => nativeZoomIn?.click() : undefined,
		});
		if (displaced) menu.addSeparator();
		menu.addItem((item) => item.setTitle("Fit page").setIcon("maximize").onClick(() => actions.fitPage()));
		menu.addItem((item) => item.setTitle("Actual size").setIcon("scale").onClick(() => actions.actualSize()));
		menu.addItem((item) => item
			.setTitle(toolbarActions.sidebar.menuLabel)
			.setIcon(toolbarActions.sidebar.icon)
			.setChecked(actions.annotationSidebarVisible())
			.onClick(() => actions.toggleAnnotationSidebar()));
		addDisplacedLinkedMarksItem(
			menu,
			linkedMarks,
			linkedMarks.getAttribute("aria-pressed") === "true",
			pdfPlusCoexistence ? undefined : () => actions.toggleLinkedMarks(),
		);
		if (element.classList.contains("hpp-fit-ink-pens")) {
			inkControls.addOverflowItems(menu, shell.more, element.classList.contains("hpp-fit-ink-tools"));
		}
		const rect = anchor.getBoundingClientRect();
		menu.showAtPosition({ x: rect.left, y: rect.bottom }, host.ownerDocument);
	};
	shell.setOverflowHandler(showMoreMenu);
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
		const sidebarToggle = left.querySelector<HTMLElement>('[aria-label="Toggle sidebar"]');
		const showSidebar = (event: Event): void => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (sidebarOptions) actions.showSidebar(sidebarOptions);
		};
		const toggleSidebar = (event: Event): void => {
			event.preventDefault();
			event.stopImmediatePropagation();
			actions.toggleSidebar();
		};
		sidebarOptions?.addEventListener("click", showSidebar, true);
		sidebarToggle?.addEventListener("click", toggleSidebar, true);
		const zoomOut = left.querySelector<HTMLElement>('[aria-label="Zoom out"]');
		const zoomIn = left.querySelector<HTMLElement>('[aria-label="Zoom in"]');
		if (zoomOut) zoom.insertBefore(zoomOut, fitWidthButton);
		if (zoomIn) zoom.appendChild(zoomIn);
		options?.remove();
		for (const spacer of left.querySelectorAll(".pdf-toolbar-spacer, .pdf-toolbar-divider")) spacer.remove();
		if (input && count) left.append(input, count);
		left.setAttribute("role", "group");
		left.setAttribute("aria-label", "PDF pages and table of contents");
		nativeZoomOut = zoomOut;
		nativeZoomIn = zoomIn;
		scroll.insertBefore(native, scroll.firstChild);
		shell.fit();
		restoreNative = () => {
			sidebarOptions?.removeEventListener("click", showSidebar, true);
			sidebarToggle?.removeEventListener("click", toggleSidebar, true);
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
		shell.fit();
	});
	observer.observe(host, { childList: true, subtree: !pdfPlusCoexistence });
	if (!pdfPlusCoexistence) integrateNative();
	let currentTool: HighlightColorName | "note" | "area" | null = null;
	const inkState: { tool: InkTool; colorName: InkColorName; width: number } = {
		tool: "select", colorName: "black", width: 1.25,
	};
	const renderInkSelection = (): void => {
		inkControls.update(inkState.tool, inkState.colorName, inkState.width);
		pointer.setAttribute("aria-pressed", String(currentTool === null && inkState.tool === "select"));
	};
	return {
		element,
		note,
		inkControls,
		fit: shell.fit,
		setHistoryState: (undo: boolean, redo: boolean): void => {
			history.undo.disabled = !undo;
			history.redo.disabled = !redo;
		},
		setFormatLabel: (label: string): void => {
			formatLabel.textContent = label;
			formatButton.title = `Link format: ${label}`;
		},
		setLinkedMarksShown: (shown: boolean) => updateLinkedMarksButton(linkedMarks, shown),
		setInkState(tool: InkTool, colorName: InkColorName, width: number): void {
			inkState.tool = tool;
			inkState.colorName = colorName;
			inkState.width = width;
			renderInkSelection();
			shell.fit();
		},
		setTool(tool: HighlightColorName | "note" | "area" | null): void {
			currentTool = tool;
			const color = tool === "note" || tool === "area" ? null : tool;
			pointer.setAttribute("aria-pressed", String(tool === null && inkState.tool === "select"));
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
			inkControls.destroy();
			shell.destroy();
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
