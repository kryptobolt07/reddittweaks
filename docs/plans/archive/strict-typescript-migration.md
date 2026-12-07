# Strict TypeScript Source Migration

- **Status:** `complete`
- **Progress:** `13 / 13` items complete
- **Branch:** `codex/complete-typescript-migration`
- **Last Updated:** `2026-12-08`
- **Related Specs:** `docs/guides/module-structure.md`, `docs/FEATURE-MAP.md`

## Goal

Convert authored extension JavaScript to strict TypeScript and keep the existing browser entry points and build outputs. The archived overhaul converted five controllers and established the strict TypeScript rule for new sources. All `src/` sources are now TypeScript; the remaining authored `extension/` inputs are being moved batch by batch into `src/`.

## Method

Every batch follows the same recipe so the change stays provably type-only:

1. Convert one module at a time, keeping the runtime code identical. Type-only imports are erased by esbuild; no logic, ordering or DOM work changes in the same commit.
2. Rewire every `src/` import of the old `extension/<name>.js`, delete the extension source, and add a `build.mjs` entry with the same `outfile` when a test or page loads the file directly (`fixture: true`).
3. Add each new file to `tsconfig.strict.json`, remove it from `LEGACY_JS_SOURCES` or `LOOSE_TS_SOURCES`, and declare shared globals once in `types/*.d.ts` instead of in file-local `declare var` scripts.
4. Prove it with `npm run check:types-only -- <base>`, `npm run check`, `npm run typecheck`, `npm run build:check`, and the matching feature suites. `check:types-only` recognises a move out of `extension/` and permits entry files to change only import specifiers.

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
- [x] **TS04** Type Community Archive, Raffle UI, and thread restoration.
  - *Files:* `src/feeds/subreddit-archive.ts`, `src/posts/raffle-ui.ts`, `src/posts/thread-restore.ts`.
  - *Verify:* Identical emitted runtime, strict typecheck, and archive, raffle, and thread fixtures.
- [x] **TS05a** Move the boot, style and asset entries out of `extension/`.
  - *Files:* `src/core/page-arrival.ts`, `src/feeds/page-scrollbar.ts`, `src/media/embed-player-main.ts`, `src/visual-search/search-icons.ts`, `src/posts/share-links-settings.ts`, `src/feeds/content-mute-styles.ts`, `src/media/download-media-styles.ts`, `src/feeds/subreddit-archive-styles.ts`, `src/chat/unified-search-styles.ts`, `src/visual-search/visual-search-styles.ts`.
  - *Verify:* `check:types-only`, strict typecheck, style/page fixture suites.
- [x] **TS05b** Move the shared chat, media, archive and Visual Search modules out of `extension/`.
  - *Files:* `src/chat/chat-cache-read.ts`, `src/chat/message-store-shared.ts`, `src/chat/native-labels.ts`, `src/media/access-broker.ts`, `src/media/download-broker.ts`, `src/media/embed-player-hosts.ts`, `src/media/embed-poster-broker.ts`, `src/media/video-overlay.ts`, `src/posts/archive-memo.ts`, `src/posts/recent-searches.ts`, `src/posts/share-links-page.ts`, `src/visual-search/reverse-sites.ts`, `src/visual-search/visual-player.ts`.
  - *Verify:* `check:types-only`, strict typecheck, chat/media/archive/visual fixture suites.
- [x] **TS05c1** Move the chat data models out of `extension/`.
  - *Files:* `src/chat/data-client.ts`, `src/chat/history-store.ts`, `src/chat/directory-model.ts`, `src/chat/global-search-model.ts`, plus the shared directory/search globals in `types/`.
  - *Verify:* `check:types-only`, strict typecheck, directory/history/global-search suites.
- [x] **TS05c2** Move the chat UI, controllers and search core out of `extension/`.
  - *Files:* `adapter.js`, `chat-filter-rail.js`, `chat-ownership.js`, `content.js`, `date-picker.js`, `directory-store.js`, `media-preview.js`, `message-accounts.js`, `message-cache-client.js`, `message-store.js`, `native-identities.js`, `page-bridge.js`, `room-header-actions.js`, `search-core.js`, `unified-search.js`.
  - *Verify:* `check:types-only`, strict typecheck, chat/search/date-picker/native-label suites.
- [x] **TS05c3** Move the accounts and popup inputs out of `extension/`.
  - *Files:* `account-broker.js`, `popup-accounts.js`, `popup-mutes.js`, `popup.js`.
  - *Verify:* `check:types-only`, strict typecheck, popup/account/removal-popup suites.
