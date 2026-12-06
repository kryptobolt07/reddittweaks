# Shreddit First-Party Endpoint Fallback & Parity Plan (2026-12-03)

- **Status:** `in-progress` (identity, subreddit archive and raffle account reads migrated)
- **Progress:** `4 / 11` items complete
- **Branch:** `chore/repo-overhaul`
- **Last Updated:** `2026-12-06`
- **Related Specs:** `docs/specs/subreddit-archive-spec.md`, `docs/specs/raffle-spec.md`, `docs/specs/redaction-spec.md`, `docs/specs/unmoderated-filter-spec.md`, `docs/specs/video-control-spec.md`, `docs/specs/visual-search-spec.md`, `docs/specs/account-switcher-spec.md`

> **Scope:** Strictly covers (1) **primary-only** legacy Reddit `.json` / `/api/*` endpoints that have no Shreddit fallback today, and (2) **existing fallbacks with proven feature-parity gaps** vs. the legacy JSON responses.  
> **Live Evidence:** Measured read-only on signed-in Reddit via Playwright (`scripts/live/browser.mjs`) and Shreddit's live in-memory `SML.moduleRegistry` / `redditstatic.com/js/concat` frontend bundles (`artifacts/research/verify/shreddit-fallbacks/run1.json`–`run9.json`, `2026-12-03`).  
> **Companion Plans:** [Performance & Memory Audit Plan](performance-audit-plan-2026-12-03.md) · [Chat UX Audit Plan](chat-ux-audit-plan-2026-12-03.md).

---

## Live Research Summary (What Native Shreddit Actually Uses)

Inspecting Shreddit's live DOM, partials, and `SML.moduleRegistry` / `concat` frontend modules (`BCS08t2ESI`, `wGG0Lc_Ddv`, `IliGCTcQFx`, `B2740jw3WY`, `BrVsww9LLX`, `D2YuQpQ0h8`, `RwFFvksg4Q`) confirmed **one unified first-party GraphQL transport** plus **six native HTML partial/form families** that cover every legacy endpoint we still rely on:

