# HTML++ handoff

## 2027-01-02 - Annotation toolbar dismissal

- HTML and PDF saved annotations share one successful-copy dismissal rule for both the default action and the format chooser. The owner closes its own popup; a stale copy completion cannot close a newer popup. Leaving a tab also dismisses its actions, including the body-level ink toolbar, without deleting or deselecting ink.
- The old bundle reproduced the HTML area and PDF highlight copy failures and the duplicate PDF ink toolbar. The rebuilt bundle (`7db4c0ac`) passed 18 disposable Obsidian cases, including the two-PDF-tab stroke picker, plus 44 focused unit tests and four headless browser cases. Full typecheck remains blocked by the existing `never` errors in `pdf-highlight-actions-parity.spec.ts`.

## 2026-12-31 - PDF zoom control parity

- PDF uses the shared HTML minus, fit-width and plus button styles while retaining native zoom actions and responsive overflow. The disposable parity test compares rendered SVG geometry and button sizing, then checks both zoom actions. It failed on the native magnifiers before the fix.
- HTML++ build passed (523 unit tests); the browser suite passed 232/232 for the toolbar change; the disposable toolbar parity and wide/narrow review passed. After the shared drawing preview change, the rebuilt bundle (`e64e5ec8`) again passed toolbar parity as part of the 31-case disposable preview and toolbar run.

## 2026-12-31 - Toolbar painted appearance and location tints

- Preset icons (highlighted lines, horizontal pen, diagonal marker), popover swatches and width dots now render under Obsidian's own `app.css`; earlier fixtures omitted it and checked attributes only. Highlight presets arm without toggling off, popover state resets on close, and Escape in a preset popover keeps the tool armed.
- Current outline heading and current thumbnail frame use the accent tint; gray marks only the pointed-at candidate. The native PDF outline follows scrolling through commons `setPdfOutlineCurrent`.
- `toolbar-visuals.spec.ts` and `location-tint.spec.ts` sample painted pixels in disposable Obsidian and failed before the fixes. Keep them.
- Fixed: a click on blank thumbnail sidebar scrolled the document (the stage was full width); More > Link format opened its menu at the window's top-left when the button was collapsed.
- Headless suite: 232 passed. The full disposable Obsidian run has about 63 failures that also occur on HEAD (PDF navigation, backlink paint, native subpath, hover preview reuse), plus an intermittent thumbnail scroll test; these remain open.

## 2026-12-30 - Shared annotation presets ready for device review

- HTML and PDF share seven customizable highlight, pen and marker presets, compact grouped controls, responsive More menus and temporary held pen-barrel lasso. The narrow Select state retains a visible primary preset; duplicate pen presets and the displaced lasso retain correct selection state. Notes inherit the last highlight tint.
- HTML preset widths are points converted to CSS pixels for newly drawn ink; previously saved HTML pixel geometry is preserved. The paired disposable test compares painted HTML and PDF marker widths at the page scale, verifies saved widths and reopens HTML ink. HTML highlight paint adds display-only lower padding for descenders; fixture fonts reproduce the reported gap, but the user's actual page font and cause remain unknown.
- Production `npm run build` passed 521 unit tests and its lint, community review, typecheck and README checks; the separate headless browser suite passed 232 tests. Twenty-five selected disposable Obsidian cases passed against the final bundle, including paired highlight paint, preset persistence and tint, pen-barrel gestures, marker width, ink durability and toolbar parity. The final typecheck also passed after the test-only overflow timing adjustment.
- Verified `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`: build started `2026-12-31T01:31:36.827Z`, modified `2026-12-31T01:33:13.279Z`, SHA-256 `bcce72afb0ad3740371b821181bce31c7b473a4a6aae3846506238d6d91faf6a`. No personal vault or settings were changed. Ask the user to verify their actual page and physical pen/touch hardware; simulated pen input does not establish hardware or focused pop-out behavior. Commons and required-consumer gates remain held pending that verification.

## 2026-12-29 - Unified ink annotation actions and tablet ink rows

- Live and reopened HTML/PDF ink use the ordinary highlight action renderer, with the union of pen colors, copy formats, notes, distinct Markdown linking notes, stroke refinement, deletion and clear selection. Both sessions use the same drawing hit/group selection helper backed by commons grouping; asynchronous note/backlink enrichment cannot replace newer or dismissed actions.
- Ink notes use existing writers: HTML native note hosts persist a sorted ink-id association through save/reopen and movement; PDF uses a stable primary reference's standard Contents, bypassing the highlight-only notes controller. Commons' contents writer accepts Ink without altering owned or foreign appearance streams, and the staged reader validates the displayed revision before opening the editor. HTML notes remain native notes after their strokes are erased; deleting a PDF note-bearing stroke deletes that comment.
- HTML drawing links add an explicit validated stroke list through commons' parser/builder and registered format example, retaining single-stroke compatibility. Following a group link checks every saved SVG and selects every listed member; a missing member cannot silently become a first-stroke link.
- Touch toolbars keep two 44px rows and one current Pen/color/width picker, with Pen, Marker, Eraser, Lasso and history always visible. PDF retains its page field; secondary sidebar/note/link-format actions remain in More. Desktop retains separate pens. New browser cases inspect 320/768px light/dark layouts, callbacks, and decoded center pixels of all four swatches using actual generated CSS; fixture icons and host rules are mocked, so physical-device appearance remains manual.
- Preserve the failing-first popup, whole-drawing tap, HTML link-membership, Ink Contents writer/reader, note-association/move and painted-swatch regressions. Paired disposable tests exercise actual pen/touch input, saved/reopened drawing notes and Markdown source navigation. Full commons/other-consumer gates remain held for device acceptance. No dependency changes, personal-vault writes, Main reload, tag, commit or push.
- Final validation: `npm run build` passed all lint/community/type/README steps and 501 unit tests; `npm run check` passed after the final test-harness changes. Full headless `npm run test:browser -- --workers=1 --reporter=dot` passed 228/228. All 46 affected disposable ink/Area/preview/link cases passed together without skips against the verified bundle. No screenshot baselines or outcome assertions were removed.
- Broader tests now finish the actual Pen picker selection, reach displaced controls through More, and verify fine-pointer capability before the mouse-only Note toolbar drag. The preview test sends explicit Ctrl+P/Ctrl+N and checks movement in both directions instead of requiring downward motion at the bottom edge. Deletion/undo tests flush pending note state and still require the exact pre-deletion persisted snapshot.
- Verified `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`: build started `2026-12-30T01:55:23.255Z`, modified `2026-12-30T01:56:09.459Z`, SHA-256 `de7538e77db75b6b6b5bf8169f23d9c9d84a9a5910dc7380ae252e1be0787e68`. PDF drawing notes read a short-lived document from current saved bytes, not stale displayed annotations; note modals use the verified owner document. Both original checkouts remain uncommitted/unpushed on `commons-adoption`.

## 2026-12-29 - Shared HTML/PDF pen and touch tools

- Both modes use `InkPointerController`, commons' ink editor and the same controls/actions. Added Marker, explicit finger drawing, completed-tap actions and conditional distinct-note backlink navigation. Finger navigation remains the default; Area remains armed, accepts a finger, and yields to a second contact. Barrel context actions and the physical eraser remain distinct.
- Semantic pen highlighting uses one owner-document DOM-range path in the shared controller, then each format's existing highlight writer. HTML persists Marker opacity, PDF forwards it into saved ink operations. Cancellation discards unfinished finger ink and pen text ranges; an asynchronous HTML Area save no longer overrides a newer tool choice.
- Preserve `tests/view/touch-tools.test.ts`, ink opacity parity, the coarse-pointer layout cases and the paired real-Obsidian `touch opens complete` cases. They cover HTML and PDF with the same native CDP gestures, including pen highlighting after Area creation/frame replacement, backlink navigation, saved opacity, explicit finger drawing, second-finger cancellation and reopening. Wait for the newly rendered HTML area overlay, not just persisted bytes, before sending the next gesture.
- Four lifecycle assertions were observed failing before the final fixes and passing afterward. Final units pass 46 files / 490 tests with `npm test -- --maxWorkers=2 --vmMemoryLimit=128MB`; lint, community lint, typecheck and README checks passed in the composite build. Its default-parallel unit step timed out around reported laptop power loss; single-worker VM/fork retries exposed mock/realm incompatibilities, so no successful unmodified `npm run build` is claimed. The configured VM pool with bounded workers/memory passed without relaxed assertions or timeouts.
- `npm run bundle` and Marker fingerprint verification passed. Root `main.js` was built after `2026-12-29T23:03:35.441Z`, modified at `23:03:37.023Z`, SHA-256 `98924125ec9d03487625d33aa5254361797169ef0b98a3f93851fbfe164b49e2`. This historical artifact is superseded by the unified ink action work above.
- Full headless browser suite: 216/216, with completed `last-run` status `passed` despite the shell timeout report. Disposable app coverage: all 27 preview/link cases passed in the combined run; after repairing older tests that clicked newly displaced hidden controls, all 17 ink/gesture/durability/Area cases passed together against the same bundle. Those tests now share `activateAnnotationTool`, which clicks the real visible button or its More-menu entry; no internal activation, forced clicks, weakened assertions or screenshot updates.
- Full commons/other-consumer gates remain held for user verification; legacy links whose saved IDs no longer match their PDF objects remain explicitly deferred.
- Coarse-pointer CSS is checked at 320/900 px in light/dark; the fixture uses mock icons. Physical hardware, OS selection handles and focused pop-out acceptance remain manual. No personal vault/settings were changed, Main was not reloaded, and this feature has not been committed or pushed.

## 2026-12-29 - Accepted PDF repairs and green broader browser suite

- The user accepted the physical-touch/erase fixes and requested repairing the remaining browser failures and publishing all related ink work in HTML++ and commons. Cleanup now excludes transient `data-hpp-ui` overlays from source removal; the HTML ink overlay uses percentage dimensions so zoom cannot inflate its own scroll bounds. Fit width and Keep confirmation work again. Both responsive toolbars retain every displaced pen/eraser/lasso action through one shared More-menu builder.
- Browser assertions still check exact saved bytes, target branches, controls, geometry and selection. Updated the stale selected-region placement assertion to the existing body stacking-context fix and exercised Clean at a width where it is visible. Test setup now waits for post-resize layout, the specifically edited note's persisted collapse, and the deferred selected word; no retries, relaxed timeouts or screenshot-baseline updates. Narrow/wide generated toolbar screenshots were inspected; their synthetic icons/host styles do not prove the real Obsidian appearance.
- Final `npm run build`: exit 0, lint/community/type/README checks, 45 files / 473 unit tests and bundle. Complete `npm run test:browser -- --workers=4 --reporter=dot --output=test-results/final-ink-browser`: exit 0, 212/212. Three ink/PDF disposable specs: exit 0, 13/13. Stress repetitions: 40 cleanup/deletion, 8 selection and 8 toolbar, all passing. Two unit tests timed out only during overlapping suite builds and passed in the normal-load final build. Browser tests are outside the declared ESLint file scope.
- Commons final check passes 1140 tests. All 12 required consumer builds pass; originals remain on `commons-adoption`. Only commons and HTML++ have related source changes to publish; the other consumers remain clean. No dependencies were installed, release tag cut, personal vault modified, or link/settings changed.
- Verified `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`: build start `2026-12-29T19:54:44.864Z`, mtime `2026-12-29T19:55:29.929Z`, SHA-256 `412f37a693599b451fc28c135c563d0b47e1a6480fd88378a48fe038506f2fdd`; fingerprint `HTML++ could not verify the saved ink before reloading the PDF:`. Reload HTML++ to load this final bundle.
- Other rebuilt and timestamp/hash-verified artifacts: `C:\Users\scott\repos\next-tab-group\main.js`, `C:\Users\scott\repos\obsidian-perplexity-saver\main.js`, `C:\Users\scott\repos\obsidian-watchword\main.js`, `C:\Users\scott\repos\obsidian-property-porter\main.js`, `C:\Users\scott\repos\obsidian-file-palette\main.js`, `C:\Users\scott\repos\obsidian-incremental-search\main.js`, `C:\Users\scott\repos\obsidian-visible-cursor\main.js`, `C:\Users\scott\repos\page-color-prop\main.js`, `C:\Users\scott\repos\obsidian-steady-links\main.js`, `C:\Users\scott\repos\obsidian-multi-tab\main.js`, `C:\Users\scott\repos\obsidian-plugin-template\main.js`.

## 2026-12-29 - Follow-up: real touchscreen anchoring and erase-time reload flashes

- User confirmed idle autosave and standard highlights work, but physical-screen pan/pinch did not improve and erasing could flash twice. The original tests checked small, idealized pages and some scroll movement, not content remaining under fingers on a deeply scrolled page. A bounded passive observation confirmed real touch input, the current handler and no PDF++; a read-only allocation probe found 14 ink canvases using 491 MiB, 421 MiB offscreen. Observers were removed. The separate live erase buffer contained no transition evidence; the reload diagnosis below comes from the disposable reproduction, not that unavailable observation.
- Added three 14-page app regressions. Before the repair, combined pan/pinch missed its content anchor by 343 pixels, invisible overlays retained about 150 million pixels, and one short pinch started 11 clean-background rasters. PDF zoom now preserves the actual PDF point beneath the gesture center after PDF.js updates scale, rather than allowing its cached scroll location to discard same-frame pan. Ink canvases/covers are viewport-bounded, release offscreen bitmaps/tasks, and follow scrolling; delayed zoom scales the existing cover until the native bitmap changes instead of repeatedly rasterizing it. Late background completions cannot reattach evicted covers.
- The stronger erase pixel check then caught white paint and a scale reset from 1.8 to fit-width 0.7399 during autosave. Disposable stack capture traced native `onModify` into `onLoadFile`, PDF.js close/setDocument/open: skipping our explicit refresh did not stop Obsidian's filesystem watcher. The PDF adapter now guards the public `FileView.onLoadFile` hook only for disk bytes matching the latest verified own ink revision. Register that revision before atomic publication to cover watcher races, roll permissions back on failed publication, and restore the original handler on disposal. Different bytes, including an external rollback to older own ink bytes, still use the native loader; no watcher or vault setting is disabled.
- New failing-first app tests now pass their 8-pixel content-anchor bound, zero offscreen overlay pixels, at most one pinch-preview raster, painted blue content throughout erase/autosave, persisted deletion, unchanged document identity and unchanged scale. A unit regression additionally proves older/external revisions reload and the original hook is restored. Temporary stack instrumentation was removed; existing ink durability, highlight creation, selection, opacity and eraser checks remain intact.
- Final validation: `npm run build` exited 0 (lint, community lint, typecheck, README checks, 45 files / 472 unit tests, bundle); the three ink/PDF disposable specs passed 13/13. `npm run test:browser -- --reporter=dot --output=test-results/follow-up-browser` exited 1: 201/212 passed, with the same 11 HTML toolbar/cleanup/selected-region failures reproduced before these repairs in the previous entry; Backspace passed this run. No browser baselines/assertions were weakened. Synthetic/CDP hidden-desktop tests still do not establish physical-device success.
- Verified artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `8f5319df75fdc0321b8af27c5848b670819d84dbe50c00fb34344b98cae15d6f`, built after `2026-12-29T18:03:10.134Z`; fingerprint `HTML++ could not verify the saved ink before reloading the PDF:`. Reload HTML++ and repeat physical two-finger pan/pinch and erase. Both original checkouts remain uncommitted on `commons-adoption`; no commons runtime source, other consumer bundle, personal vault file, settings or links were changed by this follow-up. Full commons/inventory gates remain held for user verification.

## 2026-12-29 - PDF touch navigation, durable ink and visible highlights

- Shared `InkPointerController` now owns native TouchEvents as well as pointer events, preventing PDF.js from handling the same pan/pinch again, and applies the final throttled pinch sample before fingers lift. PDF and HTML share `createGestureZoomer`; PDF uses PDF.js `updateScale` with delayed drawing instead of repeatedly setting `currentScaleValue` and separately adjusting scroll.
- Both ink adapters now use `InkAutosave` with the existing HTML 1.6-second idle policy. PDF additions no longer depend on blur, copy-link or detach to reach disk; normal quit also awaits PDF ink flushes. The disk/reopen regression reads and validates the actual PDF bytes before shutdown, then opens those bytes in a fresh disposable Obsidian process. An abrupt kill before an in-flight/idle save finishes can still lose the newest stroke.
- The PDF eraser's clean cover used `annotationMode: 0`, hiding standard highlights along with ink. It now renders a cached, disposable in-memory PDF with only Ink annotations removed, preserving other annotation appearances; document reload invalidates that cover. The user's PDF is not stripped of ink. Covers follow their native wrapper's CSS size, and render transforms use the actual bitmap/viewport ratio while PDF.js delays rasterization, preventing white patches during pinch. Ink overlays also track page resizing.
- Added failing regressions for competing native touch handling, dropped final pinch samples, missing automatic PDF saves, and hidden highlight pixels. A stronger screenshot regression exposed the fixed-size cover/bitmap mismatch and now checks painted blue page content and bounded zoom increments throughout pinch in and out. Existing live-ink, opacity, selection and immediate eraser coverage remains.
- Validation: final `npm run build` exited 0 (lint, community lint, typecheck, README checks, 45 unit files / 471 tests, bundle); three ink-focused disposable Obsidian specs passed 10/10 against that bundle. Hidden-desktop tests disable background throttling and use synthetic PDFs/CDP touch/pen input, not a physical Surface. Full headless browser suite: 200/212 passed after switching three incomplete browser fixtures to the shared `MockApp`; 11 remaining toolbar/cleanup/selected-region failures reproduced with the pre-task HTML gesture/autosave adapters restored in temporary generated modules. The twelfth, Backspace in highlight mode, passed individually on both versions. No assertions/baselines were weakened; temporary comparison modules were removed. Real-device verification and the full commons/inventory gate remain pending.
- Verified artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `d36ae54756d5ce7d86a8e61264a3c16f387e1238e1456bfd20181b42d454cbc1`; fingerprint `HTML++ could not prepare the PDF ink background:`. Changes remain uncommitted on `commons-adoption`. Reload HTML++ for the user's PDF pan/pinch, idle-save/restart and standard-highlight check; no personal vault, settings or links were changed.

## 2026-12-28 - Link, mark, preview and edit PDF drawings and text boxes

- Extended PDF annotation actions with drawings, text boxes and other annotation types: geometric ink grouping into explicit `strokes=` links, one linked corner mark per drawing, stroke-only hit testing, drawing/text-box/generic toolbars, persistent/Shift stroke picking, inline FreeText editing, group deletion and grouped annotation sidebar rows, all reusing the shared commons geometry, preview/flash and direct-edit APIs.
- Fixed Main visual regressions found during testing: the selected-region overlay now appends inside the contained `body` so it shares Obsidian's popover stacking context and stays below hover previews (Playwright regression confirmed failing before the fix and passing after), and the toolbar overflow uses Obsidian's borderless horizontal `more-horizontal` dots instead of circled `circle-ellipsis`.
- Validation: `node scripts/inventory.mjs check all` passed all 14 projects; HTML++ full build passed lint, community review, typecheck, README tests, 43 files / 454 tests and bundle; the toolbar overflow icon unit test and selection-region layering Playwright test pass. Rebuilt `main.js` SHA-256 `557b799a1d67ccb8b212ccba22736aae3badc35f6ddebe1a1cc4d30ffa8b3f9e` (fingerprints include `more-horizontal` and `Select strokes`). Reload HTML++ in Obsidian to pick up the changes.

## 2026-12-24 - Linked-highlight preview no longer sticks after Escape

- Fixed the PDF-only "preview no longer pops up" regression: `previewMarkdownBacklink` kept the last hovered reference key in a leaf-level WeakMap after Escape/dismissal. In HTML, leaving the frame cleared it (which hid the bug); in PDF the pointer stayed inside the same highlight with Ctrl held, so every later hover returned early with no popover. The shared dedupe now stores the originating popover and clears when the popover hides/unloads or Escape dismisses it; a pending reference also expires after 2.5s so a declined hover can retry.
- Added `tests/obsidian-app/backlink-hover-parity.spec.ts` so the same dismiss/re-hover flow runs for both HTML and PDF linked highlights and requires identical results. It failed pre-fix on the PDF re-hover assertion (HTML passed) and passes with the fix. Updated `hover-preview.spec.ts`'s iframe selector to exclude the new `.hpp-html-thumbnail-clone` iframe so the existing HTML backlink hover test runs again.
- Validation: HTML++ full build passed (40 files / 443 tests; lint, community-review lint, typecheck, README tests, bundle); full browser suite 211/211 passed; targeted Obsidian specs `backlink-hover-parity` (1/1), `hover-preview` (3/4; pre-existing `ordinary HTML links reuse the existing snapshot tab` still fails), `pdf-annotation-link` (3/3) passed. Final `main.js` SHA-256 `ca593b7b0c4a05c1da7f7b97382971f13ee127351c01446906f071c474c88aa9`, rebuilt after the fix; the parity and preview app tests ran against this built artifact. Changes remain uncommitted on `commons-adoption`; the user still needs to reload HTML++ in Obsidian.

## 2026-12-24 - Compact backlinks/annotations pane and always-visible toolbar overflow

- Put Backlinks before Annotations in `annotation-sidebar.ts` and made the pane compact: reduced padding/gaps and interface font sizes, clamped labels to two lines, made the detail path single-line ellipsized (full path retained in its title), replaced the default button bubbles with transparent rows using strong `.hpp-annotation-sidebar button.hpp-annotation-jump/source` resets, and shrank the source action to a small inline `Open`/`Dismiss` link. Browser and Obsidian tests assert order, computed compact styles, wrapping, and the synthetic Obsidian button bubble reset.
- Extracted shared toolbar chrome in `annotation-toolbar.ts`: `createToolbarShell` builds the root, scrollable `.hpp-toolbar-scroll` control area, pinned `.hpp-toolbar-overflow` More button, and shared `TOOLBAR_FIT_LEVELS` fit loop; both HTML and PDF toolbars use it. The More button is outside the scroll area so it stays visible and clickable in narrow side-by-side panes even while secondary controls overflow. `createToolbarFit` hides Note/Area text labels, link-format label, linked marks, cleanup, history, zoom and sidebar groups as space requires. Shared menu helpers add displaced Undo/Redo, Zoom out/Fit width/Zoom in, linked marks and the annotations/backlinks item to both More menus; PDF keeps More available in PDF++ coexistence.
- The overflow control is distinct from Obsidian's vertical three-dot menu: shared `toolbarOverflowIcon` uses Lucide `circle-ellipsis` (with `menu` fallback), title "More actions", shared `hpp-toolbar-overflow` inset border style, and shared `toolbarActions` labels/icons. Toolbar parity tests check both formats use the same icon, pin More at 320px width with hidden labels/history/zoom, and expose identical shared displaced items in the same order. Sidebar parity checks Backlinks-first order and compact computed styles; existing sidebar drag test now targets the annotation row.
- Removed the misleading checkmarks from action-labelled Hide/Show overflow items: "Hide/Show linked highlight marks" and "Hide/Show annotations" now communicate action only, while state-named items ("Annotations and backlinks", "Edit infobar") retain their checked state. Added a browser regression for the shown-marks case.
- Validation: `npm run build` passed (40 files / 443 tests; lint, community-review lint, typecheck, README, bundle); full browser suite 210 passed plus the one note-pin hover test passed on serial rerun (parallel 30s timeout); targeted Obsidian specs `toolbar-parity` (3/3 incl narrow parity), `sidebar-parity`, `outline-parity` (3/3), `pdf-plus-coexistence` pass. Pre-existing `plugin.spec` drag test expects the old quote copy payload while the default copy preset has been "Link only" since Dec 4; selector was updated, payload remains preset-driven. Final `main.js` rebuilt and fingerprints verified (`circle-ellipsis`, `More actions`, `hpp-toolbar-scroll`, `HPP` annotation sidebar compact classes live in `styles.css`). Changes remain uncommitted on `commons-adoption`.

## 2026-12-24 - PDF thumbnail painted tint regression and toolbar right-group implementation

- Fixed invisible PDF selected-thumbnail selection tint and added the missing painted-result regression: the previous tests only asserted computed background/border values on `.thumbnail.selected` and missed that the background blended into the surrounding sidebar. Selection tint is now `color-mix(in srgb, var(--text-normal) 18%, transparent)` (neutral gray in light/dark themes, no border line) and the parity test screenshots the selected thumbnail, decodes PNG pixels, and requires the painted ring to be neutral gray and at least 25 luminance darker than the white page area; this failed before the stronger tint. Marker color assertions still require accent-tinted current indicators (outline rows and HTML thumbnail viewport) to match and have no line.
- Implemented the toolbar suggestions approved by the user (and removed the former expected-failure marker): both toolbars now share the same right-side token order `link-format, linked-marks, zoom-out, fit-width, zoom-in, more`; HTML More no longer contains Thumbnails/Table of contents; PDF gets shared Fit width plus a 3-dot overflow with PDF-only `Fit page`/`Actual size` and its native Display options leaf removed (restored on destroy); PDF has no Edit infobar/Annotations entries in overflow; PDF Copy/output control remains removed; allowed differences are still only PDF page input/count vs HTML cleanup scissors. Toolbar parity spec now passes as a normal test and the browser More-menu expectation was updated.
- Validation: HTML++ full build passed (39 files / 437 tests, lint/community-review/typecheck/README/bundle); outline parity spec 3/3, toolbar parity + copy-mode + native reveal app tests passed; full browser suite 211/211 passed; commons targeted checks passed (40 tests). Final `main.js` SHA-256 `366dc0f3c0d5d5468473516faaaf1fa68f8b6ead03ab6471ffbf763c58ba92f5`; `hpp-pdf-overflow` fingerprint verified (CSS marker vars live in `styles.css`). Changes remain uncommitted on `commons-adoption`; manual app reload/check remains.

