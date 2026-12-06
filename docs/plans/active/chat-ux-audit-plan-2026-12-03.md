# Chat Behavioral, Transitional & Scrolling Audit Plan (2026-12-03)

- **Status:** `draft` (Phase 1 discovery complete — awaiting implementation approval)
- **Progress:** `0 / 38` items complete
- **Branch:** `main` (baseline `18448e5`)
- **Last Updated:** `2026-12-06`
- **Related Specs:** `docs/specs/chat-history-search-spec.md`, `docs/specs/chat-scroll-spec.md`, `docs/specs/chat-startup-spec.md`, `docs/specs/date-picker-mobile-spec.md`, `docs/specs/filter-pills-spec.md`

> **Scope:** Full read-only behavioral, transitional, scrolling, message-opening, and lifecycle audit across Reddit Chat (full-screen, floating drawer, minimized, and mobile/phone layouts), covering `unified-search.js`, `unified-search-styles.js`, `content.js`, `adapter.js`, `page-bridge.js`, `date-picker.js`, `chat-filter-rail.js`, `smooth-scroll.js`, `message-store.js`, `message-accounts.js`, `message-cache-client.js`, `history-store.js`, `search-core.js`, `directory-store.js`, `cache-broker.js`, `account-broker.js`, `chat-ownership.js`, `chat-startup.js`, `chat-cache-read.js`, `native-identities.js`, and `native-labels.js`.  
> **Companion Plans:** [Performance & Memory Audit Plan (2026-12-03)](performance-audit-plan-2026-12-03.md) (`P01`–`P71`; chat performance items live in `W2`: `P15`–`P25`) · [Shreddit First-Party Endpoint Fallback & Parity Plan (2026-12-03)](../archive/shreddit-endpoint-fallback-plan-2026-12-03.md) (`S01`–`S11`).

---

## Executive Summary

Across Reddit Chat's UI, search, navigation, storage, and lifecycle layers, **38 distinct behavioral, transitional, and scrolling defects** were discovered (**7 CRITICAL**, **23 HIGH**, **8 MEDIUM**):

| Area | Severity Breakdown | Headline Failures |
|---|---|---|
| **Scroll Isolation, Virtualizer & Date Picker** (`C01`–`C06`) | 1 CRITICAL, 4 HIGH, 1 MEDIUM | `UnifiedSearch.suspend()` forgets `scrollFrame = 0`, **permanently freezing virtual scrolling & load-more** after minimizing/mobile-open; filter popovers, operator suggestions, `+N` rail popovers & DatePicker **scroll-chain into the chat room / host Reddit feed**; `nearestScroller()` escapes `rs-room` & `scrollIntoView` shifts outer shells/host feed; `DatePicker` kills touch inertia with mid-scroll `replaceChildren()` and grows unboundedly to 2005 (~7,800 buttons) |
| **Opening Rooms, Message Jumps, History & Backfill** (`C07`–`C19`) | 3 CRITICAL, 7 HIGH, 3 MEDIUM | `prepareNavigation()` cached-room path is **dead code** (breaks inactive groups/modmail, `reddit_titled_direct` DMs & cold `fetchRoomEvent` jumps); `data-rcs-room-id` is **never stamped on `rs-room` when the account has zero deleted contacts** (breaks message highlight/reveal & room scoping); migrated v1 (`legacyComplete`) rooms **wipe older saved messages** while claiming complete; premature `revealMessage()` runs before Lit renders shadow DOM (`height === 0`); global completeness ignores unsearched rooms; deleted messages linger as ghost results; 403 chat requests stay permanently excluded even after acceptance |
| **Search UI, Filter Rail, Popovers, Focus & Keys** (`C20`–`C25`) | 1 CRITICAL, 4 HIGH, 1 MEDIUM | Room Search `+N` chip **throws uncaught `TypeError` on `ShadowRoot.getBoundingClientRect()`** leaving an unclosable stuck popover; `RCSFilterRail.close()` is never called anywhere (leaks popovers, sheets & `ResizeObserver`); `Escape` dismisses all of global search instead of closing open pickers/popovers; `/` shortcut **steals focus out of Reddit's message composer**; `blockOutsideMenuActivation` blocks `<input>` focus and forces double-clicks on toolbar toggles |
| **Startup, Transitions, Identities, Accounts & Opt-Out** (`C26`–`C38`) | 2 CRITICAL, 8 HIGH, 3 MEDIUM | In-place account switch **bleeds old account data, drops live updates & loops wiping search queries**; multi-tab account switch **`emptyCache()` race wipes the new account's fresh cache**; `native-identities.js` assigns the **wrong user's username/avatar to deleted members** on invite/kick/ban events; `adapter.chatRoots()` rAF cache breaks startup capture & freezes at `[]` in background tabs; late `<header>` hydration permanently drops the in-room search button; room search leaks filters across rooms; opting out (`chatSearch: false`) fails to stop `native-identities.js` or `page-bridge.js` hover-card fetches |

---

## Phase 2 Execution Strategy & Workstreams

All **38 items** are grouped into **4 logical workstreams** and **3 rollout waves**. Because several chat files (`unified-search.js`, `content.js`, `page-bridge.js`, `adapter.js`, `message-store.js`) are touched by multiple workstreams (and overlap `W2` of [performance-audit-plan-2026-12-03.md](performance-audit-plan-2026-12-03.md)), coordinate commits by wave or assign file-level ownership cleanly before launching parallel Phase 2 workers:

- **Wave 1 (7 CRITICAL — hard breakages & data/state corruption):** Unfreeze virtual scroll on resume (`C01`), fix room-open / `fetchRoomEvent` dead path (`C07`), stamp `data-rcs-room-id` unconditionally (`C08`), preserve v1 migrated history (`C09`), fix Room Search `+N` crash (`C20`), fix in-place account-switch bleed/wipe loop (`C26`), and fix multi-tab `emptyCache()` race (`C27`).
- **Wave 2 (23 HIGH — scroll isolation, jump reliability, completeness honesty, ergonomics & transitions):** Isolate popover/picker/sidebar scrolling (`C02`–`C05`), make message reveal/cancellation/backfill/completeness rock-solid (`C10`–`C16`), fix filter rail teardown + `Escape`/`/`/outside-click ergonomics (`C21`–`C24`), and harden startup, late headers, room filter resets, deleted-user identity attribution, & opt-out cleanup (`C28`–`C35`).
- **Wave 3 (8 MEDIUM — polish & edge cases):** `smooth-scroll.js` resize/destroy (`C06`), edit-forgery/redaction & cache-client microtask/read failures (`C17`–`C19`), Search Tips & recent-search keyboard focus (`C25`), and secondary native-label / suspended-drawer / startup-race polish (`C36`–`C38`).

