const OWN_INPUTS = "input, textarea, select, [contenteditable], .hpp-ink-preset-popover, .hpp-ink-width-popover";

/**
 * The ink command a key press means for the reader showing `surface`, or null
 * when the key belongs to a text field or another pane.
 */
export function inkKeyCommand(event: KeyboardEvent, surface: Element | null): "cancel" | "delete" | null {
	if (event.isComposing) return null;
	const command = event.key === "Escape" ? "cancel"
		: (event.key === "Delete" || event.key === "Backspace") && !event.ctrlKey && !event.metaKey && !event.altKey ? "delete"
			: null;
	if (!command) return null;
	const target = event.target as Element | null;
	if (target && typeof target.closest === "function" && target.closest(OWN_INPUTS)) return null;
	if (command === "cancel" || !surface) return command;
	const leaf = surface.closest(".workspace-leaf");
	if (leaf && !leaf.classList.contains("mod-active")) return null;
	const elsewhere = target && target.ownerDocument === surface.ownerDocument &&
		target !== target.ownerDocument.body && target !== target.ownerDocument.documentElement &&
		!(leaf ?? surface).contains(target) && !target.closest?.(".hpp-ink-selection-bar");
	return elsewhere ? null : command;
}
