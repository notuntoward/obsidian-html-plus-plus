import { test, type Page } from "@playwright/test";
import { launchObsidian } from "./harness";
import { samplePdf } from "./fixtures/build-synthetic-pdf";

// Stage 12 probe (read-only observation). Stock profile: no PDF++ installed.
// Records how Obsidian's native PDF view receives a link subpath. It asserts nothing about the fix.

const SUBPATHS = ["page=2", "page=2&annotation=7R", "page=2&annotation=8R", "page=2&rect=60,180,540,420", "page=2&selection=0,0,0,5", "page=2&offset=0,300,1", "page=2&search=x"];

async function seedPdf(page: Page): Promise<void> {
	const { pdf } = samplePdf();
	await page.evaluate(async ({ bytes }) => {
		await (window as any).app.vault.createBinary("sample.pdf", Uint8Array.from(bytes).buffer);
	}, { bytes: Array.from(pdf) });
}

function observe(page: Page) {
	return page.evaluate(() => {
		const app = (window as any).app;
		const leaf = app.workspace.getLeavesOfType("pdf")[0];
		const container = document.querySelector<HTMLElement>(".pdf-viewer-container");
		const pdfViewer = leaf?.view?.viewer?.child?.pdfViewer?.pdfViewer;
		const sections = Array.from(document.querySelectorAll<HTMLElement>("section[data-annotation-id]"));
		return {
			viewState: leaf?.getViewState?.() ?? null,
			eState: leaf?.getEphemeralState?.() ?? null,
			currentPage: pdfViewer?.currentPageNumber ?? null,
			scrollTop: container?.scrollTop ?? null,
			annotationIds: sections.map((s) => s.getAttribute("data-annotation-id")),
			annotationTop: Object.fromEntries(sections.map((s) => [s.getAttribute("data-annotation-id"), Math.round(s.getBoundingClientRect().top - (container?.getBoundingClientRect().top ?? 0))])),
			pagesRendered: document.querySelectorAll(".pdf-viewer-container .page[data-loaded], .pdf-viewer-container .page .textLayer").length,
		};
	});
}

test("probe native PDF subpath handling without PDF++", async () => {
	test.setTimeout(180_000);
	const run = await launchObsidian({});
	const page = run.page;
	const results: Record<string, unknown> = {};
	try {
		await seedPdf(page);
		await page.evaluate(async () => {
			const app = (window as any).app;
			await app.vault.create("ProbeHost.md", "# host\n");
			const host = app.workspace.getLeaf("tab");
			await host.openFile(app.vault.getFileByPath("ProbeHost.md"));
		});
		for (const subpath of SUBPATHS) {
			await page.evaluate(async (subpath) => {
				const app = (window as any).app;
				for (const leaf of app.workspace.getLeavesOfType("pdf")) leaf.detach();
				const leaf = app.workspace.getLeaf("tab");
				const calls: unknown[] = [];
				(window as any).__calls = calls;
				const origSetES = leaf.setEphemeralState?.bind(leaf);
				if (origSetES) leaf.setEphemeralState = (state: any) => { calls.push(["leaf.setEphemeralState", state]); return origSetES(state); };
				const origSetVS = leaf.setViewState?.bind(leaf);
				if (origSetVS) leaf.setViewState = (state: any, opts: any) => { calls.push(["leaf.setViewState", state, opts]); return origSetVS(state, opts); };
				(window as any).__lastFileOpen = { captured: false };
				const off = app.workspace.on("file-open", () => {
					const seen: Record<string, unknown> = { captured: true };
					try { seen.ephemeral = leaf.getEphemeralState(); } catch (e) { seen.ephemeral = String(e); }
					try { seen.viewState = leaf.getViewState(); } catch (e) { seen.viewState = String(e); }
					try { seen.viewEphemeral = (leaf.view as any)?.getEphemeralState?.() ?? "no-method"; } catch (e) { seen.viewEphemeral = String(e); }
					(window as any).__lastFileOpen = seen;
				});
				await leaf.openFile(app.vault.getFileByPath("sample.pdf"), { eState: { subpath: `#${subpath}` } });
				try { app.workspace.offref(off); } catch (e) { /* ignore */ }
			}, subpath);
			await page.waitForTimeout(2500);
			results[subpath] = { ...(await observe(page)), fileOpen: await page.evaluate(() => (window as any).__lastFileOpen), calls: await page.evaluate(() => (window as any).__calls) };
		}
		console.log("PROBE_RESULT " + JSON.stringify(results, null, 2));
	} finally {
		await run.close();
	}
});
