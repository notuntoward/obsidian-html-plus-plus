# HTML++ handoff

## Next session — Phase 4: safe write-back plus outstanding Find verification

The user requested that the next phase include Phase 2's unfinished live Find
check as well as Phase 4. This is the handoff for a new session, not a request
to begin implementation in the current session. Follow the
[recovery plan](./RECOVERY_PLAN.md), especially Phase 4 and its exit gate.

### Checkout and starting state

- Work directly in `C:\Users\scott\repos\obsidian-html-plus-plus`, currently on
  `commons-adoption`. Read the applicable `AGENTS.md` and verify checkout
  identity before working. Preserve the existing uncommitted changes.
- The linked library is `C:\Users\scott\repos\obsidian-commons`, also currently
  on `commons-adoption`, with uncommitted changes for numeric SingleFile IDs
  and preferred-window tab reuse, plus tests and handoff/checklist updates.
  Do not replace these with local plugin implementations or release the
  plugin while its commons dependency uses `file:`.
- Phase 3's link-navigation exit checks passed; detailed live evidence and
  limitations are recorded below. Annotation writes remain disabled.
- No commit, push, tag, vault relinking, or settings change was performed as
  part of this handoff. Do not treat this handoff as publication authorization.

### First: finish the carried-forward standalone Find check

In real Obsidian, discover and open **Find in HTML view**, search text actually
visible in an open HTML++ snapshot, advance to next and previous matches,
and close Find. Repeat in a focused pop-out. Existing unit and browser tests
are not evidence that this live workflow works.

Fix only demonstrated failures, with focused regression coverage. Keep Find
literal and in the open document: no vault-wide indexing, query language,
independent rich matcher, or Incremental Search expansion. Record the observed
results explicitly; this check is now part of Phase 4's exit gate.

### Then: establish safe SingleFile-native write-back

1. Inspect the existing annotation model, source-patching code, write gate,
   verified fixtures, and unit/browser tests before adding logic. Browser
   editor tests enable the gate in memory; they do not prove production
   editing is enabled or safe.
2. Reconcile highlights, notes, edits, deletions, and stable selectors with
   SingleFile's representation. Preserve stock SingleFile edits, reconcile
   on open/external modification, and retain unresolved selectors as orphans.
3. Verify byte-identical no-op writes, debouncing, stale-file detection with
   at most one safe retry, backup/undo behavior where applicable, and
   large-file handling. Unsupported formats remain read-only. Never replace
   source patching with whole-document serialization to pass a test.
4. Demonstrate both compatibility directions using disposable copies:
   HTML++ edits survive a stock SingleFile open/edit/save round trip, and
   stock SingleFile edits survive reopening in HTML++. Verify that Zotero
   opens the modified linked file. Identify the actual test target before
   mutating anything; never use the user's original snapshots as write tests.
5. Keep the production write gate disabled until every safety and
   compatibility condition passes. If a necessary fixture or runtime target
   is unavailable, state the specific missing evidence and leave writes
   disabled; do not claim a simulated test establishes that gate.

Phase 5 owns the complete annotation UI and PDF++-style backlink workflow.
Do not expand this phase into capture, multiple-overlapping-backlink selection,
or other Phase 5 features. Sibling-asset layouts and self-extracting/other
unverified archives remain unsupported.

### Runtime and validation handoff

