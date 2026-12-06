# <Feature Name>

- **Updated:** `YYYY-MM-DD`
- **Files:** `extension/<file>.js`, `extension/<file>.css`
- **Tests:** `tests/<file>.test.cjs`
- **History Archive:** *(optional, if compacted)* `docs/archive/<slug>-history.md`

> Living spec — edit in place when behavior changes; do not append dated diaries. Target size `<= 15 KB`.

---

## Current Behavior & Settings

- Summarize the user-facing behavior, supported surfaces (desktop/phone, feed/post/profile/chat), and default state.
- **Settings keys & defaults:** list exact keys in `RTPostModel.SETTINGS_DEFAULTS`, defaults, and where exposed in the popup.
- **Permissions / external hosts / privacy boundaries:** list any optional permissions, external services, and account-scoping rules.

## Expectations & Acceptance Checks

Write observable expectations before editing code for a new feature or behavior change.

| ID | Expectation (observable) | Level | Evidence that proves it |
|---|---|---|---|
| X1 | <Observable parity or behavioral invariant> | L1 / L2 / L3 | <Test name or Playwright probe + measured value> |

## Standing Checks (mark `n/a` only with a reason)

| ID | Check | Evidence |
|---|---|---|
| S1 | Works across all target surfaces (full/floating/minimized chat or feed/post/profile/search routes, desktop & phone) | Playwright checks per mode |
| S2 | Light and dark mode use Reddit's own colour tokens | Computed-style comparison vs native in both themes |
| S3 | Nothing overflows or clips (380px floating chat, 412px phone, 1280px desktop) | Bounding-box overflow/clip check = 0 |
| S4 | Menus, sheets, and popovers layer cleanly (nothing covered) | Hit-test / z-index check |
| S5 | Zero new console errors from the extension | `page.on('console')` check |
| S6 | Native Reddit UI outside the edited region is unchanged | Native-vs-ours DOM/style check |
| S7 | Loading/status labels never claim incomplete history or coverage is complete | Text checks across loading, partial, empty, error states |
| S8 | Keyboard navigation, focus management, and shortcuts work cleanly | Tab order, focus ring, Escape layering, composer guard |
| S9 | Transitions match native (no flash, blank frame, or element replacement; see `docs/guides/interaction-lifecycle-contract.md`) | rAF state-log per applicable T-row |
| S10 | Memory levels off; every growing collection is bounded and released on teardown (see `docs/guides/perf-and-memory.md`) | Before/after/teardown counters |
| S11 | Scroll isolation, input layering & zero disabled/off-surface cost | Scroll containment check; 0 observers/timers/fetches when disabled |
| S12 | No retiring/deprecated Reddit endpoints (`.json`, `.rss`, legacy `/api/*`, `oauth.reddit.com`, `old.reddit.com`) | Network/code audit; DOM / native client / `/svc/shreddit/*` used |

## Reddit DOM Contracts & Native Measurements

- Document the native selectors, custom elements, shadow DOM structure, and measured parity values (within 1 px of native Reddit).

| State | Native element / selector | Measured native values | Ours | Notes |
|---|---|---|---|---|
| Idle / Hover / Focus / Active | `<selector>` | size, padding, font, colour, gap | `<values>` | |

## Transitional States & Edge Cases

| State | Expected behavior (what the user sees; what code keeps or drops) | Evidence |
|---|---|---|
| Loading (first page pending) | | |
| Partially loaded (more arriving) | | |
| Empty / sparse filter | | |
| Error / blocked / 429 | | |
| Filter, sort, or setting changed mid-load | | |
| Late items inside native wrappers | | |
| Back / Forward navigation | | |
| Suspended / minimized / resize → resume | | |
| Multi-tab / background tab | | |
| Extension reload or update | | |
| Account switch or sign-out (including suspended UI) | | |

## Performance & Memory Budget

| Growing state (collection, parked/hidden nodes, observers, timers) | Grows with | Bound & rationale (producer vs consumer rate) | At the bound | Teardown |
|---|---|---|---|---|
| `<example>` | `<activity>` | `<cap and why>` | `<eviction>` | `<when cleared>` |

- **Idle / disabled / off-surface cost:** 0 observers, timers, listeners, hooks, and fetches.
- **Per-mutation / per-scroll cost:** work proportional to added/changed nodes; facts cached in `WeakMap`; batched reads before writes.
- **Latest measured numbers (`YYYY-MM-DD`):** `<how measured; Nodes, JS heap, collection sizes before → after → teardown>`.

## Known Limits & Honest Boundaries

- Document platform differences (e.g., Firefox vs Chromium), partial coverage, or unsupported cases plainly.
