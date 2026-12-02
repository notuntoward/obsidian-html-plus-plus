# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a sanitized copy in a sandboxed frame and lets you create quote-anchored Obsidian links with temporary highlights in the viewer.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission. Active scripts and remote resources are blocked.
- In-page section links work inside the snapshot. Saved Plotly SVG charts are made responsive where possible, but JavaScript-dependent controls and animations do not run.
- Selecting text exposes four highlight colors. Choosing one copies an Obsidian link with an exact quote and context anchor; the highlight is only shown in the current viewer and does not modify the HTML file.
- For snapshots outside the vault, copied selection links use an HTML++ Obsidian URI and include the absolute file path. They require HTML++ to be enabled; Obsidian cannot update them when the external file moves or provide normal backlink previews for them.
- Markdown links to an HTML snapshot show matching quote highlights when the snapshot is open. Backlinks are discovered from indexed Markdown links.
- Use the view header's **Toggle annotations and backlinks** action or command to browse, filter, jump to, and drag links for annotations and backlinks. Missing native marks appear as orphans; a matching quote is only a candidate and never recreates a deleted mark. Ambiguous or unresolved candidates cannot be dragged.
- In a Markdown editor, at `[[page.html#`, run **Insert annotation link** to choose active annotations cached from snapshots previously opened on this device. Double-clicking a backlink highlight opens its source; overlapping sources offer a choice.
- The color-specific and default **Highlight selection**, **Copy link to selection**, and **Next/Previous saved annotation** commands can be assigned Obsidian hotkeys. Assigned shortcuts work from the view header and while keyboard focus is inside the snapshot, including in pop-out windows. Color commands follow the current edit mode; copying a selection always creates a read-only quote link. Navigation visits saved highlights and anchored notes in document order and wraps at either end.
- Embed an annotation with `![[page.html#hl=...]]` or a quote link to display its text and an **Open annotation** button in reading and Live Preview modes.
- Opening an annotation link briefly fades a translucent theme-accent highlight over its target; with reduced motion enabled, it stays steady until it clears.
- Annotation previews identify their target and offer an open button that reuses an existing tab when possible, preferring the current window; a backlink preview also identifies the referring Markdown link.
- The supported snapshot scope is plain UTF-8 HTML with embedded resources. Sibling-asset layouts and self-extracting archives are not supported.
- When another view already owns `.html` or `.htm`, HTML++ leaves that extension with its current owner and warns; it registers any unclaimed extension.

## Edit SingleFile annotations

Choose **Edit annotations** to enable writes to supported snapshots. Selecting text and choosing a color saves a SingleFile-compatible highlight and copies its annotation link. Right-click a highlight in edit mode to recolor it, add or edit an attached note, copy its link, or delete it. Outside edit mode, selection links remain temporary and do not modify the snapshot.

In HTML++ settings, choose a default highlight color and a plain link, quote and link, HTML callout, or custom link template.

The guarded editor keeps unsaved note text in vault-specific local storage so it can be recovered after a failed save or closing a view. Use **Recover unsaved note drafts** to copy it; remove a recovery copy only after it is no longer needed. If local storage fails, HTML++ warns and offers the current draft in a recovery dialog instead.

In the HTML++ view, note panels follow the Obsidian theme without changing the saved snapshot.

The **Undo last annotation write** command covers the last changed write in the current view. Its history is cleared when the snapshot is reopened or externally reloaded; it refuses to overwrite a changed file.

## Search

HTML++ has no dependency on Incremental Search. When Incremental Search is installed and enabled, its directional commands search the currently open HTML++ document through a read-only text index. Search starts at the selection or visible viewport, keeps the current occurrence while you type, and uses Incremental Search's outlined current match and configurable secondary highlights. Compact and Obsidian-style search interfaces are supported, including live settings changes. Cancel restores the original selection and scroll position. This is in-view search only; HTML++ does not add vault-wide HTML indexing or save search highlights into snapshots.

Existing file switchers can still find HTML files by filename. For example, Quick Switcher++ can list vault HTML files; that is separate from searching their contents.

Without Incremental Search, use Obsidian's **Search current file** command (normally Ctrl/Cmd+F) in an HTML++ view. It finds literal, case-insensitive text, highlights matches, and shows the current match count. The current match uses the theme's accent color. Enter and Shift+Enter move between matches; Escape closes Find. It does not provide wildcard matching or a vault-wide index.

Plain UTF-8 HTML snapshots with embedded resources have passed stock-SingleFile and Zotero round-trip checks. Sibling-asset layouts and self-extracting archives remain unsupported. See [docs/PLAN.md](docs/PLAN.md) and [docs/singlefile-format.md](docs/singlefile-format.md) for the compatibility evidence and limits.

## Capture pages

Page capture is experimental and desktop-only. Embedded frames are removed, and some images and other resources hosted on another origin may be missing. Use the **Save web page as HTML** command to capture a page with a disposable Obsidian Electron webview and the bundled upstream `single-file-core` package. It does not launch a separate browser or require a CLI. Once HTML++ is available through Obsidian's Community Plugins settings, no extra download or setup will be needed.

Configure it in **Settings -> HTML++**:

- **Capture folder** is the default vault-relative folder; choose an existing folder or enter a new one.
- **Prepare pages automatically** loads a valid URL as soon as it is entered or prefilled. It is off by default, so websites are not contacted until you choose **Prepare** or **Save**.
- **Create companion Markdown note** adds source/frontmatter information for the capture.

Use **Save web page as HTML** to enter a web URL, then choose **Prepare** to load it without saving. Addresses beginning with `www.` are automatically given an `https://` prefix. HTML++ prepares the page in a hidden webview and suggests an editable filename from its metadata or title; if none is available, it suggests the hostname. Choose a destination folder and filename, then select **Save** to store the capture and open it in a new tab. Alternatively, **Save** starts preparation and saves when it finishes. Nothing is written before you save; **Cancel** discards the prepared page. The folder defaults to the setting above. A blocked or failed page reports an error and can be retried. The webview does not share your normal browser's login session, so some sites may still deny access. Use **Cancel active page save** to stop preparation and **Reveal last capture in file manager** to open the saved HTML's location.

Press **Enter** to save. If preparation is still running, the save waits until it finishes; editing a field cancels that pending save. In the folder picker, **Enter** first selects an open suggestion, and **Escape** dismisses suggestions before closing the dialog.

HTML++ ships the capture bundle inside the plugin. No browser extension or helper application is required.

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
