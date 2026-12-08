# Popup, Settings, Permissions & Card Text Selection

> Living spec — edit in place when behavior changes; do not append dated diaries.

- **Updated:** 2026-12-08
- **Files:** `extension/popup.html`, `extension/popup.js`, `extension/popup.css`, `extension/popup-accounts.js`, `extension/popup-mutes.js`, `src/media/access-broker.ts`, `src/posts/post-model.ts`, `extension/text-select.js`, `src/posts/post-discovery.ts`, `src/posts/thread-restore.ts`
- **Tests:** `tests/dom/tweaks-popup*.test.cjs`, `tests/unit/access-broker.test.cjs`, `tests/dom/post-model.test.cjs`, `tests/dom/discovery-engine.test.cjs`, `tests/dom/thread-restore.test.cjs`, `tests/dom/post-discovery*.test.cjs`, `tests/dom/video-control*.test.cjs`, `tests/dom/embed-player.test.cjs`, `tests/dom/text-select.test.cjs`
- **History Archive:** `docs/archive/popup-settings-history.md`

Defines popup layout, first-paint startup, settings organization and search, Chrome/Firefox permission flows, capability-gated signed-out reading, unified surface pickers, per-account Data management, and feed card text selection.

## 1. Popup Layout, First Paint & Lazy Loading

- **Startup & geometry:** Always opens on **Home** (no last-tab persistence, including after Firefox permission prompts). Desktop toolbar width is `384 px` with scrollable inner panel; touch uses fluid layout with sticky tabs.
- **First paint:** Home header, tabs, and cards exist statically in `popup.html`; deferred scripts load in parallel and hydrate in place. Measured: first content paints within **80 ms** at `320`/`412 px` under 900 ms script + 1.3–1.5 s IPC delays; matches across Chromium light/dark (`384`/`900`/`320`/`360`/`412 px`) and Firefox 161.
- **Lazy reads:** Home reads neither optional player grants nor mute rules. **Settings** reads grants; **Mute rules** drawer loads rules; **Data** reads storage once. Settings search caches row text.

| Place | Contents |
|---|---|
| **Home** | Accounts, Redaction, enabled feature count (actions only; no settings) |
| **Settings → Feeds** | Sort & filter, Awaiting approval, Back to top, Select text on cards (`cardTextSelect`), Muting, Smooth scrolling (with *Choose surfaces*) |
| **Settings → Posts & Comments** | Posts: Download media, Clean shared links, Stop auto-translation, Raffles (`raffles: false`). Comments: threadlines, jump buttons, collapsing, auto-load, composer |
| **Settings → Videos & Embeds** | Start policies, click/audio, transitions, enhancements, Direct embed controls |
| **Settings → Mobile Web** | Touch-only controls (phone nav bar per surface, app prompt) |
| **Settings → Chat** | Chat search (`chatSearch`), Faster chat updates (`fasterChatSync`) |
| **Settings → Profiles & History** | Profile search, blocked profiles/authors, signed-out comment search, History length/NSFW, **Your removed content** (master, 6 triggers under *Choose when to check*, card status, toolbar count, browser notifications) |
| **Settings → Archive, Visual Search** | Arctic Shift archive, Visual Search, Reverse Image Search |
| **Data** | Account-grouped stored data, all-account totals/clear, settings & mute rules backup, search tips |

Every setting keeps one unique ID, stored key, dependency rule, and search keywords; none appears twice.

## 2. Settings Search & Raffles

- **Search box:** Focus changes border color only (no outline ring/glow/shift on mouse or keyboard; high-contrast preserves outline).
- **Result jump:** Clicking a result's name, description, or row ends search, opens its drawer, scrolls to it, outlines, and focuses it (or its parent dependency if hidden). Own switches/menus/links act normally. `Enter` takes first result. Form drawers (Mute rules) match keywords and open.
- **Raffles (`raffles: false`):** Off by default. Off: no menu row, zero RedditRaffler requests (including `⋯` hover; worker refuses). Legacy stored choices persist; failed reads never enable Raffles.

