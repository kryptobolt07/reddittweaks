# Verify Loop (Reddit Tweaks)

Canonical, agent-agnostic build-and-verify workflow for Reddit Tweaks extension changes (features, UI, fixes, and release validation).

**Goal:** ship changes that match native Reddit — including its transitions, sizes, and loading order — without requiring the user to check each change by hand. Evidence beats impressions: every "pass" needs a command and a measured value. Anything you could not check is reported as **not verified**, never as passed.

**Companion references:**
- Live browser commands & probe patterns: `docs/guides/live-testing.md`
- Performance, memory, DOM, scroll & shadow-DOM rules: `docs/guides/perf-and-memory.md`
- Reddit DOM facts & transition rules (T-rows): `docs/guides/interaction-lifecycle-contract.md`
- Versioning, packaging & Chromium/Firefox releases: `docs/guides/release-process.md`
- Templates: `docs/templates/spec.md`, `docs/templates/validation.json`

---

## 0. Start

- Inspect `git status`; preserve unrelated user changes and stage explicit paths only. Branch off `main` for new work.
- Working folder for scratch captures, dumps, and private notes: `artifacts/research/verify/<slug>/` (git-ignored; never commit).
- If the user says the full verify loop is not needed, test efficiently (unit + fixture checks) and hand over clearly stating what was and was not verified live.

## 1. Spec First (Before Editing Code)

Start from the feature's living spec in `docs/specs/` (or copy `docs/templates/spec.md` into the working folder for a new feature) and define:

1. **Expectations (`X1`…):** what must be observably true, the verification level (`L1`/`L2`/`L3`), and the exact evidence (test name or Playwright probe + expected value).
2. **Standing checks (`S1`–`S12`):** mark a check `n/a` only with a reason. `S9` lists applicable transition rows from `docs/guides/interaction-lifecycle-contract.md`. `S11` covers scroll isolation, overlay/input layering, and zero idle/disabled cost. `S12` confirms no retiring/deprecated Reddit endpoints are added.
3. **Code lifecycle audit:** for each region and overlay touched, trace what creates, replaces, or removes it (including suspend/resume, resize, route change, disable, and account switch). Each path becomes a transition row.
4. **Performance & memory budget** (mandatory — see `docs/guides/perf-and-memory.md`): zero idle/disabled/off-surface cost, bounds for every growing collection/cache/parked DOM/observer/timer, producer vs consumer pacing, per-mutation/per-scroll work, DOM read/write & stylesheet strategy, and measurement plan.
5. **Transitional states** (mandatory): loading, partially loaded, empty/sparse, error/429, mid-load setting/filter change, late items inside native wrappers, Back/Forward, suspend/minimize/resume, multi-tab/background tab, extension reload, and account switch/sign-out.
6. **Out of scope:** list unrelated issues noticed while working; log real follow-ups in `docs/TODO.md` instead of widening scope.

## 2. Measure Native Reddit First (L3, Read-Only, Targeted)

Before building anything that should look or behave like Reddit, capture Reddit's own component **as data**, not screenshots, using `node scripts/live/browser.mjs run <probe.mjs>` (`docs/guides/live-testing.md`):

- **Markup:** dump native `outerHTML` and open `shadowRoot.innerHTML` with tracking attributes, SVG bodies, and styles stripped.
- **Computed styles per state:** idle, hover, focused, typed, results, empty, error (boxes, padding, margin, gap, border, radius, typography, colours, transitions).
- **Behavior:** keys (`Enter`, `Escape`), blur, URL updates, click targets, and scroll effects driven with real Playwright input (`locator.click()`, `page.mouse`, `page.touchscreen`, `page.keyboard`).
- **Timing & load order:** install a `requestAnimationFrame` state logger via `page.evaluate` before clicking and read it back afterwards.
- **Endpoints:** inspect which first-party `/svc/shreddit/*` endpoints or native client APIs Shreddit itself calls (`page.on('response')`) instead of legacy `.json` or `/api/*` routes.
- Record measurements in `artifacts/research/verify/<slug>/FINDINGS.md`. Reuse one page and space loads out (~40 loads in 30 min triggers HTTP 429).

## 3. Build With Reddit's Own Pieces

