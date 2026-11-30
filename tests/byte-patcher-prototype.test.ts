import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type Patch = {
	start: number;
	expected: Uint8Array;
	replacement: Uint8Array;
};

function applyPatches(input: Uint8Array, patches: readonly Patch[]): Uint8Array {
	let cursor = 0;
	let length = input.length;
	for (const patch of patches) {
		if (!Number.isSafeInteger(patch.start) || patch.start < cursor ||
			patch.start + patch.expected.length > input.length) {
			throw new Error("Invalid or overlapping patch");
		}
		for (let i = 0; i < patch.expected.length; i++) {
			if (input[patch.start + i] !== patch.expected[i]) throw new Error("Stale patch");
		}
		cursor = patch.start + patch.expected.length;
		length += patch.replacement.length - patch.expected.length;
	}

	const result = new Uint8Array(length);
	cursor = 0;
	let position = 0;
	for (const patch of patches) {
		const unchanged = input.subarray(cursor, patch.start);
		result.set(unchanged, position);
		position += unchanged.length;
		result.set(patch.replacement, position);
		position += patch.replacement.length;
		cursor = patch.start + patch.expected.length;
	}
	result.set(input.subarray(cursor), position);
	return result;
}

describe("byte patcher prototype", () => {
	it.each([
		"legacy/index.html",
		"legacy/index_files/style.css",
		"shadow-template.html",
		"singlefile-structure.html",
	])("preserves %s byte-for-byte without edits", (fixture) => {
		const input = readFileSync(resolve("tests", "fixtures", fixture));
		expect(Buffer.from(applyPatches(input, []))).toEqual(input);
	});

	it("preserves non-UTF-8 data without edits", () => {
		const input = Buffer.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x50, 0x4b, 0xff, 0x00]);
		expect(Buffer.from(applyPatches(input, []))).toEqual(input);
	});

	it("applies byte offsets and leaves other UTF-8 bytes unchanged", () => {
		const input = Buffer.from("é <b>blue</b> end");
		const expected = Buffer.from("blue");
		const result = applyPatches(input, [{
			start: input.indexOf(expected),
			expected,
			replacement: Buffer.from("绿"),
		}]);
		expect(Buffer.from(result)).toEqual(Buffer.from("é <b>绿</b> end"));
		expect(input.toString()).toBe("é <b>blue</b> end");
	});

	it("rejects stale, overlapping and out-of-range edits", () => {
		const input = Buffer.from("abcdef");
		const patch = (start: number, expected: string): Patch => ({
			start,
			expected: Buffer.from(expected),
			replacement: Buffer.from("x"),
		});
		expect(() => applyPatches(input, [patch(1, "wrong")])).toThrow();
		expect(() => applyPatches(input, [patch(1, "bc"), patch(2, "cd")])).toThrow("overlapping");
		expect(() => applyPatches(input, [patch(-1, "a")])).toThrow("Invalid");
		expect(() => applyPatches(input, [patch(6, "a")])).toThrow("Invalid");
	});
});
