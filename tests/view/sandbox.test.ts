import { describe, expect, it } from "vitest";
import { createSandboxedDocumentHtml } from "../../src/view/sandbox";
import { removeObscuringImagePlaceholders } from "../../src/capture-image-placeholders";
import { patchNewHighlight } from "../../src/view/annotation-patches";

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

	it("styles SingleFile notes inside their shadow templates before first paint", () => {
		const source = '<html><body><single-file-note data-note-id="1"><template shadowrootmode="open"><style>.note{background:#ffff7c}</style><div class="note"></div></template></single-file-note></body></html>';
		const html = createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => null, ".note { color: red; }") ?? "";
		const template = new DOMParser().parseFromString(html, "text/html").querySelector("template");

		expect(template?.content.querySelector("style:last-of-type")?.textContent).toBe(".note { color: red; }");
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

	it("makes dimensioned Plotly SVGs scalable without changing existing viewBoxes", () => {
		const source = `<html><body>
			<div style="width: 800px"><div class="plotly-graph-div">
				<svg class="main-svg" width="800" height="400"></svg>
				<svg class="main-svg" width="800" height="400" viewBox="1 2 3 4"></svg>
				<svg class="main-svg" width="100%" height="400"></svg>
			</div></div>
			<svg class="main-svg" width="800" height="400"></svg>
		</body></html>`;
		const html = createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => null);
		const parsed = new DOMParser().parseFromString(html ?? "", "text/html");
		const svgs = parsed.querySelectorAll("svg");
		expect(Array.from(svgs, (svg) => svg.getAttribute("viewBox"))).toEqual([
			"0 0 800 400", "1 2 3 4", null, null,
		]);
		expect(parsed.querySelector<HTMLElement>(".plotly-graph-div")?.parentElement?.hasAttribute("data-hpp-responsive-plot"))
			.toBe(true);
		expect(parsed.querySelector("style[data-hpp-responsive-plot-style]")?.textContent)
			.toContain("max-width: 100%");
	});

	it("hides standalone JavaScript warnings without removing fallback content", () => {
		const source = `<html><body>
			<noscript><style>#nojs-banner { position: fixed }</style><div id="nojs-banner">This site requires JavaScript to run correctly. Please <a href="https://example.com">turn on JavaScript</a> or unblock scripts</div></noscript>
			<noscript><p>Please enable JavaScript to view this page.</p></noscript>
			<noscript><p>This site requires JavaScript to run correctly. Please turn on JavaScript or unblock scripts</p><p>Article fallback content.</p></noscript>
			<noscript><p>Please enable JavaScript to view this page.</p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBA=="></noscript>
			<p>Article content.</p>
		</body></html>`;
		const html = createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => null);
		const parsed = new DOMParser().parseFromString(html ?? "", "text/html");

		expect(parsed.querySelectorAll("noscript")).toHaveLength(4);
		expect(parsed.querySelector("noscript")?.hasAttribute("data-hpp-sandbox-hidden")).toBe(true);
		expect(parsed.body.textContent).toContain("Article fallback content.");
		expect(parsed.querySelector("noscript img")).not.toBeNull();
		expect(parsed.body.textContent).toContain("Article content.");
		expect(parsed.querySelector("style[data-hpp-sandbox-hidden-style]")?.textContent)
			.toContain("[data-hpp-sandbox-hidden] { display: none !important; }");
		expect(parsed.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content)
			.toContain("script-src 'none'");
	});

	it("hides an unavailable-image overlay only when an embedded sibling exists", () => {
		const html = createSandboxedDocumentHtml(`<html><body>
			<div><img id="overlay" class="hide-when-no-script" aria-label="image unavailable"><img srcset="data:image/webp;base64,AAAA 1x"></div>
			<div><img id="keep" class="hide-when-no-script" aria-label="image unavailable"><img src="https://example.com/image.jpg"></div>
			<div><img id="keep-placeholder" class="hide-when-no-script" aria-label="image unavailable" src="data:image/svg+xml,placeholder"><img class="hide-when-no-script" aria-label="image unavailable" src="data:image/svg+xml,placeholder"></div>
		</body></html>`, "page.html", window.DOMParser, () => null);
		const parsed = new DOMParser().parseFromString(html ?? "", "text/html");
		expect(parsed.querySelector("#overlay")?.hasAttribute("data-hpp-sandbox-hidden")).toBe(true);
		expect(parsed.querySelector("#keep")).not.toBeNull();
		expect(parsed.querySelector("#keep-placeholder")).not.toBeNull();
	});

	it("maps a selection after the display copy suppresses warning and image nodes", () => {
		const source = '<html><head></head><body><noscript>This site requires JavaScript to run.</noscript><div>' +
			'<img class="hide-when-no-script" aria-label="image unavailable">' +
			'<img src="data:image/png;base64,AAAA"><p>Highlight this text</p></div></body></html>';
		const html = createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => null);
		const display = new DOMParser().parseFromString(html ?? "", "text/html");
		const range = display.createRange();
		range.selectNodeContents(display.querySelector("p")!.firstChild!);

		expect(() => patchNewHighlight(source, range, "blue")).not.toThrow();
	});

	it("keeps scripts in the editable document but drops blocked content from snapshot previews", () => {
		const source = '<html><body><p>Body text</p><script>run()</script>' +
			'<iframe src="https://www.googletagmanager.com/ns.html?id=GTM" width="200" height="100"></iframe>' +
			'<iframe srcdoc="<p>inner</p>"></iframe>' +
			'<template><script>deferred()</script></template>' +
			'<img src="./page_files/photo.png"></body></html>';
		const editable = new DOMParser().parseFromString(createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => "app://local/photo.png") ?? "", "text/html");
		const preview = new DOMParser().parseFromString(createSandboxedDocumentHtml(source, "page.html", window.DOMParser, () => "app://local/photo.png", undefined, { snapshotPreview: true }) ?? "", "text/html");

		const scriptCount = (doc: Document): number =>
			doc.querySelectorAll("script").length + (doc.querySelector("template")?.content.querySelectorAll("script").length ?? 0);
		expect(scriptCount(editable)).toBe(2);
		expect(scriptCount(preview)).toBe(0);
		expect(Array.from(preview.querySelectorAll("iframe"), (frame) => frame.hasAttribute("src") || frame.hasAttribute("srcdoc"))).toEqual([false, false]);
		expect(Array.from(preview.querySelectorAll("iframe"), (frame) => `${frame.getAttribute("width")}x${frame.getAttribute("height")}`)).toEqual(["200x100", "nullxnull"]);
		expect(preview.body.textContent).toContain("Body text");
		expect(preview.querySelector("img")?.getAttribute("src")).toBe("app://local/photo.png");
		expect(editable.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content)
			.toBe(preview.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')?.content);
	});

	it("removes only the overlay bytes from captured HTML", () => {
		const overlay = '<img class="hide-when-no-script" aria-label="image unavailable">';
		const source = `<!-- Saved header -->\n<html><body>🎨<div>${overlay}<img src="data:image/webp;base64,AAAA"></div><p>unchanged</p></body></html>`;
		expect(removeObscuringImagePlaceholders(source)).toBe(source.replace(overlay, ""));
		expect(removeObscuringImagePlaceholders("<html><body>unchanged</body></html>"))
			.toBe("<html><body>unchanged</body></html>");
	});
});
