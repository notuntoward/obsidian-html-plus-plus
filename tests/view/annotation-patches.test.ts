import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";
import {
	canRetryCreation,
	canRetryHighlight,
	canRetryNoteText,
	patchDeleteAnnotations,
	patchDeleteNote,
	patchHighlight,
	patchHighlightAndNoteColor,
	patchMoveNoteAnchor,
	patchNewHighlight,
	patchNewNote,
	patchNativeNoteState,
	patchNativeNoteStates,
	patchNoteColor,
	patchNoteText,
} from "../../src/view/annotation-patches";
import { applyBytePatches } from "../../src/view/byte-patches";

describe("source-positioned highlight edits", () => {
	it("deletes several annotations atomically while preserving text, other notes, and undo bytes", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8")
			.replace('data-singlefile-highlight-id="1"', 'data-singlefile-highlight-id="1" data-single-file-note-refs="2 3"')
			.replace('<p data-single-file-note-refs="2">', "<p>");
		let patches: import("../../src/view/byte-patches").BytePatch[] = [];
		const result = patchDeleteAnnotations(source, ["1", "2"], ["2", "3"], (value) => { patches = value; });
		expect(result).toContain(">Yellow</span>");
		expect(result).toContain(">Pink</span>");
		expect(result).toContain('data-singlefile-highlight-id="3"');
		expect(result).toContain('data-note-id="1"');
		expect(result).not.toContain('data-note-id="2"');
		expect(result).not.toContain('data-note-id="3"');
		expect(result).not.toContain('data-single-file-note-refs="2 3"');
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(source), patches))).toBe(result);
	});

	it("patches a snapshot with a large embedded resource within a bounded heap", () => {
		const bundle = buildSync({
			entryPoints: [resolve("src", "view", "annotation-patches.ts")],
			alias: { obsidian: resolve("tests", "__mocks__", "obsidian.ts") },
			bundle: true,
			platform: "node",
			format: "cjs",
			write: false,
		}).outputFiles[0].text;
		const script = `${bundle}
			const fs = require("node:fs");
			const source = fs.readFileSync(${JSON.stringify(resolve("tests", "fixtures", "singlefile-structure.html"))}, "utf8")
				.replace("</body>", '<img src="data:image/png;base64,' + "A".repeat(8 * 1024 * 1024) + '"></body>');
			if (module.exports.patchNoteText(source, "1", "Example note") !== source) throw new Error("No-op changed the snapshot");
			if (module.exports.patchNoteText(source, "1", "Changed note") !== source.replace("Example note", "Changed note")) {
				throw new Error("Edit changed unrelated snapshot bytes");
			}
		`;
		const result = spawnSync(process.execPath, ["--max-old-space-size=128"], {
			input: script, encoding: "utf8", timeout: 20_000,
		});
		expect(result.error).toBeUndefined();
		expect(result.stderr).toBe("");
		expect(result.status).toBe(0);
	}, 30_000);

	it("retries creation only for changes inside existing pre-document comments", () => {
		const source = '<!doctype html><!-- saved date --><html><head><title>Old</title></head><body><p>text</p></body></html><!-- tail -->';
		expect(canRetryCreation(source, source.replace("saved date", "updated date"))).toBe(true);
		expect(canRetryCreation(source, source.replace("<!doctype html>", "<!doctype other>"))).toBe(false);
		expect(canRetryCreation(source, source.replace("<title>Old", "<title>New"))).toBe(false);
		expect(canRetryCreation(source, source.replace("<p>text", "<p>changed"))).toBe(false);
		expect(canRetryCreation(source, source.replace("<!-- tail -->", "<!-- new tail -->"))).toBe(false);
		expect(canRetryCreation(source, source.replace("<!-- saved date -->", "<!-- saved date --><!-- extra -->"))).toBe(false);
		expect(canRetryCreation(source, source.replace("<!-- saved date -->", "<!-- saved date -->extra"))).toBe(false);
		expect(canRetryCreation("<p>text</p>", "<!-- changed --><p>text</p>")).toBe(false);
	});

	it("anchors a repeated selection across elements at its actual DOM position", () => {
		const source = '<!-- header --><html><head><style class="single-file-highlights-stylesheet"></style></head><body><p>same text</p><p>same <b>text</b> again</p></body></html>';
		const doc = new DOMParser().parseFromString(source, "text/html");
		const paragraph = doc.querySelectorAll("p")[1];
		const range = doc.createRange();
		range.setStart(paragraph.firstChild!, 0);
		range.setEnd(paragraph.querySelector("b")!.firstChild!, 4);
		const result = patchNewHighlight(source, range, "blue");
		expect(result).toBe(source.replace(
			"<p>same <b>text</b> again</p>",
			'<p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">same </span><b><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">text</span></b> again</p>',
		));
	});

	it("rejects a matching text node under a different source ancestor", () => {
		const source = "<html><head></head><body><p>same text</p></body></html>";
		const doc = new DOMParser().parseFromString(source.replace("<p>", "<div>").replace("</p>", "</div>"), "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector("div")!);
		expect(() => patchNewHighlight(source, range, "blue")).toThrow("selection no longer matches");
	});

	it.each([
		["raw-text element", "<xmp>example text</xmp>", "xmp"],
		["title element", "<title>example text</title>", "title"],
		["select option", "<select><option>example text</option></select>", "option"],
		["SVG element", "<svg><text>example text</text></svg>", "svg text"],
		["MathML element", "<math><mi>example text</mi></math>", "math mi"],
	])("rejects a selection inside a %s", (_description, markup, selector) => {
		const source = `<html><head></head><body>${markup}</body></html>`;
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		range.selectNodeContents(doc.querySelector(selector)!);
		expect(() => patchNewHighlight(source, range, "blue")).toThrow("cannot be highlighted safely");
	});

	it("maps an entity selection to its original source bytes", () => {
		const source = "<html><head></head><body><p>one &amp; two</p></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		const text = doc.querySelector("p")!.firstChild!;
		range.setStart(text, 4);
		range.setEnd(text, 5);
		expect(patchNewHighlight(source, range, "yellow")).toContain(
			'<p>one <span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">&amp;</span> two</p>',
		);
	});

	it("rejects a selection that splits an entity with multiple characters", () => {
		const source = "<html><head></head><body><p>&NotEqualTilde;</p></body></html>";
		const doc = new DOMParser().parseFromString(source, "text/html");
		const range = doc.createRange();
		const text = doc.querySelector("p")!.firstChild!;
		range.setStart(text, 0);
		range.setEnd(text, 1);
		expect(() => patchNewHighlight(source, range, "yellow")).toThrow("cannot be mapped safely");
	});

	it("recolors all fragments with the same id without reserializing the page", () => {
		const source = '<!-- header é --><p><span class="other single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">one</span><em class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">two</em></p>';
		expect(patchHighlight(source, "7", "pink")).toBe(
			'<!-- header é --><p><span class="other single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">one</span><em class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="7">two</em></p>',
		);
	});

	it("leaves an already-colored multi-fragment highlight byte-identical", () => {
		const source = "<p><span class='single-file-highlight-blue  extra single-file-highlight' data-singlefile-highlight-id='7'>one</span><em class='single-file-highlight single-file-highlight-blue' data-singlefile-highlight-id='7'>two</em></p>";
		expect(patchHighlight(source, "7", "blue")).toBe(source);
	});

	it("updates only differently colored fragments of a highlight", () => {
		const source = "<span class='single-file-highlight single-file-highlight-blue' data-singlefile-highlight-id='7'>one</span><span class='single-file-highlight single-file-highlight-pink' data-singlefile-highlight-id='7'>two</span>";
		expect(patchHighlight(source, "7", "blue")).toBe(source.replace(
			"class='single-file-highlight single-file-highlight-pink'",
			'class="single-file-highlight single-file-highlight-blue"',
		));
	});

	it("removes only native highlight attributes and retains unrelated markup", () => {
		const source = '<p><span class="single-file-highlight single-file-highlight-blue extra" data-singlefile-highlight-id="2" data-hpp-probe="yes">test</span></p>';
		expect(patchHighlight(source, "2", null)).toBe(
			'<p><span class="extra"  data-hpp-probe="yes">test</span></p>',
		);
	});

	it("removes a note's highlight association when that highlight is deleted", () => {
		const source = '<p><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="2">text</span></p><single-file-note data-note-id="1" data-hpp-highlight-id="2"></single-file-note><single-file-note data-note-id="2" data-hpp-highlight-id="3"></single-file-note>';
		const result = patchHighlight(source, "2", null);
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.querySelector('[data-note-id="1"]')?.hasAttribute("data-hpp-highlight-id")).toBe(false);
		expect(doc.querySelector('[data-note-id="2"]')?.getAttribute("data-hpp-highlight-id")).toBe("3");
	});

	it("refuses stale or absent marks and does not resurrect stale metadata", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		expect(() => patchHighlight(source, "999", "blue")).toThrow("not found");
		const changed = patchHighlight(source, "3", "pink");
		expect(changed).toBe(source.replace("single-file-highlight-blue", "single-file-highlight-pink"));
		expect(changed).toContain("data-hpp-probe=\"htmlpp-roundtrip\"");
	});

	it("refuses duplicate attributes that could become active after deletion", () => {
		const source = '<span class="single-file-highlight single-file-highlight-blue" class="single-file-highlight single-file-highlight-pink" data-singlefile-highlight-id="1">text</span>';
		expect(() => patchHighlight(source, "1", null)).toThrow("ambiguous source attributes");
	});

	it("retries a highlight only while all native fragments and their paths are unchanged", () => {
		const source = '<html><head><title>Old</title></head><body><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">first</span><em class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">second</em></p></body></html>';
		expect(canRetryHighlight(source, source.replace("Old", "New"), "1")).toBe(true);
		expect(canRetryHighlight(source, source.replace(">first</span>", ">changed</span>"), "1")).toBe(false);
		expect(canRetryHighlight(source, source.replace("highlight-blue", "highlight-pink"), "1")).toBe(false);
		expect(canRetryHighlight(source, source.replace("<p>", '<p class="changed">'), "1")).toBe(false);
		expect(canRetryHighlight(source, source.replace("<p>", "<p>before"), "1")).toBe(false);
		expect(canRetryHighlight(source, source.replace('data-singlefile-highlight-id="1"', 'data-singlefile-highlight-id="1" data-singlefile-highlight-id="2"'), "1")).toBe(false);
		expect(canRetryHighlight(source, source.replace('data-singlefile-highlight-id="1">second', 'data-singlefile-highlight-id="2">second'), "1")).toBe(false);
		expect(canRetryHighlight(source, source, "99")).toBe(false);
	});

	it("preserves a UTF-8 BOM and rejects unpaired surrogates", () => {
		const source = '\ufeff<span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="1">é</span>';
		expect(patchHighlight(source, "1", "green")).toBe(
			source.replace("single-file-highlight-blue", "single-file-highlight-green"),
		);
		expect(() => patchHighlight(`${source}\ud800`, "1", "green")).toThrow("unsupported text encoding");
	});

	it("recolors only a note panel's color class and data-color", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const changed = patchNoteColor(source, "1", "pink");
		expect(changed).toBe(source.replace('<div class="note note-yellow" data-color="note-yellow">',
			'<div class="note note-pink" data-color="note-pink">'));
		expect(patchNoteColor(changed, "1", "pink")).toBe(changed);
		expect(() => patchNoteColor(source, "99", "pink")).toThrow("not found uniquely");
	});

	it("records a linked highlight and note recolor as one reversible byte-patch set", () => {
		const source = '<html><body><span class="single-file-highlight single-file-highlight-green" data-singlefile-highlight-id="1">Link</span><single-file-note data-note-id="1" data-hpp-highlight-id="1"><template shadowrootmode="open"><div class="note note-green" data-color="note-green"><textarea>Note</textarea></div></template></single-file-note></body></html>';
		const patches: Array<{ start: number; expected: Uint8Array; replacement: Uint8Array }> = [];
		const updated = patchHighlightAndNoteColor(source, "1", "1", "blue", (changed) => patches.push(...changed));
		expect(updated).toContain("single-file-highlight-blue");
		expect(updated).toContain('class="note note-blue" data-color="note-blue"');
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(source), patches))).toBe(updated);
	});

	it("updates a shadow-template textarea without changing other note bytes", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const changed = patchNoteText(source, "1", '\nA & <B>');
		expect(changed).toBe(source.replace("Example note", "\n\nA &amp; &lt;B>"));
		const doc = new DOMParser().parseFromString(changed, "text/html");
		expect(doc.querySelector<HTMLTemplateElement>("single-file-note template")?.content.querySelector("textarea")?.value)
			.toBe('\nA & <B>');
	});

	it("leaves an unchanged note's original entity spelling and line endings intact", () => {
		const source = "<single-file-note data-note-id='1'><template><textarea>\r\nA &amp; B</textarea></template></single-file-note>";
		expect(patchNoteText(source, "1", "A & B")).toBe(source);
	});

	it("preserves a carriage-return entity when the textarea value is unchanged", () => {
		const source = "<single-file-note data-note-id='1'><template><textarea>A&#13;B</textarea></template></single-file-note>";
		expect(patchNoteText(source, "1", "A\nB")).toBe(source);
	});

	it.each(["\0", "\r", "\ud800", "\udc00"])("rejects note text that cannot be preserved (%j)", (text) => {
		const source = "<single-file-note data-note-id='1'><template><textarea>old</textarea></template></single-file-note>";
		expect(() => patchNoteText(source, "1", text)).toThrow("cannot be preserved");
	});

	it("preserves valid Unicode including a leading BOM character in note text", () => {
		const source = "<single-file-note data-note-id='1'><template><textarea>old</textarea></template></single-file-note>";
		const result = patchNoteText(source, "1", "\ufeff😀 & <");
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.querySelector<HTMLTemplateElement>("template")?.content.querySelector("textarea")?.value)
			.toBe("\ufeff😀 & <");
	});

	it("allows a note retry only when the note and its anchored element remain unchanged", () => {
		const source = '<html><head><title>Old</title></head><body><p data-single-file-note-refs="1">Anchor</p><single-file-note data-note-id="1"><template><blockquote cite="https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~=&quot;1&quot;])"><textarea>old</textarea></blockquote></template></single-file-note></body></html>';
		expect(canRetryNoteText(source, source.replace("Old", "New"), "1")).toBe(true);
		expect(canRetryNoteText(source, source.replace(">old</textarea>", ">external</textarea>"), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace(">Anchor</p>", ">Changed anchor</p>"), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace("<p data-single", "<p>Other</p><p data-single"), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace("<body>", '<body class="changed">'), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace("</p>", '</p><p data-single-file-note-refs="1">Other</p>'), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace('refs="1"', 'refs="1 1"'), "1")).toBe(false);
		expect(canRetryNoteText(source, source.replace('refs="1"', 'refs="2"'), "1")).toBe(false);
		expect(canRetryNoteText(source.replace('~=&quot;1&quot;', '~=&quot;2&quot;'), source.replace('~=&quot;1&quot;', '~=&quot;2&quot;').replace("Old", "New"), "1")).toBe(false);
	});

	it("does not retry a note whose reference identifies multiple anchors", () => {
		const source = '<html><head><title>Old</title></head><body><p data-single-file-note-refs="1">First</p><p data-single-file-note-refs="1">Second</p><single-file-note data-note-id="1"><template><blockquote cite="https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~=&quot;1&quot;])"><textarea>old</textarea></blockquote></template></single-file-note></body></html>';
		expect(canRetryNoteText(source, source.replace("Old", "New"), "1")).toBe(false);
	});

	it("does not treat comma-separated text as a native note anchor on retry or deletion", () => {
		const source = '<html><head><title>Old</title></head><body><p data-single-file-note-refs="1,2">Text</p><single-file-note data-note-id="1"><template><blockquote cite="https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~=&quot;1&quot;])"><textarea>old</textarea></blockquote></template></single-file-note></body></html>';
		expect(canRetryNoteText(source, source.replace("Old", "New"), "1")).toBe(false);
		expect(patchDeleteNote(source, "1")).toContain('data-single-file-note-refs="1,2"');
	});

	it("allows a root-anchored note retry without treating the whole document as its anchor", () => {
		const source = '<html data-single-file-note-refs="1"><head><title>Old</title></head><body><p>Old</p><single-file-note data-note-id="1"><template><blockquote cite="https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~=&quot;1&quot;])"><textarea>old</textarea></blockquote></template></single-file-note></body></html>';
		expect(canRetryNoteText(source, source.replace("<p>Old</p>", "<p>New</p>"), "1")).toBe(true);
		expect(canRetryNoteText(source, source.replace('refs="1"', 'refs="1 2"'), "1")).toBe(false);
	});

	it("allows a retry for an unchanged stock-shaped note in the structural fixture", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		expect(canRetryNoteText(source, `<!-- external change -->${source}`, "2")).toBe(false);
		expect(canRetryNoteText(source, source.replace("Synthetic SingleFile-style structure", "Updated title"), "2")).toBe(true);
	});

	it.each(["text edit", "deletion"])("refuses a note %s when its host has duplicate attributes", (operation) => {
		const source = "<single-file-note data-note-id='1' data-note-id='2'><template><textarea>old</textarea></template></single-file-note>";
		const patch = operation === "text edit"
			? () => patchNoteText(source, "1", "new")
			: () => patchDeleteNote(source, "1");
		expect(patch).toThrow("ambiguous source attributes");
	});

	it("refuses a note edit when its textarea has duplicate attributes", () => {
		const source = "<single-file-note data-note-id='1'><template><textarea dir='auto' dir='rtl'>old</textarea></template></single-file-note>";
		expect(() => patchNoteText(source, "1", "new")).toThrow("ambiguous source attributes");
	});

	it("deletes only the selected note and its references", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8")
			.replace('class="note note-anchored note-blue note-selected"', 'class="note note-anchored note-blue note-selected" style="left: 100px; top: 200px; position: absolute;"');
		const deleted = patchDeleteNote(source, "2");
		const doc = new DOMParser().parseFromString(deleted, "text/html");
		expect(doc.querySelector('single-file-note[data-note-id="2"]')).toBeNull();
		expect(doc.querySelector('[data-single-file-note-refs="2"]')).toBeNull();
		expect(doc.querySelectorAll("single-file-note")).toHaveLength(2);
		expect(deleted).toContain("data-hpp-probe=\"htmlpp-roundtrip\"");
	});

	it("records SingleFile note movement, anchoring, collapse and text as reversible byte patches", () => {
		const initial = "<html><head></head><body><p id='anchor'>Anchor</p><p id='target'>Target</p></body></html>";
		const source = patchNewNote(initial, document);
		const display = new DOMParser().parseFromString(source, "text/html");
		const host = display.querySelector<HTMLElement>('single-file-note[data-note-id="1"]')!;
		const template = host.querySelector("template")!;
		const shadow = host.attachShadow({ mode: "open" });
		shadow.innerHTML = template.innerHTML;
		template.remove();
		const panel = shadow.querySelector<HTMLElement>(".note")!;
		const textarea = shadow.querySelector<HTMLTextAreaElement>("textarea")!;
		display.documentElement.removeAttribute("data-single-file-note-refs");
		display.querySelector("#target")!.setAttribute("data-single-file-note-refs", "1");
		host.dataset.noteOffsetX = "13";
		host.dataset.noteOffsetY = "15";
		panel.style.left = "100px";
		panel.style.top = "200px";
		panel.classList.add("note-collapsed");
		textarea.value = "updated & note";
		const patches: Array<{ start: number; expected: Uint8Array; replacement: Uint8Array }> = [];
		const updated = patchNativeNoteState(source, "1", host, display, (changed) => patches.push(...changed));
		const updatedDoc = new DOMParser().parseFromString(updated, "text/html");
		const updatedNote = updatedDoc.querySelector<HTMLTemplateElement>("single-file-note template")!.content;
		expect(updatedDoc.documentElement.hasAttribute("data-single-file-note-refs")).toBe(false);
		expect(updatedDoc.querySelector("#target")?.getAttribute("data-single-file-note-refs")).toBe("1");
		expect(updatedDoc.querySelector("single-file-note")?.getAttribute("data-note-offset-x")).toBe("13");
		expect(updatedNote.querySelector(".note")?.classList.contains("note-collapsed")).toBe(true);
		expect(updatedNote.querySelector(".note")?.getAttribute("style")).toContain("left: 100px");
		expect(updatedNote.querySelector("textarea")?.value).toBe("updated & note");
		expect(patches.length).toBeGreaterThan(1);
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(source), patches))).toBe(updated);

		let delta = 0;
		const inverse = patches.map((patch) => {
			const result = {
				start: patch.start + delta,
				expected: patch.replacement,
				replacement: patch.expected,
			};
			delta += patch.replacement.length - patch.expected.length;
			return result;
		});
		expect(applyBytePatches(new TextEncoder().encode(updated), inverse)).toEqual(new TextEncoder().encode(source));
	});

	it("combines multiple note updates that share an anchor into reversible byte patches", () => {
		const initial = "<html><head></head><body><img id='target' src='image.png'></body></html>";
		const source = patchNewNote(patchNewNote(initial, document), document);
		const display = new DOMParser().parseFromString(source, "text/html");
		const hosts = Array.from(display.querySelectorAll<HTMLElement>("single-file-note"));
		for (const host of hosts) {
			const template = host.querySelector("template")!;
			const shadow = host.attachShadow({ mode: "open" });
			shadow.innerHTML = template.innerHTML;
			template.remove();
		}
		display.documentElement.removeAttribute("data-single-file-note-refs");
		display.querySelector("#target")!.setAttribute("data-single-file-note-refs", "1 2");
		const updates = hosts.map((displayHost, index) => {
			const x = 120 + index * 40;
			const y = 160 + index * 40;
			const panel = displayHost.shadowRoot!.querySelector<HTMLElement>(".note")!;
			panel.style.left = `${x}px`;
			panel.style.top = `${y}px`;
			displayHost.dataset.noteOffsetX = String(x);
			displayHost.dataset.noteOffsetY = String(y);
			return { id: displayHost.dataset.noteId!, displayHost, displayDocument: display };
		});
		const patches: Array<{ start: number; expected: Uint8Array; replacement: Uint8Array }> = [];
		const updated = patchNativeNoteStates(source, updates, (changed) => patches.push(...changed));
		const updatedDoc = new DOMParser().parseFromString(updated, "text/html");
		expect(updatedDoc.documentElement.hasAttribute("data-single-file-note-refs")).toBe(false);
		expect(updatedDoc.querySelector("#target")?.getAttribute("data-single-file-note-refs")).toBe("1 2");
		expect(Array.from(updatedDoc.querySelectorAll("single-file-note")).map((host) => [
			host.getAttribute("data-note-offset-x"), host.getAttribute("data-note-offset-y"),
		])).toEqual([["120", "160"], ["160", "200"]]);
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(source), patches))).toBe(updated);

		let delta = 0;
		const inverse = patches.map((patch) => {
			const result = {
				start: patch.start + delta,
				expected: patch.replacement,
				replacement: patch.expected,
			};
			delta += patch.replacement.length - patch.expected.length;
			return result;
		});
		expect(applyBytePatches(new TextEncoder().encode(updated), inverse)).toEqual(new TextEncoder().encode(source));
	});

	it("preserves the root reference when syncing a root-anchored note", () => {
		const source = patchNewNote("<html><head></head><body><p>Root anchor</p></body></html>", document);
		const display = new DOMParser().parseFromString(source, "text/html");
		const host = display.querySelector<HTMLElement>('single-file-note[data-note-id="1"]')!;
		const template = host.querySelector("template")!;
		const shadow = host.attachShadow({ mode: "open" });
		shadow.innerHTML = template.innerHTML;
		template.remove();

		const updated = patchNativeNoteState(source, "1", host, display);
		const updatedDoc = new DOMParser().parseFromString(updated, "text/html");
		expect(updatedDoc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1");
	});

	it("allows a root-anchored note retry when an existing header comment changes", () => {
		const source = `<!-- external header -->${patchNewNote(
			"<html><head></head><body><p>Root anchor</p></body></html>", document,
		)}`;
		const current = source.replace("external header", "external move header");
		expect(canRetryNoteText(source, current, "1")).toBe(true);
	});

	it("creates a root-anchored note with a matching reference and unused ID", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const result = patchNewNote(source, document);
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1 4");
		const note = doc.querySelector<HTMLTemplateElement>('single-file-note[data-note-id="4"] template');
		expect(note?.content.querySelector("textarea")).not.toBeNull();
		expect(note?.content.querySelector("blockquote")?.getAttribute("cite")).toContain('[data-single-file-note-refs~="4"]');
		expect(note?.content.querySelector("header .note-anchor")).not.toBeNull();
		expect(note?.content.querySelector("header .note-remove")).not.toBeNull();
		expect(note?.content.querySelector(".note-resize")).not.toBeNull();
		const style = note?.content.querySelector("style")?.textContent ?? "";
		expect(style).toMatch(/\.note \{ all: initial;[^}]*z-index: 2147483646;/);
		expect(style).not.toContain(":host");
		expect(patchDeleteNote(result, "4")).toBe(source);
	});

	it.each(["pink", "yellow", "blue", "green"] as const)("creates a native note in the %s slot", (color) => {
		const source = "<html><head></head><body><p>Root anchor</p></body></html>";
		const result = patchNewNote(source, document, undefined, undefined, undefined, undefined, undefined, color);
		const note = new DOMParser().parseFromString(result, "text/html")
			.querySelector<HTMLTemplateElement>("single-file-note template");
		expect(note?.content.querySelector(".note")?.classList.contains(`note-${color}`)).toBe(true);
	});

	it("creates a note at the requested document position", () => {
		const source = readFileSync(resolve("tests", "fixtures", "singlefile-structure.html"), "utf8");
		const doc = new DOMParser().parseFromString(patchNewNote(source, document, undefined, undefined, { x: 40, y: 1220 }), "text/html");
		const host = doc.querySelector<HTMLElement>('single-file-note[data-note-id="4"]');
		expect(host?.dataset.noteOffsetX).toBe("40");
		expect(host?.dataset.noteOffsetY).toBe("1220");
		const panel = host?.querySelector("template")?.content.querySelector<HTMLElement>(".note");
		expect(panel?.style.left).toBe("40px");
		expect(panel?.style.top).toBe("1220px");
	});

	it("anchors a paragraph note to the mapped source element and reports its ID", () => {
		const source = "<html><head></head><body><p>First paragraph</p><p>Second paragraph</p></body></html>";
		const display = new DOMParser().parseFromString(source, "text/html");
		Object.defineProperty(display, "defaultView", { value: window });
		const anchor = display.querySelectorAll<HTMLElement>("p")[1];
		let createdId = "";
		const result = patchNewNote(source, display, undefined, undefined, undefined, anchor, (id) => {
			createdId = id;
		});
		const saved = new DOMParser().parseFromString(result, "text/html");
		expect(createdId).toBe("1");
		expect(saved.querySelectorAll("[data-single-file-note-refs~='1']")).toHaveLength(1);
		expect(saved.querySelector("p[data-single-file-note-refs~='1']")?.textContent).toBe("Second paragraph");
		expect(saved.documentElement.hasAttribute("data-single-file-note-refs")).toBe(false);
	});

	it.each([
		{ zoom: 100, x: 116, y: 1500 },
		{ zoom: 50, x: 216, y: 3000 },
	])("saves anchor-relative note offsets at $zoom% zoom", ({ zoom, x, y }) => {
		const source = "<html><head></head><body><p>Paragraph</p></body></html>";
		const display = new DOMParser().parseFromString(source, "text/html");
		Object.defineProperty(display, "defaultView", { value: window });
		display.documentElement.dataset.hppZoom = String(zoom);
		const anchor = display.querySelector<HTMLElement>("p")!;
		anchor.getBoundingClientRect = () => DOMRect.fromRect({ x: 100, y: 1500, width: 200, height: 40 });

		const updated = patchNewNote(source, display, undefined, undefined, { x, y }, anchor);
		const saved = new DOMParser().parseFromString(updated, "text/html");
		const host = saved.querySelector<HTMLElement>("single-file-note")!;
		expect([host.dataset.noteOffsetX, host.dataset.noteOffsetY],
			"anchored notes must not save document coordinates as relative offsets").toEqual(["16", "0"]);
		const panel = host.querySelector("template")!.content.querySelector<HTMLElement>(".note")!;
		expect([panel.style.left, panel.style.top]).toEqual([`${x}px`, `${y}px`]);
	});

	it("refuses a detached paragraph note anchor", () => {
		const source = "<html><head></head><body><p>Paragraph</p></body></html>";
		const display = new DOMParser().parseFromString(source, "text/html");
		const anchor = display.querySelector<HTMLElement>("p")!;
		anchor.remove();
		expect(() => patchNewNote(source, display, undefined, undefined, undefined, anchor))
			.toThrow("selected note anchor is no longer valid");
	});

	it("moves a highlight note to a paragraph without its association and preserves its color", () => {
		const initial = '<html><head></head><body><p id="first"><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">First anchor</span></p><p id="second">Second anchor</p></body></html>';
		const display = new DOMParser().parseFromString(initial, "text/html");
		Object.defineProperty(display, "defaultView", { value: window });
		const source = patchNewNote(initial, display, "7", undefined, undefined,
			undefined, undefined, "green");
		const withText = patchNoteText(source, "1", "Keep this note");
		const reopened = new DOMParser().parseFromString(withText, "text/html");
		Object.defineProperty(reopened, "defaultView", { value: window });
		reopened.querySelector<HTMLElement>("#second")!.getBoundingClientRect =
			() => DOMRect.fromRect({ x: 120, y: 380, width: 400, height: 50 });
		let patches: Parameters<typeof applyBytePatches>[1] = [];
		const moved = patchMoveNoteAnchor(withText, reopened, "1", reopened.querySelector<HTMLElement>("#second")!,
			(recorded) => { patches = recorded; });
		const result = new DOMParser().parseFromString(moved, "text/html");
		expect(result.querySelector("#first")?.hasAttribute("data-single-file-note-refs")).toBe(false);
		expect(result.querySelector("#second")?.getAttribute("data-single-file-note-refs")).toBe("1");
		expect(result.querySelector("single-file-note")?.hasAttribute("data-hpp-highlight-id")).toBe(false);
		const template = result.querySelector<HTMLTemplateElement>("single-file-note template")!;
		expect(template.content.querySelector("textarea")?.textContent).toBe("Keep this note");
		expect(template.content.querySelector(".note-green")).not.toBeNull();
		const panel = template.content.querySelector<HTMLElement>(".note")!;
		expect(panel.classList.contains("note-anchored")).toBe(true);
		expect([panel.style.left, panel.style.top]).toEqual(["136px", "380px"]);
		expect(result.querySelector("single-file-note")?.getAttribute("data-note-offset-x")).toBe("16");
		expect(result.querySelectorAll("single-file-note")).toHaveLength(1);
		expect(new TextDecoder().decode(applyBytePatches(new TextEncoder().encode(withText), patches))).toBe(moved);
		const target = reopened.querySelector<HTMLElement>("#second")!;
		target.remove();
		expect(() => patchMoveNoteAnchor(withText, reopened, "1", target)).toThrow("selected note anchor is no longer valid");
	});

	it("anchors a new note to the first fragment of the requested highlight", () => {
		const source = '<html data-single-file-note-refs="1"><head></head><body><template><span class="single-file-highlight" data-singlefile-highlight-id="7">hidden</span></template><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7" data-single-file-note-refs="2">first</span><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id="7">second</span></body></html>';
		const result = patchNewNote(source, document, "7");
		const doc = new DOMParser().parseFromString(result, "text/html");

		expect(doc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1");
		expect(doc.querySelectorAll("[data-singlefile-highlight-id='7']")[0]
			?.getAttribute("data-single-file-note-refs")).toBe("2 3");
		expect(doc.querySelectorAll("[data-singlefile-highlight-id='7']")[1]
			?.hasAttribute("data-single-file-note-refs")).toBe(false);
		expect(doc.querySelector("single-file-note")?.getAttribute("data-note-id")).toBe("3");
		expect(doc.querySelector<HTMLTemplateElement>('single-file-note[data-note-id="3"] template')
			?.content.querySelector("blockquote")?.getAttribute("cite"))
			.toContain('[data-single-file-note-refs~="3"]');
		expect(() => patchNewNote(source, document, "8")).toThrow("selected highlight was not found");
	});

	it("preserves a comma-containing reference when creating a note", () => {
		const source = '<html data-single-file-note-refs="1,2"><head></head><body></body></html>';
		const result = patchNewNote(source, document);
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1,2 1");
	});

	it("creates a note in a stock-style document with omitted closing tags", () => {
		const source = '<!doctype html><html><head></head><body><p>Page text</p>';
		const result = patchNewNote(source, document);
		const doc = new DOMParser().parseFromString(result, "text/html");
		expect(doc.documentElement.getAttribute("data-single-file-note-refs")).toBe("1");
		expect(doc.body.lastElementChild?.tagName).toBe("SINGLE-FILE-NOTE");
		expect(result.startsWith(source)).toBe(false);
		expect(result).toContain("<p>Page text</p>");
	});

	it.each([
		'<html><head></head><body><script>unfinished',
		'<html><head></head><body><div>unfinished',
		'<html><head></head><body><p>unfinished</body></html>',
	])("rejects note creation when inserted markup would not be a body child", (source) => {
		expect(() => patchNewNote(source, document)).toThrow("cannot be inserted safely");
	});
});
