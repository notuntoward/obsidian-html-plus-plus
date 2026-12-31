import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { launchObsidian, type PinnedRelease } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

// PDF++ is loaded from a pinned official release, copied into a temp folder, never from a mutable checkout.
const PDF_PLUS: PinnedRelease = {
	repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json",
	version: "0.40.31",
};
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
// The fixture's broad yellow Square annotation on page 2, in PDF user space.
const RECT = [60, 180, 540, 420];

interface HoverTraceEntry {
	source: string;
	linktext: string;
	targetTag: string;
	inEditor: boolean;
	parentType: string;
	sameWindow: boolean;
	trusted: boolean;
}

/** Records every `hover-link` event so each test can state which producer opened the preview. */
async function recordHoverLinks(page: Page): Promise<void> {
	await page.evaluate(() => {
		const trace: HoverTraceEntry[] = [];
		Object.assign(window, { hoverTrace: trace });
		(window as any).app.workspace.on("hover-link", (data: any) => {
			const target = data?.targetEl as HTMLElement | undefined;
			trace.push({
				source: String(data?.source ?? ""),
				linktext: String(data?.linktext ?? ""),
				targetTag: target ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(" ")[0]}` : ""}` : "",
				inEditor: !!target?.closest?.(".cm-editor"),
				parentType: typeof data?.hoverParent?.getViewType === "function" ? data.hoverParent.getViewType() : typeof data?.hoverParent,
				sameWindow: target?.ownerDocument?.defaultView === window,
				trusted: data?.event?.isTrusted === true,
			});
		});
	});
}

function hoverTrace(page: Page): Promise<HoverTraceEntry[]> {
	return page.evaluate(() => (window as any).hoverTrace as HoverTraceEntry[]);
}

/**
 * Page errors that belong to this preview work. PDF++'s background update
 * check can fail with a network 403; it is unrelated to the preview and the
 * harness cannot disable it.
 */
function previewErrors(errors: string[]): string[] {
	return errors.filter((error) => !(/Request failed, status 403/.test(error) && /checkForUpdates/.test(error)));
}

/** Opens the fixture PDF in a tab, reads the page 2 text-highlight annotation id, then closes the tab. */
async function discoverAnnotationId(page: Page): Promise<string> {
	await page.evaluate(async () => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath("sample.pdf"));
	});
	await page.evaluate(() => {
		const scroller = document.querySelector<HTMLElement>(".pdf-viewer-container");
		if (scroller) scroller.scrollTop = scroller.scrollHeight;
	});
	const id = await page.waitForFunction(() => {
		const sections = Array.from(document.querySelectorAll<HTMLElement>("section[data-annotation-id]"));
		let best: HTMLElement | null = null;
		for (const section of sections) {
			const parent = section.closest(".page");
			if (parent?.getAttribute("data-page-number") !== "2") continue;
			if (!best || section.getBoundingClientRect().height < best.getBoundingClientRect().height) best = section;
		}
		return best?.getAttribute("data-annotation-id") ?? null;
	}, undefined, { timeout: 15000 }).then((handle) => handle.jsonValue() as Promise<string>);
	await page.evaluate(() => {
		for (const leaf of (window as any).app.workspace.getLeavesOfType("pdf")) leaf.detach();
	});
	return id;
}

async function seedPdf(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes }) => {
		const app = (window as any).app;
		await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
	}, { bytes: Array.from(pdf) });
}

async function seedNote(page: Page, name: string, text: string, mode: "source" | "preview"): Promise<void> {
	await page.evaluate(async ({ name, text, mode }) => {
		const app = (window as any).app;
		await app.vault.create(name, text);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(app.vault.getFileByPath(name), { state: { mode } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, { name, text, mode });
	await expect.poll(() => page.evaluate((name) => !!((window as any).app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === name)), name)).toBe(true);
}

async function placeCaret(page: Page, note: string, needle: string): Promise<void> {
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
	}, { note, needle });
	await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
	await page.waitForTimeout(400);
}

async function parkMouse(page: Page): Promise<void> {
	const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
	await page.mouse.move(box!.x + 8, box!.y + box!.height - 8);
}

