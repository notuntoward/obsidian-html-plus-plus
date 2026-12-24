import { inflateSync } from "node:zlib";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { launchObsidian, PLUGIN_ID } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function settledBox(locator: Locator): Promise<{ x: number; y: number; width: number; height: number } | null> {
	await locator.page().waitForFunction(() => !document.querySelector(".menu"));
	let box = await locator.boundingBox();
	let stableSince = Date.now();
	for (let attempt = 0; attempt < 100; attempt++) {
		await locator.page().waitForTimeout(20);
		const next = await locator.boundingBox();
		const unchanged = box && next &&
			Math.abs(next.x - box.x) < 0.5 && Math.abs(next.y - box.y) < 0.5 &&
			Math.abs(next.width - box.width) < 0.5 && Math.abs(next.height - box.height) < 0.5;
		if (!unchanged) stableSince = Date.now();
		box = next;
		if (Date.now() - stableSince >= 150) break;
	}
	return box;
}

const LABELS = Array.from({ length: 30 }, (_, index) => `S${index + 1}`);
const ALL_LABELS = [
	...LABELS.slice(0, 7),
	"S8",
	"S8.1 Protocol",
	"S8.2 Quality assessment",
	...LABELS.slice(8),
];

function htmlFixture(): string {
	const sections = LABELS.map((label) => {
		if (label !== "S8") return `<h1>${label}</h1><div style="height:40px"></div>`;
		return `<h1>S8</h1><h2>S8.1 Protocol</h2><h2>S8.2 Quality assessment</h2><div style="height:40px"></div>`;
	}).join("");
	return `<!doctype html><html><head><style>html,body{margin:0} h1,h2{margin:0;padding:0;font-size:14px;line-height:16px} main{margin:0} .hero{height:50vh}</style></head><body><div class="hero"></div><h2 style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">Hidden heading</h2><img alt="preview" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="10" height="10"><main>${sections}<div style="height:600px"></div></main></body></html>`;
}

function pdfFixture(): Uint8Array {
	const pages = LABELS.map((label) => [{ text: label, size: 14, x: 72, y: 720 }]);
	const outlines = [
		...LABELS.map((label, index) => ({ title: label, page: index + 1 })),
		{ title: "S8.1 Protocol", page: 8 },
		{ title: "S8.2 Quality assessment", page: 8 },
	];
	return buildSyntheticPdf(pages, {}, undefined, 842, { outlines });
}

async function createAndOpen(run: Awaited<ReturnType<typeof launchObsidian>>, path: string, data: number[] | string): Promise<void> {
	await run.page.evaluate(async ({ path, data }) => {
		const app = (window as any).app;
		const file = typeof data === "string"
			? await app.vault.create(path, data)
			: await app.vault.createBinary(path, Uint8Array.from(data).buffer);
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file);
		app.workspace.setActiveLeaf(leaf, { focus: true });
		activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
	}, { path, data });
}

async function activeToolbarSelector(page: Page, kind: "pdf" | "html"): Promise<void> {
	const toolbar = kind === "pdf" ? ".hpp-pdf-toolbar" : ".hpp-top-toolbar";
	await expect(page.locator(`.workspace-leaf.mod-active ${toolbar}`)).toBeVisible();
}

async function openSidebarOptions(page: Page): Promise<string[]> {
	const options = page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]');
	await expect(options).toBeVisible();
	await options.click();
	const titles = (await page.locator(".menu-item").allTextContents()).map((text) => text.trim());
	return titles;
}

async function toggleFromMenu(page: Page, title: string): Promise<void> {
	await page.locator(".menu-item").filter({ hasText: new RegExp(`^${title}$`) }).click();
}

