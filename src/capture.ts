import { ButtonComponent, Modal, Notice, normalizePath, setIcon, type App } from "obsidian";
import { applyModalAppearance, registerModalTabNavigation, renderKeyHints } from "commons/modal";
import { ValuePicker } from "commons/properties";
import { normalizeUrl } from "commons/links";
import { CAPTURE_DIAGNOSTIC_PREFIX, recordCaptureDiagnostic } from "./capture-diagnostics";

export { getCaptureDiagnostics } from "./capture-diagnostics";

export interface CaptureSession {
	result: Promise<PreparedCapture>;
	cancel: () => Promise<void>;
}

export interface PreparedCapture {
	title: string;
	content: string;
}

export interface CaptureWindow extends Window {
	require?: (moduleName: string) => unknown;
}

export interface CaptureRequest {
	url: string;
	folder: string;
	filename: string;
	content: string;
}

export interface SavedCapture {
	filename: string;
	folder: string;
	open: () => Promise<void>;
	reveal: () => Promise<void>;
}

declare const __HPP_CAPTURE_BUNDLE__: string;

export function parseCaptureUrl(value: string): URL | null {
	const trimmed = value.trim();
	if (!trimmed || /\s/.test(trimmed)) return null;
	try {
		const parsed = new URL(normalizeUrl(trimmed));
		if (/^www\./i.test(trimmed) && parsed.hostname.toLowerCase() === "www.") return null;
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
	} catch {
		return null;
	}
}

export function filenameFromTitle(title: string): string {
	const name = Array.from(title, (character) => character.charCodeAt(0) < 32 ? " " : character)
		.join("").replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim()
		.replace(/[. ]+$/g, "").slice(0, 180).replace(/[. ]+$/g, "");
	if (!name) return "";
	const safeName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name;
	return /\.html$/i.test(safeName) ? safeName : `${safeName}.html`;
}

export async function getAvailableCapturePath(
	app: App,
	folder: string,
	filename: string,
): Promise<string> {
	const dot = filename.lastIndexOf(".");
	const base = dot > 0 ? filename.slice(0, dot) : filename;
	const extension = dot > 0 ? filename.slice(dot) : "";
	for (let index = 1; index < 10000; index += 1) {
		const name = index === 1 ? filename : `${base}-${index}${extension}`;
		const candidate = folder ? `${folder}/${name}` : name;
		if (!(await app.vault.adapter.exists(candidate))) return candidate;
	}
	throw new Error("Could not find an available capture filename.");
}

export function getFullCapturePath(app: App, vaultPath: string): string {
	const adapter = app.vault.adapter as unknown as {
		getFullPath?: (normalizedPath: string) => string;
	};
	if (!adapter.getFullPath) throw new Error("The vault does not expose a local filesystem path.");
	return adapter.getFullPath(vaultPath);
}

export function getActiveWebviewUrl(win: Window): string {
	const ownerDocument = win.document;
	const webview = ownerDocument.querySelector("webview");
	if (!webview) return "";
	const candidate = webview as HTMLElement & { getURL?: () => string; src?: string };
	try {
		const url = candidate.getURL?.();
		if (url) return url;
	} catch {
		// Fall through to the src attribute.
	}
	return candidate.src ?? "";
}

export function createCaptureFolderPicker(
	app: App,
	container: HTMLElement,
	value: string,
	ariaLabel: string,
	onChange: (value: string) => void,
): ValuePicker {
	const picker = new ValuePicker(app, container, {
		suggestions: () => app.vault.getAllFolders(false).map((folder) => folder.path),
		value,
		multiple: false,
		allowCreate: true,
		confirmNewEntries: false,
		suppressNewBadge: true,
		ariaLabel,
		placeholder: "Vault root",
		onChange: (values) => onChange(values[0] ?? ""),
	});
	picker.inputEl.addEventListener("input", () => onChange(picker.inputEl.value));
	return picker;
}

