# Chat Behavioral, Transitional & Scrolling Audit

- **Status:** `draft`
- **Progress:** `4 / 39` items complete
- **Branch:** `main`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/specs/chat-history-search-spec.md`, `docs/specs/chat-scroll-spec.md`, `docs/specs/chat-startup-spec.md`, `docs/specs/date-picker-mobile-spec.md`, `docs/specs/filter-pills-spec.md`, `docs/guides/interaction-lifecycle-contract.md`

---

## Goal

Fix the behavioral, transitional, scrolling, message-jump, popover/focus and multi-account lifecycle defects that the 2026-12-03 read-only audit found across Reddit Chat (full-screen, floating drawer, minimized and phone layouts). The audit listed 38 defects (7 CRITICAL, 23 HIGH, 8 MEDIUM). Every item was re-verified against the strict TypeScript sources in `src/chat/` on 2026-12-08 (HEAD `ef9ee9b`): several were fixed by later work, and many narrowed.

## Non-Goals

- Chat performance work (idle storms, render cost, IndexedDB batching): items `P15`–`P25` in [performance-audit-plan-2026-12-03.md](performance-audit-plan-2026-12-03.md).
- New features, or visual redesign of the search UI.
- Follow-ups found while fixing: log them in `docs/TODO.md` instead of growing this plan.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`C01`, `C02`, …) so commits, PRs, and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file from `docs/plans/active/` to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Where It Stands (2026-12-08)

- **Done:** C01, C03, C19 and C23 were fixed by later work.
- **Already handled since the audit:** the startup hold no longer re-arms (`used` latch in `src/chat/chat-startup.ts`); `RCSFilterRail.release()` is wired in; `releaseSavedRoom` releases the departing room; `restoreScope` clears `aria-description`; the `fasterChatSync` poll window is gone. The items that contained these keep only what remains (*Done* / *Problem* pairs).
- **Remaining:** 34 items (4 CRITICAL, 12 HIGH, 18 MEDIUM after re-grading where partial fixes cut the impact), plus the verification gate (`C39`).
- **Not confirmable without a live browser:** C34 (needs one live capture of an invite, kick or ban event) and the real-Chrome halves of C20 and C24. Each item says so.
- Items name functions and `src/` paths, not line numbers.

## Execution Order

Several chat files are touched by more than one phase (`src/chat/unified-search/`, `src/chat/content/`, `src/chat/page-bridge/`, `src/chat/adapter.ts`, `src/chat/message-store/`), and the chat items of the performance plan share them. Assign file ownership before running phases in parallel.

- **Wave 1 — CRITICAL:** C07, C09, C20, C27. Do C08 before C07 (room-id stamping feeds jump matching).
- **Wave 2 — HIGH:** C05, C08, C12, C13, C15, C22, C24, C26, C30, C32, C34, C35.
- **Wave 3 — MEDIUM:** C02, C04, C06, C10, C11, C14, C16, C17, C18, C21, C25, C28, C29, C31, C33, C36, C37, C38.
- **Natural change sets:** C07 + C08 + C10 + C11 (room-id and jump chain); C12 + C13 + C15 (coverage fields); C20 + C21 (`chat-filter-rail.ts`); C22 + C24 + C25 (`unified-search/keyboard.ts`, `helpers.ts`); C26 + C28 + C35 (one owner/enable signal into `directory-store.ts` and the page bridge); C30 + C31 + C38 (`chat-startup.ts`, `adapter.ts`).

---

## Phase 1 — Scroll Isolation, Virtualizer & Date Picker (CW1)

- [x] **C01** `[CRITICAL]` Reset `scrollFrame` in `suspend()` so virtual scrolling survives resume.
  - *Done:* `lifecycleMethods.suspend()` now calls `cancelAnimationFrame(this.scrollFrame)` then sets `this.scrollFrame = 0` (same as `mediaFrame`). `destroy()` in `data.ts` does the same. `resume()` stores `pendingResumeViewport`, and `sync()` then calls `makeItems()` and `restoreViewport()`, which re-renders the window. The `controller.ts` scroll listener also returns early while `suspended`. Landed before the TS split; cited at HEAD (moved in `e78b8bb`).
  - *Files:* `src/chat/unified-search/lifecycle.ts`, `src/chat/unified-search/data.ts`, `src/chat/unified-search/controller.ts`, `tests/dom/mobile-search-lifecycle.test.cjs`

- [ ] **C02** `[MEDIUM]` Contain vertical wheel chaining on the landscape DatePicker preset strip and consume boundary wheel events.
  - *Done:* `overscroll-behavior: contain` is now on `.menu-popover` (which also covers `.rcs-rail-list`, since that element has class `popover menu-popover rcs-rail-list`), `.operator-suggestions` (both overrides inherit it), `.results`, `.search-tips-body`, `.calendar-body` (which also covers `.date-sheet-choices`), `.calendar-choices` and `.calendar-months`.
  - *Problem:* `.calendar-presets` only sets `overscroll-behavior-x: contain`. In the landscape sheet (`@media (max-height:500px) and (min-width:560px)`) it becomes a vertically scrolling `overflow:auto` grid, so its vertical scroll chains to the page. The desktop `wheel` handler in `DatePicker.presets()` only calls `preventDefault()` when `scrollLeft` actually changed, so a vertical wheel at either end of the strip still leaks. Impact lowered from HIGH because the main popovers are fixed.
  - *Fix:* Set `overscroll-behavior: contain` (both axes) on `.calendar-presets`. In the wheel handler, call `preventDefault()` whenever the strip is horizontally scrollable and the event is vertical-dominant, but skip it for `ctrlKey` (zoom).
  - *Files:* `src/chat/date-picker.ts`, `tests/dom/date-picker.test.cjs`
  - *Verify:* `node --test tests/dom/date-picker.test.cjs` (add a case for the boundary wheel and a CSS assertion for `.calendar-presets`)

- [x] **C03** `[HIGH]` Bound `nearestScroller()` to the room, drop `scrollIntoView` leaks and use `composedPath` in `nativeScroll`.
  - *Done:* `adapter.nearestScroller()` walks the composed parent chain and returns at the first `rs-timeline, rs-thread, <room selector>` boundary, otherwise `null`. `revealInScroller()` only sets `scrollTop` on that scroller, and there is no `scrollIntoView` fallback. No `scrollIntoView` remains anywhere in `src/chat`. The `from:` picker arrows now only move focus/`aria-selected` (`keyboard.ts`) with `preventScroll`. `nativeScroll` in `content/lifecycle.ts` uses `event.composedPath()` against `selectors.scroller`. Commit `890f5c3` (2026-12-04).
  - *Files:* `src/chat/adapter.ts`, `src/chat/content/lifecycle.ts`, `src/chat/unified-search/keyboard.ts`, `tests/dom/room-search-flow.test.cjs`

- [ ] **C04** `[MEDIUM]` Clear the stale `returnViewport` when the user scrolls the sidebar.
  - *Done:* The wheel bottom-pull guard mismatch is gone: `checkScrollLoad()` and the `wheel` listener both use `hasMore` then `maybeLoadOlderOnScroll()`, and the `hasUncertifiedHidden` concept no longer exists. `resume()` and `resetSearchPosition()` clear `returnViewport`.
  - *Problem:* `openChat()` and `openMessage()` set `this.returnViewport = this.captureViewport()`. In desktop or side-by-side layouts the sidebar is not suspended, so nothing clears it and the `scroll` listener never does. A later `suspend()` uses `this.returnViewport || {...}`, so it restores the old click position instead of where the user scrolled to.
  - *Fix:* Null `returnViewport` in the results `scroll` listener when the scroll is not programmatic, or capture it only when the sidebar is about to suspend.
  - *Files:* `src/chat/unified-search/navigation.ts`, `src/chat/unified-search/lifecycle.ts`, `src/chat/unified-search/controller.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: click a result, scroll, `suspend()`, `resume()`, assert the scrolled position is kept)

