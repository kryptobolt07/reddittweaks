# Account switcher (2026-11-17)

Updated: 2026-12-06

The drawer skips feed and comment-tree mutations. It reuses the native row structure without cloning the avatar subtree that the Switch accounts icon replaces. The native popup and phone sheet keep the same rows, disclosure, and keyboard behavior.

User request: switch between Reddit accounts easily, built into Reddit's own interface at the right places (desktop and phone, transitions handled), with a copy in the extension popup; extension settings stay shared. User decisions: the extension stores each saved account's Reddit session on this device (an explicit exception to AGENTS.md "keep credentials inside Reddit's page world", recorded there); a second account is added through an "Add account" flow.

## Measured (live, read-only, cookie names only)

- Reddit's web app has no account switcher; its account menu lists View Profile, Edit Avatar, Drafts, Achievements, Earn, Premium, Mod Mode, Display Mode, Log Out, Advertise, Reddit Pro and Settings.
- Desktop: the avatar button (`#expand-user-drawer-button`) opens an `rpl-dropdown` whose `#user-drawer-content` holds `li[rpl].relative.list-none.mt-0 > a.flex.justify-between…py-xs` rows. Phone (below 768 px): it opens a bottom sheet `#hui-user-drawer-bottom-sheet > rpl-modal-card > ul > (faceplate-tracker >) li > a` with the same rows.
- reddit.com cookies: the signed-in session is `reddit_session` and `token_v2` (both HttpOnly, invisible to page scripts), with account-tied `loid`, `csrf_token` and `session_tracker`. The rest are analytics or device preferences (`_ga*`, `FP*`, `edgebucket`, `pc`, `csv`, chat view, media codecs, sort) and are left alone.

## Behaviour

- **Saved accounts** (worker, `chrome.storage.local` key `rt-accounts-v1`): per account ID (`t2_…`), its username, avatar URL, saved time and a snapshot of the five session cookies. Cookie values never leave the worker: pages and the popup receive names, avatars, which one is current and whether a session expired. Storage is restricted to trusted extension contexts.
- **Remembering:** a signed-in Reddit page reports its account (logged-in account ID from `shreddit-app`). A saved account's snapshot is refreshed then, so rotating tokens stay current. An account not saved yet is saved straight away: the page reads its own name and avatar from Reddit's account menu, else its name from where Reddit redirects `/user/me/` (the page must still show the same logged-in ID afterwards; the avatar then comes from the header button). `/api/me.json` is no longer read since 2026-12-06; Shreddit's `Identity` operation returns the account ID and a display name but not the username (2026-11-18: previously only when the account menu opened, which made Switch refuse with "open the account menu" after signing in again).
- **Switch:** re-save the current account's cookies, remove the five session cookies, set the target's snapshot, then reload every open Reddit tab. The tab that switched shows Reddit's loader until it reloads.
- **Add account:** asks once more ("Select again to continue"), saves the current account, removes only the sign-in cookies (`reddit_session`, `token_v2`) locally — `loid`, `csrf_token` and `session_tracker` stay so Reddit's sign-in form remains valid, and other tabs are not reloaded (simultaneous reloads raced the sign-in page for fresh cookies) — then opens `https://www.reddit.com/login/` in the same tab (a new tab from the popup). Reddit's Log Out is never called, so the saved session stays valid. After signing in, the page reads its own name (account menu, else the `/user/me/` redirect) and the new account is saved.
- **Not signing in:** if the sign-in tab leaves Reddit's sign-in pages (`/login`, `/register`, `/account`, `/password`, …) still signed out, or is closed while signed out, the previous account's session is put back and Reddit tabs reload as it. A signed-out page in another tab ends it only after 10 minutes, so loading Reddit elsewhere never cuts a sign-in short.
- **Private windows** (2026-11-18): every cookie read and write uses the cookie store of the asking tab (Chrome `getAllCookieStores`, Firefox `cookieStoreId`), or for the popup the window it was opened from. Accounts first saved in a private window are kept in `chrome.storage.session` only (forgotten when the browser closes) and never overwrite a normal-window record; a private window can still switch to accounts saved in normal windows. Reloads after a switch touch only Reddit tabs of that cookie store. In the extension popup, private-only accounts also offer an explicit two-click **Save** (`Save permanently?`) button (`save-permanent`) that copies that session into `chrome.storage.local` without touching normal windows' active cookies or tabs.
- **Browse signed out:** see `docs/account-anonymous-spec.md`.
- **Only real input acts:** rows ignore scripted clicks (`isTrusted`).
- **Expired session:** if after a switch the page signs in as a different account or is signed out, the target is marked "Sign in again"; choosing it then runs Add account.
- **Remove:** forget a saved account (its snapshot is deleted); the current session is untouched.
- **Data:** every extension store is already keyed by account ID (Removed list and checks, viewed History, archive caches, chat search); the per-tab signed-in name cache is bound to the account ID (fixed separately), so switching never shows one account's data under another. Keys alone are not enough for chat, where Reddit's own cache outlives a switch: see **Chats across a switch**.

