import { expect, test, type Page } from "@playwright/test";
import { launchObsidian, type PinnedRelease } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

const PDF_PLUS: PinnedRelease = { repo: "https://github.com/RyotaUshio/obsidian-pdf-plus/releases/download/0.40.31/manifest.json", version: "0.40.31" };
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
// Every PDF subpath kind must get the same unified preview: enhanced popover,
// header and open button, with an outline only where a target has a shape.
const LINKS: Array<{ name: string; link: string; outline: boolean }> = [
	{ name: "page", link: "sample.pdf#page=2", outline: false },
	{ name: "offset", link: "sample.pdf#page=2&offset=0,300,1", outline: false },
	{ name: "selection", link: "sample.pdf#page=2&selection=0,0,0,5", outline: true },
	{ name: "rect", link: "sample.pdf#page=2&rect=60,180,540,420", outline: true },
];

async function seed(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(
		async ({ bytes, links }) => {
			const app = (window as any).app;
			await app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
			const body = links.map(({ name, link }) => `[[${link}]] ${name} link`).join("\n\n");
			await app.vault.create("TypesProbe.md", "# types\n\n" + body + "\n");
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("TypesProbe.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
		},
		{ bytes: Array.from(pdf), links: LINKS },
	);
}

function observe(page: Page) {
	return page.evaluate(() => {
		const pop = document.querySelector<HTMLElement>(".popover.hover-popover");
		if (!pop) return null;
		return {
			enhanced: pop.classList.contains("commons-pdf-preview-enhanced"),
			header: pop.querySelector(".commons-preview-path")?.textContent ?? null,
			open: !!pop.querySelector("button.commons-preview-open"),
			outline: !!pop.querySelector("path.commons-target-outline"),
			spotlighted: !!pop.querySelector(".page.commons-pdf-preview-spotlight"),
		};
	});
}

async function hoverLink(page: Page, link: string): Promise<void> {
	await page.keyboard.up("Control").catch(() => undefined);
	await page.keyboard.press("Escape").catch(() => undefined);
	await expect.poll(() => page.locator(".popover.hover-popover").count(), { timeout: 5000 }).toBe(0);
	await page.evaluate((link) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === "TypesProbe.md");
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const at = editor.getValue().indexOf(`[[${link}`);
		editor.setCursor(editor.offsetToPos(at + 8));
		editor.focus();
	}, link);
	await page.mouse.move(1200, 700);
	await page.keyboard.down("Control");
	await expect.poll(() => page.locator(".popover.hover-popover .pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
	await expect
		.poll(
			() =>
				page.evaluate(() => {
					const pop = document.querySelector(".popover.hover-popover");
					return !!pop && !pop.classList.contains("commons-pdf-preview-pending");
				}),
			{ timeout: 12_000 },
		)
		.toBe(true);
}

test("every PDF subpath type gets the unified preview", async () => {
	test.setTimeout(240_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		await seed(page);
		for (const { name, link, outline } of LINKS) {
			await hoverLink(page, link);
			const state = await observe(page);
			console.log(`preview ${name}:`, JSON.stringify(state));
			expect(state, `${name} popover`).not.toBeNull();
			expect(state!.enhanced, `${name} enhanced`).toBe(true);
			expect(state!.header, `${name} header`).toBe("sample.pdf");
			expect(state!.open, `${name} open button`).toBe(true);
			expect(state!.outline, `${name} outline`).toBe(outline);
			await page.keyboard.up("Control");
			await page.waitForTimeout(400);
		}
		expect(run.errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("PDF++ installed: the same subpath types keep their unified preview", async () => {
	test.setTimeout(240_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO, pdfPlus: { release: PDF_PLUS, hoverPDFLinkToOpen: false } });
	const page = run.page;
	try {
		await seed(page);
		for (const { name, link, outline } of LINKS) {
			await hoverLink(page, link);
			const state = await observe(page);
			console.log(`pdf++ preview ${name}:`, JSON.stringify(state));
			expect(state, `${name} popover`).not.toBeNull();
			expect(state!.enhanced, `${name} enhanced`).toBe(true);
			expect(state!.outline, `${name} outline`).toBe(outline);
			await page.keyboard.up("Control");
			await page.waitForTimeout(400);
		}
		expect(run.errors.filter((e) => !/eventBus/.test(e))).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("stock Obsidian: a real-document selection link previews and outlines the text", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({ steadyLinksRepo: STEADY_LINKS_REPO });
	const page = run.page;
	try {
		const bytes = Array.from((await import("node:fs")).readFileSync("C:/Users/scott/repos/pdf-link-smoke/Reliability Review 2026.pdf"));
		const selection = await page.evaluate(async (bytes) => {
			const app = (window as any).app;
			await app.vault.createBinary("reliability.pdf", Uint8Array.from(bytes).buffer);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath("reliability.pdf"), { eState: { subpath: "#page=3" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			for (let attempt = 0; attempt < 80; attempt++) {
				await new Promise((r) => setTimeout(r, 100));
				const pageEl = document.querySelector<HTMLElement>('.pdf-viewer-container .page[data-page-number="3"]');
				const items = pageEl ? Array.from(pageEl.querySelectorAll<HTMLElement>(".textLayerNode[data-idx]")) : [];
				const item = items.find((span) => (span.textContent ?? "").startsWith("This review covers"));
				if (item) return { page: 3, index: Number(item.dataset.idx), length: Math.min(40, (item.textContent ?? "").length) };
			}
			return null;
		}, bytes);
		expect(selection, "found body text on page 3").not.toBeNull();
		const link = `reliability.pdf#page=${selection!.page}&selection=${selection!.index},0,${selection!.index},${selection!.length}`;
		await page.evaluate(async ({ link }) => {
			const app = (window as any).app;
			for (const leaf of app.workspace.getLeavesOfType("pdf")) leaf.detach();
			await app.vault.create("SelReal.md", `# sel\n\n[[${link}]] real selection\n`);
			const leaf = app.workspace.getLeavesOfType("markdown")[0] ?? app.workspace.getLeaf(true);
			await leaf.openFile(app.vault.getFileByPath("SelReal.md"), { state: { mode: "source" } });
			app.workspace.setActiveLeaf(leaf, { focus: true });
			const editor = leaf.view.editor;
			editor.setCursor(editor.offsetToPos(editor.getValue().indexOf("[[" + link) + 8));
			editor.focus();
		}, { link });
		await page.mouse.move(1200, 700);
		await page.keyboard.down("Control");
		await expect.poll(() => page.locator(".popover.hover-popover .pdf-viewer-container").count(), { timeout: 12000 }).toBe(1);
		await expect
			.poll(
				() => page.evaluate(() => !!document.querySelector(".popover.hover-popover.commons-pdf-preview-enhanced")),
				{ timeout: 12_000 },
			)
			.toBe(true);
		const state = await page.evaluate(() => {
			const pop = document.querySelector<HTMLElement>(".popover.hover-popover")!;
			const outline = pop.querySelector<SVGPathElement>("path.commons-target-outline")?.getBoundingClientRect();
			const pageEl = pop.querySelector<HTMLElement>('.page[data-page-number="3"]');
			return { outline: outline ? { w: Math.round(outline.width), h: Math.round(outline.height) } : null, pageW: pageEl ? Math.round(pageEl.getBoundingClientRect().width) : null };
		});
		console.log("real selection preview:", JSON.stringify(state));
		expect(state.outline).not.toBeNull();
		expect(state.outline!.w).toBeGreaterThan(30);
		expect(run.errors).toEqual([]);
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