- [ ] **C05** `[HIGH]` Make the DatePicker adapt to resize/rotate, keep touch inertia, bound the month list and fix keyboard focus and tab stops.
  - *Problem:* All of it still holds in `date-picker.ts`. `sheetLayout()` is read only in `show()`; `place()` just clears styles when `this.sheet` is true, so a rotate or resize leaves the wrong presentation open. In `renderSheet()` the scroll listener changes `sheetFirst`/`sheetLast` and calls `render()`, which does `root.replaceChildren()` (kills touch momentum) and has no window cap (back to 2005, about 258 months). `dayKey()` crossing a month sets `this.view` and calls `focusDay()` with `preventScroll: true` and no `sheetJump` or scroll of the sheet list. `calendar()` sets `tabindex=0` on one day per rendered month, so the sheet has many tab stops (`focusDay()` only resets them after the first focus).
  - *Fix:* Re-evaluate `sheetLayout()` in `place()` and re-render on a mode change (keep draft and focus). Append and prepend month blocks incrementally with a sliding cap instead of `replaceChildren()`. After a cross-month `dayKey()`, scroll the focused day into `.calendar-months`. Give exactly one day in the picker `tabindex=0`.
  - *Files:* `src/chat/date-picker.ts`, `tests/dom/date-picker.test.cjs`
  - *Verify:* `node --test tests/dom/date-picker.test.cjs` (add: sheet to popover switch on a `matchMedia` change, a month-list size cap, a single `tabindex=0`)

- [ ] **C06** `[MEDIUM]` Re-measure smooth-scroll skipped heights when the container width changes.
  - *Done:* `Smooth.destroy()` now runs `clearBatch()` and `clearHandles()`, which `cancelAnimationFrame(this.frame)` and zero it. The module was also rewritten around an IntersectionObserver with `content-visibility` units, so the old `contain-intrinsic-size` cache is only set for units more than 2 screens away and is removed in `unwatch()`.
  - *Problem:* A unit skipped via `onIntersect()` keeps its stored `contain-intrinsic-size: auto <height>px` after the viewport width changes (floating chat resize, rotate). There is no `ResizeObserver` or width check, so the old height persists until the unit is revealed. The impact is small: skip only applies far from the viewport, and touch devices skip nothing.
  - *Fix:* On a debounced `window` or container width change, drop `data-rt-skip` and the stored size for skipped units (or compare widths in `onIntersect`) so the next intersect re-measures.
  - *Files:* `src/feeds/smooth-scroll.ts`, `tests/dom/smooth-scroll.test.cjs`
  - *Verify:* `node --test tests/dom/smooth-scroll.test.cjs`

## Phase 2 — Opening Rooms, Message Jumps, History & Backfill (CW2)

- [ ] **C07** `[CRITICAL]` Make `prepareNavigation()` register inactive rooms of every type and always run `fetchRoomEvent` for jumps.
  - *Problem:* `directory`/`conversations()` stores `metadata` in `env.knownRoomStates` after `delete metadata.chunk` and `delete metadata.timeline` (`room-records.ts`), so `cached?.chunk` in `prepareNavigation()` (`page-bridge/history.ts`) is never true and the cached path is dead. Non-direct rooms (group, modmail) return early. Direct rooms are re-fetched with hard-coded `type: 'direct'` in `getRoomList`, so `reddit_titled_direct` DMs hit "This conversation is no longer available". Deleted-user DMs with empty `participantIds` skip both steps. In `requests.ts` the jump only calls `fetchRoomEvent` if `getRoom(roomId)` exists after `prepareNavigation`, so cold rooms skip it.
  - *Fix:* Keep (or fetch on demand) the minimal room state/timeline needed for `storeInactiveRoom`. Pass the record's real channel type to `getRoomList` for `reddit_titled_direct`/group/modmail. Run `fetchRoomEvent` once the room is registered, including cold and deleted-user rooms.
  - *Files:* `src/chat/page-bridge/history.ts`, `src/chat/page-bridge/room-records.ts`, `src/chat/page-bridge/requests.ts`, `tests/dom/history.test.cjs` (no existing test mentions `storeInactiveRoom`; add one)
  - *Verify:* `node --test tests/dom/history.test.cjs` (new case: inactive group, titled-direct and deleted-user rooms opened and jumped to)

- [ ] **C08** `[HIGH]` Stamp `data-rcs-room-id` on `rs-room` and nav rows for accounts with no deleted contacts.
  - *Done:* `data-rcs-room-id` is in the `content/lifecycle.ts` MutationObserver `attributeFilter`. `RCSNativeLabels.update()` now sets `needsBinding` when an `rs-room`, `rs-rooms-nav-room` or `rs-room-list-item` lacks the attribute (commit `03b518f`, 2026-12-04).
  - *Problem:* Binding still goes only through `nativeBindings()` (`page-bridge/context.ts`), reached from `update()`. `update()` returns at `if (!people.size && !restoring)` before any `native-bindings` request, so accounts with zero deleted contacts never get the attribute. `native-identities.ts` still stamps no room id. `adapter.roomKey()` then falls back to header text or `location.pathname` (a `/room/<id>/event/<id>` URL), so `highlightMessage()` room matching can time out.
  - *Fix:* Stamp `data-rcs-room-id` in the native-identities host hook (or request `native-bindings` before the empty-people return), and make the `roomKey()` pathname fallback extract `<id>` from `/room/<id>/...`.
  - *Files:* `src/chat/native-labels.ts`, `src/chat/native-identities.ts`, `src/chat/adapter.ts`, `tests/dom/native-labels.test.cjs`
  - *Verify:* `node --test tests/dom/native-labels.test.cjs` (new case: zero contacts, `rs-room` gets the attribute and `roomKey` resolves)