- Prefer Reddit's own custom elements and classes when defined (`customElements.get()` from page world), falling back to CSS using measured native values only for what Reddit's stylesheet lacks.
- Construct Reddit custom elements by parsing markup, never `document.createElement` (which throws once defined).
- Isolated-world scripts cannot read page-world custom element properties (e.g., `faceplate-search-input.value`); read/write the inner `<input>`/`<textarea>` and capture keys in the capture phase.
- Respect measured load order: insert extension UI in the same frame as the native content it belongs to, never before it.
- Follow `docs/guides/perf-and-memory.md` and avoid deprecated/retiring Reddit endpoints (`.json`, `.rss`, `oauth.reddit.com`, legacy `/api/*`, `old.reddit.com`).

## 4. L0 / L1 — Static, Drift & Unit Tests (Loop Here First)

- `node --check` every changed `.js` or `.mjs` file.
- Run `npm run check` (automated settings parity, `PRIVACY.md` sync, `FEATURE-MAP.md` paths, plan progress, legacy endpoint guard).
- Run targeted tests (`node --test tests/<layer>/<file>.test.cjs`), then the full suite (`npm run test:quiet`).
- Add synthetic unit tests covering every logic expectation plus budget/lifecycle edges: cap overflow & eviction under real producer/consumer rates, multi-item native wrappers, `suspend()` → `resume()` (including zeroed rAF handles), generation cancellation on user scroll/click/dismiss, zero-observer teardown when disabled/off-surface, and account-switch / multi-tab isolation.

## 5. L2 — Local Fixture Pages

- Run `npm run preview` in the background and open `http://127.0.0.1:8765/demo/` (chat: full, floating, dark) or `/demo/tweaks/` (profile discovery & popup mock) with Playwright (`docs/guides/live-testing.md`).
- Measure computed styles and transitions on fixtures the same way as live.
- **Fix loop discipline:** fix the real root cause, never weaken the test or probe. Limit to **at most 3 attempts per failing expectation**; if still failing, stop and report with full evidence.

## 6. L3 — Compare Ours Against Native Live (Read-Only)

1. Run `npm run package`. Each `browser.mjs` launch loads the fresh build from `artifacts/reddit-chat-search/`; verify `chrome.runtime.getManifest().version` from `chrome-extension://<id>/popup.html`. For a true Extension-OFF baseline, disable the extension in `chrome://extensions/` and re-enable afterwards (`--no-load` does **not** disable a persisted unpacked extension).
2. Run the same style/markup dump on our UI and diff the numbers (target match within 1 px; fix or explicitly explain any residual difference).
3. Verify load order, transitions, and scroll isolation (scrolling any extension pane/popover/picker past its bounds must leave sibling panes and host feed `scrollTop` unchanged).
4. **Memory & idle check:** capture page-world counters (total DOM nodes including shadow roots, `performance.memory.usedJSHeapSize`, long tasks/LoAFs, idle extension IPCs/events when off-surface or disabled, feature collection sizes) before and after a long session or repeated transitions, and after teardown. Growth must level off at the stated bound and drop on teardown. Never run heavy diagnostics (heap snapshots) on the user's live tabs without asking.
5. Keep checks strictly read-only (no voting, joining, posting, commenting, saving, reporting, or Reddit account settings edits). Report anything uncheckable as **not verified (reason)**.

## 7. Release Validation (Release Bundles Only)

Follow `docs/guides/release-process.md`: full suite, `npm run check`, Chromium & Firefox packaging/verification (`npm run verify:package`, `npm run verify:firefox`, `npm run lint:firefox`), and record `artifacts/validation-v<version>/validation.json` from `docs/templates/validation.json`.

## 8. Record, Follow-Up & Commit

- Update the feature's living spec in `docs/specs/` **in place** (current behavior, parity, limits, transitions, measured numbers, date) in the same commit as the implementation.
- Run the **Follow-Up Check** (`AGENTS.md`): fix small downstream impacts immediately (`PRIVACY.md`, `docs/FEATURE-MAP.md`, plan checkboxes, local unpacked build), or log larger follow-ups in `docs/TODO.md`.
- Commit with conventional subjects and explicit staged paths; never commit `artifacts/`, captures, tokens, or private data.

## 9. Report to the User

Lead with the outcome, followed by measured native-vs-ours numbers, anything **not verified** (and why), and any items logged in `docs/TODO.md` or needing a user decision.
