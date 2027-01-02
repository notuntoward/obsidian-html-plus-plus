import { expect, test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { cancelTranscriptRepair, declineTranscriptRepair } from "./watchword";

// Sibling checkouts are linked only into the disposable vault; no real vault or profile is used.
const EMACS_REPO = "C:/Users/scott/repos/obsidian-emacs-text-editor";
const STEADY_LINKS_REPO = "C:/Users/scott/repos/obsidian-steady-links";
const WATCHWORD_REPO = "C:/Users/scott/repos/obsidian-watchword";
const HPP_ID = "html-plus-plus";
const STEADY_ID = "steady-links";
const WATCHWORD_ID = "watchword";
const NOTE = "Matrix.md";
const VIDEO = "dQw4w9WgXcQ";
const SHOT = "Matrix @2m05s.png";
const ANNOTATION = "[[Snapshot.html#hl=1|This domain]]";
// 1x1 transparent PNG so Obsidian's image preview has real pixels to show.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const PROBES = {
	annotation: { needle: ANNOTATION, offset: 4 },
	wikilink: { needle: "[[Long Target]]", offset: 4 },
	timestamp: { needle: "[2:05]", offset: 2 },
	bare: { needle: "Bare timestamp: https://", offset: 25 },
	screenshot: { needle: `![[${SHOT}]]`, offset: 4 },
} as const;
type ProbeName = keyof typeof PROBES;
type Kind = "hpp-html" | "hpp-markdown" | "native-markdown" | "native-image" | "watchword";
type Hit = { kind: Kind; priority: number };
type Expectation = Hit | null;

const HPP_ANNOTATION: Hit = { kind: "hpp-html", priority: -10 };
const HPP_MARKDOWN: Hit = { kind: "hpp-markdown", priority: 10 };
const STEADY_MARKDOWN: Hit = { kind: "native-markdown", priority: 0 };
const WATCHWORD_TIMESTAMP: Hit = { kind: "watchword", priority: 0 };
const WATCHWORD_IMAGE: Hit = { kind: "native-image", priority: 0 };
const NONE: Expectation = null;

interface Combo {
	name: string;
	hpp: boolean;
	steady: boolean;
	watchword: boolean;
	emacs: boolean;
	providers: number[];
	/** Probes listed here are checked; omitted probes belong to another provider set. */
	expect: Partial<Record<ProbeName, Expectation>>;
}

const COMBOS: Combo[] = [
	{ name: "HPP alone", hpp: true, steady: false, watchword: false, emacs: false, providers: [-10, -5, -5, 0, 10],
		expect: { annotation: HPP_ANNOTATION, wikilink: HPP_MARKDOWN, timestamp: NONE, bare: NONE, screenshot: NONE } },
	{ name: "Steady Links alone", hpp: false, steady: true, watchword: false, emacs: false, providers: [0, 0],
		expect: { wikilink: STEADY_MARKDOWN, timestamp: NONE, bare: NONE, screenshot: NONE } },
	{ name: "Watchword alone", hpp: false, steady: false, watchword: true, emacs: false, providers: [0, 0],
		expect: { wikilink: NONE, timestamp: WATCHWORD_TIMESTAMP, bare: WATCHWORD_TIMESTAMP, screenshot: WATCHWORD_IMAGE } },
	{ name: "HPP + Steady Links", hpp: true, steady: true, watchword: false, emacs: true, providers: [-10, -5, -5, 0, 0, 10],
		expect: { annotation: HPP_ANNOTATION, wikilink: STEADY_MARKDOWN, timestamp: NONE, bare: NONE, screenshot: NONE } },
	{ name: "HPP + Watchword", hpp: true, steady: false, watchword: true, emacs: false, providers: [-10, -5, -5, 0, 0, 0, 10],
		expect: { annotation: HPP_ANNOTATION, wikilink: HPP_MARKDOWN, timestamp: WATCHWORD_TIMESTAMP, bare: WATCHWORD_TIMESTAMP, screenshot: WATCHWORD_IMAGE } },
	{ name: "Steady Links + Watchword", hpp: false, steady: true, watchword: true, emacs: false, providers: [0, 0, 0, 0],
		expect: { wikilink: STEADY_MARKDOWN, timestamp: WATCHWORD_TIMESTAMP, bare: WATCHWORD_TIMESTAMP, screenshot: WATCHWORD_IMAGE } },
	{ name: "all three with Emacs", hpp: true, steady: true, watchword: true, emacs: true, providers: [-10, -5, -5, 0, 0, 0, 0, 10],
		expect: { annotation: HPP_ANNOTATION, wikilink: STEADY_MARKDOWN, timestamp: WATCHWORD_TIMESTAMP, bare: WATCHWORD_TIMESTAMP, screenshot: WATCHWORD_IMAGE } },
];
const ALL = COMBOS[COMBOS.length - 1];

