# Resource-handling audit — complete findings register (2026-12-04)

One class of defect, audited across the whole extension: **work or memory that grows with the page,
the session, or user activity and is never bounded or released.**

- Commit: `ea83590` (branch `main`)
- Method: static, read-only. Nine parallel subsystem audits; every claimed bound checked against the
  enforcing line. The main agent re-read the high-severity claims and resolved three conflicts
  between audits (Part 10).
- Not done here: heap snapshots, live counters, browser instrumentation. Sizes marked "estimated"
  are code arithmetic, not measurements.
- Companion: `performance-audit-plan-2026-12-03.md` (telemetry-driven, different method). Where this
  register contradicts that plan, Part 11 says so explicitly.

## How to read this

- **Severity** is materiality in a long-lived signed-in tab, not code ugliness.
- **Bound** is what the code *actually* enforces, not what a comment or doc claims.
- Every finding cites `file:line`. If a claim could not be proven from code it is marked
  **suspected** and names the single measurement that would settle it.

## Index

| Part | Area | Files | Findings |
|---|---|---|---:|
| 1 | Post discovery engine | `post-discovery.js` | 11 |
| 2 | Page bridge, broker, model, identities | `post-page-bridge.js`, `post-broker.js`, `post-model.js`, `archive-query.js`, `native-identities.js`, `community-icons.js` | 10 |
| 3 | Threads, unread, removal | `unread-comments.js`, `thread-restore.js`, `thread-visits-*.js`, `comment-ergonomics*.js`, `native-removal.js`, `own-removal.js`, `removal-store.js`, `removal-broker.js` | 12 |
| 4 | Feeds and filters | `live-subreddit-filters.js`, `feed-filters.js`, `list-filters.js`, `date-picker.js`, `unapproved-filter.js`, `subreddit-archive.js` | 12 |
| 5 | Chat core, store, bridge | `content.js`, `message-store.js`, `page-bridge.js`, `adapter.js`, `message-accounts.js`, `message-cache-client.js`, `chat-filter-rail.js`, `access-broker.js` | 12 |
| 6 | Chat search and worker | `unified-search.js`, `search-core.js`, `rt-core.js`, `cache-broker.js`, `account-*.js`, `public-browser.js`, `directory-store.js`, `popup*.js` | 11 |
| 7 | Visual search | `visual-search.js`, `visual-search-model.js`, `visual-search-broker.js` | 12 |
| 8 | Video and media | `video-control.js`, `video-overlay.js`, `embed-player.js`, `download-ui.js`, `download-model.js` | 12 |
| 9 | Scroll, mute, misc | `smooth-scroll.js`, `page-arrival.js`, `text-select.js`, `post-menu-dom.js`, `content-mute.js`, `mute-*.js`, `native-labels.js`, `reverse-search.js`, `raffle-ui.js`, `redaction-ui.js`, `profile-notice.js`, `archive-view.js`, and others | 10 |
| | **Total** | ~60 files | **102** |

Severity distribution: **High 26 · Medium 44 · Low 31 · Med 1** (ranges are grouped by their first label).

## The four patterns

1. **Bounded concurrency mistaken for bounded work.** A queue drains 1–4 at a time, so the queue is
   assumed safe — but nothing caps what is accepted, and the work is proportional to the whole page.
2. **Whole-surface rescan on a local change.** A mutation observer fires, and the handler walks every
   post, comment or tile instead of the added nodes.
3. **Count-bounded, byte-unbounded.** A cache keeps 50 entries, each of which can hold megabytes.
4. **Retention with no release path.** A `Map`/`Set` of DOM nodes or records is added to on every
   event and only cleared by a full reset that may never come.

---

# Part 1 — Post discovery engine (`extension/post-discovery.js`)

Scope: the file in full, plus targeted callers.

## D-01 — Hidden archive cards accumulate in `.rt-posts-results`; the Deleted filter hydrates all of them
- **Severity:** High
- **Location:** `post-discovery.js:3355`, `:3358`, `:1065`, `:1070`, `:3727`
- **Trigger:** Open a profile, set Activity to Deleted with archive discovery on, let archive pages load.
- **Evidence:** `:3355` computes
  `qualify = activityFilter==='deleted' && … && !['deleted','removed'].includes(verifiedStatus(…)) && node.dataset.rtNativeState==='idle'`,
  then `:3356` sets `data-rt-qualify` and calls `queueNative(node)`. `:3358` appends every hidden,
  non-virtualized, unpublished card to `this.results`. `:1065` defines `this.results`; `:1070` sets
  `this.results.hidden=true` for profiles. `:3727` creates a card for **every** merged post.
- **Why it grows:** "available" archive items pass `qualify`, so each gets a full card, a placeholder,
  a native render request and a parked node. Nothing removes them until `reset()` or `dropCard()`.
- **Bound:** none for our cards. The stated `nativeKeepLimit ?? 15` (`:3161`) is gated by
  `if(rt && !activity && !old)` at `:3152`, so it never applies to Activity filters, and
  `:3257` excludes our own cards.
- **Fix:** qualify only unknown status; do not create/park cards for non-matching items; cap
  `this.results` hidden children; strip clones of filter-hidden cards and delete their
  `publishedCards` key.

## D-02 — Strong DOM references in recovery/decorate bookkeeping
- **Severity:** High
- **Location:** `post-discovery.js:4314-4321`, `:4337`, `:4346`, `:4368`, `:4399`, `:3358`, `:4460`
- **Trigger:** A profile view with deleted/removed items restored from the archive, or duplicate
  hidden cards decorated, or a detail page recovered, then Reddit virtualizes/retires cards.
- **Evidence:** `replyPatches`, `recoveredTitles`, `recoveredBodies`, `nativeDecorations`,
  `recoveredMedia` are plain `Map`/`Set`; keys are DOM elements (`:4337`, `:4346`, `:4368`, `:4399`).
  `pruneVirtualSlots()` (`:675-690`) does not touch them.
- **Why it grows:** one entry per recovered/decorated card, held until the whole view resets.
- **Bound:** none within a view; cleared only by `reset()` (`:486`) / `forgetRecoveredBodies()` (`:4314`).
- **Fix:** `WeakMap` for `recoveredBodies`/`recoveredTitles`/`replyPatches`; `WeakRef` set for
  `nativeDecorations`/`recoveredMedia`; prune disconnected nodes on each `deduplicate()`.

## D-03 — Always-on document observer and global listeners
- **Severity:** High
- **Location:** `post-discovery.js:335`, `:376-385`, `:446`, `:958`
- **Trigger:** Any page load, including non-profile pages and with discovery disabled.
- **Evidence:** constructor defaults `observe=true`; `:376-385` creates the `MutationObserver` and
  observes `document.documentElement` `{childList,subtree,attributes:['user-logged-in','logged-in-user-id']}`,
  plus window `scroll`/`popstate`, `reddit:route` and `storage.onChanged`. The callback runs
  `syncProfileNotice(true)`, `syncOwnListHeader()`, `syncTabStrip()` **before** `idleRoute()` at `:385`.
- **Why it grows:** the callback runs for every mutation on every route, before the disabled/irrelevant
  check, even when discovery is off.
- **Bound:** none; lifetime is the page/session; only `destroy()` disconnects (`:4468`).
- **Fix:** attach lazily when `settings.postDiscovery` is true and the route is profile/post; disconnect
  on disable/route exit.

## D-04 — `deduplicate()` does whole-feed work per card completion
- **Severity:** Medium
- **Location:** `post-discovery.js:3324`, `:3330-3377`, `:3837`, `:4311`
- **Trigger:** Each `drainNative` promise settles, each feed mutation, each `render()`, each
  `settleProfileBatch()` publish.
- **Evidence:** `reconcileFeed()` calls `settleProfileBatch()` then `deduplicate()`; `settleProfileBatch()`
  also calls `deduplicate()`, so one completion can run it twice. `:3330-3377` calls `nativeEntries()`
  (whole feed walk), `visibleIds()` (again), then loops `renderedPosts` with `verifiedStatus()` per post.
- **Why it grows:** work per completion is proportional to total loaded posts, not the changed card.
- **Bound:** none; only a time-based deferral while scrolling (`:3312-3321`).
- **Fix:** incremental reconciliation keyed by the changed card; cache `nativeEntries()` per batch;
  stop calling `deduplicate()` from both places.

## D-05 — `queueNative()` accepts without a cap; `drainNative()` sorts per completion
- **Severity:** Medium
- **Location:** `post-discovery.js:4256-4271`, `:4311`
- **Trigger:** A page of cards becomes idle/visible; `qualify` enqueues archive cards.
- **Evidence:** `:4256-4260` pushes with only a per-node state guard. `:4262-4268` sorts the whole queue
  with `compareDocumentPosition` every call. `:4269-4271` drains 1–4 at a time.
- **Why it grows:** concurrency is bounded, accepted work is not; the Deleted filter can enqueue the
  whole loaded archive.
- **Bound:** concurrency 1–4; queue length none.
- **Fix:** cap queue size, drop stale entries, use priority buckets, dedupe by node in a `Set`.

## D-06 — Per-view data maps grow with pages loaded
- **Severity:** Medium
- **Location:** `post-discovery.js:3494-3501`, `:3607`, `:3727-3728`, `:4374`, `:3461`, `:3605`, `:491`
- **Trigger:** Infinite scroll / Load more / auto-prefetch; archive pagination.
- **Evidence:** `live.set` per stream page, `archived.set` per archive page, `postMetadata.set`,
  `nodes.set`, `renderedPosts=posts`, `replyAuthors` seeded from all live/archived. `this.pages++`
  is never compared to a limit.
- **Why it grows:** each page adds entries to ~11 maps with no eviction by distance, age or count.
- **Bound:** none; only `reset()` replaces them (`:491`).
- **Fix:** a stated per-view cap with eviction of oldest entries and their cards.

## D-07 — `blockedProbes` is an unbounded username map
- **Severity:** Medium
- **Location:** `post-discovery.js:2033-2038`, `:2060`, `:996-997`
- **Trigger:** Visiting distinct unavailable/blocked profile URLs in one tab.
- **Evidence:** `this.blockedProbes.set(key,{blocked,reason,profile,owner,at})` with
  `key=context.username.toLowerCase()`. Re-probe after 5 min, never delete on expiry.
- **Why it grows:** one entry (with a `profile` object) per distinct username, for the tab's life.
- **Bound:** none. Contrast `avatarHints`, which enforces 300.
- **Fix:** cap at ~50 with LRU eviction, or drop on route change.

## D-08 — `refreshStatuses()` re-verifies the entire loaded archive
- **Severity:** Medium
- **Location:** `post-discovery.js:3542-3544`, `:3452`, `:3550-3553`, `:3560-3575`
- **Trigger:** Any non-more `loadReddit` (initial load/Refresh) after archive items are loaded.
- **Evidence:** `postStatuses.clear()` then `verifyArchiveStatuses([...archived.values()])` with
  `force:true`; every candidate is pushed into `verifyQueue`.
- **Why it grows:** work is proportional to total archive size, not new/changed items.
- **Bound:** `retryLimit` for failures only.
- **Fix:** per-item status timestamps; verify only stale/new items or lazily on visibility.

## D-09 — Retired cards stay in `this.nodes` after virtual mapping is pruned
- **Severity:** Medium
- **Location:** `post-discovery.js:675-690`, `:487-491`, `:704`, `:1752`
- **Trigger:** Reddit retires a card/placeholder chain while scrolling a long profile.
- **Evidence:** `pruneVirtualSlots` deletes `virtualNodes`/`virtualSlots` and several maps, but not
  `this.nodes` or `postMetadata`. `feedSlot()` falls back to the node itself once the mapping is gone.
- **Why it grows:** every card ever created stays in `this.nodes` until the view resets.
- **Bound:** none within a view.
- **Fix:** on prune, delete the card's `nodes`/`postMetadata` entry and its decorations/recovery entries.

## D-10 — Teardown gaps: timers and deferred closures survive `reset()`
- **Severity:** Low
- **Location:** `post-discovery.js:465-491`, `:3315`, `:760-761`, `:722-726`, `:486`, `:2290`, `:3846`, `:4471`
- **Trigger:** Route change, account switch, or `reset({detach:true})` while a timer is pending.
- **Evidence:** `reset()` clears many timers but not `scrollDeferTimer`, `scrollDeferred`,
  `stripShowTimer`, `holdTimer`, `removedTabWrites.frame`, per-card `rtEnterTimer`. `:486`
  `clearTimeout(this.nativeResumeTimer)` without `=null`.
- **Why it grows:** pending closures retain DOM nodes across teardown and can re-enter after detach.
- **Bound:** per-handle; `scrollDeferTimer` only cleared in `destroy()`.
- **Fix:** clear and null them in `reset()`; cancel and zero `removedTabWrites.frame`.

## D-11 — `pagerPacer` is only destroyed in `destroy()`
- **Severity:** Low (suspected)
- **Location:** `post-discovery.js:3136`, `:4468`
- **Trigger:** Route changes between profile views.
- **Evidence:** `this.pagerPacer ||= f.createPagerPacer({scope:()=>this.feed,…})`; `reset()` does not
  destroy it; `destroy()` does.
- **Why it may grow:** if the pacer attaches observers to the old feed, they persist across resets.
- **Bound:** unknown. **Measurement:** count pacer observers/retained nodes across two navigations.
- **Fix:** `pagerPacer?.destroy()` and null it in `reset()`.

### Part 1 — claims contradicted
1. The `releaseHiddenNative` comment (`:3154-3158`) claims the newest 15 filtered-out cards stay; the
   guard `if(rt && !activity && !old)` excludes Activity filters and our own parked cards.
