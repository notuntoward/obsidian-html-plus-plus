import {
	Notice,
	TFile,
	parseLinktext,
	type App,
	type Editor,
	type EditorPosition,
	type EditorSuggestContext,
	type EditorSuggestTriggerInfo,
} from "obsidian";
import { buildAnnotationSubpath } from "commons/links";
import { ItemSuggestModal } from "commons/modal";
import { readAnnotationSelectorRecords, type AnnotationSelectorRecord } from "./annotation-selector-recovery";

export class AnnotationSuggest {
	context: EditorSuggestContext | null = null;

	constructor(app: App) {
		this.app = app;
	}

	private readonly app: App;

	onTrigger(cursor: EditorPosition, editor: Editor, file: TFile | null): EditorSuggestTriggerInfo | null {
		if (!file) return null;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		const match = /!?\[\[([^|[\]#]+\.html?)#([^|[\]]*)$/i.exec(before);
		if (!match) return null;
		const target = this.app.metadataCache.getFirstLinkpathDest(match[1], file.path);
		if (!(target instanceof TFile) || !["html", "htm"].includes(target.extension.toLowerCase())) return null;
		return {
			start: { line: cursor.line, ch: cursor.ch - match[2].length - 1 },
			end: cursor,
			query: `${match[1]}#${match[2]}`,
		};
	}

	getSuggestions(context: EditorSuggestContext): AnnotationSelectorRecord[] {
		const parsed = parseLinktext(context.query);
		const target = this.app.metadataCache.getFirstLinkpathDest(parsed.path, context.file.path);
		if (!(target instanceof TFile)) return [];
		const query = parsed.subpath.slice(1).toLocaleLowerCase();
		try {
			return readAnnotationSelectorRecords(this.app, target.path).filter((record) =>
				record.status === "active" &&
				`${record.selector.exact} ${record.kind} ${record.id}`.toLocaleLowerCase().includes(query));
		} catch (error) {
			new Notice("HTML++ could not read annotation suggestions: " + String(error), 0);
			return [];
		}
	}

	open(editor: Editor, file: TFile): boolean {
		const trigger = this.onTrigger(editor.getCursor(), editor, file);
		if (!trigger) {
			new Notice("HTML++ can insert annotation links only inside a [[page.html#…]] link.");
			return false;
		}
		const context: EditorSuggestContext = { ...trigger, editor, file };
		this.context = context;
		try {
			new ItemSuggestModal(
				this.app,
				this.getSuggestions(context),
				(record) => this.selectSuggestion(record, context),
				{
					placeholder: "Search cached annotations",
					emptyStateText: "No matching active annotations.",
					searchMode: "substring",
					getTitle: (record) => record.selector.exact,
					getSubtitle: (record) => `Cached ${record.kind} ${record.id}`,
				},
			).open();
			return true;
		} catch (error) {
			new Notice("HTML++ could not open annotation suggestions: " + String(error), 0);
			return false;
		}
	}

	selectSuggestion(record: AnnotationSelectorRecord, context = this.context): void {
		if (!context) {
			new Notice("HTML++ could not insert the annotation link because the editor context closed.");
			return;
		}
		try {
			const current = this.onTrigger(context.end, context.editor, context.file);
			if (!current || current.query !== context.query ||
				current.start.line !== context.start.line || current.start.ch !== context.start.ch) {
				new Notice("HTML++ could not insert the annotation link because the editor text changed.");
				return;
			}
			const subpath = record.kind === "highlight"
				? buildAnnotationSubpath({ type: "highlight", id: record.id })
				: buildAnnotationSubpath({ type: "quote", quote: record.selector });
			const remainder = context.editor.getLine(context.end.line).slice(context.end.ch);
			const suffix = remainder.startsWith("]]") || (remainder.startsWith("|") && remainder.includes("]]"))
				? "" : "]]";
			context.editor.replaceRange(subpath + suffix, context.start, context.end);
		} catch (error) {
			new Notice("HTML++ could not insert the annotation link: " + String(error));
		}
	}
}
