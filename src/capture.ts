import { ButtonComponent, Modal, TextComponent, type App } from "obsidian";

export interface CaptureSession {
	cancel: () => Promise<void>;
}

interface SingleFileApi {
	initialize: (options: Record<string, unknown>) => Promise<{
		capture: (urls: Array<string | [string, Record<string, unknown>]>) => Promise<void>;
		finish: () => Promise<void>;
	}>;
	closeBrowser: () => Promise<void>;
}

export interface CaptureWindow extends Window {
	require?: (moduleName: string) => unknown;
}

export function parseExtraArgs(value: string): string[] {
	const args: string[] = [];
	const re = /(?:[^\s"']+|"([^"]*)"|'([^']*)')+/g;
	let match: RegExpExecArray | null;
	while ((match = re.exec(value.trim())) !== null) {
		args.push(match[1] ?? match[2] ?? match[0]);
	}
	return args;
}

export function buildCaptureArgs(extraArgs: string[], url: string, outputPath: string): string[] {
	return [...extraArgs, url, outputPath];
}

export function buildSafeFilename(url: URL): string {
	const host = url.hostname.replace(/[^a-z0-9.-]/gi, "-").replace(/^-+|-+$/g, "");
	const slug = `${host || "page"}-${url.pathname.split("/").filter(Boolean).join("-")}`;
	const safe = slug
		.replace(/[^a-z0-9]+/gi, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 180)
		.replace(/[. ]+$/g, "");
	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	return `${safe || "page"}-${stamp}.html`;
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
		const candidate = index === 1
			? `${folder}/${filename}`
			: `${folder}/${base}-${index}${extension}`;
		if (!(await app.vault.adapter.exists(candidate))) return candidate;
	}
	throw new Error("Could not find an available capture filename.");
}

export function getFullCapturePath(app: App, vaultPath: string): string {
	const adapter = app.vault.adapter as unknown as {
		getFullPath?: (normalizedPath: string) => string;
	};
	return adapter.getFullPath?.(vaultPath) ?? vaultPath;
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

export class CaptureUrlModal extends Modal {
	private input: TextComponent | null = null;

	constructor(
		app: App,
		activeUrl: string,
		clipboardUrl: string,
		private resolve: (url: string | null) => void,
	) {
		super(app);
		this.setTitle("Save page with SingleFile");
		this.input = null;
		this.initialUrl = activeUrl || clipboardUrl;
	}

	private initialUrl: string;

	onOpen(): void {
		const { contentEl } = this;
		contentEl.createEl("p", { text: "Page URL" });
		this.input = new TextComponent(contentEl);
		this.input.setPlaceholder("https://example.com");
		this.input.setValue(this.initialUrl);
		this.input.inputEl.addEventListener("keydown", (event) => {
			if (event.key === "Enter") this.submit();
		});
		new ButtonComponent(contentEl).setButtonText("Cancel").onClick(() => this.close());
		new ButtonComponent(contentEl).setCta().setButtonText("Capture").onClick(() => this.submit());
	}

	onClose(): void {
		this.resolve(null);
	}

	private submit(): void {
		const url = this.input?.getValue().trim() ?? "";
		this.resolve(url || null);
		this.resolve = () => {};
		this.close();
	}
}

export async function runCapture(
	win: CaptureWindow,
	url: string,
	outputDirectory: string,
	outputFilename: string,
	onSession: (session: CaptureSession) => void,
): Promise<CaptureSession> {
	const module = await import("single-file-cli/single-file-cli-api.js") as unknown as SingleFileApi;
	let session: Awaited<ReturnType<SingleFileApi["initialize"]>>;
	let browserExecutablePath: string | undefined;
	try {
		const nodeProcess = win.require?.("process") as { execPath?: string } | undefined;
		browserExecutablePath = nodeProcess?.execPath;
		session = await module.initialize({
			browserHeadless: true,
			browserExecutablePath,
			browserSingleProcess: false,
		});
	} catch (error) {
		try {
			session = await module.initialize({
				browserHeadless: true,
				browserSingleProcess: false,
			});
		} catch {
			throw error instanceof Error ? error : new Error(String(error));
		}
	}

	const captureSession: CaptureSession = {
		cancel: async () => {
			await module.closeBrowser();
		},
	};
	onSession(captureSession);
	try {
		await session.capture([[url, { output: outputFilename, outputDirectory }]]);
		await session.finish();
	} finally {
		await module.closeBrowser().catch(() => {});
	}
	return captureSession;
}

export async function revealInFileManager(win: CaptureWindow, fullPath: string): Promise<void> {
	let shell: { showItemInFolder?: (path: string) => void } | undefined;
	try {
		const electron = win.require?.("electron") as {
			shell?: { showItemInFolder?: (path: string) => void };
		} | undefined;
		shell = electron?.shell;
	} catch {
		shell = undefined;
	}
	if (!shell?.showItemInFolder) {
		throw new Error("Electron file-manager integration is unavailable.");
	}
	shell.showItemInFolder(fullPath);
}
