# New comments and muting

Both are off by default, make no Reddit request of their own (except *New only*, below) and follow the [interaction and lifecycle contract](interaction-lifecycle-contract.md).

## Cost

| | Rule |
|---|---|
| C1 | A change to the page costs what was added: its posts and comments, and the one a late part belongs to. Every loaded one is read only for a new page, rule, cutoff, setting or account |
| C2 | Off, or no rules, or no cutoff: no scan, no read, no message |
| C3 | Toggles redo the collapsed pills once per frame |
| C4 | Hidden tab: one pass when shown again, no nodes kept until then, no visit recorded before it is seen |
| C5 | Nothing unchanged is written: text, attributes, storage |
| C6 | The worker never waits for tabs |
| C7 | Thread visits: one IndexedDB record per account and post, 2,000 per account, dropped after the chosen days for every account unless age retention is Unlimited |

## Marks on feeds

`unreadDimVisited`: `visited` (accent on posts already opened, the default), `accent` (on unopened ones), `dim`, `both` (dim opened, accent unopened), `off`. A stored choice is kept. An accent is drawn over the card and never changes its size. A private tab with tracking off knows nothing, so nothing is marked unopened.

The count on a post is a chip inside Reddit's comments button, in the highlight's colour: *14 new* (*+14* on phones), 1.2k from a thousand up. It is opaque, because the button under it is grey, and never taller than the button's text row.

## Phones

One 32 px row above the comments: the count (opens the sheet, which has the cutoffs and *Mark all as read*), the muted count, *New only*, previous and next. Each says what it is; words leave only while the row doesn't fit as measured, in this order: the funnel, *muted*, *only*. *New* and the counts stay. Above feeds the muted count joins the Sort & filter row. A muted comment is one 28 px line. Controls are drawn 28 to 32 px and pressed 44 px. Measured offline at 320, 360 and 412 px: 44 px between the post and the comments (152 before), 40 px above a feed (96 before), 28 px per muted comment (50 before).

## Mute patterns

One open-ended repeat, runs of spaces between words, and a bounded number of ways to match the rest; no lookarounds, backreferences or repeated groups that repeat or branch. A regex reads 2,000 characters, and one that takes over 50 ms is left out on that page. A page changes one rule at a time; only the popup may replace them all.

## Transitions

| T | Expected |
|---|---|
| T2 | Outgoing posts keep their marks and filters, and muted posts being shown stay shown, until Reddit replaces them |
| T3 | Each visible return records a fresh timestamp, including quick Back/Forward and a restored page. Within 5 minutes (30 for Back), an explicit cutoff and *New only* can be restored before paint. An automatic visit cutoff advances when the ledger replies. |
| T6 | New comments are filtered before they are drawn |
| T11 | Every record, note and lookup is per account |
| T14 | See C4; a page kept for Back reads its entries and rules again |

## New only

With no new comment loaded, use Reddit's own "more comments" buttons, the thread's pages first, then replies. Each batch tries up to five, one at a time, and stops at the first new comment. Automatic search waits for the thread's comments, pauses while hidden, and skips single-comment pages and visit counts with a zero delta. Stop, turning off New only, changing the cutoff and leaving cancel the batch. A parent it opened and you closed stays closed.

2026-12-06. The cutoff, count, New only, navigation arrows and Mark read share one desktop row. Phones keep the count inside the cutoff button and Mark read in its sheet. The same row shows Stop during a batch and Load more when another batch is available. The touch button uses an icon with an accessible name. Turning off New only shows all comments again. A single-comment link keeps its scope in the count and displays no continuation button.

Chromium fixtures at 320, 360 and 412 px and a 615 px desktop comment column measured one 32 px row without overflow. Firefox 161 also measured one 32 px row. The 0.71.0 and 0.72.1 comparison builds both produced the empty footer on a single-comment link.

## Own comments and previous visits (2026-12-05)

**Highlight my own comments** defaults to off. Its older inverse preference is preserved when the popup updates. The highlighter uses Reddit's author account ID when present, with the signed-in username as a fallback. It updates affected comments as Reddit fills in their author information. An identified reply written in the current view credits the saved count and leaves the visit timestamp alone. Posting was tested with synthetic replies.

**Visits saved per thread** defaults to five and accepts any whole number from 1 to 15. The clock beside **Previous visits** identifies the submenu for choosing a saved visit. The menu shows the last visit’s date and time, with each visit’s own date and time on a smaller second line in the submenu. Dates and times use the browser’s locale and time zone on desktop and phones. The submenu lists the saved visits that precede the current entry, newest first. **Time window** contains the relative presets. Visits are recorded when the thread is visible. The ledger preserves the latest timestamp from older builds and trims timestamps beyond the configured age or count. **Keep history for → Unlimited** disables age-based expiration and keeps the per-post and per-account limits. The previous selected cutoff is local tab state, separate from the recorded visits. Mark all as read updates the current baseline.