- [ ] **C09** `[CRITICAL]` Treat migrated `legacyComplete` rooms as resumed from store so room search never wipes older saved messages.
  - *Done:* The v1 migration marks `legacyComplete` (never a verified span), and an overlapping head pass upgrades it to a bottomed span (`ingest.ts`, covered by `chat-store-v2.test.cjs`).
  - *Problem:* In `readTimeline()` (`page-bridge/history.ts`) `room.resumedFromStore = true` is set only when `persistedSpans` exist (`topSpan`). A legacy room has none, so page 1 hits `overlapLegacy`, finishes `complete: true` without `resumedFromStore`, and `content/navigation.ts` `ensureData()` calls `env.index.replace(room, records, ...)`. That drops older saved messages while reporting complete.
  - *Fix:* Set `room.resumedFromStore = true` when `room.persistedCoverage?.legacyComplete` is set (or seed a synthetic span), so the page-1 overlap goes through `upsert`.
  - *Files:* `src/chat/page-bridge/history.ts`, `src/chat/content/navigation.ts`, `tests/dom/history.test.cjs`, `tests/unit/chat-store-v2.test.cjs`
  - *Verify:* `node --test tests/dom/history.test.cjs` (new case: `legacyComplete` coverage, `historyMeta.resumedFromStore === true`, older records survive)

- [ ] **C10** `[MEDIUM]` Forward `wholeWord` and filter hidden rooms when a global-search jump highlights a message.
  - *Done:* `adapter.revealMessage()` returns `false` while the target height is 0, so `highlightMessage()` retries up to 40 times and no longer reveals before Lit renders. `revealInScroller(center)` aligns to the top when the message is taller than the scroller. The "Read more" rAF re-enters `revealMessage()` with `isCurrent`, which is checked first, so a stale jump cannot hijack scroll. `watchJumpScroll()` cancels the jump on wheel/touch/key input (commit `890f5c3`).
  - *Problem:* `UnifiedSearch.highlightMessage()` (`unified-search/navigation.ts`) selects rooms by `roomKey(room) === record.roomId` without `adapter.visible(room)`, so it can target a hidden or background room. It calls `revealMessage(target, query, {}, isCurrent)` with `{}`, so the highlight ignores `wholeWord` (the in-room `jump()` in `content/navigation.ts` does pass `queryOptions`). No re-check after post-hydration layout settles.
  - *Fix:* Filter candidate rooms with `adapter.visible(room)`, pass `{ wholeWord: this.wholeWord }` (or the query options), and optionally re-verify the position once after hydration.
  - *Files:* `src/chat/unified-search/navigation.ts`, `src/chat/adapter.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (new: jump with `wholeWord` highlights whole words only; hidden duplicate room ignored)

- [ ] **C11** `[MEDIUM]` Keep room-search jump failures visible and handle a same-route re-jump after virtualization.
  - *Done:* Both controllers now have `cancelJump()` that bumps `navigationGeneration`, cancels `jumpTask` and `jumpRetry`, and clears `navigationNotice`. It is called from `openChat`, `openMessage`, `dismissSearch`, `resetSearchPosition` (scope/query/filter change), `data.ts` clear/invalidate, and room `close`. `highlightMessage`/`jump` gate on `nav === navigationGeneration`. The room `jump()` short-circuits straight to `reveal()` when `target()` is already mounted. The retry timeout sets the failure notice.
  - *Problem:* Room search `jump()` (`content/navigation.ts`) calls `this.dismiss()` before `reveal()` finishes, hiding the panel that holds `status.textContent`, so a final "Message could not be displayed" is not seen (`showResults()` only cancels the jump). A re-jump to the same `/room/<id>/event/<id>` route after the timeline virtualized the event away can still no-op: `requests.ts` skips `fetchRoomEvent` when `nativeEventLoaded()` is true and `history.navigate(route)` gets an identical route.
  - *Fix:* Dismiss only after `reveal()` succeeds (or surface the failure outside the dismissed panel). For the same-route case, force a fresh navigate (for example navigate to the room route first, or nudge the route) when the event is in the model but not mounted.
  - *Files:* `src/chat/content/navigation.ts`, `src/chat/page-bridge/requests.ts`, `tests/dom/room-search-flow.test.cjs`
  - *Verify:* `node --test tests/dom/room-search-flow.test.cjs`

- [ ] **C12** `[HIGH]` Clear `room.inaccessible` when a chat request becomes accessible.
  - *Problem:* Backfill marks a room `inaccessible` on HTTP 403/404 via `mark-inaccessible` (`page-bridge/backfill.ts` to `message-store/room-state.ts`). `inaccessible` is only ever set to `null` when a room record is created (`ingest.ts`, `room-state.ts`); no ingest of live or sync events, join, or successful read clears it. `computeMainProgress()` returns `done` for inaccessible rooms and `coverage.complete` is forced false, so an accepted request stays excluded and reported as "couldn't be searched" forever.
  - *Fix:* Clear `inaccessible` in the ingest path when a successful history/native event arrives for the room (or membership becomes `join`), and drop the in-memory `st.inaccessible` flag on the next plan so the room is re-included.
  - *Files:* `src/chat/message-store/ingest.ts`, `src/chat/message-store/room-state.ts`, `src/chat/page-bridge/backfill.ts`, `tests/unit/chat-store-v2.test.cjs`, `tests/dom/global-backfill.test.cjs`
  - *Verify:* `node --test tests/dom/global-backfill.test.cjs` (new: 403, then accepted and ingested, room searched again, `inaccessibleCount` back to 0)

- [ ] **C13** `[HIGH]` Compute global `coverage.complete` over all eligible rooms, not only matched rooms.
  - *Done:* The UI hides `Partial history` only if the backfill state is `complete`/`window-complete` with no inaccessible or unreadable rooms (`controls.ts`), and while backfill is `running`/`paused` it shows a `+` mark; this limits user-visible exposure.
  - *Problem:* The store still sets `coverage.complete` from matched rooms only: `stored-search.ts` (`matchedRooms ... every(coverage.complete)`) and `message-store/search.ts` (`roomOrdCounts`/`counts` loop). `saved-search.ts` stores that as `savedComplete`, and `controls.ts` hides the note when `savedComplete` is true and no backfill state exists (idle, `other-tab`, error). A query whose few matching rooms are complete is labelled complete although other rooms are unscanned.
  - *Fix:* Compute global coverage over all eligible rooms in the account projection (for example `acc.stats.completeRooms === acc.stats.rooms` plus no inaccessible/unknown rooms), and keep matched-only completeness separate.
  - *Files:* `src/chat/message-store/stored-search.ts`, `src/chat/message-store/search.ts`, `src/chat/unified-search/saved-search.ts`, `src/chat/unified-search/controls.ts`, `tests/dom/message-cache.test.cjs`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/message-cache.test.cjs` (new: one complete matching room plus one incomplete room, `coverage.complete === false`)

