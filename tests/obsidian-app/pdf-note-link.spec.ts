import { expect, test, type Locator } from "@playwright/test";
import { createPdfHighlight } from "commons/pdf/direct-edit";
import { launchObsidian, PLUGIN_ID, type PinnedRelease } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};

const STEADY_LINKS_REPO = "C:\\Users\\scott\\repos\\obsidian-steady-links";
const scenarios: Array<{ name: string; options: Parameters<typeof launchObsidian>[0]; loadOrder?: "steady-links-first" | "html-plus-plus-first" }> = [
	{ name: "PDF++ disabled", options: {} },
	{ name: "PDF++ enabled", options: { pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } } },
	{ name: "updated Steady Links loaded first", options: { steadyLinksRepo: STEADY_LINKS_REPO }, loadOrder: "steady-links-first" },
	{ name: "HTML++ loaded before updated Steady Links", options: { steadyLinksRepo: STEADY_LINKS_REPO }, loadOrder: "html-plus-plus-first" },
];

for (const scenario of scenarios) {
	test(`copied PDF note links open the current note with ${scenario.name}`, async () => {
		const { id: annotationId, bytes } = await createPdfHighlight(buildSyntheticPdf([
			[{ text: "Unrelated first page", x: 72, y: 700, size: 14 }],
			[{ text: "PDF note attachment", x: 72, y: 700, size: 14 }],
		]), {
			page: 2, rect: [72, 698, 210, 716], quads: [72, 716, 210, 716, 72, 698, 210, 698],
			selectedText: "PDF note attachment", contents: "Original attached note contents", color: [1, 0.73, 0.71],
		});
		const run = await launchObsidian(scenario.options);
		const { page } = run;
		try {
			await page.evaluate(async ({ data, id, loadOrder }) => {
				const app = (window as any).app;
				if (loadOrder) {
					await app.plugins.disablePlugin("html-plus-plus");
					await app.plugins.disablePlugin("steady-links");
					const order = loadOrder === "steady-links-first" ? ["steady-links", "html-plus-plus"] : ["html-plus-plus", "steady-links"];
					for (const plugin of order) await app.plugins.enablePluginAndSave(plugin);
				}
				app.plugins.plugins[id].settings.pdfDirectEditing = true;
				// PDF++ 0.40.31's debounced View Sync page callback reads `child.file.path`
				// without a null check; any in-place reload (including Obsidian's own
				// onModify) clears `child.file` while the document loads.
				// Upstream bug; see commons docs/pdf-annotator/PLAN.md Stage 13.7.
				const pdfPlus = app.plugins.plugins["pdf-plus"];
				if (pdfPlus) pdfPlus.settings.viewSyncFollowPageNumber = false;
				const pdf = await app.vault.createBinary("note-link.pdf", Uint8Array.from(data).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(pdf, { eState: { subpath: "#page=2" } });
				app.workspace.setActiveLeaf(leaf, { focus: true });
				const owner = leaf.view.containerEl.ownerDocument.defaultView as Window;
				activeWindow = owner;
				const clipboard = owner.navigator.clipboard;
				const descriptor = Object.getOwnPropertyDescriptor(clipboard, "writeText");
				if (!descriptor?.configurable) throw new Error("Clipboard writer cannot be safely intercepted");
				Reflect.set(window, "attachedNoteClipboard", { clipboard, descriptor });
				Object.defineProperty(clipboard, "writeText", { ...descriptor,
					value: async (text: string) => { Reflect.set(window, "attachedNoteLink", text); },
				});
			}, { data: Array.from(bytes), id: PLUGIN_ID, loadOrder: scenario.loadOrder });
			const highlight = page.locator(`.workspace-leaf.mod-active section.highlightAnnotation[data-annotation-id="${annotationId}"]`);
			const selectMenu = async () => {
				await highlight.scrollIntoViewIfNeeded();
				const bounds = await highlight.boundingBox();
				if (!bounds) throw new Error("The PDF attachment is not visible");
				await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: "right" });
				return page.locator(".menu:visible");
			};
			const menu = await selectMenu();
			await expect(menu.getByText("Open attached note", { exact: true })).toBeVisible();
			await menu.getByText("Copy note link", { exact: true }).click();
			const expected = `note-link.pdf#page=2&annotation=${annotationId}&note=${annotationId}`;
			await expect.poll(() => page.evaluate(() => Reflect.get(window, "attachedNoteLink"))).toBe(`[[${expected}]]`);
			await page.evaluate(async () => {
				const app = (window as any).app;
				const copied = Reflect.get(window, "attachedNoteLink") as string;
				const ordinary = copied.replace(/&note=[^\]|]+/, "");
				const note = await app.vault.create("Attached PDF note link.md", copied + "\n\n" + ordinary);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(note, { state: { mode: "preview" } });
				Reflect.set(window, "attachedNoteSource", leaf);
			});
			const follow = async (noteLink = true) => {
				await page.evaluate(async () => {
					const app = (window as any).app;
					const leaf = Reflect.get(window, "attachedNoteSource");
					await app.workspace.revealLeaf(leaf);
					app.workspace.setActiveLeaf(leaf, { focus: true });
				});
				await page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link").nth(noteLink ? 0 : 1).click();
			};
			const card = page.locator(`.workspace-leaf.mod-active .hpp-pdf-note[data-note-id="${annotationId}"]`);
			const input = card.getByRole("textbox", { name: "PDF note" });
			const pin = page.locator(".workspace-leaf.mod-active .hpp-pdf-note-margin .hpp-note-pin");
			await follow(false);
			await expect(page.locator(".commons-pdf-link-flash")).toBeVisible();
			await expect(card, "an ordinary annotation link leaves the linked note collapsed").toBeHidden();
			await expect(pin, "a collapsed linked note is a margin pin, as in HTML").toBeVisible();
			const enableEditing = (enabled: boolean) => page.evaluate(({ enabled, id }) => {
				(window as any).app.plugins.plugins[id].settings.pdfDirectEditing = enabled;
			}, { enabled, id: PLUGIN_ID });
			await enableEditing(false);
			await follow();
			await expect(input).toHaveValue("Original attached note contents");
			await expect(input).not.toBeEditable();
			await card.getByRole("button", { name: "Collapse note to margin" }).click();
			await expect(card).toBeHidden();
			await expect(pin).toBeVisible();
			await enableEditing(true);
			await follow();
			await expect(input).toHaveValue("Original attached note contents");
			await expect(input).toBeFocused();
			await input.fill("Revised attached note contents");
			await input.press("Escape");
			await expect(card, "Escape saves and collapses the note to its pin").toBeHidden();
			await follow();
			await expect(input).toHaveValue("Revised attached note contents");
			await card.getByRole("button", { name: "Delete note" }).click();
			await expect(card).toHaveCount(0);
			await expect(pin).toHaveCount(0);
			const removedMenu = await selectMenu();
			await expect(removedMenu.getByText("Add note", { exact: true })).toBeVisible();
			await expect(removedMenu.getByText("Copy note link", { exact: true })).toHaveCount(0);
			await page.keyboard.press("Escape");
			await follow();
			await expect(page.getByText("The linked PDF note no longer exists.", { exact: false })).toBeVisible();
			await expect(card).toHaveCount(0);
			await expect(highlight).toBeAttached();
		} finally {
			await page.evaluate(() => {
				const restore = Reflect.get(window, "attachedNoteClipboard") as { clipboard: Clipboard; descriptor: PropertyDescriptor } | undefined;
				if (restore) Object.defineProperty(restore.clipboard, "writeText", restore.descriptor);
			}).finally(() => run.close());
		}
		expect(run.errors).toEqual([]);
	});
}

