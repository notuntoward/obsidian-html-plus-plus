import { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { HtmlPlusPlusView } from "../../src/view/html-view";

describe("editor controls in a second document", () => {
	it("does not offer actions for a stale id without a native highlight", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const stale = doc.createElement("span");
		stale.dataset.singlefileHighlightId = "7";
		doc.body.append(stale);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
		const open = vi.fn();
		view["openHighlightActions"] = open;
		view["installEditorControls"](doc);

		stale.click();

		expect(open).not.toHaveBeenCalled();
	});

	it("restores note controls after the editor is closed and reopened", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		const shadow = host.attachShadow({ mode: "open" });
		const panel = doc.createElement("div");
		panel.className = "note";
		panel.append(doc.createElement("textarea"));
		shadow.append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["installEditorControls"](doc);
		shadow.querySelector("[data-hpp-note-controls]")?.remove();

		view["installEditorControls"](doc);

		expect(shadow.querySelector("[data-hpp-note-controls]")).not.toBeNull();
	});

	it("cancels a pop-out note drag without saving or leaving a moved preview", () => {
		const doc = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(doc, "defaultView", { value: window });
		const host = doc.createElement("single-file-note");
		host.dataset.noteId = "1";
		host.dataset.noteOffsetX = "5";
		host.dataset.noteOffsetY = "7";
		const panel = doc.createElement("div");
		panel.className = "note";
		panel.style.left = "20px";
		panel.style.top = "30px";
		host.attachShadow({ mode: "open" }).append(panel);
		doc.body.append(host);
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view["editorMode"] = true;
		const save = vi.fn(async () => true);
		view["moveNativeNote"] = save;
		const down = { clientX: 0, clientY: 0, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as PointerEvent;
		view["beginNoteMove"](down, host, "1");
		window.dispatchEvent(new MouseEvent("pointermove", { clientX: 10, clientY: 20 }));
		window.dispatchEvent(new Event("pointercancel"));
		expect([panel.style.left, panel.style.top, host.dataset.noteOffsetX, host.dataset.noteOffsetY])
			.toEqual(["20px", "30px", "5", "7"]);
		expect(save).not.toHaveBeenCalled();
		view["clearFrameListeners"]();
	});
});
