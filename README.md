# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a sanitized copy in a sandboxed frame and lets you save SingleFile-compatible highlights and notes and link to them from Obsidian notes.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission. Active scripts and remote resources are blocked.
- In-page section links work inside the snapshot. Saved Plotly SVG charts are made responsive where possible, but JavaScript-dependent controls and animations do not run.
- Selecting text exposes four highlight colors. Choosing one saves a highlight in the snapshot and copies an Obsidian link to it.
- For snapshots outside the vault, copied annotation links use an HTML++ Obsidian URI and include the absolute file path. They require HTML++ to be enabled; Obsidian cannot update them when the external file moves or provide normal backlink previews for them.
- Markdown links to an HTML snapshot show matching highlights when the snapshot is open. Existing quote links (`#q=...`) still open and highlight their passage. Backlinks are discovered from indexed Markdown links.
- Use the bookmark button in the HTML or PDF toolbar (under **More** in narrow HTML panes) or **Toggle linked highlight marks** to show a corner bracket on linked highlights without changing their fills. In **Peek at linked highlight marks**, choose Alt (the default) for a temporary reveal, Ctrl/Cmd, or Off. PDF page-only and offset links do not mark a highlight.
- Use the snapshot toolbar's **Toggle annotations and backlinks** button (the speech-bubble icon at the right end) or command to browse, filter, jump to, and drag links for annotations and backlinks. Each section follows page order, with orphans last. A matching quote for a missing mark is only a candidate and never recreates the mark. Ambiguous or unresolved candidates cannot be dragged. **Dismiss** removes an orphan from the local list without changing the saved HTML.
- The snapshot toolbar separates cleanup, undo and redo, annotation tools, copying, zoom, and annotation viewing into groups. Use **−** and **+** to zoom, or **Fit width** in **More** to fit the snapshot to the pane. Pinch on a trackpad or touchscreen, or use Ctrl+wheel, to zoom around the pointer between 50% and 200%. Pan with two fingers or the middle mouse button, or use Space+left-drag in the focused snapshot; scroll sideways with a trackpad or Shift+wheel. Ordinary left-drag still selects text, and zoom and pan never write to the snapshot. Pointer, Highlighter, the four color slots and **More** remain visible as the pane narrows. Other controls move into **More** in this order: the Copy label, **Hide annotations**, then **Remove element** and **Keep only this content** (combined under **Clean**), undo and redo, zoom, the annotations sidebar, and finally **Add note** and **Copy**. In the focused snapshot, `1`–`4` select Pink, Yellow, Blue and Green.
- Open notes lightly tint their attached region in the note's color. Turn off **Tint an open note's anchor** in settings to disable this view-only feedback. Drag **Note** onto a paragraph, text block or image to place a note; the target under the pointer gets a solid outline, and other eligible targets keep a faint dashed outline. Escape cancels without writing.
- **Remove element** and **Keep only this content** (under **Clean** when the toolbar is crowded) use a desktop-width preview by default, scaled to fit the pane so responsive sidebars are visible. A thin outline previews the target without covering the page: red for Remove, green for Keep. Remove mode targets whole sidebar or navigation regions. Tiny generic targets expand to a usable container, stopping at paragraph, caption, image and button boundaries even in the scaled preview. Keep targets the article's center column when the page lays out content between side columns: hovering anywhere in that column previews the matching center cells of adjacent rows, and keeping them removes the side columns, header and footer while leaving the column where it was. Down refines Keep to the exact hovered element, such as one paragraph or caption. Otherwise Keep targets the chosen element, not automatically the whole article. It retains the kept content and its ancestor shell while removing surrounding content after confirmation; it is not a rectangular image crop. Remove mode also joins aligned side-column cells across nearby matching rows, including rows in separate content containers. The enclosing outline previews the whole group; a click removes it as one undoable edit without removing the article column. Use Down or Shift+Tab to refine the target instead. Ctrl+click stages individual targets without automatic grouping; Enter removes the staged group together, and Escape exits without applying it. Auto-placed CSS grid slots are retained as hidden empty placeholders when needed to keep later content in its original column. Use Tab or Up to target a parent, Shift+Tab or Down for a child, and Enter to apply. When combined, **Clean** becomes **Done**, restoring the normal view with one click. In wide panes, click the active action again; Escape exits in either layout. **Keep only this content** exits after a successful save, while **Remove element** stays active for repeated cuts. Disable **Use desktop-width preview during cleanup** in settings to retain the pane layout; changing the preview never writes HTML.
- In a Markdown editor, at `[[page.html#`, run **Insert annotation link** to choose active annotations cached from snapshots previously opened on this device. Double-clicking a backlink highlight opens its source; overlapping sources offer a choice.
- In pointer or highlighter mode, click an HTML or PDF highlight for the same action toolbar, or right-click for the same menu. Both offer highlight-link formats, text copying, and access to linking notes where available. The **Note** tool reserves page clicks for placement. PDF file edits require the experimental desktop setting below; PDF recoloring is limited to highlights created by HTML++ whose appearances have not been changed by another editor.
- Both toolbars show the current link format and use the same preset selector with examples. PDF **Page link**, **View link**, **Area**, and **Copy/Note** output controls remain PDF-specific. **After each new highlight** applies only to HTML, where the plugin saves highlights.
- The color-specific and default **Highlight selection** and **Next/Previous saved annotation** commands can be assigned Obsidian hotkeys. Assigned shortcuts work from the view header and while keyboard focus is inside the snapshot, including in pop-out windows. Navigation visits saved highlights and anchored notes in document order and wraps at either end.
- HTML tabs include Obsidian's native file actions, including Rename, Delete, Move, Bookmark, Copy path and Show in system explorer.
- Embed an annotation with `![[page.html#hl=...]]` or a quote link to display its text and an **Open annotation** button in reading and Live Preview modes.
- **Open linked PDF and HTML files to the left** is on by default. From a Markdown note, every HTML and PDF link, with or without a highlight or page, opens in a group to its left; links to an already open file reuse its tab, and other files get tabs in that group. Turn it off to use normal link routing. Opening an annotation link briefly fades a translucent theme-accent highlight over its target; with reduced motion enabled, it stays steady until it clears.
- **Linked note and highlight flashing** controls reciprocal feedback for notes attached to highlights: flash the highlight when opening its note, flash the open note or collapsed margin pin when opening its highlight, both (the default), or neither. Highlight-link navigation still flashes its destination.
- Opening a linked note or highlight scrolls toward both using the nearest edges; when they cannot both fit, the opened item remains the priority. This does not change the snapshot's zoom or saved note position.
- Collapsed note pins stay in the margin even when their page anchors are off-screen. Linked-note feedback lasts two seconds and also works on hover without scrolling. When highlight flashing is enabled, hovering or tabbing to a linked pin keeps one outline in the highlight's own color around the entire highlight until hover or keyboard focus ends, without changing the saved fill. Highlight and paragraph anchor outlines use a slightly thicker stroke for visibility; **Go to highlight** in a pin's context menu flashes the highlight outline for 3.5 seconds. Hovering a pin or note header previews the beginning of its contents. An open linked note offers **Show linked highlight** when you want to jump to its off-screen partner.
- Margin pins follow the notes' page positions: off-screen notes above stack at the top and those below stack at the bottom without overlapping. If more pins exist than fit, the margin scrolls and brings a flashing pin into view. Escape dismisses annotation popups and menus without clearing selected text.
- Hovering a margin pin shows a directional arrow if its linked highlight or attached page element is off-screen, without moving the snapshot. Pin-content tooltips appear immediately, including the first hover; the margin itself has no tooltip.
- Settings are grouped into **Viewing**, **Notes and highlights**, **Copying and links**, **Highlight palette**, and **Page capture**.
- Annotation previews identify their target and offer an open button that reuses an existing tab when possible, preferring the current window. Ctrl-hover (Cmd-hover on macOS) over a linked HTML or PDF highlight previews and outlines the referring Markdown link; Esc dismisses that preview. Linked highlight brackets scale with reader zoom. Native PDF highlight colors are not repainted by annotation backlinks.
- The supported snapshot scope is plain UTF-8 HTML with embedded resources. Sibling-asset layouts and self-extracting archives are not supported.
- When another view already owns `.html` or `.htm`, HTML++ leaves that extension with its current owner and warns; it registers any unclaimed extension.

