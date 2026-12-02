# HTML++ development recovery plan

## Purpose and authority

This plan restores the project to the goals in the original specification
(`html++Plan.md`) and the user's stated priorities in `QuestionsToAIs.md`.
It replaces the old stage order as the execution roadmap; it does not silently
drop the original product requirements. The primary product is an Obsidian
reader and annotator for existing SingleFile/Zotero HTML snapshots. New-page
capture is secondary.

Do not begin implementation from this plan until it has been reviewed. Each
phase below has an explicit scope and exit gate. Work stops at a failed gate;
later phases do not start on the assumption that an incomplete feature is
"close enough."

## Product goals, ordered

1. Open and render existing SingleFile and Zotero HTML snapshots in an Obsidian
   view, including the supported formats and asset layouts established by the
   fixture study.
2. Annotate snapshots, with highlights and notes represented in the HTML using
   SingleFile-compatible markup wherever SingleFile has an equivalent. HTML++
   writes must preserve the file as a usable SingleFile document, openable in
   ordinary browsers and Zotero.
3. Create Obsidian links to selections and annotations that reopen the right
   snapshot, navigate to the target, and provide PDF++-style backlink behavior.
4. Provide a **rudimentary search inside the open HTML snapshot**. This is an
   explicit user-requested addition and is not satisfied merely by the richer
   Incremental Search adapter.
5. Add Incremental Search integration as a separate, optional adapter using
   its existing search backend selection.
6. Consider saving new web pages as SingleFile snapshots only after the
   existing-file reader and annotation workflow is dependable. Capture must
   not require users to install a separate CLI or browser.

HTML++ does not add vault-wide HTML content indexing. Existing vault file
switchers can still find HTML files by name; this is separate from searching
inside a snapshot. Do not change Zotero's database or storage folder.

## Current status and discrepancies

This is a planning baseline drawn from the existing repository handoff and
`html++Plan_wandering.md`, not a claim that every reported behavior was
independently verified in Obsidian.

| Requested outcome | Current evidence | Recovery status |
|---|---|---|
| Open existing HTML snapshots | Sandboxed HTML view and local-asset rewriting exist. Runtime navigation, pop-outs, and historical snapshots are not established. Self-extracting archives are not viewable. | Partial; verify in Obsidian and establish supported formats. |
| Create/edit highlights and notes in-file | Byte-patching editor writes native SingleFile highlights and notes. Phase 4's live round trip through stock SingleFile and Zotero passed and the production write gate is enabled for plain UTF-8 HTML. | Usable for plain HTML snapshots; archives remain read-only. |
| Links, jumps, and backlinks | Selection links and temporary/backlink highlighting have some implementation. Persistent `#hl=` navigation and complete Obsidian link/history behavior are not established. | Partial; finish after the view contract is proven. |
| **Rudimentary in-view search** | Standalone Find uses Obsidian's Search current file command and has focused unit, browser and disposable-Obsidian coverage. The user accepted the revised Find bar layout. | Separate from Incremental Search; preserve its independent operation. See the handoff for remaining manual checks. |
| Incremental Search adapter | Phase 6a repairs typing drift, layout collapse, match styling, live settings, nested/zoomed scrolling, cancel restoration and pop-out routing, merged match outlines and legibility-safe fills, with focused unit/browser and disposable-Obsidian coverage. | Accepted 2026-12-01; preserve basic Find independently. See the handoff. |
| Capture new pages | Phase 7 replaced `single-file-cli` with a disposable desktop Electron webview and bundled `single-file-core`; a live throwaway-Obsidian capture and HTML++ reopen pass. Mobile and stock-editor/Zotero linked-attachment round trips remain unverified. | Accepted with limitations on 2026-12-02; do not claim full compatibility. Iframes are deferred. |
| Saver integration | The original plan only permits narrow link-preservation tests and an optional off-by-default integration. The HTML link fixtures/tests are reported missing. | Later, and only within that narrow scope. |
| Zotero Companion work | Explicitly out of scope in the original plan. | Do not modify. |
| AGPL release | License metadata and release assets declare AGPL-3.0-or-later and include SingleFile attribution. | Verify published assets and corresponding source before release; do not represent the current tree as release-ready. |

Other unfinished or possibly redundant work (including the ineffective debug
setting and capture tests for an unused CLI path) is not a reason to expand
scope. Remove or simplify it only if it blocks a required phase or as an
explicitly reviewed cleanup after the core work is accepted.

## Architecture and decision rules

- HTML++ owns its Obsidian view, annotation interactions, and file workflow.
- Treat real SingleFile fixtures and verified upstream behavior as the
  authority for file formats. Do not infer formats or undocumented APIs from
  memory, package summaries, or AI-generated descriptions.
