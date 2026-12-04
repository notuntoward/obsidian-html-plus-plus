import { Modal, type App, type TFile } from "obsidian";
import { applyBytePatches, type BytePatch } from "./byte-patches";

export const MAX_ANNOTATION_HISTORY_DEPTH = 10;
export const MAX_ANNOTATION_HISTORY_BYTES = 16 * 1024 * 1024;

export interface AnnotationHistoryEntry {
	patches: BytePatch[];
	bytes: number;
	sequence: number;
}

interface FileHistory {
	undo: AnnotationHistoryEntry[];
	redo: AnnotationHistoryEntry[];
	views: Map<object, () => boolean>;
	expectedSource?: string;
	pendingSource?: string;
}

export type HistoryCapacityChoice = "cancel" | "make-room" | "clear-all" | "save-without-undo";

export interface HistoryCapacitySummary {
	currentBytes: number;
	incomingBytes: number;
	maximumBytes: number;
	makeRoomUndoSteps: number;
	makeRoomRedoSteps: number;
	makeRoomBytes: number;
	branchRedoSteps: number;
	branchRedoBytes: number;
	remainingUndoSteps: number;
	clearAllSteps: number;
	clearAllBytes: number;
}

export interface PreparedHistoryWrite {
	begin?(): void;
	abort?(): void;
	commit(): boolean;
}

type CapacityDecision = (
	summary: HistoryCapacitySummary,
	oversized: boolean,
	requireUndo?: boolean,
) => Promise<HistoryCapacityChoice>;

const managers = new WeakMap<object, AnnotationHistory>();

function estimateEntryBytes(patches: readonly BytePatch[]): number {
	return patches.reduce((sum, patch) =>
		sum + patch.expected.byteLength + patch.replacement.byteLength + 16, 256);
}

function reversePatches(patches: readonly BytePatch[]): BytePatch[] {
	let offsetDelta = 0;
	return patches.map((patch) => {
		const reversed = {
			start: patch.start + offsetDelta,
			expected: patch.replacement,
			replacement: patch.expected,
		};
		offsetDelta += patch.replacement.byteLength - patch.expected.byteLength;
		return reversed;
	});
}

function applyHistoryPatches(source: string, patches: readonly BytePatch[], direction: "undo" | "redo"): string {
	const bytes = new TextEncoder().encode(source);
	const changes = direction === "undo" ? reversePatches(patches) : patches;
	return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
		.decode(applyBytePatches(bytes, changes));
}

