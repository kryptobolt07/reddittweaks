# Shreddit First-Party Endpoint Fallback & Parity Plan (2026-12-03)

- **Status:** `complete` (all reads migrated; redaction writes keep the legacy endpoints first with a live-verified Shreddit fallback)
- **Progress:** `11 / 11` items complete
- **Branch:** `chore/repo-overhaul`
- **Last Updated:** `2026-12-07`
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

- [x] **S04** Read video and visual-search embed stills from Shreddit partials without `/comments/<id>.json`.
  - `extension/video-control.js` (`partialPostStills`) and `extension/visual-search.js` (`postStill`) now read `/svc/shreddit/partial-feed-post/t3_<id>` with `?fvt=compactView` fallback for pictureless embeds and inspect `shreddit-player[preview], shreddit-player-2[preview]` alongside poster/thumbnail/preview attributes.
  - `video-control.js` synthesizes YouTube stills directly from `shreddit-embed` iframe URLs (including Embedly-wrapped YouTube `src`); `visual-search.js` keeps `postStill` restricted to Reddit image hosts (`REDDIT_STILL_HOSTS`). Both `/comments/<id>.json` callers and their health-check allowlist entries are removed.
  - *Verified 2026-12-06:* 245/245 tests in `tests/video-control.test.cjs` and `tests/visual-search-ui.test.cjs` covering Shreddit partials, `?fvt=compactView`, YouTube/Embedly embeds, `shreddit-player`/`shreddit-player-2` `preview`, and host restrictions. Living specs updated in place.

---

### Wave 2 — Raffles & Subreddit Archive Primary Fallbacks

- [x] **S05** Raffle thread and winners' comments without `/comments/*.json`.
  - `raffle-thread` reads the post's facts (author, title, community, comment count, permalink) from `/svc/shreddit/partial-feed-post/t3_<id>`, then the first page of Reddit's comments partial (`raffleTree`). It returns that page's entries and loaders, and the dialog continues the "more comments" chain from those loaders, so page one is read once. The legacy JSON is not used even as a first try, since a fallback would keep the allowlist entry alive.
  - `raffle-winner-comments` reads each winner from `/svc/shreddit/comment/t1_<id>`, three at a time, keeping only that `<shreddit-comment>` (not nested replies) and only when its `postid` is the open post. HTTP 429 stops the remaining groups and starts the shared cooldown.
  - Both share one comment parser (`raffleNodeEntry`) with `raffle-tree`, which now also keeps a reply's real `parentid`.
  - *Verified 2026-12-06:* synthetic partial fixtures for post facts, a foreign post, refusal, first-page loaders, the dialog continuing from them, winners on other posts, nested replies, 404, 500 and 429.

- [x] **S06** Replace subreddit archive search's legacy community probe.
  - Read an exact matching native guard in the current document without a request.
  - On scoped search pages, ask the existing page-world bridge for Reddit's community state. A confirmed live response from Shreddit's SubredditByName operation ends the read. When the operation cannot confirm the state, read the canonical community page and accept only its exact matching guard.
  - Unknown, failed, quarantined, challenged, and rate-limited pages remain native. Only definitive answers last ten minutes. Share in-flight reads for the same account and community within the existing 50-entry bound.
  - Verified on December 6: signed-in Chromium received HTTP 200 for both GraphQL reads and the matching native banned guard. Unit fixtures covered exact guard matching, absent metadata, private and quarantined state, cooldown, owner changes, and the credential-free reply.

---

### Wave 3 — Own-Profile Lists, Redaction Listing & Moderator Unapproved Queue

