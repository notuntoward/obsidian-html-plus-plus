interface Revision {
	beforeHash: string;
	afterHash: string;
	baseLength: number;
	suffix: Uint8Array;
}

interface FileHistory {
	undo: Revision[];
	redo: Revision[];
}

type Direction = "undo" | "redo";

/** In-memory incremental revisions; never retain full document snapshots. */
export class PdfEditHistory<HistoryKey = string> {
	private readonly files = new Map<HistoryKey, FileHistory>();
	private queue: Promise<void> = Promise.resolve();
	private usedBytes = 0;

	constructor(private readonly digest: (bytes: Uint8Array) => string, private readonly maxBytes = 16 * 1024 * 1024) {}

	async runExclusive<T>(operation: () => Promise<T>): Promise<T> {
		const previous = this.queue;
		let release = (): void => {};
		this.queue = new Promise<void>((resolve) => { release = resolve; });
		await previous;
		try { return await operation(); } finally { release(); }
	}

	available(path: HistoryKey, direction: Direction): boolean {
		return !!this.files.get(path)?.[direction].length;
	}

	canRecord(before: Uint8Array, after: Uint8Array): boolean {
		return after.length > before.length && after.length - before.length <= this.maxBytes &&
			before.every((value, index) => after[index] === value);
	}

	record(path: HistoryKey, before: Uint8Array, after: Uint8Array): void {
		if (!this.canRecord(before, after)) throw new Error("PDF revision cannot be retained safely for undo.");
		let state = this.files.get(path);
		if (!state) {
			state = { undo: [], redo: [] };
			this.files.set(path, state);
		}
		const current = state.undo[state.undo.length - 1]?.afterHash ?? state.redo[state.redo.length - 1]?.beforeHash;
		if (current && current !== this.digest(before)) this.clear(path);
		state = this.files.get(path) ?? { undo: [], redo: [] };
		this.files.set(path, state);
		for (const revision of state.redo) this.usedBytes -= revision.suffix.length;
		state.redo = [];
		const suffix = after.slice(before.length);
		while (this.usedBytes + suffix.length > this.maxBytes) {
			const other = [...this.files.keys()].find((key) => key !== path);
			if (other) { this.clear(other); continue; }
			const oldest = state.undo.shift();
			if (!oldest) throw new Error("PDF undo history capacity exceeded.");
			this.usedBytes -= oldest.suffix.length;
		}
		state.undo.push({ beforeHash: this.digest(before), afterHash: this.digest(after), baseLength: before.length, suffix });
		this.usedBytes += suffix.length;
	}

	async restore(path: HistoryKey, direction: Direction, current: Uint8Array,
		publish: (expected: Uint8Array, target: Uint8Array) => Promise<boolean>): Promise<boolean> {
		const state = this.files.get(path);
		const entry = state?.[direction][state[direction].length - 1];
		if (!state || !entry) return false;
		const expectedHash = direction === "undo" ? entry.afterHash : entry.beforeHash;
		if (this.digest(current) !== expectedHash) throw new Error("The PDF changed since this history entry was recorded.");
		let target: Uint8Array;
		if (direction === "undo") {
			target = current.slice(0, entry.baseLength);
		} else {
			target = new Uint8Array(entry.baseLength + entry.suffix.length);
			target.set(current);
			target.set(entry.suffix, entry.baseLength);
		}
		const targetHash = direction === "undo" ? entry.beforeHash : entry.afterHash;
		if (this.digest(target) !== targetHash) throw new Error("The PDF history entry failed verification.");
		if (!await publish(current, target)) return false;
		state[direction].pop();
		state[direction === "undo" ? "redo" : "undo"].push(entry);
		return true;
	}

	clear(path: HistoryKey): void {
		const state = this.files.get(path);
		if (!state) return;
		for (const entry of [...state.undo, ...state.redo]) this.usedBytes -= entry.suffix.length;
		this.files.delete(path);
	}
}
