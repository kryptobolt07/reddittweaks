# Strict TypeScript Source Migration

- **Status:** `in-progress`
- **Progress:** `3 / 6` items complete
- **Branch:** `codex/complete-typescript-migration`
- **Last Updated:** `2026-12-07`
- **Related Specs:** `docs/guides/module-structure.md`, `docs/FEATURE-MAP.md`

## Goal

Convert authored extension JavaScript to strict TypeScript and keep the existing browser entry points and build outputs. The archived overhaul converted five controllers and established the strict TypeScript rule for new sources.

## Scope

The remaining `src/` JavaScript sources are the first group. Track legacy `extension/` inputs separately because these feed the worker, popup, and content bundles and are also loaded directly by fixtures. esbuild continues to emit JavaScript for browsers.

## Progress Sync Rule

Update the checklist and progress count with each completed item. Archive this plan and remove its active index entry when all items are complete.

## Source migration

- [x] **TS01** Type chat startup, Android prompt, viewed history, and the Visual Search header boot module.
  - *Files:* `src/chat/`, `src/feeds/android-app-prompt.ts`, `src/posts/viewed-history.ts`, `src/visual-search/visual-search-boot.ts`.
  - *Verify:* Identical emitted runtime, strict typecheck, and the corresponding DOM and startup fixture suites.
- [x] **TS02** Type Reverse Search, Download UI, Profile Notice, Account Switcher, and Awaiting approval.
  - *Files:* `src/visual-search/reverse-search.ts`, `src/media/download-ui.ts`, `src/posts/profile-notice.ts`, `src/accounts/account-switcher.ts`, `src/posts/unapproved-filter.ts`.
  - *Verify:* Identical emitted runtime, strict typecheck, and the corresponding feature suites.
- [x] **TS03** Type the post model and shared settings adapter.
  - *Files:* `src/posts/post-model.ts`, `src/posts/post-settings.ts`, `types/extension.d.ts`.
  - *Verify:* Identical emitted runtime, strict typecheck, and post model, settings, and worker tests.
- [ ] **TS04** Type Community Archive, Raffle UI, and thread restoration.
  - *Files:* `src/feeds/subreddit-archive.js`, `src/posts/raffle-ui.js`, `src/posts/thread-restore.ts`.
  - Thread restoration is strictly typed and emits the same runtime code. Archive and Raffle UI are in progress.
  - *Verify:* Behavior-preserving extraction where needed, strict typecheck, and archive, raffle, and thread fixtures.
- [ ] **TS05** Migrate the remaining authored `extension/` inputs by feature, preserving bundle paths and fixture coverage.
  - *Files:* `extension/`, `src/entries/`, `src/worker/`, `scripts/build.mjs`, `tests/`.
  - *Verify:* Review bundle entry and fixture mappings, strict typecheck each migrated domain, and compare emitted runtime.

## Integration

- [ ] **TS06** Verify the completed migration in both browser builds.
  - *Verify:* `npm run check`, `npm run typecheck`, `npm run build:check`, full unit tests, `npm run sync`, browser package verification, Firefox lint, and byte-for-byte offline AMO rebuild.
