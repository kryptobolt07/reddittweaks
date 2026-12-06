# Reddit tab memory growth: findings (2026-12-04 and 2026-12-06)

Handoff note for anyone working on feed memory, smooth scrolling or `topStack` trimming. The first sections record the December 4 investigation. The [December 6 live reproduction](#live-reproduction-december-6-2026) follows the user's scroll and post navigation in signed-in Brave with Reddit Tweaks enabled and includes the results of separate control runs.

## December 4 summary

- The renderer reached ~780 MB. The original notes also record ~4–5 MB in extension allocation samples and ~77 extension DOM nodes out of ~20k. The capture notes leave the effective extension state for those attribution figures ambiguous. Use the explicit extension-on and extension-off controls in the December 6 section when comparing ownership.
- Reddit's feed virtualizer kept earlier posts in `shreddit-feed.virtualization.topStack`. The heap timeline and the later live reproduction both show substantial retained DOM there.
- The timeline also found Matrix chat `ReEmitter` allocations and observer closures holding removed elements. Their independent contribution to long-term growth remains open.

## What Reddit's code does (read from the loaded scripts)

In the `shreddit-feed` bundle (`redditstatic.com/js/concat?...`, minified):

- `virtualization` is a controller with `topPadding` and `topStack`. `update()` runs on a 200 ms scroll throttle (after 3 updates since connect).
- When items are more than 1000 px above the viewport, `virtualizeTopElements` swaps each for `div.virtualized-placeholder` (same height) via `host.replaceChild(placeholder, node)` and pushes `{node, placeholder, height}` onto `topStack`.
- Scrolling up runs `devirtualizeTopElements`: pops from the end of `topStack` and swaps nodes back.
- `restoreState`/`clear` handle bulk resets on feed or category changes and `pagehide`. The December 6 capture shows that opening a post can leave the old feed and its stack intact.
- Category switches stash the whole feed in `categories` (pruned after 5 min, and only on the next switch).
- This virtualizer reduces layout and paint while keeping each detached card's subtree, shadow roots, listeners, and observers alive.

## Evidence (heap timeline, 394 MB live, 7.6M objects, 2 min of scrolling)

| Finding | Number |
|---|---|
| `topStack` entries | 325 (322 detached: posts, `<hr>`, ad posts, loaders) |
| Detached DOM nodes | 269k (9.2k shadow roots, 153 `shreddit-post`, 182 overflow menus, 883 `rpl-popper`) |
| Live `AbortController`s | ~83k (18k created during the recording by `ReEmitter.reEmit`) |
| Native (Blink) memory | 265 MB of 394 MB |
| Live JS objects tracked | ~42 MB; Reddit's `concat` bundles dominate |

Retainer paths into the detached DOM (sample of 6000 targets, shortest path from GC roots):

- ~1.3k via a shared `MutationObserver` callback scope, `WeakMap` keyed by element, array of `{added, removed}` handler closures that capture the element.
- ~350 via `MutationObserver` callback scopes on `rte-toolbar`, `faceplate-carousel`, `shreddit-sort-dropdown`, `shreddit-comments-page-ad`.
- ~100 via DevTools' `InspectorDOMAgent` (artifact of having DevTools open).

Allocation attribution (heap timeline stacks): Lit template code (`g` ← `_$AI` ← `update`: `Comment`/`Text` markers and part objects, 111k `J` objects) and the Matrix chat sync path (`processCachedSyncPage → handleRoomUpdates → mapSyncEventsFormat → reEmit`).

## Garbage collection and measurement overhead

- The heap reading before capture was 789 MB and the snapshot showed 304 MB. Heap snapshots force garbage collection, and the two readings capture different points in time.
- 774k `AXObjectCacheImpl::AXDirtyObject` (37 MB) + 36k `AXNodeObject`: accessibility tracking was on, most likely from DevTools/automation. Likely inflates readings.
- `InspectorDOMAgent` references: DevTools being open.
- Lit comment/text markers and parts for live DOM: normal.

## Not yet explained / not proven

- Idle heap growth of ~128 kB/s on an untouched tab (no allocation profile captured for it).
- Whether the observer/`WeakMap` closures retain anything beyond what `topStack` already holds.
- Whether `ReEmitter` growth is bounded (18k objects in 2 min; never removes listeners in the code path seen).
- Exact retained (not self) size of `topStack`; only self sizes (~30 MB for detached nodes) were computed.

## Relation to our extension

- "Smooth scrolling" (`smoothFeeds`, see `docs/smooth-feeds-sitewide-spec.md`) sets `content-visibility:hidden` on units >2 screens away. It skips layout/paint only; it does **not** reduce memory and does not touch `topStack` on home/subreddit feeds.
- `extension/post-page-bridge.js` (`manageFeed`, `releaseFeed`, `_virtualizeTop` wrapper) already takes over `topStack` for extension-managed profile feeds. A cap would sit naturally beside it. Rule reminders: zero idle cost off the feed route, weak references where possible, update the spec in the same commit.

## Options for a `topStack` cap (none implemented)

1. **Drop oldest entries beyond N (e.g. 100–150).** Placeholders stay, so heights and scroll position remain consistent (`topPadding` still counts them; they are never popped). Scrolling far back up shows blank spacers where dropped posts were. Simple; visible but bounded loss.
2. **Shrink instead of drop:** replace `entry.node` with a getter that rebuilds from stored markup on pop. Keeps content but loses client state (votes, expanded media, hovercards), heights may differ (scroll jump), and it depends on Reddit's internal shape.
3. **Report upstream** with the retainer paths above; ask for a cap or on-demand refetch.

## How to reproduce / tools

Scripts live in ignored `artifacts/research/verify/ram/` and `artifacts/research/verify/heaptl/` (local only, not committed):

- CDP counters/profiling via one persistent connection to Brave's `DevToolsActivePort` websocket (Brave asks for **Allow** per new connection; keep a single long-lived bridge). `Performance.getMetrics`, `Memory.getDOMCounters`, `Runtime.queryObjects`, `HeapProfiler` sampling.
- Heap snapshots over CDP stalled on a 170 MB heap; taking them in Brave DevTools (Memory tab → save) worked. Use **Allocation instrumentation on timeline** (with stacks) for allocator attribution.
- Parsing the saved `.heaptimeline` (722 MB): `parse.py` (numpy, fast) then `an.py`/`ret*.py` for allocation attribution and retainer chains (scipy BFS over the snapshot graph, ignoring weak edges).
- Pull Reddit's page scripts for reading with `fetch(url,{cache:'force-cache'})` from the tab (a direct request to reddit.com returned a stub page; do not work around that).
- Earlier related notes: `artifacts/research/verify/brave-reddit-lag/2026-12-03-detached-dom-findings.md` (before this work: ~96% of DOM nodes detached, a 1.1 GB renderer crashed during a full snapshot).

Caveats: single tab, single session; counts shift with how far the feed was scrolled; the heap timeline attributes allocations only for the recorded window (~75% of objects pre-existed).

## Live reproduction (December 6, 2026)

The user scrolled the feed and opened posts in one signed-in Brave tab. The renderer PID and the page's `performance.timeOrigin` stayed the same across the recorded feed-to-post transitions. The tab was running Reddit Tweaks 0.72.0 with the saved-results paging code. The monitor recorded Linux RSS, renderer-wide DOM and heap counters, and sampled JavaScript allocations through one approved DevTools connection. It also took two detached-element inventories and queried surviving feed instances. The run completed without a full heap snapshot.

### What stayed in memory

While the user scrolled, Reddit replaced older cards with same-height placeholders. Each entry in `shreddit-feed.virtualization.topStack` held the real node so scrolling back could put it on screen again. The browser kept the card's children, open shadow DOM, and associated component state alive along with that node.

Opening a post removed the feed from the displayed document. The surviving feed had `isConnected === false` and shared the current `ownerDocument`. Its ancestors led through `<main>` to a detached `DocumentFragment` containing native page markup. The observed references ran along this path:

```text
Retained document fragment from the previous feed page
  → <main> and its feed wrappers
    → <shreddit-feed>
      → virtualization.topStack
        → entry.node
          → post elements, image elements, shadow roots, and other descendants
```

While the feed was visible, its stack grew from **61** to **308** to **427** entries. The 427 entries held **249,760** nodes in the stack walk. After the post opened and RSS had fallen, the now-detached feed still had **485** entries. Walking those entries counted **283,526** nodes, including **201** `shreddit-post` elements and **1,162** `<img>` elements. The traversal covered children, template contents, and open shadow roots. These are object counts. The retained byte size and decoded image memory remain unmeasured.

### What rose and then fell

Times are IST. RSS is the renderer process's resident memory from Linux `VmRSS`. The DOM count covers the renderer, and CDP reports the Blink/embedder and V8 heap counters separately. Each column describes a different measurement, so adding the heap counters to RSS would double-count memory.

| Time | View or event | RSS (MiB) | Renderer DOM nodes | Blink/embedder (MiB) | V8 used (MiB) |
| --- | --- | ---: | ---: | ---: | ---: |
| 00:49:58 | Feed scrolled about 13,000 px, stack at 61 | 761 | 178,776 | 189 | 142 |
| 00:50:34 | Feed scrolled about 64,000 px, stack at 308 | 974 | 327,634 | 332 | 154 |
| 00:50:47 | Feed scrolled about 92,000 px, stack measured at 427 one sample later | 1,188 | 404,241 | 419 | 180 |
| 00:51:07 | Post open | 1,699 | 506,041 | 749 | 196 |
| 00:51:13 | Post open, before the large heap drop | 1,737 | 506,266 | 779 | 200 |
| 00:51:15 | Highest sampled RSS, heap counters had already fallen | 1,743 | 506,267 | 223 | 165 |
| 00:51:35 | Post still open | 882 | 487,654 | 213 | 165 |
| 00:52:48 | End of observation, post still open | 837 | 487,654 | 211 | 164 |

The key sequence is that Blink's heap counter fell by about **556 MiB** within two seconds and the DOM count barely changed in that interval. About 20 seconds later, renderer RSS had fallen from roughly **1.70 GiB to 0.86 GiB**, with about **96%** of the peak DOM count still present. The surviving feed query found the old feed and its cache after the drop. The sequence is consistent with the browser reclaiming temporary allocations and releasing resident memory while retaining the older feed. A GC event trace and more detailed renderer memory accounting would help identify the temporary allocations. The top-level reference keeping the page fragment alive also remains open.

### How we attributed the growth

- **Feed retention.** The feed's extension ownership flag was unset, and the `_virtualizeTop` inspection reported `extensionWrapper=false` for the measured feed. At the spike, the extension's profile discovery instance reported zero Removed cards, zero virtual slots, and zero parked views. Near the peak, the largest JavaScript allocation sample was `g` in Reddit's static bundle, consistent with the Lit template path identified in the December 4 timeline. Allocation sampling estimates the code that allocated objects during the interval. The feed-instance query establishes the direct path from `topStack` to the retained cards.
- **Separate extension load cost.** On the Removed tab, the older renderer loaded 99 cards. The current unpacked build used the same `0.72.0` manifest version and contained the paging fix. After reloading it, the same view opened with 25 cards. In the background tests, the after-GC renderer count fell from **110,086 to 30,653** nodes. The foreground tail test found 20 older Removed cards in the stack, holding about 10,684 subtree nodes. The paging fix limits how much work happens on open.
- **Separate native startup cost.** With Reddit Tweaks disabled, the native Hidden feed had zero posts. Bringing the page to the foreground increased RSS from **262 to 499 MiB** in about 11 seconds. Listener counts went from **536 to 89,944** and allocation samples included Reddit's `reEmit`, `getTimelineEventsForRoom`, and `getStateEventsForRoom` functions. This control showed substantial growth from native initialization independently of feed scrolling.
- **Comparison with X.** Twitter's published timeline design renders a small window of posts around the viewport and preserves scroll position. Letting rendered cards leave that window can keep the number of live card trees steadier during long scrolls. The behavior of the user's X session remains unmeasured. [Twitter's timeline design](https://blog.x.com/en/engineering/how-we-built-twitter-lite) · [X's web rollout](https://blog.x.com/en/engineering/rebuilding-the-global-town-square-from-scratch)

### Capture notes

- The local aggregate records are `artifacts/research/verify/removed-control/follow-1796498326063.jsonl` for the reproduction and `artifacts/research/verify/removed-control/run.json` for the controls. They are in the ignored research folder.
- In the reproduction, `DOM.getDetachedDomNodes` returned **146,078** unique serialized nodes at 00:50:37. The later **283,526** figure came from walking `topStack` on a surviving feed instance. The methods covered different objects at different times. The detached result can contain overlapping subtrees, so totals need deduplication before comparing them with renderer counters.
- [The Brave memory probe](brave-memory-probe.md) documents the available commands and their overhead. Let the lightweight counters record the rise before using a detached-element inventory or a feed-instance query. The earlier full-snapshot attempts on bloated renderers crashed. Use a smaller reproduction when a full retainer graph is required.

## Scope note (2026-12-06)

The 556 MiB drop at post-open is transient renderer work around the feed → post swap, not
proof that the old feed's DOM was freed: the node count barely moved and the stack
survived. The mechanism, the comparison with X's timeline, the extension's ownership
boundary and what is and is not addressable are written up in
`docs/feed-retention-analysis-2026-12-06.md`. Implementation order, bounds, guards and
tests are in `docs/feed-retention-plan-2026-12-06.md`.