## Experimental PDF editing (desktop)

**Direct PDF editing (desktop)** is off by default. It is experimental: use disposable PDF copies only. With it enabled, select text and a color to save a PDF highlight, drag **Area** to save a rectangle, or choose **Note** and click a page to add a note. Click a highlight for its actions or right-click for its menu, including when PDF++ is enabled. Recolor HTML++ highlights with an unchanged HTML++ appearance; edit a highlight note or delete a supported annotation through its actions. PDF++ keeps its native menus for other annotations; to edit or delete one, right-click it and run **Edit selected PDF annotation contents** or **Delete selected PDF annotation** from the command palette. If highlights overlap, choose a point belonging to only one. Deleting an annotation is not redaction: earlier incremental revisions may retain its data.

PDF notes open in a card on the page, using the same theme and highlight colors as HTML notes. Choose **Open attached note** on a highlight or **Note** in the toolbar to place a standalone note. **Save note** writes the PDF; Escape saves a change and closes the card, while **Cancel** discards unsaved text. PDF notes are stored in the PDF's annotation contents and do not use HTML's autosave, movable cards, or margin pins.

Right-click a highlight that already has a note and choose **Copy note link**. It follows the PDF link-output mode (clipboard or cursor in the last Markdown note). The link opens the current attached note; with direct editing off, it opens read-only. If the note is cleared, the link still points to the highlight and reports that the note is gone. Ordinary highlight links do not open the note.

