import { afterEach, describe, expect, it, vi } from "vitest";
import { App, FileSystemAdapter, FileView, Platform, type TFile } from "obsidian";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import type { PathLike } from "node:fs";
import * as writer from "commons/pdf/direct-edit";
import { PdfEditHistory } from "../src/view/pdf-edit-history";
import { MockNotice } from "commons/testing/obsidian-mock";
import HtmlPlusPlusPlugin from "../src/main";
import * as crypto from "node:crypto";
import * as path from "node:path";
import { allowPdfLoadedRevision, installPdfInkReloadGuard, offerPdfRecovery, listPdfRecoveryCandidates, refreshOpenPdfViews, recoverPdfCandidate, offerPdfDirectEditSaveAs, pdfHistoryAvailable, readPdfAnnotationForDelete, readPdfAnnotationForEdit, readPdfAnnotationForFreeTextEdit, readPdfLoadedRevision, restorePdfDirectEdit, stagedSavePdfDirectEdit, type PdfDirectEditMutation } from "../src/pdf-direct-edit";

vi.mock("commons/pdf/direct-edit", () => ({
	preflightPdfDirectEdit: vi.fn(async () => ({ ok: true })),
	createPdfTextNote: async (before: Uint8Array) => ({ bytes: Uint8Array.from([...before, 45, 49]), id: "1R" }),
	deletePdfAnnotation: vi.fn(async (before: Uint8Array) => Uint8Array.from([...before, ...new TextEncoder().encode("-delete")])),
	updatePdfNote: vi.fn(async (before: Uint8Array) => Uint8Array.from([...before, ...new TextEncoder().encode("-note")])),
	deletePdfNote: vi.fn(async (before: Uint8Array) => Uint8Array.from([...before, ...new TextEncoder().encode("-unnote")])),
	recolorPdfHighlight: vi.fn(async (before: Uint8Array) => Uint8Array.from([...before, ...new TextEncoder().encode("-recolor")])),
	editPdfAnnotationContents: async (before: Uint8Array, _id: string, contents: string) =>
		Uint8Array.from([...before, ...new TextEncoder().encode(`|${contents}`)]),
	editPdfFreeText: vi.fn(async (before: Uint8Array, _id: string, contents: string) =>
		Uint8Array.from([...before, ...new TextEncoder().encode(`|ft:${contents}`)])),
	readPdfFreeTextInfo: vi.fn(async (_bytes: Uint8Array, id: string) => ({ id, contents: "Box text", rect: [10, 20, 40, 80], fontSize: 6, color: [0, 0, 0] })),
}));

const fixtures: string[] = [];
afterEach(async () => {
	const names = await readdir(process.cwd());
	for (const basename of fixtures.splice(0)) {
		for (const name of names.filter((entry) => entry === `${basename}.pdf` || entry.startsWith(`${basename} copy`) || entry.startsWith(`.${basename}.pdf.html-plus-plus-`))) {
			await rm(path.join(process.cwd(), name), { force: true });
		}
	}
});

async function fixture() {
	const root = process.cwd();
	const basename = "hpp-pdf-history-" + crypto.randomBytes(16).toString("hex");
	const fullPath = path.join(root, `${basename}.pdf`);
	await writeFile(fullPath, "original", { flag: "wx" });
	fixtures.push(basename);
	const file = { path: `${basename}.pdf`, basename, extension: "pdf" } as TFile;
	const adapter = new FileSystemAdapter();
	vi.spyOn(adapter, "getFullPath").mockReturnValue(fullPath);
	const app = {
		vault: { adapter },
		workspace: { getLeavesOfType: () => [] },
	} as unknown as App;
	const win = { require: (name: string) => {
		if (name === "node:fs/promises") return fs;
		if (name === "node:crypto") return crypto;
		if (name === "node:path") return path;
		throw new Error(`unexpected module ${name}`);
	}, setTimeout } as unknown as Window;
	return { root, fullPath, file, app, win };
}

const note = (content = "original"): PdfDirectEditMutation => ({ kind: "note", options: { page: 1, point: [1, 1], contents: "note" }, expectedHash: crypto.createHash("sha256").update(content).digest("hex") });

