import { expect, test } from "@playwright/test";
import * as path from "node:path";
import { launchObsidian, PLUGIN_ID, type ObsidianRun } from "./harness";

const REPO = path.resolve(__dirname, "..", "..");
const SAVER_REPO = path.resolve(REPO, "..", "obsidian-perplexity-saver");

let run: ObsidianRun;

test.beforeAll(async () => {
	run = await launchObsidian({ perplexitySaverRepo: SAVER_REPO });
});

test.afterAll(async () => {
	await run?.close();
});

async function createFixture(oldKey: string, newKey: string, itemKey: string): Promise<Record<string, unknown>> {
	const item = await run.page.evaluate(async ({ oldKey, newKey, itemKey }) => {
		const app = (window as any).app;
		if (!app.vault.getAbstractFileByPath("lit")) await app.vault.createFolder("lit");
		if (!app.vault.getAbstractFileByPath("attachments")) await app.vault.createFolder("attachments");
		if (!app.vault.getAbstractFileByPath("attachments/new.html")) {
			await app.vault.create("attachments/new.html", '<!doctype html><html><body><p><span class="single-file-highlight single-file-highlight-blue" data-singlefile-highlight-id=1>This domain</span> is a synthetic Saver integration target.</p></body></html>');
		}
		const note = `---\ncategory:\n  - literaturenote\ncitekey: ${oldKey}\nzotero_item_key: ${itemKey}\nzotero_library_uri: http://zotero.org/users/1\ntitle: Synthetic snapshot\naliases: []\ntags: []\nzotero_tags: []\nzotero_collections: []\n---\n> [!info]- [**Zotero**]()<!-- zotero-attachments:start --> | **[[old.html|HTM]]**<!-- zotero-attachments:end -->\n\nPersonal notes.\n\n[[old.html#hl=1|Highlight link]]\n[[old.html#q=This%20domain&p=&s=|Quote link]]\n`;
		await app.vault.create(`lit/${oldKey}.md`, note);
		const vaultPath = app.vault.adapter.getBasePath();
		return {
			title: "Synthetic snapshot",
			citekey: newKey,
			itemkey: itemKey,
			libraryURI: "http://zotero.org/users/1",
			libraryType: "user",
			citationKeyCheck: { citekey: oldKey, matches: [] },
			automaticAttachments: true,
			linkedAttachmentBaseDirectory: `${vaultPath}/attachments`,
			linkedAttachmentBaseDirectoryValidated: true,
			attachments: [{
				itemkey: `${itemKey}-attachment`,
				isFile: true,
				mode: "linked",
				path: `${vaultPath}/attachments/new.html`,
			}],
			zoteroChanges: {
				previousCitekey: oldKey,
				attachmentMoves: [{
					itemkey: `${itemKey}-attachment`,
					from: `${vaultPath}/attachments/old.html`,
					to: `${vaultPath}/attachments/new.html`,
				}],
			},
		};
	}, { oldKey, newKey, itemKey });
	await expect.poll(() => run.page.evaluate(({ oldKey, itemKey }) => {
		const app = (window as any).app;
		const file = app.vault.getAbstractFileByPath(`lit/${oldKey}.md`);
		const frontmatter = file && app.metadataCache.getFileCache(file)?.frontmatter;
		return frontmatter ? {
			citekey: frontmatter.citekey,
			itemkey: frontmatter.zotero_item_key,
			libraryURI: frontmatter.zotero_library_uri,
		} : null;
	}, { oldKey, itemKey })).toMatchObject({
		citekey: oldKey,
		itemkey: itemKey,
		libraryURI: "http://zotero.org/users/1",
	});
	if (run.saverPort === undefined) throw new Error("Saver integration port was not configured.");
	await expect.poll(async () => {
		const response = await fetch(`http://127.0.0.1:${run.saverPort}/lit-notes`);
		const result = await response.json() as { citekeys: string[] };
		return result.citekeys;
	}).toContain(oldKey);
	return item;
}

