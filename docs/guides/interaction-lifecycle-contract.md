# Interaction and lifecycle contract

Applies to every feature that injects UI or data into Reddit's pages. Written 2026-11-12 from the bugs we actually shipped and fixed; performance and memory rules added later. A feature isn't done when it looks right in a settled screenshot. It's done when it behaves correctly **through** every transition below, with no flash, blank, jump, duplicate request or lost state.

**Loading bar (2026-12-08, reviewed 2026-12-09).** One choice, **Loading bar**: **On** (default) leaves Reddit's own `navigation-indicator` for opening pages and adds nothing; **Back & forward**, **Back only** and **Forward only** add our bar on those history moves; **Off** hides Reddit's bar too (`html[data-rt-no-loading-bar]`, set from the boot mirror at document start). Reddit shows no bar on Back or Forward. Direction comes from the Navigation API entry indexes, or, on Firefox before 147, from a bounded list (50) of the addresses this tab visited; an unknown direction counts as Back. Start at `navigate` for a path or query traversal, or at the first available history event (capture-phase `popstate`). Duplicate signals for the same destination share one bar. It uses Reddit's own `navigation-indicator` pacing: the bar is added at the signal itself, sweeps from `scaleX(0)` to `scaleX(0.99)` over 15 s with `cubic-bezier(.21,.62,.15,.99)`, then snaps to full and slides up over 250 ms when the navigation settles. Unlike Reddit, it skips the 150 ms start delay, and it shows on every eligible traversal, however fast. To put the bar on screen before Reddit's synchronous rebuild, a tiny MAIN-world document-start guard (`src/entries/nav-paint-main.ts`, armed by the value in `html[data-rt-loading-bar]`) wraps the handler Reddit passes to `NavigateEvent.intercept()` for an enabled Back or Forward and holds it until after one painted frame (`requestAnimationFrame` → `setTimeout`; a 150 ms fallback, and no delay in a hidden tab). The bar is committed to the compositor in that frame, so its transform animation keeps running while the main thread is blocked. The guard defers the rebuild handler only. The first animation frame after insertion is the first paint the bar can be in, and it starts the minimum visible time (400 ms), so a traversal that blocked the main thread for a second is still seen when the frame it blocked finally runs, and one already done before that frame is still shown instead of being removed unseen. A settle signal — the browser's traversal success, native content replacing the outgoing surface, or a route event — marks the bar settled; it completes after the minimum visible time, and a 20 s failsafe completes a bar whose signal never arrived. Back detection compares against the last pushed address, not `env.lastHref`, so a mutation flush or `reddit:route` that sees the new URL first cannot consume the traversal; trailing slashes are normalized, `replaceState` does not cancel an in-flight bar, and an aborted (`AbortError`) traverse leaves the newer one in place. A new traversal restarts the animation. Navigation errors, choosing On or Off and leaving the document remove it and clear its timers. Without the Navigation API, a full-document traversal is subject to the browser's own progress UI. A `precommitHandler` (unlike this handler) must never delay a traversal for a paint: adding one to Reddit's already-intercepted traversal crashed the Brave/Chromium renderer ("Error code: 5", `artifacts/research/verify/back-bar-brave/rec2.jsonl`, 2026-12-09), so the bar never holds, cancels or reissues a traversal commit.

Reddit's constants are in its `navigation-indicator` component: a 150 ms `animation-delay`, a 15 s `expand` animation to 99% with `cubic-bezier(.21,.62,.15,.99)`, a `stalled` state at 99%, and a 250 ms `hide` (translate up). `show()` inserts the bar at once; the 150 ms is the CSS delay, and `hide()` before 150 ms removes it unseen. Measured 2026-12-08 in Firefox 161 (a user-driven session, 11 post opens and Backs) and Chrome Dev: Reddit restores a cached Back or Forward page in one 190–600 ms task with no frame, and a quick post open lands the same way, so Reddit's own bar never shows for either. Earlier builds used a 150 ms CSS `animation-delay` plus an elapsed-time check, which kept counting through that task: the first frame after every Back showed the bar already full width, sliding away (recorded the same in Brave over CDP). A route that needs the network leaves frames free, so the timer runs and the sweep shows as Reddit's does.

