# Cohesive Module Splits (post-migration)

- **Status:** `complete`
- **Progress:** `17 / 17` items complete
- **Branch:** `codex/complete-typescript-migration`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/module-structure.md`, `docs/plans/archive/repo-overhaul-and-agent-workflow-plan.md` (O22)

---

## Goal

Finish the O22 split work for the behaviour modules that are still over ~1,000 lines. The strict
TypeScript migration moved these files verbatim, so their internal structure is unchanged; this plan
splits them along concern boundaries without altering runtime behaviour or shipped bundles. M01–M06 are
already TypeScript. M07–M16 cover the large `extension/` scripts, which are split right after their
conversion in [strict-typescript-migration.md](strict-typescript-migration.md) (see its Execution table).

Size is a prompt, not a rule: a module is split when it mixes concerns (rendering, paging, routing,
state), and left alone when it is one cohesive unit.

## Non-Goals

- Splitting the `*-styles.ts` entries (`subreddit-archive-styles`, `visual-search-styles`,
  `content-mute-styles`). Each is one CSS template literal adopted as a single stylesheet; line count is
  data, not mixed concerns.
- Splitting files below ~1,000 lines (`download-ui.ts` is 890) unless they grow or genuinely mix concerns.
- Behaviour fixes. Any fix found during a split goes in its own commit, as required by
  `docs/guides/module-structure.md`.

---

## Progress Sync Rule

- Every commit that finishes an item flips `- [ ]` → `- [x]` and updates `Progress: X / Y` in the same
  commit (`npm run check` enforces parity).
- Keep stable IDs (`M01`, `M02`, …).

---

## Plan

- [x] **M01** Split `src/feeds/subreddit-archive.ts` (5,056 lines) into `src/feeds/subreddit-archive/`.
  - *Files:* `src/feeds/subreddit-archive.ts`, `src/feeds/subreddit-archive/*.ts`, `src/feeds/subreddit-archive-types.ts`, `scripts/split-equivalence/subreddit-archive.json`, `tsconfig.strict.json`, `docs/FEATURE-MAP.md`.
  - *Verify:* `node scripts/check-split-equivalence.mjs scripts/split-equivalence/subreddit-archive.json`, archive/feed suites, `npm run typecheck`, `npm run check:types-only -- 8ebb661`.
- [x] **M02** Split `src/posts/raffle-ui.ts` (3,203 lines) into `src/posts/raffle-ui/`.
  - *Files:* `src/posts/raffle-ui.ts`, `src/posts/raffle-ui/*.ts`, `src/posts/raffle-ui-types.ts`, `scripts/split-equivalence/raffle-ui.json`, `tsconfig.strict.json`, `docs/FEATURE-MAP.md`.
  - *Verify:* split-equivalence config, raffle suites, strict typecheck.
- [x] **M03** Split `src/posts/thread-restore.ts` (1,759 lines) into `src/posts/thread-restore/`.
  - *Files:* `src/posts/thread-restore.ts`, `src/posts/thread-restore/*.ts`, `scripts/split-equivalence/thread-restore.json`, `tsconfig.strict.json`.
  - *Verify:* split-equivalence config, thread restore/postpage suites, strict typecheck.
- [x] **M04** Split `src/posts/post-model.ts` (1,121 lines) into normalizer modules.
  - *Files:* `src/posts/post-model.ts`, `src/posts/post-model/*.ts`, `scripts/split-equivalence/post-model.json`, `tsconfig.strict.json`.
  - *Verify:* split-equivalence config, post-model/settings/worker suites, strict typecheck.
- [x] **M05** Split `src/accounts/account-switcher.ts` (1,133 lines) into controller and panel modules.
  - *Files:* `src/accounts/account-switcher.ts`, `src/accounts/account-switcher/*.ts`, `scripts/split-equivalence/account-switcher.json`, `tsconfig.strict.json`.
  - *Verify:* split-equivalence config, account-switcher/account-state suites, strict typecheck.
- [x] **M06** Review `src/posts/unapproved-filter.ts` (1,019 lines); split only if a concern boundary is clear.
  - *Files:* `src/posts/unapproved-filter.ts`, optional `src/posts/unapproved-filter/*.ts`, `scripts/split-equivalence/unapproved-filter.json`.
  - *Verify:* decision recorded in this item; if split, split-equivalence config and moderation suites.
  - *Decision:* split. Routing, list loading and the approval view are separate concerns; 8 files, largest `controller.ts` (402 lines).
- [x] **M07** Split `message-store` (4,191 lines; `Store`, `AccountProjection`, `LegacyV1Bridge`) into `src/chat/message-store/`.
  - *Verify:* split-equivalence config against the conversion commit, message-store/cache suites, strict typecheck.
- [x] **M08** Split `unified-search` (5,220 lines; `UnifiedSearch`) into `src/chat/unified-search/`.
  - *Verify:* split-equivalence config, unified-search/global-search suites, strict typecheck.
- [x] **M09** Split the chat `content` script (3,013 lines; `SearchControl`) into `src/chat/content/`.
  - *Verify:* split-equivalence config, chat content/adapter suites, strict typecheck.
  - *Result:* 11 files, largest `control.ts` (744 lines).
- [x] **M10** Split the chat `page-bridge` (4,100 lines, page world) into `src/chat/page-bridge/`.
  - *Verify:* split-equivalence config, page-bridge/native-label suites, strict typecheck.
  - *Result:* 18 files, largest `backfill.ts` (783 lines).
- [x] **M11** Split `popup` (2,212 lines, top-level script rather than an IIFE) into popup section modules.
  - *Verify:* split-equivalence config (the checker gains a top-level original mode with its own test), popup suites, strict typecheck.
- [x] **M12** Split `content-mute` (2,836 lines) into `src/feeds/content-mute/`.
  - *Verify:* split-equivalence config, content-mute suites, strict typecheck.
- [x] **M13** Split `unread-comments` (2,735 lines) into `src/posts/unread-comments/`.
  - *Verify:* split-equivalence config, unread/thread-visits suites, strict typecheck.
- [x] **M14** Split `own-removal` (1,736 lines) and `redaction-ui` (1,577 lines) where their concerns separate.
  - *Files:* `src/posts/own-removal.ts`, `src/posts/own-removal/*.ts`, `src/posts/redaction-ui.ts`, `src/posts/redaction/*.ts`, `scripts/split-equivalence/own-removal.json`, `scripts/split-equivalence/redaction-ui.json`.
  - *Verify:* split-equivalence configs, removal/redaction suites, strict typecheck.
  - *Result:* `own-removal` → 7 files, largest `checker.ts` (985 lines); `redaction-ui` → 7 files, largest `redaction-ui.ts` (530 lines).
- [x] **M15** Split `feed-filters` (1,575 lines) where its concerns separate.
  - *Verify:* split-equivalence config, feed-filter suites, strict typecheck.
- [x] **M16** Review the 1,000–1,500 line scripts (`search-core`, `post-broker`, `date-picker`, `removal-store`, `embed-player`, `popup-mutes`); split only on a clear concern boundary and record each decision here.
  - *Verify:* decision recorded per file; split-equivalence configs for any split.
  - *Decision — `search-core`:* keep. One query language: parsing, field aliases, matching and the Reddit/archive serializers are phases of a single grammar and must agree token for token.
  - *Decision — `date-picker`:* keep. One calendar widget (`DatePicker`): month grid, range selection and the sheet/popover placement share one render loop.
  - *Decision — `post-broker`:* keep. One archive request broker: authorization, pacing, backoff, the shared budget and the request queue are a single invariant, and every action handler is a thin adapter over that state.
  - *Decision — `removal-store`:* keep. One account-scoped store facade: sharded item writes, the dirty/rewrite bookkeeping, migration and retention limits are one persistence invariant.
  - *Decision — `embed-player`:* keep. One player state machine (hosts, poster, controls and fullscreen state move together).
  - *Decision — `popup-mutes`:* keep. One mute-rules settings screen; its "Thread Visit History" heading is stale wording, not a second concern.
- [x] **M17** Integration verification for all splits.
  - *Files:* `docs/FEATURE-MAP.md`, `docs/plans/archive/strict-typescript-migration.md`, `.gitignore`, `biome.json`.
  - *Verify:* `npm run check`, `npm run typecheck`, `npm run build:check`, `npm run test:quiet`, `npm run package`, `npm run verify:package`.
  - *Result:* all 21 split configs and both browser packages verified; `format:check` and Biome lint clean.

## Open Decisions / Risks

- `check:split` compares against a fixed revision (`8ebb661` for M01–M06, the conversion commit for
  M07–M16); later edits to a split module must be
  documented in the config's `allow` list or made in a separate follow-up commit.
- Some tests read source text (grep-style assertions); their paths must move with the modules.
- Splitting is a runtime-neutral move: `npm run check:types-only` must still pass for any file whose only
  change is typing.
