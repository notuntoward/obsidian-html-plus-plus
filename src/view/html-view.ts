import {
	FileView,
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
import { createTextQuoteSelector } from "commons/text-anchor";
import { ownerWindow, setTimeoutIn, writeClipboardIn } from "commons/windows";
import {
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
	findTextInDocument,
	type NativeFindBar,
} from "./native-find";
import { resolveSubpathRange, setDocumentHighlight, targetHighlightColor } from "./navigation";
import { createSandboxedDocumentHtml } from "./sandbox";

const VIEW_TYPE = "html-plus-plus";
const PAGE_PREVIEW_SOURCE = "html-plus-plus";
const DEFAULT_COLOR: HighlightColorName = "yellow";
const FLASH_DURATION = 750;
const ANNOTATION_WRITES_READY: boolean = false;
const EDITOR_UNAVAILABLE = "Annotation editing is unavailable until safe SingleFile writes are verified.";

interface HtmlViewSettings {
	linkTemplate: string;
	debugLogging: boolean;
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

export class HtmlPlusPlusView extends FileView {
	readonly plugin: HtmlViewPlugin;
	private frame: HTMLIFrameElement | null = null;
	private toolbar: HTMLDivElement | null = null;
	private nativeFindBar: NativeFindBar | null = null;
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
	private flashAnimation: Animation | null = null;
	private selectedRange: Range | null = null;
	private selectedQuote: ReturnType<typeof createTextQuoteSelector> | null = null;
	private hoverHighlights: HoverHighlight[] = [];
	private lastHoveredSubpath = "";
	private editorMode = false;
	private editorBar: HTMLDivElement | null = null;
	private annotationToolbar: HTMLDivElement | null = null;
	private pendingEditorWrite: Promise<void> = Promise.resolve();
	private modificationGeneration = 0;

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
		if (findBar.input.value.trim()) this.runNativeFind(findBar.input.value, false);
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
		this.file = file;
		this.frameReady = false;
		const generation = ++this.loadGeneration;
		try {
			const source = await this.app.vault.cachedRead(file);
			if (generation !== this.loadGeneration) return;
			this.sourceHtml = source;
			if (source.length > 50 * 1024 * 1024) {
				new Notice("This HTML snapshot is over 50 MB; opening it may take a while.");
			}
			this.renderSource(source, file);
		} catch (error) {
			new Notice("HTML++ could not read this snapshot: " + String(error));
		}
	}

	override async onUnloadFile(file: TFile): Promise<void> {
		if (this.file?.path !== file.path) return;
		this.loadGeneration++;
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
		this.frame = this.contentEl.createEl("iframe", {
			cls: "hpp-frame",
			attr: {
				title: "HTML snapshot",
				sandbox: "allow-same-origin",
			},
		});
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
		this.editorBar = this.contentEl.createDiv({ cls: "hpp-editor-bar", attr: { "data-hpp-ui": "" } });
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
		if (this.file && this.sourceHtml) this.renderSource(this.sourceHtml, this.file);
	}

	protected override async onClose(): Promise<void> {
		this.clearFrame();
		this.toolbar?.remove();
		this.toolbar = null;
		this.nativeFindBar?.element.remove();
		this.nativeFindBar = null;
		this.editorBar?.remove();
		this.editorBar = null;
		this.annotationToolbar?.remove();
		this.annotationToolbar = null;
		await super.onClose();
	}

	private createFindBar(): NativeFindBar {
		const findBar = createNativeFindBar(
			this.contentEl,
			(query, backwards) => this.runNativeFind(query, backwards),
			() => this.closeFindBar(),
		);
		findBar.element.hide();
		this.nativeFindBar = findBar;
		return findBar;
	}

	private closeFindBar(returnFocus = true): void {
		this.findBarOpen = false;
		this.nativeFindBar?.element.hide();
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
			if (textarea.dataset.hppEditorBound !== "true") {
				textarea.dataset.hppEditorBound = "true";
				textarea.addEventListener("change", () => {
					if (this.editorMode) void this.updateNativeNote(id, textarea.value);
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

	private async saveNativeEditor(mutator: (source: string) => string): Promise<boolean> {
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
			const original = this.sourceHtml;
			const updated = await writeAnnotationPatch(
				this.app.vault, file, original,
				() => generation === this.loadGeneration && this.file === file,
				mutator,
			);
			if (generation === this.loadGeneration && this.file === file) {
				this.sourceHtml = updated;
				this.renderSource(updated, file);
			}
			return true;
		} catch (error) {
			new Notice("HTML++ could not save annotation changes: " + String(error));
			return false;
		} finally {
			release();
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
			const notes = this.frame?.contentDocument?.querySelectorAll("single-file-note") ?? [];
			const unsaved = Array.from(notes).some((host) => {
				const textarea = host.shadowRoot?.querySelector<HTMLTextAreaElement>("textarea");
				return textarea && textarea.value !== textarea.defaultValue;
			});
			if (unsaved) {
				new Notice("The snapshot changed externally. Copy unsaved note text before reopening it.");
				return;
			}
			await this.onLoadFile(file);
			new Notice("HTML++ reloaded an externally changed snapshot.");
		} catch (error) {
			new Notice("HTML++ could not refresh the changed snapshot: " + String(error));
		}
	}

	private async addNativeSelectionHighlight(color: HighlightColorName): Promise<void> {
		if (!this.editorMode || !this.selectedRange) return;
		const range = this.selectedRange;
		const saved = await this.saveNativeEditor((source) => patchNewHighlight(source, range, color));
		this.toolbar?.hide();
		this.selectedRange = null;
		this.selectedQuote = null;
		new Notice(saved ? `${color} highlight added and saved.` : "The selected text could not be highlighted.");
	}

	private async changeNativeHighlight(id: string, color: HighlightColorName): Promise<void> {
		const saved = await this.saveNativeEditor((source) => patchHighlight(source, id, color));
		this.annotationToolbar?.hide();
		new Notice(saved ? `Highlight changed to ${color} and saved.` : "The highlight could not be changed.");
	}

	private async removeNativeHighlight(id: string): Promise<void> {
		const saved = await this.saveNativeEditor((source) => patchHighlight(source, id, null));
		this.annotationToolbar?.hide();
		new Notice(saved ? "Highlight deleted and saved." : "The highlight could not be deleted.");
	}

	private async addEditorNote(): Promise<void> {
		if (!ANNOTATION_WRITES_READY) {
			new Notice(EDITOR_UNAVAILABLE);
			return;
		}
		if (!this.editorMode) this.editorMode = true;
		const saved = await this.saveNativeEditor((source) => patchNewNote(source));
		new Notice(saved ? "Note added and saved." : "The note could not be added.");
	}

	private async updateNativeNote(id: string, text: string): Promise<void> {
		const saved = await this.saveNativeEditor((source) => patchNoteText(source, id, text));
		new Notice(saved ? "Note text saved." : "The note text could not be saved.");
	}

	private async moveNativeNote(id: string, x: number, y: number, doc: Document): Promise<boolean> {
		const saved = await this.saveNativeEditor((source) => patchNotePosition(source, id, x, y, doc));
		if (!saved) new Notice("The note position could not be saved.");
		return saved;
	}

	private async deleteNativeNote(id: string): Promise<void> {
		const saved = await this.saveNativeEditor((source) => patchDeleteNote(source, id));
		new Notice(saved ? "Note deleted and saved." : "The note could not be deleted.");
	}

	private runNativeFind(query: string, backwards: boolean): void {
		const status = this.nativeFindBar?.status;
		if (!status) return;
		if (!this.frameReady || !this.frame?.contentDocument) {
			status.textContent = query.trim() ? "Snapshot is still loading." : "";
			return;
		}

		switch (findTextInDocument(this.frame.contentDocument, query, backwards)) {
			case "empty":
				status.textContent = "";
				break;
			case "found":
				status.textContent = "Match found";
				break;
			case "not-found":
				status.textContent = "No matches";
				break;
			case "unavailable":
				status.textContent = "Native find is unavailable in this window.";
				break;
		}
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
		this.clearFrameListeners();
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
		this.textIndex = createDocumentTextIndex(doc.body);
		this.installFrameStyles(doc);
		this.bindFrameEvents(doc, win);
		doc.querySelectorAll("single-file-note").forEach((host) => {
			if (!host.shadowRoot) return;
			const style = doc.createElement("style");
			style.textContent = ".note-anchor, .note-remove, .note-resize { display: none !important; }";
			host.shadowRoot.append(style);
		});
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

	private bindFrameEvents(doc: Document, win: Window): void {
		const timerWindow = ownerWindow(this.contentEl);
		if (!timerWindow) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		const updateSelection = (): void => {
			this.cancelSelectionTimer?.();
			this.cancelSelectionTimer = setTimeoutIn(timerWindow, () => {
				this.cancelSelectionTimer = null;
				this.updateSelectionToolbar(doc, win);
			}, 0);
		};
		const onPointerMove = (event: PointerEvent): void => this.handleHover(event);
		const onPointerLeave = (): void => {
			this.lastHoveredSubpath = "";
		};
		doc.addEventListener("mouseup", updateSelection);
		doc.addEventListener("keyup", updateSelection);
		doc.addEventListener("pointermove", onPointerMove);
		doc.addEventListener("pointerleave", onPointerLeave);
		this.frameCleanups.push(
			() => doc.removeEventListener("mouseup", updateSelection),
			() => doc.removeEventListener("keyup", updateSelection),
			() => doc.removeEventListener("pointermove", onPointerMove),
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
		const file = this.file;
		const win = ownerWindow(this.contentEl);
		if (!range || !quote || !file) return;
		if (!win) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		const subpath = buildAnnotationSubpath({ type: "quote", quote, color });
		const externalUrl = externalAnnotationUrl(this.app, file, subpath);
		const link = externalUrl ? `[${escapeWikiText(file.basename)}](${externalUrl})` : `[[${file.path}${subpath}]]`;
		const text = quote.exact;
		const linkWithDisplay = externalUrl ? `[${escapeWikiText(text)}](${externalUrl})` : `[[${file.path}${subpath}|${escapeWikiText(text)}]]`;
		const title = this.frame?.contentDocument?.title || file.basename;
		const values = {
			link,
			linkWithDisplay,
			text,
			color,
			colorName: color,
			"file.basename": file.basename,
			title,
			url: getSourceUrl(this.sourceHtml),
			id: "",
		};
		let rendered: string;
		try {
			rendered = renderLinkTemplate(this.plugin.settings.linkTemplate, values);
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

	private setHighlight(name: string, ranges: Range[]): boolean {
		return setDocumentHighlight(this.frame?.contentDocument, name, ranges);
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
		target?.scrollIntoView({ block: "center", behavior: "smooth" });
		const timerWindow = ownerWindow(this.contentEl);
		if (!timerWindow) {
			new Notice("HTML++ could not access the snapshot's containing window.");
			return;
		}
		this.cancelFlashTimer?.();
		this.cancelFlashTimer = null;
		this.flashAnimation?.cancel();
		this.flashAnimation = null;
		const doc = this.frame?.contentDocument;
		if (doc) this.installFrameStyles(doc);
		const highlightName = `hpp-flash-${color}`;
		for (const entry of HIGHLIGHT_PALETTE) {
			this.setHighlight(`hpp-flash-${entry.name}`, []);
		}
		if (!this.setHighlight(highlightName, [range])) {
			new Notice("This window does not support text highlights; the linked quote was found but cannot be flashed.");
			return;
		}
		const root = doc?.documentElement;
		if (root && typeof root.animate === "function" && !timerWindow.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
	}

	private handleHover(event: PointerEvent): void {
		const file = this.file;
		const target = event.target as Node | null;
		if (!file || !target || target.nodeType !== 1) return;
		const targetDoc = target.ownerDocument;
		const targetWindow = targetDoc?.defaultView;
		if (!targetDoc || !targetWindow) return;
		for (const highlight of this.hoverHighlights) {
			for (const rect of Array.from(highlight.range.getClientRects())) {
				if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
					continue;
				}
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
		}
		this.lastHoveredSubpath = "";
	}

	private clearFrameListeners(): void {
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
		this.lastHoveredSubpath = "";
		this.searchableContentRequested = false;
		this.frame?.removeAttribute("data-commons-searchable");
		if (this.frame) this.frame.srcdoc = "";
	}
}
