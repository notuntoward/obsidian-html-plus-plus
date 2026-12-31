export const HTML_THUMBNAIL_STRIPE_WIDTH = 114;

export interface ThumbnailMetrics {
	stripeWidth: number;
	contentWidth: number;
	contentHeight: number;
	scale: number;
}

export interface ThumbnailIndicator {
	top: number;
	height: number;
}

export function computeThumbnailMetrics(contentWidth: number, contentHeight: number, stripeWidth = HTML_THUMBNAIL_STRIPE_WIDTH): ThumbnailMetrics {
	const safeWidth = Math.max(1, contentWidth);
	const safeHeight = Math.max(1, contentHeight);
	const scale = stripeWidth / safeWidth;
	return { stripeWidth, contentWidth: safeWidth, contentHeight: safeHeight, scale };
}

export function thumbnailIndicator(metrics: ThumbnailMetrics, scrollTop: number, viewportHeight: number): ThumbnailIndicator {
	const clampedScroll = Math.max(0, Math.min(scrollTop, Math.max(0, metrics.contentHeight - viewportHeight)));
	return {
		top: Math.max(0, clampedScroll * metrics.scale),
		height: Math.max(1, Math.max(1, viewportHeight) * metrics.scale),
	};
}

export function thumbnailScrollTop(metrics: ThumbnailMetrics, yInStripe: number, viewportHeight: number): number {
	const maxScroll = Math.max(0, metrics.contentHeight - Math.max(1, viewportHeight));
	const target = yInStripe / metrics.scale - Math.max(1, viewportHeight) / 2;
	return Math.max(0, Math.min(maxScroll, target));
}

export interface HtmlThumbnailsOptions {
	sourceFrame(): HTMLIFrameElement | null;
	onNavigate?(): void;
}

export interface HtmlThumbnailsPanel {
	readonly element: HTMLElement;
	readonly visible: boolean;
	show(): void;
	hide(): void;
	toggle(): boolean;
	refresh(): void;
	updateIndicator(): void;
	destroy(): void;
}

function sourceScroll(frame: HTMLIFrameElement): { top: number; viewportHeight: number; viewportWidth: number } {
	const doc = frame.contentDocument;
	const win = frame.contentWindow;
	const scrolling = doc?.scrollingElement ?? doc?.documentElement ?? doc?.body;
	const top = Number(win?.scrollY ?? scrolling?.scrollTop ?? 0);
	const viewportHeight = Number(win?.innerHeight ?? doc?.documentElement?.clientHeight ?? 1);
	const viewportWidth = Number(doc?.documentElement?.clientWidth ?? win?.innerWidth ?? 1);
	return {
		top: Number.isFinite(top) && top > 0 ? top : 0,
		viewportHeight: Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 1,
		viewportWidth: Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1,
	};
}

function rewriteViewportUnits(css: string, viewportWidth: number, viewportHeight: number): string {
	const safeWidth = Math.max(1, viewportWidth);
	const safeHeight = Math.max(1, viewportHeight);
	const unit = (value: number): string => `${Number(value.toFixed(3))}px`;
	return css.replace(
		/(-?(?:\d+\.?\d*|\.\d+))(dvh|svh|lvh|vh|vmin|vmax)(?![a-z])/gi,
		(_match, raw: string, rawUnit: string) => {
			const value = Number(raw);
			const name = rawUnit.toLowerCase();
			if (name === "vmin") return unit(value * Math.min(safeWidth, safeHeight) / 100);
			if (name === "vmax") return unit(value * Math.max(safeWidth, safeHeight) / 100);
			return unit(value * safeHeight / 100);
		},
	);
}

