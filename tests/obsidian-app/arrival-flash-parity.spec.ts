import { expect, test, type Page } from "@playwright/test";
import { encodeInkLines, inkStrokePathData } from "commons/ink";
import { applyPdfInkOps, createPdfHighlight } from "commons/pdf/direct-edit";
import { launchObsidian } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

// Opening an annotation link from Markdown must flash the same way in HTML and
// PDF: the shared commons arrival flash (outline plus yellow fill that holds,
// fades and is removed), for every annotation type each format supports.

type Surface = "html" | "pdf";
type Target =
	| { kind: "selector"; selector: string }
	| { kind: "svg-path"; selector: string }
	| { kind: "text"; text: string }
	| { kind: "pdf-rect"; rect: [number, number, number, number] };
interface Case { surface: Surface; type: string; link: string; target: Target }

const INK_LINES = [[{ x: 0, y: -24 }, { x: 60, y: -40 }, { x: 120, y: -24 }, { x: 180, y: -40 }]];

function htmlFixture(): string {
	const filler = (label: string) => Array.from({ length: 40 }, (_, i) => `<p>${label} filler paragraph ${i + 1} keeps the next target off the first screen.</p>`).join("");
	const path = inkStrokePathData({ lines: INK_LINES, width: 4 });
	const ink = `<svg xmlns="http://www.w3.org/2000/svg" class="hpp-ink" overflow="visible" aria-hidden="true" data-hpp-ink-id="flashink1" data-hpp-ink-color="#000000" data-hpp-ink-width="4" data-hpp-ink-layout-width="600" data-hpp-ink-points="${encodeInkLines(INK_LINES)}" style="position:absolute;display:block;width:1px;height:1px;overflow:visible;pointer-events:none;transform-origin:0 0"><path d="${path}" fill="#000000"/></svg>`;
	return `<!doctype html><html><head><style>body{margin:0;padding:12px;width:600px;font:16px serif;background:#fff;color:#000}#panel{position:relative;width:160px;height:80px;background:#fff}</style></head><body>
${filler("Top")}
<p>Before <mark class="single-file-highlight" data-singlefile-highlight-id="flashhl1" style="background:rgb(170,210,255)">HTML HIGHLIGHT TARGET</mark> after.</p>
${filler("Middle")}
<p>Quote prefix <span id="quote-target">CENTER QUOTE TARGET</span> quote suffix</p>
${filler("Lower")}
<p id="ink-anchor" data-hpp-ink-anchor="hpp-ink-anchor-1" style="padding-top:60px">INK FLASH TARGET${ink}</p>
${filler("Area")}
<section id="panel" class="hpp-area-anchor" data-hpp-area-anchor-id="anchor">AREA TARGET</section><template class="hpp-area-marker hpp-area-color-yellow" data-hpp-area-id="1" data-hpp-area-anchor="anchor" data-hpp-area-rect="0,0,160,80" data-hpp-area-width="600" data-hpp-area-color="yellow"></template>
${filler("Bottom")}
</body></html>`;
}

async function pdfFixture(): Promise<{ bytes: Uint8Array; highlightId: string; inkId: string }> {
	const base = buildSyntheticPdf([
		[{ text: "PAGE ONE", size: 16, x: 72, y: 700 }],
		[
			{ text: "PDF HIGHLIGHT TARGET", size: 16, x: 100, y: 700 },
			{ text: "PDF QUOTE TARGET", size: 16, x: 100, y: 600 },
			{ text: "PDF INK TARGET", size: 16, x: 100, y: 500 },
			{ text: "PDF RECT TARGET", size: 16, x: 100, y: 350 },
		],
		[{ text: "PAGE THREE", size: 16, x: 72, y: 700 }],
	]);
	const highlight = await createPdfHighlight(base, {
		page: 2,
		rect: [95, 694, 300, 718],
		quads: [95, 718, 300, 718, 95, 694, 300, 694],
		selectedText: "PDF HIGHLIGHT TARGET",
		contents: "",
		color: [0.6, 0.8, 1],
	});
	const ink = await applyPdfInkOps(highlight.bytes, [{ kind: "add", strokes: [
		{ key: "ink", page: 2, lines: [[{ x: 100, y: 525 }, { x: 160, y: 540 }, { x: 220, y: 525 }, { x: 280, y: 540 }]], color: [0, 0, 0], width: 3 },
	] }]);
	return { bytes: ink.bytes, highlightId: highlight.id, inkId: ink.ids.ink };
}