On Linux and macOS, directory updates are synced around replacement; on Windows, directory metadata is not explicitly synced. A guest crash test cannot guarantee durability through physical power loss or cloud sync.

The PDF toolbar's undo and redo controls share a bounded 16 MB in-memory history across views of the same file. History is lost when the plugin unloads, and an external change prevents a stale undo or redo. Saves stage and verify a new revision before replacing the file; the final conflict check cannot prevent another writer changing it immediately before replacement. Signed, encrypted, form and unsupported or apparently damaged PDFs are refused, but not every damaged PDF can be identified.

After an interrupted or failed save, open the PDF and run **Recover staged PDF edits**. Recovery saves a separate copy and leaves the stage untouched; an unverified stage may be incomplete, so inspect the copy. Recovery and conflict **Save As** require filesystem hard-link support. Mobile editing is not supported.

## Edit SingleFile annotations

Renaming another vault file leaves open HTML snapshots unchanged; renaming the snapshot itself keeps its view attached to the renamed file.

If a snapshot fails to load, annotation writes stay disabled until it is successfully reloaded; HTML++ never edits it using the previous snapshot's content.

Supported snapshots are always editable; there is no separate read mode. Selecting text and choosing a color saves a SingleFile-compatible highlight. Clicking a saved highlight, or selecting text inside one, opens its actions instead: click another color to recolor it, add or open its note, copy it with the active preset, copy its destination, or delete it. Right-click a highlight for the same actions. Use **Add note** to add a note; right-click a note or its margin pin to recolor it. Note text uses Obsidian’s Markdown text size, and collapsed notes show as margin pins filled with the note color.

To remove annotations without removing page text, select text and press Delete or Backspace, or choose **Delete annotations** from its right-click menu. This works in the select and highlighter tools; keys inside note editors keep their normal text-editing behavior. The confirmation counts the affected highlights and open or collapsed notes. Any highlight touched by the selection is removed in full, as are notes attached to selected text. The deletion is one undoable edit.

