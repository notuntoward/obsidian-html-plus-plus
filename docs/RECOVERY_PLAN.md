# HTML++ development recovery plan

## Purpose and authority

This plan restores the project to the goals in the original specification
(`html++Plan.md`) and the user's stated priorities in `QuestionsToAIs.md`.
It replaces the old stage order as the execution roadmap; it does not silently
drop the original product requirements. The primary product is an Obsidian
reader and annotator for existing SingleFile/Zotero HTML snapshots. New-page
capture is secondary.

## PDF annotation integration

The cross-repository [HTML++/PDF++ integration plan](../../obsidian-commons/docs/pdf-annotator/PLAN.md)
is keyboard-peek Stage 13. It begins with a feature inventory and user-gated
decisions; the plan itself does not authorize implementation. The user decided
Stage 13 precedes this recovery plan's Phase 16, which remains separately gated
and should be reassessed after Stage 13. Phase 16 remains intact:
PDF rectangle links and HTML image capture have distinct outputs and gates,
even if they eventually share interaction or controls.

Do not begin implementation from this plan until it has been reviewed. Each
phase below has an explicit scope and exit gate. Do not pass a failed gate or
start dependent work on the assumption that an incomplete feature is "close
enough"; continue independent authorized work where possible. Checkpoints are
opportunities to report progress, not automatic stops or requests to continue.

## Mandatory PDF / HTML / Markdown parity gate

The same annotation operation MUST look and behave alike in PDF and HTML, including its Markdown output. A working implementation in each format, tested independently, is NOT parity. Do not ship a one-format UI change or infer equivalence from state, markers, a single pixel, or the existence of a canvas.

For rectangular areas, acceptance requires paired tests using equivalent synthetic content and the actual generated styles:

- Both toolbars use the same crop icon, **Area** label, tool-cell styling and position immediately after **Note**, including narrow layouts.
- Both sources show an unfilled outline in the chosen color, with border actions for recolor, note, copy and deletion. The interior remains usable. Escape, outside click and tool changes dismiss actions.
- Both Markdown Reading view AND Live Preview show only the original selected content, with the same available-width/aspect-ratio policy. No annotation tint, outline, extra open button, padding, PDF toolbar, document remainder or following pages may appear.
- Test empty/media/nested HTML targets as well as text, persisted geometry, real painted crop pixels, copied links, existing/reused embeds and plugin load/reload order. A prepared link or a Reading-view-only render is not proof of the paste path.
- HTML byte patches and saved markers must remain resolvable after stock SingleFile editor note/highlight saves. Keep the real stock-saved fixtures.
- Display sizing MUST be shared across PDF/HTML and Reading/Live Preview: native width aliases, native-derived hover grips, keyboard/exact-width controls, context presets/Fit and cancellation. Assert persisted note bytes, independent duplicate occurrences, aspect ratio, responsive clamping, focus and undo. Never alter crop geometry, the HTML capture-layout `width` or saved source metadata to resize an embed.
- Compare painted hover grips with a real native image in light/dark themes and normal/narrow layouts; clean rectangular crops must not inherit rounded file frames. Exercise PDF++ with its renderer retained, including combined rectangle/annotation destinations. A style string or one-format resize test is not acceptance.
- Without PDF++, a PDF area embed MUST NOT construct or render the native full-document viewer, even transiently. Assert this from factory invocation through visible unscrolled crop pixels and bounded paste-to-paint timing, including a large synthetic input. A hidden or later-removed viewer is not acceptance; synthetic padding cannot establish responsiveness for a real complex PDF.
- Double-clicking either format's crop MUST open its source at the linked target in both Markdown modes. Exercise the actual pointer path and verify the resulting source and PDF page, not just a click handler.
- In Reading view, force a redraw between an area resize key-down and key-up for both formats; the intended occurrence must still be saved, while its duplicate stays unchanged. Wait for the intended crop to be visibly ready before testing successive context-menu actions.

A reported real-session mismatch invalidates the relevant green fixture: first reproduce the observed condition and prove the intended failing assertion, then fix production code. Any deliberate divergence needs explicit user approval recorded here, not a local test that silently blesses it.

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

Design reference (v2): [Highlighting and saved-mark actions](design/highlighting.png) · [Both cleanup tools and narrow layout](design/cleanup.png) · [Place and edit a note](design/notes.png) · [Clipboard and four color slots](design/clipboard-and-colors.png). These are proposed interfaces, not proof of working plugin behavior.

