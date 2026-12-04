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
| Saver integration | Saver's S1 regression cases and the disposable real-Obsidian check cover `#hl=` and `#q=` attachment retargeting with HTML++ enabled and absent. With HTML++ enabled, both moved links opened the target and flashed. | Phases 8–9 complete; no Saver runtime change was needed. |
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

**Status:** complete on 2026-12-02. Saver's original checkout and baseline were
verified; mocked regressions and a disposable real-Obsidian run cover both
HTML++ fragments with the plugin enabled and absent. See [HANDOFF.md](./HANDOFF.md)
for the live result and the temporary listener-port remap used to avoid the
running Saver instance.

**Do**

- Add only the Saver S1 fixtures/regressions for `[[x.html#hl=...]]` and
  `[[x.html#q=...]]`, first proving the existing path with HTML++ present and
  absent. Consider S2 only as the original optional, off-by-default setting.
- Do not redesign Saver, alter its protocol/focus/tab/note contracts, or touch
  the Zotero Companion.
- Run the required consumer checks only after the relevant upstream changes
  and HTML++ gates pass.

**Exit:** Saver's required checks pass at the recorded baseline, and actual
Obsidian behavior with HTML++ enabled and absent is verified. No Saver runtime
changes or unrelated consumer changes were needed.

**Deferred until formal release preparation:** replace the local
`file:../obsidian-commons` dependency with a released version, verify
reproducible source dependencies, and check AGPL license, notice, metadata,
release assets and compatibility claims. This is not a Phase 8 development
gate. Do not release or tag HTML++ while its commons dependency uses `file:`.

### Extension — Phases 9–18

The user requested further phases and accepted the recommendations for
revising the proposed extension on 2026-12-02. The phases below replace the
draft extension as the roadmap. They do not establish that the proposed
features already work or that every interaction detail and default has been
approved. Settle the decisions called out below before implementing them.

The intended direction is a single annotation workflow on safely writable
snapshots, an explicit non-writing copy-link action, two selectable highlighting
styles, and a minimal Obsidian-style toolbar. The familiar selection-popover
behavior is the recommended migration default for existing users; confirm the
default and migration before changing it. The current edit toggle, behavior,
and `AGENTS.md` instructions remain authoritative until Phase 10 changes
them. Keep the production write gate and per-format safety checks.

For these phases:

- Record the checkout, branch, baseline commit, scope, and relevant existing
  evidence before editing. Reproduce a reported bug before fixing it. Use
  targeted checks during iteration and run the applicable full build and
  browser suite once at the exit gate, rather than repeating full suites at
  both ends of every phase.
- Verify PDF++ behavior against its source or documentation before claiming
  parity. Verify undocumented Obsidian or Electron behavior in the target
  runtime and fail closed when it is unavailable. Use commons for areas it
  owns; make only justified, additive shared changes.
- Preserve byte-identical no-op saves and the existing write, stale-file and
  note-draft protections. Test relevant stock SingleFile fixtures. For new
  HTML markup or a new destructive operation, require a stock SingleFile
  open/edit/save and Zotero-open round trip before claiming compatibility.
- Cover new behavior with focused unit and/or browser tests. Check affected
  interactive behavior in both themes and in pop-outs; keep accepted screenshot
  baselines until the user accepts a visual change. Use real Obsidian checks
  where automation cannot establish the behavior, and record what was and was
  not verified. Request user approval for behavior and visual changes.
- When runtime inputs change, build and verify the actual root `main.js` and
  record the checks and artifact identity in the handoff. Preserve the existing
  viewer sandbox; never enable scripts or privileged network access in it to
  make a feature work.
- Phases 8–9 are complete. Do not re-run the Saver live check unless relevant
  source or build inputs change.

#### Phase 9 — Live Saver check

