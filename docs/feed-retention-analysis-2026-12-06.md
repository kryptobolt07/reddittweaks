# Feed retention: X vs Reddit, and what the extension can change

2026-12-06. Investigation notes. Read-only; no extension code changed by this document.

This pulls together the December 4 and December 6 live work in
`docs/reddit-feed-memory-findings.md` with the bundle-level comparison of X's timeline
list and Reddit's `shreddit-feed` virtualizer. It answers three questions: why Reddit's
renderer grows during a session, why X's does not grow the same way, and which parts of
that the extension can actually change.

## Sources

- `analysis/x/` (git-ignored): live and archived X bundles plus `NOTES.md`.
  - `live/loader.AbsolutePower.4a06be4226d217eaa.js`, 34,037 bytes, the scroller chunk
    loaded by the signed-in `x.com/home` tab on 2026-12-06.
  - `live/main.6ebf0a38bfead11ba.js`, the classic client entry.
  - `versions/loader.AbsolutePower.{195e308a,33e6a1ba}.js`, 2025-06 and 2026-11 builds.
  - `sw-2026-11-01.js`, the archived service worker asset list naming the chunks.
  - `x-web/`, the logged-out `x-web` client; not served to the signed-in app.
- `analysis/reddit/` (git-ignored): the `redditstatic.com/js/concat` bundle containing
  the virtualizer (`concat-d9c8cb2d.js`), the extracted controller
  (`virtualizer.min.js`), its wiring (`virtualizer-wiring.min.js`), the requested
  `concat` URLs, and a page probe (`page.json`).
- `docs/reddit-feed-memory-findings.md`: the two live runs and their numbers.
- `docs/resource-handling-audit-2026-12-04.md`: the extension-side findings register.

Line numbers below are from 2026-12-06 and will drift. Minified bundle offsets are not
stable; cite the function names instead.

## 1. X: the list is data, the DOM is a window

`AbsolutePower` is X's timeline scroller. The essentials, identical in the 2025-06,
2026-11 and live 2026-12 builds:

- The list is `{id, offset, height}`. Heights live in a `Map<id, px>` created once per
  `cacheKey` and kept in a module-level cache, so they survive unmount and Back.
- Only a contiguous slice is mounted: the viewport expanded by `0.5` screens while
  scrolling, `2.5` screens when idle, with `50`-item hysteresis and a `50`-item
  height-update batch. Scroll handling is throttled at `100 ms` trailing, idle update
  debounced at `250 ms`.
- Mounted rows are `position:absolute; top:offset` inside a `position:relative`
  container whose `min-height` is computed from the height map. Unmounted rows have no
  DOM at all, not even a placeholder.
- Unknown heights use `assumedItemHeight: 400`; a row renders at `opacity:.01` until its
  height is measured.
- Position is restored from `{id, distanceToViewportTop, distanceToViewportBottom,
  wasFocused}` saved per timeline, then a single `scrollBy(-offset)` normalization.
- Height reads only happen for mounted cells. Keep/release decisions use the map, so
  they need no layout.

Live confirmation on `/home` (signed-in, 2026-12-06): 31 items loaded, 10 mounted,
`slice {start:2,end:12}`, 12 heights, 0 placeholders, feed height 9680.5 px.

Cost per scrolled-past item: an id, an offset and a height. Nothing that Blink has to
trace or free.

## 2. Reddit: the list is DOM, detached but retained

The `shreddit-feed` controller (`analysis/reddit/virtualizer.min.js`):

```js
update() {
  await this.host.updateComplete;
  if (++this.updatesSinceConnect < 3) return;
  const {top} = this.host.getBoundingClientRect();
  this._virtualizeTop((top + this.topPadding + innerHeight) * -1);
}

_virtualizeTop(e) {
  e > 1e3 ? this.virtualizeTopElements(e)
  : e < 0 ? this.devirtualizeTopElements(e) : 0;
}

virtualizeTopElements(e) {
  // walk siblings from the first non-placeholder, measure each,
  // then for every one:
  this.topPadding += height;
  this.host.replaceChild(placeholder, node);
  this.topStack.push({node, placeholder, height});
}

devirtualizeTopElements(e) { /* pop() from the end only */ }
hostDisconnected() {}
takeState() { return {topPadding, topStack}; }
```

Wiring and lifecycle:

- `handleVirtualization = throttle(update, 200, true)`, attached to `document` scroll.
- Cards more than `innerHeight + 1000 px` above the viewport are detached; the placeholder
  is a `div.virtualized-placeholder` with the same explicit height, so the page height
  and scrollbar stay valid.
