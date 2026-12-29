// Re-export the shared Obsidian mock from commons.
// Plugins can extend or override stubs here if specific tests need it.
export * from 'commons/testing/obsidian-mock';
export { Menu } from './menu';

import { MockApp, MockPlugin } from 'commons/testing/obsidian-mock';
import type { TFile, ViewStateResult, WorkspaceLeaf } from 'obsidian';

export function setTooltip(el: HTMLElement, tooltip: string): void {
	el.setAttribute("aria-description", tooltip);
}

export function getIcon(icon: string): string {
	return icon;
}

export class App extends MockApp {
	private storage = new Map<string, unknown>();
	hotkeyManager = {
		baked: true,
		bakedHotkeys: [] as unknown[],
		bakedIds: [] as string[],
		bake(): void { this.baked = true; },
	};

	loadLocalStorage(key: string): unknown {
		return this.storage.get(key) ?? null;
	}

	saveLocalStorage(key: string, value: unknown): void {
		if (value === null) this.storage.delete(key);
		else this.storage.set(key, value);
	}
}

export class Plugin extends MockPlugin {
	registeredViews: string[] = [];
	registeredExtensions: Array<{ extensions: string[]; viewType: string }> = [];
	hoverSources: string[] = [];
	protocolHandlers: string[] = [];

	registerEditorSuggest(): void {}
	registerEditorExtension(): void {}
	registerMarkdownPostProcessor(): void {}

	registerView(type: string): void {
		this.registeredViews.push(type);
	}

	registerExtensions(extensions: string[], viewType: string): void {
		this.registeredExtensions.push({ extensions, viewType });
	}

	registerHoverLinkSource(id: string): void {
		this.hoverSources.push(id);
	}

	registerObsidianProtocolHandler(action: string): void {
		this.protocolHandlers.push(action);
	}
}

export class EditorSuggest {
	app: App;
	context: import("obsidian").EditorSuggestContext | null = null;
	constructor(app: App) { this.app = app; }
}

export class FileView {
	app: App;
	file: TFile | null = null;
	leaf: WorkspaceLeaf;
	containerEl = document.createElement('div');
	contentEl = document.createElement('div');
	navigation = false;
	private ephemeralState: Record<string, unknown> = {};

	constructor(leaf: WorkspaceLeaf) {
		this.leaf = leaf;
		this.app = new App();
		this.containerEl.appendChild(this.contentEl);
	}

	getState(): Record<string, unknown> {
		return { file: this.file?.path };
	}

	getEphemeralState(): Record<string, unknown> {
		return this.ephemeralState;
	}

	setEphemeralState(state: unknown): void {
		if (state && typeof state === 'object') {
			this.ephemeralState = state as Record<string, unknown>;
		}
	}

	async setState(state: Record<string, unknown>, _result: ViewStateResult): Promise<void> {
		if (typeof state.file === 'string') this.ephemeralState.file = state.file;
	}

	async onLoadFile(file: TFile): Promise<void> {
		this.file = file;
	}

	async onUnloadFile(): Promise<void> {
		this.file = null;
	}

	async onRename(file: TFile): Promise<void> {
		this.file = file;
	}

	registerEvent(_event: { unload: () => void }): void {}
}

export class EditableFileView extends FileView {}

export class FileSystemAdapter {
	constructor(private basePath = "") {}
	getFullPath(normalizedPath: string): string {
		return this.basePath ? `${this.basePath}/${normalizedPath}` : normalizedPath;
	}
}

export class MarkdownView {}

export function parseLinktext(linktext: string): { path: string; subpath: string } {
	const index = linktext.indexOf('#');
	return index === -1
		? { path: linktext, subpath: '' }
		: { path: linktext.slice(0, index), subpath: linktext.slice(index) };
}
