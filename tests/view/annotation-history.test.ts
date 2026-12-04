import type { App, TFile } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import {
	AnnotationHistory,
	type HistoryCapacityChoice,
	type HistoryCapacitySummary,
} from "../../src/view/annotation-history";
import type { BytePatch } from "../../src/view/byte-patches";

function createHistory(
	chooseCapacity: (summary: HistoryCapacitySummary, oversized: boolean) => Promise<HistoryCapacityChoice>,
	maxDepth = 10,
	maxBytes = 16 * 1024 * 1024,
): AnnotationHistory {
	return new AnnotationHistory({} as App, chooseCapacity, maxDepth, maxBytes);
}

async function write(history: AnnotationHistory, file: TFile, before: string, after: string): Promise<boolean | null> {
	const patches = createPatch(before, after);
	const prepared = await history.prepareNewWrite(file, before, after, patches);
	if (!prepared) return null;
	return prepared.commit();
}

function createPatch(before: string, after: string): BytePatch[] {
	let prefix = 0;
	while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
	let suffix = 0;
	while (suffix < before.length - prefix && suffix < after.length - prefix &&
		before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
	return [{
		start: new TextEncoder().encode(before.slice(0, prefix)).length,
		expected: new TextEncoder().encode(before.slice(prefix, before.length - suffix)),
		replacement: new TextEncoder().encode(after.slice(prefix, after.length - suffix)),
	}];
}

function makeLargeSource(length: number): string {
	let seed = 0x12345678;
	const chunks: string[] = [];
	let chunk = "";
	for (let index = 0; index < length; index++) {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		chunk += String.fromCharCode(32 + seed % 95);
		if (chunk.length === 8192) {
			chunks.push(chunk);
			chunk = "";
		}
	}
	if (chunk) chunks.push(chunk);
	return chunks.join("");
}

describe("shared annotation undo history", () => {
	it("keeps tiny edits to a multi-megabyte snapshot within the history limit and restores them", async () => {
		const choose = vi.fn(async () => "make-room" as const);
		const history = createHistory(choose);
		const file = { path: "large-snapshot.html" } as TFile;
		const source = makeLargeSource(2_400_000);
		const afterHighlight = source.slice(0, 100) + "<mark>" + source.slice(100);
		const afterNote = afterHighlight.slice(0, 200) + "<note>" + afterHighlight.slice(200);

		await write(history, file, source, afterHighlight);
		const highlightEntry = history.peek(file, "undo")!;
		await write(history, file, afterHighlight, afterNote);

		expect(choose).not.toHaveBeenCalled();
		const noteEntry = history.peek(file, "undo")!;
		expect(highlightEntry.bytes + noteEntry.bytes).toBeLessThan(4096);
		expect(history.getRestoreSources(file, "undo", noteEntry)).toEqual({
			expected: afterNote,
			target: afterHighlight,
		});
		history.prepareRestore(file, "undo", noteEntry, afterNote, afterHighlight).commit();
		expect(history.getRestoreSources(file, "undo", highlightEntry).target).toBe(source);
		history.prepareRestore(file, "undo", highlightEntry, afterHighlight, source).commit();
		expect(history.getRestoreSources(file, "redo", highlightEntry).target).toBe(afterHighlight);
	});

	it("automatically evicts the oldest undo entry at the per-snapshot depth limit", async () => {
		const choose = vi.fn(async () => "make-room" as const);
		const history = createHistory(choose, 2);
		const file = { path: "snapshot.html" } as TFile;

		await write(history, file, "zero", "one");
		const oldest = history.peek(file, "undo")!;
		await write(history, file, "one", "two");
		await write(history, file, "two", "three");

		expect(choose).not.toHaveBeenCalled();
		const newest = history.peek(file, "undo")!;
		expect(newest).not.toBe(oldest);
		expect(history.getRestoreSources(file, "undo", newest)).toEqual({ expected: "three", target: "two" });
		history.prepareRestore(file, "undo", newest, "three", "two").commit();
		const previous = history.peek(file, "undo")!;
		expect(history.getRestoreSources(file, "undo", previous)).toEqual({ expected: "two", target: "one" });
		history.prepareRestore(file, "undo", previous, "two", "one").commit();
		expect(history.peek(file, "undo")).toBeUndefined();
	});

	it("reverses multiple patches with offsets adjusted for earlier replacements", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		const before = "alpha beta gamma";
		const after = "<b>alpha</b> beta <i>gamma</i>";
		const encoder = new TextEncoder();
		const patches: BytePatch[] = [
			{ start: 0, expected: encoder.encode("alpha"), replacement: encoder.encode("<b>alpha</b>") },
			{ start: 11, expected: encoder.encode("gamma"), replacement: encoder.encode("<i>gamma</i>") },
		];
		const prepared = await history.prepareNewWrite(file, before, after, patches);
		prepared?.commit();
		const entry = history.peek(file, "undo")!;

		expect(history.getRestoreSources(file, "undo", entry)).toEqual({ expected: after, target: before });
		history.prepareRestore(file, "undo", entry, after, before).commit();
		expect(history.getRestoreSources(file, "redo", entry)).toEqual({ expected: before, target: after });
	});

	it("shares history between live views and clears it when the last view closes", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		const firstView = {};
		const secondView = {};
		history.registerView(file, firstView, () => false);
		history.registerView(file, secondView, () => false);
		history.acceptLoadedSource(file, "before");

		await write(history, file, "before", "after");
		const entry = history.peek(file, "undo")!;
		expect(history.getRestoreSources(file, "undo", entry)).toEqual({ expected: "after", target: "before" });

		history.unregisterView(file, firstView);
		expect(history.peek(file, "undo")).toBe(entry);
		history.unregisterView(file, secondView);
		expect(history.peek(file, "undo")).toBeUndefined();
	});

	it("preserves shared history through a file rename", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "before.html" } as TFile;
		await write(history, file, "before", "after");

		file.path = "renamed.html";
		expect(history.getRestoreSources(file, "undo", history.peek(file, "undo")!).target).toBe("before");
	});

	it("moves entries between undo and redo and drops redo after a new edit", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		history.acceptLoadedSource(file, "zero");
		await write(history, file, "zero", "one");
		const entry = history.peek(file, "undo")!;

		history.prepareRestore(file, "undo", entry, "one", "zero").commit();
		expect(history.peek(file, "undo")).toBeUndefined();
		expect(history.peek(file, "redo")).toBe(entry);

		await write(history, file, "zero", "branch");
		expect(history.peek(file, "redo")).toBeUndefined();
		expect(history.getRestoreSources(file, "undo", history.peek(file, "undo")!).expected).toBe("branch");
	});

	it("does not mistake another view's in-flight HTML++ save for an external edit", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		history.acceptLoadedSource(file, "zero");
		await write(history, file, "zero", "one");
		const prepared = await history.prepareNewWrite(file, "one", "two", createPatch("one", "two"));
		prepared?.begin?.();

		expect(history.acceptModifiedSource(file, "two")).toBe(true);
		prepared?.commit();

		expect(history.getRestoreSources(file, "undo", history.peek(file, "undo")!))
			.toEqual({ expected: "two", target: "one" });
	});

	it("clears older history when an in-flight write does not complete", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		history.acceptLoadedSource(file, "zero");
		await write(history, file, "zero", "one");
		const prepared = await history.prepareNewWrite(file, "one", "two", createPatch("one", "two"));
		prepared?.begin?.();
		history.acceptModifiedSource(file, "two");
		prepared?.abort?.();

		expect(history.peek(file, "undo")).toBeUndefined();
	});

	it("refuses stale restores and clears history after an external modification", async () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		history.acceptLoadedSource(file, "before");
		await write(history, file, "before", "after");
		expect(history.acceptModifiedSource(file, "external")).toBe(false);
		const entry = history.peek(file, "undo");

		expect(entry).toBeUndefined();
		expect(() => history.prepareRestore(file, "undo", {
			patches: [], bytes: 22, sequence: 1,
		}, "external", "before")).toThrow("snapshot changed");
	});

	it("blocks edits in one view while another view has an unsaved note draft", () => {
		const history = createHistory(async () => "make-room");
		const file = { path: "snapshot.html" } as TFile;
		const firstView = {};
		const secondView = {};
		history.registerView(file, firstView, () => false);
		history.registerView(file, secondView, () => true);

		expect(history.hasUnsavedNotesInOtherViews(file, firstView)).toBe(true);
		expect(history.hasUnsavedNotesInOtherViews(file, secondView)).toBe(false);
	});

	it("asks before evicting the minimum old history needed for the byte cap", async () => {
		const choose = vi.fn(async (_summary: HistoryCapacitySummary, _oversized: boolean) => "make-room" as const);
		const history = createHistory(choose, 10, 800);
		const file = { path: "snapshot.html" } as TFile;
		await write(history, file, "a", "ab");
		await write(history, file, "ab", "abcd");

		await write(history, file, "abcd", "abcdefghi");

		expect(choose).toHaveBeenCalledOnce();
		expect(choose.mock.calls[0][0]).toMatchObject({
			currentBytes: 547,
			incomingBytes: 277,
			makeRoomUndoSteps: 1,
			makeRoomRedoSteps: 0,
			makeRoomBytes: 273,
			remainingUndoSteps: 2,
			clearAllSteps: 2,
			clearAllBytes: 547,
		});
		expect(history.getRestoreSources(file, "undo", history.peek(file, "undo")!).target).toBe("abcd");
	});

	it("reports automatic redo invalidation separately from history removed to meet the cap", async () => {
		const choose = vi.fn(async (_summary: HistoryCapacitySummary, _oversized: boolean) => "make-room" as const);
		const history = createHistory(choose, 10, 548);
		const first = { path: "first.html" } as TFile;
		const second = { path: "second.html" } as TFile;
		await write(history, first, "a", "b");
		const entry = history.peek(first, "undo")!;
		history.prepareRestore(first, "undo", entry, "b", "a").commit();
		await write(history, second, "x", "y");

		await write(history, first, "a", "abcdef");

		expect(choose.mock.calls[0][0]).toMatchObject({
			makeRoomUndoSteps: 1,
			makeRoomRedoSteps: 0,
			makeRoomBytes: 274,
			branchRedoSteps: 1,
			branchRedoBytes: 274,
		});
	});

	it("clears every snapshot's history when the user chooses the global cleanup", async () => {
		const choose = vi.fn(async (_summary: HistoryCapacitySummary, _oversized: boolean) => "clear-all" as const);
		const history = createHistory(choose, 1, 800);
		const first = { path: "first.html" } as TFile;
		const second = { path: "second.html" } as TFile;
		await write(history, first, "a", "ab");
		await write(history, second, "x", "xy");

		await write(history, first, "ab", "abc");

		expect(choose.mock.calls[0][0].clearAllSteps).toBe(2);
		expect(history.peek(second, "undo")).toBeUndefined();
		expect(history.getRestoreSources(first, "undo", history.peek(first, "undo")!).expected).toBe("abc");
	});

	it("cancels a write without changing history when the user declines capacity cleanup", async () => {
		const choose = vi.fn(async (_summary: HistoryCapacitySummary, _oversized: boolean) => "cancel" as const);
		const history = createHistory(choose, 10, 100);
		const file = { path: "snapshot.html" } as TFile;

		const saved = await write(history, file, "a", "ab");

		expect(saved).toBeNull();
		expect(choose).toHaveBeenCalledOnce();
		expect(history.peek(file, "undo")).toBeUndefined();
	});

	it("requires an explicit choice to clear history and save an individually oversized edit without undo", async () => {
		const choose = vi.fn(async (_summary: HistoryCapacitySummary, _oversized: boolean) => "save-without-undo" as const);
		const history = createHistory(choose, 10, 300);
		const file = { path: "snapshot.html" } as TFile;
		await write(history, file, "a", "ab");

		const saved = await write(history, file, "ab", "a much larger change than the available history can contain");

		expect(saved).toBe(false);
		expect(choose).toHaveBeenCalledOnce();
		expect(choose.mock.calls[0][1]).toBe(true);
		expect(history.peek(file, "undo")).toBeUndefined();
	});

	it("refuses an oversized destructive edit even when the capacity choice would save without undo", async () => {
		const choose = vi.fn(async () => "save-without-undo" as const);
		const history = createHistory(choose, 10, 100);
		const file = { path: "snapshot.html" } as TFile;
		const before = "a";
		const after = "a much larger cleanup";
		const prepared = await history.prepareNewWrite(file, before, after, createPatch(before, after), true);

		expect(prepared).toBeNull();
		expect(choose).toHaveBeenCalledWith(expect.anything(), true, true);
		expect(history.peek(file, "undo")).toBeUndefined();
	});
});
