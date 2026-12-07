import { describe, expect, it, vi } from "vitest";
import { App, TFile, type Editor, type EditorSuggestContext } from "obsidian";
import { AnnotationSuggest } from "../../src/view/annotation-suggest";

describe("annotation link picker", () => {
	it("suggests cached active marks for a resolved HTML link and inserts the selected subpath", () => {
		const app = new App();
		const snapshot = new TFile();
		snapshot.path = "captures/page.html";
		snapshot.extension = "html";
		const note = new TFile();
		note.path = "notes/source.md";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", {
			value: (path: string, source: string) => path === "page.html" && source === note.path ? snapshot : null,
		});
		app.saveLocalStorage("html-plus-plus-annotation-selectors", {
			version: 1,
			files: { [snapshot.path]: [
				{ kind: "highlight", id: "1", status: "active", positionHint: 0, selector: { exact: "Matching phrase", prefix: "", suffix: "" } },
				{ kind: "highlight", id: "2", status: "orphan", positionHint: 0, selector: { exact: "Matching orphan", prefix: "", suffix: "" } },
			] },
		});
		const line = "See [[page.html#Match]]";
		const replaceRange = vi.fn();
		const editor = { getLine: () => line, replaceRange } as unknown as Editor;
		const suggest = new AnnotationSuggest(app);
		const trigger = suggest.onTrigger({ line: 0, ch: line.length - 2 }, editor, note)!;
		const context: EditorSuggestContext = { ...trigger, editor, file: note };

		expect(trigger.start).toEqual({ line: 0, ch: "See [[page.html".length });
		const matches = suggest.getSuggestions(context);
		expect(matches.map((item) => item.id)).toEqual(["1"]);
		suggest.context = context;
		suggest.selectSuggestion(matches[0]);
		expect(replaceRange).toHaveBeenCalledWith("#hl=1", trigger.start, trigger.end);
	});

	it("ignores non-HTML links and closes a note quote link when needed", () => {
		const app = new App();
		const snapshot = new TFile();
		snapshot.path = "page.htm";
		snapshot.extension = "htm";
		const note = new TFile();
		note.path = "note.md";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", {
			value: (path: string) => path === "page.htm" ? snapshot : null,
		});
		let line = "[[notes.md#";
		const replaceRange = vi.fn();
		const editor = { getLine: () => line, replaceRange } as unknown as Editor;
		const suggest = new AnnotationSuggest(app);
		expect(suggest.onTrigger({ line: 0, ch: line.length }, editor, note)).toBeNull();
		line = "[[page.htm#";
		const trigger = suggest.onTrigger({ line: 0, ch: line.length }, editor, note)!;
		suggest.context = { ...trigger, editor, file: note };
		suggest.selectSuggestion({
			kind: "note", id: "9", status: "active", positionHint: 0,
			selector: { exact: "quote", prefix: "", suffix: "" },
		});
		expect(replaceRange).toHaveBeenCalledWith("#q=quote&p=&s=]]", trigger.start, trigger.end);
	});

	it.each(["[[page.html#Other]]", "[[else.html#Match]]"])("does not insert into a link that changed while the picker was open: %s", (changedLine) => {
		const app = new App();
		const snapshot = new TFile();
		snapshot.path = "page.html";
		snapshot.extension = "html";
		const note = new TFile();
		note.path = "note.md";
		Object.defineProperty(app.metadataCache, "getFirstLinkpathDest", {
			value: () => snapshot,
		});
		let line = "[[page.html#Match]]";
		const replaceRange = vi.fn();
		const editor = { getLine: () => line, replaceRange } as unknown as Editor;
		const suggest = new AnnotationSuggest(app);
		const trigger = suggest.onTrigger({ line: 0, ch: line.length - 2 }, editor, note)!;
		suggest.context = { ...trigger, editor, file: note };
		line = changedLine;
		suggest.selectSuggestion({
			kind: "highlight", id: "1", status: "active", positionHint: 0,
			selector: { exact: "Matching phrase", prefix: "", suffix: "" },
		});
		expect(replaceRange).not.toHaveBeenCalled();
	});
});
