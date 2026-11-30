import { App, type TFile } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { HtmlPlusPlusView } from "../../src/view/html-view";

describe("external snapshot changes", () => {
	it("reloads a changed snapshot but not an identical own write", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const file = { path: "snapshot.html" } as TFile;
		view.file = file;
		view["sourceHtml"] = "original";
		const read = vi.fn().mockResolvedValueOnce("original").mockResolvedValueOnce("external");
		Object.defineProperty(view.app.vault, "cachedRead", { value: read });
		const reload = vi.spyOn(view, "onLoadFile").mockResolvedValue();

		await view["refreshModifiedSnapshot"](file);
		expect(reload).not.toHaveBeenCalled();
		await view["refreshModifiedSnapshot"](file);
		expect(reload).toHaveBeenCalledWith(file);
	});

	it("does not discard an unsaved note in a second document", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const file = { path: "snapshot.html" } as TFile;
		view.file = file;
		view["sourceHtml"] = "original";
		Object.defineProperty(view.app.vault, "cachedRead", { value: vi.fn().mockResolvedValue("external") });
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		const textarea = doc.createElement("textarea");
		textarea.defaultValue = "saved";
		textarea.value = "unsaved";
		host.attachShadow({ mode: "open" }).append(textarea);
		doc.body.append(host);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		view["frame"] = frame;
		const reload = vi.spyOn(view, "onLoadFile").mockResolvedValue();

		await view["refreshModifiedSnapshot"](file);
		expect(reload).not.toHaveBeenCalled();
		expect(textarea.value).toBe("unsaved");
	});
});
