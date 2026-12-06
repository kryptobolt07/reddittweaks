# Popup settings and browser access

Status: expected behaviour fixed 2026-11-30, before the change. User report: Raffles should be off by default and sits in an odd place, as do other settings; the settings search box glows when clicked; Embed Controls shows two Revoke access buttons; in Firefox the popup stays open over the consent prompt; allowing, revoking and allowing again must work.

Measured before the change (Firefox 161, real popup and prompt on a private display): the consent prompt opens at 802,80 (438×297) and the popup is at 855,81 (384×550), so they share one spot. A request made just before `window.close()` still shows its prompt and, once allowed, is granted; the popup's own promise is lost. `.link-action{display:inline-flex}` overrides `hidden`, so the second Revoke access showed in every state, even with nothing granted.

## 1. Where settings are

| Place | Contents | Why |
|---|---|---|
| Home | Accounts, Redaction, feature count | Things you do. Raffles is a setting, so it leaves Home |
| Settings → Feeds | Sort & filter, Awaiting approval filter, Back to top button, Muting, Smooth scrolling (each with its surfaces, section 9) | What changes a list of posts |
| Settings → Posts & Comments | Posts: Download media, Clean shared links, Stop auto-translation, Raffles. Comments: threadlines, jump buttons, collapsing, auto-load, composer | What changes an open post or its menu |
| Settings → Videos & Embeds | Unchanged order | |
| Settings → Mobile Web | Unchanged, touch only | |
| Settings → Chat | Chat search, Faster chat updates | They were in Data, away from every other switch |
| Settings → Profiles & History | Profile search, blocked profiles, signed-out comment search, History length. Your removed content: automatic check triggers, card status, toolbar counts and optional browser notifications | What concerns a profile or your own activity |
| Settings → Archive, Visual Search | Unchanged | Outside services, last |
| Data | What is stored, by account (chats, thread visits, viewed posts, removal checks), clearing one kind for everyone, settings and mute rules backup, search tips | Only what is stored |

