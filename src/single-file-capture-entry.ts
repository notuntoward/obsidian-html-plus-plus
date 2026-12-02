import { getPageData, init } from "single-file-core/single-file.js";
import { removeObscuringImagePlaceholders } from "./capture-image-placeholders";
import { makePlotlySnapshotsResponsive } from "./plotly-snapshot";

export async function capture(pageDocument: Document, options: Record<string, unknown> = {}): Promise<string> {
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
	return removeObscuringImagePlaceholders(pageData.content);
}
