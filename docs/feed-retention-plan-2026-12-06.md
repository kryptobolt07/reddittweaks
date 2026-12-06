# Feed retention implementation plan

2026-12-06. Plan only; no code changed by this document. The evidence and the X
comparison are in `docs/feed-retention-analysis-2026-12-06.md`. The baseline findings are
in `docs/reddit-feed-memory-findings.md`; extension-side IDs (D-05, D-06, D-09, D-10…)
refer to `docs/resource-handling-audit-2026-12-04.md`.

## 0. Decision

Changes must not affect the behaviour the reader expects normally. What the reader sees,
what they can do, and what they get back when they return to something must stay the same
as it would be without the change. That is the test for everything below, not a list of
specific symptoms: anything that cannot pass it is out of scope, whatever it saves.

- `topStack` caps (managed and native feeds) are **not** part of this plan.
- Trimming or resetting Reddit's detached feed on route change is **not** part of this
  plan.
- Evicting loaded records/cards that the list can scroll back to is **not** part of this
  plan.

The design notes for those options stay in `docs/feed-retention-analysis-2026-12-06.md`
(§8) and `docs/reddit-feed-memory-findings.md` (options for a `topStack` cap), so the
knowledge is kept without committing to a visible change.

What remains is work that is invisible by construction: our own hidden, retired, queued
and torn-down state.

## 1. Scope

Reduce only the renderer memory the extension itself creates and retains:

1. cards the extension creates but never shows (already addressed by D-01),
2. retired cards and per-card bookkeeping the extension still holds,
3. pending hydration work for offscreen cards,
4. timers, observers and parked containers that survive route/account changes.

Not in scope:

- Reddit's `topStack`, the detached previous feed, and the native feed's retention.
- The transient renderer spike when Reddit builds the post page over the old feed.
- Any eviction that can make a previously shown item disappear or change on scroll-back.

## 2. Current state on this branch

Verified against the code on 2026-12-06:

| Item | State | Evidence |
| --- | --- | --- |
| D-01: no card for unverified archive records in Deleted | **Done** | `post-discovery.js:3930-3943` omits before `this.card(post)`; register records it as addressed |
| `dropCard()` clears `publishedCards` | **Partial** | `dropCard()` (`post-discovery.js:1908`) does not; two callers do it manually (`:3531`, `:3937`), others do not (`:1778`) |
| D-09: retired cards leave `nodes`/`postMetadata` | **Open, gated** | `pruneVirtualSlots()` (`:704`) prunes slot maps only; only safe when the node cannot be restored |
| D-05: native hydration queue is uncapped | **Open** | `queueNative()` accepts without a bound |
| D-06: per-view maps grow with pages | **Open, narrowed** | `live`, `archived`, `nodes`, `postMetadata`, `renderedPosts`; only auxiliary maps are safe to cap |
| D-10: teardown leaves timers/deferred work | **Partial** | `reset()`/`detach()` clears much (`:502-507`), not all handles |
| Release on route/account change | **Partial** | managed feeds release via `_virtualizeTop`/`syncFeed`; suspended views need checks |
| Managed/native `topStack` cap, detached-feed reset | **Not planned** | rejected by the UX constraint in §0 |

Line numbers drift; use the function names.

## 3. Guardrails

- **UX gate:** a change ships only if the reader's normal behaviour is unchanged. Judge it
  by what the reader sees, does, and returns to; if they could notice the difference, it
  does not ship.
- Zero idle/off-surface cost. Subscribe lazily; disconnect on route, filter, suspend,
  minimize and disable.
- Bound every collection with a stated limit, eviction policy and failure behavior.
- Weak references for bookkeeping that must not keep nodes alive.
- Batch reads before writes; work proportional to changed nodes.
- Zero timer/frame handles on teardown.
- Account/tab isolation: reset on owner change; scope caches by owner.
- Live testing stays read-only, spaced, one launch; no heap snapshots on live tabs
  without asking.