## 2026-12-24 - Marker color spec, PDF outline follow, PDF copy control removed, toolbar parity pending

- Unified current/selection marker styling: shared current indicator background is now a single CSS variable (`--hpp-current-indicator-bg`: theme accent 15% tint, no border/outline/shadow) applied to both HTML/PDF outline active rows and the HTML thumbnail viewport; PDF native thumbnail selected pages use `--hpp-selection-indicator-bg` (theme gray hover tint) with transparent border color, no outline/shadow. Regression assertions in the disposable parity spec require matching computed accent backgrounds for PDF/HTML outline and HTML thumbnail markers, transparency/no line for all, and a distinct non-accent gray selection on PDF thumbnails.
- Fixed PDF outline current-heading tracking and scroll-follow: added position-aware `selectPdfOutlineNodeAtPosition` using page geometry and outline destination top offsets, async page-height cache, DOM PDF scroller position with 16px reference line, shared `createOutlineActiveTracker` for active changes/auto-reveal, and a scroll listener filtered to ignore outline-panel scrolling. Verified with a synthetic same-page-heading fixture and the real Yan PDF (S10.3 → S10.4 → S11.1 → back to S10.4); outline reveals the new active row when main view scrolls and does not auto-scroll when only the outline panel scrolls. HTML view also uses the shared tracker to reveal active rows on main scroll.
- Removed the PDF toolbar Copy/output-mode control and its toolbar-only plumbing; settings still control PDF link output mode. Updated unit/app tests and added `toolbar-parity.spec.ts`: one passing test verifies copy removal and the only allowed format differences (PDF page input/count vs HTML cleanup); one expected-fail test (`test.fail()`) encodes the pending toolbar right-group/3-dot-overflow parity requirements and currently fails as requested. No toolbar layout/zoom/overflow code was changed.
- Validation: HTML++ full build passed (39 files / 437 tests, lint/community-review/typecheck/README/bundle); outline parity 3/3 passed; toolbar parity and PDF++ coexistence passed (toolbar parity expected failure recorded); copy-mode and native reveal app tests passed; full browser suite 210 passed with one timing-sensitive highlight test failing only in the full run and passing alone on rerun. Commons targeted checks passed (40 tests). Final `main.js` SHA-256 `691cd68dd2efff1645e785d97e5371cceb9bf530fc241666438699b10bdbd521`; `hpp-current-indicator-bg` fingerprint verified. Changes remain uncommitted on `commons-adoption`; full commons/consumer sweep and manual app check remain.

## 2026-12-23 - Readable TOC panes and PDF-like HTML thumbnail scrolling

- Fixed narrow/deeply-indented TOC readability in shared HTML and repaired-PDF panels: the shared outline pane now defaults to 280px wide capped at 60% of its container (native PDF outline remains unchanged), while thumbnails keep the 140px sidebar width. Shared CSS variables `--hpp-sidebar-width` and `--hpp-thumbnail-width` now define the HTML/PDF sidebar and thumbnail widths; HTML thumbnail JS still uses the matching 114px constant.
- Fixed HTML thumbnail independent scrolling: added an explicit non-passive wheel handler on the thumbnail scroll container that scrolls only the thumbnail strip (with delta-mode normalization, manual-scroll timestamp update and `overscroll-behavior: contain`), and fixed programmatic auto-scroll event classification with a pending-target check so auto-follow is not confused with manual scrollbar/wheel interaction.
- Tests were updated first and confirmed failing: existing parity spec now requires TOC panel width >=240px and every label width >=120px for both PDF and HTML; a new parity test opens a many-page PDF thumbnail sidebar and a tall HTML snapshot, verifies thumbnail wheel scrolling changes only the thumbnail scroll position while the main view stays put, clicking a scrolled thumbnail navigates the main view, the viewport indicator stays visible/updated, and manual scrolling away from the indicator does not move the main view. Both pass after the fixes (native PDF reveal spec also passes).
- Validation: HTML++ full build passed (39 files / 437 tests, lint, community-review lint, typecheck, README tests, bundle); commons targeted checks passed (40 tests). Final `main.js` SHA-256 `9d41bdecf81c3bc6be9f895b6848fac06164d34ecbaf0553f3ce3379bc28b284`; `commons-outline-width` fingerprint verified. Changes remain uncommitted on `commons-adoption`; manual app reload/check remains for the user.

## 2026-12-23 - Hidden HTML headings excluded; shared HTML/PDF sidebar controller

- Fixed hidden headings appearing in the HTML TOC (`Related Content` on DiCorato): `extractHtmlOutline` now checks computed/ancestor visibility (display, visibility, opacity, content-visibility), `checkVisibility` when available, and rendered client rects so clipped 1px screen-reader-only headings are omitted while off-screen headings above/below the viewport remain included. Verified the real DiCorato snapshot now yields only its three visible headings and omits `Related Content`.
- DRY refactor across HTML and PDF views: added `commons/outline` selection helpers (`selectOutlineNode`, `firstOutlineNode`) used by both current-heading resolvers, and added `createOutlineSidebarController` which owns mutually exclusive Thumbnails/TOC state, last-view toggle behavior, menu options/menu creation/opening. HTML view and PDF installer now both use the controller via adapters, removing duplicated toggle/menu/active-view code; `buildHtmlOutline`/`currentHtmlOutlineNode`/`currentPdfOutlineNode` share the same selection primitives.
- Regressions added: commons unit tests for visibility filters (display/visibility/opacity/clipped rects) and sidebar-controller state/menu/selection behavior (40 targeted tests total); disposable app parity fixture now contains a clipped hidden heading that must not appear. Full HTML++ build passed (39 files / 437 tests), app parity spec passed, and DiCorato TOC probe passed. Final `main.js` SHA-256 `cd3e3c8df2bee19ec234b4320c60e1834789069e48209ae9756a1e49bcbd56ad`. Changes remain uncommitted on `commons-adoption`; manual app check remains for the user.

## 2026-12-23 - HTML thumbnail scrollbar and TOC heading separation

- Fixed the HTML thumbnail scrollbar jitter: pointer/drag handlers moved from the scroll container onto the thumbnail stage so native scrollbar interaction is no longer captured/hijacked by click-to-navigate; manual thumbnail scrolling now pauses indicator auto-follow for 500ms via a scroll listener while programmatic scroll updates are flagged separately.
- Matched native PDF outline row spacing in the shared TOC panel: rows now use 4px vertical padding, 2px bottom margin, 14px per-depth indentation, zero extra label padding, and aligned chevron/page badges, giving clearer separation between headings in both HTML and repaired/PDF panels.
- Regressions added to the disposable parity spec: clicking the thumbnail scroll area edge must not move the main snapshot scroll position; shared outline rows must have the native 4px/2px spacing in both PDF and HTML panels. Verified main content wheel scrolling stays monotonic with thumbnails open (probe values 400..2899 stable).
- Validation: HTML++ full build passed (39 files / 437 tests) and passed app parity spec; commons targeted checks passed (35 tests). Final `main.js` SHA-256 `583e8a917435d4d4ff7d69afd47ba8a6c4657d3cfaeb28143338c73b7f00f0a5`. Changes remain uncommitted on `commons-adoption`; manual app check remains for the user.

## 2026-12-23 - Remove themed button bubbles from shared TOC rows

- Fixed the white rounded "bubbles" around shared TOC labels (HTML and repaired PDF panels): Obsidian's themed `button:not(.clickable-icon)` background/border/shadow styles were winning over the single-class label rules. Shared panel CSS now uses panel-qualified button selectors with explicit resets for background/image, border, radius, shadow, margin and appearance, plus matching hover/active resets; toggle and spacer buttons receive the same reset.
- Added optional page badges to the shared outline model and PDF outline builder so repaired/inferred PDF TOCs display muted right-aligned page numbers like the native PDF outline; HTML outlines omit badges.
- Added a computed-style regression to the disposable parity spec requiring panel labels to have transparent background, no border, no box shadow and zero border radius (observed failing before the CSS fix). Full HTML++ build passed (39 files / 437 tests), app parity spec passed, commons targeted checks (typecheck, changed-source lint, 35 tests) passed. Final `main.js` SHA-256 `bf3193bd5de44f138c3bf0251ec5b1ba87275412e5e7d813156ea2e38d0a3623`. Changes remain uncommitted on `commons-adoption`; manual reload/check remains for the user.

## 2026-12-23 - HTML thumbnail clone viewport-unit fix

- Fixed the HTML thumbnail showing images but no text on `vh`-layout pages (DiCorato snapshot): the clone iframe is sized to the full document for a complete stripe, so CSS `vh`/`dvh`/`svh`/`lvh`/`vmin`/`vmax` units were resolving against the full document height instead of the real frame viewport and inflating responsive hero/header blocks. The sanitized clone now rewrites viewport units in cloned style elements and inline styles to the source frame's viewport dimensions, and clone rebuilds include viewport size in the cache key.
- Verified with the supplied DiCorato snapshot in a disposable copy: source document height 3539px vs clone 3586px (previously ~6443px article height), cloned text present throughout, image natural size loaded. Parity fixture now includes a `50vh` hero and asserts clone hero height matches source and clone/source document scroll heights match closely, in addition to text/image loading assertions.
- Validation: HTML++ full build passed (39 files / 437 tests), app parity spec passed, commons targeted checks passed (35 tests). Final `main.js` SHA-256 `3d66c8f88e4194d51f8b695677b01de313e0f6d74dc9a99aef669bc41620c36a`. Changes remain uncommitted on `commons-adoption`; manual app reload/check remains for the user.

## 2026-12-23 - Outline row/header sizing and HTML thumbnail clone fix

- Fixed overlapping/clipped outline rows in both HTML and PDF panels: shared panel CSS now overrides Obsidian's fixed-height button sizing (`height: auto`, `min-height: 0`, `display:block`, visible overflow, auto row height), resets the non-toggle spacer button, narrows indentation slightly, and stacks the panel title/source vertically so `Table of contents` and the source label fit the 140px sidebar. Repaired PDF source label shortened to `From PDF text`.
- Fixed the HTML thumbnail strip for image-heavy SingleFile snapshots: the scaled clone now uses a Blob URL (`allow-same-origin`, scripts still sandbox-blocked) instead of a huge `srcdoc`, is rebuilt only when the source document or its layout dimensions change (breaking the resize/refresh loop that revoked the iframe URL before it could load), and revokes old Blob URLs on rebuild/destroy. Verified with the supplied DiCorato snapshot in a disposable copy: clone styles/images loaded (image naturalWidth 1367), viewport indicator and click navigation work.
- Regression coverage added to the disposable parity spec: every outline label must fit inside its row in both PDF and HTML panels, and the HTML thumbnail clone must load its text and embedded image. Full HTML++ build passed (39 files / 437 tests), full browser suite 211/211, app parity spec passed, commons targeted checks (typecheck, changed-source lint, 35 tests) passed. Final `main.js` SHA-256 `c9af7613a596c35ef8d182d314d01b5e867f4c75cd3625da7d5276d2bc19081f`; `hpp-html-thumbnails` fingerprint verified. Changes remain uncommitted on `commons-adoption`; full commons/consumer sweep and manual app check remain for the user.

## 2026-12-23 - Sidebar control/thumbnail parity correction

- Corrected the shared outline control after review: both formats expose the same `Thumbnails` + combined `Table of contents` menu (no separate Reveal item). Opening Table of contents now also reveals the current entry: native PDF uses `revealPdfOutlinePage`, repaired PDF and HTML use the shared panel's `revealActive`. The shared outline panel width now matches the PDF sidebar (`140px`), and `revealActive` scrolls the panel body reliably.
- Added HTML's sidebar-options and toggle-sidebar controls on the left with the same `layout-list` / `chevron-down` icons, `clickable-icon` class, group styling and labels as the native PDF controls. HTML now has a `Thumbnails` pane: a same-width (`140px` sidebar / `114px` stripe) scaled live sanitized clone of the snapshot with a scroll-synced draggable viewport indicator and click navigation, mutually exclusive with the HTML table of contents. PDF native sidebar controls were moved to the toolbar's left side, and its toggle/navigation behavior was aligned with the HTML pane toggles.
- Tests were updated first and observed failing before the fixes: shared menu parity (exact item/icon/checked state), disposable app parity now checks left-side icons/order/class parity, identical menus, HTML thumbnail width/clone/indicator/navigation, Toggle sidebar behavior, combined TOC-open-reveal on scrolled HTML and repaired PDF, and the existing native PDF reveal test now opens via Table of contents. Full HTML++ build passed (39 files / 437 tests), full browser suite 211/211, disposable parity + native reveal specs passed; commons targeted checks (typecheck, changed-source lint, 35 tests) passed. Final `main.js` SHA-256 `92191bc3fd339138ec30c5eb4c2fcc090b835ac10ef685aac6eb29515965bd30`; fingerprints `hpp-html-thumbnails` and `Sidebar options` verified. Changes remain uncommitted on `commons-adoption`; full commons/consumer sweep and manual app check remain for the user.

## 2026-12-23 - Shared HTML/PDF outline controls; repaired PDF hierarchy

- HTML snapshots now have a sidebar-options control (visible when the toolbar has room and also available in More at narrow widths) with Table of contents and Reveal section in table of contents. Its outline renders in the shared commons panel from the rendered snapshot DOM, using heading element references so duplicate/missing ids never matter.
- PDFs with good embedded bookmarks keep the native TOC sidebar and existing reveal/link-output behavior. Flat or incomplete embedded outlines (for example the supplied Yan supplement-merged PDF) are repaired with `commons/pdf` and shown in the same shared panel with a source label; supplement numbering is grouped and missing main sections are inferred conservatively. Thumbnails remains native; repaired rows retain Output link context actions.
- Validation: full `npm run build` passed normal + community-review lint, typecheck, README tests, 39 unit files / 437 tests and bundle; full browser suite passed 211/211. New `outline-parity.spec.ts` passed in the disposable Obsidian harness, comparing HTML and repaired-PDF canonical rows, menu actions/checkmarks and click navigation. The real supplied Yan PDF was inspected in a disposable copy; Runge-style good outlines stay on the native path. Commons targeted checks passed (35 tests); full commons/consumer gates remain held for user verification.
- Verified artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256 `081d508acf68b9848a9e17565c2220f67e2f2af58b1af55a6a8d96d6229b0953`; fingerprints `Rehabilitated hierarchy from PDF text` and `Reveal section in table of contents` verified. Changes are uncommitted on `commons-adoption` in HTML++ and commons; no commit, push, tag, vault relink, settings change or personal note/PDF write was made.

## 2026-12-23 - Preview zoom keeps every linked target centered

- Fixed the preview zoom parity defect: PDF previews recentered with stale geometry before the zoomed PDF layout rendered, so the linked highlight moved off-center after the first zoom. Commons now recenters after the rendered page/text layer, treats search links as their selected match, and stabilizes initial page/offset anchors. HTML preview zoom force-centers every measured target and centers narrow zoomed-out pages; HTML note links now target the shadow note panel instead of the zero-size host, so they scroll and outline like other targets.
- Tests first and now green: new `preview-zoom-targets.spec.ts` covers PDF annotation, selection, rect, page, offset and search plus HTML highlight, quote and note through zoom in, zoom out, reset and negative zoom, asserting centered targets (and stable page/offset anchors). Existing `preview-zoom.spec.ts` now asserts centering through zoom, wheel zoom and reset; new commons unit coverage models delayed PDF layout before recentering. Pre-fix failures were verified before the fix.
- Validation with final bundles: commons full check 82 files / 1,057 tests; all inventory consumer checks passed; HTML++ full build passed 38 files / 434 tests and the final browser suite passed 211 tests (an initial animation-threshold flake passed on rerun). App gate: `preview-zoom.spec.ts` + `preview-zoom-targets.spec.ts` 7/7; stock search preview cases 4/4; synthetic PDF preview types 2/2; existing real-document cases remain excluded by decision.
- Final verified artifacts: HTML++ `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256 `641665ca9b50265453dce635b4930774f19d3930ba88b7db649a7694ea5c3568`; Steady Links `C:\Users\scott\repos\obsidian-steady-links\main.js` SHA-256 `db35911e8d08cffd4580693e6dc78d39a2f1b5be38a18eca0dcabccacfbdce2e`. Changes remain uncommitted; no tags, commits, pushes, vault relinks, settings changes or personal note/PDF writes were made.

## 2026-12-22 - Stage 13.7 integration gates green

- Full `npm run build` passes: normal lint, community-review lint (zero findings), typecheck, README tests, 38 unit-test files / 434 tests, and the production bundle. The full browser suite passed 211 tests.
- Commons full `npm run check` passed: 82 files, 1,056 tests. `node scripts/inventory.mjs check all` passed all 14 inventory entries, including Incremental Search's mock update and every required consumer check/build.
- Updated stale disposable app expectations for the shared PDF note autosave card/pin UI: multiview refresh, PDF++ coexistence, toolbar read-only notices, painted crop scope, extra Settings window closure, exact upstream PDF.js `injectLinkAnnotations` console noise, and selection-flash timing at 95% of the actual duration. `pdf-note-link.spec.ts` now runs five scenarios including updated Steady Links loaded before and after HTML++. `openReviewPdf` disables left-group routing to test tab reuse; `highlight-left-group.spec.ts` covers the enabled path.
- Validation on final source and bundle: modified app specs 33/33 (area parity/resize, toolbar review, multiview, PDF++ coexistence); `pdf-note-link.spec.ts` 5/5; selection click-navigation 2/2. Affected note/square/undo, area/rect/highlight and preview specs passed earlier in this gate; the two real-document cases remain excluded by the recorded decision.
- Final verified artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `a5de3e903fea9c0c274a053dd970f12c5d326621f92108f40aa85a1f9494d613`. It includes the clearer disabled-editing notices for deleting a PDF highlight and adding a PDF note. Steady Links artifact remains SHA-256 `1942f8dd9344aec4e0aabff34bf1fd7c4b93f32ee3628a49cb7372272fe5f398`.
- Manual checks still remain in the user's app for the HTML-style PDF notes, PDF note cards/copied links, and shared area size controls; one real PDF area capture and paste without freezing was already accepted. No tags, commits, pushes, vault relinks, settings changes, or personal note/PDF writes were made.

## 2026-12-22 - Real PDF paste accepted; integration gates

- After restarting normally, the user confirmed that one real PDF area capture and paste worked without freezing. A read-only probe found one rendered crop, zero native PDF page nodes, and HTML++ loaded; the loopback debugger was no longer listening. This is one successful real operation, not a guarantee for every document.
- Commons full check passed 82 files / 1,056 tests. Eleven required consumer builds passed; Incremental Search needed its local Obsidian test mock to provide `MarkdownRenderChild`. Shared DOM iteration and array indexing were adjusted for older consumer TypeScript library targets.
- HTML++ full build stopped at existing community-lint findings (13 errors, three warnings). Typecheck passed; its separate full unit suite passed 432 of 434 tests. The pre-existing pop-out source scanner misidentifies text inside strings, and an annotation-patch test bundle cannot resolve `obsidian`. Full browser discovery is also blocked by that unresolved test-bundle import. Five focused HTML embed browser tests passed; the browser mock now re-exports `loadPdfJs` for the shared PDF import.
- Ten disposable crop/resize cases passed on the final source and bundles, with and without PDF++, including both Markdown modes. The earlier 26 preview cases passed before equivalent compatibility edits. Tests used a synthetic vault and disabled background throttling.
- Final verified HTML++ artifact `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256 `a72b3768f3c1bec54b792540b957ac07f3ac5bf487af21269f3d9c1196268f7d`. The user tested the preceding build `ff393178d1afd116359bda173a2860211110a1250ca68d1718d8fe7ebeaace82`; the final rebuild only adds equivalent DOM iteration and array-index compatibility changes. Steady Links artifact remains `1942f8dd9344aec4e0aabff34bf1fd7c4b93f32ee3628a49cb7372272fe5f398`.
- Commons, HTML++, and Incremental Search have uncommitted task changes on `commons-adoption`. No tags, commits, pushes, vault relinks, settings changes, or personal note/PDF writes were made by the agent.

## 2026-12-22 - Dense PDF figure freeze; Main acceptance pending

