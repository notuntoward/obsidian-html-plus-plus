import { Menu, type IconName } from "obsidian";
import { activePreset, anySlotCopies, CHOOSER_PRESETS, COPY_PRESETS, renderCopyPayload, type CopyPresetSettings, type CopyTarget, type LinkTemplatePreset } from "./copy-presets";

export type CopyAutomationKey = "autoCopyHighlightLink" | "autoFocusPasteTarget" | "autoPasteHighlightLink";

export function buildLinkFormatMenu(doc: Document, settings: CopyPresetSettings & Partial<Record<CopyAutomationKey, boolean>>, sample: CopyTarget, actions: {
	format(preset: LinkTemplatePreset): void;
	automation?: (key: CopyAutomationKey) => void;
	includeLegacyQuote?: boolean;
}): Menu {
	const menu = new Menu();
	menu.addItem((item) => item.setTitle("Link format").setIsLabel(true));
	const current = activePreset(settings);
	const presets: LinkTemplatePreset[] = [...CHOOSER_PRESETS, "custom"];
	if (current === "quote" || actions.includeLegacyQuote) presets.push("quote");
	for (const preset of presets) {
		const fragment = doc.createDocumentFragment();
		const title = doc.createElement("div");
		title.textContent = COPY_PRESETS[preset].label;
		const example = doc.createElement("div");
		example.className = "hpp-menu-example";
		if (preset === "custom") example.textContent = "Edit in settings";
		else {
			try {
				const rendered = renderCopyPayload({ ...settings, linkTemplatePreset: preset }, sample);
				example.textContent = rendered.length > 40 ? `${rendered.slice(0, 39)}…` : rendered;
			} catch (error) {
				example.textContent = `Preview error: ${String(error)}`;
			}
		}
		fragment.append(title, example);
		menu.addItem((item) => item.setTitle(fragment).setChecked(preset === current).onClick(() => actions.format(preset)));
	}
	const setAutomation = actions.automation;
	if (!setAutomation) return menu;
	menu.addSeparator();
	menu.addItem((item) => item.setTitle("After each new highlight").setIsLabel(true));
	const automation: [CopyAutomationKey, string, IconName][] = [
		["autoCopyHighlightLink", "Copy highlight link", "clipboard-copy"],
		["autoFocusPasteTarget", "Switch to last Markdown note", "app-window"],
		["autoPasteHighlightLink", "Paste highlight link there", "clipboard-paste"],
	];
	for (const [key, title, icon] of automation) {
		menu.addItem((item) => item.setTitle(title).setIcon(icon).setChecked(settings[key] === true)
			.setDisabled(key !== "autoCopyHighlightLink" && !anySlotCopies(settings)).onClick(() => setAutomation(key)));
	}
	return menu;
}
