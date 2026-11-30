import { App, type TFile } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { HtmlPlusPlusView } from "../../src/view/html-view";

describe("annotation editor safety gate", () => {
	it("does not enter editing mode before byte-safe writing is available", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view.toggleEditorMode();

		expect(view["editorMode"]).toBe(false);
	});

	it("does not enter editing mode through the add-note action", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);

		await view["addEditorNote"]();

		expect(view["editorMode"]).toBe(false);
	});

	it("blocks the write path even if called directly", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view.file = { path: "snapshot.html" } as TFile;
		view["frame"] = document.createElement("iframe");
		view["sourceHtml"] = "<html><body>snapshot</body></html>";
		const mutate = vi.fn((source: string) => source);
		const process = vi.fn();
		Object.defineProperty(view.app.vault, "process", { value: process });

		expect(await view["saveNativeEditor"](mutate)).toBe(false);
		expect(mutate).not.toHaveBeenCalled();
		expect(process).not.toHaveBeenCalled();
	});
});
