import { expect, type Page } from "@playwright/test";

export async function activateAnnotationTool(page: Page, action: string, menuLabel?: string): Promise<void> {
	const toolbar = page.locator(".workspace-leaf.mod-active .hpp-top-toolbar");
	if (action === "ink-finger") {
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await page.locator(".menu:visible").getByText("Draw with finger", { exact: true }).click();
		return;
	}
	const penColor = action.startsWith("ink-pen-") ? action.slice("ink-pen-".length) : null;
	const selector = penColor
		? `[data-ink-preset-tool="pen"][data-ink-preset-color="${penColor}"]`
		: action === "ink-marker" ? '[data-ink-preset-tool="marker"]' : `[data-action="${action}"]`;
	const button = toolbar.locator(selector).first();
	await expect(button).toBeAttached();
	if ((penColor || action === "ink-marker") && await button.getAttribute("aria-pressed") === "true") return;
	if (await button.isVisible()) {
		await button.click();
	} else {
		const label = penColor || action === "ink-marker"
			? await button.getAttribute("aria-label")
			: menuLabel ?? await button.getAttribute("aria-label");
		if (!label) throw new Error(`The annotation tool ${action} has no menu label.`);
		await toolbar.locator(".hpp-toolbar-overflow").click();
		await page.locator(".menu:visible").getByText(label, { exact: true }).click();
	}
}
