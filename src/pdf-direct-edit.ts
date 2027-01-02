import { FileSystemAdapter, FileView, Notice, Platform, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import { isDeletablePdfAnnotationSubtype, PDF_ANNOTATION_SUBTYPES, resolvePdfViewerForView, type PdfViewerHandle } from "commons/pdf";
import { PdfEditHistory } from "./view/pdf-edit-history";
import type {
	PdfHighlightCreateOptions,
	PdfInkOp,
	PdfSquareCreateOptions,
	PdfNoteUpdate,
	PdfTextNoteCreateOptions,
	PdfFreeTextInfo,
} from "commons/pdf/direct-edit";

export type PdfDirectEditMutation =
	| { kind: "highlight"; options: PdfHighlightCreateOptions; expectedHash: string }
	| { kind: "square"; options: PdfSquareCreateOptions; expectedHash: string }
	| { kind: "note"; options: PdfTextNoteCreateOptions; expectedHash: string }
	| { kind: "edit"; id: string; contents: string; expectedHash: string }
	| { kind: "note-update"; id: string; update: PdfNoteUpdate; expectedHash: string }
	| { kind: "note-delete"; id: string; expectedHash: string }
	| { kind: "recolor"; id: string; color: [number, number, number]; expectedHash: string }
	| { kind: "delete"; id: string; expectedHash: string }
	| { kind: "delete-group"; ids: string[]; expectedHash: string }
	| { kind: "ink"; ops: PdfInkOp[]; expectedHash: string; refresh?: boolean }
	| { kind: "free-text"; id: string; contents: string; expectedHash: string };

export type PdfDirectSaveResult =
	| { kind: "saved"; id?: string; ids?: Record<string, string>; hash?: string }
	| { kind: "conflict"; candidate: Uint8Array }
	| { kind: "failed"; error: string };

type ElectronWindow = Window & {
	require?: (id: string) => unknown;
};

function nativeModules(win: Window): {
	fs: typeof import("node:fs/promises");
	crypto: typeof import("node:crypto");
	path: typeof import("node:path");
} | null {
	const electron = win as ElectronWindow;
	if (typeof electron.require !== "function") return null;
	try {
		return {
			fs: electron.require("node:fs/promises") as typeof import("node:fs/promises"),
			crypto: electron.require("node:crypto") as typeof import("node:crypto"),
			path: electron.require("node:path") as typeof import("node:path"),
		};
	} catch {
		return null;
	}
}

function localPdfPath(app: App, file: TFile): string | null {
	const adapter = app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter)) return null;
	try {
		return adapter.getFullPath(file.path);
	} catch {
		return null;
	}
}

function digest(modules: { crypto: typeof import("node:crypto") }, bytes: Uint8Array): string {
	return modules.crypto.createHash("sha256").update(bytes).digest("hex");
}

let pdfHistory: PdfEditHistory<TFile> | undefined;

function historyFor(win: Window): PdfEditHistory<TFile> | undefined {
	const modules = nativeModules(win);
	if (!modules) return undefined;
	pdfHistory ??= new PdfEditHistory<TFile>((bytes) => digest(modules, bytes));
	return pdfHistory;
}

export function pdfHistoryAvailable(win: Window, file: TFile, direction: "undo" | "redo"): boolean {
	return historyFor(win)?.available(file, direction) ?? false;
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}


type PdfLoadedDocument = { getData(): Promise<Uint8Array> };
type PdfAnnotationDocument = PdfLoadedDocument & {
	getPage(page: number): Promise<{ getAnnotations(): Promise<unknown[]> }>;
};

const allowedStaleRevisions = new WeakMap<object, Set<string>>();
const latestInkRevisions = new WeakMap<object, string>();

/**
 * Allows the still-loaded PDF document to keep serving edits after an ink save
 * that deliberately skipped reloading the viewer. Other disk changes still fail.
 */
export function allowPdfLoadedRevision(pdfDocument: object, hash: string): void {
	let hashes = allowedStaleRevisions.get(pdfDocument);
	if (!hashes) {
		hashes = new Set();
		allowedStaleRevisions.set(pdfDocument, hashes);
	}
	hashes.add(hash);
	latestInkRevisions.set(pdfDocument, hash);
}

