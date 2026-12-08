# Visual Search (`infini.wtf`) & Reverse Image Search

> Living spec — edit in place when behavior changes; do not append dated diaries.

- **Updated:** 2026-12-08
- **Files:** `src/visual-search/visual-search-boot.ts`, `src/visual-search/visual-search.ts`, `src/visual-search/controller/`, `src/visual-search/masonry-grid.ts`, `src/visual-search/frame-capture.ts`, `extension/visual-search-model.js`, `extension/visual-search-broker.js`, `src/visual-search/visual-search-styles.ts`, `extension/visual-player.html`, `src/visual-search/visual-player.ts`, `src/visual-search/reverse-search.ts`, `src/visual-search/reverse-sites.ts`, `src/visual-search/search-icons.ts`, `extension/community-icons.js`
- **Tests:** `tests/unit/visual-search-model.test.cjs`, `tests/unit/visual-search-broker.test.cjs`, `tests/dom/visual-search-ui.test.cjs`, `tests/dom/reverse-search.test.cjs`, `tests/dom/community-icons.test.cjs`
- **History Archive:** `docs/archive/visual-search-history.md`

Integrates credential-free visual media search and reverse similarity (`infini.wtf`) into Reddit Search, the header search box, native Media search tiles, and media posts, plus optional Reverse Image Search across 12 external engines.

## 1. Settings & Defaults

| Setting key | Default | Scope / behavior |
|---|---|---|
| `visualSearch` | `false` | Master opt-in. Requests access to `infini.wtf`, `video.infini.wtf`, optional Reddit still hosts, and `i.ytimg.com` (refused leaves off). |
| `visualSearchPostMenu` | `true` | Adds **Find visually similar** to media post `⋯` menus while `visualSearch` is on (replaced by Reverse Search submenu when `reverseImageSearch` is on, which includes it). |
| `visualClick` | `'post'` | Result click: `post` (Open post) · `viewer` (Full-screen viewer) · `inline` (Play clips in grid; images open viewer). Titles always open post. |
| `visualSearchMediaButton` | `false` | 32 px lens icon at `(8, 8)` on image, gallery, video, GIF, and embed posts (omitted on text/link/blurred media). |
| `visualNsfw` | `false` | Default NSFW inclusion on Visual tab. URL includes `rt_vnsfw=1`/`0` only when differing from this default. |
| `reverseImageSearch` | `false` | Master opt-in for external reverse image search (`reverse-search.js`). |
| `reverseEntry` | `'both'` | Reverse search entry points (`both` / menu / lens). |
| `reverseCopyFrame` | `'manual'` | Copy captured video frame (`manual` [legacy `auto` → `manual`] or `off`). |
| `reverseGoogle`, `reverseBing`, `reverseYandex`, `reverseTineye` | `true` | Default-enabled reverse engines. |
| `reverseSaucenao`, `reverseTracemoe`, `reverseCopyseeker`, `reverseAscii2d`, `reverseIqdb`, `reverseAnimetrace`, `reverseImgops`, `reverseFotoforensics` | `false` | Optional reverse engines (12 total; zero face-search sites). |

## 2. Permissions, CSP, Privacy & Safe Parsing

- **Host permissions:** Manifest declares `infini.wtf` and `video.infini.wtf`; enabling Visual Search requests those plus optional still hosts (`i.redd.it`, `preview.redd.it`, `cf.preview.redd.it`, `external-preview.redd.it`, `i.ytimg.com`). Worker checks host permission before every read (`permission-required` if absent).
- **CSP & video streaming:** Reddit `img-src` allows direct `<img src="https://image.infini.wtf/..." referrerpolicy="no-referrer">`. Reddit `media-src` blocks `video.infini.wtf`, so clips stream in web-accessible `visual-player.html` (exposed only on `reddit.com`, validates `https://video.infini.wtf/<id>/original.mp4` + parent origin; posts `hello`, `playing`, `time` 4×/s, `swipe`, `error`). Without `hello` in 2.5 s, falls back to worker-fetched MP4 `blob:` URLs (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `redirect: 'error'`, ≤16 MB, deduped by URL, ≤4 cached URLs / 24 MB, ≤2 fetches/tab).
- **Forbidden filters & NSFW isolation:** `gay` and `trans` are strictly forbidden everywhere (UI, `normalizeFilters()`, storage, URLs, broker). `cacheKey(spec)` encodes `kind|target|nsfw(0/1)|mediaType|time`; turning NSFW off runs `clear-cache({ nsfwOnly: true })`.
- **Credential-free uploads:** Worker omits credentials/referrers. Post stills try page-context read first, falling back to background fetch on permitted still hosts if CORS blocks. Uploads resize ≤1280 px, strip EXIF, re-encode WebP/JPEG via `FileReader` (Firefox cross-context safety), and check `GET /image-queries/<sha256>` before `POST`.
- **Zero HTML sinks & bounded streams:** `parseGridCells()`/`parseSuggestions()` use a single-pass quote-aware scanner (no `innerHTML`/`outerHTML`/`insertAdjacentHTML`). Caps: 2 MB HTML, 10 MB image, 16 MB video; exponential backoff (`rt-visual-backoff-v1`) on 429/503. Reverse tabs open with `noopener,noreferrer`.

