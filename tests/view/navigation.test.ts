import { describe, expect, it } from "vitest";
import { App, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { buildAnnotationSubpath } from "commons/links";
import { createTextQuoteSelector } from "commons/text-anchor";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { createDocumentTextIndex } from "../../src/view/document-text";
import { resolveSubpathRange } from "../../src/view/navigation";

describe("HTML++ quote navigation", () => {
	it("resolves and returns a DOM range for a quote link", () => {
		const root = document.createElement("div");
		root.innerHTML = "intro <b>target phrase</b> ending";
		const index = createDocumentTextIndex(root);
		const text = index.text;
		const start = text.indexOf("target");
		const selector = createTextQuoteSelector(text, start, start + "target phrase".length);
		const subpath = buildAnnotationSubpath({ type: "quote", quote: selector, color: "blue" });

		expect(resolveSubpathRange(index, subpath)?.range.toString()).toBe("target phrase");
	});

	it("keeps ordinary heading links and unresolved quotes out of annotation navigation", () => {
		const root = document.createElement("div");
		root.textContent = "ordinary text";
		const index = createDocumentTextIndex(root);

		expect(resolveSubpathRange(index, "#heading")).toBeNull();
		expect(resolveSubpathRange(index, "#q=missing&p=&s=")).toBeNull();
	});

	it("records quote subpath changes in view history and restores ephemeral state", async () => {
		const app = new App();
		const view = new HtmlPlusPlusView(
			{ app } as unknown as WorkspaceLeaf,
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const result: ViewStateResult = { history: false };
		const subpath = "#q=phrase&p=before%20&s=%20after";

		await view.setState({ file: "page.html", subpath }, result);

		expect(result.history).toBe(true);
		expect(view.getEphemeralState().subpath).toBe(subpath);
	});
});
