import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyBytePatches, type BytePatch } from "../src/view/byte-patches";

describe("byte patcher prototype", () => {
	it.each([
		"legacy/index.html",
		"legacy/index_files/style.css",
		"shadow-template.html",
		"singlefile-structure.html",
	])("preserves %s byte-for-byte without edits", (fixture) => {
		const input = readFileSync(resolve("tests", "fixtures", fixture));
		expect(Buffer.from(applyBytePatches(input, []))).toEqual(input);
	});

	it("preserves non-UTF-8 data without edits", () => {
		const input = Buffer.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x50, 0x4b, 0xff, 0x00]);
		expect(Buffer.from(applyBytePatches(input, []))).toEqual(input);
	});

	it("applies byte offsets and leaves other UTF-8 bytes unchanged", () => {
		const input = Buffer.from("é <b>blue</b> end");
		const expected = Buffer.from("blue");
		const result = applyBytePatches(input, [{
			start: input.indexOf(expected),
			expected,
			replacement: Buffer.from("绿"),
		}]);
		expect(Buffer.from(result)).toEqual(Buffer.from("é <b>绿</b> end"));
		expect(input.toString()).toBe("é <b>blue</b> end");
	});

	it.each(["yellow", "pink", "blue", "green"])(
		"changes a %s highlight without changing surrounding fixture bytes",
		(color) => {
			const input = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"));
			const expected = Buffer.from(`single-file-highlight-${color}`);
			const replacement = Buffer.from(`single-file-highlight-${color === "pink" ? "green" : "pink"}`);
			const start = input.indexOf(expected);
			expect(start).toBeGreaterThanOrEqual(0);

			const changed = applyBytePatches(input, [{ start, expected, replacement }]);
			const restored = applyBytePatches(changed, [{
				start,
				expected: replacement,
				replacement: expected,
			}]);
			expect(Buffer.from(restored)).toEqual(input);
			expect(Buffer.from(changed.subarray(0, start))).toEqual(input.subarray(0, start));
			expect(Buffer.from(changed.subarray(start + replacement.length)))
				.toEqual(input.subarray(start + expected.length));
		},
	);

	it("rejects stale, overlapping and out-of-range edits", () => {
		const input = Buffer.from("abcdef");
		const patch = (start: number, expected: string): BytePatch => ({
			start,
			expected: Buffer.from(expected),
			replacement: Buffer.from("x"),
		});
		expect(() => applyBytePatches(input, [patch(1, "wrong")])).toThrow();
		expect(() => applyBytePatches(input, [patch(1, "bc"), patch(2, "cd")])).toThrow("overlapping");
		expect(() => applyBytePatches(input, [patch(-1, "a")])).toThrow("Invalid");
		expect(() => applyBytePatches(input, [patch(6, "a")])).toThrow("Invalid");
	});
});