function transcript(): string {
	const cues: string[] = [];
	for (let t = 0; t <= 600; t += 10) {
		const m = Math.floor(t / 60);
		const s = String(t % 60).padStart(2, "0");
		cues.push(`[${m}:${s}](https://youtu.be/${VIDEO}?t=${t}) cue at ${t} seconds`);
	}
	return [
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

function matrixNote(): string {
	return [
		"# Matrix",
		"",
		`${ANNOTATION} annotation`,
		"",
		"[[Long Target]] wikilink",
		"",
		"[[Unclaimed Target]] unresolved link no provider claims",
		"",
		transcript(),
	].join("\n");
}

async function setupRun(combo: Combo) {
	const run = await launchObsidian({
		...(combo.emacs ? { emacsTextEditorRepo: EMACS_REPO } : {}),
		...(combo.steady ? { steadyLinksRepo: STEADY_LINKS_REPO } : {}),
		...(combo.watchword ? { watchwordRepo: WATCHWORD_REPO } : {}),
	});
	try {
		const page = run.page;
		if (!combo.hpp) await setEnabled(page, HPP_ID, false);
		await page.evaluate(async ({ png, shot, text, note }) => {
			const app = (window as any).app;
			const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
			await app.vault.createBinary(shot, bytes.buffer);
			await app.vault.create(note, text);
		}, { png: PNG, shot: SHOT, text: matrixNote(), note: NOTE });
		if (combo.watchword) await declineTranscriptRepair(page, NOTE);
		return run;
	} catch (error) {
		await run.close().catch(() => undefined);
		throw error;
	}
}

async function setEnabled(page: Page, id: string, enabled: boolean): Promise<void> {
	await page.evaluate(async ({ id, enabled }) => {
		const plugins = (window as any).app.plugins;
		if (enabled) await plugins.enablePluginAndSave(id);
		else await plugins.disablePluginAndSave(id);
	}, { id, enabled });
	await expect.poll(() => page.evaluate((id) => !!(window as any).app.plugins.plugins[id], id), { message: `${id} enabled=${enabled}` }).toBe(enabled);
}

// Reads the shared commons registries and the visible peek DOM. Nested peek roots are ignored.
async function readPeek(page: Page) {
	return page.evaluate(() => {
		const app = (window as any).app;
		const peek = app[Symbol.for("notuntoward.commons.keyboardPeek.v1")];
		const policy = app[Symbol.for("notuntoward.commons.hotkeyPolicy.v1")];
		const manager = app.hotkeyManager;
		const ids: string[] = manager?.bakedIds ?? [];
		const hotkeys: Array<{ key?: string }> = manager?.bakedHotkeys ?? [];
		const roots = [...document.querySelectorAll<HTMLElement>(".popover.hover-popover, .watchword-peek")]
			.filter((el) => !el.parentElement?.closest(".popover.hover-popover, .watchword-peek"));
		let kind: string | null = null;
		if (roots.length) {
			const root = roots[0];
			kind = root.matches(".watchword-peek") || root.querySelector(".watchword-peek") ? "watchword"
				: root.querySelector(".hpp-html-preview") ? "hpp-html"
				: root.querySelector(".hpp-preview-title") ? "hpp-markdown"
				: root.querySelector("img") ? "native-image"
				: "native-markdown";
		}
		const active = peek?.active ?? null;
		const entry = active ? peek.providers.get(active.providerId) : undefined;
		return {
			count: roots.length,
			kind,
			priority: entry ? (entry.provider.priority ?? 0) : null,
			active: !!active,
			pinned: !!active?.pinned,
			pending: !!peek?.pending,
			providers: peek ? [...peek.providers.values()].map((e: { provider: { priority?: number } }) => e.provider.priority ?? 0).sort((a: number, b: number) => a - b) : [],
			policies: policy ? policy.policies.size : 0,
			modEnterBaked: ids.some((id, index) => id === "editor:open-link-in-new-leaf" && hotkeys[index]?.key === "Enter"),
		};
	});
}

async function caret(page: Page): Promise<number> {
	return page.evaluate((note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note);
		return leaf.view.editor.posToOffset(leaf.view.editor.getCursor());
	}, NOTE);
}

async function caretLine(page: Page): Promise<number> {
	return page.evaluate((note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note);
		return leaf.view.editor.getCursor().line;
	}, NOTE);
}