function cases(highlightId: string, inkId: string): Case[] {
	return [
		{ surface: "html", type: "highlight", link: "flash.html#hl=flashhl1", target: { kind: "selector", selector: '[data-singlefile-highlight-id="flashhl1"]' } },
		{ surface: "html", type: "quote", link: `flash.html#${new URLSearchParams({ q: "CENTER QUOTE TARGET", p: "Quote prefix ", s: " quote suffix" })}`, target: { kind: "selector", selector: "#quote-target" } },
		{ surface: "html", type: "ink", link: "flash.html#ink=flashink1", target: { kind: "svg-path", selector: 'svg[data-hpp-ink-id="flashink1"] path' } },
		{ surface: "html", type: "area", link: "flash.html#area=1&v=1&anchor=anchor&rect=0%2C0%2C160%2C80&width=600&color=yellow", target: { kind: "selector", selector: "[data-hpp-area-overlay]" } },
		{ surface: "pdf", type: "highlight", link: `flash.pdf#page=2&annotation=${highlightId}`, target: { kind: "selector", selector: `section[data-annotation-id="${highlightId}"]` } },
		{ surface: "pdf", type: "quote", link: "flash.pdf#page=2&selection=1,0,1,16", target: { kind: "text", text: "PDF QUOTE TARGET" } },
		{ surface: "pdf", type: "ink", link: `flash.pdf#page=2&annotation=${inkId}`, target: { kind: "selector", selector: `section[data-annotation-id="${inkId}"]` } },
		{ surface: "pdf", type: "area", link: "flash.pdf#page=2&rect=90,330,320,380", target: { kind: "pdf-rect", rect: [90, 330, 320, 380] } },
	];
}