- [ ] **C14** `[MEDIUM]` Return stored redaction markers from the saved room read so the room index drops messages redacted elsewhere.
  - *Done:* The live path works. Native events publish `redacted: [...room.removed]` in `rcs-history-changed` (`page-bridge/native-events.ts`), and the handler in `content/lifecycle.ts` calls `index.upsert(..., { redacted })`, which deletes the ids (`search-core.ts`). `HistoryStore.accept()` and `project()` skip removed ids. The store drops redacted messages at ingest (`ingest.ts`), and `releaseSaved()` only removes `authoritative === 'saved'` records. Test: `history.test.cjs` "native messages, edits, and redactions...".
  - *Problem:* `RCSMessages.room()` results never carry a `redacted` list (`CacheCallReply.redacted` is declared but nothing fills it), so `readSavedRoom()` passes `result.redacted || []`. A DOM-seen or in-tab record whose message was redacted in another tab or while the room was closed stays in the index until a native history event arrives.
  - *Fix:* Have the store `room` read return ids of known-redacted events (tombstones) so `index.upsert(..., { redacted })` removes them; clear DOM-seen provenance on those ids.
  - *Files:* `src/chat/message-store/readback.ts`, `src/chat/message-store/stored-search.ts`, `src/chat/content/saved-search.ts`, `tests/dom/history.test.cjs`
  - *Verify:* `node --test tests/dom/history.test.cjs`

- [ ] **C15** `[HIGH]` Fail backfill on malformed `/rooms` scans, show a distinct error state, retry `other-tab`, and release leases when a tab closes.
  - *Done:* The only caller of the `backfill` request is `syncBackfill()`, and `backfill()` always acquires the lease first, so "unleased concurrent backfill" is gone. The lease renews every 25 s with a 90 s expiry. A thrown backfill error now sets `state: 'paused', reason: 'error'` (distinct reason, not yet shown).
  - *Problem:* (1) The freshness scan in `page-bridge/backfill.ts` does `if (!Array.isArray(data?.rooms)) break;`, skips non-string `room_id`, and ends on a bad cursor, then sets `headsChecked = true` and stores the roster, so a malformed or stalled `/rooms` response can finish as `complete` ("All chats searched"); `conversations()` in `room-records.ts` throws in the same cases. (2) `maybeLoadOlderOnScroll()` returns while `state === 'other-tab'` and nothing retries after the other tab's lease ends. (3) `controls.ts` does not render `reason: 'error'` differently from an ordinary pause. (4) `cache-broker.ts` has no `pagehide` release or `tabs.onRemoved` handling, so closed or bfcached tabs hold the lease for up to 90 s.
  - *Fix:* Throw (same messages as `conversations()`) on a non-array `rooms`, invalid `room_id`, invalid or non-advancing cursor, and report a partial state. Schedule a re-acquire for `other-tab` (timer or lease-release broadcast). Show an error label for `reason: 'error'`. Release the lease on `pagehide` (not persisted) and on `chrome.tabs.onRemoved` for the holder tab, and shorten expiry.
  - *Files:* `src/chat/page-bridge/backfill.ts`, `src/chat/unified-search/backfill.ts`, `src/chat/unified-search/controls.ts`, `src/worker/cache-broker.ts`, `tests/dom/global-backfill.test.cjs`
  - *Verify:* `node --test tests/dom/global-backfill.test.cjs` (new cases: malformed `/rooms`, `other-tab` retry, lease release)

- [ ] **C16** `[MEDIUM]` Route the empty and loading decisions through `activeBackfillState()` and re-render on `stopBackfill()`.
  - *Done:* `holdingEmpty()` keeps an empty state during refreshes when it was shown while checking (`1bc7f85`, 2026-11-23). Commit-level test "no skeleton flash" exists in `unified-extension-ui.test.cjs`.
  - *Problem:* `result-rows.ts` computes `checkingCache` from raw `this.backfillState?.state === 'running'`/`this.importing`, not `activeBackfillState()` (a stale state from a different query can show "No saved matches yet"/"No matches yet"). `holdingEmpty()` only works when `emptyShownFor` was set while checking, so a settled zero-result query can still flash the skeleton on each live message refresh. `stopBackfill()` calls `updateControls()` but never `makeItems()`/`renderWindow()`, leaving the footer stale.
  - *Fix:* Use `activeBackfillState()?.bs` for `checkingCache` and the empty copy. Hold any settled empty/result view during background refreshes (set the hold key for settled empties too). Re-render items from `stopBackfill()`.
  - *Files:* `src/chat/unified-search/result-rows.ts`, `src/chat/unified-search/result-window.ts`, `src/chat/unified-search/backfill.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs`

- [ ] **C17** `[MEDIUM]` Require the original sender on `m.replace` edits in the in-room `HistoryStore`.
  - *Done:* Redacting an edit now reverts: `project()` skips edit candidates in `room.removed` or with `unsigned.redacted_because` and falls back to the earlier edit or original body.
  - *Problem:* `accept()` stores any `m.replace` in `room.edits` and `project()` picks the newest, with no check that `edit.sender === original.sender`, so a forged cross-sender edit rewrites a message.
  - *Fix:* In `project()` (the original event is known there) ignore edit candidates whose `sender` differs from `event.sender`.
  - *Files:* `src/chat/history-store.ts`, `tests/dom/history.test.cjs`
  - *Verify:* `node --test tests/dom/history.test.cjs` (new: forged edit from another sender ignored)

- [ ] **C18** `[MEDIUM]` Re-check `pending` after the drain finishes so a batch enqueued in the handoff window is not stranded.
  - *Problem:* In `message-cache-queue.ts`, `schedule()` returns `env.queue` while `env.draining` is true. `draining` is cleared in `.finally()` after `drain()` has already left its `while (env.pending.length)` loop, so an `enqueue()` in that window gets no new drain and sits in `pending` until the next unrelated write.
  - *Fix:* In the `finally`, after `env.draining = false`, call `schedule()` again if `env.pending.length > 0`.
  - *Files:* `src/chat/message-cache-queue.ts`, `tests/dom/message-cache.test.cjs`
  - *Verify:* `node --test tests/dom/message-cache.test.cjs` (new: enqueue between drain exit and the finally)

