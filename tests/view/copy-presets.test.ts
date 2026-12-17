import { describe, expect, it } from "vitest";
import { copyPresetActionLabel, renderCopyPayload, type CopyPresetSettings, type CopyTarget } from "../../src/view/copy-presets";

const target: CopyTarget = {
	path: "Captures/Page.html",
	basename: "Page",
	subpath: "#hl=7&color=blue",
	externalUrl: null,
	text: "First line\n  second | [line]",
	color: "blue",
	colorLabel: "Definition",
	title: "Page title",
	url: "https://example.com/page",
	id: "7",
};
const external = { ...target, externalUrl: "obsidian://open?file=Page.html%23hl%3D7" };

function render(preset: CopyPresetSettings["linkTemplatePreset"], extra: Partial<CopyPresetSettings> = {}, to = target): string {
	return renderCopyPayload({ linkTemplatePreset: preset, linkTemplate: "{{link}}", ...extra }, to);
}

describe("copy presets", () => {
	it("adds PDF page and selection variables without changing HTML output", () => {
		const pdf = {
			...target,
			path: "Sample.pdf",
			basename: "Sample",
			subpath: "#page=2&selection=2,7,2,21&color=yellow",
			text: "of the fixture",
			page: 2,
			selection: "2,7,2,21",
		};
		expect(render("destination", {}, pdf)).toBe(
			"[[Sample.pdf#page=2&selection=2,7,2,21&color=yellow]]",
		);
		expect(render("inline", { linkDisplayTemplates: { inline: "{{text}} (p.{{page}}, {{selection}})" } }, pdf)).toBe(
			"[[Sample.pdf#page=2&selection=2,7,2,21&color=yellow|of the fixture (p.2, 2,7,2,21)]]",
		);
	});

	it("keeps legacy quote and callout output", () => {
		expect(render("quote")).toBe('> "First line\n  second | [line]"\n> [[Captures/Page.html#hl=7&color=blue]]');
		expect(render("callout")).toBe("> [!HTML|blue] [[Captures/Page.html#hl=7&color=blue|First line second \\| \\[line\\]]]");
	});

	it("renders the chooser presets for internal and external targets", () => {
		expect(render("destination")).toBe("[[Captures/Page.html#hl=7&color=blue]]");
		expect(render("destination", {}, external)).toBe(external.externalUrl);
		expect(render("inline")).toBe("[[Captures/Page.html#hl=7&color=blue|First line second \\| \\[line\\]]]");
		expect(render("inline", {}, external)).toBe(`[First line second | \\[line\\]](${external.externalUrl})`);
		expect(render("compactQuote")).toBe("> First line second | [line] [[Captures/Page.html#hl=7&color=blue|Page]]");
	});

	it("uses a per-preset display template and falls back to the basename when it renders empty", () => {
		expect(render("inline", { linkDisplayTemplates: { inline: "{{colorLabel}}: {{title}}" } })).toBe(
			"[[Captures/Page.html#hl=7&color=blue|Definition: Page title]]",
		);
		expect(render("inline", { linkDisplayTemplates: { inline: "{{url}}" } }, { ...target, url: "" })).toBe(
			"[[Captures/Page.html#hl=7&color=blue|Page]]",
		);
	});

	it("renders custom templates and rejects unknown variables", () => {
		expect(render("custom", { linkTemplate: "{{display}} ({{colorLabel}}) {{destination}}" })).toBe(
			"First line second | [line] (Definition) [[Captures/Page.html#hl=7&color=blue]]",
		);
		expect(() => render("custom", { linkTemplate: "{{missing}}" })).toThrow();
	});

	it("names the Copy action after the active preset", () => {
		expect(copyPresetActionLabel("compactQuote")).toBe("Copy compact quote");
		expect(copyPresetActionLabel("custom")).toBe("Copy with custom template");
	});
});

describe("per-slot highlight actions", () => {
	it("shows the global link format and enabled automation in the toolbar status", async () => {
		const { copyStatusText } = await import("../../src/view/annotation-toolbar");
		expect(copyStatusText({
			linkTemplatePreset: "callout", autoCopyHighlightLink: true,
			autoFocusPasteTarget: true, autoPasteHighlightLink: true,
		})).toEqual({
			formatLabel: "Callout",
			description: "Link format: Callout. After each new highlight: copy highlight link, switch to the last Markdown note, paste the highlight link there.",
		});
		expect(copyStatusText({ linkTemplatePreset: "callout", autoCopyHighlightLink: false, autoPasteHighlightLink: true }))
			.toEqual({
				formatLabel: "Callout",
				description: "Link format: Callout. No automatic actions after a new highlight.",
			});
	});
});
