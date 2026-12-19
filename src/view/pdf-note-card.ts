import { Notice } from "obsidian";
import type { HighlightColorName } from "commons/color";
import { positionHighlightToolbar } from "./highlight-actions";
import { createNoteHighlightButton, noteCardCss } from "./native-notes";

export interface PdfNoteCardOptions {
	contents: string;
	color: HighlightColorName;
	anchor: () => Pick<DOMRectReadOnly, "left" | "top" | "bottom"> | undefined;
	showHighlight?: () => void;
	save?: (contents: string) => Promise<boolean>;
	close: () => void;
}

export function mountPdfNoteCard(host: HTMLElement, options: PdfNoteCardOptions): () => void {
	const doc = host.ownerDocument;
	const win = doc.defaultView;
	const css = noteCardCss(host);
	const scroller = host.querySelector<HTMLElement>(".pdf-viewer-container");
	if (!win || css === null || !scroller) throw new Error("The PDF note view is unavailable.");
	const wrapper = host.createDiv({ cls: "hpp-pdf-note-card", attr: { role: "region", "aria-label": "Attached note" } });
	const shadow = wrapper.attachShadow({ mode: "open" });
	const style = wrapper.createEl("style");
	style.textContent = css + "\n.note { max-width: 100%; } .note header { cursor: default; } .note textarea { resize: vertical; }" +
		".hpp-pdf-note-actions { display: flex; flex-wrap: wrap; gap: 4px; justify-content: flex-end; }";
	const card = wrapper.createDiv({ cls: `note note-${options.color}` });
	shadow.append(style, card);
	const header = card.createEl("header");
	if (options.showHighlight) header.append(createNoteHighlightButton(header, options.showHighlight));
	else header.createSpan({ text: "PDF note" });
	const body = card.createEl("blockquote");
	const input = body.createEl("textarea", { attr: { "aria-label": "PDF note", rows: "5" } });
	input.value = options.contents;
	input.readOnly = !options.save;
	const actions = card.createDiv({ cls: "hpp-pdf-note-actions" });
	const save = options.save && actions.createEl("button", { text: "Save note", cls: "mod-cta" });
	const cancel = actions.createEl("button", { text: options.save ? "Cancel" : "Close note" });
	let saving = false;
	let closed = false;
	const updateSave = (): void => {
		if (save) save.disabled = saving || input.value === options.contents || (!options.contents && !input.value.trim());
		cancel.disabled = saving;
	};
	const position = (): void => {
		const viewport = scroller.getBoundingClientRect();
		const target = options.anchor();
		if (target) positionHighlightToolbar(wrapper, host, viewport, target);
	};
	const close = (): void => {
		if (closed) return;
		closed = true;
		scroller.removeEventListener("scroll", position);
		win.removeEventListener("resize", position);
		observer.disconnect();
		resize.disconnect();
		wrapper.remove();
		options.close();
	};
	const commit = async (): Promise<void> => {
		if (!options.save || saving || save?.disabled) return;
		saving = true;
		input.readOnly = true;
		updateSave();
		try {
			if (await options.save(input.value)) close();
		} catch (error) {
			new Notice("HTML++ could not save the attached PDF note: " + String(error), 0);
		} finally {
			saving = false;
			input.readOnly = false;
			updateSave();
		}
	};

	const observer = new win.MutationObserver(position);
	observer.observe(scroller, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
	const resize = new win.ResizeObserver(position);
	resize.observe(scroller);
	scroller.addEventListener("scroll", position, { passive: true });
	win.addEventListener("resize", position);
	save?.addEventListener("click", () => { void commit(); });
	cancel.addEventListener("click", close);
	input.addEventListener("input", updateSave);
	shadow.addEventListener("keydown", (event) => {
		const key = event as KeyboardEvent;
		if (key.isComposing || saving) return;
		if (key.key === "Escape") {
			key.preventDefault();
			key.stopPropagation();
			if (save && !save.disabled) void commit();
			else close();
		} else if (key.key === "Enter" && (key.ctrlKey || key.metaKey)) {
			key.preventDefault();
			key.stopPropagation();
			void commit();
		}
	});
	updateSave();
	position();
	input.focus({ preventScroll: true });
	return close;
}
