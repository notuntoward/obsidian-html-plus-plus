import { Notice, TFile, type App, type ObsidianProtocolData } from "obsidian";
import { getExternalFilePath, parseAnnotationSubpath } from "commons/links";
import { openFileInLeaf } from "commons/workspace";

export function externalAnnotationUrl(app: App, file: TFile, subpath: string): string | null {
	if (!getExternalFilePath(file)) return null;
	const params = new URLSearchParams({ vault: app.vault.getName(), file: file.path, subpath });
	return `obsidian://html-plus-plus?${params.toString().replace(/\+/g, "%20")}`;
}

export async function openExternalAnnotation(app: App, params: ObsidianProtocolData): Promise<void> {
	if (!params.file?.startsWith("file:") || !params.subpath || !parseAnnotationSubpath(params.subpath)) {
		new Notice("HTML++ could not open an invalid external annotation link.");
		return;
	}
	const file = app.vault.getFileByPath(params.file);
	if (!(file instanceof TFile) || !getExternalFilePath(file) || !["html", "htm"].includes(file.extension.toLowerCase())) {
		new Notice("HTML++ could not find the external snapshot for this link.");
		return;
	}
	try {
		await openFileInLeaf(app, file, { eState: { subpath: params.subpath } });
	} catch (error) {
		new Notice("HTML++ could not open the external snapshot: " + String(error));
	}
}
