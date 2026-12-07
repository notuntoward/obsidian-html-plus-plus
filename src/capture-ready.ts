import { readCaptureTitle } from "./capture-title";

const LOADING_CONTENT = "._dash-loading, [aria-busy='true']";

export function waitForRenderedPage(doc: Document): Promise<string> {
	const win = doc.defaultView;
	if (!win) return Promise.reject(new Error("The capture page has no window."));
	return new Promise((resolve, reject) => {
		const started = win.performance.now();
		let title = readCaptureTitle(doc);
		let quietTimer: number;
		const finish = (): void => {
			observer.disconnect();
			win.clearTimeout(quietTimer);
			win.clearTimeout(deadline);
			if (doc.querySelector(LOADING_CONTENT)) {
				reject(new Error("The page is still loading its content. Try preparing it again."));
			} else {
				resolve(readCaptureTitle(doc, title));
			}
		};
		const check = (): void => {
			if (doc.querySelector(LOADING_CONTENT)) {
				quietTimer = win.setTimeout(check, 1000);
			} else {
				finish();
			}
		};
		const observer = new win.MutationObserver(() => {
			title = readCaptureTitle(doc, title);
			win.clearTimeout(quietTimer);
			quietTimer = win.setTimeout(check, Math.max(1000, 2000 - (win.performance.now() - started)));
		});
		observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
		quietTimer = win.setTimeout(check, 2000);
		// Live dashboards may never become idle; capture their rendered state after a bounded wait.
		const deadline = win.setTimeout(finish, 15_000);
	});
}