export function installPdfInkReloadGuard(
	app: App, win: Window, view: FileView,
): () => void {
	const original = Object.getOwnPropertyDescriptor(view, "onLoadFile");
	const load = view.onLoadFile.bind(view) as FileView["onLoadFile"];
	const guarded = async (file: TFile): Promise<void> => {
		if (file === view.file) {
			const pdf = resolvePdfViewerForView(view)?.pdfDocument;
			if (pdf && latestInkRevisions.has(pdf)) {
				try {
					const modules = nativeModules(win);
					const fullPath = localPdfPath(app, file);
					if (!modules || !fullPath) throw new Error("Desktop PDF editing is unavailable.");
					const bytes = new Uint8Array(await modules.fs.readFile(fullPath));
					if (latestInkRevisions.get(pdf) === digest(modules, bytes)) return;
				} catch (error) {
					new Notice(`HTML++ could not verify the saved ink before reloading the PDF: ${String(error)}`, 0);
				}
			}
		}
		await load(file);
	};
	view.onLoadFile = guarded;
	return () => {
		if (view.onLoadFile !== guarded) return;
		if (original) Object.defineProperty(view, "onLoadFile", original);
		else Reflect.deleteProperty(view, "onLoadFile");
	};
}

export async function readPdfLoadedRevision(
	app: App, win: Window, file: TFile, pdfDocument: PdfLoadedDocument,
): Promise<string> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) throw new Error("Desktop PDF editing is unavailable.");
	const disk = new Uint8Array(await modules.fs.readFile(fullPath));
	const diskHash = digest(modules, disk);
	if (!equalBytes(disk, await pdfDocument.getData()) && !allowedStaleRevisions.get(pdfDocument)?.has(diskHash)) {
		throw new Error("The PDF changed since this view was loaded. Reopen it before editing.");
	}
	return diskHash;
}

async function readPdfAnnotation(
	app: App, win: Window, file: TFile, pdfDocument: PdfAnnotationDocument, page: number, id: string,
	mode: "edit" | "delete" = "edit",
): Promise<{ annotation: { subtype?: unknown; contentsObj?: unknown }; expectedHash: string }> {
	if (!/^\d+R(?:\d+)?$/.test(id)) throw new Error("This PDF annotation has no editable reference.");
	const expectedHash = await readPdfLoadedRevision(app, win, file, pdfDocument);
	const annotations = await (await pdfDocument.getPage(page)).getAnnotations();
	const annotation = annotations.find((item): item is { id: string; subtype?: unknown; contentsObj?: unknown } =>
		!!item && typeof item === "object" && "id" in item && item.id === id);
	if (!annotation) throw new Error("The PDF annotation no longer exists on this page.");
	if (mode === "delete") {
		if (typeof annotation.subtype !== "string" || !isDeletablePdfAnnotationSubtype(annotation.subtype)) {
			throw new Error("Deleting this PDF annotation is not supported.");
		}
	} else if (annotation.subtype !== "Text" && annotation.subtype !== "Highlight" &&
		annotation.subtype !== "Square" && annotation.subtype !== "Ink") {
		throw new Error("Editing this PDF annotation is not supported.");
	}
	return { annotation, expectedHash };
}

export async function readPdfHighlightAppearance(
	pdfDocument: Pick<PdfAnnotationDocument, "getPage">, page: number, id: string,
): Promise<{ color: number[] | undefined; contents: string; subtype: string; rect?: [number, number, number, number] }> {
	const annotations = await (await pdfDocument.getPage(page)).getAnnotations();
	const annotation = annotations.find((item): item is { id: string; subtype?: unknown; color?: unknown; contentsObj?: unknown; rect?: unknown } =>
		!!item && typeof item === "object" && "id" in item && item.id === id);
	if (!annotation || typeof annotation.subtype !== "string" || !(PDF_ANNOTATION_SUBTYPES as readonly string[]).includes(annotation.subtype)) throw new Error("The PDF annotation no longer exists on this page.");
	const rawRect = annotation.rect;
	const rect = Array.isArray(rawRect) && rawRect.length === 4 && rawRect.every((value): value is number => typeof value === "number" && Number.isFinite(value))
		? [rawRect[0], rawRect[1], rawRect[2], rawRect[3]] as [number, number, number, number] : undefined;
	const contents = annotation.contentsObj;
	if (contents !== undefined && (!contents || typeof contents !== "object" || !("str" in contents) || typeof contents.str !== "string")) {
		throw new Error("The PDF annotation contents could not be read safely.");
	}
	const rawColor = annotation.color;
	const color = Array.isArray(rawColor) || rawColor instanceof Uint8Array || rawColor instanceof Uint8ClampedArray
		? Array.from(rawColor) : undefined;
	return { color, subtype: annotation.subtype, rect,
		contents: contents && typeof contents === "object" && "str" in contents && typeof contents.str === "string" ? contents.str : "" };
}

