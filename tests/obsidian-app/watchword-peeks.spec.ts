import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { declineTranscriptRepair } from "./watchword";

// Watchword is a sibling checkout; its runtime files are linked only into the disposable vault.
const WATCHWORD_REPO = "C:/Users/scott/repos/obsidian-watchword";
const VIDEO = "dQw4w9WgXcQ";
const SHOT = "Peek Test @2m05s.png";
// 1x1 transparent PNG so Obsidian's image preview has real pixels to show.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function noteText(): string {
	const cues: string[] = [];
	for (let t = 0; t <= 600; t += 10) {
		const m = Math.floor(t / 60);
		const s = String(t % 60).padStart(2, "0");
		cues.push(`[${m}:${s}](https://youtu.be/${VIDEO}?t=${t}) cue at ${t} seconds`);
	}
	return [
		"# Video note",
		"",
		`- [2:05](https://youtu.be/${VIDEO}?t=125):`,
		`  ![[${SHOT}]]`,
		"",
		`Bare timestamp: https://youtu.be/${VIDEO}?t=300 here`,
		"",
		"## Transcript",
		"",
		...cues,
		"",
	].join("\n");
}

async function seedVault(page: Page): Promise<void> {
	await page.evaluate(async ({ png, shot, text }) => {
		const app = Reflect.get(window, "app");
		const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
		await app.vault.createBinary(shot, bytes.buffer);
		await app.vault.create("Peek Test.md", text);
	}, { png: PNG, shot: SHOT, text: noteText() });
	await declineTranscriptRepair(page, "Peek Test.md");
}

