declare module "single-file-core/core/notes.js" {
	export function insertHighlightsStylesheet(doc: Document): void;
	export function init(doc: Document, options?: { editable?: boolean; onUpdate?: (reset: boolean) => void }): {
		addNote(options: { color: string }): HTMLElement;
		attachNoteListeners(host: HTMLElement, editable?: boolean): void;
		onMouseUp(event: MouseEvent | TouchEvent): void;
		reflowNotes(): void;
		watchNotesLayout(): void;
	};
}

declare module "single-file-core/core/infobar.js" {
	export interface SingleFileInfobarData {
		saveUrl: string;
		infobarContent?: string;
		saveDate?: string;
	}

	export function extractInfobarData(doc: Document): SingleFileInfobarData | undefined;
	export function updateInfobarContent(doc: Document, content: string): boolean;
}

declare module "single-file-core/single-file.js" {
	export interface SingleFilePageData {
		content: string;
		title?: string;
		filename?: string;
	}

	export interface SingleFileInitOptions {
		fetch?: (url: string, options?: RequestInit) => Promise<Response>;
	}

	export function init(options: SingleFileInitOptions): void;
	export function getPageData(
		options?: Record<string, unknown>,
		initOptions?: SingleFileInitOptions,
		doc?: Document,
		win?: Window,
	): Promise<SingleFilePageData>;
}