With a toolbar color armed in pen mode, drag across text or double-click a word to highlight it in that color. Right-click an image and choose **Copy image** to copy its pixels to the clipboard.

### Copy links

**Copy** in the toolbar copies the current target, a text selection or a selected highlight, using the active copy preset. The chevron next to it chooses the preset without copying anything:

- **Destination**: only the address, such as `[[page.html#hl=3&color=blue]]`, for wrapping your own words in a link. Links to a saved highlight follow its current color, so `color=` in an older link does not override a recolor.
- **Inline link**: a labeled link whose display text is the quote.
- **Compact quote**: the quote on one line followed by a link labeled with the snapshot name.
- **Callout**: an HTML callout containing a labeled link.
- **Custom template**: the template from settings. Installs that saved a link template before presets existed keep using it. The legacy quote-and-link preset keeps its exact output; a saved plain-link preset, identical to Destination, now uses Destination.

Each preset with display text has its own display template in settings. Templates may use `{{text}}`, `{{quote}}` (one line), `{{color}}`, `{{colorName}}`, `{{colorLabel}}`, `{{file.basename}}`, `{{title}}`, `{{url}}`, `{{id}}`, `{{destination}}`, `{{link}}`, `{{linkWithDisplay}}` and `{{display}}`; an unknown variable is reported instead of copied.

`{{url}}` reads the original source URL using SingleFile's metadata reader, including snapshots whose metadata follows a doctype.

The **Link format** menu sets what happens after each new highlight; all three actions are off by default and also appear in settings. The link button's tooltip describes the active format and automatic actions. **Copy highlight link** copies the new highlight with the active format after it is saved. It must be enabled before **Switch to last Markdown note** or **Paste highlight link there** can act. Their checkmarks remember your choices while copying is off, but the grayed-out rows are inactive. Switching and pasting target only the Markdown note you last edited, provided it is still open in the same tab; otherwise Markdown is left untouched. These actions run only when creating a new highlight, not when selecting or recoloring an existing one, and do not change the highlight's appearance. The format and automation settings apply globally to all colors. A highlight stays saved even if copying fails; the notice offers **Retry copy**.

Notes have their own links, `#note=<id>`, which open the note itself rather than the text it is attached to and work for standalone notes. Right-click a note, its margin pin or a highlight with a note and choose **Copy note link**. Existing `#hl=` and `#q=` links are unchanged.

The guarded editor keeps unsaved note text in vault-specific local storage so it can be recovered after a failed save or closing a view. **Recover unsaved note drafts** opens the matching snapshot and saves each draft back into its note. The recovery copy is retained if automatic saving fails. If the snapshot or note cannot be matched safely, HTML++ opens a copyable recovery dialog instead.

In the HTML++ view, note panels follow the Obsidian theme. New paragraph notes appear beside the selected anchor and retain their displacement from it when the page is scrolled or zoomed. Annotation edits preserve the reading position; opening a note may scroll to reveal its editor. Drag the dotted grip in a note's header to move or reattach it; dragging near the top or bottom of the snapshot scrolls the page. Dragging and the shaded anchor preview follow the pointer at every reader zoom. Reattaching a highlight note to another element makes it a standalone note at that element, initialized like a new note while retaining its text and color. Ordinary moves preserve the displayed note position. Zoom scales the page without changing its reading layout, preserving the note's scaled displacement from its anchor and text margin even inside centered grid columns, without saving a position change. Resizing the pane still adjusts the page layout. A linked note has a highlighter icon and **Highlight** header control (**Show linked highlight**) that jumps to its highlight; a standalone note has a pin beside its color/category chooser instead. The arrow pointing into a vertical line collapses the note to the margin, and the trash icon deletes it. Tab to any control and press Enter or Space; Escape from the editor saves and collapses the note. With the header focused, `M` starts reattachment, arrows move the note, and Delete removes it. **Move note** in the note's context menu also starts reattachment without a separate header button. The corner handle resizes the note. Note movement, anchoring, collapse, resize, deletion, and text edits are saved as reversible annotation patches.

