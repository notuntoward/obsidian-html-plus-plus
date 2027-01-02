// EXPERIMENTAL: runs the built plugin in a separate, throwaway Obsidian.
// The instance gets its own temporary --user-data-dir (so it knows nothing about
// the user's vaults or settings) and opens only a temporary vault. It is driven
// over a loopback CDP port, never through Obsidian.com, which talks to the
// user's running app.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createServer } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { chromium, type Browser, type Page } from "@playwright/test";
import { shouldReportMainVaultChanges } from "./harness-config";

export const PLUGIN_ID = "html-plus-plus";
const PLUGIN_DIR = "obsidian-html-plus-plus";
const PLUGIN_FILES = ["main.js", "manifest.json", "styles.css"];
const SAVER_PLUGIN_ID = "perplexity-saver";
const EMACS_PLUGIN_ID = "emacs-text-editor";
const STEADY_LINKS_PLUGIN_ID = "steady-links";
const WATCHWORD_PLUGIN_ID = "watchword";
const PDF_PLUS_PLUGIN_ID = "pdf-plus";
const SAVER_PLUGIN_DIR = "perplexity-saver";
const REPO = path.resolve(__dirname, "..", "..");
const VAULT_ID = "a1b2c3d4e5f60718";
// Obsidian's own ResizeObserver warning, and Chromium reporting that the snapshot
// frame's scripts were blocked, which HTML++ does on purpose (sandboxed iframe).
// PDF.js's injectLinkAnnotations can race its own page render in Obsidian 1.15.
const IGNORED_CONSOLE_ERRORS = /ResizeObserver loop|Blocked script execution in 'about:srcdoc'|#injectLinkAnnotations: Error: `render` method must be called before `injectLinkAnnotations`\./;
// A PDF view torn down while still loading (closed, or rebuilt by PDF++) rejects inside
// pdf.js itself. Any other frame in the stack means someone else made the call.
function isPdfTeardown(error: Error): boolean {
	const frames = (error.stack ?? "").split("\n").filter((line) => line.trim().startsWith("at "));
	return error.message === "Transport destroyed" && frames.every((line) => line.includes("/lib/pdfjs/"));
}

export interface PinnedRelease {
	repo: string;
	version: string;
}

export interface PdfPlusOptions {
	/** Official GitHub release download URL for the PDF++ manifest.json asset. */
	release: PinnedRelease;
	/** Enables PDF++ in the disposable vault and applies this setting on load. */
	hoverPDFLinkToOpen: boolean;
}

export interface PinnedReleases {
	/** Official GitHub release assets are copied into the temp folder, then linked into the vault. */
	pdfPlusRelease: PinnedRelease;
}

export interface ObsidianRun {
	page: Page;
	vault: string;
	linkMode: string;
	saverPort?: number;
	releases?: PinnedReleases;
	errors: string[];
	close(): Promise<void>;
}

function realUserData(): string | null {
	if (process.platform === "win32") return process.env.APPDATA ? path.join(process.env.APPDATA, "obsidian") : null;
	if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "obsidian");
	return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "obsidian");
}

function obsidianExecutable(): string {
	const configured = process.env.OBSIDIAN_EXE;
	if (configured) return configured;
	if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Obsidian", "Obsidian.exe");
	if (process.platform === "darwin") return "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
	return "obsidian";
}

function fileHash(file: string): string | null {
	try {
		return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
	} catch {
		return null;
	}
}

function assertInsideTemp(target: string): void {
	const tmp = fs.realpathSync(os.tmpdir());
	const real = fs.realpathSync(target);
	if (!real.startsWith(tmp + path.sep)) throw new Error(`Refusing to use ${real}: it is not inside ${tmp}.`);
}

