# Repository Overhaul & Agent-Agnostic Development System Plan

- **Status:** `complete`
- **Progress:** `23 / 23` items complete
- **Branch:** `refactor/o22-split-god-files`
- **Last Updated:** `2026-12-07`
- **Related Specs:** `docs/guides/development.md`, `docs/guides/verify-loop.md`, `docs/guides/release-process.md`
- **Scope:** Repo organization, agent-agnostic instructions & tracking (`TODO.md`, structured plans, living specs), automated drift & lint checks, dead-code cleanup, and staged architectural refactor.
- **Compatibility:** Must work identically across Claude Code, Codex, Antigravity, Cursor, Gemini CLI, OpenCode, and human contributors; must preserve Chrome + Firefox AMO reproducible packaging (`npm run verify:package`, `npm run verify:firefox`, `npm run lint:firefox`).

---

## Core Design Principles

1. **Git-native & tool-agnostic:** Every workflow, template, checklist, and check lives in plain Markdown + standard Node/Python CLI scripts (`npm run …`). No agent-specific lock-in (no Claude-only or IDE-only source of truth).
2. **Progressive disclosure over prompt bloat:** Keep the always-loaded `AGENTS.md` tiny (~2.5–3 KB) so every agent starts fast, and load specialized runbooks (`docs/guides/*.md`) only when relevant.
3. **Automated gates over prose reminders:** Anything agents routinely forget (settings parity, `PRIVACY.md` host sync, plan progress counts, broken map links, line length) becomes a fast automated test (`npm run check`) instead of another paragraph in `AGENTS.md`.
4. **Living specs, structured plans, rolling TODO:** Separate *what is true today* (`docs/specs/`), *multi-step work in flight* (`docs/plans/active/`), and *follow-up backlog* (`docs/TODO.md`), and archive finished history out of active search paths.
5. **Safe, incremental phases:** Every phase is independently committable and keeps `npm test` + Chrome/Firefox packaging green at all times.

---

## Target Repository Structure

```text
.
├── AGENTS.md                       # Slim (~2.5–3 KB) universal entrypoint (all agents + humans)
├── CLAUDE.md                       # 2-line shim -> "Read and follow AGENTS.md."
├── .aiignore                       # Universal search-noise ignore list (mirrored as .claudeignore)
├── README.md
├── PRIVACY.md
├── CHANGELOG.md                    # Recent releases only (older releases in docs/archive/CHANGELOG-0.x.md)
├── extension/                      # Shipped extension (later built from src/ in Phase 5)
├── tests/
│   ├── helpers/                    # Shared JSDOM / chrome / IDB / flush test kit (Phase 4)
│   └── *.test.cjs
├── scripts/
│   ├── check-repo-health.mjs       # Fast (<1s) drift, plan-progress, privacy & map validator
│   ├── package.py
│   ├── verify-package.py
│   └── live/                       # Active Playwright launcher only (retired CDP tools removed)
├── docs/
│   ├── FEATURE-MAP.md              # 1-page lookup: Feature -> files -> tests -> spec
│   ├── TODO.md                     # Rolling follow-up & debt tracker (capped, structured)
│   ├── guides/                     # On-demand runbooks (loaded only when needed)
│   │   ├── verify-loop.md          # Canonical agent-agnostic verify workflow
│   │   ├── perf-and-memory.md      # Performance, memory & DOM guardrails
│   │   ├── interaction-lifecycle-contract.md
│   │   ├── live-testing.md         # Signed-in Playwright rules & commands
│   │   ├── release-process.md      # Versioning, packaging, Chrome/AMO verification
│   │   └── development.md          # Concise contributor setup (replaces 76 KB monolith)
│   ├── templates/
│   │   ├── plan.md                 # Standard checklist plan template
│   │   ├── spec.md                 # Standard living feature spec template
│   │   └── validation.json         # Release live-measurement record template
│   ├── specs/                      # Living current-state feature specs (edit in place, <=15 KB target)
│   ├── plans/
│   │   ├── README.md               # Auto-checked or concise index of active plans
│   │   ├── active/                 # Only queued / in-progress plans
│   │   └── archive/                # Completed or superseded plans (ignored by default search)
│   ├── media/
│   └── archive/                    # Historical audits, old findings, archived changelog
└── .claude/
    └── skills/verify-loop/SKILL.md # Thin shim pointing to docs/guides/verify-loop.md
```

