# Developer Setup & Architecture Guide

Concise contributor guide for **Reddit Tweaks**. For user-facing feature descriptions see [README.md](../../README.md); for exact file-to-feature routing see [docs/FEATURE-MAP.md](../FEATURE-MAP.md); for legacy pre-overhaul notes see [docs/archive/development-legacy.md](../archive/development-legacy.md).

---

## Prerequisites & Quick Start

- **Node.js** (with built-in `node:test` runner) and **Python 3** (standard library only for packaging & preview server).
- The shipped extension has **zero runtime npm dependencies**. esbuild and TypeScript are development dependencies. TypeScript entry points live in `src/` and produce readable scripts in `extension/bundles/`. Edit the source modules and use `npm run build` to regenerate the scripts.

```bash
npm ci                 # install build, test and lint dependencies
npm run lint           # catch undeclared names in extension code and tests
npm run format:check   # check formatting without writing files
npm run check          # fast (<1s) settings/privacy/feature-map/plan-progress/endpoint drift checks
npm run test:quiet     # all three test layers (dot reporter; or `npm test` for verbose)
npm run test:unit      # tests/unit only: no jsdom, no subprocess (seconds)
npm run test:watch     # rebuild extension/ on src/ changes and rerun the unit layer
node --test tests/<layer>/<file>.test.cjs  # run a single test suite (after `npm run build`)
npm run preview        # local synthetic fixture server on http://127.0.0.1:8765/
npm run sync           # package Chromium + Firefox unpacked builds & ZIPs
```

Biome formats JavaScript, CSS, and JSON in `extension/` and JavaScript tests with a 110-column target. Run `npx biome format --write <paths>` to format edited files. Unused variables are advisory in editors and in `npx biome lint` while the existing warnings are addressed. Use `git blame --ignore-revs-file .git-blame-ignore-revs <file>` to skip the repository-wide formatting commit.

Optional tools:
- `python3 scripts/icons.py` regenerates `extension/icons/*.png` (requires `Pillow`).
- `node scripts/measure-cache.cjs` runs a synthetic IndexedDB chat cache size/latency benchmark.
- Global `playwright-core` + `/usr/bin/google-chrome-unstable` + `Xvfb` for live checks (`docs/guides/live-testing.md`).

---

## Testing

Tests are `node:test` suites in `tests/` and load the **built** `extension/*.js`, so every test script builds first (`pretest*` hooks). Each suite lives in exactly one layer; `npm run check` fails for a `*.test.cjs` directly in `tests/` and for a `tests/unit/` file whose require graph reaches `jsdom` or `child_process`.

| Layer | Folder | What belongs here | Script |
|---|---|---|---|
| Unit | `tests/unit/` | Pure logic and brokers/stores run in plain Node or a `vm` sandbox. No jsdom anywhere in the require graph (including helpers: use `helpers/ext.cjs`, `flush.cjs`, `chrome-mock.cjs`, `worker-env.cjs`, not `helpers/index.cjs` or `dom.cjs`), no subprocess. | `npm run test:unit` |
| DOM | `tests/dom/` | Anything that needs a document: content scripts, popup, controllers, anything that builds a `JSDOM` or uses `createPage`. | `npm run test:dom` |
| Tooling | `tests/tooling/` | Tests of the repository's own tooling: build, packaging, Firefox parity, type-check and split-equivalence scripts, repo-health and the test helpers. Anything that spawns `tsc`, `esbuild`, `python3` or a script belongs here. | `npm run test:tooling` |

`npm test` and `npm run test:quiet` run all three layers through `scripts/run-tests.mjs` (CI runs `npm test`). It starts the slowest files first, using durations from the previous run cached in `node_modules/.cache/reddit-tweaks/test-durations.json`: plain `node --test <globs>` sorts paths, which ran `tests/unit/` (then home of a 14 s `chat-store-v2`) last and added ~10 s to the wall time. Put a new test in the lowest layer that can run it: if a suite only used jsdom to get globals, move it to a `vm` sandbox and it becomes a unit test. Shared setup lives in `tests/helpers/` and synthetic HTML in `tests/fixtures/`; keep both out of the layer folders. File-level concurrency is left at Node's default (cores minus one); 8, default and 16 measured the same within noise, because wall time is set by the slowest files and CPU.