- Specs updated in the same commit as the implementation.

## 4. Phase 0 — measurement harness

- Add a debug-only (setting-gated, default off) snapshot returning cheap counters:
  `nodes.size`, `virtualNodes.size`, `renderedPosts.length`, published keys,
  `topStack.length`, placeholder count, queue length, per-view map sizes,
  `document.getElementsByTagName('*').length`. No timers; on demand or at most once per
  second while a diagnostic surface is open.
- Reuse the December 6 capture shape (RSS + DOM + stack + heap counters) for before/after.
  `topStack.length` is measured for context, not changed.
- Baseline to beat on the Deleted view with a 100-record synthetic archive: one verified
  card, hidden staging empty, node count bounded (the paging follow-up already showed
  25 cards and ~30k nodes after GC; use that as the reference).
- No new always-on IPC or storage writes.

## 5. Phase 1 — invisible own-layer retention

### 5.1 Centralize `dropCard()` ownership

- `dropCard(key)` deletes `nodes`, `postMetadata`, the removal-recheck `near` entry, and
  the `publishedCards` key. Remove the manual `publishedCards.delete()` call sites so one
  path owns the invariant.
- Keep dropping the outer virtual slot and pruning it.
- Invisible because the card is already being dropped by an existing decision.
- Tests: drop a published card; assert `nodes`, `postMetadata`, `publishedCards` and the
  DOM are clear; assert a subsequent render can republish the item.

### 5.2 D-09 — retired cards leave `nodes` (gated)

- Only when the slot chain is discarded **and** the node cannot be restored by Reddit
  (not connected, not referenced by a live placeholder/entry), delete `nodes`,
  `postMetadata`, decorations and recovery entries for that key.
- If Reddit's `topStack` still holds the node, keep the bookkeeping (or a weak reference)
  so a restored card is not re-decorated with a visible flash.
- If invisibility cannot be proven for a case, leave it alone; this item is optional.
- Tests: simulate a retired chain that is gone; assert maps shrink. Simulate a chain that
  Reddit restores; assert no re-decoration flash and the pill/state survives.

### 5.3 D-05 — bound `queueNative()`

- Cap the accepted queue (proposal: 64) with a `Set` for dedupe by node, drop entries
  whose node left the document or is hidden, and keep visible-first order.
- Preserve concurrency 1–4 and the existing batch membership rules.
- Invisible because it only delays offscreen hydration; visible cards stay first.
- Tests: enqueue 500 nodes; assert queue length ≤ cap, stale nodes dropped, visible nodes
  kept, and the next visible node still hydrates first.

### 5.4 D-06 — bound auxiliary maps only (narrowed)

- Cap maps that do not drive the rendered list: statuses, reply authors, decorations,
  source bookkeeping, recovery entries. Evict oldest entries; the visible item stays.
- Do **not** evict `live`/`archived`/`nodes`/`renderedPosts` entries that the list can
  scroll back to. If a record cap is ever wanted, it needs a placeholder-and-rebuild path
  first, which is out of scope here.
- Tests: load 10 pages in a fixture; assert auxiliary maps stay under cap while the item
  list and cards are unchanged; scrolling back shows the same items.

### 5.5 D-10 — complete teardown

- Enumerate every timer/frame/handle (`scrollDeferTimer`, `stripShowTimer`, `holdTimer`,
  `removedTabWrites.frame`, per-card enter timers, batch frames) and zero them in
  `reset()`/`detach()`. Cancel controllers; disconnect observers.
- Reset suspended and minimized views on route/account change, not only the active one.
- Invisible because it only runs when the surface is already going away.
- Tests: start every timer, then reset/detach; assert no pending handle remains and no
  callback runs afterwards.

### 5.6 Release parked work on route change

- Ensure the route-change path calls the full reset (or `destroy()` where appropriate),
  including `discardAllParked()`, `pendingProfilePosts()`, `activeProfileBatch`,
  `nativeBatch.queue` and the hidden results container.
