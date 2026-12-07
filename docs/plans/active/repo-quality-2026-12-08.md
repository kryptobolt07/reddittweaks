# Repo Quality — Code Health Second Pass

- **Status:** `in-progress`
- **Progress:** `4 / 6` items complete
- **Branch:** `chore/repo-quality-2`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/module-structure.md`, `docs/guides/development.md`

---

## Goal

Address the structural and tooling weaknesses a senior outside contributor would flag: redundant utility copies scattered across the codebase, the incomplete feature-map coverage check, the `globalThis` service-locator coupling, style blobs counted as TypeScript, and the absence of fixture-based browser tests in CI. Each item is independently actionable — work them in any order or in parallel.

## Non-Goals

- Live Reddit E2E tests in CI (impractical: requires a real Reddit session and Reddit's bot detection blocks headless browsers).
- Eliminating the `globalThis` extension pattern entirely — it is load-order-required by the content-script injection model. The goal is documentation and type-safety, not removal.
- Rewriting working features.
- Changing user-visible behaviour.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`Q01`, `Q02`, …).
- When `X == Y`, update `Status` to `completed`, move this file to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Phase 1 — Duplicate utilities

- [x] **Q01** Consolidate the seven copies of `adoptCss` into a single shared helper.
  - *Context:* Identical 12-line fallback for `RTCore.adoptStyles` exists independently in `src/media/download-ui.ts`, `src/posts/comment-ergonomics.ts`, `src/posts/unread-comments/helpers.ts`, `src/feeds/content-mute/settings.ts`, `src/feeds/subreddit-archive/dom.ts`, `src/visual-search/reverse-search.ts`, and `src/visual-search/controller/helpers.ts`. Every copy first delegates to `globalThis.RTCore?.adoptStyles` and falls back to a manual `<style>` injection.
  - *Suggested approach:* Promote `src/posts/unread-comments/helpers.ts`'s export (already the cleanest signature) to `src/core/adopt-css.ts`, update all callers to import from there, and delete the inline copies. Modules that live in IIFE bundles and cannot use ES imports should keep their local copy with a note explaining why.
  - *Agent note:* Verify which files are compiled as IIFE bundles vs. ES modules before removing local copies — an IIFE bundle cannot import from another module at runtime.
  - *Files:* `src/core/adopt-css.ts` (new), `src/media/download-ui.ts`, `src/posts/comment-ergonomics.ts`, `src/posts/unread-comments/helpers.ts`, `src/feeds/content-mute/settings.ts`, `src/feeds/subreddit-archive/dom.ts`, `src/visual-search/reverse-search.ts`, `src/visual-search/controller/helpers.ts`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check && npm run test:quiet`
  - *Outcome:* All seven copies behaved identically (only input typing differed), so all were replaced by `src/core/adopt-css.ts`, the lenient signature (`doc` may be null; empty `cssText` removes the sheet). The IIFE caveat does not apply: esbuild bundles every `src/` module, so files wrapped in an internal IIFE can still import. Four importers of the old helper exports now import from core.

