import { emitCaptureDiagnostic } from "./capture-diagnostics";

export async function captureCanvasFrames(doc: Document): Promise<Map<HTMLCanvasElement, string>> {
	const win = doc.defaultView;
	if (!win) throw new Error("Cannot capture canvas frames without a window.");
	const readCanvas = (canvas: HTMLCanvasElement): string | null => {
		try {
			return canvas.toDataURL();
		} catch (error) {
			if (!(error instanceof win.DOMException) || error.name !== "SecurityError") throw error;
			console.warn("HTML++ cannot embed pixels from a cross-origin canvas.", error);
			return null;
		}
	};
	const pending = new Map<HTMLCanvasElement, { blank: string; width: number; height: number }>();
	const snapshots = new Map<HTMLCanvasElement, string>();
	const started = win.performance.now();
	const canvases = Array.from(doc.querySelectorAll<HTMLCanvasElement>("canvas"));
	let requestedFrames = 0;
	let completedFrames = 0;
	emitCaptureDiagnostic("canvas.begin", {
		visibility: doc.visibilityState, focused: doc.hasFocus(), viewport: [win.innerWidth, win.innerHeight],
		canvases: canvases.map((canvas, index) => {
			const rect = canvas.getBoundingClientRect();
			return {
				index, class: canvas.className, size: [canvas.width, canvas.height],
				rect: [rect.x, rect.y, rect.width, rect.height],
				visible: win.getComputedStyle(canvas).visibility,
			};
		}),
	});
	const report = (reason: string): void => emitCaptureDiagnostic("canvas.end", {
		reason, elapsedMs: Math.round(win.performance.now() - started), requestedFrames, completedFrames,
		visibility: doc.visibilityState, focused: doc.hasFocus(),
		retained: Array.from(snapshots, ([canvas, png]) => ({
			index: canvases.indexOf(canvas), size: [canvas.width, canvas.height], pngLength: png.length,
		})),
		pending: Array.from(pending.keys(), (canvas) => canvases.indexOf(canvas)),
	});
	for (const canvas of canvases) {
		if (!canvas.width || !canvas.height || !canvas.getClientRects().length) continue;
		const empty = doc.createElement("canvas");
		empty.width = canvas.width;
		empty.height = canvas.height;
		const blank = empty.toDataURL();
		const png = readCanvas(canvas);
		emitCaptureDiagnostic("canvas.initial", {
			index: canvases.indexOf(canvas), blank: png === blank, exportBlocked: png === null,
			pngLength: png?.length ?? 0,
		});
		if (png === blank) pending.set(canvas, { blank, width: canvas.width, height: canvas.height });
		else if (png !== null) snapshots.set(canvas, png);
	}
	if (!pending.size) {
		report("initial-images");
		return snapshots;
	}
	return new Promise((resolve, reject) => {
		const original = Reflect.get(win, "requestAnimationFrame");
		let active = true;
		const cleanup = (): void => {
			active = false;
			win.clearTimeout(deadline);
			win.clearInterval(heartbeat);
			if (win.requestAnimationFrame === captureFrame) win.requestAnimationFrame = original;
		};
		const captureFrame: typeof win.requestAnimationFrame = (callback) => {
			if (active) requestedFrames += 1;
			const id: unknown = original.call(win, (time: number) => {
				try {
					callback(time);
				} finally {
					if (active) {
						completedFrames += 1;
						try {
							for (const [canvas, state] of pending) {
								if (canvas.width !== state.width || canvas.height !== state.height) {
									const empty = doc.createElement("canvas");
									empty.width = state.width = canvas.width;
									empty.height = state.height = canvas.height;
									state.blank = empty.toDataURL();
								}
								const png = readCanvas(canvas);
								if (png === null) {
									pending.delete(canvas);
								} else if (png !== state.blank) {
									emitCaptureDiagnostic("canvas.frame", {
										index: canvases.indexOf(canvas), pngLength: png.length, time,
									});
									snapshots.set(canvas, png);
									pending.delete(canvas);
								}
							}
							if (!pending.size) {
								cleanup();
								report("rendered");
								resolve(snapshots);
							}
						} catch (error) {
							cleanup();
							emitCaptureDiagnostic("canvas.error", { error: String(error) });
							reject(error instanceof Error ? error : new Error(String(error)));
						}
					}
				}
			});
			if (typeof id !== "number") throw new Error("The capture page returned no animation frame ID.");
			return id;
		};
		// WebGL may discard pixels after the render callback; sample before the browser clears them.
		win.requestAnimationFrame = captureFrame;
		const heartbeat = win.setInterval(() => emitCaptureDiagnostic("canvas.wait", {
			elapsedMs: Math.round(win.performance.now() - started), requestedFrames, completedFrames,
			hookInstalled: win.requestAnimationFrame === captureFrame,
			visibility: doc.visibilityState, pending: pending.size,
		}), 1000);
		const deadline = win.setTimeout(() => {
			cleanup();
			report("deadline");
			resolve(snapshots);
		}, 5000);
	});
}
