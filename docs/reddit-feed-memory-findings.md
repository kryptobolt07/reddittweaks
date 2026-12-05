# Reddit tab memory growth: findings (2026-12-04)

Handoff note for anyone working on feed memory, smooth scrolling or `topStack` trimming. All measurements are from one signed-in Brave tab (Chrome 158 engine) with **our extension disabled**, so they describe Reddit's own behaviour. No private data is recorded here.

## TL;DR

- The tab's renderer reached ~780 MB. The extension is not the cause: its JS heap share was ~4–5 MB (13% of sampled live allocations) and ~77 DOM nodes of ~20k.
- Most of the retained DOM is **Reddit's feed virtualizer keeping every post you scroll past, forever** (`shreddit-feed.virtualization.topStack`, no cap). This is by design, but unbounded.
- Smaller, probably-real leaks: Matrix chat `ReEmitter` objects, and `MutationObserver`/`WeakMap` closures holding removed elements. Not proven independent of `topStack`.
- A large part of "memory" was measurement artifact or ordinary garbage (see below).

## What Reddit's code does (read from the loaded scripts)

In the `shreddit-feed` bundle (`redditstatic.com/js/concat?...`, minified):

- `virtualization` is a controller with `topPadding` and `topStack`. `update()` runs on a 200 ms scroll throttle (after 3 updates since connect).
- When items are more than 1000 px above the viewport, `virtualizeTopElements` swaps each for `div.virtualized-placeholder` (same height) via `host.replaceChild(placeholder, node)` and pushes `{node, placeholder, height}` onto `topStack`.
- Scrolling up runs `devirtualizeTopElements`: pops from the end of `topStack` and swaps nodes back.
- Nothing ever shrinks `topStack` except `restoreState`/`clear` (feed or category change, `pagehide`).
- Category switches stash the whole feed in `categories` (pruned after 5 min, and only on the next switch).
- Virtualizing saves layout and paint, **not memory**: detached nodes keep their subtrees, shadow roots, listeners and observers.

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

## Not a leak, or caused by the measuring

- Heap 789 MB vs 304 MB snapshot: uncollected garbage. Snapshots and allocation profiling force a GC, so the number drops on start.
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