| Workstream | Primary Focus | Primary Files | Items |
|---|---|---|---|
| **CW1: Scroll Isolation, Virtualizer & Date Picker** | Left-list vs. room scroll isolation, virtual scroll resume, DatePicker mobile/desktop | `unified-search.js`, `unified-search-styles.js`, `adapter.js`, `content.js`, `date-picker.js`, `smooth-scroll.js` | `C01`–`C06` (6) |
| **CW2: Room Open, Message Jump, History & Backfill** | Consistent room opening, reliable jump/highlight, truthful completeness & backfill | `page-bridge.js`, `native-identities.js`, `native-labels.js`, `adapter.js`, `content.js`, `unified-search.js`, `message-store.js`, `search-core.js`, `history-store.js`, `message-cache-client.js`, `directory-store.js`, `cache-broker.js` | `C07`–`C19` (13) |
| **CW3: Search UI, Filter Rail, Popovers & Input** | `+N` chip crash/teardown, Escape layering, `/` composer guard, click/focus ergonomics | `chat-filter-rail.js`, `unified-search.js`, `content.js` | `C20`–`C25` (6) |
| **CW4: Startup, Transitions, Accounts & Opt-Out** | Account switching, multi-tab cache safety, startup shimmer, identity accuracy, clean disable | `directory-store.js`, `account-broker.js`, `chat-ownership.js`, `message-accounts.js`, `page-bridge.js`, `adapter.js`, `chat-startup.js`, `chat-cache-read.js`, `content.js`, `unified-search.js`, `native-identities.js`, `native-labels.js` | `C26`–`C38` (13) |

---

## CW1: Scroll Isolation, Virtualizer & Date Picker (`C01`–`C06`)

- [ ] **C01 `[CRITICAL]` — `UnifiedSearch.suspend()` permanently freezes virtual scrolling & infinite load-more after resume**
  - **Files:** `extension/unified-search.js:100,112`
  - **Failure mode:** `suspend()` calls `cancelAnimationFrame(this.scrollFrame)` without resetting `this.scrollFrame = 0` (unlike `this.mediaFrame = 0` right beside it). If a scroll animation frame is pending when the sidebar hides or detaches (e.g., tapping a search result on phone or minimizing floating chat right after scrolling), `this.scrollFrame` stays truthy forever; after `resume()`, every subsequent `scroll` event hits `if (this.scrollFrame) return;`, leaving blank virtualized whitespace and dead infinite scroll.
  - **Fix:** Reset `this.scrollFrame = 0` in `suspend()` (and `destroy()`), and schedule an immediate viewport sync (`syncVirtualViewport()` / `checkScrollLoad()`) on `resume()` when results are visible.

- [ ] **C02 `[HIGH]` — Missing `overscroll-behavior: contain` and leaky horizontal wheel handler let filter menus, operator suggestions, `+N` rail popovers & DatePicker scroll-chain into the chat room / host Reddit page**
  - **Files:** `extension/unified-search-styles.js:140,158,287,488`, `extension/date-picker.js:44,77-81,372,424,434`
  - **Failure mode:** `.menu-popover`, `.operator-suggestions`, `.rcs-rail-list`, `.date-sheet .date-sheet-choices`, and landscape `.calendar-presets` (which only inherits `overscroll-behavior-x`) lack `overscroll-behavior: contain`. Reaching the top/bottom of any extension list/popover chains wheel/touch scroll into the active chat room timeline or host Reddit feed behind floating chat. Additionally, desktop `.calendar-presets` `wheel` handler (`date-picker.js:77-81`) only calls `preventDefault()` when `scrollLeft` changes, so vertical wheeling at either horizontal boundary leaks through.
  - **Fix:** Add `overscroll-behavior: contain` to `.menu-popover`, `.operator-suggestions`, `.rcs-rail-list`, `.date-sheet .date-sheet-choices`, `.calendar-presets` (both axes), and verify `.results`/left-list host wrappers contain overscroll across full-screen, floating, and phone layouts. Update `.calendar-presets` wheel handling to consume vertical wheel events over the preset strip even at scroll boundaries (without breaking page zoom/Ctrl-wheel).

- [ ] **C03 `[HIGH]` — `nearestScroller()` escapes `rs-room`, `scrollIntoView` leaks into ancestor shells/host feed, & `nativeScroll` misses shadow-DOM inner scrollers**
  - **Files:** `extension/adapter.js:295,303-321`, `extension/unified-search.js:718`, `extension/content.js:863-866`
  - **Failure mode:**
    1. `nearestScroller()` (`adapter.js:303-310`) records `room` (`selectors.room`) but does **not** stop walking ancestors past `rs-room`; in short rooms with no overflow it can pick an outer shell scroller, and when `null`, `revealMessage()` (`adapter.js:321`) falls back to `element.scrollIntoView({ block: 'center', behavior: 'instant' })`, scrolling outer chat shells or the host Reddit page behind floating chat.
    2. Room Search `from:` sender picker arrow navigation (`unified-search.js:718`) calls `scrollIntoView({ block: 'nearest' })`, shifting ancestor shells/host feed behind floating chat.
    3. `nativeScroll` (`content.js:863-866`) checks `!event.target.matches?.(A.selectors.scroller)`, missing inner shadow-DOM scroll `<div>`s inside `rs-virtual-scroll` / `rs-virtual-scroll-dynamic` (`adapter.js:295`), defeating scroll deferral during timeline scrolling.
  - **Fix:** Bound `nearestScroller()` strictly inside `rs-room` (returning `null` rather than escaping to outer shells), and never fall back to `scrollIntoView()` when no room scroller exists (or only scroll inside the bounded room scroller). Replace `scrollIntoView()` in the `from:` picker with direct `list.scrollTop` math (`offsetTop` / `clientHeight`). Check `event.composedPath()` against `A.selectors.scroller` in `nativeScroll`.

