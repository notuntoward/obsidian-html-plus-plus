import { beforeEach, describe, expect, it, vi } from "vitest";
import { installObsidianDomExtensions } from "./test-dom";

vi.mock("obsidian", () => {
	class Modal {
		static last: Modal;
		containerEl = document.createElement("div");
		contentEl = document.createElement("div");
		title = "";
		constructor() { Modal.last = this; }
		setTitle(title: string) { this.title = title; }
		open() { (this as unknown as { onOpen(): void }).onOpen(); }
		close() { (this as unknown as { onClose(): void }).onClose(); }
	}
	return { Modal, Notice: vi.fn() };
});
import { Modal, type App } from "obsidian";
import { confirmPdfAnnotationDeletion, requestPdfNote } from "../../src/view/pdf-note-modal";

beforeEach(() => {
	installObsidianDomExtensions(document);
	(HTMLElement.prototype as HTMLElement & { createDiv: HTMLElement["createDiv"] }).createDiv = function (options) { return this.createEl("div", options); };
});

describe("PDF annotation editor", () => {
	it("prefills existing content and allows clearing it", async () => {
		const promise = requestPdfNote({} as App, document, "Original text");
		const modal = (Modal as unknown as { last: Modal }).last;
		const input = modal.contentEl.querySelector("textarea")!;
		const save = modal.contentEl.querySelector<HTMLButtonElement>("button")!;
		expect(input.value).toBe("Original text");
		expect(save.disabled).toBe(true);
		input.value = "";
		input.dispatchEvent(new Event("input"));
		expect(save.disabled).toBe(false);
		save.click();
		await expect(promise).resolves.toBe("");
	});
	it("requires explicit confirmation before deletion", async () => {
		const pending = confirmPdfAnnotationDeletion({} as App, document);
		const modal = (Modal as unknown as { last: Modal }).last;
		modal.contentEl.querySelectorAll("button")[1].click();
		await expect(pending).resolves.toBe(false);
		const confirmed = confirmPdfAnnotationDeletion({} as App, document);
		(Modal as unknown as { last: Modal }).last.contentEl.querySelector<HTMLButtonElement>("button")!.click();
		await expect(confirmed).resolves.toBe(true);
	});
	it("returns null when the editor is cancelled", async () => {
		const promise = requestPdfNote({} as App, document, "Original text");
		const modal = (Modal as unknown as { last: Modal }).last;
		modal.contentEl.querySelectorAll("button")[1].click();
		await expect(promise).resolves.toBeNull();
	});
});
