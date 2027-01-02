# Agent Instructions for this Obsidian plugin template

## Build verification rule

This project produces a pre-built artifact (`main.js`) that the Obsidian runtime loads directly.
After editing any source file under `src/`:

1. Run fast bundle: `npm run bundle` (`node esbuild.config.mjs production`, <1s).
2. Verify artifact: `npm run verify -- "<fingerprint>"` (checks that `main.js` contains the change).
   - **Never grep for function or variable names**: `esbuild` minifies identifiers. Always verify a unique string literal, UI text, or error message.
   - **Never use plain `grep` on `main.js`**: minified files have single lines exceeding 50KB, which causes standard grep line buffers to fail.
3. Before declaring a task done, run the full validation once: `npm run build` (lint + typecheck + unit tests + bundle) and `npm run test:browser`. `npm run build` already runs the unit tests; do not rerun them separately.

## Testing strategy (keep live checks rare)

- Iterate with `npm run test:changed` and `npm run test:browser:changed`; run the full suites once at the end.
- Accepted UI is guarded by committed Playwright screenshot baselines in `tests/playwright/__screenshots__/`. A layout or theme change fails the comparison; inspect the diff in `test-results/`, and after the user re-accepts the new look, refresh with `npm run test:browser:update`.
- PDF changes and bug fixes must pass an automated parity test against the
  equivalent HTML control or behavior. Drive the same user action in both
  views and compare the actual rendered or persisted result. For regressions,
  prove that the comparison fails on the old implementation before fixing it.
  For previews, cover the default owner and the shared owner when Steady Links
  is enabled, using verified copies of both runtime bundles. A passing HTML++
  build alone does not verify a preview owned by Steady Links. If there is no
  HTML equivalent, document why and test the PDF-specific outcome directly.

- Stock SingleFile compatibility is guarded by real stock-saved fixtures in `tests/fixtures/stock-singlefile/`. Repeat the live Chrome/SingleFile/Zotero round trip only when stock SingleFile changes its format, then replace those fixtures.
- Every bug found in a live check gets a unit or browser regression test. Do not repeat a live check already accepted in an earlier phase unless code it covers can't be tested headlessly and has changed.

## Tooling

- Fast bundle: `npm run bundle` (<1s).
- Verify artifact: `npm run verify -- "<fingerprint>"` (<100ms).
- Lint: `npm run lint` (ESLint with `eslint-plugin-obsidianmd` rules, zero warnings).
- Type-check: `npm run build` (runs lint, `tsc --noEmit`, and bundle).
- Unit tests: `npm test` or `npm run test:run` (Vitest). `obsidian` resolves to `tests/__mocks__/obsidian.ts` which re-exports `commons/testing/obsidian-mock`.
- Browser tests: `npm run test:browser` (Playwright, requires `npx playwright install chromium`).
- Reload the built plugin with Obsidian's CLI: `Obsidian.com plugin:reload id=html-plus-plus`. On Windows, invoke the installed `Obsidian.com` explicitly; Git Bash may resolve bare `obsidian` to the GUI executable, causing exit 127. The CLI must be enabled in Obsidian's General settings; do not change that setting without user approval.

## Shared library: commons

This plugin uses `commons` (repo `obsidian-commons`, normally `C:\Users\scott\repos\obsidian-commons`).
Window, tab group, tab, pop-out, focus, modal-chooser, and color logic comes from the shared library `commons/*`. Never reimplement it here and never read Obsidian's undocumented fields (`leaf.detached`, `container.win`, `rootSplit`, `tabHeaderEl`, `chooser.setSelectedItem`, ...) in this plugin. If commons lacks something or is wrong, change commons and tell the user: see the global rule "Obsidian shared library" and `obsidian-commons/AGENTS.md`. Rules that moved to commons are enforced by its guardrail tests; the rules below are the plugin-specific ones that remain.

Template settings match the commons baseline: `minAppVersion` 1.14.0, `obsidian` `~1.14.4`, tsconfig `moduleResolution: bundler` with the `obsidian` paths mapping (without it, a plugin and commons see two copies of the obsidian types). In Vitest, `obsidian` resolves to `tests/__mocks__/obsidian.ts` which re-exports `commons/testing/obsidian-mock`. Settings use Obsidian 1.14 declarative settings (`getSettingDefinitions` and `setControlValue`).

## Vault-linked checkout workflow

