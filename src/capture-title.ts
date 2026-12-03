const TRANSIENT_TITLE = /^(?:updating|loading|please wait)(?:\s*(?:\.{1,3}|\u2026))?$/i;

export function readCaptureTitle(doc: Document, previous = ""): string {
	const candidates = [
		doc.querySelector<HTMLMetaElement>('meta[name="citation_title"]')?.content,
		doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content,
		doc.querySelector<HTMLMetaElement>('meta[name="DC.title"]')?.content,
		doc.title,
		previous,
	];
	return candidates.map((value) => value?.trim() ?? "")
		.find((value) => value && !TRANSIENT_TITLE.test(value)) ?? "";
}
