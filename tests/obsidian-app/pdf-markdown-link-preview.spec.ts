import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { launchObsidian } from "./harness";

const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const PDF_PATH = "C:/Users/scott/repos/pdf-link-smoke/Reliability Review 2026.pdf";
const NOTE_PATH = "C:/Users/scott/repos/pdf-link-smoke/Test PDF Links.md";

test("the exact test-sheet Markdown page link opens a centered source-mode peek", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		const pdfBytes = Array.from(readFileSync(PDF_PATH));
		const noteText = readFileSync(NOTE_PATH, "utf8");
		await page.evaluate(async ({ pdfBytes, noteText }) => {
			const app = (window as any).app;
			await app.vault.createBinary("Reliability Review 2026.pdf", Uint8Array.from(pdfBytes).buffer);
			await app.vault.create("Test PDF Links.md", noteText);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("Test PDF Links.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			const editor = leaf.view.editor;
			const lines = editor.getValue().split("\n");
			const lineNo = lines.findIndex((line: string) => line.includes("[Page 4]"));
			if (lineNo < 0) throw new Error("actual test-sheet Page 4 link not found");
			const line = lines[lineNo];
			editor.setCursor({ line: lineNo, ch: line.indexOf("[Page 4]") + 3 });
			editor.focus();
		}, { pdfBytes, noteText });

		const preconditions = await page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "Test PDF Links.md");
			const editor = leaf?.view?.editor;
			const position = editor?.getCursor();
			const line = position ? editor.getLine(position.line) : "";
			const resolved = app.metadataCache.getFirstLinkpathDest("Reliability Review 2026.pdf", "Test PDF Links.md");
			const registry = Object.getOwnPropertySymbols(app).map((symbol: symbol) => app[symbol]).find((value: any) => value?.providers instanceof Map);
			const targets = registry ? [...registry.providers.values()].map((entry: any) => entry.provider.findTarget({ app, window })) : [];
			return {
				mode: leaf?.view?.getMode?.(),
				focused: leaf?.view?.containerEl?.ownerDocument?.hasFocus?.(),
				line,
				position,
				resolvedPath: resolved?.path ?? null,
				openPdfLeaves: app.workspace.getLeavesOfType("pdf").length,
				findTargetFound: targets.some((target: any) => target?.key?.startsWith("markdown:Test PDF Links.md:")),
			};
		});
		expect(preconditions).toMatchObject({ mode: "source", focused: true, resolvedPath: "Reliability Review 2026.pdf", openPdfLeaves: 0, findTargetFound: true });
		expect(preconditions.line).toContain("[Page 4](Reliability%20Review%202026.pdf#page=4)");

		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover, "holding Mod over the source-mode caret should open the real keyboard peek").toHaveCount(1, { timeout: 12_000 });
		await expect.poll(() => page.evaluate(() => !!document.querySelector(".popover.hover-popover.commons-pdf-preview-enhanced")), { timeout: 15_000 }).toBe(true);
		const state = await page.evaluate(() => {
			const pop = document.querySelector<HTMLElement>(".popover.hover-popover")!;
			const scroller = pop.querySelector<HTMLElement>(".pdf-viewer-container")!;
			const sr = scroller.getBoundingClientRect();
			const center = sr.top + sr.height / 2;
			const pages = Array.from(pop.querySelectorAll<HTMLElement>(".page[data-page-number]"));
			const centered = pages.reduce<HTMLElement | null>((best, el) => {
				const r = el.getBoundingClientRect();
				return !best || Math.abs(r.top + r.height / 2 - center) < Math.abs(best.getBoundingClientRect().top + best.getBoundingClientRect().height / 2 - center) ? el : best;
			}, null);
			return {
				header: pop.querySelector(".commons-preview-path")?.textContent ?? null,
				openButton: !!pop.querySelector("button.commons-preview-open"),
				centeredPage: centered?.dataset.pageNumber ?? null,
				viewerVisible: getComputedStyle(scroller).visibility,
			};
		});
		expect(state.header).toBe("Reliability Review 2026.pdf");
		expect(state.openButton).toBe(true);
		expect(state.centeredPage).toBe("4");
		expect(state.viewerVisible).toBe("visible");
		expect(run.errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