- Last successful HTML++ validation: `npm run build` (lint, community review,
  typecheck, 77 unit tests, production bundle) and `npm run test:browser`
  (16 tests). Root `main.js` was verified newer than build start, contained
  the external-link notice fingerprint, and excluded temporary diagnostics.
  Artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`.
- The same runtime source was reloaded and tested live. Diagnostic console
  capture was detached and the temporary external-protocol test note was
  moved to trash. No diagnostic capture needs to remain enabled.
- Prior commons validation passed 583 tests and all 11 consumers in its
  impact report. Reuse only while the relevant inputs remain unchanged.
- Checkout `npm ci` failed with Windows `EPERM` on a locked esbuild binary;
  dependencies were restored with `npm install`. A clean isolated install
  with the same linked commons checkout passed. Do not claim checkout
  `npm ci` passed or reinstall dependencies without a concrete reason.
- Obsidian was running with CLI target `vault=Main`. The installed redirector
  is `C:\Users\scott\AppData\Local\Programs\Obsidian\Obsidian.com`.
  Use the official CLI skill and `plugin:reload id=html-plus-plus` after
  building/verifying changed runtime inputs. Read command output because
  CLI failures can return exit status zero. Never search for a vault or alter
  its junction/settings.
- Use direct Git Bash, never PowerShell or a PowerShell-backed runner.
  Prefer bounded read-only runtime probes before instrumentation. If user
  interaction or a screenshot is needed, provide precise instructions and
  let attachments arrive in the next chat message, not a text-only form.
- For changed runtime inputs, run the required final checks once, verify the
  fresh artifact, and distinguish automated results from live checks.
  Documentation-only handoff changes do not invalidate the recorded bundle.

## Completed Phase 3: link and selection navigation

The Phase 3 selection workflow initially failed in Obsidian because its
script-disabled iframe blocked the selection timer. After scheduling that timer
in the containing window, the color chooser appeared. Clipboard writing then
failed because it used the unfocused iframe; using the containing window
produced a successful copy and temporary highlight in the live main window.
The same timer change lets navigation flashes expire. In-vault quote links
were copied, pasted, and opened successfully. Annotation writes remain disabled.

Phase 3 has implementation and automated coverage for persistent highlight subpaths.
The HTML++ resolver now supports both quote subpaths (`#q=...`) and SingleFile
highlight subpaths (`#hl=...`), including multi-fragment highlights. Backlink
refresh now includes both link types. The in-vault `BlueTestDoc` snapshot has
numeric highlight ID `1`; its link opened that snapshot in Obsidian. Back and
Forward returned to the note and snapshot, respectively. A browser regression
exposed scrolling to a parent instead of the actual persistent highlight and a
flash indistinguishable from the saved color; both are fixed and tested with a
scrollable fixture and screenshot comparison. In a separate pop-out, Back
returned to the link note and Forward reopened the renamed fixture; a screenshot
captured the linked target flashing on Forward, confirming subpath restoration
for that persistent-highlight link.
The opaque black navigation flash and preview marker were replaced with
translucent theme-accent highlights that leave the underlying text color
unchanged. Navigation fades unless reduced motion is enabled; previews retain
their marker while open. Browser tests verify the fade, saved highlight and
text colors in light and dark themes. The user confirmed in Obsidian that the
HTML navigation flash was translucent and left the text readable.

In Obsidian, missing quote and highlight links each displayed a not-found
notice; the highlight notice incorrectly said "quote", now corrected with
unit coverage. An ordinary heading link opened the snapshot without an
annotation-not-found notice.

Backlink hover now uses Obsidian's standard Page Preview for the linking
Markdown note, rather than previewing the current snapshot. In the live main
window, the user confirmed the preview layout for the blue and yellow
highlights with the source note path inside the native preview. When several
notes reference the same range, the first resolved backlink is previewed;
selection among them remains unresolved.
A standalone ephemeral selection with no backlink does not preview the current
document. The iframe document and window context fixes prevent the previously
observed hover exceptions.

For Markdown-to-HTML annotation links, Obsidian's generic file fallback is
replaced within its native popover by a labeled, script-disabled snapshot iframe.
A live test showed the snapshot context; the user confirmed the corrected
filename placement and layout. Browser tests check target
centering and layout at narrow and normal widths, including a flex-based native
embed layout that previously put the title beside the snapshot. Unit tests
exercise both main and second-document popover creation. This depends on the
observed generic fallback DOM, not a public custom-embed API.