- [ ] **C04 `[HIGH]` — Stale `returnViewport` teleports sidebar scroll on later suspend→resume; `wheel` handler skips backfill watermark advance when `hasMore && hasUncertifiedHidden`**
  - **Files:** `extension/unified-search.js:100-101,112,322-323,677,690`
  - **Failure mode:** Clicking a search result on desktop or side-by-side floating chat records `this.returnViewport`, which is never cleared when the user subsequently scrolls the sidebar; a later minimize/restore or narrow resize teleports scroll back to that old click position. Separately, the `wheel` listener (`:101`) omits `!hasUncertifiedHidden` (unlike `checkScrollLoad` at `:322-323`), so wheeling at the bottom fetches hidden DB rows instead of advancing backfill via `maybeLoadOlderOnScroll()`.
  - **Fix:** Clear `this.returnViewport = null` on user-initiated scroll (or only capture it when the sidebar is actually about to suspend/hide for a single-pane jump). Align the `wheel` bottom-pull guard with `checkScrollLoad()`'s `!hasUncertifiedHidden` check.

- [ ] **C05 `[HIGH]` — `DatePicker` fails to adapt desktop↔mobile-sheet on resize/rotate, kills touch inertia & grows unboundedly (to 2005 / ~7,800 buttons) via mid-scroll `replaceChildren()`, scrolls keyboard nav off-screen, & creates 7+ tab stops**
  - **Files:** `extension/date-picker.js:110,141,167,239,288-327`
  - **Failure mode:** `sheetLayout()` is only checked in `show()`, never in `place()`, so rotating a tablet/phone or resizing a floating drawer leaves the wrong presentation mode open. In mobile sheet mode, scrolling within 160px of top/bottom calls `render()` -> `root.replaceChildren()`, killing touch momentum and allowing unbounded month growth back to 2005 (~258 months / ~7,800 day buttons). Keyboard cross-month `dayKey()` navigation doesn't set `sheetJump = true` while `focusDay()` uses `preventScroll: true`, letting focus move off-screen. `calendar()` sets `tabindex="0"` on one day in *every* rendered month (7+ tab stops).
  - **Fix:** Re-evaluate `sheetLayout()` in `place()` (preserving selection/focus on mode switch); append/prepend months incrementally with a sliding window cap (instead of full `replaceChildren()`) so touch inertia and DOM count stay bounded; scroll the newly focused day into view inside the sheet scroller on `dayKey()` cross-month navigation; enforce roving `tabindex="0"` on only a single active day across the entire picker.

- [ ] **C06 `[MEDIUM]` — `smooth-scroll.js` keeps stale `contain-intrinsic-size` across viewport resizes (upward scroll jumps) & `destroy()` leaks active rAF**
  - **Files:** `extension/smooth-scroll.js:79-87,94`
  - **Failure mode:** Cached `contain-intrinsic-size` estimates aren't invalidated when viewport/container width changes (e.g., resizing floating chat or rotating mobile), causing upward scroll jumps as wrapped messages re-enter the viewport. `destroy()` does not call `cancelAnimationFrame(this.frame)` / reset `this.frame = 0`.
  - **Fix:** Invalidate/re-measure cached intrinsic heights on container width changes (via debounced `ResizeObserver`) and cancel `this.frame` in `destroy()`.

---

## CW2: Opening Rooms, Message Jumps, History & Backfill Consistency (`C07`–`C19`)

- [ ] **C07 `[CRITICAL]` — `prepareNavigation()` cached-room path is dead code — breaks inactive group/modmail opens, `reddit_titled_direct` DMs, and cold-room `fetchRoomEvent` jumps**
  - **Files:** `extension/page-bridge.js:1154-1160,1173,1236-1247,1971-1986`
  - **Failure mode:** `conversations()` strips `metadata.chunk` and `metadata.timeline` before saving to `knownRoomStates`, so `if (cached?.chunk && ctx.client.storeInactiveRoom)` at `:1240` is dead code. Consequently: (1) inactive group, modmail, and hidden rooms return early at `:1241` and skip `fetchRoomEvent` at `:1973`, navigating against an unloaded room; (2) inactive `reddit_titled_direct` DMs pass hardcoded `type: 'direct'` at `:1243`, throwing `"This conversation is no longer available to your account."`; (3) cold saved-message jumps and deleted-user DMs with empty `participantIds` skip both `storeInactiveRoom` and `fetchRoomEvent`.
  - **Fix:** Retain or fetch the minimal room-state metadata needed for `storeInactiveRoom` (or fetch room state on demand when `room` is absent from the Matrix client), preserve the real room channel type (`reddit_titled_direct`, group, modmail, direct) instead of hardcoding `'direct'`, and always run `fetchRoomEvent` for message-jump targets once the room is registered (including cold/deleted-user rooms).

- [ ] **C08 `[CRITICAL]` — `data-rcs-room-id` is never stamped on `rs-room` for accounts with zero deleted contacts (and unobserved on mutation) — breaks message highlight/reveal and room scoping**
  - **Files:** `extension/native-identities.js:48-55`, `extension/page-bridge.js:974-994`, `extension/native-labels.js:123-138`, `extension/adapter.js:205-209`, `extension/content.js:528-535,718,932`, `extension/unified-search.js:685`
  - **Failure mode:** `native-identities.js` stamps `data-rcs-event-id` on `rs-timeline-event` but never stamps `data-rcs-room-id` on `rs-room` / `rs-rooms-nav-room`. Only `nativeBindings()` (`page-bridge.js:979,983`) stamps it, and its sole caller `RCSNativeLabels.update()` returns early at `:135` when `!people.size && !restoring`. Furthermore, `content.js:932`'s `MutationObserver` `attributeFilter` omits `'data-rcs-room-id'`. When `rs-room` keeps its Matrix ID on JS properties rather than DOM attributes, `adapter.roomKey()` falls back to header text or raw `/room/.../event/...` pathname -> `unified-search.js:685` and `content.js:718` fail room matching and time out after 4s (`"Message could not be displayed"`), and in-room search queries storage under the wrong room key.
  - **Fix:** Stamp `data-rcs-room-id` directly inside `native-identities.js` on `rs-room` and `rs-rooms-nav-room` unconditionally (independent of deleted-contact count), include `'data-rcs-room-id'` in `content.js:932`'s `attributeFilter`, and normalize room-key lookup so `/room/<id>/event/<eventId>` extracts `<id>` cleanly as a fallback.

