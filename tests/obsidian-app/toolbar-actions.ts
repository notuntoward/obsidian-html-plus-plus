import { expect, type Page } from "@playwright/test";

export async function openLinkFormatMenu(page: Page): Promise<void> {
	const button = page.locator('.hpp-pdf-toolbar [data-action="pdf-format"]');
	if (await button.isVisible()) await button.click();
	else {
		// Narrow toolbars move Link format into More; its menu must open beside More, not at a hidden button.
		const more = page.locator(".hpp-pdf-toolbar .hpp-toolbar-overflow");
		await more.click();
		const anchor = (await more.boundingBox())!;
		await page.locator(".menu-item").filter({ hasText: /^Link format$/ }).click();
		const menu = (await page.locator(".menu").filter({ hasText: "Page link" }).boundingBox())!;
		expect(menu.y).toBeGreaterThanOrEqual(anchor.y);
		expect(menu.x + menu.width).toBeGreaterThan(anchor.x - 40);
	}
}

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
		: action === "ink-marker" ? '[data-ink-preset-tool="marker"]'
			: action.startsWith("[") ? action : `[data-action="${action}"]`;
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
