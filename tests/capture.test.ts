import { afterEach, describe, expect, it, vi } from "vitest";
import { filenameFromTitle, getAvailableCapturePath, parseCaptureUrl, prepareCapture, revealInFileManager, type CaptureWindow } from "../src/capture";
import { win32 } from "node:path";
import { App } from "obsidian";
import { waitForRenderedPage } from "../src/capture-ready";
import { readCaptureTitle } from "../src/capture-title";
import { CAPTURE_DIAGNOSTIC_PREFIX, getCaptureDiagnostics } from "../src/capture-diagnostics";

describe("capture titles", () => {
	afterEach(() => {
		document.head.replaceChildren();
	});

	it("keeps a meaningful title when the live page switches to a busy title", () => {
		document.title = "Updating...";
		expect(readCaptureTitle(document, "Outage Dispatch Console")).toBe("Outage Dispatch Console");
		document.title = " Loading\u2026 ";
		expect(readCaptureTitle(document)).toBe("");
		document.title = "A newly rendered title";
		expect(readCaptureTitle(document, "Initial title")).toBe("A newly rendered title");
	});

	it("prefers meaningful metadata without treating a busy metadata title as final", () => {
		document.head.innerHTML = '<meta name="citation_title" content="Loading..."><meta property="og:title" content="Dashboard overview"><title>Updating...</title>';
		expect(readCaptureTitle(document, "Initial title")).toBe("Dashboard overview");
	});
});