2. `weakNodeRecord` "never keeps a node alive" is true for nodes, but `refs` bookkeeping is only
   swept every 256 sets, so a set/delete filter can retain `WeakRef` entries between sweeps.
3. `reset({detach:true})` "stop all work" (`:485`) is not fully true; see D-10.

### Part 1 — checked clean
`parked` cap 4 (`:562`); `searchParks` cap 3 + 15-min expiry (`:531,536`); `avatarHints` cap 300
(`:3908-3910`); `filteredNative`/`publishedNative`/`nativeSeenAt`/`initialNative`/`nativeRetries`/
`entryFacts`/`archiveRenderSignatures`/`seenPages`/`commentFades` are weak; `rechecks.near` capped 100
with `WeakRef`; `batchFrame` cancelled **and** nulled; `controllers` aborted; own-list caps 1000 /
20000 / 1000 / 500; `nativeLoadingStyles` pruned; `searchHidden` pruned on disconnect; `loadDetail`
`replaceChildren()`.

---

# Part 2 — Page bridge, broker, model, identities

Scope: `post-page-bridge.js`, `post-broker.js`, `post-model.js`, `archive-query.js`,
`native-identities.js`, `community-icons.js`.

## P-01 — Archive cache is count-bounded, not byte-bounded
- **Severity:** High
- **Location:** `post-broker.js:11`, `:518`, `:110-118`; `post-model.js:590`
- **Trigger:** Repeated archive profile/ID/search/removal requests with `archiveDiscovery` on.
- **Evidence:** `cache.size>=50` is the only eviction (`:518`). Transport permits 3,000,000 bytes
  (`:110`). `normalizePost` keeps `bodyHtml` up to 120,000 chars, ~100 records per response.
- **Why it grows:** 50 entries × up to 3 MB ≈ 150 MB retained in the **service worker**.
- **Bound:** 50 entries; no byte bound. `archive-query.js` already does 4 MB byte budgeting.
- **Fix:** track estimated bytes and evict on a budget (8–16 MB), or store only projected fields.

## P-02 — `userAvatar` scans every comment before checking its cache
- **Severity:** Medium-High
- **Location:** `post-page-bridge.js:1935`, `:1939`, `:1940`
- **Trigger:** Every `user-avatar` read, including cached authors.
- **Evidence:** `cached=avatarReads.get(cacheKey)` (`:1935`), then the full
  `document.querySelectorAll('shreddit-comment[author]:not([is-author-deleted])')` loop (`:1939`),
  and only then `if(cached?.expires>now)return` (`:1940`).
- **Why it grows:** O(N) scan per author, O(N×M) per thread restore, repeated even when cached.
- **Bound:** none.
- **Fix:** move the cache return above the scan; build a `Map<author,avatar>` lazily.

## P-03 — `slot()` waiter queue is unbounded and signal-less
- **Severity:** Medium
- **Location:** `post-broker.js:42`, `:97`
- **Trigger:** More than two concurrent archive requests across tabs, especially with navigation/aborts.
- **Evidence:** `if(active>=2)await new Promise(r=>waiters.push(r))`; no `AbortSignal`; per-page caps do
  not bound the global array.
- **Why it grows:** every caller beyond two appends a resolver; an abandoned page's request still waits.
- **Bound:** 2 active; queue none.
- **Fix:** cap `waiters` (reject above ~50) and pass the caller's signal so aborted waiters are spliced.

## P-04 — `mergePosts` normalizes every live post twice
- **Severity:** Medium
- **Location:** `post-model.js:673`, `:679`
- **Trigger:** Any `mergePosts` call (discovery, archive, search).
- **Evidence:** first loop normalizes for items; second loop normalizes again only to build `rank`.
- **Why it grows:** doubles normalization cost (string slicing, URL/media parsing, HTML truncation).
- **Bound:** O(N) extra per call.
- **Fix:** record `rank` during the first loop.

## P-05 — `noticeParagraph`/`domStatus` walk each item's subtree with no memo
- **Severity:** Medium
- **Location:** `post-model.js:637-661`; caller `thread-restore.js:112-113`
- **Trigger:** Each comment/post status read.
- **Evidence:** `ownElements` walks the item's subtree, pruning nested items; `noticeParagraph` iterates
  `<p>`; `domStatus` calls it by default.
- **Why it grows:** one own-subtree walk per status read; the old triple nested scan is gone.
- **Bound:** O(D) per call; `thread-restore`'s `checked` WeakSet prevents repeats.
- **Fix:** memoize per node + cheap signature in a `WeakMap`.

## P-06 — `seenPlaceholder` grows without a cap
- **Severity:** Medium-Low
- **Location:** `native-identities.js:40`, `:63,72,80,84`, `:114`, `:125`
- **Trigger:** Reddit renders a placeholder participant (`[deleted]`/`Someone`).
- **Evidence:** plain `Set`, cleared only in `clear()` and on account change in `setClient`.
- **Why it grows:** one id per distinct placeholder participant for the session.
- **Bound:** none; `stateNames` next to it is capped 500.
- **Fix:** same 500-entry LRU, or evict on room/route change.

## P-07 — Redaction allow-list/cursors uncapped on the native path
- **Severity:** Low-Medium
- **Location:** `post-page-bridge.js:2817`, `:2826`, `:2871`, `:2790`
- **Trigger:** Walking many native profile pages during redaction.
- **Evidence:** `redaction.allowed.set(...)` and `redaction.cursors.set(...)` with no cap; the JSON path
  guards at 50,000; `removalCursors`/`removalPublicCursors` are capped 1,000.
- **Why it grows:** one entry per walked item/cursor until account change.
- **Bound:** 50,000 JSON only; none for `cursors`.
- **Fix:** apply the 50,000 guard on the native path; cap cursors at 1,000.

## P-08 — Full identity serialization on every update
- **Severity:** Low-Medium
- **Location:** `native-identities.js:150-152`; callers `page-bridge.js:974`, `:1972`
- **Trigger:** Per native capture/identity cycle.
- **Evidence:** rebuilds `people`/`rooms` then `JSON.stringify([[...people],[...rooms]])`.
- **Why it grows:** O(P+R) allocation and serialization per update even when unchanged.
- **Bound:** O(P+R) per update.
- **Fix:** compare a cheap revision or rolling hash before stringifying.

## P-09 — `chatRecipients` grows per resolved raffle user
- **Severity:** Low
- **Location:** `post-page-bridge.js:2708`, `:2777`
- **Trigger:** `raffleUser` resolves a user id.
- **Evidence:** `chatRecipients.set(userId,username)`; never cleared.
- **Why it grows:** one entry per user resolved across raffles in the tab.
- **Bound:** none.
- **Fix:** cap at ~1,000 or clear on route/account change.

## P-10 — Document-wide observer is always attached
- **Severity:** Low
- **Location:** `post-page-bridge.js:1397`, `:1381`
- **Trigger:** Any attribute change matching the filter on any route.
- **Evidence:** `observe(document.documentElement,{subtree,attributes,attributeFilter:['data-rt-loading-owner','data-rt-profile-discovery']})`,
  never disconnected; the callback bails when no feed/profile.
- **Why it grows:** idle wake-ups on non-profile routes.
- **Bound:** one observer, permanently.
- **Fix:** attach only while a profile route/attribute is present; disconnect on route change.

### Part 2 — claims contradicted
1. `page-bridge.js` `nativeCapture.snapshots` strong refs — **the subagent said this was fixed; it is
   not.** See Part 10, conflict 1.
2. `post-model` P59 "O(N×D) nested `querySelectorAll` per comment" — nested replies are now pruned;
   the residual is P-05.
3. `post-broker.js:1` "bounded browser-session memory" — true for entry count, false for bytes.

### Part 2 — checked clean
`navigationReads` 2; `controlReads` 4; `emptySearchReads` 4; `statusReads` 100; `nativeCardReads`
5 MB / 25; `avatarReads` 200; `jobs` 4; `rendererWaits` WeakMap; media/YouTube state all weak;
`removalItems` 20,000; `removalProofs` 1,000; `removalCursors` 1,000; `titles` 2,000;
`commentContexts` 30×200; `pending` 50; `subscribers` 30; `archive-query` 50 entries / 4 MB;
`community-icons` 300 / 3,000; `stateNames` 500; `WeakElementMap` weak throughout.

---

# Part 3 — Threads, unread, removal

Scope: `unread-comments.js`, `thread-restore.js`, `thread-visits-model.js`, `thread-visits-broker.js`,
`thread-visits-store.js`, `comment-ergonomics.js`, `comment-ergonomics-model.js`, `native-removal.js`,
`own-removal.js`, `removal-store.js`, `removal-broker.js`.

## T-01 — Up to 100 cards deep-cloned every 300 ms
- **Severity:** High
- **Location:** `own-removal.js:10`, `:353-357`, `:437-439`; `native-removal.js:13`, `:56`
- **Trigger:** `Monitor.schedule` on mutations/scroll, at most once per 300 ms.
- **Evidence:** `run` iterates `[...onScreen].slice(0,100)` and calls `N.item(card,me)`; `bodyOf` does
  `body.cloneNode(true)` then removes nested comments/scripts/styles; `item` scans every anchor and
  `sigOf` stringifies moderation/body.
- **Why it grows:** work is `100 × body subtree` per scan, repeating every 300 ms while Reddit mutates
  or the reader scrolls; the clone is uncached.
- **Bound:** 100 cards / 300 ms; no per-card subtree cap.
- **Fix:** cache `bodyOf`/`sigOf` per card in a `WeakMap` keyed by a revision attribute; skip unchanged
  cards; read text without cloning.

## T-02 — Removal store rewrites the whole item map on every record/seen
- **Severity:** High
- **Location:** `removal-store.js:79-85`, `:96-100`, `:118-148`, `:152`
- **Trigger:** Every `store.record` and `seen`.
- **Evidence:** `record` runs `bound(value)` then `save(owner,value)`; `save` does
  `storage.set({[prefix+owner]: value})`, serializing the entire map; `seen` also calls `save`.
  `bound` sorts all entries above 5,000.
- **Why it grows:** O(items) JSON per report, up to 5,000 normal / 20,000 removed; four cached copies.
- **Bound:** 5,000/20,000 items, 50 changes; no incremental write.
- **Fix:** per-item or sharded keys, write only changed entries, avoid full sort.

## T-03 — `childAutoCollapsed` is an unbounded strong Set of elements
- **Severity:** High
- **Location:** `comment-ergonomics.js:171`, `:551-557`; cleared `:244-249`, `:293`, `:774`
- **Trigger:** `maybeCollapseChild` on every auto-collapsed depth-1 comment.
- **Evidence:** `this.childAutoCollapsed = new Set()`; `.add(node)` per collapse.
- **Why it grows:** holds comment subtrees Reddit detaches until route/setting/destroy.
- **Bound:** none beyond those three events.
- **Fix:** `WeakSet`/`WeakRef` set, or prune disconnected on mutation.

## T-04 — `moreObserved`/`moreVisible` retain every "more comments" button
- **Severity:** High
- **Location:** `comment-ergonomics.js:178-179`, `:599-610`, `:612-619`, `:566-577`, `:651`
- **Trigger:** `maybeWatchMoreButton` on every visible more button.
- **Evidence:** both plain `Set`s; a button rejected by `isAllowedMoreButton` is never clicked and never
  deleted; the `IntersectionObserver` also retains observed buttons.
- **Why it grows:** disallowed buttons accumulate on long threads with `collapseChildComments` on.
- **Bound:** none; pruned only on route/config/details toggle or destroy.
- **Fix:** `WeakSet` + prune disconnected; do not observe rejected buttons; cap per thread.

## T-05 — Thread-restore id Sets are not capped
- **Severity:** Medium
- **Location:** `thread-restore.js:46`, `:105`, `:126`, `:137`, `:147`, `:191`, `:193`
- **Trigger:** Every archive/signed-out answer adds ids to `done`, `requested`, `signedOutAsked`, `shown`.
- **Evidence:** cleared only when the post changes (`:91`), on `restoreAll` (`:551`), or disable (`:63-64`).
- **Why it grows:** thousands of id strings per set on a thread with many deleted comments.
- **Bound:** `records` 500; the other sets none.
- **Fix:** cap each with insertion-order eviction; key `done`/`shown` by element where possible.

## T-06 — `creditedSelfIds` never cleared
- **Severity:** Medium
- **Location:** `unread-comments.js:263`, `:2102`, `:2116`, `:2165-2204`, `:383-398`
- **Trigger:** `maybeCreditSelfComment` per credited self reply.
- **Evidence:** plain `Set`; not cleared by `teardownThread`, `teardownAll`, `refreshOwner`, `destroy`.
- **Why it grows:** one string per self comment across the SPA session and posts; survives account change.
- **Bound:** none.
- **Fix:** clear in `teardownThread`/`refreshOwner`; cap it.

## T-07 — Whole-thread rescans on every added batch and toggle
- **Severity:** Medium
- **Location:** `unread-comments.js:503`, `:1759-1760`, `:1774-1784`, `:1815-1819`, `:2068-2074`
- **Trigger:** `onNodesAdded` → `applyThreadHighlights` → `updateBarStats`; details toggles.
- **Evidence:** `updateBarStats` does `querySelectorAll('[data-rt-unread-comment="true"]')`;
  `refreshCollapsedPills` walks every unread comment and all ancestors plus all pills.
- **Why it grows:** caller passes only changed comments, but the bar/pill work is O(all comments).
- **Bound:** rAF coalescing, 200 ms scan debounce; no per-thread unread index.
- **Fix:** maintain an incremental unread count/set; scope pills to changed ancestors.

