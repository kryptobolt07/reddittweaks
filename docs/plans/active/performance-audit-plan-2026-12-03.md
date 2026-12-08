# Extension Performance & Memory Audit

- **Status:** `in-progress`
- **Progress:** `42 / 72` items complete
- **Branch:** `main`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/perf-and-memory.md`, `docs/archive/resource-handling-audit-2026-12-04.md`

---

## Goal

Remove the performance, memory, layout and service-worker IPC costs that the 2026-12-03 audit found the extension adds to signed-in Reddit (71 findings: 15 CRITICAL, 36 HIGH, 20 MEDIUM), then prove the result with a before/after live re-benchmark against the saved baseline. Passes 1 and 2 landed in `0.72.0` (`ea83590`); later commits closed more. Every item below was re-verified against the strict TypeScript sources in `src/` on 2026-12-08 (HEAD `ef9ee9b`).

## Non-Goals

- Behaviour or UI changes: each fix must leave what the reader sees and does unchanged.
- Chat correctness bugs (scroll isolation, message jumps, account switching): those live in [chat-ux-audit-plan-2026-12-03.md](chat-ux-audit-plan-2026-12-03.md).
- Feed card retention inside profile discovery: [feed-retention-plan-2026-12-06.md](feed-retention-plan-2026-12-06.md).
- New findings outside these items: log them in `docs/TODO.md`.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`P01`, `P02`, …) so commits, PRs, and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file from `docs/plans/active/` to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Where It Stands (2026-12-08)

- **Done:** 42 of the 71 findings. The 2026-12-08 check closed P14, P30, P35, P41, P47 and P55, which the old checklist still showed open.
- **Reopened as partial:** P07, P17, P29 and P67 were marked done but each still has a named leftover.
- **Remaining:** 29 items, most narrowed to one or two leftovers (see each *Done* / *Problem* pair), plus the re-benchmark (`P72`). Severity was lowered where landed work cut the impact; the item says so.
- Items name functions and `src/` paths, not line numbers. CSS still lives in `extension/*.css` or `src/**/*-styles.css.ts`.

## Baseline Evidence (2026-12-03, `0.71.0` at `18448e5`)

Captured by toggling the extension off and on in the signed-in `.chrome-dev-profile/` (`artifacts/research/verify/perf-audit/*.json`; `contentMuting`, `unreadComments` and `raffles` off). `P72` re-runs the same probes.

| Surface / step | Extension off | Extension on (`0.71.0`) | Linked items |
|---|---|---|---|
| Desktop 13-step tour | 15 long tasks (`1,257 ms` TBT), 30 LoAFs | 24 long tasks (`1,347 ms` TBT), 38 LoAFs (+55% unattributed) | — |
| Desktop JS heap | Home `42.2 MB`, Back `64.1 MB`, Profile `86.9 MB` | Home `55.9 MB`, Back `91.6 MB`, Profile `98.2 MB` (+20–43%) | P29, P32, P52 |
| Profile open + scroll | Scroll: 0 long tasks, `0 ms` forced layout | Scroll: 3 long tasks (`200 ms` TBT), `52 ms` forced layout, `166.6 ms` rAF gap | P26, P28, P31, P37 |
| Post open (221 comments) | 1 long task (`111 ms`), `170 ms` unattributed | 3 long tasks (`222 ms`), `375 ms` unattributed | P59, P61 |
| `⋯` post menu | `14.5 ms` visible, 0 long tasks | `46.5 ms` visible, 1 long task, `31 ms` forced layout | P70 |
| Startup IPC | 0 | 18 worker IPCs per load (`12× get-settings`) | P01, P03, P15, P16 |
| Filtered feed scroll | — | `308 ms` TBT, CLS `0.120`, `styleSheets` 36 → 99, +26.5 MB retained | P29, P30, P46, P70 |
| Phone home load | LoAF max `269 ms` | LoAF max `701 ms`; `sub_nav` CLS `0.0678` | P01, P43, P44 |

`scripts/live/browser.mjs --no-load` does not disable the persisted unpacked extension; a true baseline must toggle it off in `chrome://extensions/`.

---

## Phase 1 — Startup, Manifest, Core, Worker Brokers & Popup (W1)

- [ ] **P01** `[HIGH]` Stop parsing chat UI bundles in frames that cannot host chat.
  - *Done:* `message-store` is worker-only (imported only by `src/worker/background.ts`; not in any `src/entries/chat-*.ts` or `isolated-boot.ts`), so the 127 KB engine is gone from every frame. Credentialless frames return early in `chat-startup.ts`, `adapter.ts`, `content.ts`, `page-bridge.ts`, `message-cache-client.ts`, `unified-search.ts` and others. Commit `ea3dcd7`.
  - *Problem:* The manifest still injects `bundles/isolated-boot.js` (194 KB, includes `rt-core`/`rt-runtime`) and `bundles/chat-idle.js` (513 KB) plus `bundles/chat-main.js` (185 KB) with `all_frames: true` on every `*.reddit.com` frame. `rt-runtime`/`rt-core` have no credentialless guard. The route-specific CSS part now lives in P13. Impact is lower than the original 3.57 MB claim.
  - *Fix:* Gate `chat-idle` and `chat-main` to frames that can show chat (top frame or `/chat`, or load them on `rcs-chat-present`), and add the credentialless early return to `rt-core` consumers. Measure parsed bytes per frame.
  - *Files:* `extension/manifest.json`, `src/entries/chat-idle.ts`, `src/entries/chat-main.ts`, `src/entries/isolated-boot.ts`, `src/core/rt-core.ts`, `tests/manifest-bundles.test.cjs` (proposed)
  - *Verify:* `node --test tests/dom/chat-startup.test.cjs`; add a manifest test that asserts chat bundles are not injected into credentialless or non-chat frames.

- [x] **P02** `[CRITICAL]` Cache embed access and drop the 18-step permission loop.
  - *Done:* `Hosts.access` in `src/media/embed-player-hosts.ts` uses one `permissions.getAll()` (falls back to a parallel `Promise.all` of `contains` only when a broad grant exists). `src/media/access-broker.ts` caches `{core, origins}` in `sync()`/`cached`, invalidated by `refresh()` on `onAdded`/`onRemoved`/`onInstalled`/`onStartup`/`rt-access:sync`; `ensureScripts` takes the grant so `access()` runs once. Commit `ea3dcd7`.
  - *Files:* `src/media/access-broker.ts`, `src/media/embed-player-hosts.ts`, `tests/unit/access-broker.test.cjs`

- [x] **P03** `[HIGH]` Share one settings snapshot across the worker and content scripts.
  - *Done:* `src/worker/worker-settings.ts` (`RTWorkerSettings.get`, invalidated on `storage.onChanged`) is used by `cache-broker`, `viewed-broker`, `thread-visits-broker`, `removal-broker`, `raffler-broker`, `archive-http`, `visual-search-http`, `access-broker`. Content scripts go through `RTCore.settings.getResponse()` (`src/core/rt-settings.ts`) or the shared `RCSChatStartup.getSettings()`. Commit `ea3dcd7`.
  - *Files:* `src/worker/worker-settings.ts`, `src/core/rt-settings.ts`, `src/chat/chat-startup.ts`, `tests/dom/rt-core.test.cjs`

- [x] **P04** `[HIGH]` Broadcast chat changes only to Reddit tabs, outside the ingest queue.
  - *Done:* `notifyMessageTabs` in `src/worker/cache-broker.ts` queries only `reddit.com` URLs and does not await replies; bursts are coalesced by `queueMessageNotice`/`flushMessageNotices` (100 ms timer, separate `messageNoticeWork` chain). Commit `ea3dcd7`.
  - *Files:* `src/worker/cache-broker.ts`, `tests/dom/cache.test.cjs`

- [x] **P05** `[HIGH]` Stop scanning session storage on every tab close and rewriting unchanged accounts.
  - *Done:* `src/accounts/account-broker.ts` `tabs.onRemoved` returns early unless the tab is in `env.addingTabs` (index kept in `account-broker/state.ts`); `store()` returns `{changed:false}` when name, avatar and cookies (`cookiesEqual`) are unchanged, so no `storage.local.set`. Commit `ea3dcd7`.
  - *Files:* `src/accounts/account-broker.ts`, `src/accounts/account-broker/state.ts`, `tests/dom/account-switcher.test.cjs`

- [x] **P06** `[HIGH]` Make removal storage incremental and badge updates parallel.
  - *Done:* `src/posts/removal-store.ts` is sharded (v3 `shardKey` buckets, `dirty` set, only changed buckets written), keeps an in-memory `cache` of 4 accounts and cleans only incoming records in `record()`. `src/posts/removal-broker.ts` memoizes `badgeText` per tab and updates bound tabs with `Promise.all`. Commit `ea3dcd7` (and later removal work).
  - *Files:* `src/posts/removal-store.ts`, `src/posts/removal-broker.ts`, `tests/unit/removal-store.test.cjs`, `tests/dom/removal-broker.test.cjs`

- [ ] **P07** `[MEDIUM]` Replace the last `storage.local.get(null)` key scan in the viewed broker.
  - *Done:* `src/worker/cache-broker.ts` debounces `messageStatsCache` persistence (1 s timer, dirty flag), keeps traffic permits in memory (`trafficState`) on a separate `trafficQueue`, and uses `storageKeys()` (`getKeys` with fallback). `thread-visits-broker.ts` and `removal-store.ts` also use `getKeys` when present. Commit `ea3dcd7`.
  - *Problem:* `forget()` in `src/posts/viewed-broker.ts` still calls `chrome.storage.local.get(null)` (and `storage.session.get(null)`) just to find key names; `thread-visits-broker.ts` falls back to `get(null)` only when `getKeys` is missing. It runs only on clear-history, so impact is small (lowered from HIGH).
  - *Fix:* Use `getKeys()` (with the existing fallback) in `viewed-broker.forget`, ideally through a shared helper with `cache-broker.storageKeys`.
  - *Files:* `src/posts/viewed-broker.ts`, `src/worker/cache-broker.ts`, `tests/dom/viewed-history.test.cjs`
  - *Verify:* `node --test tests/dom/viewed-history.test.cjs`

- [ ] **P08** `[HIGH]` Finish lazy popup work: delegate choice-menu listeners, paginate mute rules, batch multi-community adds.
  - *Done:* `loadDirectEmbedControls` (`src/popup/permissions.ts`) runs only on the Settings tab (`navigation.ts`) and reads access through one `getAll`; mute rules load only when the drawer opens (`RTPopupMutes.open`, `settings.ts` drawer toggle); `rowSearchText` (`src/popup/search.ts`) is cached in `env.searchTextByRow`.
  - *Problem:* `initChoices()` (`src/popup/settings.ts`) still runs on every open and binds three `document` listeners (click, keydown, scroll-capture) per choice menu. `renderRules()` (`src/popup/popup-mutes.ts`) builds every rule row with no pagination or virtualization. Multi-community add in `handleSaveRule` sends one sequential `add-rule` IPC per community.
  - *Fix:* Bind one delegated document handler that routes to the open menu, and bind choice menus lazily on first Settings activation. Render rules in pages of about 50, and add a batched `add-rules` action to the mute broker.
  - *Files:* `src/popup/settings.ts`, `src/popup/popup-mutes.ts`, `src/feeds/mute-broker.ts` (batch action), `tests/dom/tweaks-popup*.test.cjs`
  - *Verify:* `node --test tests/dom/tweaks-popup*.test.cjs`

- [ ] **P09** `[MEDIUM]` Trim viewed history less often than every post view.
  - *Done:* `recent()` reads the new `recent_nsfw` index (`['recentNsfwOwner','viewedAt']`, DB v2 upgrade backfills `recentNsfwOwner`), so it no longer scans SFW rows. Commit `ea3dcd7`.
  - *Problem:* `record()` in `src/posts/viewed-store.ts` still runs `trimOwner` (`openKeyCursor` + `advance(limit)`) after every put.
  - *Fix:* Trim every N writes or when an in-memory count exceeds `limit + 50`.
  - *Files:* `src/posts/viewed-store.ts`, `tests/dom/viewed-history.test.cjs`
  - *Verify:* `node --test tests/dom/viewed-history.test.cjs`

- [x] **P10** `[MEDIUM]` Make the capture-phase scroll listener cheap outside navigations.
  - *Done:* `onUserScroll` in `src/core/rt-routes.ts` reads `scrollY` only when `navPushAt` is set and within 600 ms of user input; `onUserInput` returns early on `!navPushAt` (after the history shortcut check). Commit `ea3dcd7`.
  - *Files:* `src/core/rt-routes.ts`, `tests/dom/rt-core.test.cjs`

- [x] **P11** `[MEDIUM]` Disconnect the root observer when no subscriber needs it.
  - *Done:* `src/core/rt-observer.ts` `subscribeObserver`/`subscribeRecords` return unsubscribers that call `teardownRootObserverIfIdle()`, which disconnects the observer and clears pending state at zero subscribers; the attribute filter is the union of subscribers. Commit `ea3dcd7`.
  - *Files:* `src/core/rt-observer.ts`, `tests/dom/rt-core.test.cjs`

- [x] **P12** `[MEDIUM]` Remove per-call `RegExp` compilation from `surfaceOn`.
  - *Done:* `surfaceOn` in `src/posts/post-settings.ts` now checks a fixed `['Home','Subreddits','Profiles','Search']` list with `Object.hasOwn`; the old `new RegExp` over `SETTINGS_DEFAULTS` keys was removed in `ea3dcd7` (it did exist at that commit's parent, so the register's "stale" note is wrong for this item).
  - *Files:* `src/posts/post-settings.ts`, `tests/dom/settings-schema.test.cjs`

- [ ] **P13** `[MEDIUM]` Move the remaining route-specific stylesheets out of the document_start manifest list.
  - *Done:* Visual Search, subreddit archive, content-mute and download-media styles are now `src/**/*-styles.css.ts` modules adopted lazily through `RTCore.adoptStyles`/`src/core/adopt-css.ts` (commit `193d593`, tests in `tests/dom/lazy-styles.test.cjs`).
  - *Problem:* `extension/manifest.json` still injects `post-discovery.css` (135 KB), `profile-search.css` (15 KB), `unread-comments.css` (16 KB) and `comment-ergonomics.css` (3 KB) at `document_start` on every `www.reddit.com` load, though most of it is profile/search/comment-page specific.
  - *Fix:* Keep only anti-FOUC boot rules in the manifest and adopt the rest per route or when the owning feature is enabled.
  - *Files:* `extension/manifest.json`, `extension/post-discovery.css`, `extension/profile-search.css`, `extension/unread-comments.css`, `src/posts/discovery/`, `src/posts/unread-comments/`, `tests/dom/lazy-styles.test.cjs`
  - *Verify:* `node --test tests/dom/lazy-styles.test.cjs`

- [x] **P14** `[MEDIUM]` Avoid parsing the full post model and native-removal helpers twice.
  - *Done:* The MAIN bundle (`src/entries/posts-main.ts`) imports `post-model-main.ts` (12 helpers only) and `native-removal-main.ts` (6 exports); the ISOLATED bundle (`posts-idle.ts`) takes `post-model.ts` plus `createPostSettings()` and `native-removal-isolated.ts` (`identity`, `item`). Both are tree-shaken per world.
  - *Files:* `src/entries/post-model-main.ts`, `src/entries/post-model.ts`, `src/entries/native-removal-main.ts`, `src/entries/native-removal-isolated.ts`

## Phase 2 — Chat Bridge, Idle Storm, Search & Message Store (W2)

- [x] **P15** `[CRITICAL]` Stop scanning every `<div>` for chat on non-chat pages.
  - *Done:* `context()` in `src/chat/page-bridge/context.ts` uses `rs-app` plus shallow `shreddit-app > div, body > div, reddit-chat-host > div`; discovery (`src/chat/page-bridge/discovery.ts`) wakes on `customElements.define` / `connectedCallback` hooks and `rcs-chat-starting`, stops its interval when hidden or no host, and backs off. No `querySelectorAll('div')` remains. Commit `ea3dcd7`.
  - *Files:* `src/chat/page-bridge/context.ts`, `src/chat/page-bridge/discovery.ts`, `tests/dom/chat-performance-regressions.test.cjs`

- [x] **P16** `[CRITICAL]` Let a closed floating chat shell go idle.
  - *Done:* `refresh()` in `src/chat/content/lifecycle.ts` uses the narrow `rs-app, rs-rooms-nav, [data-testid="chat-room-list"], rs-room, restore` check; with no chat it sets `env.idle`, stops the heartbeat and `stopWatchingChatDocument()`; `mutationsChanged` ignores mutations that cannot be chat candidates while idle; `RCSNativeLabels.update` only runs when `env.controls.size`. Commit `ea3dcd7`.
  - *Files:* `src/chat/content/lifecycle.ts`, `src/chat/adapter.ts`, `src/chat/chat-startup.ts`, `tests/dom/chat-performance-regressions.test.cjs`

- [ ] **P17** `[MEDIUM]` Evaluate simple-query text and filters once per candidate message.
  - *Done:* The separate `requiredNeedles` pass runs only for structured queries (`needleCount = plan.structured ? ... : 0`). Commit `ea3dcd7`.
  - *Problem:* For simple queries the search loop in `src/chat/message-store/search.ts` still calls `matchIgnoreMedia` and then `matchFinal`; both `buildEvaluator` closures in `src/chat/search-core.ts` rerun the from/time/`textTest` checks, so text is tested twice per surviving message (lowered from HIGH).
  - *Fix:* When `!plan.structured`, make `matchFinal` skip everything already proven by `matchIgnoreMedia` (media mask is checked in the loop), or merge the two into one call.
  - *Files:* `src/chat/search-core.ts`, `src/chat/message-store/search.ts`, `tests/dom/search.test.cjs`
  - *Verify:* `node --test tests/dom/search.test.cjs tests/unit/search-query.test.cjs`

- [x] **P18** `[HIGH]` Compile structured chat queries once.
  - *Done:* `compileNode` in `src/chat/search-core.ts` builds closures with pre-normalized needles and numeric `dateBounds(...).start` bounds at plan time; per-record evaluators only fold-compare and compare numbers. Commit `ea3dcd7`.
  - *Files:* `src/chat/search-core.ts`, `tests/unit/search-query.test.cjs`

- [ ] **P19** `[MEDIUM]` Batch the remaining sequential IndexedDB lookups in `writeDimensions` and targeted `coverage`.
  - *Done:* `coverage()` (`src/chat/message-store/room-state.ts`) reads all spans for an account in one `getAll(IDBKeyRange.bound)` and groups in JS; `_streamRoom` (`readback.ts`) loads people once with `_getAllPeople` and reads msgs/rels with `Promise.all`; ingest loads unique person ids with `Promise.all`. Commit `ea3dcd7`.
  - *Problem:* `writeDimensions` awaits `_getRoomById`, `_getMsg` and `_getRel` sequentially per record (up to 100 records per batch). `coverage(owner, roomIds)` with an explicit list still awaits `_getSpans` per room. Lowered from HIGH (both are bounded).
  - *Fix:* Issue the room/msg/rel lookups for all records in one `Promise.all` before the write loop, and fetch spans for explicit room lists in parallel.
  - *Files:* `src/chat/message-store/room-state.ts`, `tests/unit/chat-store-v2.test.cjs`
  - *Verify:* `node --test tests/unit/chat-store-v2.test.cjs`

- [x] **P20** `[HIGH]` Bound warm `AccountProjection` retention.
  - *Done:* `projection-reads.ts` keeps only the last searched account's projection (`this.projections.clear()` before `set`), `message-accounts.ts` drops the previous account's projection on switch, and `message-store.ts` deletes it when it no longer fits (`fitsProjection`). The `coverageChanged` undeclared global is gone (strict TS modules). Idle-timer eviction was not added; the worker's own idle shutdown bounds it. Commit `ea3dcd7`.
  - *Files:* `src/chat/message-store/projection-reads.ts`, `src/chat/message-store.ts`, `src/chat/message-accounts.ts`, `tests/unit/message-accounts.test.cjs`

- [ ] **P21** `[MEDIUM]` Filter the unified-search native-theme observer.
  - *Done:* Style changes are coalesced into one microtask (`nativeStyleChange`, `nativeStyleQueued`) in `src/chat/unified-search/controller.ts`; `syncNativeAppearance` (`layout.ts`) compares a metrics signature and only invalidates heights on geometry changes; `makeItems` (`result-model.ts`) reuses items when unchanged (`itemsStamp`) and the per-item `JSON.stringify` is gone. Lowered from HIGH.
  - *Problem:* The observer still watches `class`/`style` on `html` and `body` with no filter, and every callback runs `updateLayout(true)` (forced, bypassing the 250 ms read throttle in `syncNativeAppearance`) then `makeItems()` and `renderWindow()`, including `chatListMetrics` computed-style reads, on unrelated Reddit modal/menu class changes.
  - *Fix:* Ignore mutations that do not change theme-relevant tokens (compare the `class` theme token or run the metrics read at most once per 250 ms without `force`), and skip `makeItems`/`renderWindow` when the signature did not change.
  - *Files:* `src/chat/unified-search/controller.ts`, `src/chat/unified-search/layout.ts`, `tests/dom/chat-performance-regressions.test.cjs`
  - *Verify:* `node --test tests/dom/chat-performance-regressions.test.cjs`

- [ ] **P22** `[HIGH]` Remove the write-then-read reflow and synchronous re-render in chat search windowing.
  - *Problem:* `renderWindow` in `src/chat/unified-search/result-window.ts` writes DOM then `measureMessageRows` reads `getBoundingClientRect()` for each new row and synchronously calls `renderWindow(true, ...)` again when heights changed. `renderResults` in `src/chat/content/render-results.ts` does the same (measures `row.result.getBoundingClientRect()` then recursively calls `renderResults`). Caches (`messageHeights`, `roomMeasurements`) only avoid re-measuring known rows.
  - *Fix:* Measure rows via a `ResizeObserver` (or one read pass) and apply the corrected offsets and scroll anchor in the next animation frame instead of re-rendering synchronously.
  - *Files:* `src/chat/unified-search/result-window.ts`, `src/chat/content/render-results.ts`, `tests/dom/chat-performance-regressions.test.cjs`
  - *Verify:* `node --test tests/dom/chat-performance-regressions.test.cjs tests/dom/global-search-ui.test.cjs`

- [x] **P23** `[HIGH]` Batch chat filter-rail pill measurement.
  - *Done:* `layout()` in `src/chat/chat-filter-rail.ts` reads every pill's `offsetWidth` once, computes how many fit, then writes `data-rcs-fit-hidden` in one pass; the old loop remains only as a fallback before boxes are rendered. Commit `ea3dcd7`.
  - *Files:* `src/chat/chat-filter-rail.ts`, `tests/dom/chat-filter-rail.test.cjs`

- [ ] **P24** `[HIGH]` Stop `knownAvatar` from creating an `Image` and fetching during render.
  - *Problem:* `knownAvatar` in `src/chat/content/helpers.ts` still builds `new Image()` and sets `probe.src = url` for every avatar not in `loadedAvatars` while rows render (called from `renderResults` in `src/chat/content/render-results.ts`), which fires a network request for uncached avatars before the `avatarObserver` can defer it. Only visible-window rows ask, so it is bounded.
  - *Fix:* Return `loadedAvatars.has(url)` only and let `avatarObserver` load and `rememberAvatar` on `load`.
  - *Files:* `src/chat/content/helpers.ts`, `src/chat/content/render-results.ts`, `tests/dom/chat-performance-regressions.test.cjs`
  - *Verify:* `node --test tests/dom/chat-performance-regressions.test.cjs`

- [x] **P25** `[MEDIUM]` Reuse one collator and numeric timestamps when sorting chat people.
  - *Done:* `alphaCollator` (module-level `Intl.Collator`) in `src/chat/global-search-model.ts`; `timestamp()` returns numeric timestamps directly. A string timestamp would still be `Date.parse`d inside the comparator, but chat records carry numbers. Commit `ea3dcd7`.
  - *Files:* `src/chat/global-search-model.ts`, `tests/unit/global-search-model.test.cjs`

## Phase 3 — Feeds, Profile Discovery & Archive (W3)

- [x] **P26** `[CRITICAL]` Narrow `observeNativeLoading` so card churn no longer drives the profile loader.
  - *Done:* `src/posts/discovery/native-queue.ts` `observeNativeLoading` observes `feed` itself with `subtree: false` (only `childList` and `hidden/class/style`). It uses `subtree` only on `feed.shadowRoot` and the loader shadow roots. The callback ignores `ownsMutation(r)` and the feed's own inline `style` writes. `updateProfileLoading` (`profile-batches.ts`) now exits through a `dirty` check before it pays for a viewport transaction. Not coalesced into rAF (the plan asked for that), but the O(N) trigger (card-internal mutations) is gone.
  - *Files:* `src/posts/discovery/native-queue.ts`, `src/posts/discovery/profile-batches.ts`, `tests/dom/post-discovery*.test.cjs`

- [x] **P27** `[CRITICAL]` Remove the universal `main.querySelectorAll('*')` scan in `suppressSearchPage`.
  - *Done:* `src/posts/discovery/search-view.ts` `suppressSearchPage` uses a `TreeWalker` that rejects `[data-rt-ui]`, `[data-rt-search-hidden]` and the tab group. It only does targeted `querySelectorAll` for known units. The caller in `src/posts/discovery/controller.ts` (observer callback) only runs it for records outside `this.feed`, and it exits early when not on search or when `archiveOnly`. It is still synchronous per qualifying mutation batch, which is accepted.
  - *Files:* `src/posts/discovery/search-view.ts`, `src/posts/discovery/controller.ts`, `tests/dom/post-discovery*.test.cjs`

- [x] **P28** `[CRITICAL]` Make the `profile-notice` document observer incremental and route-gated.
  - *Done:* `src/posts/profile-notice.ts` `refresh(records)` is record-driven. `holdModals` keeps a `heldModals` Set, and `prepareComments`, `linkSuspendedCards` (`profile-notice/unavailable.ts`) and the notice scan only look at `addedNodes` and `closest()` of targets. Comment work is gated by `restoreHere`, and profile work by `active`. `ownNotice` goes through `RTPostModel.noticeParagraph` and the fallback skips `shreddit-comment`/`#comment-children`/`[slot="children"]`. Menu-only mutations are dropped via `RTPostMenuDOM.onlyMenuChanges`. Still synchronous by design (pre-paint).
  - *Files:* `src/posts/profile-notice.ts`, `src/posts/profile-notice/unavailable.ts`, `src/posts/profile-notice/comment-alert.ts`, `tests/dom/post-discovery*.test.cjs`