- [ ] **C09 `[CRITICAL]` — Migrated v1 (`legacyComplete`) rooms wipe older saved messages from in-room search while claiming history is complete**
  - **Files:** `extension/page-bridge.js:1272-1315,1428`, `extension/content.js:777-780`, `extension/message-store.js:2123-2131`, `extension/search-core.js:519-524`
  - **Failure mode:** v1→v2 storage migration sets `rm.legacyComplete` with no v2 `spans`. `readTimeline()` sees `persistedSpans = []`, never sets `room.resumedFromStore = true`, stops after page 1 (`overlapLegacy`) with `complete: true`, and `content.js:778` calls `index.replace()`, wiping all older saved messages from the in-room `index` while reporting `complete = true`.
  - **Fix:** Treat `legacyComplete` rooms as resumed from store (`resumedFromStore = true`) so page-1 overlap merges (`upsert`) rather than replacing older persisted messages, or seed a synthetic span from the persisted range during migration / load.

- [ ] **C10 `[HIGH]` — Premature `revealMessage()` on pre-render `rs-timeline-event`, tall-message overscroll, hidden-room targeting, missing `wholeWord` highlight, & unguarded "Read more" rAF**
  - **Files:** `extension/native-identities.js:48-55,103`, `extension/adapter.js:210-226,303-339`, `extension/unified-search.js:683-689`, `extension/content.js:716-728`
  - **Failure mode:** `data-rcs-event-id` is stamped in `connectedCallback` before Lit renders the shadow DOM (`height === 0`, 0 body text nodes) -> `revealMessage()` runs too early, paints 0 highlights, and stops retrying before Reddit's hydration and auto-scroll-to-bottom settle. Tall messages (`elRect.height > scRect.height`) center-scroll past the top of the message. `unified-search.js:685` does not filter by `adapter.visible(room)` (can target a hidden/background room) and `:688` omits `{ wholeWord }`. The "Read more" expansion rAF (`adapter.js:315-316`) has no generation guard, so a stale jump can hijack scroll after the user moves on.
  - **Fix:** Wait until the target `rs-timeline-event` has rendered non-zero layout/content (and re-verify position once post-hydration layout settles, aborting immediately on user wheel/touch/key scroll); align tall messages to the top with comfortable padding instead of centering; filter target rooms by `adapter.visible(room)`; forward `{ wholeWord }` to highlighting; guard the "Read more" rAF with the active jump generation.

- [ ] **C11 `[HIGH]` — Navigation races, uncancelled in-flight jumps, permanently stuck `navigationNotice`, silent room-jump failure after premature `dismiss()`, & same-route re-jump no-op**
  - **Files:** `extension/unified-search.js:115,142,145-146,222,677-690`, `extension/content.js:326,342,482,702,712-732`, `extension/page-bridge.js:1984-1985`
  - **Failure mode:** `openChat()` does not cancel `jumpTask` / `jumpRetry` / `openTask` or increment `navigationGeneration`. `dismissSearch()`, `clearQuery()`, `invalidate()`, `setScope()`, and room `dismiss()` never cancel in-flight jumps. `navigationNotice` sticks permanently after a single failed jump. Room search `jump()` calls `this.dismiss()` before `reveal()` finishes retrying, silently hiding the failure notice if reveal fails. `unified-search.js:690` never short-circuits when the target message is already visible in the active room, and re-jumping to the identical `/room/<id>/event/<eventId>` route after the timeline virtualized away can no-op.
  - **Fix:** Centralize `cancelNavigation()` (incrementing `navigationGeneration`, clearing `jumpTask`/`jumpRetry`/`openTask` timers, and clearing `navigationNotice` on new query/navigation/dismiss). Short-circuit directly to in-room reveal when the target event is already mounted in the visible room; force a fresh jump/fetch when re-targeting the same `/room/<id>/event/<eventId>` route after virtualization; keep failure feedback visible if room `jump()` times out instead of discarding it via early `dismiss()`.

- [ ] **C12 `[HIGH]` — `room.inaccessible` is permanently sticky — pending chat requests (HTTP 403) stay excluded from backfill & completeness forever even after acceptance**
  - **Files:** `extension/page-bridge.js:1579,1592,1604,1642,1720-1725`, `extension/message-store.js:152,1124,1252-1275`
  - **Failure mode:** When a pending chat request returns HTTP 403 during backfill, `room.inaccessible` is persisted and never cleared when the user later accepts the invite or opens/syncs the room, permanently omitting that conversation from global search backfill and completeness.
  - **Fix:** Clear `room.inaccessible` whenever the room transitions to joined membership, receives live timeline/sync events, or succeeds on an explicit room open/read, and re-include it in backfill planning.

- [ ] **C13 `[HIGH]` — Global search reports `coverage.complete = true` (hiding `"Partial history"`) when only *matching* rooms are complete, ignoring unsearched rooms**
  - **Files:** `extension/message-store.js:1708-1728`, `extension/unified-search.js:197-198,437`
  - **Failure mode:** `coverage.complete` is computed over the subset of rooms that matched or were scanned for the current query rather than all eligible rooms in the account, violating the `AGENTS.md` rule to never label incomplete/partial history as complete.
  - **Fix:** Compute global `coverage.complete` across *all* eligible rooms in the account projection (tracking scanned vs. total eligible rooms separately), showing `"Partial history"` whenever any eligible room has unverified history.

- [ ] **C14 `[HIGH]` — Deleted/redacted messages remain stuck as ghost results in in-room search**
  - **Files:** `extension/content.js:411-413,462,535`, `extension/message-store.js:1782,1829-1831`, `extension/page-bridge.js:678`, `extension/search-core.js:490,509-512`
  - **Failure mode:** `Store._streamRoom()` / `_searchSingleRoom()` never return `redacted` markers, so `index.upsert()` never removes live-deleted messages from the active room search index (and DOM-seen provenance `true` survives `releaseSavedRoom()`).
  - **Fix:** Propagate redaction events/tombstones through `_streamRoom()` and live-update streams so `index.upsert()` deletes redacted event IDs cleanly, and clear DOM-seen provenance on redaction / room release.

