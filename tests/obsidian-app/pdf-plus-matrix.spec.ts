import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

// PDF++ is loaded from a pinned official release, copied into a temp folder, never from a mutable checkout.
const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const NOTE = "PdfMatrix.md";
const RECT = [60, 180, 540, 420];

const NOTE_TEXT = [
	"# PDF matrix",
	"",
	"[[sample.pdf#page=2]] page link",
	"",
	"[markdown page link](sample.pdf#page=2)",
	"",
].join("\n");

async function seed(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes, note }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
		await app.vault.create("PdfMatrix.md", note);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("PdfMatrix.md"), { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { bytes: Array.from(pdf), note: NOTE_TEXT });
	await expect.poll(() => page.evaluate((note) => !!((window as any).app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note)), "PdfMatrix.md")).toBe(true);
}

async function pdfPlusSetting(page: Page): Promise<{ hoverPDFLinkToOpen: boolean; version: string }> {
	return page.evaluate(() => {
		const plugin = (window as any).app.plugins.plugins["pdf-plus"];
		return { hoverPDFLinkToOpen: plugin.settings.hoverPDFLinkToOpen, version: plugin.manifest.version };
	});
}

async function placeCaret(page: Page, needle: string): Promise<void> {
	await page.evaluate(({ note, needle }) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const lines = editor.getValue().split("\n");
		const line = lines.findIndex((value: string) => value.includes(needle));
		if (line < 0) throw new Error(`missing ${needle}`);
		editor.setCursor(editor.offsetToPos(editor.posToOffset({ line, ch: 0 }) + lines[line].indexOf(needle) + 2));
		editor.focus();
	}, { note: NOTE, needle });
	await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
	await page.waitForTimeout(500);
}

async function pdfLeaves(page: Page): Promise<number> {
	return page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").length);
}

async function parkMouse(page: Page): Promise<void> {
	const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
	await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
}

/** The preview embeds the native PDF viewer: canvas, text layer, and (in clipped views) a scroller. */
async function viewerIn(popover: Locator): Promise<boolean> {
	return popover.evaluate((el) => !!el.querySelector(".pdf-viewer-container, .canvasWrapper canvas, .textLayer")).catch(() => false);
}

async function pinnedFocus(page: Page): Promise<boolean> {
	return page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover");
		if (!pop) return false;
		if (pop.contains(document.activeElement)) return true;
		const frame = pop.querySelector("iframe");
		return frame instanceof HTMLIFrameElement && !!frame.contentDocument &&
			frame.contentDocument.activeElement !== frame.contentDocument.body &&
			frame.contentDocument.activeElement !== null;
	});
}