- [ ] **P29** `[HIGH]` Null the stale native-view reference in the live-filters `clear()`.
  - *Done:* `holdDeparture` (`src/feeds/live-filters/departure.ts`) now calls `releaseDeparture()` + `clear()` once `!state.feed.isConnected`. It keeps the Back anchor in `this.positions`. `clear()` (`lifecycle.ts`) nulls `toolbar/options/chips/note/endNote/feed/main/scope` and `feedSorts`, and `destroy()` also releases the departure.
  - *Problem:* `clear()` never resets `this.feedView`. It holds `FeedView.node`, a native View dropdown element inside Reddit's `<main>`, and the next `readView()` in `feed-controls.ts` only overwrites it when a new feed mounts. After leaving a feed for a post, the detached native node stays pinned for the whole visit. `searchButtons` (our own buttons, small) is also not cleared.
  - *Fix:* Add `this.feedView = null` (and `this.searchButtons = undefined`) to `clear()`.
  - *Files:* `src/feeds/live-filters/lifecycle.ts`, `src/feeds/live-filters/controller.ts`, `tests/dom/live-subreddit-filters.test.cjs`
  - *Verify:* `node --test tests/dom/live-subreddit-filters.test.cjs` (add a case that `feedView` is null after `clear()`)

- [x] **P30** `[HIGH]` Stop the live-filters mutation observer from re-running the full refresh per mutation.
  - *Done:* `onMutations` (`src/feeds/live-filters/parking.ts`) skips `[data-rt-ui]`, menu and in-card churn that touches no filter fact. It collects changed `roots` and runs `collectFlairs(roots)`, `filterResults(roots, removed)` and `updateLinks(roots)` incrementally. A full `schedule()` happens only for non-local or large changes (`roots.size + removed.size > 128`). `this.chips` carries `data-rt-ui="community-chips"` (`lifecycle.ts` `mount`). `updateLinks` (`toolbar.ts`) returns early when there are no filters and `!this.links.size`. Per-card results are tallied in `feedTally`/`feedCounts` rather than a WeakMap<card,key>. The unconditional full `collectFlairs()` and `updateLinks()` in `refresh()` still run on the non-local path, which is rare.
  - *Files:* `src/feeds/live-filters/parking.ts`, `src/feeds/live-filters/lifecycle.ts`, `src/feeds/live-filters/toolbar.ts`, `src/feeds/live-filters/filter-state.ts`, `tests/dom/live-subreddit-filters.test.cjs`
  - *Commits:* `91e44f2` (reconcile only changed native feed units), `7c1bdfe` (filter incoming feed pages incrementally)