- [ ] **C15 `[HIGH]` — Global backfill misreports malformed/stalled `/rooms` scans as `"All chats searched"`, swallows errors as normal pauses, & permanently deadlocks on `'other-tab'` (plus unleased concurrent backfill & 90–120s bfcache/tab-close lease leaks)**
  - **Files:** `extension/page-bridge.js:1496-1502,1536-1565,1728-1730,1824-1826`, `extension/unified-search.js:192,198,209-220,335,405-425,547`, `extension/directory-store.js:207`, `extension/cache-broker.js:89-99,120,300-322`
  - **Failure mode:** Malformed or stalled `/rooms` responses fall through as completed scans (`"All chats searched"`). Backfill exceptions are flattened into normal pause states. When another tab holds the backfill lease (`'other-tab'`), the waiting tab never retries after lease expiry/release (permanent deadlock), while some callers run unleased concurrent backfills, and closed/bfcached tabs leave stale leases stuck for 90–120s.
  - **Fix:** Validate `/rooms` scan completeness explicitly before marking complete; surface error states distinctly from user pauses; schedule lease re-acquisition / listen for lease-release broadcasts on `'other-tab'`; require lease ownership on all backfill entry points; release leases on `pagehide` / `tab.onRemoved` (via `cache-broker.js` sender tab tracking) with a shorter heartbeat/expiry.

- [ ] **C16 `[HIGH]` — Loading skeleton / empty-state race flashes `"No saved matches yet"` during import and flickers skeletons over empty results on every live message; `stopBackfill()` fails to re-render & empty checks bypass `activeBackfillState()`**
  - **Files:** `extension/unified-search.js:102,224,283-297,547,554,561`
  - **Failure mode:** While initial import/backfill is starting, the UI momentarily flashes `"No saved matches yet"` for valid queries; once settled with 0 results, every incoming live chat message triggers a skeleton flicker. `stopBackfill()` does not re-render items, and empty-state checks read raw `this.backfillState` instead of `activeBackfillState()`.
  - **Fix:** Route all empty/loading state decisions through `activeBackfillState()`, suppress skeleton flashes on background live-message refreshes when a query has already rendered results/empty state, and trigger a state re-render inside `stopBackfill()`.

- [ ] **C17 `[MEDIUM]` — In-room `HistoryStore` accepts forged cross-sender `m.replace` edits & fails to revert edited text when an edit event is redacted**
  - **Files:** `extension/history-store.js:46-48,79-80`, `extension/page-bridge.js:679-680`
  - **Failure mode:** `HistoryStore` applies `m.replace` edits without verifying `editEvent.sender === originalEvent.sender` and discards the pre-edit body so redacting an edit event cannot restore the previous text.
  - **Fix:** Require matching sender on `m.replace` edits (matching Matrix spec) and retain original/previous edit history so redacting an edit reverts cleanly.

- [ ] **C18 `[MEDIUM]` — Microtask race in `message-cache-client.js` `drain()`/`schedule()` can strand newly enqueued message batches in `pending`**
  - **Files:** `extension/message-cache-client.js:97-101`
  - **Failure mode:** If a new batch is enqueued while `drain()` is finalizing its async handoff before clearing its in-flight flag, `schedule()` returns early and the newly queued batch stays stranded in `pending` until an unrelated future write arrives.
  - **Fix:** Re-check `pending.length > 0` in a `finally` block after clearing the draining flag and reschedule immediately if non-empty.

- [ ] **C19 `[MEDIUM]` — Swallowed `readSavedRoom()` failure after `close()` leaves a room falsely marked `complete` with only ~15 DOM messages; `ensureData()` ignores mid-read typing**
  - **Files:** `extension/content.js:29-34,466,484-485,534,746-753`
  - **Failure mode:** If `readSavedRoom()` rejects or is aborted during `close()`, the swallowed failure can leave the room marked complete with only the ~15 DOM messages currently mounted; typing new characters mid-read is ignored by `ensureData()` because the in-flight guard returns without queueing a re-query.
  - **Fix:** Propagate `readSavedRoom()` errors / aborts so `complete` is never asserted on failed loads, and re-run `ensureData()` / search refresh when query input changes during an in-flight read.

---

## CW3: Search UI, Filter Rail, Popovers, Focus & Keyboard / Pointer Ergonomics (`C20`–`C25`)

- [ ] **C20 `[CRITICAL]` — Room Search `+N` applied-filters chip throws uncaught `TypeError` on `ShadowRoot.getBoundingClientRect()` and leaves an unclosable stuck popover**
  - **Files:** `extension/chat-filter-rail.js:72-78,82-87`, `extension/content.js:241,284`, `extension/unified-search.js:700`
  - **Failure mode:** In Room Search, `rail` is a direct child of `ShadowRoot`, so `pop.offsetParent` is `null` and `pop.parentNode` is `ShadowRoot` (which has no `getBoundingClientRect()`). Clicking `+N` appends `pop`, throws an uncaught `TypeError` before close listeners or `openList` state are registered, and leaves a permanently stuck, unclosable popover on screen.
  - **Fix:** Resolve the positioning container safely (using `pop.offsetParent || (pop.parentNode instanceof Element ? pop.parentNode : pop.getRootNode()?.host)` or fixed viewport coordinates via `anchor.getBoundingClientRect()`), and always wrap registration / cleanup so a failed layout pass removes `pop`.

- [ ] **C21 `[HIGH]` — `RCSFilterRail` (`+N` popover / phone sheet) has no lifecycle teardown, detaches its own anchor on resize, & leaks listeners + `ResizeObserver`**
  - **Files:** `extension/chat-filter-rail.js:26-28,31-48,50-80`, `extension/unified-search.js:112,115,146,673,675,694`, `extension/content.js:484,785`
  - **Failure mode:** `RCSFilterRail.close()` is never called anywhere in the codebase. `layout()` removes `.rcs-rail-more` on resize without closing `openList`, leaving popovers/sheets orphaned across suspend, destroy, scope switches, opening another menu, or closing the room. `ResizeObserver` instances are never disconnected.
  - **Fix:** Call `RCSFilterRail.close()` on suspend, destroy, scope switch, menu open, room close, and inside `layout()` when `.rcs-rail-more` is detached; expose a `destroy()` handle on each rail instance that disconnects its `ResizeObserver` and removes all window/document listeners.