function sanitizedCloneHtml(doc: Document, viewportWidth: number, viewportHeight: number): string {
	const root = doc.documentElement.cloneNode(true) as HTMLElement;
	for (const element of Array.from(root.querySelectorAll("script, iframe, object, embed, video, audio, [data-hpp-ui], [data-hpp-annotation-ui]"))) {
		element.remove();
	}
	for (const element of Array.from(root.querySelectorAll("style"))) {
		element.textContent = rewriteViewportUnits(element.textContent ?? "", viewportWidth, viewportHeight);
	}
	for (const element of [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]) {
		for (const attr of Array.from(element.attributes)) {
			if (/^on/i.test(attr.name)) element.removeAttribute(attr.name);
			if (attr.name === "style") element.setAttribute("style", rewriteViewportUnits(attr.value, viewportWidth, viewportHeight));
		}
		const tag = element.tagName.toLowerCase();
		if (tag === "link") {
			const href = element.getAttribute("href") ?? "";
			if (/^(https?:)?\/\//i.test(href)) element.remove();
		}
		if (tag === "img" || tag === "source") {
			const src = element.getAttribute("src") ?? element.getAttribute("srcset") ?? "";
			if (/^(https?:)?\/\//i.test(src)) element.removeAttribute("src");
			element.removeAttribute("srcset");
			element.removeAttribute("loading");
		}
	}
	return `<!doctype html>${root.outerHTML}`;
}

export function createHtmlThumbnails(parent: HTMLElement, options: HtmlThumbnailsOptions): HtmlThumbnailsPanel {
	const doc = parent.ownerDocument;
	const element = doc.createElement("aside");
	element.className = "hpp-html-thumbnails";
	element.setAttribute("aria-label", "Thumbnails");
	element.hidden = true;
	const scroll = doc.createElement("div");
	scroll.className = "hpp-html-thumbnail-scroll";
	const stage = doc.createElement("div");
	stage.className = "hpp-html-thumbnail-stage";
	const sheet = doc.createElement("div");
	sheet.className = "hpp-html-thumbnail-page";
	const clone = doc.createElement("iframe");
	clone.className = "hpp-html-thumbnail-clone";
	clone.setAttribute("sandbox", "allow-same-origin");
	clone.setAttribute("aria-hidden", "true");
	clone.tabIndex = -1;
	const indicator = doc.createElement("div");
	indicator.className = "hpp-html-thumbnail-viewport";
	indicator.setAttribute("aria-hidden", "true");
	// Like PDF thumbnails, the tints frame the opaque page: accent is current, gray is pointed at.
	const candidate = doc.createElement("div");
	candidate.className = "hpp-html-thumbnail-candidate";
	candidate.setAttribute("aria-hidden", "true");
	candidate.hidden = true;
	sheet.append(clone);
	stage.append(candidate, indicator, sheet);
	scroll.append(stage);
	element.append(scroll);
	parent.append(element);

	let metrics: ThumbnailMetrics | null = null;
	let dragging = false;
	let destroyed = false;
	let pendingAutoScroll: number | null = null;
	let lastManualScroll = 0;
	let cloneUrl: string | null = null;
	let builtDoc: Document | null = null;
	let builtWidth = 0;
	let builtHeight = 0;
	let builtViewportWidth = 0;
	let builtViewportHeight = 0;

	const setScrollTop = (value: number): void => {
		const next = Math.max(0, Math.min(Math.max(0, scroll.scrollHeight - scroll.clientHeight), value));
		if (next === scroll.scrollTop) return;
		pendingAutoScroll = next;
		scroll.scrollTop = next;
	};
	const onThumbnailScroll = (): void => {
		if (pendingAutoScroll !== null && Math.abs(scroll.scrollTop - pendingAutoScroll) < 1) {
			pendingAutoScroll = null;
			return;
		}
		pendingAutoScroll = null;
		lastManualScroll = Date.now();
	};
	scroll.addEventListener("scroll", onThumbnailScroll, { passive: true });
	const onWheel = (event: WheelEvent): void => {
		if (event.ctrlKey) return;
		const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
		const delta = event.deltaY * unit;
		if (!delta) return;
		event.preventDefault();
		lastManualScroll = Date.now();
		setScrollTop(scroll.scrollTop + delta);
	};
	scroll.addEventListener("wheel", onWheel, { passive: false });
	const applyIndicator = (top: number, height: number): void => {
		indicator.style.top = `${top}px`;
		indicator.style.height = `${Math.max(1, height)}px`;
		if (Date.now() - lastManualScroll < 500) return;
		const viewHeight = scroll.clientHeight;
		if (viewHeight <= 0) return;
		const margin = 8;
		const viewTop = scroll.scrollTop;
		if (top < viewTop + margin) setScrollTop(top - margin);
		else if (top + height > viewTop + viewHeight - margin) {
			setScrollTop(top + height - viewHeight + margin);
		}
	};

	const updateIndicator = (): void => {
		if (destroyed || !metrics) return;
		const frame = options.sourceFrame();
		if (!frame) return;
		const position = sourceScroll(frame);
		const next = thumbnailIndicator(metrics, position.top, position.viewportHeight);
		applyIndicator(next.top, next.height);
	};

	const showCandidate = (clientY: number): void => {
		const frame = options.sourceFrame();
		if (!metrics || !frame) return;
		const position = sourceScroll(frame);
		const top = thumbnailScrollTop(metrics, clientY - stage.getBoundingClientRect().top, position.viewportHeight);
		const next = thumbnailIndicator(metrics, top, position.viewportHeight);
		candidate.style.top = `${next.top}px`;
		candidate.style.height = `${next.height}px`;
		candidate.hidden = false;
	};
	const hideCandidate = (): void => { candidate.hidden = true; };

	const scrollSourceTo = (scrollTop: number): void => {
		const frame = options.sourceFrame();
		const win = frame?.contentWindow;
		const sourceDoc = frame?.contentDocument;
		if (!frame || !win || !sourceDoc) return;
		try {
			win.scrollTo(0, Math.max(0, scrollTop));
		} catch {
			const target = sourceDoc.scrollingElement ?? sourceDoc.documentElement ?? sourceDoc.body;
			if (target) target.scrollTop = Math.max(0, scrollTop);
		}
		options.onNavigate?.();
		updateIndicator();
	};

	const jumpToPointer = (clientY: number): void => {
		if (!metrics) return;
		const frame = options.sourceFrame();
		if (!frame) return;
		const stageRect = stage.getBoundingClientRect();
		const position = sourceScroll(frame);
		scrollSourceTo(thumbnailScrollTop(metrics, clientY - stageRect.top, position.viewportHeight));
	};

	const onPointerDown = (event: PointerEvent): void => {
		if (event.button !== 0 || !metrics) return;
		dragging = true;
		event.preventDefault();
		stage.setPointerCapture?.(event.pointerId);
		jumpToPointer(event.clientY);
	};
	const onPointerMove = (event: PointerEvent): void => {
		if (dragging) jumpToPointer(event.clientY);
		if (event.pointerType !== "touch") showCandidate(event.clientY);
	};
	const onPointerUp = (event: PointerEvent): void => {
		if (!dragging) return;
		dragging = false;
		stage.releasePointerCapture?.(event.pointerId);
	};
	stage.addEventListener("pointerdown", onPointerDown);
	stage.addEventListener("pointermove", onPointerMove);
	stage.addEventListener("pointerup", onPointerUp);
	stage.addEventListener("pointercancel", onPointerUp);
	stage.addEventListener("pointerleave", hideCandidate);

	const refresh = (): void => {
		if (destroyed) return;
		const frame = options.sourceFrame();
		const sourceDoc = frame?.contentDocument;
		const sourceWin = frame?.contentWindow;
		if (!frame || !sourceDoc || !sourceDoc.documentElement || !sourceWin) {
			metrics = null;
			builtDoc = null;
			builtWidth = 0;
			builtHeight = 0;
			builtViewportWidth = 0;
			builtViewportHeight = 0;
			if (cloneUrl) {
				doc.defaultView?.URL.revokeObjectURL(cloneUrl);
				cloneUrl = null;
			}
			clone.removeAttribute("src");
			indicator.hidden = true;
			stage.classList.add("is-empty");
			return;
		}
		const position = sourceScroll(frame);
		const contentWidth = Math.max(1, sourceDoc.documentElement.clientWidth || position.viewportWidth);
		const contentHeight = Math.max(1, sourceDoc.documentElement.scrollHeight || sourceDoc.body?.scrollHeight || 1);
		if (metrics && builtDoc === sourceDoc && builtWidth === contentWidth && builtHeight === contentHeight &&
			builtViewportWidth === position.viewportWidth && builtViewportHeight === position.viewportHeight && cloneUrl) {
			indicator.hidden = false;
			updateIndicator();
			return;
		}
		builtDoc = sourceDoc;
		builtWidth = contentWidth;
		builtHeight = contentHeight;
		builtViewportWidth = position.viewportWidth;
		builtViewportHeight = position.viewportHeight;
		stage.classList.remove("is-empty");
		metrics = computeThumbnailMetrics(contentWidth, contentHeight, HTML_THUMBNAIL_STRIPE_WIDTH);
		sheet.style.width = `${metrics.stripeWidth}px`;
		stage.style.height = `${Math.max(1, contentHeight * metrics.scale)}px`;
		sheet.style.height = stage.style.height;
		clone.style.width = `${contentWidth}px`;
		clone.style.height = `${contentHeight}px`;
		clone.style.transform = `scale(${metrics.scale})`;
		const urlApi = doc.defaultView?.URL;
		if (!urlApi) return;
		if (cloneUrl) urlApi.revokeObjectURL(cloneUrl);
		cloneUrl = urlApi.createObjectURL(new Blob([sanitizedCloneHtml(sourceDoc, contentWidth, position.viewportHeight)], { type: "text/html" }));
		clone.src = cloneUrl;
		indicator.hidden = false;
		updateIndicator();
	};

	const show = (): void => {
		element.hidden = false;
		refresh();
	};
	const hide = (): void => {
		element.hidden = true;
		dragging = false;
	};

	refresh();

	return {
		element,
		get visible() { return !element.hidden; },
		show,
		hide,
		toggle(): boolean {
			if (element.hidden) {
				show();
				return true;
			}
			hide();
			return false;
		},
		refresh,
		updateIndicator,
		destroy(): void {
			destroyed = true;
			dragging = false;
			if (cloneUrl) {
				doc.defaultView?.URL.revokeObjectURL(cloneUrl);
				cloneUrl = null;
			}
			scroll.removeEventListener("scroll", onThumbnailScroll);
			scroll.removeEventListener("wheel", onWheel);
			stage.removeEventListener("pointerdown", onPointerDown);
			stage.removeEventListener("pointermove", onPointerMove);
			stage.removeEventListener("pointerup", onPointerUp);
			stage.removeEventListener("pointercancel", onPointerUp);
			metrics = null;
			element.remove();
		},
	};
}