Tried and rejected while settling this: an extension-origin iframe or mini-window bar (a separate renderer for every Reddit tab), delaying `precommitHandler` (the renderer crash above), wrapping page-world `popstate` listeners (listener identity, `once`/signal removal and ordering hazards, and unproven as Reddit's Firefox path), and a wall-clock watchdog (it counted through the frozen task and first painted the bar already full).

For a trusted history shortcut delivered to the page, start feedback from the shortcut when the browser exposes a same-document destination with a different path or query. Its traversal event confirms the same bar. An unconfirmed shortcut expires after 250 ms. The route bus uses capture-phase navigation listeners at document start. The browser toolbar and system gestures reach the page through browser history events. A page can paint a new frame only once the rendering thread yields.

Each feature spec lists which transitions apply (T…) and adds its own. The verify-loop's standing check S9 means: every applicable T-row has a `probe-timeline` run, native vs ours, with the expected sequence written down **before** the run.

## 1. How Reddit behaves (facts we must design around)

These are measured, not assumed. Each one caused at least one bug.

| # | Fact | Bug it caused (fix) |
|---|---|---|
| F1 | Reddit is a single-page app. Clicking a link changes the URL first, keeps the old page on screen while it fetches, then swaps `main` (about 0.1–2 s later). | We removed our UI on the URL change and the user saw a blank page (a7616c9). |
| F2 | Back and Forward **rebuild** search pages from scratch; Reddit never reattaches our old elements. Profile feeds are sometimes reattached. | Every Back reran the whole search (38d9f8c, 49f4b6f). |
| F3 | `history.replaceState` to the **same** URL makes Reddit's router reload the page. | Two reloads per filter change (f016b5f). |
| F4 | Reddit re-renders its header search (and our pills inside it) about 1 s after navigation and during hydration. Elements briefly disappear and come back as new nodes. | We took the disappearance as "the user removed the pill" and never re-added it (cbb2275). |
| F5 | On a fresh load Reddit may replace its page once during start-up, removing anything we inserted. | The list search restarted from page one (a7616c9). |
| F6 | The header search and several menus live in **shadow roots**. Our stylesheets don't reach them. | Pill icons and close buttons rendered at the wrong size (9ed47b4). |
| F7 | Reddit's custom elements may set attributes in their constructor. `document.createElement('rpl-…')` then throws on some pages; parsed elements are fine. | "The result must not have attributes" on community pages (20f305b). |
| F8 | Some Reddit elements render their own text (`faceplate-number`, `faceplate-timeago`). Adding our own text duplicates it. | "2020 votes" for 20 (20f305b). |
| F9 | Mobile and desktop use different elements for the same control (for example `filter-drawer` vs `search-sort-dropdown-menu`). | Filters missing on mobile (1f81e1c). |
| F10 | Reddit's markup changes without notice (test IDs, wrappers). | "Reddit's post search format changed" on every search (39efb7f). |
| F11 | Chrome's scroll anchoring moves the page when content above or at the anchor changes size; `display:none` loaders shorten the page. | Jumps past new posts and pulls back up at the halo (3f79a1b, 1d0685c). |
| F12 | Our own page CSS (`.rt-posts button`) can outrank a component's rules by specificity. | Pills 38 px tall until moved (52639aa). |
| F13 | The extension worker sleeps after ~30 s idle. Rebuilding the unpacked folder without reloading the extension can leave a browser (seen in Brave) unable to start it. | "Background worker is not responding" (2026-11-12). |
| F14 | Reddit's search results vary between identical requests minutes apart. | A "regression" that was only data drift (2026-11-06). |
| F15 | Background tabs and windows are throttled: timers, observers and lazy loads pause. | False "didn't load" verdicts in tests. |
| F16 | Later feed pages can arrive inside one native wrapper holding many unrelated items. | A filter that judged the wrapper by its first item leaked non-matching items and hid matching ones. |
| F17 | Hidden cards take no space, so with a sparse filter Reddit's infinite scroll keeps loading, and every loaded page stays in the DOM. Each card is hundreds to over a thousand nodes counting shadow roots. | Unbounded parked hidden posts grew a tab to gigabytes. |
| F18 | Events inside Reddit's shadow DOM reach a document listener with `event.target` retargeted to the shadow host. | A feature waiting for a click inside a shadow root never saw it. |
| F19 | Reddit's Lit custom elements (such as `rs-timeline-event` and room headers) connect before their shadow content renders (`height === 0`, 0 text nodes) and may re-render during hydration or auto-scroll. | Premature jump/reveal painted 0 highlights and exited before layout settled; late header hydration dropped injected buttons. |
| F20 | Nested scrollable panes, menus, popovers, suggestion lists and date pickers chain wheel/touch overscroll to sibling chat timelines or the host Reddit page behind floating chat unless contained; unscoped `scrollIntoView()` scrolls outer shells and the host feed. | Scrolling left-list popovers or navigating sender pickers moved the chat room or host Reddit feed. |
| F21 | Inside a shadow root, a positioned element's `offsetParent` can be `null` with `parentNode` equal to a `ShadowRoot` (which has no `getBoundingClientRect()`). | Clicking a filter rail `+N` chip threw an uncaught `TypeError` and left a permanently stuck popover. |
| F22 | Rich-text composers inside Reddit's shadow DOM use `contenteditable=""`, `contenteditable="plaintext-only"`, and nested child nodes (`<p>`, `<span>`). | A naïve `/` shortcut guard stole focus out of the chat composer while typing URLs or commands. |
| F23 | Multiple open Reddit tabs share extension storage, IndexedDB and backfill leases, while `requestAnimationFrame` pauses in background tabs and pre-paint transitions. | Concurrent account-switch cache clears wiped the new account's fresh cache; rAF-only caches froze at `[]`; closed tabs left 90–120 s lease deadlocks. |
| F24 | Reddit blocked unauthenticated `.json` endpoints (May 2026), shut down `.rss` feeds (Nov 2026), refuses `/api/info.json` on `www.reddit.com` (`403`, measured Nov 2026), gates `old.reddit.com`, and is sunsetting public Data API / legacy `/api/*` access (Jan–Mar 2027). | Features relying on `.json` or legacy `/api/*` endpoints fail with `403`/`410` or break as Reddit retires them. |

## 2. Rules (how code must be written)

**State and ownership**

1. **One owner per element.** Every element we insert has one creator and one remover, both recorded in the feature's lifecycle audit. No other code removes it.
2. **Absence isn't intent.** A missing Reddit element (F4, F5, F19) means "re-rendering" until proven otherwise. Only an explicit user action (click, key) or a changed route or scope means "gone".
3. **Keep what's loaded.** Leaving a view parks its state (data, cursors, filters, scroll) keyed by the full address. Returning restores it into whatever DOM Reddit rebuilt (F2). Never refetch what's already loaded unless it's stale by a stated rule. Reset view-scoped filters on room/view switches and capture the departing key before releasing saved data.
4. **Progress is explicit.** Every loader records `loading / done / error / cursor`. Resume continues from the cursor; it never restarts because a generic "loaded" flag wasn't set (49f4b6f).
5. **Generations guard async work.** Every navigation, jump, reveal or fetch carries a generation; any new user action, filter change, room switch, dismiss or user scroll increments it and cancels pending timers/retries so late answers never hijack the view.

**Transitions**

6. **Nothing disappears early.** On navigation away, our UI stays until Reddit replaces the page (F1). On return, ours appears in the same frame as Reddit's (or earlier), never after it.
   **Nothing appears early either.** Before adding itself for a new address, a feature asks `RTPageArrival.leaving()` (`src/core/page-arrival.ts`): true while what is on screen still belongs to the old one. Checking only the new address put Sort & filter on the page being left (2026-12-02).
7. **Nothing native flashes.** Native content we hide stays hidden through the transition. Restoring it is deferred until Reddit has had time to replace it, and only happens if it's still connected.
8. **No redundant navigation.** Never write an unchanged URL (F3). One user action produces at most one load per source.
9. **Scroll is ours to keep — and contain.** Positions are document- or pane-relative. Loaders keep their space (`visibility:hidden`, not `display:none`). Our containers set `overflow-anchor:none` where Reddit's anchoring would misfire (F11), and every scrollable pane, menu, popover, picker or sheet sets `overscroll-behavior:contain` (both axes) and consumes boundary wheel events (F20). Scroller lookups stay bounded inside their owning pane, never falling back to unscoped `scrollIntoView()`. Never rebuild a scrolled list with `replaceChildren()` mid-scroll. Restored views and message reveals wait for rendered geometry (F19), align tall targets to the top instead of overscrolling past them, and abort immediately if the user scrolls.

**Markup, styling and input**

10. **Build Reddit components the way Reddit does.** Create custom elements by parsing (F7). Let self-rendering elements render (F8). Copy Reddit's markup and classes from a live capture, not from memory.
11. **Share shadow styles and scope page CSS.** Shadow roots get inline or shared constructable stylesheets (`adoptedStyleSheets`) for anything we place inside them (F6) — never clone a fresh `<style>` tag into dozens of shadow roots. Page-level rules are scoped and specific enough not to fight Reddit (F12), and avoid universal (`*`), attribute-prefix or `:has()` selectors on hot document subtrees.
12. **Both layouts and live resize.** Every control is found by desktop and mobile selectors, checked at 1280 px and at the 380 px floating width (F9), and adapts cleanly when resized or rotated while open (including desktop popover ↔ mobile sheet transitions).
13. **Parse defensively.** One unreadable item is skipped and counted; only a page where nothing is readable reports "format changed" (F10).
14. **Layer overlays and protect native inputs.** Every popover, picker or sheet has an explicit close/destroy teardown called on suspend, resize-detach, route/scope change and disable, and never calls `getBoundingClientRect()` on a `ShadowRoot` (F21). `Escape` closes only the topmost overlay and returns focus to its trigger before dismissing a parent panel. Global shortcuts ignore modified keys (`Ctrl`/`Meta`/`Alt`) and walk `composedPath()` to bail out inside any editable control or `contenteditable` composer (F22). Outside-click dismissal never blocks direct input focus or forces double-clicks on sibling controls.

**Honesty, accounts and resilience**

15. **Unknown is never good news.** A failed, partial, inaccessible or skipped check shows an honest partial/error state, never a clean or complete state. Global completeness is computed across *all* eligible rooms/items, not only currently matching ones. Verify event sender/ownership before applying edits or attributing identities.
16. **Live data drifts.** A live failure is reproduced against a direct Reddit request before it's called a regression (F14).
17. **The worker can sleep or be stale.** Messages time out with a clear message; the popup and pages tell the user to reload the extension when the worker can't start (F13).
18. **Accounts and tabs stay isolated.** On account switch or sign-out, reset *all* UI instances including suspended/minimized views, filter storage events by active owner, serialize per-owner IndexedDB read/clear/delete with `onversionchange`/`onblocked`, scope cache clears by account/epoch, and release cross-tab leases on `pagehide`/tab close (F23).
19. **Avoid retiring Reddit endpoints.** Never introduce new `.json`, `.rss`, `oauth.reddit.com`, legacy `/api/*`, or `old.reddit.com` fetches (F24). Prefer live DOM and Reddit's native client state first, then the first-party `/svc/shreddit/*` partials/endpoints that native Shreddit itself calls. When touching existing legacy calls, migrate them where possible; otherwise guard `403`/`410` with a Shreddit/DOM fallback and document the sunset risk in the spec.

**Performance and memory**

20. **Zero cost when off or off-surface.** Disabled features and routes/surfaces where a feature does not apply attach zero observers, timers, listeners, page-world hooks or network fetches; service-worker-only scripts are never injected into pages. Startup settings and broker storage reads are cached and coalesced instead of re-queried per module, message or tab close.
21. **Everything that grows is bounded.** Collections, parked or hidden nodes, queues and caches that grow with the page or user activity have a stated bound sized to the workload (producer and consumer rates), defined behaviour at the bound, and teardown that releases nodes, observers, timers, listeners and zeroed-out rAF/timer handles (F17). Entries stay small: an id or hash, not body text or nodes.
22. **Judge items, not wrappers, and batch layout work.** Filters and checks apply to each card, including cards that arrive later inside native wrappers (F16). Per-change work covers only what was added (never descending into nested subtrees like `#comment-children` or scanning all `div`s); immutable per-element facts are cached in a `WeakMap`; correctness-critical caches never rely solely on rAF to expire (F23). Batch DOM reads before writes, prefer `IntersectionObserver` over sync geometry reads in observers/scroll handlers, and never dispatch synthetic global `window` `resize` events.
23. **Measure cheaply.** Memory and main-thread cost are checked with cheap counters (node count, JS heap, collection sizes, long tasks / LoAFs) over long sessions and repeated transitions; growth must level off. No heavy diagnostics (heap snapshots, bursts of page loads) on the user's live tabs.

## 3. Transition catalogue

Every feature spec marks which rows apply. "Expected" is what the user must see; the probe is `probe-timeline` (real clicks, foreground tab) unless stated.

| T | Transition | Expected |
|---|---|---|
| T1 | Direct load (typed URL, reload) | Our UI mounts once; no remount during Reddit's start-up swap (F5); Reddit's own loading skeleton until data. |
| T2 | Click into a post or item from our UI | Our view stays on screen until Reddit shows the post; no blank, no native flash, header pills stay until Reddit changes scope. |
| T3 | Back to our view | Loaded data and scroll restored with no refetch, in the same frame as Reddit's page; pills and filters with it. |
| T4 | Forward again | Same as T2 for the reopened page; no duplicate work. |
| T5 | Switch tab, sort or filter within the view | One load per change; the previous view's UI leaves immediately (it's replaced at once); the URL is written once and only if changed. |
| T6 | Infinite scroll / load more | Loader keeps its space; no jump; no duplicate pages; retries quiet unless repeated. |
| T7 | Reddit re-renders a host element (header, feed, tabs) without navigation | Our additions come back in the next frame; no state lost; nothing marked dismissed. |
| T8 | Open and close a menu, popover or sheet; click twice; press `Escape`; resize while open | Second click closes; outside click and `Escape` close only the topmost layer and return focus to the trigger without blocking input focus; layout adapts or closes cleanly on resize/detach (F21). |
| T9 | Item edited, deleted or posted by the user | The affected item updates or removes in place (including search indexes); no ghost entries or full rerender. |
| T10 | Settings toggled in the popup (including turning a feature OFF) | Applies to open tabs without reload; turning a feature off restores Reddit exactly and stops all observers, hooks, timers and fetches. |
| T11 | Account switch or sign-out (single or multi-tab, including suspended/minimized UI) | Account-scoped data and filters disappear at once across all views; no old-account storage bleed; concurrent tabs never wipe the new account's fresh cache (F23). |
| T12 | Extension reloaded or updated | Old tabs show "Refresh this tab"; nothing half-works. |
| T13 | Worker asleep when a request arrives | It wakes and answers, or the request times out with the stated message. |
| T14 | Tab in the background, then foregrounded | Work resumes without stale rAF caches or false errors from throttling (F15, F23). |
| T15 | Desktop vs mobile layout, light vs dark | Same behaviour; controls present in both. |
| T16 | Old Reddit (`old.reddit.com`) | Feature stays off unless the spec says otherwise. |
| T17 | Long session: scroll a sparse filter for several minutes, or repeat a transition many times | Node count and JS heap level off at the spec's bound and drop after leaving the view; no unbounded parked nodes (F17). Probe: counters before, during and after. |
| T18 | Content arrives inside a native wrapper while a filter is active, including a filter changed mid-load | Every card in the wrapper is judged on its own; no leaks, no lost matches; changing the filter re-judges loaded cards once (F16). |
| T19 | Scroll inside a sidebar pane, filter popover, suggestion list, date picker or sheet (including past top/bottom ends) | Sibling chat timeline and host Reddit page scroll stay unchanged (`scrollTop` delta = 0); touch inertia stays smooth and list size stays bounded (F20). |
| T20 | Jump/open a specific room or message (active, inactive, cold, tall message, or repeat jump) | Target loads once, waits for rendered layout, scrolls cleanly into view (tall items aligned to top) with highlights intact; new clicks/dismiss/user scroll cancel prior jump cleanly (F19). |
| T21 | Suspend, minimize, or narrow-hide a view, then resume/restore | Cancelled rAF/timer handles reset cleanly (`0`); virtual scrolling, load-more and live updates work immediately on resume with no orphaned popovers or stale scroll teleports. |
| T22 | Global shortcut (such as `/`) pressed while typing inside a native composer or input | Native composer keeps focus and receives the character; shortcut only activates outside editable inputs (F22). |

## 4. How a spec uses this

A feature spec must include:

1. **Applicable transitions**: the T-rows it touches, plus feature-specific ones, each with an expected sequence.
2. **Lifecycle audit**: for each injected element and overlay, its creator, its remover and the triggers (route events, observers, settings, suspend/resume, timers).
3. **Acceptance checks for transitions**: one per applicable row, stated as a timeline (for example "0–N ms: our rows visible; post appears; rows gone in the same frame").
4. **Where we lag**: the honest list of limits users will hit, with the wording the UI uses for each.
5. **Performance and memory**: idle/disabled/off-surface cost, what grows, its bound and why, behaviour at the bound, cost per mutation and per scrolled page, DOM read/write & stylesheet strategy, and the measured counters with their date (rules 20–23, T17).

After any edit to a feature, update its spec (parity, limits, transitions, measured numbers, date) in the same commit as the implementation.