- [ ] **C22 `[HIGH]` — `Escape` key ordering dismisses entire global search instead of closing `from:` picker, `DatePicker`, or `+N` rail popover; room `Escape` leaves `senderPickerDismissed` unset**
  - **Files:** `extension/unified-search.js:96,581,718`, `extension/chat-filter-rail.js:77`, `extension/content.js:322-328`
  - **Failure mode:** Pressing `Escape` while a nested overlay (`from:` suggestions, `DatePicker`, or `+N` rail popover) is open propagates to the top-level global search key handler and dismisses the entire search session instead of closing only the topmost overlay. In room search, pressing `Escape` closes the sender picker without setting `senderPickerDismissed`, causing it to immediately reopen on the next render/keystroke.
  - **Fix:** Enforce strict layered `Escape` dismissal (topmost popover/picker/sheet -> stopPropagation + return focus to its trigger -> only dismiss search when no child overlay is open), and set `senderPickerDismissed = true` on room-search `Escape`.

- [ ] **C23 `[HIGH]` — `/` global shortcut steals focus out of Reddit's message composer (`contenteditable=""`, `plaintext-only`, child `<p>`/`<span>`) and intercepts `Ctrl+/` / `Cmd+/`**
  - **Files:** `extension/unified-search.js:97`
  - **Failure mode:** The `/` shortcut guard fails to detect `contenteditable=""` (empty string), `contenteditable="plaintext-only"`, or active selection inside child `<p>`/`<span>` nodes of Reddit's rich-text chat composer (especially across shadow roots via `event.composedPath()`), and does not ignore `event.ctrlKey || event.metaKey || event.altKey`. Typing `/` in a chat message (e.g., URLs or `/r/subreddit`) rips focus into global search.
  - **Fix:** Ignore modified keys (`ctrlKey`, `metaKey`, `altKey`), walk `event.composedPath()` and check `el.isContentEditable` / `el.closest?.('[contenteditable]')` / `INPUT` / `TEXTAREA` / `SELECT` / `[role="textbox"]` before hijacking `/`.

- [ ] **C24 `[HIGH]` — `blockOutsideMenuActivation` calls `preventDefault()` on `pointerdown` for search `<input>` clicks (blocking focus) and toolbar toggles (forcing 2 clicks); >3px touch jitter leaks clicks through**
  - **Files:** `extension/unified-search.js:44,98,730`
  - **Failure mode:** When a filter menu is open, clicking directly into the search `<input>` hits `preventDefault()` on `pointerdown` so the input never receives focus; clicking another toolbar toggle closes the first menu and swallows the click, forcing 2 clicks to switch menus. On touchscreens, finger jitter >3px bypasses the suppression guard and activates whatever result or chat row sits underneath the dismissed menu.
  - **Fix:** Allow `<input>` focus and direct toolbar-toggle handoffs cleanly when dismissing an open menu, and raise the touch-slop threshold (or suppress the matching synthetic `click` by pointer ID/timestamp) so outside-dismiss taps never bleed through to underlying rows.

- [ ] **C25 `[MEDIUM]` — Hidden Reset button traps arrow cycling in Search Tips; `Enter` on recent-search `×` runs the search instead of removing it**
  - **Files:** `extension/unified-search.js:542,581,592,727`
  - **Failure mode:** Keyboard arrow cycling in Search Tips includes a `hidden` Reset button, trapping focus. Pressing `Enter` while focused on a recent-search remove (`×`) button bubbles to the row handler and executes the search instead of deleting the entry.
  - **Fix:** Filter out hidden/disabled elements from keyboard focus cycling, and handle `Enter`/`Space` directly on the recent-search remove button with `stopPropagation()` + `preventDefault()`.

---

## CW4: Startup, Lifecycle, Mode/Room Transitions, Identities, Account Switching & Opt-Out (`C26`–`C38`)

- [ ] **C26 `[CRITICAL]` — Cross-account data bleed, dropped live updates & infinite search-wipe loop on in-place account switch**
  - **Files:** `extension/directory-store.js:159-168,190-198`, `extension/content.js:803-805,815-816,826-827`, `extension/unified-search.js:102`, `extension/page-bridge.js:212-222`
  - **Failure mode:** `watchDirectory` suppresses `rcs-directory-changed`, and `directory-store.js` fails to update `currentOwner` or reset `startup`/`classifySent` on `accountChanged`. After an in-place account switch, the previous account's `storage.onChanged` updates bleed into the new session, the new account's activity/history events are dropped, and `unified-search.js:102` wipes the user's typed search query on every newly ingested message.
  - **Fix:** Reset `currentOwner`, `startup`, and `classifySent` cleanly on `accountChanged`, filter `storage.onChanged` strictly by the active owner key, ensure `rcs-directory-changed` propagates on owner transitions, and only clear user search input once on actual owner change (never on subsequent message ingestion).

- [ ] **C27 `[CRITICAL]` — Simultaneous multi-tab `emptyCache()` race on account switch wipes the new account's freshly synced chat cache; `bookOf()` leaks timers dropping `confirm()`**
  - **Files:** `extension/account-broker.js:216-217`, `extension/chat-ownership.js:24-44,48-61,93-114`
  - **Failure mode:** On account switch across multiple open Reddit tabs, tabs race calling `emptyCache()` concurrently; a slower tab's `emptyCache()` runs *after* the active tab has already synced the new account, wiping the new account's fresh chat cache. In `chat-ownership.js`, `bookOf()` leaks uncancelled timers that can drop `confirm()` callbacks.
  - **Fix:** Scope `emptyCache()` to the specific departing account/epoch (or serialize account-switch cache invalidation centrally inside the service worker before broadcasting reload/re-init), and clear/replace pending timers cleanly in `bookOf()` so `confirm()` is never lost.