Both preview directions now have an open button using the commons tab-reuse
and focus helper. Backlink previews retain the source link and line, label it,
and mark its rendered link when the matching occurrences are available. Opening
the note selects and flashes the source link in editing mode, or marks and
flashes it in reading mode. If the note changed or its rendered link cannot be
found, HTML++ reports that rather than navigating to a different reference.
These new interactions have unit and browser coverage. In the main window,
the user confirmed both buttons reused and focused existing tabs and
identified their targets.
The Markdown edit-mode flash initially failed because
CodeMirror did not render a `.cm-selectionBackground`; it now uses CodeMirror
position measurements with `commons/flash`. The user confirmed the link flashed
without an error toast. With the note's tabs closed, the user also confirmed
that opening the backlink preview created and focused a tab and flashed the
reference without an error.
The user also confirmed the note was focused and the reference flashed
without an error in Markdown Reading view.
With duplicate tabs in the main window and a pop-out, the user found both
preview buttons selected the main-window tab. Commons now accepts an explicit
preferred window, and HTML++ supplies the preview's window. After reload, the
user confirmed both buttons reused the pop-out tabs and showed their targets.

A separate scratch HTML fixture was renamed through Obsidian; its Markdown link
was rewritten, and clicking it opened the renamed HTML++ view with `#hl=1`
and the expected target in the document. A duplicate link note was split right
and opened in a pop-out; clicking its link opened the fixture in that window,
and Back/Forward returned to it with a visible flash.
The scratch fixture, link note, and an accidentally created Markdown fixture
remain in the vault.

External snapshots now produce an `obsidian://html-plus-plus` link rather than
a `file:///` link. In Obsidian, a fresh selection from the external green
snapshot was copied into a scratch Markdown note; clicking it reopened the
snapshot and flashed the selected text. Obsidian's protocol decoder does not
decode `+` as a space, so the outer query uses `%20` for spaces and preserves
literal pluses. Links copied before this correction must be copied again.
External links use absolute paths, require HTML++ to be enabled, are not
automatically updated when the file moves, and do not provide normal backlinks
or backlink previews. The scratch protocol verification note was moved to trash.

A second scratch fixture
was moved from `Scratch` to the vault root. Obsidian rewrote its path-bearing
Markdown link, and opening that rewritten link through `openLinkText` opened
the HTML++ view and flashed the `#hl=1` target. The two test files were then
moved to trash.
Use the `HTML++ phase 3 highlight test`
scratch note for the confirmed numeric link; do not assume the external green
file is in the vault. Keep annotation writes disabled throughout this phase.

After the external-link fix, `npm run build` passed with 77 unit tests and
`npm run test:browser` passed 16 tests. The rebuilt root `main.js` was newer
than the build start and contained the external-link error message; the same
runtime source was reloaded and confirmed live. `npm ci` failed in the checkout
because Windows held an esbuild executable open. A clean lockfile
install using the same linked commons checkout succeeded in a temporary
directory, with an existing Node engine warning and npm audit warnings.

## Carried-forward Phase 2 state

Standalone Find has an implementation and automated coverage, but its live
Obsidian workflow is not yet verified. It provides literal, case-insensitive
search using the iframe's native `window.find`. Incremental Search is optional
and supplies richer matching through the searchable-frame contract; its
integration is a separate later phase. Neither plugin adds vault-wide HTML
indexing.

Vault file discovery is different from HTML content indexing: the user showed
Quick Switcher++ (`darlal-switcher-plus:switcher-plus:open`) finding an
existing `.html` file alongside its Markdown note. Subsequent opening checks
are recorded below. The standalone Find and Incremental Search paths search
within the open snapshot, not the vault.

The standalone search intentionally has no total-match counter or custom
text/range/highlight API. Native find keeps the independent mode small, while
commons and Incremental Search own normalized indexing and advanced highlights.
Debouncing may be considered if large-file testing demonstrates a responsiveness
problem. Manual verification in Obsidian, including a focused pop-out, remains
outstanding.

## Phase 1 — viewer checks complete for the initial scope

The recovery plan was accepted for Phase 1 only. In Obsidian 1.15.1, an
existing vault snapshot opened in the HTML++ view from the file explorer and
from Quick Switcher++'s **Open in Standard Mode**. Its styled page and image
rendered. Splitting right showed two views; moving the new view to a pop-out
also rendered the page and image. The pop-out responded to a click and Page
Down, and its window closed without closing the main view.