## 3. Permissions: Direct Embed Controls & Visual Search

**Direct embed controls** is a single switch reflecting browser host grants (nothing else stored). `.link-action` honors `[hidden]` so a second revoke button never appears. On Firefox desktop, the prompt overlaps the popup (`802,80` vs `855,81`), so Firefox's toolbar popup closes when calling `permissions.request()` and the background completes registration/settings.

| Case | Transition | Expected |
|---|---|---|
| A1 / A2 | Off → on, allowed (Chrome / Firefox) | Switch on, frame scripts registered, dependents enabled, open tabs notified (loaded players after refresh). Firefox popup closes while prompting; background finishes A1. |
| A3 / A4 | Denied / closed mid-prompt | Denied: stays off, nothing registered/stored, retryable. Closed mid-prompt: same final outcome as staying open. |
| A5 | On → off | Immediate (no prompt). Removes all embed grants, unregisters scripts, dims dependents keeping values. Open tabs release players immediately (`detach`: links/loop/volume/2× return to player; previews stop). |
| A6 | Off → on again, same tab | Frames holding script re-attach (`attach`) with no duplicate script/listener/cover; frames loaded while off need refresh. Chrome allows silently; Firefox prompts. |
| A7 / A8 | Rapid toggles / browser settings | Switch waits; background serializes changes and settles on browser state. Browser-settings changes mirror A1/A5 everywhere including open popup. |
| A9 | Partial older grant (core only) | Switch on + single **Allow more players** link. Switch revokes all; never two revoke buttons. |
| A10–A12 | Revoked script / restart / no API | Worker verifies per-player grant before acting (A10); update/start syncs scripts to grants (A11); row + dependents hidden if API absent (A12). |

**Visual search:** Requests `infini.wtf`, `video.infini.wtf`, optional still hosts, and `i.ytimg.com`. Firefox toolbar popup closes as in A2 (unless already granted) and background enables `visualSearch` if allowed. Unanswered prompts expire after **2 minutes**.

## 4. Signed-Out Reading & Browser Capability Gate

Detected directly in page and popup via `'credentialless' in HTMLIFrameElement.prototype` (Firefox lacks `credentialless` iframes and gets HTTP 403 on cookie-free reads; no `getBrowserInfo` check or relay).

| Setting key | Default | Purpose |
|---|---|---|
| `signedOutSearch` | `false` | Master for signed-out profile comment search. |
| `signedOutOverview` / `signedOutComments` | `true` / `true` | Profile tabs where signed-out comment search runs. |
| `blockedProfiles` / `blockedAuthors` | `true` / *(inherits `blockedProfiles`)* | Open blocked profiles / reveal blocked authors' items on posts. |

| Case | Scenario | Expected |
|---|---|---|
| S1–S6 | Toggle / per-tab / legacy / failed read | Off or failed read sends 0 signed-out requests. Toggling reloads affected open profile cleanly; unaffected tabs stay put. Legacy saved choices kept. |
| S7 | `blockedAuthors` off on post | Restores Reddit's deleted-looking state regardless of archive; `blockedProfiles` still works. |
| S8 | No `credentialless` (Firefox) | Zero signed-out requests (page skips, bridge refuses); no error/note; Chrome choices kept. |
| S9–S11 | Firefox: `blockedProfiles` | Archive on → amber switch (*Opens their archived profile.*). On *"nobody goes by that name"*, checks archive once; hit opens archived profile headed *"Not visible to you on Reddit. It may have blocked you, or no longer exist. Showing archived public activity."* + default avatar (never says banned/blocked); miss/error keeps notice + 1 line (**Try again** on error). Archive off → greyed + link (*Needs Use the archive*). |
| S12–S13 | Firefox: `blockedAuthors` & `signedOutSearch` | Restore on → amber **Partly** chip (*Through Restore deleted content* + link); Archive on → **Partly** chip (*Archived comments, sorted by New*, tab rows hidden). Off → greyed naming missing dependency. |
| S14–S16 | Live toggle / copy / self-blocked / redirect | Rows follow archive/restore live; 1-line status replaces description (caveat in tooltip). Self-blocked posts show quiet note. Chrome cookie-free network error falls back to signed-out frame like 403. |