it("skips only known ink revisions and restores the native PDF load handler", async () => {
	const { fullPath, file, app, win } = await fixture();
	const pdf = { numPages: 1 };
	const load = vi.fn(async () => {});
	const view = Object.create(FileView.prototype) as FileView;
	Object.defineProperties(view, {
		file: { value: file },
		containerEl: { value: document.createElement("div") },
		pdfViewer: { value: { currentScale: 1, pdfDocument: pdf } },
		onLoadFile: { configurable: true, writable: true, value: load },
	});
	allowPdfLoadedRevision(pdf, crypto.createHash("sha256").update("original").digest("hex"));
	const release = installPdfInkReloadGuard(app, win, view);
	try {
		await view.onLoadFile(file);
		expect(load).not.toHaveBeenCalled();
		await writeFile(fullPath, "new ink");
		allowPdfLoadedRevision(pdf, crypto.createHash("sha256").update("new ink").digest("hex"));
		await view.onLoadFile(file);
		expect(load).not.toHaveBeenCalled();
		await writeFile(fullPath, "original");
		await view.onLoadFile(file);
		expect(load, "a known older ink revision is still an external change").toHaveBeenCalledExactlyOnceWith(file);
		await writeFile(fullPath, "external change");
		await view.onLoadFile(file);
		expect(load).toHaveBeenCalledTimes(2);
	} finally {
		release();
	}
	expect(view.onLoadFile).toBe(load);
});

it("refreshes open PDF views without taking focus from the field being typed in", async () => {
	const container = document.createElement("div");
	const typing = document.createElement("textarea");
	const viewer = document.createElement("div");
	viewer.className = "pdf-viewer-container";
	viewer.tabIndex = -1;
	container.append(viewer);
	document.body.append(container, typing);
	const file = { path: "typing.pdf" } as TFile;
	const view = Object.create(FileView.prototype) as FileView;
	Object.defineProperties(view, { file: { value: file }, containerEl: { value: container } });
	let during = (): void => {};
	const openFile = vi.fn(async (_file: TFile, _state: { active?: boolean }) => during());
	const leaf = { view, openFile, getViewState: () => ({ type: "pdf", active: true }) };
	const app = { workspace: { getLeavesOfType: () => [leaf] } } as unknown as App;
	try {
		viewer.focus();
		during = () => typing.focus();
		await refreshOpenPdfViews(app, file);
		expect(openFile.mock.calls[0][1].active).toBe(false);
		expect(document.activeElement).toBe(typing);

		// A reload that drops the viewer's own focus gives it back.
		viewer.focus();
		during = () => viewer.blur();
		await refreshOpenPdfViews(app, file);
		expect(document.activeElement).toBe(viewer);
	} finally {
		container.remove();
		typing.remove();
	}
});