- [x] **P31** `[HIGH]` Check removal status before measuring geometry in `scheduleRecovery`.
  - *Done:* `scheduleRecovery` (`src/posts/discovery/activity-recovery.ts`) tests `['deleted','removed'].includes(status)` before `recoveryInView()` for both rendered posts and native entries. It skips archived and already-checked ids first. `recoveryInView` observes only the slots it measures and parks them with `watchRecovery`, so normal cards are never observed.
  - *Files:* `src/posts/discovery/activity-recovery.ts`, `tests/dom/post-discovery*.test.cjs`

- [x] **P32** `[HIGH]` Release parked search views and click-scroll state on discard/destroy.
  - *Done:* `discardAllParked` (`src/posts/discovery/view-parking.ts`) clears `parked`, `searchParks` (each state discarded) and `profileClickScroll`. It is called from `native-decorate.ts` `destroy()`, from `settings-arrival.ts` (settings change and account switch) and from `feed-scan.ts`. `destroy()` removes `onOwnListLink`. `searchParks` is capped at 3 entries. Residual: a stale `profileClickScroll.anchor.node` survives until the next click or discard (5 s TTL is checked, but the node is not nulled). Negligible.
  - *Files:* `src/posts/discovery/view-parking.ts`, `src/posts/discovery/native-decorate.ts`, `src/posts/discovery/settings-arrival.ts`, `tests/dom/post-discovery*.test.cjs`

