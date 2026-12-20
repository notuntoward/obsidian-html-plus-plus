import { Modal, Notice, type App } from "obsidian";

const STORAGE_KEY = "html-plus-plus-note-drafts";

export interface NoteDraft {
	token: string;
	path: string;
	noteId: string;
	text: string;
}

function isNoteDraft(item: unknown): item is NoteDraft {
	return typeof item === "object" && item !== null &&
		"token" in item && typeof item.token === "string" &&
		"path" in item && typeof item.path === "string" &&
		"noteId" in item && typeof item.noteId === "string" &&
		"text" in item && typeof item.text === "string";
}

/** A recovery-storage key for one note editor session. */
export function newNoteDraftToken(): string {
	return Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
}

export function readNoteDrafts(app: App): NoteDraft[] {
	const stored: unknown = app.loadLocalStorage(STORAGE_KEY);
	if (stored === null) return [];
	if (!Array.isArray(stored) || !stored.every(isNoteDraft)) {
		throw new Error("Stored HTML++ note drafts have an unexpected format.");
	}
	return stored;
}

export function storeNoteDraft(app: App, draft: NoteDraft): void {
	const drafts = readNoteDrafts(app).filter((entry) => entry.token !== draft.token);
	drafts.push(draft);
	app.saveLocalStorage(STORAGE_KEY, drafts);
}

export function removeNoteDraft(app: App, token: string, text: string): void {
	const drafts = readNoteDrafts(app);
	const remaining = drafts.filter((entry) => entry.token !== token || entry.text !== text);
	if (remaining.length !== drafts.length) app.saveLocalStorage(STORAGE_KEY, remaining.length ? remaining : null);
}

export class NoteDraftRecoveryModal extends Modal {
	constructor(
		app: App,
		private readonly additional: NoteDraft[] = [],
		private readonly includeStored = true,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle("Recover unsaved HTML++ notes");
		this.contentEl.addClass("hpp-draft-recovery");
		this.renderDrafts();
	}

	private renderDrafts(): void {
		this.contentEl.empty();
		let drafts: NoteDraft[];
		try {
			const stored = this.includeStored ? readNoteDrafts(this.app) : [];
			drafts = [...this.additional, ...stored.filter((draft) => !this.additional.some((entry) => entry.token === draft.token))];
		} catch (error) {
			new Notice("HTML++ could not read saved note drafts: " + String(error), 0);
			drafts = this.additional;
		}
		if (!drafts.length) {
			this.contentEl.createEl("p", { text: "There are no saved note drafts." });
			return;
		}
		this.contentEl.createEl("p", { text: "Copy unsaved text before removing a draft." });
		for (const draft of drafts) {
			const section = this.contentEl.createEl("section");
			section.createEl("p", { text: `${draft.path} — note ${draft.noteId}` });
			const text = section.createEl("textarea", { attr: { "aria-label": `Draft for ${draft.path}, note ${draft.noteId}` } });
			text.value = draft.text;
			text.readOnly = true;
			const remove = section.createEl("button", { text: "Remove recovered draft" });
			remove.addEventListener("click", () => {
				try {
					removeNoteDraft(this.app, draft.token, draft.text);
					const index = this.additional.findIndex((entry) => entry.token === draft.token && entry.text === draft.text);
					if (index >= 0) this.additional.splice(index, 1);
					this.renderDrafts();
				} catch (error) {
					new Notice("HTML++ could not remove the recovered draft: " + String(error), 0);
				}
			});
		}
	}
}