---

## The Agent-Agnostic Tracking & Follow-Up System

This is the operating model every agent (and human) will follow going forward:

### 1. The Follow-Up Rule ("Fix Now or Log It")
Before finishing any task, the agent runs a 30-second **Impact & Follow-Up Check**:

| Follow-up discovered during a change | Required action |
|---|---|
| **Small & directly caused** (<10 min, low risk: spec update, plan checkbox, `PRIVACY.md` host/permission, `FEATURE-MAP.md` entry, rebuilding local unpacked folder) | **Handle immediately** in the same commit/turn. |
| **Medium/large or outside current scope** (refactoring a god file, updating `demo/` mocks, re-capturing README screenshots, migrating an unrelated `.json` call noticed while reading) | **Do not derail the task and do not drop it silently.** Log a structured item in `docs/TODO.md` (with ID, target files, reason, and originating commit/PR). |
| **Multi-step work (3+ coordinated tasks or architectural change)** | Create a structured plan in `docs/plans/active/<slug>.md` from `docs/templates/plan.md` and link it from `docs/plans/README.md` (and `docs/TODO.md` if triggered as a follow-up). |

### 2. Rolling `docs/TODO.md` Format
Kept short (target `< 120` lines) with three fixed buckets:
- **`## Now / High Priority`** — Bugs, drift, release blockers, broken parity.
- **`## Follow-Ups & Hygiene`** — Secondary updates created by recent feature changes (demo mocks, README screenshots, minor cleanups, legacy endpoint migrations).
- **`## Needs Decision`** — Items waiting on user input.

Each line follows one strict, greppable format (see `docs/TODO.md` for live examples):
`[ ] **T-001** [area] Short imperative summary — *Files:* path/a.js, path/b.md — *Why/Origin:* concise context (from commit or plan) — *Done when:* verifiable condition.`
- When an agent finishes a TODO item, it checks `- [x]` in the same commit.
- Completed `[x]` items are pruned at release time (or when >15 accumulate) so `TODO.md` never bloats into a changelog.

### 3. Standard Plan Format (`docs/templates/plan.md`)
Every plan created by any agent must live in `docs/plans/active/<slug>.md` and include:
1. **Header metadata:** `Status`, `Progress: X / Y`, `Branch`, `Last Updated`, `Related Specs`.
2. **Goal & Non-Goals** (3–6 lines max — prevents scope creep).
3. **Phased Checklists:** Every item has a stable ID (`A01`, `P01`, …), a real checkbox (`- [ ]`), explicit file paths, and a concrete verification check.
4. **Progress Sync Rule:** Every commit that completes plan items **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit. When `X == Y`, move the file to `docs/plans/archive/` and remove it from `docs/plans/README.md`.

### 4. Living Spec Rule (`docs/specs/*.md`)
- **Edit in place, never append chronological diaries.** Update the relevant section/table directly and bump the top `Updated:` date.
- Keep active specs concise (target `<= 15 KB`): current behavior, DOM contracts, edge cases/transitions, limits, and latest measured numbers. Archive old investigation logs to `docs/archive/`.

### 5. Agent-Agnostic Wiring
- `AGENTS.md` is the **single canonical instruction file** (~2.5–3 KB) containing:
  1. Hard guardrails (git safety, no deprecated Reddit endpoints, read-only live tests, cookie boundary).
  2. The **Follow-Up Rule** (`docs/TODO.md` + `docs/plans/active/`).
  3. A **When to Read What** routing table pointing to `docs/FEATURE-MAP.md` and `docs/guides/*.md`.
  4. Standard commands (`npm run check`, `npm run test:quiet`, `npm run package`).
- Tool-specific files (`CLAUDE.md`, `.claude/skills/verify-loop/SKILL.md`) become thin pointers to `AGENTS.md` and `docs/guides/verify-loop.md`.

---

## Phased Execution Plan

