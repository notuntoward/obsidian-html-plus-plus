# Real-Obsidian test instance: accepted procedure, repository-local runner

Status: the user accepted the evidence-first procedure and disposable test safety contract for cross-repository use on 2026-12-03. The general policy now lives in the canonical global rules and the inventory-managed repository instructions; the commons guide records the reusable Obsidian contract. The executable runner still lives here: acceptance does not mean it has been packaged as a shared runner, copied into every plugin, or added to ordinary builds.

## What `npm run test:obsidian` does

- Launches a separate, throwaway Obsidian with its own temporary `--user-data-dir` and a temporary vault, both under the OS temp folder; the run aborts if either path is outside it.
- Trusts the author only in that generated throwaway vault so Obsidian's first-run safety prompt cannot block the UI tests.
- Makes the vault's plugin folder a real folder whose `main.js`, `manifest.json` and `styles.css` are linked to this checkout (symlink, else hard link, else copy), so the instance's `data.json` never reaches the repository that the Main vault shares. On this machine Windows refuses file symlinks without Developer Mode, so the files are hard-linked.
- Drives the instance with Playwright over a loopback CDP port, never through `Obsidian.com`, and checks that the opened vault is the temporary one.
- On Windows, starts the instance on a private, never-shown desktop through `hidden-desktop.cs`, which is compiled into the run's temp folder with the .NET Framework `csc.exe` that ships with Windows, so no window flashes or takes focus. Obsidian ignores off-screen saved window bounds and the hidden-window start flag, so those do not work. Set `HPP_OBSIDIAN_SHOW=1` to watch the window instead.
- Checks the loaded build hash against this checkout's `main.js`, the registered commands, the HTML++ view on a stock SingleFile snapshot, reading-mode annotation embeds, the shared annotation-link picker command in Markdown, annotation sidebar filtering and jumps, backlink opening, drag-to-insert, and console errors.
- Stops only the process it started, deletes the temp folder, and fails if the real `obsidian.json` changed. It does not inspect a real vault unless the optional report below is enabled.
- Optional, report-only: `HPP_REPORT_MAIN_CHANGES=1 npm run test:obsidian` snapshots the modification time and size of every Main vault file (except `.git`) before the run and lists any file added, modified or removed afterward. It never fails the run, because the user's own Obsidian or sync may change Main at the same time. It adds about 1.5-5 s (about 52,000 files).

It is deliberately outside `test`, `test:browser` and `build` (separate `playwright.obsidian.config.ts`), so commons consumer checks, which run this repository's `npm run build`, never launch Obsidian. Never run automated tests against a real vault or through `Obsidian.com`.

Mouse-only Area toolbar-drag checks request `finePointer: true`, which sets Chromium's pointer/hover capabilities for that disposable process and verifies the real coarse-pointer media query is false before interacting. Touch toolbars and pen/touch annotation tests retain their own input paths; the fine-pointer fixture is not physical-tablet acceptance. Tool activation completes an open Pen picker by choosing its current width before drawing.

The hidden-desktop launcher normally disables Chromium background throttling.
For capture regressions that must use native background behavior, set
`HPP_OBSIDIAN_NATIVE_THROTTLING=1`; this omits those process flags without
changing the user's app. The optional live capture probe accepts
`HPP_CAPTURE_PROBE_TITLE` to check both the suggested filename and saved HTML
title, and `HPP_CAPTURE_PROBE_CANVAS=1` to decode and check retained image pixels.

## Optional Incremental Search integration

The full suite also runs `incremental-search.spec.ts`, which requires a built
`obsidian-incremental-search` checkout beside this repository. It links that
plugin's runtime files only into the disposable vault and enables it there;
neither plugin imports the other at runtime. The tests cover compact/full-width
layout, stable typing, outlined/demand highlights, cancellation, live settings
changes and pop-out routing. To run just these checks:

```bash
npm run test:obsidian -- tests/obsidian-app/incremental-search.spec.ts
```

Build and verify both plugins before running the integration suite. To run
HTML++-only checks without that sibling checkout, select
`tests/obsidian-app/plugin.spec.ts` explicitly.

## Iterating with the user

- Iterate on automated tests until green, then hand off a batch: the verified `main.js` path and hash prefix, one to three concrete things to try in Main (the user reloads; agents do not reload Main), and the pass/fail signs.
- Turn reported failures into focused regressions in the test vault or browser suite, using synthetic fixtures where possible and copying user content only with approval. If the disposable environment cannot reproduce the failure, collect bounded evidence from the user's failing operation before choosing another fix.
- When Main and the test vault disagree, follow the procedure below. Green disposable tests are not evidence that the user's failure is resolved.

## Learnings: when a green test disagrees with Main