- [x] **P33** `[HIGH]` Share one `ResizeObserver` for clipped comment fades.
  - *Done:* `clipFade` (`src/posts/discovery/dom-helpers.ts`) uses one `env.commentFadeObserver` with a `commentFades` content-to-fade map. The callback unobserves disconnected targets and batches all `scrollHeight/clientHeight` reads before the `hidden` writes. `src/feeds/subreddit-archive/comment-search.ts` calls the same `RTPostDiscovery.clipFade`. The single initial read per card still happens in a per-card rAF (`search-unit.ts`), which is minor.
  - *Files:* `src/posts/discovery/dom-helpers.ts`, `src/posts/discovery/search-unit.ts`, `src/feeds/subreddit-archive/comment-search.ts`, `tests/dom/post-discovery*.test.cjs`

- [ ] **P34** `[HIGH]` Stop `communityAvatarUrl` from re-scanning the whole document for every appended card.
  - *Done:* The per-card 30 s `shadowRoot` polling (120x250 ms plus 40 rAFs) is gone. `archivedNative` in `src/posts/discovery/archived-native.ts` now runs `disable()` once and retries at most twice via nested rAF. `communityAvatar` already delegates to `RTCommunityIcons.get` once on a miss.
  - *Problem:* `communityAvatarUrl` (`src/posts/discovery/card-chrome.ts`) still keys misses on `document.links.length + ':' + document.images.length`. Every appended card changes that shape, so each miss redoes `querySelectorAll('shreddit-post[subreddit-name]')` and a doc-wide `a[href]` scan with `new URL()` per anchor, which is O(N^2) on long feeds (the `avatarHints` map is capped at 300 entries).
  - *Fix:* Key misses by name plus a short TTL only (or delegate to `RTCommunityIcons.peek()`, which has an indexed page lookup and does not rescan), and drop the links/images shape.
  - *Files:* `src/posts/discovery/card-chrome.ts`, `src/feeds/community-icons.ts`, `tests/dom/post-discovery*.test.cjs`, `tests/dom/community-icons.test.cjs`
  - *Verify:* `node --test tests/dom/post-discovery*.test.cjs` (add a case that N appended cards cause one document scan per community)

- [x] **P35** `[HIGH]` Bound own-removal scanning and drop per-tick deep clones.
  - *Done:* The own-removal monitor was rewritten (`c2772bd` split plus earlier rework). `src/posts/own-removal/monitor.ts` filters own cards by `author`/`author-id` before any geometry (`observeCard`). It caps observer slots at 500 and queues at 100. It uses an `IntersectionObserver` with an `onScreen` set (`getBoundingClientRect` only as the no-IO fallback `visible`). Scans are limited to one per 300 ms (`SCAN_GAP`) through one rAF and a stored `scanTimer`. `watch(false)` cancels the rAF, clears `scanTimer`, disconnects `io` and resets state. There is no `cloneNode` anywhere in `src/posts/own-removal/` or `src/posts/native-removal.ts`. The checker also clears its timers (`checker.ts` `clearTimeout(this.timer/followUpTimer)`).
  - *Files:* `src/posts/own-removal/monitor.ts`, `src/posts/own-removal/checker.ts`, `src/posts/native-removal.ts`, `tests/dom/own-removal-monitor.test.cjs`

- [ ] **P36** `[HIGH]` Defer the moderator-status check until the unapproved menu item or button actually needs it.
  - *Done:* No `about.json` request exists in `src/` any more. The archive community check uses the `community-state` action behind `communityCache` (50 entries, account-scoped, in-flight dedupe). `DOMParser` is no longer used in `src/feeds/subreddit-archive/` or `unapproved-filter/`. `pendingRecords` is capped at 200 and reset to `null` safely (`subreddit-archive/controller.ts`). `feedStash` has a TTL timer and is cleared in `destroy()`. `restoreFeedAnchor` stops when the list disconnects or after 15 s, and `cancelFeedRestore` runs on unmount. Comments render lazily in `TOP_BATCH` slices (`comment-tree.ts`). The unapproved renderer tracks `renderedIds` in a Set and clones a prototype (`unapproved-filter/view.ts`). The unapproved document observer is gated: `updateObserver(active || (source==='modqueue' && !menuOn))`. The `mod-status` answer is cached for 10 min page-side with a DOM-marker shortcut (`posts/page-bridge/moderation.ts` `confirmModeratorStatus`).
  - *Problem:* (a) `UnapprovedFilter.emit()`/`sync()` (`src/posts/unapproved-filter/controller.ts`) calls `check(name)` on every community route as soon as the setting is on, firing a `mod-status` GraphQL `ModPermissions` request even when the user never opens Sort & filter (`availability()` already exists as the lazy entry point). (b) `defaultCommunityState` (`src/feeds/subreddit-archive/data.ts`) is awaited on every live `/r/<sub>/search/` before results are judged, and a healthy community's entry expires after `COMMUNITY_RETRY_TTL` (10 s), so it is re-fetched on repeat searches; it is not gated on missing results or ban state.
  - *Fix:* Make `emit()` use a non-fetching peek and let `availability()`/`setActive()`/menu open trigger `check()`. In `search-page.ts` only call `communityState` after native results are empty or errored, and keep healthy entries for `COMMUNITY_TTL`.
  - *Files:* `src/posts/unapproved-filter/controller.ts`, `src/feeds/subreddit-archive/data.ts`, `src/feeds/subreddit-archive/search-page.ts`, `tests/dom/unapproved-filter.test.cjs`, `tests/dom/subreddit-archive.test.cjs`
  - *Verify:* `node --test tests/dom/unapproved-filter.test.cjs tests/dom/subreddit-archive.test.cjs`

- [ ] **P37** `[MEDIUM]` Make `captureFeedViewport` O(log N) and drop the post-write rect read in `syncNativeRules`.
  - *Done:* `renderOwnList` (`src/posts/discovery/own-list-render.ts`) compiles `RTFeedFilters.predicate` once into `compiled` and `ownListMatch` reuses it. `src/posts/archive-view/media.ts` gates HLS probes behind a shared `IntersectionObserver` (`observeHls`, 400 px margin). `src/posts/archive-view/lightbox.ts` tracks `activeLightboxes` and calls the previous `cleanup()` when opening a new one.
  - *Problem:* `captureFeedViewport` (`src/posts/discovery/source-paging.ts`) still scans `elementChildren(feed)` linearly from index 0 and calls `getBoundingClientRect()` per child. It is invoked at most every 120 ms during scroll (`controller.ts` `onUserScroll`), and on `withFeedViewport` transactions. `syncNativeRules` (`native-order.ts`) still reads `node.getBoundingClientRect().height` on empty `shreddit-feed-load-more-observer` nodes during its walk (narrow). HLS probe fetches are not abortable.
  - *Fix:* Binary-search the children by `rect.top` (or resume from the previously captured index) in `captureFeedViewport`; use `hidden`/attributes instead of the rect in `syncNativeRules`; pass an `AbortSignal` to HLS probes.
  - *Files:* `src/posts/discovery/source-paging.ts`, `src/posts/discovery/native-order.ts`, `src/posts/archive-view/media.ts`, `tests/dom/post-discovery*.test.cjs`
  - *Verify:* `node --test tests/dom/post-discovery*.test.cjs tests/dom/archive-view.test.cjs`

- [ ] **P38** `[MEDIUM]` Remove the mobile `:has()` on `shreddit-app` and the full month rebuild in the date-picker sheet.
  - *Done:* `community-icons` no longer writes on cache hits: `peek`/`get` reorder the Map in memory, and `remember`/`tint` call a 500 ms debounced `save()` (`src/feeds/community-icons.ts`). The universal `html[data-rt-text-selecting] *` rule is gone (`extension/post-discovery.css` now targets specific link selectors plus `html[data-rt-text-selecting]{cursor:text}`). `viewed-history` observes only while `active && !done && observePost` and stops after a recorded visit (`src/posts/viewed-history.ts` `watch`).
  - *Problem:* (a) `src/feeds/subreddit-archive-styles.css.ts` still has `shreddit-app:has(.rt-sra-post-page)` inside the `max-width: 639px` media query, a `:has()` on the app root re-evaluated on every mobile mutation. (b) `renderSheet` in `src/chat/date-picker.ts` calls `root.replaceChildren()` and rebuilds every month block in `sheetFirst..sheetLast` on every 6-month extension, and the range only grows while scrolling.
  - *Fix:* Have the archive page set a root attribute (e.g. `data-rt-sra-post-page`) and use `html[data-...]` instead of `:has()`. In the sheet, prepend or append only the new month blocks and adjust `scrollTop` instead of re-rendering.
  - *Files:* `src/feeds/subreddit-archive-styles.css.ts`, `src/feeds/subreddit-archive/mount.ts`, `src/chat/date-picker.ts`, `tests/dom/date-picker.test.cjs`, `tests/dom/subreddit-archive.test.cjs`
  - *Verify:* `node --test tests/dom/date-picker.test.cjs tests/dom/subreddit-archive.test.cjs`

## Phase 4 — Media, Video, Embeds, Text Select & Page Ergonomics (W4)