- Real paste sampling found the renderer repeatedly inside commons figure clustering, called by PDF note layout; the reported crop had already appeared. A page contained 1,807,782 operators and 89,665 candidate vector paths, and an invisible PDF view was also scanning pages.
- Tests first exposed a 2,751 ms UI-timer delay for 10,000 dense paths and a hidden view scanning its page. HTML++ now uses the async commons detector and skips zero-sized viewports while retaining resize observation; becoming visible resumes scanning. Commons groups exact connected paths and yields through the owning window.
- Focused HTML++ PDF-note tests passed 12 cases; commons figure tests passed 13, including 1.8 million synthetic operators, 90,000 paths, pairwise connectivity and extreme coordinates. Normal changed-file lint and typechecks passed; community lint on `pdf-notes.ts` reports five findings identical to HEAD. A standalone stress run completed in 605 ms with a 40 ms maximum timer gap; this synthetic evidence does not establish real-app acceptance.
- All 26 selected disposable PDF preview/crop cases passed, including PDF++ and both shared-service owners. They use a separate synthetic vault and disable background timer throttling; two real-document cases were excluded. Existing SingleFile evidence remains unchanged; full commons/consumer gates are deferred until user verification or request.
- Verified HTML++ artifact `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256 `ff393178d1afd116359bda173a2860211110a1250ca68d1718d8fe7ebeaace82`; Steady Links `C:\Users\scott\repos\obsidian-steady-links\main.js` SHA-256 `1942f8dd9344aec4e0aabff34bf1fd7c4b93f32ee3628a49cb7372272fe5f398`.
- Restart Obsidian normally to load both bundles and remove the temporary loopback debugger, then repeat one real PDF area capture and paste. The real freeze remains unverified. No personal note/PDF writes, vault relinks, settings changes, commits, pushes or tags occurred.

## 2026-12-22 - Direct PDF crop rendering; Main acceptance pending

- Main showed a correct crop with 14 hidden native PDF pages and two native rasters. The user clarified that returning to the full PDF was focus switching to its tab, not crop regression. The hidden work is real; its role in the reported freeze remains unproved.
- Tests first exposed the hidden 14-page construction and factory bypass failure. Commons now intercepts stock rectangle embeds before the native viewer is constructed, renders the requested PDF page/crop using Obsidian's PDF.js and vault APIs, releases the document, refreshes on file change and cleans up on unload. Ordinary embeds and PDF++ keep their own renderers. Double-clicking either PDF or HTML crop opens its source, including the PDF page.
- A forced Reading-view redraw exposed lost keyboard resizing between key-down and key-up; the shared control now saves on key-down and has paired PDF/HTML regression coverage. A separate PDF++ menu-test race selected the second crop while the first was rerendering; the test waits for the intended painted crop instead.
- Focused validation passed: commons changed-source normal/community lint, typecheck and 170 unit tests; HTML++ typecheck and two README tests. Required preview cases passed 26/26 before the subsequent resize-key-only change. The final area batch passed 31/32; its PDF++ double-click case hit the known intermittent PDF.js `injectLinkAnnotations` error, then passed three isolated runs. The PDF++ resize/menu case passed five consecutive runs. The batch is not claimed green.
- The 14-page and padded 23 MiB synthetic capture/paste tests assert crop pixels, timing and no native viewer; neither reproduces the real PDF's complexity or native Windows clipboard. Actual responsiveness remains unverified. Existing SingleFile editor round-trip evidence and saved-format coverage remain applicable.
- Verified final artifacts: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256 `b3cb81b7575f2834769e61b56d734e6d544ba90a1971772976b73d459da67296`; `C:\Users\scott\repos\obsidian-steady-links\main.js` SHA-256 `1942f8dd9344aec4e0aabff34bf1fd7c4b93f32ee3628a49cb7372272fe5f398`.
- Next: restart Obsidian when safe for open views, then repeat one real PDF area paste and inspect the resulting note. A single-plugin reload may leave the other owner's old shared service active. Full commons/consumer gates remain deferred until user verification or request. No Main writes/reloads, vault-link or settings changes, installs, commits, pushes or tags occurred.

## 2026-12-21 - Markdown area resizing; Main acceptance pending

- Both PDF and HTML Markdown crops now use shared commons sizing and controls. Native width aliases retain PDF++ compatibility; drag the native-derived hover corner, use focused-handle arrows (10 px; Shift 50), Home/Fit, Enter/exact width, or right-click presets. `HTML++: Resize area embed` is available with the editor cursor in an area link and can receive an Obsidian hotkey.
- Only the selected note occurrence changes. HTML capture-layout width, rectangle geometry, saved HTML, PDF annotations and SingleFile metadata are unchanged. Editor resizing supports undo; Reading-view rerenders preserve handle focus. Source renderers and observers are cleaned up with their owning component.
- Paired tests cover both Markdown modes with/without PDF++ 0.40.31, duplicate occurrences, real drag/cancellation, keyboard/dialog/command/menu/Fit, responsive geometry, unchanged HTML bytes and native grip pixels in light/dark at 1280/900 px. PDF++ retains its crop renderer. Screenshot review also found/fixed inherited HTML rounding; a regression first failed on its 8 px radius.
- Focused validation: commons 167 unit cases; HTML++ 38 unit cases; changed-source normal lint/typecheck and area-view community lint; 13 headless browser cases. A 53-case disposable run passed 52, with a browser-connection interruption in one existing PDF preview case; that exact case passed separately. After the final HTML-only corner fix, all 19 area/parity/sizing cases passed again. Main community-review baseline/current still match at three errors/two warnings; no full gate is claimed.
- This supersedes older artifact hashes below. Verified `C:\Users\scott\repos\obsidian-html-plus-plus\main.js` SHA-256: `0c275e8e64031784bc26f92fa84870e58fad28255e466f3906d5ae51904fd9dd`; rebuilt Steady Links: `3f55d47c91e6dcd758d1bda8f858cc75e9323c124d8f7a72f4181423ae4c02cb`. User restart/recheck of Main remains required; no real-session freeze resolution is claimed. Full commons/required-consumer checks remain deferred until user verification/request.
- No Main writes/reload, vault-link changes, installs, commits, pushes or tags. Commons, HTML++ and Steady Links remain on `commons-adoption`; Steady Links has no tracked changes.

## 2026-12-21 - Rectangle parity repair; real-session acceptance pending

- This supersedes earlier rectangle artifact/test claims. The prior tests missed real Live Preview failure and PDF/HTML drift. Main showed 14 native PDF pages and no crop canvas for a valid combined rectangle link. An installer-ownership theory did not reproduce; missing takeover of existing indexed embeds did.
- Tests-first repairs cover clean original crop pixels (including an opaque PDF annotation appearance and an HTML highlight over the crop), Reading view and Live Preview at two widths, crop-sized PDF rendering, existing/reused widgets, synthetic paste with persisted-byte checks, matching Area placement/drag colors, empty HTML targets, saved borders, and action dismissal. The paste test does not measure native Windows clipboard latency.
- Shared commons now adopts existing embeds and disables PDF annotation appearances while rasterizing only the crop-sized surface. HTML++ shares drag styling and PDF palette lookup; Area follows Note in both toolbars. HTML capture accepts generic/empty targets; saved borders retain the chosen color. Escape, outside clicks and tool changes dismiss actions without breaking copy preset menus. Markdown HTML crops fit available width, have no added frame/button, and suppress annotation paint; double-click opens the source.
- Focused validation passed: commons ESLint/typecheck plus 129 unit tests; area/view normal and community ESLint, HTML++ typecheck plus 38 unit tests; 19 final disposable area/crop cases; 13 headless toolbar/embed browser cases. Reuse the 29 unaffected PDF Square/required-preview cases from the earlier app batch; its separate area-menu failure is fixed and passing in the final run. Commands and input identities are in session state.
- Community review of `src/main.ts` is NOT green: baseline/current JSON reports have identical three errors and two warnings (two unbound methods, one unsafe return, two unused variables). Normal lint passed; unrelated baseline code was not changed. No full build/check or full browser-suite pass is claimed.
- Production HTML++ artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `e1c58b6f881d9e532d1e924d28e8957315e69984f50a0dc3232248ec869d785f`. Steady Links was also rebuilt for shared-service startup order: `C:\Users\scott\repos\obsidian-steady-links\main.js`, SHA-256 `3664711848212216de26baaa11ee9f46492d880c297557a3f12c1267a0b391a8`. Build timestamps/fingerprints and loaded disposable artifact identity were verified.
- Saved area metadata is unchanged and retains actual SingleFile MV3 1.48.0 editor note/highlight round-trip evidence and stock saved-fixture coverage. Legacy PDF Square border deletion/undo remains covered; old rectangle-link compatibility is not required.
- Required user action: restart Obsidian, or fully unload/reload both HTML++ and Steady Links, then check the actual Main PDF paste and HTML rectangle workflow. Real-session freeze resolution remains unverified. Full commons/required-consumer gates are held until user verification or request. No personal PDF/note writes, plugin reload, vault-link changes, commits, pushes or tags occurred. Original HTML++, commons and Steady Links checkouts remain on `commons-adoption`; Steady Links has no tracked changes.

## 2026-12-21 - Published checkpoint; cold PDF image-copy freeze remains open

The user explicitly paused this incomplete stage to continue in a new session. This entry supersedes older pending pin-acceptance, artifact and next-reproduction instructions below.

### Publication and completed work

- Both original checkouts are on `commons-adoption`. Source checkpoints were committed and pushed before this handoff: HTML++ `477198b18531e2322d748902ab284a33fb6e55dc`; commons `a635bd91bca3a453e6fe4fa8d527134a50f766d7`. This also published the earlier related PDF/note commits that were ahead of origin. Both source tips were verified remotely, with clean worktrees before this documentation update. No tags, release, default-branch changes, hook bypasses or attribution overrides.
- **User accepted all pin behavior.** Keep persistent offscreen arrows, the same object-type icon plus arrow badge, click-to-reveal/flash and proportional long-document grouping. Each direction's hard one-third cap includes its group control; preserve current-view pins and keep the nearest offscreen anchors individual. Actual CSS visibility, native SVGs, group choice/navigation and pixel changes are tested. Do not change accepted pins while debugging copying.
- PDF image actions now find vector/mixed figures through commons, wait for cold geometry, choose the actual rendered page canvas, reject unrendered crops and cap output at 4096 pixels per side. Copy image and Add note work, including saved image-note anchors. Pending paragraph-column/citation, drag/reanchor, menu/hover and selection-picker changes from the interrupted work were preserved, tested as recorded below and published.
- Latest verified runtime artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`; SHA-256 `642bfeaa5f84f7cd45134400e03b7ba04fa869244d47a28fef1c91098f1a4ab6`; build start `1797893595721`, mtime `2026-12-21T22:53:18.635Z`. Fingerprints: `watch.end`, `clipboard.begin`, `hpp-note-pin-group`. CSS SHA-256 remains `52ccd72138b0341aca6ca614a5ebb9f63a3c45088a699b6906da0c2659f03e59`.

### Remaining failure and what the evidence does not prove

- User report: the first right-click Copy image of the supplied `Runge25LaboratoryMiceEngrafted.pdf` figure after starting Obsidian can freeze keyboard/mouse input for roughly 30 seconds, then recover with a correct clipboard image. Later copies, including the same figure, work. **There is no established root cause or fix.**
- Original retained real-session traces (UTC): renderer startup `22:22:10.694`; copies at `22:22:24.502` and `22:23:41.606` finished in 77/78 ms, with maximum visible renderer timer gaps of 115/130 ms during the original five-second sampling window. Drawing took 1-3 ms; PNG encoding and the clipboard call completed quickly. Both crops were 1398x1323 pixels / 483420 PNG bytes. The user confirmed the first copy froze in that same session.
- A renderer timer can continue while native window/input handling stalls, and five seconds cannot exclude a later renderer stall. Do not infer the freeze is fixed, blame the clipboard implementation, or blame other plugins from these timings alone.
- One user-driven genuine restart changed the main PID from 31608 to 7928. That first copy did **not** freeze: renderer startup `22:40:58.507`, copy `22:41:32.729` (34.222 seconds later), completion 143 ms, maximum five-second timer gap 258 ms. The earlier first copy began 13.808 seconds after renderer startup. Startup timing is a competing explanation, not a proven cause; no copy-code fix preceded this successful attempt.
- To observe beyond five seconds, the final source edit only extends `PdfNotesController.imageCopyDiagnostics` sampling to 60 seconds and appends `watch.end`. It retains at most eight content-free operations per controller, with owner-window timers cleared on disposal/next copy. Diagnostics are temporary and must be removed after the cause is established, or retained only by agreement.
- A separate Windows observer was tested against an owned, message-only window's known busy loop. It samples native WM_NULL responsiveness, CPU, memory, threads, priority and clipboard owner/open-window PIDs; it never reads clipboard contents. Targeting is restricted to the same user's default-profile Obsidian process tree, excluding disposable profiles. It tolerates overlapping old/new processes during restart.
- The first observer stopped on that restart overlap and missed the successful cold copy. The corrected four-minute run ended normally at `22:58:37.591`, with 87 responsive native-window samples and no native stall. After the new main PID 58664 appeared at `22:55:36`, the clipboard sequence stayed 8229 and owner PID stayed zero. **No image copy was confirmed in that window:** the user's result form and subsequent diagnostic retrieval were interrupted. Do not treat this as a passed reproduction or assume whether the user copied afterward.
- Observed host metadata: Electron 43.8.4, Chromium 150.0.7871.250; Electron `app.getVersion()` returned 1.15.0.

### Resume with one discriminating observation

1. Read each checkout's current instructions and verify `commons-adoption`; do not recreate checkouts or relink vaults. Load the Obsidian CLI skill before live diagnostics. Agents do not reload Main or automate personal-vault regressions.
2. **Before any reload/restart, preserve existing in-memory copy diagnostics from Main if it is already open.** The final attempted retrieval was interrupted, so the latest 60-second records and loaded fingerprint are unknown. CLI commands can launch a closed app; do not start Main merely to probe it.
3. Use the bounded read-only probe below. It returns metadata and at most three copies from each of four controllers, not note/PDF text. `require("obsidian")` does not work in CLI eval; the Electron remote PID lookup does.

```bash
Obsidian.com vault=Main eval 'code=(() => {const p=app.plugins.plugins["html-plus-plus"];if(!p)return JSON.stringify({error:"HTML++ is not loaded"});const all=[...p.pdfNotes.values(),...Array.from(p.pdfReadOnlyNotes.values(),entry=>entry.notes)];return JSON.stringify({rendererStarted:new Date(performance.timeOrigin).toISOString(),mainPid:require("electron").remote.process.pid,controllers:all.length,copies:all.slice(0,4).map(n=>({minuteWatchLoaded:n.copyImage.toString().includes("watch.end"),records:n.imageCopyDiagnostics?.slice(-3)}))});})()'
```

4. Compare the actual failing copy with renderer and native-window response over the full relevant interval. If another cold attempt is necessary, first make the observer ready and allow enough time for the user to restart/copy; the last short observation window missed the operation. Do not repeat speculative fixes or request repeated restarts without a distinguishing measurement.
5. Once the observed condition is understood, build a focused functional regression that fails before the fix and asserts responsiveness plus decoded clipboard pixels at the actual boundary. Current app tests intercept native clipboard writes; they cannot prove OS clipboard latency. Use isolated synthetic/disposable data for automated repros, not Main; the supplied PDF is only read/copied into the disposable vault.
6. Preserve accepted pins, implement the targeted fix, bundle/fingerprint, run affected focused checks and document remaining real-app evidence. Full commons/consumer gates still require the user's stage-gate request. Do not call this stage complete yet.

Machine-local evidence is retained under `C:\Users\scott\.copilot\session-state\c1008478-90dd-4917-adb4-696d73eedb11\files`: `copy-watchdog.cs`, `copy-watchdog.exe`, `cold-copy-native-watch.jsonl` and `cold-copy-native-watch-2.jsonl`. Read these outside-workspace files through the direct POSIX shell, not workspace file tools. The observer has ended; the temporary `.copy-watchdog.cs` was removed from commons before committing. A new machine will not have this local evidence.

### Validation and still-open gates

- After the final 60-second diagnostic edit: `npx vitest run tests/pdf-notes.test.ts` (10 passed), `npm run typecheck`, `npx eslint src/view/pdf-notes.ts`, `npm run bundle` and `npm run verify -- watch.end` all exited zero; mtime/hash/fingerprints were checked. This is a successful production bundle, **not** a passed full `npm run build`.
- Reused unchanged accepted-pin evidence: 75 focused tests (73 unit + two README); 14 selected browser cases; four selected native app cases, plus the supplied-PDF figure case. Earlier focused commons evidence: 18 text-block/guardrail tests, typecheck and changed-source lint. Earlier full/preview results below are historical, not a new whole-stage pass.
- Full build, full browser, full commons and required consumer gates remain deferred. The additional native PDF note-color case intermittently reports `#injectLinkAnnotations: Error: render method must be called before injectLinkAnnotations`; community-review lint has documented existing findings. Neither is claimed fixed or bypassed.
- Publication reused these results; no application checks or rebuild are needed for this handoff-only update. No dependency installs, Main note writes, agent-triggered Main reloads, vault-link/settings changes or speculative clipboard algorithm replacement were made during this investigation.

## 2026-12-21 - Persistent offscreen arrows; real clipboard stall needs timings

- Follow-up requirements are implemented in shared note chrome for both adapters: keep the same object icon on/off screen (note, image, highlighter), with a separate directional badge. Mixed-type groups use a stack icon; homogeneous groups keep their type icon. Group menus retain each member's type icon.
- Long-document grouping starts when either vertical direction exceeds one-third of available slots or would crowd current-view pins. Both directions are capped at one-third including their group controls. After reserving current-view pins and controls, scale the individual offscreen budgets together according to the above/below populations, round by largest remainder, and retain the nearest anchors as individual pins. Current-view pins are never grouped; if they alone overflow, scrolling remains available. Viewports shorter than three slots fall back to scrolling rather than losing access.
- Added regressions for icon retention, grouping thresholds, crowding, proportional allocation (including 1250 offscreen notes), nearest-pin selection, existing current-view overflow and stable group DOM on repeated layout. The missing groups and replaced type icons were verified expected pre-fix failures. HTML long-document tests cover light/normal and dark/narrow layouts; a real PDF test verifies group caps/counts, current pins, native chooser selection and navigation. The rendered PDF gutter screenshot was inspected.
- Screenshot review exposed a CSS specificity error: the button's display rule overrode `[hidden]`, so grouped-away pins still painted. Verified that exact pre-fix visibility failure, moved the stronger hidden rule after the button rules, and added actual hidden/visible-count assertions in both browser and native tests.
- Native group controls must also retain their type/arrow SVGs and fully intersect the viewport before screenshot capture or auto-scrolling clicks. The native test runs at 960px; at an emulated 640px, the gutter was at x=664 outside the viewport, so that narrower native layout is not claimed verified. The standalone dark fixture covers 320px.
- Supersedes the hover-only interpretation below. The user explicitly wants arrows whenever an anchor is offscreen, without hovering, and a click must scroll to that anchor. Removed the hover guards in HTML and PDF; hover/focus anchor outlines retain their existing behavior. Read-only Main inspection confirmed it had loaded the previous code, so this disagreement was not a stale bundle.
- Changed the browser and real-app regressions to require arrows before any hover. Verified the expected pre-fix failure on the missing direction attribute. Final focused checks: 73 unit tests plus two README tests, 14 browser cases, four selected app cases (paragraph/highlight HTML/PDF arrows/navigation, long-PDF grouping/navigation, synthetic figure actions), plus the figure action case on a disposable copy of the supplied Runge PDF. Typecheck and normal changed-source lint pass. The final JavaScript hash is unchanged after a comment-only rebuild; the final CSS SHA-256 is `52ccd72138b0341aca6ca614a5ebb9f63a3c45088a699b6906da0c2659f03e59`.
- The user confirmed both PDF image-menu actions work but copying then stalls Obsidian until it recovers. This is NOT fixed or explained by the intercepted-clipboard app test. Do not equate that test's pass with native Windows clipboard responsiveness.
- Added temporary, bounded `PdfNotesController.imageCopyDiagnostics`: at most eight operations, drawing/PNG/clipboard stage durations, source/output dimensions, PNG size, and the maximum visible-window task gap during five seconds after starting a copy. It contains no PDF/note content or filenames. Its owner-window timer is cleared on disposal. Remove these diagnostics after the actual stall is located.
- Next: the user reloads HTML++, checks a persistent arrow/click, then copies one PDF image and lets the stall recover without another reload. Read the diagnostics through Main's authorized read-only CLI (`app.plugins.plugins["html-plus-plus"].pdfNotes`, and any `pdfReadOnlyNotes` controller); no logs need to be pasted. Distinguish slow drawing/encoding from clipboard completion and a blocked visible renderer before choosing a freeze fix.
- Verified artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `794daaef63dff5a92bc4dd13c8d138c87854154337d4f57a1cec25910e585448`, fingerprints `clipboard.begin` and `hpp-note-pin-group`. Full gates remain deferred until user acceptance; earlier intermittent PDF.js note-color errors and community-review lint findings are not claimed fixed. No commit/push or Main writes/reload.

## 2026-12-21 - Interrupted note-pin and PDF image fixes: stronger regressions

- Preserved the interrupted changes. Restored hover-only directional icons in both adapters; the interrupted always-arrow change broke nine existing hover regressions. Arrow clicks still reveal and flash their anchor before opening the note.
- The real-app arrow test now saves and reopens paragraph and highlight-linked notes, checks the normal icon before hover, checks the actual Lucide arrow SVG and changed screenshot pixels after hover, and verifies scrolling plus an active anchor flash after clicking. The original new test checked only unlinked, freshly created notes and direction metadata.
- PDF image copy uses the main page canvas, rejects unrendered geometry, and scales the output to at most 4096 pixels per side before drawing/encoding. Three focused clipboard tests demonstrably fail with the old canvas-selection/size/geometry behavior and pass with these protections. The disposable figure test decodes copied PNG pixels, checks dimensions, then creates and saves an image-anchored note; it also passes against a temporary copy of the supplied Runge PDF. Clipboard writes are intercepted in that isolated profile, not written to the user's clipboard.
- Repaired missing ResizeObserver stubs in the existing main/PDF-menu unit fixtures and replaced the obsolete toolbar expectation that PDF note placement was unimplemented with the actual direct-editing refusal.
- Verified: 63 focused plugin unit tests, 18 commons geometry/guardrail tests, 10 HTML hover browser tests, all 10 note-parity app cases and all 26 required preview app cases; plugin/commons typechecks and normal changed-source lint passed. Two PDF note-link app cases pass. The additional note-color app case intermittently logs PDF.js `injectLinkAnnotations` before its context menu is opened; that case remains red, and its temporary diagnostics were removed. The combined 39-case app command exceeded its 300-second shell limit after printing 38 passes and that failure; it is not a green aggregate run.
- Community-review lint still reports the previously documented source issues (unbound callbacks, dynamic style elements, floating promise and related findings). Full build/browser/commons/consumer gates were not run before user acceptance; no lint rules were weakened.
- Read-only Main inspection showed an older loaded implementation (no new image-copy protections). No Main reload, note edits or settings/link changes were performed. Reload HTML++ and recheck arrow hover/clicks and both PDF image-menu actions before claiming the user's outcome fixed.
- Verified production artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `ecaa2a986cacbb6f53d40195bec62bf3e45b62b1bca814f5b787b05a50c2a02e`. Both checkouts remain on `commons-adoption`, with uncommitted changes; no commit, tag or push.

## 2026-12-21 — Vector figures, off-screen pin navigation and settings text

- `commons/pdf` now exports `findPdfFigureBlocks`: painted images plus grid-clustered `constructPath` vector graphics (25pt gap, 30x24 minimum, full-page backgrounds and annotation paths excluded). PDF page blocks use it with the page box, so vector/mixed figures like Runge page 3 are recognized as image targets; right-clicking the supplied PDF figure now offers Copy image and Add note, and synthetic vector-path tests cover the clustering.
- Clicking an off-screen pin showing an arrow now scrolls the anchor into view and flashes it like pin hover: HTML reveals the target and animates unlinked anchors (linked highlights already flash through `flashHighlightForNote`); PDF centers the anchor in the scroller and runs the anchor flash. `note-parity.spec.ts` compares above/below arrow clicks on HTML and PDF.
- Fixed the settings labels that showed `Green Ã‚Â· slot ...` to use a real middle dot (`Green · slot ...`), with a unit assertion that no mojibake remains.
- Checks: 9/9 `note-parity` tests passed; 9 off-screen pin hover browser tests; settings unit tests; commons check 81 files/1038 tests; plugin typecheck/lint; production bundle verified. Rebuilt artifact `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `eaeb6515cf57e50cdfcb476759f8eec470d3cb293491978e613bc0d8ef7756eb`.

## 2026-12-21 — Unlinked note flashing, PDF image entry points and column geometry

- Added the `flashUnlinkedNoteOnHover` setting (default on, labeled "Flash notes when their anchor is hovered"). Hovering a paragraph/image anchor in HTML (`flashUnlinkedNoteForAnchor`) or PDF (`unlinkedNoteAtPoint`) flashes that unlinked note card or margin pin, matching the existing highlight-hover note flash; turning the setting off suppresses it. `note-parity.spec.ts` compares collapsed-pin, open-card and disabled outcomes for both formats.
- PDF toolbar note drag now awaits asynchronous placement geometry: `installToolbarNoteDrag` accepts a Promise start and defers the drop until candidates exist, and the PDF toolbar passes `startPlacement()`. Layout warms text/image geometry for near-viewport page elements instead of only pages with canvases, and the PDF context menu awaits pending geometry via `imageAtAsync`/`imageBlocksPending`; cold page right-clicks on figures and fast toolbar drags onto images now work.
- Dragging an existing PDF note card header over a paragraph/image shows placement targets and reanchors on drop (`attachDraggedNote`), preserving the dropped card position and matching HTML's SingleFile drag; dragging within the same anchor still only moves the card.
- `commons/pdf` `findPdfTextBlocks` now uses a 0.9em line gap and bridges citation gaps only through runs inside the gap, keeping multi-column pages separate. On the supplied `Runge25LaboratoryMiceEngrafted.pdf`, page 2/4 page-wide blocks split into left/right column blocks and page 3/5 image geometry is detected when requested. Added unit tests for tight two-column gutters and superscript citation bridging.
- New app regressions: existing-note drag onto an image compares HTML/PDF anchors; a cleared-geometry PDF tests cold image context menu and toolbar image drag; a two-column PDF selection note asserts the right-column block anchor. Checks: 7/7 `note-parity` tests passed twice; 3/3 `pdf-note-link`; 6 relevant HTML browser tests; 7 settings unit tests; commons check 81 files/1037 tests; plugin lint/typecheck and production bundle fingerprint verified. Rebuilt artifact `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `690519bd75a05be96b71ad3b105b13fc0ae19cba90b9ff30361570f356a827f7`.

## 2026-12-21 — Note parity tests cover the remaining planned gaps

- Filled the missing HTML/PDF note comparisons in `tests/obsidian-app/note-parity.spec.ts`:
  - pin hover outline is now sampled from screenshot pixels (dominant painted colour compared to the computed outline colour), alongside the existing tooltip and computed-style check;
  - candidate placement outline/background and the active target background are compared, not only the active outline;
  - pin and linked-note menus assert their expected entries, and the note text-box menu must offer Cut/Copy/Paste/Select all;
  - category chip opens the ``Note category`` menu, recolours the note, shows the notice and updates the card/chip;
  - header keys: arrow left 10 px, Shift+Up 50 px, Enter/Space/Escape collapse to a pin, M shows ``Move note here`` and Escape cancels; header drag moves the card;
  - Delete removes the note, shows ``Note deleted and saved.`` and the saved annotation/source;
  - a new autosave test types a note without closing, waits for the debounced save while the card stays open, then reopens the HTML/PDF file and verifies text, category and card position survive.
