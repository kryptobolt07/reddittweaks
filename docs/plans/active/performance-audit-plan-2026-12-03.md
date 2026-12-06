# Extension Performance & Memory Audit Plan (2026-12-03)

- **Status:** `in-progress` (Passes 1 & 2 landed in `0.72.0` via `ea83590`; remaining open/partial items tracked below)
- **Progress:** `40 / 71` items complete
- **Branch:** `main` (Passes 1 & 2 merged from `fix/december-performance-audit`)
- **Last Updated:** `2026-12-06`
- **Related Specs:** `docs/guides/perf-and-memory.md`, `docs/archive/resource-handling-audit-2026-12-04.md`

> **Scope:** Full read-only audit of `extension/` (~58.8k lines across 5 disjoint static audit slices) plus true baseline-vs-extension live Chrome profiling on signed-in Reddit (`artifacts/research/verify/perf-audit/`; `live-profiler` paused after completing 5 runs, ready to re-benchmark after remaining Phase 2 items).
> **Companion Plans:** [Chat Behavioral, Transitional & Scrolling Audit Plan (2026-12-03)](chat-ux-audit-plan-2026-12-03.md) (`C01`–`C38`, overlapping chat files with `W2`: `P15`–`P25`) · [Shreddit First-Party Endpoint Fallback & Parity Plan (2026-12-03)](../archive/shreddit-endpoint-fallback-plan-2026-12-03.md) (`S01`–`S11`, overlapping `post-page-bridge.js`, `video-control.js`, `visual-search.js`, `subreddit-archive.js`, `unapproved-filter.js`, `account-switcher.js`).


## Implementation update

The branch starts from the 0.72.0 preview, including the independently configurable removal checks. The checklist below preserves the original audit. Several findings apply only in part to the newer code.

| Area | Changes in this pass | Remaining scope |
| --- | --- | --- |
| Startup and worker | P01 keeps the chat database engine worker-side and skips chat startup in credentialless frames. P02 batches and caches embed grants. P03 shares page IPC and the worker settings snapshot. P04 coalesces broadcasts to Reddit tabs. P05 indexes Add account tabs and skips unchanged session writes. P06 starts from the newer bounded removal cache and batches badge writes. P07 uses key-only reads, caches permits on a separate queue and coalesces saved-message statistics writes. P09 indexes Recent Posts NSFW lookups and upgrades old History stores. P08 defers permission checks and mute rule loading and caches settings search text. P10–P12 cut idle navigation, observer and surface-matching work. | Further route-specific script and stylesheet loading, P08 list pagination and event delegation, P09 alternative trimming schemes and P14 MAIN-world helper splitting. |
| Chat | P15–P16 scope native discovery to chat lifecycle signals and stop idle discovery heartbeats. P17 evaluates simple text terms once. The code already compiles structured predicates (P18). P19 reads coverage in one IndexedDB range and batches room sender reads. P20 retains one warm projection. P23 measures pills in one pass once rendered. P25 reuses a collator. | P19 dimension-write lookups, P21–P22 chat rendering and P24 avatar cache work. |
| Feeds, profiles and archives | P26 narrows continuation observation and keeps pre-paint updates. P27 removes the universal search subtree scan. P28 tracks held notices and skips nested reply trees. P29 drops a departed feed and keeps its Back anchor. P30 skips link rewriting on unfiltered feeds and excludes extension filter chips from scans. P31 checks archive eligibility before geometry. P32 clears parked search results on opt-out and account change. P33 shares one resize observer for clipped comments. P36 defers moderator-only availability work. P38 scopes history recording to pending post visits and avoids repeated community icon writes. | P30 per-card filtering and flair memoization, P34–P35 archive and removal mutation work, the rest of P36–P38. |
| Media and visual search | P39 batches work on changed download cards and disconnects while off. P40 defers text measurement until dragging and reuses geometry. P42 skips player hooks outside Reddit when the browser exposes the top origin. P43–P44 scope prompt and mobile header work. P45 caches the live pointer media query. P47 drops detached embed and native load observers and expires YouTube restore state. P48 limits navigation scans and clears smooth-scroll batches even if the tab becomes hidden. P49–P51 gate and coalesce visual observers and batch lens geometry. P52 limits parked views to six entries with expiry. P54 narrows hover work. P55 removes viewer-close global style invalidation. P56 bounds preview storage. P57 deduplicates upload-address polls and honors backoff. P58 uses native base64 conversion when available and reads Visual Search results and pagination in one pass. | P41/P45–P47 broader media scan and restore work, full P49/P51 post-local processing, P53 preview scheduling, P54 listener teardown, the rest of P55/P57–P58. |
| Comments and menus | P59 skips nested replies when reading removal notices and uses weak patch records. P60 disconnects disabled raffle work and checks changed menus. P61 limits scroll work to the Back to top threshold. P62 filters account-menu mutations. P63–P64 avoid unused comment body reads, index exact mutes and retain rule precedence. P65 targets unread badge updates to the affected cards. P66 schedules mobile toolbar fitting once per frame. P67 uses intersection observations for native loaders. P69 disconnects unread and mute page observation while disabled. P70 shares the overflow-menu clamp sheet and removes synthetic resize. P71 throttles the menu flyout and disconnects raffle measurement. | The rest of P65 incremental thread updates and P66 single-pass mobile width calculation, P68 CSS and remaining P69 listener cleanup, and the remaining P71 popovers. |

The signed-in Chromium desktop and phone-sized smoke checks each counted one get-settings message during a Home load. The saved desktop discovery run counted 12. A desktop post menu opened with zero synthetic resize events. All 2,900 tests passed with six workers. The full desktop tour did not produce a trace on the new branch. Timing and heap comparisons remain open.

---

## Resource-handling follow-up (2026-12-04)

The [resource-handling findings register](../../archive/resource-handling-audit-2026-12-04.md) records which findings this pass addressed and which still need work. Its Part 12 corrects claims in the original checklist. In particular, video embed bookkeeping was already weak, thread restore already used weak keys for comment and share patches, Visual Search had six park slots and up to four live object URLs, and the former multi-megabyte session seeds were already reduced. The previous pass had already fixed smooth-scroll detached-node cleanup, shared post menu styles, and disabled muting observers. Current measurements and release checks are listed separately from these static findings.

## Executive Summary

Across the extension, **71 distinct performance, memory, layout, and IPC issues** were discovered (**15 CRITICAL**, **36 HIGH**, **20 MEDIUM**). Many are hard to notice in quick smoke checks because they compound on real Reddit sessions (long feeds, 200–1,000+ comment threads, multiple open tabs, SPA navigation, background tabs, or mobile touch layouts):

| Pattern | Impact | Headline Examples |
|---|---|---|
| **Always-on / default-OFF MutationObserver storms** | O(M × N) full-DOM scans on every Reddit mutation (scrolling, hovercards, video progress, typing) | `visual-search.js` (dead rAF branch + self-trigger), `visual-search-boot.js` (stacked rAFs), `download-ui.js`, `raffle-ui.js` (runs even while `raffles: false`), `account-switcher.js`, `profile-notice.js`, `content.js` (closed chat shell defeats idle backoff), `post-discovery.js` (`observeNativeLoading` & `suppressSearchPage`), `unapproved-filter.js` |
| **O(N × D) / O(N²) nested DOM & rule scans** | Main-thread freezes on comment threads and scrolled feeds | `thread-restore.js` + `post-model.js` (3× full nested-subtree `querySelectorAll` per comment, ON by default), `text-select.js` (600–2,400+ uncached `getComputedStyle` on every left `mousedown`), `unread-comments.js`, `content-mute.js` + `mute-model.js`, `comment-ergonomics.js`, `own-removal.js`, `page-bridge.js` (`querySelectorAll('div')` every 1.5s–30s & on tab switch) |
| **Startup bloat & SW/IPC storms** | ~3.57 MB (78 JS + 8 CSS) parsed per load; **18 SW IPCs (`12× get-settings`)** per load; 18–36 sequential `permissions.contains` per tab/toggle | `manifest.json` (127.6 KB SW-only `message-store.js` injected at `document_start` in every iframe), `access-broker.js` + `embed-player-hosts.js`, uncached SW `storage.local.get` in 7 brokers, `account-broker.js` `storage.session.get(null)` on every tab close |
| **Detached DOM, observer & storage leaks** | **+11 to +27 MB (+20%–43%)** sustained JS heap overhead across SPA tours | `visual-search.js` (up to 12 detached masonry trees, `this.state`, `hiddenNodes`, `videoBlobs`, multi-MB `sessionStorage` seeds), `live-subreddit-filters.js` (`feedView`, `departure`), `post-discovery.js` (`searchParks`, per-card `ResizeObserver`s), `video-control.js` (leaked `watchedEmbeds` MOs, YouTube `activeRestores`), `thread-restore.js` (strong `Map`s), `smooth-scroll.js` (background-tab rAF leak), `message-store.js` (unbounded `AccountProjection`) |
| **Forced synchronous reflows & global CSS recalcs** | High INP / frame drops on clicks, scrolls, and `⋯` menus | `post-menu-dom.js` (`window.dispatchEvent(new Event('resize'))` on every `⋯` click + per-shadow `<style>`), `video-control.js` (`parkIdle`/`preparePosters`/`pickInView`), `visual-search.js` (`syncMediaLenses` + `html[data-rt-vs-closing] *` double reflow), `unread-comments.js` (mobile `fitBar` 4-pass loop), `post-discovery.css:999` (`html[data-rt-text-selecting] *`), `content-mute.css` / `visual-search.css` / `comment-ergonomics-model.js` `:has()` & `*` rules |

---

## Live Baseline vs. Extension Telemetry (Signed-In Chrome, `18448e5`)

Captured by `live-profiler` (`artifacts/research/verify/perf-audit/*.json`) toggling **Reddit Tweaks** cleanly OFF vs. ON in `.chrome-dev-profile/` (conservative lower bound: `contentMuting`, `unreadComments`, `raffles` were OFF and `videoStart`/`embedStart` were `"default"`):

