import { describe, expect, it, vi } from "vitest";
import { FileSystemAdapter, type App, type TFile } from "obsidian";
import * as crypto from "node:crypto";
import { readPdfAnnotationForDelete, readPdfAnnotationForEdit, readPdfHighlightAppearance, stagedSavePdfDirectEdit } from "../src/pdf-direct-edit";

function fixture(disk: Uint8Array, loaded = disk) {
	const fs = { readFile: vi.fn().mockResolvedValue(disk) };
	const adapter = new FileSystemAdapter();
	vi.spyOn(adapter, "getFullPath").mockReturnValue("sample.pdf");
	const app = { vault: { adapter }, workspace: { getLeavesOfType: () => [] } } as unknown as App;
	const win = { require: (id: string) => id === "node:fs/promises" ? fs : id === "node:crypto" ? crypto : {}, setTimeout } as unknown as Window;
	const file = { path: "sample.pdf" } as TFile;
	const document = { getData: vi.fn().mockResolvedValue(loaded), getPage: vi.fn().mockResolvedValue({ getAnnotations: async () => [
		{ id: "2R", subtype: "Text", contentsObj: { str: "Original note" } },
		{ id: "40R1", subtype: "Text", contentsObj: { str: "Generation one" } },
		{ id: "3R", subtype: "Highlight", contentsObj: { str: "Original highlight" } },
		{ id: "4R", subtype: "Square", rect: [10, 20, 30, 40], color: [1, 2, 3], contentsObj: { str: "Rectangle note" } },
		{ id: "5R", subtype: "FreeText", rect: [10, 20, 40, 80], color: [0, 0, 0], contentsObj: { str: "Text box contents" } },
		{ id: "6R", subtype: "Ink", contentsObj: { str: "Drawing note" } },
		{ id: "7R", subtype: "Link" },
	] }) };
	return { app, win, file, document, fs };
}

describe("editing existing PDF annotation contents", () => {
	it("reads square annotation appearance and geometry for area actions", async () => {
		const { document } = fixture(Uint8Array.from([1, 2, 3]));
		await expect(readPdfHighlightAppearance(document, 1, "4R")).resolves.toMatchObject({
			color: [1, 2, 3], contents: "Rectangle note", subtype: "Square", rect: [10, 20, 30, 40],
		});
	});

	it("reads text box appearance and geometry for text box actions", async () => {
		const { document } = fixture(Uint8Array.from([1, 2, 3]));
		await expect(readPdfHighlightAppearance(document, 1, "5R")).resolves.toMatchObject({
			color: [0, 0, 0], contents: "Text box contents", subtype: "FreeText", rect: [10, 20, 40, 80],
		});
	});

	it.each([["2R", "Original note"], ["3R", "Original highlight"], ["4R", "Rectangle note"], ["40R1", "Generation one"], ["6R", "Drawing note"]])("reads actual contents for %s", async (id, contents) => {
		const { app, win, file, document } = fixture(Uint8Array.from([1, 2, 3]));
		expect(await readPdfAnnotationForEdit(app, win, file, document, 1, id)).toEqual({ contents, expectedHash: crypto.createHash("sha256").update(Uint8Array.from([1, 2, 3])).digest("hex") });
	});
	it("refuses stale viewer data, unsupported annotations and missing IDs", async () => {
		const stale = fixture(Uint8Array.from([1]), Uint8Array.from([2]));
		await expect(readPdfAnnotationForEdit(stale.app, stale.win, stale.file, stale.document, 1, "2R")).rejects.toThrow("changed");
		const current = fixture(Uint8Array.from([1]));
		await expect(readPdfAnnotationForEdit(current.app, current.win, current.file, current.document, 1, "7R")).rejects.toThrow("not supported");
		expect(await readPdfAnnotationForDelete(current.app, current.win, current.file, current.document, 1, "6R")).toEqual({ expectedHash: crypto.createHash("sha256").update(Uint8Array.from([1])).digest("hex") });
		expect(await readPdfAnnotationForDelete(current.app, current.win, current.file, current.document, 1, "5R")).toEqual({ expectedHash: crypto.createHash("sha256").update(Uint8Array.from([1])).digest("hex") });
		await expect(readPdfAnnotationForDelete(current.app, current.win, current.file, current.document, 1, "7R").then(() => "unsupported deletion accepted")).rejects.toThrow("not supported");
		await expect(readPdfAnnotationForEdit(current.app, current.win, current.file, current.document, 1, "5R")).rejects.toThrow("not supported");
		await expect(readPdfAnnotationForEdit(current.app, current.win, current.file, current.document, 1, "99R")).rejects.toThrow("no longer");
	});
	it("refuses to overwrite a PDF changed while the editor was open", async () => {
		const { app, win, file } = fixture(Uint8Array.from([8]));
		const result = await stagedSavePdfDirectEdit(app, win, file, { kind: "edit", id: "2R", contents: "New", expectedHash: "old" });
		expect(result).toMatchObject({ kind: "failed", error: expect.stringContaining("changed") });
	});
});