async function syncItem(item: Record<string, unknown>): Promise<string> {
	if (run.saverPort === undefined) throw new Error("Saver integration port was not configured.");
	const send = async (payload: Record<string, unknown>) => {
		const response = await fetch(`http://127.0.0.1:${run.saverPort}/lit-note`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(payload),
		});
		if (!response.ok) throw new Error(`Saver returned HTTP ${response.status}: ${await response.text()}`);
		return await response.json() as { success: boolean; results: Array<{ status: string; token?: string; error?: string }> };
	};
	const prepared = await send({ action: "sync", data: [item] });
	expect(prepared.success, JSON.stringify(prepared)).toBe(true);
	expect(prepared.results[0]?.status, JSON.stringify(prepared)).toBe("prepared");
	const token = prepared.results[0]?.token;
	if (!token) throw new Error("Saver did not return an apply token.");
	const applied = await send({ action: "apply-sync", token, data: [item] });
	expect(applied.success, JSON.stringify(applied)).toBe(true);
	expect(applied.results[0]?.status, JSON.stringify(applied)).toBe("updated");
	return String((item as { citekey: string }).citekey);
}

test("retargets both HTML++ fragments in Obsidian with the plugin enabled and absent", async () => {
	const enabledItem = await createFixture("phase9-old-enabled", "phase9-new-enabled", "phase9-enabled");
	const enabledPath = await syncItem(enabledItem);
	const enabledNote = await run.page.evaluate(async (notePath) => {
		const app = (window as any).app;
		const file = app.vault.getAbstractFileByPath(`lit/${notePath}.md`);
		if (!file) throw new Error(`Saver did not create ${notePath}.md.`);
		return await app.vault.read(file);
	}, enabledPath);
	expect(enabledNote).toContain("[[new.html#hl=1|Highlight link]]");
	expect(enabledNote).toContain("[[new.html#q=This%20domain&p=&s=|Quote link]]");

	for (const { subpath, color } of [
		{ subpath: "#hl=1", color: "blue" },
		{ subpath: "#q=This%20domain&p=&s=", color: "yellow" },
	]) {
		await run.page.evaluate(async ({ subpath, sourcePath }) => {
			const app = (window as any).app;
			await app.workspace.openLinkText(`new.html${subpath}`, sourcePath, false);
		}, { subpath, sourcePath: `lit/${enabledPath}.md` });
		await expect.poll(() => run.page.evaluate(() => {
			const view = (window as any).app.workspace.activeLeaf.view;
			return view?.file?.path === "attachments/new.html" && !!view.frame?.contentDocument;
		})).toBe(true);
		await expect.poll(() => run.page.evaluate((colorName) => {
			const view = (window as any).app.workspace.activeLeaf.view;
			const css = view?.frame?.contentWindow?.CSS as (typeof CSS & { highlights?: { has(name: string): boolean } }) | undefined;
			return css?.highlights?.has(`hpp-flash-${colorName}`) ?? false;
		}, color)).toBe(true);
	}

	await run.page.evaluate(async (id) => {
		await (window as any).app.plugins.disablePluginAndSave(id);
	}, PLUGIN_ID);
	await expect.poll(() => run.page.evaluate((id) => !(window as any).app.plugins.enabledPlugins.has(id), PLUGIN_ID)).toBe(true);

	const absentItem = await createFixture("phase9-old-absent", "phase9-new-absent", "phase9-absent");
	const absentPath = await syncItem(absentItem);
	const absentNote = await run.page.evaluate(async (notePath) => {
		const app = (window as any).app;
		const file = app.vault.getAbstractFileByPath(`lit/${notePath}.md`);
		if (!file) throw new Error(`Saver did not create ${notePath}.md.`);
		return await app.vault.read(file);
	}, absentPath);
	expect(absentNote).toContain("[[new.html#hl=1|Highlight link]]");
	expect(absentNote).toContain("[[new.html#q=This%20domain&p=&s=|Quote link]]");
});