**Your removed content.** The off-by-default **Check my posts and comments** switch pauses all automatic checks. **Choose when to check** offers independent switches for recent activity, older activity, follow-ups, own cards on screen, opening Removed and scrolling Removed. The choices default to on under the master and are kept when it is switched off. Card indicators, toolbar counts and browser notifications have separate switches. Saved results and **Check everything** in Removed remain available with monitoring off. See [the removal checks spec](own-removal-detection-spec.md#35-incremental-checks-and-notifications-0720-2026-12-03).

Every setting keeps its ID, stored value, dependencies and search words. No setting appears twice.

The popup always opens on Home (2026-12-02). Earlier versions reopened the last tab, with no time limit; what they kept is dropped. Firefox closes the popup to show a permission prompt, so it too opens on Home afterwards.

## 2. Raffles

- **Off by default.** Off: no row in any menu, and nothing is sent to RedditRaffler, pointing at `⋯` included (the worker refuses as well).
- A stored choice is kept. Settings saved by earlier versions hold every value, so someone who changed any setting before has Raffles stored as on and keeps it.
- A failed settings read never turns Raffles on.

## 3. Settings search box

Focus changes the border colour only: no outline ring, glow or movement, by mouse or keyboard. High-contrast mode keeps its outline.

## 4. Direct embed controls

One switch, like every other setting. It shows whether the browser has granted the original players; nothing else is stored.

| | Transition | Expected |
|---|---|---|
| A1 | Off → on, allowed | Switch on, frame scripts registered, dependent options enabled, open Reddit tabs told. Players that load from then on are controlled; ones already on the page after a refresh, which the row says |
| A2 | Off → on in Firefox's toolbar popup | The popup closes as it asks, so the prompt is visible. The background finishes A1. Opening the popup again shows On |
| A3 | Denied or dismissed | Switch off, nothing registered or stored. Asking again works |
| A4 | The popup closes for any reason while the prompt is open | Same result as if it had stayed |
| A5 | On → off | No question. Every embed provider's access is removed, scripts unregistered, dependent options dim with their values kept. Players in open tabs are let go at once: links work, looping, volume and hold-for-2× return to the player's own, a running preview stops, and its script stays silent |
| A6 | Off → on again, same tab, no refresh | Players that already hold the script answer again and are controlled, with no second script, listener or cover. Players that loaded while it was off need a refresh. Chrome allows again without asking; Firefox asks |
| A7 | Repeated quickly | The switch waits while a change runs. Only the background registers or removes scripts, one change at a time, and it ends as the browser says |
| A8 | Access changed in the browser's own settings | Same as A1 or A5 everywhere, an open popup included |
| A9 | An older grant without the newer players | Switch on, plus one line offering **Allow more players**. The switch turns everything off. Never two ways to revoke |
| A10 | A player's script asks to act after access was removed | The background refuses: it checks the player's own access, not only where the player is |
| A11 | Extension update or browser start | Scripts are restored only for access still granted, and removed otherwise |
| A12 | The browser has no permission API for this | The row and its dependants stay hidden, as before |

## 5. Visual search

Turning it on asks for access as before. In Firefox's toolbar popup the popup closes as it asks (as A2), and the background turns the setting on when access is allowed. Denied: it stays off. When everything is already allowed there is no prompt, and the popup stays. A request left unanswered for two minutes no longer turns anything on.

## 6. Signed-out reading (2026-12-01, before the change)

User request: signed-out search is a fine-grained control, off by default, and greyed out in Firefox if it cannot work there.

Measured in Firefox 161: `credentialless` is not an iframe property, and one cookie-free comment search from the extension was refused (HTTP 403, a 190 kB block page). Firefox has no other signed-out session that leaves the reader's own cookies alone.

**Corrected 2026-12-02.** This section first said Firefox made no signed-out request. It did: the page script recognised Firefox by `runtime.getBrowserInfo`, which Firefox does not give to content scripts, so the check was never true on a page. The cookie-free search ran, Reddit redirected it, and profiles showed “Public comments: NetworkError when attempting to fetch resource.” (reported on Firefox for Android). The tests had passed because their stand-in for Firefox had that function. What decides now is the ability itself, in the page and in the popup: `credentialless` in `HTMLIFrameElement.prototype`. A workaround for Firefox was shipped from 0.58.0 to 0.67.7 (a background relay that could not work) and removed in 0.68.0; its client half and its Referer rule were still there and are now removed.

| Setting | Default | What it reads as a signed-out visitor |
|---|---|---|
| Signed-out comment search | **Off** | A profile's comments, to find ones Reddit leaves out. Master of the next two |
| → Profile Overview | On | Where the search runs: the Overview tab |
| → Comments tab | On | Where the search runs: the Comments tab |
| View profiles that blocked you | On, unchanged | A blocked account's own profile |
| Posts and comments by people who blocked you | As *View profiles that blocked you* until chosen | A deleted-looking post or comment on a post page. It was part of the setting above and is now separate |

| | Transition | Expected |
|---|---|---|
| S1 | Search off (default), or a failed settings read | No signed-out comment request on any profile. The signed-in comments load as always |
| S2 | On | Runs only on the tabs left on. Both tabs off: none |
| S3 | Turned off, or one tab turned off, with a profile open | The profile reloads without it: no signed-out request, no leftover error or note |
| S4 | Turned on with a profile open | The profile reloads with it, no refresh needed |
| S5 | A change that affects another tab only | The open profile is left alone |
| S6 | A stored choice | Kept. Settings saved by earlier versions hold every value, so someone who changed any setting before has it stored as on (as Raffles, §2) |
| S7 | People who blocked you, off, with their items shown on a post | Put back as Reddit had them, whether or not the archive is on. Profiles that blocked you still open |
| S8 | A browser without signed-out sessions (Firefox) | No signed-out request from any feature, whatever is stored: the page does not ask and the page bridge refuses. No error or note about it. Stored choices are kept for Chrome |
| S9 | *View profiles that blocked you*, archive on | A real switch, amber when on: *Opens their archived profile.* Archive off: greyed, *Needs Use the archive*, with a link |
| S10 | A “nobody goes by that name” page, S9 on | The archive is asked once whether it has anything for the name. Yes: the archived profile opens, headed *Not visible to you on Reddit. It may have blocked you, or no longer exist. Showing archived public activity.*, with the plain default picture. It never says banned or blocked. Nothing: Reddit's notice stays, with one line saying the archive has nothing. Failed: Reddit's notice, one line and **Try again** |
| S11 | The same page, archive off or the switch off | Reddit's notice. With the switch on, one line says what Use the archive would add |
| S12 | *Posts and comments by people who blocked you* | Restore deleted content already shows them. With it on: an amber **Partly** chip in place of the switch, *Through Restore deleted content*, with a link. Else greyed, saying what is missing |
| S13 | *Signed-out comment search*, archive on | The archive already adds comments to profiles sorted by New: a **Partly** chip, *Archived comments, sorted by New.* Archive off: greyed, *Needs Use the archive*. The two tab rows stay hidden |
| S14 | Use the archive (or Restore deleted content) switched while the popup is open | These rows follow at once |
| S14b | What these rows say | One short line in place of the description. The limit (a block can't be told from a deletion or a missing account) is the tooltip of the chip or switch |
| S15 | Posts of an account you blocked yourself | Reddit leaves them out of signed-in search, and the signed-out one is not possible: one quiet note, no error |
| S16 | Chrome: the cookie-free request fails as a network error instead of 403 (a redirect) | Read in the signed-out frame, as for 403 |

## 7. Data (2026-12-02)

User request: separate what is stored by account, and include visit data.

| | State | Expected |
|---|---|---|
| D1 | Any account with something stored | One group: name, picture, what it holds in one line. The signed-in account first and open, then by name, unnamed, *Signed out* last. Accounts with nothing are left out |
| D2 | Inside a group | Saved chats (with usernames and recent searches), thread visits, viewed posts, removal checks: only those that hold something, each with Delete. Two or more: *Everything above*, Delete all |
| D3 | Delete | Asks once, names the account and the kind, reports next to the button. Nothing else is touched. Reddit's own data never is |
| D4 | All accounts | Totals, and Clear for one kind. Retention is named. Expired thread visits are dropped before counting unless the age limit is Unlimited |
| D5 | Open tabs | Thread visits deleted: the tab's own notes (highlight choice per thread, in `sessionStorage`) for that account go too |
| D6 | Popup opened | Nothing is read until Data is opened, then once |
| D7 | Not tied to an account | Settings and mute rules, under *Settings & mute rules* |

Stored by the features above: `rt-thread-visits` (IndexedDB, one record per account and post: 1–15 visit times per post (5 by default), the comment count), `rt-viewed-history` (IndexedDB), `rt-removal-*` and chat (as before), `rt-mute-rules-v1`.

## 8. Settings search (2026-12-02)

A result's name, description or row goes to it: the search ends, its drawer opens, it is scrolled to, outlined and focused. Hidden there by the setting it depends on: that setting. Its own switch, menu and links only do what they do. Enter takes the first result. A drawer that holds a form (Mute rules) is found by its own words and opens.

## 9. Choose surfaces (2026-12-02)

User request: a per-surface choice for visited marks and the like (many won't want them on profiles), and one UI wherever a setting covers several regions.

Every such setting has the same list, closed, under it: *Choose surfaces*, how many are on (or, for choices, how many differ from the default), and one row per surface with the same words. No setting offers its regions any other way.

| Setting | Surfaces | Off unless chosen |
|---|---|---|
| Smooth scrolling | Home, Popular & All · Subreddits · Profiles · Search results · Long comment threads | Comment threads |
| New comment counts on feeds | the first four | none |
| Visited & unvisited posts | the first four | **Profiles** |
| Mute words & filters | the first four · Comment threads | none |
| NSFW posts in History | History · Recent Posts | **Recent Posts** |
| Signed-out comment search | a profile's Overview and Comments tabs | none |
| Navigation bar (phones) | Home · Popular, All & custom feeds · Subreddits · Posts · Profiles · Search results (a choice each) | |

- `RTPostModel.surfaceOf(path)` says which surface an address is, for all of them. Custom feeds count as Home. A post's own page has no choice of its own for marks and counts, and follows the rest.
- The list goes with its setting (off, unsupported, or a parent off), and its choices are kept.
- A choice applies at once in open tabs. A surface that is off asks for nothing: no visits, no matching.
- While Reddit still shows the old page for a new address, its posts keep what the old surface gave them.

## Evidence (2026-11-30)

- Firefox 161, real popup and prompt: A1–A3, A5, A6 (three rounds), A8 and section 5, denied and allowed.
- Chrome Dev, real prompt, popup opened as a tab, a made-up Reddit page with a made-up player left open: A1, A3, A5 and A6 (three rounds). Looping, link blocking and the block on new windows follow each change with no refresh. This run found the popup and the background registering scripts at once; only the background does now.
- 2026-12-01, the first version of S8 in the real Firefox 161 toolbar popup: three rows greyed, off and disabled, the two tab rows hidden (superseded by S8–S14). The search box was focused there too: no shadow, no outline. Chrome Dev, popup as a tab: every new row fits its width.
- Unit tests: the rest, with S1–S9 in `discovery-engine`, `thread-restore`, `post-model` and `tweaks-popup`, and the others in `tests/access-broker.test.cjs`, `embed-player.test.cjs`, `video-control.test.cjs` and `tweaks-popup.test.cjs`.

- 2026-12-02, S9, S12, S13 and S14b in the real Firefox 161 toolbar popup, archive off and on, light and dark: 54, 72 and 54 px tall rows, nothing wider than its row. S8, S10 and S11 by unit tests only.

## Limits

- Signed-out comment search was not run on live Reddit with the new per-tab choices.
- Not tried with the real sites' players, on live Reddit, or with Chrome's toolbar popup itself.

- Players that loaded while access was off get the script on refresh only: adding it to a running player could interrupt what you are watching.
- Firefox for Android shows its prompt over the page and opens the popup as a tab, so nothing is closed there. Not verified on a device.

### Select text on cards (2026-12-02)

`cardTextSelect`, on by default, in Feeds, mouse devices only (`text-select.js`, document_start). Reddit lays `a.absolute.inset-0` (`slot="full-post-link"` on feed cards) over the title and text, so a press opens the card and a drag drags the link.

On a Reddit route change or Back/Forward, the selection controller releases its old card and ends any gesture in progress (2026-12-04).

- A left press without modifiers arms it when it lies on a line of the card's main text (title, body, snippet, comment): the whole line of its block, 12 px beyond its ends and 5 px above and below. Other text (age, votes) has to be hit on its letters. Line limits and fixed heights are honoured. A press on the finished selection arms a new one. (First built on letter boxes only: live, a press at the left edge, between lines, after the end, or on the selection dragged the link.) 4 px of movement starts selecting with `setBaseAndExtent`, after which the click is swallowed. Nothing about a plain press changes, and no element is moved or restyled while idle.
- Not armed: names, links written in the text, buttons, media, the open post (`view-context="CommentsPage"`), touch.
- Over the finished selection the link steps aside (`html[data-rt-text-selected]`), so the right click is the text's; a press on the selection clears it and doesn't open the card.
- Where the browser gives no caret (something lies over the text), the line's letters are measured. Ads (`shreddit-ad-post`, `delegated-link`) count as cards.
- Eight ways to begin (middle, left edge, between lines, above, after the end, fast, on the selection, downwards) on Home, Popular and compact view: all select on posts. In ads all but the blank after a compact ad's title, which is Reddit's own behaviour there. Firefox 161 with the built extension: the five tried, on title and body.
- Measured live in Chrome (signed in): feed title, search title and snippet, searched comment title and body, profile comment; a plain click still opened the post. Firefox 161 (made-up page): same selection, right click and click. Not measured: pen.

## Performance update (2026-12-03)

The Home tab does not read optional player permissions or load mute rules. Opening Settings reads the grants. Opening the Mute rules drawer loads the rules. Settings search caches the searchable text of each row.

## Popup first paint (2026-12-06)

Home's header, tabs and cards are present in HTML and can paint while deferred scripts and the account lookup are pending. The Accounts card reports the pending read or a failure inline. Anonymous browsing becomes available after the account state is known. The desktop toolbar panel keeps its 384 px width and scrollable inner panel. Touch browsers and viewports narrower than that width use a fluid page with sticky tabs, page scrolling and larger controls. This also covers Firefox extension tabs that report mouse input in a narrow window.

In a Chromium fixture at 320 and 412 px, Home painted at about 32 ms with the popup script delayed by 650 ms and its storage response delayed by another 850 ms. The 0.71.0 and 0.72.1 builds also painted early in that fixture, with an empty Accounts status. The temporarily installed Firefox 161 package opened at 384 px on desktop and fit a 320 px extension window with 44 px tabs and no horizontal scrolling. No physical Android device was available.