async function controlDescriptor(page: Page) {
	return page.evaluate(() => {
		const app = (window as any).app;
		const leaf = app.workspace.activeLeaf;
		const root = leaf.view.containerEl as HTMLElement;
		const toolbar = root.querySelector<HTMLElement>(".hpp-top-toolbar, .hpp-pdf-toolbar")!;
		const toolbarRect = toolbar.getBoundingClientRect();
		const describe = (label: string) => {
			const element = toolbar.querySelector<HTMLElement>(`[aria-label="${label}"]`);
			if (!element) return null;
			const rect = element.getBoundingClientRect();
			return {
				icon: element.querySelector("svg")?.getAttribute("class") ?? "",
				visible: rect.width > 0 && rect.height > 0,
				left: Math.round(rect.left - toolbarRect.left),
				clickable: element.classList.contains("clickable-icon"),
			};
		};
		return { toggle: describe("Toggle sidebar"), options: describe("Sidebar options") };
	});
}

async function labelsHaveNoButtonBubbles(page: Page, selector: string): Promise<boolean> {
	return page.evaluate((selector) => {
		const panel = document.querySelector(selector);
		const label = panel?.querySelector<HTMLElement>(".commons-outline-label");
		if (!label) return false;
		const style = getComputedStyle(label);
		return style.backgroundColor === "rgba(0, 0, 0, 0)" &&
			style.backgroundImage === "none" &&
			style.borderTopWidth === "0px" &&
			style.borderRightWidth === "0px" &&
			style.borderBottomWidth === "0px" &&
			style.borderLeftWidth === "0px" &&
			style.boxShadow === "none" &&
			style.borderRadius === "0px";
	}, selector);
}

async function markerStyle(page: Page, selector: string): Promise<{ bg: string; borderColor: string; borderWidths: string[]; outlineStyle: string; shadow: string } | null> {
	return page.evaluate((selector) => {
		const element = document.querySelector<HTMLElement>(selector);
		if (!element) return null;
		const style = getComputedStyle(element);
		return {
			bg: style.backgroundColor,
			borderColor: style.borderTopColor,
			borderWidths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
			outlineStyle: style.outlineStyle,
			shadow: style.boxShadow,
		};
	}, selector);
}

function decodePngPixel(png: Buffer, x: number, y: number): [number, number, number] {
	let offset = 8;
	let width = 0;
	let height = 0;
	let colorType = 0;
	let bitDepth = 0;
	const idat: Buffer[] = [];
	while (offset < png.length) {
		const length = png.readUInt32BE(offset);
		const type = png.toString("ascii", offset + 4, offset + 8);
		const chunk = png.subarray(offset + 8, offset + 8 + length);
		offset += 12 + length;
		if (type === "IHDR") {
			width = chunk.readUInt32BE(0);
			height = chunk.readUInt32BE(4);
			bitDepth = chunk[8];
			colorType = chunk[9];
		} else if (type === "IDAT") idat.push(chunk);
	}
	if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) throw new Error("Unsupported screenshot PNG");
	const bytesPerPixel = colorType === 6 ? 4 : 3;
	const stride = width * bytesPerPixel;
	const raw = inflateSync(Buffer.concat(idat));
	const rows: Buffer[] = [];
	let cursor = 0;
	let previous = Buffer.alloc(stride);
	for (let rowIndex = 0; rowIndex < height; rowIndex++) {
		const filter = raw[cursor++];
		const row = Buffer.from(raw.subarray(cursor, cursor + stride));
		cursor += stride;
		for (let index = 0; index < stride; index++) {
			const left = index >= bytesPerPixel ? row[index - bytesPerPixel] : 0;
			const up = previous[index];
			const upLeft = index >= bytesPerPixel ? previous[index - bytesPerPixel] : 0;
			if (filter === 1) row[index] = (row[index] + left) & 255;
			else if (filter === 2) row[index] = (row[index] + up) & 255;
			else if (filter === 3) row[index] = (row[index] + ((left + up) >> 1)) & 255;
			else if (filter === 4) {
				const p = left + up - upLeft;
				const pa = Math.abs(p - left);
				const pb = Math.abs(p - up);
				const pc = Math.abs(p - upLeft);
				const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
				row[index] = (row[index] + predictor) & 255;
			}
		}
		rows.push(row);
		previous = row;
	}
	const clampedX = Math.max(0, Math.min(width - 1, Math.round(x)));
	const clampedY = Math.max(0, Math.min(height - 1, Math.round(y)));
	const row = rows[clampedY];
	const base = clampedX * bytesPerPixel;
	return [row[base], row[base + 1], row[base + 2]];
}