### Phase 1 — Agent-Agnostic Operating System & Docs Reorganization
*Zero runtime code risk. Establishes the structure, tracking system, and slim context footprint first so every subsequent phase benefits from it.*

- [x] **O01** Create `docs/templates/plan.md` and `docs/templates/spec.md`, plus `docs/plans/README.md`, `docs/TODO.md`, and `docs/FEATURE-MAP.md` (mapping every feature to its `extension/` files, `tests/` files, and canonical spec).
  - *Verify:* `FEATURE-MAP.md` covers 100% of `extension/` feature modules; all paths exist.
- [x] **O02** Reorganize `docs/` into `docs/specs/`, `docs/guides/`, `docs/plans/active/`, `docs/plans/archive/`, and `docs/archive/`:
  - Move active specs to `docs/specs/`.
  - Move active plans (`chat-ux-audit-plan-2026-12-03.md`, `shreddit-endpoint-fallback-plan-2026-12-03.md`, `feed-retention-plan-2026-12-06.md`, and this plan) to `docs/plans/active/`.
  - Reconcile `performance-audit-plan-2026-12-03.md` checkboxes against what actually landed on `main` (mark completed items `- [x]`, carry any still-open items into `docs/TODO.md` or keep in `active/` with accurate `X/Y` progress).
  - Move completed/superseded plans and dated one-off audits (`implementation-plan.md`, `improvement-plan-2026-10.md`, `reddit-tweaks-plan.md`, `resource-handling-audit-2026-12-04.md`, `reddit-api-phaseout-audit-2026-11-15.md`, etc.) to `docs/plans/archive/` or `docs/archive/`.
  - Update internal doc links in `README.md`, `extension/` header comments, and `tests/` where referenced.
  - *Verify:* `npm test` passes; zero broken links in `AGENTS.md`, `README.md`, and `docs/FEATURE-MAP.md`.
- [x] **O03** Extract canonical on-demand guides into `docs/guides/` (`verify-loop.md`, `perf-and-memory.md`, `live-testing.md`, `release-process.md`, `interaction-lifecycle-contract.md`) — deduplicating rules currently repeated 3× across `AGENTS.md`, `verify-loop/SKILL.md`, and `interaction-lifecycle-contract.md`.
  - *Verify:* Each rule exists in exactly one canonical guide.
- [x] **O04** Slim `AGENTS.md` down from 13.7 KB to ~2.5–3 KB (hard invariants, Follow-Up Rule, routing table, commands). Add thin `CLAUDE.md` shim and replace `.claude/skills/verify-loop/SKILL.md` with a thin wrapper referencing `docs/guides/verify-loop.md`. Delete tracked `.claude/skills-archived/` (preserved in git history).
  - *Verify:* `wc -c AGENTS.md` <= 4,000 bytes; works identically without `.claude/`.
- [x] **O05** Add `.aiignore` (and `.claudeignore`) excluding `CHANGELOG.md`, `docs/archive/`, `docs/plans/archive/`, `artifacts/`, `analysis/`, `.claude/worktrees/`, and `demo/prototype/`.
  - *Verify:* Ignore patterns match actual noisy paths.
- [x] **O06** Archive pre-`0.65.0` entries out of `CHANGELOG.md` (currently 420 KB / 2,277 lines) into `docs/archive/CHANGELOG-0.1-to-0.64.md`, keeping recent releases in root `CHANGELOG.md`.
  - *Verify:* `npm run verify:package` still locates current version section cleanly.
- [x] **O07** Compact the 5 largest bloated docs into crisp living documents (moving historical diaries/logs to `docs/archive/`):
  - `docs/specs/own-removal-detection-spec.md` (108 KB → <=15 KB)
  - `docs/specs/video-control-spec.md` (85.6 KB → <=15 KB)
  - `docs/guides/development.md` (76.3 KB, stale `v0.66.0` → <=8 KB)
  - `docs/specs/visual-search-spec.md` (40.2 KB → <=15 KB)
  - `docs/specs/popup-settings-spec.md` (19.5 KB → concise + up-to-date)
  - *Verify:* All current invariants/DOM contracts/limits preserved; size drops >75%.
