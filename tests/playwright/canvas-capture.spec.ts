import { expect, test } from "@playwright/test";
import { buildSync } from "esbuild";

const bundle = buildSync({
	entryPoints: ["src/single-file-capture-entry.ts"],
	bundle: true,
	format: "iife",
	globalName: "HTMLPlusPlusCapture",
	write: false,
}).outputFiles[0].text;

const frameBundle = buildSync({
	stdin: {
		contents:
			'import { captureCanvasFrames } from "./src/capture-canvas"; globalThis.canvasFrameTest = { captureCanvasFrames };',
		resolveDir: process.cwd(),
	},
	bundle: true,
	format: "iife",
	write: false,
}).outputFiles[0].text;

test("leaves empty and resized-empty canvases alone after a bounded wait", async ({ page }) => {
	await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
	await page.setContent('<canvas width="120" height="80"></canvas>');
	await page.addScriptTag({ content: frameBundle });
	await page.clock.pauseAt(new Date("2026-01-01T00:00:10Z"));
	await page.evaluate(() => {
		const api = Reflect.get(window, "canvasFrameTest") as {
			captureCanvasFrames(doc: Document): Promise<Map<HTMLCanvasElement, string>>;
		};
		const original = window.requestAnimationFrame;
		Reflect.set(window, "result", null);
		void api.captureCanvasFrames(document).then((snapshots) => {
			Reflect.set(window, "result", {
				count: snapshots.size,
				restored: window.requestAnimationFrame === original,
			});
		});
		requestAnimationFrame(() => {
			document.querySelector("canvas")!.width = 60;
		});
	});
	await page.clock.runFor(4999);
	expect(await page.evaluate(() => Reflect.get(window, "result"))).toBeNull();
	await page.clock.runFor(1);
	expect(await page.evaluate(() => Reflect.get(window, "result"))).toEqual({
		count: 0,
		restored: true,
	});
});

test("propagates a frame export failure and restores the frame callback", async ({ page }) => {
	await page.setContent('<canvas width="120" height="80"></canvas>');
	await page.addScriptTag({ content: frameBundle });
	const result = await page.evaluate(async () => {
		const api = Reflect.get(window, "canvasFrameTest") as {
			captureCanvasFrames(doc: Document): Promise<Map<HTMLCanvasElement, string>>;
		};
		const original = window.requestAnimationFrame;
		const pending = api.captureCanvasFrames(document);
		requestAnimationFrame(() => {
			document.querySelector("canvas")!.toDataURL = () => {
				throw new Error("Frame export failed");
			};
		});
		try {
			await pending;
			throw new Error("Expected capture to fail.");
		} catch (error) {
			return { error: String(error), restored: window.requestAnimationFrame === original };
		}
	});
	expect(result).toEqual({ error: "Error: Frame export failed", restored: true });
});

test("warns about blocked cross-origin canvas exports without preventing the rest of the capture", async ({
	page,
}) => {
	const warnings: string[] = [];
	page.on("console", (message) => {
		if (message.type() === "warning") warnings.push(message.text());
	});
	await page.setContent('<canvas width="120" height="80"></canvas>');
	await page.addScriptTag({ content: frameBundle });
	const count = await page.evaluate(async () => {
		document.querySelector("canvas")!.toDataURL = () => {
			throw new DOMException("Canvas is tainted", "SecurityError");
		};
		const api = Reflect.get(window, "canvasFrameTest") as {
			captureCanvasFrames(doc: Document): Promise<Map<HTMLCanvasElement, string>>;
		};
		return (await api.captureCanvasFrames(document)).size;
	});
	expect(count).toBe(0);
	expect(
		warnings.some((message) =>
			message.includes("HTML++ cannot embed pixels from a cross-origin canvas.")
		)
	).toBe(true);
});

for (const initiallyPainted of [false, true]) {
	test(`captures ${initiallyPainted ? "an initial frame that is then discarded" : "discarded canvas pixels"} while retaining ordinary canvas and CSS animation`, async ({
		page,
	}) => {
		await page.setContent(`<html><head><style>
		@keyframes pulse { from { opacity: .2 } to { opacity: 1 } }
		#animated { animation: pulse 1s linear infinite }
	</style></head><body>
		<canvas id="transient" width="120" height="80"></canvas>
		<canvas id="ordinary" width="40" height="40"></canvas>
		<p id="animated">Scriptless animation</p>
	</body></html>`);
		await page.evaluate((painted) => {
			const canvas = document.querySelector<HTMLCanvasElement>("#transient")!;
			if (painted) {
				const context = canvas.getContext("2d")!;
				context.fillStyle = "rgb(255, 64, 0)";
				context.fillRect(0, 0, canvas.width, canvas.height);
				const original = canvas.toDataURL.bind(canvas);
				canvas.toDataURL = (type?: string, quality?: number): string => {
					const png = original(type, quality);
					context.clearRect(0, 0, canvas.width, canvas.height);
					return png;
				};
			} else {
				const gl = canvas.getContext("webgl", { preserveDrawingBuffer: false });
				if (!gl) throw new Error("The regression requires WebGL.");
				const draw = (): void => {
					gl.clearColor(1, 0.25, 0, 1);
					gl.clear(gl.COLOR_BUFFER_BIT);
					requestAnimationFrame(draw);
				};
				requestAnimationFrame(draw);
			}
			const context = document
				.querySelector<HTMLCanvasElement>("#ordinary")!
				.getContext("2d")!;
			context.fillStyle = "#0000ff";
			context.fillRect(0, 0, 40, 40);
		}, initiallyPainted);
		await page.addScriptTag({ content: bundle });
		await page.waitForTimeout(100);
		const captured = await page.evaluate(async () => {
			const api = Reflect.get(window, "HTMLPlusPlusCapture") as {
				capture(doc: Document, options: Record<string, unknown>): Promise<string>;
			};
			const canvas = document.querySelector<HTMLCanvasElement>("#transient")!;
			const original = canvas.toDataURL;
			const html = await api.capture(document, { removeFrames: true });
			return { html, restored: canvas.toDataURL === original };
		});
		expect(captured.restored).toBe(true);
		await page.setContent(
			'<iframe sandbox="allow-same-origin" style="width:400px;height:300px"></iframe>'
		);
		await page.locator("iframe").evaluate((frame, html) => {
			(frame as HTMLIFrameElement).srcdoc = html;
		}, captured.html);
		const frame = page.frameLocator("iframe");
		const pixels = async (selector: string): Promise<number[]> =>
			frame.locator(selector).evaluate(async (canvas) => {
				const doc = canvas.ownerDocument;
				const win = doc.defaultView!;
				const background = win.getComputedStyle(canvas).backgroundImage;
				const image = new win.Image();
				image.src = background.slice(5, -2);
				await image.decode();
				const sample = doc.createElement("canvas");
				sample.width = sample.height = 1;
				const context = sample.getContext("2d")!;
				context.drawImage(image, 0, 0, 1, 1);
				return Array.from(context.getImageData(0, 0, 1, 1).data);
			});
		expect(await pixels("#transient")).toEqual([255, 64, 0, 255]);
		expect(await pixels("#ordinary")).toEqual([0, 0, 255, 255]);
		await expect
			.poll(() =>
				frame
					.locator("#animated")
					.evaluate((element) => Number(element.getAnimations()[0]?.currentTime ?? 0))
			)
			.toBeGreaterThan(0);
	});
}
