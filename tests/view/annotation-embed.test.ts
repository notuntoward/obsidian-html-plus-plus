import { afterEach, describe, expect, it, vi } from "vitest";
import { App, TFile, type MarkdownPostProcessorContext } from "obsidian";
import HtmlPlusPlusPlugin from "../../src/main";
import { registerAnnotationEmbeds } from "../../src/view/annotation-embed";
import * as hoverPreview from "../../src/view/hover-preview";

function prepareEmbed(src: string, doc: Document = document): HTMLElement {
	const element = doc.createElement("span");
	element.className = "internal-embed file-embed mod-generic";
	element.setAttribute("src", src);
	Object.assign(element, {
		hasClass: (name: string) => element.classList.contains(name),
		addClass: (name: string) => element.classList.add(name),
		removeClass: (name: string) => element.classList.remove(name),
		empty: () => element.replaceChildren(),
		createEl: (tag: string, options: { cls?: string; text?: string; attr?: Record<string, string> }) => {
			const child = doc.createElement(tag);
			if (options.cls) child.className = options.cls;
			if (options.text) child.textContent = options.text;
			for (const [name, value] of Object.entries(options.attr ?? {})) child.setAttribute(name, value);
			element.append(child);
			return child;
		},
		createDiv: (options: { cls: string; text: string }) => {
			const child = doc.createElement("div");
			child.className = options.cls;
			child.textContent = options.text;
			element.append(child);
			return child;
		},
	});
	doc.body.append(element);
	return element;
}

function createContext(sourcePath: string): MarkdownPostProcessorContext {
	return {
		sourcePath, docId: "test", frontmatter: null,
		addChild: vi.fn(), getSectionInfo: () => null,
	};
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

describe("annotation embeds", () => {
	it("renders the native highlight as text and leaves unrelated embeds alone", async () => {
		const app = new App();
		const file = new TFile();
		file.path = "captures/page.html";
		file.basename = "page";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: vi.fn(() => file) });
		Object.defineProperty(app.vault, "cachedRead", {
			value: vi.fn(async () => '<p>before <mark class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">quoted text</mark> after</p>'),
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus" } as never);
		const register = vi.spyOn(plugin, "registerMarkdownPostProcessor");
		registerAnnotationEmbeds(plugin);
		const processor = register.mock.calls[0][0];
		const root = document.createElement("div");
		const embed = prepareEmbed("page.html#hl=1");
		const other = prepareEmbed("page.html#heading");
		root.append(embed, other);
		document.body.append(root);
		processor(root, createContext("notes/source.md"));
		await vi.waitFor(() => expect(embed.querySelector("blockquote")?.textContent).toBe("quoted text"));
		expect(embed.style.getPropertyValue("--hpp-embed-color-light")).toBe("#95d0ff");
		expect(embed.querySelector("button")?.textContent).toBe("Open annotation in page");
		expect(other.classList.contains("hpp-annotation-embed")).toBe(false);
	});

	it("shows a clear error for a missing snapshot", async () => {
		const app = new App();
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: () => null });
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus" } as never);
		const register = vi.spyOn(plugin, "registerMarkdownPostProcessor");
		registerAnnotationEmbeds(plugin);
		const embed = prepareEmbed("missing.html#hl=1");
		register.mock.calls[0][0](embed, createContext("source.md"));
		await vi.waitFor(() => expect(embed.textContent).toContain("Snapshot not found."));
	});

	it("does not let an older read overwrite a changed embed target", async () => {
		const app = new App();
		const file = new TFile();
		file.basename = "page";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: () => file });
		let finishFirst: (source: string) => void = () => {};
		const first = new Promise<string>((resolve) => { finishFirst = resolve; });
		Object.defineProperty(app.vault, "cachedRead", {
			value: vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(
				'<mark class="single-file-highlight" data-singlefile-highlight-id="2">new target</mark>',
			),
		});
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus" } as never);
		const register = vi.spyOn(plugin, "registerMarkdownPostProcessor");
		registerAnnotationEmbeds(plugin);
		const embed = prepareEmbed("page.html#hl=1");
		const context = createContext("source.md");
		register.mock.calls[0][0](embed, context);
		embed.setAttribute("src", "page.html#hl=2");
		register.mock.calls[0][0](embed, context);
		await vi.waitFor(() => expect(embed.querySelector("blockquote")?.textContent).toBe("new target"));
		finishFirst('<mark class="single-file-highlight" data-singlefile-highlight-id="1">old target</mark>');
		await first;
		await Promise.resolve();
		expect(embed.querySelector("blockquote")?.textContent).toBe("new target");
	});

	it("resolves quote embeds and opens them in the containing pop-out", async () => {
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(doc, "defaultView", { value: frame.contentWindow });
		const app = new App();
		const file = new TFile();
		file.path = "page.html";
		file.basename = "page";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", { value: () => file });
		Object.defineProperty(app.vault, "cachedRead", { value: async () => "<p>before quoted text after</p>" });
		const open = vi.spyOn(hoverPreview, "openPreviewTarget").mockResolvedValue();
		const plugin = new HtmlPlusPlusPlugin(app, { id: "html-plus-plus" } as never);
		const register = vi.spyOn(plugin, "registerMarkdownPostProcessor");
		registerAnnotationEmbeds(plugin);
		const embed = prepareEmbed("page.html#q=quoted+text&p=&s=", doc);
		register.mock.calls[0][0](embed, createContext("source.md"));
		await vi.waitFor(() => expect(embed.querySelector("blockquote")?.textContent).toBe("quoted text"));
		embed.querySelector("button")?.click();
		expect(open).toHaveBeenCalledWith(app, file, "#q=quoted+text&p=&s=", frame.contentWindow);
	});
});
