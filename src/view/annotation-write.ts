import type { TFile, Vault } from "obsidian";
import type { BytePatch } from "./byte-patches";

interface AnnotationWriteResult {
	before: string;
	after: string;
	historyRecorded?: boolean;
}

export class AnnotationWriteCancelledError extends Error {
	constructor() {
		super("Annotation write cancelled before saving.");
	}
}

export interface PreparedAnnotationWrite {
	begin?(): void;
	abort?(): void;
	commit(): boolean;
}

export async function writeAnnotationPatch(
	vault: Pick<Vault, "readBinary" | "process">,
	file: TFile,
	original: string,
	isCurrent: () => boolean,
	mutate: (source: string, onPatches?: (patches: BytePatch[]) => void) => string,
	canRetry?: (original: string, current: string) => boolean,
	prepareWrite?: (before: string, after: string, patches?: BytePatch[]) => Promise<PreparedAnnotationWrite | null>,
): Promise<AnnotationWriteResult> {
	const encoded = new TextEncoder().encode(original);
	const stale = new Error("The snapshot changed since it was opened; reload it before editing.");
	const noChanges = new Error("Annotation patch has no changes.");
	let retried = false;
	for (;;) {
		const bytes = new Uint8Array(await vault.readBinary(file));
		let before = original;
		let changed = bytes.length !== encoded.length;
		for (let index = 0; !changed && index < bytes.length; index++) {
			changed = bytes[index] !== encoded[index];
		}
		if (changed) {
			if (!canRetry) throw new Error("The snapshot changed or is not lossless UTF-8. Reload it before editing.");
			before = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
			const checked = new TextEncoder().encode(before);
			let invalidEncoding = checked.length !== bytes.length;
			for (let index = 0; !invalidEncoding && index < bytes.length; index++) {
				invalidEncoding = checked[index] !== bytes[index];
			}
			if (invalidEncoding) {
				throw new Error("The snapshot is not lossless UTF-8. Reload it before editing.");
			}
		}
		if (!isCurrent()) throw new Error("The snapshot was closed or changed before the edit could be saved.");
		if (changed || retried) {
			if (!canRetry || !canRetry(original, before)) throw stale;
			retried = true;
		}
		let updated: string | undefined;
		let sourcePatches: BytePatch[] | undefined;
		try {
			if (prepareWrite) {
				updated = mutate(before, (patches) => { sourcePatches = patches; });
			}
			const prepared = updated !== undefined && updated !== before
				? await prepareWrite?.(before, updated, sourcePatches)
				: undefined;
			if (prepareWrite && updated !== before && !prepared) throw new AnnotationWriteCancelledError();
			prepared?.begin?.();
			let after: string;
			try {
				after = await vault.process(file, (current) => {
					if (!isCurrent()) throw new Error("The snapshot changed since it was opened; reload it before editing.");
					if (current !== before) throw stale;
					const value = updated ?? mutate(current);
					if (value === current) throw noChanges;
					return value;
				});
			} catch (error) {
				prepared?.abort?.();
				throw error;
			}
			const historyRecorded = prepared?.commit();
			return historyRecorded === undefined
				? { before, after }
				: { before, after, historyRecorded };
		} catch (error) {
			if (error === noChanges) return { before, after: before };
			if (error !== stale || !canRetry || retried) throw error;
			retried = true;
		}
	}
}