## Reddit settings across a switch (measured 2026-11-19)

- Device preferences live in reddit.com cookies (`pc`, `csv`, `subreddit_sort`, `edgebucket`, `reddit_chat_path`, `reddit_chat_view`, `reddit_supported_media_codecs`, `ads_cookie`, analytics) and local storage (player captions, quality and volume): the switch never touches them, so they stay as they are. Account preferences come from Reddit's servers for the active account.
- Account-bound local state is reconciled by Reddit itself: `loggedInUserId`/`loggedInState` are rewritten when they differ from the page's account; chat does **not** (corrected 2026-11-30; this page used to say nothing crosses between accounts): its check needs a saved `chat:matrix-user-id`, which is usually absent, and the owner it compares (`getCurrentUser`) is only in memory. See **Chats across a switch**. Drafts are keyed by account (`comment-draft-items-t2_…`).

## Chats across a switch (measured 2026-11-30)

Reddit keeps one chat cache (`reddit-chat-store`) per browser and nothing in it names its account. After a switch its client ran as the new account over the previous one's cache: 19 of 19 rooms, none with a membership event or a message of the new account (0 of 309), and the server listed no rooms for it. The index saved those rooms under the new account. `chat-ownership.js` (page world) keeps them apart:

- **The cache is emptied on an account change.** `rt-chat-cache-owner` (page storage) is the account the cache was last used with, noted on the first signed-in page. When Reddit starts chat sync under another account, every table is emptied before Reddit opens the database, and Reddit downloads the account's own chats. This covers every kind of change: switch, sign-out and sign-in, an expired session. It is emptied in place, because a deletion waits for other tabs and Reddit's open would wait behind it. After 3 s or an error chat starts anyway and the next load tries again. The same account never waits.
- **A cached room is saved only once it is known to be this account's:** a server reply named it, it was not in the cache when the server's first sync arrived, its membership event is the account's, or the account sent a message in it. Otherwise it is held: no messages, people or chat-list entry. Reddit's own `getMyMembership` is an assumption and proves nothing.
- **Held rooms are asked about once:** one room-list read through Reddit's client, only while chat search is on, at most daily for the same rooms, and not for five minutes after a failure. Confirmed rooms are captured then, and remembered (hashed) in page storage. An import with held rooms is not marked complete.
- **A page handed another account's token saves nothing.** Reddit shares chat tokens between tabs. The account a token names is compared in Reddit's own page and goes nowhere.

| # | Transition | Result |
|---|---|---|
| C1 | Switch, then open chat | Cache emptied before chat starts; only the new account's chats |
| C2 | Same account, reload or navigate | No wait, cache kept |
| C3 | First chat after updating, cache already mixed | Nothing emptied; rooms without proof are held |
| C4 | Cache can't be emptied | Chat starts; rooms are held; tried again next load |
| C5 | Old tab still open on the previous account | What it writes to the cache is held for the new account |

Limits: an index mixed by an earlier version is not repaired by itself (popup → Data → **Delete** for that account rebuilds it). Between an update and the first chat start, Reddit's own chat can still show the previous account's rooms once. Two copies of the extension installed side by side each save on their own; an older one does not follow these rules.

## Interface