// Same layout as the user's Main vault (plugin files point at this checkout),
// but only the loaded files are linked, so the instance's data.json stays in
// the temporary vault instead of the repository Main shares.
function linkPluginFiles(pluginDir: string, repo = REPO, serverPort?: number, files: readonly string[] = PLUGIN_FILES): string {
	const modes = new Set<string>();
	for (const name of files) {
		const source = path.join(repo, name);
		if (!fs.existsSync(source)) throw new Error(`${source} is missing; run npm run bundle first.`);
		const target = path.join(pluginDir, name);
		if (name === "main.js" && serverPort !== undefined) {
			const bundle = fs.readFileSync(source, "utf8");
			const matches = [...bundle.matchAll(/([A-Za-z_$][\w$]*)=27124(?=;)/g)];
			if (matches.length !== 1) throw new Error(`Expected one bundled Saver HTTP port, found ${matches.length}.`);
			fs.writeFileSync(target, bundle.replace(matches[0][0], `${matches[0][1]}=${serverPort}`));
			modes.add("temporary-port-remap");
			continue;
		}
		try {
			fs.symlinkSync(source, target, "file");
			modes.add("symlink");
		} catch {
			try {
				fs.linkSync(source, target);
				modes.add("hardlink");
			} catch {
				fs.copyFileSync(source, target);
				modes.add("copy");
			}
		}
	}
	return [...modes].join("+");
}

function writeVault(vault: string): void {
	fs.copyFileSync(path.join(REPO, "tests", "fixtures", "stock-singlefile", "stock-resaved.html"), path.join(vault, "Snapshot.html"));
	fs.writeFileSync(path.join(vault, "Embed.md"), "# Embed\n\n![[Snapshot.html#hl=1]]\n");
	fs.writeFileSync(path.join(vault, "References.md"), "# References\n\n[[Snapshot.html#hl=1|This domain]]\n");
	fs.writeFileSync(path.join(vault, "Suggestions.md"), "");
	fs.writeFileSync(path.join(vault, "KeyboardMd.md"), "# Keyboard\n\n[[Long Target]] and more text\n\n[[Short]] is a tiny note.\n");
	fs.writeFileSync(path.join(vault, "Short.md"), "# Short\n\nA tiny note.\n");
	fs.writeFileSync(path.join(vault, "Long Target.md"), "# Long Target\n\n" + Array.from({ length: 300 }, (_, i) => `Line ${i + 1} of a long markdown note.`).join("\n\n") + "\n");
	fs.writeFileSync(path.join(vault, "Insert.md"), "");
	fs.mkdirSync(path.join(vault, ".obsidian", "plugins", PLUGIN_DIR), { recursive: true });
}

// Read-only: report when the user's Main vault no longer loads this checkout.
function mainVaultPath(userData: string | null): string | null {
	try {
		if (!userData) return null;
		const config = JSON.parse(fs.readFileSync(path.join(userData, "obsidian.json"), "utf8")) as { vaults?: Record<string, { path: string }> };
		return Object.values(config.vaults ?? {}).find((v) => path.basename(v.path) === "Main")?.path ?? null;
	} catch {
		return null;
	}
}

function checkMainLink(main: string | null): string | null {
	try {
		if (!main) return null;
		const loaded = path.join(main, ".obsidian", "plugins", PLUGIN_DIR);
		if (!fs.existsSync(loaded)) return `Main has no ${PLUGIN_DIR} plugin folder.`;
		return fs.realpathSync(loaded) === fs.realpathSync(REPO) ? null : `Main's ${PLUGIN_DIR} points at ${fs.realpathSync(loaded)}, not this checkout.`;
	} catch {
		return null;
	}
}

// Opt-in (HPP_REPORT_MAIN_CHANGES=1), read-only and report-only: the user's own
// Obsidian or sync may change Main during a run, so a change is not proof the test did it.
function snapshotFiles(root: string): Map<string, string> {
	const files = new Map<string, string>();
	const walk = (dir: string): void => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== ".git") walk(full);
			} else {
				try {
					const stat = fs.lstatSync(full);
					files.set(path.relative(root, full), `${stat.mtimeMs}:${stat.size}`);
				} catch {
					// Vanished between listing and stat; the after-snapshot reports it.
				}
			}
		}
	};
	walk(root);
	return files;
}

