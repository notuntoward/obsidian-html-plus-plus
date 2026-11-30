import type { TFile, Vault } from "obsidian";

export async function writeAnnotationPatch(
	vault: Pick<Vault, "readBinary" | "process">,
	file: TFile,
	original: string,
	isCurrent: () => boolean,
	mutate: (source: string) => string,
): Promise<string> {
	const bytes = new Uint8Array(await vault.readBinary(file));
	const encoded = new TextEncoder().encode(original);
	if (bytes.length !== encoded.length || bytes.some((byte, index) => byte !== encoded[index])) {
		throw new Error("The snapshot changed or is not lossless UTF-8. Reload it before editing.");
	}
	if (!isCurrent()) throw new Error("The snapshot was closed or changed before the edit could be saved.");
	return vault.process(file, (current) => {
		if (!isCurrent() || current !== original) {
			throw new Error("The snapshot changed since it was opened; reload it before editing.");
		}
		return mutate(current);
	});
}