## T-08 — Full comment scan per mutation batch and per archive batch
- **Severity:** Medium
- **Location:** `thread-restore.js:50-53`, `:88-95`, `:163`, `:193`, `:211`
- **Trigger:** Any added element or attribute change; each archive response.
- **Evidence:** `scan` queries every `main shreddit-comment[thingid]`; `commentNodes(ids)` rescans all
  comments per batch; `checked` prevents reprocessing but not the query.
- **Why it grows:** O(thread) per 200 ms batch on a large thread.
- **Bound:** 200 ms debounce; 100/10 ids per batch; no id→node index.
- **Fix:** maintain `Map<id, nodes>` from added/removed nodes; scan only the added subtree.

## T-09 — `read()`/`readProofs()` send the full item map to a page
- **Severity:** Medium
- **Location:** `removal-store.js:104-106`, `:169-176`; `removal-broker.js:158`
- **Trigger:** `proofs-load` content-script action; `read`/`seen` to the popup.
- **Evidence:** `readProofs` loops every item and returns a proof object for all of them; `read` returns
  `items` in full.
- **Why it grows:** 5,000–20,000 entries serialized across extension messaging on each Removed load.
- **Bound:** item-map limit only; no pagination.
- **Note:** the comment "the full map never crosses to a page" (`:107`) annotates `lookup()`, which does
  honor it. `read`/`readProofs` are the full-map paths.
- **Fix:** paginate proofs or return only removed/recent items; use `lookup` for selected fullnames.

## T-10 — Feed-author state keeps strong feed-card refs
- **Severity:** Medium
- **Location:** `thread-restore.js:490`, `:499-503`, `:510-513`, `:524-529`, `:541`, `:544-548`
- **Trigger:** `scanFeedAuthors` while scrolling the feed.
- **Evidence:** `patches: new Map()`, `watching: new Set()`, `wanted: new Map()` storing post elements;
  pruned only during a scan; `wanted` drained 25 at a time.
- **Why it grows:** in backoff or under load, `wanted` can accumulate every card scrolled past.
- **Bound:** none; feed size and flush pace only.
- **Fix:** `WeakRef`/`WeakMap` keys, prune disconnected in the observer, cap `wanted`.

## T-11 — Identity re-scan per record per tab; stale bindings
- **Severity:** Low
- **Location:** `removal-broker.js:7`, `:23-27`, `:32-37`, `:212`; `own-removal.js:359`;
  `native-removal.js:15-38`
- **Trigger:** Every `record`/`seen` update.
- **Evidence:** loops `bindings` and calls `context(tabId)`; the page responds with `N.identity(doc)`,
  which scans the user drawer, `reddit-page-data` JSON and author cards. Bindings drop on tab close,
  reset or context failure, not on navigation away.
- **Why it grows:** O(tabs × full DOM identity scan) per record; stale entries until next update/close.
- **Bound:** tab count; no identity cache, no `tabs.onUpdated` cleanup.
- **Fix:** cache identity per tab+epoch; clear on `tabs.onUpdated`/`onRemoved`.

## T-12 — Observer and listeners stay active with all features off; `destroy` unreachable
- **Severity:** Low
- **Location:** `comment-ergonomics.js:204-209`, `:218-228`, `:259-268`, `:464`, `:768-793`, `:798-817`
- **Trigger:** Constructor always adds document listeners and (when `observe`) a `MutationObserver`.
- **Evidence:** `configure` disconnects `moreIo` only for `autoLoadMoreComments`; never disconnects `mo`
  or removes base listeners when all four features are off; `scanNodes` early-returns but the callback
  still collects added nodes. The production IIFE never calls `destroy`.
- **Why it grows:** constant, not growing, but per-mutation allocation continues while disabled.
- **Bound:** constant listeners/observer.
- **Fix:** create lazily when any feature is enabled; disconnect when all off; call `destroy` on disable.

### Part 3 — claims contradicted
- `thread-restore`/`post-model` "strong `patches`/`sharePatches`" — both are `WeakElementMap`
  (`thread-restore.js:46`). The strong map is `feedAuthors.patches` (T-10).
- `removal-store.js:107` "the full map never crosses to a page" — true for `lookup`; false for
  `read`/`readProofs` (T-09).
- `removal-broker.js:7` "bindings dropped with the tab" — not on navigation away (T-11).
- P35 "cloneNode every 300 ms and `getBoundingClientRect` on all comments" — the clone is confirmed
  (T-01); the rect claim is conditional on no `IntersectionObserver`.

### Part 3 — checked clean
`thread-visits-model` visits 8, ledger 2,000; `thread-visits-store` IDB cap enforced; `lookup-batch`
slices 200; `entryCache` 2,000; `threadUiState` 80; `feedCardsById` 2,000 with `WeakRef`;
`hydrationTimers` 4; `retryTimers` cleared; `autoModHandled`/`childHandled`/`composerHandled`/
`moreClicked`/`moreWatched` are weak; `known` 500, `queue` 100, `observedRefs` 500, `noted` 100;
`cache` 4; `records` 500; `postAuthors` 200; `avatars` 200.

---

# Part 4 — Feeds and filters

Scope: `live-subreddit-filters.js`, `feed-filters.js`, `list-filters.js`, `date-picker.js`,
`unapproved-filter.js`, `subreddit-archive.js`.

## F-01 — Archive feed/search state grows for the life of the view
- **Severity:** High
- **Location:** `subreddit-archive.js:1341`, `:1369-1382`, `:1255-1305`, `:1451-1453`, `:1482`, `:1543`
- **Trigger:** Scrolling the archive feed, "Search older", any `loadMore`.
- **Evidence:** `newState()` creates `items:[]`, `seen:Set`, `cards:Map`; `fill()` pushes every unique
  record; `loadMore` only increments `state.want`; rendering slices to `want` but never trims the
  underlying arrays; `cards` caches whole card subtrees; `syncNodes()` removes DOM children without
  deleting entries.
- **Why it grows:** every record and rendered card subtree for the view's life; `visibleItems()` is
  re-run over the whole array per fill (O(N² log N) cumulatively).
- **Bound:** none.
- **Fix:** cap `items`/`seen`/`cards` to a window; evict cards no longer wanted; make `cards` weak.

## F-02 — Archive comment tree: 3 parses per comment and a never-pruned node map
- **Severity:** High
- **Location:** `subreddit-archive.js:16`, `:350`, `:371-372`, `:396`, `:703`, `:710-711`
- **Trigger:** Opening an archive thread; changing sort; expanding replies.
- **Evidence:** `make()` parses an empty custom tag with `DOMParser` on every call, no prototype cache
  (contrast `unapproved-filter.js:21-22`). `threadComment` calls `make()` for
  `shreddit-comment`/`-action-row`/`-share-button`. `renderThread` creates a node for **every**
  `state.items` entry, including depth-exceeded comments never inserted. `placeComments` removes DOM
  children but never `nodes.delete`.
- **Why it grows:** ~600 parses per 200-comment batch; every loaded comment keeps its full subtree.
- **Bound:** per-batch display limits only; no retention bound.
- **Fix:** tag→prototype cache; build nodes lazily at placement; `nodes.delete` on removal.

## F-03 — Live feed: full-feed rescan on every mutation
- **Severity:** High
- **Location:** `live-subreddit-filters.js:452-475`, `:961`, `:1499`, `:1527`, `:2065`
- **Trigger:** Any added/removed card while a filter is active.
- **Evidence:** `refresh()` ends in `filterResults()`, which iterates
  `this.feed.querySelectorAll('shreddit-post')` and `querySelectorAll(nonPostModules)`, calling
  `closest`, `cardCommunity`, `filters.inferType`, `recordCard` per card. Mutation records are
  inspected for relevance but added nodes are not passed to the judge.
- **Why it grows:** feed is append-only, so with P pages each new page costs P scans → O(N²) per session;
  `updateLinks()` adds a document-wide anchor scan per pass.
- **Bound:** none for the scan; `seenIds` 5,000 only bounds id bookkeeping.
- **Fix:** judge only added/removed nodes (as `list-filters` does); cache per-card facts in a `WeakMap`.

## F-04 — Archive search rescans the document and grows `sortEdits`
- **Severity:** High
- **Location:** `subreddit-archive.js:200-205`, `:1080-1103`, `:1117-1146`, `:1120`, `:1122`, `:1127`, `:1154`
- **Trigger:** Any DOM mutation on `/r/<sub>/search/` while the archive is mounted.
- **Evidence:** `syncSearchSort()` runs `document.querySelectorAll('button,[role="button"],[aria-haspopup],[slot="trigger"]')`
  and `querySelectorAll('a[href*="sort="]')` per call. `set()` unconditionally pushes
  `{el,name,old,value}` even when unchanged; the array is filtered only by `isConnected`.
  `restoreSearchSort()` empties it only at teardown.
- **Why it grows:** 2–3 duplicate edit records per matching trigger per mutation pass; thousands of
  objects with strong element refs over a long search session.
- **Bound:** none for `sortEdits`.
- **Fix:** skip unchanged values, skip annotated triggers, run the scan only on route/menu change.

## F-05 — `feedStash` keeps a departed feed and its card DOM
- **Severity:** Medium
- **Location:** `subreddit-archive.js:311`, `:265-266`, `:188-197`
- **Trigger:** Leaving an archive community without returning within the same mount.
- **Evidence:** `unmount()` stores `{states,scrollY,at}`; `states` still owns `cards` Maps whose nodes
  belonged to the removed layout. The only expiry is the reuse check in `mount()`; no timer;
  `destroy()` never clears it.
- **Why it grows:** a 25-item feed leaves 25 full card subtrees plus all `items`/`seen` alive indefinitely.
- **Bound:** one community, 30-minute validity evaluated only at next mount.
- **Fix:** arm a 30-minute timeout at unmount; clear in `destroy()`.

## F-06 — `restoreFeedAnchor` outlives its unmount
- **Severity:** Medium
- **Location:** `subreddit-archive.js:518-528`, `:305-317`
- **Trigger:** Navigating away while an anchor restore is in progress.
- **Evidence:** `step()` re-arms `setTimeout(step,30)` while unmounted, up to 15 s; four capture listeners
  removed only by `done()`; `unmount()` never calls `done()`.
- **Why it matters:** ~500 timer callbacks and a four-listener window set keep running after leaving.
- **Bound:** 15 s and four listeners; not cancelled.
- **Fix:** store the timer/`done` and call it from `unmount()`/`destroy()`.

## F-07 — `released` and `releasedCommunities` are not capped like `parked`
- **Severity:** Medium
- **Location:** `live-subreddit-filters.js:46`, `:639-668`, `:641`, `:645-648`, `:651`, `:665`, `:1549-1553`, `:628-636`
- **Trigger:** A filter stays applied while more than 15 cards are hidden.
- **Evidence:** `parkLimit=15` caps `parked` only; every later hidden unit is added to `released` after
  its card is detached; pruned only to units still inside the live feed, cleared on filter change.
- **Why it grows:** hundreds/thousands of wrapper+marker entries over dozens of native pages; O(released)
  loop per pass.
- **Bound:** 15 parked; `released` bounded by live feed size only.
- **Fix:** cap `released` (LRU) or store markers weakly; bound `releasedCommunities`.

## F-08 — Unapproved filter: `status` Map never evicts
- **Severity:** Medium
- **Location:** `unapproved-filter.js:44`, `:100-108`, `:92-97`, `:155-167`
- **Trigger:** Visiting different communities with `modUnapprovedFilter` on.
- **Evidence:** `check()` returns cached while `pending`/within 10 min, else overwrites; no delete of
  expired entries, no size cap; `destroy()` does not clear it.
- **Why it grows:** one entry (with a promise chain) per distinct community for the tab, across accounts.
- **Bound:** none.
- **Fix:** prune expired on insert, cap ~50, clear in `destroy()` and on owner change.

## F-09 — One `ResizeObserver` per rail, never disconnected
- **Severity:** Medium (suspected)
- **Location:** `feed-filters.js:282-288`; `live-subreddit-filters.js:968-973`, `:895`, `:2047`
- **Trigger:** Each remount of the feed toolbar.
- **Evidence:** `rails` is a `WeakMap` keyed by container; the observer is created once per container and
  never `disconnect()`ed; the previous toolbar/chips are removed.
- **Why it grows:** an observer keeps its observed target alive, so each departed toolbar subtree is
  retained; the WeakMap does not help while observation is live.
- **Bound:** none. **Measurement:** count detached `.rt-community-controls` after 5–10 navigations.
- **Fix:** disconnect on container removal, or use one shared observer.

## F-10 — `search.hidden` holds every native result it hid
- **Severity:** Medium
- **Location:** `subreddit-archive.js:1064`, `:1080-1087`, `:1076`
- **Trigger:** Any Reddit re-render/page of its own search results while the archive fills the page.
- **Evidence:** plain `Map` of target → original `hidden`; walked only at `unmountSearch()`.
- **Why it grows:** every native result node retained strongly until the route changes.
- **Bound:** none per search view.
- **Fix:** restore and delete entries as Reddit removes them; or cap.

## F-11 — `recentPosts` is capped only at unmount
- **Severity:** Low
- **Location:** `subreddit-archive.js:1363`, `:313`
- **Trigger:** Changing sort/type/date while mounted.
- **Evidence:** `retireFeedState()` writes every non-comment item into `recentPosts`; the only trim is
  `size>600 → slice(-300)` inside `unmount()`.
- **Why it grows:** bounded by unique posts loaded, but unbounded between unmounts.
- **Bound:** 600→300 at unmount only.
- **Fix:** apply the trim inside `retireFeedState`.

