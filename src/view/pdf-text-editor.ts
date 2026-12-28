export interface PdfTextEditorOptions {
	doc: Document;
	rect: { left: number; top: number; width: number; height: number };
	fontSize: number;
	initialText: string;
}

/** Inline text box editor. Ctrl/Cmd+Enter or clicking outside saves; Esc cancels. */
export function editPdfFreeTextInline(options: PdfTextEditorOptions): Promise<string | null> {
	const { doc, rect, fontSize, initialText } = options;
	const win = doc.defaultView;
	return new Promise((resolve) => {
		const textarea = doc.createElement("textarea");
		textarea.className = "hpp-pdf-text-editor";
		textarea.dataset.hppUi = "true";
		textarea.value = initialText;
		textarea.setAttribute("aria-label", "Edit PDF text box");
		const style = textarea.style;
		style.position = "fixed";
		style.left = `${rect.left}px`;
		style.top = `${rect.top}px`;
		style.width = `${Math.max(40, rect.width)}px`;
		style.height = `${Math.max(1, rect.height)}px`;
		style.minHeight = `${Math.max(1, rect.height)}px`;
		style.boxSizing = "border-box";
		style.padding = "2px";
		style.margin = "0";
		style.border = "2px solid var(--interactive-accent, #7c5cff)";
		style.borderRadius = "3px";
		style.outline = "none";
		style.resize = "none";
		style.overflow = "hidden";
		style.zIndex = "2147483646";
		style.background = "var(--background-primary, #fff)";
		style.color = "var(--text-normal, #111)";
		style.fontFamily = "Helvetica, Arial, sans-serif";
		style.fontSize = `${Math.max(8, fontSize)}px`;
		style.lineHeight = "1.18";
		style.whiteSpace = "pre-wrap";
		style.overflowWrap = "break-word";
		let finished = false;
		const grow = (): void => {
			style.height = "auto";
			style.height = `${Math.max(rect.height, textarea.scrollHeight)}px`;
		};
		const finish = (result: string | null): void => {
			if (finished) return;
			finished = true;
			doc.removeEventListener("pointerdown", outside, true);
			textarea.removeEventListener("keydown", onKeyDown);
			textarea.removeEventListener("input", grow);
			textarea.remove();
			resolve(result);
		};
		const save = (): void => finish(textarea.value);
		const cancel = (): void => finish(null);
		const outside = (event: PointerEvent): void => {
			const path = event.composedPath();
			if (path.includes(textarea)) return;
			save();
		};
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.isComposing) return;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopImmediatePropagation();
				cancel();
				return;
			}
			if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				save();
				return;
			}
			if (event.key !== "Tab") event.stopPropagation();
		};
		doc.body.append(textarea);
		textarea.addEventListener("keydown", onKeyDown);
		textarea.addEventListener("input", grow);
		doc.addEventListener("pointerdown", outside, true);
		grow();
		textarea.focus();
		textarea.setSelectionRange(textarea.value.length, textarea.value.length);
		win?.requestAnimationFrame?.(grow);
	});
}