export async function readPdfAnnotationForDelete(
	app: App, win: Window, file: TFile, pdfDocument: PdfAnnotationDocument, page: number, id: string,
): Promise<{ expectedHash: string }> {
	const { expectedHash } = await readPdfAnnotation(app, win, file, pdfDocument, page, id, "delete");
	return { expectedHash };
}

export async function readPdfAnnotationForFreeTextEdit(
	app: App, win: Window, file: TFile, pdfDocument: PdfLoadedDocument, page: number, id: string,
): Promise<PdfFreeTextInfo & { expectedHash: string }> {
	if (!/^\d+R(?:\d+)?$/.test(id)) throw new Error("This PDF annotation has no editable reference.");
	const expectedHash = await readPdfLoadedRevision(app, win, file, pdfDocument);
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) throw new Error("Desktop PDF editing is unavailable.");
	const bytes = new Uint8Array(await modules.fs.readFile(fullPath));
	const writer = await import("commons/pdf/direct-edit");
	const info = await writer.readPdfFreeTextInfo(bytes, id);
	return { expectedHash, ...info };
}

export async function readPdfAnnotationForEdit(
	app: App, win: Window, file: TFile, pdfDocument: PdfAnnotationDocument, page: number, id: string,
): Promise<{ contents: string; expectedHash: string }> {
	const { annotation, expectedHash } = await readPdfAnnotation(app, win, file, pdfDocument, page, id);
	const contents = annotation.contentsObj;
	if (contents !== undefined && (!contents || typeof contents !== "object" || !("str" in contents) || typeof contents.str !== "string")) {
		throw new Error("The PDF annotation contents could not be read safely.");
	}
	return { contents: contents === undefined ? "" : (contents as { str: string }).str, expectedHash };
}

function retryable(error: unknown): boolean {
	const code = (error as { code?: string }).code;
	return code === "EPERM" || code === "EBUSY" || code === "EACCES";
}

class PdfRevisionConflict extends Error {}

async function syncPdfDirectory(modules: { fs: typeof import("node:fs/promises") }, folder: string): Promise<void> {
	if (Platform.isWin) return;
	const directory = await modules.fs.open(folder, "r");
	try { await directory.sync(); } finally { await directory.close(); }
}

async function retryRename(
	win: Window,
	modules: { fs: typeof import("node:fs/promises"); crypto: typeof import("node:crypto") },
	from: string,
	to: string,
	expectedHash: string,
): Promise<void> {
	let last: unknown;
	for (let attempt = 0; attempt < 25; attempt++) {
		if (digest(modules, await modules.fs.readFile(to)) !== expectedHash) {
			throw new PdfRevisionConflict("The PDF changed before replacement.");
		}
		try {
			await modules.fs.rename(from, to);
			return;
		} catch (error) {
			last = error;
			if (!retryable(error)) throw error;
			await new Promise((resolve) => win.setTimeout(resolve, 20));
		}
	}
	throw last;
}

async function saveAsCopy(app: App, win: Window, file: TFile, candidate: Uint8Array): Promise<string> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) throw new Error("Desktop PDF editing is unavailable.");
	const folder = modules.path.dirname(fullPath);
	const tempPath = modules.path.join(folder, `.${modules.path.basename(fullPath)}.html-plus-plus-${modules.crypto.randomBytes(16).toString("hex")}.tmp`);
	let created = false;
	let handle: Awaited<ReturnType<typeof modules.fs.open>> | undefined;
	try {
		handle = await modules.fs.open(tempPath, "wx");
		created = true;
		await handle.writeFile(candidate);
		await handle.sync();
		await handle.close();
		handle = undefined;
		if (!equalBytes(await modules.fs.readFile(tempPath), candidate)) throw new Error("The staged copy failed verification.");
		for (let index = 1; index < 1000; index++) {
			const name = `${file.basename} copy${index === 1 ? "" : ` ${index}`}.pdf`;
			try {
				await modules.fs.link(tempPath, modules.path.join(folder, name));
				return file.parent?.path ? `${file.parent.path}/${name}` : name;
			} catch (error) {
				if ((error as { code?: string }).code !== "EEXIST") throw error;
			}
		}
		throw new Error("HTML++ could not find an unused Save As path.");
	} finally {
		if (handle) {
			try { await handle.close(); }
			catch (error) { new Notice(`HTML++ could not close a staged PDF copy: ${String(error)}`, 0); }
		}
		if (created) {
			try { await modules.fs.unlink(tempPath); }
			catch (error) { new Notice(`HTML++ could not remove a staged PDF copy: ${String(error)}`, 0); }
		}
	}
}