This phase closed only the unfinished Phase 8 check. In a disposable vault with
synthetic snapshots, exercise Saver's HTML attachment retargeting with
`[[x.html#hl=...]]` and `[[x.html#q=...]]`, with HTML++ enabled and absent.
Verify both fragments survive; with HTML++ enabled, verify the links open the
intended target and flash. Fix only demonstrated failures in the narrow Saver
scope and add regression coverage.

The HTML++ disposable harness calls `mainVaultPath` only when
`HPP_REPORT_MAIN_CHANGES=1`; `checkMainLink` returns without inspecting a path
when none is supplied. This default was verified with a focused test. The live
run did not inspect or modify the user's vault links or settings; mocked Saver
tests alone were not treated as live evidence.

**Exit:** the live results for both configurations and both fragments are
recorded in [HANDOFF.md](./HANDOFF.md). Phase 8 is closed because its actual
exit gate passed.

**Status:** complete on 2026-12-02. The disposable Obsidian harness exercised
the actual Saver bundle through its local sync API with synthetic Zotero rename
payloads. With HTML++ enabled and absent, Saver retargeted both `#hl=1` and
`#q=This%20domain&p=&s=` links and preserved their fragments. With HTML++
enabled, both links opened `attachments/new.html`; the saved highlight flashed
blue and the quote flashed yellow. A focused harness-safety test confirmed
Main-vault reporting remains opt-in, and the smoke run used only a temporary
user-data directory and vault. The occupied production Saver port was avoided
by remapping the port literal in a disposable copy of its built bundle; the
repository artifact and running listener were untouched.

#### Phase 10 — Annotation safety and interaction contract

**10a — Undo/redo foundation.** Design and implement bounded undo/redo for
snapshot edits before introducing page-element deletion. The current single
undo belongs to a view and is cleared on reload. Define file identity and
coordination across multiple views and pop-outs, queued writes, redo
invalidation after a new edit, external modifications, renames, and unload.
Refuse stale restores rather than overwriting another edit. Preserve unsaved
note drafts and their recovery path; never intercept native text editing undo
inside note inputs. Bound memory as well as history depth for large snapshots,
and state whether history survives close or restart rather than implying it
does. Test concurrent views, stale-file refusal, note drafts, undo/redo order,
and the size limit.

The user selected shared, per-file history across open views and pop-outs,
stored in memory and cleared when the final view closes or an external change
makes restoration unsafe. Reversible byte patches retain only the source
changes, not before/after copies of the complete HTML document. History retains
up to 10 undo edits per snapshot, automatically discarding the oldest undo
entry when that depth is exceeded, and has an approximately 16 MiB shared byte
budget. Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes in the
snapshot/view, while native note-input text undo remains untouched. When a new
edit would exceed the byte budget, explain the memory and undo-step reductions
and offer cancel, minimum eviction, or global cleanup; an individually
oversized edit requires an explicit save-without-undo choice.

**10b — Single model.** Before changing interaction, confirm the highlighting
style default and how existing settings and command/hotkey bindings migrate.
Remove the edit-mode toggle only when the replacement is ready: on supported
writable snapshots, annotation actions are available without that toggle.
Copying a selection or annotation link must never write the snapshot. Retain
an explicit `#q=` selection-link action with temporary view highlighting, and
preserve the existing persisted `#hl=` link behavior for saved highlights.
Decide and document when highlighting copies a link; do not silently change
the current behavior.

Provide a clear read-only state for a disabled write gate or an optional
read-only setting, with an explanation when a write is requested. A
self-extracting archive is currently **unsupported by the viewer**, not a
viewable read-only document; do not promise link copying from one without a
separately approved archive-viewing feature. Use the forced read-only setting
to test link copying. Replace oversized note controls with compact, accessible
icons that remain available on keyboard focus. Update the selection/editing
guidance in `AGENTS.md` and the README when the behavior actually changes.

**Exit:** tests and real-Obsidian checks demonstrate non-writing copy, safe
writes and refusal, multi-step undo/redo, and note recovery in main and pop-out
windows. The user accepts the interaction and migration.