- [x] **Q02** Consolidate the four independent `serial` promise-queue implementations.
  - *Context:* `src/accounts/account-broker.ts`, `src/posts/archive-memo.ts`, `src/posts/recent-searches.ts`, and `src/posts/removal-store.ts` each implement the same "chain onto a tail promise, suppress rejection on the tail" pattern with minor signature variations.
  - *Suggested approach:* Extract to `src/core/serial-queue.ts` with a generic `serial<T>(key, run)` and a `SerialQueue` class for the keyed variant. Update callers. Same IIFE caveat as Q01 applies.
  - *Files:* `src/core/serial-queue.ts` (new), the four source files above, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check && npm run test:quiet`
  - *Outcome:* `src/core/serial-queue.ts` exports `createSerialQueue<K>()` (the `recent-searches` implementation moved verbatim); `account-broker` now delegates to it with one constant key. `removal-store` (returns `job.finally(cleanup)`, one microtask later, with an unsuppressed tail) and `archive-memo` (an unkeyed chain awaiting `load()` first) behave differently and keep their own code with a one-line comment. `account-broker.json` allows the changed `queue`/`serial`.

---

## Phase 2 — Tooling gaps

- [ ] **Q03** Add a feature-map completeness check: every `src/` file must appear in at least one row of `docs/FEATURE-MAP.md`.
  - *Context:* `npm run check` currently verifies that paths listed in the map exist on disk, but does not verify that all source files are listed. A new module can be added silently without being registered.
  - *Suggested approach:* Extend `scripts/check-repo-health.mjs` with a new `feature-map-coverage` check that collects all `src/**/*.ts` paths, strips them against the map rows, and fails with the unlisted paths. Add a small allowlist for intentionally unlisted paths (e.g. type-only files, index re-exports) if needed.
  - *Agent note:* The check will initially fail on any files already missing from the map — fix the map first, then add the check, so CI is green from the first commit.
  - *Files:* `scripts/check-repo-health.mjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check` passes with zero unlisted files reported.

- [ ] **Q04** Add a fixture-based headless browser smoke test runnable in CI.
  - *Context:* The `npm run preview` fixture server already serves synthetic Reddit-like HTML. The Playwright setup (`scripts/live/browser.mjs`) already exists. What is missing is a headless CI step that loads the unpacked extension against the fixtures and asserts that key UI mounts (chat search control, feed filter menu, comment threadlines) appear without a live Reddit session or credentials.
  - *Suggested approach:* Create `scripts/fixture-smoke.mjs` using Playwright with `--load-extension artifacts/reddit-chat-search` pointed at the preview server. Assert at minimum: the extension initialises without console errors, `[data-rcs-ui]` mounts in the chat fixture, and `[data-rt-ui="list-filters"]` mounts in the feeds fixture. Add an `npm run test:smoke` script and a `.github/workflows/smoke.yml` that runs it on push to `main`.
  - *Agent note:* The workflow needs `xvfb-run` or the `ubuntu-latest` runner's virtual display for Chrome. Keep the smoke test read-only and dependency-free — no npm packages beyond Playwright (already a dev dependency if used by live tests; check first).
  - *Files:* `scripts/fixture-smoke.mjs` (new), `.github/workflows/smoke.yml` (new), `package.json`, `docs/guides/development.md`
  - *Verify:* `npm run test:smoke` passes locally against the preview server; CI run green on a test branch.

---

## Phase 3 — Structural documentation

- [x] **Q05** Document and type-annotate the `globalThis` namespace contract.
  - *Context:* The extension uses ~30 `globalThis.*` slots (`RTCore`, `RTPostModel`, `RTRemovalStore`, etc.) as a service locator. This is load-order-required by the content-script injection model and cannot be removed, but it is currently undocumented — a new contributor has no map of which slots exist, what they expose, or in what order they become available.
  - *Suggested approach:* Audit all `globalThis.RT*` and `globalThis.RCS*` assignments across `src/`. Add a section to `docs/guides/module-structure.md` listing each slot, the file that writes it, and the files that read it. Verify that every slot is already covered by `types/extension.d.ts` or `types/discovery-globals.d.ts`; add missing declarations. This is documentation and types only — no runtime changes.
  - *Files:* `docs/guides/module-structure.md`, `types/extension.d.ts`, `types/discovery-globals.d.ts`
  - *Verify:* `npm run typecheck` still passes; new section is present in the guide.
  - *Outcome:* Added a "Global namespace contract" section to `docs/guides/module-structure.md`: writer/reader/type/world rules, manifest and entry load order, and a table of the ~100 `RT*`/`RCS*` slots grouped by context (worker, isolated-boot, posts-boot, posts-idle, chat-idle, MAIN-world entries, on-demand tools, popup). Every slot was already declared, in `types/*.d.ts` or colocated with its writer via `declare global`; `RTLiveSubredditFilters`/`RTLiveSubredditFiltersDebug` got real shapes in place of `object`. Remaining opaque slots are logged in `docs/TODO.md`.

- [x] **Q06** Separate CSS style blobs from TypeScript source in the line-count and complexity picture.
  - *Context:* Four files (`subreddit-archive-styles.ts` 1,785 lines, `visual-search-styles.ts` 1,583 lines, `content-mute-styles.ts` 1,301 lines, `unified-search-styles.ts` 503 lines) are almost entirely raw CSS inside template literals. They inflate TypeScript metrics and confuse agents scanning for logic to modify.
  - *Suggested approach:* Evaluate whether these can be moved to `.css` files loaded via the build step (esbuild supports `--bundle` with CSS). If the shadow-DOM / adoptedStyleSheets injection pattern makes that impractical, at minimum rename them to `*-styles.css.ts` or move them to a `src/styles/` subdirectory so tooling and agents can exclude them from logic searches. Update `docs/FEATURE-MAP.md` and `tsconfig` paths accordingly.
  - *Agent note:* This is a "evaluate and decide" item — if the build complexity of moving to real CSS files is high, the rename/move approach gives most of the benefit at low cost. Document the decision either way.
  - *Files:* `src/feeds/subreddit-archive-styles.ts`, `src/visual-search/visual-search-styles.ts`, `src/feeds/content-mute-styles.ts`, `src/chat/unified-search-styles.ts`, `docs/FEATURE-MAP.md`, build config if changed.
  - *Verify:* `npm run check && npm run package && npm run verify:package`
  - *Outcome:* Renamed the five generated style modules (the four listed plus `src/media/download-media-styles.ts`) to `*.css.ts` with `git mv`, so tooling and agents can skip them with one `**/*.css.ts` glob. Real `.css` files were rejected: the `extension/*-styles.js` outputs are lazy `document_idle` scripts that the manifest and package scripts order by name, tests load them through `readStyleModule`, and `content-mute-styles` is a fixture build entry, so real CSS would need a wrapping build step, a new injection path and test changes. Output filenames are unchanged; only `scripts/build.mjs` entry paths, two entry imports and the `tests/helpers/bundle-inputs.cjs` suffix regex changed.

---

## Open Decisions / Risks

- **IIFE vs ES module boundary (Q01, Q02):** Some source files compile as self-contained IIFEs that cannot import from other modules at build time. Before removing any local copy of a utility, confirm the consuming file is an ES module. If it is an IIFE, keep the local copy with a `// IIFE: cannot import` comment.
- **Playwright version (Q04):** Confirm Playwright is already a dev dependency before adding the smoke workflow. If it is not, evaluate whether the dependency cost is worth it or use Puppeteer instead.
- **CSS build approach (Q06):** Moving to real `.css` files requires verifying that esbuild can inject them into shadow DOMs via `adoptedStyleSheets` at the same point in the lifecycle as the current template-literal approach. If it cannot, the rename/move approach is the fallback.
- **New redundancies found during Q01/Q02:** If other duplicated utilities are found during the audit (e.g. DOM factory `make()` helpers appear in 6+ files), add them as `Q07`, `Q08`, etc. and update `Progress: X / Y`.
