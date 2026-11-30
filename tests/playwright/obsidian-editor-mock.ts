export class FileView {
	app: unknown;
	leaf: unknown;
	containerEl: HTMLElement;
	contentEl: HTMLElement;
	navigation = false;
	file: unknown = null;

	constructor(leaf: { app: unknown }) {
		this.leaf = leaf;
		this.app = leaf.app;
		this.containerEl = document.createElement("div");
		this.contentEl = this.containerEl;
	}
}

export class Notice {
	constructor(_message: string) {}
}

export class TFile {}

export class MarkdownView {}

export class Scope {}

export function getAllTags(): string[] { return []; }
export function setIcon(el: HTMLElement): void { el.textContent = "\u2197"; }
export function prepareFuzzySearch(): () => null { return () => null; }

export function parseLinktext(value: string): { path: string; subpath: string } {
	const index = value.indexOf("#");
	return index < 0 ? { path: value, subpath: "" } : { path: value.slice(0, index), subpath: value.slice(index) };
}