- [x] **C19** `[MEDIUM]` Never assert `complete` after a failed `readSavedRoom()` and re-query on mid-read typing.
  - *Done:* In `readSavedRoom()` (`content/saved-search.ts`) the `catch` resets `roomSavedKey`, records `roomDiskFailure`, and, if the room was already released, sets `this.complete = false`, clears `dateCompleteKey` and removes the room from `completeRooms`. The `finally` re-runs `readSavedRoom()` when `roomQueryKey()` changed during the read, or `queueRoomRead()` when `roomSavedKey` is stale (`refreshAgain`). Commit `1cdef92` (2026-12-05).
  - *Files:* `src/chat/content/saved-search.ts`, `src/chat/content/navigation.ts`, `tests/dom/room-search-flow.test.cjs`

## Phase 3 — Search UI, Filter Rail, Popovers, Focus & Keys (CW3)

- [ ] **C20** `[CRITICAL]` Make the Room Search `+N` popover placement safe when the rail sits directly in a ShadowRoot.
  - *Problem:* `place()` in `src/chat/chat-filter-rail.ts` does `(pop.offsetParent || pop.parentNode) as Element` and calls `getBoundingClientRect()` on it. In Room Search the rail is a direct child of the shadow root (`src/chat/content/control.ts` appends `appliedFilters` to `shadow`), so whenever `offsetParent` is null the fallback is a `ShadowRoot` and the call throws. `toggleList` appends and places `pop` before it registers `openList` or the close listeners, so a throw leaves an unclosable popover. Whether Chrome returns a null `offsetParent` for this absolutely positioned popover in practice was not measured here. The existing test mounts the rail inside a `div.bar`, so it never covers this case.
  - *Fix:* Resolve the frame as `offsetParent`, else the parent if it is an `Element`, else `getRootNode().host`, falling back to the viewport. Wrap placement in try/catch that removes `pop`, or register `openList` and the listeners first.
  - *Files:* `src/chat/chat-filter-rail.ts`, `src/chat/content/control.ts`, `tests/dom/chat-filter-rail.test.cjs`
  - *Verify:* `node --test tests/dom/chat-filter-rail.test.cjs` (add a case with the rail as a direct child of the shadow root and `offsetParent` stubbed to null)

- [ ] **C21** `[MEDIUM]` Close an open `+N` list when `layout()` detaches its anchor chip.
  - *Done:* `RCSFilterRail.release(rail)` closes the open list, cancels the frame and disconnects the `ResizeObserver`. It is called from `UnifiedSearch.suspend`, `dismissSearch` and `destroy` (`src/chat/unified-search/lifecycle.ts`, `data.ts`), from `src/chat/unified-search/room-tools.ts` (`tools.destroy`), and from `SearchControl.close` in `src/chat/content/control-layout.ts`. `fit()` also releases a disconnected or hidden rail. Impact lowered from HIGH.
  - *Problem:* `layout()` still removes `.rcs-rail-more` on every resize or refit without closing `openList`. The popover or sheet then stays open with a detached anchor and a stale `aria-expanded`. Opening a filter menu or switching scope does not close the list either.
  - *Fix:* In `layout()`, call `closeList()` when `openList.anchor` is the chip being removed. Close the list from `showMenu` and `setScope`.
  - *Files:* `src/chat/chat-filter-rail.ts`, `src/chat/unified-search/menus.ts`, `tests/dom/chat-filter-rail.test.cjs`
  - *Verify:* `node --test tests/dom/chat-filter-rail.test.cjs` (add: refit while the list is open closes it)

- [ ] **C22** `[HIGH]` Make global-search `Escape` close only the topmost overlay (the `from:` picker or an open date picker).
  - *Done:* The room-search part is fixed: `onKey` in `src/chat/unified-search/keyboard.ts` sets `senderPickerDismissed = true` on `Escape` with a value picker open. The `+N` popover has its own capturing `Escape` handler that stops propagation and refocuses the chip. A filter popover or section uses `dismissFilterLayer`, and suggestions use `dismissSuggestions`, both before search dismissal.
  - *Problem:* In the global (non-`roomOnly`) branch, `if (event.key === 'Escape' && !this.roomOnly) dismissSearch()` runs before the `valuePicker()` and `datePicker.open` checks further down. `Escape` with the `from:` picker open, or with a date picker open while focus is in the input, therefore dismisses the whole search.
  - *Fix:* In `onKey`, move the global dismiss below the `valuePicker()` and `datePicker?.open` checks, or add those two as earlier layered cases.
  - *Files:* `src/chat/unified-search/keyboard.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: `Escape` with the `from:` picker open keeps the search open and hides only the picker)

- [x] **C23** `[HIGH]` Keep the `/` shortcut out of Reddit's composer and modified keys.
  - *Done:* `shortcutHandler` in `src/chat/unified-search/controller.ts` returns for `ctrlKey`, `metaKey` and `altKey`. It walks `event.composedPath()` and bails on any node matching `input,textarea,select,[contenteditable]:not([contenteditable="false"])`. That covers `contenteditable=""`, `plaintext-only` and child `<p>`/`<span>` through the ancestor. The one gap against the old fix text is `[role="textbox"]`, which is minor. Commit not identified (the logic predates the TypeScript move).
  - *Files:* `src/chat/unified-search/controller.ts`, `tests/dom/unified-extension-ui*.test.cjs`

- [ ] **C24** `[HIGH]` Stop the outside-menu guard from swallowing input focus and toolbar-toggle handoffs, and tighten touch click suppression.
  - *Problem:* `blockOutsideMenuActivation` in `src/chat/unified-search/helpers.ts` calls `preventDefault()` and `stopImmediatePropagation()` on any `pointerdown` outside the popover or date picker, so a first click on the search input or a sibling toolbar toggle only dismisses the menu. Its follow-up `click` suppression only applies within 3 px and 900 ms, so touch jitter beyond 3 px lets the click fall through to the row underneath. Whether `preventDefault` on `pointerdown` actually blocks focus in Chrome was not re-measured.
  - *Fix:* Do not consume the event when the path includes the input or a toolbar toggle (dismiss only). Suppress the matching `click` by `pointerId` or timestamp instead of a 3 px slop.
  - *Files:* `src/chat/unified-search/helpers.ts`, `src/chat/unified-search/controller.ts`, `src/chat/unified-search/room-tools.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: pointerdown on the input with a menu open focuses it; a 6 px-jitter tap does not activate the row beneath)

