# HTML++ handoff

## Current state

Stage 5 search is implemented. HTML++ exposes a basic literal, case-insensitive
Find command backed by the iframe's native `window.find`; Incremental Search
remains optional and supplies richer matching through the searchable-frame
contract. Neither plugin adds vault-wide HTML indexing.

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

## Stage 0 follow-up — 2026-11-29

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
- Current focused baselines passed: commons `npm run check` (580 tests);
  Incremental Search `npm run check`, `npm run test:run` (555 tests), and
  `npm run test:browser` (28 tests); Saver `npm run check`,
  `npm run test:run` (1,031 tests), and `npm run test:browser` (11 tests);
  HTML++ `npm run check`, `npm run test:run` (56 tests), and
  `npm run test:browser` (6 tests). No bundles were rebuilt. The browser
  harnesses are not live Obsidian, SingleFile, or Zotero checks.
- The newly supplied per-operation files were inspected read-only. They are
  ordinary UTF-8 HTML, not self-extracting archives. The unannotated baseline
  has no highlight or note markers; separate green, blue, pink, and yellow
  saves contain those color markers (pink uses two fragments with one shared
  ID); the note save contains one blue note and no highlights. The newly
  supplied vault snapshot has 11 highlight elements across 10 IDs (eight blue,
  three green), no note hosts, and embedded image/style resources. None of the
  seven supplied files has `html[data-sfz]` or ZIP signatures.
- Stage 0's evidence gate is complete for plain UTF-8 `.html` snapshots with
  embedded resources. The user confirms no sibling-asset folder is
  available and only embedded files are supported. Keep sibling-asset layouts
  and self-extracting/archive variants unsupported. This does not establish
  live Obsidian behavior, write-back, stock-editor round trips, or broad
  compatibility; do not copy private snapshot text into the repository.

## Stage 6: capture

Stage 6 deliverables from the specification:

- Add a save-page command with URL prompt, clipboard URL, or active web-view URL.
- Save to a configurable vault folder with a safe, collision-checked filename.
- Consider the optional companion note using `processFrontMatter`; never edit
  Zotero's database or storage folder.
- Add a reveal-in-file-manager command and README instructions for Zotero's
  **Add Attachment → Link to File** workflow.
- Capture must work in stock Obsidian without a separate CLI or browser
  installation. Do not replace SingleFile with a lower-fidelity inliner.

Do not search for vaults or change vault links/settings. The supplied files
close Stage 0 for the embedded-HTML scope, but do not establish annotation
write-back compatibility.

Stage 6 capture uses the bundled `single-file-cli` npm package and its capture
API. The desktop plugin includes save-page, URL, active-webview/clipboard,
configured-folder, companion-note, cancellation, and reveal commands. No
global CLI executable or separate CLI install is required.

Live browser capture and the Stage 0 snapshot/compatibility evidence remain
to be verified. The current upstream CLI API launches a separate browser and
requires Node 24 or later, so this implementation does not establish the
user-required stock-Obsidian-only capture path. Capture does not claim
interoperability or round-trip compatibility. Companion notes now receive their
body before frontmatter is added, so the body write does not erase metadata.

## Annotation editor safety blocker

The editor now applies source-positioned byte patches rather than serializing
the whole document. It checks the original UTF-8 bytes before a write, compares
the current text inside `vault.process`, and handles queued writes and external
changes. Tests cover synthetic highlights, notes, controls and write conflicts;
a browser flow exercises the actual view with the safety gate enabled in memory.
The production gate remains disabled: the required stock-SingleFile and Zotero
round trips are not established, and the string-based `vault.process` callback
cannot independently verify byte-only changes racing its initial binary read.
Do not treat Stage 3 as complete or claim these checks prove production safety.

The previously supplied stock saves remain available in Downloads, including
one with all four colors, a reopened note edit, and separate highlight and
paragraph deletions. The byte patcher passed no-op checks on six available
saves. In-memory edits also exercised its four highlights and three notes. One
annotated save now has a different hash from the earlier recorded
observation, so do not treat it as the original immutable fixture. Do not copy
private snapshot contents into the repository or ask the user to recreate
fixtures already provided.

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

## Next handoff — Phase 2: standalone Find

Phase 1 is complete for plain UTF-8 snapshots with embedded resources. When
Phase 2 is authorized, work in the original HTML++ checkout and follow the
[recovery plan](./RECOVERY_PLAN.md). First verify the existing **Find in HTML
view** command in Obsidian: discover and open it, search an open snapshot,
move to next and previous matches, and close it. Check a pop-out as well.
The existing unit and browser tests do not establish this live workflow.

If needed, make the smallest correction for a usable, discoverable literal
search and add focused regression coverage. The exit gate requires a real
Obsidian demonstration of finding and moving between matches. Keep this
in-document only; vault filename discovery is separate from content search,
and Incremental Search remains an optional later integration.

The user observed that the visible **Edit annotations** and **Add note**
buttons show an unavailable toast. Annotation writes remain intentionally
disabled until the Phase 4 safety and compatibility gates pass; the editing
workflow belongs to Phase 5. The active-looking controls are misleading, but
do not enable writes or expand Phase 2 into annotation or capture work.
Sibling-asset folders and self-extracting/other archives remain unsupported.

## Validation scope

The current build passed with 59 unit tests, and the browser suite passed six
tests, including pinned upstream SingleFile note-helper coverage. The generated
root `main.js` was verified after the build. Automated tests use authored
fixtures and a mock Obsidian view; the editor browser flow enables its safety
gate only in memory. They do not validate capture, annotation editing or
pop-outs in Obsidian. Check the current commons and Incremental Search handoffs
before changing their separate, uncommitted Stage 5 work.
