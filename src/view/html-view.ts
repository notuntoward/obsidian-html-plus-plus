import {
	FileView,
	Menu,
	Notice,
	TFile,
	parseLinktext,
	type HoverParent,
	type IconName,
	type LinkCache,
	type ViewStateResult,
	type WorkspaceLeaf,
} from "obsidian";
import {
	HIGHLIGHT_PALETTE,
	getHighlightColor,
	getHighlightTextColor,
	type HighlightColorName,
} from "commons/color";
import { buildAnnotationSubpath, parseAnnotationSubpath, renderLinkTemplate } from "commons/links";
import { createTextQuoteSelector, resolveTextQuoteSelector } from "commons/text-anchor";
import { ownerWindow, setTimeoutIn, writeClipboardIn } from "commons/windows";
import { focusLeafAndWindow } from "commons/workspace";
import { reconcileAnnotationSelectors, type AnnotationSelectorRecord } from "./annotation-selector-recovery";
import { createAnnotationSidebar, type AnnotationSidebar, type AnnotationSidebarItem } from "./annotation-sidebar";
import {
	canRetryCreation,
	canRetryHighlight,
	canRetryNoteText,
	patchDeleteNote,
	patchHighlight,
	patchNewHighlight,
	patchNewNote,
	patchNotePosition,
	patchNoteText,
} from "./annotation-patches";
import { writeAnnotationPatch } from "./annotation-write";
import { createDocumentTextIndex, type DocumentTextIndex } from "./document-text";
import { externalAnnotationUrl } from "./external-link";
import { addPreviewHeader, markMarkdownReference, openMarkdownReference } from "./hover-preview";
import {
	createNativeFindBar,
	SnapshotFind,
	type NativeFindBar,
} from "./native-find";
import { findUnanchoredNativeNotes, nativeNoteCite, splitNativeNoteRefs } from "./native-notes";
import { resolveSubpathRange, setDocumentHighlight, targetHighlightColor } from "./navigation";
import { NoteDraftRecoveryModal, removeNoteDraft, storeNoteDraft, type NoteDraft } from "./note-draft-recovery";
import { createSandboxedDocumentHtml } from "./sandbox";

const VIEW_TYPE = "html-plus-plus";
const PAGE_PREVIEW_SOURCE = "html-plus-plus";
const DEFAULT_COLOR: HighlightColorName = "yellow";
const FLASH_DURATION = 750;
const SCROLL_SETTLE_MS = 100;
const NOTE_SAVE_DEBOUNCE_MS = 750;
const ANNOTATION_WRITES_READY: boolean = true;
const EDITOR_UNAVAILABLE = "Annotation editing is unavailable until safe SingleFile writes are verified.";

export const LINK_TEMPLATE_PRESETS = {
	plain: "{{link}}",
	quote: '> "{{text}}"\n> {{link}}',
	callout: "> [!HTML|{{colorName}}] {{linkWithDisplay}}",
} as const;
export type LinkTemplatePreset = keyof typeof LINK_TEMPLATE_PRESETS | "custom";

interface HtmlViewSettings {
	linkTemplate: string;
	linkTemplatePreset?: LinkTemplatePreset;
	debugLogging: boolean;
	defaultHighlightColor?: HighlightColorName;
}

interface HtmlViewPlugin {
	settings: HtmlViewSettings;
}

interface HoverHighlight {
	range: Range;
	color: HighlightColorName;
	subpath: string;
	sourcePath: string;
	reference: LinkCache;
	occurrence: number;
	matchCount: number;
}

interface HtmlParserWindow extends Window {
	DOMParser: typeof DOMParser;
}

function isColorName(value: string | undefined): value is HighlightColorName {
	return HIGHLIGHT_PALETTE.some((entry) => entry.name === value);
}

function getSourceUrl(source: string): string {
	const header = /^\s*<!--([\s\S]*?)-->/.exec(source)?.[1];
	return header ? /^\s*url:\s*(\S+)/im.exec(header)?.[1] ?? "" : "";
}

function escapeWikiText(text: string): string {
	return text.replace(/\\/g, "\\\\").replace(/[[\]|]/g, "\\$&");
}

