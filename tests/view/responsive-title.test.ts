import { afterEach, describe, expect, it } from "vitest";
import { applyResponsiveTitleRepair } from "../../src/view/responsive-title";

function rect(width: number, height: number): DOMRect {
	return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({}) } as DOMRect;
}

function mount(html: string): HTMLElement {
	const root = document.createElement("div");
	root.innerHTML = html;
	document.body.append(root);
	return root;
}

describe("responsive snapshot title repair", () => {
	afterEach(() => {
		document.body.innerHTML = "";
		document.head.querySelectorAll("style[data-hpp-responsive-title-styles]").forEach((style) => style.remove());
	});

	it("reveals a hidden only title and stacks it above its hero image", () => {
		const root = mount(`
			<header id="hero">
				<figure><img alt="hero"></figure>
				<div id="block">
					<div id="inner"><h1 style="display:none">Headline</h1></div>
					<div id="masthead">Masthead text</div>
				</div>
			</header>
		`);
		const image = root.querySelector("img")!;
		image.getBoundingClientRect = () => rect(800, 500);
		const masthead = root.querySelector("#masthead")!;
		masthead.getBoundingClientRect = () => rect(800, 60);
		const heading = root.querySelector<HTMLElement>("h1")!;
		const repair = applyResponsiveTitleRepair(document);

		expect(repair?.heading).toBe(heading);
		expect(heading.classList.contains("hpp-responsive-title")).toBe(true);
		expect(root.querySelector("#hero")!.classList.contains("hpp-responsive-header")).toBe(true);
		expect(root.querySelector("#block")!.classList.contains("hpp-responsive-title-block")).toBe(true);
		expect(root.querySelector("#masthead")!.classList.contains("hpp-responsive-header")).toBe(false);
		expect(root.querySelector("#inner")!.classList.contains("hpp-responsive-title-block")).toBe(false);
		expect(document.head.querySelector("style[data-hpp-responsive-title-styles]")?.textContent)
			.toContain(".hpp-responsive-title-block { order: -1 !important; }");
	});

	it("leaves the page alone when a title is already rendered", () => {
		const root = mount(`<header id="hero"><figure><img alt="hero"></figure><div id="block"><h1>Visible title</h1><h1 style="display:none">Duplicate</h1></div></header>`);
		root.querySelector("img")!.getBoundingClientRect = () => rect(800, 500);
		const visible = root.querySelector<HTMLElement>("h1")!;
		visible.getBoundingClientRect = () => rect(300, 40);
		const repair = applyResponsiveTitleRepair(document);

		expect(repair?.heading).toBe(visible);
		expect(repair?.header).toBeNull();
		expect(root.querySelectorAll(".hpp-responsive-title, .hpp-responsive-header, .hpp-responsive-title-block")).toHaveLength(0);
	});

	it("does not reveal a hidden title when there is no hero image to restack", () => {
		const root = mount(`<main><h1 style="display:none">Hidden title</h1><p>Body</p></main>`);
		const repair = applyResponsiveTitleRepair(document);

		expect(repair?.header).toBeNull();
		expect(root.querySelectorAll(".hpp-responsive-title, .hpp-responsive-header, .hpp-responsive-title-block")).toHaveLength(0);
	});

	it("does nothing when the document has no title", () => {
		mount(`<main><p>No heading</p></main>`);
		expect(applyResponsiveTitleRepair(document)).toBeNull();
	});
});
