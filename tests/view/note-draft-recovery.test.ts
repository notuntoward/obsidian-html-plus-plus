import { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { readNoteDrafts, removeNoteDraft, storeNoteDraft } from "../../src/view/note-draft-recovery";

describe("note draft recovery", () => {
	it("keeps other drafts and does not remove a newer version", () => {
		const app = new App();
		let storage: unknown = null;
		vi.spyOn(app, "loadLocalStorage").mockImplementation(() => storage);
		vi.spyOn(app, "saveLocalStorage").mockImplementation((_key, value) => { storage = value; });
		const draft = { token: "one", path: "one.html", noteId: "1", text: "first" };
		const other = { token: "two", path: "two.html", noteId: "1", text: "other" };
		storeNoteDraft(app, draft);
		storeNoteDraft(app, other);
		storeNoteDraft(app, { ...draft, text: "newer" });
		removeNoteDraft(app, draft.token, draft.text);
		expect(readNoteDrafts(app)).toEqual([other, { ...draft, text: "newer" }]);
		removeNoteDraft(app, draft.token, "newer");
		expect(readNoteDrafts(app)).toEqual([other]);
	});

	it("refuses to overwrite malformed stored recovery data", () => {
		const app = new App();
		vi.spyOn(app, "loadLocalStorage").mockReturnValue([{ text: "unrecognized" }]);
		const save = vi.spyOn(app, "saveLocalStorage");
		expect(() => storeNoteDraft(app, { token: "one", path: "one.html", noteId: "1", text: "draft" }))
			.toThrow("unexpected format");
		expect(save).not.toHaveBeenCalled();
	});
});
