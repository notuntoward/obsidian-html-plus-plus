import { Modal, Notice, type App } from "obsidian";

class PdfNoteModal extends Modal {
	private settled = false;

	constructor(app: App, private readonly owner: Document, private readonly finish: (value: string | null) => void,
		private readonly initialContents?: string) {
		super(app);
	}

	onOpen(): void {
		if (this.containerEl.ownerDocument !== this.owner && this.owner.defaultView && !this.owner.defaultView.closed) {
			// PDF.js can leave its hidden frame active when native Modal.open chooses a window.
			this.shouldRestoreSelection = false;
			this.owner.body.appendChild(this.containerEl);
		}

		if (this.containerEl.ownerDocument !== this.owner) {
			new Notice("HTML++ could not open the PDF note in its window. Focus the PDF and try again.", 0);
			this.complete(null);
			return;
		}
		this.setTitle(this.initialContents === undefined ? "Add PDF note" : "Edit PDF annotation contents");
		const input = this.contentEl.createEl("textarea", {
			cls: "hpp-infobar-input", attr: { "aria-label": "PDF note", rows: "6" },
		});
		input.value = this.initialContents ?? "";
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		const save = buttons.createEl("button", { text: "Save note", cls: "mod-cta" });
		const updateSave = () => {
			save.disabled = this.initialContents === undefined ? !input.value.trim() : input.value === this.initialContents;
		};
		updateSave();
		input.addEventListener("input", updateSave);
		save.addEventListener("click", () => this.complete(input.value));
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.complete(null));
		input.focus();
	}

	onClose(): void {
		if (!this.settled) {
			this.settled = true;
			this.finish(null);
		}
	}

	private complete(value: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.finish(value);
		this.close();
	}
}

export function requestPdfNote(app: App, owner: Document, initialContents?: string): Promise<string | null> {
	return new Promise((resolve) => new PdfNoteModal(app, owner, resolve, initialContents).open());
}

class PdfAnnotationDeleteModal extends Modal {
	private settled = false;

	constructor(app: App, private readonly owner: Document, private readonly finish: (value: boolean) => void) {
		super(app);
	}

	onOpen(): void {
		if (this.containerEl.ownerDocument !== this.owner) {
			new Notice("HTML++ could not open the PDF confirmation in its window. Focus the PDF and try again.", 0);
			this.complete(false);
			return;
		}
		this.setTitle("Delete PDF annotation?");
		this.contentEl.createEl("p", { text: "This removes the annotation from the PDF. You can undo it during this session." });
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Delete annotation", cls: "mod-warning" }).addEventListener("click", () => this.complete(true));
		buttons.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.complete(false));
	}

	onClose(): void {
		if (!this.settled) {
			this.settled = true;
			this.finish(false);
		}
	}

	private complete(value: boolean): void {
		if (this.settled) return;
		this.settled = true;
		this.finish(value);
		this.close();
	}
}

export function confirmPdfAnnotationDeletion(app: App, owner: Document): Promise<boolean> {
	return new Promise((resolve) => new PdfAnnotationDeleteModal(app, owner, resolve).open());
}
