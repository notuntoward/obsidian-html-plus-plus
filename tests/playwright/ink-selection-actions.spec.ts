import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";
import { INK_PENS } from "commons/ink";
import { decodePngPixel } from "../obsidian-app/screen-pixels";

const fixture = buildSync({
	stdin: {
		resolveDir: path.resolve("src/view"), loader: "ts",
		contents: `
			import { createInkSelectionBar } from "./ink-toolbar";
			import { Menu } from "obsidian";
			Object.assign(HTMLElement.prototype, { show() { this.style.display = ""; } });
			Object.assign(Menu.prototype, { hide() {} });
			const events = [];
			const bar = createInkSelectionBar(document, {
				onColor: name => events.push("color:" + name),
				onCopyLink: async preset => { events.push("copy:" + (preset ?? "default")); return true; },
				onDelete: () => events.push("delete"),
				onDeselect: () => { events.push("clear"); bar.hide(); },
				onSelectStrokes: () => events.push("select"),
				settings: { linkTemplate: "{{link}}", linkTemplatePreset: "inline" },
				annotationActions: async () => ({
					noteLabel: "Add note", note: () => events.push("note"),
					linkingNotes: [{ path: "Ink refs.md", label: "Ink refs.md", open: () => events.push("linked") }],
				}),
			});
			window.inkPopupFixture = {
				events,
				show: () => bar.show({ left: innerWidth - 30, top: innerHeight - 15, right: innerWidth - 10, bottom: innerHeight - 5 }),
				preset: () => {
					const item = Menu.last?.items.find(item => item.title === "Link only");
					if (!item) throw new Error("Missing actual copy preset menu item");
					item.click();
				},
				close: () => bar.destroy(),
			};
			window.inkPopupFixture.show();
		`,
	},
	bundle: true, write: false, format: "iife", platform: "browser",
	alias: { obsidian: path.resolve("tests/__mocks__/obsidian.ts") },
}).outputFiles[0].text;

interface PopupFixture {
	events: string[];
	show(): void;
	preset(): void;
	close(): void;
}

declare global {
	interface Window {
		inkPopupFixture?: PopupFixture;
	}
}

for (const width of [320, 768]) {
	for (const theme of ["light", "dark"]) {
		test(`shared ink popup remains complete and tappable at ${width}px in ${theme}`, async ({ page }, testInfo) => {
			await page.setViewportSize({ width, height: 600 });
			await page.setContent(`<body class="theme-${theme}"><style>
				body { margin: 0; background: ${theme === "dark" ? "#222" : "#fff"};
					--background-primary: ${theme === "dark" ? "#222" : "#fff"};
					--text-normal: ${theme === "dark" ? "#eee" : "#111"};
					--background-modifier-border: #888; --background-modifier-hover: #8883;
					--text-muted: #888; --text-error: #c22; --radius-m: 6px; --radius-s: 4px; }
			</style></body>`);
			await page.addStyleTag({ content: readFileSync("styles.css", "utf8") });
			const session = await page.context().newCDPSession(page);
			try {
				await session.send("Emulation.setTouchEmulationEnabled", { enabled: true });
				expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
				await page.addScriptTag({ content: fixture });
				const popup = page.locator(".hpp-ink-selection-bar");
				await expect(popup.getByRole("button", { name: "Add note", exact: true })).toBeVisible();
				const colorButtons = popup.locator("[data-ink-color]");
				await expect(colorButtons).toHaveCount(INK_PENS.length);
				expect(await colorButtons.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-ink-color"))))
					.toEqual(INK_PENS.map((pen) => pen.name));
				await expect(popup.getByRole("button", { name: "Select strokes", exact: true })).toBeVisible();
				await expect(popup.getByRole("button", { name: "Copy link as", exact: true })).toBeVisible();
				await expect(popup.locator('[data-action="linked-note"]')).toBeVisible();
				const boxes = await popup.locator("button").evaluateAll((buttons) => buttons.map((button) => {
					const r = button.getBoundingClientRect();
					return { label: button.getAttribute("aria-label"), x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
				}));
				for (const box of boxes) {
					expect(box.width, `${box.label} touch width`).toBeGreaterThanOrEqual(44);
					expect(box.height, `${box.label} touch height`).toBeGreaterThanOrEqual(44);
					expect(box.x, `${box.label} left`).toBeGreaterThanOrEqual(0);
					expect(box.right, `${box.label} right`).toBeLessThanOrEqual(width);
					expect(box.y, `${box.label} top`).toBeGreaterThanOrEqual(0);
					expect(box.bottom, `${box.label} bottom`).toBeLessThanOrEqual(600);
				}
				const png = await page.screenshot({ path: testInfo.outputPath("ink-popup.png") });
				for (const pen of INK_PENS) {
					const bounds = await popup.locator(`[data-ink-color="${pen.name}"]`).boundingBox();
					if (!bounds) throw new Error(`Missing painted ${pen.name} ink control`);
					const expected = [1, 3, 5].map((start) => Number.parseInt(pen.hex.slice(start, start + 2), 16));
					expect(decodePngPixel(png, Math.floor(bounds.x + bounds.width / 2), Math.floor(bounds.y + bounds.height / 2)),
						`${pen.name} swatch must paint its actual ink color, not a transparent toolbar button`)
						.toEqual(expected);
				}
				await popup.getByRole("button", { name: "Recolor ink blue", exact: true }).click();
				await popup.getByRole("button", { name: "Add note", exact: true }).click();
				await popup.locator('[data-action="linked-note"]').click();
				await popup.getByRole("button", { name: "Select strokes", exact: true }).click();
				await popup.getByRole("button", { name: "Copy link as", exact: true }).click();
				await page.evaluate(() => {
					if (!window.inkPopupFixture) throw new Error("The shared ink popup fixture was not loaded.");
					window.inkPopupFixture.preset();
				});
				await expect(popup).toBeHidden();
				await page.evaluate(() => window.inkPopupFixture?.show());
				await popup.getByRole("button", { name: "Clear selection", exact: true }).click();
				expect(await page.evaluate(() => {
					if (!window.inkPopupFixture) throw new Error("The shared ink popup fixture was not loaded.");
					return window.inkPopupFixture.events;
				}))
					.toEqual(["color:blue", "note", "linked", "select", "copy:destination", "clear"]);
				await expect(popup).toBeHidden();
			} finally {
				await page.evaluate(() => window.inkPopupFixture?.close());
				await session.detach();
			}
		});
	}
}
