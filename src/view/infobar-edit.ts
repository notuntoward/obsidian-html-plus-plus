import { Modal, type App } from "obsidian";

class InfobarEditModal extends Modal {
	private settled = false;
	private input: HTMLTextAreaElement | null = null;
	private readonly onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		this.finishChoice(null);
	};

	constructor(
		app: App,
		private readonly initialValue: string,
		private readonly finish: (value: string | null) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.contentEl.ownerDocument.addEventListener("keydown", this.onKeydown);
		this.setTitle("Edit SingleFile infobar");
		this.contentEl.createEl("p", { text: "Edit the message shown in this saved page's SingleFile infobar." });
		this.input = this.contentEl.createEl("textarea", {
			cls: "hpp-infobar-input",
			attr: { "aria-label": "Infobar message", rows: "6" },
		});
		this.input.value = this.initialValue;
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		const save = buttons.createEl("button", { text: "Save message" });
		save.addEventListener("click", () => this.finishChoice(this.input?.value ?? ""));
		const cancel = buttons.createEl("button", { text: "Cancel" });
		cancel.addClass("mod-cancel");
		cancel.focus();
		cancel.addEventListener("click", () => this.finishChoice(null));
	}

	onClose(): void {
		this.contentEl.ownerDocument.removeEventListener("keydown", this.onKeydown);
		if (!this.settled) {
			this.settled = true;
			this.finish(null);
		}
	}

	private finishChoice(value: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.finish(value);
		this.close();
	}
}

export function editInfobarMessage(app: App, initialValue: string): Promise<string | null> {
	return new Promise((resolve) => {
		new InfobarEditModal(app, initialValue, resolve).open();
	});
}
