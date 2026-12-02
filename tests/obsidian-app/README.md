# EXPERIMENTAL: real-Obsidian test instance (this repository only)

Status: prototype under evaluation. Do not copy this setup or these instructions into `AGENTS.md`, other plugins, the plugin template, `obsidian-commons`, or the global rules until the user accepts it. It is a candidate for the commons Phase 5 "Real-Obsidian smoke test" once proven.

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
- A reported failure becomes a failing automated test (reproduce in the test vault or browser suite, with a minimal fixture copied only with the user's approval) before any fix. Ask for a re-check only when tests cannot capture the behavior.
- When Main and the test vault disagree, find the condition responsible and add it to the test vault rather than mirroring Main.
