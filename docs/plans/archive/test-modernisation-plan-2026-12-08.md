# Test Modernisation Plan

- **Status:** `completed`
- **Progress:** `12 / 12` items complete
- **Branch:** `main`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/development.md`

---

## Goal

Cut the unit suite's ~105 s wall time and its timing flakes under load, and give it a layered shape (unit / DOM / tooling) with focused scripts. The 2026-12-08 audit measured 3,022 tests in 122 files: `node --test` already runs files in parallel (541% CPU), so wall time is set by the slowest file, and 464 tests (110 over 1 s) sleep on real wall-clock timers because no test used virtual time.

## Non-Goals

- No `src/` or `extension/` behaviour changes; a bug exposed by virtual time is logged, not fixed here.
- The fixture smoke layer is `T-020`; source-text regex assertions are `T-022`.
- No test framework swap: stay on `node:test` + jsdom.

## Audit Baseline (2026-12-08, 16 cores, Node 22)

| Finding | Measure |
|---|---|
| Full suite wall time | 105 s; per-file CPU sum 520 s |
| Long-pole files | `video-control` 69 s (191 tests in one 6,064-line file), `subreddit-archive-paging` 33 s, `tweaks-popup` 27 s, `saved-search-integration` 26 s, `post-discovery` 24 s (10,699 lines) |
| Real-time sleeps | 464 tests > 300 ms, 110 > 1 s; 0 files used fake timers |
| jsdom in non-DOM tests | `helpers/worker-env.cjs` pulled jsdom through `helpers/dom.cjs` (~270 ms per process) |
| Hand-rolled harnesses | 87 files build their own `JSDOM`, 39 their own `vm` context, 39 their own sleep/flush helpers |
| Layers | unit, DOM and subprocess tooling tests share one glob; no `test:unit`, `test:dom`, `test:tooling` or `test:watch` |

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`M01`, `M02`, …) so commits, PRs, and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file from `docs/plans/active/` to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Phase 1 — Foundation

- [x] **M01** Virtual time helper and jsdom-free helper path: `installClock(t, target)` on `@sinonjs/fake-timers` for jsdom windows and vm sandboxes, `createPage(t, { clock })`, clock-aware `flushAnimationFrames`, `helpers/ext.cjs` and a lazy jsdom require.
  - *Files:* `package.json`, `tests/helpers/clock.cjs`, `tests/helpers/ext.cjs`, `tests/helpers/dom.cjs`, `tests/helpers/flush.cjs`, `tests/helpers/worker-env.cjs`, `tests/helpers/index.cjs`, `tests/tooling/tooling-helpers.test.cjs`
  - *Verify:* `node --test tests/tooling/tooling-helpers.test.cjs`; requiring `tests/helpers/index.cjs` loads no jsdom.

## Phase 2 — Long Poles (virtual time + verbatim file splits)

Each item keeps every test name and assertion, moves tests verbatim when splitting, and targets ≤ 5 s per resulting file.

- [x] **M02** `video-control`: split by concern and move hover/settle/preview waits to virtual time.
  - *Files:* `tests/dom/video-control*.test.cjs`
  - *Verify:* same test count; each file ≤ 5 s standalone.
- [x] **M03** Subreddit archive: `subreddit-archive-paging`, `subreddit-archive`.
  - *Files:* `tests/dom/subreddit-archive*.test.cjs`
  - *Verify:* same test count; each file ≤ 5 s.
- [x] **M04** Popup and extension UI: `tweaks-popup`, `unified-extension-ui`, `removal-popup`, `removed-profile-section`.
  - *Files:* those suites
  - *Verify:* same test count; each file ≤ 5 s.
- [x] **M05** Search flows: `saved-search-integration`, `history`, `room-search-flow`, `mobile-search-lifecycle`, `global-search-ui`, `own-list-search`, `search`, `profile-search`. Done: `saved-search-integration` split in three; its single-test `-large` part (~13 s, 12,000-record fake-indexeddb ingest) and `profile-search` (~7 s jsdom setup) stay CPU-bound.
  - *Files:* those suites
  - *Verify:* same test count; each file ≤ 5 s.
- [x] **M06** Discovery: `post-discovery` (split), `reverse-search`, `visual-search-ui`, `discovery-engine`.
  - *Files:* those suites
  - *Verify:* same test count; each file ≤ 5 s.
- [x] **M07** Data and worker: `chat-store-v2`, `cache`, `chat-account-state`, `api`, `global-backfill`, `native-cache-capture`, `chat-ownership`. Done: `cache` 9→2.9 s, `chat-account-state` 6.7→1.4 s, `api` 5.3→2.6 s, `native-cache-capture` 3.7→2.1 s; `global-backfill` (5.5 s) and `chat-ownership` are fake-indexeddb CPU-bound; `chat-store-v2` (14 s, no timers) waits on `T-023`.
  - *Files:* those suites
  - *Verify:* same test count; each file ≤ 5 s.
- [x] **M08** Page features: `page-arrival`, `raffle`, `embed-player`, `unread-comments`, `thread-restore`, `post-page-bridge`, `content-mute`.
  - *Files:* those suites
  - *Verify:* same test count; each file ≤ 5 s.

## Phase 3 — Layers, Scripts and Guards

- [x] **M09** Three-layer layout: `tests/unit/` (no jsdom, no subprocess), `tests/dom/` (jsdom components) and `tests/tooling/` (build, package, typecheck subprocesses); pure-logic suites that only used jsdom incidentally move to vm or plain Node.
  - *Files:* `tests/**`, `docs/FEATURE-MAP.md`, `scripts/check-repo-health.mjs`
  - *Verify:* no `tests/unit/` file loads jsdom; `npm run check` passes.
- [x] **M10** Scripts and docs: `test` (all), `test:unit`, `test:dom`, `test:tooling`, `test:watch`, explicit `--test-concurrency`; CI keeps the full suite; `docs/guides/development.md` documents the layers and virtual time.
  - *Files:* `package.json`, `.github/workflows/build.yml`, `docs/guides/development.md`, `AGENTS.md`
  - *Verify:* each script runs green.
- [x] **M11** Regression guard: `npm run check` flags new wall-clock sleeps of 50 ms or more in `tests/` outside an allowlist.
  - *Files:* `scripts/check-repo-health.mjs`
  - *Verify:* a planted sleep fails the check.
- [x] **M12** Verification: before/after wall time and three consecutive green full runs under parallel load. Done 2026-12-08: 3,029 tests green three runs in a row at 51.1, 51.1 and 51.1 s (1,430% CPU) against 105 s (541% CPU) before; `check`, `lint` and `typecheck` green. Path-sorted `node --test` globs ran `tests/unit/` last (63–68 s), so `scripts/run-tests.mjs` starts the slowest files first.
  - *Files:* this plan, `scripts/run-tests.mjs`, `package.json`, `docs/guides/development.md`
  - *Verify:* `npm run test:quiet` ×3 green; wall time recorded here.

---

## Outcome

- Wall time 105 s → 51 s; the suite is now CPU-bound, so the remaining floor is jsdom setup and two fake-indexeddb suites: `chat-store-v2` (~14 s, `T-023`; since cut to ~3 s by fake-indexeddb 6.2.9) and `saved-search-integration-large` (~13 s, a 12,000-record ingest).
- Remaining real-time waits carry a `// real-time:` reason (fake-indexeddb turns, broker races without a window).

## Open Decisions / Risks

- Virtual time can hide a real ordering dependency on jsdom-internal timers; suites that need it stay on real time with a comment.
- Splits change `tests/` paths, so `docs/FEATURE-MAP.md` rows use globs such as `tests/dom/video-control*.test.cjs`.