Initial page settings from the mirror can prepare the interface. A visit is written after the worker confirms the setting. A newer setting wins over a pending startup response. A pre-update tab whose extension context expires removes its stale highlight UI when the connection fails. Reloading the tab loads the updated extension.

An offline Chromium fixture opened all 15 visits at 1,280 px and 412 px, selected the oldest visit, and showed only the other account’s reply as new. The desktop End key scrolled the submenu to the last choice. Automated tests cover quick returns, restored pages, late author IDs, retention trimming, and a settings update arriving before the startup response.

A Chromium fixture at 1,280 px and 320 px checked the localized timestamp on the **Previous visits** row, confirmed the smaller timestamps fit the submenu rows, and selected an older visit on each layout.

## Limits

A comment added while others were deleted can be missed by Reddit's count. Comments Reddit won't load can't be found. The profile and list tabs show no marks beyond feed badges.

### The open post on the way out (2026-12-02)

`isOpenPost()` keeps counts and marks off a post page's own post: its `view-context="CommentsPage"`, or, outside a feed, the thread being held or named by the address. The address alone named nothing once it had changed (F1), so a scan during the move to a profile accented the post still on screen.

### Muting a selection, and the manager's new layout (2026-12-02)

- **Right click.** `mute-menu.js` (worker) keeps one `contextMenus` item for selections on Reddit while `contentMuting` and `muteSelection` (on by default) are both on; it is checked on install, startup and settings changes. It only sends the text to the tab's top frame (`rt-mutes-page` / `mute-selection`). No item where the API is missing (Firefox for Android).
- **Rule from text** (`RTMuteModel.ruleFromText`): `u/name`, `r/name` and their Reddit links; otherwise a keyword without surrounding quotes and punctuation, whole-word when it begins and ends with a letter or digit, else contains. Over 60 characters nothing is muted: the manager opens prefilled. Titles and comments, everywhere, permanent.
- **Toast:** Edit opens the manager on that rule, Undo deletes it; a duplicate offers Edit only; a failure says so.
- **Touch** (`hover: none` and `pointer: coarse`): while text inside a post or comment is selected, a 44 px *Mute “…”* button at the bottom. Never in editors or our own UI.
- **Manager:** compose card (kind radios, entry, options line and panel), *Your rules* (kind filters from 4 rules and 2 kinds, search from 8, one row per rule), *Never mute in*. Icons come from `RTFeedFilters.communityIcon`/`loadIcon`, asked for only once on screen. A failed switch is put back. `openMuteManager({edit})` and `({prefill})`.
- **Popup:** rule rows and chips take icons from `community-icons` (an open Reddit tab, at most 40 names, each once); a placeholder otherwise.
- **Community icons:** `community-icons.js` refuses a person's picture for a community (`/avatars/`, `/snoovatar/`, `profileIcon`), from cards, hints and the stored cache.
- Measured: offline at 320, 360, 412 and 1280 px, light and dark, nothing outside the dialog; live on r/linux (signed in): menu item present with muting on and gone with it off, toast, Undo, Edit, manager 520 × 752 px. Not checked: the browser's own menu drawn on screen, a real touch selection, Firefox's menu.

## Performance update (2026-12-03)

Exact user, community and domain mutes use indexed lookups. Scoped and text rules keep their precedence, and comment text is read only if a comment rule can use it.

## Performance update (2026-12-04)

Disabled unread and mute features release their page observers and interaction listeners. New unread or visited data updates registered cards for those post IDs. Mobile unread toolbar fitting runs at most once per animation frame.

## Resource handling (2026-12-04)

Muting updates the count as changed units are judged and when muted units leave a feed or thread. It tracks membership weakly and updates counts from removed subtrees. The initial route check can use the shared arrival signal while Reddit replaces the outgoing page. The previous three delayed whole-page passes are gone. Dismissing a mute banner lasts for the current route. Own-comment credit keeps the latest 256 IDs per thread view and resets when the view or account changes.

Automatic child-comment collapse keeps weak undo records. Load More buttons are unobserved when Reddit detaches them, so lazy loading releases replaced continuations before the next scroll. Removal checks read text directly while skipping nested cards and non-content nodes inside a native body, which avoids cloning the card's body markup.