The separately supplied Stage 0 vault fixture also opened through Quick
Switcher++ in the HTML++ view. Its styled text and author image were visible.
Its 4,374,164 bytes were valid UTF-8 and its SHA-256 was
`6d8dbdca016225d14308df211cdd62bc5f61af2b4aea2204f8ad1ec643e91584`.
A temporary `.htm` copy of the supplied unannotated Example Domain save opened
through Quick Switcher++ in HTML++ and displayed multilingual text. The copy
was removed after verifying it remained identical to its source.
Temporary `.html` copies of the four color saves and the note save also opened
through Quick Switcher++ in HTML++ and displayed the page text. The green
highlight was visibly rendered; subsequent temporary-copy checks confirmed the
blue, pink, and yellow highlights visually. The note initially appeared only
in the accessibility tree. On a subsequent temporary-copy check it became
visible after scrolling the iframe horizontally to the right: it had been
outside the initial viewport. All copies remained identical to their sources
and were removed.

Offline headless Chromium, with scripts disabled and other requests blocked,
loaded the six supplied Example Domain files and the vault fixture. Each had
nonempty visible text; the vault fixture had two decoded images, and the color
files retained their highlight elements. A second offline comparison loaded
each original and the actual `createSandboxedDocumentHtml` output in
script-disabled frames at the same viewport. Visible text, decoded-image
counts, and highlight background colors matched for all seven files. The note
was displayed in both versions at the same rectangle (x=628, y=66, 152 by 152
CSS pixels). At a 500-pixel viewport the sandboxed note is horizontally
off-screen and the document scrolls to 784 pixels, consistent with the live
Obsidian observation. These bounded comparisons do not prove full browser
compatibility.

An isolated Obsidian 1.15.1 vault with a test-only competing plugin exposed a
conflict bug: Obsidian rejects attempts to register an already-owned extension,
so the previous takeover warning was incorrect and HTML++ failed to load.
HTML++ now leaves occupied extensions with their existing owner, warns, and
registers any unclaimed extension. With both extensions occupied, HTML++
loaded and warned for both without changing ownership. With either `.html` or
`.htm` occupied, HTML++ loaded, warned for that extension, and opened an
embedded-image fixture through the other. A focused regression test failed
before the fix and passed afterward.

In the same isolated vault, real Obsidian view-close and plugin-unload checks
for both free extensions removed the four frame listeners, canceled a pending
selection timer, removed the searchable marker, emptied `srcdoc`, and detached
the frame. A separate Chromium probe exercised the same cleanup through a mock
Obsidian lifecycle. These checks cover the tested resources and fixtures, not
every possible site or browser. The observed Phase 1 exit gate is complete for
the initial embedded-resource-only scope; annotation writes and archive support
remain blocked.

For this documentation and viewer-check follow-up, `npm run test:readme`
passed two tests, and the focused sandbox and editor-controls unit tests passed
six tests. These mock-DOM tests do not establish live unload cleanup. The
offline fixture probe above is separate from the automated browser suite.
After the extension-conflict fix, `npm run build` passed with 59 unit tests, and
`npm run test:browser` passed six tests. The rebuilt root `main.js` has SHA-256
`5fcffaf7870c1e7f3941ef8d6a3f2c2b689527fd061d1f8de734da68115475a1`
and contains the new warning text. The isolated live conflict and cleanup
checks used a byte-identical copy of this bundle. The existing vault's HTML++
plugin was not reloaded during those checks; its current loaded version has
not been confirmed.

## Validation scope

The current build passed with 59 unit tests, and the browser suite passed six
tests, including pinned upstream SingleFile note-helper coverage. The generated
root `main.js` was verified after the build. Automated tests use authored
fixtures and a mock Obsidian view; the editor browser flow enables its safety
gate only in memory. They do not validate capture, annotation editing or
pop-outs in Obsidian. Check the current commons and Incremental Search handoffs
before changing their separate, uncommitted search integration work.