- Verify the suspended-view path resets too.
- Do not touch Reddit's feed or its `topStack`.
- Tests: mount, park, navigate away; assert parked nodes, batch nodes and queue are gone.

**Phase 1 exit criteria:** Deleted view with a 100-record archive keeps one verified card
and an empty staging container; auxiliary maps stay under their caps with the item list
unchanged; no pending timers after reset; full suite green; packaged Chromium/Firefox
builds match sources.

## 6. Rejected by the UX constraint

Kept here as a pointer, not as work:

- **Managed-feed `topStack` cap.** Dropping entries leaves blank spacers or rebuild
  flashes on deep scroll-back.
- **Native `topStack` trim.** Same, plus private-API risk and Back behavior changes.
- **Detached-feed reset.** Back into the route loses its cards.
- **Per-view eviction of rendered records.** Items would disappear or change on
  scroll-back.

Design details, bounds and risks are in `docs/feed-retention-analysis-2026-12-06.md` §8;
the earlier `topStack` cap options remain in `docs/reddit-feed-memory-findings.md`.

## 7. Edge cases

- Ads/sponsored rows and `data-rt-skip` units: never evict or reorder; treat like our own
  UI.
- Visible or near-visible cards: never drop; the backscroll buffer is part of "visible"
  for this rule.
- Filter change: an item revealed for the first time may show the existing loading card;
  an item that was already shown must not regress.
- `pagehide`/bfcache: reset own state on real route changes; persisted pages keep state.
- Account switch: reset own maps and queues on owner/epoch change.
- Media: never drop a hydrated, visible card; invisible cards that were never hydrated
  have no playback to lose.
- Measurement only: do not wrap or modify Reddit's virtualizer to satisfy the counters.

## 8. Test plan

- Unit (jsdom): 5.1–5.6, including the gated cases in 5.2 (restorable vs gone) and the
  narrowed 5.4 (auxiliary maps only).
- Fixtures: 100-record archive for the Deleted view; 10-page mixed feed for auxiliary-map
  caps; a suspended-view teardown case.
- Browser fixture pages: assert rendered card counts, placeholder counts, document height
  and no scroll jump across top/middle/back.
- Live read-only spot checks (signed-in, spaced, one launch): Deleted follow-up and
  feed→post→Back. No heap snapshots on live tabs.
- Full suite and package validation before any release commit; Firefox lint for the
  Firefox bundle.

## 9. Acceptance criteria

- Deleted view with 100 archive records creates one verified card and leaves the hidden
  staging empty.
- Auxiliary maps stay within their caps after 10 pages; the item list, card count and
  scroll-back content are unchanged.
- No pending timers, frames, observers or parked nodes after route/account/suspend reset.
- No change to normally expected behaviour in any fixture or live check: what the reader
  sees, does and returns to matches the run without the change (checked, for example, as
  no blank rows, no loader replacing shown content, no scroll jump, no lost card state).
- Reddit's `topStack` and the post-open transient are unchanged, by design.

## 10. Rollback

- All Phase 1 changes are internal; revert the commit.
- Keep the stable unpacked folder at `artifacts/reddit-chat-search/`; rebuild with
  `npm run package` before live checks.

## 11. Version and release notes

Per `AGENTS.md`:

- Phase 1 is a reliability/internal fix → PATCH (e.g. `0.72.1`), with the measured
  before/after in the release notes.
- No MINOR bump: there is no new user-facing feature or setting.
- Never bump the storage schema for this work; no endpoint changes are involved.

## 12. Open decisions

- Cap values for D-05 (proposal 64) and for the auxiliary maps in D-06.
- Whether D-09 is worth keeping at all if the restorable case cannot be proven invisible.
- Whether to report the Reddit-side retention upstream with the December 4 retainer paths
  and the December 6 stack numbers.
- Whether to revisit the rejected `topStack` options if the UX constraint ever changes.
