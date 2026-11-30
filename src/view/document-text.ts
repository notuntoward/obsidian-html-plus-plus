import {
	createDocumentTextIndex as createSharedDocumentTextIndex,
	type DocumentTextIndex,
} from "commons/search";

export type { DocumentTextIndex } from "commons/search";

export function createDocumentTextIndex(root: HTMLElement): DocumentTextIndex {
	return createSharedDocumentTextIndex(
		root,
		(element) => element.closest("[data-hpp-ui]") !== null,
	);
}