function luminance(pixel: [number, number, number]): number {
	return 0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2];
}

function isTransparentColor(value: string): boolean {
	return value === "transparent" || /^rgba?\([^)]*,\s*0(?:\.0+)?\)$/.test(value) || /\/\s*0(?:\.0+)?\)$/.test(value);
}

async function tocIsReadable(page: Page, selector: string): Promise<boolean> {
	return page.evaluate((selector) => {
		const panel = document.querySelector<HTMLElement>(selector);
		if (!panel) return false;
		const labels = Array.from(panel.querySelectorAll<HTMLElement>(".commons-outline-label"));
		if (!labels.length) return false;
		const width = panel.getBoundingClientRect().width;
		const minLabel = Math.min(...labels.map((label) => label.getBoundingClientRect().width));
		return width >= 240 && minLabel >= 120;
	}, selector);
}

async function rowsHaveNativeSpacing(page: Page, selector: string): Promise<boolean> {
	return page.evaluate((selector) => {
		const row = document.querySelector<HTMLElement>(`${selector} .commons-outline-row`);
		if (!row) return false;
		const style = getComputedStyle(row);
		return style.paddingTop === "4px" && style.paddingBottom === "4px" && style.marginBottom === "2px";
	}, selector);
}

async function rowsFitLabels(page: Page, selector: string): Promise<boolean> {
	return page.evaluate((selector) => {
		const panel = document.querySelector(selector);
		if (!panel) return false;
		return Array.from(panel.querySelectorAll<HTMLElement>(".commons-outline-row")).every((row) => {
			const label = row.querySelector<HTMLElement>(".commons-outline-label");
			if (!label) return false;
			const rowRect = row.getBoundingClientRect();
			const labelRect = label.getBoundingClientRect();
			return labelRect.top >= rowRect.top - 1 && labelRect.bottom <= rowRect.bottom + 1;
		});
	}, selector);
}

async function openToc(page: Page): Promise<void> {
	const titles = await openSidebarOptions(page);
	expect(titles).toEqual(["Thumbnails", "Table of contents"]);
	await toggleFromMenu(page, "Table of contents");
}