export type PdfRecoveryCandidate = { name: string; complete: boolean };

function recoveryCandidateName(basename: string, name: string): boolean {
	const prefix = `.${basename}.html-plus-plus-`;
	return name.startsWith(prefix) && /^[a-f0-9]{32}\.(?:tmp|ready)$/.test(name.slice(prefix.length));
}

export async function listPdfRecoveryCandidates(app: App, win: Window, file: TFile): Promise<PdfRecoveryCandidate[]> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) throw new Error("Desktop PDF recovery requires a local vault.");
	const entries = await modules.fs.readdir(modules.path.dirname(fullPath), { withFileTypes: true });
	return entries.filter((entry) => entry.isFile() && recoveryCandidateName(modules.path.basename(fullPath), entry.name))
		.map((entry) => ({ name: entry.name, complete: entry.name.endsWith(".ready") }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

export async function recoverPdfCandidate(app: App, win: Window, file: TFile, name: string): Promise<string> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) throw new Error("Desktop PDF recovery requires a local vault.");
	if (!recoveryCandidateName(modules.path.basename(fullPath), name)) throw new Error("Invalid PDF recovery candidate.");
	const candidatePath = modules.path.join(modules.path.dirname(fullPath), name);
	if (!(await modules.fs.lstat(candidatePath)).isFile()) throw new Error("The PDF recovery candidate is not a regular file.");
	const candidate = await modules.fs.readFile(candidatePath);
	return saveAsCopy(app, win, file, candidate);
}

export async function offerPdfRecovery(app: App, win: Window, file: TFile): Promise<void> {
	try {
		const candidates = await listPdfRecoveryCandidates(app, win, file);
		if (!candidates.length) {
			new Notice("HTML++ found no staged PDF recovery candidates for this file.");
			return;
		}
		const notice = new Notice("PDF recovery candidates may belong to a live edit. Copies are saved without changing the originals. Unverified stages may be incomplete; inspect recovered PDFs.", 0);
		notice.messageEl.addEventListener("click", (event) => event.stopPropagation());
		for (const [index, candidate] of candidates.entries()) {
			const button = notice.messageEl.createEl("button", { text: `Recover ${candidate.complete ? "completed" : "unverified"} stage ${index + 1}` });
			button.addEventListener("click", () => {
				button.disabled = true;
				void recoverPdfCandidate(app, win, file, candidate.name).then((copy) => {
					new Notice(`HTML++ recovered a PDF copy as ${copy}. Inspect it before use.`, 0);
					button.disabled = false;
				}).catch((error: unknown) => {
					button.disabled = false;
					new Notice(`HTML++ could not recover the PDF copy: ${String(error)}`, 0);
				});
			});
		}
		notice.messageEl.createEl("button", { text: "Dismiss" }).addEventListener("click", () => notice.hide());
	} catch (error) {
		new Notice(`HTML++ could not list PDF recovery candidates: ${String(error)}`, 0);
	}
}

async function waitForCurrentPdfPageRender(leaf: WorkspaceLeaf, file: TFile, previousDocuments: ReadonlySet<object>): Promise<void> {
	const view = leaf.view;
	if (!(view instanceof FileView) || view.file !== file) return;
	const host = view.containerEl;
	const win = host.ownerDocument.defaultView;
	if (!win) return;
	const deadline = win.performance.now() + 15000;
	while (leaf.view === view && view.file === file && host.isConnected && host.getClientRects().length) {
		const resolved = resolvePdfViewerForView(view);
		if (resolved && !previousDocuments.has(resolved.pdfDocument)) {
			const viewer = resolved.pdfViewer as PdfViewerHandle["pdfViewer"];
			const page = viewer.currentPageNumber;
			if (viewer.pdfDocument === resolved.pdfDocument && page && viewer.getPageView?.(page - 1)?.renderingState === 3) return;
		}
		if (win.performance.now() >= deadline) throw new Error("The refreshed PDF page did not finish rendering.");
		await new Promise<void>((resolve) => win.setTimeout(resolve, 50));
	}
}

