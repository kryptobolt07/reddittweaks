# Own Removal Detection

> Living spec — edit in place when behavior changes; do not append dated diaries.

- **Updated:** 2026-12-08
- **Files:** `src/posts/own-removal.ts`, `src/posts/removal-model.ts`, `src/posts/removal-store.ts`, `src/posts/removal-broker.ts`, `src/posts/native-removal.ts`, `src/posts/post-page-bridge.ts`, `extension/public-browser.js`, `src/posts/post-discovery.ts`, `src/posts/post-broker.ts`, `extension/list-filters.js`
- **Tests:** `tests/unit/removal-model.test.cjs`, `tests/unit/removal-store.test.cjs`, `tests/dom/removal-broker.test.cjs`, `tests/dom/native-removal.test.cjs`, `tests/dom/native-removal-bridge.test.cjs`, `tests/dom/own-removal-checker.test.cjs`, `tests/dom/own-removal-monitor.test.cjs`, `tests/dom/removed-list.test.cjs`, `tests/dom/removed-profile-section.test.cjs`, `tests/dom/removal-popup.test.cjs`, `tests/unit/archive-removal-cache.test.cjs`, `tests/unit/public-browser.test.cjs`
- **History Archive:** `docs/archive/own-removal-detection-history.md`

Detects removals of the signed-in account's own posts and comments via incremental, budget-capped checks, native HTML/partials, an ephemeral credentialless signed-out frame, and optional Arctic Shift archive evidence. Read-only; in-browser only. Follows [interaction-lifecycle-contract.md](../guides/interaction-lifecycle-contract.md).

## 1. Settings & Defaults

| Key | Default | Behavior |
|---|---|---|
| `ownRemoval` | `false` | Master (**Check my posts and comments**). Off pauses auto checks; saved results & manual **Check everything** stay available. |
| `removalCheckRecent` / `removalCheckOlder` | `true` / `true` | Recent profile pages ≥15 min apart in visible signed-in tab; one older 25-item sweep window per periodic run from history (kept when master off; older works with recent off once history exists). |
| `removalFollowUps` | `true` | Follow-ups ~2 & ~60 min after new items (profile checks, fresh cards ≤10 min, or `unread-comments.js` `noteOwnItem`). |
| `removalCheckBrowsing` | `true` | Recheck due own cards on screen; off still shows stored/author-view pills. |
| `removalCheckOnOpen` / `removalCheckOnScroll` | `true` / `true` | Refresh newest activity on opening Removed; recheck stale saved cards near viewport on scroll (≤30/visit; independent of open check). |
| `removalShowCardStatus` | `true` | Independent toggle for red ban-icon pills on own cards. |
| `removalNotifications` / `removalNotify` | `false` / `false` | Toolbar badge (**Count new changes**, cleared on Removed open via `list-seen`, account-verified) & browser notifications (**Notify me**, 1/run, click opens Removed; requests optional `notifications` permission from popup click). |

Archive enrichment uses `archiveDiscovery` (**Use the archive**). Data clearing lives in Popup → Data (no popup summary/Recent changes).

## 2. States, Labels & Classification Rules

One state per item + optional flags (`locked`, `collapsed` [Crowd Control], `approved-after-auto`, `quarantined-community`, `restored-text`). Tooltips cite evidence source and end with result age.

| State | Label | Meaning & confidence |
|---|---|---|
| `visible` | *(none)* | Publicly visible (verified). Never inferred without positive evidence. |
| `removed-admin` | **Removed by Reddit** | `removal_reason`, or `anti_evil_ops`/`content_takedown`/`copyright_takedown`/`community_ops`, or `reddit` + Reddit banner (verified). |
| `removed-filter` | **Removed by Reddit's filters** | `removed_by_category: reddit` + filter banner (verified; *likely* for comments). |
| `removed-auto` | **Removed automatically** | `automod_filtered` (verified); or public removal with archive `[removed]` at `0 <= retrieved_on - created <= 25 s` (`AUTOMOD_LATENCY_THRESHOLD`, *likely*). |
| `removed-mod` | **Removed by moderators** | `moderator` (verified); or public removal where archive saw body visible (*likely*). |
| `removed-unknown` | **Removed: moderators or automatic** | Verified removed, actor unknown. |
| `deleted` | **Deleted by you** | Self-deleted (`[deleted]`, `deleted`/`author`). Excluded from Removed. |
| `unknown` | **Couldn't check** | Private/quarantined/employees-only/gold-restricted, failed read, or rate-limited. No badge; shown in summary. |