function reportFileChanges(root: string, before: Map<string, string>): void {
	const after = snapshotFiles(root);
	const changed = [...after].filter(([file, stamp]) => before.get(file) !== stamp).map(([file]) => (before.has(file) ? `modified ${file}` : `added ${file}`));
	changed.push(...[...before.keys()].filter((file) => !after.has(file)).map((file) => `removed ${file}`));
	if (!changed.length) {
		console.log(`[obsidian-app] Main vault unchanged during the run (${after.size} files checked).`);
		return;
	}
	console.warn(`[obsidian-app] REPORT ONLY: ${changed.length} file(s) in ${root} changed during the run (possibly by your own Obsidian or sync):\n  ${changed.slice(0, 20).join("\n  ")}${changed.length > 20 ? "\n  ..." : ""}`);
}

// Copies a pinned official GitHub release into a temp folder, so the disposable
// vault never loads whatever branch the sibling checkout happens to be on.
// A tagged release does not change, so it is downloaded once and reused: fetching
// on every launch was slow and failed on GitHub rate limits and DNS hiccups.
async function preparePinnedRelease(manifestUrl: PinnedRelease, version: string): Promise<PinnedRelease> {
	const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/(.+)$/.exec(manifestUrl.repo);
	if (!match) throw new Error(`Pinned release must be a GitHub release download URL: ${manifestUrl.repo}`);
	const cached = path.join(os.tmpdir(), `hpp-release-cache-${match[1]}-${match[2]}-${match[3]}`);
	if (fs.existsSync(path.join(cached, "PINNED-RELEASE.txt"))) return { repo: cached, version };
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "hpp-release-"));
	assertInsideTemp(root);
	let asset = "";
	let url = manifestUrl.repo;
	for (;;) {
		const response = await fetch(url);
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			url = new URL(location, url).toString();
			continue;
		}
		if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
		asset = await response.text();
		break;
	}
	const parsedAsset = JSON.parse(asset) as { version?: unknown };
	if (typeof parsedAsset.version !== "string") throw new Error(`Pinned manifest for ${version} has no version field`);
	if (parsedAsset.version !== version) throw new Error(`Pinned manifest is version ${parsedAsset.version}, expected ${version}`);
	fs.writeFileSync(path.join(root, "manifest.json"), asset);
	for (const name of ["main.js", "styles.css"]) {
		const response = await fetch(url.replace(/manifest\.json(?=([?#].*)?$)/, name));
		if (!response.ok) throw new Error(`Could not download ${name} for ${version}: HTTP ${response.status}`);
		fs.writeFileSync(path.join(root, name), Buffer.from(await response.arrayBuffer()));
	}
	fs.writeFileSync(path.join(root, "PINNED-RELEASE.txt"), `${match[1]}/${match[2]} ${match[3]}\n`);
	try {
		// Renaming is atomic, so parallel workers never see a half-downloaded release.
		fs.renameSync(root, cached);
	} catch (error) {
		if (!fs.existsSync(path.join(cached, "PINNED-RELEASE.txt"))) throw error;
		removeTemp(root);
	}
	return { repo: cached, version };
}

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("No port"))));
		});
	});
}

async function waitFor<T>(what: string, probe: () => Promise<T | null | undefined>, timeoutMs = 30_000): Promise<T> {
	const end = Date.now() + timeoutMs;
	let last: unknown;
	while (Date.now() < end) {
		try {
			const value = await probe();
			if (value) return value;
		} catch (error) {
			last = error;
		}
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error(`Timed out waiting for ${what}${last ? `: ${String(last)}` : ""}`);
}

function stopProcess(child: ChildProcess): void {
	if (child.exitCode !== null || !child.pid) return;
	if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
	else child.kill("SIGTERM");
}

function removeTemp(dir: string): void {
	for (let attempt = 0; attempt < 20; attempt++) {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
			return;
		} catch {
			spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 250)"]);
		}
	}
}