async function refreshPdfLeaves(app: App, file: TFile, previousDocuments: ReadonlySet<object>): Promise<void> {
	for (const leaf of app.workspace.getLeavesOfType("pdf")) {
		const view = leaf.view;
		if (!(view instanceof FileView) || view.file !== file) continue;
		try {
			const doc = view.containerEl.ownerDocument;
			const focusedHere = view.containerEl.contains(doc.activeElement);
			// Reload without activating: Obsidian refocuses the PDF of an activated leaf after it loads,
			// which pulls the caret out of a note being typed while the save refreshes the view.
			await leaf.openFile(file, { ...leaf.getViewState(), active: false });
			await waitForCurrentPdfPageRender(leaf, file, previousDocuments);
			if (focusedHere && doc.activeElement === doc.body) {
				view.containerEl.querySelector<HTMLElement>(".pdf-viewer-container")?.focus({ preventScroll: true });
			}
		} catch (error) {
			new Notice(`The PDF was saved, but an open view could not refresh: ${String(error)}`, 0);
		}
	}
}

function preparePdfRefresh(app: App, file: TFile): () => Promise<void> {
	try {
		// Capture old proxies before publishing; Obsidian may reload them via its file watcher.
		const previousDocuments = new Set<object>();
		for (const leaf of app.workspace.getLeavesOfType("pdf")) {
			if (!(leaf.view instanceof FileView) || leaf.view.file !== file) continue;
			const proxy = resolvePdfViewerForView(leaf.view)?.pdfDocument;
			if (proxy) previousDocuments.add(proxy);
		}
		return () => refreshPdfLeaves(app, file, previousDocuments);
	} catch (error) {
		// A workspace failure must not prevent replacing a verified PDF revision.
		const reason = error instanceof Error ? error : new Error(String(error));
		return () => Promise.reject(reason);
	}
}

export async function refreshOpenPdfViews(app: App, file: TFile): Promise<void> {
	const refresh = preparePdfRefresh(app, file);
	await refresh();
}

export async function stagedSavePdfDirectEdit(
	app: App,
	win: Window,
	file: TFile,
	mutation: PdfDirectEditMutation,
): Promise<PdfDirectSaveResult> {
	const history = historyFor(win);
	if (!history) return { kind: "failed", error: "PDF history is unavailable on this device." };
	try {
		return await history.runExclusive(() => savePdfDirectEdit(app, win, file, mutation, history));
	} catch (error) {
		return { kind: "failed", error: `The PDF edit could not be saved: ${String(error)}` };
	}
}

