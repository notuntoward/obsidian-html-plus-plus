# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a sanitized copy in a sandboxed frame and lets you create quote-anchored Obsidian links with temporary highlights in the viewer.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission. Active scripts and remote resources are blocked.
- Selecting text exposes four highlight colors. Choosing one copies an Obsidian link with an exact quote and context anchor; the highlight is only shown in the current viewer and does not modify the HTML file.
- For snapshots outside the vault, copied selection links use an HTML++ Obsidian URI and include the absolute file path. They require HTML++ to be enabled; Obsidian cannot update them when the external file moves or provide normal backlink previews for them.
- Markdown links to an HTML snapshot show matching quote highlights when the snapshot is open. Backlinks are discovered from indexed Markdown links.
- Opening an annotation link briefly fades a translucent theme-accent highlight over its target; with reduced motion enabled, it stays steady until it clears.
- Annotation previews identify their target and offer an open button that reuses an existing tab when possible, preferring the current window; a backlink preview also identifies the referring Markdown link.
- The supported snapshot scope is plain UTF-8 HTML with embedded resources. Sibling-asset layouts and self-extracting archives are not supported.
- When another view already owns `.html` or `.htm`, HTML++ leaves that extension with its current owner and warns; it registers any unclaimed extension.

## Edit SingleFile annotations

Annotation editing is temporarily unavailable while byte-preserving writes and SingleFile round-trip compatibility are verified. Existing annotations remain visible, and selection links remain temporary.

The guarded editor keeps unsaved note text in vault-specific local storage so it can be recovered after a failed save or closing a view. Use **Recover unsaved note drafts** to copy it; remove a recovery copy only after it is no longer needed. If local storage fails, HTML++ warns and offers the current draft in a recovery dialog instead.

In the HTML++ view, note panels follow the Obsidian theme without changing the saved snapshot.

The **Undo last annotation write** command is also disabled until editing is enabled. Its undo history covers the last changed write in the current view and is cleared when the snapshot is reopened or externally reloaded; it refuses to overwrite a changed file.

## Search

HTML++ has no dependency on Incremental Search. When Incremental Search is installed, its directional commands search the currently open HTML++ document, using the frame's native find for simple terms and a read-only text index for richer queries and match highlighting. This is in-view search only; HTML++ does not add vault-wide HTML indexing.

Existing file switchers can still find HTML files by filename. For example, Quick Switcher++ can list vault HTML files; that is separate from searching their contents.

Without Incremental Search, use the **Find in HTML view** command for basic literal search in the open snapshot. It uses the browser's native find in the sandboxed frame and does not provide wildcard matching or a vault-wide index.

SingleFile edit/save compatibility remains unverified. See [docs/PLAN.md](docs/PLAN.md) and [docs/singlefile-format.md](docs/singlefile-format.md) for the evidence and remaining checks.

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