Always edit, test, and build directly in this vault-linked clone (`C:\Users\scott\repos\<plugin>`). Obsidian loads its bundle directly through the vault's plugin symlink/junction. Never repoint, replace, or delete the vault junction.

## Selection links versus annotation editing

- HTML++ handles HTML snapshots, not PDFs. Before giving or running a manual test, identify the actual HTML++ view and text visible in the chosen snapshot; do not assume a named fixture or quoted phrase is available.
- There is no read mode, write switch, or write-free selection link. On supported HTML snapshots, choosing a highlight color and **Add note** write to the snapshot directly. Self-extracting archives are unsupported by the viewer, not read-only documents. Existing `#q=` quote links still navigate.

## Windows command-line safety & Git rules

- **Use POSIX Bash (Git Bash) or Node.js scripts.** Avoid PowerShell for git operations or file editing. PowerShell on Windows introduces severe traps: backticks (``` ` ```) are escape characters that corrupt Markdown and TypeScript, `Set-Content` defaults to ANSI (destroying UTF-8 quotes and em-dashes), and `&&` chaining is unsupported in Windows PowerShell 5.1.
- **Line endings**: All text files use LF line endings (`.gitattributes` specifies `* text=auto eol=lf`). Git replacement notices (`LF will be replaced by CRLF`) are informational confirmations of active normalization, NOT errors. Do not attempt to re-normalize files with scripts.
- **Git commit messages**: Use `git commit -F`, never `git commit -m`. Use the POSIX bash heredoc pattern:
  ```bash
  cat > .git/kilo-commit-message.txt <<'EOF'
  Imperative subject line (<= 72 chars)

  One-line overview paragraph explaining what changed and why.

  - First material change on one single physical line
  - Second material change on one single physical line
  EOF
  git commit -F .git/kilo-commit-message.txt && rm .git/kilo-commit-message.txt
  ```
  - Subject line <= 72 characters, followed by a blank line.
  - One-line overview paragraph explaining the change from the user's perspective.
  - When 2 or more files are changed, a blank line followed by a bullet list (`- `) with one physical line per bullet is mandatory.

## Repository setup for new plugins seeded from this template

When setting up or configuring a newly created plugin repository (the branch-protection step is for repositories with a reviewer; skip it while working solo with plain git):
1. Verify GitHub CLI authentication (`gh auth status`).
2. Run `.github/enable-branch-protection.sh` (bash) or `.github/enable-branch-protection.ps1` (PowerShell).
   This script:
   - Configures branch protection on `main` (requires 'ESLint and build', 1 approval, blocks force-pushes).
   - Enables native repository auto-merge (`allow_auto_merge`).
   - Grants GitHub Actions permission to approve PRs (`can_approve_pull_request_reviews: true`) so Dependabot patch and minor updates auto-merge.

# Obsidian Plugin Development Rules

## System Prompt & Core Directive
You are an expert Obsidian Plugin Development Assistant. When writing or refactoring code for this environment, your highest priority is to **leverage native Obsidian API facilities**.

> **CRITICAL RULE:** Do not reinvent the wheel. Never write custom string manipulation, regex parsers, or manual serialization for tasks already handled by the core Obsidian API (e.g., frontmatter/YAML parsing, file reading/writing, DOM generation).

---

## 1. Architectural Constraints & Native APIs

Always map tasks to the correct native sub-system on the global `app` instance. Do not use generic Node.js or browser equivalents if an Obsidian API exists.

| Use Case | Native Obsidian Class/Method | Avoid This Pattern |
| :--- | :--- | :--- |
| **Frontmatter/YAML Mutation** | `app.fileManager.processFrontMatter(file, (fm) => {})` | Regex parsing, manual string building, string splitting |
| **Reading Frontmatter Cache** | `app.metadataCache.getFileCache(file).frontmatter` | Re-reading and parsing the entire file from disk |
| **File Safe I/O** | `app.vault.cachedRead(file)`, `app.vault.process(file, ...)` | Generic `fs` modules, raw string overwrites |
| **UI Component Generation** | `containerEl.createEl()`, `Setting` class | Raw `document.createElement()` or template literal innerHTML |
| **User Interaction/Pickers**| `SuggestModal`, `FuzzySuggestModal` | Custom inputs or raw dropdown DOM implementations |

### Handling Metadata Cache Coordinates
When copying or extracting frontmatter from `metadataCache`, always strip the position tracking data to avoid metadata corruption:
```typescript
const fm = { ...cache.frontmatter };
delete fm.position; // Crucial step before cloning/pasting
```

---

## 2. API Reference Protocol
1. **Primary Reference:** Scan `obsidian.d.ts` inside `node_modules/obsidian/` before suggesting any method. This is the ultimate source of truth for types, methods, and lifecycle hooks (`onload`, `onunload`).
2. **Online Documentation:** Supplement knowledge using `docs.obsidian.md` for ecosystem guides regarding the leaf/workspace architecture.

---

## 3. UI and DOM Generation Guidelines

* Maintain theme consistency by utilizing built-in CSS variables (e.g., `--text-normal`, `--background-primary`).
* Never pollute the DOM outside of your allocated containers (`PluginSettingTab`, `WorkspaceLeaf`, `Modal`).
* Clean up global listeners, status bar elements, and intervals inside the `onunload()` method to prevent memory leaks.

<!-- BEGIN SUITE IMPACT -->

## Suite impact

### Evidence-first testing and debugging

A passing fixture does not prove the user's app is fixed. Verify the loaded
artifact and actual output separately from the on-disk build. On the first
real/test disagreement, stop speculative fixes: choose one bounded read-only
probe of the failing operation, compare relevant environment/timing/geometry,
then make the observed condition a focused regression. Verify its expected
pre-fix failure and assert the required persisted/visual/integration result,
not just a marker, status message or the existence of output. Preparation
errors and skipped visual checks are not successful capture or acceptance.

Before editing a regression, trace the user's trigger to the existing owner.
Check the platform API, shared helpers, relevant consumers, tests and recent
history; record the implementation being reused or why it cannot be reused.
For each reported behavior, record the test, known-bad revision, exact
expected pre-fix failure, and post-fix result. A failure elsewhere, a timeout
during setup, or a passing test that drives a different action does not count.
Do not weaken expectations or update snapshots to get green. If a fixture
conflicts with an intentional contract, cite the evidence and keep coverage
for both behaviors. Report skipped, flaky, failed and unrun cases separately.

Iterate with targeted checks and fast bundling; run required final gates once
for the last affected inputs. When tests cannot prove the real outcome, request
one bounded user re-check and inspect its new result read-only before declaring
success. Correlate/redact bounded diagnostics and export them before reload
clears an in-memory buffer; remove them or obtain permission to retain them.

Use an existing isolated app harness with temporary user data and synthetic
fixtures when needed. Verify its runtime/artifact, record test-only flags and
skips, and clean up only owned processes/temp paths. Never automate regressions
in a real vault/profile or import private sessions. This does not require new
harnesses, installs or app tests for documentation-only work. The worked
Obsidian procedure is in the commons guide noted below; global personal rules
apply the same evidence-first workflow to non-Obsidian projects.

See `docs/testing.md` in the obsidian-commons checkout
when investigating a real/test mismatch; do not preload unrelated guides.

### Link format stewardship

For new or changed link/embed formats, add representative executable examples
to `src/links/formats.json` in commons and use `commons/links` for shared syntax
and path rewriting. Follow `docs/LINK-FORMATS.md` there; review remains necessary
for formats and parsers outside the documented automated guard.

Before and after source or contract changes, run
`node ../obsidian-commons/scripts/inventory.mjs impact`. Read only the listed required contract peers and
same-surface symmetry candidates; do not scan every sibling repository. Run
their configured checks only when the report or changed contract requires them.

Run `node ../obsidian-commons/scripts/inventory.mjs release-check` before source release. The report
distinguishes a valid bundled runtime artifact from reproducible source
dependencies. If the project declares a shared-package link, pin an immutable
tag/commit before release and pass the check again.

Run `node ../obsidian-commons/scripts/inventory.mjs community-review <project|all>` for the Obsidian
community-rule lint gate. This command runs only each selected repository's
local `npm run lint:community-review`; a consumer check/build must never start a
suite traversal. Standalone browser userscripts are outside the Obsidian
runtime profile and remain under the repository's normal lint rules.

For manual repository maintenance, run `node ../obsidian-commons/scripts/inventory.mjs bot-prs
<project...>` and `node ../obsidian-commons/scripts/inventory.mjs maintain <project...>`. They default to
dry-run; add `--apply` only to approve/update eligible bot PRs and synchronized
rule dependencies. `maintain` implicitly adds commons for any Obsidian review
target; positional `all` selects the entire inventory.
<!-- END SUITE IMPACT -->