- `topStack` is a plain array. Entries are appended on the way down and popped LIFO on
  the way up. No cap, no eviction, no age bound.
- `hostDisconnected()` is empty. `takeState()` hands `{topPadding, topStack}` to the
  category stash when the feed switches category; a stashed feed keeps the whole
  previous subtree. `pruneExpiredCategories` runs only on the next switch, at
  `300_000 ms`.
- `restoreState()` with no argument empties `topStack` and resets `topPadding`. It is
  used by the feed's `resetContentState()` before content reloads and on failures, not
  on ordinary SPA navigation.
- Client-side navigation to a post replaces `<main>`; the old feed stays reachable
  through a detached `DocumentFragment` (`docs/reddit-feed-memory-findings.md:85-94`).

So each detached card keeps its `shreddit-post`, descendants, open shadow root, Lit
parts, listeners, observers and media resources. Detaching removes Blink's attached
state (layout, paint, compositor), not the object graph.

## 3. Measured behavior

### December 6 live run (renderer-wide, feed then post)

| Time | Event | RSS MiB | DOM nodes | Blink/embedder MiB | V8 used MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 00:49:58 | feed at stack 61 | 761 | 178,776 | 189 | 142 |
| 00:50:34 | stack 308 | 974 | 327,634 | 332 | 154 |
| 00:50:47 | stack 427 | 1,188 | 404,241 | 419 | 180 |
| 00:51:07 | post open | 1,699 | 506,041 | 749 | 196 |
| 00:51:13 | post open, peak | 1,737 | 506,266 | 779 | 200 |
| 00:51:15 | counters already fallen | 1,743 | 506,267 | 223 | 165 |
| 00:51:35 | post still open | 882 | 487,654 | 213 | 165 |

Detached content: 485 stack entries held 283,526 nodes after the post opened, including
201 `shreddit-post` and 1,162 `<img>` elements (`docs/reddit-feed-memory-findings.md:96`).
The 427-entry snapshot held 249,760 nodes.

### December 4 heap timeline

- 325 `topStack` entries, 322 detached; 269k detached nodes; 9.2k shadow roots.
- Native (Blink) memory 265 MB of 394 MB; live JS objects ~42 MB.
- Retainer paths included shared `MutationObserver` closures and `WeakMap`s, plus
  Lit template allocations.
- Caveats in that run: DevTools accessibility and `InspectorDOMAgent` inflated counts.

## 4. What the 556 MiB drop at post-open is

Observed: within ~2 s of the post opening, the Blink/embedder counter falls 779 → 223 MiB
while the DOM count moves by one node. RSS only follows ~20 s later (1.70 → 0.86 GiB),
with ~96% of the DOM still present.

What this rules out: garbage collection of the retained feed. Its nodes are unchanged and
still reachable from `topStack` via the fragment.

What it is consistent with: the feed → post swap tears down the outgoing route's attached
render state and leaves the incoming post page's transient work to be collected. Two
components cannot be separated without a GC trace:

1. The outgoing feed's layout/style/paint/compositor state, destroyed when the fragment
   swap completes (the cards themselves survive).
2. Churn from building the post page (post body, comment tree, media, style recalc) that
   becomes garbage after first paint and is purged on the next GC/allocator pass.

The findings doc records this as "temporary allocations and releasing resident memory"
and names a GC event trace as the missing evidence (`:113`). Earlier phrasing in review
("attached-state teardown") was an interpretation of the same data, not a measurement.

Why RSS lags: Blink's allocator is a pool. Freed objects return pages to the pool first;
the OS sees RSS fall only after a purge, which is why the drop looks GC-triggered.

## 5. Why ordinary GC does not fix the staircase

- V8 major GC frees the JS heap. In the run, V8 went 142 → 200 MB; it is not where the
  growth is.
- Blink/Oilpan GC frees DOM wrappers only when unreachable. `topStack`, the category
  stash and the detached `<main>` are strong references, so major GC leaves them.
- PartitionAlloc returns pages to the OS on its own schedule (pressure, navigation,
  purge), not when the user asks.

The durable growth is therefore O(cards ever shown), and only dropping the references
(route teardown, feed reset, a cap) ends it.

## 6. Why Reddit has not adopted X's model

- The scroll height comes from real children. Reddit's placeholder already decouples the
  height from the node, but scrolling back up must put a card there; keeping the hydrated
  node is the cheap way.