- The new menu checks exposed a PDF bug: Obsidian's menu Escape handler can win before the note's capture listener, so dismissing a note text-box/pin/header menu with Escape also collapsed the focused PDF card. `src/view/pdf-notes.ts` now routes note menus through `showDismissibleNoteMenu` and records the dismiss for the current task (`consumeMenuDismiss`) so the focused note control consumes that Escape, matching HTML.
- Checks: all 4 `note-parity.spec.ts` cases passed three consecutive full runs plus repeated single-case runs; `npm run lint`, `npm run typecheck`, production bundle and fingerprint verification passed. Rebuilt artifact `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `aaaee5586706f2f580d45c44f1d34e6541fb705a86e5abe759418fa86cab31d9`. Pre-existing red gates noted on 2026-12-20 remain unchanged.

## 2026-12-20 — PDF drag-selection picker matches HTML picker

- The PDF drag-selection palette was still a separate unlabeled 4-swatch control with a different order and a link-format button. It now mounts the same shared labeled picker builder as HTML (`mountHighlightPickerButtons`): pink, yellow, blue, green slot order, category labels, aria/title/key-shortcut attributes, shared `.hpp-selection-toolbar .hpp-highlight-picker-color` styling, and HTML-matching positioning above the selection. The inline fallback `<style>` and the extra format button were removed; the PDF toolbar already owns the link-format control.
- Selecting a PDF color now dismisses the palette before the asynchronous clipboard write, and the copy completion only removes a palette that still belongs to the copied selection. This avoids a stale palette blocking or cancelling a fast next selection (reproduced with keyboard-copy then immediate drag).
- Why the earlier parity specs missed it: `pdf-highlight-actions-parity.spec.ts` compared saved-highlight actions and note chrome only. A new test drags a selection in an HTML snapshot and a PDF and compares the picker's labels, aria attributes, order and computed container/button styles; it failed against the previous palette. The pop-out keyboard test now expects pink first and reads computed colors instead of old inline styles.
- Focused checks passed: HTML picker browser test, new picker parity app test, PDF wheel palette app test, snapshot Escape app test, refocused pop-out keyboard copy app test, `npm run lint`, `npm run typecheck`, README test. Pre-existing red gates on this machine, unrelated to these files: community-review lint in `pdf-notes.ts`/`note-chrome.ts`/`main.ts` untouched code, unit failures in `popout-safety` (`pdf-notes.ts`) and `main.test.ts`/`pdf-annotation-actions.test.ts` (`ResizeObserver` missing in jsdom), `annotation-patches` esbuild cannot resolve `obsidian`, and the fallback-palette app test fails the same way before this change (link navigation `subpathHighlight` assertion).
- Rebuilt artifact: `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256 `994e49914da37487dd26e6f22efffd304b5289457203dadb2d58d508661a840d`. Reload HTML++ in Obsidian before rechecking the two supplied notes.

## 2026-12-16 — Stage 13.3 desktop checkpoint accepted

- The user accepted the lighter highlight. After that change, commons passed
  916 tests, the three affected consumer builds passed (including HTML++ 302
  unit tests), HTML++ browser tests passed 206, and the final disposable
  preview/backlink run passed 26. The initial parallel run timed out in two
  tests; the affected full gates passed when rerun sequentially.
- The verified rebuilt production artifact is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256
  `83b24e23327b03abca7075c151bd6f8e42ef0267a5f9717a0c8f32ff5ff14203`.
  PDF virtualization, real-device mobile parity and selection coexistence
  with PDF++ in the disposable fixture remain unverified. PDF note creation
  and sidebar navigation are deferred to Stage 13.4. No publication was
  requested.

## 2026-12-17 — PDF backlink paint acceptance pending

- The user reported washed-out highlighted text. A stricter painted-pixel
  regression reproduced about 48 luminance levels of glyph brightening; a
  lighter tint and layer-level multiply blending now keep the test delta below
  12 while retaining a visible tint. The real-session visual check is pending.
- Focused commons PDF tests passed 60 cases, community lint for the changed
  source and typecheck passed, and the two backlink plus three required preview
  disposable-app specs passed 26 cases with PDF++ on and off. Earlier full
  gates predate this change; rerun the affected full gates after user acceptance.
- The verified production bundle is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256
  `83b24e23327b03abca7075c151bd6f8e42ef0267a5f9717a0c8f32ff5ff14203`.
  PDF++'s own layer blocked text selection in the disposable fixture, and
  virtualization and mobile parity remain unverified. The user deferred PDF
  note creation and the PDF sidebar to Stage 13.4.

## 2026-12-17 — PDF backlink rendering follow-up

- Commons now paints translucent, layer-aligned backlinks, waits for delayed
  viewer readiness, cleans up overlay layers and refuses to identify saved
  selections by PDF++ transient selection markup.
- Disposable Obsidian checks pass with PDF++ 0.40.31 on and off: saved glyphs
  stay visible and aligned, the overlay returns after closing the PDF and
  reloading HTML++, the PDF and Markdown fixture bytes remain unchanged, and
  the arrival outline visibly flashes and fades on a revisit. The user's
  missing flash did not reproduce here; real-session acceptance remains open.
- The user clarified that deleting the Markdown link removes the PDF highlight.
  The user confirmed that removing the highlight with the last link is desired.
- The focused app plus three required preview specs passed 25 cases. Commons
  PDF tests passed 25 cases and its typecheck passed. The full commons and
  consumer gates remain deferred pending user verification.
- The verified production bundle is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`, SHA-256
  `2c8cc8b350c80d0862bf76cf34cd5265d143cb1a7d35ee6c2b0c4c62f71dbdaa`.
  Zoom/rotation, overlap, simultaneous views and selection interaction still
  need evidence; no real vault was opened.

## 2026-12-16 — Stage 13.3 PDF backlink discovery foundation

- HTML++ now installs a commons-owned PDF backlink overlay for saved Markdown
  links and embeds. Resolved selections are painted independently in the PDF
  text layer; double-click opens and selects the exact source occurrence.
- Ambiguous or unresolved saved targets report visible status instead of
  painting guessed text. Copying without saving the link remains non-durable.
- Focused commons discovery/overlay regressions and HTML++ navigation
  type/tests pass. Reload, virtualization, overlap/coexistence and real-device
  acceptance remain separate Stage 13.3 gates.

## 2026-12-16 — Stage 13.2 PDF selection copy

- Native PDF text selections now copy PDF++-compatible links through the existing
  HTML++ copy presets. The fallback four-color palette appears when PDF++ is
  absent; it does not replace PDF++'s palette when PDF++ is loaded.
- Selection capture uses commons sparse text-item IDs and character offsets.
  Unsupported cross-page, stale or toolbar selections are rejected visibly.
  Clipboard failures and missing/closed Markdown auto-paste targets report
  their exact outcome instead of success.
- Follow-up regression: opening Obsidian's command palette can clear the live
  browser `Selection` after a valid PDF selection. The command now uses the
  last validated selection snapshot, while command-palette key events no
  longer erase that snapshot; a disposable test clears the range, invokes the
  real command-palette item and verifies the clipboard payload.
- Verification: the consumer build passed lint, community review, README
  checks, typecheck and 302 unit tests; `npm run test:browser` passed all 206
  cases; the disposable PDF-copy spec passed all 7 cases, including clipboard
  denial, stale selection, closed auto-paste target, pop-out keyboard use in
  light/dark themes and all six PDF++ 0.40.31 reciprocal goldens.
- The production artifact fingerprint is verified in
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`. User testing already
  confirmed the command, popup copy, auto-paste and unchanged PDF. No real vault
  was opened for the final gate; actual Obsidian visual acceptance remains
  separate from this disposable-app validation.
- No PDF bytes are changed and no backlink overlay is rendered by copy. Saving
  the copied link in a Markdown note is still the durable source for later
  backlink work (Stage 13.3).

## Current roadmap: Phase 15 complete; PDF integration scoping and Phase 16

The [HTML++/PDF++ integration plan](../../obsidian-commons/docs/pdf-annotator/PLAN.md)
records the feature inventory, user decisions and six PDF++ copy goldens.
Stage 13 precedes Phase 16; the Stage 13.0 rendered-target gate remains open.
The PDF plan does not authorize implementation by itself.