function measure(page: Page) {
	return page.evaluate(() => {
		const pop = document.querySelector(".popover.hover-popover") as HTMLElement | null;
		const container = pop?.querySelector<HTMLElement>(".pdf-viewer-container") ?? null;
		const viewer = container
			? (window as any).pdfPlus?.lib?.getPDFViewerChildAssociatedWithNode?.(container)?.pdfViewer?.pdfViewer
			: undefined;
		const outline = pop?.querySelector<SVGPathElement>("path.commons-target-outline");
		const outlineRect = outline?.getBoundingClientRect();
		const containerRect = container?.getBoundingClientRect();
		const square = pop?.querySelector<HTMLElement>('.page[data-page-number="2"] section.squareAnnotation');
		const squareRect = square?.getBoundingClientRect();
		const pageEl = pop?.querySelector<HTMLElement>('.page[data-page-number="2"]');
		return {
			popovers: document.querySelectorAll(".popover.hover-popover").length,
			scale: viewer?.currentScale as number | undefined,
			pageNumber: pageEl?.getAttribute("data-page-number") ?? null,
			header: pop?.querySelector(".commons-preview-path")?.textContent ?? null,
			openButton: !!pop?.querySelector("button.commons-preview-open"),
			openLabel: pop?.querySelector("button.commons-preview-open")?.getAttribute("aria-label") ?? null,
			outline: outlineRect ? { left: outlineRect.left, top: outlineRect.top, right: outlineRect.right, bottom: outlineRect.bottom } : null,
			container: containerRect ? { left: containerRect.left, top: containerRect.top, right: containerRect.right, bottom: containerRect.bottom } : null,
			square: squareRect ? { left: squareRect.left, top: squareRect.top, right: squareRect.right, bottom: squareRect.bottom } : null,
			scrollTop: container?.scrollTop ?? null,
			pinned: !!pop?.classList.contains("commons-peek-pinned"),
			hint: !!pop?.querySelector(".commons-peek-hint"),
			pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
		};
	});
}

async function pdfLeaves(page: Page): Promise<number> {
	return page.evaluate(() => (window as any).app.workspace.getLeavesOfType("pdf").length);
}

/**
 * Emulates Obsidian's window-capture Mod+Enter hotkey handler using the
 * manager's current baked bindings. The disposable harness runs on a hidden
 * desktop where Obsidian's own hotkey handler does not fire, so a stale
 * preview that leaves editor:open-link-in-new-leaf baked would silently pass.
 */
async function installModEnterHotkeyGate(page: Page): Promise<void> {
	await page.evaluate(() => {
		const app = (window as any).app;
		const state = ((window as any).__modEnterGate = { hits: [] as string[] });
		const gate = (event: KeyboardEvent) => {
			if (event.key !== "Enter" || !event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.repeat) return;
			const manager = app.hotkeyManager;
			for (let i = 0; i < manager.bakedHotkeys.length; i++) {
				const hotkey = manager.bakedHotkeys[i];
				if (hotkey?.key !== "Enter") continue;
				const modifiers = String(hotkey.modifiers ?? "").split(",").map((value: string) => value.trim().toLowerCase());
				if (modifiers.length !== 1 || !["ctrl", "control", "mod"].includes(modifiers[0])) continue;
				if (manager.bakedIds[i] !== "editor:open-link-in-new-leaf") continue;
				state.hits.push("editor:open-link-in-new-leaf");
				event.preventDefault();
				event.stopPropagation();
				return;
			}
		};
		window.addEventListener("keydown", gate, true);
	});
}

function modEnterHotkeyBaked(page: Page): Promise<boolean> {
	return page.evaluate(() => {
		const manager = (window as any).app.hotkeyManager;
		for (let i = 0; i < manager.bakedHotkeys.length; i++) {
			const hotkey = manager.bakedHotkeys[i];
			if (hotkey?.key !== "Enter") continue;
			const modifiers = String(hotkey.modifiers ?? "").split(",").map((value: string) => value.trim().toLowerCase());
			if (modifiers.length !== 1 || !["ctrl", "control", "mod"].includes(modifiers[0])) continue;
			if (manager.bakedIds[i] === "editor:open-link-in-new-leaf") return true;
		}
		return false;
	});
}

function modEnterHotkeyHits(page: Page): Promise<string[]> {
	return page.evaluate(() => [...((window as any).__modEnterGate?.hits ?? [])]);
}

