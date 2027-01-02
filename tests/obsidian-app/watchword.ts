import type { Page } from "@playwright/test";

// Watchword offers, once per session, to repair a transcript without word
// timings. Open the note and decline, which leaves it unchanged, so the modal
// cannot take focus from a later step.
export async function declineTranscriptRepair(page: Page, note: string): Promise<void> {
	await page.evaluate(async (path) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(path), { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, note);
	await cancelTranscriptRepair(page);
	await page.evaluate(() => (window as any).app.workspace.activeLeaf.detach());
}

export async function cancelTranscriptRepair(page: Page): Promise<void> {
	const modal = page.locator(".modal-container").filter({ hasText: "Transcript timing needs repair" });
	await modal.getByRole("button", { name: "Cancel" }).click();
	await modal.waitFor({ state: "detached" });
}
