import { afterEach, describe, expect, it, vi } from "vitest";
import { filenameFromTitle, getAvailableCapturePath, parseCaptureUrl, prepareCapture, type CaptureWindow } from "../src/capture";
import { App } from "obsidian";

describe("capture inputs", () => {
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
				.mockResolvedValueOnce("Metadata title")
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce("<html>captured</html>");
			Object.assign(webview, { executeJavaScript });
			webview.dispatchEvent(new Event("did-finish-load"));
			await expect(session.result).resolves.toEqual({ title: "Metadata title", content: "<html>captured</html>" });
			expect(executeJavaScript).toHaveBeenCalledTimes(3);
			expect(document.querySelector("webview")).toBeNull();
		});

		it("rejects an HTTP error rather than saving its page", async () => {
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			webview.dispatchEvent(Object.assign(new Event("did-navigate"), { httpResponseCode: 403 }));
			webview.dispatchEvent(new Event("did-finish-load"));
			await expect(session.result).rejects.toThrow("HTTP 403");
			expect(document.querySelector("webview")).toBeNull();
		});

		it("cancels while metadata is loading without running SingleFile", async () => {
			vi.stubGlobal("__HPP_CAPTURE_BUNDLE__", "capture bundle");
			let resolveTitle: (value: string) => void = () => {};
			const title = new Promise<string>((resolve) => { resolveTitle = resolve; });
			const session = prepareCapture(window as CaptureWindow, "https://example.com/");
			const webview = document.querySelector("webview")!;
			const executeJavaScript = vi.fn().mockReturnValue(title);
			Object.assign(webview, { executeJavaScript });
			webview.dispatchEvent(new Event("did-finish-load"));
			await vi.waitFor(() => expect(executeJavaScript).toHaveBeenCalledTimes(1));
			const rejected = expect(session.result).rejects.toThrow("Capture cancelled");
			await session.cancel();
			await rejected;
			resolveTitle("Late title");
			await Promise.resolve();
			expect(executeJavaScript).toHaveBeenCalledTimes(1);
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