| Surface / Step | True Baseline (Ext OFF) | Extension ON (`0.71.0`) | Delta & Correlated Findings |
|---|---|---|---|
| **Desktop 13-step tour aggregate** | 15 LTs (`2,007 ms`, `1,257 ms` TBT), 30 LoAFs (`1,089 ms` unattrib) | **24 LTs (+60%, `2,547 ms`, `1,347 ms` TBT), 38 LoAFs (+27%, `1,688 ms` unattrib +55%)** | +9 long tasks, +599 ms isolated-world LoAF time |
| **Desktop JS Heap (`usedJSHeapSize`)** | Home `42.2 MB`, `r/youtube` `53.7 MB`, Back `64.1 MB`, Profile `86.9 MB` | **Home `55.9 MB` (+32%), `r/youtube` `72.4 MB` (+35%), Back `91.6 MB` (+43%), Profile `98.2 MB`** | **+11 to +27 MB (+20%–43%)** higher at every checkpoint |
| **Desktop `profile_open` + `profile_scroll` (worst)** | Open: 1 LT (`41 ms` TBT), `26 ms` unattrib. Scroll: **0 LTs**, `0 ms` forced layout, max rAF `66.7 ms` | **Open: 3 LTs (`106 ms` TBT, 2.6×), `248 ms` unattrib (9.5×). Scroll: 3 LTs (`350 ms`, `200 ms` TBT), `52 ms` forced layout, `166.6 ms` rAF gap (~10 dropped frames)** | `P26` (`observeNativeLoading`), `P28` (`profile-notice.js`), `P31` (`scheduleRecovery`), `P37` (`captureFeedViewport`) |
| **Desktop `post_open` (221 comments) + scroll** | Open: 1 LT (`111 ms`), 6 LoAFs (`170 ms` unattrib). Scroll: 0 LoAFs | **Open: 3 LTs (`222 ms`), 11 LoAFs (`375 ms` unattrib, 2.2×). Scroll: 3 LoAFs (`123 ms` unattrib, max rAF `50 ms`)** | `P59` (`thread-restore.js` + `post-model.js` O(N×D) scans), `P61` |
| **Desktop `back_to_sub` / `back_from_profile`** | TBT `129 ms` / `52 ms` | **TBT `211 ms` (+82 ms) / `121 ms` (+69 ms)**; `+101 ms` unattrib inside Back frame | `P29` (`live-subreddit-filters.js`), `P30`, `P32`, `P52` |
| **Desktop `⋯` post menu (`post_menu`)** | `14.5 ms` visible (median `12.3 ms`), 0 LTs, 0 LoAFs, `evMax 40 ms` | **`46.5 ms` visible (3.2×, median `28.1 ms`), 1 LT (`57 ms`), 2 LoAFs (`56 ms` `SLOT.onclick` w/ `31 ms` forced layout + `67 ms` w/ `45 ms` `styleLayout`), `evMax 80 ms` (2×)** | `P70` (`post-menu-dom.js` synthetic `resize` + per-shadow `<style>`), `P39`, `P40` |
| **Startup SW IPC & non-chat idle chatter** | 0 extension IPCs / events | **18 SW IPCs/load (`12× get-settings`, 16 on phone); full chat pipeline ran on non-chat pages; `67× rcs-native-identities-clear` across tour + `2×` during 3s complete idle** | `P01`, `P03`, `P15` (`page-bridge.js`), `P16` (`content.js` closed chat shell) |
| **Filtered feed cycle (`filter-hover.json`)** | — | `filtered_scroll`: `326` filtered stubs, `308 ms` TBT, 2 rAF drops `>100 ms` (`150 ms`, `117 ms`); cumulative CLS **`0.120`**; `styleSheets` climbed **`36 -> 52 -> 76 -> 99`**; post-clear heap retained **`+26.5 MB`** (`67.0 -> 93.4 MB`) | `P30`, `P29`, `P70` (per-shadow `<style>` accumulation), `P46` |
| **Phone (`--phone`, 412×915) load & SPA** | Home LoAF max `269 ms` (`250 ms` unattrib, `40 ms` styleLayout); `sub_nav` CLS `0.0000` | **Home LoAF max `701 ms` (`765 ms` unattrib 3.1×, `77 ms` styleLayout 1.9×); `sub_nav` CLS `0.0678`, TBT `150 -> 213 ms`** | `P01`, `P43` (`android-app-prompt.js`), `P44` (`mobile-home-header.js`) |
| **Phone `⋯` taps (`phone_home_menu` / `phone_sub_menu`)** | Home: `8 ms` TBT, `118 ms` forced layout. Sub: **0 LTs, `0 ms` forced layout**, `evMax 64 ms` | **Home: `64 ms` TBT (8×), `212 ms` forced layout (+94 ms). Sub: 2 LTs (`157 ms`, `57 ms` TBT), `134 ms` forced layout, `evMax 120 ms` (1.9×)** | `P70`, `P43`, `P39`, `P40` |

*(Note: `live-profiler` also discovered that `scripts/live/browser.mjs --no-load` does not disable the persisted unpacked extension in `.chrome-dev-profile/Default/Preferences` — true baselines must toggle it off in `chrome://extensions/`.)*

---

## Phase 2 Execution Strategy & Disjoint Workstreams

All **71 items** are partitioned into **6 strictly disjoint file-ownership workstreams** so Phase 2 workers can execute in parallel with zero merge conflicts, grouped into **3 rollout waves**:

- **Wave 1 (15 CRITICAL — highest ROI):** Immediately fixes startup bloat (`P01`), SW permission storm (`P02`), non-chat idle storms (`P15`, `P16`, `P49`, `P50`, `P60`), default-ON DOM/reflow storms (`P26`, `P27`, `P28`, `P39`, `P40`, `P41`, `P51`, `P59`, `P61`).
- **Wave 2 (36 HIGH — leaks, O(N²) loops, SW/IPC & mobile):** Fixes SPA detached DOM / heap retention, SW storage/IPC bottlenecks, popup open latency, mobile header/prompt/fitBar reflows, and O(N²) mute/unread/archive loops.
- **Wave 3 (20 MEDIUM — polish & secondary surfaces):** Cleans up remaining caches, CSS selectors, secondary leaks, and edge-case reflows.

| Workstream | Suggested Worker | Strictly Disjoint Files | Items |
|---|---|---|---|
| **W1: Startup, Manifest, Core, SW & Popup** | `fix-sw-startup` | `manifest.json`, `rt-core.js`, `access-broker.js`, `embed-player-hosts.js`, `post-broker.js`, `cache-broker.js`, `account-broker.js`, `removal-store.js`, `removal-broker.js`, `viewed-store.js`, `viewed-broker.js`, `thread-visits-broker.js`, `raffler-broker.js`, `popup.html`, `popup.js`, `popup-mutes.js` | `P01`–`P14` (14) |
| **W2: Chat Bridge, Idle Storm & Message Store** | `fix-chat` | `page-bridge.js`, `content.js`, `adapter.js`, `chat-startup.js`, `message-store.js`, `message-accounts.js`, `message-cache-client.js`, `search-core.js`, `unified-search.js`, `chat-filter-rail.js`, `global-search-model.js` | `P15`–`P25` (11) |
| **W3: Feeds, Profile Discovery & Archive** | `fix-feeds` | `post-discovery.js`, `post-discovery.css`, `profile-notice.js`, `live-subreddit-filters.js`, `feed-filters.js`, `own-removal.js`, `native-removal.js`, `subreddit-archive.js`, `subreddit-archive.css`, `archive-view.js`, `unapproved-filter.js`, `community-icons.js`, `date-picker.js`, `viewed-history.js` | `P26`–`P38` (13) |
| **W4: Media, Video, Embeds, Text Select & Ergonomics** | `fix-media` | `download-ui.js`, `download-model.js`, `text-select.js`, `video-control.js`, `video-overlay.js`, `embed-player.js`, `embed-player-main.js`, `post-page-bridge.js`, `android-app-prompt.js`, `mobile-home-header.js`, `smooth-scroll.js`, `page-arrival.js` | `P39`–`P48` (10) |
| **W5: Visual Search & Reverse Image Search** | `fix-visual` | `visual-search.js`, `visual-search-boot.js`, `visual-search.css`, `visual-search-broker.js`, `visual-search-model.js`, `reverse-search.js` | `P49`–`P58` (10) |
| **W6: Threads, Muting, Unread, Menus, Raffle & Core Model** | `fix-threads` | `post-model.js`, `thread-restore.js`, `raffle-ui.js`, `comment-ergonomics.js`, `comment-ergonomics-model.js`, `account-switcher.js`, `content-mute.js`, `content-mute.css`, `mute-model.js`, `unread-comments.js`, `unread-comments.css`, `post-menu-dom.js`, `redaction-ui.js` | `P59`–`P71` (13) |

*(Sequencing note: W1 lands shared SW `getNormalizedSettings()`, `message-store-shared.js`, and `manifest.json` adjustments first or via agreed interfaces before W2/W5/W6 finalize lazy CSS adoption.)*

---

## Complete Findings & Actionable TODO Checklist (All 71 Items)

### Workstream 1 (W1): Startup, Manifest, Shared Core, SW Brokers & Popup

