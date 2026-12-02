export * from "commons/testing/obsidian-mock";

export class Modal {
	modalEl = document.createElement("div");
	contentEl = document.createElement("div");
	constructor(public app: unknown) {
		this.modalEl.className = "modal";
		this.modalEl.append(this.contentEl);
	}
	setTitle(title: string): void {
		const heading = document.createElement("h2");
		heading.className = "modal-title";
		heading.textContent = title;
		this.modalEl.prepend(heading);
	}
	open(): void {
		document.body.append(this.modalEl);
		this.onOpen();
	}
	close(): void {
		this.onClose();
		this.modalEl.remove();
	}
	onOpen(): void {}
	onClose(): void {}
}

export class ButtonComponent {
	buttonEl: HTMLButtonElement;
	constructor(container: HTMLElement) {
		this.buttonEl = container.createEl("button");
	}
	setButtonText(text: string): this {
		this.buttonEl.textContent = text;
		return this;
	}
	setCta(): this {
		this.buttonEl.classList.add("mod-cta");
		return this;
	}
	onClick(callback: () => void): this {
		this.buttonEl.addEventListener("click", callback);
		return this;
	}
}

export function setIcon(el: HTMLElement, icon: string): void {
	el.dataset.icon = icon;
	const svg = el.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("fill", "none");
	svg.setAttribute("stroke", "currentColor");
	svg.setAttribute("stroke-width", "2");
	const circle = el.ownerDocument.createElementNS(svg.namespaceURI, "circle");
	circle.setAttribute("cx", "12");
	circle.setAttribute("cy", "12");
	circle.setAttribute("r", "9");
	if (icon === "loader-circle") circle.setAttribute("stroke-dasharray", "40 16");
	svg.append(circle);
	if (icon !== "loader-circle") {
		const path = el.ownerDocument.createElementNS(svg.namespaceURI, "path");
		path.setAttribute("d", icon === "circle-check" ? "M7 12 L10.5 15 L17 8" : "M12 7 V13 M12 16 V17");
		svg.append(path);
	}
	el.replaceChildren(svg);
}