- [x] **O08** Seed `docs/TODO.md` with current real follow-ups already identified (e.g. refreshing Nov 30 `docs/media/*.webp` screenshots, wiring missing worker scopes in `demo/tweaks/popup-mock.js`, reconciling `cf.preview.redd.it` & `video.infini.wtf` in `PRIVACY.md`).

### Phase 2 — Automated Drift Checks, Dead-Weight Removal & Fast Feedback
*Turns "things agents forget" into automated <1s checks and removes dead repo weight.*

- [x] **O09** Add `scripts/check-repo-health.mjs` + `npm run check` (and wire into CI `.github/workflows/build.yml` + `tests/tooling-drift.test.cjs`) validating:
  1. `RTPostModel.SETTINGS_DEFAULTS` ↔ `RTCore` `BOOT_SETTING_KEYS` ↔ `popup.html`/`popup.js` 100% key parity.
  2. Every `manifest.json` permission and `host_permissions` / image-host entry is documented in `PRIVACY.md`.
  3. Every path listed in `docs/FEATURE-MAP.md` exists on disk.
  4. Every plan in `docs/plans/active/*.md` has valid `Progress: X / Y` matching its actual `- [x]` / `- [ ]` count (catching forgotten checkboxes!).
  5. No new legacy `.json` / `.rss` / `/api/*` Reddit URLs introduced outside an explicit shrinking allowlist.
  - *Verify:* `npm run check` exits 0 in <1s and fails when any drift is injected.
- [x] **O10** Fix current drift immediately:
  - Update `PRIVACY.md` to explicitly account for `cf.preview.redd.it` and `video.infini.wtf`.
  - Update `package.json` `name` (`reddit-tweaks`) and `description` (replacing `redditchat` / "Reddit chat" fossil).
  - Add `"test:quiet": "node --test --test-reporter=dot tests/*.test.cjs"` and `"check": "node scripts/check-repo-health.mjs"` to `package.json`.
  - Add `"sync": "npm run package && npm run package:firefox"` so agents have one obvious command to refresh local unpacked folders after `extension/` edits.
  - *Note on `artifacts/reddit-chat-search/` folder name:* Keep the unpacked folder path `artifacts/reddit-chat-search/` (or keep it as a mirror) until you explicitly want to re-load the extension in Chrome/Brave, because changing the unpacked path changes the browser's unpacked extension ID and separates local storage.
- [x] **O11** Remove dead/retired repo baggage:
  - Remove retired CDP scripts in `scripts/live/` (`relay.mjs`, `cdp.mjs`, `relay-client.mjs`, `relay-guard.mjs`, `fixture-browser.mjs`, `probe-ui.mjs`, `probe-shot.mjs`, `probe-sheet.mjs`, `probe-timeline.mjs`, `probe-inventory.mjs`, `probe-pngdiff.mjs`; kept `png.mjs` since `tests/icon-assets.test.cjs` imports `decodePng`) and their retired tests (`tests/tooling-probes.test.cjs`, `tests/tooling-relay.test.cjs`) — keeping `browser.mjs` and `brave-memory.mjs`.
  - Remove obsolete October chat prototype `demo/prototype/` and its 3 tests (`tests/prototype-*.test.cjs`).
  - Clean local workspace junk (outside git): prune the 6 stale `.claude/worktrees/` (84 MB), delete stray root `gecko.log`, and ask before pruning old `artifacts/research/` captures (3.0 GB — tracked in `docs/TODO.md` `T-012`).
  - *Verify:* `npm run test:quiet`, `npm run check`, `npm run verify:package`, `npm run verify:firefox` all pass.
- [x] **O12** Update `demo/tweaks/popup-mock.js` so offline popup preview handles all current popup worker scopes (`rt-mutes`, `rt-viewed`, `rt-removal`, `rt-thread-visits`, `rt-access`, `rt-accounts`, `rt-posts`).
  - *Verify:* Local `/demo/tweaks/` popup renders and switches tabs with zero console errors.

### Phase 3 — Code Formatting, Linting & Low-Risk Deduplication
*Eliminates 3,000–4,400-character lines and stops repeated boilerplate without altering runtime architecture.*

