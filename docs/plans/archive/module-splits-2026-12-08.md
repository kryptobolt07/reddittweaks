# Module Splits — Second Pass

- **Status:** `completed`
- **Progress:** `10 / 10` items complete
- **Branch:** `refactor/module-splits-2`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/module-structure.md`

---

## Goal

Split the remaining large source files (identified post-TypeScript-migration) into focused, cohesive modules. The targets listed below are **proposals based on observed structure** — the implementing agent is expected to read each file, judge whether the split still makes sense, adjust the boundary if a better one exists, and update the checkboxes and file lists here before committing. Discovering that a file is better left whole is a valid outcome; note it in the commit message and flip the item done.

## Non-Goals

- Behaviour changes of any kind. All splits must pass `npm run check:split`.
- Fixing bugs found during a split (log to `docs/TODO.md` instead).
- Splitting files whose bulk is a single class or deeply shared private state (e.g. `search-core.ts`, `date-picker.ts`, `removal-store.ts`).
- Style blob files (`*-styles.ts`) — these are CSS, not logic.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`S01`, `S02`, …) so commits and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Tier 1 — High value, clean seams

These files have clearly independent concerns sharing almost no private state.

- [x] **S01** Split `src/posts/post-broker.ts` (1,604 lines) into an HTTP infrastructure layer and feature handlers.
  - *Suggested modules:* `src/posts/archive-http.ts` (cache, rate-limit, slot/cooldown, backoff, `request`, `readBounded`), `src/posts/archive-comments.ts`, `src/posts/archive-removal.ts`, `src/posts/archive-search.ts`, thin router stays in `post-broker.ts`.
  - *Agent note:* The HTTP layer is duplicated almost verbatim in `visual-search-broker.ts` — if extracting it here, consider whether a single shared `src/worker/archive-http.ts` serves both. Update this item if you do.
  - *Files:* `src/posts/post-broker.ts`, `tests/post-broker.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/post-broker.test.cjs`
  - *Outcome:* Split verbatim into `archive-http.ts` (env, caches, pacing queue, backoff, `slot`/`cooldown`/`request`/`readBounded`, plus `archiveFetch`/`lookupTitles`/`fillCommentTitles` to avoid a cycle), `archive-comments.ts` (comments, parents, recover, removal) and `archive-search.ts` (search, aggregate, subreddit, feed authors); `post-broker.ts` keeps the router. Config `scripts/split-equivalence/post-broker.json`.

- [x] **S02** Split `src/visual-search/visual-search-broker.ts` (1,054 lines) into HTTP infrastructure and handlers.
  - *Suggested modules:* `src/visual-search/visual-search-http.ts` (cache, slot/cooldown, backoff, `readBounded`), handlers stay in `visual-search-broker.ts`.
  - *Agent note:* Coordinate with S01 — if a shared HTTP layer was extracted there, use it here instead of creating a second copy.
  - *Files:* `src/visual-search/visual-search-broker.ts`, `tests/visual-search-broker.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/visual-search-broker.test.cjs`
  - *Outcome:* Split verbatim into `visual-search-http.ts` (env, gates, cache/backoff, `withSlot`, bounded readers, `fetchInfini`) and `visual-search-handlers.ts` (query through download); the broker stays the fixture entry. Config `scripts/split-equivalence/visual-search-broker.json`. No shared module with S01: the two HTTP layers share a shape but differ in concurrency (2 slots/50 waiters vs 3/6 with a 10 s queue timeout), size caps, rate-limit headers, backoff curve (60 s→600 s vs 30 s→300 s), cache limits and error shape, so merging them is a behaviour change, logged in `docs/TODO.md`.

- [x] **S03** Split `src/core/rt-core.ts` (761 lines) into three independent sub-systems.
  - *Suggested modules:* `src/core/rt-settings.ts` (settings mirror + IPC), `src/core/rt-observer.ts` (pooled MutationObserver), `src/core/rt-routes.ts` (SPA route bus + traverse bar). `rt-core.ts` becomes the assembly that exposes `RTCore`.
  - *Agent note:* These three sub-systems share zero private state — verify that before splitting. If the assembly pattern doesn't work cleanly, keeping two of the three together is fine.
  - *Files:* `src/core/rt-core.ts`, `tests/rt-core.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/rt-core.test.cjs`
  - *Outcome:* Split into `rt-core-state.ts` (shared `env`), `rt-settings.ts`, `rt-observer.ts` and `rt-routes.ts`; `rt-core.ts` keeps the guard, `adoptStyles` and the `RTCore` assembly. The plan's "zero shared state" did not hold (observer and routes share `routeSubscribers`, `lastHref`, `navBar`; settings calls `clearTraverseBar`; the traverse bar reads settings), so that state lives on `env`, leaving function-level import cycles with no load-time calls. Config `scripts/split-equivalence/rt-core.json`.

- [x] **S04** Split `src/media/embed-player.ts` (1,144 lines) by lifecycle concern.
  - *Suggested modules:* `src/media/embed-player-volume.ts` (volume, loop, mute icon, hold-for-2×), `src/media/embed-player-seek.ts` (frame capture, `resumeAt`, `seekAt`), `embed-player.ts` (message dispatch, `attach`, `detach`, `listen`).
  - *Agent note:* The file runs inside an iframe — `media()` and the shared `sound`/`owned` state touch everything. Read the actual coupling before committing to three files; two may be the right answer.
  - *Files:* `src/media/embed-player.ts`, `tests/embed-player.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/embed-player.test.cjs`
  - *Outcome:* Left whole. The single IIFE holds about 35 mutable closure variables (`sound`, `owned`, `playback`, `seekHold`, `previewOn`, …) touched by 296 of 1,144 lines, and every lifecycle concern writes another's state, so a verbatim split would rewrite most functions onto a shared `env`. A state-object redesign is logged in `docs/TODO.md`.

- [x] **S05** Split `src/chat/message-cache-client.ts` (1,009 lines) into transport and write-queue layers.
  - *Suggested modules:* `src/chat/message-cache-transport.ts` (`call`, `receiveRoom`, `context`, `workerResponsive`, `transportError`, `discard`), `src/chat/message-cache-queue.ts` (`enqueue`, `drain`, `flush`, `schedule`, `ensureReady`). Read and dimension helpers stay with transport.
  - *Files:* `src/chat/message-cache-client.ts`, `tests/message-cache.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/message-cache.test.cjs`
  - *Outcome:* Split into `message-cache-types.ts`, `message-cache-state.ts` (`env`), `message-cache-transport.ts`, `message-cache-queue.ts` and `message-cache-read.ts`. `read` and the dimension helpers got their own module because `read` calls the queue; imports run one way, transport → queue → read → entry. One `allow` entry: `env.runtime?.sendMessage` where TypeScript lost narrowing. Config `scripts/split-equivalence/message-cache-client.json`.

---

## Tier 2 — Worth doing, slightly more coupling

Read each file carefully before splitting; the boundary may need adjustment.

- [x] **S06** Split `src/chat/message-accounts.ts` (866 lines) along its labelled section boundaries.
  - *Suggested modules:* `src/chat/message-account-registry.ts` (registry + which-database routing), `src/chat/message-account-migration.ts` (shared-database legacy + migration-out), `src/chat/message-account-delete.ts` (delete + popup list). The multi-account dispatcher stays in `message-accounts.ts`.
  - *Agent note:* The sections are already commented `// --- Registry ---` etc. — follow those unless the shared state makes a boundary awkward.
  - *Files:* `src/chat/message-accounts.ts`, `tests/message-accounts.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/message-accounts.test.cjs`
  - *Outcome:* Split into a `src/chat/message-accounts/` directory (matching `message-store/`): `shared.ts` (helpers, constants, `accountsEnv`), `registry.ts` (registry and which-database routing), `migration.ts` (shared-database legacy, move-out, `resume`) and `delete.ts` (delete, clear, popup list). The class moved to top level with its globals on `accountsEnv`; the entry keeps the dispatcher. Config `scripts/split-equivalence/message-accounts.json`.

