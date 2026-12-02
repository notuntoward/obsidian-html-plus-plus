# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a sanitized copy in a sandboxed frame and lets you create quote-anchored Obsidian links with temporary highlights in the viewer.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission. Active scripts and remote resources are blocked.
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

Page capture is experimental and has not been verified in stock Obsidian. The current implementation depends on an external browser, so it does not yet meet the requirement to work from the community plugin alone. It is desktop-only and configured in **Settings -> HTML++**:

- **Capture folder** is a vault-relative folder.
- **Create companion Markdown note** adds source/frontmatter information for the capture.

Use **Save page with SingleFile** to choose the URL. HTML++ prefers the active webview URL, otherwise it offers the clipboard URL, and can always accept a typed URL. Use **Cancel active page save** to stop a running process and **Reveal last capture in file manager** to open the saved HTML's location.

HTML++ currently bundles the upstream `single-file-cli` capture package and attempts to launch a browser. This approach and its distribution requirements are still under investigation.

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