async function focusNote(page: Page, needle: string, offset: number, live: boolean): Promise<void> {
	await page.evaluate(async ({ note, needle, offset, live }) => {
		const app = (window as any).app;
		let leaf = app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note);
		if (!leaf) {
			leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(app.vault.getFileByPath(note), { state: { mode: "source" } });
		}
		if (leaf.getViewState().state?.source !== !live) {
			await leaf.setViewState({ type: "markdown", state: { file: note, mode: "source", source: !live } });
		}
		app.workspace.setActiveLeaf(leaf, { focus: true });
		const editor = leaf.view.editor;
		const index = editor.getValue().indexOf(needle);
		if (index < 0) throw new Error(`missing ${needle}`);
		editor.setCursor(editor.offsetToPos(index + offset));
		editor.focus();
	}, { note: NOTE, needle, offset, live });
	await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".cm-editor"))).toBe(true);
	await page.waitForTimeout(500);
}

async function parkMouse(page: Page): Promise<void> {
	const box = await page.locator(".workspace-leaf.mod-active").boundingBox();
	if (box) await page.mouse.move(box.x + 8, box.y + box.height - 8);
}

async function expectClean(page: Page, baseline: number): Promise<void> {
	await expect.poll(async () => (await readPeek(page)).count, { message: "popovers left behind" }).toBe(0);
	const state = await readPeek(page);
	expect(state.active, "session left behind").toBe(false);
	expect(state.pending, "pending peek left behind").toBe(false);
	expect(state.policies, "hotkey policy left behind").toBe(baseline);
	expect(state.modEnterBaked, "Mod+Enter not restored").toBe(true);
}

async function runProbe(page: Page, name: ProbeName, expected: Expectation, live: boolean, baseline: number): Promise<void> {
	const { needle, offset } = PROBES[name];
	await focusNote(page, needle, offset, live);
	await parkMouse(page);
	await page.keyboard.down("Control");
	try {
		if (expected) {
			await expect.poll(async () => (await readPeek(page)).kind, { timeout: 4000, message: `${name}: peek kind` }).toBe(expected.kind);
			const state = await readPeek(page);
			expect(state.count, `${name}: duplicate peeks`).toBe(1);
			expect(state.priority, `${name}: claiming provider priority`).toBe(expected.priority);
		} else {
			await page.waitForTimeout(1200);
			expect((await readPeek(page)).count, `${name}: unexpected peek`).toBe(0);
		}
	} finally {
		await page.keyboard.up("Control");
	}
	await expectClean(page, baseline);
}

async function pinAndDismiss(page: Page, name: ProbeName, expected: Hit, live: boolean, baseline: number): Promise<void> {
	const { needle, offset } = PROBES[name];
	await focusNote(page, needle, offset, live);
	await parkMouse(page);
	const caretBefore = await caret(page);
	await page.keyboard.down("Control");
	try {
		await expect.poll(async () => (await readPeek(page)).kind, { timeout: 4000 }).toBe(expected.kind);
		await page.keyboard.press("Control+Enter");
		await expect.poll(async () => (await readPeek(page)).pinned, { message: `${name}: pin` }).toBe(true);
	} finally {
		await page.keyboard.up("Control");
	}
	await page.waitForTimeout(1000);
	expect((await readPeek(page)).count, `${name}: pinned peek closed on release`).toBe(1);
	await page.keyboard.press("Control+G");
	await expectClean(page, baseline);
	expect(await caret(page), `${name}: caret moved`).toBe(caretBefore);
}

