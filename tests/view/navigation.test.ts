import { describe, expect, it, vi } from "vitest";
import { App, TFile, type HoverParent, type HoverPopover, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { buildAnnotationSubpath } from "commons/links";
import { MockNotice } from "commons/testing/obsidian-mock";
import { createTextQuoteSelector } from "commons/text-anchor";
import * as workspace from "commons/workspace";
import { HtmlPlusPlusView } from "../../src/view/html-view";
import { createDocumentTextIndex } from "../../src/view/document-text";
import { resolveSubpathRange, targetHighlightColor } from "../../src/view/navigation";

describe("HTML++ quote navigation", () => {
	it("resolves the flash accent from the host's pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const host = popout.createElement("div");
		const getComputedStyle = vi.fn(() => ({
			getPropertyValue: () => "#c478f0",
		}));
		Object.defineProperty(popout, "defaultView", {
			value: { getComputedStyle, CSS: { supports: () => true } },
		});

		expect(targetHighlightColor(host)).toBe("#c478f0");
		expect(getComputedStyle).toHaveBeenCalledWith(host);
	});

	it("resolves and returns a DOM range for a quote link", () => {
		const root = document.createElement("div");
		root.innerHTML = "intro <b>target phrase</b> ending";
		const index = createDocumentTextIndex(root);
		const text = index.text;
		const start = text.indexOf("target");
		const selector = createTextQuoteSelector(text, start, start + "target phrase".length);
		const subpath = buildAnnotationSubpath({ type: "quote", quote: selector, color: "blue" });

		expect(resolveSubpathRange(index, subpath)?.range.toString()).toBe("target phrase");
	});

	it.each(["00abc123", "1"])("resolves every fragment for highlight id %s", (id) => {
		const root = document.createElement("div");
		root.innerHTML =
			`<p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="${id}">one</span></p>` +
			`<p><b><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="${id}">two</span></b></p>`;
		const index = createDocumentTextIndex(root);

		const resolved = resolveSubpathRange(index, `#hl=${id}`, root);

		expect(resolved?.range.toString()).toBe("onetwo");
		expect(resolved?.color).toBe("blue");
	});

	it("ignores stale highlight ids without SingleFile's native highlight class", () => {
		const root = document.createElement("div");
		root.innerHTML = '<span data-singlefile-highlight-id="1">removed</span>';
		expect(resolveSubpathRange(createDocumentTextIndex(root), "#hl=1", root)).toBeNull();
	});

	it("excludes stale fragments when resolving a surviving native highlight", () => {
		const root = document.createElement("div");
		root.innerHTML = '<span data-singlefile-highlight-id="1">removed</span><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">kept</span>';
		expect(resolveSubpathRange(createDocumentTextIndex(root), "#hl=1", root)?.range.toString()).toBe("kept");
	});

	it("keeps ordinary heading links and unresolved quotes out of annotation navigation", () => {
		const root = document.createElement("div");
		root.textContent = "ordinary text";
		const index = createDocumentTextIndex(root);

		expect(resolveSubpathRange(index, "#heading")).toBeNull();
		expect(resolveSubpathRange(index, "#q=missing&p=&s=")).toBeNull();
	});

	it.each([
		["#hl=999999", "highlight"],
		["#q=missing&p=&s=", "quote"],
	])("reports the missing %s target accurately", (subpath, kind) => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const root = document.createElement("div");
		root.textContent = "ordinary text";
		view["frameReady"] = true;
		view["textIndex"] = createDocumentTextIndex(root);
		view["pendingSubpath"] = subpath;
		MockNotice.notices.length = 0;

		view["navigateToPendingSubpath"]();

		expect(MockNotice.notices.map((notice: { message: string }) => notice.message))
			.toEqual([`HTML++ could not find the linked ${kind} in this snapshot.`]);
	});

	it("records quote subpath changes in view history and restores ephemeral state", async () => {
		const app = new App();
		const view = new HtmlPlusPlusView(
			{ app } as unknown as WorkspaceLeaf,
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const result: ViewStateResult = { history: false };
		const subpath = "#q=phrase&p=before%20&s=%20after";

		await view.setState({ file: "page.html", subpath }, result);

		expect(result.history).toBe(true);
		expect(view.getEphemeralState().subpath).toBe(subpath);
	});

	it("schedules and cancels selection updates in the containing pop-out window", () => {
		const popout = document.implementation.createHTMLDocument("pop-out");
		const setTimeout = vi.fn(() => 42);
		const clearTimeout = vi.fn();
		Object.defineProperty(popout, "defaultView", { value: { setTimeout, clearTimeout } });
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		view.contentEl = popout.createElement("div");
		const frameDoc = document.implementation.createHTMLDocument("snapshot");

		view["bindFrameEvents"](frameDoc, window);
		frameDoc.dispatchEvent(new Event("mouseup"));
		expect(setTimeout).toHaveBeenCalledOnce();
		view["clearFrameListeners"]();
		expect(clearTimeout).toHaveBeenCalledWith(42);
	});

	it("tracks the Markdown sources of resolved backlink highlights", () => {
		const view = new HtmlPlusPlusView(
			new App().workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const snapshot = new TFile();
		snapshot.path = "page.html";
		const note = new TFile();
		note.path = "notes/source.md";
		note.extension = "md";
		const frame = document.createElement("iframe");
		document.body.append(frame);
		const doc = frame.contentDocument!;
		doc.body.innerHTML = '<span class="single-file-highlight" data-singlefile-highlight-id="1">highlight</span>';
		view.file = snapshot;
		view["frame"] = frame;
		view["frameReady"] = true;
		view["textIndex"] = createDocumentTextIndex(doc.body);
		Object.defineProperty(view, "setHighlight", { value: vi.fn() });
		Object.defineProperty(view.app, "vault", {
			value: { getAbstractFileByPath: (path: string) => path === note.path ? note : null },
		});
		Object.defineProperty(view.app, "metadataCache", {
			value: {
				resolvedLinks: { [note.path]: { [snapshot.path]: 1 } },
				getFileCache: () => ({ links: [{
					link: "page.html#hl=1",
					original: "[[page.html#hl=1|Open highlight]]",
					displayText: "Open highlight",
					position: { start: { line: 4, col: 0, offset: 12 }, end: { line: 4, col: 33, offset: 45 } },
				}] }),
				getFirstLinkpathDest: () => snapshot,
			},
		});

		view["refreshBacklinks"]();

		expect(view["hoverHighlights"]).toEqual([
			expect.objectContaining({
				sourcePath: note.path,
				subpath: "#hl=1",
				reference: expect.objectContaining({ displayText: "Open highlight", position: expect.objectContaining({ start: expect.objectContaining({ line: 4 }) }) }),
			}),
		]);
		frame.remove();
	});

	it("previews the linking note when hovering a backlink highlight", () => {
		const app = new App();
		const view = new HtmlPlusPlusView(
			app.workspace.getLeaf("tab"),
			{ settings: { linkTemplate: "{{link}}", debugLogging: false } },
		);
		const frameDoc = document.implementation.createHTMLDocument("snapshot");
		Object.defineProperty(frameDoc, "defaultView", { value: window });
		const target = frameDoc.createElement("span");
		target.textContent = "highlight";
		frameDoc.body.append(target);
		const range = frameDoc.createRange();
		range.selectNodeContents(target);
		Object.defineProperty(range, "getClientRects", {
			value: () => [{ left: 0, right: 10, top: 0, bottom: 10 }],
		});
		const event = new MouseEvent("pointermove", { clientX: 5, clientY: 5 }) as PointerEvent;
		Object.defineProperty(event, "target", { value: target });
		const file = new TFile();
		file.path = "page.html";
		const source = new TFile();
		source.path = "notes/source.md";
		Object.defineProperty(view.app, "vault", {
			value: { getAbstractFileByPath: () => source },
		});
		view.file = file;
		view["hoverHighlights"] = [{
			range, color: "blue", subpath: "#hl=1", sourcePath: "notes/source.md",
			reference: {
				link: "page.html#hl=1",
				original: "[[page.html#hl=1|Open highlight]]",
				displayText: "Open highlight",
				position: { start: { line: 4, col: 0, offset: 12 }, end: { line: 4, col: 33, offset: 45 } },
			},
			occurrence: 0,
			matchCount: 1,
		}];
		const trigger = vi.spyOn(view.app.workspace, "trigger");

		view["handleHover"](event);

		expect(trigger).toHaveBeenCalledOnce();
		expect(trigger).toHaveBeenCalledWith("hover-link", expect.objectContaining({
			linktext: "notes/source.md",
			sourcePath: "page.html",
		}));
		const payload = trigger.mock.calls[0][1];
		if (!payload || typeof payload !== "object" || !("hoverParent" in payload)) {
			throw new Error("Missing hover parent");
		}
		const hoverParent = payload.hoverParent as HoverParent;
		const popout = document.createElement("iframe");
		document.body.append(popout);
		const popoutDoc = document.implementation.createHTMLDocument("pop-out");
		Object.defineProperty(popoutDoc, "defaultView", { value: popout.contentWindow });
		const hoverEl = popoutDoc.createElement("div");
		const content = popoutDoc.createElement("div");
		hoverEl.append(content);
		const title = popoutDoc.createElement("div");
		const label = popoutDoc.createElement("span");
		const button = popoutDoc.createElement("button");
		Object.defineProperty(label, "createSpan", { value: () => popoutDoc.createElement("span") });
		Object.defineProperties(title, {
			createSpan: { value: () => label },
			createEl: { value: () => button },
		});
		const createDiv = vi.fn(() => title);
		Object.defineProperties(content, {
			createDiv: { value: createDiv },
			addClass: { value: (name: string) => content.classList.add(name) },
		});
		const popover: HoverPopover = Object.assign(Object.create(null), { hoverEl });
		hoverParent.hoverPopover = popover;
		expect(createDiv).toHaveBeenCalledWith({
			cls: "hpp-preview-title",
			prepend: true,
		});
		expect(view.leaf.hoverPopover).toBe(popover);
		expect(event.doc === frameDoc).toBe(true);
		expect(target.doc === frameDoc && target.win === window).toBe(true);
		const openFile = vi.spyOn(workspace, "openFileInLeaf").mockResolvedValue(view.leaf);
		button.click();
		expect(openFile).toHaveBeenCalledWith(view.app, source, expect.objectContaining({
			preferredWindow: popout.contentWindow,
		}));
		openFile.mockRestore();
		popout.remove();
	});
});
