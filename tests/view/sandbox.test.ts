import { describe, expect, it } from "vitest";
import { createSandboxedDocumentHtml } from "../../src/view/sandbox";

describe("HTML++ sandbox document preparation", () => {
	it("blocks scripts and remote resources while resolving local sibling assets", () => {
		const source = '<!doctype html><html><head><title>Test</title></head><body><script>run()</script><img src="./page_files/photo.png"><a href="https://example.com">remote</a></body></html>';
		const html = createSandboxedDocumentHtml(source, "folder/page.html", window.DOMParser, (path) =>
			path === "folder/page_files/photo.png" ? "app://local/photo.png" : null,
		);
		const parsed = new DOMParser().parseFromString(html ?? "", "text/html");

		expect(parsed.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content)
			.toContain("script-src 'none'");
		expect(parsed.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content)
			.not.toContain("file:");
		expect(parsed.querySelector("script")?.textContent).toBe("run()");
		expect(parsed.querySelector("img")?.getAttribute("src")).toBe("app://local/photo.png");
		expect(parsed.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
	});

	it("does not render a self-extracting archive as an ordinary HTML page", () => {
		expect(createSandboxedDocumentHtml('<html data-sfz><body>archive</body></html>', "archive.html", window.DOMParser, () => null))
			.toBeNull();
	});

	it("removes refresh redirects from the display-only copy", () => {
		const html = createSandboxedDocumentHtml(
			'<html><head><meta http-equiv="Refresh" content="0;url=https://example.com"></head><body>page</body></html>',
			"page.html",
			window.DOMParser,
			() => null,
		);

		expect(new DOMParser().parseFromString(html ?? "", "text/html").querySelector('meta[http-equiv="refresh"]'))
			.toBeNull();
	});
});