describe("PDF crash recovery", () => {
	it("copies staged candidates without modifying them or overwriting an existing copy", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		const name = `.${file.basename}.pdf.html-plus-plus-${"a".repeat(32)}.ready`;
		const candidate = path.join(root, name);
		const unrelated = path.join(root, `.${file.basename}.pdf.html-plus-plus-${"b".repeat(32)}.tmp`);
		await writeFile(candidate, "recoverable", { flag: "wx" });
		await writeFile(unrelated, "live writer", { flag: "wx" });
		await writeFile(path.join(root, `${file.basename} copy.pdf`), "existing", { flag: "wx" });
		const candidates = await listPdfRecoveryCandidates(app, win, file);
		expect(candidates.map((item) => item.name).sort()).toEqual([name, path.basename(unrelated)].sort());
		expect(await recoverPdfCandidate(app, win, file, name)).toBe(`${file.basename} copy 2.pdf`);
		expect(await readFile(path.join(root, `${file.basename} copy 2.pdf`), "utf8")).toBe("recoverable");
		expect(await readFile(candidate, "utf8")).toBe("recoverable");
		expect(await readFile(unrelated, "utf8")).toBe("live writer");
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect(await readFile(path.join(root, `${file.basename} copy.pdf`), "utf8")).toBe("existing");
	});

	it("does not disturb a live edit while recovering its staged snapshot", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		let release = (): void => {};
		let entered = (): void => {};
		const paused = new Promise<void>((resolve) => { release = resolve; });
		const renaming = new Promise<void>((resolve) => { entered = resolve; });
		const wrappedFs = { ...fs, rename: async (from: PathLike, to: PathLike) => {
			entered();
			await paused;
			return fs.rename(from, to);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const operation = stagedSavePdfDirectEdit(app, win, file, note());
		await renaming;
		try {
			const stages = await listPdfRecoveryCandidates(app, win, file);
			expect(stages).toHaveLength(2);
			const ready = stages.find((stage) => stage.complete)!;
			expect(await recoverPdfCandidate(app, win, file, ready.name)).toBe(`${file.basename} copy.pdf`);
			for (const stage of stages) expect(await readFile(path.join(root, stage.name), "utf8")).toBe("original-1");
			expect(await readFile(fullPath, "utf8")).toBe("original");
		} finally { release(); }
		expect((await operation).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original-1");
		expect(await readFile(path.join(root, `${file.basename} copy.pdf`), "utf8")).toBe("original-1");
	});

	it("registers recovery for the focused PDF without requiring direct editing", async () => {
		const app = new App();
		Object.defineProperty(app, "viewRegistry", { configurable: true, value: { getTypeByExtension: () => undefined } });
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus", name: "HTML++" } as never);
		await plugin.onload();
		const leaf = app.workspace.getLeaf("tab");
		const container = document.createElement("div");
		const view = Object.create(FileView.prototype) as FileView;
		Object.defineProperties(view, {
			containerEl: { value: container },
			file: { value: { path: "sample.pdf" } },
			getViewType: { value: () => "pdf" },
		});
		Object.defineProperty(leaf, "containerEl", { configurable: true, value: container });
		leaf.view = view;
		app.workspace.setActiveLeaf(leaf);
		const commands = (plugin as unknown as { commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }> }).commands;
		const command = commands.find((item) => item.id === "recover-staged-pdf");
		try {
			vi.stubGlobal("activeWindow", window);
			expect(command?.checkCallback?.(true)).toBe(true);
			vi.stubGlobal("activeWindow", { closed: false });
			expect(command?.checkCallback?.(true)).toBe(false);
		} finally { vi.unstubAllGlobals(); }
	});

	it("offers an explicit recovery choice and reports the saved copy", async () => {
		const { root, file, app, win } = await fixture();
		const name = `.${file.basename}.pdf.html-plus-plus-${"c".repeat(32)}.ready`;
		await writeFile(path.join(root, name), "candidate", { flag: "wx" });
		const elements = new WeakMap<object, HTMLElement>();
		Object.defineProperty(MockNotice.prototype, "messageEl", { configurable: true, get() {
			let element = elements.get(this);
			if (!element) { element = document.createElement("div"); elements.set(this, element); }
			return element;
		} });
		MockNotice.notices.length = 0;
		try {
			await offerPdfRecovery(app, win, file);
			const notice = MockNotice.notices[0];
			expect(notice.message).toContain("live edit");
			const button = elements.get(notice)!.querySelector("button")!;
			expect(button.textContent).toContain("Recover completed stage");
			button.click();
			await vi.waitFor(() => expect(MockNotice.notices.some((item: { message: unknown }) => String(item.message).includes("recovered a PDF copy"))).toBe(true));
			expect(await readFile(path.join(root, `${file.basename} copy.pdf`), "utf8")).toBe("candidate");
			expect(await readFile(path.join(root, name), "utf8")).toBe("candidate");
			elements.get(notice)!.querySelectorAll("button")[1].click();
			expect(notice.hidden).toBe(true);
		} finally {
			delete (MockNotice.prototype as unknown as { messageEl?: HTMLElement }).messageEl;
			MockNotice.notices.length = 0;
		}
	});

	it.each(["EPERM", "EACCES", "ENOTSUP"])("uses an unverified stage when hard links return %s", async (linkCode) => {
		const { root, fullPath, file, app, win } = await fixture();
		const wrappedFs = { ...fs,
			link: async () => { throw Object.assign(new Error("links unavailable"), { code: linkCode }); },
		};
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		MockNotice.notices.length = 0;
		const result = await stagedSavePdfDirectEdit(app, win, file, note());
		expect(result.kind).toBe("saved");
		expect(MockNotice.notices.some((item: { message: unknown }) => String(item.message).includes("unverified"))).toBe(true);
		expect(await readFile(fullPath, "utf8")).toBe("original-1");
		expect(await listPdfRecoveryCandidates(app, win, file)).toEqual([]);
	});

	it.each(["EPERM", "EACCES", "ENOTSUP"])("preserves the fallback when rename is denied after link returns %s", async (linkCode) => {
		const { root, fullPath, file, app, win } = await fixture();
		const wrappedFs = { ...fs,
			link: async () => { throw Object.assign(new Error("links unavailable"), { code: linkCode }); },
			rename: async () => { throw Object.assign(new Error("rename permission denied"), { code: "EACCES" }); },
		};
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const result = await stagedSavePdfDirectEdit(app, win, file, note());
		expect(result).toMatchObject({ kind: "failed", error: expect.stringContaining("rename permission denied") });
		expect(await readFile(fullPath, "utf8")).toBe("original");
		const candidates = await listPdfRecoveryCandidates(app, win, file);
		expect(candidates).toHaveLength(1);
		expect(candidates[0].complete).toBe(false);
		expect(await readFile(path.join(root, candidates[0].name), "utf8")).toBe("original-1");
	});

	it("retains an unverified fallback after a conflict without touching another stage", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		const foreign = `.${file.basename}.pdf.html-plus-plus-${"e".repeat(32)}.ready`;
		await writeFile(path.join(root, foreign), "other operation", { flag: "wx" });
		const wrappedFs = { ...fs, link: async () => {
			await writeFile(fullPath, "external edit");
			throw Object.assign(new Error("links unsupported"), { code: "EOPNOTSUPP" });
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("conflict");
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect(await readFile(path.join(root, foreign), "utf8")).toBe("other operation");
		const stages = await listPdfRecoveryCandidates(app, win, file);
		const fallback = stages.find((stage) => !stage.complete);
		expect(fallback).toBeDefined();
		expect(await readFile(path.join(root, fallback!.name), "utf8")).toBe("original-1");
		expect(stages.filter((stage) => stage.complete).map((stage) => stage.name)).toEqual([foreign]);
	});

	it("keeps an unverified stage and does not delete a colliding ready file", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		let foreignPath = "";
		const wrappedFs = { ...fs, link: async (_from: PathLike, to: PathLike) => {
			foreignPath = String(to);
			await writeFile(foreignPath, "another operation", { flag: "wx" });
			throw Object.assign(new Error("exists"), { code: "EEXIST" });
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("failed");
		expect(await readFile(foreignPath, "utf8")).toBe("another operation");
		const unverified = (await listPdfRecoveryCandidates(app, win, file)).find((candidate) => !candidate.complete);
		expect(unverified).toBeDefined();
		expect(await readFile(path.join(root, unverified!.name), "utf8")).toBe("original-1");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});

	it("syncs the PDF directory before and after replacement", async () => {
		const { root, file, app, win } = await fixture();
		const events: string[] = [];
		const wrappedFs = {
			...fs,
			open: async (name: PathLike, flags: string) => {
				if (String(name) === root && flags === "r") return { sync: async () => { events.push("directory-sync"); }, close: async () => {} };
				return fs.open(name, flags);
			},
			link: async (from: PathLike, to: PathLike) => { await fs.link(from, to); events.push("ready"); },
			rename: async (from: PathLike, to: PathLike) => { await fs.rename(from, to); events.push("rename"); },
			unlink: async (name: PathLike) => { if (String(name).endsWith(".ready")) events.push("cleanup"); await fs.unlink(name); },
		};
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const wasWindows = Platform.isWin;
		Platform.isWin = false;
		try {
			expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
			expect(events).toEqual(["ready", "directory-sync", "rename", "directory-sync", "cleanup"]);
		} finally { Platform.isWin = wasWindows; }
	});

	it("reports a failed post-rename sync and preserves the completed recovery stage", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
		let syncCount = 0;
		const wrappedFs = { ...fs, open: async (name: PathLike, flags: string) => {
			if (String(name) === root && flags === "r") return { sync: async () => { if (++syncCount === 2) throw new Error("directory sync failed"); }, close: async () => {} };
			return fs.open(name, flags);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const wasWindows = Platform.isWin;
		Platform.isWin = false;
		try {
			expect(await stagedSavePdfDirectEdit(app, win, file, note("original-1"))).toMatchObject({ kind: "failed", error: expect.stringContaining("directory sync failed") });
			const candidates = await listPdfRecoveryCandidates(app, win, file);
			expect(candidates).toHaveLength(1);
			expect(candidates[0].complete).toBe(true);
			expect(await readFile(path.join(root, candidates[0].name), "utf8")).toBe("original-1-1");
			expect(await readFile(fullPath, "utf8")).toBe("original-1-1");
			expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
		} finally { Platform.isWin = wasWindows; }
	});

	it("preserves a partial stage when the filesystem cannot sync it", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		const wrappedFs = { ...fs, open: async (name: PathLike, flags: string) => {
			const handle = await fs.open(name, flags);
			return { writeFile: handle.writeFile.bind(handle), close: handle.close.bind(handle), sync: async () => { throw new Error("sync failed"); } };
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect(await stagedSavePdfDirectEdit(app, win, file, note())).toMatchObject({ kind: "failed", error: expect.stringContaining("sync failed") });
		const candidates = await listPdfRecoveryCandidates(app, win, file);
		expect(candidates).toHaveLength(1);
		expect(candidates[0].complete).toBe(false);
		expect(await readFile(path.join(root, candidates[0].name), "utf8")).toBe("original-1");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});

	it("keeps the recovery source when publishing a copy fails", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		const name = `.${file.basename}.pdf.html-plus-plus-${"d".repeat(32)}.ready`;
		await writeFile(path.join(root, name), "candidate", { flag: "wx" });
		const wrappedFs = { ...fs, link: async () => { throw Object.assign(new Error("no hard links"), { code: "EPERM" }); } };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (module) => module === "node:fs/promises" ? wrappedFs : requireModule(module);
		await expect(recoverPdfCandidate(app, win, file, name)).rejects.toThrow("no hard links");
		expect(await readFile(path.join(root, name), "utf8")).toBe("candidate");
		expect(await readFile(fullPath, "utf8")).toBe("original");
		await expect(recoverPdfCandidate(app, win, file, "../other.pdf")).rejects.toThrow("Invalid PDF recovery candidate");
	});

	it("retains a verified staged revision after a publish failure", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		const wrappedFs = { ...fs, rename: async () => { throw Object.assign(new Error("device failed"), { code: "EIO" }); } };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) => name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("failed");
		const candidates = await listPdfRecoveryCandidates(app, win, file);
		expect(candidates).toHaveLength(1);
		expect(candidates[0].complete).toBe(true);
		expect(await readFile(path.join(root, candidates[0].name), "utf8")).toBe("original-1");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});
});

describe("PDF staged history", () => {
	it("persists an edit, undo and redo as exact bytes", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original-1");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect(pdfHistoryAvailable(win, file, "redo")).toBe(true);
		expect((await restorePdfDirectEdit(app, win, file, "redo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original-1");
		expect((await readdir(root)).filter((name) => name.includes(file.basename))).toEqual([`${file.basename}.pdf`]);
	});


	it("does not give a replacement file the old file's undo history", async () => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		const replacement = { ...file } as TFile;
		expect(replacement).not.toBe(file);
		expect(pdfHistoryAvailable(win, replacement, "undo")).toBe(false);
		expect(await restorePdfDirectEdit(app, win, replacement, "undo")).toMatchObject({ kind: "failed" });
		expect(await readFile(fullPath, "utf8")).toBe("original-1");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
	});

	it("retains undo history when the same file is renamed", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		const basename = `${file.basename}-renamed`;
		const renamedPath = path.join(root, `${basename}.pdf`);
		await fs.rename(fullPath, renamedPath);
		fixtures.push(basename);
		file.path = `${basename}.pdf`;
		file.basename = basename;
		vi.mocked((app.vault.adapter as FileSystemAdapter).getFullPath).mockReturnValue(renamedPath);
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(renamedPath, "utf8")).toBe("original");
	});

	it("refuses an external change while retrying a locked rename", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		let attempted = false;
		const wrappedFs = { ...fs, rename: async (from: PathLike, to: PathLike) => {
			if (!attempted) {
				attempted = true;
				await writeFile(fullPath, "external edit");
				throw Object.assign(new Error("locked"), { code: "EPERM" });
			}
			return fs.rename(from, to);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("conflict");
		expect(attempted).toBe(true);
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect((await listPdfRecoveryCandidates(app, win, file)).filter((candidate) => candidate.complete)).toHaveLength(1);
	});


	it("saves a conflict copy without overwriting an existing copy", async () => {
		const { root, file, app, win } = await fixture();
		await writeFile(path.join(root, `${file.basename} copy.pdf`), "existing");
		await offerPdfDirectEditSaveAs(app, win, file, new TextEncoder().encode("candidate"));
		expect(await readFile(path.join(root, `${file.basename} copy.pdf`), "utf8")).toBe("existing");
		expect(await readFile(path.join(root, `${file.basename} copy 2.pdf`), "utf8")).toBe("candidate");
		expect((await readdir(root)).filter((name) => name.includes(file.basename)).sort()).toEqual([`${file.basename} copy 2.pdf`, `${file.basename} copy.pdf`, `${file.basename}.pdf`]);
	});


	it("does not remove a staged file it failed to create", async () => {
		const { file, app, win } = await fixture();
		const unlink = vi.fn(async () => {});
		const wrappedFs = { ...fs, open: async () => { throw Object.assign(new Error("exists"), { code: "EEXIST" }); }, unlink };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("failed");
		expect(unlink).not.toHaveBeenCalled();
	});

	it.each([
		["encrypted", "encrypted"], ["signed", "signed"],
		["forms", "XFA form"], ["damaged", "damaged or unsupported"],
	] as const)("refuses %s PDFs without writing or recording history", async (reason, label) => {
		const { root, fullPath, file, app, win } = await fixture();
		vi.mocked(writer.preflightPdfDirectEdit).mockResolvedValueOnce({ ok: false, reason });
		const result = await stagedSavePdfDirectEdit(app, win, file, note());
		expect(result).toEqual({ kind: "failed", error: `HTML++ refused this ${label} PDF.` });
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect((await readdir(root)).filter((name) => name.includes(file.basename))).toEqual([`${file.basename}.pdf`]);
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
	});

	it("returns a failure for preflight exceptions without changing the PDF", async () => {
		const { fullPath, file, app, win } = await fixture();
		vi.mocked(writer.preflightPdfDirectEdit).mockRejectedValueOnce(new Error("preflight exploded"));
		const result = await stagedSavePdfDirectEdit(app, win, file, note());
		expect(result).toMatchObject({ kind: "failed", error: expect.stringContaining("preflight exploded") });
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
	});

	it("reports a saved PDF when recording history fails after replacement", async () => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		const record = vi.spyOn(PdfEditHistory.prototype, "record").mockImplementationOnce(() => { throw new Error("history exploded"); });
		try {
			const result = await stagedSavePdfDirectEdit(app, win, file, note("original-1"));
			expect(result.kind).toBe("saved");
			expect(await readFile(fullPath, "utf8")).toBe("original-1-1");
			expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
		} finally {
			record.mockRestore();
		}
	});

	it("reports a restored PDF when refreshing views fails after replacement", async () => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		vi.spyOn(app.workspace, "getLeavesOfType").mockImplementation(() => { throw new Error("refresh exploded"); });
		const result = await restorePdfDirectEdit(app, win, file, "undo");
		expect(result.kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect(pdfHistoryAvailable(win, file, "redo")).toBe(true);
	});

	it("reports a restored PDF and clears history if history update throws after publication", async () => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		const restore = vi.spyOn(PdfEditHistory.prototype, "restore").mockImplementationOnce(async (_path, _direction, current, publish) => {
			expect(await publish(current, new TextEncoder().encode("original"))).toBe(true);
			throw new Error("history update exploded");
		});
		try {
			expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
			expect(await readFile(fullPath, "utf8")).toBe("original");
			expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
			expect(pdfHistoryAvailable(win, file, "redo")).toBe(false);
		} finally {
			restore.mockRestore();
		}
	});

	it("keeps the original and does not record history when publication fails", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		let fail = true;
		const wrappedFs = { ...fs, rename: async (from: PathLike, to: PathLike) => {
			if (fail) throw Object.assign(new Error("disk error"), { code: "EIO" });
			return fs.rename(from, to);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const result = await stagedSavePdfDirectEdit(app, win, file, note());
		expect(result).toMatchObject({ kind: "failed", error: expect.stringContaining("disk error") });
		expect(await readFile(fullPath, "utf8")).toBe("original");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
		expect((await listPdfRecoveryCandidates(app, win, file)).filter((candidate) => candidate.complete)).toHaveLength(1);
		fail = false;
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});

	it.each(["undo", "redo"] as const)("keeps %s history after a failed replacement and allows retry", async (direction) => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		if (direction === "redo") expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		let fail = true;
		const wrappedFs = { ...fs, rename: async (from: PathLike, to: PathLike) => {
			if (fail) throw Object.assign(new Error("disk error"), { code: "EIO" });
			return fs.rename(from, to);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const current = direction === "undo" ? "original-1" : "original";
		const target = direction === "undo" ? "original" : "original-1";
		expect(await restorePdfDirectEdit(app, win, file, direction)).toMatchObject({ kind: "failed", error: expect.stringContaining("disk error") });
		expect(await readFile(fullPath, "utf8")).toBe(current);
		expect(pdfHistoryAvailable(win, file, direction)).toBe(true);
		fail = false;
		expect((await restorePdfDirectEdit(app, win, file, direction)).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe(target);
		expect(pdfHistoryAvailable(win, file, direction)).toBe(false);
	});

	it("retains undo history and the external PDF when replacement conflicts", async () => {
		const { root, fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		const wrappedFs = { ...fs, rename: async () => {
			await writeFile(fullPath, "external edit");
			throw Object.assign(new Error("locked"), { code: "EPERM" });
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const result = await restorePdfDirectEdit(app, win, file, "undo");
		expect(result).toEqual({ kind: "conflict", candidate: new TextEncoder().encode("original") });
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
		expect(pdfHistoryAvailable(win, file, "redo")).toBe(false);
		expect((await listPdfRecoveryCandidates(app, win, file)).filter((candidate) => candidate.complete)).toHaveLength(1);
	});

	it("starts a new history after an external revision is edited", async () => {
		const { fullPath, file, app, win } = await fixture();
		expect((await stagedSavePdfDirectEdit(app, win, file, note())).kind).toBe("saved");
		await writeFile(fullPath, "external edit");
		expect((await stagedSavePdfDirectEdit(app, win, file, note("external edit"))).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("external edit-1");
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
		expect((await restorePdfDirectEdit(app, win, file, "redo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("external edit-1");
	});

	it.each(["Text", "Ink"])("reads absent %s annotation contents as empty but rejects malformed contents and IDs", async (subtype) => {
		const { file, app, win } = await fixture();
		let annotation: unknown = { id: "2R", subtype };
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [annotation] }),
		};
		expect((await readPdfAnnotationForEdit(app, win, file, document, 1, "2R")).contents).toBe("");
		annotation = { id: "2R", subtype, contentsObj: { str: 42 } };
		await expect(readPdfAnnotationForEdit(app, win, file, document, 1, "2R")).rejects.toThrow("contents");
		await expect(readPdfAnnotationForEdit(app, win, file, document, 1, "not-a-ref")).rejects.toThrow("annotation");
	});

	it("saves and undoes an annotation edit bound to the displayed revision", async () => {
		const { fullPath, file, app, win } = await fixture();
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [{ id: "2R", subtype: "Text", contentsObj: { str: "old" } }] }),
		};
		const selected = await readPdfAnnotationForEdit(app, win, file, document, 1, "2R");
		expect(selected.contents).toBe("old");
		expect((await stagedSavePdfDirectEdit(app, win, file, { kind: "edit", id: "2R", contents: "new", expectedHash: selected.expectedHash })).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original|new");
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});

	it("saves and undoes a highlight recolor", async () => {
		const { fullPath, file, app, win } = await fixture();
		const expectedHash = crypto.createHash("sha256").update("original").digest("hex");
		const color: [number, number, number] = [149 / 255, 208 / 255, 1];
		expect((await stagedSavePdfDirectEdit(app, win, file, { kind: "recolor", id: "2R", color, expectedHash })).kind).toBe("saved");
		expect(writer.recolorPdfHighlight).toHaveBeenCalledWith(expect.any(Uint8Array), "2R", color);
		expect(await readFile(fullPath, "utf8")).toBe("original-recolor");
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original");
	});

	it("saves a note update and a note deletion as undoable revisions", async () => {
		const { fullPath, file, app, win } = await fixture();
		const hash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");
		const update = { contents: "typed", popupRect: [1, 2, 3, 4] as [number, number, number, number], open: false };
		expect((await stagedSavePdfDirectEdit(app, win, file, { kind: "note-update", id: "6R", update, expectedHash: hash("original") })).kind).toBe("saved");
		expect(writer.updatePdfNote).toHaveBeenCalledWith(expect.any(Uint8Array), "6R", update);
		expect(await readFile(fullPath, "utf8")).toBe("original-note");
		expect((await stagedSavePdfDirectEdit(app, win, file, { kind: "note-delete", id: "6R", expectedHash: hash("original-note") })).kind).toBe("saved");
		expect(writer.deletePdfNote).toHaveBeenCalledWith(expect.any(Uint8Array), "6R");
		expect(await readFile(fullPath, "utf8")).toBe("original-note-unnote");
		expect((await restorePdfDirectEdit(app, win, file, "undo")).kind).toBe("saved");
		expect(await readFile(fullPath, "utf8")).toBe("original-note");
	});

	it("does not write or record a stale annotation edit", async () => {
		const { fullPath, file, app, win } = await fixture();
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [{ id: "2R", subtype: "Text", contentsObj: { str: "old" } }] }),
		};
		const selected = await readPdfAnnotationForEdit(app, win, file, document, 1, "2R");
		await writeFile(fullPath, "external edit");
		expect(await stagedSavePdfDirectEdit(app, win, file, { kind: "edit", id: "2R", contents: "new", expectedHash: selected.expectedHash }))
			.toMatchObject({ kind: "failed", error: expect.stringContaining("changed") });
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
	});

	it("retries a failed Save As without exposing a partial copy", async () => {
		const { root, file, app, win } = await fixture();
		let fail = true;
		const wrappedFs = { ...fs, link: async (existingPath: PathLike, newPath: PathLike) => {
			if (fail) throw Object.assign(new Error("disk error"), { code: "EIO" });
			return fs.link(existingPath, newPath);
		} };
		const requireModule = (win as Window & { require: (name: string) => unknown }).require;
		(win as Window & { require: (name: string) => unknown }).require = (name) =>
			name === "node:fs/promises" ? wrappedFs : requireModule(name);
		const candidate = new TextEncoder().encode("candidate");
		expect(await offerPdfDirectEditSaveAs(app, win, file, candidate)).toBe(false);
		expect((await readdir(root)).filter((name) => name.includes(file.basename))).toEqual([`${file.basename}.pdf`]);
		fail = false;
		expect(await offerPdfDirectEditSaveAs(app, win, file, candidate)).toBe(true);
		expect(await readFile(path.join(root, `${file.basename} copy.pdf`), "utf8")).toBe("candidate");
	});

	it.each(["highlight", "square", "note"] as const)("refuses %s geometry from an externally changed document", async (kind) => {
		const { fullPath, file, app, win } = await fixture();
		const document = { getData: async () => new TextEncoder().encode("original") };
		const expectedHash = await readPdfLoadedRevision(app, win, file, document);
		await writeFile(fullPath, "replacement");
		await expect(readPdfLoadedRevision(app, win, file, document)).rejects.toThrow("changed");
		const rect: [number, number, number, number] = [0, 0, 10, 10];
		const color: [number, number, number] = [1, 0, 0];
		const mutation: PdfDirectEditMutation = kind === "note"
			? { kind, expectedHash, options: { page: 1, point: [1, 1], contents: "" } }
			: kind === "square"
				? { kind, expectedHash, options: { page: 1, rect, color, contents: "" } }
				: { kind, expectedHash, options: { page: 1, rect, color, quads: [], contents: "" } };
		expect(await stagedSavePdfDirectEdit(app, win, file, mutation)).toMatchObject({ kind: "failed", error: expect.stringContaining("changed") });
		expect(await readFile(fullPath, "utf8")).toBe("replacement");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(false);
	});

	it("does not delete a replacement annotation with a stale viewer ID", async () => {
		const { fullPath, file, app, win } = await fixture();
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [{ id: "2R", subtype: "Square" }] }),
		};
		const { expectedHash } = await readPdfAnnotationForDelete(app, win, file, document, 1, "2R");
		await writeFile(fullPath, "replacement");
		await expect(readPdfAnnotationForDelete(app, win, file, document, 1, "2R")).rejects.toThrow("changed");
		vi.mocked(writer.deletePdfAnnotation).mockClear();
		expect(await stagedSavePdfDirectEdit(app, win, file, { kind: "delete", id: "2R", expectedHash }))
			.toMatchObject({ kind: "failed", error: expect.stringContaining("changed") });
		expect(writer.deletePdfAnnotation).not.toHaveBeenCalled();
		expect(await readFile(fullPath, "utf8")).toBe("replacement");
	});

	it("accepts a current Square annotation for contents editing and deletion", async () => {
		const { file, app, win } = await fixture();
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [{ id: "2R", subtype: "Square", contentsObj: { str: "square" } }] }),
		};
		const edit = await readPdfAnnotationForEdit(app, win, file, document, 1, "2R");
		expect(edit.contents).toBe("square");
		expect(await readPdfAnnotationForDelete(app, win, file, document, 1, "2R")).toEqual({ expectedHash: edit.expectedHash });
	});

	it("reads annotation IDs with nonzero PDF generations", async () => {
		const { file, app, win } = await fixture();
		const document = {
			getData: async () => new TextEncoder().encode("original"),
			getPage: async () => ({ getAnnotations: async () => [{ id: "2R3", subtype: "Square", contentsObj: { str: "generation three" } }] }),
		};
		const edit = await readPdfAnnotationForEdit(app, win, file, document, 1, "2R3");
		expect(edit.contents).toBe("generation three");
		expect(await readPdfAnnotationForDelete(app, win, file, document, 1, "2R3")).toEqual({ expectedHash: edit.expectedHash });
		await expect(readPdfAnnotationForDelete(app, win, file, document, 1, "2R3R")).rejects.toThrow("reference");
	});

	it("writes a drawing group deletion as one incremental mutation", async () => {
		const { fullPath, file, app, win } = await fixture();
		const expectedHash = crypto.createHash("sha256").update("original").digest("hex");
		vi.mocked(writer.deletePdfAnnotation).mockClear();
		const result = await stagedSavePdfDirectEdit(app, win, file, { kind: "delete-group", ids: ["1R", "2R"], expectedHash });
		expect(result.kind).toBe("saved");
		expect(writer.deletePdfAnnotation).toHaveBeenCalledTimes(1);
		expect(vi.mocked(writer.deletePdfAnnotation).mock.calls[0]?.[1]).toEqual(["1R", "2R"]);
		expect(await readFile(fullPath, "utf8")).toBe("original-delete");
	});

	it("saves text box edits through the FreeText writer and reads their DA/DS metadata", async () => {
		const { fullPath, file, app, win } = await fixture();
		const document = { getData: async () => new TextEncoder().encode("original") };
		const expectedHash = crypto.createHash("sha256").update("original").digest("hex");
		const info = await readPdfAnnotationForFreeTextEdit(app, win, file, document, 1, "2079R");
		expect(info).toMatchObject({ contents: "Box text", fontSize: 6, rect: [10, 20, 40, 80], expectedHash });
		vi.mocked(writer.editPdfFreeText).mockClear();
		const result = await stagedSavePdfDirectEdit(app, win, file, { kind: "free-text", id: "2079R", contents: "Edited", expectedHash: info.expectedHash });
		expect(result.kind).toBe("saved");
		expect(writer.editPdfFreeText).toHaveBeenCalledWith(expect.any(Uint8Array), "2079R", "Edited");
		expect(await readFile(fullPath, "utf8")).toBe("original|ft:Edited");
	});

	it("never overwrites a PDF changed after the edit", async () => {
		const { fullPath, file, app, win } = await fixture();
		await stagedSavePdfDirectEdit(app, win, file, note());
		await writeFile(fullPath, "external edit");
		const result = await restorePdfDirectEdit(app, win, file, "undo");
		expect(result.kind).toBe("failed");
		expect(await readFile(fullPath, "utf8")).toBe("external edit");
		expect(pdfHistoryAvailable(win, file, "undo")).toBe(true);
	});
});
