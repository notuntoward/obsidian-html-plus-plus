# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a sanitized copy in a sandboxed frame, supports links to local vault assets, and lets you create quote-anchored Obsidian links with temporary highlights in the viewer.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission. Active scripts and remote resources are blocked.
- Selecting text exposes four highlight colors. Choosing one copies an Obsidian link with an exact quote and context anchor; the highlight is only shown in the current viewer and does not modify the HTML file.
- Markdown links to an HTML snapshot show matching quote highlights when the snapshot is open. Backlinks are discovered from indexed Markdown links.
- Self-extracting SingleFile archives are not supported.

## Edit SingleFile annotations

Annotation editing is temporarily unavailable while byte-preserving writes and SingleFile round-trip compatibility are verified. Existing annotations remain visible, and selection links remain temporary.

## Search

HTML++ has no dependency on Incremental Search. When Incremental Search is installed, its directional commands search the currently open HTML++ document, using the frame's native find for simple terms and a read-only text index for richer queries and match highlighting. This is in-view search only; HTML++ does not add vault-wide HTML indexing.

Without Incremental Search, use the **Find in HTML view** command for basic literal search in the open snapshot. It uses the browser's native find in the sandboxed frame and does not provide wildcard matching or a vault-wide index.

SingleFile format compatibility remains under investigation. Stage 0 fixture gaps block any claim of compatibility with SingleFile edit/save behavior. See [docs/PLAN.md](docs/PLAN.md) and [docs/singlefile-format.md](docs/singlefile-format.md) for the evidence and remaining checks.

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

The planned distribution license is AGPL-3.0. Release packaging and license replacement are tracked in [docs/PLAN.md](docs/PLAN.md).
