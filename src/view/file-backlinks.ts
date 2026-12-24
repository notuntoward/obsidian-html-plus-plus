import { TFile, type App, type LinkCache } from "obsidian";
import { collectLinkOccurrences, type CachedLinkOccurrence } from "commons/links";

export interface FileBacklink {
	sourcePath: string;
	label: string;
	reference: LinkCache;
	occurrence: number;
	matchCount: number;
}

/** Markdown notes whose resolved links point at the file. */
export function linkingMarkdownFiles(app: App, file: TFile): TFile[] {
	const resolvedLinks = app.metadataCache.resolvedLinks;
	const sources: TFile[] = [];
	for (const sourcePath of Object.keys(resolvedLinks)) {
		if (!resolvedLinks[sourcePath]?.[file.path]) continue;
		const source = app.vault.getAbstractFileByPath(sourcePath);
		if (!(source instanceof TFile) || source.extension !== "md") continue;
		sources.push(source);
	}
	return sources;
}

/** A link to the whole file has no highlight or page subpath to anchor it. */
export function isWholeFileLink(link: CachedLinkOccurrence): boolean {
	return !link.subpath || link.subpath === "#";
}

export function toFileBacklink(link: CachedLinkOccurrence): FileBacklink {
	return {
		sourcePath: link.source.path,
		label: link.reference.displayText?.trim() || link.source.basename,
		reference: link.reference,
		occurrence: link.occurrence,
		matchCount: link.matchCount,
	};
}

/** Whole-file backlinks, which anchored-highlight discovery skips. */
export function collectFileBacklinks(app: App, file: TFile): FileBacklink[] {
	return collectLinkOccurrences(app, linkingMarkdownFiles(app, file))
		.filter((link) => link.destination?.path === file.path && isWholeFileLink(link))
		.map(toFileBacklink);
}