## 3. Allowed `infini.wtf` Endpoints

| Purpose | Endpoint | Notes |
|---|---|---|
| Keyword / Subreddit / User / Popular | `GET /search/<slug>.turbo_stream?page=1`, `/search/r/<sub>?format=turbo_stream&page=1`, `/search/u/<user>`, `/popular.turbo_stream?page=1` | Lowercase slug/sub; optional `nsfw=true`, `media_type`, `time` |
| Suggestions | `GET /related_searches?query=…`, `GET /autocomplete?query=…` | Chips & query completions |
| Permalink / Similar | `GET /r/<sub>/comments/<id>/` (`HEAD`→`GET`, 301→`/view/<slug>-<uuid>`), `GET /view/<slug>-<uuid>.turbo_stream?page=1` | `/view/...` ignores filters (hidden in `view` mode; ≤20 items / 2 pages) |
| Upload / Results | `GET /image-queries/<sha256>`, `POST /image-queries`, `GET /search-by-upload/<uuid>.turbo_stream?page=1` | Hash dedup; visibility-aware polling (explains wait after ~8 s) |
| Download / CDN | `GET /download/<uuid>?is_animated=false`, `image.infini.wtf/<uuid>/…`, `video.infini.wtf/<uuid>/original.mp4` | Validated by `safeImageUrl`/`safeSrcset`/`safeVideoUrl`; worker `chrome.downloads.download` |

- **Pagination & classification:** Multi-page `page=1, 2, …` (10 cells/page) via `data-infinite-scroll-url-value` until absent or `204`; appends to shortest `.rt-vs-masonry` column deduplicating UUIDs. Video vs GIF inspects `data-video` attributes (`controls` vs `muted`).
- **Timeouts:** 25 s query / 40 s video / 45 s upload; timed-out/dropped first page retries once quietly behind placeholders before *"infini.wtf is taking too long"* + **Try again**; 429 shows *"infini.wtf asked us to slow down"*; unplayable clip flashes red badge.

The header trigger uses the shared document observer while Visual Search is enabled. Its shadow observer follows the current native search hosts and releases replaced roots.

## 4. Reddit DOM Contracts & UI Surfaces