- Shreddit is server-rendered HTML plus Lit web components. Cards are hydrated in place;
  there is no client-side "render this post from data" path for every card type
  (galleries, polls, crossposts, awards, ads, embeds). Rebuilding means fetching the
  fragment again and re-hydrating, or writing that renderer.
- Card state is in the element instance: shadow root, listeners, observers, `<video>`,
  iframes, open menus, expanded text. Unmounting loses it; X accepts that loss and keeps
  media alive with a floating player.
- Preserving the feed makes Back and scroll-up exact, which matters for a discussion site.

X's approach is cheaper per scrolled item, but it needs a full client renderer and it
accepts row rebuilds, height estimates and media stops. That is why "use React" is not the
fix and the framework is not the cause: the retention policy is.

## 7. Ownership split

- **Extension-owned DOM:** cards we create (`post-discovery.js:4417`), virtual slots
  (`virtualNodes`/`virtualSlots`, `:507`, `:1372`; pruning `:704`), the hidden results
  container (`:1094`), per-view maps (`:491-507`), parked/native batch queues.
- **Feeds we drive:** `extension/post-page-bridge.js` takes over `_virtualizeTop` for
  extension-managed profile feeds (`:1189-1200`), pushes entries itself in
  `reconcileFeed()` (`:1261`), and releases them in `releaseFeed()` (`:1220`).
- **Native feeds:** home, subreddit and other Reddit-owned feeds. We observe them, but
  the stack is Reddit's. `keepFilteredFeeds()` (`:1232-1246`) only delays their
  virtualization by 9 screens for type-filtered feeds.

## 8. What can be addressed

| Item | Mechanism | Effect | Risk |
| --- | --- | --- | --- |
| Own card creation (D-01) | Skip cards for archive records that are not proven `deleted`/`removed`; keep `{status, checkedAt}` | Removes hidden, never-shown cards | Low; already implemented on the branch (see `post-discovery.js:3930-3943`) |
| `dropCard()` bookkeeping | Also delete `publishedCards` key, `postMetadata`, recheck entry (`:1908`) | Stops stale per-post retention/bookkeeping | Low |
| Retired slots (D-09) | On prune, delete `nodes`/`postMetadata` entries for the retired card | Bounds `nodes` by mounted cards | Low |
| Native queue (D-05) | Cap `queueNative()` queue, dedupe by node | Bounds pending hydration | Low |
| Per-view maps (D-06) | Cap `live`/`archived`/`postMetadata`/`nodes` by count, evict oldest with their cards | Bounds a view independent of scroll | Medium; ordering/backscroll must survive |
| Teardown (D-10) | Clear every timer/frame/handle; reset suspended views | Drops parked batches on route/account change | Low |
| Managed-feed `topStack` cap | Drop oldest entries past N, keep placeholder + height, release node | Converts O(shown) to O(N) for our feeds | Medium; blank spacers on deep scroll-back |
| Native `topStack` trim | Splice Reddit's stack above a margin, keep placeholders | Bounds the native staircase | High; private API, Back fidelity |
| Detached-feed reset | Call `resetContentState()`/`restoreState()` on feeds that are no longer connected; remove leftover placeholders | Frees the previous route's cards | High; Back into that route loses cards |
| The 556 MiB transient | Nothing | — | Not addressable from the extension |
| `content-visibility` / Smooth feeds | Layout/paint only | No memory change (`docs/reddit-feed-memory-findings.md:56`) | — |

The implementation plan deliberately excludes the `topStack` cap, native trim and
detached-feed reset: each can produce a blank row, a rebuild flash or different Back
behavior, which is outside the UX constraint. They remain here as analysis, not as planned
work (`docs/feed-retention-plan-2026-12-06.md` §0 and §6).

## 9. Open questions

- A GC event trace around feed → post to split the transient into outgoing-layout vs
  incoming-page churn.
- Retained byte size and decoded-image memory for the 283k retained nodes (only object
  counts exist).
- Whether `resetContentState()` on a detached feed actually frees the fragment's stack in
  practice, and how Back behaves afterwards.
- Effect of a managed-feed cap on re-attachment cost and media state.
- Whether Reddit's own `pagehide` reset runs for SPA navigation (currently no evidence
  that it does).
- Observer/`WeakMap` closures identified on December 4: do they retain anything beyond
  `topStack`?

Implementation order, bounds, guards and tests are in
`docs/feed-retention-plan-2026-12-06.md`.