async function openNoteWithCaret(page: Page, needle: string, offset: number): Promise<void> {
	await page.evaluate(async ({ needle, offset }) => {
		const app = Reflect.get(window, "app");
		const file = app.vault.getFileByPath("Peek Test.md");
		const leaf = app.workspace.getLeaf("tab");
		await leaf.openFile(file, { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const index = editor.getValue().indexOf(needle);
		if (index < 0) throw new Error(`missing ${needle}`);
		editor.setCursor(editor.offsetToPos(index + offset));
		editor.focus();
	}, { needle, offset });
	await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
	// A layout change during a Ctrl hold cancels the peek, and opening the note fires one; let it settle first.
	await page.waitForTimeout(500);
}

async function videoLeafCount(page: Page): Promise<number> {
	return page.evaluate(() => Reflect.get(window, "app").workspace.getLeavesOfType("perplexity-saver-video").length);
}

async function mockYouTube(page: Page): Promise<void> {
	await page.route("https://www.youtube.com/embed/**", (route) => route.fulfill({
		contentType: "text/html",
		body: `<!doctype html><html data-seconds="0" data-playing="false"><body><script>
			let ready = false, requested = false, id, seconds = 0, state = -1;
			const reply = (event, info) => parent.postMessage(JSON.stringify({ event, id, info }), "*");
			addEventListener("message", event => {
				let message; try { message = JSON.parse(event.data); } catch { return; }
				if (message.event === "listening" && !requested) {
					requested = true; id = message.id;
					setTimeout(() => { ready = true; reply("onReady"); }, 500);
				}
				if (!ready || message.event !== "command") return;
				if (message.func === "seekTo") seconds = message.args[0];
				if (message.func === "playVideo") state = 1;
				if (message.func === "pauseVideo") state = 2;
				document.documentElement.dataset.seconds = String(seconds);
				document.documentElement.dataset.playing = String(state === 1);
				reply("infoDelivery", { currentTime: seconds, playerState: state, duration: 600 });
			});
		</script></body></html>`,
	}));
}

async function expectPlayback(page: Page, seconds: number): Promise<void> {
	const player = page.frameLocator(".perplexity-saver-video-iframe").locator("html");
	await expect(player, "player actually seeks to the paired timestamp").toHaveAttribute("data-seconds", String(seconds), { timeout: 10000 });
	await expect(player, "player actually receives the play command").toHaveAttribute("data-playing", "true");
}

test("timestamp peek: excerpt, pin, scroll, Enter opens the player, no network before Enter", async () => {
	const run = await launchObsidian({ watchwordRepo: WATCHWORD_REPO });
	const page = run.page;
	const videoRequests: string[] = [];
	let openAllowed = false;
	page.on("request", (req) => {
		if (/youtube\.com|youtu\.be|googlevideo\.com/.test(req.url()) && !openAllowed) videoRequests.push(req.url());
	});
	try {
		await mockYouTube(page);
		await page.evaluate(async () => {
			await Reflect.get(window, "app").plugins.disablePluginAndSave("html-plus-plus");
		});
		await seedVault(page);
		await openNoteWithCaret(page, "2:05", 2);

		await page.keyboard.down("Control");
		const popover = page.locator(".watchword-peek");
		await expect(popover).toBeVisible({ timeout: 4000 });
		expect(videoRequests, `requests during peek: ${videoRequests.join(", ")}`).toEqual([]);
		await expect(popover.locator(".watchword-peek-cue.is-active")).toContainText("cue at 120 seconds");
		await expect(popover.locator(".watchword-peek-image")).toHaveCount(1);
		await expect.poll(() => popover.locator(".watchword-peek-cue.is-active").evaluate((cue) => {
			const transcript = cue.closest(".watchword-peek-transcript")!;
			const row = cue.getBoundingClientRect();
			const box = transcript.getBoundingClientRect();
			return row.top >= box.top && row.bottom <= box.bottom;
		}), { message: "active cue stays visible after the paired screenshot loads" }).toBe(true);

		await page.keyboard.press("Control+Enter");
		const hint = popover.locator(".commons-peek-header .commons-peek-hint-inline");
		await expect(hint).toBeVisible({ timeout: 2000 });
		const hintBox = await hint.boundingBox();
		const popoverBox = await popover.boundingBox();
		expect(hintBox!.x).toBeGreaterThan(popoverBox!.x + popoverBox!.width / 2);

		const transcript = popover.locator(".watchword-peek-transcript");
		const scrollTop = () => transcript.evaluate((el) => (el as HTMLElement).scrollTop);
		const pinned = await scrollTop();
		await page.keyboard.press("Control+P");
		await expect.poll(scrollTop).toBeLessThan(pinned);

		openAllowed = true;
		await page.keyboard.press("Enter");
		await expect(popover).toHaveCount(0);
		await expect.poll(() => videoLeafCount(page), { timeout: 10_000 }).toBeGreaterThan(0);
		await expectPlayback(page, 125);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("screenshot peek: native image preview, pin, Enter opens the paired timestamp", async () => {
	const run = await launchObsidian({ watchwordRepo: WATCHWORD_REPO });
	const page = run.page;
	try {
		await mockYouTube(page);
		await page.evaluate(async () => {
			await Reflect.get(window, "app").plugins.disablePluginAndSave("html-plus-plus");
		});
		await seedVault(page);
		await openNoteWithCaret(page, `![[${SHOT}]]`, 4);

		await page.keyboard.down("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect(popover.locator("img").first()).toBeVisible({ timeout: 4000 });
		await page.keyboard.press("Control+Enter");
		await expect(popover.locator(":scope > .commons-peek-hint")).toBeVisible({ timeout: 2000 });
		await page.keyboard.up("Control");

		await page.keyboard.press("Enter");
		await expect.poll(() => videoLeafCount(page), { timeout: 10_000 }).toBeGreaterThan(0);
		await expectPlayback(page, 125);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});

test("bare timestamp peek: a plain YouTube URL with a time shows the excerpt and dismisses when Ctrl is released", async () => {
	const run = await launchObsidian({ watchwordRepo: WATCHWORD_REPO });
	const page = run.page;
	try {
		await page.evaluate(async () => {
			await Reflect.get(window, "app").plugins.disablePluginAndSave("html-plus-plus");
		});
		await seedVault(page);
		await openNoteWithCaret(page, "Bare timestamp: https://", 25);

		await page.keyboard.down("Control");
		const popover = page.locator(".watchword-peek");
		await expect(popover).toBeVisible({ timeout: 4000 });
		await expect(popover.locator(".watchword-peek-cue.is-active")).toContainText("cue at 300 seconds");
		await page.keyboard.up("Control");
		await expect(popover).toHaveCount(0);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await page.keyboard.up("Control").catch(() => undefined);
		await run.close();
	}
});
