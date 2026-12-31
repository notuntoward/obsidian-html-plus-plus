import { describe, expect, it, vi } from "vitest";
import { getHighlightColor } from "commons/color";
import { mountPdfToolbar, type PdfToolbarActions } from "../../src/view/pdf-toolbar";

function actions(): PdfToolbarActions {
	return {
		undo: vi.fn(),
		redo: vi.fn(),
		selectText: vi.fn(),
		selectColor: vi.fn(),
		colorLabel: (color) => color,
		toggleNote: vi.fn(),
		showFormat: vi.fn(),
		showSidebar: vi.fn(),
		toggleSidebar: vi.fn(),
		fitWidth: vi.fn(),
		fitPage: vi.fn(),
		actualSize: vi.fn(),
		toggleRectangle: vi.fn(),
		toggleLinkedMarks: vi.fn(),
		toggleAnnotationSidebar: vi.fn(),
		annotationSidebarVisible: () => false,
		selectInkPen: vi.fn(),
		selectInkTool: vi.fn(),
	};
}

describe("PDF toolbar coexistence", () => {
	it("keeps direct-edit tools while leaving PDF++ selection, copy, and navigation controls alone", () => {
		const host = document.createElement("div");
		const native = host.createDiv({ cls: "pdf-toolbar" });
		const left = native.createDiv({ cls: "pdf-toolbar-left" });
		left.createEl("button", { attr: { "aria-label": "Sidebar options" } });
		const toolbarActions = actions();
		const toolbar = mountPdfToolbar(host, toolbarActions, { pdfPlusCoexistence: true });

		expect(toolbar.element.getAttribute("aria-label")).toBe("PDF direct editing toolbar");
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-pointer"]')).toHaveProperty("hidden", true);
		expect(toolbar.element.querySelector('[data-action="pdf-output-mode"]')).toBeNull();
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-format"]')).toHaveProperty("hidden", true);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-linked-marks"]')).toHaveProperty("hidden", true);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-note"]')).toHaveProperty("hidden", false);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-rectangle"]')).toHaveProperty("hidden", false);
		expect(toolbar.element.querySelector('[data-highlight-color="yellow"]')).not.toBeNull();
		expect(toolbar.element.querySelector('[data-action="pdf-undo"]')).not.toBeNull();
		expect(toolbar.element.querySelector('[data-action="pdf-redo"]')).not.toBeNull();
		expect(native.parentElement).toBe(host);
		expect(toolbar.element.contains(native)).toBe(false);

		toolbar.setHistoryState(true, false);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-undo"]')?.disabled).toBe(false);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-redo"]')?.disabled).toBe(true);
		toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-note"]')?.click();
		toolbar.element.querySelector<HTMLButtonElement>('[data-highlight-color="yellow"]')?.click();
		toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-rectangle"]')?.click();
		expect(toolbarActions.toggleNote).toHaveBeenCalledOnce();
		expect(toolbarActions.selectColor).toHaveBeenCalledWith("yellow", true);
		expect(toolbarActions.toggleRectangle).toHaveBeenCalledOnce();
		toolbar.destroy();
	});

	it("restores coexistence controls when PDF++ replaces the viewer contents", async () => {
		const host = document.createElement("div");
		const toolbar = mountPdfToolbar(host, actions(), { pdfPlusCoexistence: true });
		host.replaceChildren(host.createDiv({ cls: "pdf-toolbar" }));
		await Promise.resolve();
		expect(toolbar.element.parentElement).toBe(host);
		toolbar.destroy();
		host.replaceChildren();
		await Promise.resolve();
		expect(toolbar.element.parentElement).toBeNull();
	});

	it("preserves the full toolbar and native navigation integration without PDF++", () => {
		const host = document.createElement("div");
		const native = host.createDiv({ cls: "pdf-toolbar" });
		native.createDiv({ cls: "pdf-toolbar-left" });
		const toolbar = mountPdfToolbar(host, actions());

		expect(toolbar.element.getAttribute("aria-label")).toBe("PDF editor toolbar");
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-pointer"]')?.hidden).toBe(false);
		expect(toolbar.element.querySelector('[data-action="pdf-output-mode"]')).toBeNull();
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-format"]')?.hidden).toBe(false);
		expect(toolbar.element.querySelector<HTMLButtonElement>('[data-action="pdf-linked-marks"]')?.hidden).toBe(false);
		expect(toolbar.element.contains(native)).toBe(true);
		toolbar.destroy();
		expect(native.parentElement).toBe(host);
	});

	it("keeps PDF text highlighting colors available when preset slots are converted to pens", () => {
		const host = document.createElement("div");
		const inkPresets = Array.from({ length: 7 }, () => ({ tool: "pen" as const, color: "black" as const, width: 1.25 }));
		const toolbar = mountPdfToolbar(host, { ...actions(), inkPresets });
		toolbar.setTool("green");
		expect(toolbar.element.querySelectorAll(".hpp-highlight-slot")).toHaveLength(0);
		expect(host.style.getPropertyValue("--hpp-pdf-selection-color")).toBe(getHighlightColor("green", "light"));
		toolbar.destroy();
	});

});