- [ ] **C25** `[MEDIUM]` Skip the hidden Reset button in menu arrow cycling, and make `Enter` on a recent-search remove button delete the entry.
  - *Problem:* `buildFilters` in `src/chat/unified-search/filters.ts` hides Reset in Search Tips (`reset.hidden = true`), but the `ArrowUp`/`ArrowDown` cycling in `keyboard.ts` and `room-tools.ts` uses `button:not(:disabled)`, so it still lands on the `display:none` button and `focus()` does nothing (a trap). In `onKey`, `Enter` on the recent-row `×` (inside results) is `preventDefault`ed and runs the active recent item (`this.input.value = item.query; invalidate()`), so the search runs and the entry is not removed.
  - *Fix:* Cycle over `button:not(:disabled):not([hidden])`. In the `Enter` branch, let a `button` target inside results act natively (return early when `event.target` is a button other than the input).
  - *Files:* `src/chat/unified-search/keyboard.ts`, `src/chat/unified-search/room-tools.ts`, `src/chat/unified-search/result-rows.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: Tips arrow cycling never selects a hidden button; `Enter` on a recent `×` removes it without searching)

## Phase 4 — Startup, Lifecycle, Accounts, Identities & Opt-Out (CW4)

- [ ] **C26** `[HIGH]` Reset the directory store's owner state when the account changes in place.
  - *Done:* `rcs-directory-changed` now reaches listeners with an `accountChanged` flag in `src/chat/directory-store.ts`. It also cancels the in-flight job. `installContentListeners` in `src/chat/content/lifecycle.ts` then calls `clearRetainedLists`, clears `env.directory`, the index and the native labels, resets each control and re-runs `ensureData`. The `storage.onChanged` listener is keyed to `'rcs-directory-v2:' + currentOwner`. `setOwner` resets `sort`, `dates`, `queryState` and the type filters. Impact lowered from CRITICAL.
  - *Problem:* The `rcs-directory-changed` handler never updates `currentOwner`, `startup` or `classifySent`. `currentOwner` only moves when a later `run()` or `restoreStartup()` finishes. Until then `RCSDirectory.getOwner()` is the old owner, the storage listener watches the old key, and the `UnifiedSearch` onChange branch (`getOwner() !== value.owner`) re-clears `input`, `query` and `resetSaved()` on every event for the new owner. The clears only stop once a load completes.
  - *Fix:* On `accountChanged`, set `currentOwner = value.owner`, `classifySent.clear()` and `startup = { pending: false, owner: '', entry: null }` before notifying listeners. In `src/chat/unified-search/controller.ts`, make the wipe fire once per owner transition, comparing against `this.owner` only.
  - *Files:* `src/chat/directory-store.ts`, `src/chat/unified-search/controller.ts`, `tests/dom/directory.test.cjs`, `tests/dom/chat-account-state.test.cjs`
  - *Verify:* `node --test tests/dom/directory.test.cjs` (add: `accountChanged` updates `getOwner()` and later ingest events do not wipe the query)

- [ ] **C27** `[CRITICAL]` Serialize the cross-tab `emptyCache()` and stop the ownership timers from losing `confirm()` work.
  - *Problem:* `beforeStart` in `src/chat/chat-ownership.ts` empties `reddit-chat-store` whenever `rt-chat-cache-owner` differs from the starting account. `LAST` is only written after the clear finishes, and there is no cross-tab lock (`navigator.locks` is unused). Two tabs that start before either finishes can both clear, and the slower `emptyCache()` can wipe what the first tab's Reddit client has already downloaded. Separately, `saveSoon` and `confirm` share single `saveTimer` and `releaseTimer` slots whose callbacks check `book === current`. When the account changes inside the 400-500 ms window, the old callback is dropped and the new book's save or `rcs-chat-rooms-confirmed` is skipped.
  - *Fix:* Wrap the clear in `navigator.locks.request('rcs-chat-cache-clear')` and re-read `LAST` inside the lock. Key the timers per book, or flush or cancel them when `bookOf` swaps books.
  - *Files:* `src/chat/chat-ownership.ts`, `tests/dom/chat-ownership.test.cjs`
  - *Verify:* `node --test tests/dom/chat-ownership.test.cjs` (add: two concurrent `beforeStart` calls clear once; a book swap inside `RELEASE_MS` still emits `rcs-chat-rooms-confirmed`)

- [ ] **C28** `[MEDIUM]` Check the token owner in `liveClient()` / `identity-context`, and reset the remaining filters on owner change.
  - *Done:* `setOwner` (`src/chat/unified-search/saved-search.ts`) resets `tabStates`, `chatType`, `filter`, `sort`, `queryState` and `dates` on an owner change. `clearRetainedLists` destroys suspended or retained lists on `accountChanged`, so no stale instance survives. `foreign()` is enforced in `protocol.ts`, `cache-events.ts` and `owns`/`confirm`.
  - *Problem:* `liveClient()` in `src/chat/page-bridge/context.ts` only checks that `getUserId()` equals the watched owner. The `identity-context` quick path in `requests.ts` returns it without `RCSChatOwnership.foreign()`, so a tab left on the old account that was handed the new account's token still answers with the old owner. `setOwner` also leaves `from` and `wholeWord` set.
  - *Fix:* Make `liveClient()` return null when `RCSChatOwnership.foreign(client)`. Reset `this.from = 'all'` and `this.wholeWord = false` in `setOwner`.
  - *Files:* `src/chat/page-bridge/context.ts`, `src/chat/page-bridge/requests.ts`, `src/chat/unified-search/saved-search.ts`, `tests/dom/chat-account-state.test.cjs`
  - *Verify:* `node --test tests/dom/chat-account-state.test.cjs` (add: foreign token makes `identity-context` take the slow path; `setOwner` clears `from`)

- [ ] **C29** `[MEDIUM]` Wait for shared reads in `_erase()` and bound `deleteDatabase` with `onblocked`.
  - *Done:* The per-owner `_lock` serializes `clear`. `clear` marks the account `deleting` first, so an interrupted erase is finished by `_resolve`. `_read` re-routes if `routes` changed while it waited. `Store` closes on `onversionchange` (`src/chat/message-store.ts`), and `_deleteOwn` closes the store before deleting. Impact lowered from HIGH.
  - *Problem:* `_deleteDatabase` (`src/chat/message-accounts/registry.ts`) has no `onblocked` handler or timeout, so a connection that never closes hangs `clear`. `_erase` (`src/chat/message-accounts/delete.ts`) calls `_removeSharedRows` without `await this._sharedReadsDone(owner)`, although the copy path does await it. `_resolve` can also run `_erase` for a `deleting` entry outside the owner lock, concurrently with `clear`.
  - *Fix:* Add `task.onblocked` (reject after a bounded wait). Await `_sharedReadsDone(owner)` at the top of `_erase`. Run the `deleting` branch of `_resolve` under `_lock(owner)`.
  - *Files:* `src/chat/message-accounts/registry.ts`, `src/chat/message-accounts/delete.ts`, `tests/unit/message-accounts.test.cjs`
  - *Verify:* `node --test tests/unit/message-accounts.test.cjs` (add: `clear` during an in-flight shared read waits for it; a blocked delete rejects)

- [ ] **C30** `[HIGH]` Stop `chatRoots()` caching a stale result until the next animation frame.
  - *Problem:* `chatRoots()` in `src/chat/adapter.ts` stores `cachedRoots` and clears it only in a `requestAnimationFrame` callback (`setTimeout` only if rAF is missing). An empty `[]` is truthy, so it is returned as the cache. Before first paint (`chat-startup.ts` `discover`), in `scheduleNavigation` pre-paint remounts, and in background tabs where rAF is paused, the cache can stay stale.
  - *Fix:* Expire the cache with `queueMicrotask`, or clear it from mutation and navigation callbacks. Bypass the cache when `document.hidden` or when the cached result is empty.
  - *Files:* `src/chat/adapter.ts`, `tests/dom/chat-startup.test.cjs`, `tests/dom/chat-startup-hold.test.cjs`
  - *Verify:* `node --test tests/dom/chat-startup.test.cjs` (add: two `chatRoots()` calls across a DOM mutation with rAF stubbed never fires; the second sees the new root)

- [ ] **C31** `[MEDIUM]` Keep the startup hold from revealing an empty list after 300 ms.
  - *Done:* The re-arm half of the old finding no longer applies. `check()` in `src/chat/chat-startup.ts` sets `used = true` on first arm and returns immediately afterwards, so the shimmer never re-arms minutes later. The hold is bounded by a 4500 ms deadline, and `visibilitychange` and `pagehide` release it. Impact lowered from HIGH.
  - *Problem:* `sample()` releases once the visible row order has been stable for 300 ms and `values.every(...)` holds. With zero rows (`values` empty) that is vacuously true, so a cold sync or cache clear reveals an empty list at about 300 ms and then pops in.
  - *Fix:* Require at least one row before the 300 ms release path. Keep the 4500 ms deadline as the bound.
  - *Files:* `src/chat/chat-startup.ts`, `tests/dom/chat-startup-hold.test.cjs`
  - *Verify:* `node --test tests/dom/chat-startup-hold.test.cjs` (add: an empty list stays held past 300 ms and releases at the deadline)

- [ ] **C32** `[HIGH]` Re-mount the in-room search trigger when the room header is replaced or hydrates late.
  - *Problem:* The `SearchControl` constructor in `src/chat/content/control.ts` builds `triggerHost` once, only if a header exists at construction time. Nothing checks `triggerHost.isConnected` afterwards (`sync` in `control-layout.ts` only re-inserts `host`). If Lit replaces the header, the trigger is detached while `toggle.hidden` and `host.hidden` stay true, so the in-room search button is gone until the room is re-entered. If the header is absent at construction, only the fallback toggle exists and it never upgrades to the trigger.
  - *Fix:* In `sync()` for `kind === 'messages'`, find the current header; if `triggerHost` is missing or disconnected, re-prepend it into the header actions. Build the trigger lazily when the header first appears.
  - *Files:* `src/chat/content/control.ts`, `src/chat/content/control-layout.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: replacing the room header re-attaches `[data-rcs-ui=message-trigger]`)

