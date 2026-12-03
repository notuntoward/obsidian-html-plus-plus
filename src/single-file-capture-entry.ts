import { getPageData, init } from "single-file-core/single-file.js";
import { removeObscuringImagePlaceholders } from "./capture-image-placeholders";
import { makePlotlySnapshotsResponsive } from "./plotly-snapshot";
import { captureCanvasFrames } from "./capture-canvas";
import { emitCaptureDiagnostic } from "./capture-diagnostics";

export { waitForRenderedPage } from "./capture-ready";
export { readCaptureTitle } from "./capture-title";

let preparedCanvases: Map<HTMLCanvasElement, string> | null = null;

export async function prepareCanvasCapture(doc: Document): Promise<number[]> {
	preparedCanvases = await captureCanvasFrames(doc);
	return Array.from(doc.querySelectorAll<HTMLCanvasElement>("canvas"))
		.flatMap((canvas, index) => canvas.width && canvas.height && canvas.getClientRects().length
			&& !preparedCanvases?.has(canvas) ? [index] : []);
}

export async function positionCanvasForCapture(doc: Document, index: number): Promise<{
	x: number; y: number; width: number; height: number;
}> {
	const canvas = doc.querySelectorAll<HTMLCanvasElement>("canvas").item(index);
	const win = doc.defaultView;
	if (!canvas || !win) throw new Error("The canvas capture target is no longer available.");
	canvas.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
	await new Promise<void>((resolve) => win.setTimeout(resolve, 100));
	const rect = canvas.getBoundingClientRect();
	const x = Math.max(0, Math.floor(rect.x));
	const y = Math.max(0, Math.floor(rect.y));
	const width = Math.min(win.innerWidth, Math.ceil(rect.right)) - x;
	const height = Math.min(win.innerHeight, Math.ceil(rect.bottom)) - y;
	emitCaptureDiagnostic("canvas.compositor-bounds", {
		index, rect: [rect.x, rect.y, rect.width, rect.height], viewport: [win.innerWidth, win.innerHeight],
	});
	if (width <= 0 || height <= 0) throw new Error("The canvas capture target is outside the page viewport.");
	if (rect.x < 0 || rect.y < 0 || rect.right > win.innerWidth + 1 || rect.bottom > win.innerHeight + 1) {
		throw new Error("The canvas is larger than the capture viewport; it cannot be captured completely.");
	}
	return { x, y, width, height };
}

export function retainCanvasScreenshot(doc: Document, index: number, png: string): void {
	const canvas = doc.querySelectorAll<HTMLCanvasElement>("canvas").item(index);
	if (!canvas || !preparedCanvases || !png.startsWith("data:image/png")) {
		throw new Error("The compositor returned no usable canvas image.");
	}
	preparedCanvases.set(canvas, png);
	emitCaptureDiagnostic("canvas.compositor-retained", { index, pngLength: png.length });
}

export async function capture(pageDocument: Document, options: Record<string, unknown> = {}): Promise<string> {
	const snapshots = preparedCanvases ?? await captureCanvasFrames(pageDocument);
	preparedCanvases = null;
	const restores: Array<() => void> = [];
	try {
		for (const [canvas, png] of snapshots) {
			const descriptor = Object.getOwnPropertyDescriptor(canvas, "toDataURL");
			const original = Reflect.get(canvas, "toDataURL");
			const previousMarker = canvas.getAttribute("data-hpp-canvas-snapshot");
			Object.defineProperty(canvas, "toDataURL", {
				configurable: true,
				writable: true,
				value: (type?: string, quality?: number): string => {
					if (!type || type === "image/png") return png;
					const exported: unknown = original.call(canvas, type, quality);
					if (typeof exported !== "string") throw new Error("Canvas export returned no image.");
					return exported;
				},
			});
			canvas.setAttribute("data-hpp-canvas-snapshot", "frame");
			restores.push(() => {
				if (descriptor) Object.defineProperty(canvas, "toDataURL", descriptor);
				else delete (canvas as Partial<HTMLCanvasElement>).toDataURL;
				if (previousMarker === null) canvas.removeAttribute("data-hpp-canvas-snapshot");
				else canvas.setAttribute("data-hpp-canvas-snapshot", previousMarker);
			});
		}
		return await capturePage(pageDocument, options);
	} finally {
		for (const restore of restores) restore();
	}
}

async function capturePage(pageDocument: Document, options: Record<string, unknown>): Promise<string> {
	emitCaptureDiagnostic("singlefile.begin", {
		canvases: pageDocument.querySelectorAll("canvas").length,
		retained: pageDocument.querySelectorAll("[data-hpp-canvas-snapshot]").length,
	});
	makePlotlySnapshotsResponsive(pageDocument);
	init({
		fetch: (...args: unknown[]) => {
			const [url, requestOptions] = args;
			return (window as unknown as {
				fetch: (url: string, options?: RequestInit) => Promise<Response>;
			}).fetch(String(url), requestOptions as RequestInit | undefined);
		},
	});
	const pageData = await getPageData({
		removeHiddenElements: true,
		removeUnusedStyles: true,
		removeUnusedFonts: true,
		removeImports: true,
		blockScripts: true,
		blockAudios: true,
		blockVideos: true,
		compressHTML: true,
		removeAlternativeFonts: true,
		removeAlternativeMedias: true,
		removeAlternativeImages: true,
		groupDuplicateImages: true,
		...options,
	});
	const content = removeObscuringImagePlaceholders(pageData.content);
	emitCaptureDiagnostic("singlefile.end", {
		length: content.length, retainedMarkers: (content.match(/data-hpp-canvas-snapshot/g) ?? []).length,
	});
	if (typeof options.title !== "string" || !options.title) return content;
	const Parser = pageDocument.defaultView?.DOMParser;
	if (!Parser) throw new Error("The capture page has no HTML parser.");
	const captured = new Parser().parseFromString(content, "text/html");
	if (captured.title === options.title) return content;
	captured.title = options.title;
	return `<!DOCTYPE html> ${captured.documentElement.outerHTML}`;
}