- Reuse official SingleFile code only after checking the exact version, source,
  API, runtime requirements, license, and redistribution obligations. The
  source/API and license check for `single-file-core` 1.20.0 is recorded in
  [singlefile-format.md](./singlefile-format.md); it does not by itself prove
  safe integration or round-trip behavior. The plugin's AGPL distribution
  decision and required third-party notices must be reflected in the
  repository before release.
- Prefer SingleFile's native annotation representation where one exists. Keep
  Obsidian-only selectors/cache data additive and recoverable if stock
  SingleFile removes it. Backlink-only/ephemeral highlighting can supplement
  in-file annotations, but cannot replace the requested write-back capability.
- Use commons for shared link, selector, text-normalization, and window helpers
  where they already exist or are justified. Use Incremental Search's existing
  adapter mechanism for its optional rich search. Do not add cross-plugin
  imports.
- Changes to commons or Incremental Search must be the minimum additive change
  needed by an accepted HTML++ phase. Saver work is limited to the exact
  regression/integration points in the original specification. Never work on
  the Zotero Companion as part of this project.
- Preserve the original specification's compatibility, no-op byte-identity,
  pop-out, and no-vault-wide-indexing requirements. Never enable writes merely
  because a test can force the safety gate on.

## Assessment of the two AI suggestions

Neither suggestion should be adopted wholesale.

- **Sonnet 5.5:** Bundling official SingleFile functionality is a better
  direction than the current separate-browser CLI experiment for the
  no-extra-install goal. Its source review was incomplete, and its suggested
  backlink-only safe default would not meet the requirement to write
  annotations into the SingleFile document. Its proposed APIs, format details,
  and capture approach are leads to verify, not implementation facts.
- **Neon:** The proposed split between a custom Obsidian view, SingleFile
  format support, and PDF++-style subpath links is closer to the reader and
  annotation goals than the current separate-browser capture implementation.
  Stage 0 verified the suggested editor-helper names against the installed
  `single-file-core` 1.20.0 source: its helper exposes serialization, extraction,
  display, notes, and ZIP utilities; archive creation is a separate module.
  The package has no root `exports` or `main` mapping, so these are explicit
  subpath/source APIs, not evidence that the whole design is a supported,
  drop-in Obsidian integration. Assumptions about the Zotero reader also need
  evidence; Zotero's own annotation storage model would not prove that HTML++
  edits round-trip through stock SingleFile and remain browser-visible.
- **Original staged plan:** It captures the broad goals and has valuable
  compatibility and safety gates, but its CLI-based capture stage conflicts
  with the user's stated preference not to require a separate installation.
  The priority is also wrong for the present implementation: capture must not
  outrank reading and annotating existing files. Its old MIT licensing premise
  is superseded by the recorded AGPL decision.

**Decision:** retain the original reading, annotation, link, compatibility, and
test goals; prioritize the existing-file workflow and basic standalone Find;
defer capture. Treat official `single-file-core` as a candidate to investigate,
not a settled design. Proceed only with verified APIs and real format evidence.
Require in-file write-back for the annotation goal; ephemeral/backlink-only
behavior is an additional mode, not a substitute.

## Phases and exit gates

### Phase 0 — Reset scope and lock evidence

**Do**

- Confirm this plan with the user before code changes.
- Keep the original specification's requirements, but use the priority order
  above; record any later user-approved change explicitly.
- Establish current baselines and classify existing code as usable, partial,
  blocked, or out of scope. Record only checks actually run and distinguish
  automated evidence from manual Obsidian evidence.
- Finish the SingleFile fixture/format evidence needed for the first supported
  file types. Preserve privacy: do not copy private snapshot content into the
  public repository.
- Verify the exact upstream SingleFile source/API and license before choosing
  any library-based read/write or capture design. Record the installed Obsidian
  API evidence; verify runtime behavior at the relevant viewer and navigation
  phase gates rather than treating type declarations as runtime proof.
- Reconcile the AGPL decision with current license files/metadata as a
  release prerequisite, without turning this planning task into release work.

**Exit:** a small, explicit supported-format matrix and a list of proven APIs,
remaining blockers, and test fixtures. No implementation gate is inferred from
an authored synthetic fixture alone. The current matrix is in
[singlefile-format.md](./singlefile-format.md); fixture gaps are recorded in
[HANDOFF.md](./HANDOFF.md).