async function savePdfDirectEdit(
	app: App, win: Window, file: TFile, mutation: PdfDirectEditMutation, history: PdfEditHistory<TFile>,
): Promise<PdfDirectSaveResult> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) {
		return { kind: "failed", error: "Desktop direct PDF editing requires a local vault and Electron filesystem access." };
	}

	let original: Uint8Array;
	try {
		original = new Uint8Array(await modules.fs.readFile(fullPath));
	} catch (error) {
		return { kind: "failed", error: `The PDF could not be read: ${String(error)}` };
	}
	if (digest(modules, original) !== mutation.expectedHash) {
		return { kind: "failed", error: "The PDF changed since this edit was prepared." };
	}
	let writer: typeof import("commons/pdf/direct-edit");
	let preflight: Awaited<ReturnType<typeof writer.preflightPdfDirectEdit>>;
	try {
		writer = await import("commons/pdf/direct-edit");
		preflight = await writer.preflightPdfDirectEdit(original);
	} catch (error) {
		return { kind: "failed", error: `The PDF preflight failed: ${String(error)}` };
	}
	if (!preflight.ok) {
		const reason = {
			encrypted: "encrypted",
			signed: "signed",
			forms: "XFA form",
			damaged: "damaged or unsupported",
		}[preflight.reason ?? "damaged"];
		return { kind: "failed", error: `HTML++ refused this ${reason} PDF.` };
	}

	let mutated: Uint8Array;
	let id: string | undefined;
	let ids: Record<string, string> | undefined;
	try {
		if (mutation.kind === "highlight") {
			const result = await writer.createPdfHighlight(original, mutation.options);
			mutated = result.bytes;
			id = result.id;
		} else if (mutation.kind === "square") {
			const result = await writer.createPdfSquare(original, mutation.options);
			mutated = result.bytes;
			id = result.id;
		} else if (mutation.kind === "note") {
			const result = await writer.createPdfTextNote(original, mutation.options);
			mutated = result.bytes;
			id = result.id;
		} else if (mutation.kind === "edit") {
			mutated = await writer.editPdfAnnotationContents(original, mutation.id, mutation.contents);
		} else if (mutation.kind === "note-update") {
			mutated = await writer.updatePdfNote(original, mutation.id, mutation.update);
		} else if (mutation.kind === "note-delete") {
			mutated = await writer.deletePdfNote(original, mutation.id);
		} else if (mutation.kind === "recolor") {
			mutated = await writer.recolorPdfHighlight(original, mutation.id, mutation.color);
		} else if (mutation.kind === "ink") {
			const result = await writer.applyPdfInkOps(original, mutation.ops);
			mutated = result.bytes;
			ids = result.ids;
		} else if (mutation.kind === "delete-group") {
			if (!mutation.ids.length) throw new Error("No PDF drawing strokes were selected.");
			mutated = await writer.deletePdfAnnotation(original, mutation.ids);
		} else if (mutation.kind === "free-text") {
			mutated = await writer.editPdfFreeText(original, mutation.id, mutation.contents);
		} else {
			mutated = await writer.deletePdfAnnotation(original, mutation.id);
		}
	} catch (error) {
		return { kind: "failed", error: `The PDF annotation could not be prepared: ${String(error)}` };
	}

	if (!history.canRecord(original, mutated)) {
		return { kind: "failed", error: "The PDF revision is not incremental or exceeds the 16 MB undo history limit." };
	}
	const skipRefresh = mutation.kind === "ink" && mutation.refresh === false;
	const hash = digest(modules, mutated);
	const allowedDocuments = new Map<object, { hash: string | undefined; alreadyAllowed: boolean }>();
	// The native modify handler can run before the rename promise resolves.
	if (skipRefresh) {
		for (const leaf of app.workspace.getLeavesOfType("pdf")) {
			if (!(leaf.view instanceof FileView) || leaf.view.file !== file) continue;
			const pdf = resolvePdfViewerForView(leaf.view)?.pdfDocument;
			if (!pdf) continue;
			allowedDocuments.set(pdf, {
				hash: latestInkRevisions.get(pdf),
				alreadyAllowed: allowedStaleRevisions.get(pdf)?.has(hash) ?? false,
			});
			allowPdfLoadedRevision(pdf, hash);
		}
	}
	let result: PdfDirectSaveResult | undefined;
	try {
		result = await publishPdfRevision(app, win, file, original, mutated, !skipRefresh);
	} finally {
		if (result?.kind !== "saved") {
			for (const [pdf, previous] of allowedDocuments) {
				if (!previous.alreadyAllowed) allowedStaleRevisions.get(pdf)?.delete(hash);
				if (previous.hash === undefined) latestInkRevisions.delete(pdf);
				else latestInkRevisions.set(pdf, previous.hash);
			}
		}
	}
	if (result.kind !== "saved") return result;
	try {
		history.record(file, original, mutated);
	} catch (error) {
		history.clear(file);
		new Notice(`The PDF was saved, but its undo history could not be recorded: ${String(error)}`, 0);
	}
	return { kind: "saved", id, ...(ids ? { ids } : {}), hash };
}

