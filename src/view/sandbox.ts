import { hideObscuringImagePlaceholders } from "../capture-image-placeholders";
import { makePlotlySnapshotsResponsive } from "../plotly-snapshot";
import { insertHighlightsStylesheet } from "single-file-core/core/notes.js";

export type ResourcePathResolver = (vaultPath: string) => string | null;
export type DomParserConstructor = new () => DOMParser;

const CSP =
	"default-src 'none'; img-src data: app:; media-src data: app:; " +
	"style-src 'unsafe-inline' data: app:; font-src data: app:; frame-src 'none'; " +
	"object-src 'none'; connect-src 'none'; script-src 'none'";
const PLACEHOLDER_ORIGIN = "https://htmlpp.invalid";
const RESOURCE_ATTRIBUTES = ["src", "href", "poster"] as const;
const JAVASCRIPT_WARNING = /^(?:this (?:site|page|website) requires javascript(?: to (?:run|work)(?: correctly)?)?\.?(?: please (?:turn on|enable) javascript(?: or unblock scripts)?\.?)?|please enable javascript (?:in your browser settings|to (?:view|use) (?:this )?(?:page|site|website))\.?)$/i;

function getBaseUrl(filePath: string): URL {
	const segments = filePath.split("/");
	segments.pop();
	const encoded = segments.map((segment) => encodeURIComponent(segment)).join("/");
	return new URL(`${PLACEHOLDER_ORIGIN}/${encoded}/`);
}

function resolveRelativeUrl(
	rawUrl: string,
	baseUrl: URL,
	resolveResourcePath: ResourcePathResolver,
): string | null {
	if (!rawUrl || rawUrl.startsWith("#") || rawUrl.startsWith("//")) return null;

	let url: URL;
	try {
		url = new URL(rawUrl, baseUrl);
	} catch {
		return null;
	}
	if (url.origin !== PLACEHOLDER_ORIGIN) return null;

	let vaultPath: string;
	try {
		vaultPath = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
	} catch {
		return null;
	}
	const resourcePath = resolveResourcePath(vaultPath);
	return resourcePath ? `${resourcePath}${url.search}${url.hash}` : null;
}

export interface SandboxedDocumentOptions {
	/** Drop scripts and frame sources that the sandbox already blocks, so the preview logs no blocked-content errors. Layout is unchanged; the source HTML is never modified. */
	snapshotPreview?: boolean;
}

function detachBlockedContent(root: ParentNode): void {
	root.querySelectorAll("script").forEach((script) => script.remove());
	root.querySelectorAll("iframe").forEach((frame) => {
		frame.removeAttribute("src");
		frame.removeAttribute("srcdoc");
	});
	root.querySelectorAll<HTMLTemplateElement>("template").forEach((template) => detachBlockedContent(template.content));
}

/** Create a display-only, scriptless document; the source HTML is never modified. */
export function createSandboxedDocumentHtml(
	source: string,
	filePath: string,
	Parser: DomParserConstructor,
	resolveResourcePath: ResourcePathResolver,
	noteStyle?: string,
	options: SandboxedDocumentOptions = {},
): string | null {
	const parsed = new Parser().parseFromString(source, "text/html");
	if (parsed.documentElement.hasAttribute("data-sfz")) return null;
	hideObscuringImagePlaceholders(parsed);
	if (options.snapshotPreview) detachBlockedContent(parsed);
	if (options.snapshotPreview && parsed.querySelector(".single-file-highlight")) insertHighlightsStylesheet(parsed);

	// Some fonts paint descenders below their reported inline background box.
	const highlightGeometry = parsed.createElement("style");
	highlightGeometry.dataset.hppHighlightGeometry = "";
	highlightGeometry.textContent = "span.single-file-highlight { padding-block-end: 0.3em !important; }";
	parsed.head.append(highlightGeometry);
	if (noteStyle) {
		// Style notes inside their declarative shadow roots so the first paint never shows SingleFile's look.
		parsed.querySelectorAll<HTMLTemplateElement>("single-file-note > template[shadowrootmode]").forEach((template) => {
			const style = parsed.createElement("style");
			style.dataset.hppNoteStyle = "";
			style.textContent = noteStyle;
			template.content.append(style);
		});
	}

	parsed.querySelectorAll('meta[http-equiv="refresh" i]').forEach((meta) => meta.remove());
	makePlotlySnapshotsResponsive(parsed);
	parsed.querySelectorAll("noscript").forEach((fallback) => {
		if (fallback.querySelector("img, picture, svg, canvas, iframe, object, embed, video, audio, form, input, button, template")) return;
		const textOnly = fallback.cloneNode(true) as HTMLElement;
		textOnly.querySelectorAll("style, script").forEach((element) => element.remove());
		const text = textOnly.textContent?.replace(/\s+/g, " ").trim() ?? "";
		if (JAVASCRIPT_WARNING.test(text)) fallback.setAttribute("data-hpp-sandbox-hidden", "");
	});
	if (parsed.querySelector("[data-hpp-sandbox-hidden]")) {
		const style = parsed.createElement("style");
		style.setAttribute("data-hpp-sandbox-hidden-style", "");
		style.textContent = "[data-hpp-sandbox-hidden] { display: none !important; }";
		parsed.head.append(style);
	}
	const baseUrl = getBaseUrl(filePath);
	for (const attribute of RESOURCE_ATTRIBUTES) {
		parsed.querySelectorAll(`[${attribute}]`).forEach((element) => {
			const rawUrl = element.getAttribute(attribute);
			if (rawUrl === null) return;
			const resourcePath = resolveRelativeUrl(rawUrl, baseUrl, resolveResourcePath);
			if (resourcePath) element.setAttribute(attribute, resourcePath);
		});
	}

	const cspMeta = parsed.createElement("meta");
	cspMeta.setAttribute("http-equiv", "Content-Security-Policy");
	cspMeta.setAttribute("content", CSP);
	parsed.head.prepend(cspMeta);
	return `<!doctype html>\n${parsed.documentElement.outerHTML}`;
}