**Stage 0 result:** complete for the initial, narrowed scope of plain UTF-8
`.html` snapshots with embedded resources. The supplied stock saves
cover an unannotated page, each highlight color, a note, and a real vault
snapshot. The user confirms there is no sibling-asset folder and only embedded
files are supported. None of the supplied files is a self-extracting archive;
archives and sibling-asset layouts remain unsupported. This evidence does not
certify live Obsidian behavior, write-back, or broad compatibility across
unseen sites.

### Phase 1 — Reliable existing-file viewer

**Do**

- Make opening and rendering existing snapshots work through normal Obsidian
  file opening, quick switcher, split/tab behavior, and pop-out windows.
- Test the user's Quick Switcher++ command
  `darlal-switcher-plus:switcher-plus:open` as a file-discovery/opening path.
  The user's screenshot shows an HTML file among its vault results; finding
  that file does not itself verify rendering or HTML content indexing.
- Support only the demonstrated plain HTML formats with embedded resources.
  Keep sibling-asset layouts, self-extracting archives, and other unverified
  archive variants explicitly unsupported unless the user expands scope and
  supplies representative fixtures.
- Verify `.htm` extension behavior separately; the supplied operation fixtures
  use `.html`.
- Keep untrusted page scripts isolated; do not broaden iframe permissions to
  make a feature appear to work.
- Verify extension ownership behavior and ensure the view cleans up listeners
  and resources on close/unload.

**Exit:** supported fixture files open correctly in Obsidian and browser
compatibility is unchanged; core file navigation and pop-out manual checks pass.

### Phase 2 — Minimal standalone Find (user-requested)

**Do**

- First verify the existing standalone Find command and search bar in a real
  Obsidian session. Confirm how a user discovers and opens it, searches within
  the current snapshot, advances to previous/next matches, and closes it.
- If any part is missing or inaccessible, make the smallest focused correction
  (for example, command-palette discoverability or an obvious view action).
- Keep this a simple in-open-document literal search. Do not add vault-wide
  indexing, wildcard/query syntax, an independent rich matcher, or duplicate
  Incremental Search features.

**Exit:** a manual Obsidian check demonstrates that a user can find and move
between matches in an open snapshot. Add focused automated coverage for any
behavior corrected. Do not mark the request done based only on a source symbol,
bundle string, or simulated iframe test.

### Phase 3 — Link and selection navigation without writes

**Do**

- Complete the supported ephemeral quote-selection link flow and the persistent
  annotation subpath contract, using Obsidian's normal link generation/opening
  behavior and commons helpers where appropriate.
- Verify open, scroll-to-center, flash, tab history/back-forward, rename/move,
  hover preview, and pop-out behavior. Isolate undocumented behavior behind
  the existing project-approved boundary and fail closed.
- Keep the path usable with file writes disabled; ephemeral selection links
  must not modify the source.

**Exit:** a real Obsidian link opens the correct file and target, and history,
rename/move, and selection-link behavior pass their specific checks. Backlink
highlighting is gated with the annotation workflow in Phase 5.

### Phase 4 — Safe SingleFile-native annotations and write-back

**Do**

- Carry forward Phase 2's outstanding live standalone Find check: discover and
  open **Find in HTML view**, search the current snapshot, move to next and
  previous matches, and close Find in both the main window and a pop-out.
  Correct only demonstrated failures, with focused regression coverage; keep
  search literal and in-document. This check is part of Phase 4's exit gate.
- Use verified fixtures to implement/reconcile highlights, notes, edits, and
  deletions in the SingleFile-compatible representation.
- Establish the annotation model and stable selectors. Reconcile HTML marks
  and any optional cache on open and external modification; preserve stock
  SingleFile edits and represent unresolved selectors as orphans rather than
  silently deleting them.
- Enforce byte-identical no-op behavior, debounce, stale-file detection with
  one safe retry at most, optional backup/undo, large-file handling, and
  read-only treatment for formats that cannot be safely patched.
- Keep the production write gate disabled until every safety and compatibility
  condition passes. Do not enable a whole-document serializer or weaken the
  gate to get a green test.

**Exit:** the carried-forward standalone Find workflow passes in real Obsidian
in the main window and a pop-out; no-op writes are byte-identical across the supported fixtures;
HTML++ edits survive a stock SingleFile open/edit/save round trip; stock
SingleFile edits survive reopening in HTML++; Zotero opens the modified linked
file. If a format cannot meet the gate, document it as read-only and keep
editing disabled for it.

