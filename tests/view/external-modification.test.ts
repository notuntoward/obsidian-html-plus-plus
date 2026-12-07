import { App, type TFile } from "obsidian";
import { MockNotice } from "commons/testing/obsidian-mock";
import { describe, expect, it, vi } from "vitest";
import { readAnnotationSelectorRecords } from "../../src/view/annotation-selector-recovery";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { findUnanchoredNativeNotes, nativeNoteCite } from "../../src/view/native-notes";

describe("external snapshot changes", () => {
	it("blocks editing after a snapshot fails to load instead of using the previous source", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const source = "<p>Snapshot</p>";
		const file = { path: "unreadable.html", stat: { size: source.length } } as TFile;
		view["sourceHtml"] = source;
		Object.defineProperties(view.app.vault, {
			cachedRead: { value: vi.fn().mockRejectedValue(new Error("Read failed")) },
			readBinary: { value: vi.fn(async () => new TextEncoder().encode(source).buffer) },
			process: { value: vi.fn(async (_file, callback) => callback(source)) },
		});

		await view.onLoadFile(file);
		const saved = await view["saveNativeEditor"]((current) => current.replace("Snapshot", "Changed"), undefined, false);

		expect(saved, "a failed snapshot load must disable annotation writes").toBe(false);
		expect(view.app.vault.process).not.toHaveBeenCalled();
		expect(view["sourceHtml"]).toBe("");
	});

	it("ignores another file's rename and subsequent modification", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const snapshot = { path: "snapshot.html", stat: { size: 20 } } as TFile;
		const note = { path: "lit/renamed.md", stat: { size: 20 } } as TFile;
		view.file = snapshot;
		view["sourceHtml"] = "<p>Snapshot annotations</p>";
		const read = vi.fn().mockResolvedValue("---\ncitekey: renamed\n---");
		Object.defineProperty(view.app.vault, "cachedRead", { value: read });
		const render = vi.fn();
		view["renderSource"] = render;
		const backlinks = vi.fn();
		view["refreshBacklinks"] = backlinks;

		await view.onRename(note);
		if (view.file === note) await view["refreshModifiedSnapshot"](note);
		expect(view.file, "unrelated rename must preserve the HTML tab's file").toBe(snapshot);
		expect(read).not.toHaveBeenCalled();
		expect(render).not.toHaveBeenCalled();
		expect(backlinks).not.toHaveBeenCalled();
		expect(view["sourceHtml"]).toBe("<p>Snapshot annotations</p>");
	});

	it("keeps the snapshot attached and refreshes backlinks after its own rename", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const snapshot = { path: "snapshot.html" } as TFile;
		view.file = snapshot;
		const backlinks = vi.fn();
		view["refreshBacklinks"] = backlinks;
		snapshot.path = "renamed.html";

		await view.onRename(snapshot);

		expect(view.file).toBe(snapshot);
		expect(view.getState().file).toBe("renamed.html");
		expect(backlinks).toHaveBeenCalledOnce();
	});

	it("lists stock-format notes whose anchors were removed without changing their content", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		doc.documentElement.setAttribute("data-single-file-note-refs", "1 2");
		for (const id of ["1", "2", "3"]) {
			const host = doc.createElement("single-file-note");
			host.dataset.noteId = id;
			const quote = doc.createElement("blockquote");
			quote.setAttribute("cite", nativeNoteCite(id));
			quote.textContent = `note ${id}`;
			host.attachShadow({ mode: "open" }).append(quote);
			doc.body.append(host);
		}
		const before = doc.querySelectorAll("single-file-note").length;
		expect(findUnanchoredNativeNotes(doc)).toEqual(["3"]);
		expect(doc.querySelectorAll("single-file-note")).toHaveLength(before);
		expect(doc.querySelectorAll("single-file-note")[2].shadowRoot?.textContent).toBe("note 3");
		doc.documentElement.setAttribute("data-single-file-note-refs", "1 2 3");
		expect(findUnanchoredNativeNotes(doc)).toEqual([]);
	});

	it("reports a note when a comma-containing reference does not match its native selector", () => {
		const doc = document.implementation.createHTMLDocument("snapshot");
		doc.documentElement.setAttribute("data-single-file-note-refs", "1,2");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		const quote = doc.createElement("blockquote");
		quote.setAttribute("cite", nativeNoteCite("1"));
		host.attachShadow({ mode: "open" }).append(quote);
		doc.body.append(host);
		expect(findUnanchoredNativeNotes(doc)).toEqual(["1"]);
	});

	it("does not label unrecognized selectors as unanchored native notes", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "3";
		const quote = doc.createElement("blockquote");
		quote.setAttribute("cite", "https://example.test/other-selector");
		host.attachShadow({ mode: "open" }).append(quote);
		doc.body.append(host);
		expect(findUnanchoredNativeNotes(doc)).toEqual([]);
	});

	it("warns based on snapshot byte size rather than decoded character count", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const file = { path: "snapshot.html", stat: { size: 50 * 1024 * 1024 + 1 } } as TFile;
		Object.defineProperty(view.app.vault, "cachedRead", { value: vi.fn().mockResolvedValue("é") });
		view["renderSource"] = vi.fn();
		MockNotice.notices.length = 0;

		await view.onLoadFile(file);

		expect(MockNotice.notices).toEqual([
			expect.objectContaining({ message: "This HTML snapshot is over 50 MB; opening it may take a while." }),
		]);
	});

	it("reloads a changed snapshot but not an identical own write", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const file = { path: "snapshot.html", stat: { size: 20 } } as TFile;
		view.file = file;
		view["sourceHtml"] = "original";
		const read = vi.fn().mockResolvedValueOnce("original").mockResolvedValueOnce("external");
		Object.defineProperty(view.app.vault, "cachedRead", { value: read });
		const render = vi.fn();
		view["renderSource"] = render;

		await view["refreshModifiedSnapshot"](file);
		expect(render).not.toHaveBeenCalled();
		await view["refreshModifiedSnapshot"](file);
		expect(render).toHaveBeenCalledWith("external", file);
	});

	it("reconciles device-local selectors when a snapshot frame opens", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const file = { path: "snapshot.html" } as TFile;
		const doc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(doc, "defaultView", { value: window });
		doc.body.innerHTML =
			'<span class="single-file-highlight" data-singlefile-highlight-id="1">native mark</span>';
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc, configurable: true });
		view.file = file;
		view["frame"] = frame;
		view["searchableContentRequested"] = true;
		view["installFrameStyles"] = vi.fn();
		view["bindFrameEvents"] = vi.fn();
		view["updateNoteStyles"] = vi.fn();
		view["refreshBacklinks"] = vi.fn();
		view["navigateToPendingSubpath"] = vi.fn();

		view["onFrameLoad"]();

		expect(readAnnotationSelectorRecords(view.app, file.path)).toEqual([
			expect.objectContaining({
				kind: "highlight",
				id: "1",
				status: "active",
				selector: expect.objectContaining({ exact: "native mark" }),
			}),
		]);

		const externalEdit = document.implementation.createHTMLDocument("updated snapshot");
		Object.defineProperty(externalEdit, "defaultView", { value: window });
		externalEdit.body.innerHTML =
			'<span class="single-file-highlight" data-singlefile-highlight-id="1">stock edit</span>';
		Object.defineProperty(frame, "contentDocument", { value: externalEdit, configurable: true });
		view["onFrameLoad"]();

		expect(readAnnotationSelectorRecords(view.app, file.path)).toEqual([
			expect.objectContaining({
				kind: "highlight",
				id: "1",
				status: "active",
				selector: expect.objectContaining({ exact: "stock edit" }),
			}),
		]);
	});

	it("does not discard a note drafted while an external refresh is reading", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const file = { path: "snapshot.html" } as TFile;
		view.file = file;
		view["sourceHtml"] = "original";
		let finishRead: (source: string) => void = () => {};
		const read = vi.fn(() => new Promise<string>((resolve) => { finishRead = resolve; }));
		Object.defineProperty(view.app.vault, "cachedRead", { value: read });
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		const textarea = doc.createElement("textarea");
		textarea.defaultValue = "saved";
		host.attachShadow({ mode: "open" }).append(textarea);
		doc.body.append(host);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		view["frame"] = frame;
		const render = vi.fn();
		view["renderSource"] = render;

		const refresh = view["refreshModifiedSnapshot"](file);
		await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
		textarea.value = "unsaved";
		finishRead("external");
		await refresh;
		expect(render).not.toHaveBeenCalled();
		expect(textarea.value).toBe("unsaved");
	});

	it("does not reread after checking for unsaved notes during an external refresh", async () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}" } },
		);
		const file = { path: "snapshot.html", stat: { size: 20 } } as TFile;
		view.file = file;
		view["sourceHtml"] = "original";
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		const textarea = doc.createElement("textarea");
		textarea.defaultValue = "saved";
		host.attachShadow({ mode: "open" }).append(textarea);
		doc.body.append(host);
		const frame = document.createElement("iframe");
		Object.defineProperty(frame, "contentDocument", { value: doc });
		view["frame"] = frame;
		const read = vi.fn().mockResolvedValueOnce("external").mockImplementationOnce(async () => {
			textarea.value = "unsaved";
			return "later external";
		});
		Object.defineProperty(view.app.vault, "cachedRead", { value: read });
		const render = vi.fn();
		view["renderSource"] = render;

		await view["refreshModifiedSnapshot"](file);

		expect(read).toHaveBeenCalledTimes(1);
		expect(render).toHaveBeenCalledWith("external", file);
		expect(textarea.value).toBe("saved");
	});
});