test("HTML and PDF share left-side sidebar controls, menu items, thumbnails, TOC and reveal behavior", async () => {
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	try {
		await createAndOpen(run, "outline.pdf", Array.from(pdfFixture()));
		await activeToolbarSelector(run.page, "pdf");
		await expect(run.page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]')).toBeVisible();
		const pdfControls = await controlDescriptor(run.page);
		expect(pdfControls.toggle?.icon).toContain("lucide-layout-list");
		expect(pdfControls.options?.icon).toContain("lucide-chevron-down");
		expect(pdfControls.toggle?.visible).toBe(true);
		expect(pdfControls.options?.visible).toBe(true);
		expect(pdfControls.toggle?.left).toBeLessThan(100);
		expect(pdfControls.options?.left).toBeLessThan(170);
		expect(pdfControls.toggle!.left).toBeLessThan(pdfControls.options!.left);

		const pdfMenu = await openSidebarOptions(run.page);
		expect(pdfMenu).toEqual(["Thumbnails", "Table of contents"]);
		await toggleFromMenu(run.page, "Thumbnails");
		const pdfThumb = run.page.locator(".workspace-leaf.mod-active .pdf-thumbnail-view");
		await expect(pdfThumb).toBeVisible();
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Toggle sidebar"]').click();
		await expect(pdfThumb).toBeHidden();
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Toggle sidebar"]').click();
		await expect(pdfThumb).toBeVisible();
		const pdfWidths = await run.page.evaluate(() => {
			const sidebar = document.querySelector(".workspace-leaf.mod-active .pdf-sidebar-container")!;
			const thumbnail = document.querySelector(".workspace-leaf.mod-active .thumbnail")!;
			return { sidebar: sidebar.getBoundingClientRect().width, thumbnail: thumbnail.getBoundingClientRect().width };
		});
		const pdfThumbMarker = await markerStyle(run.page, ".workspace-leaf.mod-active .thumbnail.selected");
		expect(pdfThumbMarker).not.toBeNull();
		const selectedPdfThumb = run.page.locator(".workspace-leaf.mod-active .thumbnail.selected");
		const selectedBox = (await selectedPdfThumb.boundingBox())!;
		const selectedPng = await selectedPdfThumb.screenshot();
		const scaleX = (selectedPng.readUInt32BE(16) || selectedBox.width) / selectedBox.width;
		const scaleY = (selectedPng.readUInt32BE(20) || selectedBox.height) / selectedBox.height;
		const ringPixel = decodePngPixel(selectedPng, 4 * scaleX, (selectedBox.height / 2) * scaleY);
		const pagePixel = decodePngPixel(selectedPng, 12 * scaleX, 12 * scaleY);
		expect(Math.max(...ringPixel) - Math.min(...ringPixel)).toBeLessThanOrEqual(8);
		expect(luminance(pagePixel) - luminance(ringPixel)).toBeGreaterThanOrEqual(25);
		expect(pdfWidths.sidebar).toBeGreaterThan(80);
		expect(pdfWidths.thumbnail).toBeGreaterThan(40);

		await run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.activeLeaf;
			const wrapper = leaf.view.viewer.child.pdfViewer;
			wrapper.pdfViewer.currentPageNumber = 29;
			const scroller = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .pdf-viewer-container")!;
			const page = document.querySelector<HTMLElement>('.workspace-leaf.mod-active .page[data-page-number="29"]')!;
			scroller.scrollTop += page.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 20;
			scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
		});
		await openToc(run.page);
		const pdfPanel = run.page.locator(".hpp-pdf-outline-panel");
		await expect(pdfPanel).toBeVisible();
		await expect(pdfPanel.locator(".commons-outline-label")).toHaveText(ALL_LABELS);
		await expect(pdfPanel.locator(".commons-outline-row.is-active .commons-outline-label")).toHaveText("S29");
		const pdfOutlineMarker = await markerStyle(run.page, ".hpp-pdf-outline-panel .commons-outline-row.is-active");
		expect(pdfOutlineMarker).not.toBeNull();
		await expect.poll(() => rowsFitLabels(run.page, ".hpp-pdf-outline-panel")).toBe(true);
		await expect.poll(() => rowsHaveNativeSpacing(run.page, ".hpp-pdf-outline-panel")).toBe(true);
		await expect.poll(() => tocIsReadable(run.page, ".hpp-pdf-outline-panel")).toBe(true);
		await expect.poll(() => labelsHaveNoButtonBubbles(run.page, ".hpp-pdf-outline-panel")).toBe(true);
		await expect.poll(() => run.page.evaluate(() => {
			const panel = document.querySelector(".hpp-pdf-outline-panel")!;
			const active = panel.querySelector(".commons-outline-row.is-active")!;
			const body = panel.querySelector(".commons-outline-body")!;
			if (!active || !body) return false;
			const activeRect = active.getBoundingClientRect();
			const bodyRect = body.getBoundingClientRect();
			return activeRect.top >= bodyRect.top - 1 && activeRect.bottom <= bodyRect.bottom + 1;
		})).toBe(true);

		await createAndOpen(run, "outline.html", htmlFixture());
		await activeToolbarSelector(run.page, "html");
		await expect(run.page.locator('.workspace-leaf.mod-active .hpp-frame[data-commons-searchable="html"]')).toBeVisible();
		const htmlControls = await controlDescriptor(run.page);
		expect(htmlControls.toggle).toMatchObject({
			icon: pdfControls.toggle!.icon, visible: true, clickable: true,
		});
		expect(htmlControls.options).toMatchObject({
			icon: pdfControls.options!.icon, visible: true, clickable: true,
		});
		expect(htmlControls.toggle?.icon).toBe(pdfControls.toggle?.icon);
		expect(htmlControls.options?.icon).toBe(pdfControls.options?.icon);
		expect(htmlControls.options?.visible).toBe(true);
		expect(htmlControls.options?.left).toBeLessThan(170);
		expect(htmlControls.toggle!.left).toBeLessThan(htmlControls.options!.left);

		const htmlMenu = await openSidebarOptions(run.page);
		expect(htmlMenu).toEqual(pdfMenu);
		await toggleFromMenu(run.page, "Thumbnails");
		const htmlThumbs = run.page.locator(".workspace-leaf.mod-active .hpp-html-thumbnails");
		await expect(htmlThumbs).toBeVisible();
		await expect(htmlThumbs.locator(".hpp-html-thumbnail-clone")).toHaveCount(1);
		await expect(htmlThumbs.locator(".hpp-html-thumbnail-viewport")).toBeVisible();
		const htmlThumbMarker = await markerStyle(run.page, ".workspace-leaf.mod-active .hpp-html-thumbnail-viewport");
		expect(htmlThumbMarker).not.toBeNull();
		await expect.poll(() => run.page.evaluate(() => {
			const clone = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-html-thumbnail-clone")!;
			const source = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!.contentDocument!;
			const doc = clone.contentDocument;
			const image = doc?.querySelector<HTMLImageElement>("img");
			if (!doc?.body?.innerText.includes("S1") || !image?.complete || image.naturalWidth <= 0) return false;
			const hero = doc.querySelector<HTMLElement>(".hero");
			const sourceHero = source.querySelector<HTMLElement>(".hero");
			return !!hero && !!sourceHero &&
				Math.abs(hero.getBoundingClientRect().height - sourceHero.getBoundingClientRect().height) <= 2 &&
				Math.abs(doc.documentElement.scrollHeight - source.documentElement.scrollHeight) <= 2;
		})).toBe(true);
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Toggle sidebar"]').click();
		await expect(htmlThumbs).toBeHidden();
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Toggle sidebar"]').click();
		await expect(htmlThumbs).toBeVisible();
		const htmlWidths = await run.page.evaluate(() => {
			const pane = document.querySelector(".workspace-leaf.mod-active .hpp-html-thumbnails")!;
			const stage = document.querySelector(".workspace-leaf.mod-active .hpp-html-thumbnail-stage")!;
			return { sidebar: pane.getBoundingClientRect().width, thumbnail: stage.getBoundingClientRect().width };
		});
		expect(Math.abs(htmlWidths.sidebar - pdfWidths.sidebar)).toBeLessThanOrEqual(2);
		expect(Math.abs(htmlWidths.thumbnail - pdfWidths.thumbnail)).toBeLessThanOrEqual(2);
		const indicatorTop = () => run.page.evaluate(() => {
			const indicator = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .hpp-html-thumbnail-viewport")!;
			return indicator.getBoundingClientRect().top;
		});
		const topBefore = await indicatorTop();
		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.contentWindow!.scrollTo(0, frame.contentDocument!.documentElement.scrollHeight);
		});
		await expect.poll(indicatorTop).toBeGreaterThan(topBefore + 2);
		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.contentWindow!.scrollTo(0, 0);
		});
		await expect.poll(indicatorTop).toBeLessThanOrEqual(topBefore + 2);
		const scrollBox = await htmlThumbs.locator(".hpp-html-thumbnail-scroll").boundingBox();
		expect(scrollBox).not.toBeNull();
		await run.page.mouse.click(scrollBox!.x + scrollBox!.width - 4, scrollBox!.y + scrollBox!.height / 2);
		expect(await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			return frame.contentWindow!.scrollY;
		})).toBe(0);
		const stageBox = await htmlThumbs.locator(".hpp-html-thumbnail-stage").boundingBox();
		expect(stageBox).not.toBeNull();
		await run.page.mouse.click(stageBox!.x + stageBox!.width / 2, stageBox!.y + stageBox!.height * 0.75);
		await expect.poll(() => run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			const max = frame.contentDocument!.documentElement.scrollHeight - frame.contentWindow!.innerHeight;
			return frame.contentWindow!.scrollY / max;
		})).toBeGreaterThan(0.4);

		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.contentWindow!.scrollTo(0, frame.contentDocument!.documentElement.scrollHeight);
		});
		await openToc(run.page);
		await expect(htmlThumbs).toBeHidden();
		const htmlPanel = run.page.locator(".workspace-leaf.mod-active .hpp-outline-panel");
		await expect(htmlPanel).toBeVisible();
		await expect(htmlPanel.locator(".commons-outline-label")).toHaveText(ALL_LABELS);
		await expect(htmlPanel.locator(".commons-outline-row.is-active .commons-outline-label")).toHaveText("S30");
		const htmlOutlineMarker = await markerStyle(run.page, ".workspace-leaf.mod-active .hpp-outline-panel .commons-outline-row.is-active");
		expect(htmlOutlineMarker).not.toBeNull();
		expect(htmlThumbMarker?.bg).toBe(pdfOutlineMarker?.bg);
		expect(htmlOutlineMarker?.bg).toBe(pdfOutlineMarker?.bg);
		for (const marker of [pdfOutlineMarker!, htmlOutlineMarker!, htmlThumbMarker!]) {
			expect(isTransparentColor(marker.borderColor) || marker.borderWidths.every((width) => width === "0px")).toBe(true);
			expect(marker.outlineStyle).toBe("none");
			expect(marker.shadow).toBe("none");
		}
		expect(isTransparentColor(pdfThumbMarker!.borderColor)).toBe(true);
		expect(pdfThumbMarker!.bg).not.toBe("rgba(0, 0, 0, 0)");
		expect(pdfThumbMarker!.bg).not.toBe(pdfOutlineMarker!.bg);
		expect(pdfThumbMarker!.outlineStyle).toBe("none");
		expect(pdfThumbMarker!.shadow).toBe("none");
		await expect.poll(() => rowsFitLabels(run.page, ".workspace-leaf.mod-active .hpp-outline-panel")).toBe(true);
		await expect.poll(() => rowsHaveNativeSpacing(run.page, ".workspace-leaf.mod-active .hpp-outline-panel")).toBe(true);
		await expect.poll(() => tocIsReadable(run.page, ".workspace-leaf.mod-active .hpp-outline-panel")).toBe(true);
		await expect.poll(() => labelsHaveNoButtonBubbles(run.page, ".workspace-leaf.mod-active .hpp-outline-panel")).toBe(true);
		await expect.poll(() => run.page.evaluate(() => {
			const panel = document.querySelector(".workspace-leaf.mod-active .hpp-outline-panel")!;
			const active = panel.querySelector(".commons-outline-row.is-active")!;
			const body = panel.querySelector(".commons-outline-body")!;
			if (!active || !body) return false;
			const activeRect = active.getBoundingClientRect();
			const bodyRect = body.getBoundingClientRect();
			return activeRect.top >= bodyRect.top - 1 && activeRect.bottom <= bodyRect.bottom + 1;
		})).toBe(true);
		await htmlPanel.locator(".commons-outline-body").evaluate((body) => { body.scrollTop = 0; });
		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			const heading = Array.from(frame.contentDocument!.querySelectorAll("h1, h2")).find((element) => element.textContent?.trim() === "S15");
			if (heading) frame.contentWindow!.scrollTo(0, heading.getBoundingClientRect().top + frame.contentWindow!.scrollY - 40);
		});
		await expect(htmlPanel.locator(".commons-outline-row.is-active .commons-outline-label")).toHaveText("S15");
		await expect.poll(() => run.page.evaluate(() => {
			const panel = document.querySelector(".workspace-leaf.mod-active .hpp-outline-panel")!;
			const active = panel.querySelector(".commons-outline-row.is-active")!;
			const body = panel.querySelector(".commons-outline-body")!;
			if (!active || !body) return false;
			const activeRect = active.getBoundingClientRect();
			const bodyRect = body.getBoundingClientRect();
			return activeRect.top >= bodyRect.top - 1 && activeRect.bottom <= bodyRect.bottom + 1;
		})).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});