- **Reddit's account menu** (desktop dropdown and phone bottom sheet, 2026-11-18): one **Switch accounts** row right after View Profile (signed out: after Log In, only when something is saved), cloned from Reddit's row, with a swap icon, a chevron and a caption ("1 other account", "Add another account", "Browsing signed out"). Selecting it replaces the menu's sections in place (Reddit's nodes hidden, not removed) with a panel: Back row "Switch accounts", divider, saved accounts (current checked; "Switch to this account", "Sign in again", "This private window"), divider, **Anonymous browsing** and **Add account** (both ask once more). Phones (below 768 px, 2026-11-18): the row opens an **Accounts** sheet over Reddit's menu instead (Reddit's app layout: title and round close; accounts with avatar, the current one checked plus Reddit's Log Out icon to sign out here; Anonymous browsing; Add account), because swapping the content of Reddit's phone sheet in place did not load reliably. The row's icon is a stacked portrait card (Reddit's web ships no account-switch icon). Back or Escape returns to Reddit's menu; pressing the avatar button again always starts from Reddit's view. Taps on our rows never reach Reddit's menu handlers.
- **Popup:** an Accounts card with the same list, Switch and Remove actions, Add account and Browse signed out (asks once more). It acts on the cookie store of the window it was opened from. For profile pictures, Reddit's signed-in header and View Profile row can use an SVG `image[href]` instead of an `img` (observed live in Brave, same Reddit CDN URL in both). Capture that native picture for the active saved account when it loads. Update just its avatar field, and use initials if an image is unavailable.

## Transitions

| | Transition | Expected |
|---|---|---|
| T1 | Open the account menu (desktop) | Switch accounts row after View Profile |
| T2 | Open the account menu (phone) | The Switch accounts row opens a modal Accounts sheet above Reddit's drawer. Accounts and their actions are grouped above Anonymous browsing and Add account. |
| T3 | Switch to a saved account | Current re-saved, cookies swapped, all Reddit tabs reload as the target |
| T4 | Add account | Current saved, local session cleared, login page opens; next sign-in saved |
| T5 | Switch to an expired session | Marked "Sign in again"; Add account flow instead |
| T4b | Add account, then leave or close sign-in | Previous account restored; Reddit tabs reload signed in |
| T6 | Remove an account | Gone from both lists; nothing else changes |
| T7 | Reddit re-renders the menu | Row re-inserted once, never duplicated; an open panel stays open |
| T8 | Extension turned off / signed out | No Switch accounts row unless something is saved; saved accounts stay until removed |
| T9 | Dismiss Switch accounts or close the original account menu while the list is loading | Dismiss returns focus to the row if it is still present. A late list does not reopen a sheet after Reddit removes or closes its menu. |
| T10 | Private window: sign in, switch | Acts on the private store only; normal windows untouched |
| T11 | Browse signed out, then switch back | Signed out here with accounts saved; switching restores the chosen account |

## Limits

Sessions are stored unencrypted in extension storage on this device (any extension-level compromise could read them); removing an account deletes its snapshot. Reddit can revoke a session at any time (password change, Log Out elsewhere), which shows as "Sign in again". Switching reloads open Reddit tabs, so unsent drafts in them can be lost.

## Reporting the signed-in account (2026-11-19)

User report (phones and private windows): switching or restoring an account always failed with "Reddit hasn’t reported the account you’re signed in to yet."

- Cause found in code: the page reported its account once, at startup. When Reddit's `shreddit-app` (or its `user-logged-in` / `logged-in-user-id` attributes) arrived after the script, nothing was reported, yet the switcher marked itself as done, so a signed-in session was never saved and every popup switch refused.
- The page now reports on each scan until it has reported, and again whenever Reddit's signed-in account or state changes.
- When the popup finds a signed-in session the worker has not saved, the worker asks that cookie store's Reddit tabs to report (`report` message) and answers `unsaved`; the popup says it is checking and retries up to three times (0.7 s, 1.4 s, 2.1 s) before showing the message.
- On phones the popup opens as a tab: it now acts on the cookie store of the tab it was opened from (`openerTabId`), so a popup opened from a private tab manages that private window.
- Limits: a browser that gives the popup tab no opener falls back to the popup tab's own store. Not verified on a physical phone.

## Performance update (2026-12-03)

A worker-session index contains only the active Add account tab IDs and cookie-store IDs. Once the index is loaded, closing an unrelated tab does not read saved accounts or session storage. Repeated account reports skip rewriting the saved snapshot when the session, profile details and state match.

## Shared document observation

The active account drawer shares document observation with its original login and menu attributes. Closing the drawer releases that subscription and its attribute filters.
