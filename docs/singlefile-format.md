# SingleFile annotation format notes

This is a source- and fixture-derived compatibility note for HTML++. SingleFile has no separate formal annotation schema; the current capture and editor conventions are defined by upstream source. This document describes the format without copying upstream implementation code.

## Pinned sources

- SingleFile extension manifest version **1.43.0**, commit [32572ae1a9af7952bcf9694ed84918b396191cba](https://github.com/gildas-lormeau/SingleFile/tree/32572ae1a9af7952bcf9694ed84918b396191cba). Its package metadata says 1.2.4; that is not the extension version. The commit is newer than the v1.43.0 release tag, so the two are not identical. Relevant files: [content-ui-editor-web.js](https://github.com/gildas-lormeau/SingleFile/blob/32572ae1a9af7952bcf9694ed84918b396191cba/src/ui/content/content-ui-editor-web.js), [content.js](https://github.com/gildas-lormeau/SingleFile/blob/32572ae1a9af7952bcf9694ed84918b396191cba/src/core/content/content.js).
- single-file-core **1.20.0**, commit [89855f1ba8d40ef95e9814b0f14f0166a6e8c97a](https://github.com/gildas-lormeau/single-file-core/tree/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a). Relevant files: [core/index.js](https://github.com/gildas-lormeau/single-file-core/blob/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a/core/index.js), [core/notes.js](https://github.com/gildas-lormeau/single-file-core/blob/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a/core/notes.js), [single-file-notes.js](https://github.com/gildas-lormeau/single-file-core/blob/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a/single-file-notes.js), and [modules/html-serializer.js](https://github.com/gildas-lormeau/single-file-core/blob/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a/modules/html-serializer.js).
- Both upstream projects and HTML++ are AGPL-3.0-or-later. See [PLAN.md](./PLAN.md), [LICENSE](../LICENSE), and [NOTICE](../NOTICE).

## Installed package API check

The HTML++ lockfile pins `single-file-core` 1.20.0. Its
`single-file-editor-helper.js` source exports a `helper` object with
`serialize`, `getDoctypeString`, `extract`, `display`, `notes`, and `zip`
members. Archive creation is exported separately by
`processors/compression/compression.js` as `createArchive`; it is not a
`helper` member. The installed package has no root `exports` or `main` mapping,
so consumers must rely on explicit module paths. This confirms several API
names mentioned in the Neon suggestion, but does not establish a stable
package-root API, safe integration with HTML++'s sandbox, or complete format
round trips.

The installed `single-file-core` package declares AGPL-3.0-or-later and
includes a license file. HTML++ bundles the pinned core for capture and its
highlight stylesheet API for annotation writes. The removed
`single-file-cli` experiment declared Node.js `>=24.0.0`, launched a separate
headless browser process and searched for an installed browser fallback. It
was incompatible with the no-separate-browser requirement and is no longer a
runtime dependency. This is a technical
and packaging observation, not legal advice.

## Reuse and safety audit

| HTML++ responsibility | Upstream candidate | Decision |
| --- | --- | --- |
| New highlight stylesheet | `notes.insertHighlightsStylesheet` | Bundled offline and called on an isolated document; the resulting fragment is source-patched. |
| Creating notes | `notes.init(...).addNote(...)` | Requires a live document, installs masks and listeners, and supplies SingleFile visuals. Retained the current fragment pending a safe document-lifecycle bridge and Obsidian styling. |
| Editing existing annotation text and positions | `notes.serializeNotes`, note interaction methods | These mutate a DOM and do not preserve original source bytes. Keep bounded source patches and stale-file checks. |
| Highlight selection edits | Extension editor functions | These operate on the live DOM and are not an exported core byte-patching API. Keep source-offset mapping and patches. |
| Snapshot display | `helper.serialize`, `notes.restoreShadowRoots` | Whole-document serialization is not byte-safe for writes; restoration also mutates generic shadow templates and suppresses some errors. Keep the scriptless, display-only sandbox. |
| Capture filenames | `core/filename.js` `getValidFilename` | Its Unicode replacement and directory behavior differ from the current ASCII slug policy. Capture remains deferred; do not silently change existing filenames. |

## Capture header and metadata

When `insertSingleFileComment` is enabled, capture prepends a document comment whose text contains `Page saved with SingleFile` (or the legacy `Archive processed by SingleFile`), `url: ...`, an optional `saved date: ...`, and optional `info: ...`. The editor detects these signatures only when the comment is the document element's first child. It reads the URL and date from the comment when reopening an already-saved page for editing. This header is option-dependent; it is not guaranteed in every SingleFile HTML file.

Core capture normalizes the charset metadata to `<meta charset="utf-8">` and the referrer policy to `<meta name="referrer" content="no-referrer">`. Other metadata is option-dependent: a canonical link, Content Security Policy meta element, and `robots=noindex` may be added. A small style rule may be added when empty `data:,` image placeholders remain. Do not treat those optional elements as a fixed annotation schema. The annotation editor's save path clones and serializes the existing page; it does not recreate a universal set of capture metadata.

## Highlights

A highlight has `single-file-highlight`, one color class, and a numeric `data-singlefile-highlight-id`:

| Color | Class | Highlight background |
| --- | --- | --- |
| Yellow | `single-file-highlight-yellow` | `#ffff7c` |
| Pink | `single-file-highlight-pink` | `#ffbbb6` |
| Blue | `single-file-highlight-blue` | `#95d0ff` |
| Green | `single-file-highlight-green` | `#93ef8d` |

The class and ID may be placed on an existing element or on a `span` wrapping selected text. One selection can create several fragments sharing an ID. The editor inserts a `<style class="single-file-highlights-stylesheet">` with the color rules; spans get `display: inline !important`. Removing a highlight removes the shared class, color class, and ID from each element with that ID. Do not assume one ID maps to one element or that every highlight is a span.

For new highlights, HTML++ invokes the pinned core's
`insertHighlightsStylesheet` on a separate document and inserts its complete
stylesheet as a fragment without serializing the page. Keeping all upstream
rules matters: the stock editor sees the stylesheet class and otherwise does
not insert its own editor/removal rules. These rules also affect SingleFile
notes, removed elements and touch callouts; existing snapshot styles are not
replaced. Inferred heads are supported when an explicit body supplies a safe
insertion point.

The pinned removal path does not unwrap the element or remove unknown attributes. A surviving `data-hpp-*` attribute alone therefore cannot prove that a SingleFile highlight still exists. Reconciliation must also check the native highlight markers and handle stale metadata without recreating a deleted highlight. The stock-editor deletion experiment below confirmed this behavior for one blue highlight.

An in-memory probe ran the pinned highlight and reset functions for all four colors, then serialized and parsed each result. In each case the native highlight markers disappeared while an added `data-hpp-probe` and its text remained. This is source-level behavior, not a complete stock-editor save.

## HTML++ areas

HTML++ stores area metadata separately from SingleFile highlights: the area marker uses `data-hpp-area-id`, not `data-singlefile-highlight-id`. In a synthetic round trip through the SingleFile MV3 1.48.0 editor, adding a note or a highlight and saving preserved the generated marker and its anchor; both saved outputs resolved through HTML++'s area resolver at two widths. A stock highlight and an area may have the same ID value without sharing an attribute namespace. This does not claim that SingleFile can create or edit an HTML++ area, or that every editor version and page layout has been tested.

## Notes

The host is `<single-file-note data-note-id="...">`. Its editable content is in an open shadow root serialized in a `<template shadowrootmode="open">`. Within the shadow content, the panel is a `div.note` with a color class (`note-yellow`, `note-pink`, `note-blue`, or `note-green`) and matching `data-color`; its textarea is inside a blockquote. The note stylesheet and its UI controls are inside the shadow root.

| Color | Note header background | Note body background |
| --- | --- | --- |
| Yellow | #f5f545 | #ffff7c |
| Pink | #ffa59f | #ffbbb6 |
| Blue | #84c8ff | #95d0ff |
| Green | #93ef8d | #9cff95 |

The current textarea `value` is copied into its text content before serialization, so reading only a `value` attribute misses saved note text.

The blockquote's `cite` is a W3C Web Annotation CSS-selector URL targeting the note-ref attribute, for example:

`https://www.w3.org/TR/annotation-model/#selector(type=CssSelector,value=[data-single-file-note-refs~="1"])`

The `~=` selector matches whitespace-separated tokens, not comma-separated
IDs. HTML++ therefore preserves commas inside a reference rather than treating
them as delimiters when identifying anchors or changing notes.

The referenced element carries `data-single-file-note-refs`, with space-separated IDs. The editor also normalizes commas to spaces when loading. A note may have `data-note-offset-x` and `data-note-offset-y` when positioned relative to a specific anchor; a document-root anchor may have no offsets.

On save, the editor serializes the shadow root and appends a `<script data-template-shadow-root>` containing SingleFile's note-restoration helper. When that helper runs it removes itself, restores note shadow roots, attaches note listeners, reflows notes, and repairs nesting. Do not copy or bundle that script; it is upstream code. Both supplied annotated saves contain this script, but its serialized content differs between them.

`notes.init(...).addNote(...)` was also tested in a separate hidden document.
It requires a live browsing context and creates editor masks and listeners.
It is not a pure source-patching API; using it in the current synchronous
patcher would require an explicit document-lifecycle bridge and adapting its
visuals to Obsidian. HTML++ retains its own note fragment and controls for now.
The patcher accepts omitted closing body and HTML tags only when reparsing
proves that the new note is a complete direct body child at the insertion
point. It rejects insertion into unclosed raw-text or container elements.

## Removed content

During editing, inner/outer cut operations mark affected elements with `single-file-removed`; the accompanying stylesheet hides them. On save, the editor removes marked elements from the saved clone. Removal is therefore persisted as absence, not as a durable deletion annotation another editor can later reconcile. Treat it as destructive and do not infer a recoverable record from the marker. In the stock-editor experiment below, the selected paragraph was absent from the saved page and no `single-file-removed` marker remained.

## Self-extracting archives

The pinned core's [archive builder](https://github.com/gildas-lormeau/single-file-core/blob/89855f1ba8d40ef95e9814b0f14f0166a6e8c97a/processors/compression/compression.js) constructs a self-extracting wrapper with `data-sfz` on the `html` element and appends ZIP data. It can use different wrappers for the binary data and may embed an image or PDF; the wrapper charset can also vary. A leading ZIP signature or a single assumed wrapper tag is therefore not a sufficient detector. The `data-sfz` marker is source evidence, not yet a tested, comprehensive recognition rule.

A synthetic Example Domain capture made with the separately run SingleFile CLI 2.30.0 is a 79,180-byte self-extracting archive (SHA-256 `cb6684eefebbd564053c75528432bd1ccd9713c61b4ad8059626b6145fed4d65`). Its `html[data-sfz]` wrapper precedes the first ZIP local header at byte 76,905; the ZIP has `index.html` and `manifest.json` entries and passed an integrity check. Offline headless Chrome displayed the captured page with JavaScript enabled, but not with JavaScript disabled.

This archive is not valid UTF-8: decoding and re-encoding it as UTF-8 changed its bytes. Byte-preserving no-op handling and archive detection must therefore happen before treating it as text. This is one CLI-generated variant, not proof that all archive variants are detected or that HTML++ renders them.

## Stage 0 format and support matrix

| Input or feature | Evidence collected | Current HTML++ behavior | Stage 0 result |
| --- | --- | --- | --- |
| Plain UTF-8 `.html` SingleFile snapshot with embedded resources | The supplied vault snapshot and all supplied operation saves opened in Obsidian; all four highlight colors and, after horizontal scrolling, the note were visible. Another vault snapshot opened in the main window, split, and pop-out. All seven supplied files had visible text in offline headless Chromium with scripts disabled. | The custom view registers `.html` when HTML++ owns the extension; it sandboxes and parses the document. | Initial supported-format scope, including annotation write-back after the live round trip below. Broad site compatibility remains unverified. |
| `.htm` filename extension | A temporary `.htm` copy of the supplied baseline opened in HTML++ via Quick Switcher++ in Obsidian; the copy was removed. | An isolated Obsidian test verified that either extension remains with a competing owner while HTML++ registers the other and warns. | Opening and conflict handling work in the tested configurations. |
| Legacy HTML with a sibling asset folder | Authored synthetic fixture; relative-resource rewriting exists in the viewer. The user says no sibling-asset folder is available and only embedded files are supported. | Rewrites relative resource paths for the sandbox. | Explicitly out of initial scope; do not claim historical compatibility. |
| Self-extracting SingleFile archive (`data-sfz` plus appended ZIP) | One session-only CLI-generated sample; source confirms wrapper variants. None of the seven newly supplied HTML files has `data-sfz` or an appended ZIP signature. | Detects `data-sfz`, clears the frame, and reports that archives are not supported. | Unsupported for viewing and editing; no user-supplied archive fixture. |
| Plain ZIP or other extension/archive variants | No qualifying fixture or full round trip recorded. | No support established. | Unvalidated; remain unsupported/read-only until separately evidenced. |
| SingleFile highlights and notes in plain HTML | Pinned editor/core source and separate stock saves document native highlight classes/IDs and note templates/references. | HTML++ byte-patches native highlights and notes; the production write gate is enabled for plain UTF-8 HTML. Archives stay read-only. | A live round trip of every annotation operation through the stock editor and Zotero passed (see below). |

## Live HTML++ and stock-editor round trip

Starting from the supplied green-highlight save, the real HTML++ view in Obsidian created yellow and green highlights, recolored highlight 1 to pink, deleted the green highlight, added a note, edited two notes, moved an anchored note and deleted a note. Each operation wrote the file through the UI handlers; a repeated pink recolor left the bytes unchanged. The output was 37,761 bytes (SHA-256 `0e42831d11d1658ebff4814f72af5786621506255feeaf06955318c1c34ccefe`).

The stock SingleFile 2 Chrome editor opened that file, appended text to the new note and saved 38,099 bytes (SHA-256 `a23a7020c39d8595d4eaef418e2b92fdbd80393afc88af64cb6ade81a415604d`). The save kept every HTML++ change: highlight IDs 1 (pink) and 2 (yellow), no green highlight, note 1's text and `192,91` anchor offsets, the new note's text and position, the removed note and its removed reference. The stock save removed the redundant offset attributes from the unanchored note and normalized attribute quoting; HTML++ reads these notes correctly either way.

The production HTML++ view reopened that save with every annotation shown. A no-op recolor wrote nothing; a note-text edit and a recolor produced exactly those two token changes (SHA-256 `b824c7beb09648a34f9e9264cd2b5db5502f18921ce5f308c492eb55eb08ce2f`). Zotero 9.0.3 opened that file in its reader with both notes and the recolored highlight shown.

## Loading and attribute preservation

The editor recognizes the first-child SingleFile header, restores shadow roots from declarative templates, normalizes note-ref separators, attaches note behavior, and inserts the highlight stylesheet. Its save clone removes transient masks and marked-removed elements, clears the highlight-hidden state, serializes notes, and then serializes the document.

The pinned HTML serializer walks each element's attributes rather than filtering to a known `data-*` allowlist, so unknown inert attributes on surviving elements are expected to be emitted. Attribute escaping/quoting and other serialization details can change, and deleted elements or transient UI are excluded. This source-path observation does not prove that every `data-hpp-*` attribute survives a real stock-editor round trip; the probe below tests only specific cases.

An in-memory probe added an inert `data-hpp-probe` containing Unicode, quotes, and an ampersand, plus a nested `data-hpp-extra` element, to the supplied highlighted page. The pinned serializer preserved their parsed values in both compressed and uncompressed modes. The stock editor's complete edit-and-save path was not exercised.

A session-only copy of the supplied synthetic blue-highlight save contained an inert `data-hpp-probe="htmlpp-roundtrip"` attribute and a nested `span data-hpp-probe-element="retained"` on that highlight. Its SHA-256 is `1bf2f5588ce5b1d5e2feb55fc60858127610288dfa51c2ccb0dd5e09b2968e26`. The user opened it in the stock editor, added a pink highlight, and saved it. The resulting 32,197-byte file (SHA-256 `746152f9585bab6dbe8b2b772f47ba25a6cad603e431ccdfcc3d62cba3935130`) retains the original blue highlight, both probe values and the nested element, and has the new pink highlight. Offline Chrome with JavaScript disabled displayed both colors and the probe structure.

The test-only byte patcher returned both files unchanged for a no-op and reconstructed each from the other using a line-block diff. The only changed line block was 28,203 bytes before and 32,028 bytes after; it is not a minimal patch. This establishes survival for these specific values and placement, not arbitrary attributes, all editor versions or removal of the highlighted element.

For Phase 4, a disposable copy of the supplied stock note save was patched by
HTML++ source patchers to change its note text and add a blue highlight. The
user opened it in Chrome's updated SingleFile editor, edited the note and
saved it. The resulting 36,663-byte save (SHA-256
`b40b713493f4662e3a594ce5daaf9072799d8b8591bfb685f951ce3c65448137`)
retained the blue highlight and edited note. Unchanged-color and unchanged-note
patches returned that save byte-for-byte. A temporary copy reopened in the
HTML++ view in Obsidian 1.15.1 displayed both; the copy was removed afterward.
This tests one source-patched highlight and note, not a live HTML++ editor
write or every annotation operation.

The user next removed the blue highlight and saved, then removed a paragraph and saved again. The highlight-deletion save is 32,150 bytes (SHA-256 `c8eeb4a4e94a39aee13e5061baab1cf71491420efd5dd281a960a05faa33469d`); it preserves the pink highlight and both probe elements but removes the blue native classes and ID, leaving an empty class attribute and the inert `data-hpp-*` attributes. This is a real stale-metadata case: the retained attributes must not resurrect the deleted highlight.

The paragraph-deletion save is 31,977 bytes (SHA-256 `99ed85eaf00aff6a36427a7fc6d1d812a27df8af4b41282a8cd9dfbe3afc0807`). It has five paragraphs rather than six, retains the pink highlight and stale probe elements, and contains no `single-file-removed` elements. Offline Chrome with JavaScript disabled confirmed those structures and the visible pink highlight in both saves.

For each consecutive pair, a byte-preserving line diff produced two changed blocks; the prototype reconstructed both directions exactly and each file passed a byte-identical no-op. The highlight-deletion comparison included an 82-byte deletion and a separate 35-byte insertion; paragraph deletion also changed bytes outside the removed paragraph. These observations describe the supplied saves, not a general minimal-patch algorithm.

## Synthetic source probe and limits

A local harness executed the pinned highlight-selection function on synthetic selections for all four colors and the pinned notes module to create notes in all four colors. It observed the class/ID structure, note IDs `1` through `4`, the note-ref attribute, and the cite selector. This exercises source-level annotation DOM, not the complete editor save pipeline or a saved-file round trip.

A browser DOM probe showed that templates populated with `appendChild` in script do not behave like templates parsed from serialized HTML. Fixture generation must use SingleFile's serializer or round-trip generated markup through an HTML parser; do not infer file output from `template.innerHTML` on the transient editor DOM.

Another in-memory probe used the pinned note creation, note serialization, and HTML serializer functions for all four colors. After parsing the serialized HTML, all four note IDs, color attributes, root references, cite selectors, and textarea values containing `&` and `<` survived. This exercises those functions together, not the complete stock editor or its restoration script.

The automated browser suite also runs the pinned `single-file-core` note helpers against an HTML++-generated note. It restores the shadow root, attaches stock listeners, removes the note and its reference, and exercises note-text serialization. This is not a full stock-extension save/reopen round trip.

The repository also has a [synthetic sibling-asset page](../tests/fixtures/legacy/index.html), a [synthetic shadow-root and ordinary-template page](../tests/fixtures/shadow-template.html), and a [minimal SingleFile-style structure](../tests/fixtures/singlefile-structure.html). Offline headless Chrome loaded the sibling stylesheet and parsed the template forms; jsdom verified the four-color structure and note references. The structure fixture includes root and paragraph anchors, positioned notes, an empty note, and stale metadata on a removed highlight, as observed in the supplied saves; headless Chrome verified the note shadow roots and matching references. These are authored test inputs, not stock SingleFile or historical Zotero snapshots.

## Stock editor byte comparison

Two user-supplied saves of the same Example Domain page were compared without copying them into this repository. The unannotated file is 28,169 bytes (SHA-256 `7b51801f48035ca96e35897c9641d074f5e3a5a89df04d7adc9588f79717b43b`); the blue-highlighted file is 28,276 bytes (SHA-256 `0bd828e9cfabc512de17464bc19cff559ada411cda53af9243e40024dca7fd29`).

Parsing the files found no highlight in the first and one blue `span` with numeric ID `1` in the second. Both already contain a highlight stylesheet. A byte diff found three insertions in the highlighted file: an empty `class` attribute on the root `html` element, the opening highlight span, and its closing tag. In particular, a stock edit may modify markup outside the selected text. The originals also contain scripts, which are not copied here.

Headless Chrome opened both local files offline with JavaScript disabled. The highlighted span was visible with the computed background `rgb(149, 208, 255)`; the unannotated file contained no highlight. This checks static rendering, not SingleFile editor behavior.

A byte-patcher prototype returned all seven examined inputs byte-for-byte when given no edits: the two stock saves, the CLI archive, and the four authored fixture files. Removing those three verified byte ranges from the highlighted file reproduced the unannotated file exactly; a Unicode replacement worked, and stale expected bytes and overlapping edits were rejected.

The reproducible [prototype test](../tests/byte-patcher-prototype.test.ts) checks the four authored fixture files, a small non-UTF-8 byte sequence, a Unicode edit, and stale, overlapping and invalid edits using [byte-patches.ts](../src/view/byte-patches.ts). The editor uses this patcher; annotation writes were enabled after the live round trip recorded in [HANDOFF.md](./HANDOFF.md) and below. The actual CLI archive and supplied saves were checked separately in session state. Neither experiment covers all required fixtures or shows that an HTML++ edit was reopened in the stock editor.

On the highlighted file, jsdom's source locations are UTF-16 string offsets, not UTF-8 byte offsets: the opening span starts at string offset 2,719 but byte offset 2,932. A byte-oriented patcher must convert coordinates against the same original string and verify the expected source before applying a patch.

Both supplied saves are valid UTF-8, have no UTF-8 BOM, and survive a UTF-8 decode/encode round trip byte-for-byte in Node. This does not establish that other encodings or binary archives survive Obsidian's string-based I/O. Detect unsupported content before writing and avoid any write for an unchanged document.

## Additional supplied per-operation saves

Six separate Example Domain files were inspected read-only: an unannotated
baseline, four color saves, and a note save. The baseline has no highlight or
note markers. The green, blue, and yellow files each contain one highlight ID
with the matching color; the pink file contains two highlight fragments sharing
one ID. The note file contains one blue `single-file-note`, its serialized
shadow-root template, and the note-restoration script, with no highlight
markers. These provide distinct operation fixtures, not a full stock-editor
round trip.

The separately supplied vault snapshot is 4,374,164 bytes and contains 11
highlight elements across 10 IDs (eight blue and three green), with no note
hosts. Its image sources and CSS URL resources are embedded. The snapshot is
valid UTF-8 and survives a decode/encode round trip byte-for-byte.

All seven files are ordinary UTF-8 HTML: none has an `html[data-sfz]` marker or
ZIP local-header/end-record signatures. The files were not copied into the
repository, and no page text was recorded. The user confirms there is no
sibling-asset folder and only embedded files are supported; treat sidecar
layouts as out of scope unless that decision changes.

## Supplied multi-annotation snapshot

Another user-supplied snapshot was inspected read-only without copying its content into the repository. It is 2,905,512 bytes (SHA-256 `5a6cf58b658f82ba2636ab03ecbbe159aa7cb8bf709ec1e8517a28570a2527b4`) and survives UTF-8 decode/encode byte-for-byte. It contains four highlighted spans, one in each native color, and three note hosts with declarative shadow-root templates and note IDs 1, 2 and 3. Two notes have offsets and point to paragraph anchors; the third points to the document root without offsets. The saved notes are yellow, blue and green; the green textarea is empty. Each note has a selector `cite` matching its reference, and the file includes the highlight stylesheet and note-restoration script.

Offline headless Chrome with JavaScript disabled displayed all four highlights with the documented native background colors. The test-only byte patcher returned the entire snapshot unchanged for a no-op; an in-memory color-class patch and its reverse restored the original bytes exactly. The edited class began at UTF-16 string offset 530,712 but UTF-8 byte offset 530,827. No private page text or upstream script was copied into the repository.

An earlier save with the same page filename stem was also found in the supplied file's Downloads directory and inspected read-only. It is 2,867,628 bytes (SHA-256 `3b52ad0169a3982d216d5603a24b8ae236e66befbff70743973b42baec159e80`) and has no highlight IDs, note hosts, highlight stylesheet or note-restoration script. A byte-preserving comparison found ten changed line blocks; the prototype applied those blocks in memory in both directions and reproduced each file exactly. Those are line-granular blocks, not minimal annotation edits: one changed line alone contains approximately 1.95 MB. The parsed documents also differ by one fewer `header`, `nav`, `a`, `img` and `svg` and thirteen fewer `div` elements in the annotated file. The cause of those changes is not established by this pair.

The first two saves do not establish which operations produced each difference or whether elements were intentionally removed. Intermediate saves are needed for those byte comparisons.

## Reopened note edit

The user reopened the annotated snapshot in SingleFile, edited an existing note and supplied the saved result. That file is 2,909,391 bytes (SHA-256 `e8dd9c03e4deb7e3641dd985f3cebbba9a3ab4bc143e8935167497b7c3687f7d`) and is byte-stable under UTF-8 decode/encode. All four prior highlight IDs, colors and text survived. All three note IDs, colors and references survived; the root-anchored yellow note's textarea text changed, while the other two notes' textarea texts did not. Their inline panel styles did change, so editing one note can alter other note markup.

The reopened save also added a `<single-file-infobar>` host with an open shadow-root template and an additional style element, and its note-restoration script differed from the previous save. These are observations of this pair, not a guarantee about all editor versions or options. No page text or script was copied into the repository.

Offline headless Chrome with JavaScript disabled displayed all four highlights and parsed all three declarative note roots, including the edited note. A byte-preserving line comparison found one changed block, 38,494 bytes before and 42,373 bytes after; the prototype reconstructed both files exactly in memory and returned each unchanged for a no-op. That block is not a minimal edit. This verifies one stock reopen/edit/save operation, not HTML++ interoperability or survival of unknown attributes.

## Zotero linked-file check

Zotero 9.0.3 linked a separate, authored synthetic HTML page in the Scratch collection. After two equal-length byte replacements changed its visible marker from `BEFORE` to `AFTER!`, opening the linked attachment in Zotero's reader displayed the new marker, four highlight texts and the note text. The modified file's SHA-256 was `e889fbf19abd981d8d7c403c86ed12d2a79bb1671085b3af326ea024e390916f`. The existing item-details preview still displayed the old marker after the file changed, even after reselecting the attachment; the separately opened reader displayed the modified file.

The user confirmed that the selected existing Zotero snapshot is a linked attachment. Zotero's visible attachment controls did not independently establish its link mode or linked-file base folder. The test file is session-only and outside the vault. This verifies one modified synthetic linked attachment, not an HTML++ write or the user's linked-file base configuration.

In a subsequent check, Zotero's **Show File** confirmed the existing synthetic
attachment's target. HTML++ source patchers recolored its blue highlight pink
and changed its note text. A newly opened Zotero reader tab displayed the edited
note. The same link was temporarily given the stock-based HTML++-patched Example
Domain fixture described above (SHA-256
`bf8eb76e611d46ef2b739c252af4f95cd39b354ebca4bcaf2fc1f7eb45d38556`);
Zotero displayed its blue highlight and edited note. The original synthetic
file was restored and hash-verified after each check. This does not verify a
live HTML++ editor write or a real vault snapshot.

Still unverified: survival of arbitrary `data-hpp-*` through stock SingleFile edit/save and Zotero interoperability for an HTML++-modified vault snapshot. Self-extracting archives and legacy sibling-asset layouts remain intentionally unsupported, not implicitly compatible. Do not claim write-back or broader compatibility until the corresponding checks pass.

The released Firefox extension v1.43.0 was active in an isolated Playwright profile. Playwright could not navigate its privileged extension pages, and its simulated save shortcut did not produce a download. This does not constitute a stock save or round-trip test.
