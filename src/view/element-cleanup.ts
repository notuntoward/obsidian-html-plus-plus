import { Modal, type App } from "obsidian";
import type { ElementCleanupPlan } from "./element-cut-patches";

export interface CleanupPreviewOptions {
	mode: "remove" | "keep";
	plan: ElementCleanupPlan;
	affectedBacklinks: string[];
	blockedReason?: string;
}

class ElementCleanupPreviewModal extends Modal {
	private settled = false;
	private readonly onKeydown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") return;
		event.preventDefault();
		this.finishChoice(false);
	};

	constructor(
		app: App,
		private readonly options: CleanupPreviewOptions,
		private readonly finish: (confirmed: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.contentEl.ownerDocument.addEventListener("keydown", this.onKeydown);
		const { mode, plan, affectedBacklinks, blockedReason } = this.options;
		this.setTitle(mode === "keep" ? "Keep only this content" : "Remove element");
		this.contentEl.createEl("p", {
			text: `This edit removes ${plan.removedElements.length} element(s) from the saved HTML.`,
		});
		const removed = this.contentEl.createEl("ul", { cls: "hpp-cleanup-preview-list" });
		for (const element of plan.removedElements) {
			const identity = [
				`<${element.tagName}>`,
				element.id ? `#${element.id}` : "",
				...element.className.split(/\s+/).filter(Boolean).map((name) => `.${name}`),
			].filter(Boolean).join(" ");
			removed.createEl("li", { text: identity });
		}
		if (plan.affectedAnnotations.length) {
			this.addImpactList("Affected saved annotations", plan.affectedAnnotations);
		}
		if (affectedBacklinks.length) this.addImpactList("Affected backlinks", affectedBacklinks);
		if (blockedReason) this.contentEl.createEl("p", { cls: "hpp-cleanup-warning", text: blockedReason });

		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		if (!blockedReason) {
			const confirm = buttons.createEl("button", {
				text: mode === "keep" ? "Keep this content" : "Remove element",
			});
			confirm.addClass("mod-warning");
			confirm.addEventListener("click", () => this.finishChoice(true));
		}
		const cancel = buttons.createEl("button", { text: blockedReason ? "Close" : "Cancel" });
		cancel.addClass("mod-cancel");
		cancel.focus();
		cancel.addEventListener("click", () => this.finishChoice(false));
	}

	onClose(): void {
		this.contentEl.ownerDocument.removeEventListener("keydown", this.onKeydown);
		if (!this.settled) {
			this.settled = true;
			this.finish(false);
		}
	}

	private addImpactList(title: string, values: string[]): void {
		this.contentEl.createEl("h4", { text: title });
		const list = this.contentEl.createEl("ul", { cls: "hpp-cleanup-preview-list" });
		for (const value of values) list.createEl("li", { text: value });
	}

	private finishChoice(confirmed: boolean): void {
		if (this.settled) return;
		this.settled = true;
		this.finish(confirmed);
		this.close();
	}
}

export function confirmElementCleanup(app: App, options: CleanupPreviewOptions): Promise<boolean> {
	return new Promise((resolve) => {
		new ElementCleanupPreviewModal(app, options, resolve).open();
	});
}