for (const hoverPDFLinkToOpen of [false, true]) {
	test(`PDF page links, no open tab (PDF++ hoverPDFLinkToOpen=${hoverPDFLinkToOpen}): wikilink and markdown link preview, pin and dismiss`, async () => {
		const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen } });
		const page = run.page;
		try {
			expect(run.releases?.pdfPlusRelease.version, "PDF++ loaded from the pinned release").toBe(PDF_PLUS.version);
			expect(await pdfPlusSetting(page)).toEqual({ hoverPDFLinkToOpen, version: PDF_PLUS.version });
			await seed(page);
			for (const needle of ["[[sample.pdf", "[markdown page link]"]) {
				await placeCaret(page, needle);
				await parkMouse(page);
				const leavesBefore = await pdfLeaves(page);
				await page.keyboard.down("Control");
				const popover = page.locator(".popover.hover-popover");
				await expect.poll(() => viewerIn(popover), { timeout: 8000, message: `${needle}: PDF viewer in the preview` }).toBe(true);
				await page.keyboard.press("Control+Enter");
				await expect.poll(() => pinnedFocus(page), { message: `${needle}: pinned preview takes focus` }).toBe(true);
				await page.keyboard.up("Control");
				const scroller = popover.locator(".pdf-viewer-container");
				if (await scroller.count()) {
					const before = await scroller.evaluate((el) => el.scrollTop);
					await page.keyboard.press("PageDown");
					await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).not.toBe(before);
				}
				await page.keyboard.press("Control+G");
				await expect(popover).toHaveCount(0);
				await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor")), { message: `${needle}: focus back in the note` }).toBe(true);
				expect(await pdfLeaves(page), `${needle}: no PDF tab opened or left behind`).toBe(leavesBefore);
			}
			if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	});

	test(`PDF page links with the PDF open elsewhere (PDF++ hoverPDFLinkToOpen=${hoverPDFLinkToOpen})`, async () => {
		const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen } });
		const page = run.page;
		try {
			await seed(page);
			await page.evaluate(async () => {
				const app = (window as any).app;
				const leaf = app.workspace.getLeaf("split");
				await leaf.openFile(app.vault.getFileByPath("sample.pdf"), { active: false });
				// Opening the split can move active focus; the keyboard peek needs the note editor focused.
				const note = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "PdfMatrix.md");
				await app.workspace.revealLeaf(note);
				app.workspace.setActiveLeaf(note, { focus: true });
				note.view.editor.focus();
			});
			await expect.poll(() => pdfLeaves(page)).toBe(1);
			await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
			await placeCaret(page, "[[sample.pdf");
			await parkMouse(page);
			await page.keyboard.down("Control");
			const popover = page.locator(".popover.hover-popover");
			if (hoverPDFLinkToOpen) {
				// Documented unsupported mode: PDF++ turns this hover into tab activation, so the keyboard peek claims nothing.
				const state = () => page.evaluate(() => ({
					pops: document.querySelectorAll(".popover.hover-popover").length,
					active: (window as any).app.workspace.activeLeaf?.view?.file?.path ?? null,
					focusInEditor: !!document.activeElement?.closest(".cm-editor"),
				}));
				let seen = await state();
				const end = Date.now() + 3000;
				while (Date.now() < end) {
					await new Promise((resolve) => setTimeout(resolve, 250));
					seen = await state();
				}
				await page.keyboard.up("Control");
				expect(seen, "no keyboard claim while PDF++ redirects hovers to the open tab").toMatchObject({ pops: 0, active: "PdfMatrix.md", focusInEditor: true });
			} else {
				await expect.poll(() => viewerIn(popover), { timeout: 8000 }).toBe(true);
				await page.keyboard.up("Control");
				await expect(popover).toHaveCount(0);
			}
			expect(await pdfLeaves(page), "the open PDF tab count is unchanged").toBeLessThanOrEqual(1);
			if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	});
}

test("PDF rectangle link: PDF++ renders the annotated crop in reading view (native PDF++ embed; embed hovers emit no hover-link)", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	try {
		await seed(page);
		await page.evaluate(async (subpath) => {
			const app = (window as any).app;
			await app.vault.append(app.vault.getFileByPath("PdfMatrix.md"), `
![[sample.pdf${subpath}]] rect embed
`);
			const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "PdfMatrix.md");
			await leaf.setViewState({ type: "markdown", state: { file: "PdfMatrix.md", mode: "preview" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, `#page=2&rect=${RECT.join(",")}`);
		// PDF++ replaces the embed with a cropped image of the page region.
		const embed = page.locator(".markdown-reading-view .pdf-cropped-embed");
		await expect(embed, "PDF++ renders the rect embed in reading view").toHaveCount(1, { timeout: 8000 });
		const pixels = await embed.locator("img").evaluate(async (img: HTMLImageElement) => {
			const bitmap = await createImageBitmap(await (await fetch(img.src)).blob());
			const canvas = document.createElement("canvas");
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
			const data = canvas.getContext("2d")!.getImageData(0, 0, bitmap.width, bitmap.height).data;
			let tinted = 0;
			for (let i = 0; i < data.length; i += 4) {
				if (data[i] > 200 && data[i + 1] > 170 && data[i + 1] < 235 && data[i + 2] > 170 && data[i + 2] < 235) tinted++;
			}
			return { width: bitmap.width, height: bitmap.height, tinted };
		});
		expect(pixels.width, "the crop has pixels").toBeGreaterThan(20);
		expect(pixels.tinted, `${JSON.stringify(pixels)} is the synthetic page 2 crop`).toBeGreaterThan(pixels.width * pixels.height * 0.2);

		// Native baseline: stock Obsidian and PDF++ never emit hover-link for embeds, so no provider is asked to claim
		// a rect link and the embed is fully native. Record that explicitly instead of asserting a preview that cannot exist.
		const box = (await embed.boundingBox())!;
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 3, box.y + 3);
		await page.waitForTimeout(800);
		await page.keyboard.up("Control");
		await page.mouse.move(0, 0);
		expect(await page.locator(".popover.hover-popover").count(), "embeds have no native hover preview to shadow").toBe(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