**Status (2026-11-30): passed.** Find passed in the main window and a pop-out.
No-op writes were byte-identical across the supplied saves and fixtures and in
the live editor. Every annotation operation survived a stock SingleFile
open/edit/save, the stock edit survived reopening and further editing in
HTML++, and Zotero opened the result. The production write gate is enabled;
self-extracting archives remain read-only. Accepted residual risk: a UTF-8 BOM
added by another program between HTML++'s binary read and its write could be
dropped, because that final comparison is made on decoded strings. See
[HANDOFF.md](./HANDOFF.md). Phase 4 is closed.

### Phase 5 — Annotation workflow and PDF++-style backlinks

**Do**

- Deliver the core selection toolbar/color choice, copy-link templates, and
  highlight context actions: recolor, add/edit note, copy link, and delete.
- Add backlink-driven highlighting and its refresh behavior. Keep the
  annotation and link workflow functional with in-file writes disabled.
- Add sidebar/orphan management, embeds, annotation suggestions, bookmarks,
  promotion command, and next/previous annotation controls only to the extent
  specified in the original priority ranking, after link/write primitives are
  stable. Verify any undocumented embed path before depending on it.
- Maintain Obsidian conventions and test/manual gates for themes, hotkeys,
  previews, embeds, and pop-outs.

**Exit:** the promised core annotation/link workflow works in Obsidian and
persists compatible marks; every additional UI item in scope has its own
acceptance check. Do not label the phase complete while requested P1 behavior
is missing.

**Status:** accepted by the user for the implemented P1–P3 scope. The
separate backlink-promotion command was not requested. See
[HANDOFF.md](./HANDOFF.md) for acceptance evidence and format limitations.

### Phase 6 — Incremental Search adapter (separate from basic Find)

**Do**

- Preserve the standalone Find work described in the handoff; it is separate
  from the optional adapter.
- Verify the current adapter against Incremental Search's actual backend
  selection and command routing. Reuse its policy and current-match behavior;
  do not create a parallel rich search UI in HTML++.
- Keep iframe discovery opt-in through the documented commons marker; ignore
  unrelated iframes. Search the open HTML document only, skip scripts/styles/UI,
  and keep matches/highlights out of the file.
- Use the iframe's own document/window for matching, scrolling, timers, and
  pop-out behavior.

**Status:** basic Find and initial adapter inspection have been performed, but
the user reports the adapter is incomplete and buggy. Its integration exit
gate is carried forward to the new Phase 6a; passing earlier tests does not
constitute acceptance.

### Phase 6a — Repair and complete Incremental Search integration

**Implementation:** repaired in HTML++ and Incremental Search. Browser Find no
longer advances during typing; a stable text-index anchor drives navigation.
The HTML document has its own flex wrapper so the full-width bar cannot collapse
the iframe or overlap annotation controls. Match overlays reuse Incremental
Search's adaptive appearance settings, and scrolling uses its shared geometry
policy with nested-scroll/CSS-zoom correction. Cancel restores selection and
scroll, live settings preserve the session, and native shortcut scoping plus
owner-window routing cover the real-Obsidian/pop-out failures.

**Status:** the user accepted the integration on 2026-12-01 after follow-up
rounds (merged outlines shared across Markdown/HTML/PDF, line-clamped markers,
caret-on-accept and legibility-safe wildcard fills). Phase 7 is next.

**Do**

- Investigate the existing HTML adapter and Incremental Search's actual
  behavior and feature contract. Reproduce reported failures before fixing
  them; ask the user for concrete examples if a bounded investigation cannot
  identify the issues. Add focused regression tests for each fix.
- Complete the adapter using the existing Incremental Search backend and
  command routing, with shared changes in commons only where justified.
  Preserve the open-document, opt-in iframe and read-only constraints above.
- Check relevant matching, navigation, focus, highlights, scrolling, cleanup
  and pop-out behavior against Incremental Search's existing expectations.
  Preserve Markdown/PDF behavior and the independent basic Find path.

**Exit:** identified defects are fixed and covered by focused tests; relevant
integration and pop-out behavior is verified in Obsidian; Markdown/PDF and
standalone Find regressions are checked; remaining limitations are disclosed
and the user accepts the integration. Do not start Phase 7 before this gate.

### Phase 7 — Optional snapshot capture

**Status (2026-12-02):** accepted by the user with limitations. Iframe support
and animation support are deferred to later phases. Controlled captures have
lost embedded frames and a cross-origin image without CORS. The user confirmed
Zotero can read a capture, but the linked-attachment and stock-editor round
trips remain unverified. Acceptance is not evidence that these checks passed.
See [HANDOFF.md](./HANDOFF.md).

