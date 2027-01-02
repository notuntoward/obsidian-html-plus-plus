// One Obsidian per worker for tests that only add vault files and tabs. Use
// `launch` instead of launchObsidian; HPP_ISOLATE=1 gives every test its own.
import { test as base } from "@playwright/test";
import { launchObsidian, type ObsidianRun } from "./harness";

type Options = Parameters<typeof launchObsidian>[0];
interface Shared { key: string; run: ObsidianRun; files: string[]; size: { width: number; height: number } }

async function reset({ run, files, size }: Shared): Promise<void> {
	const page = run.page;
	const now = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
	if (now.width !== size.width || now.height !== size.height) await page.setViewportSize(size);
	await page.keyboard.up("Control");
	await page.keyboard.press("Escape");
	await page.mouse.move(8, 8);
	await page.evaluate(async (keep) => {
		const app = (window as any).app;
		const leaves: any[] = [];
		app.workspace.iterateRootLeaves((leaf: any) => { leaves.push(leaf); });
		for (const leaf of leaves) leaf.detach();
		for (const file of app.vault.getFiles()) {
			if (!keep.includes(file.path)) await app.vault.delete(file, true);
		}
	}, files);
	await page.waitForFunction(() => !document.querySelector(".popover"), undefined, { timeout: 5000 });
}

export const test = base.extend<{ launch: (options?: Options) => Promise<ObsidianRun> }, { pool: { current: Shared | null } }>({
	pool: [async ({}, use) => {
		const pool: { current: Shared | null } = { current: null };
		await use(pool);
		await pool.current?.run.close();
	}, { scope: "worker" }],
	launch: async ({ pool }, use, testInfo) => {
		const drop = async (): Promise<void> => {
			const old = pool.current;
			pool.current = null;
			await old?.run.close();
		};
		await use(async (options = {}) => {
			const key = JSON.stringify(options);
			if (pool.current?.key !== key) {
				await drop();
				const run = await launchObsidian(options);
				const files = await run.page.evaluate(() => (window as any).app.vault.getFiles().map((file: any) => file.path) as string[]);
				const size = await run.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
				pool.current = { key, run, files, size };
			}
			pool.current.run.errors.length = 0;
			return { ...pool.current.run, close: async () => {} };
		});
		// A failed or unclean test never passes its instance on.
		const keep = testInfo.status === testInfo.expectedStatus && process.env.HPP_ISOLATE !== "1";
		if (pool.current) {
			if (keep) await reset(pool.current).catch(async (error) => {
				console.warn(`[obsidian-app] Replacing the shared Obsidian: ${error}`);
				await drop();
			});
			else await drop();
		}
	},
});