**Precedence (`RTRemovalModel.classify`):** (1) Author self-delete → `deleted`; (2) `removal_reason` or admin/filter category → `removed-admin`/`removed-filter`; (3) `automod_filtered` → `removed-auto` (verified); (4) `moderator` → `removed-mod` (verified); (5) Positive public removal (`[removed]`, empty body, removed markup on exact signed-out fragment): archive `[removed]` at `0..25 s` → `removed-auto` (*likely*), archive readable body → `removed-mod` (*likely*), else `removed-unknown`; (6) Positive public visibility + archive `[removed]` → `visible` + `approved-after-auto`; (7) Positive public visibility → `visible`; (8) Missing/unreadable/gated/403/429/challenge/unverified → `unknown`.

**Invariants:**
- **Positive proof only:** Visitor-profile absence, search omission, cursor exhaustion, `UNMODERATED`, or empty category never proves removal or visibility.
- **Fresh public beats stale:** Fresh public visibility overrides archive removal; fresh public removal overrides author text/`APPROVED`. Readable text alone never clears a known mod removal without fresh approval evidence.
- **Removed, then deleted:** With `archiveDiscovery` on, Arctic Shift history adds missing/self-deleted items with archive removal evidence (`removed_by_category`, `_meta.removal_type`, `[ Removed by moderator ]` retitle). Plain self-deletions excluded; shown as *"Removed, then deleted by you"* / *"no longer on your profile"* from snapshots (0 live-card fetches).
- **Evidence order:** Resolve cached, signed-in, visitor-profile & signed-out fragments **before** Arctic Shift lookups. Visible, explicit native-cause, self-deleted & private/quarantined items make 0 archive calls.

## 3. Reddit DOM Contracts, Endpoints & UI Surfaces

- **Identity gating:** Confirmed via `shreddit-app[user-logged-in][logged-in-user-id]` + native account drawer/author-ID mapping. Profile comment `user-id` is the **viewer** (never author). Stale saved usernames, URLs, or quoted replies never prove ownership. IDs: posts `^(?:t3_)?[a-z0-9]{1,10}$`, comments `^(?:t1_)?[a-z0-9]{1,32}$` (13-char IDs).
- **Endpoints (zero `.json`, `/api/*`, `oauth.reddit.com`, `old.reddit.com`):**
  - Signed-in: `/user/<me>/?sort=new`, `/svc/shreddit/profiles/profile_overview-more-posts/new/`, `/user/<me>/submitted/` (`profile_posts-more-posts` in walk).
  - Visitor: same routes via `public-browser.js` credentialless iframe (1/page, ≤2 pending, 60 s idle removal, 10 min refusal cooldown, bounded `Retry-After`, verified-session reuse).
  - Fragments: `/svc/shreddit/comment/<id>`, `/svc/shreddit/partial-feed-post/<id>` (comments may use `id="-post-rtjson-content"`). Item refusals pause only that item without dropping a healthy anonymous session.
  - Built cursors: `after=base64(fullname)` (unpadded). Bridge accepts observed active-account IDs; for stored IDs, worker `stored-read` checks account, lease, store membership, `^t[13]_[a-z0-9]{1,32}$`, and allowlisted same-origin path with `name=<me>`.
  - Arctic Shift: author posts/comments history (exclusive date cursors) & batched ID lookups (≤100 IDs/req).