- [x] **P39** `[CRITICAL]` Scope the download-card observer to changed posts and stop it when disabled.
  - *Done:* `DownloadUI` in `src/media/download-ui.ts` subscribes through `watchDocumentChildren` (shared `RTCore.observer` hub, `post-type` attribute filter only). `postsChanged` collects dirty `shreddit-post` nodes and `sync(posts)` runs on a 16 ms timer. `setEnabled(false)` calls `stopObserver`, which clears the timer and dirty set. `sync` checks `SUPPORTED.has(type)` before touching `shadowRoot`, and `handledPosts`/`awaitedPosts` are WeakSets. Settings come from `RTCore.settings.getResponse()`. Landed in ea3dcd7, later pooled by d6f0808 and dc28eca.
  - *Files:* `src/media/download-ui.ts`, `src/core/document-observer.ts`, `tests/dom/download-media.test.cjs`

- [ ] **P40** `[HIGH]` Stop per-mousemove selection-rect reads and linear per-character measuring in text select.
  - *Done:* `down()` no longer measures. It stores only `press`, and `prepareDrag` calls `lines(unit)` only after the drag passes `START_PX` (or on `dragstart`). `lines()` memoizes ancestor clip and bounds in `clips`/`bounds` Maps, and the tree walk is capped by `MAX_NODES`. Critical impact is gone, so severity is lowered to HIGH.
  - *Problem:* While a selection exists, `hover()` runs on every `mousemove` and calls `overSelection`, which does an uncached `getRangeAt(0).getClientRects()`, then toggles `data-rt-text-selected`/OVER. `measure(line, x)` still does a linear per-character `range.getClientRects()` scan. It runs when something overlays the text. `down()` also calls `overSelection` once per press.
  - *Fix:* Cache the selection rects (invalidate on `selectionchange`, scroll and resize) and rAF-throttle `hover()`. Binary-search the character offset in `measure()`.
  - *Files:* `src/feeds/text-select.ts`, `tests/dom/text-select.test.cjs`
  - *Verify:* `node --test tests/dom/text-select.test.cjs` (add: `hover` called N times reads rects once per selection)

- [x] **P41** `[CRITICAL]` Retired as done: incremental media scanning, split read/write passes, scoped embed watchers.
  - *Done:* `src/media/video/lifecycle.ts` observes through `watchDocumentChildren` (attributes `collapsed`, `blurred`). `handleMutations` in `video/scan.ts` skips `EMBED_UI` nodes and rescans only the touched `DISCOVERY_NODES` via `scanMedia(connected, embeds)`. The full `scan()` is reached only from `configure`, `schedule()` (route change or custom-element definition) and policy changes, not from every mutation. `parkIdle` measures every embed first (`measureEmbed`), then writes (`syncIdleEmbed(embed, layout)`). `preparePosters` measures all nodes, sorts, then paints. `watchEmbed` in `video/embed.ts` ignores `EMBED_UI` records. `scan()` and `forgetMedia` disconnect detached `watchedEmbeds`. `video-overlay.ts` no longer has an observer. Landed in ea3dcd7, 6293961 and 63c1428. The table's "P41 remaining" is stale.
  - *Files:* `src/media/video/scan.ts`, `src/media/video/embed.ts`, `src/media/video/lifecycle.ts`, `src/media/video/posters.ts`, `tests/dom/video-control*.test.cjs`

- [x] **P42** `[HIGH]` Bail out of embed-player scripts on third-party top frames.
  - *Done:* `src/media/embed-player.ts` and `src/media/embed-player-main.ts` return at the top when `window.parent === window` or when `location.ancestorOrigins` is present and its last entry is not a Reddit origin (`redditOrigins` / regex). The `window.open` patch is only reached after that. The guard relies on `ancestorOrigins`, which Firefox does not expose, so Firefox still runs the full path (see Section C).
  - *Files:* `src/media/embed-player.ts`, `src/media/embed-player-main.ts`, `tests/dom/embed-player.test.cjs`

- [x] **P43** `[HIGH]` Scope the android-app-prompt observer.
  - *Done:* `src/feeds/android-app-prompt.ts` `syncObserver` starts `watchDocumentChildren(onRecords, OBSERVER_ATTRS)` only while `anyEnabled()` and disconnects, clears the observed set and clears pending work otherwise. The document-wide `characterData` is gone. `onRecords` skips `isExtensionUi` targets and dedupes candidates into `pendingDialogs`/`pendingScans`, flushed once per rAF (microtask when hidden), with a `handled` WeakSet.
  - *Files:* `src/feeds/android-app-prompt.ts`, `tests/dom/android-app-prompt.test.cjs`

- [x] **P44** `[HIGH]` Observe the mobile home header only on mobile routes.
  - *Done:* `src/feeds/mobile-home-header.ts` `updateObserver(Boolean(route))` and `setTouchListeners` attach only when `activeRoute()` is non-null (mobile and mode not default). Desktop has no observer. `onDomChange` fast-returns when `header`, `row` and `state` are already in place. `setVisibleHeight` caches `lastVisibleHeight` before writing `--rt-visible-header-height`. The observer uses `RTCore.observer.subscribe`.
  - *Files:* `src/feeds/mobile-home-header.ts`, `tests/dom/mobile-home-header.test.cjs`

- [ ] **P45** `[MEDIUM]` Finish the video-control hot-path cleanup: global hover bind, rAF handoff polling, direct-access refreshes and `pickInView` layout interleave.
  - *Done:* `get touch()` in `src/media/video/policy.ts` caches the `MediaQueryList` in `touchQuery`. `onScroll` no longer calls `outsideViewport` unless an embed preview is active. The old `rememberCard` polling is gone. Impact is lowered from HIGH to MEDIUM.
  - *Problem:* (a) `onHover` is added for `pointerover`/`pointerout` in `activate()` (`video/lifecycle.ts`) whenever the controller is active, even with every `*Start` mode off. `hover()` in `video/preview.ts` calls `event.composedPath()` for each mouse crossing before it knows a preview mode applies. (b) `watchEmbedHandoff` (`video/handoff-embed.ts`) and `handoff()` (`video/handoff.ts`) re-run via `requestAnimationFrame` until `CONTINUE_MS` while held. (c) `onTabVisibility` calls `refreshDirect()` and `video-control.ts` calls it again on `settings-changed`, each a `readDirect` IPC. (d) `pickInView` in `video/visibility.ts` calls `getBoundingClientRect()` per candidate and calls `startLoop`/`stopLoop` (DOM/property writes) inside the same loop.
  - *Fix:* Bind `onHover` only when a `*Start === 'preview'` non-touch mode is active and check cheaply before `composedPath()`. Drive the handoff watch from the IO/route hooks instead of rAF. Skip `refreshDirect` while passive or when settings did not change the grant. Collect all rects first in `pickInView`, then apply loop/preview changes.
  - *Files:* `src/media/video/lifecycle.ts`, `src/media/video/preview.ts`, `src/media/video/handoff.ts`, `src/media/video/handoff-embed.ts`, `src/media/video/visibility.ts`, `src/media/video/controller.ts`, `src/media/video-control.ts`, `tests/dom/video-control*.test.cjs`
  - *Verify:* `node --test tests/dom/video-control*.test.cjs` (add: hover listener not bound with all preview modes default; `pickInView` reads before writes)

- [ ] **P46** `[HIGH]` Remove the per-scroll `URLSearchParams` parse and queued `querySelectorAll` in the filtered-feed keeper.
  - *Done:* `profileNavObserver` in `src/posts/post-page-bridge.ts` is now cheap: `seedProfileNavigation` returns early unless `data-rt-profile-discovery` and a profile route exist, skips nodes inside `main`/`shreddit-feed`, and the observer attribute-filters. `syncBlockedSearchHeader` is gated on `scopedHeaders`/`hiddenSearchScopes`/pending/notice state.
  - *Problem:* `installFilteredFeedKeeper` in `src/posts/page-bridge/feed-sync.ts` registers a capture-phase `scroll` listener. Every event calls `typeFiltered()`, which builds `new URLSearchParams(location.search)` and checks 4 keys. On filtered URLs it queues `setTimeout(0)` -> `keepFilteredFeeds()` -> `document.querySelectorAll('shreddit-feed')`, once per scroll task, even after every feed controller is already patched (`keptFeeds` WeakSet).
  - *Fix:* Cache `typeFiltered` keyed by `location.search`. Patch feeds once per route or feed discovery (route event or feed-added observer) instead of per scroll. Fall back to the scroll path only if a feed has no controller yet.
  - *Files:* `src/posts/page-bridge/feed-sync.ts`, `tests/dom/post-page-bridge.test.cjs`
  - *Verify:* `node --test tests/dom/post-page-bridge.test.cjs` (add: N scroll events with a filtered URL call `keepFilteredFeeds` at most once per feed)

- [x] **P47** `[MEDIUM]` Detached-DOM and observer leaks in video-control and the bridge.
  - *Done:* `managedViewport` is swept for `!isConnected` in `scan()` (`video/scan.ts`), `manageViewport(.., false)` on `deactivate`/policy change, and handoff paths call `trackDetailEmbed` (`video/handoff-embed.ts`). Post restores have a 4000 ms timer in `video/post-restore.ts` (`restore.dispose()`) and `activeRestores` is cleared by `clearPostRestores`. `deactivate()` in `video/lifecycle.ts` clears players, detailEmbeds, feedEmbeds, feedSoundEmbeds, embedAway, poster maps, warmed posters (cancelled), frames, loops, and timers. `preparePosters` guards `!this.active`. The `setupLoadObserver` wrapper in `src/posts/page-bridge/video-hold.ts` calls `this.loadObserver?.disconnect()` before replacing it. The table's "P47 remaining" is stale.
  - *Files:* `src/media/video/lifecycle.ts`, `src/media/video/scan.ts`, `src/media/video/post-restore.ts`, `src/posts/page-bridge/video-hold.ts`, `tests/dom/video-control*.test.cjs`