- [ ] **C33** `[MEDIUM]` Reset the room-scoped filter state on room switch and close.
  - *Done:* `releaseSavedRoom(this)` runs in `sync()` before `this.room` is reassigned, so it releases the departing room. `close()` releases the room being closed and clears `queryState`, the date picker and `dates`. The wrong-room-release half is fixed. Impact lowered from HIGH.
  - *Problem:* `tools.from`, `tools.sort`, `tools.wholeWord`, `control.queryOptions` and the closure `previousQuery` (`src/chat/unified-search/room-tools.ts`) are not reset by `SearchControl.close` or by the room-change branch of `sync()`. A `From:` filter or sort chosen in one room still applies in the next. A repeated identical query also skips `ensureData()` because `previousQuery` still matches.
  - *Fix:* Expose `tools.resetRoomState()` that sets `from = 'all'`, `sort = 'newest'`, `wholeWord = false`, `queryOptions = undefined`, `previousQuery = ''` and `senderPickerDismissed = false`. Call it from `close()` and the room-change branch.
  - *Files:* `src/chat/unified-search/room-tools.ts`, `src/chat/content/control-layout.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: a `from:` filter set in room A is gone after switching to room B)

- [ ] **C34** `[HIGH]` Verify that the identity read for a deleted member comes from that member's own state event.
  - *Problem:* `stateIdentity` in `src/chat/native-identities.ts` takes the name and avatar from `room.currentState.getStateEvents('m.room.member', id)` plus `getUnsigned()['m.relations']['com.reddit.profile']`. It keys by `state_key`, so the original "wrong sender" wording is only partly right as written. It never checks `event.getSender() === id`, however. For invite, kick or ban events, where the actor differs from the target, nothing proves the unsigned profile describes the target and not the actor. This needs one live capture of such an event to confirm. Not changed since the audit.
  - *Fix:* Accept the unsigned profile only when `event.getSender() === id`. Otherwise use `content.displayname` alone, or skip the event. Add a fixture-based test with an invite/ban event whose sender differs.
  - *Files:* `src/chat/native-identities.ts`, `tests/dom/chat-deleted-account.test.cjs`
  - *Verify:* `node --test tests/dom/chat-deleted-account.test.cjs` (add: membership event with `sender !== state_key` never yields the sender's name)

- [ ] **C35** `[HIGH]` Make `chatSearch: false` stop the native-identities hooks and the page-bridge classifier.
  - *Done:* `setChatEnabled` in `src/chat/content/lifecycle.ts` calls `RCSDirectory.setEnabled(false)`, which cancels the in-flight load, clears `classifySent`, stops new `classify()` requests and dispatches `rcs-native-identities-clear`. It also calls `RCSChatStartup.stop()` and `teardownChatUI`, which runs `RCSNativeLabels.clear()`. `clear()` in `native-identities.ts` restores the hooked methods.
  - *Problem:* `native-identities.ts` has no enabled flag. Its `customElements.define` patch and each `connectedCallback` still call `bindHost()`, which re-installs the `getDisplayName`/`getAvatar` hooks after opt-out. Those hooks can still rewrite placeholders via `stateIdentity`. Nothing tells the page world to stop. A `classify-accounts` queue already accepted by `src/chat/page-bridge/classify.ts` keeps issuing hover-card `fetch()` calls (`env.classifier.wanted` is only cleared on owner change or after four rate-limit strikes), and the Matrix capture listeners (`watchDirectory`) stay attached.
  - *Fix:* Add `enabled` to `RCSNativeIdentities`, which `bindHost` and the hooks check, and set it from the `clear`/`start` events. Add a page-world `rcs-chat-disabled` signal that clears `env.classifier.wanted` and calls `detachNativeClient()`.
  - *Files:* `src/chat/native-identities.ts`, `src/chat/page-bridge/classify.ts`, `src/chat/page-bridge/directory.ts`, `src/chat/directory-store.ts`, `tests/dom/chat-deleted-account.test.cjs`, `tests/dom/directory.test.cjs`
  - *Verify:* `node --test tests/dom/chat-deleted-account.test.cjs` (add: after `rcs-native-identities-clear` with chat disabled, a new `connectedCallback` installs no hook)

- [ ] **C36** `[MEDIUM]` Queue one trailing rerun when `RCSNativeLabels.update` arrives during an in-flight pass.
  - *Done:* `clear()` runs only `if (wasActive)`, so the no-deleted-contacts storm is gone (`update` in `src/chat/native-labels.ts`). The `aria-description` leak is closed: `setAttribute` records the original value and `restoreScope` restores or removes it whenever a scope's person changes or is unbound.
  - *Problem:* `update()` returns immediately when `inFlight` is set, so a directory or mutation change that arrives mid-pass is not queued. It is only picked up by a later scheduled refresh.
  - *Fix:* Set `refreshAll = true` (or a `rerun` flag) when `update` is called while `inFlight`, and re-run once in the `finally`.
  - *Files:* `src/chat/native-labels.ts`, `tests/dom/native-labels.test.cjs`
  - *Verify:* `node --test tests/dom/native-labels.test.cjs` (add: an update during an in-flight pass triggers exactly one trailing pass)

- [ ] **C37** `[MEDIUM]` Finish the suspend/resume cleanup for minimized, drawer and mobile-Back transitions.
  - *Done:* `suspend()` in `src/chat/unified-search/lifecycle.ts` now closes the menu, suggestions, date picker and filter rail, releases the result window, and clears the query and capture timers. `resume()` re-syncs and reloads dirty summaries and saved results. `loadSummaries` returns when `suspended` and re-checks `destroyed` after the await. `teardownChatUI` clears `openListRequested`.
  - *Problem:* `suspend()` does not call `stopBackfill`, so a `backfillTask` keeps running. It also leaves `previewTimer` running (`clearPreviews` is only called from `destroy` and `resetSaved`). Retained lists are not in `env.controls`, so `rcs-conversation-activity` and directory renders skip them until `resume()`. The minimized search button sets `openListRequested` with no timeout, and `list.open()` does not check `suspended`. `loadSummaries` has no early `destroyed` return, so its `finally` still calls `updateControls` and `scheduleSavedRefresh`. The `scopeBar` debounce overflow and the `320px` short-drawer fallback were not re-checked.
  - *Fix:* In `suspend()`, call `stopBackfill(false)` and clear `previewTimer`. Add `if (this.destroyed) return` at the top of `loadSummaries` and its `finally`. Time-box `openListRequested`, and make the minimized open wait for `resume()`.
  - *Files:* `src/chat/unified-search/lifecycle.ts`, `src/chat/unified-search/saved-search.ts`, `src/chat/content/lifecycle.ts`, `tests/dom/unified-extension-ui*.test.cjs`
  - *Verify:* `node --test tests/dom/unified-extension-ui*.test.cjs` (add: after `suspend()` no backfill task or preview timer remains)

- [ ] **C38** `[MEDIUM]` Stop the startup shimmer arming before `chatSearch: false` is known.
  - *Done:* The `fasterChatSync` half no longer uses a fixed poll window. `src/chat/chat-cache-read.ts` wraps `rs-matrix-client.startSync`, applies `FAST_POLL_MS` in `startClient` and per host, and uses the `rcs-chat-sync-ready` / `rcs-chat-sync-settings` handshake so a late setting is still applied.
  - *Problem:* `chat-startup.ts` arms the hold from `queueMicrotask(wake)` before the async `getSettings()` resolves. For opted-out users the shimmer can show briefly until `stop()` runs on the response. A `startClient` call that happens before the setting arrives still uses the default poll timeout, which is minor.
  - *Fix:* Do not arm the hold until `getSettings()` has resolved (or a synchronous opt-out hint says enabled). Stay conservative and arm when settings are unavailable.
  - *Files:* `src/chat/chat-startup.ts`, `tests/dom/chat-startup-hold.test.cjs`
  - *Verify:* `node --test tests/dom/chat-startup-hold.test.cjs` (add: with `chatSearch: false` in the settings response, no `[data-rcs-ui=startup]` host is ever inserted)

## Phase 5 — Verification

- [ ] **C39** Run the verification gate across every chat layout.
  - *Problem:* Each fix adds its own regression test, but the layouts interact (floating drawer over the Reddit feed, minimized chat, phone sheet), so the end state needs one combined pass.
  - *Fix:* Run the full suite and package checks, update the chat specs and `docs/guides/interaction-lifecycle-contract.md` in the implementing commits, then do read-only live checks on desktop full-screen, floating, minimized and `--phone`: extension lists, popovers and the date picker never scroll the room or host feed; global and room search open active, inactive and cold rooms and highlight the target on the first try (including tall messages and re-jumps); the `+N` chip opens and closes with no console errors; `/` types normally in the composer; `Escape` peels one overlay at a time.
  - *Files:* `tests/`, `docs/specs/chat-scroll-spec.md`, `docs/specs/chat-startup-spec.md`, `docs/specs/chat-history-search-spec.md`, `docs/guides/interaction-lifecycle-contract.md`
  - *Verify:* `npm run check && npm run test:quiet && npm run verify:package && npm run verify:firefox`, then `node scripts/live/browser.mjs` (read-only).

---

## Open Decisions / Risks

- **C15** probably splits in two: (a) page-bridge `/rooms` scan validation and error state; (b) `other-tab` retry plus lease release in `src/worker/cache-broker.ts`.
- **C34** may already be correct; decide after one live capture whether it stays open or is retired.
- **C06** is about the feed module `src/feeds/smooth-scroll.ts`, which was rewritten after the audit. It may move to the performance plan.
- **Test gaps:** no test covers `storeInactiveRoom` or `prepareNavigation` (C07); `tests/dom/chat-filter-rail.test.cjs` mounts the rail inside a `div`, never as a direct shadow-root child (C20).
- **New, minor:** suggestion option navigation in `src/chat/unified-search/keyboard.ts` no longer scrolls the list, so a long suggestion list may not keep the active option in view (found during the C03 check).
