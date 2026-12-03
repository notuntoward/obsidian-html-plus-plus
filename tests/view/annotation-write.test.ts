import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { TFile, Vault } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import {
	AnnotationWriteCancelledError,
	writeAnnotationPatch,
} from "../../src/view/annotation-write";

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
			(current) => current.replace("original", "edited"))).resolves.toEqual({
				before: source, after: "<!-- é -->edited",
			});
	});

	it("does not save a no-op patch", async () => {
		const source = "<!-- unchanged -->";
		const save = vi.fn();
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.process = vi.fn(async (_file, callback) => {
			const result = callback(source);
			save(result);
			return result;
		});
		await expect(writeAnnotationPatch(vault, file, source, () => true, (current) => current))
			.resolves.toEqual({ before: source, after: source });
		expect(save).not.toHaveBeenCalled();
	});

	it("asks for history capacity before writing and commits history only after the save succeeds", async () => {
		const source = "original";
		const order: string[] = [];
		const prepared = { commit: vi.fn(() => { order.push("history"); return true; }) };
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.process = vi.fn(async (_file, callback) => {
			order.push("write");
			return callback(source);
		});

		await expect(writeAnnotationPatch(vault, file, source, () => true,
			(current) => current + " edit", undefined, async (before, after) => {
				expect(before).toBe(source);
				expect(after).toBe("original edit");
				order.push("prepare");
				return prepared;
			})).resolves.toMatchObject({ historyRecorded: true });

		expect(order).toEqual(["prepare", "write", "history"]);
	});

	it("does not write or mutate history when capacity is declined", async () => {
		const source = "original";
		const vault = vaultWith(new TextEncoder().encode(source), source);
		const commit = vi.fn();

		await expect(writeAnnotationPatch(vault, file, source, () => true,
			(current) => current + " edit", undefined, async () => null))
			.rejects.toBeInstanceOf(AnnotationWriteCancelledError);

		expect(vault.process).not.toHaveBeenCalled();
		expect(commit).not.toHaveBeenCalled();
	});

	it("does not commit an undo entry if the snapshot write fails", async () => {
		const source = "original";
		const failure = new Error("storage failure");
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.process = vi.fn(async () => { throw failure; });
		const prepared = { commit: vi.fn(() => true) };

		await expect(writeAnnotationPatch(vault, file, source, () => true,
			(current) => current + " edit", undefined, async () => prepared))
			.rejects.toBe(failure);

		expect(prepared.commit).not.toHaveBeenCalled();
	});

	it.each(["singlefile-structure.html", "shadow-template.html"])(
		"preserves every byte and does not write on a no-op for %s",
		async (fixture) => {
			const bytes = readFileSync(resolve("tests", "fixtures", fixture));
			const source = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
			const save = vi.fn();
			const vault = vaultWith(bytes, source);
			vault.process = vi.fn(async (_file, callback) => {
				const result = callback(source);
				save(result);
				return result;
			});

			const result = await writeAnnotationPatch(vault, file, source, () => true, (current) => current);

			expect(Buffer.from(result.after, "utf8")).toEqual(bytes);
			expect(save).not.toHaveBeenCalled();
		},
	);

	it("propagates process failures rather than treating them as no-op saves", async () => {
		const source = "original";
		const failure = new Error("storage failure");
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.process = vi.fn(async () => { throw failure; });
		await expect(writeAnnotationPatch(vault, file, source, () => true, (current) => current))
			.rejects.toBe(failure);
	});

	it("rejects changes between the binary read and vault.process", async () => {
		const source = "original";
		const mutate = vi.fn((current: string) => current + " edit");
		const vault = vaultWith(new TextEncoder().encode(source), "external update");
		await expect(writeAnnotationPatch(vault, file, source, () => true, mutate)).rejects.toThrow("snapshot changed");
		expect(mutate).not.toHaveBeenCalled();
	});

	it("retries one verified external change and returns the actual undo baseline", async () => {
		const source = "note=old; unrelated=old";
		const external = "note=old; unrelated=new";
		const vault = vaultWith(new TextEncoder().encode(external), external);
		const retry = vi.fn((before: string, current: string) =>
			before.startsWith("note=old;") && current.startsWith("note=old;"));
		await expect(writeAnnotationPatch(vault, file, source, () => true,
			(current) => current.replace("note=old", "note=edited"), retry))
			.resolves.toEqual({ before: external, after: "note=edited; unrelated=new" });
		expect(retry).toHaveBeenCalledOnce();
		expect(vault.process).toHaveBeenCalledOnce();
	});

	it("does not save a no-op retry and preserves the external UTF-8 BOM", async () => {
		const source = "\ufeffnote=old; unrelated=old";
		const external = "\ufeffnote=old; unrelated=new";
		const save = vi.fn();
		const vault = vaultWith(new TextEncoder().encode(external), external);
		vault.process = vi.fn(async (_file, callback) => {
			const result = callback(external);
			save(result);
			return result;
		});
		await expect(writeAnnotationPatch(vault, file, source, () => true, (current) => current, () => true))
			.resolves.toEqual({ before: external, after: external });
		expect(save).not.toHaveBeenCalled();
	});

	it("retries at most once if the file changes between the binary read and process", async () => {
		const source = "original";
		const vault = vaultWith(new TextEncoder().encode(source), source);
		vault.readBinary = vi.fn()
			.mockResolvedValueOnce(new TextEncoder().encode(source).buffer)
			.mockResolvedValueOnce(new TextEncoder().encode("external").buffer);
		vault.process = vi.fn()
			.mockImplementationOnce(async (_file, callback) => callback("external"))
			.mockImplementationOnce(async (_file, callback) => callback("changed again"));
		const retry = vi.fn(() => true);
		await expect(writeAnnotationPatch(vault, file, source, () => true, (current) => current + " edit", retry))
			.rejects.toThrow("snapshot changed");
		expect(retry).toHaveBeenCalledOnce();
		expect(vault.process).toHaveBeenCalledTimes(2);
	});

	it("rejects a conflicting or non-UTF-8 external file without writing", async () => {
		const source = "note=old";
		const conflict = vaultWith(new TextEncoder().encode("note=external"), "note=external");
		await expect(writeAnnotationPatch(conflict, file, source, () => true,
			(current) => current + " edit", () => false)).rejects.toThrow("snapshot changed");
		expect(conflict.process).not.toHaveBeenCalled();
		const invalid = vaultWith(new Uint8Array([0xff]), "\ufffd");
		await expect(writeAnnotationPatch(invalid, file, source, () => true,
			(current) => current + " edit", () => true)).rejects.toThrow("not lossless UTF-8");
		expect(invalid.process).not.toHaveBeenCalled();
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