| Native Shreddit Endpoint | Verified Live (`2026-12-03`) | What It Replaces |
|---|---|---|
| `POST /svc/shreddit/graphql` `{ operation, variables, csrf_token }` (`csrf_token` from `document.cookie`, `credentials: 'include'`) | `200 OK` (exact transport from `BCS08t2ESI.Ti`) | Legacy JSON metadata + writes (`modhash` not required!) |
| ↳ `operation: "Identity"` | `200 OK` → `redditor.{ name, id ("t2_..."), icon.url }`, `isModerator` | `/api/me.json` (identity, avatar, `t2_` owner) |
| ↳ `operation: "ModPermissions"` `{ subredditName }` / `"MyModeratedSubreddits"` | `200 OK` → `subredditInfoByName.modPermissions` / moderated sub edges | `/r/<sub>/about.json` (`user_is_moderator`) |
| ↳ `operation: "SubredditByName"` `{ name }` | `200 OK` → `{ __typename:"Subreddit", ... }` for live subs; `{}` for banned/private/quarantined | Fast ~150 B pre-filter replacing `/r/<sub>/about.json` |
| ↳ `operation: "RedditorIdByName"` / `"RedditorByName"` `{ name }` | `200 OK` → `redditorInfoByName.id` (`t2_...`), avatar, handle | Missing `userId` in `raffleUser` fallback |
| ↳ `operation: "PostWithoutSubreddit"` `{ id: "t3_..." }` | `200 OK` → `page.permalink` (`/r/<sub>/comments/...`) | Resolving post subreddit without `/comments/<id>.json` |
| ↳ `operation: "DeletePost"` (`{ input: { postId } }`), `"DeleteComment"`, `"UpdatePost"`, `"UpdateComment"` + `<edit-post-form>` (`/svc/shreddit/edit-post/<postId>`) & `/svc/shreddit/edit-comment` | `DeletePost` schema verified in `IliGCTcQFx` (`data.deletePost.{ok,errors}`); `<edit-post-form>` (`BrVsww9LLX`) verified to parse `<div data-edit-post-result="success\|error">`; `DeleteComment`/`UpdatePost`/`UpdateComment` confirmed in `wGG0Lc_Ddv` | `POST /api/del`, `POST /api/editusertext` (pending 1-step read-only check on an authored post/comment for `DeleteComment` & edit form/GQL field names) |
| `GET /svc/shreddit/mod/queue/<sub>/list?queueType=unmoderated&contentType=posts&sort=new&page=1&first=25` (+ `&after=<cursor>`) | Exact URL, pagination (`itemsPerPage=25`, `after`), and card selectors (`[slot="mod-queue-feed"] mod-queue-list-item, shreddit-post`) extracted from `B2740jw3WY` | `/r/<sub>/about/unmoderated.json` |
| `GET /user/<me>/{saved,upvoted,downvoted,hidden}/` + `/svc/shreddit/profiles/profile_<list>-more-posts/new/?name=<me>&after=...` | All 4 continuation endpoints returned `200 OK` | `/user/<me>/<list>.json` |
| `GET /user/<me>/{'',submitted/,comments/}?sort=<top\|controversial>&t=all` + `/svc/shreddit/profiles/profile_<view>-more-posts/<sort>/` | Verified `200 OK`, 25 cards/page with `after` cursor | `/user/<me>/<source>.json?sort=top\|controversial` |
| `GET /svc/shreddit/comment/t1_<id>` | `200 OK` → `<shreddit-comment>` (`author`, `thingid`, `parentid`, `postid`, `permalink`, `created`, `score`, `.md` body) | `/comments/<p>/_/<c>.json` & `/api/info.json` (`kind:'comment'`) |
| `GET /svc/shreddit/partial-feed-post/t3_<id>` | `200 OK` → `<shreddit-post>` (`id`, `author`, `post-title`, `subreddit-name`, `comment-count`, `permalink`, `created-timestamp`, `moderation-verdict`, `<shreddit-player poster preview>`, `<shreddit-embed html>`) | `/api/info.json` (`kind:'post'`), `raffleThread` post metadata, embed stills |
| `GET /svc/shreddit/user-hover-card/<name>` | `200 OK` → exact unabbreviated `<span data-testid="karma-number">`, exact ISO `<time datetime="..." data-testid="cake-day">`, `t2_` ID in `data-faceplate-tracking-context` & `chat.reddit.com/user/t2_...` | `/user/<name>/about.json` (fixes all 3 existing parity gaps!) |
| `GET /r/<sub>/` (`<guard-community-modal>`) | `200 OK` → explicit `is banned`, `is a private/premium community`, `is quarantined` | Banned/private/quarantined classification when `SubredditByName` returns `{}` |
| `GET /user/me/` (`redirect: 'follow'`) | `200 OK` → resolves to `/user/<me>/` | Final signed-in username fallback when DOM & `csrf_token` are absent |

---

## Architecture & Efficiency Principles

To avoid duplicated fetch code, repeated `403` round-trips, and extra bandwidth across features:

1. **One shared Shreddit GraphQL helper (`shredditGql(operation, variables, signal)` in `post-page-bridge.js`)**:
   - Reads `csrf_token` from `document.cookie` once per call (never exposed outside page world), validates same-origin `/svc/shreddit/graphql`, enforces response byte cap + `429` cooldown + `AbortSignal`.
   - Zero `modhash` dependency for any Shreddit GraphQL read or write.
2. **Session-sticky transport latches (zero repeated `403`/`410` probes)**:
   - Maintain per-endpoint sticky latches (e.g. `preferShreddit = { info, aboutSub, aboutUser, ownList, modQueue, comments, redactWrites }`, TTL 24h on `403`/`410`). Once Reddit refuses a legacy `.json` or `/api/*` route once in a tab, every subsequent call jumps straight to the Shreddit path with **zero wasted round-trips**.
   - For endpoints already confirmed `403` live (`/api/info.json`), default directly to Shreddit first without probing `/api/info.json` at all.
3. **Zero-network DOM fast paths first, tiny JSON before heavy HTML**:
   - Always read already-mounted DOM first (`RTNativeRemoval.identity`, `<shreddit-app logged-in-user-id>`, `guard-community-modal`, `shreddit-post-overflow-menu[is-moderator]`, already-loaded `/user/<me>/<list>/` page 1).
   - For community state (`SubredditByName`, ~150 B) and mod status (`MyModeratedSubreddits` / `ModPermissions`, ~200 B, cached per session), prefer compact GraphQL JSON over 300 KB full-page HTML; fetch `/r/<sub>/` HTML **only** for the rare non-live community.
4. **One shared native profile card/list parser**:
   - Unify `historyListing`, `redactNativePage`, and the new `ownListNativePage` so `shreddit-post` and `shreddit-profile-comment` parsing + `faceplate-partial` continuation handling live in one tested helper.

---

## Implementation Plan (`11` Items across `4` Waves)