**User decisions (2026-12-02), superseding parts of 10b above:** read mode,
the edit-mode toggle, the `edit-html-annotations` command, and the write-free
**Copy link to selection** action with its temporary `#q=` highlight were
removed. Existing `#q=` and `#hl=` links still navigate. Remove the internal
`ANNOTATION_WRITES_READY` switch and its "editing unavailable" paths; there is
no read-only setting. Replace HTML++'s note controls with SingleFile's
`core/notes.js` controller and its compact controls, converting its DOM
results into byte patches; this replaces the "compact icons" item.

**Status (2026-12-03):** 10a and Phase 10b are complete and accepted.
10b includes read-mode and selection-link removal, SingleFile-built notes,
queued undo, flash-free re-renders, note reach limits, write-switch removal,
and the `notes.js` controller. Follow-up fixes cover immediate host/iframe
undo and redo, linear redo branching, collapse/reopen hit targets, note drag
scrolling and shared anchors. The user accepted the phase on 2026-12-03.
Phase 10c was inserted afterward, so Phase 11 has not been implemented yet.

#### Phase 10c — Download bug fixes

Fix the download bugs the user reported after Phase 10b acceptance, before
starting Phase 11. Begin by recording the user's complete bug list and
reproduction details in `HANDOFF.md`; do not infer bugs that have not been
reported. Fix only those bugs and directly coupled regressions, preserving
the accepted Phase 10 note and linear undo/redo behavior.

Exit criteria: every reported bug has a regression test that fails before its
fix, and the relevant unit, browser and focused real-Obsidian checks pass.
Report any automation limitation and remaining manual check. The user accepts
the fixes before Phase 11 starts.

**Status (2026-12-03):** Bug 1 (blank Plotly Dash download) and bug 2
(discarded canvas pixels missing from captures) are fixed, with a follow-up
for initially valid pixels being discarded before export and transient
"Updating..." titles. The canvas fallback is general, not URL- or map-specific.
The actual Main-session failure required an additional native compositor
fallback when rendering callbacks could not provide canvas pixels. The user
confirmed the new saved map is visible; offline inspection verified embedded
map pixels and the correct title in their actual saved file.
Final build (223 unit tests), all 69 browser tests, the cached-renderer
regression and the focused live-URL capture passed.
Details are recorded in `HANDOFF.md`.
The user confirmed the real saved result and requested publication and
preparation for Phase 11 on 2026-12-03; Phase 10c is accepted.

#### Phase 11 — Minimal top bar

**Status:** interim implementation accepted. The persistent top bar has been
implemented with Pointer, Highlight, Add note, Copy link and narrow-width
overflow. Selection-dependent controls stay visually active instead of appearing
disabled. The user accepted the pass and deferred a larger redesign.

Replace the floating in-document editor controls with a thin toolbar that
does not cover page content. Verify PDF++ as a reference, and also look at
the more elegant Zotero html highlighting interface but keep the result
consistent with stock Obsidian. Use accessible icons and tooltips, keyboard
operation, and an overflow menu at narrow widths. Include only controls that
work at this stage; add later tools in their own phases instead of inactive
placeholders. Consider pointer, color, add-note and copy-link controls, and an
overflow for less-used actions; do not reintroduce a read/write mode. Preserve standalone
Find, the sidebar, and the accepted full-width Incremental Search layout. If a
hide-toolbar setting is justified, keep commands usable while hidden.

**Exit:** automated layout and keyboard checks at narrow and normal widths in
both themes, including Incremental Search coexistence; pop-out check and user
approval of the actual toolbar and updated screenshots.

#### Phase 12 — Highlighting styles