## F-12 — `communityCache` never drops successful entries
- **Severity:** Low
- **Location:** `subreddit-archive.js:110-138`
- **Trigger:** First visit to a live `/r/<sub>/search/`.
- **Evidence:** a promise is cached; only failure paths schedule `forgetLater`; a healthy `response.ok`
  keeps the promise for the tab.
- **Why it grows:** one resolved promise per distinct community; no cap, TTL, or clear on disable.
- **Bound:** none.
- **Fix:** delete after resolution or on a 10-minute timer; fold into archive state reset.

### Part 4 — claims contradicted
1. Perf audit "`unapproved-filter` runs `DOMParser` per row" — false; one parse per tag, cloned.
2. Perf audit "archive 4× `DOMParser` per comment, 800 for 200" — 3 per new comment (~600).
3. Perf audit "archive fetches `.json` per live search visit" — cached per community.
4. Perf audit "leaks `feedStash`/`keptNavigation` in `destroy()`" — `keptNavigation` is nulled;
   `feedStash` is genuinely not cleared (F-05).
5. Perf audit "`TypeError` when `pendingRecords` hits 200" — not reproduced; the same callback queues
   a microtask resetting `[]` before the next delivery.
6. `feed-controls-ux-plan.md:166` "Activity filters never release" — the 15 is `parkLimit` for
   `parked` only; `released` is uncapped (F-07). The Activity exclusion itself lives in
   `post-discovery.js` (D-01).
7. `feed-controls-ux-plan.md:225` "at most 15 plus one arriving page" — true for `list-filters.js`
   (`WeakMap`, `keepLimit=15`), not for `live-subreddit-filters.js`.

### Part 4 — checked clean
`positions` 8; `flairs` 8 scopes / 40 labels; `seenIds` 5,000; detached hidden re-add 2,000;
`links` pruned; `hidden` rebuilt and cleared; `clear()`/`destroy()` null feed/main and disconnect;
`departure` single record; `list-filters` weak maps and scoped observer; `feed-filters` pacer timers
cleared; `date-picker` listeners removed and frame zeroed; `unapproved-filter` items 1,000,
`customPrototypes` one per tag; archive `pendingRecords` 200, `avatarUrls` 500.

---

# Part 5 — Chat core, store, bridge

Scope: `content.js`, `message-store.js`, `page-bridge.js`, `adapter.js`, `message-accounts.js`,
`message-cache-client.js`, `chat-filter-rail.js`, `access-broker.js`.

## C-01 — `nativeCapture.snapshots` holds strong refs to full native timelines
- **Severity:** High
- **Location:** `page-bridge.js:419`, `:453`, `:472`, `:1847`, `:491`; comment `:1843-1844`
- **Trigger:** Attach, every non-heartbeat sync, every `Room` event, thread fallback, cache reset.
- **Evidence:** `nativeEventRef = value => value?.event || value` returns the event object;
  `state.snapshots.set(key, refs)` stores those strong refs. Only `clearBaselines` gets `weakEventRef`
  (`:1848`). Pruned only for rooms absent from `client.getRooms()` (`:491`).
- **Why it grows:** one array per room holding every live + thread event; pins Reddit's event graph
  while the room exists.
- **Bound:** room presence only; no array or total cap.
- **Fix:** store `WeakRef`s in `snapshots` too (as `clearBaselines` already does), or drop the array
  after each diff and keep a hash.

## C-02 — `AccountProjection` is unbounded per account and kept warm per Store
- **Severity:** High
- **Location:** `message-store.js:178-290`, `:489`, `:1324-1380`, `:185`, `:223`, `:243`, `:245`
- **Trigger:** First search for an account (cold build); every persisted message streamed in 5,000-row
  batches.
- **Evidence:** one typed entry per message plus `ids`, plus `folded[...]` — a lowercase copy of every
  body — plus `keyToPos`.
- **Why it grows:** bodies are duplicated as strings on top of the IDB page cache; estimated hundreds of
  MB for ~1M messages.
- **Bound:** one warm projection per `Store`; **each account has its own `Store`** (`message-accounts.js:93-97`).
- **Fix:** cap the projection or project on demand; drop it on account switch; consider not folding
  bodies (fold per query).

## C-03 — `MessageIndex(Infinity)` removes the per-room cap
- **Severity:** High
- **Location:** `content.js:24`; `search-core.js:448-526`, `:503`, `:505`
- **Trigger:** Every room history/DOM upsert and every saved-message result page.
- **Evidence:** `new C.MessageIndex(Infinity, …)`; `limit = Infinity` disables `while (index.size > this.limit)`;
  records are full objects with `text`/`author`/`avatar`/`timestamp`.
- **Why it grows:** a 200k-message room retains 200k full records; up to 20 rooms.
- **Bound:** 20 rooms; no per-room bound.
- **Fix:** pass a finite limit (the class documents 5,000) or cap by bytes.

## C-04 — `projectionLogs` queues message-bearing closures during a cold build
- **Severity:** Medium
- **Location:** `message-store.js:491`, `:541`, `:545`, `:1153-1161`, `:1330-1335`, `:1341`
- **Trigger:** Any `patchProjection` while `_buildProjection` runs (backfill or live saves overlapping
  a first search).
- **Evidence:** each closure captures its `projUpdates` records; `log.dropped` stops new pushes but
  never truncates the queued array.
- **Why it grows:** one closure per committed batch during the build, each retaining records.
- **Bound:** ends when the build ends; no size cap.
- **Fix:** cap the log and replay from a revision instead of retained records.

## C-05 — Directory/activity progress re-emits all accumulated records per page
- **Severity:** Medium
- **Location:** `page-bridge.js:1100`, `:1114`, `:1142`, `:1167`
- **Trigger:** Opening/refreshing the chat list or loading activity with many conversations.
- **Evidence:** `activity()` emits `records:[...scan.records.values()]` on every 200-room page;
  `conversations()` rebuilds `directoryRecords(...)` over all accumulated rooms per page.
- **Why it grows:** O(N²/200) record copies and JSON serialization.
- **Bound:** page size 200; no work budget.
- **Fix:** emit only the page's records; recompute participants incrementally.

## C-06 — Per-owner identity/profile/room-state caches are never swept
- **Severity:** Medium
- **Location:** `page-bridge.js:40-43`, `:210-214`, `:203-204`, `:785-799`, `:1049-1054`
- **Trigger:** Every member event, rendered author row, profile lookup, participant read.
- **Evidence:** `identityCaches`, `roomStateCaches`, `profileCaches`, `renderedIdentityCaches` grow per
  identity/room ever seen; `roomStateCaches` has a freshness check only when re-read. Only
  `knownConversations`/`knownRoomStates`/`histories` are cleared on account change.
- **Why it grows:** one entry per identity/room with aliases, member lists and rendered `{name,avatar}`.
- **Bound:** account population; no cap, no TTL sweep.
- **Fix:** cap + TTL; clear on account switch.

## C-07 — List-mode `rows` are hidden, not evicted
- **Severity:** Medium
- **Location:** `content.js:230`, `:316-317`, `:612`, `:669-670`, `:785`
- **Trigger:** Scrolling a people/all-chats result list.
- **Evidence:** `renderLimit` grows by 50; rows are retained in the Map with DOM detached only
  (`row.result.remove()`); the 160-row eviction is inside `if(virtual)`, and `virtual` is true only for
  `kind==='messages'`.
- **Why it grows:** one retained row per distinct conversation rendered in the session.
- **Bound:** none in list mode.
- **Fix:** evict list rows past a cap, or make them virtual too.

## C-08 — Every non-heartbeat sync rebuilds full timeline arrays for every room
- **Severity:** Medium
- **Location:** `page-bridge.js:257`, `:387-418`, `:436-445`, `:488-495`
- **Trigger:** `sync` events except `SYNCING → SYNCING`, plus `Room` events and thread fallbacks.
- **Evidence:** `seedNativeTimelines` enqueues every room; `nativeRoomEvents` allocates `live.slice()`
  plus all thread events and compares every ref to the previous snapshot.
- **Why it grows:** O(rooms × timeline length) with a full array allocation per room per sync.
- **Bound:** one writer task; no cap on rooms/events per sync.
- **Fix:** diff incrementally per room; reuse arrays; budget rooms per tick.

## C-09 — One `ResizeObserver` per rail, never disconnected
- **Severity:** Low
- **Location:** `chat-filter-rail.js:24-30`, `:111`; callers `unified-search.js:175`, `:709`
- **Trigger:** `RCSFilterRail.fit(chips)` on every applied-filter render.
- **Evidence:** `rails` WeakMap stores `{frame,observer}`; a `ResizeObserver` strongly retains its target;
  no `disconnect()` anywhere; API exposes only `fit`/`close`/`isOpen`.
- **Why it grows:** a detached rail subtree + observer per search-control mount.
- **Bound:** none.
- **Fix:** disconnect on control destroy; or one shared observer.

## C-10 — Grouped/relevant searches materialize every match
- **Severity:** Low
- **Location:** `message-store.js:1585`, `:1593`, `:1652`, `:1659`, `:1690`, `:1629`
- **Trigger:** A broad query with `grouped` or `sort==='relevant'`.
- **Evidence:** `streamTopK` is disabled for those modes, so the scan pushes every matching index;
  relevance adds a `scores` entry per match; grouped adds a `counts` entry per matched room.
- **Why it grows:** a 1M-match query allocates an 8 MB index array plus large maps before returning one page.
- **Bound:** transient; no match cap (unlike the 2,000-entry heap path).
- **Fix:** cap matches or stream with a bounded top-K for these modes too.

## C-11 — One open `Store` per account is retained for the worker's life
- **Severity:** Low
- **Location:** `message-accounts.js:21-22`, `:93-97`, `:317`; `message-store.js:493-494`
- **Trigger:** Any read/save after switching to an account.
- **Evidence:** `Accounts.stores` keeps a `Store` per account; `_deleteOwn` removes one only on account
  deletion/clear.
- **Why it grows:** one IDB connection + warm projection (C-02) per account ever searched.
- **Bound:** distinct accounts; no eviction.
- **Fix:** close idle Stores on a timer or on account switch.

## C-12 — History-store limit of 20 is soft while rooms are loading
- **Severity:** Low (suspected)
- **Location:** `history-store.js:4`, `:13-18`; `page-bridge.js:1423`
- **Trigger:** A backfill or several searches starting history loads for >20 rooms concurrently.
- **Evidence:** `trim` refuses to evict any room with `loading` truthy; if all candidates are loading it
  returns, leaving `size` above the limit.
- **Why it grows:** temporary overshoot while loads are in flight.
- **Bound:** nominal 20; returns to 20 after loads settle.
- **Measurement:** log `histories.rooms.size` at each `trim` during a wide backfill.

### Part 5 — claims contradicted
1. `page-bridge.js:1843-1844` reconnect avoids "keeping its event objects alive" — defeated by C-01.
2. `content.js:951-954` `retainedLists` — **the chat-core audit called this unreachable; it is
   reachable.** See Part 10, conflict 2.
3. `message-store.js:1336-1339` "Only the last searched account's projection stays warm" — true per
   `Store`, but `Accounts.stores` keeps one per account.
4. `content.js:24` `Infinity` contradicts the class's documented 5,000 cap.
5. `history-store.js:4` advertises 20 but `trim()` can return without evicting.

### Part 5 — checked clean
`roomMeasurements` 5,000; virtual rows 160; `loadedAvatars` 300; `safeSvgParts` 64; `destroy()`/
`teardownChatUI`/`pagehide` disconnect and clear; `captureSignatures`/`capturedIdentities` 10,000;
`clearBaselines` weak; request timers cleared; `message-cache-client` 500 batches / 10,000 events /
8 MB; `message-accounts` locks/copies deleted in `finally`; `adapter` refs weak; streaming search
2,000 entries; `access-broker` one in-flight; `chat-filter-rail` popover listeners removed.

---

# Part 6 — Chat search and worker

Scope: `unified-search.js`, `search-core.js`, `unified-search-styles.js`, `rt-core.js`,
`cache-broker.js`, `account-broker.js`, `account-switcher.js`, `public-browser.js`,
`directory-store.js`, `popup.js`, `popup-mutes.js`.

## S-01 — `scrollFrame` left truthy after `suspend()`; scroll path never resumes
- **Severity:** High
- **Location:** `unified-search.js:101`, `:113`, `:114`; reachable via `content.js:226,951,961`
- **Trigger:** Chat list hidden (opening a room, route change) → `suspend()`; later `resume()`; then the
  reader scrolls saved results.
- **Evidence:** scroll handler `if(this.scrollFrame)return;`; `suspend()` does
  `cancelAnimationFrame(this.scrollFrame)` **without** setting it to 0; `resume()` never resets it.
- **Why it breaks:** the cancelled id stays truthy forever, so the scroll listener returns on every
  event: `renderWindow()` and `checkScrollLoad()` never run, so virtual rows and "load more on scroll"
  stop working until the view is destroyed.
- **Bound:** permanent for that view instance.
- **Fix:** `cancelAnimationFrame(this.scrollFrame); this.scrollFrame=0;` in `suspend()` and `destroy()`.
- **Note:** the chat-core audit claimed this branch was unreachable. It is reachable — `SearchControl`'s
  constructor returns `new RCSUnifiedSearch(...)` for list controls (`content.js:226`), which sets
  `kind:'list'` (`unified-search.js:66`) and defines `suspend`/`resume` (`:113-114`). See Part 10.