const TALL_SECTIONS = Array.from({ length: 12 }, (_, index) => `<h1>Section ${index + 1}</h1><p>Content for section ${index + 1}</p><div style="height:500px"></div>`).join("");

function tallHtmlFixture(): string {
	return `<!doctype html><html><head><style>html,body{margin:0} h1,p{margin:0;font-family:sans-serif} h1{font-size:20px}</style></head><body>${TALL_SECTIONS}<div style="height:700px"></div></body></html>`;
}

test("HTML thumbnails match PDF thumbnails: scroll independently, then select a destination", async () => {
	const pdf = buildSyntheticPdf(
		Array.from({ length: 8 }, (_, index) => [{ text: `PDF page ${index + 1}`, size: 14, x: 72, y: 720 }]),
		{},
		undefined,
		842,
	);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	try {
		await createAndOpen(run, "thumbnail-scroll.pdf", Array.from(pdf));
		await activeToolbarSelector(run.page, "pdf");
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]').click();
		await toggleFromMenu(run.page, "Thumbnails");
		const pdfThumb = run.page.locator(".workspace-leaf.mod-active .pdf-thumbnail-view");
		await expect(pdfThumb).toBeVisible();
		const pdfThumbBox = await settledBox(pdfThumb);
		expect(pdfThumbBox).not.toBeNull();
		await run.page.mouse.move(pdfThumbBox!.x + pdfThumbBox!.width / 2, pdfThumbBox!.y + pdfThumbBox!.height / 2);
		await run.page.mouse.wheel(0, 300);
		await expect.poll(() => pdfThumb.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		expect(await run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.activeLeaf;
			return leaf.view.viewer.child.pdfViewer.pdfViewer.currentPageNumber;
		})).toBe(1);
		await pdfThumb.locator(".thumbnail").nth(1).click();
		await expect.poll(() => run.page.evaluate(() => {
			const app = (window as any).app;
			const leaf = app.workspace.activeLeaf;
			return leaf.view.viewer.child.pdfViewer.pdfViewer.currentPageNumber;
		})).toBe(2);

		await createAndOpen(run, "thumbnail-scroll.html", tallHtmlFixture());
		await activeToolbarSelector(run.page, "html");
		await expect(run.page.locator('.workspace-leaf.mod-active .hpp-frame[data-commons-searchable="html"]')).toBeVisible();
		await run.page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]').click();
		await toggleFromMenu(run.page, "Thumbnails");
		const htmlThumbs = run.page.locator(".workspace-leaf.mod-active .hpp-html-thumbnails");
		await expect(htmlThumbs).toBeVisible();
		const scrollBox = (await settledBox(htmlThumbs.locator(".hpp-html-thumbnail-scroll")))!;
		const state = () => run.page.evaluate(() => {
			const scroll = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .hpp-html-thumbnail-scroll")!;
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			const indicator = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .hpp-html-thumbnail-viewport")!;
			const ir = indicator.getBoundingClientRect();
			const sr = scroll.getBoundingClientRect();
			return {
				scrollTop: scroll.scrollTop,
				scrollHeight: scroll.scrollHeight,
				clientHeight: scroll.clientHeight,
				frameY: frame.contentWindow!.scrollY,
				frameMax: frame.contentDocument!.documentElement.scrollHeight - frame.contentWindow!.innerHeight,
				indicatorVisible: ir.bottom > sr.top && ir.top < sr.bottom,
			};
		});
		const initial = await state();
		expect(initial.scrollHeight).toBeGreaterThan(initial.clientHeight);
		await run.page.mouse.move(scrollBox.x + scrollBox.width / 2, scrollBox.y + scrollBox.height / 2);
		await run.page.mouse.wheel(0, 400);
		await expect.poll(async () => (await state()).scrollTop).toBeGreaterThan(0);
		const afterScroll = await state();
		expect(afterScroll.frameY).toBe(0);
		await run.page.mouse.click(scrollBox.x + scrollBox.width / 2, scrollBox.y + scrollBox.height * 0.7);
		await expect.poll(async () => (await state()).frameY).toBeGreaterThan(1000);
		const afterSelect = await state();
		expect(afterSelect.indicatorVisible).toBe(true);
		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.contentWindow!.scrollTo(0, frame.contentDocument!.documentElement.scrollHeight);
		});
		await expect.poll(async () => (await state()).indicatorVisible).toBe(true);
		const atBottom = await state();
		await run.page.mouse.move(scrollBox.x + scrollBox.width / 2, scrollBox.y + scrollBox.height / 2);
		await run.page.mouse.wheel(0, -400);
		await expect.poll(async () => (await state()).scrollTop).toBeLessThan(atBottom.scrollTop);
		const afterManualScroll = await state();
		expect(afterManualScroll.frameY).toBe(atBottom.frameY);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});