- [x] **S07** Split `src/accounts/account-broker.ts` (841 lines) into cookie-jar resolution and state management.
  - *Suggested modules:* `src/accounts/account-jar.ts` (`jarOf`, `jarForTab`, `cookieStores`, `activeTab`), `src/accounts/account-state.ts` (state read/write/snapshot, sign-in tab tracking). Thin message router stays in `account-broker.ts`.
  - *Files:* `src/accounts/account-broker.ts`, `tests/account-switcher.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/account-switcher.test.cjs`
  - *Outcome:* Split into `src/accounts/account-broker/`: `jar.ts` (`activeTab`, `jarOf`, `cookieStores`, `jarForTab`, `scoped`), `state.ts` (`env`, sign-in tab tracking, private-window state, read/write/`snapshot`) and `types.ts` (interfaces, constants, pure predicates). Cookie operations and `handle` stay in the entry; the worker-only session-cookie exception moved verbatim and was not widened. Config `scripts/split-equivalence/account-broker.json`.

- [x] **S08** Split `src/feeds/mute-model.ts` (776 lines) into rule normalisation and rule matching.
  - *Suggested modules:* `src/feeds/mute-normalise.ts` (`normalizeRule`, `normalizeStore`, `compileRules`, `compileTextMatcher`), `src/feeds/mute-match.ts` (`matchPost`, `matchComment`, `matchText`, `scopeAllows`, `reasonLabel`). Both are pure functions with no DOM or side effects.
  - *Files:* `src/feeds/mute-model.ts`, `tests/content-mute.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/content-mute.test.cjs`
  - *Outcome:* Split into five modules under `src/feeds/mute-model/`: `constants.ts`, `regex.ts` (safe-regex helpers shared by normalise and compile), `normalise.ts`, `compile.ts` and `match.ts`. The entry keeps text import/export helpers and `RTMuteModel`. Config `scripts/split-equivalence/mute-model.json`.