- **Removed profile section:** Canonical `/user/<you>/hidden/?rt_view=removed` (legacy Overview `?rt_view=removed` hides Overview controls). Own-profile tab appended after last tab (`faceplate-tabgroup` `pages` incremented once defined, restored on teardown; strip scrolled once on select). Unified feed without Create/Feed options/sub-tabs; ignores `type=*` & `sort`/`rt_sort`. View pill kept or built (`buildViewPill()`) when Hidden is empty; **Filter** pill (`RTListFilters.Controls`: `Date`, `Post type`, `Community` with counts; syncs `rt_date`/`rt_type`/`rt_sub` in URL & View links) runs locally, never splits cache/park key, 0 reqs.
- **Removed search:** `/user/<you>/search/?rt_list=removed` reuses `#search-results-page-tabgroup` (`Posts`/`Comments`/`Media`; no `All`, invalid/`type=all` → `Posts`). Capture-click on `search-sort-dropdown-menu`, `filter-drawer`, `search_modifier*`, `search-results-page-tabs` keeps `rt_list`/filters. Date-window stops at lower bound. Empty search reuses `[data-testid="search-error-message"]` (no telemetry wrapper, 5-min cache, 204 px top). Uncounted saved rows omit counts; empty `faceplate-timeago` gets `<time>` at 600 ms.
- **Cards & scroll:** Red ban icon after timestamp (`data-rt-checking` dims during check); monitor skips Removed views. Re-renders preserve `shreddit-feed` `.virtualized-placeholder` order & mirror hidden state. Clicks in `shreddit-blurred-container`, `shreddit-spoiler`, `[blurred]`, or blur reveals skip card-click fallback.

## 4. Incremental Engine, Budgets, Lease & Freshness

| Limit | Value | At the limit |
|---|---|---|
| Automatic run requests | ≤ 5 | Remainder waits for next run; reported unchecked. |
| Account requests / hour | ≤ 40 | Waits until oldest timestamp expires; **Check everything** pauses/resumes while visible. |
| In flight per account | 1 lease/account (2 min run / 30 s item) | Others wait; tab close or `pagehide` frees lease. |
| Auto recent-run spacing | ≥ 15 min | Open, follow-up, on-screen checks share hourly cap. |
| Refusal (403/429, challenge) | Backoff 30 min → 4 h (doubling) | All paths wait; any success resets backoff. |
| Removed scroll rechecks | ≤ 30 / visit (~1/s) | Further stale cards keep existing result & age. |

Requests are charged at grant and refunded on report so crashed tabs still count. **Freshness:** created ≤7 d → 1 h; ≤90 d → 7 d; older → 30 d; currently removed → 24 h; Removed scroll → 1 h (≤7 d) else 24 h; self-deleted / private / employees-only / gold-restricted / quarantined → never.

- **Checker (`own-removal.js`):** Waits for loaded doc + 3 s quiet, takes lease (`recent`/`open`). Reads signed-in + visitor page 1; posts settle from author view; comments on visitor page = visible; absent `<10 min` wait; rest (follow-ups then newest) get ≤3 fragments, reserving 2 reqs for sweep (25-item window with most due items, total overdue tiebreak, via built cursor; ≤12 uncovered anchors set aside 1 h). Typical: 4 reqs (5 with sweep).
- **Monitor (`own-removal.js`):** Stored lookup (≤200 IDs/msg), paints pills, records author facts at 0 reqs, seeds ≤500 weak refs, tracks ≤100 visible candidates & ≤100 queue at 1/s (`lease purpose:item`; batches recent stale comments onto 1 visitor page-1 read).
- **Removed paging & Check everything (`post-discovery.js`):** `openRemovedFromStore` joins snapshots, item map & filters in worker → 25 matching rows/page with one tail loader (keeps scroll anchor on live inserts; native hydration 3 at a time leaving 1 bridge slot). Optional `open` check adds removals, marks approvals *"Approved — no longer removed"* until leave, drops deletions, keeps prior verdict on failure. Scroll observer (`rootMargin` 1 screen) checks closest stale card first, skipping off-screen ones. **Check everything** runs full walk (caps: 20,000 items, 1,000 visitor pages, 500 archive pages; confirmation re-read on last page; always-on Posts pass; top-down `revealRemovedPrefix()` [`data-rt-order-pending`]; top loader ≤10 s; item-map skip cache: 12 h visible / 24 h removed if ≤7 d, else 7 d).

