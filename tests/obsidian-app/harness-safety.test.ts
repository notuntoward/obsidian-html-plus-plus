import { describe, expect, it } from "vitest";
import { shouldReportMainVaultChanges } from "./harness-config";

describe("disposable Obsidian harness safety", () => {
	it("keeps Main-vault reporting opt-in", () => {
		expect(shouldReportMainVaultChanges({})).toBe(false);
		expect(shouldReportMainVaultChanges({ HPP_REPORT_MAIN_CHANGES: "0" })).toBe(false);
		expect(shouldReportMainVaultChanges({ HPP_REPORT_MAIN_CHANGES: "true" })).toBe(false);
		expect(shouldReportMainVaultChanges({ HPP_REPORT_MAIN_CHANGES: "1" })).toBe(true);
	});
});
