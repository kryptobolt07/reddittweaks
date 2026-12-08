# Own-profile tab transitions

Updated: 2026-12-08

## Profile arrivals from the feed or account drawer

Discovery now uses the shared same-document route signal, so entering a profile from a feed or the account drawer activates its observer even if the browser emits neither `popstate` nor `reddit:route`. Own-profile tabs verify the authenticated account from Reddit's markup and attach Removed on the incoming tab group. The feed keeps its native loader until discovery owns the loading presentation.

A same-document path change to a profile checks for an empty content area after 350 ms. If there is no content or native status, the page shows one loading halo. If the profile is still blank after six seconds, the browser retries the current address once. Native content and error pages keep their own presentation. Changing routes, disabling discovery, or destroying the instance clears the pending work. A direct document load does not schedule another retry.

## Expected behavior

Switching among Overview, Posts and Comments keeps the profile tab strip stable while Reddit updates the selected tab and feed. The own-account Removed tab stays alongside Reddit's native tabs; it is absent on another account's profile and after sign-out. Reddit continues to own tab selection, focus, navigation, and the surrounding layout.

## Observed transition

In a visible, signed-in Chrome window at 1405 px document width, switching among the three tabs left the main column's left edge at 302.77 px. The own-profile tab group briefly narrowed from 724.04 px to 681.72 px and returned to 724.04 px. A focused Overview → Comments capture showed Reddit's update removed the extension's Removed tab; it returned 250 ms later. The remaining native tab positions stayed fixed while the strip and right arrow contracted and expanded. This measurement identifies one concrete shift; it does not establish that every reported horizontal movement has the same cause.

## Lifecycle and acceptance

| Transition | Expected sequence |
|---|---|
| Reddit updates children of the own-profile tab group | Restore Removed during the mutation checkpoint, before the next paint, without duplicating it or requesting data. |
| Native tab group is replaced | Existing discovery finds the new group and restores Removed; old observers are disconnected. |
| Sign-out, account change, feature disabled, or another profile | Remove Removed and restore Reddit's native page count and selection state. |
| Removed selected → native tab | Restore native selected state and preserve native navigation. |
| Page teardown | Disconnect the observer and remove extension-owned UI. |

`tests/dom/post-discovery*.test.cjs` covers native child removal, account changes, selection and tab-group replacement. The child-removal test failed before the observer change and passes afterward. Following a package reload, a foreground Overview → Comments capture kept the group at 724.04 px throughout 3.5 seconds; the earlier matching capture narrowed to 681.72 px for 250 ms. Other post-change directions, phone widths, real pointer input, and a native-without-extension comparison were not measured in this pass. The test does not prove that an entirely replaced tab group is restored before its first paint.

## Collapsed left navigation

A separate report on a public profile showed the entire main column move right and back while the left navigation was collapsed. In a foreground Overview → Posts capture, the native grid changed `flex-nav-collapsed` → `flex-nav-expanded` → `flex-nav-collapsed`; main x moved 182.77 → 302.77 → 182.77 px while document width stayed 1405 px. A later instrumented capture did not reproduce the change, so the native controller's `expanded` attribute at the instant of the shift was not captured. A discovery-off comparison also had no shift in one run; that alone does not establish causation.

Reddit's cached native navigation implementation first applies the server-rendered `expanded` attribute to its grid, then asynchronously reads the saved UI preference. For each incoming native profile navigation, the page-world bridge seeds the valid saved preference once onto the navigation and its grid. It leaves missing or invalid preferences alone, ignores extension-owned navigation, and does not override later native toggles. The profile discovery marker gates this behavior; cookie access stays in the page world. Native node insertion, a later element upgrade, whole-grid replacement, discovery opt-out and a later user toggle are the relevant transitions. The pre-fix test reproduced the server-rendered expanded/collapsed-preference mismatch; the post-fix bridge tests cover seeding and invalid preference. Live post-fix reproduction and physical clicks are not verified by those synthetic tests.

After the seed was packaged and reloaded, a foreground check of the three views kept the grid in `flex-nav-collapsed`; visible cards remained aligned to the main column and Feed options was 12 px inside it. The viewport changed from 1422 to 1280 px during that capture, so its absolute x coordinates cannot be directly compared with the baseline. The user subsequently reported that the shift appears fixed. This does not establish results for other widths or all navigation paths.

## Brave: extension-result loading and the document scrollbar

The follow-up report remained reproducible in Brave 0.43.0 when discovery supplied the cards. Read-only measurements on the requested public profiles at a 1280px viewport showed a different transition: the sidebar remained collapsed, but document client width changed 1265 → 1280 → 1265px as the outgoing results disappeared and the incoming native cards attached. Main/feed/card x changed 112.5 → 120 → 112.5px. On the second profile the empty interval began at 1074ms and enough comments arrived to restore the scrollbar at 4127ms. Thus classic scrollbar removal widened the centered layout; the native-sidebar seeding alone could not prevent this shift.