This procedure was refined during the December 2026 canvas-capture investigation
and subsequently accepted for wider adoption. This section is the worked
capture example; use the global policy and commons testing guide for the general
cross-repository workflow. The incident
history and actual saved-file verification are in
[HANDOFF.md](../../docs/HANDOFF.md#real-main-capture-verified--compositor-fallback).

### 1. Separate the claims and verify the failing output

Record what each check establishes: a matching on-disk bundle, a matching
loaded bundle in the disposable app, a passing fixture, and a working capture
in Main are different claims. A matching linked `main.js` does not prove that
the user's running plugin has reloaded it.

Inspect the user-supplied saved file read-only before changing code. Check the
specific missing content, saved title, embedded resources and relevant image
pixels, not just file size or the presence of `<canvas>` elements. Use an
offline, script-disabled browser for saved-file inspection; do not execute
the captured site's scripts or modify the user's file.

**Wrong:** "The disposable screenshot shows a map, so Main is fixed."
**Right:** "The fixture passes; Main's saved map is still blank, so the test
environment or its assertions do not yet cover the failure."

### 2. Observe one failing operation, rather than guessing another fix

After the first Main/test disagreement, list the competing explanations and
choose one discriminating probe. For rendering failures, compare loaded
artifact identity, host/guest visibility and focus, viewport and canvas
geometry, initial pixel availability, callback counts and final retained
images. Do not assume that an offscreen guest, a hidden desktop, or disabled
background throttling behaves like the user's app.

Add bounded diagnostics only where static inspection and existing tests cannot
answer the question. Forward guest-webview events into the host; otherwise
watching the main console can miss the failing code. Include a capture ID,
revision and stage/decision inputs, but no URLs, page text, credentials or
image contents. Snapshot the explicitly authorized vault before live work and
audit afterward; do not search for vaults or automate a reproduction in Main.

Build and fingerprint the diagnostic artifact, then request one user reload
and one reproduction with clear pass/fail signs. Read the diagnostics directly
through an authorized, read-only Obsidian CLI probe, separately from this
disposable test suite. Export them outside the vault **before any subsequent
plugin reload**: the current 100-record buffer is in-memory and resets on reload.
An empty buffer is missing evidence, not proof that capture emitted no events.

### 3. Reproduce the observed condition, not the whole website

Use the observation to build the smallest regression. In this incident, Main
exported blank pixels and recorded zero requests/callbacks through the installed
animation-frame hook. A fixture that caches `requestAnimationFrame` before
injection reproduces that condition; it does **not** prove that the live site
caches the function rather than being idle during the wait.

The cached-renderer fixture paints a known WebGL color with
`preserveDrawingBuffer: false`. Its test checks the decoded saved center pixel
against `[255, 64, 0, 255]`. This distinguishes a usable saved frame from a
transparent export or unrelated DOM content without a URL/map-specific fix.
Other focused browser regressions cover initially painted pixels later
discarded, ordinary 2D canvases, and continuing CSS animation.

Verify that a new regression fails against the pre-fix behavior. Before running
an intentional failure, announce it and use the expected-failure verification
required by the global instructions; a runner crash or different assertion
failure is not a successful reproduction.

### 4. Make environment differences and assertion limits explicit

The default launcher adds three Chromium anti-throttling flags.
`HPP_OBSIDIAN_NATIVE_THROTTLING=1` omits those **harness** flags; it does not
override plugin webview preferences or make the hidden desktop identical to
Main. Use this mode for background-sensitive capture regressions. Use
`HPP_OBSIDIAN_SHOW=1` only when observing the disposable window is necessary.

For the cached-renderer regression, run this in Git Bash:

```bash
HPP_OBSIDIAN_NATIVE_THROTTLING=1 \
HPP_CAPTURE_PROBE_URL='fixture:cached-canvas' \
HPP_CAPTURE_PROBE_TEXT='Cached canvas dashboard' \
HPP_CAPTURE_PROBE_CANVAS=1 \
npm run test:obsidian -- 'tests\obsidian-app\plugin.spec.ts' \
  --grep 'probes an explicitly requested'
```

For an explicitly authorized live URL, replace the fixture URL and expected
text, and set `HPP_CAPTURE_PROBE_TITLE` to check both filename and HTML title.
Live pages are changing external inputs, not deterministic fixture coverage.

Set `HPP_CAPTURE_PROBE_CANVAS=1` when successful canvas capture is required.
Without it, the exploratory probe can accept a preparation error and cancel;
that result must not be reported as successful capture. With it, preparation
errors fail and retained pixels are decoded from the saved viewer's computed
CSS background, not merely from inline styles or marker attributes.

The generic probe samples the **first retained canvas**, not every canvas or
the particular visual region the user reported missing. For a specific missing
region, inspect that region in the saved output and add a focused expected-pixel
fixture. Multiple colors alone do not establish that a particular map is present.
Native-throttling runs skip optional screenshots that can stall on a hidden
desktop; decoded pixels still run. A skipped screenshot is not visual acceptance.

### 5. Preserve geometry when investigating compositor capture

The far-offscreen webview did not produce a usable native compositor screenshot
even with background throttling disabled. Moving it into the viewport beneath
the capture modal allowed capture to complete. Keep its original 1280-by-800
size when moving it: resizing to the host viewport made fixed-width chart
surfaces exceed the guest viewport and caused a separate failure.

Log the post-positioning canvas rectangle and guest viewport before deciding
why a bounds check failed. Do not silently clip oversized content, flatten
unrelated regions, or add website/library special cases to make a test pass.
These observations describe this capture path, not a guarantee that every
Electron renderer or oversized canvas is supported.

### 6. Validate cheaply, then close the loop in Main

Iterate with the smallest failing fixture/test selector and fast bundling.
Run the required final build and browser suite once after the last runtime
edit; verify that resulting artifact rather than rebuilding it again. Keep
the real-Obsidian suite separate and report exactly which integration selectors
ran, including skipped/manual checks.

Once the observed condition passes in the regression, request the bounded
Main re-check that previously failed. Verify the actual newly saved file
read-only, not an older disposable artifact. In this incident, the user
confirmed the map and offline inspection decoded all four retained images
and the correct title in their new Main file.

Save the result and limitations in the handoff, complete the vault audit, and
remove temporary diagnostics or obtain permission to retain them. The user
approved retaining the current bounded capture diagnostics. Do not claim
console-trace verification if the buffer has already been cleared.
