import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { App, FileView, type WorkspaceLeaf } from "obsidian";
import { MockMenu, MockNotice } from "commons/testing/obsidian-mock";
import HtmlPlusPlusPlugin, { DEFAULT_SETTINGS } from "../src/main";
import { readPdfAnnotationForDelete, readPdfAnnotationForEdit } from "../src/pdf-direct-edit";
import { confirmPdfAnnotationDeletion, requestPdfNote } from "../src/view/pdf-note-modal";

vi.mock("../src/pdf-direct-edit", async (importOriginal) => ({
	...await importOriginal<typeof import("../src/pdf-direct-edit")>(),
	readPdfAnnotationForEdit: vi.fn(),
	readPdfAnnotationForDelete: vi.fn(),
}));
vi.mock("../src/view/pdf-note-modal", () => ({ requestPdfNote: vi.fn(), confirmPdfAnnotationDeletion: vi.fn() }));
vi.mock("commons/workspace", async (importOriginal) => ({
	...await importOriginal<typeof import("commons/workspace")>(),
	focusLeafAndWindow: vi.fn(),
}));

function fixture(doc: Document = document, subtype = "Highlight") {
	const app = new App();
	const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as never);
	plugin.settings = { ...DEFAULT_SETTINGS, pdfDirectEditing: true };
	const container = doc.createElement("div");
	const view = Object.create(FileView.prototype) as FileView & { pdfViewer: unknown };
	Object.defineProperties(view, {
		containerEl: { value: container }, contentEl: { value: container },
		file: { value: { path: "test.pdf" }, writable: true },
		pdfViewer: { value: { currentScale: 1, pdfDocument: { numPages: 1, getPage: async () => ({ getAnnotations: async () => [{ id: "40R1", subtype, rect: [10, 20, 30, 40], color: Uint8Array.from([255, 255, 124]) }] }) } } },
	});
	const leaf = { view } as unknown as WorkspaceLeaf;
	return { plugin, container, view, leaf };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
	MockMenu.last = null;
	MockNotice.notices.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("existing PDF annotation actions", () => {
	it.each(["textAnnotation"])("opens a %s context menu with edit and delete", (className) => {
		const { plugin, container, leaf, view } = fixture();
		container.innerHTML = `<div class="page" data-page-number="2"><section class="${className}" data-annotation-id="40R1"><span></span></section></div>`;
		const edit = vi.spyOn(plugin as unknown as { editPdfAnnotationContents: (...args: unknown[]) => Promise<void> }, "editPdfAnnotationContents").mockResolvedValue(undefined);
		const dispose = plugin["installPdfRectangleAction"](leaf, view);
		try {
			container.querySelector("section span")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
			(MockMenu.last as { items: Array<{ title: string; click: () => void }> } | null)?.items.find((item) => item.title === "Edit PDF annotation contents")?.click();
			expect(edit).toHaveBeenCalledWith(leaf, 2, "40R1");
			expect((MockMenu.last as { items: Array<{ title: string }> } | null)?.items.some((item) => item.title === "Delete PDF annotation")).toBe(true);
		} finally { dispose?.(); }
	});
	it("copies an existing square as a PDF++ crop using the current annotation bounds", async () => {
		const { plugin, container, leaf } = fixture(document, "Square");
		const generate = vi.fn((_file: unknown, _source: string, subpath: string) => `[[test.pdf${subpath}]]`);
		Reflect.set(plugin.app, "fileManager", { generateMarkdownLink: generate });
		const output = vi.spyOn(plugin as unknown as { outputPdfLink: (...args: unknown[]) => Promise<boolean> }, "outputPdfLink").mockResolvedValue(true);
		const anchor = container.createEl("section", { cls: "squareAnnotation" });
		try {
			plugin["showPdfHighlightActions"](leaf, { anchor, subpath: "#page=2&annotation=40R1", backlinks: [] },
				new MouseEvent("contextmenu", { bubbles: true }));
			await vi.waitFor(() => expect(MockMenu.last, JSON.stringify(MockNotice.notices)).not.toBeNull(), { timeout: 500 });
			const items = (MockMenu.last as unknown as { items: Array<{ title: string; click: () => void }> }).items;
			const copy = items.find((item) => item.title === "Copy area link");
			expect(copy).toBeDefined();
			expect(items.some((item) => item.title === "Copy text")).toBe(false);
			copy!.click();
			expect(generate).toHaveBeenCalledWith((leaf.view as FileView).file, "", "#page=2&rect=10,20,30,40&annotation=40R1&color=yellow");
			expect(output).toHaveBeenCalledWith(document, "![[test.pdf#page=2&rect=10,20,30,40&annotation=40R1&color=yellow]]", "rectangle");
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});
	it("opens the square annotation action menu and deletes through the guarded action", async () => {
		const { plugin, container, leaf } = fixture(document, "Square");
		const anchor = container.createEl("section", { cls: "squareAnnotation" });
		const remove = vi.spyOn(plugin as unknown as { deletePdfAnnotation: (...args: unknown[]) => Promise<void> }, "deletePdfAnnotation").mockResolvedValue(undefined);
		try {
			expect(plugin["showPdfHighlightActions"](leaf, { anchor, subpath: "#page=2&annotation=40R1", backlinks: [] },
				new MouseEvent("contextmenu", { bubbles: true }))).toBe(true);
			await vi.waitFor(() => expect(MockMenu.last, JSON.stringify(MockNotice.notices)).not.toBeNull(), { timeout: 500 });
			const items = (MockMenu.last as unknown as { items: Array<{ title: string; click: () => void }> }).items;
			const deletion = items.find((item) => item.title === "Delete area");
			expect(deletion).toBeDefined();
			deletion!.click();
			expect(remove).toHaveBeenCalledWith(leaf, 2, "40R1");
		} finally { plugin["dismissPdfHighlightActions"]?.(); }
	});
	it("routes highlight annotation editing through the saved-highlight menu", async () => {
		const { plugin, container, leaf } = fixture();
		const anchor = container.createEl("section", { cls: "highlightAnnotation" });
		const edit = vi.spyOn(plugin as unknown as { openPdfHighlightNote: (...args: unknown[]) => Promise<void> }, "openPdfHighlightNote").mockResolvedValue(undefined);
		const handled = plugin["showPdfHighlightActions"](leaf, { anchor, subpath: "#page=2&annotation=40R1", backlinks: [] }, new MouseEvent("contextmenu", { bubbles: true }));
		expect(handled).toBe(true);
		await vi.waitFor(() => expect(MockMenu.last).not.toBeNull());
		(MockMenu.last as { items: Array<{ title: string; click: () => void }> } | null)?.items.find((item) => item.title === "Add note")?.click();
		expect(edit).toHaveBeenCalledWith(leaf, 2, "40R1", false, "yellow");
	});
	it.each([["main", false], ["pop-out", false], ["main", true], ["pop-out", true]] as const)("preserves shared PDF highlight actions through zoom in the %s document (PDF++: %s)", async (kind, pdfPlus) => {
		const doc = kind === "main" ? document : document.implementation.createHTMLDocument("pop-out");
		if (kind === "pop-out") Object.defineProperty(doc, "defaultView", { value: window });
		const { plugin, container, leaf } = fixture(doc);
		const styles = doc.createElement("style");
		styles.textContent = readFileSync("styles.css", "utf8");
		doc.head.append(styles);
		container.innerHTML = `${pdfPlus ? '<div class="pdf-toolbar"><div class="pdf-toolbar-left"><button aria-label="Zoom in"></button><button aria-label="Zoom out"></button></div></div>' : '<div class="hpp-pdf-native-zoom"><button aria-label="Zoom in"></button><button aria-label="Zoom out"></button></div>'}<div class="pdf-viewer-container"><div class="page" data-page-number="2"><div class="annotationLayer"><section class="highlightAnnotation" data-annotation-id="40R1"></section><div class="popupWrapper" data-annotation-id="40R1"></div><div class="popupWrapper" data-annotation-id="note"></div></div></div></div>`;
		doc.body.append(container);
		const anchor = container.querySelector<HTMLElement>("section.highlightAnnotation")!;
		const show = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "show");
		Object.defineProperty(HTMLElement.prototype, "show", { configurable: true, value(this: HTMLElement) { this.style.display = ""; } });
		try {
			const handled = plugin["showPdfHighlightActions"](leaf, { anchor, subpath: "#page=2&annotation=40R1", backlinks: [] }, new MouseEvent("click", { bubbles: true }));
			expect(handled).toBe(true);
			await vi.waitFor(() => expect(container.querySelector(".hpp-saved-highlight-actions"), JSON.stringify(MockNotice.notices)).not.toBeNull());
			container.querySelector('[aria-label="Zoom in"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
			expect(container.classList.contains("hpp-pdf-highlight-actions-open"), "zoom must preserve shared PDF actions like HTML").toBe(true);
			container.querySelector('[aria-label="Zoom out"]')!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
			expect(container.classList.contains("hpp-pdf-highlight-actions-open"), "zoom out must preserve shared PDF actions like HTML").toBe(true);
			container.querySelector(".pdf-viewer-container")!.dispatchEvent(new Event("scroll"));
			expect(container.classList.contains("hpp-pdf-highlight-actions-open"), "zoom scrolling must preserve shared PDF actions").toBe(true);
			await new Promise((resolve) => setTimeout(resolve, 0));
			const replacement = doc.createElement("section");
			replacement.className = "highlightAnnotation";
			replacement.dataset.annotationId = "40R1";
			const rect = new DOMRect(100, 200, 30, 10);
			replacement.getClientRects = () => Object.assign([rect], { item: (index: number) => index === 0 ? rect : null });
			anchor.replaceWith(replacement);
			const newPopup = doc.createElement("div");
			newPopup.className = "popupWrapper";
			newPopup.dataset.annotationId = "40R1";
			replacement.parentElement!.append(newPopup);
			await vi.waitFor(() => expect(newPopup.isConnected, "a regenerated popup for the selected highlight is removed").toBe(false));
			await vi.waitFor(() => expect(doc.querySelector("style[data-hpp-selected-region-style]")?.textContent ?? "",
				"the outline must follow the re-rendered annotation").toContain("left: 97px"));
			expect(container.querySelector('.popupWrapper[data-annotation-id="40R1"]'), "zoom must not reveal the old highlight popup").toBeNull();
			expect(container.querySelector('.popupWrapper[data-annotation-id="note"]'), "unrelated annotation popups remain intact").not.toBeNull();
			if (kind === "main") expect(window.getComputedStyle(container.querySelector('.popupWrapper[data-annotation-id="note"]')!).display, "unrelated annotation popups remain visible").not.toBe("none");
			doc.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
			expect(container.classList.contains("hpp-pdf-highlight-actions-open"), "an unrelated click must dismiss the actions").toBe(false);
		} finally {
			if (show) Object.defineProperty(HTMLElement.prototype, "show", show);
			else Reflect.deleteProperty(HTMLElement.prototype, "show");
			plugin["dismissPdfHighlightActions"]?.();
			styles.remove();
			container.remove();
		}
	});
	it("uses the same toolbar and menu renderers for HTML and PDF", () => {
		for (const file of ["src/main.ts", "src/view/html-view.ts"]) {
			const source = readFileSync(file, "utf8");
			expect(source).toMatch(/import \{[^}]*showHighlightMenu[^}]*showHighlightToolbar[^}]*\} from "[^"]*highlight-actions"/);
			expect(source).toMatch(/showHighlightMenu\(/);
			expect(source).toMatch(/showHighlightToolbar\(/);
		}
	});
	it("uses the same selected-highlight region for HTML and PDF", () => {
		for (const file of ["src/main.ts", "src/view/html-view.ts"]) {
			const source = readFileSync(file, "utf8");
			expect(source).toMatch(/import \{[^}]*drawSelectedHighlightRegion[^}]*\} from "[^"]*highlight-region"/);
			expect(source).toMatch(/drawSelectedHighlightRegion\(/);
		}
	});
	it("recolors through a revision-guarded PDF mutation", async () => {
		const { plugin, leaf } = fixture();
		vi.mocked(readPdfAnnotationForDelete).mockResolvedValue({ expectedHash: "hash" });
		const save = vi.spyOn(plugin as unknown as { savePdfDirectMutation: (...args: unknown[]) => Promise<null> }, "savePdfDirectMutation").mockResolvedValue(null);
		await plugin["recolorPdfHighlight"](leaf, 1, "40R1", "blue");
		expect(save).toHaveBeenCalledWith((leaf.view as FileView).file, document,
			{ kind: "recolor", id: "40R1", color: [149 / 255, 208 / 255, 1], expectedHash: "hash" });
	});
	it("saves changed contents with the snapshot revision and skips cancellation", async () => {
		const { plugin, leaf } = fixture();
		vi.mocked(readPdfAnnotationForEdit).mockResolvedValue({ contents: "Before", expectedHash: "hash" });
		vi.mocked(requestPdfNote).mockResolvedValueOnce("After").mockResolvedValueOnce(null);
		const save = vi.spyOn(plugin as unknown as { savePdfDirectMutation: (...args: unknown[]) => Promise<null> }, "savePdfDirectMutation").mockResolvedValue(null);
		await plugin["editPdfAnnotationContents"](leaf, 1, "40R1");
		expect(requestPdfNote).toHaveBeenCalledWith(plugin.app, document, "Before");
		expect(save).toHaveBeenCalledWith((leaf.view as FileView).file, document, { kind: "edit", id: "40R1", contents: "After", expectedHash: "hash" });
		await plugin["editPdfAnnotationContents"](leaf, 1, "40R1");
		expect(save).toHaveBeenCalledTimes(1);
	});
	it("only deletes after confirmation and preserves the revision guard", async () => {
		const { plugin, leaf } = fixture();
		vi.mocked(readPdfAnnotationForDelete).mockResolvedValue({ expectedHash: "hash" });
		vi.mocked(confirmPdfAnnotationDeletion).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const save = vi.spyOn(plugin as unknown as { savePdfDirectMutation: (...args: unknown[]) => Promise<null> }, "savePdfDirectMutation").mockResolvedValue(null);
		await plugin["deletePdfAnnotation"](leaf, 1, "40R1");
		expect(save).not.toHaveBeenCalled();
		await plugin["deletePdfAnnotation"](leaf, 1, "40R1");
		expect(save).toHaveBeenCalledWith((leaf.view as FileView).file, document, { kind: "delete", id: "40R1", expectedHash: "hash" });
	});
	it("does not save after the displayed PDF changes", async () => {
		const { plugin, leaf, view } = fixture();
		vi.mocked(readPdfAnnotationForEdit).mockResolvedValue({ contents: "Before", expectedHash: "hash" });
		vi.mocked(requestPdfNote).mockImplementation(async () => { view.file = { path: "other.pdf" } as typeof view.file; return "After"; });
		const save = vi.spyOn(plugin as unknown as { savePdfDirectMutation: (...args: unknown[]) => Promise<null> }, "savePdfDirectMutation");
		await plugin["editPdfAnnotationContents"](leaf, 1, "40R1");
		expect(save).not.toHaveBeenCalled();
		expect(MockNotice.notices.at(-1)?.message).toContain("PDF changed");
	});
});
