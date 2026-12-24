const IGNORED_ANCESTORS = "nav, aside, footer, [hidden], [aria-hidden='true'], [inert], template, script, style, single-file-note, [data-hpp-ui], dialog";
const MEDIA_SELECTOR = "img, picture, video, figure, canvas";
const REVEAL_CLASS = "hpp-responsive-title";
const HEADER_CLASS = "hpp-responsive-header";
const TITLE_BLOCK_CLASS = "hpp-responsive-title-block";
const STYLE_ATTRIBUTE = "data-hpp-responsive-title-styles";

export interface ResponsiveTitleRepair {
	heading: HTMLElement;
	header: HTMLElement | null;
	titleBlock: HTMLElement | null;
}

function isRendered(element: HTMLElement, win: Window): boolean {
	const style = win.getComputedStyle(element);
	if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || style.opacity === "0") return false;
	const rect = element.getBoundingClientRect();
	return rect.width > 0 && rect.height > 0;
}

function isLargeMedia(element: Element, win: Window): boolean {
	const media = [
		...(element.matches(MEDIA_SELECTOR) ? [element] : []),
		...Array.from(element.querySelectorAll(MEDIA_SELECTOR)),
	];
	return media.some((item) => {
		if (win.getComputedStyle(item).display === "none") return false;
		const rect = item.getBoundingClientRect();
		return rect.width >= win.innerWidth * 0.5 || rect.height >= win.innerHeight * 0.35;
	});
}

function findTitleLayout(heading: HTMLElement, win: Window): { header: HTMLElement; titleBlock: HTMLElement } | null {
	const doc = heading.ownerDocument;
	let titleBlock: HTMLElement = heading;
	for (let depth = 0; depth < 8; depth++) {
		const header = titleBlock.parentElement;
		if (!header || header === doc.body || header === doc.documentElement) return null;
		if (Array.from(header.children).some((child) => child !== titleBlock && isLargeMedia(child, win))) {
			return { header, titleBlock };
		}
		titleBlock = header;
	}
	return null;
}

function installResponsiveTitleStyles(doc: Document): void {
	if (doc.head.querySelector(`style[${STYLE_ATTRIBUTE}]`)) return;
	const style = doc.createElement("style");
	style.setAttribute(STYLE_ATTRIBUTE, "");
	style.textContent = [
		`.${REVEAL_CLASS} { display: block !important; visibility: visible !important; }`,
		`.${HEADER_CLASS} { display: flex !important; flex-direction: column !important; height: auto !important; max-height: none !important; overflow: visible !important; }`,
		`.${TITLE_BLOCK_CLASS} { order: -1 !important; }`,
	].join("\n");
	doc.head.append(style);
}

function clearResponsiveTitleRepair(doc: Document): void {
	for (const element of Array.from(doc.querySelectorAll(`.${REVEAL_CLASS}, .${HEADER_CLASS}, .${TITLE_BLOCK_CLASS}`))) {
		element.classList.remove(REVEAL_CLASS, HEADER_CLASS, TITLE_BLOCK_CLASS);
	}
}

/**
 * Keeps a snapshot's page title visible and above its hero image. Responsive
 * captures can hide the only H1 at some widths, so the first hidden title is
 * revealed only when no title is rendered anywhere in the document.
 */
export function applyResponsiveTitleRepair(doc: Document): ResponsiveTitleRepair | null {
	const win = doc.defaultView;
	if (!win || !doc.head || !doc.body) return null;
	installResponsiveTitleStyles(doc);
	clearResponsiveTitleRepair(doc);
	const headings = Array.from(doc.querySelectorAll<HTMLElement>('h1, [role="heading"][aria-level="1"]'))
		.filter((heading) => !heading.closest(IGNORED_ANCESTORS) && (heading.textContent ?? "").trim().length > 0);
	const rendered = headings.find((heading) => isRendered(heading, win));
	if (rendered) return { heading: rendered, header: null, titleBlock: null };
	const heading = headings[0];
	if (!heading) return null;
	const layout = findTitleLayout(heading, win);
	if (!layout) return { heading, header: null, titleBlock: null };
	heading.classList.add(REVEAL_CLASS);
	layout.header.classList.add(HEADER_CLASS);
	layout.titleBlock.classList.add(TITLE_BLOCK_CLASS);
	return { heading, header: layout.header, titleBlock: layout.titleBlock };
}
