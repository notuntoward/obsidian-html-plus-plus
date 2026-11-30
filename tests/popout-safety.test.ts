import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = resolve(directory, entry.name);
		return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith(".ts") ? [path] : [];
	});
}

describe("HTML++ pop-out safety", () => {
	it("does not access bare main-window globals in plugin source", () => {
		const forbidden = /(?<![\w$.])(?:document|window|navigator|localStorage)\s*(?:\.|\[)/;
		const violations = sourceFiles(resolve(import.meta.dirname, "../src")).flatMap((path) => {
			const source = readFileSync(path, "utf8")
				.replace(/\/\*[\s\S]*?\*\//g, "")
				.replace(/(^|\s)\/\/.*$/gm, "")
				.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gs, "");
			return forbidden.test(source) ? [path] : [];
		});

		expect(violations).toEqual([]);
	});
});