#### Phase 12: Restore the existing highlight workflow

**Status:** provisionally closed on 2026-12-03 on synthetic and disposable-Obsidian evidence; the user authorized Phase 13. **Open follow-up:** retest highlighting on a fresh real Reddit SingleFile save (the original failing file was lost and Reddit blocked a re-download). See `HANDOFF.md`.

**Deliverable: a narrow regression fix before any toolbar redesign.** Do not rewrite the highlighter, change the copy default, introduce new gestures, or update visual baselines in this phase. The code has two entry paths, a shared save path and a view refresh. A missing mark on screen does not by itself establish which part failed. [HTML++ view, gesture and selection routing](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1863-L2013)

| Work item | Where to investigate | Evidence or decision |
|---|---|---|
| Verify the loaded build | Record local branch, commit, dirty state, installed bundle fingerprint and Obsidian version. Use the existing disposable-app harness; do not modify the Main vault. | First rule out testing a different `main.js` than the one the user ran. On a disposable copy of a failing snapshot, try ordinary select → color; sticky Highlight → drag; keyboard select → existing color command. Compare with a known-good older build for the paths that actually existed then. |
| Locate the first failure | `html-view.ts`: `bindFrameEvents` → `updateSelectionToolbar` → `highlightSelection` → `addNativeSelectionHighlight` → `saveNativeEditor` → `onFrameLoad`. | Record whether a noncollapsed native range survives focus changes, both endpoints map, a patch is prepared, the vault write succeeds, and the replacement frame displays the mark. Capture reason codes, lengths and IDs, not private page text. Distinguish “highlight saved, clipboard failed” from “no highlight saved.” [Gesture code](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1863-L2013) · [save and copy sequence](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1316-L1351) |
| Investigate mapping only if implicated | `sandbox.ts`, `capture-image-placeholders.ts`, `document-text.ts`, then `annotation-patches.ts`: `sourceNodeFor`, `patchNewHighlight`, `applySourcePatches`. | Compare the transformed iframe with the original source for the failing range. Include nested inline markup and hidden placeholder/warning nodes. Test an unannotated passage first. Preserve refusals for ambiguous mapping, existing highlights and note content. Do not serialize the displayed DOM back to the file. [Patcher](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/annotation-patches.ts#L76-L265) |
| Replace the defective chunk only | Add a failing case to `tests/playwright/annotation-editor-flow.spec.ts` or `tests/view/annotation-patches.test.ts` according to the first failing boundary. Add a real-input acceptance case to `tests/obsidian-app/plugin.spec.ts`. | Drive a real pointer with down/move/up through the actual sandboxed viewer; do not manufacture a `Range`, set private view fields, or substitute a fake write callback in the acceptance test. Check the on-disk HTML, not just an active button, notice, or mock. [Existing editor-flow fixtures](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/tests/playwright/annotation-editor-flow.spec.ts#L230-L320) |

**Exit:** reproduce on the pre-fix build, demonstrate failure of the new regression, and pass it with the narrow fix. In disposable Obsidian, verify both gestures produce the intended text, color and one logical ID on disk; reopen, undo, redo, and repeat in a pop-out. Test a click without a drag, a canceled drag, and a safely refused selection: none may write. Confirm unchanged bytes outside intended patches, including expected stock stylesheet insertion on the first highlight. If fixtures pass but the user's case does not, keep Phase 12 open; obtain a sanitized failing example or short local trace rather than replacing speculative code. No downstream UI acceptance substitutes for this gate.

#### Phase 13: Rebuild the controls around the repaired editing path

Use the persistent strip already mounted above the document. Make the common actions direct: change color without selecting text, highlight without copying, and review an existing mark without accidentally recoloring it. Stage this as small changes, not a rewrite of `HtmlPlusPlusView`.

| Replace or extend | Proposed implementation |
|---|---|
| Inline button creation in `onOpen`, `createHighlightControls`, `handleTopHighlightClick`, `openTopHighlightMenu`, `openTopOverflowMenu`, `updateTopToolbarState`; relevant portions of `onClose` | Extract a host-side `annotation-toolbar.ts`. Use one action registry for buttons, overflow, context actions and command dispatch; one per-view state object for tool, active slot, selected annotation, visibility and zoom. Preserve file load/unload, event subscriptions, frame replacement, sidebar, Find and history services. Keep zoom, visibility and tool changes out of file undo. [Toolbar mount](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L387-L467) · [toolbar handlers](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1456-L1572) |
| Color loops in `createHighlightControls`, `openHighlightActions`, `openHighlightContextMenu`; default-color settings in `HtmlPlusPlusSettingTab.getSettingDefinitions()` | Use a shared swatch renderer. Storage keys remain exactly `pink`, `yellow`, `blue`, `green`; a user label such as “Definition” is independent of the key. Settings show **slot / editable meaning / appearance**. Each appearance picker offers exactly one entry, “SingleFile default: [color]”. No arbitrary CSS input, fifth swatch, CSS injection or rewriting existing files. Preserve `defaultHighlightColor` and existing command IDs; use `commons/color` for shared display logic. [Selection picker](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1465-L1492) · [settings](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/main.ts#L403-L462) |
| `createSingleFileNoteMarkup` → `patchNewNote` → `addEditorNote` / `addOrEditNativeNote` | Pass the chosen stock slot through both note-creation paths: the builder currently literally calls `addNote({ color: "note-yellow" })`. Test all four in serialized note shadow markup, after reopening, and in the native note controller. Recolor existing notes only by a proven narrow patch. Keep the upstream controller, positioning, anchor references, drag/collapse, draft recovery and text-input undo. A margin marker is a display projection, not replacement note storage. [Note builder and insertion](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/annotation-patches.ts#L703-L789) |
| `addNativeSelectionHighlight` post-save clipboard block | Separate “save highlight” from a configurable post-save action. Use highlight-only for the user's bulk workflow: clipboard unchanged, focus stays put, no success notice on every drag. Retain failures visibly. Offer legacy “highlight and copy” during migration; never silently change existing users' behavior. A standalone copy action must not create another mark. [Current unconditional copy](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1316-L1351) |
| `installEditorControls`, `openHighlightActions`, `openHighlightContextMenu`, note actions | Represent a review target by kind and stock ID, not just its first span. One contextual Delete dispatches to the existing highlight or note deletion path exactly once. One visibility toggle hides note hosts, annotation fills and annotation backlink overlays without hiding passage text or Find matches; restore after a frame swap. Do not drive the note-collapse observer to implement visibility. |
| `.hpp-top-toolbar`, `.hpp-top-secondary`, `.hpp-top-overflow`, `.hpp-selection-toolbar` in `styles.css`; `noteShadowCss` only where needed | Replace wrapping text buttons with theme-token icon buttons, labeled tooltips, four swatches and a visible focus/pressed indicator. Keep Pointer to exit sticky mode. Width priorities: current tool and palette first; optional actions collapse into an accessible More menu. Compact zoom out/readout/in plus explicit Fit width. Apply zoom to the reading surface, not the Obsidian window; preserve normal scrolling/panning for large equations. Test coordinates of popovers, search hits and note placement at nondefault zoom. [Existing strip CSS](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/styles.css#L413-L448) |

Keep the selection popover for occasional highlighting. In sticky mode, choosing a toolbar swatch changes the **next** highlight; an explicit saved-mark popover swatch recolors the **selected** highlight. Make these different actions even when they share the renderer. Offer bindable commands first; optional single keys `1`–`4`, `H`, `Esc`, Delete apply only in the focused snapshot, never a note textarea, search box, Markdown editor, or composition session. Preserve native copying when ordinary text is selected.

**Exit:** ten alternating-color highlights without a popup, note switch, or clipboard change; then select one saved mark, recolor it, delete and undo it. Verify all four note colors, narrow/wide layouts, light/dark, shared history across views, native Find, Incremental Search, pop-outs and keyboard-only operation. Require unchanged file hash after renaming colors, toggling visibility, zooming or using the settings stub. Approve screenshots before updating baselines.

##### Phase 13 visual and interaction contract

**Note placement contract (new implementation work).** The labeled Note control, scoped N shortcut and More → Add note all arm a one-shot tool without writing. Retain the previous tool. While armed, faintly mark every valid anchor in the visible reading area. Give the hovered or nearest valid anchor a strong outline and the label “Attach note here”, so a click between paragraphs still finds a target. Ineligible areas show a not-allowed cursor. Use the same eligibility rule as the stock note-anchor drag; never offer an anchor that `patchNewNote` would refuse. Markers are view-only and never serialized. Clicking a valid anchor creates the pin and focuses the new card's textarea. With text selected inside exactly one eligible block, scoped N may place immediately on that block; a selection crossing blocks is refused. With a saved mark selected, N adds or opens its attached note. Restore the prior canvas tool without stealing typing focus. Escape before placement cancels without a history entry. Escape from the editor flushes or preserves a recoverable draft before dismissal. If a note is already attached, display Open note and reuse it.

**Staging.** First slice: create a read-only `element-target.ts` for anchor eligibility, candidate markers and the strong target outline, then use it for click placement. Phase 14 Cleanup and Phase 16 Capture extend this module rather than creating their own targeting. Second slice, still within Phase 13 because keyboard-only operation is part of its exit: (B) keyboard placement — N or Enter on Note targets the block containing the selection or focus, otherwise the first visible valid block; the arrow keys move spatially to the nearest valid block in that direction by layout (`commons/geometry` `directionalNeighbor`), not DOM order, and scroll it into view; Alt+↑/↓ moves to the parent or child block; Enter places; Escape cancels. Announce the target position, for example “Paragraph 3 of 12”, without reading page text aloud. (C) drag the Note button onto the page using the same markers and outline. Click, keyboard and drag share one renderer and one anchor rule.

**Keyboard note lifecycle.** Escape in the textarea saves or preserves a recoverable draft before closing to a focused margin pin; a failed save leaves the editor open. Enter on the pin reopens and focuses the editor. On the header, arrows move the floating card by 10 px (Shift: 50 px), Enter/Space toggles collapse, and Escape closes. M from either header or pin reuses the visible/keyboard target picker to reattach the same native note; Escape cancels without writing. Placement shortcuts take precedence while the picker is armed. Delete or Backspace from the header or pin removes the note through shared history, never from a textarea. Verify preserved ID/text/color, pin focus after frame replacement, and byte-exact reattachment undo/redo.

**Implementation and gate for paragraph anchoring:** change `html-view.ts:addEditorNote` from immediate viewport insertion to arming and consuming a target. Add a validated anchor argument to `annotation-patches.ts:patchNewNote` (root for existing compatible callers, saved highlight ID, or verified source element). Map the paragraph against unchanged source, then patch its stock note-reference list and insert the native note host in the same history entry. Retain note text, color slot, anchor references and draft recovery. Refuse ambiguous/stale/detached anchors with feedback, never silently attach elsewhere. A margin pin is a view projection, not the persisted coordinate model. Verify all four slots, no write on cancel, focus and typing after frame swap, reopening at the same paragraph, and exact undo/redo; require a stock SingleFile open/edit/save plus Zotero open on disposable fixtures before accepting this new write path. [Existing insertion and anchor choice](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/annotation-patches.ts#L729-L789)

The eleven rendered states depict one editor, not eleven modes. In particular **there is no Review mode**. Model `tool`, `nextColorSlot`, `selectedAnnotationId`, and `openPopover` separately. Clicking a saved mark in Pointer or Highlighter selects the whole logical mark, shows its local actions, and preserves both the current tool and its next color. A drag over eligible unmarked text in Highlighter still creates a mark. A click cannot create one. While Cut or Capture is actively targeting page elements, its explicit targeting gesture takes precedence. Selection and toolbar chrome are view-only, never serialized.

| Surface | Required geometry and behavior |
|---|---|
| Wide bar, leaf width ≥760 CSS px | Mount a single 38 px row below the view breadcrumb and above the scrollable document. From left: Scissors (Remove element), crop corners (Keep only this content), Undo, Redo; divider; Pointer, Highlighter, four swatches; divider; dashed rectangle (capture), folded note icon **plus visible Note label** (one-shot placement); flexible spacer; split **Copy destination ▾** (chain + verb + current preset; adjacent chevron), divider; minus, zoom readout, plus; Eye (show/hide all), More. Clicking the readout fits width; tooltip and accessible name say so. No Add note floater, second palette dropdown or Review icon. Render only delivered tools; keep a single action registration for header/overflow/command. |
| Width 480–759 px | Keep **Clean ▾** (Remove element and Keep only this content), Undo/Redo, Pointer, Highlighter, four swatches, labeled Note, split Copy, More. Move Capture, Zoom/Fit width and Visibility to More. At 280–479 px keep Clean ▾, Pointer, Highlighter, four swatches and More; Add note remains under More and on N. Within More, list each displaced action exactly once; a grouped submenu is acceptable for history, presets or zoom. Use leaf container queries, never global window width. Test at 280, 348, 479, 480, 759 and 760 px. |
| Visual tokens | Host UI uses `--background-primary`, `--background-secondary`, `--text-normal`, `--text-muted`, `--background-modifier-border`, `--interactive-accent`, `--interactive-hover`, `--font-interface`. Use 16 px line icons, minimum 26 × 26 px desktop icon cells, 24 × 26 px swatch cells with a 14 px disc, 1 px dividers, 4 px button and 6 px popover corner radii. Apply theme focus outline on keyboard focus. Tool activation uses tinted background + `aria-pressed`. Active slot uses an outer ring **and check**, not hue alone. The stock colors illustrated are sample display swatches, not hex values to write into HTML. The saved page keeps its own stylesheet in either chrome theme. |
| Four slot meanings | Fixed visual/shortcut order for this design: `1 Pink`, `2 Yellow`, `3 Blue`, `4 Green`. Preview example meanings: Main point, General, Link, Definition. They are examples, not defaults imposed on existing users. Tooltip/accessibility label example: “Definition · Green · 4”. Settings: stock key read-only; meaning editable; Appearance menu has exactly one selected choice, “SingleFile default: Green” for that slot. No custom hex entry. |
| One-off selection | In Pointer, a qualifying live text selection shows a single four-swatch row. Anchor to the first visible selection rect, centered when practical; place 6–8 px above with a small caret, flip below if needed, clamp within the leaf and avoid covering the selected text. Swatch click commits once; Escape/outside dismisses without writing. Keyboard focus can enter, traverse and activate the palette. Preserve the target across focus change. Sticky drag does **not** show this picker on every selection. |
| Click a saved mark | Outline all fragments sharing its ID. Popover row 1 is the mark's current slot and four recolor actions; row 2 is chain (Copy destination), copy (Copy active preset), note (Add note / Open note), trash (Delete selected annotation). No mode switch, even when Highlighter is active. Toolbar swatches always change the **next** slot; local swatches change **only this mark**. Outside click or first Escape dismisses; second Escape exits the active tool. Scoped `C` copies destination with a saved mark focused; Ctrl/Cmd+C remains native with a text selection. |
| Note and cleanup | A folded note icon in the margin opens a neutral card aligned to its anchor, with color stripe, drag grip and More for Copy destination / Change color / Delete. Do not lose drafts on dismissal, or change stored note coordinates just to align the card. Show cut targets with both a red outline and the label “Remove · element”; Keep only uses a green outline plus “Keep”, impact preview and explicit confirmation. No color-only safety signals. |
| Presets and status | Main split button repeats the last preset; only its chevron opens the chooser. Default for the illustrated profile: Destination. Main formats: Destination, Inline link, Compact quote, Callout; custom entries follow. Auto-copy, Auto-focus, Auto-paste come below a divider and are Off in the highlight-only profile; the Auto-copy render shows just Auto-copy On. Expose active tool, semantic color and enabled automation in accessible status text. The bottom status line in the renders illustrates this feedback, not a second toolbar; avoid announcing every pointer movement. |

**Required interaction regression:** enable Highlighter with Green, click a saved Pink mark, recolor that mark Blue, dismiss, then drag fresh text. The old mark must be Blue, the new one Green, the active tool still Highlighter, the clipboard unchanged and history exactly two writes richer. Repeat with a fragmented saved ID, keyboard focus, a narrow leaf, and a pop-out. Save screenshots of the one-off picker and the selected mark side by side; they must be distinguishable without guessing from hue. Do not treat these renders as evidence that Phase 12 is fixed.

#### Phase 14: Clean the downloaded page before reading

The wide-toolbar sequence is scissors → red Remove preview → click to remove → scissors remains armed. The neighboring crop-corners sequence is Keep only → green Keep target → click to preview retained content and list removals/affected annotations → Cancel or explicitly Keep → one undo entry. Escape before confirmation writes nothing. The dashed rectangle later in the toolbar is image capture, not the crop-corners cleanup action. Compact Clean ▾ exposes exactly the same two operations. Verify both tools from their actual wide and narrow entry points, not just direct command invocation.

Promote old Phase 15 ahead of advanced linking and capture. Show **Remove element** and **Keep only this content** side by side at full width. In narrower leaves use the visible two-item Clean menu. Gate the destructive operation with preview/confirmation, not by hiding the tool. Show the candidate outline and element name before removal, allow moving to parent/child, support repeated cuts, and exit with Escape. Source reference: [SingleFile cut validation and outer selection](https://github.com/gildas-lormeau/SingleFile/blob/cd4010111071ac6d34a96839c6f3b9074d181dda/src/ui/content/content-ui-editor-web.js#L874-L936). Its outer tool considers kept elements and their geometry; do not implement “remove all ancestors” or claim exact parity from a simple sibling loop.

- **Extend Phase 13's `element-target.ts` and add `element-cut-patches.ts`.** Add cleanup hover/keyboard targeting (Tab for the parent element, red Remove and green Keep labels) to the shared targeting module rather than creating a second one, and put pure source edits in the cut-patch module. Extract only the needed located-parse, uniqueness and source-patch helpers from `annotation-patches.ts`. Preserve ancestors needed to render kept content, the document shell, head/styles and required resources. Start with one contiguous unambiguous element; enable outer/multi-range removal only after preview matches exactly what the patch removes.
- **Reuse `saveNativeEditor`, `writeAnnotationPatch`, `AnnotationHistory`.** One confirmed operation is one history entry, even for multiple ranges. Revalidate source and annotation impact at commit time. Reject ambiguous/transformed nodes and refuse a cut involving unresolved note text, split highlights or separated hosts/anchors rather than guessing. For supported annotated cuts, preview affected IDs, notes and backlinks, obtain confirmation, and test orphan reporting and full undo. For this destructive tool, decline cuts that cannot be undone rather than silently saving without undo.
- **Implement infobar edit as a separate patch and overflow action.** Inspect the stock infobar representation; enable only on recognized editable input, escape content, and route through the same history. Do not treat general page metadata as the infobar or add one silently to an unsupported snapshot. [SingleFile infobar message handling](https://github.com/gildas-lormeau/SingleFile/blob/cd4010111071ac6d34a96839c6f3b9074d181dda/src/ui/content/content-ui-editor-web.js#L232-L246)
- **Keep Undo/Redo; defer Revert all.** The current queue is bounded by 10 entries and a shared 16 MiB budget. Undoing all retained entries does not guarantee restoration to file-open state. Only offer a true Revert if a later phase defines a file checkpoint, stale-write policy and recovery test. View controls, clipboard changes and edits to another Markdown file are not snapshot history. [History implementation](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/annotation-history.ts#L1-L41)

**Exit:** remove header, ad and sidebar in sequence, keep a nested article, undo and redo a mixed cut/highlight/note sequence byte-exactly, and refuse a stale or unsafe cut. Verify unchanged bytes outside patches and a stock SingleFile open/edit/save plus Zotero open on disposable files before calling the destructive operation compatible.

#### Phase 15: Second-pass linking, copy presets and keyboard preview

**Clipboard contract.** Destination is a payload (address only); **Copy destination** is the command. Format selection, copy, focus and paste are separate actions.

| Trigger | System clipboard | Other effects |
|---|---|---|
| Select Destination via chevron | Unchanged | Sets preset, copies nothing, writes no HTML. |
| Copy destination on saved mark | Exact destination for that mark | No new highlight or HTML write; no paste. No meaningful target: explain and leave clipboard unchanged. |
| Finish a highlight with Auto-copy off | Unchanged | One saved mark, same tool, no note focus. |
| Finish a highlight with Auto-copy on; Destination selected | Address of the newly saved mark | Copy only after confirmed save. With Auto-focus and Auto-paste off, stay in the snapshot; paste nothing. With another preset, copy that preset's rendered payload. |
| Refused or canceled save; clipboard denied after successful save | No replacement by HTML++ | On refusal: no new mark. On clipboard denial after save: preserve the mark; say “Highlight saved; copy failed” and offer Retry copy, not Retry highlight. |

Test those five rows using a sentinel clipboard value, a disposable target note and controlled clipboard permission. Confirm the user's Steady Links workflow wraps existing prose without showing the raw address in reading view. For vault-internal and external snapshots, verify the destination actually opens the same saved ID; the clipboard format itself is not a new annotation storage format.

Replace the formatting decisions in `renderAnnotationLink` with a tested preset renderer. Keep link resolution, `externalAnnotationUrl`, owner-window clipboard and existing escaping entry points; strengthen escaping tests for Markdown and wikilinks separately. Connect toolbar, review popover, sidebar, context menu and commands to one target-aware copy dispatcher. The current top control copies a **quote selection**; the context-menu path copies a **saved highlight**. Retain those distinct targets and label them accurately. In particular, do not silently turn a selected saved mark into a new quote selector. [Top selection-copy path](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1527-L1540) · [saved-mark path](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L1440-L1455) · [existing formatter](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/html-view.ts#L2014-L2047)

- **Prioritize Copy destination.** Give it a dedicated bindable command, one action from the focused mark, independent of the last quote preset. Verify the exact pasted destination with Steady Links on an ordinary vault file and an external linked file. Do not assume the external-file protocol URI is valid for both. Also ship a normal inline labeled link usable without Steady Links; optionally apply the destination to currently selected Markdown words while retaining those words exactly.
- **Pair output and display text.** Each named preset stores a Markdown format and an independently editable display-text template. Supply Inline link, Destination only, Compact quote and Callout. One primary action repeats the active preset; secondary menu or hotkey changes it. Preserve `plain`, `quote`, `callout`, `custom`, their exact template text and command bindings on migration. Keep stock slot name separate from semantic label in template variables. Compare the supported variables and explicitly document PDF-only exceptions rather than promising template compatibility. [PDF++ palette state and menu setup](https://github.com/ryotaushio/obsidian-pdf-plus/blob/6a3218b9c506076b405438489e614bc9e22b833b/src/color-palette.ts#L9-L83)
- **Make optional automation explicit.** Offer per-slot action overrides and separate auto-copy/focus/paste settings; default to no automation for the highlight-only profile. Show an active preset and visible automation status. Paste only into an explicitly chosen, still-valid Markdown editor/range; if closed, moved, or changed, leave the editor untouched and report it. Highlight remains saved even if later copy or paste fails.
- **Support notes deliberately.** `navigation.ts:resolveSubpathRange` handles saved highlights and quotes. Define a distinct note target, including standalone notes; reuse native IDs, reject ambiguous/missing hosts, and extend `commons/links` additively if needed. Exercise link insertion, navigation, preview and external links; do not point every note link to its parent highlight. Investigate keyboard-triggered preview in `hover-preview.ts` using owner-window focus and Escape in a pop-out. Keep legacy `#q=` and `#hl=` navigation intact. [Navigation resolver](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/src/view/navigation.ts#L33-L68)

- **Deliver the rendered Copy control.** Replace Phase 13's interim copy control with the split **Copy destination ▾** button shown in [Clipboard and four color slots](design/clipboard-and-colors.png): the main button repeats the active preset; only the chevron opens the chooser (Destination, Inline link, Compact quote, Callout, custom entries; then Auto-copy, Auto-focus and Auto-paste below a divider). Register it through Phase 13's single action registry, keep it visible at 480–759 px and move it to More at 280–479 px, and expose preset and automation state in the status text.

**Exit:** create many marks without links, then link just one using existing Markdown prose as its title. Verify the displayed result and destination, no raw address visible in reading view, no unsolicited newline, unchanged HTML on copy, readable compact quote, legacy templates, and independent note links. Test focus loss, stale selection and clipboard denial. Prove a whole-snapshot embed in actual Obsidian before offering it as a preset.

#### Phase 16: Equation and graph capture

Retain the old capture feasibility gate. Reuse Phase 14's read-only element targeting, not its deletion logic. Do not widen `annotation-embed.ts` from its text projection to arbitrary saved HTML, or repurpose the website-download webview as though it captured the reader iframe. [Original capture constraints](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/docs/RECOVERY_PLAN.md#L664-L689)

- **16a, prove separately:** (1) safe isolated rendering of an element; (2) accurate rectangle capture in the correct desktop window. Test both scroll axes, iframe offset, zoom, device scale, clipping and pop-out. Establish stable element navigation and missing-target behavior; no scripts or privileged network in the viewer.
- **16b, ship proven outputs only:** element click or rectangle drag → preview → save an image using the vault's attachment rules, plus a link back. Prefer one compact embed for the equation or graph. If only image capture passes, ship that without claiming live element embeds. Image creation is not a snapshot byte edit; undoing a highlight must never delete a vault attachment.

- **Deliver the rendered Capture control.** When an output passes 16b, add the dashed-rectangle Capture button after the palette in the wide toolbar, through Phase 13's action registry, and list it once under More below 760 px. Keep it distinct from Phase 14's crop-corners Keep only tool. If no capture output passes, record that the control is intentionally absent instead of adding a placeholder.

**Exit:** capture a small equation after zoom/pan and a graph from a pop-out; paste into Markdown, reopen the note, follow back to the correct document/target. Document mobile restrictions and orphan behavior.

#### Phase 17: Navigation and metadata, separately gated

- **17a, carry forward old Phase 16.** Trace `main.ts` open/reveal actions, `external-link.ts`, `hover-preview.ts` and `commons/workspace` before changing tab reuse. Reproduce duplicate tabs for ordinary click, explicit new tab, split and pop-out. Fix only demonstrated failures. Optional side-pane and default-browser commands must respect user intent; opening raw HTML outside the sandbox requires a warning and verified platform behavior. No PDF page-number box. Consider a heading jump only if separately wanted.
- **17b, carry forward old Phase 17.** Add a read-only metadata extractor separate from the editor/toolbar. Distinguish capture facts from page claims; report sources, conflicts, missing values and malformed/oversized data. Extend the existing companion-note writer in `main.ts` using frontmatter APIs and an explicit conflict policy. Treat writing namespaced metadata into HTML as a later opt-in with its own byte-identity and round-trip gate. [Original navigation and metadata requirements](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/docs/RECOVERY_PLAN.md#L708-L748)

**Exit:** tab regressions and explicit new-window behavior verified in disposable Obsidian; metadata extraction has provenance tests and makes zero writes by default. Neither workstream blocks annotation delivery.

#### Phase 18: Consolidation, compatibility and handoff

Audit commands, settings, menus, documentation and visual baselines against the delivered behavior. Reconcile the older “no write-free selection link” wording with the actual Phase 11 `copySelectionLink` path and the Phase 15 decision. Do not remove the existing HTML++ annotations/backlinks sidebar merely because the PDF sidebar switcher was omitted from the proposed toolbar. Keep formatting/read-only switches, MHT import, print, separate Save, page spreads and page navigation out of this scope.

- **Toolbar completeness:** verify the delivered toolbar against every state in the [v2 design renders](design/highlighting.png) and the Phase 13 visual contract: control order, wide/480–759/280–479 px placement, More contents, tooltips, accessible names and status text. List every rendered control that is still absent and the gate that withheld it (for example, a failed Phase 16 capture gate). Do not sign off on an unexplained omission.
- **Compatibility:** retain old selectors, hotkeys, draft recovery, per-file history, byte-identical no-ops, sandbox restrictions, and search coexistence. Use real stock-saved fixtures throughout. Require a fresh stock SingleFile and Zotero check for new persisted markup or destructive behavior, not for each icon change. Run targeted tests during development, full applicable checks at phase exit, and record the actual root bundle fingerprint and outstanding manual checks. Do not overwrite screenshot baselines before user approval.
- **Future custom appearance is an experiment, not a release promise.** Use disposable files to test independent remapping of each stock slot for highlights and shadow-root notes. Open, alter an annotation, save in stock SingleFile, reopen in HTML++, and open in Zotero. Compare the rendered result and the stored classes/styles, including author CSS and dark theme. Until this passes, leave the one-option appearance picker unchanged; do not normalize or delete existing file-owned colors.
- **Dependencies:** 12 gates 13; 13 supplies UI plumbing for 14–16. Destructive edits require verified history and mapping, not completion of the copy-preset UI. Phase 16 requires its own capture evidence. Preserve the recovery plan's deferred capture limitations, commons pinning and formal release checks; do not rerun unrelated Saver integration just to redesign the toolbar. [Recovery plan guardrails](https://github.com/notuntoward/obsidian-html-plus-plus/blob/cc6b77e/docs/RECOVERY_PLAN.md#L762-L792)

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
