import { renderLinkTemplate } from "commons/links";

export const LINK_TEMPLATE_PRESETS = {
	quote: '> "{{text}}"\n> {{link}}',
	callout: "> [!HTML|{{colorName}}] {{linkWithDisplay}}",
} as const;

interface CopyPresetDefinition {
	label: string;
	format: string;
	display: string | null;
}

export const COPY_PRESETS = {
	destination: { label: "Link only", format: "{{destination}}", display: null },
	inline: { label: "Inline link", format: "{{linkWithDisplay}}", display: "{{quote}}" },
	compactQuote: { label: "Compact quote", format: "> {{quote}} {{linkWithDisplay}}", display: "{{file.basename}}" },
	callout: { label: "Callout", format: LINK_TEMPLATE_PRESETS.callout, display: "{{text}}" },
	quote: { label: "Quote and link", format: LINK_TEMPLATE_PRESETS.quote, display: null },
	custom: { label: "Custom template", format: "", display: "{{text}}" },
} as const satisfies Record<string, CopyPresetDefinition>;

export type LinkTemplatePreset = keyof typeof COPY_PRESETS;
export const CHOOSER_PRESETS = ["destination", "inline", "compactQuote", "callout"] as const satisfies readonly LinkTemplatePreset[];
export const LEGACY_PRESETS = ["quote", "custom"] as const satisfies readonly LinkTemplatePreset[];
export const LINK_FORMAT_PRESETS = [
	...CHOOSER_PRESETS,
	"custom",
	"quote",
] as const satisfies readonly LinkTemplatePreset[];

export function isLinkTemplatePreset(value: unknown): value is LinkTemplatePreset {
	return typeof value === "string" && Object.keys(COPY_PRESETS).includes(value);
}

export function presetUsesDisplay(preset: LinkTemplatePreset): boolean {
	return COPY_PRESETS[preset].display !== null;
}

export function activePreset(settings: Pick<CopyPresetSettings, "linkTemplatePreset">): LinkTemplatePreset {
	return isLinkTemplatePreset(settings.linkTemplatePreset) ? settings.linkTemplatePreset : "custom";
}

export function copyPresetActionLabel(preset: LinkTemplatePreset): string {
	return preset === "custom" ? "Copy with custom template" : `Copy ${COPY_PRESETS[preset].label.toLocaleLowerCase()}`;
}

export interface HighlightCopySettings extends Pick<CopyPresetSettings, "linkTemplatePreset"> {
	autoCopyHighlightLink?: boolean;
}

/** The link format and copy automation are global and apply equally to every category. */
export function highlightCopyAction(settings: HighlightCopySettings): { copy: boolean; preset: LinkTemplatePreset } {
	return { copy: settings.autoCopyHighlightLink === true, preset: activePreset(settings) };
}

export function anySlotCopies(settings: HighlightCopySettings): boolean {
	return settings.autoCopyHighlightLink === true;
}

export interface CopyPresetSettings {
	linkTemplatePreset?: LinkTemplatePreset;
	linkTemplate: string;
	linkDisplayTemplates?: Partial<Record<LinkTemplatePreset, string>>;
}

export interface CopyTarget {
	path: string;
	basename: string;
	subpath: string;
	externalUrl: string | null;
	text: string;
	color: string;
	colorLabel: string;
	title: string;
	url: string;
	id: string;
	page?: number;
	selection?: string;
}

export function displayTemplateFor(settings: CopyPresetSettings, preset: LinkTemplatePreset): string | null {
	const fallback = COPY_PRESETS[preset].display;
	if (fallback === null) return null;
	const custom = settings.linkDisplayTemplates?.[preset];
	return typeof custom === "string" && custom.trim() ? custom : fallback;
}

export function escapeWikiText(text: string): string {
	return text.replace(/\\/g, "\\\\").replace(/[[\]|]/g, "\\$&");
}

export function escapeMarkdownLinkText(text: string): string {
	return text.replace(/[\\[\]]/g, "\\$&");
}

function singleLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Render the active copy preset. Link targets come from the caller; this only formats them. */
export function renderCopyPayload(settings: CopyPresetSettings, target: CopyTarget): string {
	const preset = settings.linkTemplatePreset ?? "custom";
	if (!isLinkTemplatePreset(preset)) throw new Error("The selected link template preset is invalid.");
	const format = preset === "custom" ? settings.linkTemplate : COPY_PRESETS[preset].format;
	if (typeof format !== "string") throw new Error("The selected link template preset is invalid.");
	const values: Record<string, string> = {
		text: target.text,
		quote: singleLine(target.text),
		color: target.color,
		colorName: target.color,
		colorLabel: target.colorLabel,
		"file.basename": target.basename,
		title: target.title,
		// Avoid parsing snapshot metadata unless a template actually requests it.
		get url() { return target.url; },
		id: target.id,
		page: target.page === undefined ? "" : String(target.page),
		selection: target.selection ?? "",
	};
	const displayTemplate = displayTemplateFor(settings, preset) ?? "{{text}}";
	const display = singleLine(renderLinkTemplate(displayTemplate, values)) || target.basename;
	const wikiTarget = `${target.path}${target.subpath}`;
	values.destination = target.externalUrl ?? `[[${wikiTarget}]]`;
	values.link = target.externalUrl
		? `[${escapeMarkdownLinkText(target.basename)}](${target.externalUrl})`
		: `[[${wikiTarget}]]`;
	values.linkWithDisplay = target.externalUrl
		? `[${escapeMarkdownLinkText(display)}](${target.externalUrl})`
		: `[[${wikiTarget}|${escapeWikiText(display)}]]`;
	values.display = display;
	return renderLinkTemplate(format, values);
}