Offer a selection-popover style and a sticky highlighter-tool style, with the
default and migration confirmed in Phase 10. The highlighter tool selects a
color, supports repeated native drag selections, and commits a safe
SingleFile-native highlight on release. Provide clear deactivation, a way to
make a normal selection, and accessible selection/actions for saved highlights.
An optional copy-after-highlighting setting can control link copying; preserve
the confirmed migration behavior. Copying a link alone never writes.
In highlighter-tool style, aim for a visible selected-highlight outline,
Delete/Backspace to remove it, Escape to deselect, Ctrl/Cmd+C to copy its link,
and a context menu for recolor, note, link and delete. Ensure a click on a
selected mark does not implicitly recolor it. In popover style, retain the
selection color controls and add an explicit copy-link action. Confirm any
Alt-key bypass and optional number-key shortcuts against existing bindings.

The current patcher deliberately rejects selections through existing
highlights or note content. Do not promise those gestures will succeed or
weaken the patcher: either safely support a case with evidence and tests or
refuse it clearly. Protect normal clipboard behavior, text input, backlink
double-clicks, link clicks, pending selections, Find and Incremental Search,
and iframe/pop-out keyboard routing. Route changes through the Phase 10 undo
mechanism.

**Exit:** real-pointer browser tests cover forward/backward dragging, color
switching, deactivation, copying, safe refusals and undo/redo; the user checks
both styles and a pop-out and accepts the behavior.

#### Phase 13 — Link formats and keyboard preview

Verify PDF++ formats and template variables against its source or docs before
claiming parity. Reconcile them with the existing plain, quote, callout and
custom templates without losing user settings. Consider link, text quotation,
callout, quote in callout and whole-snapshot embed formats; first prove the
whole-snapshot embed renders and navigates in actual Obsidian. Define behavior
for selections versus saved highlights and use the selected format consistently
across entry points. The intended entry points are a toolbar link/format menu,
a selection context menu and bindable commands, including per-format commands
where useful; persist the selected default without discarding custom templates.

Investigate a keyboard-triggered preview using the existing hover-preview
integration. Prove the event payload, anchor, focus and Escape lifecycle in
Obsidian, including pop-outs, before depending on it. Check the existing
Markdown-side keyboard path separately.

**Exit:** output, escaping, setting migration and each entry point have focused
tests; actual pasted formats and preview behavior are checked in Obsidian.
Report any PDF++ differences or unsupported formats.

#### Phase 14 — Element and rectangle capture

**14a — Feasibility spike and decision.** Independently prove (1) safe,
isolated rendering of a selected element in a Markdown embed and (2) accurate
desktop capture of a rectangle from the correct sandboxed frame/window. Check
scrolling, zoom, clipping, resource handling, themes, pop-outs and mobile
limitations. Existing annotation embeds render a stripped text projection,
not arbitrary figures or tables. Evaluate script, CSS, SVG, links and resource
isolation without weakening the snapshot sandbox. If either capability is not
safe or reliable, report it and obtain a decision before implementing it.

**14b — Approved capture tool.** Only after the spike, design the smallest
usable element/rectangle interaction. The proposed tool outlines an element
under the pointer, supports parent/child selection, uses a click for an
element and a drag for a rectangle, and offers only applicable actions. Define
stable element selectors and unambiguous recovery, orphan placeholders,
navigation, previews, rename/move behavior and embed compatibility before
introducing a subpath. Save images using Obsidian attachment-folder rules and
link back to the snapshot. Capturing from a read-only snapshot may create a
**vault image file**, but must not alter the snapshot; define its lifecycle
separately from snapshot undo and never silently delete it. Optional insertion
into a Markdown editor requires explicitly defined focus and failure behavior.

**Exit:** focused selection, embed, navigation and image tests plus a real
desktop capture in disposable Obsidian; user acceptance and explicit mobile
limitations. Do not claim one-click operation or mobile support without proof.

#### Phase 15 — Undoable page-element deletion

After Phase 10 undo is proven, verify stock SingleFile's removal behavior and
implement a clearly identified deletion tool. Map the displayed element back
to an exact safe source range; refuse ambiguous or transformed cases. Preview
the impact and define confirmation for deletion involving annotations. Support
repeated removals and an obvious exit without obscuring ordinary navigation.
Account for highlights with multiple fragments, note hosts and anchors on
different sides of the deleted range, and actual note text: local orphan
records are not a backup. Never silently remove or corrupt note content or
references. Backlinks and deleted targets must have a clear orphan outcome.

