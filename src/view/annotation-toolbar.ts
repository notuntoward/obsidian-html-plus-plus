import {
	HIGHLIGHT_PALETTE,
	getHighlightColor,
	getHighlightTextColor,
	type HighlightColorName,
	type HighlightTheme,
} from "commons/color";

export const HIGHLIGHT_SLOT_LABEL_KEYS = {
	pink: "highlightLabelPink",
	yellow: "highlightLabelYellow",
	blue: "highlightLabelBlue",
	green: "highlightLabelGreen",
} as const;

export const HIGHLIGHT_SLOT_APPEARANCE_KEYS = {
	pink: "highlightAppearancePink",
	yellow: "highlightAppearanceYellow",
	blue: "highlightAppearanceBlue",
	green: "highlightAppearanceGreen",
} as const;

export type HighlightSlotLabelSettingKey =
	(typeof HIGHLIGHT_SLOT_LABEL_KEYS)[HighlightColorName];

export type HighlightSlotAppearanceSettingKey =
	(typeof HIGHLIGHT_SLOT_APPEARANCE_KEYS)[HighlightColorName];

export const DEFAULT_HIGHLIGHT_SLOT_LABELS = {
	pink: "Pink",
	yellow: "Yellow",
	blue: "Blue",
	green: "Green",
} satisfies Record<HighlightColorName, string>;

export const DEFAULT_HIGHLIGHT_SLOT_APPEARANCES = {
	pink: "singlefile-default",
	yellow: "singlefile-default",
	blue: "singlefile-default",
	green: "singlefile-default",
} satisfies Record<HighlightColorName, string>;

export function getHighlightSlotLabel(
	settings: Partial<Record<HighlightSlotLabelSettingKey, string>>,
	color: HighlightColorName,
): string {
	const key = HIGHLIGHT_SLOT_LABEL_KEYS[color];
	const value = settings[key]?.trim();
	return value || DEFAULT_HIGHLIGHT_SLOT_LABELS[color];
}

export function getHighlightSlotDescription(
	settings: Partial<Record<HighlightSlotLabelSettingKey, string>>,
	color: HighlightColorName,
): string {
	const entry = HIGHLIGHT_PALETTE.find((candidate) => candidate.name === color)!;
	const label = getHighlightSlotLabel(settings, color);
	const meaning = label.toLocaleLowerCase() === entry.label.toLocaleLowerCase() ? "" : `${label} · `;
	return `${meaning}${entry.label} · ${HIGHLIGHT_PALETTE.indexOf(entry) + 1}`;
}

export interface HighlightSwatchOptions {
	className: string;
	theme: HighlightTheme;
	text: string;
	label: string;
	title: string;
	pressed: boolean;
	keyShortcut?: string;
	onClick: () => void;
}

export function createHighlightSwatch(
	parent: HTMLElement,
	color: HighlightColorName,
	options: HighlightSwatchOptions,
): HTMLButtonElement {
	const button = parent.createEl("button", {
		cls: options.className,
		text: options.text,
		attr: {
			type: "button",
			"aria-label": options.label,
			"aria-pressed": String(options.pressed),
			"data-highlight-color": color,
			title: options.title,
			...(options.keyShortcut ? { "aria-keyshortcuts": options.keyShortcut } : {}),
		},
	});
	const background = getHighlightColor(color, options.theme);
	const foreground = getHighlightTextColor(color, options.theme);
	button.style.setProperty("--hpp-highlight-slot-color", background);
	button.style.setProperty("--hpp-highlight-slot-text-color", foreground);
	button.style.setProperty("--hpp-selection-color", background);
	button.style.setProperty("--hpp-selection-text-color", foreground);
	button.addEventListener("click", options.onClick);
	return button;
}