- [ ] **P01 `[CRITICAL]` — 3.57 MB unconditional script/CSS injection on every Reddit load (including SW-only `message-store.js` at `document_start` in every iframe)**
  - **Files:** `extension/manifest.json:7-161`, `extension/message-cache-client.js:9`, `extension/chat-startup.js:124-139`
  - **Cause:** Every `www.reddit.com` load parses 78 JS files (3.34 MB; 1.05 MB at `document_start`) + 8 `document_start` CSS files (240 KB, including default-OFF/route-specific sheets). Blocks 1–3 (`all_frames: true`, `*://*.reddit.com/*`) inject 822 KB of chat code — including the full 127.6 KB IDB v2 engine `message-store.js` (content scripts only use `ownerOK`/`previewURL`) — into every `*.reddit.com` iframe (including `old.reddit.com` and `public-browser.js:80`'s hidden credentialless iframe where `chat-startup.js` still attaches a `document` observer and fires `get-settings`). `post-model.js` (49 KB) and `native-removal.js` (14 KB) are parsed twice (MAIN + ISOLATED).
  - **Fix:** Extract `ownerOK`/`previewURL` (~20 lines) into a tiny shared helper so `message-store.js` stays SW-only (`-127.6 KB` per frame at `document_start`); add `window.credentialless === true` early-return across Block 1–3 chat scripts; lazy-load/gate chat UI and move default-OFF/route-specific CSS out of `manifest.json` into `RTCore.adoptStyles`.

- [x] **P02 `[CRITICAL]` — `access-broker.js` + `embed-player-hosts.js` run 18–36 sequential `chrome.permissions.contains` + `chrome.scripting.*` IPCs on every page load, tab switch, and settings toggle**
  - **Files:** `extension/access-broker.js:10-11,39-40,47-53`, `extension/embed-player-hosts.js:56-62,64-103`
  - **Cause:** `rt-embed-direct` calls `Hosts.sync(api)` -> `Hosts.access(api)` (18 sequential `await permissions.contains()` calls, still checking all 17 extra origins when `core === false`, then calling `access()` a *second* time when `core === true` -> **36 sequential IPCs**), serialized on one global `work` chain with zero caching despite `permissions.onAdded`/`onRemoved` listeners. Toggling one setting across 10 open tabs queues 180–360 sequential permission round-trips.
  - **Fix:** Replace the 18-step loop with a single `permissions.getAll()` (or `Promise.all` fallback after short-circuiting `!core`); return `{core, hosts}` from `ensureScripts` so `access()` runs once; cache `{core, origins}` in `access-broker.js` (invalidated on `onInstalled`/`onStartup`/`permissions.onAdded`/`onRemoved`/`rt-access:sync`) and serve `rt-embed-direct` from cache.

- [x] **P03 `[HIGH]` — Page-load IPC storm (verified live: `12× get-settings`, 18 total SW IPCs/load) with uncached SW `storage.local.get` + 115-field `normalizeSettings()` on every request**
  - **Files:** `extension/chat-startup.js:112-118,139`, `extension/post-broker.js:75-78,470-477,521-533`, `extension/cache-broker.js:26`, `extension/thread-visits-broker.js:29`, `extension/viewed-broker.js:9`, `extension/removal-broker.js:6`, `extension/raffler-broker.js:119`, `extension/access-broker.js:62`
  - **Cause:** ~12 content scripts bypass `RTCore.settings` and fire independent `get-settings` IPCs at load; in the SW, `post-broker.js` and 6 other brokers each call uncached `chrome.storage.local.get('rt-settings-v1')` + `Model.normalizeSettings()` on every message despite listening to `storage.onChanged`.
  - **Fix:** Add one shared SW in-memory cached `getNormalizedSettings()` invalidated on `storage.onChanged`; load `rt-core.js` before `chat-startup.js` and migrate remaining content scripts onto `RTCore.settings` so each tab sends at most 1 `get-settings` IPC.

- [x] **P04 `[HIGH]` — `cache-broker.js` broadcasts `rcs-messages-changed` to every browser tab (`tabs.query({})`) and `await`s all replies inside serialized `messageQueue`**
  - **Files:** `extension/cache-broker.js:296-299,343,345,370`
  - **Cause:** Every chat `ingest` calls `await notifyMessageTabs(...)` inside `messageQueue`, querying all non-Reddit tabs too and blocking subsequent ingests on `Promise.all`.
  - **Fix:** Filter `tabs.query({url:['https://reddit.com/*','https://*.reddit.com/*']})` (or tracked active chat `tabId`s), fire-and-forget outside `messageQueue`, and coalesce bursts during backfill.

- [x] **P05 `[HIGH]` — `account-broker.js` reads ALL `storage.session` (`get(null)`) + `rt-accounts-v1` on every tab close browser-wide, and rewrites `rt-accounts-v1` on every Reddit navigation**
  - **Files:** `extension/account-broker.js:155-170,257-263`
  - **Cause:** (a) `tabs.onRemoved` runs on every closed tab in Chrome, calling `storage.session.get(null)` (pulling up to 2 MB of `rt-own-archive-session-v1`) + `storage.local.get` even when no "Add account" flow is active. (b) `action === 'remember'` unconditionally updates `savedAt` and calls `storage.local.set` on every Reddit load even when cookies/metadata are unchanged.
  - **Fix:** Track active add-account tabs in an in-memory Set / tiny key to early-return in `onRemoved`; in `remember`, skip `save(s)` when metadata and the 5 cookie values/expirations match (or throttle timestamp refresh to 5–10 min).

- [x] **P06 `[HIGH]` — `removal-store.js` re-validates (up to 10k `new URL()`) and rewrites a monolithic 5,000-item `storage.local` blob per write; `removal-broker.js` sequentially pings all bound tabs**
  - **Files:** `extension/removal-store.js:17-36,61-68`, `extension/removal-broker.js:18-20,36-41,45,56`
  - **Cause:** Every `record()` reads the entire 1–3 MB `rt-removal-v1:<owner>` JSON, runs `clean()` (`new URL()` + regexes) on all 5,000 stored items + their nested `known` duplicates, sorts all 5,000, and rewrites the whole blob. `removal-broker.js` sequentially awaits `context(tabId)` + `badge()` across every bound tab (and double-pings the active tab).
  - **Fix:** Move verdicts/proofs to IndexedDB keyed by `[owner, fullname]` (or cache in memory with debounced flush and clean only incoming records); skip `update()` when unread count is unchanged and use `Promise.all` for badge updates.

- [x] **P07 `[HIGH]` — `cache-broker.js` writes `storage.local` on every chat `ingest`, calls `storage.local.get(null)` on clear, and serializes Matrix traffic permits through the directory queue**
  - **Files:** `extension/cache-broker.js:72,100-129,199,229-247,336`, `extension/viewed-broker.js:24-25`
  - **Cause:** `updateMessageStatsCache` writes `storage.local` on every ingest delta; `traffic-acquire`/`renew`/`release` serialize on the directory `queue` with 3 storage IPCs per API call; `cache-broker.js:72,336` and `viewed-broker.js:24` call `storage.local.get(null)` just to inspect key names.
  - **Fix:** Debounce `messageStatsCache` persistence (~1s); move traffic permits/cooldowns to SW memory on a separate lock (writing cooldown only on `traffic-cooldown`); replace `storage.local.get(null)` with `storage.local.getKeys()`.

- [ ] **P08 `[HIGH]` — Popup eagerly initializes hidden Settings + Mute Rules tabs, runs 18 sequential `permissions.contains`, binds ~75 global `document` listeners, and renders up to 500 unvirtualized mute rows on every open**
  - **Files:** `extension/popup.html:1-1026`, `extension/popup.js:173-174,268-352,505-553,1082-1175,1386-1392`, `extension/popup-mutes.js:171-179,274-287,575-585,674-769,836-848,943-945`
  - **Cause:** Popup always opens on Home while `#panel-settings` (~900 lines) is hidden, yet every open eagerly runs `popup-mutes.js` `loadRules()` + `renderRules()` (up to 500 rows with inline SVGs) + `loadIcons()`, `loadDirectEmbedControls()` (18 sequential permission IPCs + 3rd full `syncDependencies()` sweep), `initChoices()` (~75 global `document` listeners across ~20 overlays), and uncached `rowSearchText()` on every search keystroke. Multi-sub mute adds issue N sequential `add-rule` IPCs.
  - **Fix:** Lazy-init Settings controls on first Settings tab activation (reading cached embed access from `access-broker.js`); defer `popup-mutes.js` loading/rendering until the Mute Rules drawer opens (paginate >50 rules; batch multi-sub adds); replace ~75 per-menu `document` listeners with 1 delegated handler; cache `rowSearchText` in a `WeakMap`.

- [ ] **P09 `[MEDIUM]` — `viewed-store.js` runs index key-cursor trim on every post view and linear-scans SFW history in `recent()`**
  - **Files:** `extension/viewed-store.js:29-46,62-66`
  - **Cause:** `record()` runs `trimOwner` (`openKeyCursor` + `advance`) on every post open; `recent()` walks backward across all SFW rows to find 5 `over18` items.
  - **Fix:** Trim every N writes (or when in-memory count exceeds `limit + 50`); add a `['owner','over18','viewedAt']` index so `recent()` reads at most 5 rows.

- [x] **P10 `[MEDIUM]` — `rt-core.js` capture-phase scroll listener reads `window.scrollY` on every scroll event across Reddit even outside active navigations**
  - **Files:** `extension/rt-core.js:378-382,463`
  - **Cause:** `window.addEventListener('scroll', onUserScroll, {capture:true, passive:true})` fires on every scroll of any scrollable pane and reads `window.scrollY` even when `navPushAt === 0` (99.9% of browsing).
  - **Fix:** Early-return `if (!navPushAt) return;` in `onUserScroll` and `onUserInput` before reading `window.scrollY`.

- [x] **P11 `[MEDIUM]` — `rt-core.js` root `MutationObserver` stays permanently active when all subscribers are default-OFF modules**
  - **Files:** `extension/rt-core.js:218-260,489-499` *(coordinated with W6 lazy subscriptions)*
  - **Cause:** Default-OFF modules permanently subscribe to `RTCore.observer` at startup, keeping the root `{childList:true, subtree:true}` observer allocating node arrays every mutating frame.
  - **Fix:** Support clean subscribe/unsubscribe refcounting in `RTCore.observer` (disconnecting when subscriber count hits 0) and ensure consumers subscribe only when enabled.

- [x] **P12 `[MEDIUM]` — `post-model.js:726-730` (`surfaceOn`) compiles up to ~100 fresh `RegExp` objects per call on comment pages** *(coordinated with W6)*
  - **Files:** `extension/post-model.js:726-730`
  - **Cause:** When `surface === 'comments'` and keys like `unreadBadgeComments` aren't in `SETTINGS_DEFAULTS`, `Object.keys(SETTINGS_DEFAULTS).some(name => new RegExp(...).test(name))` compiles ~100 regexes per `feedStyle()`/`badgesOn()` call.
  - **Fix:** Replace regex scan with `['Home', 'Subreddits', 'Profiles', 'Search'].some(s => settings?.[prefix + s] ?? SETTINGS_DEFAULTS[prefix + s])`.

- [ ] **P13 `[MEDIUM]` — `manifest.json` injects default-OFF/route-specific stylesheets globally at `document_start`**
  - **Files:** `extension/manifest.json:7-161`, `extension/post-discovery.css`, `extension/subreddit-archive.css`, `extension/visual-search.css`, `extension/content-mute.css`
  - **Cause:** ~240 KB of CSS (including 950 lines of mute modal rules, 1,411 lines of visual search rules, 393 lines of archive rules) are parsed on every Reddit page load at `document_start`.
  - **Fix:** Keep only tiny anti-FOUC boot rules at `document_start` and adopt feature/modal stylesheets lazily via `RTCore.adoptStyles` when active.

- [ ] **P14 `[MEDIUM]` — Duplicate parsing of `post-model.js` (49 KB) and `native-removal.js` (14 KB) across MAIN and ISOLATED worlds**
  - **Files:** `extension/manifest.json`
  - **Cause:** Both scripts are injected into both MAIN and ISOLATED worlds on every `www.reddit.com` load.
  - **Fix:** Audit which exact helpers MAIN world needs (slim MAIN helper vs full model) and drop redundant injection if unused.

---

### Workstream 2 (W2): Chat Bridge, Content Idle Storm, Search & Message Store

- [x] **P15 `[CRITICAL]` — `page-bridge.js` scans `document.querySelectorAll('div')` (3k–10k+ divs) periodically and on every `visibilitychange` on every non-chat Reddit page & iframe**
  - **Files:** `extension/page-bridge.js:77-90,104,1874-1916`
  - **Cause:** Whenever chat is closed (`!matrix`), `context()` scans every `<div>` in the document (`shells.includes()` + `shadowRoot?.querySelector(...)`) at `document_start`, `t=0`, on a permanent `setInterval` (1.5s backing off to 30s), AND resets backoff to 1.5s on every tab switch (`visibilitychange`). Confirmed live (`67× rcs-native-identities-clear` across 13 non-chat steps + `2×` during 3s complete idle).
  - **Fix:** Remove the `document.querySelectorAll('div')` fallback from periodic discovery (rely on the existing `customElements.define('rs-matrix-client')` + `connectedCallback` hook + shallow `shreddit-app > div, body > div, reddit-chat-host > div`); stop polling on non-chat pages when no `rs-*` custom elements exist, waking only on `noteChat`/`rcs-chat-starting`.

- [x] **P16 `[CRITICAL]` — Closed floating-chat shell defeats `content.js` idle backoff -> full-`document` `MutationObserver` runs 7-clause `querySelector` on every Reddit DOM mutation + 1.8s heartbeat forever**
  - **Files:** `extension/content.js:869-883,900-933,975,1003-1015`, `extension/adapter.js:69-72`, `extension/chat-startup.js:95-97,124-128`
  - **Cause:** Reddit mounts the floating chat shell `div` on every page even when closed. `chat-startup.js:97` checks for `rs-app, rs-rooms-nav, [data-testid="chat-room-list"]`, but `content.js:921` does not — so `idle` stays `false` permanently. Every feed/comment DOM mutation runs `node.querySelector('[data-rcs-ui]')` + ancestor walks + 7-clause `routeSelector`, scheduling `refresh()` every 120ms, while `setInterval(..., 1800)` runs `refresh()` + `RCSNativeLabels.update()` (`native-bindings` IPC + `TreeWalker` + `getComputedStyle`) forever. Also two permanent full-`document` observers run in every frame even when idle.
  - **Fix:** Apply the `chat-startup.js:97` open-chat element check to `content.js:921` so closed shells stay idle; disconnect full-`document` subtree observers while idle (waking via `rcs-chat-present`/`rcs-chat-starting` from `page-bridge.js` and observing only active chat roots); gate `RCSNativeLabels.update()` on `controls.size > 0`.

- [x] **P17 `[HIGH]` — `message-store.js` & `search-core.js` evaluate text predicates 3× per candidate message in `search()`**
  - **Files:** `extension/message-store.js:1599-1620`, `extension/search-core.js:676-703`
  - **Cause:** Each candidate message runs (1) `requiredNeedles` loop (`wordAt`), (2) `matchIgnoreMedia` -> `textTest(fText)`, and (3) `matchFinal` -> `textTest(fText)` again.
  - **Fix:** Evaluate `textTest` once per message (skip duplicate `requiredNeedles` pass on simple AND queries; have `matchFinal` check only media bitmask when `!structured`).

- [x] **P18 `[HIGH]` — `search-core.js` recomputes `toISOString()`, `normalize()`, `foldedValue()`, `Date.parse()`, and `dateBounds()` regexes on every record in structured queries**
  - **Files:** `extension/search-core.js:190-226,376`
  - **Cause:** `prepareQuery()` formats dates as ISO strings and `matchRecord()` re-normalizes query terms, re-folds text per term/phrase, and re-parses date bounds for every single record.
  - **Fix:** Compile structured query AST once up front (pre-normalized needles, numeric timestamp bounds, single-pass text folding per record).

- [ ] **P19 `[HIGH]` — `message-store.js` N+1 sequential IDB round-trips in `coverage()`, `_streamRoom()`, and `writeDimensions()`**
  - **Files:** `extension/message-store.js:1183-1195,1239-1248,1798-1800`
  - **Cause:** `coverage()` awaits `_getSpans(tx, a, rm.n)` one room at a time (1,000+ sequential IDB queries for 1,000 rooms); `_streamRoom()` awaits `_getPerson` per message in-loop; `writeDimensions()` awaits 3 sequential lookups per record.
  - **Fix:** Replace `coverage()` loop with one account-range `spans.getAll(IDBKeyRange.bound(...))` grouped in JS; batch unique sender lookups per 256-message batch in `_streamRoom`; parallelize/cache lookups in `writeDimensions()`.

- [x] **P20 `[HIGH]` — Unbounded `AccountProjection` RAM retention in SW `message-store.js` (plus undeclared global `coverageChanged`)**
  - **Files:** `extension/message-store.js:184-296,495,1102,1334`, `extension/message-accounts.js:22,92-99`
  - **Cause:** `AccountProjection` retains all `folded` strings, `ids`, `keyToPos` Map, and typed arrays for every searched account in `Accounts.stores` indefinitely with no idle eviction/LRU cap. Line 1102 also leaks undeclared global `coverageChanged = true` (missing `'use strict'`).
  - **Fix:** Evict idle `AccountProjection`s after 2–5 min or cap active projections to 1 account; declare `let coverageChanged` and add `'use strict'`.

- [ ] **P21 `[HIGH]` — `unified-search.js` `nativeThemeObserver` watches `html`/`body` `class`/`style`, triggering full `updateLayout` + per-item `JSON.stringify` + `chatPreview()` sorts on unrelated Reddit mutations**
  - **Files:** `extension/unified-search.js:104,447,484-493`
  - **Cause:** Reddit modals, menus, and scroll mutate `html`/`body` `class`/`style`, triggering 5× `getComputedStyle` + `getBoundingClientRect` + `offsetHeight` + `makeItems()` + `JSON.stringify` on every row.
  - **Fix:** Debounce `nativeThemeObserver`, ignore unrelated mutations (check only theme token change), and replace per-item `JSON.stringify` with lightweight revision/field equality.

- [ ] **P22 `[HIGH]` — Write-then-read forced reflow and recursive double-render in chat search windowing (`unified-search.js` & `content.js`)**
  - **Files:** `extension/unified-search.js:567-576`, `extension/content.js:587-591,676-679`
  - **Cause:** `renderWindow` / `renderResults` write DOM, immediately read `getBoundingClientRect().height`, and recursively re-invoke `renderWindow(true)` / `renderResults()` synchronously during scroll.
  - **Fix:** Measure variable row heights via `ResizeObserver` (or single read pass + next-rAF scroll adjustment without synchronous double DOM reconciliation).

- [x] **P23 `[HIGH]` — `chat-filter-rail.js:45` alternates DOM writes (`textContent`/`setAttribute`) with `scrollWidth`/`clientWidth` reads in a `while` loop**
  - **Files:** `extension/chat-filter-rail.js:45`
  - **Cause:** O(K) consecutive forced synchronous layouts per resize/filter update.
  - **Fix:** Read pill `offsetWidth`s once in a read pass, compute how many fit, then apply all visibility/label writes once.

- [ ] **P24 `[HIGH]` — `content.js:56,650` (`knownAvatar`) creates `new Image(); probe.src = url` synchronously during render, firing eager network requests and bypassing lazy `IntersectionObserver`**
  - **Files:** `extension/content.js:56,650,658`
  - **Cause:** Probing image cache with `new Image()` triggers immediate HTTP fetches for every uncached avatar instead of letting `avatarObserver` load visible rows lazily.
  - **Fix:** Check only the in-memory `loadedAvatars` Set without constructing `new Image()`.

- [x] **P25 `[MEDIUM]` — `global-search-model.js` constructs uncached `localeCompare` collators and re-runs `Date.parse()` O(N log N) times per chat-search keystroke**
  - **Files:** `extension/global-search-model.js:75,124-131`
  - **Cause:** `matchPeople()` sorts 500–3,000+ chat rooms on every keystroke calling `localeCompare(..., {sensitivity:'base'})` and `Date.parse()` inside the comparator.
  - **Fix:** Hoist a module-level `new Intl.Collator(undefined, {sensitivity:'base'})` and precompute numeric timestamps before sorting.

---

### Workstream 3 (W3): Feeds, Filtering, Profile Discovery & Archive

- [x] **P26 `[CRITICAL]` — `post-discovery.js` (`observeNativeLoading`) observes `<shreddit-feed>` subtree `{childList, subtree, attributes: ['hidden','class','style']}`, causing unbatched O(N) feed walks + forced reflow on every video tick/hover/virtualization swap**
  - **Files:** `extension/post-discovery.js:419,1011,3366,3822-3847`
  - **Cause:** Every video progress `style`, hover class, gallery slide, or `.virtualized-placeholder` swap inside any profile card synchronously triggers `updateProfileLoading()` -> 3 full O(N) feed walks (`pendingProfilePosts`, `prefetchProfilePage`, `updateActivityEmptyState`), `getComputedStyle`, and `this.loading.getBoundingClientRect()`. Directly matches live `profile_scroll` `+200 ms` TBT / `+52 ms` forced layout / `166.6 ms` rAF drop.
  - **Fix:** Observe `feed` with `subtree: false` (or only `feed.shadowRoot` + loader/pager nodes), add `[data-rt-ui="profile-loading"]` to `ownsMutation`, ignore `.virtualized-placeholder` swaps, and coalesce `updateProfileLoading()` into rAF.

- [x] **P27 `[CRITICAL]` — `post-discovery.js` (`suppressSearchPage`) runs unthrottled `main.querySelectorAll('*')` + O(depth × triggers²) scan on every non-feed mutation during profile search**
  - **Files:** `extension/post-discovery.js:351,1667-1723`
  - **Cause:** Runs synchronously on every non-feed mutation, scanning EVERY DOM element in `<main>` (including all search cards) with regex over every text node + nested ancestor/sibling trigger walks + doc-wide link queries.
  - **Fix:** Remove `main.querySelectorAll('*')`; coalesce `suppressSearchPage()` and inspect only newly added non-`[data-rt-ui]` nodes (or `TreeWalker(SHOW_TEXT)` rejecting `this.feed`/`[data-rt-ui]`).

- [x] **P28 `[CRITICAL]` — `profile-notice.js` global `document_start` synchronous `MutationObserver` runs full-doc queries + triple-`:has()` selectors on every Reddit mutation across ALL routes**
  - **Files:** `extension/profile-notice.js:7,16,62,65-77,111-158,165,180,191-193`
  - **Cause:** No batching, no `[data-rt-ui]` skip, no route early-exit. Every mutation anywhere on Reddit runs `holdModals()`, `linkSuspendedCards()` (`querySelectorAll('[data-testid="user-hover-card"]')`), and `#profile-feed-tabgroup` queries. On profiles it evaluates triple-`:has()` selectors on every mutated/added node; on comment threads `ownNotice(comment)` calls `comment.querySelectorAll('p')` across all nested descendant replies.
  - **Fix:** Track held modals in a `Set`; gate work strictly by route and skip `[data-rt-ui]`/`[data-rt-skeleton]`; check `notFoundSelector`/`unavailableSelector` only on relevant `addedNodes`; restrict `ownNotice` to direct own body slot children (`[slot="comment"] > p`).

- [x] **P29 `[HIGH]` — `live-subreddit-filters.js` detached `<main>` / `<shreddit-feed>` DOM retention across SPA navigations (`this.feedView`, `this.departure`, UI refs)**
  - **Files:** `extension/live-subreddit-filters.js:454-458,739,767-771,857-880,1076`
  - **Cause:** `clear()` never nulls `this.feedView` (holding native dropdown `<a>`/`<svg>` nodes inside `<main>`), `this.chips`, `this.options`, `this.endNote`, `this.more`, or `this.searchButtons`. Also in `holdDeparture()` / `:454`, once `!state.feed.isConnected`, it removes toolbar/chips/note and returns early without calling `releaseDeparture()` + `clear()`, retaining the detached `feed`, `main`, `parked`, `hidden`, `released`, and `archiveCont` for the entire post visit.
  - **Fix:** Null all DOM/menu refs in `clear()`; in `holdDeparture()` / `:454`, once `!state.feed.isConnected`, immediately call `releaseDeparture()` + `clear()` (scroll anchor is already saved in `this.positions`).

- [ ] **P30 `[HIGH]` — `live-subreddit-filters.js` document-wide `MutationObserver` -> `refresh()` storm + unguarded `this.chips` feedback loop**
  - **Files:** `extension/live-subreddit-filters.js:452-473,933-940,948,1011-1012,1359-1386,1408-1560,2023-2066`, `extension/feed-filters.js:326-327`
  - **Cause:** Every mutation on a feed (even with 0 filters active) queues `refresh()`, unconditionally running `collectFlairs()` (doc-wide `querySelectorAll`, `closest` inside `.sort()`, `JSON.stringify`), `updateLinks()` (doc-wide `querySelectorAll` + `new URL`), and re-evaluating every visible post when filtered. `this.chips` lacks `data-rt-ui` and is moved outside `this.toolbar`, so `fitRail()` (2 forced layouts on `scrollWidth`/`clientWidth`) re-triggers the observer as `urgent`.
  - **Fix:** Add `data-rt-ui="community-chips"` to `this.chips`; short-circuit `updateLinks()` when no filters active and `!this.links.size`; memoize evaluated cards in `WeakMap<card, filterKey>` so `filterResults()`/`collectFlairs()` only inspect new posts or filter changes; ignore already-evaluated in-card mutations.

- [x] **P31 `[HIGH]` — `post-discovery.js` (`scheduleRecovery`) calls `getBoundingClientRect()` & attaches `IntersectionObserver` to EVERY normal card on profile feeds**
  - **Files:** `extension/post-discovery.js:2745-2756,3014`
  - **Cause:** Evaluates `this.recoveryInView(node)` BEFORE checking `['deleted','removed'].includes(status)`, forcing synchronous layout right after DOM writes and observing every normal off-screen card.
  - **Fix:** Check `['deleted','removed'].includes(status) && !this.recoveryChecked.has(...) && !this.archived.has(...)` before calling `recoveryInView()`.

- [x] **P32 `[HIGH]` — `post-discovery.js` `this.searchParks` & `this.profileClickScroll` detached DOM leaks + `onOwnListLink` listener leak**
  - **Files:** `extension/post-discovery.js:324,476-484,571,1176,4074-4077`
  - **Cause:** `discardAllParked()` clears only `this.parked`, never `this.searchParks` (up to 3 full detached `<shreddit-feed>`s + 20k items) across account switches, sign-outs, settings changes, and `destroy()`. `this.profileClickScroll` pins a detached card node indefinitely. `window` capture `click` listener `onOwnListLink` is never removed in `destroy()`.
  - **Fix:** Clear/discard `this.searchParks` and `this.profileClickScroll` in `discardAllParked()`/`destroy()` (store fullname key instead of node); remove `onOwnListLink` in `destroy()`; add TTL eviction to `this.parked`.

- [x] **P33 `[HIGH]` — Per-card never-disconnected `ResizeObserver` leak + N-card rAF layout thrashing in `clipFade()` (`post-discovery.js` & `subreddit-archive.js`)**
  - **Files:** `extension/post-discovery.js:204,3779`, `extension/subreddit-archive.js:663`
  - **Cause:** Creates a fresh, never-disconnected `ResizeObserver` per comment search card (100+ observers/session) and interleaves 25–100 `scrollHeight`/`clientHeight` reads with `fade.hidden` writes in separate per-card rAF callbacks.
  - **Fix:** Use one shared `ResizeObserver` + `WeakMap<content, fade>` and batch all geometry reads before all `fade.hidden` writes in one rAF pass.

- [ ] **P34 `[HIGH]` — `post-discovery.js` (`archiveCard` & `communityAvatarUrl`): per-card 30s polling loops (120×250ms + 40 rAFs) & O(N²) doc-wide `a[href]` scans**
  - **Files:** `extension/post-discovery.js:3516-3520,3706-3716,3731-3733`
  - **Cause:** Every archived card spawns up to 120×250ms `shadowRoot` polling + 40 consecutive rAF callbacks (50–100 cards = 200–400 timers/s). `communityAvatarUrl()` keys misses by `document.links.length + ':' + document.images.length`, which invalidates on every appended card -> O(N²) full-doc `a[href]` + `new URL()` scans (and calls `RTCommunityIcons.get` twice on misses).
  - **Fix:** Await `customElements.whenDefined('shreddit-post')` and process pending archived cards in one shared rAF queue; delegate `communityAvatarUrl()` directly to `RTCommunityIcons.peek()`/`get()`.

- [ ] **P35 `[HIGH]` — `own-removal.js` + `native-removal.js`: full-thread `getBoundingClientRect()` storm + `cloneNode(true)` on every 300ms scroll/mutation tick + leaked backoff timer**
  - **Files:** `extension/own-removal.js:22,29,47-50,67-70,122`, `extension/native-removal.js:10-12,46`
  - **Cause:** `.filter(n => ... && this.visible(n)).slice(0, 100)` calls `getBoundingClientRect()` on ALL 1,000+ comments before slicing; each owned card deep-clones its body subtree (`cloneNode(true)`) every 300ms; `watch(false)`/`destroy()` never clears the backoff `setTimeout` (calls `cancelAnimationFrame(-1)`).
  - **Fix:** Filter by author attribute before viewport check and stop at 100 (or use `IntersectionObserver`); replace `cloneNode(true)` with a non-nested `TreeWalker` (or memoize per card); store and `clearTimeout` the backoff timer ID.

- [ ] **P36 `[HIGH]` — `subreddit-archive.js` & `unapproved-filter.js`: eager `GET /r/<sub>/about.json` on every visit (burning Reddit 429 budget), `DOMParser` freezes, observer null crash, detached DOM leaks & O(N²) renders**
  - **Files:** `extension/subreddit-archive.js:16,111-139,165-175,196,203-204,311,319,347-395,505-548,1057-1067,1080-1142`, `extension/unapproved-filter.js:21,46-47,71-79,125-135,253,266`
  - **Cause:** (a) `unapproved-filter.js` (default ON) runs an unfiltered global `MutationObserver` on all routes, eagerly calls `GET /r/<sub>/about.json` on *every* subreddit visit even when hidden inside `Sort & filter` menu, renders with O(N²) `querySelector` per item, and runs `DOMParser` per row. (b) `subreddit-archive.js` calls `DOMParser` 4× per comment across ALL `state.items` (800 sync HTML parses for 200 comments), throws `TypeError` when `pendingRecords` hits 200 and nulls itself, leaks `feedStash`/`keptNavigation` in `destroy()`, keeps `restoreFeedAnchor()` polling 15s after unmount, and fetches `/r/<sub>/about.json` on every live `/r/<sub>/search/` even when results are healthy.
  - **Fix:** Defer `unapproved-filter.js` `check(name)` until menu open/`availability()` or `rt_mod=unapproved`, gate observer to `/r/<sub>` routes, track rendered IDs in a `Set`, and clone a cached template. In `subreddit-archive.js`, render only visible `TOP_BATCH=20` comments lazily with cached templates, guard `pendingRecords`, clear `feedStash` in `destroy()` + TTL, stop `restoreFeedAnchor()` on unmount, and gate `defaultCommunityState()` on missing results/ban state with a bounded `communityCache`.

- [ ] **P37 `[MEDIUM]` — `post-discovery.js` linear `getBoundingClientRect()` scroll scan, per-item predicate rebuilds in `renderOwnList()`, forced reflow in `syncNativeRules()`, and `archive-view.js` eager `.m3u8` fetches + lightbox listener leak**
  - **Files:** `extension/post-discovery.js:317,1238,1254-1281,1578,2923,3316-3324`, `extension/archive-view.js:43,76,235-236`
  - **Cause:** `captureFeedViewport()` scans `feed.children` linearly from index 0 every 120ms during scroll; `renderOwnList()` rebuilds `RTFeedFilters.predicate()` per item; `syncNativeRules()` reads `getBoundingClientRect().height` after DOM writes; `archive-view.js` fires un-aborted `.m3u8` fetches on off-screen cards and removes prior lightboxes without calling `cleanup()`.
  - **Fix:** Binary-search `captureFeedViewport()`; compile predicate once outside loop; check hidden attrs instead of rect in `syncNativeRules()`; gate HLS probes on `IntersectionObserver` + `AbortController` and invoke prior lightbox `cleanup()`.

- [ ] **P38 `[MEDIUM]` — `community-icons.js` `sessionStorage` JSON storm on cache hits, `post-discovery.css` universal `*` drag recalc, `subreddit-archive.css` `:has()`, `date-picker.js` full month rebuild, & `viewed-history.js` permanent observer**
  - **Files:** `extension/community-icons.js:58,60,141-145`, `extension/post-discovery.css:999`, `extension/subreddit-archive.css:197`, `extension/date-picker.js:287-328`, `extension/viewed-history.js:16-20,25-29`
  - **Cause:** `community-icons.js:143` re-serializes 600 entries to `sessionStorage` on every cache HIT; `post-discovery.css:999` (`html[data-rt-text-selecting] *`) invalidates 10k–30k+ elements on every drag; `subreddit-archive.css:197` puts `:has()` on `shreddit-app` on all mobile pages; `date-picker.js:289` destroys/rebuilds all 250+ accumulated months on mobile scroll; `viewed-history.js:18` keeps a global observer forever even when inactive or `done === true`.
  - **Fix:** Persist `community-icons.js` only on mutations; remove `*` from `post-discovery.css:999` (inherit `cursor:text`); use a root attr instead of `:has()` in `subreddit-archive.css:197`; append/prepend only the 6 new month blocks in `date-picker.js`; observe in `viewed-history.js` only while active on an unrecorded post.

---

### Workstream 4 (W4): Media, Video Control, Embeds, Text Select & Page Ergonomics

- [x] **P39 `[CRITICAL]` — `download-ui.js` (default ON) unfiltered `documentElement` `MutationObserver` runs full-page + ShadowRoot `shreddit-post` re-scans in `queueMicrotask` on every DOM mutation (never disconnects)**
  - **Files:** `extension/download-ui.js:45-48,59-88,109-114,137-176,359`, `extension/download-model.js:214-232`
  - **Cause:** On every non-menu mutation anywhere on Reddit, runs `document.querySelectorAll('shreddit-post')`, pierces `post.shadowRoot` before checking `SUPPORTED.has(type)`, re-queries already-decorated posts, and runs `:has()` via `picture:has(source[srcset]) img` on unloaded media posts. Never disconnects when disabled, bypasses `RTCore.settings`, and fires duplicate IPC + double `sync()` on settings edits.
  - **Fix:** Subscribe to `RTCore.settings`; disconnect observer when `!this.enabled`; process only newly added/dirty `shreddit-post` nodes via `RTCore.observer` with a `WeakSet` of handled posts, checking `SUPPORTED.has(type)` before entering `shadowRoot`.

- [x] **P40 `[CRITICAL]` — `text-select.js` (default ON) forces 600–2,400+ uncached `getComputedStyle()` + rect calls synchronously on EVERY left `mousedown` on a card + per-`mousemove` `getClientRects()` while selected**
  - **Files:** `extension/text-select.js:42,74-103,141-154,166-170,172-185,194-215,242-245`
  - **Cause:** Even ordinary clicks to open a post synchronously invoke `lines(found.unit)` walking up to 4,000 text nodes and walking every ancestor calling uncached `getComputedStyle(box)` + `getBoundingClientRect()`. While text is selected, every unthrottled `mousemove` calls `getRangeAt(0).getClientRects()` and toggles `html[data-rt-text-selected]`; fallback `measure()` does linear per-character `getClientRects()`.
  - **Fix:** In `down()`, defer full `lines(unit)` until drag exceeds `START_PX` (or prune to text nodes near `(clientX, clientY)`); memoize ancestor clip rects (`Map<Element, Clip>`) and `MAIN` rect inside `lines()`; cache selection rects (invalidated on `selectionchange`/`scroll`/`resize`); binary-search character offsets in `measure()`.

- [ ] **P41 `[CRITICAL]` — `video-control.js` 200ms full-document + double-ShadowRoot `scan()`, read-write-read layout thrashing in `parkIdle()`/`preparePosters()`, and self-triggering + leaked per-embed `watchEmbed()` observers**
  - **Files:** `extension/video-control.js:301,592-593,1007-1063,1651-1671,1681-1707,1782-1795,1847-1880,1897-1934,1970-1982,2020-2028`, `extension/video-overlay.js:167-176`
  - **Cause:** Unfiltered `documentElement` observer triggers full `MEDIA_NODES`/`ANY_EMBED` + 2-level shadow-DOM scans every 200ms (`video-overlay.js:167` runs `closest`/`matches`/`isGif` before checking `bindings.get(player)`). `parkIdle()`/`preparePosters()` interleave DOM/style writes with `getBoundingClientRect()`/`getComputedStyle()` (2N–3N forced reflows per batch). `watchEmbed()` doesn't ignore our own injected `[data-rt-*]` nodes (self-triggering `getBoundingClientRect()` + `elementFromPoint()`!) and never disconnects detached embeds in `this.watchedEmbeds`.
  - **Fix:** Incrementally process added/removed media nodes (check `bindings.get(player)` first in `video-overlay.js`); split read and write passes in `parkIdle`/`preparePosters`/`paintPoster`; ignore extension-owned nodes in `watchEmbed` (rAF-coalesced) and disconnect detached entries from `watchedEmbeds` in `scan()`.

- [x] **P42 `[HIGH]` — `embed-player.js` & `embed-player-main.js` run on every matching 3rd-party iframe across the ENTIRE non-Reddit web, waking the SW and attaching 19 listeners + `window.open` patch**
  - **Files:** `extension/embed-player.js:5-14,41-44,137-168,441`, `extension/embed-player-main.js:5-29`
  - **Cause:** Once optional embed access is granted, dynamic scripts match YouTube/Vimeo/TikTok/X/Twitch/GIPHY iframes on *all* sites (`allFrames: true`), firing `chrome.runtime.sendMessage({scope:'rt-embed-player'})`, registering 19 capture listeners, arming a 3s timer, and patching `window.open` without checking `location.ancestorOrigins` first.
  - **Fix:** Bail immediately at line 5 of both files when `location.ancestorOrigins?.length` is present and the top ancestor origin is not a Reddit origin.

- [x] **P43 `[HIGH]` — `android-app-prompt.js` (default ON on mobile) unbatched `characterData` + 14-attribute `document` observer repeatedly scans every open non-xpromo dialog and never disconnects when disabled**
  - **Files:** `extension/android-app-prompt.js:120-169,176-194,209-221`
  - **Cause:** Watches `characterData: true` + high-frequency attributes (`hidden`, `aria-hidden`, `aria-label`, `disabled`, `role`, `data-testid`, `open`) across all of `document` + dialog shadow roots; every keystroke or list update inside any normal Search/Composer/Feed dialog re-runs `inspect(dialog)` with duplicate `HEADING`/`BUTTON` `querySelectorAll` scans and regex text checks. Never disconnects when disabled.
  - **Fix:** Disconnect observer when both settings are `false`; drop document-wide `characterData: true`; batch/dedupe candidate dialogs per frame; skip extension dialogs (`[data-rt-ui]`/`rt-fsheet-root`) and remove duplicate `HEADING`/`BUTTON` queries.

- [x] **P44 `[HIGH]` — `mobile-home-header.js` runs an unconditional `document` observer on Desktop, `:has()` queries on every Mobile Home mutation, and unconditional `:root` CSS var writes every mobile scroll frame**
  - **Files:** `extension/mobile-home-header.js:47-56,77-95,119-124,140-174`
  - **Cause:** Attaches whole-document observer + 4 touch listeners even on desktop; on mobile Home synchronously runs `querySelector('reddit-header-small:has(> prominent-search)')` on every mutation; writes `--rt-visible-header-height` on `:root` every scroll rAF frame even when unchanged.
  - **Fix:** Only observe and bind touch listeners when `mobile.matches && modeFor(pathname) !== 'default'`; cache `--rt-visible-header-height` before writing; resync header only when `!this.header?.isConnected`.

- [ ] **P45 `[HIGH]` — `video-control.js` hot paths: 3–4 uncached `matchMedia()` + `getBoundingClientRect()` per scroll event, 3× `composedPath()` on every `pointerover` when previews are off, 12s 60–120fps `rAF` polling loops, redundant `rt-embed-direct` IPCs, & `pickInView()` layout thrashing**
  - **Files:** `extension/video-control.js:358-378,391,396-405,550-575,714,747,1166-1194,2039-2060,2298-2307,2515-2522,3064-3097,3579-3588`
  - **Cause:** `get touch()` creates uncached `matchMedia()` 3–4× per scroll event alongside `outsideViewport()` `getBoundingClientRect()`; `onHover` binds globally even when preview modes are off and scans `composedPath()` 3× per crossing; `watchEmbedHandoff`/`rememberCard` poll at 60–120fps for 12s (`querySelectorAll` + `sessionStorage` + `JSON.parse` + `getBoundingClientRect` every frame); `pickInView()` interleaves rect reads and DOM/property writes; startup blocks on `rt-embed-direct` even when passive and re-fires on `visibilitychange` + `settings-changed`.
  - **Fix:** Cache `MediaQueryList` for `this.touch`; use `RTCore.settings`, skip `readDirect` while passive, drop redundant `refreshDirect()` on `visibilitychange`/`settings-changed`; bind `onHover` only when a `*Start === 'preview'` mode is active (non-touch) and guard before `composedPath()`; remove `outsideViewport` from `onScroll`; replace 12s `rAF` polling with MO/RO/route hooks; batch reads before writes in `pickInView()`.

- [ ] **P46 `[HIGH]` — `post-page-bridge.js` capture-phase scroll listener parses `URLSearchParams` on every scroll tick + queues `setTimeout(0)` `querySelectorAll('shreddit-feed')` while filtered; `profileNavObserver` runs synchronously on every MAIN-world mutation**
  - **Files:** `extension/post-page-bridge.js:1083-1151,1224-1238`
  - **Cause:** Scroll listener parses `URLSearchParams` on every tick and schedules `setTimeout(0)` + `querySelectorAll('shreddit-feed')` on every scroll event when filtered even after feeds are already patched. `profileNavObserver` runs synchronously on every MAIN-world mutation across Reddit, scanning non-`<main>` nodes on profiles even after nav is seeded and re-scanning headers on blocked profiles.
  - **Fix:** Cache `typeFiltered` by `location.search` string and patch `shreddit-feed` once per feed/route instead of per-scroll `setTimeout(0)`; fast-return from `seedProfileNavigation` when nav is already connected & seeded, and rAF-debounce `syncBlockedSearchHeader()`.

- [ ] **P47 `[MEDIUM]` — Detached DOM / observer leaks in `video-control.js` (`managedViewport`, YouTube `activeRestores`, incomplete `deactivate()`) & `post-page-bridge.js` (`setupLoadObserver`)**
  - **Files:** `extension/video-control.js:291-292,511,595-642,1018-1041,1783,3455-3465`, `extension/post-page-bridge.js:351-365`
  - **Cause:** `hello` adds detail embeds to `managedViewport` without tracking in `detailEmbeds`; `restoreYouTubePost` has no TTL timer in `activeRestores`; `deactivate()` leaves 8 strong refs/timers uncleared and `preparePosters()` misses `!this.active`; `setupLoadObserver` overwrites `this.loadObserver` without calling `disconnect()`.
  - **Fix:** Call `trackDetailEmbed` at `:511` and sweep `!node.isConnected` directly on `managedViewport`; add 4500ms TTL to `restoreYouTubePost`; clear all refs/timers in `deactivate()` and guard `preparePosters()`; disconnect prior `this.loadObserver` before replacing in `post-page-bridge.js:362`.

- [x] **P48 `[MEDIUM]` — `smooth-scroll.js` background-tab detached-node leak + leaf `querySelectorAll` + 3× startup sync; `page-arrival.js` full-`<main>` `querySelectorAll` on every Space/Enter keystroke & click**
  - **Files:** `extension/smooth-scroll.js:32-38,51-69,104-108`, `extension/page-arrival.js:16-28,63-65`
  - **Cause:** `smooth-scroll.js` flushes `pending`/`removed` Sets only in rAF (leaking unboundedly in background tabs), runs 6-clause `querySelectorAll` on leaf nodes, and runs full `sync()` 3× at startup. `page-arrival.js` scans all 50–300 cards in `<main>` + allocates 40 `WeakRef`s on every spacebar press while typing comments and every non-link click.
  - **Fix:** Migrate `smooth-scroll.js` to `RTCore.observer` (with hidden-tab timer flush), skip leaf nodes (`!node.firstElementChild`), prune disconnected entries on route change, deduplicate startup `configure()`. In `page-arrival.js`, skip editable targets on `keydown`, skip clicks without a link ancestor (or rely on `window.navigation` `navigate` event), and add short cooldown when `at.units.length > 0`.

---

### Workstream 5 (W5): Visual Search & Reverse Image Search

- [ ] **P49 `[CRITICAL]` — `visual-search.js` unthrottled microtask `MutationObserver` storm + self-triggering bug + O(N) full-feed sweeps on every Reddit mutation**
  - **Files:** `extension/visual-search.js:905-906,992-1040,1257-1344,4035-4074,4217-4262,4686-4709,4748-4804`
  - **Cause:** Permanent `documentElement` observer always calls `schedule(true)` (making the rAF branch dead code) and `:1016` (`!n.dataset.rtUi.startsWith('visual-')`) fails to ignore our own `visual-*` insertions, causing self-triggered double microtask `sync()` passes. Every mutation runs `syncHeaderTriggers()`, `syncPostMenus()` (full `shreddit-post` scan + eager menu injection), `syncMediaLenses()` (2nd full `shreddit-post` scan), `syncSearchTabGroup()` (unconditional class/attr overwrites), and `syncNativeMediaViewer()` (per-tile `:has()`).
  - **Fix:** Disconnect observer when `!this.enabled`; move post tracking onto `RTCore.observer` (rAF-batched, added/mutated posts only); inject the `⋯` menu row lazily on `pointerdown`/`keydown` of `shreddit-post-overflow-menu`; coalesce to rAF and ignore `data-rt-ui^="visual-"` additions.

- [x] **P50 `[CRITICAL]` — `visual-search-boot.js` broken microtask/rAF coalescing causes stacked rAF storms & duplicate shadow-DOM scans on every mutation**
  - **Files:** `extension/visual-search-boot.js:61-115`, `extension/visual-search.js:4148-4149`
  - **Cause:** `schedule()` queues BOTH `queueMicrotask(check)` and `requestAnimationFrame(check)`, while `check()` clears BOTH `queued` and `microQueued` on the microtask — so K mutations in one frame stack K back-to-back rAF callbacks before paint, each querying search hosts twice + shadow roots. `visual-search.js:4148-4149` adds `Lens.set(true); Lens.attach();` on every `sync()`. (`lens.set(false)` also leaves `watched` WeakSet stale.)
  - **Fix:** Coalesce strictly with one pending `rafId` / distinct flags, filter records to header/search hosts ignoring `visual-search-trigger`, deduplicate the two `querySelectorAll(HOSTS)` loops, reset `watched` on disable, and stop calling `Lens.set(true); Lens.attach()` on every `sync()`.

- [ ] **P51 `[CRITICAL]` — Forced synchronous style recalc & layout thrashing loop during feed lens & menu injection (`visual-search.js` & `reverse-search.js`)**
  - **Files:** `extension/visual-search.js:396-412,4244,4686-4709`, `extension/reverse-search.js:57,116-142`
  - **Cause:** Both `syncMediaLenses()` and `ReverseSearchController.syncLenses()` interleave `getComputedStyle(box).position` reads with `box.dataset.rtLensHost = ''` + `box.append(btn)` writes across all `shreddit-post` nodes, and call `extractPostMedia()` -> `DownloadModel.galleryCurrent()` (which forces `getBoundingClientRect()` + `getComputedStyle()` per slide) during passive feed scans.
  - **Fix:** Two-phase read-then-write batching; check lightweight media presence during feed scans and defer `extractPostMedia()` / `galleryCurrent()` until user interaction; track processed posts via `WeakSet`.

- [x] **P52 `[HIGH]` — Detached-DOM & bitmap memory leaks across SPA navigations in `visual-search.js` (`parks`/`urlParks`, `hiddenNodes`, `this.state`, `tabShadowTarget`, `suppressClickTarget`, `videoBlobs`)**
  - **Files:** `extension/visual-search.js:22-24,782-783,1383-1388,1417-1436,1461-1486,1594-1636,1672-1704,3217-3240,4013-4031,4082,4469,4893-4933`
  - **Cause:** Desynced `parks`/`urlParks` can pin up to 12 full detached masonry trees forever (no TTL sweep); `hiddenNodes` retains detached `<main>` search trees across Visual route swaps and `releaseOutgoing`; `this.state` is never nulled on unmount/teardown/destroy; `tabShadowObserver`/`tabShadowTarget`/`visualTabScrolled` leak on leaving `/search/`; `suppressClickTarget` leaks if no click follows within 500ms; `videoBlobs` (up to 64 MB) aren't revoked on Visual unmount.
  - **Fix:** Unify park storage with atomic eviction + TTL sweep (or store data instead of live detached DOM); prune disconnected `hiddenNodes` and restore unconditionally in `releaseOutgoing`; null `this.state` on unmount/destroy; disconnect `tabShadowObserver` and null targets when `!tg`; add 500ms timeout cleanup for `suppressClickTarget`; revoke `videoBlobs` on unmount.

- [ ] **P53 `[HIGH]` — Per-scroll-event `querySelectorAll` + up to 180 uncached `matchMedia()` calls + redundant `getBoundingClientRect()` on Visual Search & Media tab**
  - **Files:** `extension/visual-search.js:136-139,852-862,3175-3181,3209-3214,3444-3479`
  - **Cause:** `onScrollPause` synchronously runs `settlePreviews()` at 60–120 Hz, querying up to 60 tiles and calling 3 uncached `matchMedia()` per tile (180 evaluations/scroll tick) just to compute a constant delay; `checkVideoVisibility()` duplicates `this.videoIO` with per-scroll `getBoundingClientRect()`; `pickInView()` measures each tile twice.
  - **Fix:** Cache `MediaQueryList` instances once in constructor; compute settle wait in O(1) without `querySelectorAll`; drop `checkVideoVisibility()` in favor of `this.videoIO`; cache per-tile rects (or use IO) in `pickInView()`.

- [ ] **P54 `[HIGH]` — Global `pointerover` / `pointerdown` / `click` hot-path DOM & `composedPath()` scans on EVERY non-Visual Reddit page + redundant disabled `get-settings` IPCs & idle observers**
  - **Files:** `extension/visual-search-boot.js:118-125`, `extension/visual-search.js:167-172,883-925,3426-3433,4411-4424,4473-4534`, `extension/reverse-search.js:68-73`
  - **Cause:** 19 listeners stay active on all Reddit pages: `handlePointerOver` runs 2 full ancestor `closest()` walks on every mouse crossing on normal feeds; `handlePointerDown`/`handleDocClick` allocate `composedPath()` unconditionally; both `visual-search-boot.js` and `visual-search.js` bypass `RTCore.settings` (2 extra `get-settings` IPCs when default OFF) and `visual-search.js` + `reverse-search.js` keep permanent full-document observers while disabled.
  - **Fix:** Early-return in `handlePointerOver` unless `this.host?.isConnected || this.nativePosterPreviews`; guard before `composedPath()` in pointer/click handlers; bind non-route listeners & observers only while enabled; migrate to `RTCore.settings`.

- [ ] **P55 `[HIGH]` — `visual-search.css` universal `*` & `:has()` rules on every Reddit page + double full-document forced reflow on lightbox close**
  - **Files:** `extension/visual-search.css:14-25,506,909-912,1361`, `extension/visual-search.js:3496-3506`
  - **Cause:** All 1,411 lines load at `document_start` everywhere, registering `html[data-rt-vs-closing] *` and 3 document-wide `:has()` rules triggered on any `[data-rt-ui]` mutation. `closeLightbox()` toggles `data-rt-vs-closing` with `void root.offsetWidth` -> 2 synchronous full-document style/layout flushes across 5k–20k elements.
  - **Fix:** Remove `html[data-rt-vs-closing] *` + `void root.offsetWidth` (use `scrollbar-gutter: stable` or scoped shell rule); replace the 3 `:has()` rules with explicit JS attributes; lazy-adopt non-boot CSS via `RTCore.adoptStyles`.

- [x] **P56 `[HIGH]` — Unbounded `sessionStorage` growth with multi-MB base64 video frames (`QuotaExceededError`)**
  - **Files:** `extension/visual-search.js:455-463,511,541-543,4647-4672`
  - **Cause:** Stores up to 4 MB `data:` frames under timestamp-unique `rt-visual-seed:*` and `rt-visual-upload:*` keys with zero eviction, exhausting Reddit's shared ~5 MB origin `sessionStorage` quota.
  - **Fix:** Cap/LRU-evict seed & upload keys (max 4 seeds / 8 uploads) and keep full base64 frames out of `sessionStorage` (in-memory/IDB or `<= 30 KB` thumbnail only).

- [ ] **P57 `[HIGH]` — `visual-search-broker.js` concurrency starvation (un-aborted stale fetches), unbounded `uploadAddress` retry storm, and 3 redundant serial storage/permission IPCs per request**
  - **Files:** `extension/visual-search-broker.js:21,76,106-118,260-265,521-544,687-716`, `extension/visual-search.js:1640-1645,2203,2483,4608`
  - **Cause:** `cancelSearch()` never aborts SW `AbortController`s, letting abandoned requests hold all `MAX_CONCURRENT = 3` slots for 12–20s; `uploadAddress()` bypasses `withSlot`/`dedupeRead` and ignores `check.early` (`429`/`503`) across 20×1.5s retries; every broker message serially re-reads `storage.local`, `permissions.contains()`, and `storage.session` backoff.
  - **Fix:** Add request cancellation to abort superseded SW fetches and release slots; abort `uploadAddress()` on `check.early` and wrap in `withSlot` + `dedupeRead` + TTL cache; cache `featureEnabled` via existing `storage.onChanged` and drop redundant `await loadBackoff()`.

- [ ] **P58 `[MEDIUM]` — Large synchronous base64 IPC transfers (up to 21.3 MB), double 2 MB HTML parsing in `visual-search-model.js`, and eager `captureFrame()` / uncached `postStill()` on reverse-search menu open**
  - **Files:** `extension/visual-search-broker.js:175,204,236-253,356-361,489-517,556-568,627-653`, `extension/visual-search-model.js:310-377,430-462`, `extension/visual-search.js:174-179,347-371,2004-2027,3225-3228`, `extension/reverse-search.js:211-258`
  - **Cause:** Manual `String.fromCharCode`/`atob` loops over 10–16 MB payloads (~70 MB peak heap + 100–300ms stalls) + uncancelled `response.body` on early exits; `scanTags()` parses every attribute on every tag across 2 MB HTML twice (`parseGridCells` + `parseNextPage`); opening reverse-search menu runs `captureFrame()` even when no action uses a frame and fires 2 uncached, timeout-less `postStill` fetches every open.
  - **Fix:** Resize stills directly in SW via `createImageBitmap` + `OffscreenCanvas`, use native `Uint8Array.prototype.toBase64`/`fromBase64` where needed, cancel `response.body` on early exits; pre-filter `rawTag` and extract `nextPage` in a single pass; gate `captureFrame()` on frame-consuming actions and cache `postStill()` per `postId` with `AbortSignal.timeout(8000)`.

---

### Workstream 6 (W6): Thread Restore, Muting, Unread Comments, Comment Ergonomics, Menus, Raffle & Account Switcher

- [x] **P59 `[CRITICAL]` — `post-model.js` + `thread-restore.js` (default ON on Chromium): O(N × D) triple nested-subtree `querySelectorAll` per comment (~1M–2M visits on 1k-comment threads), full-thread rescan on every mutation, & detached-DOM `Map` retention**
  - **Files:** `extension/post-model.js:136,139,619-640`, `extension/thread-restore.js:46,49-50,67,75,83-101,180,198,218,221,224,300-308,490-500`
  - **Cause:** Because Shreddit nests child `<shreddit-comment>` replies inside `#comment-children`, `domStatus()` + `noticeParagraph()` run 3 full nested-subtree `querySelectorAll` scans per comment (including post-only `[slot="post-removed-banner"]`!). Global observer stays attached when disabled, misses `[data-rt-skeleton]`/`[data-rt-archived-author]` in `ownsMutation()`, checks `closest()`+regex on all N comments before `this.checked.has(comment)`, runs nested `restoreShare()` repeatedly, scans all `postAuthorLabel` links before checking `watching`, and holds detached comments in strong `Map`s (`patches`/`sharePatches`). Directly matches live `post_open` `+361 ms` LoAF (`2.2×` unattrib).
  - **Fix:** Walk only a comment's own non-`#comment-children` descendants in `noticeParagraph()`; skip `[slot="post-removed-banner"]` on comments; share `notice` between `domStatus` and `scan()`; disconnect observer when `!this.active()`; check `this.checked.has(comment)` first (or added nodes only); guard `restoreShare()` with `WeakSet`; complete `ownsMutation()`; cache `sample` class per batch; use `WeakElementMap` (or prune `!isConnected`) for `patches`/`sharePatches`.

- [x] **P60 `[CRITICAL]` — `raffle-ui.js` always-on `documentElement` `MutationObserver` + microtask full-doc `sync()` runs on EVERY Reddit page even when `raffles: false` (default), plus O(N²) rescans & `composedPath()` hover overhead when enabled**
  - **Files:** `extension/raffle-ui.js:97-107,120-121,136-155,1020`
  - **Cause:** `sync()` has no early exit when `!this.enabled`, running `document.querySelectorAll('shreddit-post-overflow-menu')` + `syncMenu()` + `dedupe()` + `close(true)` in a microtask on *every* non-menu DOM mutation across Reddit by default. When enabled, eagerly mounts SVG+shadow `<style>` into every closed post menu and calls `composedPath()` on every `pointerover` across shadow hosts.
  - **Fix:** Do not observe DOM or bind `onPress`/`onNear` while `!this.enabled` (connect/disconnect dynamically in `loadSettings()`); inject raffle row lazily on `onPress`/sheet open and fast-path `onNear` to skip unrelated shadow hosts.

- [x] **P61 `[CRITICAL]` — `comment-ergonomics.js` unthrottled `scroll` & `focusin`/`focusout` handlers run a 5-selector full-document `document.querySelector()` at 60–120 Hz (even when pill is hidden)**
  - **Files:** `extension/comment-ergonomics.js:56-59,192-193,199-201,326-362`
  - **Cause:** Every scroll tick calls `syncPillVisibility()` -> `modalOrFullscreenOpen()` -> full-DOM `doc.querySelector('[data-rt-modal-open], dialog[open], ...')` across 10k–50k nodes, even when `this.pill.hidden === true`.
  - **Fix:** Early-return when `!(showJump || showTop)`; attach scroll listener only when `backToTop` is on and trigger only on `scrollY > 300` threshold crossing (rAF-throttled or sentinel IO); track modal state on `focusin`/dialog mutations instead of during scroll.

- [x] **P62 `[HIGH]` — `account-switcher.js` always-on `documentElement` observer + uncoalesced `queueMicrotask(() => this.scan())` scans account menus & avatars on every Reddit mutation**
  - **Files:** `extension/account-switcher.js:40-65,70-73,149-179`
  - **Cause:** Every non-post-menu mutation anywhere on Reddit schedules a microtask `scan()` running `signedIn()` twice, `querySelectorAll` on drawers, `avatarOf()` + `new URL()`, and iterating all `<li>` rows with `closest` + regex.
  - **Fix:** Filter mutation records to `shreddit-app` attr changes and drawer/button mutations; coalesce to rAF; call `signedIn()` once; skip `avatarOf()` once `reportedAvatar` matches unless the drawer button mutated.

- [x] **P63 `[HIGH]` — `content-mute.js` unfiltered child-mutation rescanning, full-doc `refreshPeekBar()` per mutation, 4× full-DOM route rescans, unnecessary comment `.textContent` extraction, & `ownCommentSlot` O(N × D) fallback**
  - **Files:** `extension/content-mute.js:60-84,108-121,367-377,388-397,450-451,489-508`
  - **Cause:** Any video overlay, vote tick, hovercard, or extension badge inside a card re-extracts metadata/text and re-matches all rules; every `applyTo()` runs full-doc `querySelectorAll` in `refreshPeekBar()`; `onRoute()` runs 4× `applyAll()` (`0/200/700/1600ms`); `applyComment()` extracts `.textContent` on 1,500 comments even with 0 comment rules, and `ownCommentSlot`/`ownCommentMeta` fall back into `#comment-children`.
  - **Fix:** Ignore mutations inside `[data-rt-ui]`, `shreddit-post-overflow-menu`, `.rt-unread-collapsed-pill`, `shreddit-composer`; skip `applyComment()` / `.textContent` when no matching rule kinds exist; memoize `(ruleRev, bodyLen)` per unit in a `WeakMap`; maintain live muted counts/Sets instead of full-doc queries; drop redundant timed rescans; exclude `#comment-children` in `ownCommentSlot`/`ownCommentMeta`.

- [x] **P64 `[HIGH]` — `mute-model.js` O(N × R) unindexed linear scan over up to 500 rules with repeated `.toLowerCase()` allocations on 12k-char bodies inside the inner loop**
  - **Files:** `extension/mute-model.js:327-367,396-485`
  - **Cause:** All 500 rules live in one flat array; exact `user`/`subreddit`/`domain` rules do linear scans; `scopeAllows()` and user/sub normalizers re-run per rule; `contains` rules re-run `text.toLowerCase()` per rule per item.
  - **Fix:** Index unscoped `user`/`subreddit`/`domain` rules into `Map`s in `compileRules()`, partition remaining rules by target, expose capability flags (`hasCommentRules`, `hasCommentBodyRules`, `hasFlairRules`), hoist lowercased/normalized fields once per item, and pass pre-normalized `sub` to `scopeAllows()`.

- [ ] **P65 `[HIGH]` — `unread-comments.js` O(N²) feed/thread rescans, 3× `getUnreadComments()` per comment batch, cross-module `rt:mutes-applied` cascade, 4× full-thread hydration timers, uncached `detectSelfUsername()`, & nested `#comment-children` fallback**
  - **Files:** `extension/unread-comments.js:103-111,127-152,279,285,454-502,589-605,797-810,1521,1596-1599,1695-1755,2068-2073`
  - **Cause:** `flushLookups()` and single-post broker broadcasts rescan ALL 200+ feed cards + shadow roots; each comment batch runs `getUnreadComments()` 3× across the entire DOM; every single mute fires `rt:mutes-applied` triggering full-doc `applyThreadHighlights()` + `scanFeedCards()`; 4 hydration timers (`200/650/1500/3000ms`) run unconditionally; `if (!this.selfUsername)` re-runs 3 full-doc queries whenever empty; `ownCommentSlot`/`commentMetaSlot` descend into `#comment-children`.
  - **Fix:** Track pending cards per `postId` and pass `only` to `scanFeedCards(only)`; deduplicate `updateBarStats()` across `mountOrUpdateBar`/`applyThreadHighlights`/`schedulePills` and track unread comments incrementally; cancel remaining hydration timers once mounted; update counts incrementally on `rt:mutes-applied`; cache `selfUsername` with a `null` sentinel; block descent into `#comment-children`.

- [ ] **P66 `[HIGH]` — `unread-comments.js` mobile `fitBar()` synchronous 4-pass layout-thrashing loop**
  - **Files:** `extension/unread-comments.js:1830-1844`
  - **Cause:** Loops `level = 0..3` writing `bar.dataset.fit` (toggling `display: none`) and immediately reading `scrollWidth`/`clientWidth` synchronously inside `updateBarStats()` right after DOM mutations.
  - **Fix:** Coalesce `fitBar()` into one rAF (or `ResizeObserver` on `bar`), add `contain: layout style` to `.rt-unread-bar`, and compute fit level in one read pass before writing `data-fit` once.

- [x] **P67 `[HIGH]` — `comment-ergonomics.js` (`autoLoadMoreComments`) forces sync `getBoundingClientRect()` inside MutationObserver callbacks right after collapsing `<details>`, repeatedly re-scans 6k–8k tree buttons, & fails to disconnect `moreIo` on route change**
  - **Files:** `extension/comment-ergonomics.js:171,178-179,269-278,428-432,469-490,542-595`
  - **Cause:** Calls `isNearViewport(btn)` (`getBoundingClientRect()`) + `candidate.click()` synchronously inside `scanNodes` right after mutating `details.open = false` (defeating `IntersectionObserver`); `handleDetailsToggle` measures every observed button; non-"more" buttons (6k–8k vote/reply/share buttons) aren't cached in `moreWatched` so they're re-scanned repeatedly; `onRoute()` clears `moreObserved` without calling `this.moreIo.disconnect()`; strong `Set`s retain detached elements.
  - **Fix:** Rely on `IntersectionObserver` instead of synchronous `isNearViewport()`; call `this.moreIo.disconnect()` on route change; cache checked non-more buttons in a `WeakSet` (or exclude `shreddit-comment-action-row button, summary button`); prune disconnected elements or use `WeakElementMap`.

- [ ] **P68 `[MEDIUM]` — Global CSS recalc bombs in `comment-ergonomics-model.js` (16 `:not(:has(> details))` rules), `content-mute.css` (`*` + `:not()` + 950 modal lines at `document_start`), and `unread-comments.css` (`[id^="post-title-"]` + 6 descendant `:hover` rules)**
  - **Files:** `extension/comment-ergonomics-model.js:18-24`, `extension/content-mute.css:244,769,1003`, `extension/unread-comments.css:85-110`
  - **Cause:** 16 `:not(:has(> details))` rules set inherited custom properties on every comment; universal key selectors & 950 modal-only lines parse on every page even when muting is OFF; `[id^="post-title-"]` tests every element with an `id`, and unbounded visited-post `:hover` rules invalidate media subtrees on hover pass-through.
  - **Fix:** Remove `:has()` from depth color rules (direct targeting / opt-in attr); replace universal key selectors with explicit classes and lazy-adopt modal mute CSS on `openMuteManager()`; narrow visited-card selectors to direct child slots (`> [slot="title"]`).

- [ ] **P69 `[MEDIUM]` — Idle / disabled overhead in default-OFF modules (`content-mute.js`, `unread-comments.js`, `comment-ergonomics.js`) permanently subscribed to `RTCore.observer`/`routes` + global listeners**
  - **Files:** `extension/content-mute.js:271,279`, `extension/unread-comments.js:295,303`, `extension/comment-ergonomics.js:208,216`
  - **Cause:** Even with all three features OFF (default install), all three stay subscribed to `RTCore.observer`/`routes` and global DOM listeners forever.
  - **Fix:** Subscribe to `RTCore.observer`/`routes` and bind feature listeners lazily only when active, unsubscribing cleanly on disable.

- [x] **P70 `[MEDIUM]` — `post-menu-dom.js` dispatches synthetic `window.dispatchEvent(new Event('resize'))` on EVERY `⋯` click (even with 0 extension rows) & injects separate `<style>` elements into 100+ shadow roots**
  - **Files:** `extension/post-menu-dom.js:44-63,72-75,321-324`, `extension/unread-comments.js:201-207`
  - **Cause:** Directly matches live `post_menu` `3.2×` visible latency (`+123 ms` LoAF, `31 ms` forced layout + `45 ms` styleLayout), `phone_sub_menu` `+134 ms` forced layout, and monotonic `styleSheets: 36 -> 99` growth during filtered scroll: every `⋯` click triggers all Reddit + extension global `resize` listeners even when no extension items exist, and `clampMenu()`/`ensureShadowStyle()` clone & parse a new `<style>` tag inside every card's shadowRoot.
  - **Fix:** Gate `scheduleResize()` on menus actually containing extension rows; share one constructable `CSSStyleSheet` via `shadowRoot.adoptedStyleSheets` (and defer `clampMenu` until menu open).

- [ ] **P71 `[MEDIUM]` — Unthrottled capture-phase `window` `scroll` popover layout thrashing across `post-menu-dom.js`, `unread-comments.js`, `content-mute.js`, `raffle-ui.js`, & `redaction-ui.js` (plus `raffle-ui.js` leaked `ResizeObserver` & read-write loop)**
  - **Files:** `extension/post-menu-dom.js:140-152,218`, `extension/unread-comments.js:1354-1489`, `extension/content-mute.js:1869-1895`, `extension/raffle-ui.js:584-594,810-814`, `extension/redaction-ui.js:141-169`
  - **Cause:** All desktop popovers run unthrottled capture-phase `scroll` handlers performing `getBoundingClientRect` -> `style.width` -> `getBoundingClientRect().height` forced reflows every scroll tick while open. `raffle-ui.js:810-814` (`measureExcerpts`) interleaves `clientHeight`/`scrollHeight` reads with `toggle.hidden` writes across up to 100 winners and never disconnects its `ResizeObserver` on `close()`.
  - **Fix:** rAF-throttle popover scroll positioning and batch reads before writes; split read/write passes in `measureExcerpts()` and disconnect its `ResizeObserver` in `close()`.

---

## Verification Gate (Phase 2)

After approved fixes are implemented by disjoint workstream workers:
1. **Unit & regression tests:** Add targeted regression tests per workstream (detached-node GC/cleanup, observer-disconnect-when-disabled, IPC/cache coalescing, read-before-write batching, O(N) comment/rule bounds) and pass full `npm test`.
2. **Independent audit:** Dedicated read-only verifier reviews every workstream diff for cross-file regressions, Firefox compatibility, and `AGENTS.md` constraints.
3. **Package & integrity:** Run `npm run package`, verify `extension/` vs. `artifacts/reddit-chat-search/` byte equality and zip integrity.
4. **Live before/after re-benchmark:** Unpause `live-profiler` to re-run `probe-tour.mjs`, `probe-phone.mjs`, and `probe-filter-hover.mjs` (toggling extension OFF vs. ON in `chrome://extensions/`) against the saved baseline JSONs in `artifacts/research/verify/perf-audit/` and record concrete before/after deltas in `CHANGELOG.md` and this plan.