- [x] **S07** Own-Profile List Search (`saved`, `upvoted`, `downvoted`, `hidden`) without `/user/<me>/<list>.json`.
  - `readOwnList` in `src/posts/post-page-bridge.js` reuses unvirtualized live DOM on `/user/<me>/<list>/` or fetches `GET /user/<me>/<list>/` (`Accept: text/html`) for page 1, then follows `faceplate-partial` continuations strictly validated against same-origin, `/svc/shreddit/profiles/profile_<list>-more-posts/new/`, `name === username`, and a bounded per-account cursor allow-map (`ownListCursors`).
  - Parses `shreddit-post` (all 4 lists) and `shreddit-profile-comment` (`saved`) into `M.normalizePost` / `M.normalizeComment`, enforces shared 429 cooldown, and removes `/user/<me>/<list>.json`.
  - *Verified 2026-12-06:* synthetic HTML/partial fixtures in `tests/own-list-bridge.test.cjs` and `tests/post-page-bridge.test.cjs` covering all 4 lists, saved comments, live DOM reuse, cursor validation, and 429 cooldown.

- [x] **S08** Extend `redactNativeList()` to `top` & `controversial` sorts (zero `.json` dependency for Redaction discovery).
  - `redactNativePage`, `redactNativeList`, and `redactList` in `src/posts/post-page-bridge.js` now serve `new`, `top`, and `controversial` sorts natively (`?sort=<sort>` + `&t=all` for non-`new`), validating `/svc/shreddit/profiles/profile_<view>-more-posts/<sort>/` continuations scoped by `source:sort`, and `extension/redaction-ui.js` requests native discovery for all sorts.
  - `/user/<me>/<source>.json` is removed; only `redactIdentity` (`GET /api/me.json` for `modhash`) and `redactItem` (`POST /api/editusertext` / `POST /api/del`) remain until S10–S11 land.
  - *Verified 2026-12-06:* synthetic HTML/partial fixtures in `tests/redaction.test.cjs` and `tests/post-page-bridge.test.cjs`; `docs/specs/redaction-spec.md` updated in place.

- [x] **S09** Native Shreddit reads for Not Yet Approved (Mod) Filter (`mod-status` & `unapproved`) without `.json`.
  - `readModeration` in `src/posts/post-page-bridge.js` removes `/r/<sub>/about.json` and `/r/<sub>/about/unmoderated.json`.
  - `mod-status` uses a zero-request signed-out check, zero-request DOM fast path (`shreddit-post-overflow-menu[is-moderator]`, `unpacking-overflow-menu[is-moderator]`), or `shredditGraphql('ModPermissions', { subredditName })` with a bounded per-account cache (50 subs, 10 min, cleared on account switch).
  - `unapproved` confirms `ModPermissions` first (so non-mods never mistake the 200 OK `"Queue is clean"` partial for an empty mod queue), then reads `/svc/shreddit/mod/queue/<sub>/list?queueType=unmoderated&contentType=posts&sort=new&page=<n>&first=25` (+ `&after=<cursor>`), parses `[slot="mod-queue-feed"] mod-queue-list-item, shreddit-post` into `M.normalizePost`, validates pagination cursors, and enforces 429 cooldown.
  - *Verified 2026-12-06:* synthetic GQL/partial fixtures in `tests/unapproved-filter.test.cjs` and `tests/post-page-bridge.test.cjs`; `docs/specs/unmoderated-filter-spec.md` updated in place.

---

### Wave 4 — Redaction Native Write Fallback (`DeletePost`, `DeleteComment`, `UpdatePost` / `<edit-post-form>`, `UpdateComment` / `edit-comment`)