async function openNote(page: Page): Promise<void> {
	await page.evaluate(async () => {
		const app = (window as any).app;
		const roots: any[] = [];
		app.workspace.iterateRootLeaves((candidate: any) => { roots.push(candidate); });
		for (const extra of roots.slice(1)) extra.detach();
		const leaf = roots[0] ?? app.workspace.getLeaf(false);
		await leaf.openFile(app.vault.getFileByPath("Flash.md"), { state: { mode: "preview" } });
		await leaf.setViewState({ type: "markdown", state: { file: "Flash.md", mode: "preview", source: false } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	});
}

/** Pauses the arrival flash and reads its shared contract; all boxes are main-window client coordinates. */
function readFlash(page: Page, surface: Surface, target: Target, at: "peak" | "hold" | "end" | "inspect") {
	return page.evaluate(({ surface, target, at }) => {
		const leaf = (window as any).app.workspace.activeLeaf;
		const frame: HTMLIFrameElement | undefined = surface === "html" ? leaf?.view?.frame : undefined;
		const doc: Document | null | undefined = surface === "html" ? frame?.contentDocument : leaf?.containerEl?.ownerDocument;
		const scope: ParentNode | null | undefined = surface === "html" ? doc : leaf?.containerEl;
		if (!doc || !scope) return { error: "no target document" };
		const frameBox = frame?.getBoundingClientRect();
		const dx = frameBox ? frameBox.left + frame!.clientLeft : 0;
		const dy = frameBox ? frameBox.top + frame!.clientTop : 0;
		const flashes = Array.from(scope.querySelectorAll<SVGSVGElement>(".commons-link-flash"));
		if (flashes.length !== 1) return { error: `flash count ${flashes.length}` };
		const flash = flashes[0];
		const animation = flash.getAnimations()[0];
		if (!animation) return { error: "flash has no animation" };
		animation.pause();
		const duration = Number(animation.effect!.getComputedTiming().endTime);
		animation.currentTime = at === "end" ? duration - 1 : at === "hold" ? duration * 0.6 : 100;
		const view = doc.defaultView!;
		const path = flash.querySelector<SVGPathElement>("path.commons-target-outline");
		if (!path) return { error: "flash has no outline path" };
		const outline = path.getBoundingClientRect();
		const union = (rects: DOMRect[]) => {
			const live = rects.filter((rect) => rect.width > 0 && rect.height > 0);
			if (!live.length) return null;
			return {
				left: Math.min(...live.map((rect) => rect.left)), top: Math.min(...live.map((rect) => rect.top)),
				right: Math.max(...live.map((rect) => rect.right)), bottom: Math.max(...live.map((rect) => rect.bottom)),
			};
		};
		let box: { left: number; top: number; right: number; bottom: number } | null = null;
		if (target.kind === "selector" || target.kind === "svg-path") {
			box = union(Array.from(scope.querySelectorAll(target.selector)).flatMap((element) => Array.from(element.getClientRects())));
		} else if (target.kind === "text") {
			box = union(Array.from(scope.querySelectorAll<HTMLElement>(".textLayer span"))
				.filter((span) => span.textContent?.includes(target.text)).flatMap((span) => {
					const range = doc.createRange();
					range.selectNodeContents(span);
					return Array.from(range.getClientRects());
				}));
		} else {
			const pageEl = path.closest(".page")!.getBoundingClientRect();
			const [x1, y1, x2, y2] = target.rect;
			box = {
				left: pageEl.left + pageEl.width * x1 / 595, right: pageEl.left + pageEl.width * x2 / 595,
				top: pageEl.top + pageEl.height * (842 - y2) / 842, bottom: pageEl.top + pageEl.height * (842 - y1) / 842,
			};
		}
		if (!box) return { error: "target not found" };
		const shift = (b: { left: number; top: number; right: number; bottom: number }) => ({ left: b.left + dx, top: b.top + dy, right: b.right + dx, bottom: b.bottom + dy });
		return {
			duration,
			opacity: Number(view.getComputedStyle(flash).opacity),
			fill: view.getComputedStyle(path).fill,
			outline: shift({ left: outline.left, top: outline.top, right: outline.right, bottom: outline.bottom }),
			target: shift(box),
			viewport: (() => {
				const visible = (frame ?? leaf.containerEl.querySelector(".view-content") ?? leaf.containerEl).getBoundingClientRect();
				return { left: visible.left, top: visible.top, right: visible.right, bottom: visible.bottom };
			})(),
		};
	}, { surface, target, at });
}

async function painted(page: Page, clip: { x: number; y: number; width: number; height: number }, peak: Buffer, faded: Buffer): Promise<number> {
	return page.evaluate(async ({ peak, faded, width, height }) => {
		const decode = async (data: string) => {
			const image = new Image();
			image.src = `data:image/png;base64,${data}`;
			await image.decode();
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0, width, height);
			return context.getImageData(0, 0, width, height).data;
		};
		const a = await decode(peak);
		const b = await decode(faded);
		let changed = 0;
		for (let i = 0; i < a.length; i += 4) {
			if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 40) changed++;
		}
		return changed / (a.length / 4);
	}, { peak: peak.toString("base64"), faded: faded.toString("base64"), width: Math.round(clip.width), height: Math.round(clip.height) });
}