test("PDF outline follows same-page headings in both scroll directions and reveals the new active row", async () => {
	const entries = Array.from({ length: 25 }, (_, index) => ({
		title: `S8.${index + 1} Heading ${index + 1}`,
		page: Math.floor(index / 5) + 1,
		offset: { left: 54, top: 760 - (index % 5) * 140 },
	}));
	const pdf = buildSyntheticPdf(
		Array.from({ length: 6 }, (_, index) => [{ text: `PDF page ${index + 1}`, size: 14, x: 72, y: 720 }]),
		{},
		undefined,
		842,
		{ outlines: entries },
	);
	const run = await launchObsidian();
	run.page.setDefaultTimeout(20000);
	try {
		await createAndOpen(run, "outline-follow.pdf", Array.from(pdf));
		await activeToolbarSelector(run.page, "pdf");
		await openToc(run.page);
		const panel = run.page.locator(".hpp-pdf-outline-panel");
		await expect(panel).toBeVisible();
		await expect(panel.locator(".commons-outline-label").first()).toBeVisible();
		const scrollToEntry = (entry: typeof entries[number]) => run.page.evaluate(({ page, top }) => {
			const scroller = document.querySelector<HTMLElement>(".workspace-leaf.mod-active .pdf-viewer-container")!;
			const pageEl = document.querySelector<HTMLElement>(`.workspace-leaf.mod-active .page[data-page-number="${page}"]`)!;
			const scrollerRect = scroller.getBoundingClientRect();
			const pageRect = pageEl.getBoundingClientRect();
			const referenceOffset = 16;
			const localFromPageTop = ((842 - top) / 842) * pageRect.height;
			scroller.scrollTop = scroller.scrollTop + (pageRect.top - scrollerRect.top) + localFromPageTop - referenceOffset;
			scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
		}, { page: entry.page, top: entry.offset.top });
		const activeLabel = () => panel.locator(".commons-outline-row.is-active .commons-outline-label");
		const activeVisible = () => run.page.evaluate(() => {
			const panelEl = document.querySelector(".hpp-pdf-outline-panel");
			const active = panelEl?.querySelector(".commons-outline-row.is-active");
			const body = panelEl?.querySelector(".commons-outline-body");
			if (!active || !body) return false;
			const activeRect = active.getBoundingClientRect();
			const bodyRect = body.getBoundingClientRect();
			return activeRect.top >= bodyRect.top - 1 && activeRect.bottom <= bodyRect.bottom + 1;
		});
		for (const entry of entries) {
			await scrollToEntry(entry);
			await expect.poll(async () => (await activeLabel().textContent())?.trim()).toBe(entry.title);
		}
		await expect.poll(activeVisible).toBe(true);
		await panel.locator(".commons-outline-body").evaluate((body) => { body.scrollTop = 0; });
		for (const entry of [...entries].reverse()) {
			await scrollToEntry(entry);
			await expect.poll(async () => (await activeLabel().textContent())?.trim()).toBe(entry.title);
		}
		await expect.poll(activeVisible).toBe(true);
		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