- **Pre-paint boot (`visual-search-boot.js`, `document_start`):** Mirrors `visualSearch` in `sessionStorage['rt-visual-enabled-v1']`. Sets `html[data-rt-visual-active]` on search routes with `rt_visual=1` (load, `popstate`, `navigation.currententrychange`); CSS suppresses native panes with 6 s `rt-visual-failsafe` until `data-rt-visual-ready`. `RTVisualLens` mounts header lens at `document_start` watching search-host shadow roots (0–1 ms after bar); `visual-search.js` adopts it and handles early clicks.
- **Tab projection:** Inserts `<span role="tab" data-rt-ui="visual-search-slot"><slot name="visual"></slot></span>` into `#search-results-page-tabgroup` Shadow DOM `.tablist` after `media` (`tabShadowObserver`, disconnected off search tabs) projecting `<a id="search-results-page-tab-visual" slot="visual">`. **Excluded** on `/user/<name>/search/`. Keeps non-empty `q` in image/similar/popular modes so **All** tab stays.
- **Grid & parity:** Desktop 3 cols (346.66 px, 16 px gap, 1072 px); phone `<768 px` 2 cols (182 px, 16 px pad/gap, `sw <= vw`). Shimmer placeholders reuse `div.grid.grid-cols-2.xs:grid-cols-3.gap-x-md` (`shimmer-placeholder bg-shimmer rounded-2`, 128/16/40 px). Cards use `object-fit: contain`, 16 px `RTCommunityIcons` (`img.shreddit-subreddit-icon__icon` + community color), 24 px dark Video/GIF icon pill, no bottom count bar or Media link. Header Enter dismisses `#search-dropdown-results-container` (unless suggestion highlighted), shows 2 px `#ff4500` progress bar, prefetches page 1, navigates natively.
- **Entry triggers:** 36 px header lens in `faceplate-search-input[name="q"]` (`trailingContent`); phone Home 40 px sibling inside `#expand-search-button` (`prominent-search`). No duplicate lens in results row when header has one. Post `⋯` menu via `RTPostMenuDOM` (creates `devvit-context-actions` if absent; `holds()` includes open submenus; collapses under *Reddit Tweaks* past 4 rows).
- **Post lens (`visualSearchMediaButton`):** 32 px at `(8, 8)` in first positioned child of `[slot="post-media-container"]` (hover/focus desktop, 90% visible touch; hidden on text/link/blurred). Covers image, gallery, video, GIF, and all embeds (YouTube `i.ytimg.com/vi/<id>/hqdefault.jpg`, Embedly `image`, others resolve Reddit-hosted stills—including `shreddit-player`/`shreddit-player-2` `preview` and compact-card `external-preview.redd.it`—via `/svc/shreddit/partial-feed-post/t3_<id>` with `?fvt=compactView` fallback on Visual tab). Click opens Visual tab (auto-uploads if unindexed, replacing `rt_vpost` entry so Back returns to feed; ⋯ menu keeps explicit *"Upload post image"* / *"Search by title"*).
- **DOM ownership:** `visual-search-boot.js` & `visual-search.js` own `html[data-rt-visual-active|ready]`, `data-rt-visual-restoring|hidden`, `[data-rt-ui="visual-search*"]`, `[data-rt-ui="visual-progress"]`, `[data-rt-visual-menu="item"]`. `live-subreddit-filters.js`, `post-discovery.js`, and `subreddit-archive.js` yield while `html[data-rt-visual-active]` is set.

## 5. Previews, Viewer, Native Media Tab, Galleries & Reverse Search

- **Clip previews (C1–C4):** Desktop hover (Default/Preview): muted after 200 ms, stays on tile buttons, stops on leave. Touch Default/Preview: 600 ms after scroll rests, center-most ≥60% visible plays muted, stays ≥50%. Autoplay: 150 ms. Play-only: manual only. Touch hold (300 ms, still): previews muted while held.
- **Full-screen viewer (S2–S5):** Black overlay (community/title, *Find visually similar*, *Download* [desktop], *Open post*, *Close*, ←/→ keys/buttons/swipes, phone bottom bar + iframe `swipe` events, Esc/swipe-down/backdrop close). Continues clip from tile time (`clickAudio`); *Open post* closes viewer and passes `rt-visual-continue` to `video-control.js`. Also mounts top-right expand button on native Media tab tiles (`packaged-media-json` MP4 ≤720p, title from `data-faceplate-tracking-context`, no Download).
- **Galleries & frames (T19):** `RTDownloadModel.galleryCurrent()` reads `faceplate-carousel[current-aria-live-msg]`, routing slide `n>1` as `rt_vpost=<sub>/<id>/<n>`. `captureFrame(root)` grabs frame when `currentTime > 0.05` (≤960 px JPEG; unseen `crossOrigin="anonymous"` `<video>` for `packaged-media.redd.it` ≤6 s, direct draw for MSE) as `rt_vpost=<sub>/<id>/f<ms_b36>` via tab `sessionStorage` without index lookup.
- **Reverse Image Search (`reverse-search.js`):** 12 engines, offline 48 px data-URL icons (`search-icons.js`, 12 KB, 0 reqs). `publicImage()` enforces HTTPS, strips `i.redd.it` query, converts matching `preview.redd.it` → `i.redd.it`. Frames never auto-upload from post menus; on Visual page, `buildSitesRow` fetches 300 s signed S3 `upload-address` on press and opens via `open-site`. Visual owns shared post lens when both on (delegating to `RTReverseSearch.open`); Reverse owns it alone with scoped mutation rechecks + 1 route repass, 0 scroll scans. The desktop popup and phone sheet close on navigation and release any held frame.
- **Source modules:** Image re-encoding and the native Media tile, continuation, and post still readers live in `src/visual-search/`. Uploads still strip image metadata, and the native reader still stops on HTTP 403 or 429.