## S-02 — `savedHits` is unbounded; refresh re-fetches the entire loaded set
- **Severity:** High
- **Location:** `unified-search.js:436-440`, `:103`, `:145`
- **Trigger:** "Load more saved matches" / scrolling to bottom; any message-change broadcast.
- **Evidence:** `savedHits=[...savedHits,...records]` with no cap; refresh sizing
  `Math.max(500,this.savedHits.length)` re-reads 500 rows at a time until `fetched.length<wanted`.
- **Why it grows:** each load-more adds up to 500; a refresh after 10,000 loaded issues ~20 sequential
  RPCs and rebuilds a dedupe Map over all of them, repeating as chat activity arrives.
- **Bound:** none.
- **Fix:** cap loaded hits and refetch only page 1 + dirty rooms; make refresh incremental by revision.

## S-03 — Whole-result-set rebuild per trigger
- **Severity:** Medium-High
- **Location:** `unified-search.js:448`, `:512-528`, `:310-319`, `:326`, `:403`, `:440`
- **Trigger:** Every `searchSaved` completion, backfill progress, `render()`, and scroll rAF.
- **Evidence:** `makeItems()` loops the whole `visibleHits` plus people; `setItems()` maps every item and
  computes `renderKey:context+JSON.stringify([...])`; `bottomVisibleMessageIndex()` loops all items per
  scroll frame.
- **Why it grows:** O(N) per trigger, N = loaded hits + people, which S-02 keeps growing.
- **Bound:** none beyond the result set.
- **Fix:** incremental items; compute the bottom index from the visible window.

## S-04 — Multiple full-`cache` scans per render/keystroke
- **Severity:** Medium
- **Location:** `unified-search.js:428`, `:226-256`, `:179`, `:183`, `:188`, `:517`, `:624`
- **Trigger:** Typing (180 ms debounce) and any render.
- **Evidence:** `parameters()` builds `roomIds:[...this.cache.values()].filter(...)`; `backfillPlan()`
  scans the whole cache for `roomPruneSenders`; both reached from several render/scroll paths.
- **Why it grows:** several O(C) passes per keystroke/render.
- **Bound:** none; scales with `cache.size`.
- **Fix:** memoize on a cache version + query key; compute once per render.

## S-05 — `senderChoices()` rebuilt on every result/progress
- **Severity:** Medium
- **Location:** `unified-search.js:637`, `:440`, `:692`, `:145`
- **Trigger:** Each result (`senderChoicesCache=null`), each progress with records, each refresh schedule.
- **Evidence:** builds `chats=new Map([...this.cache.values()].sort(...))`, iterates all records/
  identities/participants and all `savedHits`, then sorts.
- **Why it grows:** O(C log C) per rebuild, and the cache is invalidated on every incoming message.
- **Bound:** none.
- **Fix:** invalidate on a cheap identity signature; maintain the sender index incrementally.

## S-06 — Suspended views keep the full result set and DOM caches
- **Severity:** Medium
- **Location:** `unified-search.js:113`, `:530`, `:550`, `:568`; `content.js:951-954`
- **Trigger:** A list control is suspended when its container is not visible; up to 4 retained.
- **Evidence:** `suspend()` clears timers and closes UI but not `savedHits`, `items`, `itemsByKey`,
  `summaries`, `rowCache` (≤160 wrappers), `imageCache` (≤160 imgs), `dayRows` (≤80).
- **Why it grows:** each retained view pins its whole result set plus ~400 detached nodes; `savedHits`
  is unbounded (S-02); four views multiply it.
- **Bound:** 4 instances; per-view data unbounded.
- **Fix:** on suspend, drop `items`/`itemsByKey`/`rowCache`/`imageCache`/`dayRows` and rebuild from
  `savedHits` on resume.

## S-07 — `MessageIndex.redacted` Set grows per room
- **Severity:** Medium-Low
- **Location:** `search-core.js:454-456`, `:506`, `:525`
- **Trigger:** `upsert(room,…,{redacted:[ids]})` from native redaction events.
- **Evidence:** `removed.add(id)` per redacted message; deleted only on room eviction or `clear()`.
- **Why it grows:** one id per redacted message for the tab; ≤20 rooms.
- **Bound:** none per room (the message index is 5,000, rooms 20).
- **Fix:** cap the Set or drop ids outside the retained window.

## S-08 — `resetSaved`/`destroy` leave preview and index containers uncleared
- **Severity:** Low-Medium
- **Location:** `unified-search.js:694`, `:695`, `:103`
- **Trigger:** Account switch / "cleared" broadcast and view destruction.
- **Evidence:** `resetSaved()` clears `summaries`, `imageCache`, `rowCache`, `messageHeights`, `keyHeights`
  but not `previewTried`, `previewResults`, `previewQueue`, `itemsByKey`, `dayRows`, `items`;
  `destroy()` clears only `imageCache`/`rowCache`/`messageHeights`.
- **Why it grows:** stale previews can be shown after a clear; `itemsByKey`/`dayRows` pin records/nodes.
- **Bound:** `dayRows` 80; preview sets by chat count.
- **Fix:** clear those in `resetSaved()`; clear `dayRows`/`itemsByKey`/`summaries` in `destroy()`.

## S-09 — Per-row query re-parse and `RegExp` compilation
- **Severity:** Low
- **Location:** `unified-search.js:537`, `:539`; `search-core.js:11`, `:390`, `:403`
- **Trigger:** Rendering each visible row.
- **Evidence:** `excerpt(...)` → `highlightRanges` → `parseQuery`/`needlesFor` per call; `ranges()`
  compiles `new RegExp(escaped,'giu')` per term per call.
- **Why it grows:** repeated parse/normalize/compile per row; bounded by the virtual window.
- **Bound:** visible rows.
- **Fix:** parse once per render and pass the compiled matcher down.

## S-10 — `popup-mutes` icon caches grow per popup session
- **Severity:** Low
- **Location:**
  `popup-mutes.js:33`, `:273-284`
- **Trigger:** Rendering mute rules / opening the community picker.
- **Evidence:** `iconCache` Map and `iconsAsked` Set add every requested name, never evict.
- **Why it grows:** one entry per distinct community displayed; popup is short-lived.
- **Bound:** none within the session.
- **Fix:** cap ~500 or scope to the open picker.

## S-11 — `suspend()` leaves observers and document listeners attached
- **Severity:** Low
- **Location:** `unified-search.js:98-105`, `:113`
- **Trigger:** A chat list suspended while another room/route is shown.
- **Evidence:** `suspend()` does not disconnect `nativeThemeObserver`, `resizeObserver`, the fonts
  listener, or the document `keydown`/`pointerdown`/`focusin` listeners; `outside`/`focusOutside`/
  `shortcutHandler` do not check `suspended`.
- **Why it matters:** idle work continues on an invisible surface, for up to 4 views.
- **Bound:** one set per view (≤4).
- **Fix:** disconnect/remove in `suspend()`, re-add in `resume()`.

### Part 6 — claims contradicted
- P06 "`SETTINGS_DEFAULTS` regex compilation per call" — stale; no such compilation.
- `unified-search.js:434-435` "Refresh the pages already browsed" — true, but the enforced behaviour
  re-reads the entire loaded set (S-02).
- `resetSaved()` implied full reset — it is not (S-08).
- "Keep no more than 20 conversations" (`search-core.js:504`) — **confirmed enforced**.
- "A burst of native events shares one broadcast" (`cache-broker.js:386`) — **confirmed enforced**.

### Part 6 — checked clean
`trafficState` 20; `directoryCache` 10; `pendingMessageNotices` 20, `rooms` 100; `rt-core` pooled
observer with idle teardown, weak `docSheets`; `account-broker` 5 cookies, `MAX=20`, `addingTabs`
pruned; `account-switcher` weak maps, listeners removed; `public-browser` `itemRefusals` 1,000,
concurrency 2; `directory-store` slices; `popup.js` weak `searchTextByRow`; `unified-search`
`peopleCountCache` 16, `imageCache` 160, `rowCache` 160, heights 320/2000, `dayRows` 80, `destroy()`
symmetric; `search-core` 20 rooms / 5,000.

---

# Part 7 — Visual search

Scope: `visual-search.js` (5,034), `visual-search-model.js` (769), `visual-search-broker.js` (738).

## V-01 — Every DOM mutation triggers a full-page rescan
- **Severity:** High
- **Location:** `visual-search.js:918`, `:1008`, `:1012-1041`, `:1277-1364`, `:4246-4250`, `:4729-4744`, `:4802`
- **Trigger:** Any `childList` change anywhere in `document` while visual search is enabled.
- **Evidence:** observer on `document` `{childList,subtree,attributes:['blurred']}`; `handleMutations`
  marks urgent for any non-`[data-rt-ui]` record and calls `schedule(true)`; `sync()` then runs
  `syncPostMenus` (`querySelectorAll('shreddit-post')` + per-post query), `syncMediaLenses`
  (`querySelectorAll('shreddit-post')` + 5 queries per post), `syncNativeMediaViewer`.
- **Why it grows:** cost per batch is O(posts+tiles), and the post set grows with infinite scroll;
  text-node churn keeps firing.
- **Bound:** none; `schedule` coalesces callbacks, not work.
- **Fix:** classify records first, queue changed nodes, accept a node set in the sync functions.

## V-02 — Unthrottled scroll handler scans the whole gallery per event
- **Severity:** High
- **Location:** `visual-search.js:912`, `:865-875`, `:3470-3505`
- **Trigger:** Any scroll while a result host or native media feed is mounted.
- **Evidence:** `window.addEventListener('scroll', this.onScrollPause,{passive:true})`; `onScrollPause`
  calls `settlePreviews()`, which does `root.querySelectorAll(PREVIEW_TILE)` over the whole gallery,
  then `.slice(0,60).map(previewMode)` (3 `matchMedia` per tile); after the debounce, `pickInView`
  rects every tile.
- **Why it grows:** query and layout cost scale with loaded results (up to ~2,000 tiles) per scroll event.
- **Bound:** the `.slice(0,60)` limits `previewMode` only; `pickInView` uncapped.
- **Fix:** rAF-throttle; keep a live `Set` of preview tiles; one `IntersectionObserver`; cache
  `canHover`/`reducedMotion` per settings change.

## V-03 — Parks retain up to six detached full result trees, each unbounded
- **Severity:** High
- **Location:** `visual-search.js:803`, `:1616-1647`, `:23`, `:22`, `:1477`, `:1702`, `:2765`, `:2568`
- **Trigger:** Leaving a Visual route by any path that calls `savePark()`.
- **Evidence:** `parks` Map stores `{host,state}`; `MAX_PARKS=6` and `PARK_TTL_MS=15 min` are enforced;
  the host contains the full masonry and every tile/image; `state.items` retained too.
- **Why it grows:** the bound is trees, not nodes; a 20-page search pins hundreds of tiles for 15 min;
  six parks pin thousands.
- **Bound:** 6 entries, 15 min; no per-tree node/byte cap.
- **Fix:** keep `state.items` only and rebuild the host on return, or strip the host to a skeleton.

## V-04 — Result list and masonry grow without a UI cap
- **Severity:** High
- **Location:** `visual-search.js:1868-1905`, `:2738-2752`, `:1496`, `:2767`; `broker:317-318`; `model:18,440`
- **Trigger:** Infinite-scroll sentinel → `loadMore()`.
- **Evidence:** `loadMore` pushes every unseen item into `st.items` and appends tiles; nothing is removed;
  `seenUuids` dedupes but never shrinks.
- **Why it grows:** 10–40 tiles/page × up to 50 pages, each ~10–15 elements plus an image.
- **Bound:** de-facto 50 pages via the broker/model; no explicit UI cap.
- **Fix:** cap rendered tiles (~300), drop off-screen columns, stop explicitly at `MAX_PAGE`.

## V-05 — Video blob cache bounds count, not bytes; in-flight fetches uncapped
- **Severity:** Medium
- **Location:** `visual-search.js:24`, `:3254-3266`, `:819`, `:4973-4974`; `broker:13`, `:652-654`
- **Trigger:** Hovering/opening video results.
- **Evidence:** `MAX_VIDEO_BLOBS=4`; broker allows `MAX_VIDEO_BYTES=16,000,000`; `videoFetches` keyed by
  URL with no size limit.
- **Why it grows:** 4 × 16 MB ≈ 64 MB of live Blob data plus object URLs; each fetch transiently holds
  ~21 MB base64.
- **Bound:** 4 blobs / 64 MB; no byte budget, no fetch cap.
- **Fix:** evict by total bytes (~24 MB LRU), lower `MAX_VIDEO_BYTES`, abort pending fetches.

## V-06 — Broker bounds concurrency, not queued work; disable does not stop in-flight work
- **Severity:** Medium
- **Location:** `visual-search-broker.js:21`, `:37`, `:109-119`, `:307-312`, `:524-552`, `:577-632`; `visual-search.js:150-165`
- **Trigger:** Bursts of visual-search messages and slow upstream.
- **Evidence:** `MAX_CONCURRENT=3`; `waiters` pushes a resolver per waiting request with no cap or
  timeout; `readUploadAddress` can hold a slot 30 s; the page races a timeout but never cancels the
  worker request; disable clears the cache but an in-flight `runQuery` repopulates it.
- **Why it grows:** queued requests unbounded in count and lifetime; one 30 s upload blocks autocomplete.
- **Bound:** 3 active; queue none.
- **Fix:** cap waiters, add a per-request abort/deadline, gate `setCached` on a settings generation.

