import { StateField } from "@codemirror/state";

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

	async onClose(): Promise<void> {}
}

export class EditableFileView extends FileView {}

export class Notice {
	static messages: string[] = [];
	constructor(message: string, _timeout?: number) { Notice.messages.push(message); }
	setMessage(message: string): this { Notice.messages.push(message); return this; }
	hide(): void {}
}

export class Modal {
	app: unknown;
	contentEl: HTMLElement;
	constructor(app: unknown) {
		this.app = app;
		this.contentEl = document.createElement("div");
	}
	setTitle(title: string): void {
		const heading = document.createElement("h2");
		heading.textContent = title;
		this.contentEl.append(heading);
	}
	open(): void {
		document.body.append(this.contentEl);
		this.onOpen();
	}
	close(): void {
		this.contentEl.remove();
		this.onClose();
	}
	onOpen(): void {}
	onClose(): void {}
}

export class TFile {}

export { MockMenu as Menu } from "commons/testing/obsidian-mock";

export class MarkdownView {}

export class Scope {}

export const editorInfoField = StateField.define({
	create: () => ({ file: null }),
	update: (value) => value,
});

export function getAllTags(): string[] { return []; }
export function setIcon(el: HTMLElement, icon: string): void {
	el.setAttribute("data-icon", icon);
	const icons: Record<string, string> = { "arrow-up": "\u2191", "arrow-down": "\u2193", "arrow-left": "\u2190", "arrow-right": "\u2192", x: "\u00d7" };
	el.textContent = icons[icon] ?? "\u2197";
}
export function prepareFuzzySearch(): () => null { return () => null; }
export function setTooltip(el: HTMLElement, tooltip: string): void { el.setAttribute("aria-description", tooltip); }

export function parseLinktext(value: string): { path: string; subpath: string } {
	const index = value.indexOf("#");
	return index < 0 ? { path: value, subpath: "" } : { path: value.slice(0, index), subpath: value.slice(index) };
}
