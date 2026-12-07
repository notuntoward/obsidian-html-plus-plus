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
	destination: { label: "Destination", format: "{{destination}}", display: null },
	inline: { label: "Inline link", format: "{{linkWithDisplay}}", display: "{{quote}}" },
	compactQuote: { label: "Compact quote", format: "> {{quote}} {{linkWithDisplay}}", display: "{{file.basename}}" },
	callout: { label: "Callout", format: LINK_TEMPLATE_PRESETS.callout, display: "{{text}}" },
	quote: { label: "Quote and link", format: LINK_TEMPLATE_PRESETS.quote, display: null },
	custom: { label: "Custom template", format: "", display: "{{text}}" },
} as const satisfies Record<string, CopyPresetDefinition>;

export type LinkTemplatePreset = keyof typeof COPY_PRESETS;
export const CHOOSER_PRESETS = ["destination", "inline", "compactQuote", "callout"] as const satisfies readonly LinkTemplatePreset[];
export const LEGACY_PRESETS = ["quote", "custom"] as const satisfies readonly LinkTemplatePreset[];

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

export const SLOT_COPY_PRESET_KEYS = {
	pink: "slotCopyPresetPink",
	yellow: "slotCopyPresetYellow",
	blue: "slotCopyPresetBlue",
	green: "slotCopyPresetGreen",
} as const;

export const SLOT_AUTO_COPY_KEYS = {
	pink: "slotAutoCopyPink",
	yellow: "slotAutoCopyYellow",
	blue: "slotAutoCopyBlue",
	green: "slotAutoCopyGreen",
} as const;

export type SlotName = keyof typeof SLOT_COPY_PRESET_KEYS;
export type SlotCopyPresetSettingKey = (typeof SLOT_COPY_PRESET_KEYS)[SlotName];
export type SlotAutoCopySettingKey = (typeof SLOT_AUTO_COPY_KEYS)[SlotName];
/** "default" follows the global preset; any preset ID overrides it for highlights made with that slot. */
export type SlotCopyPresetOverride = "default" | LinkTemplatePreset;
/** "default" follows the global Auto-copy toggle. */
export type SlotAutoCopyOverride = "default" | "on" | "off";

export function isSlotCopyPresetOverride(value: unknown): value is SlotCopyPresetOverride {
	return value === "default" || isLinkTemplatePreset(value);
}

export function isSlotAutoCopyOverride(value: unknown): value is SlotAutoCopyOverride {
	return value === "default" || value === "on" || value === "off";
}

export interface SlotActionSettings extends Pick<CopyPresetSettings, "linkTemplatePreset">,
	Partial<Record<SlotCopyPresetSettingKey, string>>, Partial<Record<SlotAutoCopySettingKey, string>> {
	autoCopyHighlightLink?: boolean;
}

/** The copy that runs after a highlight is saved with this slot, after applying its per-slot overrides. */
export function slotHighlightAction(
	settings: SlotActionSettings, slot: string,
): { copy: boolean; preset: LinkTemplatePreset; overridden: boolean } {
	const known = slot in SLOT_COPY_PRESET_KEYS ? slot as SlotName : null;
	const presetOverride = known ? settings[SLOT_COPY_PRESET_KEYS[known]] : undefined;
	const autoOverride = known ? settings[SLOT_AUTO_COPY_KEYS[known]] : undefined;
	const presetOverridden = presetOverride !== undefined && presetOverride !== "default" && isLinkTemplatePreset(presetOverride);
	const autoOverridden = autoOverride === "on" || autoOverride === "off";
	return {
		copy: autoOverridden ? autoOverride === "on" : settings.autoCopyHighlightLink === true,
		preset: presetOverridden ? presetOverride : activePreset(settings),
		overridden: presetOverridden || autoOverridden,
	};
}

/** Whether any slot copies after highlighting, so Auto-focus and Auto-paste can apply. */
export function anySlotCopies(settings: SlotActionSettings): boolean {
	return Object.keys(SLOT_COPY_PRESET_KEYS).some((slot) => slotHighlightAction(settings, slot).copy);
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