**Exit:** fixture tests establish exact unchanged bytes outside the deletion,
safe behavior for partial highlights and notes, refusal of ambiguous mappings,
and exact undo/redo. Require a live stock SingleFile round trip and Zotero
open, plus user acceptance of the destructive workflow.

#### Phase 16 — Navigation, tabs and external opening

Reproduce the reported duplicate-tab behavior in disposable Obsidian across
relevant link types, existing leaves, splits, pop-outs, modifiers and history.
Fix demonstrated causes and add regressions; do not assume every existing leaf
should be reused when the user explicitly requested another tab or window.
If the bounded matrix cannot reproduce the report, request a concrete user
example instead of guessing.

Investigate an optional side-pane behavior, preserving normal modifier and
history semantics. For opening a snapshot externally, prove the platform API
and whether it opens the default *browser*, not merely the default file
handler. Explain that opening raw HTML outside the sandbox can execute page
scripts or contact remote resources. Guard unsupported platforms and failures;
other external applications remain out of scope.

**Exit:** regressions cover each reproduced issue and intended tab behavior;
the side-pane and default-browser actions are verified and accepted in
Obsidian. Report any platform limitation.

#### Phase 17 — Page metadata

Start with read-only extraction and display, preserving each value's source
and distinguishing page claims from HTML++'s known capture URL/time. Assess
SingleFile header comments, title/canonical, citation, Dublin Core, Open Graph,
Twitter, author/description, language and relevant JSON-LD. Define precedence,
multiple authors, conflicting or missing values, malformed or oversized data,
and identifiers without treating guesses or file timestamps as facts.

Only after reviewing the data model and a stock SingleFile compatibility
experiment, consider an additive, recoverable namespaced block written by byte
patch and capture-time storage. Do not overwrite page-owned metadata or
execute scripts. Read-only snapshots remain display-only. The existing
companion note has capture fields; extend it with Obsidian frontmatter APIs
only after defining conflict and overwrite behavior, including for copying
properties to an existing note.

**Exit:** extraction and provenance tests precede any write. Any approved
metadata write requires no-op identity, safe insertion and a live stock
SingleFile/Zotero round trip; clearly report fields that did not survive.

#### Phase 18 — UI consolidation

Review commands, settings, toolbar, popovers and notices for duplication,
accessibility and consistency with Obsidian. Simplify during earlier phases too,
not only at the end. Propose material removals and changed workflows to the
user before implementing them. Update the README, instructions, plan and
accepted screenshots to match the final behavior; remove the ineffective debug
setting only as an explicitly reviewed cleanup. Run the relevant disposable
Obsidian and full validation suites and record remaining manual checks.

**Exit:** the user accepts the consolidated UI and documentation. Formal
release preparation remains separate.

#### Dependencies and deferred work

Phase 10's safety and interaction contract precedes the toolbar and new
highlighting workflow; Phase 11 precedes toolbar-dependent tools; Phase 12
follows both. Phase 13 follows the relevant selection and toolbar work.
Phase 14 requires its own feasibility and selector/navigation contracts,
not merely the Phase 13 format menu. Phase 15 requires proven undo and
annotation-impact handling. Phase 16's bug investigation and Phase 17's
read-only metadata work may be scheduled independently; they are not blocked
by the Phase 9 live check. Phase 18 follows the accepted features.

The Phase 7/7b limitations remain open: iframe capture and rendering, animation,
secure cross-origin resources, offline rendering, mobile capture, and the
new-capture stock SingleFile editor and Zotero linked-attachment round trips.
These extensions do not resolve or certify them. Commons pinning and AGPL
release-source/artifact verification remain formal release prerequisites.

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