async function settledBox(locator: Locator): Promise<boolean> {
	const before = await locator.boundingBox();
	await locator.page().waitForTimeout(150);
	const after = await locator.boundingBox();
	return !!before && !!after && (["x", "y", "width", "height"] as const).every((key) => Math.abs(before[key] - after[key]) < 0.5);
}

async function notePaint(card: Locator) {
	const screenshot = await card.screenshot();
	return card.evaluate(async (element, png) => {
		const bitmap = await createImageBitmap(new Blob([Uint8Array.from(png)], { type: "image/png" }));
		try {
			const canvas = element.ownerDocument.createElement("canvas");
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			const ctx = canvas.getContext("2d");
			if (!ctx) throw new Error("Could not decode the painted note pixels");
			ctx.drawImage(bitmap, 0, 0);
			const css = getComputedStyle(element.querySelector("textarea")!);
			return {
				stripe: Array.from(ctx.getImageData(2, Math.floor(canvas.height / 2), 1, 1).data),
				surface: Array.from(ctx.getImageData(6, Math.floor(canvas.height / 2), 1, 1).data),
				font: css.fontSize, text: css.color,
			};
		} finally { bitmap.close(); }
	}, Array.from(screenshot));
}

test("HTML and PDF attached notes paint the same theme and category colors", async () => {
	const { id: annotationId, bytes } = await createPdfHighlight(buildSyntheticPdf([
		[{ text: "Compared highlight", x: 72, y: 700, size: 14 }],
	]), {
		page: 1, rect: [72, 698, 210, 716], quads: [72, 716, 210, 716, 72, 698, 210, 698],
		selectedText: "Compared highlight", contents: "Compared note", color: [1, 1, 124 / 255],
	});
	const run = await launchObsidian();
	const { page } = run;
	try {
		await page.evaluate(async ({ data, id }) => {
			const app = (window as any).app;
			app.plugins.plugins[id].settings.pdfDirectEditing = true;
			await app.vault.createBinary("compared.pdf", Uint8Array.from(data).buffer);
			await app.vault.create("compared.html", '<html><body><p><span class="single-file-highlight single-file-highlight-yellow" data-singlefile-highlight-id="1">Compared highlight</span></p></body></html>');
			Reflect.set(window, "comparedNoteLeaf", app.workspace.getLeaf("tab"));
		}, { data: Array.from(bytes), id: PLUGIN_ID });
		const open = (extension: "html" | "pdf") => page.evaluate(async (type) => {
			const app = (window as any).app;
			const leaf = Reflect.get(window, "comparedNoteLeaf");
			await leaf.openFile(app.vault.getFileByPath("compared." + type));
			app.workspace.setActiveLeaf(leaf, { focus: true });
		}, extension);
		for (const [theme, width] of [["light", 640], ["dark", 1024]] as const) {
			await page.setViewportSize({ width, height: 760 });
			await page.evaluate((scheme) => {
				document.body.classList.toggle("theme-light", scheme === "light");
				document.body.classList.toggle("theme-dark", scheme === "dark");
			}, theme);
			await open("html");
			const frame = page.frameLocator(".hpp-view .hpp-frame:not(.hpp-frame-pending)");
			await frame.locator(".single-file-highlight").click({ button: "right" });
			await page.locator(".menu:visible").getByText(/^(Add note|Open attached note)$/).click();
			const htmlCard = frame.locator("single-file-note .note");
			const htmlNote = htmlCard.locator("textarea");
			await expect(htmlNote).toBeFocused();
			await htmlNote.fill("Compared note");
			const html = await notePaint(htmlCard);
			expect(html.surface).not.toEqual(html.stripe);
			await htmlNote.press("Escape");
			await expect(htmlCard).toBeHidden();
			await open("pdf");
			const annotation = page.locator(`section.highlightAnnotation[data-annotation-id="${annotationId}"]`);
			await expect(annotation).toBeInViewport();
			await annotation.click({ button: "right", force: true });
			await page.locator(".menu:visible").getByText("Open attached note", { exact: true }).click();
			const pdfCard = page.locator(`.workspace-leaf.mod-active .hpp-pdf-note[data-note-id="${annotationId}"] .note`);
			const pdfNote = pdfCard.getByRole("textbox", { name: "PDF note" });
			await expect(pdfNote).toHaveValue("Compared note");
			await expect(pdfNote).toBeFocused();
			// The PDF viewer re-fits its pages for a few frames after the viewport resize.
			await expect.poll(() => settledBox(pdfCard), { timeout: 5000 }).toBe(true);
			expect(await notePaint(pdfCard), `${theme}, ${width}px`).toEqual(html);
			await expect(pdfCard).toBeInViewport({ ratio: 1 });
			for (const cardButton of ["Show linked highlight", "Collapse note to margin", "Delete note"]) {
				await expect(pdfCard.getByRole("button", { name: cardButton })).toBeInViewport({ ratio: 1 });
			}
			await pdfCard.getByRole("button", { name: "Show linked highlight" }).click();
			await expect(page.locator(".commons-pdf-link-flash")).toBeVisible();
			await pdfNote.press("Escape");
			await expect(pdfCard).toBeHidden();
		}
	} finally {
		await run.close();
	}
	expect(run.errors).toEqual([]);
});
