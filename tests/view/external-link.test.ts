import { describe, expect, it, vi } from "vitest";
import { App, TFile } from "obsidian";
import { MockNotice } from "commons/testing/obsidian-mock";
import { openFileInLeaf } from "commons/workspace";
import { externalAnnotationUrl, openExternalAnnotation } from "../../src/view/external-link";

vi.mock("commons/workspace", () => ({ openFileInLeaf: vi.fn() }));

describe("external annotation links", () => {
	it("encodes the vault, external path and quote for an Obsidian URI", () => {
		const app = new App();
		Object.defineProperty(app.vault, "getName", { value: () => "My Vault" });
		const file = new TFile();
		file.path = "file:C:/Examples/a + #1.html";
		const subpath = "#q=one+two%2Bthree&p=&s=";

		const url = new URL(externalAnnotationUrl(app, file, subpath)!);
		expect(url.protocol).toBe("obsidian:");
		expect(url.hostname).toBe("html-plus-plus");
		expect(url.searchParams.get("vault")).toBe("My Vault");
		expect(url.searchParams.get("file")).toBe(file.path);
		expect(url.searchParams.get("subpath")).toBe(subpath);
		const rawFile = url.search.slice(1).split("&").find((part) => part.startsWith("file="))!.slice(5);
		expect(decodeURIComponent(rawFile)).toBe(file.path);
		const rawVault = url.search.slice(1).split("&").find((part) => part.startsWith("vault="))!.slice(6);
		const rawSubpath = url.search.slice(1).split("&").find((part) => part.startsWith("subpath="))!.slice(8);
		expect(decodeURIComponent(rawVault)).toBe("My Vault");
		expect(decodeURIComponent(rawSubpath)).toBe(subpath);
		file.path = "inside.html";
		expect(externalAnnotationUrl(app, file, subpath)).toBeNull();
	});

	it("opens the external file with its annotation subpath", async () => {
		const app = new App();
		const file = new TFile();
		file.path = "file:C:/Examples/example.html";
		file.extension = "html";
		Object.defineProperty(app.vault, "getFileByPath", { value: () => file });
		vi.mocked(openFileInLeaf).mockClear();
		const subpath = "#hl=1";

		await openExternalAnnotation(app, { action: "html-plus-plus", file: file.path, subpath });

		expect(openFileInLeaf).toHaveBeenCalledWith(app, file, { eState: { subpath } });
	});

	it("reports invalid or missing external targets instead of opening them", async () => {
		const app = new App();
		Object.defineProperty(app.vault, "getFileByPath", { value: () => null });
		vi.mocked(openFileInLeaf).mockClear();
		MockNotice.notices.length = 0;

		await openExternalAnnotation(app, { action: "html-plus-plus", file: "inside.html", subpath: "#hl=1" });
		await openExternalAnnotation(app, { action: "html-plus-plus", file: "file:C:/missing.html", subpath: "#hl=1" });

		expect(openFileInLeaf).not.toHaveBeenCalled();
		expect(MockNotice.notices).toEqual([
			expect.objectContaining({ message: "HTML++ could not open an invalid external annotation link." }),
			expect.objectContaining({ message: "HTML++ could not find the external snapshot for this link." }),
		]);
	});
});