- [x] **O13** Adopt pinned **Biome** for extension JS, CSS, JSON, and JavaScript tests. Target 110 columns with two-space indents and single quotes in JS. CI rejects undeclared variables. Unused variables are advisory.
  - Add `"lint"` and `"format:check"` scripts to `package.json` and run them in `.github/workflows/build.yml`.
  - Do a single, isolated formatting-only commit (`chore: format extension and tests with Biome`) so `git blame` can ignore it via `.git-blame-ignore-revs`.
  - *Verified 2026-12-06:* Both Biome commands, all 2,936 tests, Chromium and Firefox packages, and Firefox lint passed. Chromium parsed equivalent rules for all nine stylesheets. Lines longer than 140 characters fell from 12,710 to 993. Biome leaves literals, comments, and some syntax intact, so the format gate enforces the formatter output.
- [x] **O14** Add `.git-blame-ignore-revs` pointing at the Phase 3 formatting commit so contributor and agent `git blame` stays clean.
- [x] **O15** Consolidate account reads, inert HTML parsing, and the settings key.
  - `RTCore.account(doc)` and `RTCore.parseElement(doc, html)` use `rt-runtime.js`. Strict account readers share the verified lowercase fullname. Presence-only, anonymous, and transition reads keep their existing meaning.
  - The native page bridge uses one HTML parser in its own world. Chromium injects a file only once at a given timing, so the isolated runtime is kept out of the same-time MAIN group. The serialized removal sweep remains self-contained.
  - The worker, popup, and content scripts share one `SETTINGS_STORAGE_KEY` declaration. The storage key and data format are unchanged.
  - *Verified:* Account switch, sign-out, and delayed custom-element upgrade fixtures passed. Source and unpacked files matched both packages and Firefox lint was clean.
