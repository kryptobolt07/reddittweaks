# Feed Retention: Invisible Own-Layer Cleanup

- **Status:** `in-progress`
- **Progress:** `4 / 8` items complete
- **Branch:** `main`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/specs/smooth-feeds-sitewide-spec.md`, `docs/specs/profile-tab-transition-spec.md`

---

## Goal

Reduce only the renderer memory the extension itself creates and keeps in profile discovery: cards it never shows, retired cards and their bookkeeping, pending hydration work for offscreen cards, and timers, observers and parked containers that outlive a route or account change. Evidence and the comparison with X are in `docs/archive/feed-retention-analysis-2026-12-06.md`; the baseline is in `docs/archive/reddit-feed-memory-findings.md`; the D-xx IDs refer to `docs/archive/resource-handling-audit-2026-12-04.md`. Re-verified against `src/posts/discovery/` on 2026-12-08 (HEAD `ef9ee9b`): most of the cleanup landed in `6c68daf` ("release unused profile feed resources").

## Non-Goals

Changes must not affect what the reader expects. What they see, what they can do, and what they get back when they return must stay as it would be without the change; anything that cannot pass that test is out of scope, whatever it saves.

- Reddit's `topStack` (managed or native), the detached previous feed and the native feed's own retention. A `topStack` cap leaves blank spacers or rebuild flashes on deep scroll-back; a native trim adds private-API risk and changes Back; a detached-feed reset loses the route's cards on Back. Design notes stay in `docs/archive/feed-retention-analysis-2026-12-06.md` §8 and `docs/archive/reddit-feed-memory-findings.md`.
- The transient renderer spike while Reddit builds the post page over the old feed.
- Evicting loaded records or cards the list can scroll back to (`live`, `archived`, `nodes`, `renderedPosts`).
- Wrapping or modifying Reddit's virtualizer to satisfy the counters.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`F00`, `F01`, …) so commits, PRs, and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file from `docs/plans/active/` to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Current State (2026-12-08)

| Item | State | Evidence |
| --- | --- | --- |
| D-01: no card for unverified archive records in Deleted | **Done** | `omitArchiveCard` (`src/posts/discovery/activity-recovery.ts`) is checked before `this.card(...)` in `renderProfilePosts` (`profile-batches.ts`) and `deduplicate` (`dedupe-summary.ts`); 6c68daf replaced the hidden proof cards with facts |
| `dropCard()` clears `publishedCards` | **Done** | `dropCard` (`removed-rechecks.ts`) deletes `nodes`, `postMetadata`, `publishedCards`, `rechecks.near`; no other `publishedCards.delete` exists |
| D-09: retired cards leave `nodes`/`postMetadata` | **Open, gated** | `pruneVirtualSlots` (`virtualization.ts`) prunes slot maps and presentation state only; only safe when the node cannot be restored |
| D-05: native hydration queue is uncapped | **Done** | `enqueueNative`/`refillNativeQueue` (`native-queue.ts`) with `nativeQueueLimit = 64` (`constants.ts`); 6c68daf |
| D-06: per-view maps grow with pages | **Open, narrowed** | `postStatuses`, `replyContexts`, `replyAuthors`, `replyArchiveChecked`, `recoveryChecked`, `sourceFrontiers` have no caps; `live`, `archived`, `nodes`, `renderedPosts` stay unbounded by design |
| D-10: teardown leaves timers/deferred work | **Done** | `reset()` (`view-reset.ts`) clears every handle named in the register; only fire-and-forget one-shots remain (`timeFallback`, tab-strip restore timers) |
| Release on route/account change | **Done** | `discardAllParked`/`discardParked` (`view-parking.ts`) call `reset()` on parked states; `parkedViewState` nulls observers and timers; managed feeds still release via `trackVirtualization`/`flushVirtualization` |
| Managed/native `topStack` cap, detached-feed reset | **Not planned** | rejected by the UX constraint in Non-Goals |

## Guardrails

- **UX gate:** a change ships only if the reader could not notice it: no blank rows, no loader replacing shown content, no scroll jump, no lost card state.
- Zero idle or off-surface cost: subscribe lazily; disconnect on route, filter, suspend, minimize and disable.
- Bound every collection with a stated limit, eviction policy and failure behaviour; use weak references for bookkeeping that must not keep nodes alive.
- Batch reads before writes; work proportional to changed nodes; zero timer and frame handles after teardown.
- Account and tab isolation: reset on owner change; scope caches by owner.
- Never drop visible or near-visible cards (the backscroll buffer counts as visible), ads, sponsored rows or `data-rt-skip` units, or a hydrated visible card. On filter change an item shown before must not regress; `pagehide` resets on real route changes while bfcache-persisted pages keep state.
- Live testing stays read-only, spaced, one launch; no heap snapshots on live tabs without asking. Specs change in the same commit as the code.

---

## Phase 0 — Measurement

- [ ] **F00** Add a setting-gated retention counter snapshot for before/after captures.
  - *Problem:* No debug snapshot exists. A grep of `src/` for a snapshot/counters/retention probe finds nothing. Counters (`nodes.size`, `virtualNodes`, `renderedPosts.length`, `publishedCards.size`, `nativeBatch.queue.length`, per-view map sizes, DOM element count) can only be read by hand-written page scripts.
  - *Fix:* Add a `retentionSnapshot()` method on `Discovery` returning those counters, reachable only when a default-off debug setting is on. No timers and no storage or IPC writes.
  - *Files:* `src/posts/discovery/controller.ts`, `src/posts/discovery/view-reset.ts` (state names), `tests/dom/post-discovery*.test.cjs`
  - *Verify:* `node --test tests/dom/post-discovery*.test.cjs` (add: snapshot is absent while the setting is off, and counts a mounted 100-record Deleted view with one verified card).

## Phase 1 — Invisible Own-Layer Retention

- [x] **F01** Centralize `dropCard(key)` ownership.
  - *Done:* `dropCard` in `src/posts/discovery/removed-rechecks.ts` now deletes `nodes`, `postMetadata`, `publishedCards` and `listState.rechecks.near`. It unobserves the card, clears `rtEnterTimer`, removes the card from the native queue and active batch, aborts its request, and removes and prunes the outer virtual slot. `publishedCards.delete` appears nowhere else in `src/`. Every caller in `profile-batches`, `own-list-load`, `removed-store`, `viewed-history`, `dedupe-summary` and `view-parking` goes through it. Landed in 6c68daf; `dropCard` itself is only a rename-move from the old `post-discovery.js`.
  - *Files:* `src/posts/discovery/removed-rechecks.ts`, `tests/dom/post-discovery*.test.cjs`
  - Test: "dropping a published card releases pending work and the same key can publish again".

- [ ] **F02** Prune `nodes`/`postMetadata` for retired virtual-slot chains that cannot be restored (D-09, gated).
  - *Problem:* `pruneVirtualSlots` in `src/posts/discovery/virtualization.ts` forgets only `virtualNodes`/`virtualSlots` and undoes filter and order state. It never removes the card's `this.nodes` or `postMetadata` entry. `trackVirtualization` only prunes slots that already left the feed. Retired cards therefore stay in `nodes` until `reset()`, as the register describes.
  - *Fix:* On prune of a chain whose original is gone and whose placeholder is out of every parked or restorable feed, call `dropCard`-style cleanup for the key. Skip it when invisibility cannot be proven, which is the plan's open decision. Keep the restorable-chain case untouched.
  - *Files:* `src/posts/discovery/virtualization.ts`, `src/posts/discovery/removed-rechecks.ts`, `tests/dom/post-discovery*.test.cjs`
  - *Verify:* `node --test tests/dom/post-discovery*.test.cjs` (add: a gone chain shrinks `nodes`; a restorable chain keeps its pill/state with no re-decoration. Existing related test: "discarding a native placeholder forgets its card while nested swaps and a parked feed retain valid slots").

- [x] **F03** Cap `queueNative()` hydration queue (D-05).
  - *Done:* `nativeQueueLimit = 64` in `src/posts/discovery/constants.ts`. `enqueueNative` in `native-queue.ts` bounds `batch.queue` and, on overflow, replaces the furthest-in-order entry (visible-first via `nativeQueueOrder`) and sets `overflow`/`overflowCursor`. `refillNativeQueue` re-admits `queued` cards from `nodes` when the queue drains below half. `queueNative` skips hidden, disconnected and non-idle nodes, and the per-card state replaces the dedupe Set. Concurrency stays 1-4 in `drainNative`. Landed in 6c68daf ("cap queued native hydration without discarding demand").
  - *Files:* `src/posts/discovery/native-queue.ts`, `src/posts/discovery/constants.ts`, `tests/dom/post-discovery*.test.cjs`
  - Test: the 500-card burst test asserts queue length 64, dropped and hidden nodes never start, and nothing is lost.

- [ ] **F04** Bound auxiliary per-view maps only (D-06, narrowed).
  - *Problem:* Per-view maps `postStatuses`, `replyContexts`, `replyAuthors`, `replyArchiveChecked`, `recoveryChecked`, `recoveredKeys`, `sourceFrontiers` and `commentOrigins` are created in `view-reset.ts` and grow with every page. Nothing evicts them; the only size caps in `src/posts/discovery/` are `avatarHints` (300) and `blockedProbes` (50). `live`, `archived`, `nodes` and `renderedPosts` must stay unbounded.
  - *Fix:* Add a small shared bounded-map helper with oldest-entry eviction for the auxiliary maps only. Pick stated caps, and make sure eviction cannot re-trigger a recovery or verification loop.
  - *Files:* `src/posts/discovery/view-reset.ts`, `src/posts/discovery/dedupe-summary.ts`, `src/posts/discovery/activity-recovery.ts`, `src/posts/discovery/controller.ts`, `tests/dom/post-discovery*.test.cjs`
  - *Verify:* `node --test tests/dom/post-discovery*.test.cjs` (add: load 10 fixture pages, assert each auxiliary map stays under its cap with items and cards unchanged).

- [x] **F05** Complete teardown of timers, frames and handles (D-10).
  - *Done:* `reset()` in `src/posts/discovery/view-reset.ts` now clears and nulls `nativeBatch` (queue, `overflowCursor`, aborts requests), `scrollDeferTimer` plus `scrollDeferred.clear()`, `holdTimer`/`holdKey`, `stripShowTimer`, `removedTabWrites.frame` (cancelled and zeroed), per-card `rtEnterTimer`, `topLoaderTimer`, `nativeResumeTimer` (nulled), `recoveryTimer`, `gateTimer`, `batchFrame`, `sourceRetries` timers, `pagerPacer`, and all observers. `discardParked` runs the same `reset()` on parked state. Only intentionally untracked one-shots remain (`timeFallback`, the `undoTabs` and `leaveRestoreTimer` restores, `tab-strip-handoff` restore timers tied to an abort signal). The plan's list also matches 6c68daf, which scoped observers and pending work.
  - *Files:* `src/posts/discovery/view-reset.ts`, `src/posts/discovery/view-parking.ts`, `tests/dom/post-discovery*.test.cjs`
  - No test names these handles directly. A grep for `stripShowTimer`, `scrollDeferTimer` and `removedTabWrites` in `tests/*/*.cjs` finds nothing, so a regression test is still welcome.

- [x] **F06** Release parked work on route change and suspended views.
  - *Done:* `discardAllParked` and `discardParked` in `src/posts/discovery/view-parking.ts` run `reset()` on every parked or search-parked state (`parkLimit = 4`, search parks 3). `reset()` clears `activeProfileBatch`, `nativeBatch.queue` and `requests`, `publishedCards`, `nodes` and `postMetadata`, and removes `host` (which contains the hidden `results`). `pendingProfilePosts` in `profile-batches.ts` is a derived getter and holds nothing. `parkedViewState` nulls the observers, timers and runs while parking. Reddit's feed and `topStack` are untouched.
  - *Files:* `src/posts/discovery/view-parking.ts`, `src/posts/discovery/view-reset.ts`, `src/posts/discovery/profile-batches.ts`, `tests/dom/post-discovery*.test.cjs`
  - Test: "parked profile views are bounded and torn down when evicted, on account change and on preference changes". It asserts `parked.size`, not that queue or batch nodes are gone, so the "queue is gone" assertion is a small gap.

## Phase 2 — Verification

- [ ] **F07** Measure before/after and confirm the Phase 1 exit criteria.
  - *Problem:* F01, F03, F05 and F06 landed with unit tests only, and two of those tests are thin: nothing asserts the F05 timer handles are zeroed, and the F06 test checks `parked.size` only, not that queue and batch nodes are gone.
  - *Fix:* Add the two missing assertions. With the F00 snapshot, show that the Deleted view with a 100-record synthetic archive keeps one verified card and an empty staging container, that auxiliary maps stay under their caps after 10 fixture pages with the item list unchanged, and that no timers, frames, observers or parked nodes survive a route, account or suspend reset. Then do read-only live spot checks (Deleted follow-up; feed → post → Back) and record the before/after in the release notes (PATCH bump; no storage schema or endpoint change).
  - *Files:* `tests/dom/post-discovery*.test.cjs`, `src/posts/discovery/view-reset.ts`, `src/posts/discovery/view-parking.ts`, `CHANGELOG.md`
  - *Verify:* `npm run check && npm run test:quiet && npm run verify:package && npm run verify:firefox`, then `node scripts/live/browser.mjs` (read-only).

---

## Open Decisions / Risks

- **F02 (D-09)** is gated: keep it only if the restorable-chain case can be proven invisible; otherwise retire it.
- Cap values for the auxiliary maps in **F04** (the queue cap in F03 settled at 64).
- Whether to report Reddit-side retention upstream with the 2026-12-04 retainer paths and the 2026-12-06 stack numbers.
- Whether to revisit the rejected `topStack` options if the UX constraint ever changes.
- **Rollback:** every change here is internal; revert the commit and rebuild the stable unpacked folder with `npm run package` before live checks.