export class CaptureUrlModal extends Modal {
	private urlInput: HTMLInputElement | null = null;
	private filenameInput: HTMLInputElement | null = null;
	private folderPicker: ValuePicker | null = null;
	private errorEl: HTMLElement | null = null;
	private titleStatus: HTMLElement | null = null;
	private statusIcon: HTMLElement | null = null;
	private statusText: HTMLElement | null = null;
	private titleTimer: number | null = null;
	private titleRequest = 0;
	private filenameEdited = false;
	private closed = false;
	private initialUrl: string;
	private session: CaptureSession | null = null;
	private prepared: PreparedCapture | null = null;
	private preparing = false;
	private acceptWhenReady = false;
	private saveButton: ButtonComponent | null = null;
	private saving = false;

	constructor(
		app: App,
		activeUrl: string,
		clipboardUrl: string,
		private defaultFolder: string,
		private autoPrepare: boolean,
		private startCapture: (url: string) => CaptureSession,
		private saveCapture: (request: CaptureRequest) => Promise<SavedCapture>,
	) {
		super(app);
		this.setTitle("Save web page as HTML");
		this.initialUrl = parseCaptureUrl(activeUrl)?.href ?? parseCaptureUrl(clipboardUrl)?.href ?? "";
	}

	onOpen(): void {
		applyModalAppearance(this, { size: "standard" });
		registerModalTabNavigation(this);
		const field = (label: string): HTMLElement => {
			const row = this.contentEl.createDiv({ cls: "commons-modal-field" });
			row.createEl("label", { text: label });
			return row.createDiv({ cls: "commons-modal-control" });
		};
		const urlControl = field("Page URL");
		this.urlInput = urlControl.createEl("input", {
			attr: { type: "url", placeholder: "https://example.com", "aria-label": "Page URL" },
		});
		this.urlInput.addClass("commons-modal-input");
		this.urlInput.value = this.initialUrl;
		this.titleStatus = urlControl.createDiv({ cls: "hpp-capture-status" });
		this.titleStatus.setAttribute("role", "status");
		this.statusIcon = this.titleStatus.createSpan({ cls: "hpp-capture-status-icon" });
		this.statusIcon.setAttribute("aria-hidden", "true");
		this.statusText = this.titleStatus.createSpan();
		this.setStatus("idle");
		this.urlInput.addEventListener("input", () => {
			this.clearError();
			this.scheduleTitle();
		});

		const folderControl = field("Destination folder");
		this.folderPicker = createCaptureFolderPicker(this.app, folderControl, this.defaultFolder, "Destination folder", () => {
			this.clearError();
			this.cancelPendingAccept();
		});

		const filenameControl = field("Filename");
		this.filenameInput = filenameControl.createEl("input", {
			attr: { type: "text", placeholder: "Page title.html", "aria-label": "Filename" },
		});
		this.filenameInput.addClass("commons-modal-input");
		this.filenameInput.addEventListener("input", () => {
			this.filenameEdited = true;
			this.clearError();
			this.cancelPendingAccept();
		});
		this.contentEl.addEventListener("keydown", (event) => {
			if (event.key !== "Enter" || event.isComposing || event.defaultPrevented) return;
			if (event.target !== this.urlInput && event.target !== this.filenameInput &&
				event.target !== this.folderPicker?.inputEl) return;
			event.preventDefault();
			void this.submit();
		});
		this.errorEl = this.contentEl.createDiv({ cls: "commons-modal-error" });
		this.errorEl.setAttribute("role", "alert");
		const actions = this.contentEl.createDiv({ cls: "commons-modal-actions" });
		new ButtonComponent(actions).setButtonText("Cancel").onClick(() => this.close());
		if (!this.autoPrepare) {
			new ButtonComponent(actions).setButtonText("Prepare").onClick(() => {
				if (!parseCaptureUrl(this.urlInput?.value ?? "")) {
					if (this.errorEl) this.errorEl.textContent = "Enter a valid http:// or https:// page URL.";
					return;
				}
				this.clearError();
				this.scheduleTitle(true);
			});
		}
		this.saveButton = new ButtonComponent(actions).setCta().setButtonText("Save").onClick(() => {
			void this.submit();
		});
		renderKeyHints(this.contentEl.createDiv(), [[
			{ key: "Tab", action: "next control" },
			{ key: "Enter", action: "save or select folder" },
			{ key: "Esc", action: "dismiss" },
		]], "hpp-capture");
		if (this.initialUrl) this.scheduleTitle();
	}