## 5. Choose Surfaces Pattern

Every multi-region setting uses one collapsed **Choose surfaces** disclosure beneath it showing active/non-default count and uniform surface labels. `RTPostModel.surfaceOf(path)` maps URLs (custom feeds = Home; post pages follow rest for marks/counts). Choices persist when parent is off, apply live, make zero queries/matching on off surfaces, and keep old-surface state during route swaps.

| Setting | Surfaces | Off by default |
|---|---|---|
| Smooth scrolling | Home, Popular & All · Subreddits · Profiles · Search results · Long comment threads | Comment threads |
| New comment counts on feeds | Home, Popular & All · Subreddits · Profiles · Search results | *(none)* |
| Visited & unvisited posts | Home, Popular & All · Subreddits · Profiles · Search results | **Profiles** |
| Mute words & filters | Home, Popular & All · Subreddits · Profiles · Search results · Comment threads | *(none)* |
| NSFW posts in History | History · Recent Posts | **Recent Posts** |
| Signed-out comment search | Profile Overview · Comments tab | *(none)* |
| Navigation bar (phones) | Home · Popular, All & custom feeds · Subreddits · Posts · Profiles · Search results | *(per-surface)* |

## 6. Data Tab (D1–D7)

- **D1–D2:** Groups only accounts holding data: signed-in first & expanded, then alphabetical, unnamed, *Signed out* last. Each shows name, avatar, 1-line summary, non-empty kinds with **Delete** (+ **Delete all** if ≥2): saved chats (usernames + recent searches), thread visits (`rt-thread-visits` IDB: 1–15 timestamps [5 default], comment count), viewed posts (`rt-viewed-history` IDB), removal checks (`rt-removal-*`).
- **D3–D5:** Delete confirms once naming account & kind, reports inline, touches nothing else (never Reddit data). All-accounts totals + Clear-by-kind name retention and drop expired thread visits unless Unlimited. Deleting thread visits also clears that account's per-thread highlight `sessionStorage` notes in open tabs.
- **D6–D7:** Loaded lazily once when Data opens. Non-account data (`Settings & mute rules`, `rt-mute-rules-v1`) is separate.

## 7. Select Text on Cards (`cardTextSelect`)

- **Scope:** `cardTextSelect: true`, Feeds, mouse-only (`extension/text-select.js`, `document_start`). Handles `a.absolute.inset-0` (`slot="full-post-link"`) and ads (`shreddit-ad-post`, `delegated-link`). Zero DOM moves/restyling while idle.
- **Arming & selection:** Unmodified left press arms on main card text lines (title, body, snippet, comment) within **+12 px** horizontal / **+5 px** vertical (honoring line clamps/fixed heights); metadata text requires hitting letters. Fallback letter-box measurement handles overlays blocking caret APIs. Excluded on names, inline links, buttons, media, `view-context="CommentsPage"`, and touch. **4 px** drag starts `setBaseAndExtent` and swallows click; plain clicks stay native. Active selection sets `html[data-rt-text-selected]` for right-click; pressing selection clears without opening card. Route changes and Back/Forward release card and abort active gesture.

## 8. Honest Limits

- Unverified live: signed-out per-tab toggles on live Reddit, real embed sites on live Reddit, Chrome toolbar popup directly (verified as tab), Firefox for Android prompt on hardware, pen input for `cardTextSelect`, physical phone popup startup.
- Players loaded while Direct embed controls was off receive the frame script only after refresh.

## Shared document observation

Thread restoration uses the shared document observer while active, with the existing authentication and comment presentation attribute filters. Disabling restoration releases its subscription.
