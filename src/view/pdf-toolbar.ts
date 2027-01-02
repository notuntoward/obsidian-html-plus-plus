import { Menu } from "obsidian";
import { addDisplacedLinkedMarksItem, addDisplacedOverflowItems, createHistoryControls, createLinkFormatButton, createToolbarButton, createToolbarShell, HIGHLIGHT_SLOT_ORDER, toolbarActions, updateLinkedMarksButton } from "./annotation-toolbar";
import { createInkControls } from "./ink-toolbar";
import type { InkColorName } from "commons/ink";
import { getHighlightColor, type HighlightColorName } from "commons/color";
import { DEFAULT_INK_PRESETS, inkPresetLabel, type InkPreset, type InkToolbarState } from "./ink-presets";

export type PdfLinkOutputMode = "clipboard" | "note";

export interface PdfToolbarActions {
	undo(): void;
	redo(): void;
	selectText(): void;
	selectColor(color: HighlightColorName, keepArmed?: boolean): void;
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
	selectInkPreset?(preset: InkPreset, index: number): void;
	updateInkPreset?(index: number, preset: InkPreset): void;
	inkPresets?: readonly InkPreset[];
	selectInkTool(tool: "marker" | "eraser" | "lasso"): void;
	toggleFingerDrawing?(): void;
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
	let pageInput: HTMLInputElement | null = null;
	let pageCount: HTMLElement | null = null;
	let closePagePicker: (() => void) | null = null;
	const openPagePicker = (anchor: HTMLElement): void => {
		if (!pageInput || !pageCount) return;
		closePagePicker?.();
		const input = pageInput;
		const count = pageCount;
		const doc = host.ownerDocument;
		const win = doc.defaultView;
		if (!win || !input.parentNode || !count.parentNode) return;
		const inputMarker = doc.createComment("pdf-page-input");
		const countMarker = doc.createComment("pdf-page-count");
		input.parentNode.insertBefore(inputMarker, input);
		count.parentNode.insertBefore(countMarker, count);
		const popover = doc.createElement("div");
		popover.className = "hpp-pdf-page-picker hpp-ink-preset-popover";
		popover.setAttribute("role", "dialog");
		popover.setAttribute("aria-label", "PDF page navigation");
		popover.dataset.hppUi = "";
		popover.append(input, count);
		doc.body.append(popover);
		const rect = anchor.getBoundingClientRect();
		const bounds = popover.getBoundingClientRect();
		popover.style.left = String(Math.max(4, Math.min(rect.left, win.innerWidth - bounds.width - 4))) + "px";
		popover.style.top = String(Math.max(4, Math.min(rect.bottom + 4, win.innerHeight - bounds.height - 4))) + "px";
		const onOutside = (event: Event): void => {
			if (event.target instanceof win.Node && (popover.contains(event.target) || anchor.contains(event.target))) return;
			close();
		};
		const onKey = (event: KeyboardEvent): void => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				close();
			} else if (event.key === "Enter" && event.target === input) win.setTimeout(close, 0);
		};
		const close = (): void => {
			if (closePagePicker !== close) return;
			closePagePicker = null;
			popover.remove();
			inputMarker.parentNode?.insertBefore(input, inputMarker.nextSibling);
			countMarker.parentNode?.insertBefore(count, countMarker.nextSibling);
			inputMarker.remove();
			countMarker.remove();
			doc.removeEventListener("pointerdown", onOutside, true);
			doc.removeEventListener("keydown", onKey, true);
			anchor.focus();
		};
		closePagePicker = close;
		doc.addEventListener("pointerdown", onOutside, true);
		doc.addEventListener("keydown", onKey, true);
		input.focus();
		input.select();
	};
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
	const note = createToolbarButton(group, {
		label: "Add PDF note", icon: "sticky-note", text: "Note", textClass: "hpp-tool-label", className: "hpp-tool-cell", dataAction: "pdf-note", tabIndex: 0,
		action: () => actions.toggleNote(),
	});
	note.setAttribute("aria-pressed", "false");
	const inkControls = createInkControls(group, {
		label: "PDF ink presets",
		tabIndex: 0,
		presets: actions.inkPresets ?? DEFAULT_INK_PRESETS,
		presetLabel: (preset) => preset.tool === "highlight" ? `Highlight as ${actions.colorLabel(preset.color)} (${HIGHLIGHT_SLOT_ORDER.indexOf(preset.color) + 1})` : inkPresetLabel(preset),
		onPreset: (index, preset) => preset.tool === "highlight"
			? actions.selectColor(preset.color, true)
			: actions.selectInkPreset?.(preset, index),
		onPresetChange: (index, preset) => actions.updateInkPreset?.(index, preset),
		onEraser: () => actions.selectInkTool("eraser"),
		onLasso: () => actions.selectInkTool("lasso"),
		onFingerDrawing: () => actions.toggleFingerDrawing?.(),
	});
	const pens = inkControls.presets;
	group.append(inkControls.element);
	inkControls.element.after(note);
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
		label: toolbarActions.fit.menuLabel, icon: toolbarActions.fit.icon,
		dataAction: "pdf-fit-width", tabIndex: 0, action: () => actions.fitWidth(),
	});
	if (pdfPlusCoexistence) fitWidthButton.hidden = true;
	let nativeZoomOut: HTMLElement | null = null;
	let nativeZoomIn: HTMLElement | null = null;
	const showMoreMenu = (anchor: HTMLElement): void => {
		const menu = new Menu();
		let displaced = addDisplacedOverflowItems(menu, {
			history: history.group,
			zoom,
			undo: () => actions.undo(),
			redo: () => actions.redo(),
			zoomOut: nativeZoomOut ? () => nativeZoomOut?.click() : undefined,
			fitWidth: () => actions.fitWidth(),
			zoomIn: nativeZoomIn ? () => nativeZoomIn?.click() : undefined,
		});
		if (!pdfPlusCoexistence && !pointer.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Select PDF text").setIcon("mouse-pointer-2").onClick(() => actions.selectText()));
			displaced = true;
		}
		if (pageInput && !pageInput.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Go to PDF page").setIcon("list").onClick(() => openPagePicker(anchor)));
			displaced = true;
		}
		const representedHighlightColors = new Set(Array.from(
			pens.querySelectorAll<HTMLButtonElement>('[data-ink-preset-tool="highlight"]'),
			(button) => button.dataset.inkPresetColor,
		));
		for (const color of HIGHLIGHT_SLOT_ORDER) {
			if (representedHighlightColors.has(color)) continue;
			menu.addItem((item) => item.setTitle(`Highlight as ${actions.colorLabel(color)}`).setIcon("highlighter").onClick(() => actions.selectColor(color)));
			displaced = true;
		}
		if (!rectangleButton.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Select a PDF rectangle to output its embed link").setIcon("crop").onClick(() => actions.toggleRectangle()));
			displaced = true;
		}
		if (displaced) menu.addSeparator();
		if (!note.hidden && !note.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Add PDF note").setIcon("sticky-note").onClick(() => actions.toggleNote()));
		}
		if (!formatButton.hidden && !formatButton.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Link format").setIcon("link").onClick(() => actions.showFormat(anchor)));
		}
		const nativeSidebar = scroll.querySelector<HTMLElement>('.pdf-toolbar [aria-label="Toggle sidebar"]');
		const nativeSidebarOptions = scroll.querySelector<HTMLElement>('.pdf-toolbar [aria-label="Sidebar options"]');
		if (nativeSidebar && !nativeSidebar.getClientRects().length) {
			menu.addItem((item) => item.setTitle("Toggle PDF sidebar").setIcon("panel-left").onClick(() => actions.toggleSidebar()));
		}
		if (nativeSidebarOptions && !nativeSidebarOptions.getClientRects().length) {
			menu.addItem((item) => item.setTitle("PDF sidebar options").setIcon("list").onClick(() => actions.showSidebar(anchor)));
		}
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
		inkControls.addOverflowItems(menu, shell.more);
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
		const input = left.querySelector<HTMLInputElement>(".pdf-page-input");
		const count = left.querySelector<HTMLElement>(".pdf-page-numbers");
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
		const wrapZoom = (id: "zoomOut" | "zoomIn", nativeButton: HTMLElement): HTMLButtonElement => {
			const { label, icon } = toolbarActions[id];
			nativeButton.remove();
			return createToolbarButton(zoom, {
				label, icon, tabIndex: 0, action: () => nativeButton.click(),
			});
		};
		if (zoomOut) zoom.insertBefore(wrapZoom("zoomOut", zoomOut), fitWidthButton);
		if (zoomIn) wrapZoom("zoomIn", zoomIn);
		options?.remove();
		for (const spacer of left.querySelectorAll(".pdf-toolbar-spacer, .pdf-toolbar-divider")) spacer.remove();
		if (input && count) {
			pageInput = input;
			pageCount = count;
			left.append(input, count);
		}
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
	let inkState: InkToolbarState = {
		tool: "select", color: "black", width: 1.25, activePresetIndex: null, fingerDrawing: false, highlightColor: null,
	};
	const renderInkSelection = (): void => {
		const highlightColor = currentTool && currentTool !== "note" && currentTool !== "area" ? currentTool : null;
		if (inkState.tool === "marker") inkControls.update(inkState);
		else inkControls.update({ ...inkState, highlightColor });
		pens.dataset.pressed = String(highlightColor !== null);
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
		setInkPresets(presets: readonly InkPreset[]): void {
			inkControls.setPresets(presets);
			shell.fit();
		},
		setInkState(state: InkToolbarState): void {
			inkState = state;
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
			renderInkSelection();
		},
		destroy(): void {
			closePagePicker?.();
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
		const theme = host.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		return getHighlightColor(color, theme);
	}
}