### Wave 1 — Shared Infrastructure & Already-Broken / High-Impact Parity Fixes

- [x] **S01** Shared Shreddit GraphQL transport and signed-in identity without `/api/me.json`.
  - `shredditGraphql(operation, variables, signal)` and `redditRateLimited(response)` in `post-page-bridge.js` read the `csrf_token` cookie per call, post same-origin with `redirect: 'error'`, and share the bridge's Retry-After cooldown.
  - **Live correction (2026-12-06):** `Identity` returns `redditor.{displayName, id, icon}` and no `name`. The 2026-12-03 capture had relabelled `displayName` while redacting it, and a display name is not proof of the username, so `Identity` is not used to name the account.
  - `shredditIdentity()` returns nothing on a signed-out page. Otherwise it uses the page's own identity (`RTNativeRemoval.identity`), else the profile Reddit redirects `/user/me/` to (the body is never read, and the page's logged-in ID must be unchanged afterwards). The name is kept per account ID for the page, at most 4 IDs. `signedInUsername()` (own lists, raffles, community suggestions) uses it.
  - `account-switcher.js` `readAccount()` uses the account menu partial, then the same redirect with the same account check. Its `/api/me.json` read is gone.
  - `redactIdentity()` still reads `/api/me.json` for the modhash until the redaction writes move (S11).
  - *Verified 2026-12-06:* unit fixtures for signed-out pages, a non-profile redirect, an account change during the request, one request per account, and the switcher's account check. The `/user/me/` redirect resolved to the signed-in profile live.

- [x] **S02** Item details (`action: 'info'`) without `/api/info.json`.
  - Comments are read from `/svc/shreddit/comment/t1_<id>`, which returns that `<shreddit-comment>` with `thingid`, `author`, `created`, `postid`, `parentid` (replies only), `permalink`, `score` and the body in `#<id>-post-rtjson-content`. Posts are read from `/svc/shreddit/partial-feed-post/t3_<id>`, with status from the card's removal and deletion markers. Nested replies and other items in the answer are ignored.
  - At most 3 reads at once. Answers are kept 5 minutes for at most 200 items, so repeated reply contexts cost nothing. A 429 stops every worker and starts the shared cooldown; an item answered 404 is simply left out; a batch where every read failed is an error.
  - The status batch's `/api/info.json` fast path and its refusal latch are gone; every unknown ID goes to the native card budget (two status workers). `via: 'info'` now means every ID was proved by evidence already on the page.
  - `awaiting-status` validates its IDs and answers `refused` without a request; the unmoderated filter already lists Arctic Shift's recorded state then (spec B8, L8). A per-post partial for 100 posts would cost 100 requests and carries no removal category.
  - Profile searches always use the Shreddit search partial (`/svc/shreddit/search/`). The `/search.json` transport is gone; a page cursor left over from it asks for a refresh instead.
  - *Verified 2026-12-06:* synthetic partial fixtures for comment parents, nested replies, foreign cards, 404, post status, concurrency, cache expiry, 429 and refusal. The partials' shape was captured live the same day (`artifacts/research/verify/shreddit-fallbacks-2/`).

- [x] **S03** Replace `raffleUser`'s `/user/<name>/about.json` read with Shreddit's user hover card.
  - The hover card is the only source; `about.json` is never requested, so no latch is needed. The card's `/user/<name>/` link must match the requested name.
  - Exact creation time comes from `time[data-testid=cake-day][datetime]`; exact karma from each `[data-testid=karma-number]` and its label. The chat ID comes from the `chat.reddit.com/user/t2_<id>` link or `target_user.id` tracking context when exactly one is present, else `RedditorIdByName` (signed in only).
  - Account rules treat a missing creation date or karma as unavailable rather than passing. Resolved chat recipients are cleared on account change and capped at 25,000. HTTP 429 sets the shared Retry-After cooldown.
  - *Verified 2026-12-06:* synthetic hover-card fixtures for facts, mismatched cards, suspension, 404, GraphQL ID fallback, 429 cooldown, account change and avatars. Not yet re-checked live; markup matches the 2026-12-03 capture.

