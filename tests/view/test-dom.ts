/**
 * Give jsdom elements the Obsidian DOM conveniences the production code uses
 * (`createEl`, `createSpan`). Obsidian patches these onto the HTMLElement
 * prototype, but jsdom does not. Pop-out documents live in a different realm,
 * so the patch is applied to the prototype of the realm `doc` uses.
 * Returns a restore function.
 */
export function installObsidianDomExtensions(doc: Document): () => void {
	let proto = Object.getPrototypeOf(doc.createElement("div")) as Record<string, unknown> & object;
	while (proto && Object.getPrototypeOf(proto) && (proto as { constructor?: { name?: string } }).constructor?.name !== "HTMLElement") {
		proto = Object.getPrototypeOf(proto) as typeof proto;
	}
	const target = proto as {
		createEl?: unknown;
		createSpan?: unknown;
	};
	const original = { createEl: target.createEl, createSpan: target.createSpan };
	const createEl = function (this: HTMLElement, tag: string, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
		const element = doc.createElement(tag);
		if (options?.cls) element.className = options.cls;
		if (options?.text !== undefined) element.textContent = options.text;
		if (options?.attr) for (const [key, value] of Object.entries(options.attr)) element.setAttribute(key, value);
		this.append(element);
		return element;
	};
	const createSpan = function (this: HTMLElement, options?: { cls?: string; text?: string; attr?: Record<string, string> }) {
		return createEl.call(this, "span", options);
	};
	target.createEl = createEl;
	target.createSpan = createSpan;
	return () => {
		if (original.createEl === undefined) delete target.createEl;
		else target.createEl = original.createEl;
		if (original.createSpan === undefined) delete target.createSpan;
		else target.createSpan = original.createSpan;
	};
}
