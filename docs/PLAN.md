# HTML++ project plan

The full feature specification is the user's read-only `Pasted text #1` attachment. Use it as the source of acceptance criteria; this file records project decisions and amendments without copying the attachment.

## Decisions and amendments

- **Distribution license: AGPL-3.0-or-later.** This supersedes section 3, rule R1's template instruction to match sibling MIT licenses and matches SingleFile's license policy.
- **PDF / HTML / Markdown parity is a blocking requirement.** Follow the [paired visual and interaction acceptance matrix](./RECOVERY_PLAN.md#mandatory-pdf--html--markdown-parity-gate). Rectangular embeds contain only the original region in both Reading view and Live Preview; independent per-format tests cannot establish parity.
- **SingleFile capture:** use upstream SingleFile functionality without copying or duplicating its implementation into plugin source. Capture must run in stock Obsidian from the community plugin alone, without a separate CLI or browser installation. The former bundled `single-file-cli` experiment launches a separate browser and has been replaced in Phase 7 by a desktop Electron-webview/core prototype; HTML++ being AGPL-3.0 does not remove obligations for upstream AGPL material.
- **Release preparation:** the license, package metadata, and release assets include AGPL-3.0-or-later and SingleFile attribution. Before release, verify that the published assets and corresponding source satisfy the license.
- **Format evidence:** use the pinned upstream source findings and compatibility limits in [singlefile-format.md](./singlefile-format.md). Keep the Stage 0 requirements and do not claim save/reopen compatibility until the specified round trips pass.
- **Stage 0 sequencing:** the former authorization to proceed with Stages 1–2 while fixture gaps remain is superseded by [RECOVERY_PLAN.md](./RECOVERY_PLAN.md). Stage 0 is complete only for the narrowed embedded-HTML scope; archive and sibling-asset formats remain unsupported.

## Work sequence

The former sequence below the original specification is superseded as an
execution roadmap by the accepted [recovery plan](./RECOVERY_PLAN.md). Preserve
the format evidence, compatibility requirements, and AGPL release-preparation
decision recorded in this document.

## Stage 0 status

The user confirmed that the selected existing Zotero snapshot is linked. A
separate modified synthetic linked attachment opened in Zotero, but the
linked-file base configuration and an HTML++ write remain unverified. See
[singlefile-format.md](./singlefile-format.md) for the observed limits.

The user supplied separate stock saves for an unannotated page, each of the
four highlight colors, and a note, plus another real vault snapshot. The new
files are ordinary UTF-8 `.html` files, not self-extracting archives; image and
style resources in the vault snapshot are embedded. The user confirms there is
no sibling-asset folder and only embedded files are supported. Stage 0's
evidence gate is complete for this initial scope. Phase 1 subsequently verified
`.htm` opening, viewer navigation, and extension conflicts in Obsidian; see
[HANDOFF.md](./HANDOFF.md). The evidence does not prove HTML++ write-back,
stock-editor round trips, or compatibility with unseen sites. Do not copy
private snapshot text or upstream scripts into the public repository.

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
HTML indexing. It uses a read-only text index for literal/wildcard matching and
an iframe-local shadow overlay for outlined current matches and configurable
secondary highlights, without invoking browser Find or writing to the HTML file.

HTML++ also exposes basic standalone Find through Obsidian's Search current
file command, so simple literal search remains available when Incremental
Search is absent. Wildcard matching stays in the optional adapter.

Phase 6a repairs typing drift, full-width layout collapse, match appearance,
settings refresh, scrolling/cancel and pop-out routing. Automated coverage
includes unit, browser and disposable real-Obsidian integration tests; the
user accepted Phase 6a on 2026-12-01. The user accepted Phase 7/7b with
limitations on 2026-12-02 and deferred iframe and animation support. Phases 8
and 9 passed on 2026-12-02: Saver preserves `#hl=` and `#q=` links with HTML++
enabled and absent, and HTML++ opens and flashes both targets in the disposable
Obsidian check. Commons pinning and formal release preparation remain deferred.
See
[HANDOFF.md](./HANDOFF.md) and [RECOVERY_PLAN.md](./RECOVERY_PLAN.md). The Stage 0 evidence does not establish
SingleFile write-back compatibility.