- [ ] **S04 `[HIGH]` — Close embed-still parity gaps in `video-control.js` (`readPostStills`) & `visual-search.js` (`postStill`)**
  - **Files:** `extension/video-control.js` (`partialPostStills:146-185`), `extension/visual-search.js` (`postStill:347-370`).
  - **Gaps proven live (`run1.json`, `run2.json` `embedCompare` on `t3_1ybskuf`, `run8.json` `gifsCompare` on `r/gifs`):**
    1. `i.redd.it` GIFs and `v.redd.it` videos **already have full parity** in `partial-feed-post` via `<shreddit-player poster="https://preview.redd.it/..." preview="...">` + `<img src="https://preview.redd.it/...">`.
    2. **External embeds (`shreddit-embed`) lack preview `<img>` tags** — e.g. YouTube posts render `<shreddit-embed html="<iframe src='https://www.youtube.com/embed/...'>">` with **no preview `<img>`**, so both `video-control.js` and `visual-search.js` return empty on YouTube/embed posts when `.json` is unavailable.
    3. `visual-search.js` misses `<shreddit-player preview="...">` (proven present on `v.redd.it` in `run1.json`) and never pins `preferPartialStills` on `403`/`410`.
  - **Changes:**
    - Extend `partialPostStills(html)` to inspect: (a) `<shreddit-player>` `preview` & `poster` attributes, (b) `<shreddit-embed html="...">` iframe `src` (synthesizing `https://i.ytimg.com/vi/<id>/hqdefault.jpg` for YouTube embeds directly with 0 extra requests, plus `cdn.embedly.com?image=`), and (c) `shreddit-post[content-href]` / `embed-poster-broker` fallback for Vimeo/Streamable/RedGIFs when no still attribute exists.
    - Reuse the same extractor + session-sticky `preferPartialStills` latch in `visual-search.js` (keeping its 480px+ preference).

---

### Wave 2 — Raffles & Subreddit Archive Primary Fallbacks

- [ ] **S05 `[HIGH]` — Full Shreddit fallback for `raffleWinnerComments` + complete `raffleThread` post metadata**
  - **Files:** `extension/post-page-bridge.js` (`raffleWinnerComments:2601-2615`, `raffleThread:2621-2638`), `extension/raffle-ui.js:435-443,516-521`.
  - **Changes:**
    - In `raffleWinnerComments`: on `403`/`410` (and latched for the session), fetch `GET /svc/shreddit/comment/t1_<id>` (3 concurrent), parsing `<shreddit-comment>` into exact `raffleEntry` fields (`id`, `author`, `created_utc` from `created`, `parent_id` from `parentid`, `body` from `.md`/`[slot="comment"]`, `permalink`, `removed_by_category`).
    - In `raffleThread` fallback (`raffle-ui.js` / bridge): when `/comments/<postId>.json` returns `403`/`410`, fetch `GET /svc/shreddit/partial-feed-post/t3_<postId>` (1 request; backup `shredditGql('PostWithoutSubreddit', { id: 't3_' + postId })` if subreddit missing) to populate `post.{ id, author, title, subreddit, numComments, permalink }`, then stream comments via existing `raffle-tree` (`/svc/shreddit/comments/...` + `/svc/shreddit/more-comments/...`). Now works even if opened without DOM post metadata and preserves `excludeAuthor` + `numComments`!

- [x] **S06** Replace subreddit archive search's legacy community probe.
  - Read an exact matching native guard in the current document without a request.
  - On scoped search pages, ask the existing page-world bridge for Reddit's community state. A confirmed live response from Shreddit's SubredditByName operation ends the read. When the operation cannot confirm the state, read the canonical community page and accept only its exact matching guard.
  - Unknown, failed, quarantined, challenged, and rate-limited pages remain native. Only definitive answers last ten minutes. Share in-flight reads for the same account and community within the existing 50-entry bound.
  - Verified on December 6: signed-in Chromium received HTTP 200 for both GraphQL reads and the matching native banned guard. Unit fixtures covered exact guard matching, absent metadata, private and quarantined state, cooldown, owner changes, and the credential-free reply.

---

### Wave 3 — Own-Profile Lists, Redaction Listing & Moderator Unapproved Queue

- [ ] **S07 `[HIGH]` — Native Shreddit fallback for Own-Profile List Search (`saved`, `upvoted`, `downvoted`, `hidden`)**
  - **Files:** `extension/post-page-bridge.js` (`readOwnList:2503-2528`, `historyListing:2419-2434`).
  - **Changes:**
    - Add `readOwnListNative(input, username, signal)` using the verified Shreddit endpoints:
      - Page 1: Reuse already-loaded `document` if the user is on `/user/<me>/<list>/` with unvirtualized cards; otherwise `GET /user/<me>/<list>/` (`Accept: text/html`).
      - Continuation pages: Follow `faceplate-partial[src*="/svc/shreddit/profiles/profile_<list>-more-posts/new/"]` (all 4 endpoints verified `200 OK` in `run3.json`), validated strictly against same-origin + exact pathname + `name === username` + cursor allow-map (mirroring `removalCursors`).
      - Parse `shreddit-post` (all 4 lists) AND `shreddit-profile-comment` (`saved`, matching `.json` behavior) into `M.normalizePost` / `M.normalizeComment`.
    - Trigger automatically on `403`/`410` from `/user/<me>/<list>.json` and latch `preferNativeOwnList = true` for the session so pagination never bounces through `.json`.

