# HTML++ handoff

## Current state

Stage 5 search is implemented. HTML++ exposes a basic literal, case-insensitive
Find command backed by the iframe's native `window.find`; Incremental Search
remains optional and supplies richer matching through the searchable-frame
contract. Neither plugin adds vault-wide HTML indexing.

The standalone search intentionally has no total-match counter or custom
text/range/highlight API. Native find keeps the independent mode small, while
commons and Incremental Search own normalized indexing and advanced highlights.
Debouncing may be considered if large-file testing demonstrates a responsiveness
problem. Manual verification in Obsidian, including a focused pop-out, remains
outstanding.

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

Do not search for vaults or change vault links/settings. Keep Stage 0's missing
real snapshot, historical sibling-asset, and per-color stock-save evidence
visible: these still block Stage 3 and SingleFile compatibility claims.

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

## Following stage

The specification's Stage 7 covers Saver S1 fixtures, optional S2, the
cross-consumer checks with HTML++ present and absent, and release tags and
re-pins. Stage 6's live capture exit tests are not complete, and Stages 3–4
and their preceding Stage 0 evidence remain outstanding. Stage 7 must not be
treated as a substitute for those gates.

When those prerequisites are met:

1. Add Saver fixtures for literature notes and source lists containing
   `[[x.html#hl=...]]` and `[[x.html#q=...]]`; first verify the existing paths,
   including when HTML++ is absent. Fix failures additively only.
2. If S2 is chosen, make it opt-in and feature-detected, reusing Saver's normal
   source lookup and Obsidian link-opening path. Do not change protocol fields,
   Zotero bridge behavior, focus, tab lifecycle, or the note format.
3. Run the required consumer checks with HTML++ present and absent. Only after
   all earlier gates and release licensing are satisfied, run the final
   `consumers.mjs check all` and perform the planned tags and re-pins.

## Validation scope

The current build passed with 56 unit tests, and the browser suite passed six
tests, including pinned upstream SingleFile note-helper coverage. The generated
root `main.js` was verified after the build. Automated tests use authored
fixtures and a mock Obsidian view; the editor browser flow enables its safety
gate only in memory. They do not validate capture, annotation editing or
pop-outs in Obsidian. Check the current commons and Incremental Search handoffs
before changing their separate, uncommitted Stage 5 work.