## V-07 — Broker cache is count-bounded but byte-unbounded
- **Severity:** Medium
- **Location:** `visual-search-broker.js:20`, `:35`, `:133-140`; `model:230`, `:473`
- **Trigger:** Each successful query/related/autocomplete/resolve-post.
- **Evidence:** `MAX_CACHE_ENTRIES=30`, TTL 5 min; values can hold 40 items × `title` 500 + `srcset` 4096.
- **Why it grows:** several MB retained for 5 min, no byte accounting.
- **Bound:** 30 entries / 5 min.
- **Fix:** track approximate size and evict on a byte budget; drop `srcset` before caching.

## V-08 — `renderHost` rebuilds the whole masonry on every state change
- **Severity:** Medium
- **Location:** `visual-search.js:2195-2283`, `:2271`, `:2277`, `:2281`, `:2754-2769`
- **Trigger:** Status transitions during load/poll, filter change, breakpoint change, errors/retries.
- **Evidence:** `renderHost` builds controls/banner/chips and `buildResultsMasonry(st.items,st)`, which
  recreates every tile, then `host.replaceChildren(...)`.
- **Why it grows:** O(all loaded results) DOM construction plus image re-requests per rebuild.
- **Bound:** none.
- **Fix:** split stable regions; rebuild masonry only when items/columns change; reuse tiles by `uuid`.

## V-09 — `restorePlayer` polls the whole document 10×/s for 10 s
- **Severity:** Medium
- **Location:** `visual-search.js:1155-1266`, `:639`, `:1203`, `:662-677`
- **Trigger:** Returning from a Visual search to the post it started from.
- **Evidence:** `until=now+10s`; `setTimeout(attempt,100)`; `attempt` calls `postById()` which runs a
  document-wide `querySelectorAll` with four id variants.
- **Why it grows:** up to 100 full-document scans per return on a long feed.
- **Bound:** 100 tries / 10 s.
- **Fix:** one `MutationObserver`/`IntersectionObserver`, or back off 100→250→500 ms.

## V-10 — `schedule()` does not track or cancel its rAF and does not reset its flags
- **Severity:** Low
- **Location:** `visual-search.js:1044-1060`, `:4938-4983`
- **Trigger:** A non-urgent schedule while the tab is hidden, or teardown between schedule and frame.
- **Evidence:** `queued=true` then `requestAnimationFrame(run)` with no stored handle; `run` clears
  `queued/queuedFrame`; `teardownActive` never clears them.
- **Why it breaks:** rAF pauses in hidden tabs, so `queued` stays true and urgent syncs are dropped until
  visibility returns.
- **Bound:** none; self-heals on visibility.
- **Fix:** store, cancel and zero the frame; reset `queued` in teardown.

## V-11 — `teardownActive` leaves handles/objects alive
- **Severity:** Low
- **Location:** `visual-search.js:4938-4983`, `:826`, `:873`, `:2966-2981`, `:1716`, `:5021`
- **Trigger:** Visual search disabled, or settings load failure.
- **Evidence:** `settleTimer`/`lensTimer` not cleared; `fileInput` appended to `<body>`, removed only in
  `destroy()` which is never called in production; `unmountVisualHost` early-returns, leaving `state`;
  `players` not swept.
- **Why it grows:** one hidden input for the page lifetime; a stale `state` can retain a detached masonry.
- **Bound:** `fileInput` 1 node; `state` one gallery; `players` normally 0–2.
- **Fix:** clear timers, remove `fileInput`, always null `state`/`mountedMain`, sweep `players`.

## V-12 — Tab shadow observer can outlive the search route
- **Severity:** Low (suspected)
- **Location:** `visual-search.js:3948-3960`, `:4041-4059`, `:4904-4906`
- **Trigger:** A page with `#search-results-page-tabgroup` whose URL `searchScopeFromUrl` does not recognise.
- **Evidence:** the observer disconnects only when `tg` is absent; if `tg` exists but `scope` is null the
  function returns before the disconnect; `tabShadowTarget` keeps the shadow root.
- **Why it grows:** a detached shadow root + observer retained until the next recognised search route.
- **Bound:** one observer/shadow root. **Measurement:** navigate to such a route and check
  `tabShadowTarget` is non-null and still schedules.
- **Fix:** disconnect whenever `!scope` (move the check before the return).

### Part 7 — claims contradicted
1. "up to 12 detached masonry trees" — `MAX_PARKS=6`; no `urlParks`.
2. "`state` never nulled" — `this.state=null` at `:1701,1725`.
3. "`videoBlobs` not revoked" — revoked at `:3260,4973`.
4. "`suppressClickTarget` leaks" — cleared at `:4497`, `:4970`.
5. "`tabShadowObserver`/`visualTabScrolled` leak" — `teardownSearchTabs` handles it; only V-12 remains.
6. "`syncMediaLenses` + `html[data-rt-vs-closing] *` double reflow" — selector does not exist in these files.
7. Spec "single active `blob:` URL" — up to 4.
8. Spec "`parks`/`urlParks`" — only `parks`.
9. "multi-MB `sessionStorage` seeds" — a few hundred KB under 8/4-entry caps.
10. Broker comment "bounds … cache" — entry count only.

### Part 7 — checked clean
Object URLs all revoked; timers cleared; `restoreFrame` cancelled and zeroed; document listeners
symmetric in `destroy`; `parks` cleared on teardown; hidden nodes pruned; `uploadPreviews` 8;
`nativeVideoLookups` 20; `pendingReads` deleted on settle; `withSlot` releases in `finally`;
`readBoundedText/Bytes` abort over budget; `parseGridCells` 40; `parseSuggestions` 12/8;
`safeImageUrl`/`safeSrcset` capped.

---

# Part 8 — Video and media

Scope: `video-control.js` (3,608), `video-overlay.js`, `embed-player.js`, `download-ui.js`,
`download-model.js`.

## M-01 — Any DOM mutation schedules a whole-document rescan
- **Severity:** High
- **Location:** `video-control.js:595-596`, `:1010-1070`, `:2031`, `:2900-2910`, `:3084-3085`
- **Trigger:** Every observer batch on `doc.documentElement` (`childList`, `subtree`,
  `attributes:['collapsed','blurred']`).
- **Evidence:** `schedule()` sets a 200 ms timeout to `scan()`, which runs `querySelectorAll(MEDIA_NODES)`,
  `Overlay.styleNative`/`bindPlayer` per player, `querySelectorAll(ANY_EMBED)`, then `parkIdle()`
  (another full `ANY_EMBED` query). `exclusive()` and `pickInView()` repeat full-document patterns.
- **Why it grows:** the trigger set is the whole document (chat appends, feed appends); nothing scopes to
  `record.addedNodes`.
- **Bound:** none; 200 ms debounce only.
- **Fix:** pass records into `schedule()` and scan only added subtrees; full `scan()` for route/settings.

## M-02 — `parkIdle` claims one layout but forces one reflow per embed
- **Severity:** High
- **Location:** `video-control.js:2028-2036`, `:1663`, `:1855`, `:1877`, `:1904-1909`
- **Trigger:** End of every `scan()` when `embedStart` is overridden.
- **Evidence:** the comment says "one layout instead of one per embed"; the first loop batches
  `getBoundingClientRect`, but the second calls `syncIdleEmbed` → `cover()` (`getComputedStyle` then
  `embed.style.position` write) → `paintPoster` (`getBoundingClientRect`, `getComputedStyle`).
- **Why it grows:** each iteration reads layout after the previous iteration's writes: 2 forced layouts
  per active embed per scan.
- **Bound:** none.
- **Fix:** hoist reads into the measurement pass; defer `paintPoster` to a write-only pass.

## M-03 — `preparePosters` interleaves layout reads with writes
- **Severity:** Med-High
- **Location:** `video-control.js:1784-1794`, `:1799`, `:1855`, `:1877-1884`
- **Trigger:** `observePoster()` queues a microtask `preparePosters()`.
- **Evidence:** the loop measures all pending nodes and sorts, clears the set, then `preparePoster(node)`
  per node, each doing `getBoundingClientRect`/`getComputedStyle` after the previous node's writes.
- **Why it grows:** forces layout before paint on every mutation burst that adds cards.
- **Bound:** `posterNodes` drained each flush; work per node.
- **Fix:** two passes — measure all, then act with a pre-measured rect.

## M-04 — `watchEmbed`'s observer reacts to its own injected nodes
- **Severity:** Medium
- **Location:** `video-control.js:1977-1990`, `:1664-1676`, `:1705-1713`, `:1884`
- **Trigger:** Any `childList` change inside an embed's shadow root.
- **Evidence:** the self-write filter whitelists only `[data-rt-ui]`, `[data-rt-pre-still]`,
  `[data-rt-parked-still]`; `preStill` also appends `[data-rt-pre-mark]`, `cover` appends
  `[data-rt-parked-cover]`/`-play`/`-label`, `ensureShield` appends `[data-rt-embed-shield]`.
- **Why it grows:** 2–3× re-entry per change, each doing `elementFromPoint` and layout reads.
- **Bound:** converges by node existence; no counter.
- **Fix:** whitelist all injected attributes or set `data-rt-own` on every injected node.

## M-05 — `posterConsumers` holds strong DOM refs, no cap, no teardown clear
- **Severity:** Medium
- **Location:** `video-control.js:306`, `:1803-1818`, `:640-644`
- **Trigger:** `warmPoster(url,embed)` while the URL's quality is unknown.
- **Evidence:** `Map<url, Set<embed>>`; deleted only in the image `load`/`error` handler; `deactivate()`
  does not clear it; `repaint` returns early when `dead`.
- **Why it grows:** a hung/aborted preload pins every embed that ever tried that URL, past removal.
- **Bound:** none.
- **Fix:** cap (LRU 64) and store `WeakRef`s; clear in `deactivate()`.

## M-06 — `deactivate()` teardown gaps
- **Severity:** Medium
- **Location:** `video-control.js:598-645`, `:406`, `:613-614`, `:918`, `:934`, `:2778`, `:313`
- **Trigger:** Feature disabled while a scroll frame/hold/poster load is pending.
- **Evidence:** `directScrollFrame` never cancelled or nulled; `applyDirectEmbed` has no `active` guard;
  `endHoldPreview` not called, so `ringTimer`/`timer` survive (they check `dead`, not `active`);
  `warmPoster`'s `repaint` checks `dead`, so it writes DOM after disable; `warmedPosters`,
  `posterConsumers`, `posterQuality`, `frames`, `gesture.path` not cleared.
- **Why it grows:** work and handles outlive the active session; a disabled feature still starts an embed.
- **Bound:** individually small; none released on disable.
- **Fix:** cancel+zero the frame, call `endHoldPreview`, guard on `this.active`, clear the maps.

## M-07 — `embed-player.js` keeps a document-wide observer alive indefinitely
- **Severity:** Low-Medium
- **Location:** `embed-player.js:247-258`, `:245`, `:307`, `:320`, `:430`; `video-control.js:2015`
- **Trigger:** Any command to a player with no `<video>` yet.
- **Evidence:** `ensureDiscovery()` creates a `MutationObserver` on `document` + a 15 s timer;
  `flushPending` stops it only when nothing is pending; `syncIdleEmbed` sends `pause` on every scan.
- **Why it grows:** a page that keeps commanding a frameless player holds the observer permanently; each
  mutation runs `document.querySelector('video')`.
- **Bound:** 15 s per arm; no bound on re-arms.
- **Fix:** re-arm only on a false→true `waitingForVideo` transition; drop after N arms.

## M-08 — `onFrameMessage` walks every tracked frame on every page message
- **Severity:** Low-Medium
- **Location:** `video-control.js:481-483`, `:586`
- **Trigger:** Every `postMessage` on the page.
- **Evidence:** `for(const [frame,state] of this.frames)` runs before any origin/source filtering.
- **Why it grows:** O(tracked iframes) per message; Reddit and chat post messages continuously.
- **Bound:** none.
- **Fix:** `Map<WindowProxy, frame>` for O(1) lookup on `event.source`.

## M-09 — Poster re-extraction on every intersection change
- **Severity:** Low-Medium
- **Location:** `video-control.js:2985-2988`, `:128-136`, `:589`
- **Trigger:** `onVisibility` for a feed embed.
- **Evidence:** `paintPoster` → `nativePoster` → `embedPosters` (builds arrays, `new URL` per attribute,
  regex per candidate) → `posterUsable` → `warmPoster`; thresholds `[0,0.5,0.6,1]`.
- **Why it grows:** up to 4 crossings per embed per scroll pass, re-deriving unchanged URLs.
- **Bound:** none.
- **Fix:** memoize `embedPosters` on the element, invalidated on `childList`.

## M-10 — `activeRestores` bounded by a re-armable timer
- **Severity:** Low (suspected)
- **Location:** `video-control.js:297`, `:3321-3324`, `:3367-3372`, `:3416-3425`
- **Trigger:** A video restore while Reddit re-attaches/reloads the player.
- **Evidence:** each restore holds `post`/`player`/`video`, two listeners and a shadow-root observer;
  `refreshTimer()` sets `dispose()` at 3.5 s; `onEmptied` calls `refreshTimer()` every time.
- **Why it may grow:** a player that keeps emptying keeps one restore alive indefinitely.
- **Bound:** 3.5 s unless re-armed.
- **Measurement:** log `activeRestores.size` and timer re-arms while scrolling a card in/out 20×.
- **Fix:** cap re-arms or dispose on a hard deadline.

## M-11 — `watchedEmbeds` "leak" — not confirmed
- **Severity:** Low
- **Location:** `video-control.js:306`, `:1015-1017`, `:1978-1989`; `post-model.js:706-740`
- **Evidence:** `watchedEmbeds` is a `WeakElementMap` (WeakMap + WeakRef set + `FinalizationRegistry`);
  cleaned in `scan()`, `configure()` and `deactivate()`.