- [x] **TS05d** Move feeds, posts, archives and removal inputs out of `extension/`.
  - *Files:* `archive-query.js`, `archive-view.js`, `comment-ergonomics-model.js`, `comment-ergonomics.js`, `community-icons.js`, `content-mute.js`, `feed-filters.js`, `feed-sheet.js`, `list-filters.js`, `markdown-lite.js`, `own-removal.js`, `post-broker.js`, `post-menu-dom.js`, `profile-search.js`, `public-browser.js`, `raffle-model.js`, `raffler-broker.js`, `redaction-model.js`, `redaction-ui.js`, `removal-broker.js`, `removal-model.js`, `removal-store.js`, `smooth-scroll.js`, `text-select.js`, `unread-comments.js`. `profile-search.js` is a one-line no-op: delete it once no manifest or entry loads it.
  - *Verify:* `check:types-only`, strict typecheck, feed/archive/removal/raffle suites.
- [x] **TS05e** Move the worker, store, media and search remainder out of `extension/`.
  - *Files:* `cache-broker.js`, `download-model.js`, `mute-broker.js`, `mute-menu.js`, `mute-model.js`, `recent-posts.js`, `thread-visits-broker.js`, `thread-visits-model.js`, `thread-visits-store.js`, `viewed-broker.js`, `viewed-store.js`, `visual-search-broker.js`, `visual-search-model.js`, `rt-core.js`, `embed-player.js`.
  - *Verify:* `check:types-only`, strict typecheck, worker/store/media/search suites.
- [x] **TS05f** Bring the remaining loose TypeScript into the strict project.
  - *Files:* `src/core/`, `src/entries/`, `src/feeds/feed-card-facts.ts`, `src/feeds/feed-routes.ts`, `src/feeds/feed-url-filters.ts`, `src/feeds/mobile-home-header.ts`, `src/media/embed-*.ts`, `src/posts/discovery-route.ts`, `src/posts/native-removal.ts`, `src/posts/page-tool*.ts`, `src/posts/page-tools.ts`, `src/posts/redaction-writes.ts`, `src/posts/search-cursor.ts`, `src/posts/stream-manifest.ts`, `src/visual-search/frame-capture.ts`, `src/visual-search/image-preparation.ts`, `src/visual-search/masonry-grid.ts`, `src/visual-search/native-media.ts`, `src/visual-search/post-stills.ts`, `src/worker/`.
  - *Verify:* strict typecheck with an empty `LOOSE_TS_SOURCES`, full unit suite.

## Execution (2026-12-07)

The TS05c2–TS05e batches run in parallel with the oversized-file splits in
[module-splits.md](module-splits.md). Each workstream converts its files first (one commit, proved with
`check:types-only -- 8ebb661`), then splits the large ones (proved with `check:split` against that conversion
commit). Every workstream owns a disjoint set of files:

| Workstream | Converts | Splits |
|---|---|---|
| `ts/chat-store` | `message-store`, `message-cache-client`, `message-accounts`, `directory-store`, `chat-ownership`, `native-identities`, `adapter` | M07 |
| `ts/chat-search` | `unified-search`, `search-core`, `date-picker` | M08, M16 (search-core, date-picker) |
| `ts/chat-page` | `content`, `page-bridge`, `chat-filter-rail`, `room-header-actions`, `media-preview` | M09, M10 |
| `ts/popup` | `account-broker`, `popup-accounts`, `popup-mutes`, `popup` | M05, M11, M16 (popup-mutes) |
| `ts/feeds-mute` | `feed-filters`, `list-filters`, `feed-sheet`, `content-mute`, `mute-model`, `mute-menu`, `mute-broker`, `smooth-scroll`, `text-select`, `community-icons`, `public-browser`, `profile-search` | M12, M15 |
| `ts/removal` | `own-removal`, `removal-broker`, `removal-model`, `removal-store`, `redaction-model`, `redaction-ui`, `post-broker`, `post-menu-dom`, `markdown-lite` | M14, M16 (post-broker, removal-store) |
| `ts/threads` | `unread-comments`, `comment-ergonomics`, `comment-ergonomics-model`, `thread-visits-broker`, `thread-visits-model`, `thread-visits-store`, `recent-posts`, `viewed-broker`, `viewed-store` | M03, M13 |
| `ts/archive-raffle` | `archive-query`, `archive-view`, `raffle-model`, `raffler-broker` | M01, M02 |
| `ts/worker-media` | `cache-broker`, `download-model`, `visual-search-broker`, `visual-search-model`, `rt-core`, `embed-player` | M04, M06, M16 (embed-player) |

TS05f runs after these merge, because it edits the `src/entries/` files every workstream rewires.

## Integration

- [x] **TS06** Verify the completed migration in both browser builds.
  - *Verify:* `npm run check`, `npm run typecheck`, `npm run build:check`, full unit tests, `npm run sync`, browser package verification, Firefox lint, and byte-for-byte offline AMO rebuild.
  - *Result:* 2026-12-08 — check, typecheck, build:check, full suite, Chrome and Firefox `sync`/verify and `web-ext lint` all pass; no authored `extension/*.js` inputs remain.