// The real system clipboard is unusable from the hidden test desktop, and is shared
// between instances and with the user, so every window of a test instance gets an
// in-memory one.
function installMemoryClipboard(): void {
	const main = window as any;
	const store = { text: "", items: [] as ClipboardItem[] };
	const patch = (win: any): void => {
		Object.defineProperties(win.navigator.clipboard, {
			readText: { configurable: true, writable: true, value: async () => store.text },
			writeText: { configurable: true, writable: true, value: async (text: string) => { store.text = String(text); store.items = []; } },
			read: { configurable: true, writable: true, value: async () => store.items },
			write: { configurable: true, writable: true, value: async (items: ClipboardItem[]) => { store.items = items; store.text = ""; } },
		});
	};
	patch(main);
	main.app.workspace.on("window-open", (_: unknown, win: unknown) => patch(win));
	Object.assign(main.require("electron").clipboard, {
		readText: () => store.text,
		writeText: (text: string) => { store.text = String(text); store.items = []; },
	});
}

// Obsidian ignores off-screen saved bounds and the hidden-window start flag, so on
// Windows the instance runs on a private desktop that is never switched to.
// Compiled once per source version and shared by all launches and workers.
function compileHiddenDesktopLauncher(root: string): string {
	const source = path.join(__dirname, "hidden-desktop.cs");
	const cached = path.join(os.tmpdir(), `hpp-hidden-desktop-${fileHash(source)?.slice(0, 16)}.exe`);
	if (fs.existsSync(cached)) return cached;
	const csc = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
	const exe = path.join(root, "hidden-desktop.exe");
	const result = spawnSync(csc, ["/nologo", "/target:exe", `/out:${exe}`, source], { encoding: "utf8", windowsHide: true });
	if (result.status !== 0 || !fs.existsSync(exe)) {
		throw new Error(`Could not compile the hidden-desktop launcher with ${csc}: ${result.error?.message ?? result.stdout}. Set HPP_OBSIDIAN_SHOW=1 to run with a visible window.`);
	}
	try {
		fs.renameSync(exe, cached);
		return cached;
	} catch {
		return exe;
	}
}