`npm run test:watch [-- <files or globs>]` (`scripts/test-watch.mjs`) runs `npm run build` and the given suites (default `tests/unit/*.test.cjs`) once, then again whenever `src/` changes (with a rebuild) or a file under `tests/` changes (without one). `node scripts/test-watch.mjs --once <files>` runs a single build-and-test cycle and exits with the test status.

### Virtual time, not sleeps

A test never waits on the wall clock for the extension's timers, debounces or animations; it moves a fake clock (`@sinonjs/fake-timers`, `tests/helpers/clock.cjs`):

- `installClock(t, target, { now })` fakes `setTimeout`/`setInterval`, `Date`, `performance`, `requestAnimationFrame` and `requestIdleCallback` on a jsdom `window` or a `vm` sandbox and uninstalls in `t.after` (with `t` = `null`, when the window closes). Install it **before** evaluating extension scripts (some modules capture timers at load). Advance with `await clock.tickAsync(ms)`, which also flushes promise microtasks between timers.
- `createPage(t, { clock: true | { now } })` in `helpers/dom.cjs` does the install for you and returns `clock`; `clockFor(win)` looks up a window's clock and `flushAnimationFrames(win)` ticks 16 ms when one is installed.
- Suites that open several windows (a chat page plus a second tab) use `createClocks(t)`: `clocks.install(win)` registers a window, `await clocks.tick(ms)` ticks every OPEN window then takes `turns` real `setImmediate` turns, `await clocks.until(promise, { step, limit })` pumps time until a page promise settles, and closing a window drops and uninstalls its clock (ticking a closed jsdom window's clock hangs). Without a `t` (module level, `beforeEach`) call `clocks.dispose()` or `clocks.reset()`.
- **Not on the virtual clock:** `fake-indexeddb` (it runs on Node's `setImmediate`), `postMessage` between frames, `MessageChannel`, jsdom's own resource loading, and Node's `setTimeout`/`setImmediate` used by `flushMicrotasks` and many local `flush()` helpers. Flush those with real turns after a tick; they cost nothing.
- A sleep of 50 ms or more on the real clock fails `npm run check`. If a test truly needs real time (a race against fake-indexeddb, a Node timer in a worker sandbox), put `// real-time: <reason>` on the same or the previous line.

### Behaviour, not source text

Assert what the product does, not what its files say. For CSS, render the element (or let the product render it), inject the stylesheet with `tests/helpers/computed-style.cjs` (`applyStylesheet`, `injectStyle`, `stylePage`) and assert `computed(el, prop)`: jsdom matches selectors for real, so a broken rule fails the test. jsdom does not resolve `var()`, `color-mix()` or `min()`/`calc()` with viewport units, apply `@media` or `:hover`/`:focus` rules, or compute pseudo-elements and layout. A check that can only read text (those cases, build output and bundle order, manifest and release metadata, legacy-endpoint guards) keeps a `// structural: <why>` comment above it.

---

## Loading the Extension Locally

### Chromium (Chrome, Brave, Edge, Opera, Vivaldi)

1. Run `npm run package` (builds `artifacts/reddit-chat-search/` and `artifacts/reddit-tweaks-v<ver>.zip`).
2. Open `chrome://extensions` (or `brave://extensions`), enable **Developer mode**, click **Load unpacked**, and select `artifacts/reddit-chat-search/`.
3. After code edits, run `npm run package`, click **Reload** on the same extension card, and refresh open Reddit tabs.
   - Always keep `artifacts/reddit-chat-search/` as the unpacked folder path so Chrome keeps the same unpacked extension ID and local IndexedDB/storage data.

### Firefox (140+ Desktop)

1. Run `npm run package:firefox && npm run verify:firefox && npm run lint:firefox`.
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**, and select `artifacts/reddit-tweaks-firefox/manifest.json` (or `artifacts/reddit-tweaks-firefox-v<ver>.zip`).
3. See `docs/guides/release-process.md` and `docs/specs/firefox-build-spec.md` for AMO submission and Firefox platform differences.

---

## Local Synthetic Previews

`npm run preview` serves `demo/` and `extension/` on `http://127.0.0.1:8765/` with zero network calls to Reddit:
- `http://127.0.0.1:8765/demo/` — Chat search fixture (full-screen, floating, dark mode). Try searching `sample_friend`, `river`, or `archive`.
- `http://127.0.0.1:8765/demo/tweaks/` — Profile discovery, archive fallback cards, and offline popup preview (`demo/tweaks/popup-mock.js`).

---

## Runtime Architecture Overview

Reddit Tweaks is a Manifest V3 extension targeting modern Shreddit (`www.reddit.com`, `new.reddit.com`, `sh.reddit.com`, and `chat.reddit.com`):

1. **Page-World (`MAIN`) Bridges (`run_at: document_start`):**
   - Chat bridge (`chat-ownership.js`, `chat-cache-read.js`, `history-store.js`, `native-identities.js`, `page-bridge.js`) hooks Reddit's native Matrix chat client (`rs-matrix-client`) and cached chat store without starting a second sync loop.
   - Page/profile bridge (`post-model.js`, `native-removal.js`, `public-browser.js`, `post-page-bridge.js`, `share-links-page.js`) handles Shreddit navigation, native card hydration, signed-out credentialless-iframe reads (Chromium), and first-party `/svc/shreddit/*` calls so Reddit credentials stay in the page world.
   - `rt-runtime.js` provides inert HTML parsing, the verified account-ID reader, and the settings storage key. The manifest loads it at document start in the isolated world. The page-world bridge keeps parsing in its own context. The worker and popup load the same file through their own entry points.
2. **Isolated-World Content Scripts (`document_start` & `document_idle`):**
   - `rt-core.js` provides shared settings bootstrap (`RTCore.settings`), route tracking (`RTCore.routes`), shared DOM observation (`RTCore.observer`), and lazy style adoption.
   - `document_start` scripts handle anti-FOUC boot guards (scrollbar reservation, profile notice hold, feed filters/sheets, text selection, visual search boot, mobile headers/prompts).
   - `document_idle` scripts mount feature controllers (chat search UI, profile discovery & archives, own-removal monitoring, viewed history, unread comments, content muting, comment ergonomics, video/embed controls, visual & reverse search, downloads, raffles, redaction, account switcher).
3. **Background Service Worker (`extension/cache-broker.js`, event script on Firefox):**
   - Orchestrates worker-only storage and cross-origin brokers: chat IndexedDB cache (`message-store.js`, `message-accounts.js`), account session cookie snapshots (`account-broker.js`), Arctic Shift/post cache (`post-broker.js`), own-removal store (`removal-store.js`, `removal-broker.js`), viewed history (`viewed-store.js`, `viewed-broker.js`), thread visits (`thread-visits-store.js`, `thread-visits-broker.js`), mute rules (`mute-broker.js`), visual search (`visual-search-broker.js`), downloads (`download-broker.js`), embed permissions & posters (`access-broker.js`, `embed-poster-broker.js`), and RedditRaffler (`raffler-broker.js`).
4. **Popup (`popup.html`, `popup.js`, `popup-accounts.js`, `popup-mutes.js`):**
   - Three tabs (**Home**, **Settings**, **Data**) reading/writing `rt-settings-v1` (normalized by `RTPostModel.SETTINGS_DEFAULTS`), per-account stored data controls, account switching, and mute rule management.

See [docs/FEATURE-MAP.md](../FEATURE-MAP.md) for the complete module-to-test-to-spec mapping.

---

## Workflow & Documentation Map

- **Entrypoint & guardrails:** [AGENTS.md](../../AGENTS.md)
- **Feature routing:** [docs/FEATURE-MAP.md](../FEATURE-MAP.md)
- **Active plans & backlog:** [docs/plans/README.md](../plans/README.md) · [docs/TODO.md](../TODO.md)
- **Living feature specs:** `docs/specs/` (edit in place when behavior changes; target `<= 15 KB`)
- **Runbooks:**
  - `docs/guides/verify-loop.md` — spec-first, measure-native-first build & verify loop
  - `docs/guides/perf-and-memory.md` — performance, memory, DOM, scroll & shadow-DOM rules
  - `docs/guides/interaction-lifecycle-contract.md` — Reddit transition rules & T-rows
  - `docs/guides/live-testing.md` — signed-in Playwright `browser.mjs` probes
  - `docs/guides/release-process.md` — versioning, Chromium & Firefox AMO builds, CI/release workflows