export function forwardIframeKeydown(ownerDocument: Document, event: KeyboardEvent): boolean {
	if (event.isComposing) return false;
	// Let the browser copy the iframe selection instead of dispatching a host hotkey.
	if (event.ctrlKey !== event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c") return false;
	const target = event.target as Element | null;
	if (target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return false;
	const ownerWindow = ownerDocument.defaultView;
	if (!ownerWindow) return false;
	const ownerTarget = ownerDocument.activeElement ?? ownerDocument.body ?? ownerDocument.documentElement;
	const KeyboardEventConstructor = ownerWindow.KeyboardEvent;
	const forwarded = new KeyboardEventConstructor("keydown", {
		key: event.key,
		code: event.code,
		location: event.location,
		ctrlKey: event.ctrlKey,
		shiftKey: event.shiftKey,
		altKey: event.altKey,
		metaKey: event.metaKey,
		repeat: event.repeat,
		bubbles: true,
		cancelable: true,
		composed: true,
	});
	const delivered = ownerTarget.dispatchEvent(forwarded);
	if (forwarded.defaultPrevented) event.preventDefault();
	return delivered;
}

export class HtmlPlusPlusView extends FileView {
	readonly plugin: HtmlViewPlugin;
	private frame: HTMLIFrameElement | null = null;
	private toolbar: HTMLDivElement | null = null;
	private nativeFindBar: NativeFindBar | null = null;
	private snapshotFind: SnapshotFind | null = null;
	private textIndex: DocumentTextIndex | null = null;
	private sourceHtml = "";
	private pendingSubpath = "";
	private frameReady = false;
	private findBarOpen = false;
	private searchableContentRequested = false;
	private loadGeneration = 0;
	private frameCleanups: Array<() => void> = [];
	private cancelSelectionTimer: (() => void) | null = null;
	private cancelFlashTimer: (() => void) | null = null;
	private cancelPendingFlash: (() => void) | null = null;
	private flashAnimation: Animation | null = null;
	private selectedRange: Range | null = null;
	private selectedQuote: ReturnType<typeof createTextQuoteSelector> | null = null;
	private navigationAnnotation: string | null = null;
	private hoverHighlights: HoverHighlight[] = [];
	private sidebar: AnnotationSidebar | null = null;
	private selectorRecords: AnnotationSelectorRecord[] = [];
	private selectorError: string | undefined;
	private lastHoveredSubpath = "";
	private editorMode = false;
	private editorBar: HTMLDivElement | null = null;
	private annotationToolbar: HTMLDivElement | null = null;
	private pendingEditorWrite: Promise<void> = Promise.resolve();
	private noteSaveTimers = new Map<HTMLTextAreaElement, () => void>();
	private noteEditors = new Map<HTMLTextAreaElement, { id: string; token: string; persisted: string | null }>();
	private closingDrafts: Promise<void> | null = null;
	private modificationGeneration = 0;
	private editorReloadRequired = false;
	private lastEditorWrite: { file: TFile; before: string; after: string } | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: HtmlViewPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return this.file?.basename ?? "HTML snapshot";
	}

	getIcon(): IconName {
		return "file-text";
	}

	openFind(): void {
		const findBar = this.nativeFindBar ?? this.createFindBar();
		this.findBarOpen = true;
		findBar.element.show();
		findBar.input.focus();
		findBar.input.select();
		if (findBar.input.value.trim()) this.runNativeFind(findBar.input.value, false, true);
	}

	showSearch(): void {
		this.openFind();
	}

	async highlightSelection(color: HighlightColorName): Promise<void> {
		if (!this.selectedRange || !this.selectedQuote) {
			new Notice("Select text in the HTML snapshot first.");
			return;
		}
		if (this.editorMode) await this.addNativeSelectionHighlight(color);
		else await this.createSelectionLink(color);
	}

	async copySelectionLink(): Promise<void> {
		if (!this.selectedRange || !this.selectedQuote) {
			new Notice("Select text in the HTML snapshot first.");
			return;
		}
		await this.createSelectionLink(this.plugin.settings.defaultHighlightColor ?? DEFAULT_COLOR);
	}

	navigateAnnotation(direction: "next" | "previous"): void {
		const index = this.textIndex;
		if (!index || !this.frameReady) {
			new Notice("HTML++ is still loading this snapshot.");
			return;
		}
		const records = this.selectorRecords
			.filter((record) => record.status === "active" &&
				index.text.slice(record.positionHint, record.positionHint + record.selector.exact.length) === record.selector.exact)
			.sort((a, b) => a.positionHint - b.positionHint || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
		if (!records.length) {
			new Notice("No saved annotations to navigate.");
			return;
		}
		const current = records.findIndex((record) => `${record.kind}:${record.id}` === this.navigationAnnotation);
		const next = current < 0
			? (direction === "next" ? 0 : records.length - 1)
			: (current + (direction === "next" ? 1 : -1) + records.length) % records.length;
		const record = records[next];
		const range = index.rangeFor(record.positionHint, record.positionHint + record.selector.exact.length);
		if (!range) {
			new Notice("HTML++ could not locate the saved annotation.");
			return;
		}
		this.navigationAnnotation = `${record.kind}:${record.id}`;
		this.scrollAndFlash(range, DEFAULT_COLOR);
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), file: this.file?.path };
	}

	override getEphemeralState(): Record<string, unknown> {
		return { ...super.getEphemeralState(), subpath: this.pendingSubpath };
	}

	override setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		if (!state || typeof state !== "object" || !("subpath" in state)) return;
		const subpath = (state as { subpath?: unknown }).subpath;
		if (typeof subpath !== "string") return;
		this.pendingSubpath = subpath;
		this.navigateToPendingSubpath();
	}

	override async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		const subpath = typeof state.subpath === "string" ? state.subpath : "";
		if (subpath !== this.pendingSubpath) result.history = true;
		await super.setState(state, result);
		this.pendingSubpath = subpath;
		this.navigateToPendingSubpath();
	}

	override async onLoadFile(file: TFile): Promise<void> {
		this.closingDrafts = null;
		this.file = file;
		this.frameReady = false;
		this.selectorRecords = [];
		this.navigationAnnotation = null;
		this.selectorError = undefined;
		this.hoverHighlights = [];
		this.textIndex = null;
		this.refreshAnnotationSidebar();
		const generation = ++this.loadGeneration;
		try {
			const source = await this.app.vault.cachedRead(file);
			if (generation !== this.loadGeneration) return;
			this.applyLoadedSource(source, file);
		} catch (error) {
			new Notice("HTML++ could not read this snapshot: " + String(error));
		}
	}

	private applyLoadedSource(source: string, file: TFile): void {
		this.sourceHtml = source;
		this.editorReloadRequired = false;
		this.lastEditorWrite = null;
		if (file.stat.size > 50 * 1024 * 1024) {
			new Notice("This HTML snapshot is over 50 MB; opening it may take a while.");
		}
		this.renderSource(source, file);
	}

	override async onUnloadFile(file: TFile): Promise<void> {
		if (this.file?.path !== file.path) return;
		try {
			await this.flushNoteDrafts();
		} catch (error) {
			if (this.frame?.contentDocument) throw error;
		}
		if (this.file?.path !== file.path) return;
		this.loadGeneration++;
		this.lastEditorWrite = null;
		this.clearFrame();
		this.file = null;
	}

	override async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.file = file;
		this.refreshBacklinks();
	}

	protected override async onOpen(): Promise<void> {
		await super.onOpen();
		this.contentEl.empty();
		this.contentEl.addClass("hpp-view");
		const documentEl = this.contentEl.createDiv({ cls: "hpp-document" });
		this.frame = documentEl.createEl("iframe", {
			cls: "hpp-frame",
			attr: {
				title: "HTML snapshot",
				sandbox: "allow-same-origin",
			},
		});
		this.sidebar = createAnnotationSidebar(documentEl, (error) =>
			new Notice("HTML++ could not prepare the dragged link: " + String(error)));
		this.addAction("list", "Toggle annotations and backlinks", () => this.toggleAnnotationSidebar());
		this.toolbar = this.contentEl.createDiv({
			cls: "hpp-selection-toolbar",
			attr: { "aria-label": "Highlight selection", "data-hpp-ui": "" },
		});
		this.toolbar.hide();
		for (const color of HIGHLIGHT_PALETTE) {
			const button = this.toolbar.createEl("button", {
				text: color.label,
				attr: { type: "button", "aria-label": `Highlight ${color.label.toLowerCase()}` },
			});
			const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark")
				? "dark"
				: "light";
			button.style.setProperty("--hpp-selection-color", getHighlightColor(color.name, theme));
			button.style.setProperty("--hpp-selection-text-color", getHighlightTextColor(color.name, theme));
			button.addEventListener("click", () => {
				if (this.editorMode) void this.addNativeSelectionHighlight(color.name);
				else void this.createSelectionLink(color.name);
			});
		}
		this.editorBar = documentEl.createDiv({ cls: "hpp-editor-bar", attr: { "data-hpp-ui": "" } });
		this.editorBar.hide();
		const editButton = this.editorBar.createEl("button", {
			text: "Edit annotations",
			attr: { type: "button", "aria-label": "Edit SingleFile annotations" },
		});
		editButton.addEventListener("click", () => this.toggleEditorMode());
		const addNoteButton = this.editorBar.createEl("button", {
			text: "Add note",
			attr: { type: "button", "aria-label": "Add SingleFile note" },
		});
		addNoteButton.addEventListener("click", () => void this.addEditorNote());
		this.annotationToolbar = this.contentEl.createDiv({
			cls: "hpp-selection-toolbar",
			attr: { "aria-label": "Annotation actions", "data-hpp-ui": "" },
		});
		this.annotationToolbar.hide();
		this.createFindBar();
		this.frame.addEventListener("load", () => this.onFrameLoad());
		this.registerEvent(this.app.metadataCache.on("changed", () => this.refreshBacklinks()));
		this.registerEvent(this.app.metadataCache.on("resolved", () => this.refreshBacklinks()));
		this.registerEvent(this.app.vault.on("rename", () => this.refreshBacklinks()));
		this.registerEvent(this.app.vault.on("modify", (file) => {
			if (file instanceof TFile && file.path === this.file?.path) {
				void this.refreshModifiedSnapshot(file);
			}
		}));
		this.registerEvent(this.app.workspace.on("css-change", () => {
			this.updateNoteStyles();
			this.snapshotFind?.refreshAppearance();
			this.refreshAnnotationSidebar();
		}));
		if (this.file && this.sourceHtml) this.renderSource(this.sourceHtml, this.file);
	}

	protected override async onClose(): Promise<void> {
		try {
			await this.flushNoteDrafts();
		} catch (error) {
			if (this.frame?.contentDocument) throw error;
		}
		this.clearFrame();
		this.toolbar?.remove();
		this.toolbar = null;
		this.nativeFindBar?.element.remove();
		this.nativeFindBar = null;
		this.editorBar?.remove();
		this.editorBar = null;
		this.annotationToolbar?.remove();
		this.annotationToolbar = null;
		this.sidebar?.element.remove();
		this.sidebar = null;
		this.contentEl.removeClass("hpp-sidebar-open");
		await super.onClose();
	}

	public toggleAnnotationSidebar(): void {
		if (!this.sidebar) return;
		const open = this.sidebar.element.style.display === "none";
		if (open) this.sidebar.element.show();
		else this.sidebar.element.hide();
		this.contentEl.classList.toggle("hpp-sidebar-open", open);
		this.refreshAnnotationSidebar();
	}

	private createFindBar(): NativeFindBar {
		const findBar = createNativeFindBar(
			this.contentEl,
			(query, backwards, restart) => this.runNativeFind(query, backwards, restart),
			() => this.closeFindBar(),
		);
		findBar.element.hide();
		this.nativeFindBar = findBar;
		return findBar;
	}

	private closeFindBar(returnFocus = true): void {
		this.findBarOpen = false;
		this.nativeFindBar?.element.hide();
		this.snapshotFind?.clear();
		this.snapshotFind = null;
		if (returnFocus) this.frame?.focus();
	}

	public toggleEditorMode(): void {
		if (!ANNOTATION_WRITES_READY) {
			new Notice(EDITOR_UNAVAILABLE);
			return;
		}
		this.editorMode = !this.editorMode;
		this.editorBar?.querySelector("button")?.setText(this.editorMode ? "Done editing" : "Edit annotations");
		this.annotationToolbar?.hide();
		this.toolbar?.hide();
		if (this.editorMode && this.frame?.contentDocument) {
			this.installEditorControls(this.frame.contentDocument);
		} else if (!this.editorMode && this.frame?.contentDocument) {
			this.frame.contentDocument.querySelectorAll("single-file-note").forEach((host) => {
				host.shadowRoot?.querySelector("[data-hpp-note-controls]")?.remove();
				host.shadowRoot?.querySelector<HTMLElement>(".note")?.removeAttribute("hidden");
				const textarea = host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
				if (textarea) textarea.readOnly = true;
			});
		}
		new Notice(this.editorMode
			? "Annotation editor enabled. Select text to highlight or use Add note."
			: "Annotation editor closed.");
	}

	private installEditorControls(doc: Document): void {
		doc.querySelectorAll<HTMLElement>(".single-file-highlight[data-singlefile-highlight-id]").forEach((element) => {
			if (element.dataset.hppEditorBound === "true") return;
			element.dataset.hppEditorBound = "true";
			element.addEventListener("click", (event) => {
				if (!this.editorMode) return;
				event.preventDefault();
				event.stopPropagation();
				const id = element.dataset.singlefileHighlightId;
				if (id) this.openHighlightActions(element, id);
			});
			element.addEventListener("contextmenu", (event) => {
				if (!this.editorMode) return;
				event.preventDefault();
				event.stopPropagation();
				const id = element.dataset.singlefileHighlightId;
				if (id) this.openHighlightContextMenu(element, id, event);
			});
		});

		doc.querySelectorAll<HTMLElement>("single-file-note").forEach((host) => {
			this.installNoteControls(host);
		});
	}

	private openHighlightActions(element: HTMLElement, id: string): void {
		const toolbar = this.annotationToolbar;
		if (!toolbar) return;
		toolbar.empty();
		const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		for (const color of HIGHLIGHT_PALETTE) {
			const button = toolbar.createEl("button", {
				text: color.label,
				attr: { type: "button", "aria-label": `Change highlight to ${color.label.toLowerCase()}` },
			});
			button.style.setProperty("--hpp-selection-color", getHighlightColor(color.name, theme));
			button.style.setProperty("--hpp-selection-text-color", getHighlightTextColor(color.name, theme));
			button.addEventListener("click", () => void this.changeNativeHighlight(id, color.name));
		}
		const deleteButton = toolbar.createEl("button", {
			text: "Delete",
			attr: { type: "button", "aria-label": "Delete highlight" },
		});
		deleteButton.addEventListener("click", () => void this.removeNativeHighlight(id));
		const rect = element.getBoundingClientRect();
		const frameRect = this.frame?.getBoundingClientRect();
		const contentRect = this.contentEl.getBoundingClientRect();
		if (!frameRect) return;
		toolbar.style.left = `${Math.max(0, frameRect.left + rect.left - contentRect.left)}px`;
		toolbar.style.top = `${Math.max(0, frameRect.top + rect.top - contentRect.top - 40)}px`;
		toolbar.show();
	}

	private installNoteControls(host: HTMLElement): void {
		const shadow = host.shadowRoot;
		if (!shadow) return;
		const panel = shadow.querySelector<HTMLElement>(".note");
		if (!panel) return;
		let controls = shadow.querySelector<HTMLElement>("[data-hpp-note-controls]");
		if (controls) return;
		controls = host.ownerDocument.createElement("div");
		controls.dataset.hppNoteControls = "";
		controls.className = "hpp-note-controls";
		panel.prepend(controls);
		const id = host.dataset.noteId;
		if (!id) return;

		const textarea = shadow.querySelector<HTMLTextAreaElement>("textarea");
		if (textarea) {
			textarea.readOnly = false;
			if (!this.noteEditors.has(textarea)) {
				this.noteEditors.set(textarea, {
					id, token: Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-"), persisted: null,
				});
			}
			if (textarea.dataset.hppEditorBound !== "true") {
				textarea.dataset.hppEditorBound = "true";
				textarea.addEventListener("input", () => {
					this.noteSaveTimers.get(textarea)?.();
					this.noteSaveTimers.delete(textarea);
					if (!this.editorMode) return;
					this.persistNoteDraft(textarea);
					// The sandboxed snapshot frame cannot run its own timers.
					const win = ownerWindow(this.contentEl);
					if (!win) {
						new Notice("HTML++ could not schedule the note save.");
						return;
					}
					this.noteSaveTimers.set(textarea, setTimeoutIn(win, () => {
						this.noteSaveTimers.delete(textarea);
						if (textarea.isConnected && textarea.value !== textarea.defaultValue) {
							void this.updateNativeNote(id, textarea.value, textarea, true);
						}
					}, NOTE_SAVE_DEBOUNCE_MS));
				});
				textarea.addEventListener("change", () => {
					this.noteSaveTimers.get(textarea)?.();
					this.noteSaveTimers.delete(textarea);
					if (this.editorMode) void this.updateNativeNote(id, textarea.value, textarea);
				});
			}
		}

		const closeButton = host.ownerDocument.createElement("button");
		closeButton.type = "button";
		closeButton.textContent = "Close";
		closeButton.addEventListener("click", (event) => {
			event.stopPropagation();
			if (!this.editorMode) return;
			panel.hidden = true;
		});
		controls.append(closeButton);

		const deleteButton = host.ownerDocument.createElement("button");
		deleteButton.type = "button";
		deleteButton.textContent = "Delete";
		deleteButton.addEventListener("click", (event) => {
			event.stopPropagation();
			if (!this.editorMode) return;
			void this.deleteNativeNote(id);
		});
		controls.append(deleteButton);

		const dragHandle = host.ownerDocument.createElement("button");
		dragHandle.type = "button";
		dragHandle.textContent = "Move";
		dragHandle.addEventListener("pointerdown", (event) => this.beginNoteMove(event, host, id));
		controls.append(dragHandle);
	}

	private beginNoteMove(event: PointerEvent, host: HTMLElement, id: string): void {
		if (!this.editorMode) return;
		event.preventDefault();
		event.stopPropagation();
		const win = host.ownerDocument.defaultView;
		if (!win) return;
		const startX = event.clientX;
		const startY = event.clientY;
		const initialX = Number(host.dataset.noteOffsetX ?? 0);
		const initialY = Number(host.dataset.noteOffsetY ?? 0);
		const panel = host.shadowRoot?.querySelector<HTMLElement>(".note");
		const initialLeft = parseFloat(panel?.style.left ?? "");
		const initialTop = parseFloat(panel?.style.top ?? "");
		if (!panel || !Number.isFinite(initialLeft) || !Number.isFinite(initialTop)) {
			new Notice("The note position cannot be mapped safely.");
			return;
		}
		let nextX = initialX;
		let nextY = initialY;
		const move = (moveEvent: PointerEvent): void => {
			nextX = initialX + moveEvent.clientX - startX;
			nextY = initialY + moveEvent.clientY - startY;
			host.dataset.noteOffsetX = String(nextX);
			host.dataset.noteOffsetY = String(nextY);
			panel.style.left = `${initialLeft + nextX - initialX}px`;
			panel.style.top = `${initialTop + nextY - initialY}px`;
		};
		const restore = (): void => {
			host.dataset.noteOffsetX = String(initialX);
			host.dataset.noteOffsetY = String(initialY);
			panel.style.left = `${initialLeft}px`;
			panel.style.top = `${initialTop}px`;
		};
		const cleanup = (): void => {
			win.removeEventListener("pointermove", move);
			win.removeEventListener("pointerup", finish);
			win.removeEventListener("pointercancel", cancel);
			win.removeEventListener("blur", cancel);
			const index = this.frameCleanups.indexOf(cancel);
			if (index >= 0) this.frameCleanups.splice(index, 1);
		};
		const cancel = (): void => {
			cleanup();
			restore();
		};
		const finish = (): void => {
			cleanup();
			void this.moveNativeNote(id, nextX, nextY, host.ownerDocument).then((saved) => {
				if (!saved) restore();
			});
		};
		win.addEventListener("pointermove", move);
		win.addEventListener("pointerup", finish, { once: true });
		win.addEventListener("pointercancel", cancel, { once: true });
		win.addEventListener("blur", cancel, { once: true });
		this.frameCleanups.push(cancel);
	}

	private hasUnsavedNotes(savedNote?: { textarea: HTMLTextAreaElement; value: string }): boolean {
		return Array.from(this.noteEditors.keys()).some((textarea) => {
			return textarea.value !== textarea.defaultValue &&
				(textarea !== savedNote?.textarea || textarea.value !== savedNote.value);
		});
	}

	private persistNoteDraft(textarea: HTMLTextAreaElement): void {
		const editor = this.noteEditors.get(textarea);
		const file = this.file;
		if (!editor || !file) return;
		try {
			if (textarea.value === textarea.defaultValue) {
				if (editor.persisted !== null) removeNoteDraft(this.app, editor.token, editor.persisted);
				editor.persisted = null;
			} else {
				storeNoteDraft(this.app, { token: editor.token, path: file.path, noteId: editor.id, text: textarea.value });
				editor.persisted = textarea.value;
			}
		} catch (error) {
			new Notice("HTML++ could not preserve this note draft locally: " + String(error), 0);
		}
	}

	private flushNoteDrafts(): Promise<void> {
		if (this.closingDrafts) return this.closingDrafts;
		this.closingDrafts = this.flushTrackedNoteDrafts().then(
			() => { this.closingDrafts = null; },
			(error: unknown) => {
				if (this.frame?.contentDocument) this.closingDrafts = null;
				const path = this.file?.path;
				if (path) {
					const drafts: NoteDraft[] = Array.from(this.noteEditors)
						.filter(([textarea]) => textarea.value !== textarea.defaultValue)
						.map(([textarea, editor]) => ({
							token: editor.token, path, noteId: editor.id, text: textarea.value,
						}));
					if (drafts.length) {
						new Notice("HTML++ could not save note drafts; copy them from the recovery dialog.", 0);
						new NoteDraftRecoveryModal(this.app, drafts).open();
					}
				}
				throw error;
			},
		);
		return this.closingDrafts;
	}

	private async flushTrackedNoteDrafts(): Promise<void> {
		for (const cancel of this.noteSaveTimers.values()) cancel();
		this.noteSaveTimers.clear();
		let pending: Promise<void>;
		do {
			pending = this.pendingEditorWrite;
			await pending;
		} while (pending !== this.pendingEditorWrite);
		for (const [textarea, editor] of this.noteEditors) {
			if (textarea.value === textarea.defaultValue) continue;
			if (!await this.updateNativeNote(editor.id, textarea.value, textarea, true)) {
				throw new Error("HTML++ could not save a note draft before closing the snapshot.");
			}
		}
		if (this.hasUnsavedNotes()) {
			throw new Error("HTML++ could not save a note draft that changed while closing the snapshot.");
		}
	}

	private async saveNativeEditor(
		mutator: (source: string) => string,
		savedNote?: { textarea: HTMLTextAreaElement; value: string },
		recordUndo = true,
		canRetry?: (original: string, current: string) => boolean,
		preserveNoteView = false,
	): Promise<boolean> {
		if (!ANNOTATION_WRITES_READY) {
			new Notice(EDITOR_UNAVAILABLE);
			return false;
		}
		const file = this.file;
		if (!file) {
			new Notice("HTML++ could not save annotations without an open snapshot.");
			return false;
		}
		const generation = this.loadGeneration;
		const previous = this.pendingEditorWrite;
		let release = (): void => {};
		this.pendingEditorWrite = new Promise<void>((resolve) => { release = resolve; });
		try {
			await previous;
			if (generation !== this.loadGeneration || this.file !== file) {
				throw new Error("The snapshot was closed or changed before the edit could be saved.");
			}
			const canWrite = (): boolean => {
				if (this.editorReloadRequired) throw new Error("Copy unsaved note text and reopen the snapshot before editing.");
				if ((savedNote && savedNote.textarea.value !== savedNote.value) ||
					(!preserveNoteView && this.hasUnsavedNotes(savedNote))) {
					throw new Error("Save or copy unsaved note text before editing another annotation.");
				}
				return generation === this.loadGeneration && this.file === file;
			};
			canWrite();
			const original = this.sourceHtml;
			const { before, after: updated } = await writeAnnotationPatch(
				this.app.vault, file, original,
				canWrite,
				mutator,
				canRetry,
			);
			if (generation === this.loadGeneration && this.file === file) {
				if (savedNote) {
					savedNote.textarea.defaultValue = savedNote.value;
					const editor = this.noteEditors.get(savedNote.textarea);
					if (editor?.persisted === savedNote.value && savedNote.textarea.value === savedNote.value) {
						try {
							removeNoteDraft(this.app, editor.token, savedNote.value);
							editor.persisted = null;
						} catch (error) {
							new Notice("HTML++ saved the note but could not clear its recovery copy: " + String(error), 0);
						}
					}
				}
				this.sourceHtml = updated;
				if (before !== original) this.lastEditorWrite = null;
				if (recordUndo && updated !== before) {
					this.lastEditorWrite = { file, before, after: updated };
				}
				const needsReload = updated !== original && !(preserveNoteView && savedNote && before === original);
				if (needsReload && this.hasUnsavedNotes()) {
					this.editorReloadRequired = true;
					new Notice("Annotation saved. Copy unsaved note text and reopen the snapshot before editing again.");
				} else if (needsReload) {
					this.renderSource(updated, file);
				}
				if (before !== original) {
					new Notice("Annotation saved after reconciling an external snapshot change.");
				}
			}
			return true;
		} catch (error) {
			new Notice("HTML++ could not save annotation changes: " + String(error));
			return false;
		} finally {
			release();
		}
	}

	public async undoLastAnnotationWrite(): Promise<void> {
		if (!ANNOTATION_WRITES_READY) {
			new Notice(EDITOR_UNAVAILABLE);
			return;
		}
		const undo = this.lastEditorWrite;
		if (!undo || undo.file !== this.file) {
			new Notice("There is no annotation write to undo in this snapshot.");
			return;
		}
		const restored = await this.saveNativeEditor((current) => {
			if (this.lastEditorWrite !== undo || current !== undo.after) {
				throw new Error("The snapshot changed since the last annotation write; undo was cancelled.");
			}
			return undo.before;
		}, undefined, false);
		if (restored) {
			if (this.lastEditorWrite === undo) this.lastEditorWrite = null;
			new Notice("Last annotation write undone.");
		}
	}

	private async refreshModifiedSnapshot(file: TFile): Promise<void> {
		const request = ++this.modificationGeneration;
		const generation = this.loadGeneration;
		try {
			let pending: Promise<void>;
			do {
				pending = this.pendingEditorWrite;
				await pending;
			} while (pending !== this.pendingEditorWrite);
			if (request !== this.modificationGeneration || generation !== this.loadGeneration || this.file !== file) return;
			const source = await this.app.vault.cachedRead(file);
			if (request !== this.modificationGeneration || generation !== this.loadGeneration || this.file !== file) return;
			if (pending !== this.pendingEditorWrite) {
				void this.refreshModifiedSnapshot(file);
				return;
			}
			if (source === this.sourceHtml) return;
			if (this.hasUnsavedNotes()) {
				new Notice("The snapshot changed externally. Copy unsaved note text before reopening it.");
				return;
			}
			this.loadGeneration++;
			this.frameReady = false;
			this.applyLoadedSource(source, file);
			new Notice("HTML++ reloaded the changed snapshot.");
		} catch (error) {
			new Notice("HTML++ could not refresh the changed snapshot: " + String(error));
		}
	}

	private async addNativeSelectionHighlight(color: HighlightColorName): Promise<void> {
		if (!this.editorMode || !this.selectedRange) return;
		const range = this.selectedRange;
		const file = this.file;
		const text = this.selectedQuote?.exact ?? range.toString();
		let id = "";
		const saved = await this.saveNativeEditor(
			(source) => patchNewHighlight(source, range, color, (createdId) => { id = createdId; }),
			undefined, true, canRetryCreation,
		);
		this.toolbar?.hide();
		this.selectedRange = null;
		this.selectedQuote = null;
		if (!saved) {
			new Notice("The selected text could not be highlighted.");
			return;
		}
		if (!file || this.file !== file) {
			new Notice("The highlight was saved, but the snapshot changed before its link could be copied.");
			return;
		}
		try {
			const copied = await this.copyAnnotationLink(
				buildAnnotationSubpath({ type: "highlight", id, color }), text, color, id,
			);
			new Notice(copied
				? `${color} highlight saved and link copied.`
				: `${color} highlight saved, but the clipboard is unavailable.`);
		} catch (error) {
			new Notice(`${color} highlight saved, but its link could not be copied: ${String(error)}`);
		}
	}

	private async changeNativeHighlight(id: string, color: HighlightColorName): Promise<void> {
		let changed = false;
		const saved = await this.saveNativeEditor(
			(source) => {
				const updated = patchHighlight(source, id, color);
				changed = updated !== source;
				return updated;
			}, undefined, true,
			(original, current) => canRetryHighlight(original, current, id),
		);
		this.annotationToolbar?.hide();
		new Notice(!saved ? "The highlight could not be changed."
			: changed ? `Highlight changed to ${color} and saved.` : `Highlight is already ${color}; nothing was saved.`);
	}

	private async removeNativeHighlight(id: string): Promise<void> {
		const saved = await this.saveNativeEditor(
			(source) => patchHighlight(source, id, null), undefined, true,
			(original, current) => canRetryHighlight(original, current, id),
		);
		this.annotationToolbar?.hide();
		new Notice(saved ? "Highlight deleted and saved." : "The highlight could not be deleted.");
	}

	private openHighlightContextMenu(element: HTMLElement, id: string, event: MouseEvent): void {
		const frameRect = this.frame?.getBoundingClientRect();
		const x = (frameRect?.left ?? 0) + event.clientX;
		const y = (frameRect?.top ?? 0) + event.clientY;
		const menu = new Menu();
		for (const color of HIGHLIGHT_PALETTE) {
			menu.addItem((item) => item
				.setTitle(`Recolor to ${color.label}`)
				.setIcon("highlighter")
				.onClick(() => void this.changeNativeHighlight(id, color.name)));
		}
		menu.addItem((item) => item
			.setTitle(this.findNativeNoteForHighlight(element) ? "Edit note" : "Add note")
			.setIcon("message-square")
			.onClick(() => void this.addOrEditNativeNote(element, id)));
		menu.addItem((item) => item
			.setTitle("Copy link")
			.setIcon("link")
			.onClick(() => void this.copyNativeHighlightLink(element, id)));
		menu.addItem((item) => item
			.setTitle("Delete highlight")
			.setIcon("trash")
			.onClick(() => void this.removeNativeHighlight(id)));
		menu.showAtPosition({ x, y }, this.contentEl.ownerDocument);
	}

	private findNativeNoteForHighlight(element: HTMLElement): HTMLElement | null {
		const id = element.dataset.singlefileHighlightId;
		const fragments = Array.from(element.ownerDocument.querySelectorAll<HTMLElement>(
			".single-file-highlight[data-singlefile-highlight-id]",
		)).filter((fragment) => fragment.dataset.singlefileHighlightId === id);
		const refs = fragments.flatMap((fragment) =>
			splitNativeNoteRefs(fragment.getAttribute("data-single-file-note-refs") ?? ""));
		return Array.from(element.ownerDocument.querySelectorAll<HTMLElement>("single-file-note")).find((host) => {
			const id = host.dataset.noteId;
			return !!id && refs.includes(id) &&
				host.shadowRoot?.querySelector("blockquote")?.getAttribute("cite") === nativeNoteCite(id);
		}) ?? null;
	}

	private async addOrEditNativeNote(element: HTMLElement, highlightId: string): Promise<void> {
		const existing = this.findNativeNoteForHighlight(element);
		if (existing) {
			const panel = existing.shadowRoot?.querySelector<HTMLElement>(".note");
			const textarea = existing.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
			if (!panel || !textarea) {
				new Notice("HTML++ could not open the note attached to this highlight.");
				return;
			}
			panel.hidden = false;
			textarea.focus();
			textarea.select();
			return;
		}
		const saved = await this.saveNativeEditor(
			(source) => patchNewNote(source, highlightId), undefined, true, canRetryCreation,
		);
		new Notice(saved ? "Note added to the highlight and saved." : "A note could not be added to the highlight.");
	}

	private async copyNativeHighlightLink(element: HTMLElement, id: string): Promise<void> {
		const color = HIGHLIGHT_PALETTE.find((entry) =>
			element.classList.contains(`single-file-highlight-${entry.name}`))?.name ?? DEFAULT_COLOR;
		try {
			const subpath = buildAnnotationSubpath({ type: "highlight", id, color });
			const target = this.textIndex
				? resolveSubpathRange(this.textIndex, subpath, element.ownerDocument.body)
				: null;
			if (!target) throw new Error("The highlight could not be resolved in this snapshot.");
			const copied = await this.copyAnnotationLink(subpath, target.range.toString(), color, id);
			new Notice(copied ? "Highlight link copied." : "HTML++ could not access the clipboard in this window.");
		} catch (error) {
			new Notice("HTML++ could not copy the highlight link: " + String(error));
		}
	}

	private async addEditorNote(): Promise<void> {
		if (!ANNOTATION_WRITES_READY) {
			new Notice(EDITOR_UNAVAILABLE);
			return;
		}
		if (!this.editorMode) this.editorMode = true;
		const saved = await this.saveNativeEditor(
			(source) => patchNewNote(source), undefined, true, canRetryCreation,
		);
		new Notice(saved ? "Note added and saved." : "The note could not be added.");
	}

	private async updateNativeNote(
		id: string,
		text: string,
		textarea: HTMLTextAreaElement,
		automatic = false,
	): Promise<boolean> {
		const saved = await this.saveNativeEditor(
			(source) => patchNoteText(source, id, text),
			{ textarea, value: text },
			true,
			(original, current) => !this.hasUnsavedNotes({ textarea, value: text }) &&
				canRetryNoteText(original, current, id),
			automatic,
		);
		if (!automatic || !saved) new Notice(saved ? "Note text saved." : "The note text could not be saved.");
		return saved;
	}

	private async moveNativeNote(id: string, x: number, y: number, doc: Document): Promise<boolean> {
		const saved = await this.saveNativeEditor(
			(source) => patchNotePosition(source, id, x, y, doc), undefined, true,
			(original, current) => canRetryNoteText(original, current, id),
		);
		if (!saved) new Notice("The note position could not be saved.");
		return saved;
	}

	private async deleteNativeNote(id: string): Promise<void> {
		const saved = await this.saveNativeEditor(
			(source) => patchDeleteNote(source, id), undefined, true,
			(original, current) => canRetryNoteText(original, current, id),
		);
		new Notice(saved ? "Note deleted and saved." : "The note could not be deleted.");
	}

	private runNativeFind(query: string, backwards: boolean, restart = false): void {
		const status = this.nativeFindBar?.status;
		if (!status) return;
		if (!this.frameReady || !this.frame?.contentDocument) {
			status.textContent = query.trim() ? "Snapshot is still loading." : "";
			return;
		}

		this.snapshotFind ??= new SnapshotFind(this.frame.contentDocument);
		status.textContent = this.snapshotFind.search(query, backwards, restart);
	}

	private renderSource(source: string, file: TFile): void {
		const frame = this.frame;
		this.searchableContentRequested = false;
		frame?.removeAttribute("data-commons-searchable");
		const parentWindow = frame ? ownerWindow(frame) as HtmlParserWindow | null : null;
		const Parser = parentWindow?.DOMParser;
		if (!frame || !Parser) {
			new Notice("HTML++ could not create the snapshot viewer.");
			return;
		}
		const html = createSandboxedDocumentHtml(source, file.path, Parser, (vaultPath) => {
			const abstractFile = this.app.vault.getAbstractFileByPath(vaultPath);
			return abstractFile instanceof TFile ? this.app.vault.getResourcePath(abstractFile) : null;
		});
		if (html === null) {
			new Notice("Self-extracting SingleFile archives are read-only and are not supported by this viewer yet.");
			frame.srcdoc = "";
			return;
		}
		this.searchableContentRequested = true;
		frame.srcdoc = html;
	}

	private onFrameLoad(): void {
		this.snapshotFind?.clear();
		this.snapshotFind = null;
		this.clearFrameListeners();
		this.noteEditors.clear();
		const frame = this.frame;
		const doc = frame?.contentDocument;
		const win = doc?.defaultView;
		if (!frame || !this.searchableContentRequested || !this.file) {
			frame?.removeAttribute("data-commons-searchable");
			return;
		}
		if (!doc?.body || !win) {
			new Notice("HTML++ could not access the snapshot frame.");
			return;
		}
		this.frameReady = true;
		const textIndex = createDocumentTextIndex(doc.body);
		this.textIndex = textIndex;
		try {
			this.selectorRecords = reconcileAnnotationSelectors(this.app, this.file.path, doc, textIndex);
			this.selectorError = undefined;
		} catch (error) {
			this.selectorRecords = [];
			this.selectorError = "Annotation records are unavailable.";
			new Notice("HTML++ could not reconcile local annotation selectors: " + String(error), 0);
		}
		this.installFrameStyles(doc);
		this.installFrameDomHelpers(doc);
		this.bindFrameEvents(doc, win);
		this.updateNoteStyles();
		const unanchored = findUnanchoredNativeNotes(doc);
		if (unanchored.length) {
			const listed = unanchored.slice(0, 5).join(", ");
			const remaining = unanchored.length > 5 ? ` and ${unanchored.length - 5} more` : "";
			new Notice(`SingleFile notes without matching anchors: ${listed}${remaining}. Their content remains in the snapshot.`);
		}
		if (this.editorMode) this.installEditorControls(doc);
		else doc.querySelectorAll("single-file-note").forEach((host) => {
			const textarea = host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
			if (textarea) textarea.readOnly = true;
		});
		this.editorBar?.show();
		this.refreshBacklinks();
		this.navigateToPendingSubpath();
		frame.setAttribute("data-commons-searchable", "html");
		if (this.findBarOpen && this.nativeFindBar?.input.value.trim()) {
			this.runNativeFind(this.nativeFindBar.input.value, false);
		}
	}

	private updateNoteStyles(): void {
		const doc = this.frame?.contentDocument;
		const win = ownerWindow(this.contentEl);
		if (!doc || !win) return;
		const theme = this.containerEl.ownerDocument.body.classList.contains("theme-dark") ? "dark" : "light";
		const computed = win.getComputedStyle(this.containerEl);
		const properties = [
			"--background-secondary", "--background-modifier-border", "--text-normal",
			"--interactive-normal", "--radius-m", "--shadow-s", "--font-interface",
		];
		doc.querySelectorAll<HTMLElement>("single-file-note").forEach((host) => {
			const shadow = host.shadowRoot;
			if (!shadow) return;
			for (const property of properties) {
				host.style.setProperty(property, computed.getPropertyValue(property).trim());
			}
			let style = shadow.querySelector<HTMLStyleElement>("style[data-hpp-note-style]");
			if (!style) {
				style = doc.createElement("style");
				style.dataset.hppNoteStyle = "";
				shadow.append(style);
			}
			style.textContent = [
				".note-anchor, .note-remove, .note-resize { display: none !important; }",
				".note { background: var(--background-secondary, #eee) !important; color: var(--text-normal, #222) !important; border: 1px solid var(--background-modifier-border, #888); border-left-width: 4px; border-radius: var(--radius-m, 6px); box-shadow: var(--shadow-s, 0 1px 3px #0003) !important; box-sizing: border-box; font-family: var(--font-interface, sans-serif); max-width: calc(100vw - 16px); }",
				...HIGHLIGHT_PALETTE.map((color) =>
					`.note.note-${color.name} { border-left-color: ${getHighlightColor(color.name, theme)}; }`),
				".note header { display: none !important; }",
				".note blockquote { background: transparent !important; color: inherit !important; margin: 0; }",
				".note textarea { background: transparent !important; color: inherit !important; border: 0; box-sizing: border-box; font: inherit; max-width: 100%; }",
				".hpp-note-controls { display: flex; flex-wrap: wrap; gap: 4px; }",
				".hpp-note-controls button { background: var(--interactive-normal, transparent); color: inherit; border: 1px solid var(--background-modifier-border, #888); border-radius: var(--radius-m, 6px); font: inherit; padding: 2px 6px; }",
			].join("\n");
		});
	}

	private installFrameStyles(doc: Document): void {
		let style = doc.head.querySelector<HTMLStyleElement>("[data-hpp-view-styles]");
		if (!style) {
			style = doc.createElement("style");
			style.dataset.hppViewStyles = "";
			doc.head.append(style);
		}
		if (!style) return;
		const isDark = this.containerEl.ownerDocument.body.classList.contains("theme-dark");
		const theme = isDark ? "dark" : "light";
		const accent = targetHighlightColor(this.containerEl);
		style.textContent = [
			"@property --hpp-navigation-flash-opacity { syntax: '<number>'; inherits: true; initial-value: 0.55; }",
			...HIGHLIGHT_PALETTE.flatMap((color) => [
				`::highlight(hpp-selection-${color.name}) { background-color: ${getHighlightColor(color.name, theme)}; color: ${getHighlightTextColor(color.name, theme)}; }`,
				`::highlight(hpp-backlink-${color.name}) { background-color: ${getHighlightColor(color.name, theme)}; color: ${getHighlightTextColor(color.name, theme)}; }`,
			]),
			...HIGHLIGHT_PALETTE.map((color) =>
				`::highlight(hpp-flash-${color.name}) { background-color: color-mix(in srgb, ${accent} calc(var(--hpp-navigation-flash-opacity, 0.55) * 100%), transparent); }`,
			),
		].join("\n");
	}

	private installFrameDomHelpers(doc: Document): void {
		const frameWindow = doc.defaultView;
		const hostWindow = this.containerEl.ownerDocument.defaultView;
		if (!frameWindow || !hostWindow) {
			new Notice("HTML++ could not prepare snapshot focus restoration.");
			return;
		}
		// Obsidian restores modal focus using its DOM helpers, which iframe realms do not inherit.
		const groups = [
			{ source: hostWindow.Node.prototype, target: frameWindow.Node.prototype, names: ["doc", "win", "constructorWin", "instanceOf"] },
			{ source: hostWindow.Element.prototype, target: frameWindow.Element.prototype, names: ["hasClass"] },
		];
		const missing = groups.flatMap(({ source, target, names }) =>
			names.filter((name) => !(name in target)).map((name) => ({ source, target, name })),
		);
		if (missing.some(({ source, name }) => !Object.getOwnPropertyDescriptor(source, name))) {
			new Notice("HTML++ could not prepare snapshot focus restoration.");
			return;
		}
		for (const { source, target, name } of missing) {
			const descriptor = Object.getOwnPropertyDescriptor(source, name)!;
			if (name === "constructorWin" && "value" in descriptor) descriptor.value = frameWindow;
			Object.defineProperty(target, name, { ...descriptor, configurable: true });
			this.frameCleanups.push(() => { Reflect.deleteProperty(target, name); });
		}
	}

	private bindFrameEvents(doc: Document, win: Window): void {
		const timerWindow = ownerWindow(this.contentEl);
		if (!timerWindow) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		const onKeydown = (event: KeyboardEvent): void => {
			forwardIframeKeydown(this.containerEl.ownerDocument, event);
		};
		const onPointerDown = (): void => {
			if (this.app.workspace.getActiveViewOfType(HtmlPlusPlusView) === this) return;
			focusLeafAndWindow(this.app, this.leaf);
			if (this.app.workspace.getActiveViewOfType(HtmlPlusPlusView) !== this) {
				new Notice("HTML++ could not activate the snapshot view.");
			}
		};
		const updateSelection = (): void => {
			this.cancelSelectionTimer?.();
			this.cancelSelectionTimer = setTimeoutIn(timerWindow, () => {
				this.cancelSelectionTimer = null;
				this.updateSelectionToolbar(doc, win);
			}, 0);
		};
		const onPointerMove = (event: PointerEvent): void => this.handleHover(event);
		const onDoubleClick = (event: MouseEvent): void => this.handleBacklinkDoubleClick(event, doc, win);
		const onClick = (event: MouseEvent): void => {
			if (event.defaultPrevented || event.button !== 0 || event.altKey ||
				!(event.target instanceof doc.defaultView!.Element)) return;
			const link = event.target.closest("a[href]");
			if (!(link instanceof doc.defaultView!.HTMLAnchorElement) || link.hasAttribute("download")) return;
			const href = link.getAttribute("href")!;
			if (!href.startsWith("#")) {
				if (link.protocol === "http:" || link.protocol === "https:") {
					event.preventDefault();
					try {
						timerWindow.open(link.href, "_blank", "noopener,noreferrer");
					} catch (error) {
						new Notice("HTML++ could not open the web link: " + String(error));
					}
				}
				return;
			}
			if (event.ctrlKey || event.metaKey || event.shiftKey || (link.target && link.target !== "_self")) return;
			const fragment = href.slice(1);
			event.preventDefault();
			if (!fragment) {
				doc.scrollingElement?.scrollTo({ top: 0 });
				return;
			}
			let name: string;
			try {
				name = decodeURIComponent(fragment);
			} catch {
				new Notice("HTML++ could not read the linked section in this snapshot.");
				return;
			}
			const target = doc.getElementById(name) ?? doc.getElementsByName(name)[0];
			if (target) target.scrollIntoView();
			else new Notice("HTML++ could not find the linked section in this snapshot.");
		};
		const onPointerLeave = (): void => {
			this.lastHoveredSubpath = "";
		};
		doc.addEventListener("keydown", onKeydown);
		doc.addEventListener("pointerdown", onPointerDown, true);
		doc.addEventListener("mouseup", updateSelection);
		doc.addEventListener("keyup", updateSelection);
		doc.addEventListener("pointermove", onPointerMove);
		doc.addEventListener("dblclick", onDoubleClick);
		doc.addEventListener("click", onClick);
		doc.addEventListener("pointerleave", onPointerLeave);
		this.frameCleanups.push(
			() => doc.removeEventListener("keydown", onKeydown),
			() => doc.removeEventListener("pointerdown", onPointerDown, true),
			() => doc.removeEventListener("mouseup", updateSelection),
			() => doc.removeEventListener("keyup", updateSelection),
			() => doc.removeEventListener("pointermove", onPointerMove),
			() => doc.removeEventListener("dblclick", onDoubleClick),
			() => doc.removeEventListener("click", onClick),
			() => doc.removeEventListener("pointerleave", onPointerLeave),
		);
	}

	private updateSelectionToolbar(doc: Document, win: Window): void {
		const selection = win.getSelection();
		const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
		const index = this.textIndex;
		if (!range || range.collapsed || !index) {
			this.toolbar?.hide();
			this.selectedRange = null;
			this.selectedQuote = null;
			return;
		}
		const start = index.offsetAt(range.startContainer, range.startOffset);
		const end = index.offsetAt(range.endContainer, range.endOffset);
		if (start === null || end === null || end <= start) {
			this.toolbar?.hide();
			this.selectedRange = null;
			this.selectedQuote = null;
			return;
		}
		this.selectedRange = range.cloneRange();
		this.selectedQuote = createTextQuoteSelector(index.text, start, end);
		this.positionToolbar(range);
	}

	private positionToolbar(range: Range): void {
		const toolbar = this.toolbar;
		const frame = this.frame;
		if (!toolbar || !frame) return;
		const rangeRect = range.getBoundingClientRect();
		const frameRect = frame.getBoundingClientRect();
		const contentRect = this.contentEl.getBoundingClientRect();
		toolbar.style.left = `${Math.max(0, frameRect.left + rangeRect.left - contentRect.left)}px`;
		toolbar.style.top = `${Math.max(0, frameRect.top + rangeRect.top - contentRect.top - 40)}px`;
		toolbar.show();
	}

	private async createSelectionLink(color: HighlightColorName): Promise<void> {
		const range = this.selectedRange;
		const quote = this.selectedQuote;
		if (!range || !quote || !this.file) return;
		const win = ownerWindow(this.contentEl);
		if (!win) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		const subpath = buildAnnotationSubpath({ type: "quote", quote, color });
		let rendered: string;
		try {
			rendered = this.renderAnnotationLink(subpath, quote.exact, color, "");
		} catch (error) {
			new Notice("HTML++ could not render the link template: " + String(error));
			this.toolbar?.hide();
			return;
		}
		const highlighted = this.setHighlight(`hpp-selection-${color}`, [range]);
		let copied: boolean;
		try {
			copied = await writeClipboardIn(win, rendered);
		} catch (error) {
			new Notice("HTML++ could not copy the annotation link: " + String(error));
			this.toolbar?.hide();
			return;
		}
		if (!copied) {
			new Notice("HTML++ could not access the clipboard in this window.");
		} else if (highlighted) {
			new Notice("Highlight created in this view and link copied.");
		} else {
			new Notice("Text highlights are unavailable in this window; the quote link was copied.");
		}
		this.toolbar?.hide();
	}

	private async copyAnnotationLink(
		subpath: string, text: string, color: HighlightColorName, id: string,
	): Promise<boolean> {
		const win = ownerWindow(this.contentEl);
		if (!win) throw new Error("The snapshot's containing window is unavailable.");
		return writeClipboardIn(win, this.renderAnnotationLink(subpath, text, color, id));
	}

	private renderAnnotationLink(
		subpath: string, text: string, color: HighlightColorName, id: string,
	): string {
		const file = this.file;
		if (!file) throw new Error("No snapshot is open.");
		const externalUrl = externalAnnotationUrl(this.app, file, subpath);
		const link = externalUrl ? `[${escapeWikiText(file.basename)}](${externalUrl})` : `[[${file.path}${subpath}]]`;
		const linkWithDisplay = externalUrl ? `[${escapeWikiText(text)}](${externalUrl})` : `[[${file.path}${subpath}|${escapeWikiText(text)}]]`;
		const preset = this.plugin.settings.linkTemplatePreset;
		const template = preset && preset !== "custom"
			? LINK_TEMPLATE_PRESETS[preset]
			: this.plugin.settings.linkTemplate;
		if (typeof template !== "string") throw new Error("The selected link template preset is invalid.");
		return renderLinkTemplate(template, {
			link,
			linkWithDisplay,
			text,
			color,
			colorName: color,
			"file.basename": file.basename,
			title: this.frame?.contentDocument?.title || file.basename,
			url: getSourceUrl(this.sourceHtml),
			id,
		});
	}

	private setHighlight(name: string, ranges: Range[], priority = 0): boolean {
		return setDocumentHighlight(this.frame?.contentDocument, name, ranges, priority);
	}

	private navigateToPendingSubpath(): void {
		if (!this.frameReady || !this.pendingSubpath || !this.textIndex) return;
		const annotation = parseAnnotationSubpath(this.pendingSubpath);
		if (!annotation) return;
		const target = resolveSubpathRange(
			this.textIndex,
			this.pendingSubpath,
			this.frame?.contentDocument?.body,
		);
		if (!target) {
			new Notice(`HTML++ could not find the linked ${annotation.type} in this snapshot.`);
			return;
		}
		this.scrollAndFlash(target.range, isColorName(target.color) ? target.color : DEFAULT_COLOR);
	}

	private scrollAndFlash(range: Range, color: HighlightColorName): void {
		const start = range.startContainer;
		const node = start.nodeType === Node.ELEMENT_NODE ? start.childNodes[range.startOffset] ?? start : start;
		const target = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
		const timerWindow = ownerWindow(this.contentEl);
		const doc = this.frame?.contentDocument;
		if (!timerWindow || !doc) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		this.cancelPendingFlash?.();
		this.cancelPendingFlash = null;
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		for (const entry of HIGHLIGHT_PALETTE) {
			this.setHighlight(`hpp-flash-${entry.name}`, []);
		}
		let cancelSettle: (() => void) | null = null;
		const cleanup = (): void => {
			doc.removeEventListener("scroll", onScroll, true);
			cancelSettle?.();
			cancelSettle = null;
			this.cancelPendingFlash = null;
		};
		const flash = (): void => {
			cleanup();
			if (this.frame?.contentDocument !== doc || !range.startContainer.isConnected) return;
			this.installFrameStyles(doc);
			const highlightName = `hpp-flash-${color}`;
			if (!this.setHighlight(highlightName, [range], 1)) {
				new Notice("This window does not support text highlights; the linked quote was found but cannot be flashed.");
				return;
			}
			const root = doc.documentElement;
			if (typeof root.animate === "function" && !timerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches) {
				this.flashAnimation = root.animate(
					[{ "--hpp-navigation-flash-opacity": "0.55" }, { "--hpp-navigation-flash-opacity": "0" }],
					{ duration: FLASH_DURATION, easing: "ease-out", fill: "forwards" },
				);
			}
			this.cancelFlashTimer = setTimeoutIn(timerWindow, () => {
				this.cancelFlashTimer = null;
				this.setHighlight(highlightName, []);
				this.flashAnimation?.cancel();
				this.flashAnimation = null;
			}, FLASH_DURATION);
		};
		const onScroll = (): void => {
			cancelSettle?.();
			cancelSettle = setTimeoutIn(timerWindow, flash, SCROLL_SETTLE_MS);
		};
		this.cancelPendingFlash = cleanup;
		doc.addEventListener("scroll", onScroll, true);
		onScroll();
		target?.scrollIntoView({ block: "center", behavior: "smooth" });
	}

	private refreshBacklinks(): void {
		const file = this.file;
		const index = this.textIndex;
		if (!file || !index || !this.frameReady) return;
		const grouped = new Map<HighlightColorName, HoverHighlight[]>();
		for (const entry of HIGHLIGHT_PALETTE) grouped.set(entry.name, []);
		const resolvedLinks = this.app.metadataCache.resolvedLinks;
		for (const sourcePath of Object.keys(resolvedLinks)) {
			if (!resolvedLinks[sourcePath]?.[file.path]) continue;
			const source = this.app.vault.getAbstractFileByPath(sourcePath);
			if (!(source instanceof TFile) || source.extension !== "md") continue;
			const cache = this.app.metadataCache.getFileCache(source);
			const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])]
				.sort((a, b) => a.position.start.offset - b.position.start.offset);
			for (const [linkIndex, link] of links.entries()) {
				const parsedLink = parseLinktext(link.link);
				const destination = this.app.metadataCache.getFirstLinkpathDest(parsedLink.path, sourcePath);
				if (destination?.path !== file.path) continue;
				const subpath = parseAnnotationSubpath(parsedLink.subpath);
				if (!subpath) continue;
				const target = resolveSubpathRange(
					index,
					parsedLink.subpath,
					this.frame?.contentDocument?.body,
				);
				if (!target?.range) continue;
				const color = isColorName(target.color) ? target.color : DEFAULT_COLOR;
				const occurrence = links.slice(0, linkIndex).filter((other) =>
					other.link === link.link && other.displayText === link.displayText).length;
				const matchCount = links.filter((other) =>
					other.link === link.link && other.displayText === link.displayText).length;
				grouped.get(color)?.push({ range: target.range, color, subpath: parsedLink.subpath, sourcePath, reference: link, occurrence, matchCount });
			}
		}

		this.hoverHighlights = [];
		for (const [color, highlights] of grouped) {
			this.setHighlight(
				`hpp-backlink-${color}`,
				highlights.map((highlight) => highlight.range),
			);
			this.hoverHighlights.push(...highlights);
		}
		this.refreshAnnotationSidebar();
	}

	private refreshAnnotationSidebar(): void {
		const sidebar = this.sidebar;
		if (!sidebar || sidebar.element.style.display === "none") return;
		const index = this.textIndex;
		const root = this.frame?.contentDocument?.body;
		const file = this.file;
		if (!index || !root || !file) {
			sidebar.render([], [], this.selectorError);
			return;
		}
		const annotations: AnnotationSidebarItem[] = this.selectorRecords.map((record) => {
			const note = record.kind === "note"
				? Array.from(root.querySelectorAll<HTMLElement>("single-file-note[data-note-id]"))
					.find((host) => host.dataset.noteId === record.id)
				: undefined;
			const noteText = note?.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea")?.value.trim();
			const noteColor = HIGHLIGHT_PALETTE.find((entry) =>
				note?.shadowRoot?.querySelector(`.note-${entry.name}`))?.name;
			let subpath: string | undefined;
			let linkError = "";
			try {
				subpath = record.kind === "highlight" && record.status === "active"
					? buildAnnotationSubpath({ type: "highlight", id: record.id })
					: buildAnnotationSubpath({ type: "quote", quote: record.selector });
			} catch (error) {
				linkError = `; link unavailable: ${String(error)}`;
			}
			const target = subpath && record.kind === "highlight" && record.status === "active"
				? resolveSubpathRange(index, subpath, root)
				: undefined;
			const resolved = !target && (record.status === "active" || record.lastResolvedPosition !== undefined)
				? resolveTextQuoteSelector(index.text, record.selector, { positionHint: record.positionHint })
				: null;
			const unhinted = resolved?.exact ? resolveTextQuoteSelector(index.text, record.selector) : null;
			const range = target?.range ?? (resolved ? index.rangeFor(resolved.start, resolved.end) : null);
			const linkable = !!target || !!(resolved && unhinted &&
				resolved.start === unhinted.start && resolved.end === unhinted.end);
			const color = isColorName(target?.color) ? target.color : noteColor ?? DEFAULT_COLOR;
			return {
				label: noteText || record.selector.exact,
				detail: `${record.kind === "highlight" ? "Highlight" : "Note"} ${record.id}${linkError}`,
				color,
				orphan: record.status === "orphan",
				...(range ? { jump: () => this.scrollAndFlash(range, color) } : {}),
				...(range && linkable && subpath ? { dragLink: () => this.renderAnnotationLink(subpath, record.selector.exact, color, record.id) } : {}),
			};
		});
		const backlinks: AnnotationSidebarItem[] = this.hoverHighlights.map((highlight) => ({
			label: highlight.range.toString(),
			detail: highlight.sourcePath,
			color: highlight.color,
			jump: () => this.scrollAndFlash(highlight.range, highlight.color),
			openSource: () => this.openBacklink(highlight),
			dragLink: () => this.renderAnnotationLink(highlight.subpath, highlight.range.toString(), highlight.color, ""),
		}));
		sidebar.render(annotations, backlinks, this.selectorError);
	}

	private openBacklink(highlight: HoverHighlight): void {
		const source = this.app.vault.getAbstractFileByPath(highlight.sourcePath);
		if (!(source instanceof TFile)) {
			new Notice("HTML++ could not find the backlink's source note.");
			return;
		}
		void openMarkdownReference(this.app, source, highlight.reference, highlight.occurrence, highlight.matchCount, ownerWindow(this.contentEl))
			.catch((error: unknown) => new Notice("HTML++ could not open the backlink: " + String(error)));
	}

	private backlinksAtPoint(event: MouseEvent): HoverHighlight[] {
		return this.hoverHighlights.filter((highlight) =>
			Array.from(highlight.range.getClientRects()).some((rect) =>
				event.clientX >= rect.left && event.clientX <= rect.right &&
				event.clientY >= rect.top && event.clientY <= rect.bottom));
	}

	private handleBacklinkDoubleClick(event: MouseEvent, doc: Document, win: Window): void {
		const target = event.target as Node | null;
		if (target?.nodeType === Node.ELEMENT_NODE &&
			(target as Element).closest("single-file-note, [data-hpp-ui]")) return;
		const matches = this.backlinksAtPoint(event);
		if (!matches.length) return;
		event.preventDefault();
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.updateSelectionToolbar(doc, win);
		this.toolbar?.hide();
		this.annotationToolbar?.hide();
		if (matches.length === 1) {
			this.openBacklink(matches[0]);
			return;
		}
		const menu = new Menu();
		for (const match of matches) {
			menu.addItem((item) => item
				.setTitle(`${match.sourcePath} (line ${match.reference.position.start.line + 1})`)
				.onClick(() => this.openBacklink(match)));
		}
		const rect = this.frame?.getBoundingClientRect();
		menu.showAtPosition({ x: (rect?.left ?? 0) + event.clientX, y: (rect?.top ?? 0) + event.clientY }, this.contentEl.ownerDocument);
	}

	private handleHover(event: PointerEvent): void {
		const file = this.file;
		const target = event.target as Node | null;
		if (!file || !target || target.nodeType !== 1) return;
		const targetDoc = target.ownerDocument;
		const targetWindow = targetDoc?.defaultView;
		if (!targetDoc || !targetWindow) return;
		for (const highlight of this.backlinksAtPoint(event)) {
			if (this.lastHoveredSubpath === highlight.subpath) return;
			this.lastHoveredSubpath = highlight.subpath;
			if (!event.doc) Object.defineProperty(event, "doc", { value: targetDoc });
			if (!target.doc) Object.defineProperty(target, "doc", { value: targetDoc });
			if (!target.win) Object.defineProperty(target, "win", { value: targetWindow });
			const leaf = this.leaf;
			const sourcePath = highlight.sourcePath;
			const sourceFile = this.app.vault.getAbstractFileByPath(sourcePath);
			if (!(sourceFile instanceof TFile)) {
				new Notice("HTML++ could not find the backlink's source note.");
				return;
			}
			const app = this.app;
			const hoverParent: HoverParent = {
				get hoverPopover() { return leaf.hoverPopover; },
				set hoverPopover(popover) {
					leaf.hoverPopover = popover;
					if (!popover) return;
					const content = popover.hoverEl.querySelector<HTMLElement>(":scope > div");
					if (!content) {
						new Notice("HTML++ could not label the backlink preview.");
						return;
					}
					content.addClass("hpp-backlink-preview");
					addPreviewHeader(content, sourcePath, () => openMarkdownReference(app, sourceFile, highlight.reference, highlight.occurrence, highlight.matchCount, content.ownerDocument.defaultView), highlight.reference);
					markMarkdownReference(content, highlight.reference, highlight.occurrence, highlight.matchCount, false);
				},
			};
			this.app.workspace.trigger("hover-link", {
				event,
				source: PAGE_PREVIEW_SOURCE,
				hoverParent,
				targetEl: target as HTMLElement,
				linktext: highlight.sourcePath,
				sourcePath: file.path,
			});
			return;
		}
		this.lastHoveredSubpath = "";
	}

	private clearFrameListeners(): void {
		this.cancelPendingFlash?.();
		this.cancelPendingFlash = null;
		for (const cancel of this.noteSaveTimers.values()) cancel();
		this.noteSaveTimers.clear();
		this.cancelSelectionTimer?.();
		this.cancelSelectionTimer = null;
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		for (const cleanup of this.frameCleanups.splice(0)) cleanup();
	}

	private clearFrame(): void {
		this.closeFindBar(false);
		if (this.nativeFindBar) {
			this.nativeFindBar.input.value = "";
			this.nativeFindBar.status.textContent = "";
		}
		this.clearFrameListeners();
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		for (const color of HIGHLIGHT_PALETTE) this.setHighlight(`hpp-flash-${color.name}`, []);
		for (const color of HIGHLIGHT_PALETTE) {
			this.setHighlight(`hpp-selection-${color.name}`, []);
			this.setHighlight(`hpp-backlink-${color.name}`, []);
		}
		this.frameReady = false;
		this.textIndex = null;
		this.selectedRange = null;
		this.selectedQuote = null;
		this.hoverHighlights = [];
		this.selectorRecords = [];
		this.selectorError = undefined;
		this.refreshAnnotationSidebar();
		this.lastHoveredSubpath = "";
		this.searchableContentRequested = false;
		this.frame?.removeAttribute("data-commons-searchable");
		if (this.frame) this.frame.srcdoc = "";
	}
}