- [x] **P48** `[MEDIUM]` Smooth-scroll and page-arrival scans.
  - *Done:* `src/feeds/smooth-scroll.ts` uses the `RTCore.observer` hub (`useHub`) and `sync()` prunes disconnected units. Leaf nodes are skipped (`node.firstElementChild`), and batch flushes are rAF plus a timer fallback when hidden (`batchTimer` 150/16 ms). `src/core/page-arrival.ts` no longer scans on Space. `keydown` handles only Enter and ignores editable targets. Click and keydown call `note(true)` only when `linkIn(event)` finds an anchor in `composedPath`. The scan is capped to `NOTE_MS`-throttled `remember`.
  - *Files:* `src/feeds/smooth-scroll.ts`, `src/core/page-arrival.ts`, `tests/dom/smooth-scroll.test.cjs`, `tests/dom/page-arrival.test.cjs`

## Phase 5 — Visual Search & Reverse Image Search (W5)

- [x] **P49** `[CRITICAL]` Incremental, self-ignoring Visual Search mutation handling.
  - *Done:* `syncObserver` in `src/visual-search/controller/route-methods.ts` attaches `watchDocumentChildren` only while `enabled` (attribute filter list) and detaches otherwise. `handleMutations` skips `[data-rt-ui]` targets and nodes, collects only touched `shreddit-post`, tiles, tabs, header and sheet nodes, and calls `syncPostMenus(posts)`/`syncMediaLenses(posts)`/`syncNativeMediaViewer(tiles)` on those sets. Full-feed sweeps run only on settings changes (`syncPostEntries`). `schedule()` is rAF-coalesced when not urgent. Landed in ea3dcd7 and 6293961. The remaining `extractPostMedia` work during passive adds is tracked under P51.
  - *Files:* `src/visual-search/controller/route-methods.ts`, `src/visual-search/controller/post-methods.ts`, `tests/dom/visual-search-ui.test.cjs`

- [x] **P50** `[CRITICAL]` Boot lens coalescing.
  - *Done:* `src/visual-search/visual-search-boot.ts` `schedule()` keeps one pending `frame` or `timer`. `concern(record)` ignores `visual-search-trigger` additions and unrelated records. `lens.set(false)` disconnects both observers, clears `watched` and detaches. `check()` queries `HOSTS` once. The settings read goes through `RTCore.settings.getResponse()` first.
  - *Files:* `src/visual-search/visual-search-boot.ts`, `tests/dom/visual-search-ui.test.cjs`

- [ ] **P51** `[HIGH]` Remove forced layout and `extractPostMedia`/`galleryCurrent` from passive reverse-search lens scans and menu injection.
  - *Done:* `syncMediaLenses` in `src/visual-search/controller/search-tab-methods.ts` is two-phase (collect `remove`/`add` with `getComputedStyle(box).position`, then write) and runs on changed posts only. Reverse-search lens sync is rAF-batched over `dirtyPosts` (`schedule(post)`). Severity lowered from CRITICAL because the multiplicative storm is gone.
  - *Problem:* (a) `ReverseSearchController.syncLenses` in `src/visual-search/reverse-search.ts` still interleaves `getComputedStyle(box).position` reads with `box.dataset.rtLensHost`/`box.append(btn)` writes per post. (b) Both `syncLenses`/`syncMediaLenses` and `syncPostMenuItem` (`controller/post-methods.ts`) call `extractPostMedia(post)` during passive scans. For galleries that reaches `DownloadModel.galleryCurrent` -> `galleryIndex`, whose fallback does `getBoundingClientRect()` and `getComputedStyle()` per slide when the carousel has no aria-live message. (c) The `⋯` row is still injected eagerly for every changed post instead of on menu open.
  - *Fix:* Split `syncLenses` into read then write as `syncMediaLenses` does. Replace `extractPostMedia` in passive scans with a cheap "has media" test and call it only in the click/open handler (the `activate` path already re-extracts). Inject the visual `⋯` row lazily from the menu open event, as reverse-search `handleMenu` does.
  - *Files:* `src/visual-search/reverse-search.ts`, `src/visual-search/controller/search-tab-methods.ts`, `src/visual-search/controller/post-methods.ts`, `src/visual-search/post-stills.ts`, `src/media/download-model.ts`, `tests/dom/reverse-search.test.cjs`, `tests/dom/visual-search-ui.test.cjs`
  - *Verify:* `node --test tests/dom/reverse-search.test.cjs tests/dom/visual-search-ui.test.cjs` (add: passive lens sync never calls `galleryCurrent`; no style read after the first write in one batch)

- [x] **P52** `[HIGH]` Park and detached-DOM release in Visual Search.
  - *Done:* `src/visual-search/controller/host-methods.ts` caps `parks` at `MAX_PARKS` (6, oldest evicted), expires entries by `PARK_TTL_MS` (15 min) with a sweep timer, and `hiddenNodes` is restored and cleared in the unmount/teardown path. `this.state = null` on unmount/teardown, `suppressClickTarget` is cleared by timeout in `pointer-methods.ts`, `tabShadowObserver` is disconnected and nulled in `search-tab-methods.ts`. `videoBlobs` is LRU-capped (`MAX_VIDEO_BLOBS`/bytes in `preview-methods.ts`) and revoked on teardown.
  - *Files:* `src/visual-search/controller/host-methods.ts`, `src/visual-search/controller/preview-methods.ts`, `src/visual-search/controller/constants.ts`, `tests/dom/visual-search-ui.test.cjs`

- [ ] **P53** `[MEDIUM]` Cache the two remaining per-scroll `matchMedia` calls in Visual Search preview settling.
  - *Done:* Per-tile `matchMedia` is gone. `settlePreviews` (`controller/pointer-methods.ts`) computes `hover`/`reduce` once and passes them to `previewModeFor`. Candidates come from `previewCandidates` (IntersectionObserver via `watchPreviewCandidates`) instead of `querySelectorAll`. `checkVideoVisibility` runs only when `videoIO` is unavailable. `pickInView` is a settle-timer callback, not per scroll. `phoneMedia` is cached. Impact lowered from HIGH.
  - *Problem:* `onScrollPause` (`controller/controller.ts`) calls `settlePreviews()` on every scroll event. That does `canHover()` (2 `matchMedia`) and `reducedMotion()` (1 `matchMedia`) uncached from `controller/helpers.ts`, plus `previewRoot()` and a clear/set timer each tick. `pickInView` still calls `getBoundingClientRect()` once per candidate and once more for the current preview.
  - *Fix:* Cache the `MediaQueryList` objects for hover/pointer/reduced-motion in the controller (as `phoneMedia` already is). Debounce `settlePreviews` per rAF instead of per scroll event.
  - *Files:* `src/visual-search/controller/helpers.ts`, `src/visual-search/controller/pointer-methods.ts`, `src/visual-search/controller/controller.ts`, `tests/dom/visual-search-ui.test.cjs`
  - *Verify:* `node --test tests/dom/visual-search-ui.test.cjs` (add: 50 scroll events call `matchMedia` O(1) times)

- [ ] **P54** `[MEDIUM]` Bind Visual Search document listeners only while enabled; guard `composedPath` in `handlePointerDown`.
  - *Done:* `handlePointerOver` (`controller/pointer-methods.ts`) returns before any `closest()` unless enabled with a connected host or native poster previews. `handleDocClick` guards `composedPath` behind `suppressClickUntil`. The document observer exists only while enabled (`syncObserver`). Settings reads go through `RTCore.settings.getResponse()` (`defaultReadSettings`). `ReverseSearchController.watch` binds menu, route and lens observers only for the active features and subscribes through `RTCore.settings`. Impact lowered from HIGH.
  - *Problem:* The `VisualSearchController` constructor in `controller/controller.ts` permanently adds about 12 document/window listeners (`pointerdown`, `pointermove`, `pointerup`/`cancel`, `contextmenu`, `click`, `keydown`, `pointerover`/`out`, `submit`, `paste`, `visibilitychange`, `message`, `scroll`, plus the wheel/touch/key `returnInputHandler` set). Handlers early-return when disabled, but the default-off path still pays the dispatch. `handlePointerDown` allocates `composedPath()` before checking whether any popover or hold needs it.
  - *Fix:* Add and remove the listeners in `applySettings` (`enabled` true/false), as reverse-search `watch` does. Compute `composedPath()` lazily in `handlePointerDown`.
  - *Files:* `src/visual-search/controller/controller.ts`, `src/visual-search/controller/pointer-methods.ts`, `src/visual-search/controller/route-methods.ts`, `tests/dom/visual-search-ui.test.cjs`
  - *Verify:* `node --test tests/dom/visual-search-ui.test.cjs` (add: no document listeners registered while `visualSearch` is off)

- [x] **P55** `[HIGH]` Visual Search stylesheet cost and lightbox-close reflow.
  - *Done:* `html[data-rt-vs-closing] *` and the `void root.offsetWidth` flush no longer exist (removed in ea3dcd7; `grep vs-closing src` is empty). The stylesheet is `RTVisualSearchStyles` in `src/visual-search/visual-search-styles.css.ts`, adopted lazily via `syncStyles(true)` in `route-methods.ts` only when enabled. The remaining `:has()` selectors are scoped under `html[data-rt-visual-active]`, `[data-rt-native-video]` or `[data-id="search-media-post-unit"]`, not document-wide. No universal `*` rules remain. The table's "rest of P55" is stale.
  - *Files:* `src/visual-search/visual-search-styles.css.ts`, `src/visual-search/controller/lightbox-methods.ts`, `src/visual-search/controller/route-methods.ts`, `tests/dom/visual-search-ui.test.cjs`

- [x] **P56** `[HIGH]` Bounded `sessionStorage` use for seeds and uploads.
  - *Done:* `writeSessionEntry` in `src/visual-search/controller/restore-methods.ts` evicts oldest keys by prefix (`POST_SEED_PREFIX` limit 4, `UPLOAD_META_PREFIX` limit 8). Upload previews are stored only when `data:image/` and `<= 40_000` chars, and the in-memory `uploadPreviews` map is capped at 8. Seeds drop `fallbackImageUrl` over 2048 chars.
  - *Files:* `src/visual-search/controller/restore-methods.ts`, `src/visual-search/controller/constants.ts`, `tests/dom/visual-search-ui.test.cjs`