- [ ] **S08 `[HIGH]` — Extend `redactNativeList()` to `top` & `controversial` sorts (zero `.json` dependency for Redaction discovery)**
  - **Files:** `extension/post-page-bridge.js` (`redactNativePage:2766-2801`, `redactNativeList:2802-2821`, `redactList:2822-2846`), `extension/redaction-ui.js:291`.
  - **Changes:**
    - Remove the `input.sort !== 'new'` rejection in `redactNativeList()`.
    - Build page-1 URL `/user/<me>/{''|'submitted/'|'comments/'}?sort=${sort}${sort === 'new' ? '' : '&t=all'}`.
    - Validate continuation URLs against `/svc/shreddit/profiles/profile_${view}-more-posts/${sort}/` (verified live for `top` and `controversial` in `run2.json`, 25 items/page).
    - Fall back automatically from `/user/<me>/<source>.json` to `redactNativeList()` on `403`/`410` (and latch `preferNativeRedactList = true`), or use `native: true` for all sorts directly.

- [ ] **S09 `[HIGH]` — Native Shreddit fallback for Not Yet Approved (Mod) Filter (`mod-status` & `unapproved`)**
  - **Files:** `extension/post-page-bridge.js` (`readModeration:2544-2561`), `extension/unapproved-filter.js`.
  - **Changes:**
    - **`mod-status`**:
      1. Fast DOM check: if signed in and current subreddit page already has `shreddit-post-overflow-menu[is-moderator]` or `unpacking-overflow-menu[is-moderator]`, confirm `moderator: true` with 0 requests (still verify non-mod via GQL so a page with 0 posts isn't misclassified).
      2. Fallback on `/r/<sub>/about.json` `403`/`410` (or direct): `shredditGql('ModPermissions', { subredditName: name })` (verified live `200 OK` in `run6.json`; returns `identity.isModerator` and `subredditInfoByName.modPermissions`). Cache `MyModeratedSubreddits` once per session for instant O(1) lookups across subreddit switches!
    - **`unapproved` queue**:
      - On `/r/<sub>/about/unmoderated.json` `403`/`410` (and latched for session), **first confirm moderator status via `ModPermissions`** (critical: non-mods get `200 OK` `"Queue is clean"` from the partial!).
      - Fetch `GET /svc/shreddit/mod/queue/${encodeURIComponent(name)}/list?queueType=unmoderated&contentType=posts&sort=new&page=${page}&first=25` (+ `&after=${cursor}`, exact params verified from `B2740jw3WY.getModQueueParams()`).
      - Parse `[slot="mod-queue-feed"] mod-queue-list-item, [slot="mod-queue-feed"] shreddit-post` (exact selectors verified in `B2740jw3WY`, `run8.json`; `mod-queue-list-item` exposes `id`, `permalink`, `subreddit-id`, `item-state`, `moderation-verdict`, `approved`, `removed`, `nsfw`, `spoiler`, `a[slot="full-post-link"]`) into `M.normalizePost(...)`, and extract the next cursor (`after` from pagination controls / partial).
    - **`awaiting-status` (non-mod)**: Keep existing Arctic Shift bulk fallback, and stop wasting the initial doomed `/api/info.json` round-trip once `infoBlockedUntil` is active.

---

### Wave 4 — Redaction Native Write Fallback (`DeletePost`, `DeleteComment`, `UpdatePost` / `<edit-post-form>`, `UpdateComment` / `edit-comment`)

- [ ] **S10 `[HIGH]` — Pre-implementation read-only verification of `DeleteComment`, post-edit, and comment-edit schemas**
  - **Already verified from Shreddit frontend (`run6.json`, `run8.json`, `run9.json`):**
    - `DeletePost`: `POST /svc/shreddit/graphql` `{ operation: "DeletePost", variables: { input: { postId: "t3_..." } }, csrf_token }` → `data.deletePost.{ ok, errors }` (module `IliGCTcQFx`).
    - Post edit UI (`EditPost_wP71xp`, module `BrVsww9LLX`): `<edit-post-form>` extends `faceplate-form` and submits to `/svc/shreddit/edit-post/<postId>`, returning `<div data-edit-post-result="success|error">`; `UpdatePost` is also registered in `wGG0Lc_Ddv`.
    - Comment delete & edit: `CommentDeletionModal_NHxzSQ` + `DeleteComment` and `/svc/shreddit/edit-comment` + `UpdateComment` are registered in `BCS08t2ESI` / `wGG0Lc_Ddv` / `RwFFvksg4Q`.
  - **Remaining verification (1 read-only check on an authored item — do not submit):** Because the test profile has 0 authored posts/comments (`GET /svc/shreddit/edit-post/<otherId>` returned `"Post is not authored by the current user"`), inspect one authored post + comment once (open native `⋯` Edit / Delete UI without confirming) to record the exact `<edit-post-form>` / `/svc/shreddit/edit-comment` POST fields (or `UpdatePost`/`UpdateComment` GQL `variables.input`) and `DeleteComment` `variables.input` (`commentId`).

- [ ] **S11 `[HIGH]` — Implement native Shreddit write fallback in `redactItem()`**
  - **Files:** `extension/post-page-bridge.js` (`redactItem:2847-2864`, `redactIdentity:2757-2765`).
  - **Changes:**
    - When `redaction.modhash` is unavailable or `POST /api/editusertext` / `POST /api/del` returns `403`/`410`, latch `preferNativeRedactWrites = true` and dispatch via Shreddit's native endpoints using the `csrf_token` cookie:
      - `delete` + `post` → `shredditGql('DeletePost', { input: { postId: fullname } })`
      - `delete` + `comment` → `shredditGql('DeleteComment', ...)` (exact `input` from `S10`)
      - `overwrite` + `post` → `<edit-post-form>` `/svc/shreddit/edit-post/<postId>` or `shredditGql('UpdatePost', ...)` (whichever is cleaner from `S10`)
      - `overwrite` + `comment` → `/svc/shreddit/edit-comment` or `shredditGql('UpdateComment', ...)` (from `S10`)
    - Preserve every existing safety invariant in `redactItem()`: item must be in `redaction.allowed` (authored by verified `redaction.username`), strict `429` retry-after handling, clear error reporting, and `redaction.allowed.delete(fullname)` on delete.

---

## Verification Gate

1. **Unit & contract tests (`npm test`):**
   - Add synthetic HTML/JSON fixture tests in `tests/post-page-bridge.test.cjs`, `tests/raffle-ui.test.cjs`, `tests/redaction-ui.test.cjs`, `tests/unapproved-filter.test.cjs`, `tests/subreddit-archive.test.cjs`, `tests/video-control.test.cjs`, `tests/visual-search-ui.test.cjs`, and `tests/account-switcher.test.cjs` covering:
     - `403`/`410` automatic fallback AND sticky latch (second call makes 0 requests to the legacy `.json` endpoint).
     - `raffleUser` hover-card extraction of `t2_` `userId` → `chatRecipients`, exact `karma-number`, and exact ISO `cake-day`.
     - `video-control` / `visual-search` extraction of YouTube `shreddit-embed[html]` + `shreddit-player[preview]` stills.
     - `readOwnListNative` (`saved` posts + comments, `upvoted`, `downvoted`, `hidden`) and `redactNativeList` (`top`, `controversial`).
     - `mod-status` non-mod guard (never treats non-mod `"Queue is clean"` as a valid empty mod queue).
     - `SubredditByName` fast-path live short-circuit + `/r/<sub>/` `<guard-community-modal>` banned/private/quarantined classification.
2. **Read-only live checks (`scripts/live/browser.mjs`):**
   - Verify every read fallback (`S01`–`S09`) live on signed-in Reddit with legacy `.json` forced to `403` in probe context, confirming 1:1 field parity and zero console errors.
   - Verify `S10` SML chunk schemas before enabling `S11` writes; leave live write smoke-test for the user on a disposable test comment/post per read-only testing policy.
3. **Spec updates (`AGENTS.md`):** Update affected feature specs (`docs/specs/raffle-spec.md`, `docs/specs/redaction-spec.md`, `docs/specs/unmoderated-filter-spec.md`, `docs/specs/video-control-spec.md`, `docs/specs/visual-search-spec.md`, `docs/specs/account-switcher-spec.md`) in the same commits as implementation.