## Historical context — original Stage 0 follow-up, 2026-11-29

The original stage numbers below predate the recovery plan and are not the
current phase sequence. They are evidence only, not instructions for Phase 2.

- Verified the installed `single-file-core` 1.20.0 source API surface and
  package metadata. The editor helper exposes serialization, extraction,
  display, notes, and ZIP utilities; `createArchive` is a separate module
  export. The package has no root `exports` or `main` mapping. See
  [singlefile-format.md](./singlefile-format.md).
- The installed CLI 2.30.0 declares AGPL-3.0-or-later and Node.js `>=24.0.0`;
  its README requires an available browser. HTML++ imports its CLI API, so the
  current capture route still does not meet the no-separate-browser goal.
- Confirmed Incremental Search routes active HTML++ views through its marked
  iframe and HTML adapter, then the shared search widget/controller contract.
  Routing checks an explicit editor, dispatches focused search navigation, and
  then selects an active target including marked HTML, PDF, or Markdown. PDF
  retains its native search path.
- Focused baselines at that time passed: commons `npm run check` (580 tests);
  Incremental Search `npm run check`, `npm run test:run` (555 tests), and
  `npm run test:browser` (28 tests); Saver `npm run check`,
  `npm run test:run` (1,031 tests), and `npm run test:browser` (11 tests);
  HTML++ `npm run check`, `npm run test:run` (56 tests), and
  `npm run test:browser` (6 tests). No bundles were rebuilt. The browser
  harnesses are not live Obsidian, SingleFile, or Zotero checks.
- The supplied per-operation files were inspected read-only. They are ordinary
  UTF-8 HTML, not self-extracting archives. The unannotated baseline has no
  highlight or note markers; separate green, blue, pink, and yellow saves
  contain those color markers (pink uses two fragments with one shared ID);
  the note save contains one blue note and no highlights. The supplied vault
  snapshot has 11 highlight elements across 10 IDs (eight blue, three green),
  no note hosts, and embedded image/style resources. None of the seven supplied
  files has `html[data-sfz]` or ZIP signatures.
- Stage 0's evidence gate is complete for plain UTF-8 `.html` snapshots with
  embedded resources. The user confirms no sibling-asset folder is available
  and only embedded files are supported. This does not establish write-back,
  stock-editor round trips, or broad compatibility; do not copy private
  snapshot text into the repository.

## Historical context — original Stage 6 capture (deferred)

The original specification includes URL, clipboard, and active web-view
capture; collision-safe vault output; optional companion notes; and
reveal-in-file-manager and Zotero linked-file instructions. Capture must work
in stock Obsidian without a separate CLI or browser installation. Never edit
Zotero's database or storage folder.

The existing experimental capture path uses bundled `single-file-cli` and
includes those commands and companion-note handling. Its upstream CLI launches
a separate browser and requires Node 24 or later, so it does not establish the
required stock-Obsidian-only path. Live capture, interoperability, and
round-trip compatibility remain unverified. Companion-note bodies are written
before frontmatter so that the body write does not erase metadata. Capture is
deferred to Phase 7; do not work on it during Phase 2.

## Historical context — annotation write safety (deferred)

The editor applies source-positioned byte patches rather than serializing the
whole document. It checks the original UTF-8 bytes before a write, compares the
current text inside `vault.process`, and handles queued writes and external
changes. Tests cover synthetic highlights, notes, controls, and write conflicts;
a browser flow exercises the actual view with the safety gate enabled in memory.
The production gate remains disabled: stock-SingleFile and Zotero round trips
are not established, and the string-based `vault.process` callback cannot
independently verify byte-only changes racing its initial binary read.

The previously supplied stock saves remain available in Downloads, including
one with all four colors, a reopened note edit, and separate highlight and
paragraph deletions. The byte patcher passed no-op checks on six available
saves. In-memory edits also exercised its four highlights and three notes. One
annotated save now has a different hash from the earlier recorded observation,
so do not treat it as the original immutable fixture. Do not copy private
snapshot contents into the repository or ask the user to recreate fixtures
already provided.
