# Module Structure

How source modules stay cohesive, and how to split one that has grown into several concerns. Written after O22 split five files of 3,700 to 15,100 lines; see [the archived overhaul plan](../plans/archive/repo-overhaul-and-agent-workflow-plan.md).

There is no line limit. A long module that does one thing is fine; a short one that mixes three is not. Judge by concerns, not length.

## Signs a module needs splitting

- **Several concerns.** Its parts change for unrelated reasons, such as rendering a card, paging an archive and handling Back restore.
- **Independent method clusters.** A class's methods fall into groups that call each other but rarely call methods in other groups.
- **A shared closure.** One function or IIFE holds `let` state that many unrelated helpers read and write.
- **Unrelated edits.** Fixes for one feature keep touching code that belongs to another.
- **Hard to test alone.** A feature cannot be tested without loading the whole module.

`npm run check` prints an advisory `module-growth` line. It lists the modules that gained the most top-level declarations on your branch and never fails. When your module tops that list, check that it still has one concern.

## Where new code goes

- **New features:** start a new module next to the code they extend, such as `src/feeds/live-filters/<concern>.ts`. Don't append a section to the largest nearby file.
- **New sources:** write them in TypeScript, as part of `tsconfig.strict.json`.
  - The `typescript-sources` health check fails on a new `.js` file under `src/`.
  - It also fails on a new `.ts` file that the strict project doesn't cover.
  - The JS files and loose TS files that already exist are on two allowlists in `scripts/check-repo-health.mjs`. Lists only shrink: take a file off when you convert it.
- **Strict code:** files in the strict project use no explicit `any`.
  - Describe real shapes in a `types.ts` next to the modules.
  - Use `!` or a precise type where the code already assumes a value is present.

## Split patterns

The O22 directories use these patterns: `src/posts/discovery/`, `src/posts/page-bridge/`, `src/media/video/`, `src/visual-search/controller/` and `src/feeds/live-filters/`.

| Situation | Pattern |
|---|---|
| A class with many methods | Keep the constructor and core methods in the class. Move each group of related methods into an object of method-shorthand functions in its own module. Attach the groups with `installMethods` from `src/core/install-methods.ts`, which defines them exactly as class syntax would. Type the class with interface merging, for example `interface Discovery extends ArchiveMethods {}`. |
| Closure variables read across modules | Pure constants and helpers become exports. Values read at runtime, and mutable shared `let`s, become properties of one typed shared object (`env`), which the entry assigns at the original point. |
| Startup code that runs in order | Put a group of statements in an exported `installX()` function. The entry calls these functions in the original order. |
| Module top level | Only imports, declarations and `installMethods`. Nothing reads the page, calls functions or starts timers when a module loads. The entry runs everything. |
| Entry file | It keeps the guard, the `env` assignments, the startup calls and the public globals. Keep it short: it wires modules together and holds no logic of its own. |

## Style modules

Modules that only export CSS text are named `*-styles.css.ts` (for example `src/feeds/content-mute-styles.css.ts`). They still build to `extension/*-styles.js`, which the manifest loads lazily and tests read by name, so they stay TypeScript rather than real `.css` files. Skip them with a `**/*.css.ts` glob when searching for logic.

## Moving code without changing it

A split is a separate change from any fix. Move code verbatim first, then make fixes in their own commits.

- **`npm run check:split`** (`scripts/check-split-equivalence.mjs`) compares a file at a fixed revision with its split modules after stripping types. It requires every function, class member, variable and startup statement to survive token for token, with startup order kept across `installX()` calls. It also rejects module-load side effects and new runtime class fields. Add a config to `scripts/split-equivalence/` for each split. An intended difference goes in `allow` with a reason.
- **`npm run check:types-only -- <base>`** (`scripts/check-types-only.mjs`) checks that every changed `.ts` file compiles to the same JavaScript as at `<base>`. Use it when a change should only add types.
- **Tests:** they load the built bundles, so they stay unchanged across a split. Only a test that reads a source file's text gets its path updated.

## Global namespace contract

Modules in different bundles find each other through `globalThis.RT*` (extension features) and `globalThis.RCS*` (chat search) slots, a service locator. The slots exist because each bundle is a separate script and the manifest, not an import graph, orders them. A slot is not an import: a reader can only rely on it if its writer's bundle has already run in that world.

Rules:

- **Writer.** One module owns a slot and assigns `globalThis.<Slot> = Object.freeze({...})` inside its IIFE (or `Object.assign(globalThis, {...})` in `src/entries/post-model*.ts` and `native-removal-*.ts`), often after an `if (globalThis.<Slot>) return;` re-run guard. Never write a slot from a second module. A split keeps the assignment in the entry file.
- **Reader.** Read the slot at use time, not at module load, and guard it (`globalThis.RTCore?.x`, or `!`) when the writer may be absent. A `document_start` module must not read a slot written by a `document_idle` bundle at load.
- **Types.** Declare every slot as `declare var <Slot>: <Shape> | undefined`, in `types/*.d.ts` or next to the writer (`declare global { var ... }` or a top-level `declare var` in the writer's file or its `types.ts`). Use `object | undefined` only for a slot nobody reads through (`RTDownloadUI`, `RTDownloadBroker`, `RTRedactionModel`, `RTVisualSearch`, `RTVisualSearchInstance`). A new slot also needs a row below.
- **Worlds.** Chrome gives the MAIN world (page scripts) and the isolated world (content scripts) separate `globalThis`es. Slots never cross between them: the page bridges talk through DOM events and `postMessage`. The service worker and popup have their own `globalThis` too.

Load order comes from `extension/manifest.json` (script order inside a world: `chat-main`, `isolated-boot`, `posts-main`, `posts-boot` at `document_start`; `chat-idle`, `posts-idle` at `document_idle`) and from the import order inside each entry in `src/entries/` and `src/worker/background.ts`. Within a bundle, an earlier import's slot is available to a later module's load-time code.

| Slots | Writer (entry file or module dir) | Main readers | Context and order |
|---|---|---|---|
| `RTRuntime` | `src/core/rt-runtime.ts` | nearly every feature, brokers, popup (settings, messaging, storage helpers) | every context. First import in `isolated-boot`, `popup` and `background` |
| `RTCore` | `src/core/rt-core.ts` | `src/feeds/`, `src/posts/`, `src/media/`, `src/chat/` (DOM utilities, observers) | isolated, set by `isolated-boot`, so `posts-boot` and later bundles can rely on it. Absent in MAIN, worker and popup |
| `RTBackground` | `src/worker/router-registration.ts` | every `*-broker.ts` and `src/worker/` (`router.register`) | worker only, first import of `background.ts` |
| `RTWorkerSettings` | `src/worker/worker-settings.ts` | `*-broker.ts` in `src/posts/`, `src/media/`, `src/visual-search/` | worker only, after `RTPostModel` |
| `RTPostModel` | `src/entries/post-model.ts` (isolated, worker, popup), `src/entries/post-model-main.ts` (MAIN subset) | `src/feeds/`, `src/posts/`, `src/media/`, popup, account broker | worker and popup before brokers and `popup`. isolated at the top of `posts-idle` (not in `posts-boot`, so boot code guards it). MAIN in `posts-main` |
| Shared models `RTMuteModel`, `RTEmbedHosts`, `RTDownloadModel`, `RTRemovalModel`, `RTThreadVisitsModel`, `RTVisualSearchModel`, `RTCommentErgonomicsModel`, `RTRaffleModel`, `RTRedactionModel`, `RTMarkdown`, `RTArchiveQuery`, `RTArchiveView`, `RTReverseSites`, `RTSearchIcons`, `RCSDirectoryModel`, `RCSCore`, `RCSMessageShared`, `RCSGlobalSearchModel` | the same-named module under `src/feeds/`, `src/media/`, `src/posts/`, `src/visual-search/`, `src/chat/` | its UI module and its broker | pure data code, imported into every bundle that needs it. Written before the UI or broker that reads it. `RCSDirectoryModel`, `RCSCore` and `RCSMessageShared` are in both the worker and `isolated-boot`. `RTMuteModel` and `RTEmbedHosts` also in `popup` |
| Brokers `RTRemovalStore`, `RTRemovalBroker`, `RTArchiveMemo`, `RTViewedStore`, `RTViewedBroker`, `RTThreadVisitsStore`, `RTThreadVisitsBroker`, `RTMuteBroker`, `RTMuteMenu`, `RTRafflerBroker`, `RTDownloadBroker`, `RTAccountBroker`, `RTVisualSearchBroker`, `RCSMessageStore`, `RCSMessageAccounts` | `src/posts/`, `src/feeds/`, `src/media/`, `src/accounts/`, `src/visual-search/`, `src/chat/` (`*-broker.ts`, `*-store.ts`) | other brokers (for example `post-broker.ts` reads `RTRemovalBroker`, `RTArchiveMemo`), `post-broker.ts` | worker only, in `background.ts` import order: stores before their broker, `post-broker` after `removal-broker` |
| `RTFeedFilters`, `RTFeedSheet` | `src/feeds/feed-filters.ts`, `src/feeds/feed-sheet.ts` | `src/feeds/` (live filters, content mute, list filters), `src/accounts/account-switcher/`, `src/posts/discovery/`, `src/visual-search/`, `src/chat/chat-filter-rail.ts` | `RTFeedFilters` also in the worker. `RTFeedSheet` in `posts-boot` and in `account-refresh` (injected) |
| `RTPostMenuDOM`, `RTProfileNoticeGuard`, `RTPageScrollbar`, `RTTextSelect`, `RTMobileHomeHeader`, `RTPageArrival`, `RTLiveSubredditFilters` (+`Debug`), `RTVisualLens` | the same-named module (`src/posts/`, `src/feeds/`, `src/core/`, `src/visual-search/visual-search-boot.ts`) | `src/posts/discovery/`, `src/feeds/live-filters/`, `src/feeds/content-mute/`, `src/visual-search/controller/` | isolated, `posts-boot` (`document_start`). Their readers in `posts-idle` run later; `RTPageArrival` readers in other `posts-idle` modules rely on that order |
| `RTNativeRemoval` | `src/entries/native-removal-isolated.ts` (isolated), `src/entries/native-removal-main.ts` (MAIN) | isolated: `src/posts/discovery/`, `own-removal`, account switcher. MAIN: `src/posts/page-bridge/` | `posts-main` (MAIN) and `posts-idle` (isolated). Independent copies per world |
| `RTPublicBrowser` | `src/feeds/public-browser.ts` | `src/posts/page-bridge/` | MAIN only, `posts-main` |
| `RTShareLinks` | `src/posts/share-links-page.ts` | none through the slot (tests) | MAIN only, `posts-main`. Needs `RTPostModel` from `post-model-main` first |
| `RTCommunityIcons`, `RTListFilters`, `RTRecentSearches`, `RTRecentPosts`, `RTSmoothScroll`, `RTCommentErgonomics`, `RTContentMute`, `RTUnreadComments`, `RTThreadRestore`, `RTOwnRemoval`, `RTPostDiscovery`, `RTDiscoveryDebug`, `RTDownloadUI`, `RTVideoOverlay`, `RTVideoControl`, `RTVisualSearch`, `RTReverseSearch`, `RTAccountSwitcher` | the same-named module under `src/feeds/`, `src/posts/`, `src/media/`, `src/visual-search/`, `src/accounts/` | each other (for example `RTPostDiscovery` is read by `src/feeds/subreddit-archive/` and `thread-restore/`) | isolated, `posts-idle` (`document_idle`), in the import order of `src/entries/posts-idle.ts` |
| Style strings `RTContentMuteStyles`, `RTSubredditArchiveStyles`, `RTDownloadMediaStyles`, `RTVisualSearchStyles`, `RTReverseSearchStyles`, `RCSUnifiedStyles`, `RCSUnifiedToolStyles`, `RCSLoadingStyles`, `RCSRefreshStyles` | the `*-styles.ts` file | the feature module that injects the CSS | the same bundle as the feature, imported before it |
| `RTRaffleModel`, `RTRaffle` (+`Instance`), `RTRedaction`, `RTOpenRedaction`, `RTUnapprovedFilter` (+`Instance`) | `src/entries/raffle.ts`, `redaction.ts`, `moderation.ts` and the modules they import | `RTRaffle`: content mute, redaction UI. `RTUnapprovedFilter`: `src/feeds/live-filters/` (with `?.`) | injected on demand by `src/worker/page-tools.ts` into the isolated world, after `posts-idle`, so every reader guards them |
| `RTPopupMutes`, `RTPopupCloseMenus` | `src/popup/popup-mutes.ts`, `src/popup/settings.ts` | `src/popup/` | popup page only |
| `RCSAdapter`, `RCSChatStartup`, `RCSData`, `RCSDirectory`, `RCSMessages` | `src/chat/adapter.ts`, `chat-startup.ts`, `data-client.ts`, `directory-store.ts`, `message-cache-client.ts` | `src/chat/content/`, `src/chat/unified-search/`, `native-labels.ts` | isolated, `isolated-boot` (`document_start`), in the import order of the entry |
| `RCSRoomHeaderActions`, `RCSNativeLabels`, `RCSDatePicker`, `RCSMediaPreview`, `RCSFilterRail`, `RCSUnifiedSearch`, `RCSContent` | `src/chat/` modules with those names (`content/lifecycle.ts` writes `RCSContent`) | `src/chat/content/`, `src/chat/unified-search/`, `src/feeds/`, `src/posts/` (`RCSDatePicker`) | isolated, `chat-idle` (`document_idle`) |
| `RCSChatOwnership`, `RCSChatCacheRead`, `RCSHistoryStore`, `RCSNativeIdentities` | `src/chat/chat-ownership.ts`, `chat-cache-read.ts`, `history-store.ts`, `native-identities.ts` | `page-bridge` in the same bundle | MAIN only, `chat-main` (`document_start`) |

Write-only handles, written for tests and DevTools and not read through the slot: `RTViewedHistory`, `RTSubredditArchive`, `RTSubredditArchiveInstance`, `RTDownloadUIInstance` and the `__rt*Test` flags. `RTThreadRestoreDisabled` is a kill switch read once by `src/posts/thread-restore.ts`. `RTOwnRemovalInstance`, `RTVideoControlInstance` and `RTVisualSearchInstance` are live controllers read by neighbouring features (`src/posts/discovery/`, `src/visual-search/visual-search-boot.ts`).

Audit: `grep -rnoE "(globalThis|window|self)\.(RT|RCS)[A-Za-z0-9]*" src`. Writers are the matches followed by `=`, `Object.assign(globalThis` and `Object.defineProperty(globalThis`.
