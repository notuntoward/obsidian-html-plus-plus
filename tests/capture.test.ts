import { describe, expect, it } from "vitest";
import { buildCaptureArgs, buildSafeFilename, parseExtraArgs } from "../src/capture";

describe("Stage 6 capture helpers", () => {
	it("parses quoted extra arguments and builds an argument array", () => {
		const extra = parseExtraArgs('--browser-args "headless=true" --cookie cookie');
		expect(extra).toEqual(["--browser-args", "headless=true", "--cookie", "cookie"]);
		expect(buildCaptureArgs(extra, "https://example.com", "C:\\Vault\\Capture.html")).toEqual([
			"--browser-args",
			"headless=true",
			"--cookie",
			"cookie",
			"https://example.com",
			"C:\\Vault\\Capture.html",
		]);
	});

	it("builds a readable, filesystem-safe filename", () => {
		const filename = buildSafeFilename(new URL("https://example.com/docs/page"));
		expect(filename).toMatch(/^example-com-docs-page-\d{4}-.*\.html$/);
		expect(filename).not.toMatch(/[<>:"/\\|?*]/);
	});
});