- **Why it is not a leak:** it cannot retain embeds.
- **Residual:** one `MutationObserver` per live embed (`subtree:true`) whose callback closes over the
  embed; a detached embed's observer survives until the next debounced scan (≤200 ms).
- **Bound:** N live embeds.
- **Fix:** none needed; the perf-audit claim is stale.

## M-12 — `download-ui` document-wide observer for the session
- **Severity:** Low
- **Location:** `download-ui.js:59-60`, `:99-130`, `:147-152`
- **Trigger:** Every mutation in the document while download UI is enabled.
- **Evidence:** observer on `document` with `childList/subtree/attributes:['post-type']`; `dirtyPosts`
  strong `Set` drained by a 16 ms timer; disconnected on `setEnabled(false)` and `destroy()`.
- **Why it matters:** by design rather than a leak, but every mutation (including chat) is delivered and
  walked.
- **Bound:** 16 ms drain; observer unbounded by design.
- **Fix:** scope the observer to the feed, or accept as documented.

### Part 8 — claims contradicted
1. `parkIdle` comment "one layout instead of one per embed" — false (M-02).
2. "At most once a frame … not at all once a scan found no embed" (`:404`) — the handle is never
   cancelled/nulled on `deactivate()` and its callback is not gated on `active` (M-06).
3. `watchEmbed` self-write filter — whitelists 3 of 6+ injected node types (M-04).
4. "`video-control` leaks `watchedEmbeds` observers" — not reproduced (M-11).
5. "`activeRestores` leak" — bounded except the `emptied` re-arm (M-10).
6. "Two reads at a time, in the order given" — concurrency bounded, work is the full list.

### Part 8 — checked clean
`posters` 512; `posterQuality` 512; `warmedPosters` 48 (deleted only on settle); sets of live DOM nodes
all scan-cleaned (`players`, `feedEmbeds`, `detailEmbeds`, `managedViewport`, `posterDeferred`,
`posterNodes`); weak containers throughout; `video-overlay` weak maps and `dispose`; `download-model`
`MAX_FILES` enforced; `download-ui` single-flight, listeners removed; no object URLs in these files.

---

# Part 9 — Scroll, mute, misc

Scope: `smooth-scroll.js`, `page-arrival.js`, `text-select.js`, `post-menu-dom.js`, `content-mute.js`,
`mute-model.js`, `mute-broker.js`, `native-labels.js`, `android-app-prompt.js`,
`mobile-home-header.js`, `reverse-search.js`, `raffle-ui.js`, `redaction-ui.js`, `profile-notice.js`,
`archive-view.js`.

## X-01 — `content-mute` rescans the document per mutation and four times per route
- **Severity:** High
- **Location:** `content-mute.js:416`, `:441`, `:470`, `:524`, `:388-394`, `:397`
- **Trigger:** Any added post/comment batch, any SPA route, any rule expiry.
- **Evidence:** `applyTo()` ends with an unconditional `refreshPeekBar()`, which runs
  `querySelectorAll('[data-rt-muted="true"], [data-rt-muted-comment]')` over the whole document;
  `onMutations()` calls `applyTo(found)` per batch; `applyAll()` runs `querySelectorAll(UNITS)`;
  `onRoute()` schedules a scan **and** three timers at 200/700/1600 ms, each calling `applyAll()`.
- **Why it grows:** work is proportional to units in the DOM, which grows with every page; a route costs
  four full passes.
- **Bound:** none; memory is bounded, main-thread work is not.
- **Fix:** maintain muted counts incrementally; pass changed units; collapse the three route timers.

## X-02 — `reverse-search` rescans every post on scroll, mutation and blur
- **Severity:** High
- **Location:** `reverse-search.js:57`, `:65-72`, `:105-108`, `:117-142`, `:69`, `:72`
- **Trigger:** Scroll while the lens is on (300 ms debounce), any added `shreddit-post`, any `blurred`
  change, route while the lens is on.
- **Evidence:** `syncLenses()` iterates `document.querySelectorAll('shreddit-post')` and per post does
  `querySelector` for the media box and lens, `usable(post)` (another query), and `getComputedStyle(box)`
  when adding. No `destroy()`; `blurObserver` and listeners are never disconnected.
- **Why it grows:** every scroll step schedules a pass over all posts; `blurObserver` fires per change.
- **Bound:** none; cost O(all posts).
- **Fix:** keep a `WeakSet` of posts already lensed; process only added/removed; `IntersectionObserver`;
  disconnect when off; add `destroy()`.

## X-03 — `native-labels.update()` full chat scan and IPC per refresh
- **Severity:** High
- **Location:** `native-labels.js:124-164`, `:129-138`, `:140-142`, `:63-67`, `:21`; `content.js:983`
- **Trigger:** Every `refresh()` in `content.js`.
- **Evidence:** builds `people`/`rooms` from the whole directory, awaits `RCSData.request('native-bindings',…)`,
  then scans every room/message via `A.messages(room,{includeNontext:true})`, calling `label()` on each;
  `label()` with no person calls `restoreScope()`, which walks **all** patches.
- **Why it grows:** O(all rooms × all messages) per refresh, not just changed rooms; the IPC is re-sent
  each refresh; detached patches survive until the next update or `clear()`.
- **Bound:** scan bounded by chat DOM; `patches`/`badges` bounded only by the next update.
- **Fix:** diff the directory by revision; per-scope patch sets; skip the IPC when unchanged.

## X-04 — `text-select` walks the whole card and forces layout per scroll delta during a drag
- **Severity:** Medium
- **Location:** `text-select.js:74-117`, `:186-197`, `:199-207`, `:225`, `:233`, `:18`, `:92`, `:97`
- **Trigger:** Drag starts on a card; every `scrollY` change while the drag is live.
- **Evidence:** `lines()` creates a `TreeWalker`, loops up to `MAX_NODES=4000`, calls
  `range.getClientRects()` per text node and `getComputedStyle` per ancestor box; caches are per call.
- **Why it grows:** one full walk + forced layout per text node, repeated on every scroll during a drag.
- **Bound:** 4,000 nodes per call; no cross-call cache or rAF throttle.
- **Fix:** translate cached line rects by the scroll delta; debounce to one per rAF; cache computed styles.

## X-05 — `page-arrival` scans all units per click and allocates 40 `WeakRef`s
- **Severity:** Medium
- **Location:** `page-arrival.js:16-28`, `:30`, `:40`, `:64-70`, `:9`
- **Trigger:** Capture-phase click on anything containing a link, Enter on a link, `navigation.navigate`.
- **Evidence:** `remember()` → `units()` → `main.querySelectorAll(UNITS)`, materializing every match
  before the loop, stopping at `MAX_UNITS=40`, pushing `new WeakRef(unit)`.
- **Why it grows:** refs are bounded at 40, but the scan is O(all units) per click, including clicks
  that do not navigate.
- **Bound:** 40 refs; scan unbounded.
- **Fix:** cache the unit list and refresh from mutations; check `address()` first.

## X-06 — `dismissedBanners` grows for the tab lifetime
- **Severity:** Medium
- **Location:** `content-mute.js:240`, `:498`, `:691`, `:2093-2121`
- **Trigger:** Dismissing the "This post matches your mute rule" banner.
- **Evidence:** `Set` with only `.add(postId)`; `teardownAll()` and `onRoute()` do not clear it.
- **Why it grows:** one post id per dismissed banner, never released.
- **Bound:** none.
- **Fix:** clear in `teardownAll()` and on route change; or cap ~100.

## X-07 — `profile-notice` runs a document-wide observer on every page
- **Severity:** Low-Medium
- **Location:** `profile-notice.js:224-227`, `:158-191`, `:139`, `:187`, `:9-40`
- **Trigger:** Every DOM mutation from document start, plus `popstate`/`reddit:route`.
- **Evidence:** observer on `document` `{childList,subtree,attributes}` unconditional; on route events
  `Array.isArray(records)` is false, so `refresh` takes the full-document branches and runs two
  document-wide `querySelectorAll`s.
- **Why it grows:** never gated by route or `enabled`; every mutation and route pays.
- **Bound:** none.
- **Fix:** early-return in the observer when the path cannot need it; disconnect once settings are known.

## X-08 — `text-select` keeps a strong ref to the selected card after navigation
- **Severity:** Low (suspected)
- **Location:** `text-select.js:27`, `:187`, `:237`, `:276-279`
- **Trigger:** Select text on a card, then leave via Back/Forward or a keyboard shortcut.
- **Evidence:** `this.unit = press.unit`; `forget()` is called only on selection collapse or
  `configure(false)`; `down()` clears `press` but not `unit`; no route listener.
- **Why it grows:** one strong ref to a whole card subtree if the selection does not collapse.
- **Bound:** one unit; released on next collapse/disable. **Measurement:** check `unit.isConnected`
  after a Back navigation with a live selection.
- **Fix:** listen for `reddit:route`/`popstate` and call `forget()`.

## X-09 — `raffle-ui` schedules an uncoalesced rAF per wheel/touchmove and does not cancel on close
- **Severity:** Low
- **Location:** `raffle-ui.js:596`, `:597`, `:601-605`, `:609`
- **Trigger:** Wheel/touchmove over the raffle dialog while the "Exclude users" popup is open.
- **Evidence:** `popup.follow = () => requestAnimationFrame(popup.place)` with no frame guard;
  `placeUsers()` reads layout then writes styles; `closeUsers()` removes listeners but never cancels.
- **Why it matters:** dozens of wheel events per second, each forcing a layout read/write; a queued
  frame runs after close (it bails on `this.dialog?.popup`, so no node leak).
- **Bound:** one frame per event; no coalescing.
- **Fix:** `popup.frame ||= requestAnimationFrame(...)`, zero in the callback, cancel on close.

## X-10 — `post-menu-dom` does not cancel the submenu reposition frame on close
- **Severity:** Low
- **Location:** `post-menu-dom.js:113-129`, `:206-210`
- **Trigger:** Open the "Reddit Tweaks ›" flyout, then close it before the queued frame runs.
- **Evidence:** `onReposition` sets `state.frame`; `closeSubmenu()` clears `hoverTimer`, removes
  listeners, restores rows, removes the panel, but never cancels the frame.
- **Why it matters:** the handle stays set and the frame runs once after teardown.
- **Bound:** one frame per closed flyout.
- **Fix:** cancel and zero the frame in `closeSubmenu()`.

### Part 9 — claims contradicted
- `smooth-scroll` retains disconnected units / clears only on disable — **fixed in `63c1428` (today)**:
  `sync()` prunes on a same-area route (`:54`), `flush()` unwatches removed roots (`:85-89`), `clear()`
  runs on area change/disable (`:53`), `destroy()` releases everything (`:118`). The
  `comment-retention.json` artifact (`afterSameArea:180`) predates the fix.
- `post-menu-dom` injects a per-shadow `<style>` and dispatches a synthetic `resize` — false; one shared
  `CSSStyleSheet` via `adoptedStyleSheets`; no synthetic resize anywhere in `extension/`.
- `text-select` 600–2,400 `getComputedStyle` per mousedown — false as stated; measurement starts on drag.
- `raffle-ui` runaway intervals — false; no `setInterval`.
- `page-arrival` leaks 40 `WeakRef`s per click — half-true; refs are bounded and replaced; the scan is
  the cost (X-05).
- `content-mute` global observer when disabled — false; `watchDom()` is gated by `contentMuting`.

### Part 9 — checked clean
`mute-model` every cap enforced (500/12,000/2,000/50 ms/100); `mute-broker` serialized writes;
`mobile-home-header` observer scoped to `activeRoute`, rAF cancelled and zeroed; `archive-view` all
weak; `raffle-ui` status 200, dialog state dies with close; `redaction-ui` bounded per source, observers
disconnected, blob URL revoked; `android-app-prompt` weak state, observer disconnected, rAF zeroed;
`smooth-scroll` fixed; `post-menu-dom` shared stylesheet, listeners removed.

---

# Part 10 — Conflicts resolved between audits

Three audits disagreed. The code settles each:

1. **`nativeCapture.snapshots`: weak or strong?** The page-bridge audit said weak and marked the earlier
   finding stale. **It is strong.** `nativeEventRef = value => value?.event || value`
   (`page-bridge.js:419`) returns the event object; `state.snapshots.set(key, refs)` stores those
   (`:453`, `:472`, `:1847`). Only `clearBaselines` gets `weakEventRef` (`:1848`). The map is pruned when
   a room leaves `client.getRooms()` (`:491`), so it is bounded by room count — but it does pin each
   room's events while the room exists. → **C-01 stands.**
2. **Is `content.js`'s suspend branch reachable?** The chat-core audit said no (`SearchControl` has no
   `suspend`). **It is reachable.** `SearchControl`'s constructor returns `new RCSUnifiedSearch(...)` for
   list controls (`content.js:226`); `RCSUnifiedSearch` sets `kind:'list'` (`unified-search.js:66`) and
   defines `suspend`/`resume` (`:113-114`). `retainedLists` is populated and the `scrollFrame` defect is
   **live**. → **S-01 and S-06 stand.**
3. **`releaseHiddenNative` scope.** The comment claims the newest 15 filtered-out cards stay. The guard
   is `if(rt && !activity && !old)` (`post-discovery.js:3152`), so the cap does **not** apply to
   Hidden/Deleted, and never applies to our own parked cards. → **D-01 stands.**

# Part 11 — Cross-cutting: what is injected where

`manifest.json` ships **3.36 MB of JS (~55k lines) to every top-level Reddit page**, and **723 KB into
every iframe** (`all_frames: true` on blocks 0–2):