## 5. Storage, Caching & Archive Pacing

| Key (`removal-store.js`, worker `storage.local`) | Owns | Bound |
|---|---|---|
| `rt-removal-v1:<owner>` (v3) | Change history & `since` baseline | 50 changes (seed never alerts) |
| `rt-removal-items-v1:<owner>:<bucket>` | Per-item metadata, state, confidence, reason, flags, link, checked/failed times, signature hash, proof kind | 64 buckets; 5,000 newest + removals, ≤20,000 total; zero text/bodies/creds |
| `rt-removal-sched-v1:<owner>` | Lease, hourly timestamps, backoff, follow-ups, visitor communities, sweep end | 40 timestamps, 50 follow-ups, 500 communities |
| `rt-removal-list-v1:<owner>` | Snapshot directory + 25-card batches for instant draw/search (text ≤4,000 chars); verdicts defer to item map | 2,000 items, 30 days |

- **Migrations & bridge:** First read merges v1/v2 verdicts, retired `rt-removal-proofs-v1` (deleted after), and saved list verdicts (newest wins) into v3 buckets; monolithic snapshots migrate lazily into 25-card batches. Bridge keeps `removalItemLimit = 20,000` LRU entries (~200 B each, `revisionHash` only).
- **Archive session cache (`chrome.storage.session`, never disk):** 512 entries / 2 MiB LRU (found 24 h, miss 1 h, history 6 h; failures never cached as misses). Shared 1 s queue; 100-ID batches (pooled ≤100 / 8 s during walks; immediate for items newer than first card); 7 d incremental history with 2 d overlap (`historyAt`); titles fetched only for removed archived comments. 4xx never pauses other reads; transient errors pause 1 min. Disabling clears cache & blocks stale writes.

## 6. Transitions

- **Tab hidden / visible (T35.1):** Stops timers/queue, cancels/ignores in-flight reads; foreground resumes once (no burst).
- **Account switch / sign-out (T35.2):** Cancels generation, discards old reports, releases lease, clears badges & Removed view.
- **Reload / Worker sleep (T35.3/T35.7):** Content scripts halt; worker restores lease (≤2 min), budget & backoff from storage.
- **Back / Forward to Removed (T35.4):** Refreshes parked view from store, drops prior approvals, restarts open check & scroll budget.
- **Master or trigger off (T35.5/T35.8):** Cancels affected path, drops pending work, releases timers/observers; keeps saved results & Check everything.
- **Route change / Edit / self-delete (T35.6/T9):** Auto runs wait for loaded doc + 3 s quiet; signature change invalidates item; self-delete never alerts.

## 7. Security, Performance & Honest Limits

- **Security:** Verified own items only; signed-out reads carry 0 owner cookies; Arctic Shift opt-in; optional `notifications` only (no `alarms`/host permissions); read-only.
- **Performance/memory:** 0 timers when master/triggers off; ≤1 timer/path; 1 shared `IntersectionObserver` (weak refs, ≤100 queue, ≤100 follow-ups) + 1 view-scoped scroll observer on Removed; ≤5 req & 1 batch write/run. Measured: 4–5 req/recent run; warm walk 212 → 36 Arctic Shift reqs; 60-row fixture reads 25 on open + 25 at tail touching only requested batches.
- **Honest limits:** Visible signed-in tabs only (no closed-tab polling). Needs `credentialless` iframes (absent in Firefox → signed-out comment verdicts unavailable; posts still classify via author view/archive). Account shadowban check (U3) & public mod logs unavailable/out of scope. Visitor page 1 lags minutes (`<10 min` absent comments wait). Built cursors on visitor route unmeasured (uncovered windows stay `unknown`). Curated-hidden communities caught when due; large profiles span sessions under 40 req/h cap; Removed search still walks.