- [x] **S10 `[HIGH]` — Pre-implementation read-only verification of `DeleteComment`, post-edit, and comment-edit schemas**
  - **Already verified from Shreddit frontend (`run6.json`, `run8.json`, `run9.json`):**
    - `DeletePost`: `POST /svc/shreddit/graphql` `{ operation: "DeletePost", variables: { input: { postId: "t3_..." } }, csrf_token }` → `data.deletePost.{ ok, errors }` (module `IliGCTcQFx`).
    - Post edit UI (`EditPost_wP71xp`, module `BrVsww9LLX`): `<edit-post-form>` extends `faceplate-form` and submits to `/svc/shreddit/edit-post/<postId>`, returning `<div data-edit-post-result="success|error">`; `UpdatePost` is also registered in `wGG0Lc_Ddv`.
    - Comment delete & edit: `CommentDeletionModal_NHxzSQ` + `DeleteComment` and `/svc/shreddit/edit-comment` + `UpdateComment` are registered in `BCS08t2ESI` / `wGG0Lc_Ddv` / `RwFFvksg4Q`.
  - **Remaining verification (1 read-only check on an authored item — do not submit):** Because the test profile has 0 authored posts/comments (`GET /svc/shreddit/edit-post/<otherId>` returned `"Post is not authored by the current user"`), inspect one authored post + comment once (open native `⋯` Edit / Delete UI without confirming) to record the exact `<edit-post-form>` / `/svc/shreddit/edit-comment` POST fields (or `UpdatePost`/`UpdateComment` GQL `variables.input`) and `DeleteComment` `variables.input` (`commentId`).
  - **2026-12-06 recheck:** The signed-in test profile still had zero verified authored posts and comments on its native Overview. The remaining capture needs one authored post and one authored comment. The probe only read the native profile.
  - **2026-12-07, Reddit's public static bundles (no Reddit page load):** The `CommentDeletionModal_NHxzSQ` chunks send `DeleteComment` `{ input: { commentId: "t1_…" } }` → `data.deleteComment.{ ok, errors }`. The comment composer's `updateComment()` sends `UpdateComment` `{ input: { commentId, content: { markdown } | { richText } } }` → `data.updateComment.{ ok, errors, fieldErrors }`. `PostDeletionModal_dTjGQh` sends `DeletePost` `{ input: { postId } }`. `UpdatePost` is only in the operation registry and nothing calls it; `<edit-post-form>` posts server-rendered fields to `/svc/shreddit/edit-post/<postId>`.
  - **2026-12-07, own test post (user-approved, `t3_1yeichq` on r/ShadowBan):** `GET /svc/shreddit/edit-post/t3_1yeichq` returned `<edit-post-form action="/svc/shreddit/edit-post/t3_1yeichq" method="POST">` with `shreddit-composer name="content"` and hidden `mode` (`richText` or `markdown`). `faceplate-form` URL-encodes the fields by default and the page adds `csrf_token`. Nothing was submitted.

- [x] **S11 `[HIGH]` — Implement native Shreddit write fallback in `redactItem()`**
  - **2026-12-07, landed:** `redactIdentity()` latches Shreddit writes when `/api/me.json` answers 403/404/410 and names the account from the page or the `/user/me/` redirect. `redactItem()` latches them when a legacy write answers 403/404/410 or there is no modhash. Request building and answer reading are typed in `src/posts/redaction-writes.ts` (`tests/redaction-writes.test.cjs` imports it directly; `tests/redaction.test.cjs` covers the bridge). A mutation check (seven deliberate breaks to shapes and verdicts) failed the tests every time. The legacy calls stay primary by decision, so the allowlist keeps them.
  - **2026-12-07, live (user-approved, account u/coderx256, branch build c964f33, one extension copy answering):** Legacy-first with nothing blocked: `/api/me.json`, `/api/editusertext` (post and comment) and `/api/del` (comment) all answered 200 and Reddit showed the edit, then `[deleted]`. With `/api/me.json` answered 410 through the real Redaction dialog (Overwrite then delete): post `t3_1yeichq` sent one `edit-post` and one `DeletePost`; comment `t1_19tqajdydxgjp` sent one `UpdateComment` and one `DeleteComment`; every request returned 200, the dialog reported "Deleted 1 of 1", and Reddit showed `[deleted]`. Not run live: a legacy post delete (`/api/del` on a post). The account turned out to be shadowbanned site-wide, so the comments were visible only to it.
  - **Decision (user, 2026-12-07):** the legacy endpoints stay the first point of contact; Shreddit writes are the guarded fallback. The three allowlisted references (`/api/me.json`, `/api/editusertext`, `/api/del`) are intentional.
  - **Files:** `src/posts/post-page-bridge.js` (`redactItem`, `redactIdentity`) and `src/posts/redaction-writes.ts`.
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