- [x] **O16** Migrate or guard the remaining 3 legacy `.json` callers (`src/posts/post-page-bridge.js`, `src/feeds/subreddit-archive.js`, `extension/raffle-model.js`) per `docs/plans/archive/shreddit-endpoint-fallback-plan-2026-12-03.md`.
  - Completed so far (`9 / 11`): all legacy read endpoints (`S01`–`S09`) are migrated to Shreddit partials/GraphQL — `subreddit-archive.js`, `raffle-model.js`, `account-switcher.js`, `video-control.js`, and `visual-search.js` are all at `0`, and `post-page-bridge.js` shrunk from `6` to `2` (only `redactIdentity` `/api/me.json` modhash and `redactItem` `/api/editusertext` / `/api/del` remain, pending `S10`–`S11`).
  - 2026-12-07 (`10 / 11`): Redaction falls back to Shreddit's `DeletePost`, `DeleteComment`, `UpdateComment` and the edit-post form when the legacy identity or write endpoints are gone (`src/posts/redaction-writes.ts`). The legacy calls stay primary until the user tests writes live.
  - 2026-12-07 (`11 / 11`): All four redaction writes were verified live on the Shreddit path and three on the legacy path, all but a legacy post delete (see the archived plan's S11). By the user's decision the legacy endpoints stay first and Shreddit writes guard them, so the allowlist keeps exactly 3 intentional references (`post-page-bridge.js` 1, `redaction-writes.ts` 2) and no reads.
  - *Verify:* Zero unguarded legacy `.json` calls (done: every read is migrated and the 3 remaining write references have a Shreddit fallback).

### Phase 4 — Shared Test Harness & Service Worker / Settings Consolidation
*Cuts test runtime and boilerplate dramatically, and cleans up background worker architecture.*

- [x] **O17** Create `tests/helpers/` (`dom.cjs`, `chrome-mock.cjs`, `worker-env.cjs`, `flush.cjs`, `index.cjs`) with deterministic microtask/rAF flush helpers so new and migrated tests stop copy-pasting 40 lines of mock `chrome`/`JSDOM` setup and flaky `setTimeout(40)` sleeps.
  - Added `tests/tooling-helpers.test.cjs` (7 unit tests) and migrated `tests/recent-posts.test.cjs`, `tests/viewed-history.test.cjs`, and `tests/account-switcher.test.cjs` (79 preserved tests, `-88` net lines, runtime dropped `2543ms` → `1681ms`, `-33.9%`). Remaining suites can adopt `tests/helpers/` incrementally.
  - *Verified 2026-12-06:* 86/86 tests across helper + migrated suites passed twice consecutively with zero flakes; full `npm run test:quiet` green.
- [x] **O18** Rename/split the service worker entry point into a clean `background.js` router:
  - One centralized `chrome.runtime.onMessage.addListener` in `extension/background.js` (`RTBackground` with `register`, `registerFallback`, `dispatch`, `isOwnSender`, `registeredScopes`) validates `sender.id` centrally and dispatches by `message.scope` in O(1) via `Map` across all 16 scopes + fallback handlers — cutting worker `onMessage` listeners from 15 to 1 across 12 brokers (dual-mode fallback preserved for standalone unit tests).
  - Stripped unrelated `importScripts(...)` out of `extension/cache-broker.js` (and duplicate `post-model.js` import from `post-broker.js`); `background.js` imports all 33 worker scripts in exact prior order using static literals compatible with `scripts/package.py` Firefox inlining.
  - *Verified 2026-12-06:* `tests/background-router.test.cjs` (5/5), full `npm run test:quiet`, Chrome/Firefox packaging & verification, and `npm run lint:firefox` (0 errors/warnings/notices) all pass.
- [x] **O19** Unify the 121-key settings registry into a single declarative schema so `post-model.js`, `rt-core.js`, `worker-settings.js`, and `popup.js` derive from one source of truth instead of duplicating key lists:
  - Placed frozen declarative `SETTINGS_SCHEMA` + `deriveSettingsRegistry` in `extension/rt-runtime.js` (loaded before `rt-core.js` at ISOLATED `document_start`, in `popup.html`, and in `background.js`, avoiding Chromium's dual-world `document_start` collision on `post-model.js`), deriving `SETTINGS_DEFAULTS`, `VIDEO_DEFAULTS`, `BOOT_SETTING_KEYS`, `HISTORY_LIMITS`, `normalizeSettings`, and `videoSettings`, and re-exporting them on `RTPostModel`.
  - Removed duplicated 121-key `BOOT_SETTING_KEYS` in `extension/rt-core.js` and `FALLBACK_*` defaults/normalizer blocks in `extension/popup.js` (`-508` net lines in `extension/`); updated `scripts/check-repo-health.mjs` (`checkSettingsParity`) and `tests/tooling-drift.test.cjs` to enforce single-source parity.
  - *Verified 2026-12-06:* `tests/settings-schema.test.cjs` (4/4), `npm run check` (5/5), full `npm run test:quiet`, Chrome/Firefox packaging & verification, and `npm run lint:firefox` all pass.

### Phase 5 — Modular Architecture, God-File Split & Reproducible Build (Long-Term)
*Transforms the flat 117-file `extension/` directory into a cleanly layered, type-checked codebase while keeping Firefox AMO source reviews effortless.*

- [x] **O20** Build readable Chromium and Firefox scripts with ES modules and pinned esbuild.
  - Six manifest bundles preserve the original worlds, matches, frames, and timing. The previous manifest listed 84 scripts across those groups. The popup, background, and account refresh have separate entry points. Unmigrated JavaScript files under `extension/` are inputs to the build and only explicitly registered assets ship independently.
  - The shared post model exposes named exports. The MAIN bundle includes normalization and native item parsing without the settings, archive merge, or search metadata helpers. The isolated world keeps its settings helpers and drops the page-world native listing parsers.
  - Both targets package the same event-handler code from `src/worker/background.ts`. The AMO source ZIP includes `BUILDING.md`, pinned npm packages in the lockfile, JS and TS sources, and the original assets. The build can run offline with the locked dependencies in the local npm cache.
  - *Verified 2026-12-06:* Chromium installed-build checks exercised the router, MAIN and ISOLATED scripts and popup on local fixtures. Both browser packages verified, Firefox lint passed, and the Firefox upload ZIP rebuilt byte-for-byte offline from the extracted source ZIP.
- [x] **O21** Enable `tsc --noEmit` (starting with `checkJs: true` + JSDoc types on core runtime, worker router, and message/settings contracts) and add `npm run typecheck` to CI.
  - Pinned `typescript@7.0.2` devDependency, added `tsconfig.json` (`allowJs`, `checkJs`, `noEmit`, `ES2022` + `DOM`/`DOM.Iterable`), ambient contracts in `types/extension.d.ts` (WebExtension `chrome`/`browser`, Navigation API, full 121-key `RTSettings`, `RTRuntime`, `RTCore`, `RTBackground`, `RTPostModel`, `RTWorkerSettings`), JSDoc-only annotations across `extension/rt-runtime.js`, `extension/rt-core.js`, `extension/background.js`, `extension/post-model.js`, `extension/worker-settings.js` (zero runtime behavior changes), plus `scripts/check-repo-health.mjs` and `scripts/prepare-release.mjs`. Wired `npm run typecheck` into `.github/workflows/build.yml` right after `npm run lint`.
  - *Verified 2026-12-06:* `npm run typecheck` passes with 0 diagnostics in ~0.50s; `tests/tooling-typecheck.test.cjs` (4/4) enforces `RTSettings` ↔ `SETTINGS_SCHEMA` parity and confirms deliberate contract mismatches fail cleanly (`TS2339`, `TS2345`, `TS2554`).
- [x] **O22** Split the five largest controllers into cohesive strict TypeScript modules.
  - Visual Search uses `src/visual-search/controller/` for triggers, search views, upload, and preview lifecycles, alongside the masonry and frame-capture modules.
  - Profile Discovery uses `src/posts/discovery/` for the native feed, search, archive, removed activity, and recovery. Its largest module is the 809-line controller.
  - Video Controls uses `src/media/video/` for playback policy, visibility, embedded players, and feed-to-post handoff.
  - The MAIN-world Page Bridge uses `src/posts/page-bridge/` for route hooks, native reads, and request dispatch.
  - Live Subreddit Filters uses `src/feeds/live-filters/` for filter state, feed presentation, menus, and route lifecycle.
  - Visual Search (`5efe5aa`), Filters (`8871693`), Video (`25bda63`), and Bridge (`0a7b613`) were integrated first. Shared runtime contracts for feed sheets, video controls and overlays, and native removal live in `types/extension.d.ts`. Discovery followed in `10f552f`.
  - `node scripts/check-types-only.mjs 6d3636e src types` proved identical emitted JavaScript for 97 changed TypeScript files at `aae36dd` and all 149 at `10f552f`. The five split-equivalence manifests passed at both revisions. The separate fix commit `f6ad887` corrected archive metadata, preserved native rows through activity recovery, and added guards around reply metadata, video handoff, and raffle lookups. The split manifests document each intentional difference from the original code.
  - *Verified 2026-12-07.* All 3,017 unit tests and all five current split-equivalence manifests passed. Strict and regular TypeScript checks, lint, format, build parity, and repository health checks passed. Chromium and Firefox packages each verified 33 assets, Firefox lint returned zero errors, warnings, and notices, and the Firefox source ZIP reproduced the upload ZIP byte for byte offline. The signed-in Chromium smoke check covered Home, `/r/pics/`, a post detail, and `/user/reddit/` with zero uncaught page errors and zero extension console errors.
- [x] **O23** Consolidate ad-hoc DOM observers (`47 MutationObserver`s across 28 files) onto `RTCore.observer` and lazy-adopt non-boot CSS (`visual-search.css`, `subreddit-archive.css`, `content-mute.css`, `download-media.css`) via `RTCore.adoptStyles` + dynamic `chrome.scripting` registration for heavy opt-in features (raffles, redaction, mod unapproved filter).
  - *Lazy CSS (2026-12-06):* Removed 4 opt-in `document_start` CSS files (`download-media.css`, `subreddit-archive.css`, `content-mute.css`, `visual-search.css`) in favor of `*-styles.js` modules adopted lazily via `RTCore.adoptStyles` with disable/teardown cleanup, zero-FOUC route-gated boot CSS in `visual-search-boot.js`, independent reverse-search styles, and shared primitives preserved in `post-discovery.css` — cutting unconditional `document_start` CSS by **-100,511 B (-37.4%)** (`268,681` → `168,170` B, `8` → `4` files), verified by `tests/lazy-styles.test.cjs` (6/6).
  - Raffles, Redaction, and Awaiting approval have separate on-demand bundles. The loader uses `chrome.scripting.executeScript` on the validated top frame so it can check the current route and dependencies before loading. Redaction loads from the popup or its deep link, Raffles from enabled post menus, and Awaiting approval from enabled community feeds. The 6 manifest injection groups are unchanged.
  - The phone navigation controller now uses the shared observer on active routes and releases it on route, viewport, and setting transitions. The controller is TypeScript and covered by replacement and subscription lifecycle fixtures.
  - Raffles, Awaiting approval, and live feed filters now share the document child-list observer. The shared observer delivers native records before paint for pager pacing and menu anchoring. Targeted attribute and text watches retain their own scopes and release on teardown.
  - Installed desktop and phone-width Chromium fixtures verified gated injection, the popup opening Redaction in place, and adding/removing the raffle action in response to the setting. The ordinary posts-idle bundle fell from 2,481,593 to 2,242,843 bytes (238,750 fewer bytes, 9.6%). These figures measure shipped script size.
  - Chat startup, mounted chat, Visual Search header discovery, and Community Archive now share document observation. Chat and the header retain scoped shadow-root watches. The archive controller releases document and avatar observation on disable or route departure.
  - Profile and post discovery, account switching, thread restoration, downloads, viewed-history recording, mobile prompt discovery, Visual and Reverse Image Search, and video discovery also share the document observer. Each feature receives its own filtered attribute records in native order. The shared observer only requests attributes with active subscribers. Separate observers remain for Shadow DOM, narrow element or feed watches, MAIN-world code, provider frames, and own-removal text changes.
  - *Verified:* Compared with the build before on-demand injection, the six manifest script bundles shrank from 4,080,542 to 3,847,834 bytes (232,708 fewer bytes, 5.7%). The earlier CSS change removed 100,511 unconditional bytes. The signed-in Chromium desktop (1,440 px) and phone (412 px) checks confirmed Visual Search and Archive stayed inactive under disabled settings and Raffles stayed unloaded. The installed fixture checks exercise toggling features and releasing subscriptions. The package-size comparison measures injected bytes. Live startup CPU and long-session memory remain unmeasured.

---

## Rollout Order & Recommended Checkpoints

| Checkpoint | Phases | What you get immediately | Risk |
|---|---|---|---|
| **Checkpoint A** *(recommended first)* | **Phase 1 + Phase 2** (`O01`–`O12`) | Clean `docs/` layout, slim `AGENTS.md`, `FEATURE-MAP.md`, `TODO.md` + Follow-Up Rule, plan templates, `.aiignore`, automated `npm run check` drift gate, dead/retired code removed. | Very low (docs, scripts, dead-code removal) |
| **Checkpoint B** | **Phase 3** (`O13`–`O16`) | Biome formatting/linting in CI (no more 4k-char lines!), shared `RTCore` helpers, zero legacy `.json` callers. | Low (formatting + small helper swaps) |
| **Checkpoint C** | **Phase 4** (`O17`–`O19`) | Fast shared test harness, single background worker message router, single 121-key settings schema. | Medium (well-covered by 2,950+ tests) |
| **Checkpoint D** | **Phase 5** (`O20`–`O23`) | Domain-organized `src/` + `esbuild` + `tsc --noEmit` + split god files + lazy CSS/scripts. | Medium-high (do one domain at a time) |

---

## Open Decisions Before Starting

1. **Scope to execute first:** Checkpoint A landed on `chore/repo-overhaul`, followed by the start of Checkpoint B.
2. **Formatter and linter:** Biome is pinned and runs in CI.
3. **Phase 5 build:** The user chose ES modules with esbuild, Firefox AMO rebuild instructions, and TypeScript for the remaining work.
4. **Unpacked folder path:** Decided 2026-12-07: keep `artifacts/reddit-chat-search/`. The manifest has no `key`, so Chrome derives the unpacked ID from the path, and renaming would strand local chat indexes, History, thread visits and saved accounts. Packaging no longer writes the `reddit-chat-search.zip` copy.
