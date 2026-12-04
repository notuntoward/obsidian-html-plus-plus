import { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { createDocumentTextIndex } from "../../src/view/document-text";
import {
	dismissAnnotationOrphan,
	readAnnotationSelectorRecords,
	reconcileAnnotationSelectors,
} from "../../src/view/annotation-selector-recovery";
import { nativeNoteCite } from "../../src/view/native-notes";

function snapshot(body: string): Document {
	const doc = document.implementation.createHTMLDocument("snapshot");
	Object.defineProperty(doc, "defaultView", { value: window });
	doc.body.innerHTML = body;
	return doc;
}

function addNativeNote(doc: Document, id: string, anchorId = id): void {
	const host = doc.createElement("single-file-note");
	host.dataset.noteId = id;
	const quote = doc.createElement("blockquote");
	quote.setAttribute("cite", nativeNoteCite(id));
	host.attachShadow({ mode: "open" }).append(quote);
	doc.body.append(host);
	doc.body.querySelector(`[data-single-file-note-refs~="${anchorId}"]`)?.before(host);
}

function reconcile(app: App, path: string, doc: Document) {
	return reconcileAnnotationSelectors(app, path, doc, createDocumentTextIndex(doc.body));
}

describe("device-local annotation selector recovery", () => {
	it("captures normalized selectors for native highlight fragments and note anchors", () => {
		const app = new App();
		const doc = snapshot(
			'<p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="4">first </span>' +
			'<b><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="4">second</span></b></p>' +
			'<p data-single-file-note-refs="7">note anchor</p>',
		);
		addNativeNote(doc, "7");

		const records = reconcile(app, "articles/page.html", doc);

		expect(records).toEqual([
			expect.objectContaining({
				kind: "highlight",
				id: "4",
				selector: expect.objectContaining({ exact: "first second" }),
				status: "active",
			}),
			expect.objectContaining({
				kind: "note",
				id: "7",
				selector: expect.objectContaining({ exact: "note anchor" }),
				status: "active",
			}),
		]);
		expect(readAnnotationSelectorRecords(app, "other/page.html")).toEqual([]);
	});

	it("refreshes selectors from current native marks after a stock edit", () => {
		const app = new App();
		const original = snapshot(
			'<p><span class="single-file-highlight" data-singlefile-highlight-id="4">old highlight</span></p>',
		);
		reconcile(app, "page.html", original);
		const edited = snapshot(
			'<p><span class="single-file-highlight" data-singlefile-highlight-id="4">updated highlight</span></p>',
		);

		const records = reconcile(app, "page.html", edited);

		expect(records).toEqual([
			expect.objectContaining({
				kind: "highlight",
				id: "4",
				selector: expect.objectContaining({ exact: "updated highlight" }),
				status: "active",
			}),
		]);
	});

	it("keeps a deleted highlight orphaned even when its quote still resolves in the page", () => {
		const app = new App();
		const marked = snapshot(
			'<p><span class="single-file-highlight" data-singlefile-highlight-id="4">deleted highlight</span></p>',
		);
		reconcile(app, "page.html", marked);
		const deleted = snapshot("<p>deleted highlight</p>");

		const records = reconcile(app, "page.html", deleted);

		expect(records).toEqual([
			expect.objectContaining({
				kind: "highlight",
				id: "4",
				status: "orphan",
				lastResolvedPosition: 0,
			}),
		]);
		expect(deleted.querySelector(".single-file-highlight")).toBeNull();
		expect(reconcile(app, "page.html", deleted)).toEqual(records);
	});

	it("forgets a mark HTML++ deleted itself but keeps orphans from earlier outside edits", () => {
		const app = new App();
		reconcile(app, "page.html", snapshot(
			'<p><span class="single-file-highlight" data-singlefile-highlight-id="4">outside</span> ' +
			'<span class="single-file-highlight" data-singlefile-highlight-id="5">in app</span></p>',
		));
		reconcile(app, "page.html", snapshot(
			'<p>outside <span class="single-file-highlight" data-singlefile-highlight-id="5">in app</span></p>',
		));
		const doc = snapshot("<p>outside in app</p>");

		const records = reconcileAnnotationSelectors(app, "page.html", doc, createDocumentTextIndex(doc.body), true);

		expect(records).toEqual([expect.objectContaining({ id: "4", status: "orphan" })]);
		expect(readAnnotationSelectorRecords(app, "page.html")).toEqual(records);
	});

	it("retains unresolved selectors as orphans after a native note anchor disappears", () => {
		const app = new App();
		const marked = snapshot('<p data-single-file-note-refs="7">original anchor</p>');
		addNativeNote(marked, "7");
		reconcile(app, "page.html", marked);
		const changed = snapshot("<p>unrelated text</p>");
		addNativeNote(changed, "7");

		const records = reconcile(app, "page.html", changed);

		expect(records).toEqual([
			expect.objectContaining({
				kind: "note",
				id: "7",
				selector: expect.objectContaining({ exact: "original anchor" }),
				status: "orphan",
			}),
		]);
	});

	it("dismisses only the requested local orphan and preserves a mark restored before dismissal", () => {
		const app = new App();
		const marked = snapshot('<p data-single-file-note-refs="7"><span class="single-file-highlight" data-singlefile-highlight-id="7">text</span></p>');
		addNativeNote(marked, "7");
		const changed = snapshot('<p><span class="single-file-highlight" data-singlefile-highlight-id="7">text</span></p>');
		for (const path of ["page.html", "other.html"]) {
			reconcile(app, path, marked);
			reconcile(app, path, changed);
		}

		dismissAnnotationOrphan(app, "page.html", { kind: "note", id: "7" });
		expect(reconcile(app, "page.html", changed)).toEqual([
			expect.objectContaining({ kind: "highlight", id: "7", status: "active" }),
		]);
		expect(readAnnotationSelectorRecords(app, "other.html")).toContainEqual(
			expect.objectContaining({ kind: "note", id: "7", status: "orphan" }),
		);
		const restored = reconcile(app, "other.html", marked);
		expect(dismissAnnotationOrphan(app, "other.html", { kind: "note", id: "7" })).toEqual(restored);
	});

	it("rejects malformed local selector data rather than replacing it", () => {
		const app = new App();
		const load = vi.spyOn(app, "loadLocalStorage").mockReturnValue({
			version: 1,
			files: { "page.html": [{ kind: "highlight", id: "4" }] },
		});
		const save = vi.spyOn(app, "saveLocalStorage");

		expect(() => reconcile(app, "page.html", snapshot("<p>text</p>")))
			.toThrow("unexpected format");
		expect(save).not.toHaveBeenCalled();
		load.mockRestore();
	});
});
