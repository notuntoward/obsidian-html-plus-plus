import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function isStructuralLine(line: string): boolean {
	return !line ||
		/^ {0,3}#{1,6}\s/.test(line) ||
		/^ {0,3}([-*+]|\d+\.)\s/.test(line) ||
		/^ {0,3}>/.test(line) ||
		line.startsWith("|") ||
		line.startsWith("```") ||
		line.startsWith("~~~") ||
		line.startsWith("    ") ||
		line.startsWith("\t");
}

function hardWrappedLines(text: string): number[] {
	const violations: number[] = [];
	let inFence = false;
	const lines = text.split(/\r?\n/);
	for (let index = 1; index < lines.length; index += 1) {
		const previous = lines[index - 1];
		const line = lines[index];
		if (/^(`{3}|~{3})/.test(previous)) inFence = !inFence;
		if (inFence) continue;
		const listContinuation = /^ {0,3}([-*+]|\d+\.)\s/.test(previous) &&
			/^ {2,3}\S/.test(line) && !/^ {2,3}([-*+]|\d+\.)\s/.test(line);
		if (listContinuation || (!isStructuralLine(previous) && !isStructuralLine(line))) {
			violations.push(index);
		}
	}
	return violations;
}

describe("README physical-line format", () => {
	it("does not hard-wrap prose or list-item explanations", () => {
		const text = readFileSync(resolve("README.md"), "utf8");
		const violations = hardWrappedLines(text);
		expect(violations, `Hard-wrapped README lines: ${violations.join(", ")}`).toEqual([]);
	});

	it("detects wrapped paragraphs and list items without rejecting nested lists or fences", () => {
		expect(hardWrappedLines("A paragraph\ncontinues.")).toEqual([1]);
		expect(hardWrappedLines("- An item\n  continues.")).toEqual([1]);
		expect(hardWrappedLines("1. An item\n   continues.")).toEqual([1]);
		expect(hardWrappedLines("- An item\n  - Nested item\n\n```\nline one\nline two\n```")).toEqual([]);
	});
});