export async function launchObsidian(options: { incrementalSearchRepo?: string; perplexitySaverRepo?: string; emacsTextEditorRepo?: string; steadyLinksRepo?: string; steadyLinksSettings?: Record<string, unknown>; watchwordRepo?: string; pdfPlus?: PdfPlusOptions; finePointer?: boolean } = {}): Promise<ObsidianRun> {
	const userConfigDir = realUserData();
	const userConfig = userConfigDir ? path.join(userConfigDir, "obsidian.json") : null;
	const userConfigHash = userConfig ? fileHash(userConfig) : null;
	const mainVault = shouldReportMainVaultChanges(process.env) ? mainVaultPath(userConfigDir) : null;
	const mainWarning = checkMainLink(mainVault);
	if (mainWarning) console.warn(`[obsidian-app] ${mainWarning}`);
	const mainBefore = shouldReportMainVaultChanges(process.env) && mainVault ? snapshotFiles(mainVault) : null;

	const root = fs.mkdtempSync(path.join(os.tmpdir(), "hpp-obsidian-"));
	assertInsideTemp(root);
	const vault = path.join(root, "vault");
	const userData = path.join(root, "user-data");
	fs.mkdirSync(vault);
	fs.mkdirSync(userData);
	writeVault(vault);
	const linkMode = linkPluginFiles(path.join(vault, ".obsidian", "plugins", PLUGIN_DIR));
	if (options.incrementalSearchRepo) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", "incremental-search");
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, options.incrementalSearchRepo);
	}
	if (options.emacsTextEditorRepo) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", EMACS_PLUGIN_ID);
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, options.emacsTextEditorRepo, undefined, ["main.js", "manifest.json"]);
	}
	if (options.steadyLinksRepo) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", STEADY_LINKS_PLUGIN_ID);
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, options.steadyLinksRepo, undefined, ["main.js", "manifest.json", "styles.css"]);
		fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify({ keepLinksSteady: true, ...(options.steadyLinksSettings ?? {}) }));
	}
	if (options.watchwordRepo) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", WATCHWORD_PLUGIN_ID);
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, options.watchwordRepo, undefined, ["main.js", "manifest.json", "styles.css"]);
	}
	const releases: PinnedReleases | undefined = options.pdfPlus ? { pdfPlusRelease: await preparePinnedRelease(options.pdfPlus.release, options.pdfPlus.release.version) } : undefined;
	if (releases) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", PDF_PLUS_PLUGIN_ID);
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, releases.pdfPlusRelease.repo, undefined, ["main.js", "manifest.json", "styles.css"]);
		fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify({ hoverPDFLinkToOpen: options.pdfPlus!.hoverPDFLinkToOpen, autoCheckForUpdates: false }));
	}
	const saverPort = options.perplexitySaverRepo ? await freePort() : undefined;
	if (options.perplexitySaverRepo && saverPort !== undefined) {
		const pluginDir = path.join(vault, ".obsidian", "plugins", SAVER_PLUGIN_DIR);
		fs.mkdirSync(pluginDir);
		linkPluginFiles(pluginDir, options.perplexitySaverRepo, saverPort);
		fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify({ litNotesFolder: "lit" }));
	}
	fs.writeFileSync(path.join(userData, "obsidian.json"), JSON.stringify({ vaults: { [VAULT_ID]: { path: vault, ts: Date.now(), open: true } } }));
	// Run the same app version as the user's Obsidian instead of the older installer copy.
	if (userConfigDir) {
		for (const name of fs.existsSync(userConfigDir) ? fs.readdirSync(userConfigDir) : []) {
			if (/^obsidian-[\d.]+\.asar$/.test(name)) fs.copyFileSync(path.join(userConfigDir, name), path.join(userData, name));
		}
	}

	const port = await freePort();
	const obsidianArgs = [
		`--user-data-dir=${userData}`,
		`--remote-debugging-port=${port}`,
		"--remote-debugging-address=127.0.0.1",
		...(options.finePointer ? [
			"--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2",
		] : []),
		...(process.env.HPP_OBSIDIAN_NATIVE_THROTTLING === "1" ? [] : [
			"--disable-background-timer-throttling",
			"--disable-renderer-backgrounding",
			"--disable-backgrounding-occluded-windows",
		]),
	];
	const hide = process.platform === "win32" && !process.env.HPP_OBSIDIAN_SHOW;
	const child = hide
		? spawn(compileHiddenDesktopLauncher(root), [`hpp-obsidian-${process.pid}`, [obsidianExecutable(), ...obsidianArgs].map((a) => `"${a}"`).join(" ")], { stdio: "ignore", windowsHide: true })
		: spawn(obsidianExecutable(), obsidianArgs, { stdio: "ignore" });
	let launchError: Error | null = null;
	child.once("error", (error) => (launchError = error));

	let browser: Browser | null = null;
	const errors: string[] = [];
	let closed = false;
	const close = async (): Promise<void> => {
		if (closed) return;
		closed = true;
		await browser?.close().catch(() => undefined);
		stopProcess(child);
		removeTemp(root);
		if (mainVault && mainBefore) reportFileChanges(mainVault, mainBefore);
		if (userConfig && fileHash(userConfig) !== userConfigHash) {
			throw new Error(`Your real ${userConfig} changed during the test run.`);
		}
	};

	try {
		browser = await waitFor("Obsidian's debug port", async () => {
			if (launchError) throw new Error(`Could not start ${obsidianExecutable()}: ${launchError.message}. Set OBSIDIAN_EXE if Obsidian is installed elsewhere.`);
			return chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		}, 30_000);
		const page = await waitFor("the vault window", async () => {
			for (const context of browser!.contexts()) {
				for (const candidate of context.pages()) {
					if (await candidate.evaluate(() => typeof (window as any).app?.vault?.adapter?.basePath === "string").catch(() => false)) return candidate;
				}
			}
			return null;
		});
		// Fail the stalled step by name instead of exhausting the test timeout.
		page.context().setDefaultTimeout(20_000);
		page.on("pageerror", (error) => {
			if (!isPdfTeardown(error)) errors.push(String(error));
		});
		page.on("console", (message) => {
			if (message.type() === "error" && !IGNORED_CONSOLE_ERRORS.test(message.text())) errors.push(message.text());
		});
		const openedVault = await page.evaluate(() => (window as any).app.vault.adapter.basePath as string);
		if (fs.realpathSync(openedVault) !== fs.realpathSync(vault)) throw new Error(`Test Obsidian opened ${openedVault}, not the temporary vault.`);
		await waitFor("workspace layout", () => page.evaluate(() => (window as any).app.workspace.layoutReady as boolean));
		await page.evaluate(installMemoryClipboard);
		const trustPrompt = page.getByRole("button", { name: "Trust author and enable plugins", exact: true });
		await trustPrompt.waitFor({ state: "visible", timeout: 15_000 });
		await trustPrompt.click();
		await trustPrompt.waitFor({ state: "hidden" });
		// Trusting opens Settings (its own window on Obsidian 1.16), which would keep receiving hotkeys.
		await page.evaluate(() => (window as any).app.setting.close());
		await waitFor("main window focus", () => page.evaluate(() => (window as any).activeWindow === window), 15_000);
		await page.evaluate(async (id) => {
			const plugins = (window as any).app.plugins;
			await plugins.setEnable(true);
			await plugins.enablePluginAndSave(id);
		}, PLUGIN_ID);
		await waitFor("plugin load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], PLUGIN_ID), 15_000);
		if (options.emacsTextEditorRepo) {
			await page.evaluate(async (id) => {
				await (window as any).app.plugins.enablePluginAndSave(id);
			}, EMACS_PLUGIN_ID);
			await waitFor("Emacs plugin load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], EMACS_PLUGIN_ID), 15_000);
		}
		if (options.steadyLinksRepo) {
			await page.evaluate(async (id) => {
				await (window as any).app.plugins.enablePluginAndSave(id);
			}, STEADY_LINKS_PLUGIN_ID);
			await waitFor("Steady Links load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], STEADY_LINKS_PLUGIN_ID), 15_000);
		}
		if (options.watchwordRepo) {
			await page.evaluate(async (id) => {
				await (window as any).app.plugins.enablePluginAndSave(id);
			}, WATCHWORD_PLUGIN_ID);
			await waitFor("Watchword load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], WATCHWORD_PLUGIN_ID), 15_000);
		}
		if (options.pdfPlus) {
			await page.evaluate(async (id) => {
				await (window as any).app.plugins.enablePluginAndSave(id);
			}, PDF_PLUS_PLUGIN_ID);
			await waitFor("PDF++ load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], PDF_PLUS_PLUGIN_ID), 15_000);
		}
		if (saverPort !== undefined) {
			await page.evaluate(async (id) => {
				const plugins = (window as any).app.plugins;
				await plugins.enablePluginAndSave(id);
			}, SAVER_PLUGIN_ID);
			await waitFor("Saver plugin load", () => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], SAVER_PLUGIN_ID), 15_000);
			await waitFor("Saver lit-note listener", async () => {
				const response = await fetch(`http://127.0.0.1:${saverPort}/lit-notes`).catch(() => null);
				return response?.ok ? true : null;
			}, 15_000);
		}
		return { page, vault, linkMode, ...(saverPort === undefined ? {} : { saverPort }), ...(releases ? { releases } : {}), errors, close };
	} catch (error) {
		await close().catch(() => undefined);
		throw error;
	}
}