**Superseded 2026-12-02.** The gutter rule below is removed, with the same rule on Visual search pages: it was the cause of a new shift. Chrome leaves the scrollbar out of `100vw` while the root has `scrollbar-gutter: stable`, and Reddit places its logo and columns by `100vw`. Measured on live Reddit at 1400 px, every frame: entering a profile moved the logo 16.5 → 24 px and slid the right column 1052 → 1045 over about 100 ms, and leaving moved them back. Native, and ours without the rule: 16.5 and 1052 throughout (apart from a 1 px step of the logo as Reddit's header starts, native too), at 1100 px as well. The rule is no longer needed: Reddit now sets `body {overflow-y: scroll}`, and with the whole profile hidden its client width stays 1385. No page-wide rule of ours may touch the scrollbar (`tests/dom/post-discovery*.test.cjs`). The full-screen viewer still hides it while it covers the page. On closing, Reddit's columns return without sliding.

**Corrected 2026-12-02.** "No longer needed" was wrong where an ad blocker is on. Brave's built-in lists and uBlock's annoyance lists have `reddit.com##body:style(overflow: auto !important;)`, which overrides Reddit's `overflow-y: scroll`: a short page loses its scrollbar. Measured on live Reddit at 1280 px, sidebar collapsed, with that rule applied: a profile's logo and column sit at 24 and 120 until the content arrives, then at 16.5 and 112.5 (client width 1280 → 1265). Native does the same between pages.

| | Case | Expected |
|---|---|---|
| G1 | Feeds, posts, profiles and search, with or without an ad blocker | The page is at least 1 px taller than the window from the first paint, so its scrollbar is always there. No width changes: `100vw` and the client width are what they are on a long page |
| G2 | Chat, settings, sign-in, image pages | Untouched |
| G3 | Scrollbars that float over the page (phones, touch) | Untouched |
| G4 | Profile search, feed controls and Visual search all off | Untouched |
| G5 | Reddit's own navigation between these pages | The same from the first frame of the new page |

Measured after, same page, per frame: 16.5, 112.5 and 868.5 from the first frame on a direct load, its Comments tab, r/popular and Back, with and without the ad-block rule. In Brave 158 itself (throwaway profile, made-up page, real extension): its list sets `overflow: auto`; without the fix 24 → 16.5 as content arrives, with it 16.5 throughout. Reddit's own 1 px step of the logo as its header starts remains.

Reserve the document scrollbar gutter while the existing early profile-discovery marker is active. Use the browser's `scrollbar-gutter: stable`, preserving Reddit's own columns, padding and sidebar state. The same rule covers loading, populated, empty and error states. It is removed through the existing marker lifecycle on unsupported routes or discovery opt-out. No custom viewport width, margin, cookie change, network request or extra observer is needed. Overlay-scrollbar browsers retain their native behavior.

| Transition | Acceptance |
|---|---|
| Populated Posts → empty/loading Comments → attached extension cards | Rendered column width and main/feed x remain constant; loaded cards align to the feed. |
| Populated Comments → loading Overview/Posts | Same stable gutter and native column position. |
| Empty/error result | Gutter stays reserved while the discovery profile is active; no loading-only centering change. |
| Unsupported route / discovery disabled | The scoped rule stops applying with the early marker; native page behavior resumes. |

The regression test checks computed gutter behavior with the actual early profile marker through empty/loading and populated feeds, then opt-out and an unsupported native profile section. Live verification must use Brave with extension-sourced results and classic scrollbars; the earlier Chrome native-feed checks did not establish this behavior.

## Open a different profile with an extension-populated feed

The route can change before Reddit replaces the current profile feed, including when a profile link is opened from floating chat. The outgoing feed may have ready discovery cards and zero native cards. Its visible cards are still evidence that Reddit is displaying the outgoing view.

Chrome CDP reproduced the issue with a floating-chat profile link and an outgoing feed with 15 ready discovery cards and zero native cards. At 222 ms all 15 were removed and a loader appeared while Reddit was still using the old feed and main element. The destination main replaced it at 619 ms.

With the changed guard temporarily applied only in the Chrome test tab, the same link kept all 15 cards visible and showed no loader in the outgoing feed from the URL change at 88 ms to the destination swap at 737 ms. The new profile then handled its own loading state.

On the installed 0.49.0 build, the latest floating-chat message’s profile text link exposed a second interval. The original 23 cards stayed mounted until the main element changed at 1.49 s. The new profile showed a loader until its first card at 3.56 s.

| Transition | Acceptance |
|---|---|
| Different user, destination mounts without cards | Keep the outgoing main visible in an inert layer at its previous viewport position. Mount discovery on the live destination and let it load behind the layer. |
| Initial destination batch ready, confirmed empty, error, or timeout | Reveal the new profile together. Render the initial cards behind the outgoing profile and defer pagination until the swap. A slow or failed read can show its normal state after a bounded hold. |
| Back or Forward | Reuse the outgoing feed and its discovery state even if Reddit creates a fresh feed. Restore the saved scroll position once the retained feed has its original height. |
| Newer navigation, discovery opt-out or account change | Release the layer, destination styling and pending scroll restoration. |

| Transition | Acceptance |
|---|---|
| T2 / T7: new profile URL, old feed mounted | Keep the same ready cards and their layout through any transient tab or loader change. Do not mount a new discovery view on that outgoing feed. |
| T7: destination feed or explicit native empty state arrives | Switch discovery to the destination. In-place replacement must never adopt the previous profile's cards as results for the new account. |
| T3 / T10 / T11: cancelled navigation, disabled discovery or account change | Cancelled navigation retains the existing card nodes and filter state. Opt-out and signed-in account changes can tear the old view down immediately. |

With the exact scoped CSS applied temporarily in the affected Brave tab, Comments → Posts kept main/feed/card x at 112.5px throughout the empty/loading interval and while 1–12 extension posts attached. The DOM clientWidth still reflects physical scrollbar presence (1280/1265px), but the reserved gutter keeps the rendered columns stable. The temporary verification style is removed after inspection; the packaged stylesheet supplies the permanent rule after extension reload and page refresh.

## Blocked profiles (signed-out activity)

Measured 2026-11-23 in a signed-in Chrome Dev profile at 1440 and 412 px. The reference is native u/spez; the blocked case is an account that blocked the reader.

| Row | Native behaviour | Our view must |
|---|---|---|
| B1 tab press | An unselected tab carries inline `background-color: transparent`. Hover paints nothing. A press shows Reddit's overlay (`linear-gradient(rgba(0,0,0,.15)…)`). After release, the old tab stays selected and the clicked tab has no fill. Selection moves when the content arrives (about 0.75 s on Comments). | Use the same inline background on unselected tabs and no pending fill of its own. Keep the outgoing selection until the destination activity is visible. |
| B2 Overview order | One overview listing interleaves posts and comments. Its continuation is `profile_overview-more-posts`. | Read Reddit's signed-out overview tab as one stream, in Reddit's order. Never read separate post and comment streams and merge them after the fact. |
| B3 card source | Signed-out listing pages and continuations contain the native profile-feed card for each item, plus the page's `Profile_` module loader. | Render each card from the listing that delivered it, with that loader. Make no per-card reads. Compact post cards still come from Reddit's compact fragment. |
| B4 hidden activity | The signed-out profile page has no feed when the account hides its activity. | Fall back to signed-out author search for posts and comments in the same load. Publish them together, up to their shared date. |
| B5 left navigation | A direct load shows the empty bordered navigation column, then its rows (no shimmer rows). | Reserve the same empty bordered column. Start the navigation read alongside the blocked check, so the navigation appears when the page mounts. |
| B6 remount | Reddit swaps in its own page for the same route after a tab click. | The repeated listing request joins the read already in flight, and a caller's cancel keeps the anonymous session. |
| B7 Back | Back to a profile shows its loaded feed on the first frame, at the same scroll position and the same top item and offset, with no loader (u/spez: Y 3003, top item at −137 px). | The parked view returns with its activity marked loaded. The early guard never adds the first-load halo to a view that already shows activity: in 0.58.6 that 192 px halo moved every card below the restored scroll position. |
| B8 Hidden | Hidden means public activity that the profile page does not list. | On a blocked profile, run signed-out author search only while Hidden is chosen. Count an item as hidden only if the signed-out listing does not contain it and has already covered its place: by date on New, or after the whole listing on other sorts. Otherwise say none were found. |
| B9 Deleted | Reddit never shows deleted activity to signed-out visitors. | Without the archive, stop paging and say “Deleted activity needs the archive”. |
| B10 transport | The signed-out transport holds one read and one queued. | The bridge waits for a free slot instead of failing a page as busy. Search continuations pass Reddit's `cursor`. |

## Your own tabs (2026-12-02)

Measured on signed-in Reddit at phone size: Reddit selects the pressed tab 24 ms after the click, scrolls its strip to it, and replaces `main` about 0.5 s later with a new strip that starts at 0.

| Transition | Expected |
|---|---|
| Overview, Posts or Comments → History, Removed or a list Reddit draws | The old tab stays, with its cards, until Reddit replaces the page. It is then kept for Back |
| History or Removed → any own tab | The section stays until then, and Reddit's feed under it stays hidden. Kept for Back |
| A list Reddit draws → History or Removed | Nothing is mounted on, or hidden in, the old page |
| Back | The returning page shows at once: nothing of ours may be hidden in a page Reddit puts back |
| Removed → another tab | The pressed tab is selected at once. Removed lives under Hidden's address; what Reddit had painted then is never put back |
| New strip | Removed is in it before it is drawn, and it keeps the old strip's position while that shows the selected tab and nobody touches it |
| Reddit never replaces the page | After 6 s the new tab mounts anyway |

The History or Removed hold measures elapsed time on the page's monotonic clock. A timeout that wakes before the deadline schedules another scan for the remaining time. Returning to the current tab cancels the pending scan. The History fixture exercises both cancellation and an early wake (2026-12-06).

## Shared document observation

Profile discovery and the early profile notice share document observation. The selected feed, native tabs, and profile header retain their own scoped observers while mounted.
