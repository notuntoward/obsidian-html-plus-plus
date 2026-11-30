export type ResourcePathResolver = (vaultPath: string) => string | null;
export type DomParserConstructor = new () => DOMParser;

const CSP =
	"default-src 'none'; img-src data: app:; media-src data: app:; " +
	"style-src 'unsafe-inline' data: app:; font-src data: app:; frame-src 'none'; " +
	"object-src 'none'; connect-src 'none'; script-src 'none'";
const PLACEHOLDER_ORIGIN = "https://htmlpp.invalid";
const RESOURCE_ATTRIBUTES = ["src", "href", "poster"] as const;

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

/** Create a display-only, scriptless document; the source HTML is never modified. */
export function createSandboxedDocumentHtml(
	source: string,
	filePath: string,
	Parser: DomParserConstructor,
	resolveResourcePath: ResourcePathResolver,
): string | null {
	const parsed = new Parser().parseFromString(source, "text/html");
	if (parsed.documentElement.hasAttribute("data-sfz")) return null;

	parsed.querySelectorAll('meta[http-equiv="refresh" i]').forEach((meta) => meta.remove());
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
