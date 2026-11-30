# HTML++

HTML++ opens `.html` and `.htm` files in a native Obsidian view. It renders a
sanitized copy in a sandboxed frame, supports links to local vault assets, and
lets you create quote-anchored Obsidian links with temporary highlights in the
viewer.

## Current scope

- HTML and embedded CSS are rendered in an iframe without script permission.
  Active scripts and remote resources are blocked.
- Selecting text exposes four highlight colors. Choosing one copies an
  Obsidian link with an exact quote and context anchor; the highlight is only
  shown in the current viewer and does not modify the HTML file.
- Markdown links to an HTML snapshot show matching quote highlights when the
  snapshot is open. Backlinks are discovered from indexed Markdown links.
- Self-extracting SingleFile archives and editing/saving HTML snapshots are not
  supported.

## Search

HTML++ has no dependency on Incremental Search. When Incremental Search is
installed, its directional commands search the currently open HTML++ document,
using the frame's native find for simple terms and a read-only text index for
richer queries and match highlighting. This is in-view search only; HTML++ does
not add vault-wide HTML indexing.

Without Incremental Search, use the **Find in HTML view** command for basic
literal search in the open snapshot. It uses the browser's native find in the
sandboxed frame and does not provide wildcard matching or a vault-wide index.

SingleFile format compatibility remains under investigation. Stage 0 fixture
gaps block any claim of compatibility with SingleFile edit/save behavior. See
[docs/PLAN.md](docs/PLAN.md) and
[docs/singlefile-format.md](docs/singlefile-format.md) for the evidence and
remaining checks.

## Development

This project uses the shared `commons` library from the sibling
`obsidian-commons` checkout during development.

```sh
npm install
npm run build
npm run test:browser
```

`npm run build` runs linting, the community-review lint, type checking, unit
tests, and the production bundle. Browser tests require Playwright's Chromium
installation. The Obsidian plugin artifact is `main.js` in the repository root.

The planned distribution license is AGPL-3.0. Release packaging and license
replacement are tracked in [docs/PLAN.md](docs/PLAN.md).
