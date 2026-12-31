import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App, FileView, type WorkspaceLeaf } from "obsidian";
import { INK_PENS } from "commons/ink";
import { MockMenu, MockNotice } from "commons/testing/obsidian-mock";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS } from "../src/main";

vi.mock("../src/view/pdf-note-modal", () => ({ requestPdfNote: vi.fn(), confirmPdfAnnotationDeletion: vi.fn() }));
vi.mock("commons/workspace", async (importOriginal) => ({
	...await importOriginal<typeof import("commons/workspace")>(),
	focusLeafAndWindow: vi.fn(),
}));

function rect(left: number, top: number, width: number, height: number): DOMRect {
	return { left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function fixture(annotations: unknown[]) {
	const app = new App();
	const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as never);
	plugin.settings = { ...DEFAULT_SETTINGS, pdfDirectEditing: true };
	plugin["readPdfInkAnnotationContents"] = vi.fn(async () => ({ contents: "", expectedHash: "hash" }));
	const container = document.createElement("div");
	container.innerHTML = `<div class="pdf-viewer-container"><div class="page" data-page-number="2"><div class="textLayer"></div><div class="annotationLayer"></div></div></div>`;
	const page = container.querySelector<HTMLElement>(".page")!;
	page.getBoundingClientRect = () => rect(100, 50, 600, 800);
	const pdfViewer = {
		currentScale: 1, currentPageNumber: 2, eventBus: { on: vi.fn(), off: vi.fn() },
		pdfDocument: { numPages: 2, getPage: async () => ({ getAnnotations: async () => annotations }) },
	};
	const view = Object.create(FileView.prototype) as FileView & { pdfViewer: unknown };
	Object.defineProperties(view, {
		containerEl: { value: container }, contentEl: { value: container },
		file: { value: { path: "test.pdf", basename: "test", extension: "pdf" }, writable: true },
		pdfViewer: { value: pdfViewer },
	});
	document.body.append(container);
	const leaf = { view } as unknown as WorkspaceLeaf;
	return { plugin, container, page, view, leaf };
}

function inkSection(doc: Document, id: string, box: DOMRect): HTMLElement {
	const section = doc.createElement("section");
	section.className = "inkAnnotation";
	section.dataset.annotationId = id;
	section.getBoundingClientRect = () => box;
	return section;
}

let showDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
	MockMenu.last = null;
	MockNotice.notices.length = 0;
	showDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "show");
	Object.defineProperty(HTMLElement.prototype, "show", {
		configurable: true,
		value(this: HTMLElement) { this.style.display = ""; },
	});
});
afterEach(() => {
	document.body.innerHTML = "";
	if (showDescriptor) Object.defineProperty(HTMLElement.prototype, "show", showDescriptor);
	else Reflect.deleteProperty(HTMLElement.prototype, "show");
	vi.unstubAllGlobals();
});

