// Builds a small, deterministic PDF with a real text layer, so disposable specs
// can link to PDF text without committing binary fixtures.

interface PageLine {
	text: string;
	size: number;
	x: number;
	y: number;
	rotation?: number;
	/** Optional PDF literal-string body, for encoded glyph fixtures. */
	pdfString?: string;
	usesFiLigature?: boolean;
}

interface PageRect {
	rect: [number, number, number, number];
	color?: [number, number, number];
	/** An opaque appearance stream makes annotation paint detectable in raster crops. */
	appearance?: boolean;
	/** QuadPoints for a /Highlight annotation; omit for a /Square annotation. */
	quad?: [number, number, number, number, number, number, number, number];
}

interface OutlineSpec {
	title: string;
	page: number;
	offset?: { left: number; top: number; zoom?: number };
	items?: OutlineSpec[];
}

interface SyntheticPdfOptions {
	pageGeometry?: Partial<Record<number, { cropBox?: [number, number, number, number]; rotation?: number }>>;
	outline?: { title: string; page: number; offset?: { left: number; top: number; zoom?: number }; child?: { title: string; page: number } };
	outlines?: OutlineSpec[];
	/** Grey image XObjects drawn as [x, y, width, height] boxes, per page. */
	images?: Partial<Record<number, [number, number, number, number][]>>;
	/** Filled vector rectangles drawn as [x, y, width, height] boxes, per page. */
	paths?: Partial<Record<number, [number, number, number, number][]>>;
}

