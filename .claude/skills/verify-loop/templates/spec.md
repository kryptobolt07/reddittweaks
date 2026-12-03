# Spec: <change title>
Slug: <slug> · Branch: <branch> · Extension version at start: <manifest version>
Touched surfaces: <e.g. archive feed cards, archived post header>

## Expectations (what must be observably true after the change)
Each row says which level proves it and what the evidence will be. Write this BEFORE editing code.

| ID | Expectation (observable) | Level | Evidence that proves it |
|---|---|---|---|
| X1 | <e.g. Moving from the archive feed to a post keeps the left nav element: same #id, paint=self throughout> | L2+L3 | probe-timeline: nav region never shows `paint=div.left-sidebar` or a new #id; native comparison identical |
| X2 | <…> | L1 | node test `<file>`: "<test title>" |

## Standing checks (any UI change; mark n/a with a reason)
| ID | Check | Evidence |
|---|---|---|
| S1 | Works in full, floating and minimized chat (chat features) / feed, post and search routes (page features) | probe-ui + probe-shot per mode |
| S2 | Light and dark mode both use Reddit's own colour tokens | probe-inventory colours vs native in both themes |
| S3 | Nothing overflows or is clipped at the 380px floating width (and 1280px pages) | probe-ui beyondRoot / clipped = 0 (or same as native) |
| S4 | Menus and controls layer correctly (nothing covered) | probe-ui covered = 0; menus opened and hit-tested |
| S5 | No new console errors from the extension | probe-ui --console, `[extension]` lines = 0 |
| S6 | Reddit's own UI is unchanged outside the edited area | probe-pngdiff before/after with --mask on the edited area: outsideMask ≈ 0 |
| S7 | Loading labels never claim incomplete history or coverage is complete | text checks on every loading, partial, end and error state |
| S8 | Keyboard and focus work | probe-ui --tab: in-root order sensible, `ring` on every stop |
| S9 | Transitions match native: no flash, blank or element replacement on click, back, reload (rules and T-rows: docs/interaction-lifecycle-contract.md) | probe-timeline per applicable T-row and lifecycle-audit transition, native vs ours, expected sequence written first |
| S10 | Memory levels off: every growing collection is bounded and released on teardown | counters before/after a long session (see Performance and memory) |
| S11 | Scroll isolation, input layering & zero disabled/off-surface cost | scrollable panes/popovers keep sibling/host `scrollTop` unchanged; `Escape` peels one layer; shortcuts ignore composers; disabled/off-surface observers/timers/fetches = 0 |
| S12 | No retiring/deprecated Reddit endpoints | zero new `.json`, `.rss`, `oauth.reddit.com`, legacy `/api/*`, or `old.reddit.com` fetches; reads use DOM / native client / `/svc/shreddit/*`; any retained legacy call handles `403`/`410` + notes sunset risk |

## Transition cases (from the code lifecycle audit)
| From → to | How (click / back / reload / direct) | What the code does to which region | Expected |
|---|---|---|---|

## Transitional states and edge cases (answer each, or n/a with a reason)
| State | Expected (what the user sees, what the code keeps or drops) | Evidence |
|---|---|---|
| Loading (first page not yet arrived) | | |
| Partially loaded (some pages in, more coming) | | |
| Empty (nothing matches, or a sparse filter matches very little) | | |
| Error / blocked / 429 | | |
| Filter, sort or setting changed mid-load | | |
| Items arriving later inside native wrappers (one wrapper, many different items) | | |
| Back / Forward (view rebuilt or reattached) | | |
| Suspended / minimized / narrow-drawer resize → resume | | |
| Multi-tab concurrent activity or background tab | | |
| Extension reloaded or updated | | |
| Account switch or sign-out (including suspended UI) | | |

## Performance and memory
| What grows (collection, parked or hidden nodes, observers, timers) | Grows with | Bound and why it fits the workload (producer vs consumer rate) | At the bound | Teardown |
|---|---|---|---|---|
| <e.g. kept hidden posts> | <scrolling a filtered feed> | <N; why N covers the workload> | <oldest released> | <cleared on route change> |

- Idle / disabled / off-surface cost: <confirm 0 observers, timers, listeners, hooks and fetches when disabled or off-surface>
- Cost per mutation and per scrolled page: <work done per added node; facts cached in a WeakMap; no nested-subtree rescans>
- DOM read/write & stylesheet strategy: <batched reads before writes / IO; shared constructable stylesheet if shadow-injected; no synthetic global resize>
- Entry size: <id or hash, not body text or nodes>
- Measured (date, how, counters before → after a long session or repeated transition → after leaving): <Nodes, JS heap, collection sizes>; growth levels off at: <…>

## Data-to-UI fields (features that render records)
| Field in record | Shown where | Native format | Check |
|---|---|---|---|

## Native measurements (captured before building; see FINDINGS.md)
| State | Native element (selector) | Measured values (size, padding, font, colour, gap) | Ours | Match |
|---|---|---|---|---|

## User focus items (verbatim)
| ID | What the user asked to check | Evidence that answers it |
|---|---|---|
| F1 | <…> | <…> |

## Out of scope (noticed, not changed in this loop)
- …