Use the snapshot toolbar's **Undo snapshot edit** and **Redo snapshot edit** buttons or commands for recent writes, including annotations and cleanup cuts. Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes, including immediately after choosing a highlight color or adding a note, in both main and pop-out windows; text editing inside note inputs keeps its native undo behavior. History is linear: undo moves back through edits, redo reapplies them in order, and making a new edit after undo discards the old redo branch. History starts from the snapshot as loaded in the current session, so after undoing back to that baseline there are no earlier annotation writes to undo. A notice shows while the snapshot is being restored. History stores reversible annotation patches rather than whole HTML snapshots, so small edits to large snapshots use memory proportional to the changed bytes. History is shared across open views and pop-outs of the same snapshot, stays in memory, and is cleared when the last view closes, the plugin reloads, or an external file change makes restoration unsafe. It retains up to 10 undo edits per snapshot; when another edit exceeds that depth, the oldest undo entry is discarded automatically. The shared history has an approximately 16 MiB byte budget; a capacity dialog appears only when a new edit would exceed it, and explains the cleanup choices. An edit larger than the entire budget can be saved only after clearing existing history, and it will not be undoable. Unsaved note drafts remain separately recoverable.

### Exchanging captures with SingleFile

SingleFile preserves HTML++ note–highlight associations but does not display or use them; it displays notes and links as usual.

A note collapsed in HTML++ appears in SingleFile at its last open position, not in the margin. To open it there, press and hold its header for about a second rather than clicking. A note saved collapsed in SingleFile appears as a margin pin in HTML++.