- [ ] **P57** `[MEDIUM]` Add worker-side cancellation of superseded Visual Search fetches and keep `uploadAddress` polling from pinning a slot.
  - *Done:* `uploadAddress` (`src/visual-search/visual-search-handlers.ts`) now goes through `dedupeRead('upload-address:' + uuid + ':' + hash, ...)`, which wraps `withSlot`. `readUploadAddress` returns `check.early` immediately on 429/503/cooldown. The backoff is loaded once (`env.backoffLoaded` awaited in `fetchInfini`, persisted through `persistBackoff`). `featureEnabled` reads the worker settings snapshot (`RTWorkerSettings.get()`) instead of `storage.local`. Waiters are bounded by `MAX_WAITERS` and `QUEUE_TIMEOUT_MS`. Impact lowered from HIGH.
  - *Problem:* (a) The page-side `cancelSearch()` (`controller/host-methods.ts`) never tells the worker, and the `AbortController` in `fetchInfini` is local to the call, so an abandoned query still holds one of the `MAX_CONCURRENT = 3` slots until it finishes or hits `QUERY_TIMEOUT_MS`. (b) `readUploadAddress` can poll up to `ADDRESS_POLLS = 20` times at 1.5 s inside one slot (about 30 s). (c) Every broker message awaits `hostAccess()` -> `permissions.contains` (one IPC, no cache).
  - *Fix:* Add a `cancel` message keyed by request id that aborts the stored controller and releases the slot. Poll `readUploadAddress` outside the slot, or release it between polls. Cache `hostAccess` per origin and invalidate on `permissions.onAdded`/`onRemoved`.
  - *Files:* `src/visual-search/visual-search-broker.ts`, `src/visual-search/visual-search-http.ts`, `src/visual-search/visual-search-handlers.ts`, `src/visual-search/controller/host-methods.ts`, `tests/unit/visual-search-broker.test.cjs`
  - *Verify:* `node --test tests/unit/visual-search-broker.test.cjs` (add: cancelled query aborts its fetch and frees its slot; `hostAccess` called once for repeated messages)

- [ ] **P58** `[MEDIUM]` Skip the still lookup cost on reverse-search menu open and shrink the remaining large base64 transfers.
  - *Done:* `bytesToBase64`/`base64ToBytes` in `src/visual-search/visual-search-http.ts` use native `Uint8Array.prototype.toBase64`/`Uint8Array.fromBase64` when present (chunked fallback otherwise). `parseGridCells(html, page)` in `visual-search-model.ts` finds the next page in the same `scanTags` pass, and `scanTags` takes a tag pre-filter (`gridTag`, `pagingTag`, `gridAndPagingTag`), so the HTML is parsed once. `fetchInfini` and the still handler cancel `response.body` on early exits. `choices()` in `reverse-search.ts` calls `captureFrame` only when `canFrame` (a played video or embed frame).
  - *Problem:* `choices()` calls `Visual.postStill(media.postId)` on every menu open when the post has no `fallbackImageUrl`. `postStill` (`src/visual-search/post-stills.ts`) is uncached, has no `AbortSignal.timeout`, and can fetch the card partial twice (card, then compact view). Stills are still shipped as base64 over runtime messaging and decoded with an `atob` loop in `image-preparation.ts` `base64ToBlob`. The resize-in-worker (`createImageBitmap`/`OffscreenCanvas`) step was not done.
  - *Fix:* Cache `postStill` results per `postId` (bounded Map) with `AbortSignal.timeout(8000)`. Pass blobs or use `Uint8Array.fromBase64` in `base64ToBlob`. Optionally resize large stills in the worker.
  - *Files:* `src/visual-search/post-stills.ts`, `src/visual-search/reverse-search.ts`, `src/visual-search/image-preparation.ts`, `src/visual-search/visual-search-http.ts`, `tests/dom/reverse-search.test.cjs`, `tests/unit/visual-search-model.test.cjs`
  - *Verify:* `node --test tests/dom/reverse-search.test.cjs tests/unit/visual-search-model.test.cjs` (add: two `choices()` calls for one post fetch the partial once; a hung fetch times out)

## Phase 6 — Threads, Muting, Unread, Menus, Raffle & Account Switcher (W6)

- [x] **P59** `[CRITICAL]` Retired nested-subtree scans and detached-DOM retention in thread restore.
  - *Done:* `noticeParagraph`/`domStatus` in `src/posts/post-model/dom-status.ts` now use the generator `ownElements()`, which never enters `itemSelector`, `#comment-children` or `[slot="children"]`. The post-removed banner is read only for non-comments. `ThreadRestore.scan()` (controller.ts) passes the one `notice` into `domStatus` and checks `this.checked.has(comment)` first. `syncObserver()` attaches `watchDocumentChildren` only while `active()` on a post or filtered community, and `ownsMutation()` covers `[data-rt-skeleton]` and `[data-rt-archived-author]`. `patches` and `sharePatches` are `WeakElementMap`s (`post-model/weak-collections.ts`), and `shareComments` is a `WeakSet`. Landed in the Pass 1 perf work (`ea3dcd7`) and survived the splits (`201f516`, `ccce83f`).
  - *Files:* `src/posts/post-model/dom-status.ts`, `src/posts/thread-restore/controller.ts`, `src/posts/thread-restore/comments.ts`, `tests/dom/thread-restore.test.cjs`, `tests/dom/post-model.test.cjs`

- [x] **P60** `[CRITICAL]` Retired the always-on raffle observer and full-document sync.
  - *Done:* `Raffle.loadSettings()` calls `watch(enabled)` (`src/posts/raffle-ui/controller.ts`). That adds or removes the `pointerdown`/`keydown`/`pointerover`/`focusin` listeners and the `watchDocumentChildren` observer, so nothing observes while `raffles` is off. `onRecords` is targeted: it syncs only the changed menus plus the portal. `onNear` takes the cheap `target.closest` path first and uses `composedPath()` only for shadow hosts.
  - *Files:* `src/posts/raffle-ui/controller.ts`, `src/posts/raffle-ui/menu.ts`, `tests/dom/raffle.test.cjs`

- [x] **P61** `[CRITICAL]` Retired scroll and focus work in comment ergonomics.
  - *Done:* `configure()` attaches the passive `scroll` listener only when `backToTop` is on. `onScroll` returns unless `scrollY > 300` crosses the threshold. `onFocusChange` runs only when the pill is visible, and `syncPillVisibility` returns before `modalOrFullscreenOpen()` while the pill is hidden.
  - *Files:* `src/posts/comment-ergonomics.ts`, `tests/dom/comment-ergonomics.test.cjs`

- [x] **P62** `[HIGH]` Retired unfiltered account-menu scanning.
  - *Done:* The `Switcher` constructor (`src/accounts/account-switcher/switcher.ts`) uses `watchDocumentChildren` with an attribute filter. It reacts only to `shreddit-app` attribute changes, header/menu mutations outside `[data-rt-ui]`, or added menu hosts, and ignores `main`/`shreddit-feed`/`shreddit-comment-tree`. `schedule()` coalesces through the `queued` flag (a microtask, not rAF), and `reportedAvatar` suppresses repeat avatar reports.
  - *Files:* `src/accounts/account-switcher/switcher.ts`, `src/accounts/account-switcher/menu-methods.ts`, `tests/dom/account-switcher.test.cjs`

- [x] **P63** `[HIGH]` Retired unfiltered mute rescans and body reads.
  - *Done:* `onMutations` (`src/feeds/content-mute/application.ts`) resolves added roots to their unit through `closest(UNITS)` and skips `[data-rt-ui="mute-placeholder"]`. Muted counts are kept live by `trackMuted` and `mutedCounts`, so `refreshPeekBar()` reads counters instead of querying the document. `onRoute` runs one rAF-coalesced `scheduleScan()` instead of the four timed rescans. `applyComment` extracts comment meta only when `compiled.hasCommentRules`, and it reads the body only when `hasCommentBodyRules`. The `ownCommentSlot` fast path uses `:scope >` queries. The remaining fallback `querySelectorAll` plus `closest` filter is rare and is not worth tracking.
  - *Files:* `src/feeds/content-mute/application.ts`, `src/feeds/content-mute/dom.ts`, `src/feeds/content-mute/lifecycle.ts`, `tests/dom/content-mute.test.cjs`

- [x] **P64** `[HIGH]` Retired the linear scan over mute rules.
  - *Done:* `compileRules` (`src/feeds/mute-model/compile.ts`) indexes unscoped exact user/subreddit/domain rules into `postExact`/`commentExact` Maps. It partitions the rest into `postChecks`/`commentChecks` and exposes `hasCommentRules`, `hasCommentBodyRules`, `hasFlairRules` and `needsFold`. `match.ts` lowercases title, body and flair once per item, and only when `needsFold` is set.
  - *Files:* `src/feeds/mute-model/compile.ts`, `src/feeds/mute-model/match.ts`, `tests/dom/content-mute.test.cjs`

- [ ] **P65** `[HIGH]` Stop `rt:mutes-applied` and hydration timers from triggering repeated full-thread passes in unread comments.
  - *Done:* `onNodesAdded` collects only the added cards and comments and calls `scanFeedCards(cards)` and `applyThreadHighlights(comments)`. `flushLookups` rescans only `feedCardsFor(batch)`, tracked by `rememberFeedCard`. `commentMetaSlot` (`helpers.ts`) skips `#comment-children`. `schedulePills` coalesces pill refreshes into one rAF.
  - *Problem:* `onMutesApplied` (controller.ts) calls `scheduleScan()`. That runs a full `applyThreadHighlights()` plus a full-document `scanFeedCards()` after every mute batch. `scheduleHydrationRetries` (session.ts) still fires all four timers (200/650/1500/3000 ms) even after the bar is mounted and highlights are stable. `ownName()` re-runs `detectSelfUsername` (three queries) on every call while the name is empty, because there is no negative cache. `getUnreadComments()` still runs once in `refreshCollapsedPills` and again in `paintBarStats` for each batch.
  - *Fix:* Make `onMutesApplied` restrict its work to units whose mute state changed, or skip the thread pass when the unread count is unchanged. Cancel the remaining hydration timers once the bar is mounted and the session is settled. Cache a failed self-name lookup per route or identity change. Share one unread list per frame between `refreshCollapsedPills` and `paintBarStats`.
  - *Files:* `src/posts/unread-comments/controller.ts`, `src/posts/unread-comments/session.ts`, `src/posts/unread-comments/highlighting.ts`, `src/posts/unread-comments/bar-menu.ts`, `tests/dom/unread-comments.test.cjs`
  - *Verify:* `node --test tests/dom/unread-comments.test.cjs` (add cases for hydration-timer cancellation and the mutes-applied pass)