/** Minimal PDF with Helvetica text and optional rectangles; `pages` is one array of lines per page. */
export function buildSyntheticPdf(pages: PageLine[][], annotations: Partial<Record<number, PageRect[]>> = {}, background?: [number, number, number], pageHeight = 842, options: SyntheticPdfOptions = {}): Buffer {
	const objects: string[] = [];
	const add = (body: string): number => {
		objects.push(body);
		return objects.length;
	};
	const reserve = (): number => add("");
	const catalog = reserve();
	const pagesObj = reserve();
	const hasFiLigature = pages.some((lines) => lines.some((line) => line.usesFiLigature));
	let fontEncoding = "/Encoding /WinAnsiEncoding";
	if (hasFiLigature) {
		const toUnicodeMap = [
			"/CIDInit /ProcSet findresource begin",
			"12 dict begin",
			"begincmap",
			"/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
			"/CMapName /Adobe-Identity-UCS def",
			"/CMapType 2 def",
			"1 begincodespacerange",
			"<00> <FF>",
			"endcodespacerange",
			"1 beginbfchar",
			"<80> <00660069>",
			"endbfchar",
			"endcmap",
			"CMapName currentdict /CMap defineresource pop",
			"end",
			"end",
		].join("\n");
		const toUnicode = add("<< /Length " + Buffer.byteLength(toUnicodeMap, "latin1") + " >>\nstream\n" + toUnicodeMap + "\nendstream");
		fontEncoding = "/Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [128 /fi] >> /ToUnicode " + toUnicode + " 0 R";
	}
	const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica " + fontEncoding + " >>");
	const hasImages = Object.values(options.images ?? {}).some((boxes) => boxes?.length);
	const image = hasImages
		? add("<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\x60\xa0\xa0\x60\nendstream")
		: 0;
	const pageIds = pages.map((lines, index) => {
		const text = lines.map((line) => {
			const radians = (line.rotation ?? 0) * Math.PI / 180;
			const matrix = [Math.cos(radians), Math.sin(radians), -Math.sin(radians), Math.cos(radians)]
				.map((value) => Number(value.toFixed(6)))
				.join(" ");
			const pdfString = line.pdfString ?? line.text.replace(/[\\()]/g, "\\$&");
			return `BT /F1 ${line.size} Tf ${matrix} ${line.x} ${line.y} Tm (${pdfString}) Tj ET`;
		}).join("\n");
		const images = (options.images?.[index + 1] ?? []).map(([x, y, width, height]) => `\nq ${width} 0 0 ${height} ${x} ${y} cm /Im1 Do Q`).join("");
		const paths = (options.paths?.[index + 1] ?? []).map(([x, y, width, height]) =>
			`\nq 0.2 0.45 0.7 rg ${x} ${y} ${width} ${height} re f Q`).join("");
		// A page background makes the crop self-identifying even where no annotation covers it.
		const content = (background ? `q ${background.join(" ")} rg 0 0 595 ${pageHeight} re f Q\n` : "") + text + paths + images;
		const contents = add(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
		const rects = annotations[index + 1] ?? [];
		const annots = rects.length
			? " /Annots [" + rects.map(({ rect, color = [1, 1, 0], quad, appearance }) => {
				let ap = "";
				if (appearance) {
					const width = rect[2] - rect[0], height = rect[3] - rect[1];
					const paint = `q ${color.join(" ")} rg 0 0 ${width} ${height} re f Q`;
					const form = add(`<< /Type /XObject /Subtype /Form /BBox [0 0 ${width} ${height}] /Resources <<>> /Length ${Buffer.byteLength(paint, "latin1")} >>\nstream\n${paint}\nendstream`);
					ap = ` /AP << /N ${form} 0 R >>`;
				}
				return add(quad
					? `<< /Type /Annot /Subtype /Highlight /Rect [${rect.join(" ")}] /QuadPoints [${quad.join(" ")}] /C [${color.join(" ")}] /CA 0.5 /F 4${ap} >>`
					: `<< /Type /Annot /Subtype /Square /Rect [${rect.join(" ")}] /C [${color.join(" ")}] /CA 0.5 /F 4${ap} >>`) + " 0 R";
			}).join(" ") + "]"
			: "";
		const geometry = options.pageGeometry?.[index + 1] ?? {};
		const cropBox = geometry.cropBox;
		const rotation = geometry.rotation;
		if (cropBox && (!cropBox.every(Number.isFinite) || cropBox[0] < 0 || cropBox[1] < 0 || cropBox[2] > 595 || cropBox[3] > pageHeight || cropBox[0] >= cropBox[2] || cropBox[1] >= cropBox[3])) {
			throw new Error(`Invalid synthetic PDF crop box on page ${index + 1}`);
		}
		if (rotation !== undefined && ![0, 90, 180, 270].includes(rotation)) {
			throw new Error(`Invalid synthetic PDF rotation on page ${index + 1}`);
		}
		const crop = cropBox ? ` /CropBox [${cropBox.join(' ')}]` : '';
		const rotate = rotation && rotation !== 0 ? ` /Rotate ${rotation}` : '';
		return add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 ${pageHeight}]${crop}${rotate} /Resources << /Font << /F1 ${font} 0 R >>${image ? ` /XObject << /Im1 ${image} 0 R >>` : ""} >> /Contents ${contents} 0 R${annots} >>`);
	});
	let outlineRoot: number | undefined;
	if (options.outline) {
		const { title, page, offset, child } = options.outline;
		if (!title.trim() || !Number.isInteger(page) || page < 1 || page > pageIds.length) {
			throw new Error('Invalid synthetic PDF outline destination');
		}
		outlineRoot = reserve();
		const outlineItem = reserve();
		objects[outlineRoot - 1] = `<< /Type /Outlines /First ${outlineItem} 0 R /Last ${outlineItem} 0 R /Count 1 >>`;
		const escapedTitle = title.split("\\").join("\\\\").split("(").join("\\(").split(")").join("\\)");
		const destination = offset
			? `/XYZ ${offset.left} ${offset.top} ${offset.zoom ?? 0}`
			: "/Fit";
		const childItem = child ? reserve() : undefined;
		objects[outlineItem - 1] = `<< /Title (${escapedTitle}) /Parent ${outlineRoot} 0 R /Dest [${pageIds[page - 1]} 0 R ${destination}]${childItem ? ` /First ${childItem} 0 R /Last ${childItem} 0 R /Count 1` : ""} >>`;
		if (child && childItem) {
			if (!child.title.trim() || !Number.isInteger(child.page) || child.page < 1 || child.page > pageIds.length) throw new Error("Invalid synthetic child outline destination");
			const escapedChild = child.title.split("\\").join("\\\\").split("(").join("\\(").split(")").join("\\)");
			objects[childItem - 1] = `<< /Title (${escapedChild}) /Parent ${outlineItem} 0 R /Dest [${pageIds[child.page - 1]} 0 R /Fit] >>`;
		}
	}
	if (!outlineRoot && options.outlines?.length) {
		outlineRoot = reserve();
		const escapeTitle = (title: string): string => title.split("\\").join("\\\\").split("(").join("\\(").split(")").join("\\)");
		const destinationFor = (item: OutlineSpec): string => {
			if (!item.title.trim() || !Number.isInteger(item.page) || item.page < 1 || item.page > pageIds.length) {
				throw new Error("Invalid synthetic PDF outline destination");
			}
			const destination = item.offset ? `/XYZ ${item.offset.left} ${item.offset.top} ${item.offset.zoom ?? 0}` : "/Fit";
			return `[${pageIds[item.page - 1]} 0 R ${destination}]`;
		};
		const buildSiblings = (items: OutlineSpec[], parentId: number): { first: number; last: number; count: number } => {
			const ids = items.map(() => reserve());
			let count = items.length;
			for (let index = 0; index < items.length; index++) {
				const item = items[index];
				const nested = item.items?.length ? buildSiblings(item.items, ids[index]) : null;
				if (nested) count += nested.count;
				const links = [
					...((index > 0) ? [`/Prev ${ids[index - 1]} 0 R`] : []),
					...((index < items.length - 1) ? [`/Next ${ids[index + 1]} 0 R`] : []),
					...(nested ? [`/First ${nested.first} 0 R /Last ${nested.last} 0 R /Count ${nested.count}`] : []),
				];
				objects[ids[index] - 1] = `<< /Title (${escapeTitle(item.title)}) /Parent ${parentId} 0 R /Dest ${destinationFor(item)} ${links.join(" ")} >>`;
			}
			return { first: ids[0], last: ids[ids.length - 1], count };
		};
		const root = buildSiblings(options.outlines, outlineRoot);
		objects[outlineRoot - 1] = `<< /Type /Outlines /First ${root.first} 0 R /Last ${root.last} 0 R /Count ${root.count} >>`;
	}
	objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R${outlineRoot ? ` /Outlines ${outlineRoot} 0 R /PageMode /UseOutlines` : ''} >>`;
	objects[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
	let out = "%PDF-1.4\n";
	const offsets: number[] = [];
	objects.forEach((body, index) => {
		offsets.push(Buffer.byteLength(out, "latin1"));
		out += `${index + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = Buffer.byteLength(out, "latin1");
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	out += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
	out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(out, "latin1");
}

/** The six selection cases used by the copy-output and preview regressions. */
export function selectionPdf(background: [number, number, number] = [1, 1, 1]): Buffer {
	return buildSyntheticPdf([
		[{ text: "SYNTHETIC PAGE 1", size: 28, x: 72, y: 760 }],
		[
			{ text: "SYNTHETIC PAGE 2", size: 28, x: 72, y: 760 },
			{ text: "Page 2 of the disposable keyboard-peek fixture.", size: 14, x: 72, y: 700 },
			{ text: "HIGHLIGHTED SENTENCE IN THE SECOND PAGE", size: 11, x: 72, y: 640 },
			{ text: "BASELINE SELECTION", size: 14, x: 72, y: 600 },
			{ text: "REPEATED PHRASE", size: 14, x: 72, y: 560 },
			{ text: "REPEATED PHRASE", size: 14, x: 72, y: 530 },
			{ text: "office", pdfString: "of\\200ce", usesFiLigature: true, size: 16, x: 72, y: 500 },
			{ text: "SPLIT ", size: 16, x: 72, y: 470 },
			{ text: "TOKENS", size: 14, x: 122, y: 470 },
			{ text: "MULTILINE FIRST", size: 14, x: 72, y: 430 },
			{ text: "MULTILINE LAST", size: 14, x: 72, y: 400 },
			{ text: "ROTATED TEXT", size: 14, x: 350, y: 350, rotation: 90 },
		],
		[{ text: "SYNTHETIC PAGE 3", size: 28, x: 72, y: 760 }],
	].map((lines) => lines.map((line) => ({
		...line,
		y: line.text === "MULTILINE LAST" ? 1260 : line.text === "REPEATED PHRASE" && line.y === 560 ? 1900 : line.y * 3,
	}))), {}, background, 2526);
}

export function highlightContextPdf(): Buffer {
	return buildSyntheticPdf([[
		{ text: "PDF HIGHLIGHT TARGET", size: 18, x: 72, y: 700 },
		{ text: "OTHER PDF HIGHLIGHT", size: 18, x: 72, y: 660 },
	]], { 1: [
		{ rect: [60, 690, 360, 720], quad: [60, 720, 360, 720, 60, 690, 360, 690], color: [1, 1, 0] },
		{ rect: [60, 650, 360, 680], quad: [60, 680, 360, 680, 60, 650, 360, 650], color: [1, 1, 0] },
	] }, [1, 1, 1]);
}

/** Three pages of uppercase text on a light-red page. Page 2 carries a broad yellow Square annotation plus a highlight over the highlighted text line, like a PDF++ text highlight. */
export function samplePdf(options: { background?: [number, number, number]; cropTarget?: boolean } = {}): { pdf: Buffer; highlight: PageRect; textHighlight: PageRect; highlightText: string } {
	const pages: PageLine[][] = [1, 2, 3].map((page) => [
		{ text: `SYNTHETIC PAGE ${page}`, size: 28, x: 72, y: 760 },
		{ text: `Page ${page} of the disposable keyboard-peek fixture.`, size: 14, x: 72, y: 700 },
	]);
	pages[1].push({ text: "HIGHLIGHTED SENTENCE IN THE SECOND PAGE", size: 11, x: 72, y: 640 });
	if (options.cropTarget) pages[1].push({ text: "CROP TARGET", size: 18, x: 120, y: 300 });
	const highlight: PageRect = { rect: [60, 180, 540, 420], color: [1, 1, 0] };
	// A text highlight over the HIGHLIGHTED line (baseline 640, 11pt), like a
	// PDF++ highlight: /Highlight renders as a highlightAnnotation section with
	// no SVG shape children, and its rect is wider than the text itself.
	const textHighlight: PageRect = {
		rect: [60, 628, 400, 650],
		quad: [60, 650, 400, 650, 60, 628, 400, 628],
		color: [1, 1, 0],
	};
	return { pdf: buildSyntheticPdf(pages, { 2: [highlight, textHighlight] }, options.background ?? [1, 0.8, 0.8]), highlight, textHighlight, highlightText: "HIGHLIGHTED SENTENCE" };
}