describe("PDF drawing actions", () => {
	it("selects the whole drawing, shows a drawing toolbar and copies the explicit stroke link", async () => {
		const annotations = [
			{ id: "1R", subtype: "Ink", rect: [10, 20, 30, 40], color: Uint8Array.from([0, 0, 255]), borderStyle: { rawWidth: 1, width: 1 }, opacity: 1 },
			{ id: "2R", subtype: "Ink", rect: [32, 20, 52, 40], color: Uint8Array.from([0, 0, 255]), borderStyle: { rawWidth: 1, width: 1 }, opacity: 1 },
		];
		const { plugin, container, page, leaf } = fixture(annotations);
		const first = inkSection(document, "1R", rect(200, 200, 20, 20));
		const second = inkSection(document, "2R", rect(225, 200, 20, 20));
		page.querySelector(".annotationLayer")!.append(first, second);
		const copy = vi.spyOn(plugin as unknown as { copyPdfHighlightLink: (...args: unknown[]) => Promise<boolean> }, "copyPdfHighlightLink").mockResolvedValue(true);
		const remove = vi.spyOn(plugin as unknown as { deletePdfAnnotation: (...args: unknown[]) => Promise<void> }, "deletePdfAnnotation").mockResolvedValue(undefined);
		try {
			expect(plugin["showPdfHighlightActions"](leaf, { anchor: first, subpath: "#page=2&annotation=1R", backlinks: [] },
				new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(true);
			await vi.waitFor(() => expect(container.querySelector(".hpp-saved-highlight-actions"), JSON.stringify(MockNotice.notices)).not.toBeNull());
			const toolbar = container.querySelector<HTMLElement>(".hpp-saved-highlight-actions")!;
			expect(toolbar.querySelector(".hpp-annotation-edit-text")).toBeNull();
			expect(toolbar.querySelector(".hpp-annotation-color")).toBeNull();
			expect(toolbar.querySelector('[aria-label="Add note"]'), "saved drawings need the same note action as live ink").not.toBeNull();
			expect(Array.from(toolbar.querySelectorAll("[data-ink-color]"), (button) => button.getAttribute("data-ink-color")),
				"saved drawings offer the shared ink colors").toEqual(INK_PENS.map((pen) => pen.name));
			expect(toolbar.querySelector('[data-action="ink-deselect"]')).not.toBeNull();
			const count = toolbar.querySelector<HTMLButtonElement>(".hpp-annotation-stroke-count")!;
			expect(count.textContent).toContain("Select strokes");
			expect(count.textContent).not.toMatch(/d+s+stroke/);
			expect(count.getAttribute("aria-pressed")).toBe("false");
			expect(toolbar.querySelector('[aria-label="Copy drawing link"]')?.textContent).toBe("Copy link");
			expect(document.querySelector("svg[data-hpp-selected-region] path")?.getAttribute("d")).toContain("Z");

			toolbar.querySelector<HTMLButtonElement>('[aria-label="Copy drawing link"]')!.click();
			await vi.waitFor(() => expect(copy).toHaveBeenCalledWith(document, (leaf.view as FileView).file,
				"#page=2&annotation=1R&strokes=1R,2R", "Drawing, page 2", undefined));

			toolbar.querySelector<HTMLButtonElement>(".hpp-annotation-delete")!.click();
			expect(remove).toHaveBeenCalledWith(leaf, 2, ["1R", "2R"]);
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});

	it("toggles stroke picking and adds/removes a stroke with Shift+click", async () => {
		const annotations = [
			{ id: "1R", subtype: "Ink", rect: [10, 20, 30, 40], color: [0, 0, 255], borderStyle: { rawWidth: 1, width: 1 } },
			{ id: "2R", subtype: "Ink", rect: [32, 20, 52, 40], color: [0, 0, 255], borderStyle: { rawWidth: 1, width: 1 } },
			{ id: "3R", subtype: "Ink", rect: [300, 300, 320, 320], color: [0, 0, 255], borderStyle: { rawWidth: 1, width: 1 } },
		];
		const { plugin, container, page, leaf } = fixture(annotations);
		const first = inkSection(document, "1R", rect(200, 200, 20, 20));
		const second = inkSection(document, "2R", rect(225, 200, 20, 20));
		const third = inkSection(document, "3R", rect(400, 400, 20, 20));
		page.querySelector(".annotationLayer")!.append(first, second, third);
		const copy = vi.spyOn(plugin as unknown as { copyPdfHighlightLink: (...args: unknown[]) => Promise<boolean> }, "copyPdfHighlightLink").mockResolvedValue(true);
		try {
			plugin["showPdfHighlightActions"](leaf, { anchor: first, subpath: "#page=2&annotation=1R", backlinks: [] },
				new MouseEvent("click", { bubbles: true, cancelable: true }));
			await vi.waitFor(() => expect(container.querySelector(".hpp-saved-highlight-actions")).not.toBeNull());
			const toolbar = container.querySelector<HTMLElement>(".hpp-saved-highlight-actions")!;
			const count = toolbar.querySelector<HTMLButtonElement>(".hpp-annotation-stroke-count")!;
			expect(count.textContent).toContain("Select strokes");
			expect(count.textContent).not.toMatch(/\d+\s+stroke/);
			const add = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 410, clientY: 410, shiftKey: true });
			third.dispatchEvent(add);
			expect(add.defaultPrevented).toBe(true);
			expect(count.textContent).toContain("Select strokes");
			expect(container.querySelector(".hpp-annotation-stroke-count")?.getAttribute("aria-pressed")).toBe("false");

			third.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 410, clientY: 410, shiftKey: true }));
			expect(container.querySelector(".hpp-annotation-stroke-count")?.textContent).toContain("Select strokes");

			count.click();
			expect(count.getAttribute("aria-pressed")).toBe("true");
			first.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 210, clientY: 210 }));
			expect(container.querySelector(".hpp-annotation-stroke-count")?.textContent).toContain("Select strokes");
			second.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 235, clientY: 210 }));
			expect(container.querySelector(".hpp-annotation-stroke-count")?.textContent).toContain("Select strokes");

			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			expect(container.querySelector(".hpp-annotation-stroke-count")?.getAttribute("aria-pressed")).toBe("false");
			expect(container.querySelector(".hpp-saved-highlight-actions")).not.toBeNull();

			toolbar.querySelector<HTMLButtonElement>('[aria-label="Copy drawing link"]')!.click();
			await vi.waitFor(() => expect(copy).toHaveBeenCalledWith(document, (leaf.view as FileView).file,
				"#page=2&annotation=2R&strokes=2R", "Drawing, page 2", undefined));
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			expect(container.querySelector(".hpp-saved-highlight-actions")).toBeNull();
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});

	it("opens a text box toolbar without colours and routes Edit text", async () => {
		const annotations = [{ id: "2079R", subtype: "FreeText", rect: [10, 20, 40, 80], contentsObj: { str: "Box text" }, color: [0, 0, 0] }];
		const { plugin, container, page, leaf } = fixture(annotations);
		const section = document.createElement("section");
		section.className = "freeTextAnnotation";
		section.dataset.annotationId = "2079R";
		section.getBoundingClientRect = () => rect(500, 200, 60, 100);
		page.querySelector(".annotationLayer")!.append(section);
		const copy = vi.spyOn(plugin as unknown as { copyPdfHighlightLink: (...args: unknown[]) => Promise<boolean> }, "copyPdfHighlightLink").mockResolvedValue(true);
		const edit = vi.spyOn(plugin as unknown as { editPdfFreeText: (...args: unknown[]) => Promise<void> }, "editPdfFreeText").mockResolvedValue(undefined);
		try {
			plugin["showPdfHighlightActions"](leaf, { anchor: section, subpath: "#page=2&annotation=2079R", backlinks: [] },
				new MouseEvent("click", { bubbles: true, cancelable: true }));
			await vi.waitFor(() => expect(container.querySelector(".hpp-saved-highlight-actions")).not.toBeNull());
			const toolbar = container.querySelector<HTMLElement>(".hpp-saved-highlight-actions")!;
			expect(toolbar.querySelector(".hpp-annotation-color")).toBeNull();
			expect(toolbar.querySelector('[aria-label="Copy text box link"]')?.textContent).toBe("Copy link");
			expect(toolbar.querySelector('[aria-label="Edit text"]')).not.toBeNull();
			expect(toolbar.querySelector(".hpp-annotation-delete")).not.toBeNull();
			toolbar.querySelector<HTMLButtonElement>('[aria-label="Copy text box link"]')!.click();
			await vi.waitFor(() => expect(copy).toHaveBeenCalledWith(document, (leaf.view as FileView).file,
				"#page=2&annotation=2079R", "Box text", undefined));
			toolbar.querySelector<HTMLButtonElement>('[aria-label="Edit text"]')!.click();
			expect(edit).toHaveBeenCalledWith(leaf, 2, "2079R");
			expect(container.querySelector(".hpp-saved-highlight-actions")).toBeNull();
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});

	it("opens a generic annotation toolbar with a plain annotation link label", async () => {
		const annotations = [{ id: "40R1", subtype: "Underline", rect: [10, 20, 40, 80], contentsObj: { str: "Underlined" }, color: [0, 0, 0] }];
		const { plugin, container, page, leaf } = fixture(annotations);
		const section = document.createElement("section");
		section.className = "underlineAnnotation";
		section.dataset.annotationId = "40R1";
		section.getBoundingClientRect = () => rect(200, 200, 100, 20);
		page.querySelector(".annotationLayer")!.append(section);
		const copy = vi.spyOn(plugin as unknown as { copyPdfHighlightLink: (...args: unknown[]) => Promise<boolean> }, "copyPdfHighlightLink").mockResolvedValue(true);
		try {
			plugin["showPdfHighlightActions"](leaf, { anchor: section, subpath: "#page=2&annotation=40R1", backlinks: [] },
				new MouseEvent("click", { bubbles: true, cancelable: true }));
			await vi.waitFor(() => expect(container.querySelector(".hpp-saved-highlight-actions")).not.toBeNull());
			const toolbar = container.querySelector<HTMLElement>(".hpp-saved-highlight-actions")!;
			expect(toolbar.querySelector(".hpp-annotation-color")).toBeNull();
			expect(toolbar.querySelector('[aria-label="Copy annotation link"]')?.textContent).toBe("Copy link");
			expect(toolbar.querySelector(".hpp-annotation-edit-text")).toBeNull();
			toolbar.querySelector<HTMLButtonElement>('[aria-label="Copy annotation link"]')!.click();
			await vi.waitFor(() => expect(copy).toHaveBeenCalledWith(document, (leaf.view as FileView).file,
				"#page=2&annotation=40R1", "Underlined", undefined));
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});
});