test("Markdown arrival flashes match between HTML and PDF for every annotation type", async () => {
	test.setTimeout(300_000);
	const pdf = await pdfFixture();
	const all = cases(pdf.highlightId, pdf.inkId);
	const run = await launchObsidian();
	const { page } = run;
	const failures: string[] = [];
	try {
		await page.evaluate(async ({ bytes, html, links }) => {
			const app = (window as any).app;
			await app.vault.createBinary("flash.pdf", Uint8Array.from(bytes).buffer);
			await app.vault.create("flash.html", html);
			await app.vault.create("Flash.md", "# flashes\n\n" + links.map((link, i) => `- [[${link}|Target ${i}]]`).join("\n") + "\n");
		}, { bytes: Array.from(pdf.bytes), html: htmlFixture(), links: all.map((item) => item.link) });
		for (const [index, item] of all.entries()) {
			const name = `${item.surface} ${item.type}`;
			console.log(`arrival flash case: ${name}`);
			await openNote(page);
			const link = page.locator(".workspace-leaf.mod-active .markdown-preview-view a.internal-link", { hasText: new RegExp(`^Target ${index}$`) });
			await link.scrollIntoViewIfNeeded({ timeout: 10000 });
			await link.click({ timeout: 10000 });
			let peak = { error: "never sampled" } as Awaited<ReturnType<typeof readFlash>>;
			await expect.poll(async () => {
				peak = await readFlash(page, item.surface, item.target, "peak");
				return "error" in peak ? peak.error : "ok";
			}, { timeout: 10000, message: `${name}: arrival shows the shared commons flash` }).toBe("ok").catch((error) => {
				failures.push(`${name}: ${"error" in peak ? peak.error : String(error)}`);
			});
			if ("error" in peak) continue;
			const hold = await readFlash(page, item.surface, item.target, "hold");
			const end = await readFlash(page, item.surface, item.target, "end");
			if ("error" in hold || "error" in end) {
				failures.push(`${name}: flash vanished while sampled`);
				continue;
			}
			const problems: string[] = [];
			if (Math.abs(peak.duration - 2000) > 1) problems.push(`duration ${peak.duration}`);
			if (peak.opacity < 0.95 || hold.opacity < 0.95) problems.push(`does not hold (peak ${peak.opacity}, hold ${hold.opacity})`);
			if (end.opacity > 0.1) problems.push(`does not fade (end ${end.opacity})`);
			if (peak.fill.replace(/\s/g, "") !== "rgba(255,208,0,0.35)") problems.push(`fill ${peak.fill}`);
			const o = peak.outline;
			const t = peak.target;
			// pdf.js text-layer spans pad glyphs with line spacing; the PDF outline follows the glyph box inside it.
			const inset = item.target.kind === "text" ? Math.max(2, (t.bottom - t.top) * 0.2) : 2;
			if (o.left > t.left + 2 || o.top > t.top + inset || o.right < t.right - 2 || o.bottom < t.bottom - inset) {
				problems.push(`outline ${JSON.stringify(o)} does not enclose target ${JSON.stringify(t)}`);
			}
			// Sample only the part of the flash inside the scrolled viewport; pixels outside the frame cannot show it.
			const v = peak.viewport;
			const left = Math.max(o.left - 2, v.left);
			const top = Math.max(o.top - 2, v.top);
			const clip = { x: left, y: top, width: Math.max(4, Math.min(o.right + 2, v.right) - left), height: Math.max(4, Math.min(o.bottom + 2, v.bottom) - top) };
			await readFlash(page, item.surface, item.target, "peak");
			const peakShot = await page.screenshot({ clip });
			await readFlash(page, item.surface, item.target, "end");
			const fadedShot = await page.screenshot({ clip });
			const ratio = await painted(page, clip, peakShot, fadedShot);
			if (ratio < 0.2) problems.push(`peak flash barely visible (${(ratio * 100).toFixed(1)}% of pixels change)`);
			const removed = await page.evaluate(({ surface }) => {
				const leaf = (window as any).app.workspace.activeLeaf;
				const scope: ParentNode | null | undefined = surface === "html" ? leaf?.view?.frame?.contentDocument : leaf?.containerEl;
				const flash = scope?.querySelector<SVGSVGElement>(".commons-link-flash");
				flash?.getAnimations()[0]?.finish();
				return new Promise<boolean>((resolve) => setTimeout(() => resolve(!scope?.querySelector(".commons-link-flash")), 100));
			}, { surface: item.surface });
			if (!removed) problems.push("flash not removed after it finishes");
			if (problems.length) failures.push(`${name}: ${problems.join("; ")}`);
		}
		expect(failures, failures.join("\n")).toEqual([]);
	} finally {
		await run.close();
	}
});