	private clearError(): void {
		if (this.errorEl) this.errorEl.textContent = "";
	}

	private cancelPendingAccept(): void {
		if (!this.acceptWhenReady) return;
		this.acceptWhenReady = false;
		this.setStatus("loading", "Preparing page for capture...");
	}

	private setStatus(state: "idle" | "loading" | "ready" | "error", text = ""): void {
		if (!this.titleStatus || !this.statusIcon || !this.statusText) return;
		this.titleStatus.hidden = state === "idle";
		this.titleStatus.dataset.state = state;
		this.statusText.textContent = text;
		if (state !== "idle") {
			setIcon(this.statusIcon, { loading: "loader-circle", ready: "circle-check", error: "circle-alert" }[state]);
		}
	}

	private scheduleTitle(explicit = false): void {
		const win = this.contentEl.ownerDocument.defaultView;
		if (!win) return;
		const cancelledPendingSave = this.acceptWhenReady;
		if (this.titleTimer !== null) win.clearTimeout(this.titleTimer);
		this.titleTimer = null;
		if (this.session) void this.session.cancel();
		this.session = null;
		this.prepared = null;
		this.preparing = false;
		this.acceptWhenReady = false;
		this.saveButton?.setButtonText("Save");
		const request = ++this.titleRequest;
		const url = parseCaptureUrl(this.urlInput?.value ?? "");
		if (!this.filenameEdited && this.filenameInput) this.filenameInput.value = "";
		if (!url) {
			this.setStatus(cancelledPendingSave ? "error" : "idle", cancelledPendingSave
				? "URL changed. Enter a valid URL, then prepare and save again."
				: "");
			return;
		}
		if (!this.autoPrepare && !explicit) {
			this.setStatus(cancelledPendingSave ? "error" : "idle", cancelledPendingSave
				? "URL changed. Press Prepare, then Save again."
				: "");
			return;
		}
		this.setStatus("loading", cancelledPendingSave
			? "URL changed. Preparing the new page..."
			: "Preparing page for capture...");
		if (explicit) {
			void this.loadTitle(url.href, request, cancelledPendingSave);
			return;
		}
		this.titleTimer = win.setTimeout(() => {
			this.titleTimer = null;
			void this.loadTitle(url.href, request, cancelledPendingSave);
		}, 500);
	}

	private async loadTitle(url: string, request: number, cancelledPendingSave = false): Promise<void> {
		this.preparing = true;
		this.setStatus("loading", this.acceptWhenReady
			? "Preparing page for capture... Will save when ready."
			: cancelledPendingSave
				? "URL changed. Preparing the new page..."
				: "Preparing page for capture...");
		try {
			const session = this.startCapture(url);
			this.session = session;
			const prepared = await session.result;
			if (this.closed || request !== this.titleRequest) return;
			this.session = null;
			this.preparing = false;
			this.prepared = prepared;
			const filename = filenameFromTitle(prepared.title) || filenameFromTitle(new URL(url).hostname);
			if (!this.filenameEdited && this.filenameInput) this.filenameInput.value = filename;
			this.setStatus("ready", cancelledPendingSave
				? "Page ready. Press Save again to capture the changed URL."
				: prepared.title
					? "Page ready to save."
					: "No page title found; review the suggested filename.");
			if (this.acceptWhenReady) {
				this.acceptWhenReady = false;
				void this.submit();
			}
		} catch (error) {
			if (this.closed || request !== this.titleRequest) return;
			this.session = null;
			this.preparing = false;
			this.acceptWhenReady = false;
			this.saveButton?.setButtonText("Retry");
			this.setStatus("error", `Could not prepare page: ${String(error)}`);
		}
	}