| Block | Files | JS | Frames | World | When |
|---|---:|---:|---|---|---|
| 0 page-bridge / chat page-world | 5 | 161 KB | **all** | MAIN | document_start |
| 1 chat core / store | 9 | 153 KB | **all** | ISOLATED | document_start |
| 2 chat UI / search | 9 | 409 KB | **all** | ISOLATED | document_idle |
| 3 post bridge | 5 | 328 KB | top | MAIN | document_start |
| 4 feed/filters/visual-search boot | 12 | 303 KB + 241 KB CSS | top | ISOLATED | document_start |
| 5 discovery/archive/video/unread | 39 | **2,008 KB** | top | ISOLATED | document_idle |

`content.js` is well guarded (it does not attach its document observer until chat exists, and backs off
its probe), but it still runs a settings round-trip on every page, and every block pays parse/compile on
every page whether or not its feature is used.

# Part 12 — Stale claims outside the four patterns

Collected from all nine audits. Each was checked at the cited line at `ea83590`.

| Claim | Reality |
|---|---|
| `post-broker.js:1` "bounded browser-session memory" | Entry-bounded (50), not byte-bounded |
| `page-bridge.js:1843-1844` reconnect avoids keeping events alive | Defeated by the strong snapshot (C-01) |
| Perf audit: `video-control` leaks `watchedEmbeds` | Weak map, cleaned; stale |
| Perf audit: `activeRestores` leak | Bounded except the `emptied` re-arm |
| Perf audit: `thread-restore` strong `patches`/`sharePatches` | `WeakElementMap`; the strong one is `feedAuthors.patches` |
| Perf audit: "up to 12 detached masonry trees" | 6; no `urlParks` |
| Perf audit: visual `state`/blobs/`suppressClickTarget` | All handled |
| Spec: "single active `blob:` URL" | 4 |
| Perf audit: "multi-MB `sessionStorage` seeds" | A few hundred KB |
| Perf audit: `unapproved-filter` `DOMParser` per row | One per tag |
| Perf audit: archive "4× `DOMParser`, 800 per 200" | 3 per new comment |
| Perf audit: archive `.json` per search visit | Cached per community |
| Perf audit: `SETTINGS_DEFAULTS` regex per call | Stale |
| Perf audit: `smooth-scroll` retains 180 units | Fixed today |
| Perf audit: `post-menu-dom` per-shadow `<style>` + synthetic resize | Shared stylesheet; none |
| Perf audit: `text-select` 600–2,400 styles per mousedown | Starts on drag; cached per call |
| Perf audit: `raffle-ui` runaway intervals | None |
| Perf audit: `page-arrival` leaks 40 `WeakRef`s | Bounded; the scan is the cost |
| Perf audit: `content-mute` observer when disabled | Gated |
| `removal-store.js:107` "full map never crosses to a page" | True for `lookup`; false for `read`/`readProofs` |
| `feed-controls-ux-plan.md:166` "Activity filters never release" | 15-cap is `parked`-only; Activity exclusion is in `post-discovery.js` |

# Part 13 — Verified directly by the main agent

Line-level re-reads, not taken from subagent reports:

- `post-discovery.js:3152` activity exclusion; `:376-385` observer before `idleRoute()`.
- `unified-search.js:101,113` stale `scrollFrame`; `content.js:226` + `unified-search.js:66` reachability.
- `comment-ergonomics.js:171,178-179` strong Sets.
- `own-removal.js:353,437` + `native-removal.js:13` scan/clone.
- `video-control.js:595,1010,2029` observer/schedule/parkIdle.
- `removal-store.js:96-100` full rewrite; `:169-176` `readProofs`.
- `page-bridge.js:419,453,1847` strong snapshot refs.
- `post-broker.js:518` entry-only cap; `:110` 3 MB transport.
- `visual-search.js:912,3470,20-24` scroll scan and park caps.
- `content-mute.js:470,524` per-batch document query; `dismissedBanners` never cleared.
- `subreddit-archive.js:16` uncached `make()`, `:350/371/372` three parses, `:1499` full rescan,
  `:311` `feedStash`.
- `content.js:24` `MessageIndex(Infinity)`; `:612,670` list rows.

# Part 14 — Not proven (one measurement each)

- Which strong-DOM maps hold a large share in the live tab (`nativeDecorations`, `recoveredBodies`,
  `comment-ergonomics` Sets, `thread-restore` sets).
- `subreddit-archive` `feedStash` and `visual-search` parks: node counts after a long session.
- `AccountProjection` size on the largest account (heap before/after one cold search).
- `content.js` `MessageIndex` totals after visiting 20 large rooms.
- Whether the `emptied` re-arm keeps a video restore alive indefinitely.
- One `ResizeObserver`-per-rail retention after 5–10 community navigations.
- `history-store` `trim` overshoot during a wide backfill.
- `visual-search` tab shadow observer with a null scope.
- Post-fix RSS/GC delta on the Deleted-profile view (the original 2 GB case).

# Part 15 — Suggested order of work

1. **Discovery parking** (D-01): qualify only unknown status; strip clones of filter-hidden cards and
   delete their `publishedCards` key; cap parked cards. Add a render-count test.
2. **Archive feed + comment retention** (F-01, F-02): cap `items`/`seen`/`cards`; add the tag-prototype
   cache; `nodes.delete` on removal.
3. **Per-mutation rescan family** (F-03, V-01, M-01, X-01, X-02): pass added nodes to the judge.
4. **Byte budgets** (P-01, V-07): `post-broker` and `visual-search-broker` caches.
5. **Chat index/projection caps** (C-02, C-03): finite `MessageIndex` limit; cap or drop per-account
   projections.
6. **Small releases** (S-01, X-06, T-06, T-03, T-04, D-07, F-08): zero `scrollFrame`, clear the Sets and
   maps, cap the caches.
7. **Docs**: fold the Part 12 corrections into `performance-audit-plan-2026-12-03.md`, and correct
   `feed-controls-ux-plan.md:166`.

---

# Implementation pass on `fix/resource-handling-and-chat-scroll`

The findings above describe the baseline at `ea83590`. The current pass kept the existing 0.72.0 preview and added the following corrections.

| Area | Addressed in this pass | Open work |
|---|---|---|
| Discovery (D) | Deleted checks unknown archive candidates in pairs and constructs a card only after verification (D-01). Recovery records and filter undo keys are weak (D-02). Discovery watches active surfaces and outgoing owned views (D-03). Card completion avoids a duplicate reconciliation and reuses the native-entry pass (D-04). Blocked-account probes keep 50 entries, and reset releases pending work and the pager (D-07, D-10, D-11). | Other filters and the general render queue still need wider retention work (D-05). Per-view result retention, archive refresh costs, and retired virtual slots remain (D-06, D-08, D-09). |
| Post bridge and broker (P) | 8 MiB estimated serialized payload and 50 cached entries (P-01), direct native-author avatar lookup (P-02), 50 shared transport waiters (P-03), one normalization per live post (P-04), 1,024 remembered identity placeholders (P-06). | Waiters lack individual cancellation. Status memoization, redaction retention, identity serialization, raffle recipients and the profile notice observer still need follow-up (P-05, P-07–P-10). |
| Threads and removal (T) | Removal monitoring seeds native card candidates once per active account and tracks subsequent mutations (T-01). Verdict updates write only affected storage buckets and marking alerts seen writes only metadata (T-02). Collapse and recovered feed-author undo state use weak keys, detached continuation buttons are unobserved, and self-comment credits reset and keep the latest 256 IDs (T-03, T-04, T-06, T-10). | Full verdict reads, full-thread rescans, thread-restore tracking, account verification work and listener gating need follow-up (T-02, T-05, T-07–T-09, T-11, T-12). |
| Feeds and archive (F) | Archive viewport recycling, tag prototypes, detached view cleanup, canceled scroll restoration, bounded released-community and status maps, rail teardown, and connected search bookkeeping (F-01, F-02, F-04–F-12). Native appends, replaced batches, and card fact changes update only affected feed units (F-03). | Route or filter changes, unfamiliar wrappers, and batches with more than 128 affected roots still reconcile the current feed. |
| Chat core and search (C, S) | Snapshot comparison no longer retains native event objects (C-01). Only the last searched account keeps a warm projection, subject to a 24 MiB estimate, and larger accounts search in disk batches (C-02). Large rooms stream saved history for the current query and release the full durable mirror (C-03). Global results retain compact excerpts and refresh only changed rooms and newly exposed rows when the worker can prove the revision (S-02). Filter rails release their observer (C-09). Suspend resets the scroll frame and removes derived result nodes, and reset releases the preview queue and derived window (S-01, S-06, S-08). Scroll window lookup uses a binary search (S-03). | Deep offset searches retain compact ranking keys through the requested page. Native-only or differing records can still grow with history, and each new query scans a large saved room (C-03). Global saved search holds compact descriptors for its loaded prefix and re-reads it when a scoped refresh cannot be proved (S-02). The projection update log, account/store lifetimes, inactive state, rebuild work, and suspended listeners outside the result window need further work. |
| Visual search (V) | Relevant mutations schedule a pass. Scroll settling ranks intersecting preview candidates (V-02) and gallery tiles release distant media and icons while retaining their layout, links and focus order (V-04). Large parked views retain metadata only, and result paging stops at 2,000 items. The worker has bounded admissions and a 2 MiB estimated serialized cache. Preview downloads and views clean up after disable or route exit, and restore checks back off (V-01–V-07, V-09–V-12). | Lightweight tile shells remain for each loaded result. Rebuilding the masonry still needs stable tile reuse (V-08). |
| Media (M) | Media mutations trigger discovery only when relevant. Embed and poster layout reads share batches, extension writes are filtered, asynchronous poster work drops DOM consumers and respects teardown, known frame messages have a direct lookup, and a player restore stops after at most 10 s (M-01–M-06, M-08, M-10). | Embed-player and download observer scope, poster re-extraction and provider-specific live timing need more coverage (M-07, M-09, M-12). M-11 was already weak at baseline. |
| Scroll and other surfaces (X) | Native identity labels reconcile changed chat elements and reuse unchanged bindings (X-03). Muting counts affected units, Reverse search lenses no longer follow scroll, mute dismissals and card selections clear on route change, and raffle and post menu frames are released (X-01, X-02, X-06, X-08–X-10). | Changes to retained identities and large native replacements still reconcile the current chat. Text selection measurement while dragging, page-arrival sampling, and the early profile notice observer remain (X-04, X-05, X-07). |

The chat scroll investigation reproduced a concrete jump when a short reply pane had no scroller of its own. The previous search reveal walked into the enclosing room. In Chromium the fixture's room moved from 70 px to 799 px before the change and stayed at 70 px afterwards. A reply in a scrollable pane still moved its own pane to 469 px. The signed-in live check could not open a reply pane because the room list had no rows, so normal room scrolling with a native reply thread open still needs a live check. No long-session heap measurements were collected in this pass.

Verification on the completed branch: 2,912 automated tests passed. Chromium package validation matched 123 files across source, unpacked folder, and ZIP. Firefox matched 124 files and reported zero lint errors, warnings, or notices.

## Archive paging follow-up

The archive feed, search, thread, and inline continuation follow the archive cursor past the earlier result caps. The nearby rows keep their native markup. Distant rows and reply branches keep a measured placeholder and rebuild on approach without another archive read. The active view keeps fetched records for backscroll, ordering and search. The browser fixture held 31 rendered cards midway through 500 results and kept the same page height on return. All 2,916 automated tests passed for this follow-up. Both browser packages matched their sources and unpacked files, and Firefox lint passed. Long-session JavaScript heap measurements and live long-archive checks remain open.

Deleted filter follow-up: current Reddit evidence is checked before rendering. The synthetic 100-record archive page creates one verified removal card, keeps the other candidate records available for All, and leaves the hidden staging container empty when the check finishes. All 2,919 automated tests passed, and the Chromium and Firefox preview packages verified. Signed-in live behavior for this follow-up remains unverified.

## High-severity follow-up

An offline Chromium gallery with 400 results kept the same 60,813 px document height and ten result requests as it moved from the top to the middle and back by keyboard focus. Mounted thumbnails measured 12, 21, and 12 at those positions. The fixture used stub responses and a real IntersectionObserver.

With 30,000 synthetic saved messages in Chromium's IndexedDB, the storage scan and the column projection returned the same 25 rows at offset 990 and the same total of 25,714. The storage scan took about 1.9 s, the cold projection build and search took about 1.9 s, and the following warm search took 22 ms in that run. Searches that exceed the projection budget repeat the storage scan. Timings are fixture observations. Live Reddit behavior and long-session heap or RSS improvements were unmeasured in this follow-up.

The final run passed all 2,931 automated tests. Chromium matched 123 packaged assets against the source and stable unpacked folder. Firefox matched 124 assets and lint reported zero errors, warnings, or notices. Both builds use the existing 0.72.0 preview version.

## Chat search follow-up

The large-room fixture streamed 600 saved messages with long bodies and located both an early and a late deep match across query changes. The active in-tab index stayed below ten records and still found a native-only message. Scrolling performed no new read. A 1,000-result global search fixture checked the account head and one changed room after an insertion. Deleting the inserted result fetched just the newly exposed row from the global prefix.

An offline Chromium run loaded the packaged extension scripts into a 12,000-message synthetic room with roughly 3,000 characters per saved body. It found the expected matches at both ends of the room and retained seven records in the active index after each query. Changing the query performed one saved read. This measures record retention in the fixture. Live Reddit heap and response times remain unmeasured.

All 2,934 automated tests passed. Source, ZIP and stable unpacked files matched for Chromium (123 assets) and Firefox (124 assets). Firefox lint reported zero errors, warnings or notices.
