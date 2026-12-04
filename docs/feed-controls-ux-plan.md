# Feed controls and media first-load: plan (2026-11-23)

User report: the feed menu's name is vague; Reddit's separate View switch should live inside our menu on Home and communities; the control vanishes while a post or community opens; applied-filter pills clutter the row and can't be reached once you scroll down; Home lacks the community filter other feeds have; the profile's phone menu shows only one applied filter; there's no switch to turn our replacement controls off; "Not yet approved" works only for communities you moderate; previews sometimes ignore the policy on first load until one video is played by hand; with Direct embed controls granted, the overlay should give way to the player's own controls.

Measured before (signed-in Playwright launcher, Chrome Dev 160; profile signed out, so Home served Reddit's signed-out feed):

| Where | Before |
|---|---|
| Home, signed out (desktop) | Our control never mounted: Home's feed comes from `/svc/shreddit/feeds/popular-feed`, which the scope check read as a mismatch. Its boot rule kept Reddit's own **Best** sort hidden (0 × 0), so Home had no sort control at all. |
| r/pics → open a post (desktop) | At 67 ms the URL changed and our control was removed while the old feed stayed on screen; Reddit's native Best sort reappeared in its place for the rest of the transition. |
| r/pics, desktop and phone | Our "Feed options" button, then Reddit's own View (Card/Compact) dropdown as a second control. |
| Previews, first load | Not reproduced on four cold loads (native hover, native phone in-view, YouTube hover). The code has stuck states that match the report (below). |

## To-do

| # | Item | Status |
|---|---|---|
| 1 | Rename "Feed options" to **Sort & filter** in everything we render (button, menu/sheet titles, ARIA, docs) | |
| 2 | Home, Popular, All, communities and custom feeds: Reddit's View switch moves into Sort & filter as a **View** row; the native dropdown is hidden while ours is shown | |
| 3 | Keep Sort & filter (and the hidden native sort) in place while the outgoing feed is still on screen after a click to a post or community | |
| 4 | Fix Home when Reddit serves the signed-out popular feed there; never leave Reddit's sort hidden when we don't take over | |
| 5 | Applied filters, new design: a count badge on the button, one **summary chip** on computers (no pill rail), the full list with remove buttons in a popover or sheet | |
| 6 | ~~Sort & filter docked under the header~~ Removed in 0.62.1 at the user's request: the floating pill felt out of place | |
| 7 | Home, Popular and All: **Community** row (show only, or hide, chosen communities) | |
| 8 | Profile: the same count badge, summary chip and phone Applied row list every filter | |
| 9 | Popup switch **Sort & filter on feeds** (on by default): off keeps Reddit's own sort and view controls on Home, Popular, All, communities and custom feeds | |
| 10 | **Awaiting approval** as a Post type in any community: the mod queue for moderators; for everyone else, recent posts from Arctic Shift checked against Reddit's current state | |
| 11 | Media first load: no stuck hover or in-view state; previews start for a pointer already resting on a video, when settings arrive late, and when a background tab becomes visible | |
| 12 | Direct embed controls granted: no overlay on direct frames; the player's own buttons, sliders and seek bar work during a preview without opening the post | |

## 1. Name

**Sort & filter.** It says what the menu does (sort, then narrow down). It's the same length as "Feed options", so the phone row doesn't change, and View sits under it as a third row. On profiles Reddit's own button is relabelled in place. The extension marks it `data-rt-feed-trigger` so our code no longer depends on Reddit's `aria-label="Feed options"`.

## 2. View inside the menu

- Rows: Sort · View · Post type · Community (Home, Popular, All) or Flair (communities) · NSFW where offered.
- The View row always offers Card and Compact. It reads Reddit's `shreddit-sort-dropdown[sort-event="layout-view-change"]`, or the older `shreddit-layout-switcher`, which links only to the other layout (so the current one was missing from the row). Choosing one activates Reddit's own item when it exists, and otherwise opens the feed with `feedViewType`, as Reddit's links do. The native dropdown is hidden only while our control is mounted, with the same attribute pair used for the replaced sort (`data-rt-community-sort-replaced`).
- Phones: the same rows in the bottom sheet.
- The profile already has Reddit's View group inside its menu; the banned-community archive keeps its own view button, which belongs to our page.

## 3–4. Transitions

| | Transition | Expected |
|---|---|---|
| F1 | Click a post title or card | Sort & filter stays in place, with Reddit's sort still hidden, until Reddit removes or hides the outgoing feed; it goes in the same frame as the feed |
| F2 | Click a community link in the feed | As F1; the new community mounts its own control with its feed |
| F3 | Back to the feed | Control returns with the feed, as today (no flash of Reddit's sort) |
| F1a | During F1/F2, Reddit re-renders its sort or View switch for the new address | Stays hidden: the boot rule holds while the outgoing feed is held, so Reddit's Card icon never appears beside Sort & filter |
| F4 | Home signed out (`popular-feed` behind `/`) | Mounts like Home; if we give up for any reason, the boot rule is lifted in the same pass so Reddit's sort shows |
| F5 | Sort & filter switch off | Reddit's own sort and View show at once in open tabs; ours are removed |

## 5–6. Applied filters

- **Button:** a count badge on the filter icon's corner (no layout width) whenever one or more filters apply. Sort and View don't count.
- **Computers:** one summary chip in the row's free space, after every control: "Videos · r/pics · +1". It's truncated with an ellipsis to the room available and shows "N filters" if even that doesn't fit. Its × clears all. Clicking it opens the Applied filters list (each filter with its icon and a remove button, then Clear all). With no room at all, only the badge shows.
- **Phones:** badge only in the row. The sheet's first row is **Applied filters · N filters**, opening the removable list.
- **Docked control:** removed in 0.62.1 (the user didn't want a floating pill). Sort & filter stays in the feed's own row.
- Covered surfaces: Home, Popular, All, communities, custom feeds, profiles, banned/private community archive. The chat panel keeps its own rows (`docs/filter-pills-spec.md`, Chat search).

| | Transition | Expected |
|---|---|---|
| A1 | Apply a filter | Badge appears; computers add the summary chip in free space; nothing moves |
| A2 | Remove from the list | List and summary refit; the last removal hides chip and badge |
| A3 | Remove a filter after a long scroll | The cards next to the viewport return in the click's own frame; the rest follow nearest first, 8 per frame. Measured live (r/interestingasfuck, 150 hidden cards): the longest main-thread block after the click fell from 0.5-3 s to 175 ms |

## 7. Community filter on Home, Popular and All

- **Community** row → a page listing the communities seen in this feed (most frequent first, with icons) plus a search box for any name. Each row has three states: off, **Show only**, **Hide**.
- Address: `rt_sub=a,b` (show only) and `rt_hide=c,d` (hide), carried like `rt_type`. Filtering hides cards client-side as Post type does. The existing pager keeps loading when few cards match.
- Limit: a show-only filter on Home can need many pages; the existing "Looking further" note covers it.

## 9. Switch

Browsing & Feed: **Sort & filter on feeds**, "Replaces Reddit's sort and view menus on Home, Popular, All, communities and custom feeds with one menu that also filters by post type, flair and community. Off keeps Reddit's own." Stored as `feedControls`, default true. Until now the controller followed `postDiscovery`, a profile setting.

## 10. Awaiting approval for any community

- **Moderators:** unchanged (`/r/<sub>/about/unmoderated.json`, exact).
- **Everyone else:** the newest posts in the community from Arctic Shift (`/api/posts/search?subreddit=<sub>&limit=100&sort=desc`, up to three pages, last 7 days). Then Reddit's current state for those IDs, from the page world with the user's session (`/api/info.json?id=t3_…`, 100 per request). A post counts as awaiting approval when Reddit's `removed_by_category` is `automod_filtered` or `reddit` (held by AutoModerator or Reddit's filters and not yet approved). Approved posts have no category; moderator removals read `moderator` and are excluded.
- Shown as **Post type → Awaiting approval** in any community, with a short source line, "From Arctic Shift · last 7 days" (the menu row itself carries no description, only a tooltip; 2026-11-24) or "From your mod queue". It needs **Use the archive** for non-moderators; without it the row is dimmed with "Needs Use the archive", and activating it jumps to that switch.
- Limits: Arctic Shift can miss posts it hasn't ingested yet (minutes) and posts removed before ingestion. Reddit's spam filter (`reddit`) also catches posts no moderator will ever review. The list says "Held for review", never "complete".

## 11. Media first load

Stuck states found in `video-control.js`:
- `hover` sets `hovered` before the 160 ms timer. If `startPreview` then bails (no `<video>` yet, tab hidden, another video playing), `hovered` stays set, and later `pointerover` events inside the same player return early (`current===player`). Nothing starts until the pointer leaves, or a manual play resets it.
- `pickInView` returns early when the best candidate equals `hovered`, so a failed in-view start on phones blocks every later pick for that player.
- A pointer resting on a player when settings arrive (or when the player hydrates) gets no new `pointerover`.
- A preview whose `<video>` never reaches metadata stays "active" forever.

Fixes: `startPreview` reports failure and clears `hovered`/`viewing`. A transient failure retries on `loadedmetadata`, on attach, on tab visible and on settings. The last pointer position is kept (`pointermove`), and after configure, attach, scroll end and tab visible the player under it (`elementsFromPoint`) gets the hover timer. Previews that don't play within 2.5 s are dropped and may be retried. The same applies to embed previews (`ePreview`).

| | Transition | Expected |
|---|---|---|
| V1 | Cold load, pointer already on a feed video, Preview mode | Preview starts within 160 ms of settings and the player being ready, no movement needed |
| V2 | Preview attempt fails (video not ready) | Retries when it is ready; later hovers work |
| V3 | Phone, tab opened in background then shown | In-view preview starts 600 ms after it becomes visible |
| V4 | Play one video by hand, then hover others | Unchanged |

## 12. Direct embed controls granted

Already in place for direct frames (`docs/video-control-spec.md`, M1–M8). The page answers each supported frame's hello with `pause` instead of parking it behind a still or cover. Previews add no click layer; the frame script turns clicks on the video surface into `tap` and clicks on the player's own controls into `take`. Reddit's own player never had an overlay; its controls stay native (strict click-target isolation).

Remaining gaps:
- Done in 0.62.0: every embed provider (YouTube included) is a direct host under the same Grant access, checked host by host so existing grants keep working (`docs/video-control-spec.md`, Direct embed controls for every provider).
- Done: the grant is re-read on `settings-changed` and when the tab shows again.

## 13. Phones keep the bottom sheet (2026-11-24)

A pull-down on phones was tried in 0.63.0 and reverted at the user's request: on phones, Sort & filter (communities, Home, profiles, the archive) and search filter menus open as the bottom sheet, like the other phone sheets (accounts, Applied filters, the date picker).

## Verification

- Unit (jsdom):
  - Rename strings.
  - View row reads and activates native items.
  - Hold during route change (F1–F3) and the popular-feed Home fix (F4).
  - Summary chip and badge.
  - Community filter matching and address.
  - Switch on and off.
  - Awaiting-approval source selection and state classification.
  - Media stuck-state cases (V1–V3) with fake players.
- Live (signed-in Playwright launcher, read-only):
  - F1/F2 frame logs.
  - Home signed out and signed in.
  - The row on desktop and phone.
  - Filter removal after a long scroll (main-thread gaps).
  - V1 with the pointer resting before settings load.
- Not verifiable here:
  - Anything needing Direct embed controls (a browser permission the user grants).
  - Moderator queue (needs a moderator account).
  - Signed-in Home until the profile is signed in again.

## 14. Per-page phone navigation bar (2026-11-24)

Reddit’s phone top bar (`reddit-header-small`) gets a separate choice under **Mobile Web → Navigation bar** for six page groups (`navHome`, `navFeeds`, `navCommunity`, `navPost`, `navProfile`, `navSearch`), visible only on touch devices:

- **Reddit default** (`default`): leaves Reddit’s own bar untouched.
- **Hide while scrolling down** (`scroll`): slides the bar away while scrolling down and reveals it on an upward scroll reversal (default for **Home** and **Posts**).
- **Hidden** (`hidden`): keeps the bar hidden even at the top of the page; pulling down at `scrollY <= 0` (or keyboard focus-visible) reveals it until you scroll down.

On Home, Reddit renders `prominent-search` inside `reddit-header-small`: when `prominent-search` hydrates after `document_start`, `mobile-home-header.js` upgrades the bar from post mode (`data-rt-post-nav`) to compact Home mode (`data-rt-home-nav` with the inline Search icon) and omits top padding when `hidden` (`data-rt-nav-hidden`) so no blank band sits above the search bar.

## 15. Filtered feed loading, in-feed recommendations and Reddit’s 1,000-post cap (2026-11-24)

- **Loading vs paused vs empty states (`live-subreddit-filters.js`, `post-discovery.css`):** While an active pager (`faceplate-partial[slot="load-after"]` or search pager) is still present and fewer than two continuations returned empty, a zero-match filter shows `.rt-community-state[data-state="loading"]` ("Looking for matching posts…", checked count, spinner, skeleton if no native loader is mounted, and **Clear filters**). After two empty continuations or a 12 s stall timeout without a new page, it switches to `data-state="paused"` with **Load more** and **Clear filters**. Only when no pager exists on a search/feed page does it show `data-state="empty"`.
- **In-feed recommendations hidden while filtered:** Reddit’s `<in-feed-community-recommendations>` modules ("Suggested communities" in communities, "Recommended for you" on Home) and trailing `<hr>` separators are hidden together with promoted ads whenever feed filters are active, never hiding wrappers that hold a `shreddit-post` or the feed’s `load-after` pager.
- **Reddit’s ~1,000-post listing cap (`syncFeedEnd` & Arctic Shift continuation):** When Reddit’s native pager disconnects without a successor, `syncFeedEnd` states plainly that Reddit caps each feed listing at about 1,000 posts (showing the checked post count and oldest date reached on **New** sort, never claiming results are complete). Actions offer **Continue in Arctic Shift** (when `Use the archive` is on, querying `RTArchiveQuery.search` with `before = oldestSec + 1` on chronological **New** sort, deduplicating against seen feed IDs, applying post-type/flair/NSFW filters locally, rendering `RTPostDiscovery.archiveCard`, and marking partial coverage), a scoped **Search r/…** link (`sort=new&t=all`, plus `type=media` when only media types are selected), and alternative sorts (**New**, **Top**).

## 16. Profile filters judge every card in Reddit's page batches (2026-12-03)

Measured on a signed-in profile's Comments tab with `rt_sub` set (Brave, read-only): after the first page, Reddit appends each page as one `faceplate-batch` of about 25 items, some wrapped in `shreddit-feed-load-more-observer`. The filter treated each batch as one card named by its first item, so a batch led by a match showed up to 24 comments from other communities, and a batch led by anything else hid its matches.

| Expectation | Proof |
|---|---|
| Every card inside a batch is its own entry for filtering, ordering, rules and dedupe; a batch is never hidden as a whole | `a filter judges every card inside Reddit's page batches…` (fails on the old code) |
| Our cards are inserted before the feed child that holds the anchor card, never inside Reddit's batch | same test, and the existing merge tests |
| Archive or search matches older than the oldest native card, while Reddit's New feed still has a next page, say "Reddit's profile feed hasn't loaded this far yet" (archive or search icon), not "Not shown in this profile feed" (eye-slash). Once the feed has passed their date or ended, a missing item is labelled as left out | `archive matches older than Reddit's loaded feed are not labelled…` |
| A momentary pager swap (no continuation for under 1.5 s) does not count as the feed ending | same test |

Transitions: a later page arriving while a filter is on (each new card judged in the same mutation pass); filter cleared (every batched card restored); Reddit virtualizing a batched card (placeholder carries the card's state, as before).

Performance and memory: per mutation the entry pass reads each card's attributes; the time searched for inside a comment card (it has no date attribute) is cached in a `WeakMap` keyed by the card. Relabelling runs only when Reddit's feed reach changes (once per native page), over the cards on screen. Measured idle on the filtered Comments tab: 130,201 nodes over 80 s, no growth. Growth comes from scrolling: hidden cards take no space, so Reddit keeps loading pages, and every loaded comment stays in the DOM at about 950 nodes (shadow roots and Lit markers included); 623 comments were loaded for about 50 matches. Removed cards were not freed, and the holder was ours: `filteredNative`, the record of each card's own hidden state that the filter restores on opt-out, was a plain Map never pruned, so every card a filter had touched lived as long as the page (found by removing 158 cards in a test tab, keeping only `WeakRef`s, and searching every script world's Maps, Sets and Arrays: one Map in the extension's world held all 119 survivors). It is now a weak record (a `WeakMap` plus `WeakRef`s to walk for undo), so a card Reddit drops is freed. A heap snapshot to find this crashed a 220 MB tab and is not to be repeated on a live tab; the WeakRef search is the cheap method. Hiding matches wholesale made Reddit load more pages to fill the screen; that part is fixed. A loader `<style>` per native page (left in `nativeLoadingStyles` after Reddit discarded the loader) is now dropped with it.

With nothing of ours holding them, filtered-out cards can be let go. Only the newest 15 filtered-out cards Reddit loaded stay on the page (the subreddit feed's cap; they only need to cover the cards near the reader); older ones are removed with their rule (they had no height, so nothing moves). Never released: matches, cards Reddit has virtualized, the card holding focus, and the pager Reddit continues from. Changing the filter after a release reloads the page once with the new filter, since only Reddit can bring the released cards back (`a sparse profile filter keeps only the newest filtered-out cards…`). Turning discovery off after a release leaves those cards away until the next load. The native-card cap applies to Sort & filter without an Activity or Old filter. Deleted verifies archive candidates without card markup and renders only proven deletions or removals. It releases its own nonvirtualized archive cards from All unless a current publication batch still needs them. Switching back to All can rebuild those cards from their archive records.

## 17. Paced loading behind filters and mutes (2026-12-03)

Reddit loads its next page when its pager comes near the viewport; on an unfiltered feed each page adds a few screens, so loading stops until the reader scrolls on. Cards a filter or a mute rule hides take no space, so after a sparse page the next pager is already in view and Reddit loads again at once, page after page, while the reader does nothing (measured on a filtered profile: 623 comments loaded to show about 50).

`RTFeedFilters.createPagerPacer` (feed-filters.js) paces that pager wherever our code hides Reddit's cards: profile filters and activity filters (post-discovery.js), community, type, flair, NSFW and search date filters (live-subreddit-filters.js), and feeds holding a muted post (content-mute.js, its own attribute so the two never undo each other).

| Rule | Value |
|---|---|
| Pages per reader move near the end (wheel or scroll down, touch, PageDown/End/Space/↓ outside fields), when the feed's end is within 1.5 screens below the viewport | 2 |
| Shortest time between two pages | 700 ms |
| Reader still with the feed's end on screen | one more page after 1, 2, 4 and 8 s, then it waits for the reader |
| While paused | `data-rt-filter-paced` / `data-rt-mute-paced` on the feed hides Reddit's pager and its spinner (post-discovery.css), so Reddit's observer has nothing to see |
| No filter, no muted post, Old sort, lists we draw (Removed, History, list searches), search lists | not paced (Reddit's own Saved, Hidden, Upvoted, Downvoted and History are paced while filtered, §18) |

A page is noted in the mutation callback that delivers it (a new `faceplate-batch` or load-after pager, never a virtualization swap of one node for another), before Reddit's observer runs again. A page that brings a screen of matches pushes the pager away exactly as on Reddit. Clearing the filter, leaving the view or turning the feature off removes the attribute at once. Proof: `a filter paces Reddit's pager…` (feed-filters), `a filtered profile pauses Reddit's pager…` (post-discovery), `a feed with muted posts paces Reddit's pager…` (content-mute).

Performance: per page one attribute toggle; layout (the feed's bottom) is read only on a reader move, at most every 150 ms, and when an idle timer fires. Not verified live yet.

## 18. Filters on your own lists (2026-12-03)

User request: "relevant filters should be present in saved, history, hidden, removed and others too like the primary three tabs". Overview, Posts and Comments had Date, Post type and Community; your own lists had none, and Removed ignored any in its address (own-removal spec §23).

| View | Drawn by | Where the control sits |
|---|---|---|
| Saved, Hidden, Upvoted, Downvoted; History at Reddit's 20 | Reddit (`view:'list-tab'`) | A **Filter** pill appended to Reddit's View row (`shreddit-async-loader[bundlename="shreddit_sort_dropdown"]>div.flex.h-xl`), after Reddit's View pill, which keeps its place. Without that row, a row of ours (`h-xl my-xs`) right before the feed |
| Removed (`?rt_view=removed`), History above 20 | Us (sections) | The same pill in the View row of the page (Removed builds one when Hidden serves it empty, own-removal §33); without it, first in our section |

| Parity with the profile tabs | Here |
|---|---|
| Date: Any time, Past 24 hours / week / month / year, Custom… (the shared calendar) | Same; the date is when the post or comment was created, not when it was saved, voted on or viewed (as on the profile) |
| Post type: multi-select, Text / Media / Links sections | Same; a type filter leaves comments out, as on Overview |
| Community: multi-select up to 8, search, icons and counts | Same panel; it lists the communities in this list: Reddit's lists count their cards on the page plus cards let go (below); Removed counts its removed items; History its items. No archive aggregate |
| Address: `rt_date`, `rt_type`, `rt_sub` | Same, so reload and Back keep them; `rt_sort` is ignored (lists keep their own order, and there is no Sort row, hence the name **Filter**) |
| Applied filters: count badge on the button, one summary chip in the row (computers), Applied filters in the phone sheet | Same (`RTFeedFilters.renderChips` / `fitRail` / `appliedRow`) |
| Phones: Reddit's bottom sheet | `RTFeedSheet`: Applied filters, Date, Post type, Community |

Reddit's own lists (`list-filters.js` `NativeList`, driven by `post-discovery.js` `syncListFilters`):
- Every card is judged: each child of the feed and each child of every `faceplate-batch` page that holds a `shreddit-post` or `shreddit-profile-comment` (§16). A filtered-out card gets `data-rt-list-filtered` (CSS hides it and the rule after it). Per mutation only the feed's and its batches' added children are judged; each card's kind, date, community and type are kept in a `WeakMap` with the card.
- While a filter is on, Reddit's pager is paced (§17); its page is noted in the same mutation callback.
- At most 15 filtered-out cards stay (as on profiles, §16); older ones leave with their rule and their community is tallied for the Community list. Never released: the card holding focus and one holding Reddit's pager. Changing the filter after a release writes the address and reloads once.
- Reddit's View links carry the filter parameters, so Card / Compact keeps them; turning off removes them again.
- No request of ours: no discovery, archive, search or aggregate (test `Saved: a Filter pill…` counts zero).

Sections (`post-discovery.js` `syncSectionFilters`, `RTListFilters.Controls`): filters only choose which of the items already read show. No list is read again; Removed's walk has no date window, so a date never restarts it (its search keeps the bounded date re-read, own-removal §29). Removed's counts then say "in this view". History reveals 25 matching cards at a time, as before. Filters never split the section's parked view (its key has no `rt_` parameters); returning applies the address's filters.

| # | Transition | Expected |
|---|---|---|
| T1 | Direct load or reload with `rt_` parameters | Filtered in the first pass, chip summary and badge with the pill |
| T2 | Filter change | The list's start stays where the reader sees it (`keepFeedStart`); Reddit's lists: one pass over the list; after a release: one reload |
| T3 | Reddit's next page arrives | Its cards judged in that mutation callback; pager paced |
| T4 | Reddit's list → another of Reddit's lists (same feed still on screen) | The outgoing list keeps its filter while shown, at most 6 s (lifecycle F1); then the arriving list is judged from its own address |
| T5 | Leaving for a post, a profile tab or elsewhere | Work stops (observer, pacer, menu) and nothing of the list is held; its marks, paced pager and pill stay with the outgoing page while it is shown. Back to a page Reddit kept shows it filtered in its first frame with the same pill, then it is judged again. A pill left on a live page whose feed Reddit replaced is removed |
| T6 | Section ↔ Reddit's list on one page (Hidden ↔ Removed) | Each removes the other's pill; the section's parked view brings its own back |
| T7 | Feature off | Marks, pacing attribute, pill and View-link parameters go; sections restore as before |
| T8 | Account change | The list is no longer yours: work stops (T5) |
| T9 | Empty list | Reddit serves no feed: no pill on Reddit's lists; sections keep theirs |

Memory: filtered-out cards are recorded in a `WeakElementMap` (insertion order, weak keys), at most 15 plus one arriving page between passes; the released-community tally holds one entry per community, bounded by Reddit's 1,000-item listings; seen pages and card facts are `WeakSet` / `WeakMap`. Leaving drops all of them; the outgoing pill is kept only through `WeakRef`s.

Proof: `tests/list-filters.test.cjs` (pill in the View row, every batched card judged, chips, address, clear; Post type and Date; pacing, the 15-card release and the reload; leaving, Back with the same pill, opt-out; the F1 hold; phone sheet; History and Removed sections without re-reads; stale pills), `tests/removed-profile-section.test.cjs` (`Removed applies its address filters…`).

Not verified live: no browser was used for this change. Reddit's own list markup is assumed to match the profile feed (`article > shreddit-post`, `shreddit-profile-comment`, `faceplate-batch` pages, `hr` rules) and to keep the View row measured on Saved; both need a read-only check on Saved, Upvoted and Hidden, desktop and phone.