SingleFile may save an edited capture as a numbered copy instead of overwriting the original, even if Obsidian never opened it, and by default, it will automatically save it in the browser's Downloads folder instead of the file's original folder. To save files where they came from, click SingleFile's option **File name → open the "Save as" dialog to confirm the file name** and also set the option **File name conflict resolution → "overwrite the existing file"**. Then before saving with the **Save as** dialog, first navigate back to the file's original location. See the (somewhat dated) [SingleFile overwrite discussion](https://github.com/gildas-lormeau/SingleFile/issues/1370).

## Search

HTML++ has no dependency on Incremental Search. When Incremental Search is installed and enabled, its directional commands search the currently open HTML++ document through a read-only text index. Search starts at the selection or visible viewport, keeps the current occurrence while you type, and uses Incremental Search's outlined current match and configurable secondary highlights. Compact and Obsidian-style search interfaces are supported, including live settings changes. Cancel restores the original selection and scroll position. This is in-view search only; HTML++ does not add vault-wide HTML indexing or save search highlights into snapshots.

Existing file switchers can still find HTML files by filename. For example, Quick Switcher++ can list vault HTML files; that is separate from searching their contents.

Without Incremental Search, use Obsidian's **Search current file** command (normally Ctrl/Cmd+F) in an HTML++ view. It finds literal, case-insensitive text, highlights matches, and shows the current match count. The current match uses the theme's accent color. Enter and Shift+Enter move between matches; Escape closes Find. It does not provide wildcard matching or a vault-wide index.

Plain UTF-8 HTML snapshots with embedded resources have passed stock-SingleFile and Zotero round-trip checks. Sibling-asset layouts and self-extracting archives remain unsupported. See [docs/PLAN.md](docs/PLAN.md) and [docs/singlefile-format.md](docs/singlefile-format.md) for the compatibility evidence and limits.

## Capture pages

Page capture is experimental and desktop-only. Embedded frames are removed, and some images and other resources hosted on another origin may be missing. Use the **Save web page as HTML** command to capture a page with a disposable Obsidian Electron webview and the bundled upstream `single-file-core` package. It does not launch a separate browser or require a CLI. Once HTML++ is available through Obsidian's Community Plugins settings, no extra download or setup will be needed.

Pages still marked as loading when preparation times out report an error instead of saving their loading shell.

Configure it in **Settings -> HTML++**:

- **Capture folder** is the default vault-relative folder; choose an existing folder or enter a new one.
- **Prepare pages automatically** loads a valid URL as soon as it is entered or prefilled. It is off by default, so websites are not contacted until you choose **Prepare** or **Save**.
- **Create companion Markdown note** adds source/frontmatter information for the capture.

Use **Save web page as HTML** to enter a web URL, then choose **Prepare** to load it without saving. Addresses beginning with `www.` are automatically given an `https://` prefix. HTML++ prepares the page in a hidden webview and suggests an editable filename from its metadata or title; if none is available, it suggests the hostname. Choose a destination folder and filename, then select **Save** to store the capture. Alternatively, **Save** starts preparation and saves when it finishes. After the page is saved, the modal stays open and shows the actual filename and folder separately. Choose **Open**, **Show in folder** (your system file manager), or **Done**. Nothing is written before you save; **Cancel** discards the prepared page. The folder defaults to the setting above. A blocked or failed page reports an error and can be retried. The webview does not share your normal browser's login session, so some sites may still deny access. Use **Cancel active page save** to stop preparation and **Reveal last capture in file manager** to open the saved HTML's location.

Press **Enter** to save. If preparation is still running, the save waits until it finishes; editing a field cancels that pending save. In the folder picker, **Enter** first selects an open suggestion, and **Escape** dismisses suggestions before closing the dialog.

HTML++ ships the capture bundle inside the plugin. No browser extension or helper application is required.

Preparation waits for client-rendered content before capturing or suggesting a title. It allows at least two seconds for initial rendering, then waits for a one-second quiet interval or up to 15 seconds for continuously updating dashboards. A Dash page that still shows its initial loading placeholder reports an error instead of saving that shell. Captures remain static snapshots: dashboard controls and live updates do not run in the viewer.

While preparing, HTML++ retains meaningful page titles and ignores temporary titles such as "Updating..." or "Loading...". Metadata can still supply a better title after rendering. The suggested filename and the saved HTML title use the resolved title, even if the live page keeps updating.

Canvas images available when capture begins are retained immediately, so they cannot disappear before SingleFile exports them. For blank canvas content whose pixels disappear after a rendering frame, preparation allows up to five additional seconds to sample a rendered frame and embed it through SingleFile as a still image. This fallback is not tied to a website or to maps. Ordinary images, canvas snapshots and self-contained CSS animations retain their existing capture behavior; live JavaScript-driven canvas animations cannot run in the saved, scriptless view. Cross-origin canvas exports blocked by the browser remain unavailable and produce a console warning.

When a canvas cannot be exported through its rendering callbacks, desktop capture uses Electron's compositor to take a still image of that region. The disposable page briefly renders beneath the capture dialog so Electron can paint it; the normal page view and annotation controls are not changed. A compositor timeout or a canvas that cannot fit completely in the viewport reports an error rather than silently saving an incomplete image.

Capture diagnostics use the `[HTML++ capture diagnostic]` console prefix and retain at most 100 records in memory until the plugin reloads. They report rendering and export stages without logging URLs, page text, credentials or image contents.

### Zotero linked attachment workflow

After saving a page to the vault, choose **Zotero -> Add Attachment -> Link to File** and select the captured `.html` file. Zotero stores a link to the vault file; HTML++ does not modify Zotero's database or storage directory.

## Development

This project uses the shared `commons` library from the sibling `obsidian-commons` checkout during development.

```sh
npm install
npm run build
npm run test:browser
```

`npm run build` runs linting, the community-review lint, type checking, unit tests, and the production bundle. Browser tests require Playwright's Chromium installation. The Obsidian plugin artifact is `main.js` in the repository root.

HTML++ is licensed under AGPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for the license and SingleFile attribution.
