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

## Next stage: Stage 6 capture

Before implementation, read the current README for the user's installed
`single-file-cli` and use only its documented arguments. Do not bundle or copy
SingleFile code. Implement capture as a desktop-only external process using an
argument array, with configurable executable path and extra arguments,
progress/cancellation, and visible stderr on failure.

Stage 6 deliverables from the specification:

- Add a save-page command with URL prompt, clipboard URL, or active web-view URL.
- Save to a configurable vault folder with a safe, collision-checked filename.
- Consider the optional companion note using `processFrontMatter`; never edit
  Zotero's database or storage folder.
- Add a reveal-in-file-manager command and README instructions for Zotero's
  **Add Attachment → Link to File** workflow.
- If the CLI is unavailable, show setup guidance and the drop-in-folder
  alternative; do not build a lower-fidelity inliner.

Do not search for vaults or change vault links/settings. Keep Stage 0's missing
real snapshot, historical sibling-asset, and per-color stock-save evidence
visible: these still block Stage 3 and SingleFile compatibility claims.

## Validation baseline

At handoff, HTML++ `npm run build` passed with 23 unit tests, and
`npm run test:browser` passed both responsive standalone-Find cases. The root
`main.js` bundle was rebuilt and verified for the Find status literal. Check
the current commons and Incremental Search handoffs before changing their
separate, uncommitted Stage 5 work.