describe("rendered capture readiness", () => {
	afterEach(() => {
		vi.useRealTimers();
		document.body.replaceChildren();
		document.title = "";
	});

	it("waits for late content and a quiet interval before capturing", async () => {
		vi.useFakeTimers();
		document.title = "Outage Dispatch Console";
		document.body.innerHTML = '<div class="_dash-loading">Loading...</div>';
		const ready = vi.fn();
		const result = waitForRenderedPage(document).then(ready);
		await vi.advanceTimersByTimeAsync(2500);
		expect(ready).not.toHaveBeenCalled();
		document.body.innerHTML = "<h1>Rendered dashboard</h1>";
		document.title = "Updating...";
		await vi.advanceTimersByTimeAsync(999);
		expect(ready).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await result;
		expect(ready).toHaveBeenCalledExactlyOnceWith("Outage Dispatch Console");
	});

	it("bounds the wait for a continuously updating dashboard and disconnects", async () => {
		vi.useFakeTimers();
		const clock = document.createElement("span");
		document.body.append(clock);
		const ready = vi.fn();
		const result = waitForRenderedPage(document).then(ready);
		const timer = window.setInterval(() => { clock.textContent = String(Date.now()); }, 200);
		await vi.advanceTimersByTimeAsync(14_999);
		expect(ready).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await result;
		window.clearInterval(timer);
		clock.textContent = "After capture";
		await Promise.resolve();
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each(['<div class="_dash-loading">Loading...</div>', '<main aria-busy="true">Loading...</main>'])("reports a page that never renders instead of saving its loading shell: %s", async (html) => {
		vi.useFakeTimers();
		document.body.innerHTML = html;
		const result = waitForRenderedPage(document).then(
			() => null,
			(error: unknown) => error,
		);
		await vi.advanceTimersByTimeAsync(15_000);
		expect(await result).toMatchObject({ message: expect.stringContaining("still loading its content") });
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("capture inputs", () => {
	it("passes a native absolute Windows path to the system file manager", async () => {
		const showItemInFolder = vi.fn();
		const require = vi.fn((name: string) => {
			if (name === "electron") return { shell: { showItemInFolder } };
			if (name === "path") return win32;
			throw new Error(`Unexpected module: ${name}`);
		});
		const win = Object.assign(window, { require });
		try {
			await revealInFileManager(win, "C:/Vault/HTML++ Captures/An article.html");
			expect(showItemInFolder).toHaveBeenCalledExactlyOnceWith("C:\\Vault\\HTML++ Captures\\An article.html");
		} finally {
			Reflect.deleteProperty(window, "require");
		}
	});

	it("reveals through the main-process shell like Obsidian's own file explorer", async () => {
		const rendererReveal = vi.fn();
		const mainReveal = vi.fn();
		const win = Object.assign(window, {
			require: (name: string) => name === "path" ? win32
				: { shell: { showItemInFolder: rendererReveal }, remote: { shell: { showItemInFolder: mainReveal } } },
		});
		try {
			await revealInFileManager(win, "C:\\Vault\\HTML++ Captures\\An article.html");
			expect(mainReveal).toHaveBeenCalledExactlyOnceWith("C:\\Vault\\HTML++ Captures\\An article.html");
			expect(rendererReveal).not.toHaveBeenCalled();
		} finally {
			Reflect.deleteProperty(window, "require");
		}
	});

	it("refuses a relative file-manager path instead of silently doing nothing", async () => {
		const showItemInFolder = vi.fn();
		const win = Object.assign(window, {
			require: (name: string) => name === "path" ? win32 : { shell: { showItemInFolder } },
		});
		try {
			await expect(revealInFileManager(win, "HTML++ Captures/An article.html"))
				.rejects.toThrow("no absolute filesystem path");
			expect(showItemInFolder).not.toHaveBeenCalled();
		} finally {
			Reflect.deleteProperty(window, "require");
		}
	});

	it("accepts only whole HTTP or HTTPS URLs, not clipboard text", () => {
		expect(parseCaptureUrl(" https://example.com/page ")?.href).toBe("https://example.com/page");
		expect(parseCaptureUrl("www.nytimes.com")?.href).toBe("https://www.nytimes.com/");
		expect(parseCaptureUrl(" WWW.nytimes.com/article?q=1#section ")?.href)
			.toBe("https://www.nytimes.com/article?q=1#section");
		expect(parseCaptureUrl("community.cloud.databricks.com")?.href)
			.toBe("https://community.cloud.databricks.com/");
		expect(parseCaptureUrl("my.notes.md")).toBeNull();
		expect(parseCaptureUrl('> "several" > [[note]]')).toBeNull();
		expect(parseCaptureUrl("file:///example.html")).toBeNull();
		expect(parseCaptureUrl("https://example.com/ text")).toBeNull();
		expect(parseCaptureUrl("www.")).toBeNull();
	});

	describe("preparing a capture", () => {
		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it("captures the loaded page in memory and removes the webview", async () => {
			vi.stubGlobal("__HPP_CAPTURE_BUNDLE__", "capture bundle");
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			const executeJavaScript = vi.fn()
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce("Metadata title")
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce("<html>captured</html>");
			Object.assign(webview, { executeJavaScript });
			webview.dispatchEvent(new Event("did-finish-load"));
			const message = CAPTURE_DIAGNOSTIC_PREFIX + '{"stage":"canvas.wait","details":{"completedFrames":0}}';
			webview.dispatchEvent(Object.assign(new Event("console-message"), { message }));
			await expect(session.result).resolves.toEqual({ title: "Metadata title", content: "<html>captured</html>" });
			expect(getCaptureDiagnostics().some((record) => record.stage === "page" && record.details.message === message)).toBe(true);
			expect(executeJavaScript).toHaveBeenCalledTimes(5);
			expect(executeJavaScript.mock.calls[1]?.[0]).toContain("waitForRenderedPage");
			expect(document.querySelector("webview")).toBeNull();
		});

		it("uses the native compositor when a canvas has no exportable frame", async () => {
			vi.stubGlobal("__HPP_CAPTURE_BUNDLE__", "capture bundle");
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			const rect = { x: 20, y: 30, width: 120, height: 80 };
			const executeJavaScript = vi.fn()
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce("Dashboard")
				.mockResolvedValueOnce("Dashboard")
				.mockResolvedValueOnce([0])
				.mockResolvedValueOnce(rect)
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce("<html>captured canvas</html>");
			const capturePage = vi.fn().mockResolvedValue({
				isEmpty: () => false, toDataURL: () => "data:image/png;base64,rendered",
			});
			Object.assign(webview, { executeJavaScript, capturePage });
			webview.dispatchEvent(new Event("did-finish-load"));
			await expect(session.result).resolves.toEqual({ title: "Dashboard", content: "<html>captured canvas</html>" });
			expect(capturePage).toHaveBeenCalledWith(rect);
			expect(executeJavaScript.mock.calls[5]?.[0]).toContain("retainCanvasScreenshot");
		});

		it("rejects an HTTP error rather than saving its page", async () => {
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			webview.dispatchEvent(Object.assign(new Event("did-navigate"), { httpResponseCode: 403 }));
			webview.dispatchEvent(new Event("did-finish-load"));
			await expect(session.result).rejects.toThrow("HTTP 403");
			expect(document.querySelector("webview")).toBeNull();
		});

		it.each(["rendered content", "metadata"])("cancels while waiting for %s without running SingleFile", async (stage) => {
			vi.stubGlobal("__HPP_CAPTURE_BUNDLE__", "capture bundle");
			let resolveTitle: (value: string) => void = () => {};
			const title = new Promise<string>((resolve) => { resolveTitle = resolve; });
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			const executeJavaScript = vi.fn()
				.mockResolvedValueOnce(undefined);
			if (stage === "metadata") executeJavaScript.mockResolvedValueOnce(undefined);
			executeJavaScript.mockReturnValueOnce(title);
			Object.assign(webview, { executeJavaScript });
			webview.dispatchEvent(new Event("did-finish-load"));
			const calls = stage === "metadata" ? 3 : 2;
			await vi.waitFor(() => expect(executeJavaScript).toHaveBeenCalledTimes(calls));
			const rejected = expect(session.result).rejects.toThrow("Capture cancelled");
			await session.cancel();
			await rejected;
			resolveTitle("Late title");
			await Promise.resolve();
			expect(executeJavaScript).toHaveBeenCalledTimes(calls);
			expect(document.querySelector("webview")).toBeNull();
		});
	});

	it("turns page titles into safe editable HTML filenames", () => {
		expect(filenameFromTitle("A page: examples / images")).toBe("A page examples images.html");
		expect(filenameFromTitle("CON")).toBe("_CON.html");
		expect(filenameFromTitle("CON.html")).toBe("_CON.html");
		expect(filenameFromTitle("...")).toBe("");
	});

	it("avoids collisions in the root and selected folder", async () => {
		const app = new App();
		app.vault.adapter.exists = async (path: string) => path === "Example.html" || path === "Notes/Example.html";
		expect(await getAvailableCapturePath(app, "", "Example.html")).toBe("Example-2.html");
		expect(await getAvailableCapturePath(app, "Notes", "Example.html")).toBe("Notes/Example-2.html");
	});
});