The masonry grid owns tile placement, keyboard thumbnail hydration, and viewport observation. Its controller retains navigation and preview actions. Frame capture owns the existing canvas and embed request lifecycle with the same message origin and source requirements.

## 6. Lifecycle & Transition Matrix

| Case | Scenario | Invariant |
|---|---|---|
| T1 | Direct load `rt_visual=1` | Boot sets `data-rt-visual-active`; hides `<main>` children (`hidden` + `data-rt-visual-hidden`), mounts `.rt-vs-host`, marks `data-rt-visual-ready`, emits guarded `reddit:route`. |
| T2 / T4 | Tile → post / Forward | `startDeparture()` parks results + scroll anchor, holds `.rt-vs-host` until `<main>` swap or `shreddit-post[view-context="CommentsPage"]` (6 s cap). |
| T3 | Back → Visual | `adoptPark()` reuses DOM (≤120 tiles) or rebuilds from data (0 refetch); restores tile offset/`scrollY` (cancels on user input); Back video restore retries to 500 ms backoff (10 s cap). |
| T5 / T6 | `Media` ↔ `Visual` / other tabs | `Media` ↔ `Visual` swaps in 0 ms; `Visual` → `Posts`/`All`/`Comments` holds departure until `<main>` swap. |
| T11 / T12 | Filters / operators | Replaces URL cleanly; strips unsupported Reddit operators (`subreddit:`, `author:`, `flair:`, `site:`, etc.) with notice + *"Search all of Reddit"*. |
| T16 | Opt-out (`visualSearch: false`) | `teardownActive()` restores `<main>`, removes tab/slot/progress/triggers/menus, revokes `blob:` URLs, clears parks/cache, drops waiters, blocks cache refill. |
| T17 | Open from non-search feed | `holdForOutgoingPage()` leaves feed untouched until `<main>` swap or search DOM (8 s cap), preserving feed `scrollY` on Back. |
| T18 | Leave mid-search/upload | `cancelSearch()` bumps generation & stops polling; loading parks restart on return; uploads scoped to origin URL; `commitUploadUuid()` no-ops off Visual. |

## 7. Performance, Memory & Honest Limits

- **Post controls:** The overflow menu and lens share one post scan on enable or availability changes. Routine route refreshes update the tabs and header, and the shared document observer processes new or changed post cards. Visual Search and Reverse Image Search release their respective filtered subscriptions on disable. Visual Search retains the scoped native-tab shadow observer.
- **Bounds & virtualization:** Active gallery caps at **50 pages / 2,000 results**. Thumbnails, community icons, and button icons mount within **±800 px** of viewport (or keyboard focus) and release outside (active player kept until stopped). `parks`: ≤6 views / 15 min (live DOM ≤120 tiles), ≤4 saved seeds, ≤8 upload previews. Worker cache: **30 replies / 2 MiB** LRU; ≤3 concurrent reads + ≤6 waiters (10 s TTL). Viewer close avoids full-doc recalc. Play-only/hover-only attach no viewport observer.
- **Honest limits:** `infini.wtf` indexes Reddit-hosted media only (no Embedded filter). `/view/...` ignores filters. Pictureless non-YouTube/non-Embedly embeds fall back to `/svc/shreddit/partial-feed-post/t3_<id>?fvt=compactView` (140×105 `external-preview.redd.it` thumbnail; restricted to Reddit image hosts, no legacy `.json`). Unverified live: uploads to `infini.wtf`, Firefox, physical phones (Chromium mobile emulator scales cross-origin iframes `1/2.625`), hardware long-press, pasting copied frames externally.
