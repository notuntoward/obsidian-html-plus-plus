import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { PdfEditHistory } from "../../src/view/pdf-edit-history";

const digest = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
const bytes = (text: string) => new TextEncoder().encode(text);

describe("PDF edit history", () => {
	it("undoes and redoes successive incremental edits and clears redo after a new edit", async () => {
		const history = new PdfEditHistory(digest);
		let disk: Uint8Array = bytes("base");
		const publish = async (expected: Uint8Array, target: Uint8Array) => {
			expect(disk).toEqual(expected);
			disk = target;
			return true;
		};
		history.record("a.pdf", bytes("base"), bytes("base-one"));
		disk = bytes("base-one");
		history.record("a.pdf", disk, bytes("base-one-two"));
		disk = bytes("base-one-two");
		expect(await history.restore("a.pdf", "undo", disk, publish)).toBe(true);
		expect(new TextDecoder().decode(disk)).toBe("base-one");
		expect(await history.restore("a.pdf", "redo", disk, publish)).toBe(true);
		expect(new TextDecoder().decode(disk)).toBe("base-one-two");
		await history.restore("a.pdf", "undo", disk, publish);
		history.record("a.pdf", disk, bytes("base-one-new"));
		expect(history.available("a.pdf", "redo")).toBe(false);
	});


	it("enforces the shared suffix budget and evicts old history", () => {
		const history = new PdfEditHistory(digest, 5);
		expect(history.canRecord(bytes("base"), bytes("base123456"))).toBe(false);
		history.record("a.pdf", bytes("base"), bytes("base123"));
		history.record("b.pdf", bytes("base"), bytes("base456"));
		expect(history.available("a.pdf", "undo")).toBe(false);
		expect(history.available("b.pdf", "undo")).toBe(true);
	});

	it("serializes operations, including after a failure", async () => {
		const history = new PdfEditHistory(digest);
		const events: string[] = [];
		let release = () => {};
		const wait = new Promise<void>((resolve) => { release = resolve; });
		const first = history.runExclusive(async () => { events.push("first"); await wait; throw new Error("failed"); });
		const second = history.runExclusive(async () => { events.push("second"); });
		await Promise.resolve();
		expect(events).toEqual(["first"]);
		release();
		await expect(first).rejects.toThrow("failed");
		await second;
		expect(events).toEqual(["first", "second"]);
	});

	it("refuses external changes and leaves history intact on publish failure", async () => {
		const history = new PdfEditHistory(digest);
		history.record("a.pdf", bytes("base"), bytes("base-edit"));
		await expect(history.restore("a.pdf", "undo", bytes("external"), async () => true)).rejects.toThrow("changed");
		expect(await history.restore("a.pdf", "undo", bytes("base-edit"), async () => false)).toBe(false);
		expect(history.available("a.pdf", "undo")).toBe(true);
	});
});