function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} bytes`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

class HistoryCapacityModal extends Modal {
	private settled = false;
	private buttons: HTMLElement | null = null;

	constructor(
		app: App,
		private readonly summary: HistoryCapacitySummary,
		private readonly oversized: boolean,
		private readonly requireUndo: boolean,
		private readonly finish: (choice: HistoryCapacityChoice) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Annotation undo history limit reached");
		this.contentEl.createEl("p", {
			text: `Undo history currently uses ${formatBytes(this.summary.currentBytes)} of ${formatBytes(this.summary.maximumBytes)}. This edit needs about ${formatBytes(this.summary.incomingBytes)}.`,
		});
		if (this.oversized) {
			this.contentEl.createEl("p", {
				text: "This edit alone exceeds the history limit, so it cannot be undone. Clearing existing history will not make this edit undoable.",
			});
			this.contentEl.createEl("p", {
				text: this.requireUndo
					? "This destructive edit requires undo history, so it will not be applied."
					: this.summary.clearAllSteps
						? `Clear all ${this.summary.clearAllSteps} existing undo/redo step(s), releasing ${formatBytes(this.summary.clearAllBytes)}, then save this edit without an undo entry?`
						: "There is no existing history to clear. Save this edit without an undo entry?",
			});
		} else {
			const redoNotice = this.summary.branchRedoSteps
				? ` This edit will also automatically invalidate ${this.summary.branchRedoSteps} redo step(s) from this snapshot (${formatBytes(this.summary.branchRedoBytes)}).`
				: "";
			this.contentEl.createEl("p", {
				text: `To fit this edit, discard ${this.summary.makeRoomUndoSteps} undo step(s) and ${this.summary.makeRoomRedoSteps} redo step(s), freeing ${formatBytes(this.summary.makeRoomBytes)}. ${this.summary.remainingUndoSteps} undo step(s) will remain for this snapshot.${redoNotice}`,
			});
			this.contentEl.createEl("p", {
				text: `Clear all ${this.summary.clearAllSteps} undo/redo step(s) across open snapshots, freeing ${formatBytes(this.summary.clearAllBytes)}, then keep this edit as one undo step?`,
			});
		}
		this.buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		if (this.oversized && !this.requireUndo) {
			this.addChoice("Clear history and save without undo", "save-without-undo");
		} else if (!this.oversized) {
			this.addChoice("Delete just enough", "make-room");
			this.addChoice("Clear all history", "clear-all");
		}
		this.addChoice("Cancel edit", "cancel", true);
	}

	onClose(): void {
		if (!this.settled) {
			this.settled = true;
			this.finish("cancel");
		}
	}

	private addChoice(label: string, choice: HistoryCapacityChoice, cancel = false): void {
		const button = this.buttons?.createEl("button", { text: label });
		if (!button) return;
		if (cancel) button.addClass("mod-cancel");
		if (choice === "clear-all" || choice === "save-without-undo") button.addClass("mod-warning");
		if (cancel) button.focus();
		button.addEventListener("click", () => {
			this.finishChoice(choice);
		});
	}

	private finishChoice(choice: HistoryCapacityChoice): void {
		if (this.settled) return;
		this.settled = true;
		this.finish(choice);
		this.close();
	}
}

function askForCapacityChoice(
	app: App,
	summary: HistoryCapacitySummary,
	oversized: boolean,
	requireUndo = false,
): Promise<HistoryCapacityChoice> {
	return new Promise((resolve) => {
		new HistoryCapacityModal(app, summary, oversized, requireUndo, resolve).open();
	});
}

export class AnnotationHistory {
	private readonly files = new Map<TFile, FileHistory>();
	private sequence = 0;
	private writeQueue: Promise<void> = Promise.resolve();

	constructor(
		app: App,
		private readonly chooseCapacity: CapacityDecision = (summary, oversized, requireUndo) =>
			askForCapacityChoice(app, summary, oversized, requireUndo),
		private readonly maxDepth = MAX_ANNOTATION_HISTORY_DEPTH,
		private readonly maxBytes = MAX_ANNOTATION_HISTORY_BYTES,
	) {}

	async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
		const previous = this.writeQueue;
		let release = (): void => {};
		this.writeQueue = new Promise<void>((resolve) => { release = resolve; });
		await previous;
		try {
			return await operation();
		} finally {
			release();
		}
	}

	registerView(file: TFile, view: object, hasUnsavedNotes: () => boolean): void {
		this.getFile(file).views.set(view, hasUnsavedNotes);
	}

	unregisterView(file: TFile, view: object): void {
		const state = this.files.get(file);
		if (!state) return;
		state.views.delete(view);
		if (state.views.size === 0) this.files.delete(file);
	}

	hasUnsavedNotesInOtherViews(file: TFile, requestingView: object): boolean {
		const state = this.files.get(file);
		if (!state) return false;
		for (const [view, hasUnsavedNotes] of state.views) {
			if (view !== requestingView && hasUnsavedNotes()) return true;
		}
		return false;
	}

	/** True when the source is one HTML++ wrote or already knew for this file, so no outside edit is involved. */
	isKnownSource(file: TFile, source: string): boolean {
		const state = this.files.get(file);
		return !!state && (state.pendingSource === source || state.expectedSource === source);
	}

	acceptLoadedSource(file: TFile, source: string): void {
		const state = this.getFile(file);
		if (state.pendingSource === source) {
			state.expectedSource = source;
			return;
		}
		if (state.expectedSource !== undefined && state.expectedSource !== source) this.clearFileHistory(state);
		state.pendingSource = undefined;
		state.expectedSource = source;
	}

	acceptModifiedSource(file: TFile, source: string): boolean {
		const state = this.getFile(file);
		if (state.pendingSource === source || state.expectedSource === undefined || state.expectedSource === source) {
			state.expectedSource = source;
			return true;
		}
		this.clearFileHistory(state);
		state.pendingSource = undefined;
		state.expectedSource = source;
		return false;
	}

	peek(file: TFile, direction: "undo" | "redo"): AnnotationHistoryEntry | undefined {
		const entries = this.files.get(file)?.[direction];
		return entries?.[entries.length - 1];
	}

	async prepareNewWrite(
		file: TFile,
		before: string,
		after: string,
		patches: BytePatch[] | undefined,
		requireUndo = false,
	): Promise<PreparedHistoryWrite | null> {
		if (before === after) return { commit: () => true };
		if (!patches?.length || applyHistoryPatches(before, patches, "redo") !== after) {
			throw new Error("The annotation change could not be recorded safely for undo.");
		}
		const state = this.getFile(file);
		const bytes = estimateEntryBytes(patches);
		const externallyChanged = state.expectedSource !== undefined && state.expectedSource !== before;
		if (externallyChanged) {
			this.clearFileHistory(state);
			state.expectedSource = before;
		}
		const baseEntries = this.allEntries();
		const fileUndo = state.undo;
		const autoRedo = state.redo;
		const autoRedoBytes = this.entriesBytes(autoRedo);
		const projectedBytes = this.totalBytes(baseEntries) - autoRedoBytes + bytes;
		const needsCapacityChoice = bytes > this.maxBytes || projectedBytes > this.maxBytes;

		let evicted = new Set<AnnotationHistoryEntry>();
		let decision: HistoryCapacityChoice = "make-room";
		if (needsCapacityChoice) {
			if (bytes > this.maxBytes) {
				const summary = this.makeSummary(baseEntries, bytes, [], autoRedo);
				decision = await this.chooseCapacity(summary, true, requireUndo);
				if (requireUndo || decision !== "save-without-undo") return null;
			} else {
				const planned = this.planEvictions(baseEntries, state, fileUndo, autoRedo, bytes);
				evicted = planned.evicted;
				decision = await this.chooseCapacity(
					this.makeSummary(baseEntries, bytes, Array.from(evicted), autoRedo, planned.remainingUndoSteps),
					false,
					requireUndo,
				);
				if (decision !== "make-room" && decision !== "clear-all") return null;
			}
		} else if (fileUndo.length + 1 > this.maxDepth) {
			evicted = new Set(fileUndo.slice(0, fileUndo.length + 1 - this.maxDepth));
		}

		return {
			begin: () => { state.pendingSource = after; },
			abort: () => {
				if (state.pendingSource !== after) return;
				state.pendingSource = undefined;
				if (state.expectedSource === after) this.clearFileHistory(state);
			},
			commit: () => {
				if (decision === "clear-all" || decision === "save-without-undo") this.clearAllHistory();
				else {
					for (const entry of autoRedo) this.removeEntry(entry);
					for (const entry of evicted) this.removeEntry(entry);
				}
				state.pendingSource = undefined;
				state.expectedSource = after;
				if (decision === "save-without-undo") return false;
				state.undo.push({
					patches,
					bytes,
					sequence: ++this.sequence,
				});
				return true;
			},
		};
	}

	getRestoreSources(
		file: TFile,
		direction: "undo" | "redo",
		entry: AnnotationHistoryEntry,
	): { expected: string; target: string } {
		const state = this.files.get(file);
		if (!state || state[direction][state[direction].length - 1] !== entry) {
			throw new Error(`The snapshot changed since the last annotation ${direction}; ${direction} was cancelled.`);
		}
		if (state.expectedSource === undefined) {
			throw new Error(`The snapshot changed since the last annotation ${direction}; ${direction} was cancelled.`);
		}
		return {
			expected: state.expectedSource,
			target: applyHistoryPatches(state.expectedSource, entry.patches, direction),
		};
	}

	prepareRestore(
		file: TFile,
		direction: "undo" | "redo",
		entry: AnnotationHistoryEntry,
		before: string,
		after: string,
	): PreparedHistoryWrite {
		const state = this.files.get(file);
		const sourceStack = state?.[direction];
		if (!state || sourceStack?.[sourceStack.length - 1] !== entry ||
			state.expectedSource !== before || applyHistoryPatches(before, entry.patches, direction) !== after) {
			throw new Error(`The snapshot changed since the last annotation ${direction}; ${direction} was cancelled.`);
		}
		return {
			begin: () => { state.pendingSource = after; },
			abort: () => {
				if (state.pendingSource !== after) return;
				state.pendingSource = undefined;
				if (state.expectedSource === after) this.clearFileHistory(state);
			},
			commit: () => {
				sourceStack.pop();
				(direction === "undo" ? state.redo : state.undo).push(entry);
				state.pendingSource = undefined;
				state.expectedSource = after;
				return true;
			},
		};
	}

	private getFile(file: TFile): FileHistory {
		let state = this.files.get(file);
		if (!state) {
			state = { undo: [], redo: [], views: new Map() };
			this.files.set(file, state);
		}
		return state;
	}

	private allEntries(): AnnotationHistoryEntry[] {
		return Array.from(this.files.values()).flatMap(({ undo, redo }) => [...undo, ...redo]);
	}

	private totalBytes(entries: AnnotationHistoryEntry[]): number {
		return entries.reduce((sum, entry) => sum + entry.bytes, 0);
	}

	private entriesBytes(entries: AnnotationHistoryEntry[]): number {
		return this.totalBytes(entries);
	}

	private makeSummary(
		baseEntries: AnnotationHistoryEntry[],
		incomingBytes: number,
		evicted: AnnotationHistoryEntry[],
		autoRedo: AnnotationHistoryEntry[],
		remainingUndoSteps = 0,
	): HistoryCapacitySummary {
		const counts = (entries: AnnotationHistoryEntry[]) => ({
			undo: entries.filter((entry) => this.findStack(entry) === "undo").length,
			redo: entries.filter((entry) => this.findStack(entry) === "redo").length,
		});
		const evictedCounts = counts(evicted);
		const autoRedoCounts = counts(autoRedo);
		const evictedBytes = this.entriesBytes(evicted);
		const autoRedoBytes = this.entriesBytes(autoRedo);
		return {
			currentBytes: this.totalBytes(baseEntries),
			incomingBytes,
			maximumBytes: this.maxBytes,
			makeRoomUndoSteps: evictedCounts.undo,
			makeRoomRedoSteps: evictedCounts.redo,
			makeRoomBytes: evictedBytes,
			branchRedoBytes: autoRedoBytes,
			branchRedoSteps: autoRedoCounts.redo,
			remainingUndoSteps,
			clearAllSteps: baseEntries.length,
			clearAllBytes: this.totalBytes(baseEntries),
		};
	}

	private findStack(entry: AnnotationHistoryEntry): "undo" | "redo" | undefined {
		for (const state of this.files.values()) {
			if (state.undo.includes(entry)) return "undo";
			if (state.redo.includes(entry)) return "redo";
		}
		return undefined;
	}

	private planEvictions(
		allEntries: AnnotationHistoryEntry[],
		state: FileHistory,
		fileUndo: AnnotationHistoryEntry[],
		autoRedo: AnnotationHistoryEntry[],
		incomingBytes: number,
	): { evicted: Set<AnnotationHistoryEntry>; remainingUndoSteps: number } {
		const evicted = new Set<AnnotationHistoryEntry>();
		const candidates = Array.from(this.files.values()).flatMap((fileState) => [
			...fileState.undo.map((entry) => ({ entry, stack: "undo" as const, state: fileState })),
			...fileState.redo.map((entry) => ({ entry, stack: "redo" as const, state: fileState })),
		])
			.filter(({ entry }) => !autoRedo.includes(entry))
			.sort((a, b) => a.entry.sequence - b.entry.sequence);
		let currentUndoCount = fileUndo.length;
		let currentBytes = this.totalBytes(allEntries) - this.entriesBytes(autoRedo) + incomingBytes;
		for (const entry of fileUndo) {
			if (currentUndoCount + 1 <= this.maxDepth) break;
			evicted.add(entry);
			currentUndoCount--;
			currentBytes -= entry.bytes;
		}
		for (const candidate of candidates) {
			if (currentUndoCount + 1 <= this.maxDepth && currentBytes <= this.maxBytes) break;
			const { entry } = candidate;
			if (evicted.has(entry)) continue;
			evicted.add(entry);
			currentBytes -= entry.bytes;
			if (candidate.state === state && candidate.stack === "undo") currentUndoCount--;
		}
		const undoOnFile = state.undo.filter((entry) => !evicted.has(entry));
		return { evicted, remainingUndoSteps: Math.min(this.maxDepth, undoOnFile.length + 1) };
	}

	private removeEntry(entry: AnnotationHistoryEntry): void {
		for (const state of this.files.values()) {
			state.undo = state.undo.filter((candidate) => candidate !== entry);
			state.redo = state.redo.filter((candidate) => candidate !== entry);
		}
	}

	private clearFileHistory(state: FileHistory): void {
		state.undo = [];
		state.redo = [];
	}

	private clearAllHistory(): void {
		for (const state of this.files.values()) this.clearFileHistory(state);
	}
}

export function getAnnotationHistory(owner: object, app: App): AnnotationHistory {
	let manager = managers.get(owner);
	if (!manager) {
		manager = new AnnotationHistory(app);
		managers.set(owner, manager);
	}
	return manager;
}