async function publishPdfRevision(
	app: App, win: Window, file: TFile, original: Uint8Array, mutated: Uint8Array, refreshViews = true,
): Promise<PdfDirectSaveResult> {
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!modules || !fullPath) return { kind: "failed", error: "Desktop PDF editing is unavailable." };
	const baseHash = digest(modules, original);
	const folder = modules.path.dirname(fullPath);
	const basename = modules.path.basename(fullPath);
	const tempName = `.${basename}.html-plus-plus-${modules.crypto.randomBytes(16).toString("hex")}.tmp`;
	const tempPath = modules.path.join(folder, tempName);
	const readyPath = tempPath.slice(0, -4) + ".ready";
	let readyCreated = false;
	let published = false;
	let handle: Awaited<ReturnType<typeof modules.fs.open>> | null = null;
	let created = false;
	try {
		handle = await modules.fs.open(tempPath, "wx");
		created = true;
		await handle.writeFile(mutated);
		await handle.sync();
		await handle.close();
		handle = null;
		const staged = await modules.fs.readFile(tempPath);
		if (!equalBytes(Uint8Array.from(staged), mutated)) {
			throw new Error("The staged PDF bytes changed during write.");
		}

		try {
			await modules.fs.link(tempPath, readyPath);
			readyCreated = true;
		} catch (error) {
			const code = (error as { code?: string }).code;
			if (code !== "ENOTSUP" && code !== "EOPNOTSUPP" && code !== "ENOSYS" && code !== "EPERM" && code !== "EACCES") throw error;
			new Notice("HTML++ could not create a completed PDF recovery stage; interrupted edits may leave an unverified stage.");
		}

		await syncPdfDirectory(modules, folder);

		const beforeRename = new Uint8Array(await modules.fs.readFile(fullPath));
		if (digest(modules, beforeRename) !== baseHash) {
			return { kind: "conflict", candidate: mutated };
		}

		const refresh = refreshViews ? preparePdfRefresh(app, file) : null;
		try {
			await retryRename(win, modules, tempPath, fullPath, baseHash);
		} catch (error) {
			if (error instanceof PdfRevisionConflict) return { kind: "conflict", candidate: mutated };
			return { kind: "failed", error: `The PDF is locked or unavailable: ${String(error)}. Use Recover staged PDF edits from the command palette.` };
		}
		created = false;
		try {
			await syncPdfDirectory(modules, folder);
		} catch (error) {
			historyFor(win)?.clear(file);
			try { await refresh?.(); }
			catch (refreshError) { new Notice(`The PDF was replaced, but open views could not refresh: ${String(refreshError)}`, 0); }
			return { kind: "failed", error: `The PDF was replaced, but directory sync failed: ${String(error)}. Check the file and use Recover staged PDF edits if needed.` };
		}
		published = true;
		if (refresh) {
			try { await refresh(); }
			catch (error) { new Notice(`The PDF was saved, but open views could not refresh: ${String(error)}`, 0); }
		}
		return { kind: "saved" };
	} catch (error) {
		return { kind: "failed", error: `The staged PDF could not be saved: ${String(error)}. Use Recover staged PDF edits from the command palette.` };
	} finally {
		if (handle) {
			try { await handle.close(); }
			catch (error) { new Notice(`HTML++ could not close a staged PDF: ${String(error)}`, 0); }
		}
		if (created && readyCreated) {
			try { await modules.fs.unlink(tempPath); }
			catch (error) { new Notice(`HTML++ could not remove a staged PDF: ${String(error)}`, 0); }
		}
		if (published && readyCreated) {
			try { await modules.fs.unlink(readyPath); }
			catch (error) { new Notice(`HTML++ could not remove a completed PDF stage: ${String(error)}`, 0); }
		}
	}
}

export async function restorePdfDirectEdit(
	app: App, win: Window, file: TFile, direction: "undo" | "redo",
): Promise<PdfDirectSaveResult> {
	const history = historyFor(win);
	const modules = nativeModules(win);
	const fullPath = localPdfPath(app, file);
	if (!history || !modules || !fullPath) return { kind: "failed", error: "Desktop PDF history is unavailable." };
	try {
		return await history.runExclusive(async () => {
			let published = false;
			try {
				const current = new Uint8Array(await modules.fs.readFile(fullPath));
				let result: PdfDirectSaveResult = { kind: "failed", error: `Nothing to ${direction}.` };
				await history.restore(file, direction, current, async (expected, target) => {
					result = await publishPdfRevision(app, win, file, expected, target, true);
					published = result.kind === "saved";
					return published;
				});
				return result;
			} catch (error) {
				if (published) {
					history.clear(file);
					new Notice(`The PDF was restored, but its undo history could not be updated: ${String(error)}`, 0);
					return { kind: "saved" };
				}
				return { kind: "failed", error: `Could not ${direction} the PDF edit: ${String(error)}` };
			}
		});
	} catch (error) {
		return { kind: "failed", error: `Could not ${direction} the PDF edit: ${String(error)}` };
	}
}

export async function offerPdfDirectEditSaveAs(app: App, win: Window, file: TFile, candidate: Uint8Array): Promise<boolean> {
	try {
		const copy = await saveAsCopy(app, win, file, candidate);
		new Notice(`HTML++ saved the PDF edit as ${copy}.`);
		return true;
	} catch (error) {
		new Notice(`HTML++ could not Save As: ${String(error)}`, 0);
		return false;
	}
}