- [x] **S09** Split `src/posts/archive-view.ts` (990 lines) into media rendering and unavailability handling.
  - *Suggested modules:* `src/posts/archive-view-media.ts` (image, gallery, HLS observer, lightbox), `src/posts/archive-view-unavailable.ts` (`watchUnavailable`, `hydrateBackdrop`). Shared types and the public API stay in `archive-view.ts`.
  - *Files:* `src/posts/archive-view.ts`, `tests/archive-view.test.cjs`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && node --test tests/archive-view.test.cjs`
  - *Outcome:* Split into `src/posts/archive-view/`: `shared.ts` (URL and height helpers), `lightbox.ts` (`icon`, `openLightbox`), `unavailable.ts` (`watchUnavailable`, backdrop hydration) and `media.ts` (sources registry, gallery, HLS observer, `image`, `videoUnavailable`). `videoUnavailable` stays with media because it calls `image`; types and the public API stay in the entry. Config `scripts/split-equivalence/archive-view.json`.

- [x] **S10** Split `src/posts/profile-notice.ts` (652 lines) into blocked-profile and unavailable-notice flows.
  - *Suggested modules:* `src/posts/profile-notice-blocked.ts` (`updateBlockedHold`, `resolveBlockedNotice`, `holdAlert`, `resolveCommentAlert`), `src/posts/profile-notice-unavailable.ts` (`unavailableNotice`, `notFoundNotice`, `linkSuspendedCards`). DOM helpers and the main observer stay in `profile-notice.ts`.
  - *Agent note:* Both flows share `holdModals` and `refresh` — keep those in the main file or extract to a shared helpers file, whichever is cleaner.
  - *Files:* `src/posts/profile-notice.ts`, `docs/FEATURE-MAP.md`
  - *Verify:* `npm run check:split && npm run test:quiet`
  - *Outcome:* Split into `src/posts/profile-notice/`: `state.ts` (shared `env` with `notices` and the blocked-profile state), `blocked.ts`, `unavailable.ts` and `comment-alert.ts` (the deleted-comment toast flow, `holdAlert`/`resolveCommentAlert`, which is separate from blocked profiles). `holdModals`, `refresh` and settings stay in the entry. Config `scripts/split-equivalence/profile-notice.json`.

---

## Open Decisions / Risks

- **Shared HTTP layer (S01 + S02):** `post-broker.ts` and `visual-search-broker.ts` have near-identical HTTP infrastructure. Extracting a shared module in S01 and reusing it in S02 is the ideal outcome, but it requires both splits to be coordinated. If done independently, the duplication stays. Decide before starting S02 whether to block it on S01.
- **`check:split` coverage:** Some of these files may not have a named entrypoint in the split-equivalence script. Verify that `npm run check:split` actually exercises the target before claiming it as proof.
- **Feature-map completeness:** Every new file created by a split must be added to `docs/FEATURE-MAP.md` in the same commit. `npm run check` will fail otherwise.
- **New files discovered during review:** If a file not on this list clearly warrants a split, add it as `S11`, `S12`, etc. and update `Progress: X / Y` to match.
