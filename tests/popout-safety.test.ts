import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import ts from "typescript";

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = resolve(directory, entry.name);
		return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith(".ts") ? [path] : [];
	});
}

function accessesMainWindow(source: string): boolean {
	const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
	const globals = new Set(["document", "window", "navigator", "localStorage"]);
	let found = false;
	const visit = (node: ts.Node): void => {
		if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
			ts.isIdentifier(node.expression) && globals.has(node.expression.text)) found = true;
		if (!found) ts.forEachChild(node, visit);
	};
	visit(file);
	return found;
}

describe("HTML++ pop-out safety", () => {
	it("distinguishes actual globals from strings and comments, including template expressions", () => {
		expect(accessesMainWindow('const message = "https://example.test/window.location"; // document.body')).toBe(false);
		expect(accessesMainWindow('const value = window.location;')).toBe(true);
		expect(accessesMainWindow('const value = navigator["clipboard"];')).toBe(true);
		expect(accessesMainWindow('const message = `value: ${document.body}`;')).toBe(true);
		expect(accessesMainWindow('const value = element.ownerDocument.body;')).toBe(false);
	});

	it("does not access bare main-window globals in plugin source", () => {
		const violations = sourceFiles(resolve(import.meta.dirname, "../src")).filter((path) =>
			accessesMainWindow(readFileSync(path, "utf8")));

		expect(violations).toEqual([]);
	});
});
