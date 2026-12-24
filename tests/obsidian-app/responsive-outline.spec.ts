import { expect, test } from "@playwright/test";
import { launchObsidian } from "./harness";

const FILE = "responsive-outline.html";

const HTML = `<!doctype html><html><head><style>
html,body{margin:0;font-family:sans-serif}
.hero{display:block}
.hero .media img{display:block;width:100%;height:300px;object-fit:cover}
.hero .title{padding:8px}
.hero h1{display:none;font-size:28px;margin:0}
.hero .dek{font-size:14px;margin:4px 0 0}
@media (min-width:1024px){
  .hero{display:flex;flex-direction:row-reverse;height:70vh;overflow:hidden}
  .hero .media,.hero .title{width:50%}
  .hero h1{display:block}
}
.spacer{height:800px}
</style></head><body><main><article>
<header class="hero">
  <div class="media"><img alt="Hero" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" width="800" height="500"></div>
  <div class="title"><h1>Responsive paper title</h1><p class="dek">Summary text</p></div>
</header>
<h2>First section</h2><div class="spacer"></div>
<h2>Second section</h2><div class="spacer"></div>
</article></main></body></html>`;

async function geometry(page: import("@playwright/test").Page) {
	return page.evaluate(() => {
		const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
		const win = frame.contentWindow!;
		const doc = frame.contentDocument!;
		const rect = (selector: string) => {
			const element = doc.querySelector<HTMLElement>(selector);
			if (!element) return null;
			const box = element.getBoundingClientRect();
			return { top: Math.round(box.top), right: Math.round(box.right), bottom: Math.round(box.bottom), left: Math.round(box.left), width: Math.round(box.width), height: Math.round(box.height) };
		};
		const h1 = doc.querySelector<HTMLElement>("h1");
		return {
			h1: rect("h1"),
			h1Class: h1?.className ?? "",
			title: rect(".title"),
			media: rect(".media"),
			hero: rect(".hero"),
			labels: Array.from(document.querySelectorAll(".workspace-leaf.mod-active .hpp-outline-panel .commons-outline-label")).map((element) => element.textContent),
			frameWidth: Math.round(frame.getBoundingClientRect().width),
			innerWidth: win.innerWidth,
		};
	});
}

test("narrow panes keep the page title visible, stack it above the hero, and track headings accurately", async () => {
	const run = await launchObsidian();
	run.page.setDefaultTimeout(30000);
	try {
		await run.page.evaluate(async (html) => {
			const app = (window as any).app;
			const file = await app.vault.create("responsive-outline.html", html);
			const leaf = app.workspace.getLeaf("tab");
			await leaf.openFile(file);
			app.workspace.setActiveLeaf(leaf, { focus: true });
			activeWindow = leaf.view.containerEl.ownerDocument.defaultView;
		}, HTML);
		await expect(run.page.locator(".workspace-leaf.mod-active .hpp-frame[data-commons-searchable='html']")).toBeVisible();
		await expect.poll(async () => (await geometry(run.page)).h1?.height ?? 0).toBeGreaterThan(10);

		await run.page.locator('.workspace-leaf.mod-active [aria-label="Sidebar options"]').click();
		await run.page.locator(".menu-item").filter({ hasText: /^Table of contents$/ }).click();
		await expect.poll(async () => (await geometry(run.page)).labels).toContain("Responsive paper title");

		const narrow = await geometry(run.page);
		expect(narrow.innerWidth).toBeLessThan(1024);
		expect(narrow.h1Class).toContain("hpp-responsive-title");
		expect(narrow.title!.bottom).toBeLessThanOrEqual(narrow.media!.top + 2);
		expect(narrow.labels.slice(0, 3)).toEqual(["Responsive paper title", "First section", "Second section"]);

		const placedAt = await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			const win = frame.contentWindow!;
			const doc = frame.contentDocument!;
			const activation = Math.max(72, Math.round(win.innerHeight * 0.15));
			const targetTop = Math.round((72 + activation) / 2);
			const heading = doc.querySelectorAll<HTMLElement>("h2")[1];
			const top = heading.getBoundingClientRect().top + win.scrollY;
			win.scrollTo(0, top - targetTop);
			return { targetTop, remaining: Math.round(heading.getBoundingClientRect().top) };
		});
		expect(placedAt.targetTop).toBeGreaterThan(72);
		expect(placedAt.remaining).toBeGreaterThan(72);
		expect(placedAt.remaining).toBeLessThan(placedAt.targetTop + 5);
		await expect.poll(() => run.page.evaluate(() =>
			document.querySelector(".workspace-leaf.mod-active .hpp-outline-panel .commons-outline-row.is-active .commons-outline-label")?.textContent)).toBe("Second section");

		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.style.flex = "none";
			frame.style.width = "1200px";
			frame.contentWindow!.scrollTo(0, 0);
			frame.contentWindow!.dispatchEvent(new Event("resize"));
		});
		await expect.poll(async () => (await geometry(run.page)).h1Class).not.toContain("hpp-responsive-title");
		const wide = await geometry(run.page);
		expect(wide.innerWidth).toBeGreaterThanOrEqual(1024);
		expect(wide.title!.right).toBeLessThanOrEqual(wide.media!.left + 2);
		expect(Math.abs(wide.title!.top - wide.media!.top)).toBeLessThanOrEqual(2);
		await expect.poll(async () => (await geometry(run.page)).labels).toContain("Responsive paper title");

		await run.page.evaluate(() => {
			const frame = document.querySelector<HTMLIFrameElement>(".workspace-leaf.mod-active .hpp-frame")!;
			frame.style.width = "650px";
			frame.contentWindow!.scrollTo(0, 0);
			frame.contentWindow!.dispatchEvent(new Event("resize"));
		});
		await expect.poll(async () => (await geometry(run.page)).h1Class).toContain("hpp-responsive-title");
		const narrowAgain = await geometry(run.page);
		expect(narrowAgain.title!.bottom).toBeLessThanOrEqual(narrowAgain.media!.top + 2);
		await expect.poll(async () => (await geometry(run.page)).labels).toContain("Responsive paper title");

		expect(run.errors).toEqual([]);
	} finally {
		await run.close();
	}
});
