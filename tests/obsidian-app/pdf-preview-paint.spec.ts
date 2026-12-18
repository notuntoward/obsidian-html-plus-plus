import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { buildSyntheticPdf } from "./fixtures/build-synthetic-pdf";

async function paintedPixels(page: Page, points: { x: number; y: number }[]): Promise<number[][]> {
	const bytes = await page.screenshot();
	return page.evaluate(
		async ({ png, points }) => {
			const image = new Image();
			await new Promise<void>((resolve, reject) => {
				image.onload = () => resolve();
				image.onerror = () => reject(new Error("Cannot decode the painted preview"));
				image.src = `data:image/png;base64,${png}`;
			});
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			return points.map(({ x, y }) =>
				Array.from(
					context.getImageData(
						Math.round((x * image.width) / innerWidth),
						Math.round((y * image.height) / innerHeight),
						1,
						1
					).data
				).slice(0, 3)
			);
		},
		{ png: bytes.toString("base64"), points }
	);
}

for (const kind of ["selection", "annotation"] as const) {
	test(`PDF preview paint: ${kind} keeps the target color and dims other highlights`, async ({}, info) => {
		const pdf = buildSyntheticPdf(
			[
				[{ text: "FIRST PAGE", x: 72, y: 700, size: 14 }],
				[
					{ text: "TARGET PINK LINK", x: 72, y: 700, size: 14 },
					{ text: "YELLOW HIGHLIGHT", x: 72, y: 650, size: 14 },
					{ text: "GREEN HIGHLIGHT", x: 72, y: 600, size: 14 },
				],
			],
			{
				2: [
					{
						rect: [60, 638, 350, 662],
						quad: [60, 662, 350, 662, 60, 638, 350, 638],
						color: [1, 1, 0],
					},
					{
						rect: [60, 588, 350, 612],
						quad: [60, 612, 350, 612, 60, 588, 350, 588],
						color: [0, 1, 0],
					},
				],
			},
			[1, 1, 1]
		);
		const run = await launchObsidian();
		try {
			const ids = await run.page.evaluate(async (bytes): Promise<string[]> => {
				const app = (window as any).app;
				await app.vault.createBinary("paint.pdf", Uint8Array.from(bytes).buffer);
				const leaf = app.workspace.getLeaf("tab");
				await leaf.openFile(app.vault.getFileByPath("paint.pdf"), {
					eState: { subpath: "#page=2" },
				});
				const annotations = await (
					await leaf.view.viewer.child.pdfViewer.pdfDocument.getPage(2)
				).getAnnotations();
				return annotations.map((item: { id: string }) => item.id);
			}, Array.from(pdf));
			await expect(run.page.locator(`section[data-annotation-id="${ids[0]}"]`)).toBeVisible();
			const sourcePoints = await run.page.evaluate(
				(ids) =>
					ids.map((id) => {
						const rect = document
							.querySelector(`section[data-annotation-id="${id}"]`)!
							.getBoundingClientRect();
						return { x: rect.right - 10, y: (rect.top + rect.bottom) / 2 };
					}),
				ids
			);
			const native = await paintedPixels(run.page, sourcePoints);
			await run.page.evaluate(
				async ({ kind, id }) => {
					const app = (window as any).app;
					const target =
						kind === "selection" ? "selection=0,0,0,16&color=pink" : `annotation=${id}`;
					const note = await app.vault.create(
						"Paint.md",
						`[[paint.pdf#page=2&${target}|Preview target]]`
					);
					const leaf = app.workspace.getLeaf("tab");
					await leaf.openFile(note, { state: { mode: "preview" } });
					app.workspace.setActiveLeaf(leaf, { focus: true });
				},
				{ kind, id: ids[0] }
			);
			await run.page.locator(".markdown-preview-view a.internal-link").hover();
			await run.page.keyboard.down("Control");
			const popup = run.page.locator(".popover.hover-popover.commons-pdf-preview-enhanced");
			await expect(popup.locator(".commons-target-outline")).toHaveCount(1, {
				timeout: 15000,
			});
			const points = await popup.evaluate(
				(root, { kind, ids }) => {
					const point = (id: string) => {
						const rect = root
							.querySelector(`section[data-annotation-id="${id}"]`)!
							.getBoundingClientRect();
						return { x: rect.right - 10, y: (rect.top + rect.bottom) / 2 };
					};
					const target = Array.from(root.querySelectorAll(".textLayer span")).find(
						(el) => el.textContent === "TARGET PINK LINK"
					)!;
					const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
					let text = walker.nextNode();
					while (text && !text.textContent?.length) text = walker.nextNode();
					if (!text) throw new Error("Missing target text geometry");
					const range = document.createRange();
					range.setStart(text, 6);
					range.setEnd(text, 7);
					const gap = range.getBoundingClientRect();
					return [
						kind === "selection"
							? { x: (gap.left + gap.right) / 2, y: gap.bottom - 2 }
							: point(ids[0]),
						point(ids[1]),
					];
				},
				{ kind, ids }
			);
			const pixels = await paintedPixels(run.page, points);
			await popup.screenshot({ path: info.outputPath(`${kind}-paint.png`) });
			if (kind === "selection") {
				expect(pixels[0][0] - pixels[0][1], JSON.stringify(pixels)).toBeGreaterThan(6);
				expect(Math.abs(pixels[0][1] - pixels[0][2]), JSON.stringify(pixels)).toBeLessThan(
					4
				);
			} else {
				for (let channel = 0; channel < 3; channel++)
					expect(
						Math.abs(pixels[0][channel] - native[0][channel]),
						JSON.stringify({ native, pixels })
					).toBeLessThanOrEqual(4);
			}
			const chroma = (rgb: number[]) => Math.max(...rgb) - Math.min(...rgb);
			expect(chroma(native[1])).toBeGreaterThan(30);
			expect(chroma(pixels[1]), JSON.stringify({ native, pixels })).toBeLessThan(
				chroma(native[1]) * 0.4 + 4
			);
		} finally {
			await run.close();
		}
		expect(run.errors).toEqual([]);
	});
}
