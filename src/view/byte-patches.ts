export interface BytePatch {
	start: number;
	expected: Uint8Array;
	replacement: Uint8Array;
}

export function applyBytePatches(input: Uint8Array, patches: readonly BytePatch[]): Uint8Array {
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