- [ ] **P66** `[HIGH]` Compute the mobile unread-bar fit level in one read pass.
  - *Done:* `updateBarStats` now calls `scheduleFit()`, which runs `fitBar` once per rAF. `fitBar` also skips when `fitKey` (width, labels, hidden state) is unchanged and returns early off-phone, so it is not run synchronously per mutation.
  - *Problem:* Inside `fitBar` (`src/posts/unread-comments/bar-menu.ts`), phone widths still run the `for level 0..3` loop. Each iteration writes `bar.dataset.fit` and then reads `scrollWidth`/`clientWidth`, which forces up to four layouts per fit. `.rt-unread-bar` has no `contain`.
  - *Fix:* Measure the natural widths once (for example, set the widest level and compare against `clientWidth`). Pick the level arithmetically and write `data-fit` once. Optionally add `contain: layout style` to `.rt-unread-bar`.
  - *Files:* `src/posts/unread-comments/bar-menu.ts`, `extension/unread-comments.css`, `tests/dom/unread-comments.test.cjs`
  - *Verify:* `node --test tests/dom/unread-comments.test.cjs`

- [ ] **P67** `[MEDIUM]` Stop rescanning non-"more" comment-tree buttons (lowered from HIGH: the sync-layout and observer-leak parts are gone).
  - *Done:* The loader uses `IntersectionObserver` (`moreIo`, 400 px margin). `isNearViewport()` (`getBoundingClientRect`) now runs only when `IntersectionObserver` is missing. `onRoute` calls `moreIo.disconnect()` and resets `moreWatched`. `releaseMoreButtons(removed)` prunes detached buttons from `moreObserved`.
  - *Problem:* `scanNodes` still collects every `shreddit-comment-tree button` in each added root, and `maybeWatchMoreButton` runs `isMoreButton()` on each. That is a `closest`, a `textContent` read and a regex. Non-more buttons are never cached in `moreWatched`, so thousands of vote, reply and share buttons are retested on each mutation and each `<details>` toggle (`handleDetailsToggle` rescans the details). `moreObserved` and `moreVisible` are strong `Set`s, pruned only through `releaseMoreButtons` and `pumpMoreLoader`.
  - *Fix:* Remember rejected buttons in a `WeakSet`, or narrow the selector (`faceplate-partial[src*="more-comments"] button`, `button[rpl][aria-label*="more" i]`). Optionally hold `moreObserved` as weak references.
  - *Files:* `src/posts/comment-ergonomics.ts`, `tests/dom/comment-ergonomics.test.cjs`
  - *Verify:* `node --test tests/dom/comment-ergonomics.test.cjs`

- [ ] **P68** `[MEDIUM]` Remove the remaining global CSS recalculation hazards (threadline `:has()` and unread hover rules).
  - *Done:* The mute stylesheet is lazy-adopted only while content muting is active (`193d593`; `src/feeds/content-mute-styles.css.ts` via `src/feeds/content-mute/settings-methods.ts`). Threadline CSS is injected only when a theme is chosen (`adoptCss(..., 'rt-threadlines')`).
  - *Problem:* `buildThreadlineCss` (`src/posts/comment-ergonomics-model.ts`) still emits 16 `shreddit-comment[depth="N"]:not(:has(> details))` rules whenever a theme is on. `extension/unread-comments.css` still has the `shreddit-post[data-rt-visited-post="true"]:hover ...` group, including `[id^="post-title-"]`, `[slot="post-media-container"]` and `[slot="thumbnail"]`.
  - *Fix:* Replace `:not(:has(> details))` with a direct selector or an attribute the controller sets. Narrow the visited-post `:hover` descendant rules to direct slot children, or lazy-adopt them.
  - *Files:* `src/posts/comment-ergonomics-model.ts`, `extension/unread-comments.css`, `tests/dom/comment-ergonomics.test.cjs`, `tests/dom/unread-comments.test.cjs`
  - *Verify:* `node --test tests/dom/comment-ergonomics.test.cjs tests/dom/unread-comments.test.cjs`

- [ ] **P69** `[MEDIUM]` Stop `comment-ergonomics` listening on RTCore and the document when all its features are off.
  - *Done:* Content muting (`ContentMute.watchDom(next.contentMuting)`, `src/feeds/content-mute/settings-methods.ts`) and unread comments (`watchDom(next.unreadComments)`, `src/posts/unread-comments/controller.ts`) now unsubscribe from `RTCore.observer`, `RTCore.routes` and their document and window listeners while disabled.
  - *Problem:* The `Controller` constructor in `src/posts/comment-ergonomics.ts` subscribes to `RTCore.observer` and `RTCore.routes` at construction and never unsubscribes on `configure()`. It also adds `focusin`/`focusout`/`fullscreenchange`/`keydown`/`visibilitychange`/`toggle` listeners for its whole life. `scanNodes` returns early when every feature is off, but the subscriptions and `onRoute` (`syncPill`, `scanDocument`) still run. Content mute also keeps a `hashchange` listener while off (minor).
  - *Fix:* Move the subscriptions and listeners behind a `watch(active)` toggled from `configure()`, as the other two modules do. Active means any of collapse, autoLoadMore, betterComposer, backToTop, commentJump or threadline.
  - *Files:* `src/posts/comment-ergonomics.ts`, `tests/dom/comment-ergonomics.test.cjs`
  - *Verify:* `node --test tests/dom/comment-ergonomics.test.cjs`

- [x] **P70** `[MEDIUM]` Retired the synthetic resize and per-shadow `<style>` in post-menu DOM.
  - *Done:* `clampMenu` (`src/posts/post-menu-dom.ts`) shares one constructable `clampSheet` through `adoptedStyleSheets`. It falls back to a `<style>` only when constructable sheets are missing. `prepareOpen` clamps only menus that contain extension rows. `grep` finds no synthetic `dispatchEvent(new Event('resize'))` in `src/`.
  - *Files:* `src/posts/post-menu-dom.ts`, `tests/dom/post-menu-performance.test.cjs`

- [ ] **P71** `[MEDIUM]` rAF-throttle the remaining popover scroll handlers.
  - *Done:* The post-menu flyout `onReposition` is rAF-throttled (`post-menu-dom.ts`). The raffle users-menu `follow` is rAF-throttled (`raffle-ui/users-menu.ts`). `measureExcerpts` splits its reads and writes and runs once per frame. `clearExcerptMeasurement()` disconnects the `ResizeObserver` and is called from `close()`.
  - *Problem:* Three desktop popovers still run a synchronous capture-phase `scroll` handler. Each one forces layout on every tick: `getBoundingClientRect`, then a `style.width` write, then `menu.getBoundingClientRect()` again. The three are the unread cutoff menu `place` (`src/posts/unread-comments/bar-menu.ts`), the mute-manager `attachDesktopPopover` `place` (`src/feeds/content-mute/manager.ts`) and the redaction `positionFilter` (`p.place`, `src/posts/redaction/filter-methods.ts`).
  - *Fix:* Wrap each in a shared rAF-coalescing helper, like the raffle `follow`. Read the trigger and menu rects, then write `left` and `top`.
  - *Files:* `src/posts/unread-comments/bar-menu.ts`, `src/feeds/content-mute/manager.ts`, `src/posts/redaction/filter-methods.ts`, `tests/dom/unread-comments.test.cjs`, `tests/dom/content-mute.test.cjs`, `tests/dom/redaction.test.cjs`
  - *Verify:* `node --test tests/dom/unread-comments.test.cjs tests/dom/content-mute.test.cjs tests/dom/redaction.test.cjs`

## Phase 7 — Verification & Re-benchmark

- [ ] **P72** Re-run the live baseline probes and record before/after deltas.
  - *Problem:* Passes 1–2 and the later fixes were checked with unit suites and smoke runs only; the timing and heap comparisons against the 2026-12-03 baseline are still open (the full desktop tour produced no trace on the `0.72.0` branch).
  - *Fix:* With the extension toggled off, then on, in `chrome://extensions/`, re-run the tour, phone and filter-hover probes against the saved JSONs in `artifacts/research/verify/perf-audit/`; record the deltas in `CHANGELOG.md` and the Baseline Evidence table above.
  - *Files:* `scripts/live/browser.mjs`, `artifacts/research/verify/perf-audit/`, `CHANGELOG.md`
  - *Verify:* `npm run check && npm run test:quiet && npm run verify:package && npm run verify:firefox`, then the live probes via `node scripts/live/browser.mjs`.

---

## Open Decisions / Risks

- **Merge candidates:** P01 + P13 (both are about what `extension/manifest.json` injects; no manifest-injection test exists yet); P21 + P22 + P24 (one chat-render change set); P34 + P37 (both `src/posts/discovery/`); P51 (reverse-search part) + P58 (defer media extraction until the user acts); P53 + P54 (Visual Search constructor caching); P67 + P69 (comment-ergonomics subscriptions); P71 as one shared rAF `place()` helper for the near-identical unread and mute popovers.
- **P36** has two independent halves (Awaiting-approval eager `mod-status` request; archive search `community-state` check) and can be split if worked separately.
- **Firefox:** the P42 guard relies on `location.ancestorOrigins`, which Firefox lacks, so embed scripts still run on every matching third-party iframe there. Decide whether to add a `document.referrer` or worker-side fallback.
- **Test gaps:** no direct tests for the P46 scroll keeper or the P57 cancel path; no manifest-injection test for P01/P13.
- **Live checks** stay read-only and spaced, with no heap snapshots on live tabs without asking.
