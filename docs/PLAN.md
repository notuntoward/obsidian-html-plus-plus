# HTML++ project plan

The full feature specification is the user's read-only `Pasted text #1` attachment. Use it as the source of acceptance criteria; this file records project decisions and amendments without copying the attachment.

## Decisions and amendments

- **Distribution license: AGPL-3.0.** This supersedes section 3, rule R1's template instruction to match sibling MIT licenses. HTML++ releases will use AGPL-3.0.
- **SingleFile capture:** use upstream SingleFile functionality without copying or duplicating its implementation into plugin source. Capture must run in stock Obsidian from the community plugin alone, without a separate CLI or browser installation. The current bundled `single-file-cli` experiment launches a separate browser and does not satisfy this requirement. HTML++ being AGPL-3.0 does not remove obligations for upstream AGPL material.
- **Release preparation:** the template currently has an MIT `LICENSE` and `package.json` license field. Before the first HTML++ release, replace those with AGPL-3.0, update the README and release materials, and verify the release archive includes the license and required notices. Those template files are unchanged by this plan update.
- **Format evidence:** use the pinned upstream source findings and compatibility limits in [singlefile-format.md](./singlefile-format.md). Keep the Stage 0 requirements and do not claim save/reopen compatibility until the specified round trips pass.
- **Stage 0 sequencing:** the user authorized proceeding with the non-writing Stages 1–2 while the remaining Stage 0 fixture gaps are open. Those gaps continue to block Stage 3 and compatibility claims.

## Work sequence

1. Complete the remaining pre-code reading and the Stage 0 baselines, SingleFile fixture study, Zotero modified-file check, Incremental Search backend notes, and installed Obsidian API check from section 4 of the specification.
2. Proceed with Stages 1–2 while the documented fixture gaps remain open; complete those gaps before Stage 3. Respect each stage's exit tests and the no-op byte-identity gate.
3. Keep the existing consumer and commons changes additive and run the specified validation at each stage.
4. Complete the AGPL-3.0 release-preparation items above before the first release.

## Stage 0 status

The user confirmed that the selected existing Zotero snapshot is linked. A
separate modified synthetic linked attachment opened in Zotero, but the
linked-file base configuration and an HTML++ write remain unverified. See
[singlefile-format.md](./singlefile-format.md) for the observed limits.

The byte-patcher prototype passed no-op checks on the supplied stock saves,
authored fixtures and a session-only archive. Stage 0 still lacks several
user-vault snapshot fixtures, a genuine historical sibling-asset example, and
separate stock saves after every requested highlight-color operation. The
archive and stock saves have not been retained as repository fixtures; the
current fixture files are authored synthetic examples. Do not copy private
snapshot text or upstream scripts into the public repository.

## Stage 0: Obsidian API evidence

The installed `obsidian` 1.14.4 declarations in the HTML++ and commons checkouts are byte-identical; they establish signatures, not runtime behavior:

- `FileView` provides file load, unload, rename, and state hooks. Its documentation recommends `EditableFileView` for a view that displays a file; that subclass also supports renaming the title.
- `View.getEphemeralState()` returns `Record<string, unknown>`, while `setEphemeralState(state: unknown)` returns `void`. `View.setState(state, result)` is asynchronous; setting `result.history` records a state change. `Workspace.openLinkText` accepts an `OpenViewState` with separate `state` and `eState` fields.
- The declarations do not establish that Obsidian passes an HTML link's subpath to a custom view or restores it through history and bookmarks. Those remain runtime tests.
- `registerHoverLinkSource(id, info)` registers a Page Preview source, but the declarations do not describe the `hover-link` event payload. Confirm the payload and behavior before relying on them.
- `registerMarkdownPostProcessor` is public. The declarations do not expose a generic custom embed registration API; whether a post-processor can provide the required fallback remains a runtime test.
- `Vault.readBinary(file)` returns an `ArrayBuffer`; `cachedRead(file)` returns a string. `Vault.process` takes a synchronous string-to-string callback, so any asynchronous reconciliation must happen outside that callback. Binary/archive detection and encoding preservation need explicit tests before writes.

## Stage 5: optional in-view search

HTML++ marks only a successfully loaded snapshot iframe with
`data-commons-searchable="html"`. Incremental Search discovers the marked
document through commons; neither plugin imports or requires the other.
Incremental Search searches the open document only and does not add vault-wide
HTML indexing. It tries the iframe's native `window.find` for simple literal
queries, then uses its text-range matcher and iframe-local CSS Custom Highlights
for richer queries and result display without writing to the HTML file.

HTML++ also exposes a basic standalone Find command backed by the iframe's
native find, so simple literal search remains available when Incremental Search
is absent. Wildcard matching stays in the optional adapter.

The adapter has automated unit and browser coverage. A Chromium probe verified
native find inside the `sandbox="allow-same-origin"` frame, but this does not
replace a manual check in Obsidian, including a pop-out window. The Stage 0
fixture gaps above remain blockers for Stage 3 and SingleFile compatibility
claims.
