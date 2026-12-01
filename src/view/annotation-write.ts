import type { TFile, Vault } from "obsidian";

interface AnnotationWriteResult {
	before: string;
	after: string;
}

export async function writeAnnotationPatch(
	vault: Pick<Vault, "readBinary" | "process">,
	file: TFile,
	original: string,
	isCurrent: () => boolean,
	mutate: (source: string) => string,
	canRetry?: (original: string, current: string) => boolean,
): Promise<AnnotationWriteResult> {
	const encoded = new TextEncoder().encode(original);
	const noChanges = new Error("Annotation patch has no changes.");
	const stale = new Error("The snapshot changed since it was opened; reload it before editing.");
	let retried = false;
	for (;;) {
		const bytes = new Uint8Array(await vault.readBinary(file));
		let before = original;
		const changed = bytes.length !== encoded.length || bytes.some((byte, index) => byte !== encoded[index]);
		if (changed) {
			if (!canRetry) throw new Error("The snapshot changed or is not lossless UTF-8. Reload it before editing.");
			before = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
			const checked = new TextEncoder().encode(before);
			if (checked.length !== bytes.length || checked.some((byte, index) => byte !== bytes[index])) {
				throw new Error("The snapshot is not lossless UTF-8. Reload it before editing.");
			}
		}
		if (!isCurrent()) throw new Error("The snapshot was closed or changed before the edit could be saved.");
		if (changed || retried) {
			if (!canRetry || !canRetry(original, before)) throw stale;
			retried = true;
		}
		try {
			const after = await vault.process(file, (current) => {
				if (!isCurrent()) throw new Error("The snapshot changed since it was opened; reload it before editing.");
				if (current !== before) throw stale;
				const updated = mutate(current);
				if (updated === current) throw noChanges;
				return updated;
			});
			return { before, after };
		} catch (error) {
			if (error === noChanges) return { before, after: before };
			if (error !== stale || !canRetry || retried) throw error;
			retried = true;
		}
	}
}