async function openPopout(run: Awaited<ReturnType<typeof setupRun>>): Promise<Page> {
	await run.page.evaluate(async (note) => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeaf("window");
		await leaf.openFile(app.vault.getFileByPath(note), { state: { mode: "source" } });
		app.workspace.setActiveLeaf(leaf, { focus: true });
	}, NOTE);
	let popout: Page | undefined;
	await expect.poll(async () => {
		for (const candidate of run.page.context().pages()) {
			if (candidate !== run.page && await candidate.locator(".markdown-source-view .cm-content").count()) {
				popout = candidate;
				return true;
			}
		}
		return false;
	}).toBe(true);
	await popout!.bringToFront();
	return popout!;
}

for (const combo of COMBOS) {
	test(`matrix: ${combo.name} registers the expected providers and claims only its own links`, async () => {
		const run = await setupRun(combo);
		try {
			const page = run.page;
			const baseline = (await readPeek(page)).policies;
			expect((await readPeek(page)).providers, "registered provider priorities").toEqual(combo.providers);
			for (const name of Object.keys(combo.expect) as ProbeName[]) {
				await runProbe(page, name, combo.expect[name] ?? null, false, baseline);
			}
			if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
		} finally {
			await run.close();
		}
	});
}

test("matrix: all three in Live Preview claim, pin and dismiss each link kind", async () => {
	const run = await setupRun(ALL);
	try {
		const page = run.page;
		const baseline = (await readPeek(page)).policies;
		for (const name of Object.keys(ALL.expect) as ProbeName[]) {
			await runProbe(page, name, ALL.expect[name] ?? null, true, baseline);
		}
		await pinAndDismiss(page, "wikilink", STEADY_MARKDOWN, true, baseline);
		await pinAndDismiss(page, "timestamp", WATCHWORD_TIMESTAMP, true, baseline);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("matrix: all three pin, scroll and dismiss in Source mode without leaking state", async () => {
	const run = await setupRun(ALL);
	try {
		const page = run.page;
		const baseline = (await readPeek(page)).policies;

		await focusNote(page, PROBES.wikilink.needle, PROBES.wikilink.offset, false);
		await parkMouse(page);
		const caretBefore = await caret(page);
		await page.keyboard.down("Control");
		await expect.poll(async () => (await readPeek(page)).kind).toBe("native-markdown");
		await page.keyboard.press("Control+Enter");
		await expect.poll(async () => (await readPeek(page)).pinned).toBe(true);
		await page.keyboard.up("Control");
		const popover = page.locator(".popover.hover-popover");
		await expect.poll(() => popover.evaluate((pop) => pop.contains(document.activeElement))).toBe(true);
		const scrollTop = () => page.evaluate(() => {
			const pop = document.querySelector(".popover.hover-popover");
			const el = pop ? [pop, ...Array.from(pop.querySelectorAll<HTMLElement>("*"))]
				.find((e) => e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)) : undefined;
			return el ? el.scrollTop : -1;
		});
		const before = await scrollTop();
		expect(before).toBeGreaterThanOrEqual(0);
		await page.keyboard.press("Control+N");
		await page.keyboard.press("Control+N");
		await expect.poll(scrollTop).toBeGreaterThan(before);
		expect(await caret(page)).toBe(caretBefore);
		await page.keyboard.press("Control+G");
		await expectClean(page, baseline);
		expect(await caret(page)).toBe(caretBefore);

		await focusNote(page, PROBES.timestamp.needle, PROBES.timestamp.offset, false);
		await parkMouse(page);
		await page.keyboard.down("Control");
		await expect.poll(async () => (await readPeek(page)).kind).toBe("watchword");
		await page.keyboard.press("Control+Enter");
		await expect.poll(async () => (await readPeek(page)).pinned).toBe(true);
		await page.keyboard.up("Control");
		const transcript = page.locator(".watchword-peek-transcript");
		const transcriptTop = () => transcript.evaluate((el) => (el as HTMLElement).scrollTop);
		const pinnedTop = await transcriptTop();
		await page.keyboard.press("Control+P");
		await expect.poll(transcriptTop).not.toBe(pinnedTop);
		await page.keyboard.press("Control+G");
		await expectClean(page, baseline);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("matrix: pop-out window claims, pins and dismisses every provider", async () => {
	const run = await setupRun(ALL);
	try {
		const popout = await openPopout(run);
		const baseline = (await readPeek(popout)).policies;
		await runProbe(popout, "annotation", HPP_ANNOTATION, false, baseline);
		await runProbe(popout, "wikilink", STEADY_MARKDOWN, false, baseline);
		await runProbe(popout, "timestamp", WATCHWORD_TIMESTAMP, false, baseline);
		await pinAndDismiss(popout, "wikilink", STEADY_MARKDOWN, false, baseline);
		await pinAndDismiss(popout, "timestamp", WATCHWORD_TIMESTAMP, false, baseline);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("matrix: unloading and reloading providers restores providers, hotkey policy and Mod+Enter", async () => {
	const run = await setupRun(ALL);
	try {
		const page = run.page;
		const baseline = (await readPeek(page)).policies;

		await focusNote(page, PROBES.wikilink.needle, PROBES.wikilink.offset, false);
		await parkMouse(page);
		await page.keyboard.down("Control");
		await expect.poll(async () => (await readPeek(page)).kind).toBe("native-markdown");
		await page.keyboard.press("Control+Enter");
		await expect.poll(async () => (await readPeek(page)).pinned).toBe(true);
		// Unloading the provider that owns the pinned session must close it and release its suppression.
		await setEnabled(page, STEADY_ID, false);
		await page.keyboard.up("Control");
		await expectClean(page, baseline);
		expect((await readPeek(page)).providers).toEqual([-10, -5, -5, 0, 0, 0, 10]);

		await setEnabled(page, WATCHWORD_ID, false);
		expect((await readPeek(page)).providers).toEqual([-10, -5, -5, 0, 10]);
		await setEnabled(page, HPP_ID, false);
		const gone = await readPeek(page);
		expect(gone.providers, "providers after the last unload").toEqual([]);
		expect(gone.policies, "hotkey policy after the last unload").toBe(0);
		expect(gone.modEnterBaked, "Mod+Enter restored after the last unload").toBe(true);

		await setEnabled(page, STEADY_ID, true);
		expect((await readPeek(page)).providers).toEqual([0, 0]);
		await runProbe(page, "wikilink", STEADY_MARKDOWN, false, 0);

		await setEnabled(page, HPP_ID, true);
		const hppBaseline = (await readPeek(page)).policies;
		expect((await readPeek(page)).providers).toEqual([-10, -5, -5, 0, 0, 10]);
		await runProbe(page, "annotation", HPP_ANNOTATION, false, hppBaseline);
		await runProbe(page, "wikilink", STEADY_MARKDOWN, false, hppBaseline);

		await setEnabled(page, WATCHWORD_ID, true);
		await cancelTranscriptRepair(page);
		expect((await readPeek(page)).providers).toEqual([-10, -5, -5, 0, 0, 0, 0, 10]);
		await runProbe(page, "timestamp", WATCHWORD_TIMESTAMP, false, hppBaseline);
		await pinAndDismiss(page, "timestamp", WATCHWORD_TIMESTAMP, false, hppBaseline);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});

test("matrix: native Emacs and Mod+Enter behavior is unchanged outside an active preview", async () => {
	const run = await setupRun(ALL);
	try {
		const page = run.page;
		const baseline = (await readPeek(page)).policies;

		// Obsidian's default New file binding takes Ctrl+N; Emacs users unbind it.
		await page.evaluate(() => (window as any).app.hotkeyManager.setHotkeys("file-explorer:new-file", []));
		await focusNote(page, "[[Long Target]] wikilink", 0, false);
		const lineBefore = await caretLine(page);
		await page.keyboard.press("Control+N");
		await expect.poll(() => caretLine(page), { message: "Emacs Ctrl+N without a preview" }).toBe(lineBefore + 1);
		await expectClean(page, baseline);

		// No provider claims this link, so Mod+Enter stays Obsidian's "open link in new tab".
		await focusNote(page, "[[Unclaimed Target]]", 4, false);
		const noteText = () => page.evaluate((note) => (window as any).app.workspace.getLeavesOfType("markdown").find((l: any) => l.view?.file?.path === note).view.editor.getValue() as string, NOTE);
		const textBefore = await noteText();
		await page.keyboard.press("Control+Enter");
		await expect.poll(() => page.evaluate(() => (window as any).app.workspace.getActiveFile()?.path)).toBe("Unclaimed Target.md");
		expect(await noteText()).toBe(textBefore);
		await expectClean(page, baseline);
		if (run.errors.length) throw new Error("Page errors: " + run.errors.join("\n"));
	} finally {
		await run.close();
	}
});