Phase 15 ([Copy destination contract](RECOVERY_PLAN.md#phase-15-second-pass-linking-copy-presets-and-keyboard-preview))
is implemented, including per-slot action overrides and the keyboard-preview
investigation (2026-12-07 entry below). The user confirmed the Phase 14
follow-up and the stock SingleFile/Zotero round trip in Obsidian.

### Starting the next session

1. Read `AGENTS.md` and this header. For PDF integration, begin at Stage 13.0
   of the linked cross-repository plan; for equation and graph capture, read
   [Phase 16](RECOVERY_PLAN.md#phase-16-equation-and-graph-capture)
   (16a feasibility proofs before any 16b output; reuse Phase 14's read-only
   element targeting, not its deletion logic).
2. Branch `commons-adoption` in HTML++ and `obsidian-commons`; HTML++ still
   depends on `commons: file:../obsidian-commons`, so do not release or tag.
3. Last green gates: `npm run build` (unit), `npm run test:browser` and
   `tests/obsidian-app/hover-preview.spec.ts` (real Obsidian); see the
   2026-12-07 entry for counts.

### Carried forward from Phase 15

- Optional, not started: applying a destination to selected Markdown words
  (the contract marks it optional).
- Manual checks still needed in the user's Obsidian: Steady Links wrapping
  existing prose without a raw address in reading view; the destination opening
  the same saved ID for vault-internal and external snapshots; Auto-paste into a
  real editor; clipboard denial in a real pop-out; dropping **Note** on a photo
  (Fifth follow-up); a slot override copying its own preset after highlighting.
- A whole-snapshot embed preset is not offered; it was never proven in actual
  Obsidian, as the Phase 15 exit requires.

## Note pin outline cleanup (2026-12-08)

Right-clicking a paragraph note pin now clears its tracked keyboard-focus
outline; a previously keyboard-focused pin can retain `:focus-visible` after
a mouse context-menu action. Anchor outlines still appear on hover and
keyboard-visible focus, but no longer stick after recoloring and moving away.
The browser regression covers a saved blue note, scrolling away and back,
hover re-entry and keyboard focus; it failed before the fix with a solid
paragraph outline after hover ended.

## Phase 15 completion: slot overrides and keyboard preview (2026-12-07)

- **Per-slot action overrides.** Each palette slot has "copy after
  highlighting" (Use global setting / Always copy / Never copy) and "copy
  preset" (Use the Copy preset or any preset) settings
  (`slotAutoCopy*`, `slotCopyPreset*`; `slotHighlightAction` in
  `copy-presets.ts`). They apply only to the copy that follows a new
  highlight; Copy on a saved mark keeps the active preset, so the toolbar
  label stays accurate. Auto-focus/Auto-paste settings show when any slot
  copies, and the Copy status lists overridden slots. Invalid saved values
  reset to "default"; a legacy `plain` slot preset becomes `destination`.
  The view test "applies per-slot copy overrides…" failed with the old global
  gate.
- **Keyboard-triggered preview investigation** (real Obsidian, pop-out):
  hovering a `#hl=` link and pressing Ctrl renders the HTML++ preview in the
  pop-out's own document, never the main window, and it closes when the
  pointer leaves. Stock Markdown previews in 1.14 ignore Escape and stay open
  after a click inside them; HTML++ previews behave the same, so no
  non-stock Escape handling was added. `tests/obsidian-app/hover-preview.spec.ts`
  guards this and failed when the observer watched `activeDocument` instead of
  the link's owner document.

## Phase 15 copy presets, automation and note links (2026-12-06)

Fifth user follow-up (2026-12-07): dropping **Note** on a photo cancelled placement, because note anchors were text blocks only. The faint candidate tint on the caption looked like acceptance. Images, videos and canvases at least 24×24 px are now note anchors (`NOTE_ANCHOR_SELECTOR` in `element-target.ts`, shared with the save-time validator in `annotation-patches.ts`). The Playwright test "dragging Note onto a photo…" failed before the fix.

Fourth user follow-up (2026-12-07), header controls:

- **Toggle annotations and backlinks** moved from the view header into the snapshot toolbar's right end, using the `message-square-text` icon. In the header it sat beside Obsidian's look-alike sidebar toggle. It is the `hpp-fit-sidebar` level, collapsing into **More** after zoom and before Note/Copy.
- The duplicate header Undo/Redo actions were removed; the toolbar buttons, commands and Ctrl/Cmd+Z hotkeys remain. No `addAction` header actions are left.
- History is now named "snapshot edit" (Undo/Redo snapshot edit commands, toolbar labels and notices), because it covers cleanup cuts as well as annotations. Command IDs are unchanged, so existing hotkeys keep working.

Third user follow-up (2026-12-07), each confirmed by a live read-only probe after reload, not only by tests:

- Recolor still looked unchanged because a Markdown backlink `#hl=8&color=yellow` painted a yellow `::highlight(hpp-backlink-yellow)` over the now-pink mark. `resolveSubpathRange` now prefers the saved mark's class color over a link's stale `color=`.
- Pins were white in Obsidian: `button:not(.clickable-icon)` (and its `:hover`) out-specified `.hpp-note-pin`. Pin rules are now `.hpp-note-margin button.hpp-note-pin`. The Playwright harness page now includes those Obsidian button rules so tests see the same override.
- **Toggle annotations and backlinks** is a view-header action (now the `panel-right` icon instead of `list`); it was removed from **More**, which now hides when nothing is displaced.
- The toolbar width test polls the full layout; polling only for zero overflow raced the ResizeObserver after widening.

Second user follow-up (2026-12-07):

- Recoloring a highlight that carries an open note was saved but invisible: the open-note anchor tint (`[data-single-file-note-refs~=id]`, 8% note color with `!important`) painted over the highlight span itself. The tint now skips `.single-file-highlight`; earlier tests missed it because their notes were not anchored to the recolored highlight.
- Note text uses Obsidian’s `--font-text-size` (Markdown text size) instead of a fixed 16 px.
- Margin pins are filled with the full highlight color, with black or white text from `getHighlightTextColor` and a darker left edge.
- The toolbar no longer uses fixed 760/480 px container breakpoints. `mountAnnotationToolbar` measures overflow (ResizeObserver plus every update) and applies `hpp-fit-*` levels cumulatively: copy label, visibility, wide cleanup→Clean, undo/redo, zoom, note/copy. Everything fits from about 600 px; zoom stays visible down to about 520 px. Tests use `startCleanup` to click whichever cleanup control is visible.

User follow-up fixes (2026-12-07):

- Keep's grouped-column outline is green like its single-target outline; Remove stays red.
- Note margin pins use a darker edge of the note color and a tinted face, so yellow pins are visible.
- Highlight-action swatches no longer show a checkmark; the pressed ring marks the current color.
- Notes can be recolored from their or their pin's context menu (`patchNoteColor` updates only the panel's `note-<color>` class and `data-color`).
- Selecting text inside one saved highlight opens that highlight's actions (including recolor) instead of the new-highlight picker, which would have created an overlapping highlight.
- Plain link duplicated Destination and was removed; saved `plain` settings migrate to Destination.

- **Copy destination command removed at the user's request.** The plan asked
  for a dedicated bindable command, but the user found it redundant: the
  highlight's right-click menu and popup already offer **Copy destination**.
- **Keep targets an article's center column.** On pages laid out as side
  rail / article / side rail rows, Keep previews and keeps the aligned center
  cells of adjacent rows as one undoable edit, removing side columns, header
  and footer. Down refines to the exact element. A read-only probe of the
  user's POLITICO capture targeted 5 aligned center cells.
- **Preset renderer.** `src/view/copy-presets.ts` owns formatting; link
  resolution, `externalAnnotationUrl` and owner-window clipboard stay in the
  view. Presets: Destination, Inline link, Compact quote, Callout, plus legacy
  Plain link, Quote and link and Custom with exact legacy template text. Each
  display-text preset has an independently editable display template.
  Markdown-link and wikilink display escaping are tested separately. Saved
  settings without a preset migrate to Custom, so existing output is
  unchanged; fresh installs default to Destination.
- **Split Copy control.** The main button repeats the active preset; only the
  chevron opens the chooser (presets, then Auto-copy, Auto-focus and
  Auto-paste under an "On highlight" label). Choosing never copies. The label
  is hidden below 760 px and the control moves to More below 480 px. Its tooltip
  shows the preset and automation state.
- **Automation.** All three are off by default. Auto-copy copies only after a
  confirmed save. Clipboard denial keeps the highlight and shows a persistent
  "Highlight saved; copy failed" notice with **Retry copy** and **Dismiss**.
  Auto-focus/Auto-paste act only on the last Markdown editor the user worked
  in, and only if that leaf still shows the same file; otherwise Markdown is
  left untouched with a notice.
- **Note links.** `commons/links` adds an exclusive `#note=<id>` subpath.
  Resolution requires one `single-file-note` host whose cite names that id,
  in a live shadow root or a parsed template. Navigation opens and reveals the
  note rather than flashing its anchor. Embeds show the note text, and
  previews scroll to the note. **Copy note link** is on the note, pin and
  attached-highlight context menus. The sidebar drags note links for active
  notes. `#hl=` and `#q=` are unchanged.
- **Commons.** `links` note type plus mock `Menu.addSeparator`,
  `MenuItem.setIsLabel`, `Notice.hide` and `PluginSettingTab.update`.
  `inventory.mjs check all` passed for every other consumer; HTML++'s
  community-review lint error found there was fixed.

Per-slot overrides and the keyboard-preview investigation were completed in
the 2026-12-07 entry above; the remaining manual checks are listed in the
current-stage header.

Validation: `npm run build` passed (267 unit tests, lint, community-review
lint, typecheck, README check and bundle); `npm run test:browser` passed 118
of 119, and the toolbar overflow test, updated for the split Copy control's
two More entries, then passed. Root `main.js` contains "Highlight saved; copy
failed" and "Copy note link". Commons `npm run check` passed (601 tests).

## Cleanup targeting and native HTML tab file actions (2026-12-05)

- Keep no longer promotes every paragraph to its enclosing article/main or
  every caption to its enclosing aside. Tiny generic targets still expand,
  but semantic content and interactive controls stop size-based promotion.
  Remove's whole-sidebar and cross-row grouping remain unchanged.
- Small Google/share-style controls in a scaled desktop preview now stop at
  their button instead of expanding into an image-containing wrapper.
  Browser regressions at 348 and 760 px verify paragraph/caption Keep,
  independent button removal, retained image/article content and byte-exact undo.
- HTML++ now extends the public `EditableFileView` instead of `FileView`.
  Obsidian supplies native Rename, Delete and file-menu integrations; no
  private file-manager calls or duplicate file-action menus were added.
  The existing source-mapped save/history lifecycle is unchanged.
- The expected pre-fix cleanup assertions and missing-native-menu assertion
  were reproduced. The disposable Obsidian test opens the actual tab menu,
  checks native actions and verifies that opening it does not write HTML.
  The temporary prototype diagnostic was removed.
- An offline, script-disabled, network-blocked read-only probe of the user's
  supplied capture verifies Google-button Remove and paragraph/caption Keep at
  both pane scales. The original file remains unchanged. This is not a
  personal live-session acceptance check; no vault settings or links changed.
- Documented Keep's element/ancestor-shell behavior and parent/child refinement.
  (The Copy destination command described below was later removed.)

Validation: `npm run build` passed (258 unit tests, lint, community-review
lint, typecheck, README check and bundle); `npm run test:browser --
--reporter=dot` passed all 118 tests; the targeted disposable Obsidian tab-menu
test passed. The root `main.js` is newer than the final build start and
contains the cleanup semantic-boundary fingerprint; SHA-256
`73c35ffc7149f35dfa0a17657fb1fb8c5f9dac1ecfc8aa6b04eac87ad55949c9`.
The user's own Obsidian session still needs a plugin reload and acceptance
check; the read-only capture probe does not establish that live outcome.

## Phase 15 first slice: Copy destination command (2026-12-04, command since removed)

- Added the assignable **Copy destination** command for an active HTML++ view.
  It dispatches from the currently selected saved highlight and copies its
  address, independently of the link-format preset. Existing quote-selection
  and active-preset copy paths remain separate.
- Missing and stale selections show an explanation and leave the clipboard
  untouched. The command performs no snapshot HTML write; the existing `C`
  shortcut on a selected mark uses the same dispatcher.
- The internal-link case verifies the exact wikilink destination. The
  command-routing test verifies availability only in an active HTML++ view.
- Still to do: preset renderer and display-text templates, split Copy control,
  explicit automation settings, note-specific targets and previews, and
  external-link navigation with Steady Links.

Validation for this slice: 33 focused unit tests passed; `npm run build`
passed (258 unit tests, lint, community-review lint, typecheck, README check,
and bundle); `npm run test:browser` passed all 112 tests. The verified root
`main.js` contains `Select a saved highlight to copy its destination.` and has
SHA-256 `2eb775af96ea45d62b71476432169eddd666be9b6ca217ca4cb8a26c770ff00d`.

## Cross-row cleanup regions and system-folder reveal (2026-12-04)

- System-folder reveal now calls the main-process shell
  (`electron.remote.shell.showItemInFolder`), as Obsidian's own "Show in
  system explorer" does; the renderer shell call silently did nothing in the
  user's Obsidian 1.15.1 / Electron 43. A read-only probe showed
  `adapter.getFullPath` already returns backslash paths, so the earlier
  separator normalization is defensive only, not the fix. Missing local-path
  integration and relative paths report an error rather than silently passing
  an unusable vault-relative path. The receipt tooltip clarifies that this
  opens the system file manager, not Obsidian's sidebar.
- Remove previews matching, aligned peripheral cells across nearby grid/flex
  rows as one enclosing outline, even across content-container boundaries.
  Selection uses `commons/geometry` directional neighbors; matching row
  structure, narrow non-overlapping edge columns, alignment and bounded gaps
  constrain grouping. Article/main cells are excluded. Ctrl+click retains
  individual-target staging; keyboard refinement opts out of automatic grouping.
  The existing source-mapped group planner preserves grid slots, annotation
  checks, stale-source guards and one-step undo.
- A read-only, offline, script-disabled probe of the originally supplied
  Politico capture grouped five left-rail cells and five right-rail cells,
  while leaving the article column as a single ungrouped target. The separately
  supplied `-2.html` no longer existed at its original path; no folder scan or
  user-file mutation was performed.
- Regressions cover main-process shell preference and the missing
  cross-row/cross-container grouping. Browser coverage checks the enclosing
  outline, keyboard refinement, byte-exact undo, retained dissimilar regions,
  and article geometry within 0.1 CSS px across pane scales. Light/760 px and
  dark-host/348 px screenshots were inspected.
- The disposable Obsidian receipt check intercepts the Electron boundary and
  asserts the actual saved file's native absolute path. It deliberately does
  not open a real Explorer window; the user's later confirmation covers the
  personal-app check. The user's vault, settings and runtime links remain
  untouched.

Validation: `npm run build` passed (254 unit tests), `npm run test:browser`
passed all 112 tests, and the targeted disposable-Obsidian capture/receipt test
passed. Both changed bundle fingerprints and build freshness were verified at
`C:\Users\scott\repos\obsidian-html-plus-plus\main.js`; SHA-256
`bba08394053bc9f07a090e6aacc19ce562737ed3c185e6a3237799c813fd1f8d`
after removing the swatch checkmarks. The selection outline and pressed state
remain; the final build and browser run passed with that change.

## Cleanup UX and capture keyboard follow-up (2026-12-04)

- Replaced the filled cleanup target and technical instruction banner with a
  thin, unfilled outline. In narrow panes, **Clean** becomes a visible **Done**
  control that exits directly; wide action tooltips explain toggle-off.
- Pointer targeting prefers whole sidebar/navigation regions, promotes tiny
  on-screen targets to usable containers, and collapses same-sized wrappers.
  Parent/child keyboard refinement still permits smaller cuts. Browser
  regressions verify persisted sidebar removal at 348/760 px, byte-exact undo,
  a smaller keyboard-selected cut, outline sizing, and restoration.
- The off-screen capture webview is excluded from Tab navigation and the
  accessibility tree. Capture dialogs use the shared opt-in
  `commons/modal` `registerModalTabNavigation` helper so focus cannot escape
  into an underlying Settings dialog. A real, disposable Obsidian regression
  checks both traversal directions against the exact capture dialog.
- The original stock-SingleFile/Zotero compatibility gate below remains open.
  The user's live vault and plugin links were not changed.

Validation: HTML++ build passed with 248 unit tests; the browser suite passed
110 tests, and three disposable Obsidian checks passed (capture Tab/Shift+Tab,
actual save/receipt, and pop-out Open). The shared commons check passed 600
tests. Cleanup outline screenshots were inspected at 348/760 px in light/dark
mock hosts. The verified root `main.js` is newer than its build start; SHA-256
`a1be5ceaae4daa8f3e60941509c7f631197f031db935ec0e6e6c2475f1906d75`.
Real-user cleanup interaction still needs a manual check after reload.
All eight additional consumers required by the shared-modal impact report also
passed their configured checks; no consumer source edits were needed.

## Cleanup grid slots, multi-target cuts, and capture URL changes (2026-12-04)

- Removing an auto-placed grid item no longer shifts later auto-placed grid
  content: when required, HTML++ empties and marks the item as an inaccessible,
  hidden layout slot. This retains the grid track without retaining visible
  content. The new browser regression checks article-column geometry and undo.
- Ctrl+click stages independent Remove targets; Enter commits the group as one
  source-mapped, undoable edit. Parent/child overlap is rejected. Toolbar
  tooltips describe the modifier and keyboard commit.
- Changing the URL during a queued capture cancels the queued save, restarts
  preparation for the new URL, and explicitly asks the user to Save again.
  Added mock-browser and disposable real-Obsidian regressions that change URL
  after Tab-cycling from Save back to the URL field.
- `commons/geometry` navigates among existing rectangles, while
  `commons/search/match-geometry` merges text-marker boxes; neither handles CSS
  grid auto-placement or safe DOM deletion. The correction preserves grid
  structure rather than expanding hitboxes.
- Validation: `npm run build` passed (251 unit tests); `npm run test:browser`
  passed 111 tests; three disposable Obsidian capture checks passed. The root
  `main.js` was built and its Ctrl+click instruction fingerprint verified;
  SHA-256 `b27094b6444ce10c0bd0d7825a838a36435f89d309b852934a205c453f236c98`.
  The user's live vault remains untouched.

## Phase 14: page cleanup — implemented; compatibility check user-reported

The [Phase 14 recovery plan](RECOVERY_PLAN.md#phase-14-clean-the-downloaded-page-before-reading)
and [cleanup design](design/cleanup.png) define the controls and exit criteria.
The cleanup runtime is implemented on `commons-adoption`; do not recreate it.

- Wide-toolbar **Remove element** stays armed for repeated cuts, shows the
  outlined red target, and writes one source-mapped patch per cut. Compact **Clean**
  exposes the same Remove and **Keep only this content** actions. Keep uses a
  green target, previews removed elements, annotations and backlinks, and
  requires explicit confirmation. Escape cancels without writing.
- Keep preserves the document shell, head resources and the selected element's
  ancestor path. Both operations reject ambiguous source mappings, refuse
  affected saved annotations, revalidate the source at commit, and require a
  bounded undo entry. Infobar editing remains separate and is exposed only for
  a recognized SingleFile infobar.
- **Use desktop-width preview during cleanup** is enabled by default. Remove
  and Keep render at least 1440 px wide, scaled to the pane, so responsive
  desktop columns can be targeted. Outlines stay visible at narrow
  widths. Exiting cleanup restores the normal viewport; turning the setting
  off also updates armed views. The preview itself never writes HTML.
- Browser coverage verifies repeated Remove, nested Keep, stale-source
  rejection, annotated-cut refusal, Escape, and byte-exact undo/redo mixed with
  highlight and note writes. Recognized infobar editing is also verified
  through the overflow action and the same undo history. Responsive ad-label
  coverage checks the 1440 px preview, usable outlines after resizing to
  348 px, persisted removal, restoration and undo. Settings tests cover the
  default-on migration and saved opt-out; browser tests cover live toggling
  without a write. Wide and narrow preview screenshots were inspected; no
  screenshot baselines were changed.

Initial implementation validation passed: `npm run build` (248 unit tests, lint, community-review
lint, typecheck, README check, and bundle), `npm run test:browser` (106 tests),
and `npm run verify -- 'Desktop preview'`. The final [main.js](../main.js)
is newer than the build start and contains that fingerprint; SHA-256
`6950a7ec4fb64005d3525333a30836b0cbbba614a367c7f166d27c62a000af23`.
The final impact report requires HTML++ checks only; no shared contracts changed.

The user reports completing the disposable stock-SingleFile open/edit/save and
Zotero-open check in the preceding phase. Its result was not recorded in this
handoff and was not independently repeated during the Phase 15 implementation.
Keep that distinction when describing compatibility. The user also confirmed
the cleanup UX in Obsidian; the browser suite covers both toolbar widths with
a mock host. Keep the Phase 12 Reddit retest below open for Phase 18 sign-off.

## Phase 12: declarative shadow-root highlight fix

The reported 59.5 MB Reddit save appears to be a complete SingleFile capture; I found no truncation indicators. About 57 MB is embedded CSS, including one 253 KB style repeated 215 times. Its Nov 26 timestamp predates HTML++ annotation writes, so the file's size is explained by the captured page, not by HTML++ adding content.

The same mapping refusal reproduced with a synthetic page: the browser consumes declarative shadow-root templates and merges adjacent text nodes in the displayed iframe, while the source parser retains those templates and separate text nodes. The reported file has 798 declarative shadow-root templates, but its exact failing selection was not replayed. `annotation-patches.ts` now aligns source child sequences only when their node shapes match the displayed tree, and refuses a selected source text node that cannot map uniquely. The synthetic [declarative shadow-root fixture](../tests/fixtures/declarative-shadow-root-highlight.html) covers both cases.

Validation passed: `npm run build` (226 unit tests), `npm run test:browser` (74 tests), and 7 real-Obsidian checks covering stock gestures, declarative-shadow-root popover/sticky highlighting, reopen, and main/pop-out undo/redo. The built [main.js](../main.js) contains the new safe-refusal message; SHA-256 `194d55ed325a90a3e587ca158f7b1676be988cfd4d006b96c822424ed54ff263`.

**Open follow-up (revisit before Phase 18 sign-off):** the original Main file was accidentally deleted, and Reddit currently blocks a re-download ("blocked by network security"), so the real-file retest could not run. On 2026-12-03 the user authorized Phase 13 with Phase 12 provisionally closed on the synthetic evidence. When Reddit access returns, save a fresh Reddit thread with SingleFile, reload HTML++, highlight comment text, close and reopen, and confirm the mark persists. If it fails, capture the exact notice and keep the shadow-root mapping fix under suspicion.

## Phase 13: toolbar rebuild — accepted

This phase adds the four editable color-slot meanings, separate
highlight-only and saved-mark actions, annotation visibility and reader zoom,
and click, keyboard, and drag note placement with shared anchor eligibility.
Note placement previews valid targets and supports arrow-key navigation,
parent/child movement, Enter to place, and Escape to cancel. Selection markers,
zoom rules, and labels remain view-only. Saved-mark selection covers single
and double clicks, while the linked-mark double-click check still verifies
backlink behavior.

The five reported annotation regressions are repaired in this slice:

- Visibility explicitly hides the native note panel inside its shadow root;
  SingleFile's `all: initial` had defeated inherited host visibility.
- Sidebar color-marker sizing no longer affects popup swatches. Saved-mark
  clicks retain whole-ID selection across browser selection updates; Delete
  or Backspace removes all fragments, with undo.
- A selected saved mark is shown by one faint accent region around all its
  fragments (an element outside `<body>`, positioned through a stylesheet
  rule and corrected for reader zoom), not a solid outline per fragment. The
  action popup is placed relative to the union of the fragments so it does
  not cover a wrapped highlight.
- Note-placement arrow keys move by layout (left/right across columns and
  infoboxes, up/down out of link rows) through the shared
  `commons/geometry` `directionalNeighbor`; Alt+Up/Down still move to the
  containing or contained block. Placement candidates, the active target and
  its label use the placed note's color (the active slot, or the moving
  note's own color), matching SingleFile's drag target.
- Highlighter cancels armed note placement, highlights a pending text
  selection in the active color, and otherwise toggles highlight mode.
  Highlighter and Note show a pressed accent state; swatches have spacing so
  the active ring no longer touches Highlighter.
- Orphans now mean marks lost through an outside change only. When the
  rendered snapshot is one HTML++ wrote (edit, undo, redo, or another view's
  write), marks that disappeared are forgotten instead of orphaned. Orphans
  already stored from earlier in-app deletions remain until orphan management
  (later sidebar work) can dismiss them.
- Collapsed notes project into an anchor-aligned host margin. Pins remain
  keyboard reachable across updates, history restores and frame replacement;
  projection does not replace native note storage.
- Escape from a note editor saves or preserves its draft before closing to a
  focused pin. Enter reopens; header arrows move the card (Shift moves faster);
  M from the header or pin reuses the target picker to reattach; Delete or
  Backspace removes. Armed placement takes precedence over card/pin shortcuts.
- Reattachment preserves the native ID, text and color, with byte-exact
  undo/redo. Canceling reattachment leaves the file and write count unchanged.

Validation on the committed source (2026-12-03): `npm run build` passed (236
unit tests, lint, community-review lint, typecheck, README check, and bundle);
`npm run test:browser` passed all 92 tests. The orphan regression was
verified to fail with the fix disabled. Commons `npm run check` passed 598
tests and its required consumer `next-tab-group` passed. The root `main.js`
was rebuilt after the build started and verified for the
`hpp-highlight-mode-active` fingerprint; SHA-256
`ea1c53505cfcee4bf3ae645c1ce952b84d58b3fed3eea0da9ba3277b1a8ec74d`.
HTML++ was reloaded in Obsidian and the user accepted the live Highlighter,
placement-color, spatial-arrow and orphan behavior. No screenshot baselines
were updated.

### Phase 13 continuation: toolbar and sidebar

The [toolbar module](../src/view/annotation-toolbar.ts) now mounts the 38 px
icon row. Toolbar buttons, More, commands, and saved-highlight actions use the
same per-view dispatcher. The four slots use Pink, Yellow, Blue, Green order
in the toolbar, keyboard shortcuts, and settings. Browser tests check the
visible order and More menu at 280, 348, 479, 480, 759, and 760 px. Cleanup,
Capture, and the full copy-preset/automation menu remain deferred to Phases
14–16, which should extend this registry.

The user requested all three sidebar follow-ups and chose page order with
orphans last. Each section now follows page order. Dismiss removes only the
local orphan record, not HTML or history. Narrow rows wrap their labels and
keep secondary actions in a separate grid row.

`npm run build` passed with 237 unit tests; `npm run test:browser -- --reporter=dot`
passed all 95. The browser suite verifies ten alternating highlights without
a popup, note creation, or clipboard writes; all four native note colors and
anchors after reopening; and byte-identical source after changing visibility,
zoom, or a color meaning. Fifteen targeted disposable Obsidian checks passed
across separate runs: bundle identity, stock fixture open, mouse editing and
history in main and pop-out windows, shared history, native Find, sidebar
navigation, and Incremental Search. The verified root [main.js](../main.js)
SHA-256 is `48391b5fead22cb6b89ea3f978428caff8b0aeb2f5efb12544301a622ee63aff`.
No screenshot baselines were changed.

On 2026-12-03 the user confirmed the edited green paragraph note survives in
Zotero. This is user-confirmed compatibility evidence; the returned save was
not inspected byte-for-byte by the agent.

### Open-note tint and responsive toolbar dragging

The user requested a faint note-color tint on an open note's attached region
and chose an enabled-by-default setting. **Tint an open note's anchor** changes
the live view immediately, without writing HTML or creating history. Closing
the note or hiding annotations removes the tint; reopening restores it.

Toolbar Note dragging now uses pointer capture instead of browser-throttled
native drag-and-drop events. Hit testing follows pointer movement across the
iframe, including reader zoom. Repeated movement over the same target does
not rewrite the preview stylesheet. Escape, lost capture, and cancellation
remove the drag preview without writing.

Validation: `npm run build` passed with 237 unit tests, and
`npm run test:browser -- --reporter=dot` passed 98 tests. The focused
pointer-drag/tint checks passed in disposable main and pop-out windows.
The current verified root [main.js](../main.js) SHA-256 is
`cc37a66a2deb61bcc556f43d685e180d174c281b450f4f587e6d094c9fda7fb7`.
The user accepted the result on 2026-12-03. No screenshot baselines needed
updating. The Phase 12 Reddit retest remains separate.

## Historical handoff: Phase 11 minimal top bar

Phase 11 has an interim toolbar implementation. The accepted pass adds a
persistent top bar with Pointer, Highlight, Add note, Copy link and narrow-width
More overflow. Selection-dependent controls remain visually active and provide
existing selection feedback. The user accepted this interim design on
2026-12-03 and said a larger redesign is needed later. Keep it for now and
leave visual baselines unchanged until that redesign.

The selection color picker is restored, and Highlight toggles drag-to-highlight
with the current color (yellow by default); Escape or Pointer exits the mode.
Highlighting now requires a left-button drag of at least three pixels over
snapshot content, so an ordinary click cannot apply a stale selection; note/UI
targets and cancelled pointers are ignored. A later failure showed that the
earlier interaction tests used minimal raw `srcdoc` and missed sandbox DOM
changes that broke selection-to-source mapping. The sandbox now hides warning
and image-overlay nodes without removing them, preserving that mapping; browser
coverage exercises the save through the sandboxed document. A real pointer
drag in Obsidian still needs manual confirmation.

Phase 10c is accepted: the user confirmed the actual saved map, approved the
testing procedure, and requested publication and preparation for the next
phase on 2026-12-03. Phase 11 is ready to start in a new session; no Phase 11
implementation is included in this publication.

- Work in this original checkout on `commons-adoption`. Read root `AGENTS.md`
  and [Phase 11 in the recovery plan](RECOVERY_PLAN.md#phase-11--minimal-top-bar).
- Replace floating in-document controls with a minimal, stock-Obsidian-style
  toolbar. Confirm interaction/layout choices before implementing changes that
  affect the workflow; use PDF++ and Zotero only as design references.
- Preserve accepted note editing, linear undo/redo, selection/backlinks,
  standalone Find, sidebar and Incremental Search coexistence. There is no
  read/write switch; do not reintroduce one. HTML++ handles HTML, not PDFs.
- Test normal/narrow widths, both themes and keyboard behavior. Keep accepted
  screenshot baselines until the user approves the changed appearance; verify
  pop-out behavior with commons helpers and report the remaining manual check.
- Follow the promoted evidence-first procedure. Capture diagnostics remain
  enabled with permission; export their in-memory records before any reload.
- The previous final build (223 units), browser suite (69 tests) and actual Main
  saved-file verification are reused for this publication: runtime inputs are
  unchanged and the root bundle still has the SHA-256 recorded below. The full
  real-Obsidian suite and a fresh Zotero/SingleFile round trip remain unrun.
- The procedure rollout also includes commons, the template and suite consumers.
  Global rules were already published in `kilo-dotfiles` commit `3e4284e`.
  Unrelated pre-existing instruction edits in consumers are excluded.
- This is adoption-branch publication, not a release/tag. The local `commons`
  dependency remains valid for bundling but must be pinned before a release.

## Phase 10c: download bug fixes — accepted

### Real Main capture verified — compositor fallback

The reusable investigation procedure and probe limitations are documented in
[the real-Obsidian test README](../tests/obsidian-app/README.md#learnings-when-a-green-test-disagrees-with-main).
The user subsequently accepted the procedure for cross-repository use.
Its general policy is promoted to global rules and the inventory-managed
repository/template instructions; the commons testing guide holds the reusable
Obsidian contract. The executable harness remains here, not a shared runner.

The user confirmed the saved map is visible after reloading and downloading
again. The actual Main capture saved at 18:54:54 UTC on 2026-12-03 was inspected
read-only in an offline, script-disabled browser: 2,213,501 bytes, title
`Outage Dispatch Console`, and four retained canvas images. All four sampled
images were opaque; the map sample contained 1,006 distinct colors.
The diagnostic buffer was empty when queried, so that capture's console trace
is unavailable. The user explicitly agreed to retain the bounded diagnostics
for future troubleshooting.

Final validation: `npm run build` passed with 223 unit tests;
`npm run test:browser` passed all 69 tests. The cached-renderer regression and
the focused live-URL compositor capture passed. The verified root `main.js`
SHA-256 is `4a2d3904db546577df6d1bd6f62b8e8cc4a37c3566acb4b035b6ad272ef68d81`.
The Main-vault audit found only the user's capture and workspace changes,
with zero unapproved changes. The full real-Obsidian suite and a fresh
Zotero/SingleFile round trip were not run. Phase 11 is now the next phase.

#### Investigation history

On 2026-12-03 the user reported another blank map in
`Main\HTML++ Captures\Outage Dispatch Console.html` despite the corrected title.
The file was inspected read-only: 711,674 bytes, four canvases and no retained
frame markers. The disposable checks have not reproduced the real-session
failure; do not treat them as proof this bug is fixed.

The user requested diagnostic messages while they perform a download in Main.
Temporary diagnostics use the `[HTML++ capture diagnostic]` console prefix.
The hidden page's messages are forwarded into the host console and kept in a
bounded 100-record, in-memory buffer exposed by the plugin's
`getCaptureDiagnostics()`. Records include capture IDs, host/page visibility,
viewport/canvas dimensions, initial blankness, animation-frame request and
completion counts, wait timing, retained image lengths, and SingleFile marker
counts. They do not log URLs, page text, image data or credentials.

Use the Obsidian CLI to read the buffer after the user reloads HTML++ and
reproduces the download. No DevTools attachment or global debugger settings
change is required. The user subsequently agreed to retain these diagnostics.

Main-vault reproduction captured on 2026-12-03 at 10:34:

- Capture ID `mx7w9o3d-r0vf22`. Host and page reported `visible`, but the page
  was unfocused. Four nonzero, visible canvases all initially exported blank
  PNGs. Across the bounded wait the installed hook recorded zero requests and
  zero callbacks, so no images were retained. SingleFile saved zero markers.
- A regression with a cached original animation-frame function reproduces the
  missing hook traffic and blank export. This establishes the failing condition;
  it does not prove whether the live renderer caches its callback or is idle.
- A native `webview.capturePage` fallback is now used for canvases whose frame
  pixels remain unavailable. The webview must move inside the viewport beneath
  the modal to produce a compositor surface; the far-offscreen position caused
  capture to stall even with background throttling disabled. The capture-only
  webview disables background throttling, and compositor calls time out after
  ten seconds. Canvas targets that cannot fit in the viewport report an error.
- The cached-renderer fixture now embeds the expected `[255, 64, 0, 255]`
  pixel color. Its initial pre-fix saved image had no retained marker.
  Diagnostics remain enabled with the user's agreement.
  Logs from the first Main reproduction were saved outside the vault in the
  session directory. No user captures were edited by the agent.
- Keep the webview's existing 1280×800 size when moving it onscreen: changing
  its size for compositor capture caused fixed-width Plotly surfaces to exceed
  the resized viewport. With its original size retained, the live URL's test
  capture preserved four canvas images and the correct title. This was
  subsequently verified in the user's actual Main saved file above.

On 2026-12-03, after Phase 10b was accepted and published in `0c11e8e`, the
user reported new download bugs and asked for an intermediate Phase 10c before
Phase 11. The first reported bug and its fix are recorded below; Phase 11 remains
gated on user acceptance.

The following was the Phase 10c investigation checklist, now complete:

1. Work from the recorded bug list below. Ask for additional bug details only
   when the user reports another issue; attachments belong in ordinary chat.
2. Record each bug below as a numbered item, including the affected page or
   snapshot, the actual and expected result, and whether it happens in the
   main window, a pop-out, or the Saver/capture path.
3. Trace each bug to its owning code and add a regression that fails before
   the fix. Prefer stock-saved fixtures and real user gestures; state any
   automation limitation and the remaining manual check.
4. Keep the accepted Phase 10 note and linear undo/redo behavior unchanged.
   Do not start Phase 11 until the user accepts Phase 10c.

### Phase 10c bug 1 — blank dashboard download

- Page: <https://utility-dispatch-console.plotly.app/>. The user supplied
  `updating.html`, a stock SingleFile/Zotero capture containing the dashboard,
  charts and embedded images (835,493 bytes). It was inspected read-only and
  was not copied into the repository or modified.
- Actual: the HTML++ download opened a blank Obsidian tab. Reproduction in
  disposable Obsidian saved only 13,761 characters of the initial page shell.
  Expected: a static rendered dashboard, at least comparable to the supplied
  stock snapshot. This is a capture-path issue; the report did not specify
  main-window versus pop-out behavior.
- Cause: `did-finish-load` was treated as application readiness, but Dash
  initializes and renders its content asynchronously after that event.
- Fix: install the capture bundle, wait for rendered content, then read the
  title and run SingleFile. Readiness waits at least two seconds and for a
  one-second DOM quiet interval, bounded at 15 seconds for continuously
  updating pages. An unresolved initial Dash loading placeholder reports an
  error. Timers and the observer are cleaned up; cancellation still discards
  the webview without writing a snapshot.
- Regression: a disposable-Obsidian fixture renders 1.2 seconds after load
  and updates every 200 ms. Before the fix it failed with
  `Loading dashboard.html` instead of `Dispatch dashboard.html`; after the
  fix the rendered title, dashboard text and SVG are visible in the saved view.
  Unit tests cover late rendering, the exact wait bound, cleanup, an unresolved
  loading shell, and cancellation during readiness and metadata.
- The live page now saves rendered dashboard content and four embedded images.
  The accepted Phase 10 note appearance and linear undo/redo code are unchanged.

Phase 10c validation (2026-12-03):

- `npm run build` passed lint, community review, typecheck, README checks,
  220 unit tests and production bundling (exit 0).
- `npm run test:browser` passed all 64 tests, including the unchanged accepted
  note screenshot baselines (exit 0).
- Six focused `plugin.spec.ts` real-Obsidian tests passed: capture form/save,
  pop-out destination, responsive image, Plotly SVG metadata, delayed-render
  dashboard, and the explicitly requested live URL (exit 0). The full
  real-Obsidian suite was not run.
- The live capture contained 675,137 characters, nine chart SVGs, four canvases
  and four embedded images. The supplied stock snapshot also contained nine
  chart SVGs, four canvases and four embedded images. The live dashboard text
  and a chart SVG were verified visible after saving; the resulting screenshot
  was inspected. These counts are not a claim of pixel-identical rendering or
  interactive dashboard support.
- `npm run verify -- "The page is still loading its content."` passed.
  Root `main.js` was newer than the final build start. Artifact:
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`,
  SHA-256 `2949920750346456aa97899f3ca688834b6d637cd2c51b06b452154d4e8723f1`.
- Remaining manual check: reload HTML++ in the user's Obsidian, download the
  reported URL again, and confirm the static dashboard opens rather than a
  blank tab. No user vault files, vault links or settings were changed by this
  work; the supplied attachment was only read. Phase 11 remains unstarted.

### Phase 10c bug 2 — discarded canvas frames missing from captures

The user accepted bug 1 as comparable to Zotero, then requested better capture
of the continuously updating central image. They explicitly clarified that the
fix must apply to the general rendering situation, not just this URL or maps:
preserve animations that can work offline, otherwise embed a rendered still.

- Cause: the live page uses a WebGL canvas with a discarded drawing buffer.
  `toDataURL()` outside the render callback returned transparent pixels,
  including during animation-frame probes made separately from the renderer.
  Sampling immediately after the page's own rendering callback returned the
  visible content. The installed SingleFile canvas exporter reads outside that
  callback and has no frame-buffer retention hook.
- Fix: before SingleFile capture, temporarily wrap the page's future animation
  frame callbacks. For visible canvases whose ordinary export is blank, sample
  after rendering and before the browser clears pixels, waiting no more than
  five seconds. Supply the retained PNG to SingleFile's existing canvas exporter
  rather than screenshotting the page or flattening surrounding content.
  The saved canvas carries `data-hpp-canvas-snapshot="frame"` and an embedded
  background image. Frame callbacks and per-canvas exports are restored.
- No URL, map class, application name or site-specific renderer is used by the
  fallback. Ordinary nonblank canvas exports, embedded images and CSS animations
  are left to SingleFile. Empty canvases stay empty; resizing an empty canvas
  does not count as rendering. Browser-blocked cross-origin exports warn without
  aborting the remaining capture; unexpected export errors propagate.
- Regression: a real, non-buffer-preserving WebGL canvas failed before the fix
  with `[0, 0, 0, 0]` saved pixels instead of `[255, 64, 0, 255]`. It now passes,
  alongside an unchanged blue 2D canvas and a still-running saved CSS animation.
  Browser checks also cover the exact five-second bound, resized empty canvases,
  restoration on export failure and blocked cross-origin exports.
- A disposable-Obsidian live capture embedded one retained frame. Decoding the
  saved image yielded 4,096 opaque pixels and 849 distinct colors in a 64×64
  sample. Its screenshot was inspected: the map, roads, labels, routes and
  colored markers are present rather than blank. This is a static frame, not
  an interactive or animated offline map.
- Final validation: `npm run build` passed lint, community review, typecheck,
  README checks, 220 unit tests and production bundling (exit 0).
  `npm run test:browser` passed all 68 tests, including all four new canvas
  regressions and the unchanged accepted note baselines (exit 0).
- Three final focused real-Obsidian tests passed: loaded bundle hash/commands,
  delayed-render dashboard and live capture with embedded-frame pixel checks
  (exit 0). The final live snapshot contained 1,777,747 characters; its retained
  canvas sample had 4,096 opaque pixels and 698 colors. The full real-Obsidian
  suite and a new stock-editor/Zotero round trip were not run.
- `npm run verify -- "data-hpp-canvas-snapshot"` passed, and root `main.js`
  was newer than the final build start. The verified artifact is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`,
  SHA-256 `3d6481ce5004cbaaa8a10f1bed1fd7de81fa247f0d532e919742cea3c5bf0f3b`.
  This replaces the bug-1-only artifact identity above.
- Remaining manual check: reload HTML++ and save the page again; confirm the
  central map now contains a static image. No runtime scripts are enabled in
  the saved view. The user's original vault and supplied attachments remain
  untouched; Phase 11 is still gated on user acceptance.

### Phase 10c follow-up — user capture still blank; busy title

The user reported that `Main\HTML++ Captures\Updating-2.html` still omitted
the map and used a poor title. The supplied file was inspected read-only:
704,788 bytes, `Updating...` title, four canvases and no retained-frame marker.
Decoding the map's saved PNG in a scriptless test frame yielded zero opaque
pixels, confirming the image itself was blank rather than merely obscured.
The explicitly supplied vault's plugin bundle points to this repository and
matches the previously verified artifact. This verifies the installed file,
not that the running app had reloaded it.

- Testing with `HPP_OBSIDIAN_NATIVE_THROTTLING=1` still captured the live map.
  Background throttling is therefore not a demonstrated cause. The optional
  test mode was retained to avoid relying solely on the launcher's global
  anti-throttling flags.
- A separate frame-retention race was reproduced: the fallback ignored a
  nonblank canvas at its initial check, allowing SingleFile to read a cleared
  buffer later. A regression that clears a painted canvas after its first
  export failed with transparent saved pixels before the fix. Capture now
  retains initially available PNGs as well as later frame samples.
- Title readiness now caches the most recent meaningful title while the page
  renders. Temporary "Updating...", "Loading..." and "Please wait" titles do
  not replace it; meaningful metadata and later titles still take precedence.
  The resolved title controls both the filename and the completed snapshot's
  HTML title. Updating the live page's title proved insufficient because its
  updates could overwrite it during SingleFile's asynchronous capture, so the
  final HTML title is set with the browser's HTML parser instead.
- The title and pixel-race regressions fail without their fixes.
  `npm run build` passed lint, community review, typecheck, README checks,
  222 unit tests and production bundling (exit 0).
  `npm run test:browser` passed all 69 tests, including the new initial-frame
  race and unchanged note screenshot baselines (exit 0).
- Three final focused real-Obsidian checks passed with
  `HPP_OBSIDIAN_NATIVE_THROTTLING=1`: loaded bundle hash/commands, delayed
  rendering and the live URL (exit 0). The live capture used
  `Outage Dispatch Console.html`, and its saved title was
  `Outage Dispatch Console`. It retained one canvas image with 4,096 opaque
  sampled pixels and 729 colors. The full real-Obsidian suite and another
  Zotero/stock-editor round trip were not run.
- `npm run verify -- "globalThis.HTMLPlusPlusCapture.readCaptureTitle"` passed.
  Root `main.js` was newer than the final build start. The verified artifact is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`,
  SHA-256 `4d6950ad415027a397bd20844b9fef304ec224816424f9884ce4287e8ddb7d70`.
  This replaces the earlier artifact identities in this handoff.
- Existing user captures have not been modified; a new capture is required.
  Remaining manual check: the user reloads HTML++ in Main, then downloads the
  page again and confirms the map image and meaningful title. No vault links
  or settings were changed.

## Deferred — Phase 11: minimal top bar

Phase 10b is complete and accepted on branch `commons-adoption`. On 2026-12-03
the user said "Looks good" and requested preparation for the next phase in the
next session, then commit and push. The four accepted note screenshots have
been refreshed. Phase 11 has not started and now follows Phase 10c.

After Phase 10c is accepted, start [Phase 11 in RECOVERY_PLAN.md](./RECOVERY_PLAN.md#phase-11--minimal-top-bar):

1. Review the current selection palette, editor bar, highlight actions and
   view-header actions in `src/view/html-view.ts`, plus their `styles.css`
   rules. Keep the accepted Phase 10 note and linear undo/redo behavior.
2. Verify PDF++ and Zotero's HTML highlighting interface as references, while
   keeping the result visually consistent with stock Obsidian.
3. Replace floating controls with a thin, non-overlapping toolbar. Include
   working controls only, accessible icons/tooltips, keyboard operation and a
   narrow-width overflow. Do not reintroduce read mode, a write switch or the
   removed write-free selection-link command; the Phase 10 user decisions
   supersede older read-only-indicator/copy-link suggestions.
4. Preserve standalone Find, the annotation sidebar, existing hotkeys and
   Incremental Search's accepted full-width layout. Verify layout and keyboard
   operation at narrow/normal widths in both themes and main/pop-out windows,
   then obtain the user's acceptance of the new toolbar before refreshing its
   visual baselines. Leave later-phase tools and placeholders out.

Validation:
- `npm run build` passed lint, community review, typecheck, README checks,
  all 216 unit tests, and production bundling.
- Focused `npm run test:obsidian -- tests/obsidian-app/plugin.spec.ts --grep "mouse controls support immediate|reopens a closed note|undoing mixed note|shares annotation undo" --timeout 30000`
  passed all nine real-Obsidian regressions, including new main/pop-out mouse
  controls, immediate keyboard undo/redo, visible history actions, linear redo
  invalidation, and reopening at the same header position without deletion.
  The full Obsidian suite was not rerun.
- After user acceptance, the four previously differing screenshot baselines
  (`annotation-editor-280.png`, `note-light-280.png`, `note-dark-280.png`,
  `note-dark-760.png`) were refreshed. `npm run test:browser` then passed
  all 64 tests, including the screenshot comparisons.
- Focused browser regressions passed for header collapse, note dragging and
  reachability, edge auto-scroll, guarded save/reload and orphan-anchor repair.
  Undo requested during an in-flight note creation is also covered. A separate
  headless render verified same-position collapse/reopen preserves note text
  at 280px and 760px in light and dark themes; collapsed screenshots were
  inspected at narrow/light and normal/dark sizes.
- The production bundle was rebuilt and verified with
  `npm run verify -- ".note.note-collapsed textarea { visibility: hidden !important; }"`.
- The verified runtime artifact is
  `C:\Users\scott\repos\obsidian-html-plus-plus\main.js`
  (SHA-256 `3ee18168f4aea2714db86d87b2f67cb49419a0d42d2cc4d27fba709f9d7d028a`).

The new highlight integration tests select text with an actual double-click
before clicking a palette color and immediately pressing undo. Physical drag
selection stalls the hidden-desktop automation, even after explicitly focusing
the target first; that exact gesture still needs a manual check. No real vault
or user's Obsidian instance was used for these tests.

The draft-recovery integration now uses a stock-saved SingleFile snapshot,
whose note shadow roots contain the controls required by `core/notes.js`.
Real-Obsidian tests also wait for note-state persistence before issuing a
separate undo write. The 760px patch test dispatches a highlight click event
because the note intentionally overlays its anchor highlight.

The build (216 unit tests), nine focused real-Obsidian checks and verified
artifact are reused unchanged for this documentation/baseline publication.
The full Obsidian suite remains unrun for the final source state; do not
describe the focused run as a full-suite pass.

## Notes stay within reach

- SingleFile's controller handles note dragging and anchoring; HTML++ applies
  `noteMoveBounds` when installing or updating a controller-managed note so
  its controls remain reachable.
- Saved out-of-reach notes are shifted in the displayed snapshot and their
  corrected offsets are persisted on the next note update.
- Browser regression test: "notes cannot be dragged out of reach, and notes
  saved out of reach are brought back".

## Note drag scrolling and concurrent updates

- Undo/redo keys are now handled in the active HTML++ view's host window as
  well as its iframe, using `commons/windows` per-document registration.
  They work immediately after palette and Add note clicks; text inputs retain
  native text undo. A history request waits for the current annotation write.
- The view header now has Undo and Redo actions. History remains linear:
  a new annotation after undo discards the old redo branch.
- HTML++ tabs now use the `globe` icon.
- Dragging a note near the top or bottom edge of the snapshot now scrolls the
  iframe. The animation uses the iframe's own window and is stopped with the
  note drag or frame teardown.
- Header clicks now collapse/reopen notes. Native drag starts only after the
  pointer moves beyond a small threshold, so clicking no longer triggers a
  transient drag and an unnecessary save. Collapsing preserves the header's
  width and full height instead of shifting Delete under the pointer or
  clipping the controls; text and the resize handle are hidden while collapsed.
- The anchor icon toggles anchoring mode; a user then drags the note onto page
  content to attach it. If the note has no reference yet, the controller adapter
  adds a document-root reference before saving, avoiding an orphaned note.
- Multiple note-state changes are mapped into one reversible patch set. Shared
  anchor-reference attributes are coalesced, so notes placed on the same target
  remain independently represented and undo restores all changes together.
- The note header collapses/reopens; the delete icon removes the note. Undo
  history begins at the loaded snapshot baseline, so undoing back to that state
  leaves no earlier annotation write to undo.

## Re-renders no longer blank the snapshot

- Every annotation write, undo and redo re-renders the snapshot. Replacing the visible iframe's `srcdoc` blanked and repainted the whole view, so each undo flashed the entire screen.
- Re-renders of the same file now load into a hidden `.hpp-frame-pending` iframe sized like the visible one. When it loads it is initialized, scrolled, swapped in and given focus if the old frame had it. A newer render replaces an unfinished pending frame and keeps its scroll target. `waitForFrameReady` uses a waiter list, so it no longer depends on the frame element.
- Test locators target `.hpp-frame` or exclude `.hpp-frame-pending`. `openSnapshot` waits for the frame to be ready, because reopening the same file goes through the pending path.
- Real-Obsidian regression: the mixed-undo test samples the visible frame on every animation frame (one blank sample without the change). It also checks that Ctrl+C copies a mouse selection after undo.
- The Ctrl+C test ("copies selected snapshot text despite a conflicting Ctrl+C command") used to be skipped unless `HPP_TEST_CLIPBOARD=1`. It now runs by default and restores the clipboard. The user's report that Ctrl+C failed after undo has not been reproduced: a real key event in their session copied correctly.
- commons: the test mock now polyfills `setCssProps`.

## Rapid undo/redo presses are queued

- Undo/redo pressed while a restore was still writing or re-rendering used to be dropped with a brief "still restoring" notice. On a large snapshot (about 1.5 s per re-render) quick Ctrl+Z presses therefore left earlier notes and highlights in the file, which looked like undo had stopped working.
- Presses are now queued and applied in order; the restore writes run back to back and the snapshot re-renders once at the end. One progress notice shows how many steps remain.
- Real-Obsidian regression: "undoing mixed note and highlight edits restores the original snapshot" (fails with five rapid undos leaving four entries without the queue).

## New notes use SingleFile's markup

- `patchNewNote` now builds the note with SingleFile's own `addNote()` (single-file-core `core/notes.js`) in an unrendered scratch document and serializes its shadow root as a declarative template. The hand-written HTML++ note template is gone.
- The old template put `z-index` on `:host`, which SingleFile's page reset (`single-file-note { all: initial !important }`) cancels, so those notes rendered under fixed page sidebars and clicks reached links beneath them. The view's note CSS now gives `.note` the stock z-index, so notes saved with the old template are clickable too.
- The view's note CSS is injected into each note template before the snapshot is first painted, so a re-render after a write no longer flashes SingleFile's yellow note.
- The view now installs SingleFile's `core/notes.js` controller for native
  notes and maps its state changes to reversible byte patches.

## Read mode removed

At the user's request, the view no longer has a read mode. The **Edit
annotations**/**Done editing** button, the `edit-html-annotations` command,
and `toggleEditorMode` are gone; snapshots are always writable and have no
read-only setting. Choosing a highlight color saves a native highlight, and
notes use SingleFile's `core/notes.js` controls for add, drag/anchor, reflow,
collapse, and remove. The **Copy link to selection** command
(`copy-selection-link`) and its temporary, write-free quote-link highlight
were removed too; existing `#q=` links still navigate.

## Note draft recovery correction

The **Recover unsaved note drafts** command now opens or reuses each matching
HTML++ snapshot and saves text back into the corresponding note. The
local-storage recovery copy is retained if the guarded save fails.
If the snapshot or note cannot be matched safely, the existing copyable
recovery dialog remains as a fallback. This local-storage mechanism is separate
from the in-memory annotation undo/redo history.

## Phase 10a record

Phases 8 and 9 are complete. [RECOVERY_PLAN.md](./RECOVERY_PLAN.md) contains
the revised Phases 9–18. Phase 10a's shared, bounded in-memory undo/redo
contract is implemented and validated below.

### Undo-memory and shortcut correction

The original history entries retained complete before/after HTML strings, so
two small edits to a multi-megabyte snapshot could exceed the 16 MiB cap. They
now retain the exact reversible byte patches generated by each annotation
mutation. The snapshot view handles Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y;
editable note controls are excluded so their native text undo remains intact.
Focused regression coverage includes a 2.4 MB document with two tiny edits,
multi-patch offset reversal, and browser-driven keyboard undo/redo.

### Phase 10a — undo/redo foundation

Undo/redo history is shared by open views of the same `TFile` identity,
including pop-outs; same-file writes are serialized. New edits invalidate redo.
History is held only in memory, cleared when the final view closes, and cleared
on an external source change. Restores verify exact source contents before
writing. Unsaved note drafts in other views block edits, and native undo inside
note inputs remains untouched.

History retains changed byte patches and is limited to 10 undo edits per
snapshot; exceeding that depth automatically discards the oldest undo entry.
The estimated 16 MiB shared byte budget is handled separately: a capacity
modal appears only when a new edit would exceed it, reporting current and
incoming memory, affected undo/redo steps, and reductions for minimum eviction
versus clearing all history. A single oversized edit can only be saved after
an explicit choice to clear history; it is then not undoable. The existing
`undo-annotation-write` command ID is retained for existing hotkeys; redo uses
the new `redo-annotation-write` command.

Validation after the memory fix: `npm run build` passed (lint, community
review, typecheck, README check, 23 unit files / 205 tests, and bundle);
`npm run test:browser` passed 58 tests. The disposable Obsidian suite excluding
one clipboard-hotkey spec passed 34 tests with five existing opt-in skips,
including real-Obsidian shortcut coverage and the main-window/pop-out shared
history integration. The full
Obsidian suite still has that clipboard-hotkey failure: it returns a filesystem
path rather than the expected selected text, and it reproduces when run alone.
`npm run verify -- "The annotation change could not be recorded safely for
undo."` verified the rebuilt `main.js`. The capacity dialog still needs a
visual acceptance check in Obsidian.

### Phase 9 live check — passed

The HTML++ checkout was at `3877ec023494dc6ae7b707e20f08bac4e8aeb2e8` on
`commons-adoption`; Saver was at `483018841749fdf722e807b8799d46b42998e214`
on the same branch. The check used disposable vaults and synthetic notes,
attachments, and Zotero rename payloads. Saver's local sync endpoint ran in a
throwaway Obsidian instance with both plugin configurations:

- With HTML++ enabled, Saver retargeted `#hl=1` and
  `#q=This%20domain&p=&s=` to the moved HTML attachment while preserving both
  fragments. Opening the resulting links resolved to `attachments/new.html`;
  the highlight flashed blue and the quote flashed yellow.
- With HTML++ disabled, Saver still retargeted both links and retained both
  fragments. Link-opening behavior was not part of this absent-plugin check.
- The HTML++ harness-safety test confirms Main-vault reporting is opt-in. The
  run used a temporary `--user-data-dir` and vault and did not inspect or
  modify the user's vault or settings.
- Saver's port 27124 was already occupied. The harness copied Saver's built
  `main.js` into the temporary plugin directory and changed only the listener
  port literal there; the checkout artifact and existing listener were not
  modified. Saver's original `main.js` SHA-256 was
  `64f98f45ad4cd04a4af598ada7d11a2764aab59d21af54fcf33e0a75ce00fcc0`.

The live regression is retained in
[`tests/obsidian-app/saver.spec.ts`](../tests/obsidian-app/saver.spec.ts).
`npm run test:obsidian -- tests/obsidian-app/saver.spec.ts` passed. HTML++
`npm run build` passed (182 unit tests), and `npm run test:browser` passed 57
tests. Saver's `npm run check`, `npm test` (58 files / 1,035 tests), and
`npm run test:browser` (11 tests) passed earlier on the unchanged Saver
baseline above. The focused harness-safety test passed one test.

The initial full `npm run test:obsidian` run passed the Saver integration spec,
but stopped at an order-dependent capture-folder picker assertion. This was
resolved on 2026-12-02 without runtime or commons changes:

- A read-only probe found the native suggestions in the main vault page while
  the input was in the separate Settings page. The test now finds the visible
  suggestion across the browser context's pages, matching the existing modal
  discovery pattern.
- The test waits for Settings to finish closing before opening the capture
  dialog, avoiding a race with the closing Settings window.
- Once later tests could run, Find's layout assertion matched bars in six
  retained tabs. It now targets the explicitly marked snapshot view.

The five-test capture-settings sequence passed three consecutive runs (15
tests). The final `npm run test:obsidian` passed 33 tests with five existing
opt-in skips: supplied-snapshot navigation, cross-origin image and iframe
capture, supplied-URL capture, and system-clipboard replacement. `npm run check`
passed. The real-Obsidian spec is outside the configured ESLint scope; a direct
lint attempt reported it as ignored, not validated. No source or build inputs
changed, so the existing root bundle was reused.

The Phase 10a undo/redo contract is now selected and implemented. Later phases
still need decisions before implementation, especially Phase 10b's default
highlight style and settings/command migration, destructive deletion with
notes, and the element-capture feasibility spike. The existing edit-mode
behavior and instructions remain in force until Phase 10b changes them.

Deferred work includes iframe capture and rendering, animation support, and
secure capture of cross-origin resources. New-capture round trips through the
stock SingleFile editor and Zotero linked attachments, offline rendering, and
mobile capture remain unverified. These are not Phase 8 gates; retain the
limitations and reproductions below without claiming compatibility. Commons
pinning and release-source, licensing and artifact verification are deferred
until formal release preparation; do not release or tag with a `file:` commons
dependency.

## Phases 8–9 complete — Saver link preservation

Saver's four mocked regression cases and the live Obsidian integration now
cover `[[x.html#hl=...]]` and `[[x.html#q=...]]` attachment retargeting with
HTML++ enabled and absent. Existing generic subpath handling preserved the
fragments, so no Saver runtime code changed.

HTML++'s AGPL package metadata and SingleFile notice are present. Commons
pinning and formal release preparation remain deferred. The inventory release
check reported the runtime artifact ready but reproducible source not ready
because the package uses `file:../obsidian-commons`. Before a future release
or tag, pin a released version and verify the release source and artifact
against the approved license and compatibility claims. The new-capture stock
SingleFile editor and Zotero linked-attachment round trips also remain
unverified; they were not Phase 8–9 gates.

Acceptance does not prove stock SingleFile editor or Zotero linked-attachment
round trips for a new capture. Both remain unverified. A cross-origin image
experiment passed only a saved-string assertion, not offline rendering or
security. The experiment exposes privileged responses to scripts in the live
page; the user approved removing it before publication. The committed capture
path therefore retains the cross-origin image limitation. The embedded-frame
reproduction failed. Do not re-enable untrusted scripts or disable web
security to address these limitations.

After removing the experiment, `npm run build` passed with 181 unit tests,
`npm run test:browser` passed 57 tests, and the repository-root `main.js` was
rebuilt and verified. These checks do not prove the missing round trips.

## Phase 7b — accepted with limitations (historical handoff)

Before the user's acceptance, on 2026-12-02 the user confirmed Zotero can read
an HTML++ capture; whether that check used a linked attachment was not stated.
The stock SingleFile editor round trip on a newly captured file remains
unverified. A Chrome UI attempt could not verify the new tab's identity and was
stopped without editing or saving. Do not treat older stock-based fixture checks
as proof for the new capture path.

This checkout depends on `file:../obsidian-commons`, including the shared URL
normalizer used by capture. The local `file:` dependency must be replaced with
a released commons version before release or tagging.

Two controlled disposable-Obsidian captures exposed concrete quality gaps:
a cross-origin SVG served without CORS was replaced by `data:,`, and the
cross-origin frame's content was absent. The opt-in cases in
`tests/obsidian-app/plugin.spec.ts` reproduce these with
`HPP_VERIFY_UNSUPPORTED_CAPTURE=1`; each currently fails at its content
assertion. `removeFrames: true` removes even same-origin frames, while the
capture fetch runs in the page and is subject to CORS. The HTML++ viewer also
blocks nested frames. Upstream documents that cross-origin frames require its
frame scripts in each frame, and restricted resources require an appropriate
fetch implementation. Do not disable web security or give arbitrary page
scripts access to privileged requests as a shortcut.

The original Phase 7b scope was to design and validate a
secure, built-in integration for these gaps, then repeat the SingleFile editor
and Zotero linked-attachment checks and the Phase 7 exit gate. Run each
reproduction with `HPP_VERIFY_UNSUPPORTED_CAPTURE=1 npm run test:obsidian --
--grep "preserves cross-origin-image in a saved capture"` or the corresponding
`embedded-frame` test. Their current string assertions establish the losses;
adapt them for valid embedded encodings while verifying actual offline rendering
and the sandbox, not merely saved bytes. Do not silently broaden page privileges.
The user accepted the phase without the original compatibility gate passing.
Actual release assets
and corresponding source still need verification before publication. User
requested animation support in a later stage; do not make it a Phase 7b
requirement or enable untrusted scripts.

## Phase 7 — core prototype (2026-12-01, in progress)

- Plotly animation article: both supplied snapshots contain static Plotly SVGs
  but no animation frames. HTML++ restores missing SVG viewBoxes and constrains
  fixed-width chart containers for display and new captures; it also resolves
  in-page links within the snapshot instead of navigating its srcdoc to a blank
  page. Offline checks showed all six plots fit at 600px and 1000px in both
  supplied snapshots, and the section link worked. A fresh capture had 18 of 18
  Plotly SVGs with viewBoxes. The live page exposes frame data, but capturing
  and safely replaying it is not implemented; page scripts remain blocked.
  The section link also passed in disposable Obsidian with the supplied snapshot;
  the reported blank frame was caused by the live plugin still running the older
  build. Reloading it restored the updated handler and an accessible frame.
- HTTP(S) links open from the snapshot's containing window rather than
  navigating its sandboxed frame. Disposable Obsidian checks cover Plotly's
  Getting Started link without launching an external browser; real browser
  opening and pop-out interaction still need a manual check.
- BBC snapshot image regression: the viewer removes BBC's unavailable-image
  overlays only when an embedded sibling image exists, without modifying an
  existing snapshot; new captures remove just those overlay tags from the output.
  Capture uses an off-screen desktop-size viewport for responsive images. The
  previous capture displayed all 28 saved images offline after the viewer fix;
  a fresh disposable capture contained 28 embedded images and no overlays.
  Its first three image files matched the Zotero example's 1,376-pixel width.
  Other resources and sites are not yet guaranteed equivalent to Zotero.
- Snapshot Ctrl+C / Cmd+C stays in the iframe instead of being forwarded as an
  Obsidian hotkey, so a conflicting editor shortcut cannot consume native copy.
  An opt-in disposable-Obsidian test replaces the system clipboard to verify it.
- The scriptless view suppresses standalone `noscript` JavaScript warnings
  without modifying snapshots or removing fallback content; the supplied Strength
  In Numbers snapshot was checked in disposable Obsidian. CSS animations remain
  supported, but page scripts are still blocked. The active NYT iframe was
  cross-origin; its content warning and authenticated capture remain unverified.
- The capture command is named Save web page as HTML; its URL field uses the
  shared Steady Links normalizer to accept `www.` URLs without a scheme.
- Page preparation defaults to an explicit Prepare or Save action; a declarative
  setting enables automatic preparation. The default capture folder setting and
  capture dialog share the same folder suggester.
- The capture dialog shows a loading indicator and a ready/error symbol, and
  Enter accepts the form, waiting for preparation if necessary. Folder
  suggestions receive Enter/Escape first. After a successful vault write, the
  dialog stays open with the actual filename and folder and offers Open, Show
  in folder, and Done. Opening and companion-note errors are reported
  separately from saving.
- Capture saving now uses Obsidian's `vault.create` and its returned `TFile`,
  rather than writing outside the vault API and immediately looking up a file
  that the vault watcher might not yet have registered. A disposable Obsidian
  regression checks the saved receipt, actual collision-adjusted filename,
  companion note, delayed lookup and collision preservation.
- The capture dialog now prepares the SingleFile HTML in memory before saving,
  derives an editable filename from page metadata/title (hostname fallback),
  and discards it on cancellation or URL changes. HTTP errors are reported
  rather than saved. A disposable Obsidian probe of the user-supplied NYT URL
  produced the expected title without the earlier separate-request 403 and
  saved HTML in a throwaway vault; it did not verify complete article content
  or authenticated browser sessions.
- Replaced the `single-file-cli` runtime path with a disposable Electron
  webview and an upstream `single-file-core` capture script embedded in
  `main.js`, so stock Community Plugin installation needs no sidecar or setup.
- The focused real-Obsidian capture case passes: it writes an `.html` file in
  the throwaway vault after confirmation and preserves an existing collision.
- Ordinary browser output and the HTML++ view are covered by the live check.
  The user confirmed Zotero can read a capture. Stock SingleFile editor and
  linked-attachment round trips remain unverified; frame and cross-origin
  resource limitations are documented above.
- Desktop/mobile support is not equivalent: the prototype is desktop-only and
  requires no separate browser or CLI. Mobile remains unavailable.

Phase 6a was accepted by the user on 2026-12-01 after the follow-up rounds
below; its HTML++, Incremental Search and commons work is committed and pushed
on `commons-adoption` in all three repositories.

**Hard requirement (user, 2026-12-01): the user installs only the HTML++
plugin into stock Obsidian — nothing else.** No separate CLI, browser, Node
version, browser extension, helper app, system package or manual setup step,
and no dependence on software that happens to be on the machine (for example
an installed Chrome). Any approach that needs one is rejected, however good its
output. Everything capture needs must ship inside the plugin and run in
Obsidian's own process/windows.

Start Phase 7 from `docs/RECOVERY_PLAN.md` ("Phase 7 — Optional snapshot
capture") with a written scope before any code:

1. Inventory the existing experimental capture path and its tests; do not
   extend it. It has been in the tree since `ff5519b` and was never removed.
   `single-file-cli` is bundled as an npm dependency (so nothing is installed
   by hand), but `runCapture` in `src/capture.ts` launches a second, headless
   browser process: first Obsidian's own executable, then a fallback that
   searches the machine for an installed browser such as Chrome. Upstream also
   requires Node 24+. This fails the hard requirement above and must end
   Phase 7 replaced or removed.
2. Research officially supported, redistributable SingleFile options that run
   entirely inside Obsidian with nothing else installed (for example
   SingleFile's core library in an Obsidian web view or hidden window). For each: desktop/mobile support, permissions, AGPL licensing and
   whether the emitted file opens in a browser, HTML++, stock SingleFile's
   editor and as a Zotero linked attachment.
3. Present the options and a recommendation to the user before implementing.
   If none meets the exit gate, defer capture rather than ship a weaker path.

Keep the UI stock-Obsidian looking. Phase 8 (narrow Saver check and release
readiness) follows only after the Phase 7 decision.

## Phase 6a — Adapter repairs; accepted 2026-12-01

Read Incremental Search's Markdown/PDF controller, widget, adaptive-color and
scroll policies before repairing its HTML adapter. The important root causes
and ownership are:

- Native iframe Find advanced/scrolled on every key, and the fallback advanced
  from the previous result's end. Incremental Search now uses a stable text-index
  anchor without changing selection while typing; unseeded searches start in
  the visible viewport.
- The Obsidian-style bar turned HTML++'s horizontal flex view into a column while
  the iframe retained width zero. HTML++ now wraps the document, sidebar and
  annotation editor controls together, reserving space below the full bar.
  Compact search temporarily hides the overlapping editor controls.
- Incremental Search now draws read-only shadow-overlay outlines and secondary/
  wildcard highlights using its existing adaptive color/settings pipeline.
  Display modes, underline/custom colors, intensity, legibility, wildcard word
  limits and live interface changes are honored.
- Shared scroll math handles both axes, nested containers, CSS zoom and outline
  padding. Scrolls are explicitly instant even when a snapshot requests smooth
  scrolling. Passive scroll/resize events repaint rather than snap back.
  Cancel restores root/nested scrolling and the original selection.
- Real Obsidian exposed Ctrl+G dispatching Graph before DOM capture and a
  background iframe retaining focus after a pop-out interaction. Incremental
  Search now activates a native keyboard scope after input focus, retains an
  owner-window fallback, and uses agreeing interaction/workspace evidence for
  target precedence. Accepting after external focus changes does not refocus.

Focused unit/browser regressions and four disposable real-Obsidian integration
cases cover these repairs, including actual painted/scroll geometry. Initial
typing/viewport/cancel tests and the smooth-scroll regression were proven to
fail before their respective fixes. Final check results are recorded below.
No dependency installs, user-vault changes or plugin
reloads were needed. Existing pending changes from earlier phases are retained.

Follow-up repairs after the first acceptance round:

- Marker geometry moved to `commons/search` (`matchLineRects`, `markerBox`,
  `mergedOutlinePath`). Marker boxes are clamped to their line box, so the
  current outline no longer overlaps other-match fills on adjacent lines, and a
  wrapped current match draws one merged rounded outline like Markdown. PDF
  uses the same merged outline (replacing join clip-paths) and fills a
  cut-off/missing final token tolerantly; the reported missing "available" fill
  was not reproduced, so that fix is defensive. HTML++ find markers use the
  same helpers instead of their duplicate rect/clip/merge code.
- Accepting an HTML match now leaves a caret after it, as Markdown does, rather
  than a selection, so HTML++'s highlight toolbar no longer opens; a real-
  Obsidian test covers it.
- Markdown's CSS outline cannot join a wrapped match across loose line spacing
  (a line appeared between wrapped lines in callouts). Incremental Search now
  draws the Markdown current match as the same merged SVG outline, joining rows
  whose line boxes touch (`matchMarkerBoxes`), as HTML and PDF also do. All three
  share one outline geometry: a 3px stroke centred 1.5px outside the text,
  matching the original Markdown outline-plus-shadow band.
- Wildcard token fills in low-contrast HTML text (for example grey subtitles)
  were transparent: the legibility check turns secondary fills off there.
  Tokens inside the current match now keep their fill, as Markdown's wildcard
  words do (Markdown judges legibility against the theme text colour); only an
  explicit underline style turns them into underlines.
- Markdown and PDF had the same gap and worse: no code applied the underline
  fallback classes, so other matches and current-match words simply lost their
  fill under the legibility fallback or the "Dotted underline" style.
  `buildSecondaryStyle` now also returns `tokenFillCss`, and the shared
  `applyUnderlineClasses` sets `incsearch-secondary-style-underline` /
  `incsearch-token-style-underline` for Markdown (body) and PDF (container);
  HTML paints the same choice in its overlay.

The user accepted Phase 6a after these rounds. A real focused pop-out was
not separately reported on; if a pop-out-only problem appears later, treat it
as a Phase 6a regression.

Final follow-up checks: Incremental Search `npm run build` (566 unit) and
`npx playwright test` (37) passed; HTML++ `npm run build` (168 unit),
`npx playwright test` (47) and the 5 dual-plugin real-Obsidian cases passed;
commons `npm run check` (591) and the next-tab-group, Watchword and File
Palette consumer checks passed.

### Final automated checks for these repairs

- HTML++: `npm run build` passed (lint/community review/typecheck/README checks,
  168 unit tests and bundle); `npm run test:browser` passed all 47 cases.
- Incremental Search: `npm run build` passed (lint/community review/typecheck,
  564 unit tests and bundle); `npm run test:browser` passed all 34 cases,
  including existing Markdown/PDF regressions.
- Required Watchword search-navigation contract peer: `npm run build` passed
  with 713 unit tests. No Watchword source was changed.
- `npm run test:obsidian` passed all 20 disposable-app cases. The four
  dual-plugin cases also passed after strengthening narrow-view geometry
  assertions; normal and 280px screenshots were inspected. The full-width
  HTML bar removes its redundant outer inset so the narrow input stays usable.
- Verified production bundles in the original checkouts: HTML++ `main.js`
  SHA256 starts `ee96c2976688`; Incremental Search `main.js` starts
  `b5ea7ccd6069`. Both were newer than their recorded build starts and contained
  their changed literal fingerprints. Validation details and runtime-input
  hashes are retained in the session ledger, not repository cache files.

## 2026-12-01 — Put the Find count beside the input

The basic Find status now sits to the left of the input, like PDF Find, instead
of occupying a separate row. After the user rejected an initial version with
small numbers and almost no edge padding, the bar was revised to use a
full-sized italic match count, Obsidian arrow/close icons, and more padding.
At narrow widths the buttons move to a second row so the count and input remain
usable; long status messages wrap. Browser geometry checks cover the count,
the no-match message, and larger controls at 280px and 760px.

The user accepted the revised layout, and the two Find screenshot baselines
were refreshed. The build passed with 168 unit tests, the browser suite passed
47 tests, and the disposable-Obsidian suite passed 16 tests.
The verified root `main.js` SHA-256 is
`4959d2e36ab06818d9f98e758b22f936e562c0255b425c7e464f1816a066b54d`;
the loaded `styles.css` SHA-256 is
`464332a3754664304af36c54bdba0b2f6c7aae2d6732b0c3bf6d1ded52c83d07`.

## 2026-12-01 — Restore command-palette focus from a snapshot

After switching from a searched PDF to an HTML snapshot, selecting Search
current file from the command palette could fail before the command ran.
Obsidian's modal focus restoration expects its DOM helpers on iframe nodes, but
the sandboxed snapshot has a separate DOM realm. HTML++ now provides the needed
host helpers in that realm and removes them when the frame is cleaned up.

A disposable-Obsidian regression searches a PDF, switches to HTML, selects
text, and invokes the core command through the palette; it also checks the
standard shortcut and preserves the selection. The palette regression failed
before the fix. A second-document unit test covers pop-out helper installation
and cleanup. The disposable pop-out palette opened in the main window and
passed even without the fix, so it does not prove pop-out restoration. Manual
verification in the user's Obsidian, including a pop-out and drag selection,
remains needed.

The build passed with 168 unit tests, the browser suite passed 47 tests, and
the disposable-Obsidian suite passed 16. The verified root `main.js` SHA-256 is
`cdfa97b56302f0eac92e88fa747bee6a5a7103e8da74913e2012cc1ca338e7ab`.

## 2026-12-01 — Activate an HTML pane on frame clicks

Pointer presses inside a snapshot now activate its Obsidian leaf through
`commons/workspace`, before the browser handles the click. This lets core Find
and other HTML++ commands follow a switch from a neighboring PDF, without
preventing input focus or double-click text selection. The frame listener is
removed on cleanup. The disposable Obsidian test covers a PDF search, a remapped Find
hotkey, an annotation hotkey, typing in an HTML input and double-click
selection; a pop-out unit regression covers activation and listener cleanup.
Manual checking in the user's Obsidian, including dragging a text selection
and a pop-out, is still needed. Mouse-drag automation stalled in the disposable
Obsidian harness even with all HTML++ frame listeners removed, so it did not
establish a cause or verify drag behavior. The build passed with 167 unit tests,
the browser suite passed 47 tests, and the disposable-Obsidian suite passed 16.
The verified root `main.js` SHA-256 is
`aa99b04a6a6cd43d10e184eedba92412460c438312d8fbcc2cd3be18e3bc721e`.

## 2026-12-01 — Basic Find marker appearance

Basic Find now draws rounded, translucent markers in the snapshot frame, using
the containing Obsidian theme's accent for the current match and yellow for
other matches. Theme changes refresh an open search. Marker geometry includes
glyphs that overflow the font's declared ascent or descent, and follows nested
scrolling and wrapped text without changing the saved snapshot or selection.
The CSS Custom Highlight API cannot change highlight box geometry or round its
corners, so the markers use a temporary, non-interactive overlay instead.
Manual verification in the user's Obsidian, including a focused pop-out, is
still needed. The build passed with 166 unit tests; the browser suite passed 47
tests and the disposable-Obsidian suite passed 15. The verified root `main.js`
SHA-256 is `97ce0528f298de88fa5c8ab24cdbcf256891485ca75a219a0b9ff98cc74e2ca7`.

## 2026-12-01 — Basic Search current file

The user clarified that basic Find must work through Obsidian's existing Search
current file command and its configured hotkey, independently of Incremental
Search. The installed Obsidian command recognizes a view's `showSearch` method;
HTML++ implements that method rather than patching the command registry. Its
existing Find command remains available for compatibility. The Find bar counts
literal, case-insensitive visible-text matches, highlights all matches and the
current match, and supports Enter, Shift+Enter, and Escape. It uses commons'
text index and literal matching, and never writes to the snapshot.

The throwaway Obsidian harness no longer inspects the user's vault by default.
Real-Obsidian tests exercise the remapped core hotkey in the main window and a
pop-out; manual testing in the user's Obsidian remains necessary.
The shared literal matcher was also fixed in commons to preserve offsets after
length-changing Unicode case folds. Commons check passed (584 tests), and the
five consumers listed by its impact report passed their builds. HTML++ passed
165 unit tests, 45 browser tests, and 15 disposable-Obsidian tests; Incremental
Search passed 555 unit tests and 28 browser tests. No real vault was inspected.
The verified HTML++ root `main.js` SHA-256 is
`b7317eafbe5d9dd80cd4d6731125ad3d7381aee73e2921e3c0b77022898ec77d`.

## 2026-12-01 — Standalone Find query restart and initial adapter inspection

The standalone Find bug was reproduced in Chromium: changing the query while
another match was selected continued from the prior match instead of restarting
at the first match. Query input now resets native find to the start of the
snapshot; previous/next navigation continues without resetting. Empty searches
and closing Find clear the iframe selection, and the no-match status names the
snapshot explicitly.

The fix has a unit regression and a browser regression that failed before the
change and passes after it. The main-window Find command passed the throwaway
Obsidian suite. Existing popup/partly live Find acceptance remains historical,
not a reason to repeat accepted checks.

The initial inspection reported an HTML adapter in Incremental Search on
`commons-adoption`, with 49 focused HTML/plugin unit tests and 2 focused
browser tests passing. This is historical evidence, not acceptance: the user
subsequently reported that the adapter is incomplete and buggy. Reassess the
integration and any required cross-repository changes in Phase 6a.

Validation for the HTML++ fix: `npm run build` passed with 165 unit tests,
`npm run test:browser` passed 43 tests, and `npm run test:obsidian` passed 13
tests. The root `main.js` is verified for the
`No matches in this snapshot` fingerprint.

## Historical handoff — Phase 6, verify Incremental Search in Obsidian

Phase 5 is accepted. The user confirmed the final pop-out double-click check:
the Markdown reference flashes without the selection palette appearing.
Do not repeat accepted Phase 5 checks unless affected behavior changes.

Work in the original `C:\Users\scott\repos\obsidian-html-plus-plus` checkout
on `commons-adoption`. The Phase 5 source and test changes were committed;
check the working tree before editing and preserve any later changes. The last
build passed with 164 unit tests and the browser suite passed 42 tests. The verified
root `main.js` has SHA-256
`ca8892086913e6b6d3689521a958b90c35ae724461a24669f2ef5472e065b6b4`.
These results predate only documentation changes; reuse them until relevant
runtime or test inputs change.

The user reports bugs in the existing rudimentary **Find in HTML view**
function and wants Phase 6 to start by verifying it. The bugs are not yet
specified or diagnosed. First inspect the existing standalone Find
implementation, tests and prior handoff evidence; reproduce actual failures,
including the relevant main-window and pop-out paths, and fix them with
focused regression coverage. Ask for the specific failing behavior only if
the evidence and a bounded reproduction cannot identify it. Keep this basic
Find separate from the optional Incremental Search adapter.

Then follow Phase 6 in [RECOVERY_PLAN.md](./RECOVERY_PLAN.md): check the
original Incremental Search checkout and its applicable instructions, verify
its backend selection and command routing against the marked HTML++ frame,
and validate open-document search, read-only behavior, and pop-outs without
changing existing Markdown/PDF search. Reuse commons for its owned areas and
make cross-repository changes only when the verified integration requires
them. Do not start Phase 7 capture or the unrequested backlink-promotion
command as part of this phase.

Never search for vaults or change vault links or settings. The experimental
`test:obsidian` harness currently inspects the user's Main vault link by
default; do not run it under the vault-independent rule unless that inspection
is first made avoidable. Do not reload the user's Main instance.

## 2026-12-01 — Selection palette on backlink double-click

The user reported that the palette still appeared and supplied a screenshot.
It was the selection palette, not the saved-highlight actions addressed below.
The double-click selects a word, and the second mouse-up queues a selection
update that reopens the palette. A handled backlink double-click now cancels
that queued update, records the current selection, and hides both palettes.
An actual browser double-click regression reproduces the reported palette,
checks that the selected word remains available, and verifies that a normal
double-click without a backlink still opens the palette. A second-document
test covers cancellation in a pop-out. Both failed before this fix and passed
after it. The user confirmed the final check in Obsidian.

`npm run build` passed with 164 unit tests; `npm run test:browser` passed
42 tests. The verified root `main.js` was built after
2026-12-01T20:30:34.638Z and has SHA-256
`ca8892086913e6b6d3689521a958b90c35ae724461a24669f2ef5472e065b6b4`.

## 2026-12-01 — Backlink double-click and annotation actions

The user confirmed the Markdown reference flashes in a pop-out, but reported
that double-clicking its HTML highlight also opened the annotation color
toolbar. Each click opens that toolbar in edit mode; a handled backlink
double-click now hides it before opening the source or showing the source
chooser. Single clicks and double-clicks without a backlink still open the
annotation controls. A real browser double-click regression and a second-document
unit test failed before this change and pass with it. The user reported that
the palette still appeared; see the selection palette fix above.

`npm run build` passed with 164 unit tests; `npm run test:browser` passed
41 tests. The verified root `main.js` was built after
2026-12-01T20:25:44.417Z and has SHA-256
`42577015f73a85162900bc75144bc858c6c6910eebb597066d11dcde514787d3`.

## 2026-12-01 — HTML link flash regression

The user reported that opening an HTML highlight link from Markdown scrolls to
the target but no longer visibly flashes it. A browser regression reproduced
one concrete cause: if a backlink highlight is registered after navigation, it
can paint over the temporary flash. The flash now uses a higher CSS Highlight
priority than ordinary selection and backlink highlights. A screenshot
comparison exercises `#hl=` navigation with that ordering and verifies the
flash is visible and then clears. This test failed before the fix and passed
after it. The user still saw no flash after that fix.

A read-only live probe established that the affected link is a `#q=` quote
link; a subsequent programmatic re-navigation confirmed that the updated flash
was registered. Smooth scrolling and the fade nevertheless started
simultaneously. A browser regression modeled the observed
viewport and scroll distance: the flash's opacity had already fallen to about
0.11 by the time the target was centered. Navigation now keeps smooth
scrolling and starts the flash after scrolling settles. The regression checks
both its opacity and rendered pixels; a pop-out-document test also checks that
closing a view cancels pending flashes. Both were verified against the old
timing and pass with the fix. The user confirmed the flash now works in
Obsidian; the disposable Obsidian suite was not rerun for this change.

Checks at that point: `npm run build` passed with 164 unit tests, and
`npm run test:browser` passed 40 tests. The production artifact
`C:\Users\scott\repos\obsidian-html-plus-plus\main.js` was built after
2026-12-01T20:06:47.605Z and verified for the scroll-listener/centered-scroll
fingerprint. Its SHA-256 is
`aa76e428ac509d81dfa4f4dbfc10f1c904058965a20fe5e9e802e96c8b4251d7`.
The user reloaded HTML++ and confirmed that the same Markdown-to-HTML link now
flashes.

## 2026-12-01 — Phase 5 accepted

The original specification's P1 items are implemented: selection and
templated links, link navigation and flash, and highlight context actions.
The supported plain-HTML write workflow has passed a stock SingleFile and
Zotero round trip. P2 sidebar, embed and picker behavior has browser and
disposable-Obsidian coverage; the user approved the visual baselines. P3
clipboard and hotkeys were confirmed by the user. The `.single-file-removed`
test remains synthetic, but the user confirmed deleted content stays hidden.

The user confirmed the separate pop-out Markdown reference flash and the
subsequent double-click palette fix. Phase 5 is accepted. The disposable
Obsidian harness currently inspects the user's
Main vault link by default, so do not run it under the vault-independent
rule without first making that inspection avoidable.

## 2026-12-01 — P3 acceptance history

Historical context. Work in `C:\Users\scott\repos\obsidian-html-plus-plus` on branch
`commons-adoption`. P3 and Phase 5 work were committed at `a356c82`; subsequent
flash and shortcut work is also committed. The user
approved all 22 screenshot baselines and requested P3. P3's live acceptance is
complete; do not repeat accepted visual or clipboard checks unless affected
behavior changes.

Testing has changed; do not repeat live UI checks the user already accepted:

- Iterate with `npm run test:changed` / `npm run test:browser:changed`; run
  `npm run build` (includes unit tests) and `npm run test:browser` once at the
  end. 22 Playwright screenshot baselines and real stock SingleFile fixtures
  guard accepted UI and compatibility (see "Testing strategy" in `AGENTS.md`).
- EXPERIMENTAL `npm run test:obsidian` (about 5 s) runs the built plugin in a
  separate, throwaway Obsidian with a temporary vault, on a hidden Windows
  desktop, never touching the user's Main vault or `Obsidian.com`. Read
  `tests/obsidian-app/README.md` before using or extending it, including the
  agent/user handoff workflow. It is firewalled: do not copy it or its
  instructions into `AGENTS.md`, other plugins, the template, commons or the
  global rules until the user accepts it (candidate for commons Phase 5,
  "Real-Obsidian smoke test"). It is outside `build`, so commons consumer
  checks never start Obsidian. `HPP_REPORT_MAIN_CHANGES=1` adds an opt-in,
  report-only check that Main was not modified.
- Earlier P3 results: `npm run build` passed (163 unit tests),
  `npm run test:browser` passed 38 tests, and `npm run test:obsidian` passed
  12 tests. The disposable Obsidian result predates the flash-priority fix.
  The annotation picker opens in a separate Obsidian modal window, so its live
  test searches all Playwright pages rather than only the main window.

P3 covers named light/dark colors and a default, assignable
highlight/copy/navigation hotkeys, and read-only handling of SingleFile
removed-content regions. The §8.6 backlink-promotion command is separate and
has not been requested. P3 is complete: the user confirmed deleted/removed
elements stay hidden in the HTML++ view, real clipboard paste preserves working
selection links in notes, and assigned hotkeys work in both the Main window and
pop-outs. README now reflects the iframe hotkey fix and the plain-HTML
stock-SingleFile/Zotero compatibility scope.

### P3 implementation and remaining acceptance

- A cross-document keydown bridge now forwards assigned hotkeys from the
  snapshot iframe to the containing Obsidian window, while skipping composing
  and editable controls. Disposable-Obsidian tests now cover navigation and
  copy hotkeys while the iframe is focused; the copy test reads the real
  clipboard and confirms the selection quote and link text.
- Unit coverage now verifies the bridge's modifier preservation, pop-out
  second-document behavior, and editable-control exclusion.
- The four existing palette colors have assignable commands and a configurable
  default. Outside edit mode they create temporary quote links; in edit mode
  they save highlights. Copy link to selection is always read-only. Next and
  previous navigate saved highlights and anchored notes in document order,
  skip orphans, and wrap.
- The stock SingleFile fixture's CSS hides a synthetic `.single-file-removed`
  element in the viewer. The user also confirmed in Main that deleting elements
  in a stock SingleFile save leaves them hidden in the HTML++ view. Because no
  dedicated stock-save fixture was created for the removed element, keep the
  synthetic browser regression and the existing read-only hidden-element behavior.
- No changes were made to commons or the Main vault in the P3 work.

### Next actions

1. Complete. The iframe shortcut gap is closed with the browser keydown bridge;
   it uses the containing document/window and preserves Obsidian hotkey rebinding.
   Disposable-Obsidian tests cover navigation and copy while the iframe is
   focused, plus a second-document unit case and editable-control exclusion.
2. Complete for the practical automated case. The disposable-Obsidian copy
   hotkey test now reads the real clipboard. Browser coverage also establishes
   read-only, zero-write behavior.
3. Complete. The user confirmed in Main that deleted stock-SingleFile elements
   remain hidden in HTML++, and no code change is warranted for removed regions.
   The actual markup used by the user's deleted elements is unknown; the
   synthetic `.single-file-removed` CSS guard is separate evidence.
4. P3 and Phase 5 are closed. The pop-out Markdown backlink flash and
   double-click palette fix were confirmed; do not repeat accepted checks.

## 2026-11-30 — Phase 5 in progress

Annotation embeds now show the quote, its highlight color and an open button
in reading mode and Live Preview. Reading mode uses the public Markdown
post-processor; Live Preview observes the native embed within each editor.
Unrelated embeds remain untouched. Snapshot text is projected without resource
attributes before DOM parsing, and missing targets show an error. Real Obsidian
confirmed both modes and opening the target on a disposable snapshot; recoloring
its native highlight to pink also persisted. A later selection test copied a
read-only link without changing the snapshot, then saved a green native
highlight (`#hl=2`) and copied its link in editor mode. In a real pop-out, the
sidebar showed both highlights and the backlink, filtering worked, and the
embed rendered in Live Preview and reading mode and reopened the snapshot.
Opening the embed's backlink source selected the Markdown reference but
intermittently reported that the flash failed because the CodeMirror content
element had zero width while the pop-out was opening. The flash now retries on
the owning window for up to one second while the width is zero, stopping if the
view or reference changes. Main-window and pop-out regression tests failed
before the fix and pass afterward. A fresh pop-out selected the reference
without an error, but the brief flash was not visually confirmed; check it
manually before accepting the workflow. The approved HTML and Markdown fixtures
and the accidental extra Markdown file were moved to trash and verified absent.
The test pop-out was closed. Playwright wrote to the default `test-results/`
directory and may have replaced previously untracked results; it was left
untouched.

The P2 annotation sidebar lists cached native highlights, notes and resolved
backlinks with color indicators, text filtering, jumps and draggable links.
Orphans remain visible and are never recreated; ambiguous or fuzzy candidate
locations do not produce draggable links. Backlink double-click opens its
source, or offers a menu for overlapping sources. The Markdown annotation-link
workflow uses the explicit **Insert annotation link** command rather than an
inline `EditorSuggest`, which conflicts with Obsidian's built-in wikilink
suggester on the same `[[page.html#` trigger. The command opens the shared
`ItemSuggestModal`, filters active cached selector records, and inserts the
selected annotation subpath. `npm run test:obsidian` verifies the command in a
disposable vault, as well as sidebar filtering and jumps, backlink opening,
and drag-to-insert; all seven tests pass without touching Main. The browser
tests also exercise the sidebar in light/dark themes at narrow and normal
widths.

The write-disabled path is now covered by a browser test that forces the gate
off, copies a selection link, attempts edits and verifies zero writes.
New sidebar/backlink pop-out tests fail against the pre-change view and pass
with the current changes. The current `npm run build` and `npm run test:run`
passed with 153 unit tests, and `npm run test:browser` passed 36 tests. The
production bundle at the repository root was rebuilt and verified with the
`HTML++ annotation unavailable:` fingerprint and a line-length-safe check for
the bounded zero-width retry.
After removing temporary flash diagnostics, the clean bundle was rebuilt,
verified free of the diagnostic marker and reloaded in the Main vault.
Obsidian's error buffer repeatedly reported `ResizeObserver loop completed
with undelivered notifications` after reload; its source is not established.

The existing selection links and backlink refresh remain read-only outside
the editor. In editor mode, creating a highlight now also copies its native
`#hl=` link. A highlight's context menu offers recolor, add/edit attached
note, copy link, and delete. New attached notes use the native SingleFile
reference on the first highlight fragment; actions on another fragment find
the same note. Link-template presets are available alongside the custom
template. The build passed with 143 unit tests, the browser suite passed 26
tests, and the root `main.js` was rebuilt and verified. In Obsidian, a
user-approved synthetic snapshot confirmed that the context menu adds a note
to the first fragment, recognizes it from another fragment, and reports a
copied link. The saved source had the matching native note reference. The
disposable file was moved to the trash. Zotero displayed a synthetic fixture
through a temporary linked attachment, which was moved to Zotero Trash and
confirmed absent from Scratch. Chrome's stock SingleFile editor stalled while
initializing on the synthetic fixture; an Edge attempt did not reach the
editor. Both temporary browser windows were closed. A stock SingleFile
edit/save/reopen check then succeeded on a stock-based synthetic fixture: the
current HTML++ source patcher recolored highlight 1 pink, the stock SingleFile
editor added an empty note and saved it, and the saved markup retained the pink
highlight and both notes. HTML++ reopened the stock save and displayed the pink
highlight and both notes. A second check used the live HTML++ editor to recolor
the same stock-based fixture pink; stock SingleFile added an empty note and
saved it, and HTML++ displayed both notes and the pink highlight after the
stock-saved file replaced the disposable fixture. Zotero then displayed that
same stock-saved file, including the pink highlight and both notes, through
another approved temporary linked attachment. The attachment was moved to
Zotero Trash and verified absent from Scratch. A usable stock-based synthetic
fixture remains in the earlier session's files under
`77e935e0-d1e7-4331-a9dc-546dab5608af` as
`phase4-stock-based-roundtrip.html`. The newer session copies were removed, the
approved temporary vault file was moved to trash, and no
`Scratch/htmlpp-phase5-` fixtures remained in the vault.

The vault audit found that Obsidian's workspace state changed during the live
check and still contains a reference to the disposable file. The previous
workspace contents were not captured, so the file was not reverted; concurrent
changes cannot be ruled out.

Phase 5 is not complete. Live re-testing after every change was replaced with
cheaper automated guards (see "Testing strategy" in `AGENTS.md`): 20
Playwright screenshot baselines cover the sidebar, embeds, notes and previews
at both widths and themes, and `tests/view/stock-singlefile-roundtrip.test.ts`
checks real stock SingleFile saves. EXPERIMENTAL `npm run test:obsidian`
(about 5 seconds) runs the plugin in a separate throwaway Obsidian instance
with a temporary vault and user-data folder, never the user's vault or
`Obsidian.com`. Its instructions and the user-handoff workflow live only in
`tests/obsidian-app/README.md`, deliberately not in `AGENTS.md`, until the user
accepts the setup. It is opt-in and outside
`build`, so commons consumer checks do not launch Obsidian. On this machine
Windows refused file symlinks, so plugin files are hard-linked. The
user should review the baseline images once in
`tests/playwright/__screenshots__/`; that review accepts the embed/sidebar
theme appearance. The pop-out embed-backlink flash is not re-checked live: its
bounded retry is covered by pop-out regression tests in
`tests/view/hover-preview.test.ts`, and a live pop-out already selected the
reference correctly. Revisit it only if the user notices a missing flash.
Obtain approval for specific disposable vault files before further live
writes; leave existing vault files and settings untouched.

## 2026-11-30 — Phase 4 closed; next session starts Phase 5

Phase 4 (safe SingleFile-native annotations and write-back) is closed and
committed on `commons-adoption`. The next stage is Phase 5 in
[RECOVERY_PLAN.md](./RECOVERY_PLAN.md): annotation workflow and PDF++-style
backlinks. The original specification is `C:\Users\scott\tmp\html++Plan.md`;
use its priority ranking to decide which Phase 5 UI items are in scope.

Starting state for the next agent:

- Work in the original checkout `C:\Users\scott\repos\obsidian-html-plus-plus`
  on `commons-adoption`; read `AGENTS.md` and the global rules first. Never use
  PowerShell; use Git Bash. Commit only through the commit helper.
- Production writes are enabled: `ANNOTATION_WRITES_READY` in
  `src/view/html-view.ts` is `true` and stays as a kill switch. Writes go
  through `writeAnnotationPatch` (`src/view/annotation-write.ts`) and the byte
  patchers in `src/view/annotation-patches.ts`; keep native SingleFile markup
  (`single-file-highlight-*`, `data-singlefile-highlight-id`, SingleFile note
  elements) as the only persisted annotation format. Self-extracting archives
  stay read-only.
- Device-local selector recovery (`src/view/annotation-selector-recovery.ts`)
  uses `commons/text-anchor`; native marks win, unresolved selectors remain
  orphans and must never recreate a mark deleted in SingleFile. Phase 5's
  orphan/sidebar work should build on these records rather than a new store.
- Note drafts are recovered from `src/view/note-draft-recovery.ts`; crash
  durability is not established.
- Window, pop-out, focus and modal logic must come from `commons`
  (`C:\Users\scott\repos\obsidian-commons`); never read undocumented Obsidian
  fields here.
- Checks: `npm run build` (lint, typecheck, unit tests, bundle; 134 unit tests
  at close), `npm run test:browser` (26 Playwright tests), then
  `npm run verify -- "<literal>"` against the root `main.js`.
- Live testing pattern that worked: load a temporary path-restricted test view
  through `Obsidian.com vault=Main eval` on a disposable `Scratch/` copy, drive
  Chrome's stock SingleFile and Zotero with Computer Use, then remove the test
  plugin and trash only the disposable file. Follow the global rule "Guard text
  entry into live applications" and snapshot the vault with
  `~/.config/kilo/tools/change-audit.cjs` before any live UI work.
- Residual risk carried forward: a BOM-only external change between the binary
  read and the write can be lost (decoded-string comparison).
- Leave vault files, links and plugin settings untouched unless the user
  approves a specific disposable file.

## 2026-11-30 — Phase 4 complete; annotation writes enabled

A path-restricted test view, loaded in Obsidian from an exact copy of the
supplied green-highlight save, exercised every annotation operation through the
real UI handlers: create (yellow and green), recolor, no-op recolor, highlight
deletion, note creation, two note-text edits, an anchored note move and note
deletion. Stock SingleFile 2 in Chrome opened the result, edited the new note
and saved it; every HTML++ change survived. The production HTML++ view reopened
that save correctly. A no-op recolor left the bytes unchanged, and a further
note edit and recolor changed exactly those two tokens. Zotero 9.0.3 opened
that file through the synthetic linked attachment, which was restored
afterward to its original SHA-256 (`e889fbf1…916f`). Hashes and details are in
[singlefile-format.md](./singlefile-format.md).

`ANNOTATION_WRITES_READY` is now true. The browser flow test accepts either
gate value. Accepted residual risk: a BOM-only change made between the binary
read and the write can be lost because the final check in
`annotation-write.ts` compares decoded strings. A no-op recolor now reports
"Highlight is already <color>; nothing was saved." instead of claiming a save;
the browser flow test covers it.

The disposable vault file `Scratch/htmlpp-phase4-roundtrip.html` was trashed
once after the test; no other vault file, link or setting was changed.

## 2026-11-30 — device-local selector reconciliation

Selector recovery is now stored through Obsidian's device-local `App` storage,
scoped by snapshot path. On each frame load—including external-modification
reloads—HTML++ rebuilds selectors from current native SingleFile highlight
fragments and note anchors with `commons/text-anchor`, then reconciles them
with the saved records. Current native marks replace stale selectors; missing
or unresolved records remain explicit orphans. Resolving an orphan's quote
records a candidate position only; it never creates or restores a native mark.

The final `npm run build` passed (138 unit tests), `npm run test:browser`
passed (26 tests), and the root `main.js` was rebuilt after the build began and
verified for the new reconciliation error fingerprint. The live Find check
remains verified in Obsidian's main and pop-out windows. The production
`ANNOTATION_WRITES_READY` gate remains false: the available live round trip
covers a note edit plus a stock SingleFile edit and Zotero opening, but does
not verify every annotation operation or every supported real snapshot. Do
not enable writes or describe the full SingleFile/Zotero compatibility gate as
passed on the basis of automated tests.

The approved `Scratch/htmlpp-phase4-live-test.html` file was moved to Obsidian
trash once and its absence was confirmed. No other vault file, link, or setting
was changed.

## Phase 4 in progress — Find and no-op safety

Scope: carry forward the live standalone Find check and work on safe
SingleFile-native write-back without enabling production annotation writes.
Phase 4 is not complete; its compatibility and write-safety exit gates remain.

In the path-restricted test view, an actual UI edit appended
`HPP-STOCK-LIVE-EDIT` to a note in the stock SingleFile-saved fixture. The
vault copy and a session copy were verified byte-for-byte: the note text was
the only change, and the SingleFile header remained. The output SHA-256 is
`7b301a9d3ae027477ce8fad54db4bc9dc81221514e29da52eb946732412f1305`.
This used the test-only bundle built before the parse5 upgrade. Stock
SingleFile reopened it, appended `HPP-SINGLEFILE-EDIT` to the same note, and
saved both markers. The resulting file reopened in HTML++ in Obsidian with
both markers visible. The saved output SHA-256 is
`1b51afd198b3e8055f1f4a251d3e6404883e11a3557b55f88dd378e839042f60`.
The supplied green-highlight save and a second save from the same SingleFile
editor contained no new green highlight markup. A subsequent selection in
SingleFile's green-highlighter mode did create a native green highlight; its
saved HTML retained both note markers and the original blue highlight. The
exact saved file reopened in HTML++ in Obsidian with the green highlight
visibly rendered. Its SHA-256 is
`9b9627c8bdf790003af46eb1d688610833d41f13ee18a643244ed5d4a77e5467`.
Against that exact file, the current source patcher returned byte-identical
output for unchanged blue and green highlights and unchanged edited note text.
With user approval, that same file was temporarily placed at the existing
synthetic Zotero linked attachment. Zotero 9.0.3 opened it in a fresh reader
tab and displayed the green highlight and both note edits, including the live
HTML++ and subsequent stock SingleFile markers. The linked test file was
restored and its original SHA-256 verified afterward. This is one tested
round trip, not proof for every annotation operation.

After an actual leaf detach revealed lost drafts, the guarded editor began
tracking drafts independently of the iframe and storing recovery copies in
vault-specific local storage. A failed detached close retains one shared flush
result so sequential close/unload callbacks do not show duplicate recovery
dialogs. Browser tests cover the sequential callbacks and recovery-dialog
layout. Guarded live Obsidian tests saved a note on close and preserved an
external edit and an unsaved draft on conflict. The conflict test used a modal
shim. After all HTML++ views were closed, the verified production bundle was
reloaded in Obsidian 1.15.1. A synthetic recovery draft survived a second plugin
reload and appeared in the real recovery modal, with its path, note ID, text,
and removal control visible. After the user quit and reopened Obsidian, the
startup recovery notice appeared and both synthetic drafts, including the
host-conflict draft, were visible in the real recovery modal. This verifies a
normal app restart, not crash durability. Host-driven sequential callbacks after the fix
were then tested with a current-source, path-restricted test view based on
Obsidian's real FileView. Obsidian invoked `onClose` and `onUnloadFile` on
detach; a conflicting external edit remained on disk, the unsaved draft was
retained locally, and exactly one recovery notice was emitted. Notices and
the recovery modal in that conflict test were shims.

For selector recovery, the user chose device-local Obsidian storage rather
than vault-synced plugin data. At that checkpoint, native HTML marks remained
authoritative and local selector recovery was not yet implemented; the current
implementation status is recorded at the top of this handoff.

The two approved synthetic recovery drafts were removed individually in the
real recovery modal. The no-op write transaction was also checked against the
tracked SingleFile-structure and shadow-template fixtures: both retained their
exact bytes and invoked no save (12 transaction tests passed). This does not
replace testing every supported real-world snapshot. The subsequent full build
passed with 132 unit tests; the previous 26-test browser result remains
applicable because no runtime or browser-test inputs changed.

SingleFile's note selector uses CSS `~=` whitespace-separated references;
commas are part of a reference, not separators. The note-anchor scan and
source patcher now share that tokenization so comma-containing references are
not mistaken for anchors, altered by note deletion or split when adding a
note. A retry regression failed before the fix. The existing synthetic
anchor test was corrected with the user's approval to use the stock format.
The targeted tests passed (50 tests). The full build passed (130 unit tests),
as did the separate browser suite (26 tests). The rebuilt root `main.js`
contains the new reference-tokenization pattern.

A further guarded leaf-detach conflict preserved the external edit and stored
the test draft, with one recovery notice. This view was manually loaded, so
only `onClose` was observed; it does not verify sequential host callbacks. An
attempt to open the registered test view with a file through `setViewState`
left it without a loaded file, so it did not provide that missing evidence.

The installed parse5 8.0.1 exhausted a 768 MiB heap on a synthetic 51 MiB
embedded resource and a 256 MiB heap on 8 MiB. Updating to 8.1.1 uses its
improved tokenizer and fixes upstream parser issues affecting untrusted markup.
With that version, the 8 MiB no-op and edit pass a 128 MiB bounded-heap
regression. A separate 51 MiB probe through the write transaction passed a
no-op without writing and a byte-exact note edit using a 256 MiB heap
(294 MiB RSS at completion). These synthetic probes do not establish a general
resource bound or prove live Obsidian behavior on large snapshots; production
writes remain disabled pending the other safety and compatibility gates.

The user requested offline SingleFile reuse without copying its non-Obsidian
editor appearance. New highlights now obtain the complete stylesheet from
`single-file-core` 1.20.0's API on a separate document. Retaining the
editor/removal rules matters because SingleFile will not insert them when a
stylesheet with that class already exists. The original source is patched only at the
highlight and stylesheet positions; inferred heads are supported when an
explicit body provides a safe insertion point.

The pinned note API was exercised in an isolated hidden iframe, but its
`init`/`addNote` operation requires a live window and creates masks and
listeners. It is not a drop-in for the synchronous byte patcher. The existing
Obsidian-facing note fragment remains pending a safe lifecycle bridge rather
than importing SingleFile's editor UI. Note creation now accepts the supplied
stock fixture's omitted closing tags after reparsing and verifying the inserted
note's body placement; unsafe raw-text, nested-container and table placements
are rejected. An in-memory probe added a note and, after removing the existing
highlight stylesheet only in memory, a highlight to the supplied 29,097-byte
stock-based fixture with its inferred head. The session fixture was unchanged.
In Chrome's installed SingleFile editor, a disposable source-patched copy
opened with both its original note and the newly created note visible. The
new note was edited and saved to a separate session file; the saved HTML
retained its edited text and blue highlight, and an unchanged HTML++ note-text
patch was byte-identical. Headless Chromium also rendered that exact saved file
through HTML++'s sandbox with both notes and the blue highlight visible. This
was source-patcher output, not a live HTML++ editor write. In Obsidian 1.15.1,
the same saved file opened in HTML++ with both notes and the blue highlight
visible. With the user's approval, its disposable vault copy was verified
byte-for-byte and moved to trash; the previous view was restored. A test
Chrome window was left open after user input interrupted its cleanup.

The live check exposed bright SingleFile-style note panels in the HTML++
view. Native notes now use the containing Obsidian window's theme colors,
font and border, with their SingleFile color retained as an accent. These
overrides exist only in the rendered shadow roots; the snapshot's markup and
SingleFile editor styling are unchanged. Theme changes refresh the overrides.
Headless screenshots at 280 and 760 pixels were inspected in light and dark
themes; a second-document test checks pop-out theme ownership. An in-memory
render of the saved stock fixture in a temporary Obsidian tab exposed a
remaining colored blockquote inside a stock note; a regression test failed
before the view-only fix and passed afterward. The original vault file used
to open the temporary view remained byte-identical, and the tab was closed.
In a second temporary view, the fixed styling appeared without the blue
blockquote in Obsidian. The stock note was still partly outside the visible
frame at its saved position; its placement remains unresolved.

The guarded note editor now debounces input for 750 ms using the containing
Obsidian window's timer (the sandboxed iframe cannot run its own timer).
Successful automatic saves retain the existing view and focus; later input
while a write is in flight is saved separately. Closing the editor leaves
its pending timer active, and unloading or closing the view attempts to flush
drafts before clearing it. Multiple drafts can be saved independently when
the source has not changed; external changes with other drafts fail closed.
Focused browser tests cover these cases and a close-time conflict. A second
document test covers timer ownership and cancellation. The tests temporarily
enable the write gate. In a path-restricted test-only view in Obsidian 1.15.1,
typing into a note saved the changed text to the approved disposable file.
However, after a conflicting external edit to that same file, detaching the
test leaf returned normally and removed the iframe while its draft was not on
disk. The detached view no longer had a file, and the draft was only reachable
through the test's retained textarea reference. Thus the browser test's direct
`onUnloadFile` call does not establish real close safety. The test view used
the current source, real Obsidian view and vault APIs, and a notice shim;
production writes were not enabled. The approved disposable file was moved to
trash, the temporary plugin was unloaded, and no test leaf remained.

HTML++ license metadata now matches the user's stated SingleFile policy
(AGPL-3.0-or-later). The license text and SingleFile notice are included in
the release assets, but a release still requires checking its actual assets
and corresponding source.

After these changes, `npm run build` passed with 124 unit tests and
`npm run test:browser` passed 24 tests. The production artifact in the root
was newer than the build start and contained the new blockquote-style
fingerprint. The latest artifact has not been reloaded in Obsidian.
`npm install` and `npm ci` passed after moving core to runtime dependencies;
they reported 10 moderate audit advisories and the existing CLI's Node 24
engine requirement on the local Node 22 installation.

The Phase 3 work was committed and pushed on `commons-adoption`: HTML++
`f9d616a` and commons `f6c2071`. The checkout instructions and original
specification were read before Phase 4 work.

In Obsidian 1.15.1, the command palette found **HTML++: Find in HTML view**
in both the main window and a pop-out. Searching `is` in the visible Example
Domain text showed a match; Next and Previous visibly moved between different
occurrences, and Close dismissed Find in both windows. No snapshot was edited.

The annotation patcher now preserves original bytes for an unchanged highlight
color, note text, or note position. A no-op transaction aborts the atomic
`vault.process` callback without saving, while other errors still propagate;
duplicate note-host attributes are rejected for text edits and deletion.
Regression tests failed for each new behavior before the fixes. A disposable
vault file confirmed that Obsidian propagates the callback's exact error and
leaves file contents and modification time unchanged; the file was removed.
The six separately supplied Example Domain files were also read without
modification: unchanged highlight colors, note text, and note positions
produced byte-identical output for each applicable annotation. This is not
yet a no-op round trip across every supported real fixture. The separately
supplied 4,374,164-byte vault snapshot also passed unchanged-color checks for
all 10 native highlights (11 fragments), without modifying the file.
The existing over-50-MiB warning now uses the file's byte size instead of its
decoded character count, with a regression test for multibyte content.
An unchanged patch no longer reloads the iframe; a browser regression
confirmed that the previous behavior did reload it.
An annotation action other than an automatic note-text save refuses to proceed
while another note has unsaved text. If a draft appears during an unrelated
in-flight write, the write can finish but
the viewer preserves the draft instead of reloading, and further annotation
writes are blocked until the user copies it and reopens the snapshot. Browser
regressions demonstrated both unsafe paths before the safeguards.
External refresh now renders the source it just checked for unsaved drafts,
without a second asynchronous read in which a new draft could be lost. Tests
cover a draft created during the read and the former second-read race.

Headless Chromium rendered the five separately supplied annotated files
through the HTML++ sandbox. Their native highlight fragments and note text
survived, and the highlight IDs resolved. This is a read-only rendering
check, not an Obsidian or stock-editor round trip. The two older saved
highlight-deletion fixtures were no longer available at their supplied paths.

Navigation now ignores stale IDs without SingleFile's highlight class. Two
regressions failed before the fix. The user explicitly authorized correcting
the two older ID-only test fixtures to contain native highlight classes,
overriding the original specification's restriction on changing tests.

The guarded editor now retains the preceding source for one **Undo last
annotation write** command in the current view. Undo uses the same byte and
stale-file checks as a normal write, refuses unsaved note drafts, and clears
its in-memory history on reopen or external reload. It is unavailable while
the production write gate is disabled; it is not a persistent `.bak`.

The highlight source patcher now rejects selections in raw-text and title
elements, select options, SVG and MathML. Inserting HTML spans there can change document
content or structure rather than create a highlight. Synthetic regression
cases are kept in the unit tests; each failed before the safeguard.
Note text edits now reject NUL, carriage returns and unpaired surrogates that
cannot round-trip through an HTML textarea or UTF-8. An unchanged textarea value
also preserves an existing carriage-return entity byte-for-byte; valid Unicode
remains supported. Focused regressions failed before these fixes.
Text edits also reject a textarea with duplicate attributes.

Note edits, moves and deletion can retry once after an external change only if the original
and current files have one identical note host, one identical native anchor,
a matching stock-format cite selector, and matching source paths and ancestor
start tags. Ambiguous references, changed targets, invalid UTF-8, and a second concurrent change fail closed. Undo uses
the externally changed source as its baseline. Recolor and deletion of a native
highlight can also retry once when every native fragment, its source path and
ancestor start tags are unchanged. Creating a highlight or note can retry only
when the sole external changes are within existing comments before the explicit
HTML root; the document and all non-comment header bytes must match. A guarded
Chromium editor-flow test covers these retries, conflicts, undo, and preserving
unrelated external changes; the production gate remains disabled.

In a guarded Chromium test, an external reload picked up synthetic changes to
native highlight colors, an added highlight, and note text. An earlier
change/blur batching test remains in place alongside the timed debounce test.
On frame load and external reload, notes with a recognized stock-format cite
but no matching native anchor are reported in a notice (up to five IDs plus a
remaining count); their content is left
untouched. This detects that native-note orphan case only: it is not the
requested cached-selector reconciliation or persistent orphan list.
After reloading the verified bundle in Obsidian 1.15.1, a disposable synthetic
snapshot with a missing anchor displayed the notice for note 7 and retained the
note's visible text. The original view was restored and the unchanged test
file was moved to trash. A first CLI creation attempt produced an unintended
`.md` test file; its contents were checked and it was also moved to trash.

The user opened the disposable stock-based fixture in Chrome's updated
SingleFile editor, edited its note, and supplied the saved HTML. The saved
file retains the HTML++-patched blue highlight and edited note. Unchanged
highlight and note patches were byte-identical on that save. In Obsidian
1.15.1, a temporary vault copy opened in HTML++ with the blue highlight and
edited note visible; the copy was removed after verifying its unchanged hash.
This is one round trip of source-patched content, not a live HTML++ editor
write or proof of all annotation operations. No original snapshot was modified.
Cache/orphan reconciliation, broader stale-file retry for creation, optional
backup, large-file behavior, and the stock
SingleFile and Zotero compatibility gates beyond this case remain to be established. The
production write gate stays disabled.

Zotero 9.0.3 opened the existing synthetic linked attachment after the HTML++
source patchers recolored a highlight and changed its note. The reader displayed
the changed note. The same link was then temporarily given the stock-based,
source-patched Example Domain fixture; the reader displayed its blue highlight
and edited note. The linked test file was restored byte-for-byte after each
check. Neither check is a live HTML++ write or proof of broader compatibility.
The two previously supplied MyNorthwest annotated saves are no longer at their
original Downloads paths, so their note and highlight no-op checks could not be
run. Continue with the available stock and synthetic fixtures; do not require
the user to find those files.

The earlier Phase 4 validation passed with 113 unit tests;
`npm run test:browser` passed 17 tests. The fresh root `main.js` contained the
unanchored-note notice fingerprint and was newer than the build start. The
rebuilt plugin was reloaded for the disposable notice check described above.
These results predate the latest retry changes.
A disposable HTML++-patched fixture based on the supplied stock note save is
available in this session's files as `phase4-stock-based-roundtrip.html`
(SHA-256 `bf8eb76e611d46ef2b739c252af4f95cd39b354ebca4bcaf2fc1f7eb45d38556`).
It retains the stock header and all three scripts, with one added blue
highlight and note text `HTML++ round-trip note`; the source save is unchanged.

## Next session — Phase 4: safe write-back plus outstanding Find verification

The following is the historical handoff that started this phase. The live Find
check has since passed as described above; the remaining write-back work has not.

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