**Phase 7 scope (2026-12-01):** prototype a disposable desktop Electron
webview that loads only the requested live URL, bundles and injects the
redistributable `single-file-core` package, captures the page into the vault,
and removes the existing `single-file-cli` second-browser path. Existing vault
HTML reading, sandboxing and annotation writes do not require a capture tab.
Zotero/Connector research confirms the browser-tab, frame-hook and custom-fetch
shape but does not provide an Obsidian or Zotero-application capture API.

**Do**

- Hard requirement: the user installs only the HTML++ plugin into stock
  Obsidian. No separate CLI, browser, Node version, extension, helper app or
  setup step, and no reliance on software already on the machine (such as an
  installed Chrome). Reject any approach that needs one.
- The former experimental path bundled `single-file-cli` but launched a
  second headless browser process (Obsidian's executable, falling back to an
  installed browser) and needed Node 24+, so it failed this requirement. It
  has been removed; do not reintroduce it.
- Prototype only an officially supported, redistributable SingleFile approach
  that runs without the user installing a separate CLI or browser. Verify
  desktop/mobile limitations, runtime support, permissions, licensing, and
  emitted file compatibility before committing to an implementation.
- If there is no supported implementation that meets those conditions, defer
  capture rather than ship a lower-fidelity inliner or claim the existing
  experimental path is complete.
- If implemented: include URL prompt/clipboard/active web-view sources,
  configurable vault folder, safe collision handling, cancellation/error
  reporting, optional companion note using Obsidian frontmatter APIs, and
  reveal-in-file-manager/Zotero linking instructions.

**Original exit gate (not fully verified):** output opens in an ordinary
browser, HTML++, stock SingleFile's editor, and as a Zotero linked attachment.
No separate CLI/browser setup is required. The user's acceptance above
supersedes this gate without converting unverified results into passes.

### Phase 7b — Capture compatibility and the Phase 7 gate

**Status (2026-12-02):** accepted by the user with the documented limitations,
superseding the original exit gate. Iframe capture and rendering are deferred;
animation support was already deferred. A cross-origin image reproduction
passed a saved-string assertion with an experimental implementation, but
offline rendering and its security were not verified. The stock-editor and
Zotero linked-attachment round trips remain unverified. Do not claim those
checks passed or expose privileged resource responses to page scripts.

The original scope sought secure cross-origin resources and embedded frames,
offline scriptless rendering, and stock SingleFile/Zotero round trips. Retain
the reproductions and unresolved evidence in [HANDOFF.md](./HANDOFF.md) for
later work; proceed to Phase 8 without treating them as passed.

### Phase 8 — Narrow Saver check

**Status:** in progress. Saver's original checkout and baseline were verified,
and mocked regression tests cover both HTML++ fragments with the plugin
registered as enabled and absent. Actual Obsidian behavior with Saver and
HTML++ together and with HTML++ absent is not yet verified; see
[HANDOFF.md](./HANDOFF.md). Keep this phase narrow.

**Do**

- Add only the Saver S1 fixtures/regressions for `[[x.html#hl=...]]` and
  `[[x.html#q=...]]`, first proving the existing path with HTML++ present and
  absent. Consider S2 only as the original optional, off-by-default setting.
- Do not redesign Saver, alter its protocol/focus/tab/note contracts, or touch
  the Zotero Companion.
- Run the required consumer checks only after the relevant upstream changes
  and HTML++ gates pass.

**Exit:** affected repositories pass their required checks with HTML++ present
and absent, including verification of actual Obsidian behavior; no unrelated
consumer changes. Do not equate mocked plugin-registry states with a live
integration check. The user plans to start Phase 9 in the next session; carry
the unfinished live check forward rather than treating it as passed or blocking
Phase 9 solely on that check.

**Deferred until formal release preparation:** replace the local
`file:../obsidian-commons` dependency with a released version, verify
reproducible source dependencies, and check AGPL license, notice, metadata,
release assets and compatibility claims. This is not a Phase 8 development
gate. Do not release or tag HTML++ while its commons dependency uses `file:`.

## Execution guardrails

- One phase at a time; each phase starts with a written scope and ends with its
  exit-gate result. Do not start downstream implementation while a prerequisite
  is blocked.
- Before touching an existing repository, record its baseline. Add tests for
  new behavior; do not weaken existing tests or guardrails.
- Keep cross-repository diffs limited to commons/Incremental Search/Saver
  changes that a named phase requires. Check the original consumer behavior
  without HTML++ where integration is involved.
- No general Zotero Companion work, unrelated feature copying, redesigns,
  speculative capture implementation, vault-wide HTML indexing, or broad
  cleanup.
- Report the exact repositories/files changed, checks and manual tests
  completed, blockers, and the next phase. An unverified feature remains
  unverified even if its unit tests pass.
