import type { TFile, Vault } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { writeAnnotationPatch } from "../../src/view/annotation-write";

describe("annotation write transaction", () => {
	const file = { path: "snapshot.html" } as TFile;

	function vaultWith(binary: Uint8Array, current: string): Pick<Vault, "readBinary" | "process"> {
		return {
			readBinary: vi.fn(async () => Uint8Array.from(binary).buffer),
			process: vi.fn(async (_file, callback) => callback(current)),
		};
	}

	it("applies a patch to the current file only after checking its original bytes", async () => {
		const source = "<!-- é -->original";
		const vault = vaultWith(new TextEncoder().encode(source), source);
		await expect(writeAnnotationPatch(vault, file, source, () => true,
			(current) => current.replace("original", "edited"))).resolves.toBe("<!-- é -->edited");
	});

	it("rejects changes between the binary read and vault.process", async () => {
		const source = "original";
		const mutate = vi.fn((current: string) => current + " edit");
		const vault = vaultWith(new TextEncoder().encode(source), "external update");
		await expect(writeAnnotationPatch(vault, file, source, () => true, mutate)).rejects.toThrow("snapshot changed");
		expect(mutate).not.toHaveBeenCalled();
	});

	it("rejects a file that closes after the binary read but before the process callback", async () => {
		const source = "original";
		const mutate = vi.fn((current: string) => current + " edit");
		let current = true;
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.process = vi.fn(async (_file, callback) => {
			current = false;
			return callback(source);
		});
		await expect(writeAnnotationPatch(vault, file, source, () => current, mutate))
			.rejects.toThrow("snapshot changed");
		expect(mutate).not.toHaveBeenCalled();
	});

	it("rejects non-UTF-8 bytes and closed files without writing", async () => {
		const invalid = vaultWith(new Uint8Array([0xff]), "\ufffd");
		await expect(writeAnnotationPatch(invalid, file, "\ufffd", () => true, (value) => value))
			.rejects.toThrow("not lossless UTF-8");
		expect(invalid.process).not.toHaveBeenCalled();
		const closed = vaultWith(new TextEncoder().encode("original"), "original");
		await expect(writeAnnotationPatch(closed, file, "original", () => false, (value) => value))
			.rejects.toThrow("closed or changed");
		expect(closed.process).not.toHaveBeenCalled();
	});
});