test("HTML++ supplies a PDF keyboard preview when Steady Links is absent", async () => {
	const run = await launchObsidian();
	const page = run.page;
	const note = "PdfFallback.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, "[[sample.pdf#page=2]]", "source");
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		try {
			await expect.poll(() => page.locator(".popover.hover-popover .pdf-viewer-container").count(), {
				message: "HTML++ PDF fallback opens one preview",
				timeout: 12000,
			}).toBe(1);
			await expect.poll(() => page.locator(".popover.hover-popover.commons-pdf-preview-enhanced").count(), {
				message: "HTML++ PDF fallback enhances the preview",
				timeout: 12000,
			}).toBe(1);
			await expect.poll(() => page.evaluate(() => {
				const pop = document.querySelector<HTMLElement>(".popover.hover-popover")!;
				const viewport = pop.querySelector<HTMLElement>(".pdf-viewer-container")!.getBoundingClientRect();
				const center = (viewport.top + viewport.bottom) / 2;
				const visible = [...pop.querySelectorAll<HTMLElement>(".page[data-page-number]")].find((item) => {
					const rect = item.getBoundingClientRect();
					return rect.top <= center && rect.bottom >= center;
				});
				return visible?.dataset.pageNumber ?? null;
			}), { message: "HTML++ PDF fallback centers page 2", timeout: 12000 }).toBe("2");
		} finally {
			await page.keyboard.up("Control");
		}
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

for (const steady of [false, true]) {
test(`Ctrl over a PDF link under the caret shows one preview and one title (${steady ? "with" : "without"} Steady Links)`, async () => {
	const run = await launchObsidian(steady ? { steadyLinksRepo: STEADY_LINKS_REPO } : {});
	const { page } = run;
	try {
		await seedPdf(page);
		const note = "PdfCaretHover.md";
		await seedNote(page, note, "[[sample.pdf#page=2]]", "source");
		await placeCaret(page, note, "[[sample.pdf");
		const link = page.locator(".cm-hmd-internal-link").filter({ hasText: "sample.pdf" });
		await parkMouse(page);
		await recordHoverLinks(page);
		await page.keyboard.down("Control");
		try {
			const popover = page.locator(".popover.hover-popover:visible");
			await expect(popover.locator(".commons-preview-path")).toHaveCount(1, { timeout: 12000 });
			await link.hover();
			await expect.poll(async () => (await hoverTrace(page)).map((entry) => entry.trusted)).toContain(true);
			await expect(popover, "one visible PDF preview").toHaveCount(1);
			await expect(popover.locator(".commons-preview-path:visible"), "one visible PDF title").toHaveCount(1);
			await expect(popover.getByText("sample.pdf", { exact: true })).toBeVisible();
		} finally {
			await page.keyboard.up("Control");
		}
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
}

test("Steady Links disabled keyboard setting suppresses HTML++ until Steady Links unloads", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, steadyLinksSettings: { keyboardPeek: false } });
	const page = run.page;
	const note = "PdfOwnerDisabled.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, "[[sample.pdf#page=2]]", "source");
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		await page.waitForTimeout(1500);
		expect(await page.locator(".popover.hover-popover").count()).toBe(0);
		await page.keyboard.up("Control");
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await placeCaret(page, note, "[[sample.pdf");
		await page.keyboard.down("Control");
		await expect.poll(() => page.locator(".popover.hover-popover.commons-pdf-preview-enhanced").count(), { timeout: 12000 }).toBe(1);
		await page.evaluate(async () => (window as any).app.plugins.enablePluginAndSave("steady-links"));
		await expect.poll(() => page.locator(".popover.hover-popover").count()).toBe(0);
		await page.keyboard.up("Control");
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("PDF keyboard ownership transfers from Steady Links to HTML++ on unload", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, steadyLinksSettings: { unifiedPdfPreview: false } });
	const page = run.page;
	const note = "PdfOwnerTransfer.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, "[[sample.pdf#page=2]]", "source");
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		await expect.poll(() => page.locator(".popover.hover-popover .pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
		expect(await page.locator(".popover.hover-popover.commons-pdf-preview-enhanced").count()).toBe(0);
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await expect.poll(() => page.locator(".popover.hover-popover").count()).toBe(0);
		await page.keyboard.up("Control");
		await placeCaret(page, note, "[[sample.pdf");
		await page.keyboard.down("Control");
		await expect.poll(() => page.locator(".popover.hover-popover.commons-pdf-preview-enhanced").count(), { timeout: 12000 }).toBe(1);
		await page.keyboard.up("Control");
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("HTML++ alone enhances reading-view PDF hover", async () => {
	const run = await launchObsidian();
	const page = run.page;
	try {
		await seedPdf(page);
		await seedNote(page, "PdfReadingFallback.md", "[[sample.pdf#page=2&selection=2,0,2,20]]", "preview");
		const link = page.locator(".markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover .pdf-viewer-container")).toHaveCount(1, { timeout: 12000 });
		await expect.poll(() => page.locator(".popover.hover-popover[data-commons-pdf-preview]").count(), {
			message: "HTML++ reading hover has PDF controls",
			timeout: 12000,
		}).toBe(1);
		await expect(page.locator(".popover.hover-popover path.commons-target-outline")).toHaveCount(1, { timeout: 12000 });
		const geometry = await page.evaluate(() => {
			const popup = document.querySelector<HTMLElement>(".popover.hover-popover")!;
			const text = popup.querySelector<HTMLElement>('.page[data-page-number="2"] .textLayerNode[data-idx="2"]')!;
			const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
			let glyphs: Node | null;
			do { glyphs = walker.nextNode(); } while (glyphs && !glyphs.textContent?.length);
			if (!glyphs) throw new Error("Missing linked sentence glyphs");
			const range = document.createRange();
			range.setStart(glyphs, 0);
			range.setEnd(glyphs, 20);
			const target = range.getBoundingClientRect();
			const outline = popup.querySelector<SVGPathElement>("path.commons-target-outline")!.getBoundingClientRect();
			const viewport = popup.querySelector<HTMLElement>(".pdf-viewer-container")!.getBoundingClientRect();
			return { selected: range.toString(), target: { left: target.left, right: target.right, top: target.top, bottom: target.bottom }, outline: { left: outline.left, right: outline.right, top: outline.top, bottom: outline.bottom }, viewport: { top: viewport.top, bottom: viewport.bottom } };
		});
		expect(geometry.selected).toBe("Page 2 of the dispos");
		expect(geometry.outline.left).toBeLessThan(geometry.target.right);
		expect(geometry.outline.right).toBeGreaterThan(geometry.target.left);
		expect(geometry.outline.top).toBeLessThan(geometry.target.bottom);
		expect(geometry.outline.bottom).toBeGreaterThan(geometry.target.top);
		expect(geometry.target.bottom).toBeGreaterThan(geometry.viewport.top);
		expect(geometry.target.top).toBeLessThan(geometry.viewport.bottom);
		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(page.locator(".popover.hover-popover.commons-peek-pinned")).toHaveCount(1);
		await page.keyboard.press("Escape");
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("live-preview Ctrl+hover suppresses Obsidian's Mod+Enter hotkey and pins the shared preview", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	const note = "LiveHoverHotkey.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, "# hover\n\n[[sample.pdf#page=2&selection=2,0,2,46|Selected phrase]]\n", "source");
		await placeCaret(page, note, "# hover");
		await parkMouse(page);
		await installModEnterHotkeyGate(page);
		const leavesBefore = await pdfLeaves(page);
		const link = page.locator(".workspace-leaf.mod-active .cm-content .cm-hmd-internal-link").first();
		await expect(link).toBeVisible({ timeout: 10000 });
		const box = (await link.boundingBox())!;
		await page.mouse.move(10, 10);
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		const popover = page.locator(".popover.hover-popover[data-commons-pdf-preview]");
		await expect(popover).toHaveCount(1, { timeout: 12000 });
		await expect(popover.locator(".commons-preview-path")).toHaveCount(1, { timeout: 12000 });

		expect(await modEnterHotkeyBaked(page), "Ctrl+hover creates the hover session, which suppresses Obsidian's Mod+Enter hotkey").toBe(false);
		await page.keyboard.press("Enter");
		await expect(popover).toHaveClass(/commons-peek-pinned/);
		await expect(popover.locator(".commons-preview-path .commons-peek-hint")).toBeVisible();
		expect(await modEnterHotkeyHits(page)).toEqual([]);
		await page.keyboard.up("Control");

		const pageWidth = () => page.evaluate(() => Math.round(document.querySelector(".popover.hover-popover .page[data-page-number]")?.getBoundingClientRect().width ?? 0));
		const widthBefore = await pageWidth();
		await page.keyboard.press("=");
		await expect.poll(pageWidth, { timeout: 5000 }).toBeGreaterThan(widthBefore);
		const scrollBefore = (await measure(page)).scrollTop ?? 0;
		await page.keyboard.press("Control+p");
		await expect.poll(async () => (await measure(page)).scrollTop ?? 0, { timeout: 5000 }).toBeLessThan(scrollBefore - 20);
		const scrolledUp = (await measure(page)).scrollTop ?? 0;
		await page.keyboard.press("Control+n");
		await expect.poll(async () => (await measure(page)).scrollTop ?? 0, { timeout: 5000 }).toBeGreaterThan(scrolledUp + 20);

		await page.keyboard.press("Escape");
		await expect(page.locator(".popover.hover-popover")).toHaveCount(0);
		await page.keyboard.up("Control");
		expect(await pdfLeaves(page)).toBe(leavesBefore);
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("Steady Links reading-preview opt-out takes precedence until unload", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, steadyLinksSettings: { readablePreviewZoom: false } });
	const page = run.page;
	try {
		await seedPdf(page);
		await seedNote(page, "PdfReadingOptOut.md", "[[sample.pdf#page=2&selection=2,0,2,20]]", "preview");
		const link = page.locator(".markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(page.locator(".popover.hover-popover .pdf-viewer-container")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(1500);
		expect(await page.locator(".popover.hover-popover[data-commons-pdf-preview]").count()).toBe(0);
		await page.keyboard.up("Control");
		await page.mouse.move(8, 8);
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(page.locator(".popover.hover-popover[data-commons-pdf-preview]")).toHaveCount(1, { timeout: 12000 });
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("reading hover transfers ownership and closes the pinned prior session", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
		expect(sha(join(run.vault, ".obsidian", "plugins", "obsidian-html-plus-plus", "main.js"))).toBe(sha(join(process.cwd(), "main.js")));
		expect(sha(join(run.vault, ".obsidian", "plugins", "steady-links", "main.js"))).toBe(sha(join(STEADY_LINKS_REPO, "main.js")));
		await seedPdf(page);
		await seedNote(page, "PdfReadingOwner.md", "[[sample.pdf#page=2&selection=2,0,2,20]]", "preview");
		const link = page.locator(".markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		const popup = page.locator(".popover.hover-popover[data-commons-pdf-preview]");
		await expect(popup).toHaveCount(1, { timeout: 12000 });
		await page.keyboard.press("Control+Enter");
		await expect(popup).toHaveClass(/commons-peek-pinned/);
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await expect(page.locator(".popover.hover-popover")).toHaveCount(0);
		await page.keyboard.up("Control");
		await page.mouse.move(8, 8);
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(popup).toHaveCount(1, { timeout: 12000 });
		await expect(page.locator(".popover.hover-popover path.commons-target-outline")).toHaveCount(1, { timeout: 12000 });
		await page.keyboard.press("Control+Enter");
		await expect(popup).toHaveClass(/commons-peek-pinned/);
		await page.evaluate(async () => (window as any).app.plugins.enablePluginAndSave("steady-links"));
		await expect(page.locator(".popover.hover-popover")).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("HTML++ alone previews PDF links with PDF++ enabled", async () => {
	const run = await launchObsidian({ pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	try {
		await seedPdf(page);
		const annotation = await discoverAnnotationId(page);
		await seedNote(page, "PdfPlusFallback.md", "[[sample.pdf#page=2]]", "source");
		await placeCaret(page, "PdfPlusFallback.md", "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		await expect(page.locator(".popover.hover-popover.commons-pdf-preview-enhanced")).toHaveCount(1, { timeout: 12000 });
		await page.keyboard.up("Control");
		await expect(page.locator(".popover.hover-popover")).toHaveCount(0);
		await seedNote(page, "PdfPlusReading.md", `[[sample.pdf#page=2&annotation=${annotation}]]`, "preview");
		const link = page.locator(".markdown-preview-view a.internal-link").last();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(page.locator(".popover.hover-popover[data-commons-pdf-preview]")).toHaveCount(1, { timeout: 12000 });
		await expect(page.locator(".popover.hover-popover path.commons-target-outline")).toHaveCount(1, { timeout: 12000 });
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("Steady Links reading-preview setting wins over HTML++ when they differ", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		await page.evaluate(() => { (window as any).app.plugins.plugins["html-plus-plus"].settings.readablePreviewZoom = false; });
		await seedPdf(page);
		await seedNote(page, "PdfConflictingSettings.md", "[[sample.pdf#page=2&selection=2,0,2,20]]", "preview");
		const link = page.locator(".markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(page.locator(".popover.hover-popover[data-commons-pdf-preview]")).toHaveCount(1, { timeout: 12000 });
		await page.keyboard.up("Control");
		await page.mouse.move(8, 8);
		await page.evaluate(async () => (window as any).app.plugins.disablePluginAndSave("steady-links"));
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		await expect(page.locator(".popover.hover-popover .pdf-viewer-container")).toHaveCount(1, { timeout: 12000 });
		await page.waitForTimeout(1500);
		expect(await page.locator(".popover.hover-popover[data-commons-pdf-preview]").count()).toBe(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("rectangle link: the default keyboard peek shows one unified preview that outlines and centers the region", async () => {
	const run = await launchObsidian({
		steadyLinksRepo: STEADY_LINKS_REPO,
		pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false },
	});
	const page = run.page;
	const note = "RectPeek.md";
	try {
		expect(run.releases?.pdfPlusRelease.version).toBe(PDF_PLUS.version);
		await seedPdf(page);
		await seedNote(page, note, `# rect\n\n[[sample.pdf#page=2&rect=${RECT.join(",")}]] rect link\n`, "source");
		await recordHoverLinks(page);
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		const leavesBefore = await pdfLeaves(page);

		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.locator(".pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
		// The rectangle target is only outlined once the shared controller maps it.
		await expect.poll(async () => (await measure(page)).outline, { timeout: 12000 }).not.toBeNull();
		const auto = await measure(page);
		console.log("rect peek:", JSON.stringify(auto));

		expect(auto.popovers, "exactly one preview").toBe(1);
		expect(auto.pageNumber).toBe("2");
		expect(auto.header).toBe("sample.pdf");
		expect(auto.openButton, "the shared header carries the open button").toBe(true);
		expect(auto.openLabel).toBe("Open link");
		expect(auto.square, "the linked region is the fixture's page 2 Square annotation").not.toBeNull();
		// Painted region: the outline hugs the linked rectangle (padded by the shared outline padding).
		expect(Math.abs(auto.outline!.left - auto.square!.left)).toBeLessThan(8);
		expect(Math.abs(auto.outline!.top - auto.square!.top)).toBeLessThan(8);
		expect(Math.abs(auto.outline!.right - auto.square!.right)).toBeLessThan(8);
		expect(Math.abs(auto.outline!.bottom - auto.square!.bottom)).toBeLessThan(8);
		// Page and scroll state: the region is inside the visible viewer.
		expect(auto.outline!.top).toBeGreaterThanOrEqual(auto.container!.top - 2);
		expect(auto.outline!.bottom).toBeLessThanOrEqual(auto.container!.bottom + 2);

		await page.keyboard.press("Control+Enter");
		await page.keyboard.up("Control");
		await expect(popover.locator(".commons-peek-hint")).toBeVisible({ timeout: 5000 });
		const pinned = await measure(page);
		expect(pinned.pinned).toBe(true);
		expect(pinned.hint).toBe(true);

		const scaleBefore = pinned.scale ?? 0;
		await page.keyboard.press("=");
		await page.waitForTimeout(600);
		const zoomed = await measure(page);
		expect(zoomed.scale).toBeGreaterThan(scaleBefore);
		expect(zoomed.pill).not.toBeNull();

		const scrollBefore = zoomed.scrollTop ?? 0;
		await page.keyboard.press("PageDown");
		await expect.poll(async () => (await measure(page)).scrollTop ?? 0).not.toBe(scrollBefore);

		await page.keyboard.press("Escape");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor")), { message: "focus returns to the note" }).toBe(true);
		expect(await pdfLeaves(page), "no PDF tab was opened or left behind").toBe(leavesBefore);

		const trace = await hoverTrace(page);
		console.log("hover trace:", JSON.stringify(trace));
		expect(trace, "one hover-link from the keyboard peek").toHaveLength(1);
		expect(trace[0]).toMatchObject({ source: "keyboard-peek", inEditor: true, parentType: "markdown", sameWindow: true });
		expect(trace[0].linktext, "the hover asks for the page, so the native viewer renders").not.toContain("rect=");
		expect(trace[0].linktext).toContain("page=2");
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("rectangle link: the unifiedPdfPreview opt-out keeps PDF++'s native cropped embed", async () => {
	const run = await launchObsidian({
		steadyLinksRepo: STEADY_LINKS_REPO,
		steadyLinksSettings: { unifiedPdfPreview: false },
		pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false },
	});
	const page = run.page;
	const note = "RectDefault.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, `# rect\n\n[[sample.pdf#page=2&rect=${RECT.join(",")}]] rect link\n`, "source");
		await recordHoverLinks(page);
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.locator(".pdf-cropped-embed").count(), { timeout: 12000 }).toBe(1);
		const state = await page.evaluate(() => {
			const pop = document.querySelector(".popover.hover-popover");
			return {
				viewer: !!pop?.querySelector(".pdf-viewer-container"),
				header: pop?.querySelector(".commons-preview-path")?.textContent ?? null,
				open: !!pop?.querySelector("button.commons-preview-open"),
				outline: !!pop?.querySelector("path.commons-target-outline"),
			};
		});
		console.log("opt-out rect peek:", JSON.stringify(state));
		expect(state, "the opt-out is unchanged: PDF++'s cropped image, no commons chrome").toEqual({
			viewer: false, header: null, open: false, outline: false,
		});
		const trace = await hoverTrace(page);
		expect(trace[0].linktext, "the opt-out hover keeps the rectangle subpath").toContain("rect=");
		await page.keyboard.up("Control");
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("annotation link: the reading-view mouse hover gets the same unified chrome as the keyboard peek", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const note = "AnnotChrome.md";
	try {
		await seedPdf(page);
		const annotationId = await discoverAnnotationId(page);
		expect(annotationId).toBeTruthy();

		await seedNote(page, note, `# annot\n\n[[sample.pdf#page=2&annotation=${annotationId}]] annotated link\n`, "preview");
		await recordHoverLinks(page);
		const link = page.locator(".markdown-reading-view a.internal-link, .markdown-preview-view a.internal-link").first();
		await expect(link).toBeVisible();
		const box = (await link.boundingBox())!;
		await page.mouse.move(box.x + 4, box.y + box.height / 2);
		const popover = page.locator(".popover.hover-popover");
		await expect(popover).toHaveCount(1, { timeout: 8000 });
		await expect.poll(async () => (await measure(page)).outline, { timeout: 12000 }).not.toBeNull();
		const auto = await measure(page);
		console.log("reading-view annotation:", JSON.stringify(auto));

		expect(auto.popovers).toBe(1);
		expect(auto.header).toBe("sample.pdf");
		expect(auto.openButton, "the mouse hover gets the same open button as the keyboard peek").toBe(true);
		expect(auto.outline).not.toBeNull();

		await page.keyboard.press("Control+Enter");
		await page.waitForTimeout(600);
		const pinned = await measure(page);
		expect(pinned.pinned).toBe(true);
		await page.keyboard.press("Escape");
		await expect(popover).toHaveCount(0);

		const trace = await hoverTrace(page);
		console.log("hover trace:", JSON.stringify(trace));
		expect(trace.length).toBeGreaterThan(0);
		// Keyboard-peek synthetic hovers use their own source label; the mouse
		// hover comes from the rendered link rather than the editor caret.
		expect(trace[0].targetTag, "the mouse hover comes from the rendered link, not the editor caret").toMatch(/^a\./);
		expect(trace[0].inEditor).toBe(false);
		expect(trace[0].linktext).toContain("annotation=");
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("rectangle embed in reading view stays native: no hover-link, no duplicate preview", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	const note = "RectEmbed.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, `# embed\n\n![[sample.pdf#page=2&rect=${RECT.join(",")}]] rect embed\n`, "preview");
		await recordHoverLinks(page);
		const embed = page.locator(".markdown-reading-view .pdf-cropped-embed");
		await expect(embed, "PDF++ renders the cropped embed").toHaveCount(1, { timeout: 8000 });
		const box = (await embed.boundingBox())!;
		await page.keyboard.down("Control");
		await page.mouse.move(box.x + 4, box.y + 4);
		await page.waitForTimeout(900);
		await page.keyboard.up("Control");
		await page.mouse.move(0, 0);
		expect(await page.locator(".popover.hover-popover").count(), "the native embed is not shadowed by a second preview").toBe(0);
		expect(await hoverTrace(page), "embeds emit no hover-link").toEqual([]);
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("PDF++ existing-tab mode is not hijacked by the unified preview", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: true } });
	const page = run.page;
	const note = "RectRedirect.md";
	try {
		await seedPdf(page);
		await seedNote(page, note, `# redirect\n\n[[sample.pdf#page=2&rect=${RECT.join(",")}]] rect link\n`, "source");
		await recordHoverLinks(page);
		await page.evaluate(async () => {
			const app = (window as any).app;
			const leaf = app.workspace.getLeaf("split");
			await leaf.openFile(app.vault.getFileByPath("sample.pdf"), { active: false });
			const noteLeaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "RectRedirect.md");
			await app.workspace.revealLeaf(noteLeaf);
			app.workspace.setActiveLeaf(noteLeaf, { focus: true });
			noteLeaf.view.editor.focus();
		});
		await expect.poll(() => pdfLeaves(page)).toBe(1);
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		const state = () => page.evaluate(() => ({
			popovers: document.querySelectorAll(".popover.hover-popover").length,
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
		expect(seen, "no unified preview while PDF++ redirects hovers to the open tab").toMatchObject({ popovers: 0, active: note, focusInEditor: true });
		expect(await pdfLeaves(page)).toBe(1);
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

for (const unified of [true, false]) {
	test(`stock Obsidian (no PDF++): the annotation preview stays visible, unified chrome=${unified}`, async () => {
		const run = await launchObsidian({
			steadyLinksRepo: STEADY_LINKS_REPO,
			...(unified ? {} : { steadyLinksSettings: { unifiedPdfPreview: false } }),
		});
		const page = run.page;
		const note = `StockPeek${unified ? "Unified" : "Default"}.md`;
		try {
			expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"]), "PDF++ is absent").toBe(false);
			await seedPdf(page);
			const annotationId = await discoverAnnotationId(page);
			await seedNote(page, note, `# stock\n\n[[sample.pdf#page=2&annotation=${annotationId}]] annotated link\n`, "source");
			await recordHoverLinks(page);
			await placeCaret(page, note, "[[sample.pdf");
			await parkMouse(page);
			await page.keyboard.down("Control");
			const popover = page.locator(".popover.hover-popover");
			await expect.poll(() => popover.locator(".pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
			// No viewer bridge exists, so nothing may hide the native preview while waiting for a controller.
			await expect.poll(() => page.evaluate(() => {
				const viewer = document.querySelector<HTMLElement>(".popover.hover-popover .pdf-viewer-container");
				return viewer ? getComputedStyle(viewer).visibility : "missing";
			}), { timeout: 1500, message: "the native viewer is visible without a viewer bridge" }).toBe("visible");
			const state = await page.evaluate(() => {
				const pop = document.querySelector(".popover.hover-popover");
				return {
					pending: pop?.classList.contains("commons-pdf-preview-pending") ?? false,
					header: pop?.querySelector(".commons-preview-path")?.textContent ?? null,
					open: !!pop?.querySelector("button.commons-preview-open"),
				};
			});
			console.log(`stock preview (unified=${unified}):`, JSON.stringify(state));
			expect(state.pending).toBe(false);
			expect(state.header).toBe(unified ? "sample.pdf" : null);
			expect(state.open).toBe(unified);
			await page.keyboard.up("Control");
			const errors = previewErrors(run.errors);
			if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
		} finally {
			await page.keyboard.up("Control").catch(() => undefined);
			await run.close();
		}
	});
}

test("stock Obsidian (no PDF++): the annotation preview zooms to the target and outlines it", async () => {
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	const note = "StockZoom.md";
	try {
		expect(await page.evaluate(() => !!(window as any).app.plugins.plugins["pdf-plus"]), "PDF++ is absent").toBe(false);
		await seedPdf(page);
		const annotationId = await discoverAnnotationId(page);
		await seedNote(page, note, `# stock\n\n[[sample.pdf#page=2&annotation=${annotationId}]] annotated link\n`, "source");
		await placeCaret(page, note, "[[sample.pdf");
		await parkMouse(page);
		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.locator(".pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
		await expect.poll(() => page.evaluate(() => !!document.querySelector(".popover.hover-popover.commons-pdf-preview-enhanced")), { timeout: 12000 }).toBe(true);
		const state = await page.evaluate(() => {
			const pop = document.querySelector<HTMLElement>(".popover.hover-popover");
			const scroller = pop?.querySelector<HTMLElement>(".pdf-viewer-container");
			const pageEl = pop?.querySelector<HTMLElement>('.page[data-page-number="2"]');
			const outline = pop?.querySelector<SVGPathElement>("path.commons-target-outline");
			const outlineRect = outline?.getBoundingClientRect();
			return {
				enhanced: !!pop?.classList.contains("commons-pdf-preview-enhanced"),
				header: pop?.querySelector(".commons-preview-path")?.textContent ?? null,
				pill: pop?.querySelector(".commons-peek-zoom")?.textContent ?? null,
				pageWidth: pageEl ? Math.round(pageEl.getBoundingClientRect().width) : null,
				scrollTop: scroller?.scrollTop ?? null,
				outline: outlineRect ? { w: Math.round(outlineRect.width), h: Math.round(outlineRect.height) } : null,
			};
		});
		console.log("stock zoom:", JSON.stringify(state));
		expect(state.enhanced).toBe(true);
		expect(state.header).toBe("sample.pdf");
		expect(state.outline).not.toBeNull();
		expect(state.outline!.w).toBeGreaterThan(50);
		// Readable zoom: the rendered page is wider than its unzoomed fit width.
		expect(state.pageWidth).toBeGreaterThan(500);
		const errors = previewErrors(run.errors);
		if (errors.length) throw new Error("Page errors: " + errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