	onClose(): void {
		this.closed = true;
		const win = this.contentEl.ownerDocument.defaultView;
		if (win && this.titleTimer !== null) win.clearTimeout(this.titleTimer);
		if (this.session) void this.session.cancel();
		this.prepared = null;
		this.folderPicker?.destroy();
		this.folderPicker = null;
	}

	private async submit(): Promise<void> {
		if (this.saving) return;
		const url = parseCaptureUrl(this.urlInput?.value ?? "");
		const folderInput = (this.folderPicker?.inputEl.value ?? "").trim().replace(/\\/g, "/");
		const filenameInput = (this.filenameInput?.value ?? "").trim();
		let error = "";
		if (!url) error = "Enter a valid http:// or https:// page URL.";
		else if (!this.prepared) {
			if (!this.preparing && this.titleTimer === null) this.scheduleTitle(true);
			this.acceptWhenReady = true;
			this.setStatus("loading", "Preparing page for capture... Will save when ready.");
			return;
		}
		else if (/[<>:"|?*]/.test(folderInput) || Array.from(folderInput).some((char) => char.charCodeAt(0) < 32) ||
			folderInput.split("/").some((part) => part === "." || part === "..")) {
			error = "Enter a valid vault-relative destination folder without . or .. segments.";
		} else if (!filenameInput || /[<>:"/\\|?*]/.test(filenameInput) ||
			Array.from(filenameInput).some((char) => char.charCodeAt(0) < 32) ||
			/[. ]$/.test(filenameInput) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(filenameInput)) {
			error = "Enter a valid filename without path separators or reserved characters.";
		}
		if (error || !url || !this.prepared) {
			if (this.errorEl) this.errorEl.textContent = error;
			return;
		}
		const folder = folderInput.replace(/^\/+|\/+$/g, "");
		const request = {
			url: url.href,
			folder: folder ? normalizePath(folder) : "",
			filename: /\.html$/i.test(filenameInput) ? filenameInput : `${filenameInput}.html`,
			content: this.prepared.content,
		};
		this.saving = true;
		this.saveButton?.setButtonText("Saving...");
		this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")
			.forEach((control) => { control.disabled = true; });
		this.setStatus("loading", "Saving page to your vault...");
		this.clearError();
		try {
			const saved = await this.saveCapture(request);
			if (this.closed) {
				new Notice(`Saved ${saved.filename}.`, 10_000);
				return;
			}
			this.showSaved(saved);
		} catch (error) {
			if (this.closed) {
				new Notice("HTML++ could not save the capture: " + String(error), 0);
				return;
			}
			this.saving = false;
			this.saveButton?.setButtonText("Save");
			this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")
				.forEach((control) => { control.disabled = false; });
			this.setStatus("ready", "Page ready to save.");
			if (this.errorEl) this.errorEl.textContent = "Could not save the page: " + String(error);
		}
	}

	private showSaved(saved: SavedCapture): void {
		this.folderPicker?.destroy();
		this.folderPicker = null;
		this.contentEl.replaceChildren();
		this.setTitle("Page saved");
		const summary = this.contentEl.createDiv({ cls: "hpp-capture-saved" });
		const status = summary.createDiv({ cls: "hpp-capture-saved-status", text: "Saved to your vault" });
		status.setAttribute("role", "status");
		const details = summary.createEl("dl", { cls: "hpp-capture-saved-details" });
		details.createEl("dt", { text: "Filename" });
		details.createEl("dd", { cls: "hpp-capture-saved-value", text: saved.filename });
		details.createEl("dt", { text: "Folder" });
		details.createEl("dd", {
			cls: "hpp-capture-saved-value",
			text: saved.folder || "Vault root",
		});
		const actions = this.contentEl.createDiv({ cls: "commons-modal-actions" });
		new ButtonComponent(actions).setButtonText("Done").onClick(() => this.close());
		const reveal = new ButtonComponent(actions).setButtonText("Show in folder").onClick(() => {
			void this.runSavedAction(saved.reveal, "HTML++ could not reveal the capture.");
		});
		reveal.buttonEl.title = "Show the saved file in your system file manager";
		new ButtonComponent(actions).setCta().setButtonText("Open").onClick(() => {
			void this.runSavedAction(saved.open, "HTML++ could not open the saved capture.", true);
		});
		this.contentEl.querySelector<HTMLButtonElement>("button.mod-cta")?.focus();
	}

	private async runSavedAction(
		action: () => Promise<void>,
		errorMessage: string,
		closeOnSuccess = false,
	): Promise<void> {
		try {
			await action();
			if (closeOnSuccess) this.close();
		} catch (error) {
			new Notice(errorMessage + " " + String(error));
		}
	}
}

export function prepareCapture(win: CaptureWindow, url: string): CaptureSession {
	const captureId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
	const trace = (stage: string, details: Record<string, unknown> = {}): void =>
		recordCaptureDiagnostic(captureId, stage, details);
	trace("host.begin", {
		revision: "canvas-diagnostics-2", visibility: win.document.visibilityState,
		focused: win.document.hasFocus(), viewport: [win.innerWidth, win.innerHeight],
	});
	const webview = win.document.createElement("webview") as HTMLElement & {
		src: string;
		stop?: () => void;
		executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown>;
		capturePage?: (rect: { x: number; y: number; width: number; height: number }) => Promise<{
			isEmpty(): boolean;
			toDataURL(): string;
		}>;
	};
	webview.classList.add("hpp-capture-webview");
	webview.tabIndex = -1;
	webview.setAttribute("aria-hidden", "true");
	webview.setAttribute("partition", "inmemory:html-plus-plus-capture");
	webview.setAttribute("webpreferences", "nodeIntegration=no,contextIsolation=yes,backgroundThrottling=no");
	webview.addEventListener("console-message", (event) => {
		const message = (event as Event & { message?: string }).message;
		if (message?.startsWith(CAPTURE_DIAGNOSTIC_PREFIX)) trace("page", { message });
	});
	let isCancelled = false;
	let cancel: () => void = () => {};
	const cancelled = new Promise<never>((_, reject) => {
		cancel = () => reject(new Error("Capture cancelled."));
	});
	const work = async (): Promise<PreparedCapture> => {
		let status = 0;
		let timeout: number | null = null;
		const loading = new Promise<void>((resolve, reject) => {
			let finished = false;
			timeout = win.setTimeout(() => {
				if (!finished) {
					finished = true;
					reject(new Error("Timed out loading the page."));
				}
			}, 60_000);
			webview.addEventListener("did-navigate", (event) => {
				status = (event as Event & { httpResponseCode?: number }).httpResponseCode ?? 0;
			});
			webview.addEventListener("did-finish-load", () => {
				if (!finished) {
					finished = true;
					if (status >= 400) reject(new Error(`Page returned HTTP ${status}.`));
					else resolve();
				}
			});
			webview.addEventListener("did-fail-load", (event) => {
				const failure = event as Event & { errorDescription?: string; isMainFrame?: boolean };
				if (!finished && failure.isMainFrame !== false) {
					finished = true;
					reject(new Error(failure.errorDescription || "The page failed to load."));
				}
			});
		});
		try {
			webview.src = url;
			win.document.documentElement.appendChild(webview);
			await Promise.race([loading, cancelled]);
		} finally {
			if (timeout !== null) win.clearTimeout(timeout);
		}
		if (!webview.executeJavaScript) throw new Error("Electron webview execution is unavailable.");
		trace("host.loaded");
		await webview.executeJavaScript(__HPP_CAPTURE_BUNDLE__, false);
		trace("host.bundle-installed");
		if (isCancelled) throw new Error("Capture cancelled.");
		const preparedTitle = await webview.executeJavaScript("globalThis.HTMLPlusPlusCapture.waitForRenderedPage(document)", false);
		trace("host.page-ready", { hasTitle: typeof preparedTitle === "string" && !!preparedTitle });
		if (isCancelled) throw new Error("Capture cancelled.");
		const title = await webview.executeJavaScript(
			`globalThis.HTMLPlusPlusCapture.readCaptureTitle(document, ${JSON.stringify(typeof preparedTitle === "string" ? preparedTitle : "")})`,
		);
		if (isCancelled) throw new Error("Capture cancelled.");
		const missingCanvases = await webview.executeJavaScript("globalThis.HTMLPlusPlusCapture.prepareCanvasCapture(document)");
		if (!Array.isArray(missingCanvases) || !missingCanvases.every((index: unknown): index is number =>
			typeof index === "number" && Number.isInteger(index) && index >= 0)) {
			throw new Error("The capture page returned invalid canvas targets.");
		}
		if (missingCanvases.length) webview.classList.add("hpp-capture-webview-compositor");
		for (const index of missingCanvases) {
			if (isCancelled) throw new Error("Capture cancelled.");
			if (!webview.capturePage) throw new Error("Electron compositor capture is unavailable for this page's canvas.");
			const rect = await webview.executeJavaScript(`globalThis.HTMLPlusPlusCapture.positionCanvasForCapture(document, ${index})`);
			if (!rect || typeof rect !== "object" || !("x" in rect) || !("y" in rect) || !("width" in rect) || !("height" in rect) ||
				typeof rect.x !== "number" || typeof rect.y !== "number" || typeof rect.width !== "number" || typeof rect.height !== "number") {
				throw new Error("The capture page returned invalid canvas bounds.");
			}
			trace("host.compositor-begin", { index, ...rect });
			let screenshotTimer = 0;
			const screenshotTimeout = new Promise<never>((_, reject) => {
				screenshotTimer = win.setTimeout(() => reject(new Error("Timed out capturing the canvas from Electron's compositor.")), 10_000);
			});
			let image;
			try {
				image = await Promise.race([
					webview.capturePage({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }),
					screenshotTimeout, cancelled,
				]);
			} finally {
				win.clearTimeout(screenshotTimer);
			}
			if (isCancelled) throw new Error("Capture cancelled.");
			if (image.isEmpty()) throw new Error("Electron returned an empty canvas screenshot.");
			const png = image.toDataURL();
			trace("host.compositor-image", { index, pngLength: png.length });
			await webview.executeJavaScript(`globalThis.HTMLPlusPlusCapture.retainCanvasScreenshot(document, ${index}, ${JSON.stringify(png)})`);
		}
		if (isCancelled) throw new Error("Capture cancelled.");
		const content = await webview.executeJavaScript(
			`globalThis.HTMLPlusPlusCapture.capture(document, { removeFrames: true, blockScripts: true, title: ${JSON.stringify(typeof title === "string" ? title : "")} })`,
			true,
		);
		if (typeof content !== "string") throw new Error("SingleFile returned no HTML.");
		trace("host.captured", { length: content.length });
		return { title: typeof title === "string" ? title : "", content };
	};
	const result = Promise.race([work(), cancelled]).catch((error: unknown) => {
		trace("host.error", { error: String(error) });
		throw error;
	}).finally(() => {
		trace("host.cleanup", { cancelled: isCancelled });
		webview.remove();
	});
	return {
		result,
		cancel: async () => {
			isCancelled = true;
			cancel();
			webview.stop?.();
		},
	};
}

export async function revealInFileManager(win: CaptureWindow, fullPath: string): Promise<void> {
	type Shell = { showItemInFolder?: (path: string) => void };
	const electron = win.require?.("electron") as { shell?: Shell; remote?: { shell?: Shell } } | undefined;
	// Obsidian reveals files through the main-process shell; the renderer shell can silently do nothing on Windows.
	const shell = electron?.remote?.shell?.showItemInFolder ? electron.remote.shell : electron?.shell;
	if (!shell?.showItemInFolder) {
		throw new Error("Electron file-manager integration is unavailable.");
	}
	const nativePath = win.require?.("path") as Pick<typeof import("node:path"), "normalize" | "isAbsolute"> | undefined;
	if (!nativePath?.normalize || !nativePath.isAbsolute) {
		throw new Error("Native filesystem path handling is unavailable.");
	}
	if (!nativePath.isAbsolute(fullPath)) throw new Error("The saved capture has no absolute filesystem path.");
	shell.showItemInFolder(nativePath.normalize(fullPath));
}
