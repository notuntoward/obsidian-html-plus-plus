import { parse, type DefaultTreeAdapterMap } from "parse5";

type Element = DefaultTreeAdapterMap["element"];
type Node = DefaultTreeAdapterMap["node"];

function attribute(element: Element, name: string): string {
	return element.attrs.find((item) => item.name === name)?.value ?? "";
}

function isEmbeddedImage(element: Element): boolean {
	if (element.tagName !== "img") return false;
	if (attribute(element, "aria-label") === "image unavailable" &&
		attribute(element, "class").split(/\s+/).includes("hide-when-no-script")) return false;
	return /^data:image\//i.test(attribute(element, "src") || attribute(element, "srcset"));
}

function isEmbeddedDomImage(element: globalThis.Element): boolean {
	if (element.localName !== "img") return false;
	if (element.getAttribute("aria-label") === "image unavailable" &&
		element.classList.contains("hide-when-no-script")) return false;
	return /^data:image\//i.test(element.getAttribute("src") || element.getAttribute("srcset") || "");
}

export function hideObscuringImagePlaceholders(doc: Document): void {
	for (const placeholder of Array.from(doc.querySelectorAll<HTMLImageElement>(
		'img.hide-when-no-script[aria-label="image unavailable"]',
	))) {
		const siblings = Array.from(placeholder.parentElement?.children ?? []);
		const hasEmbeddedImage = siblings.some((sibling) =>
			sibling !== placeholder && (isEmbeddedDomImage(sibling) ||
				(sibling.localName === "picture" && Array.from(sibling.children).some(isEmbeddedDomImage))),
		);
		if (hasEmbeddedImage) placeholder.setAttribute("data-hpp-sandbox-hidden", "");
	}
}

export function removeObscuringImagePlaceholders(source: string): string {
	if (!source.includes("hide-when-no-script")) return source;
	const doc = parse(source, { sourceCodeLocationInfo: true });
	const pending: Node[] = [doc];
	const removals: Array<{ start: number; end: number }> = [];
	while (pending.length) {
		const node = pending.pop();
		if (!node || !("childNodes" in node)) continue;
		const children = node.childNodes.filter((child): child is Element => "tagName" in child);
		for (const child of children) {
			if (child.tagName !== "img" || attribute(child, "aria-label") !== "image unavailable" ||
				!attribute(child, "class").split(/\s+/).includes("hide-when-no-script")) continue;
			const embedded = children.some((sibling) => sibling !== child &&
				(isEmbeddedImage(sibling) ||
					(sibling.tagName === "picture" && sibling.childNodes.some((image) => "tagName" in image && isEmbeddedImage(image)))),
			);
			if (embedded) {
				const location = child.sourceCodeLocation;
				if (!location) throw new Error("Cannot locate an unavailable-image overlay in the captured HTML.");
				removals.push({ start: location.startOffset, end: location.endOffset });
			}
		}
		pending.push(...node.childNodes);
	}
	for (const { start, end } of removals.sort((a, b) => b.start - a.start)) {
		source = source.slice(0, start) + source.slice(end);
	}
	return source;
}