- [ ] **C28 `[HIGH]` — Foreign session token not enforced in `liveClient()` / `identity-context`; sign-out & account-switch fail to clear suspended UI & leak active filters into the new account**
  - **Files:** `extension/page-bridge.js:13-16,195-206,1936-1953`, `extension/unified-search.js:102,224,444,693`, `extension/content.js:391,397-403,809`
  - **Failure mode:** `liveClient()` / `identity-context` does not strictly verify that the Matrix client's active session/owner matches the current authenticated user. On sign-out or account switch, suspended search UIs (e.g., minimized floating chat or mobile background sidebar) are skipped during teardown and retain the old account's active filters (`dates`, `from`, `wholeWord`, `sort`, `queryOptions`) and rendered rows into the new account.
  - **Fix:** Enforce owner/session validation in `liveClient()` and `identity-context`; tear down & reset *all* UI instances (including suspended/retained lists) on sign-out and account switch, clearing every filter (`dates`, `from`, `wholeWord`, `sort`, `queryOptions`, results, and notices).

- [ ] **C29 `[HIGH]` — Concurrent `_read(owner)` vs `clear(owner)` race in `message-accounts.js` can deadlock `deleteDatabase` (no `onblocked` handler) or mark a deleted store `'ready'`; `_erase()` skips `_sharedReadsDone()`**
  - **Files:** `extension/message-accounts.js:46,108-124,130-144,321-344`
  - **Failure mode:** Running `clear(owner)` while `_read(owner)` holds an open IndexedDB connection can deadlock `indexedDB.deleteDatabase()` (no `onblocked` handler, and open handles aren't closed via `onversionchange`), or let the late `_read()` transition a just-deleted store back to `'ready'`. `_erase()` also bypasses `_sharedReadsDone()`.
  - **Fix:** Serialize per-owner open/read/clear/erase operations with an epoch counter, close connections on `onversionchange`, handle `deleteDatabase` `onblocked` cleanly, await `_sharedReadsDone()` inside `_erase()`, and discard stale read completions whose epoch was superseded.

- [ ] **C30 `[HIGH]` — `adapter.js` `chatRoots()` rAF-only cache breaks `chat-startup.js` early capture, defeats `scheduleNavigation()` pre-paint remount, & freezes at `[]` in background tabs**
  - **Files:** `extension/adapter.js:56-62`, `extension/chat-startup.js:91-104,148`, `extension/content.js:884-898`
  - **Failure mode:** `chatRoots()` caches results until the next `requestAnimationFrame`. Before first paint (`chat-startup.js`), inside `scheduleNavigation()` pre-paint remounts, or in background tabs where rAF is paused/throttled, `chatRoots()` stays stuck at stale `[]`, causing missed startup capture, failed remounts, and silent live-sync disconnects.
  - **Fix:** Expire/invalidate the `chatRoots()` cache via microtask (`queueMicrotask`) or explicit mutation/navigation invalidation (never solely via rAF), and bypass the cache when `document.hidden` is true or when an explicit fresh lookup is requested.

- [ ] **C31 `[HIGH]` — `chat-startup.js` prematurely reveals empty lists after 300ms during slow/cold sync or cache clear, and falsely re-triggers shimmer hold minutes later over settled lists in minimized/phone flows**
  - **Files:** `extension/chat-startup.js:39-43,47-54`, `extension/content.js:920`
  - **Failure mode:** A fixed 300ms fallback reveals an empty chat list mid-sync on slow connections or after cache clear, causing jarring empty→populated pop-in. Conversely, in minimized floating chat or phone navigation flows, transient DOM detachment minutes later re-arms the startup shimmer hold over an already-settled conversation list.
  - **Fix:** Latch startup-hold completion once the list has settled for the current session/account (resetting only on account change or hard reload) and tie cold-sync reveal to actual directory/sync readiness with a sensible bounded timeout rather than a 300ms blind flip.

- [ ] **C32 `[HIGH]` — In-room search button (`triggerHost`) permanently disappears if `<header>` hydrates late or is re-rendered by Lit**
  - **Files:** `extension/content.js:287-299,509-538,943`
  - **Failure mode:** Room mount attaches `triggerHost` once on initial room detection; if `<header>` isn't rendered yet or Lit replaces `<header>` during room hydration/title updates, the in-room search button disappears permanently until the user switches rooms.
  - **Fix:** Observe/verify `triggerHost.isConnected` inside the active room header on room header mutations/updates and re-mount cleanly whenever `<header>` appears or replaces its children.

- [ ] **C33 `[HIGH]` — Room search leaks `sort`/`from`/`queryOptions`/`previousQuery` across close & room switches (skipping `ensureData()` on repeated filters) and releases the *new* room's saved data in `close()`**
  - **Files:** `extension/content.js:484-487,528-533`, `extension/unified-search.js:699,706,708-709`
  - **Failure mode:** Switching rooms or closing room search preserves `sort`, `from`, `queryOptions`, and `previousQuery`, causing stale filters to apply to the next room and skipping `ensureData()` when the same filter is re-selected. Worse, `close()` can release the *newly active* room's saved data instead of the room being closed.
  - **Fix:** Reset all room-scoped search state (`sort`, `from`, `queryOptions`, `previousQuery`, `dates`, `wholeWord`, `senderPickerDismissed`) on room switch and close, and capture the departing `roomId` before invoking `releaseSavedRoom(departingRoomId)`.

- [ ] **C34 `[HIGH]` — `native-identities.js` attributes the WRONG user's username & avatar to deleted/unavailable members on invite/kick/ban events**
  - **Files:** `extension/native-identities.js:30-35`
  - **Failure mode:** Membership event scanning inspects events without verifying `event.getSender() === id` (or checking `RCSChatOwnership.owns`), so on invite/kick/ban events where `sender` is an admin/inviter and `state_key` is the deleted/unavailable target, the inviter's username and avatar are attributed to the deleted member.
  - **Fix:** Match identity metadata strictly to the event's `state_key` (for `m.room.member` content) or verify `event.getSender() === id` (for message events), and validate via `RCSChatOwnership.owns` before caching.

- [ ] **C35 `[HIGH]` — Opting out (`chatSearch: false`) fails to keep `native-identities.js` disabled (re-hooks on next `connectedCallback`) and fails to stop `page-bridge.js` hover-card `fetch()` calls & Matrix capture listeners**
  - **Files:** `extension/native-identities.js:48-94,100-122`, `extension/content.js:991-995`, `extension/native-labels.js:73`, `extension/directory-store.js:22-34,171-178`, `extension/page-bridge.js:230-265,927-957`
  - **Failure mode:** Turning `chatSearch` OFF does not stop `native-identities.js` from re-hooking on the next custom-element `connectedCallback`, nor does it stop `page-bridge.js` from firing hover-card `fetch()` requests and keeping Matrix capture listeners active.
  - **Fix:** Maintain an explicit enabled flag checked in every `native-identities.js` hook (early-returning without mutating DOM when disabled) and wire a clean `chatSearch: false` teardown signal into `page-bridge.js` and `directory-store.js` that detaches Matrix capture listeners and halts hover-card fetches until re-enabled.

- [ ] **C36 `[MEDIUM]` — `native-labels.js` drops updates while `inFlight`, triggers per-refresh `clear()`/`requestUpdate()` storms with 0 deleted contacts, & leaks `aria-description="Unavailable account"` on recycled/restored rows**
  - **Files:** `extension/native-labels.js:20,67-85,113,123-135`, `extension/native-identities.js:40,113-122`, `extension/page-bridge.js:1955`
  - **Failure mode:** Updates arriving while `inFlight` are silently dropped rather than queued; each refresh runs `clear()`/`requestUpdate()` even when 0 deleted contacts exist; recycled virtual-list rows keep stale `aria-description="Unavailable account"` after displaying an active user.
  - **Fix:** Coalesce updates arriving while `inFlight` into one trailing rerun; no-op when no deleted contacts exist and nothing needs restoring; always remove `aria-description` when restoring or binding an active user row.

- [ ] **C37 `[MEDIUM]` — Suspended/minimized/resize transitions: `suspend()` leaves `backfillTask`/`previewTimer`/`outside` listeners active; `retainedLists` miss directory/activity updates on mobile Back; minimized search button calls `open()` on still-suspended list or leaks `openListRequested`; `scopeBar` debounce layout overflow & short-drawer `320px` fallback; `loadSummaries()` runs after `destroy()`**
  - **Files:** `extension/unified-search.js:93,98-99,112-113,137,175,443,694`, `extension/content.js:549-550,582-591,790-822,944-945,963-974`
  - **Failure mode:** Multiple edge-case transition leaks across minimized floating chat, narrow drawers, and mobile Back: timers/listeners survive `suspend()`, retained sidebar lists don't refresh directory/activity changes upon mobile Back, clicking search from minimized can call `open()` while still suspended or strand `openListRequested`, `scopeBar` overflows before debounce fires or falls back to `320px` in short drawers, and async `loadSummaries()` writes into a destroyed instance.
  - **Fix:** Pause/clear `backfillTask`, `previewTimer`, and `outside` listeners in `suspend()`; sync directory/activity state on `resume()` for retained lists; gate minimized-search `open()` on resume completion and clear `openListRequested` on timeout/cancel; clamp drawer sizing to actual container height and guard `loadSummaries()` with `if (this.destroyed) return;`.

- [ ] **C38 `[MEDIUM]` — Startup settings races: `fasterChatSync` misses cold `startClient()` poll timeout & `chat-startup.js` can flash shimmer placeholders when `chatSearch: false`**
  - **Files:** `extension/chat-cache-read.js:11,55-62,73`, `extension/chat-startup.js:139-148`
  - **Failure mode:** Cold tabs where Reddit's Matrix client boots slower than the poll timeout miss `fasterChatSync` acceleration; conversely, `chat-startup.js` can arm shimmer placeholders before `chatSearch: false` settings arrive, causing a brief blank/shimmer flash for opted-out users.
  - **Fix:** Hook client boot event/setter cleanly instead of relying solely on a short fixed poll window, and persist/check a synchronous opt-out hint (or avoid arming shimmer until enabled state is confirmed) so `chatSearch: false` never flashes placeholders.

---

## Verification Gate (Phase 2)

After approved fixes are implemented:
1. **Unit & regression tests (`npm test`):** Add targeted jsdom regression tests for every fixed class:
   - Virtual scroll resume after `suspend()` (`C01`), overscroll containment & bounded scroller selection (`C02`–`C04`), `DatePicker` resize/incremental scroll/roving tabindex (`C05`).
   - Inactive group/modmail/`reddit_titled_direct` `prepareNavigation()` & `fetchRoomEvent` (`C07`), unconditional `data-rcs-room-id` stamping (`C08`), v1 `legacyComplete` preservation (`C09`), pre-render/tall-message `revealMessage()` & navigation cancellation (`C10`–`C11`), sticky `inaccessible` / global `coverage.complete` / redacted ghost removal / backfill lease recovery (`C12`–`C16`).
   - Room Search `+N` ShadowRoot positioning & `RCSFilterRail` teardown (`C20`–`C21`), layered `Escape`, `/` composer guard, & outside-menu click handling (`C22`–`C24`).
   - In-place account switch & multi-tab `emptyCache()` isolation (`C26`–`C28`), `message-accounts.js` concurrent read/clear (`C29`), `chatRoots()` invalidation (`C30`), late `<header>` remount & room filter reset (`C32`–`C33`), deleted-user identity attribution (`C34`), and `chatSearch: false` clean teardown (`C35`).
2. **Spec updates (`AGENTS.md`):** Update `docs/chat-scroll-spec.md`, `docs/chat-startup-spec.md`, and `docs/interaction-lifecycle-contract.md` in the same commit as implementation changes.
3. **Package & byte-equality check:** Run `npm run package` and verify `extension/` vs. `artifacts/reddit-chat-search/` byte equality and zip integrity.
4. **Targeted read-only live checks (`scripts/live/browser.mjs`):** Verify desktop full-screen chat, floating drawer, minimized chat, and `--phone` layout:
   - Left chat list + extension search/filter popovers/date picker scrolling never scrolls the active chat room or host Reddit feed.
   - Global & in-room search opens active, inactive, and cold rooms and scrolls/highlights the target message reliably on first try (including tall messages & re-jumps).
   - Room Search `+N` chip opens/closes cleanly without console errors; `/` inside chat composer types `/` normally; `Escape` peels overlays one layer at a time.
