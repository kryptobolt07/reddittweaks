# Visual Search Spec (`infini.wtf`)

Updated: 2026-12-06

## Overview & Opt-In Contract

Visual Search integrates credential-free visual media search and reverse image similarity from `infini.wtf` directly into Reddit Search, the header search box, and Reddit media posts.

- **Off by default:** `visualSearch: false` in `RTPostModel.SETTINGS_DEFAULTS`. `visualSearchPostMenu: true` controls the post overflow (`⋯`) item only while `visualSearch` is enabled.
- **Host permissions.** The manifest declares infini.wtf for searches and video.infini.wtf for video reads. Turning on Visual search asks for access to these hosts plus the optional Reddit still-image hosts and YouTube’s thumbnail host. The background checks permission for the host it is about to read. Result images load directly from image.infini.wtf.
- **Pre-paint session gate:** `extension/visual-search.js` mirrors `visualSearch` into `sessionStorage['rt-visual-enabled-v1']`. `extension/visual-search-boot.js` runs at `document_start` and sets `html[data-rt-visual-active]` only when `rt-visual-enabled-v1 === '1'` and the URL is a search route with `rt_visual=1` (on initial load, `popstate`, and `navigation.currententrychange`). `extension/visual-search.css` suppresses native Reddit search panes under `html[data-rt-visual-active]` with a 6s `rt-visual-failsafe` reveal animation if the controller does not mark `data-rt-visual-ready`.

## Measured Reddit Baselines & CSP (Desktop & Phone, 2026-11-24)

Measured read-only on signed-in `https://www.reddit.com/search/?q=ice+cream&type=media` (Chrome Dev 160):

- **Content Security Policy:**
  - `img-src 'self' data: blob: https:` permits direct `<img src="https://image.infini.wtf/..." referrerpolicy="no-referrer">` without proxying.
  - `media-src 'self' blob: data: *.redd.it www.redditstatic.com cf.redditstatic.com matrix.redditspace.com` **blocks** direct `<video src="https://video.infini.wtf/...">`, while permitting `blob:` URLs. `visual-search-broker.js` fetches bounded MP4 previews (`<= 16 MB`) with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, and `redirect: 'error'`, returning base64 to the page to create a single active `blob:` object URL at a time.
- **Desktop (`1440×900`):**
  - `#search-results-page-tabgroup` is a `faceplate-tabgroup` whose shared Shadow DOM contains `<div class="container"><div class="tablist" role="tablist"><span role="tab"><slot name="...">` wrappers; tabs are `40px` tall pills (`14px`, weight `600`, `border-radius: 999px`) styled with `faceplate-tab-selected` and inline `background-color: var(--color-secondary-background-selected)`.
  - Because `visual-search.js` runs in an isolated content-script world, setting `tg.pageNames` expandos does not update Reddit's Lit component. Instead, `visual-search.js` projects `<a id="search-results-page-tab-visual" slot="visual">` by inserting `<span role="tab" data-rt-ui="visual-search-slot"><slot name="visual"></slot></span>` directly inside `tg.shadowRoot`'s `.tablist` after the `media` wrapper and keeping it guarded by `tabShadowObserver`.
  - `[slot="filters"]` sits at `y: 120, h: 40`; desktop media grid is 3 columns (`346.66px` columns, `16px` gap inside `1072px` container at `x: 313`).
  - Clicking another search tab (`Posts`) replaces `<main>` (`sameMain: false`).
- **Phone (`412×915`):**
  - `vw: 412, sw: 412` (zero horizontal overflow required).
  - 2-column grid (`182px` tiles, `16px` horizontal padding and `16px` gap: `16 + 182 + 16 + 182 + 16 = 412`).
  - Mobile filters sit above `<main>` (`filter-drawer` rail, `y: 120, h: 40`); header `<faceplate-search-input name="q">` inside `reddit-search-small` / `reddit-search-large` / `prominent-search` exposes slot `trailingContent` inside Shadow DOM (with light-DOM trailing fallback).

## Allowed `infini.wtf` Endpoints & Provider Limits

`extension/visual-search-model.js` and `extension/visual-search-broker.js` call **only** these verified endpoints:

| Purpose | Endpoint | Notes |
|---|---|---|
| Keyword search | `GET /search/<query-slug>.turbo_stream?page=1` | Hyphenated lowercase slug (`slugifyQuery`); optional `nsfw=true`, `media_type`, `time` |
| Subreddit media | `GET /search/r/<subreddit>?format=turbo_stream&page=1` | Lowercase subreddit name (`r/pixelart` works; mixed case can redirect) |
| User media | `GET /search/u/<username>` | HTML/Turbo Stream grid cells |
| Popular media | `GET /popular.turbo_stream?page=1` | Landing / empty-query popular feed |
| Related searches | `GET /related_searches?query=<text>` | Suggestion chips |
| Autocomplete | `GET /autocomplete?query=<text>` | Query suggestions |
| Permalink lookup | `GET /r/<subreddit>/comments/<postId>/` | Lowercase `<subreddit>`; `HEAD` first, fallback bounded `GET`; resolves 301 to `/view/<slug>-<uuid>` |
| Similar items | `GET /view/<slug>-<uuid>.turbo_stream?page=1` | Provider ignores `nsfw` / `media_type` / `time` filters on `/view/...` |
| Check upload hash | `GET /image-queries/<sha256>` | Checked before upload to avoid redundant POST |
| Upload image | `POST /image-queries` | Multipart `image` + `image_hash` (EXIF stripped via canvas resize first) |
| Upload results | `GET /search-by-upload/<uuid>.turbo_stream?page=1` | Optional `nsfw=true`, `media_type`, `time` |
| Download media | `GET /download/<uuid>?is_animated=false` | Dispatched via worker `chrome.downloads.download` |
| Image CDN | `https://image.infini.wtf/<uuid>/<width>/<quality>/original.webp` / `thumbnail.webp` | Validated by `safeImageUrl` / `safeSrcset` |
| Video CDN | `https://video.infini.wtf/<uuid>/original.mp4` | Validated by `safeVideoUrl`, worker-fetched into `blob:` URL |

### Pagination, Video vs GIF Distinction & Limits

- **Multi-page pagination:** With a standard browser `User-Agent`, `infini.wtf` returns `page=1, 2, 3, ...` (`10` cells per page) along with `data-infinite-scroll-url-value` triggers (`/view/<slug>-<uuid>` returns up to `20` items across `page=1, 2`), ending cleanly when no next trigger or `204 No Content` arrives. New pages append directly to the shortest `.rt-vs-masonry` columns (`IntersectionObserver` sentinel + `Load more` fallback), deduplicating UUIDs without disturbing existing cards.
- **Video vs GIF classification:** `infini.wtf` sets `is_animated=true` in `data-download-url` on both GIFs and videos; `visual-search-model.js` inspects `data-video` `attributes` (`controls` vs `muted`) and `visual-search-broker.js` enforces strict `videos` vs `gifs` separation.
- **Variable aspect-ratio masonry & icons:** Cards read `data-lg-size` / CSS `aspect-ratio` (with `img.onload` fallback), use `object-fit: contain` so images are never clipped, and display 16×16 community avatars resolved through `RTCommunityIcons` (`peek` / `get`).
- **1:1 Controls & Search Bar parity:** Filter buttons (`.rt-vs-controls .rt-search-inline-filter`) stay transparent at rest and highlight only on hover or selection, reusing Reddit's `nsfw-fill-12` styling for `NSFW`. Submitting via header Enter dismisses `#search-dropdown-results-container` (unless a keyboard-highlighted suggestion row is selected), starts a fixed 2px top `#ff4500` progress bar, prefetches page 1, and navigates via native router links.
- **`/view/...` filters & unindexed posts:** `/view/<slug>-<uuid>.turbo_stream` ignores `media_type`, `time`, and `nsfw`, so filters are hidden in `view` mode. Unindexed Reddit posts show the post thumbnail and explicit 1-click **"Upload post image to search visually"** and **"Search by title instead"** actions without automatic media uploads.

## NSFW, Privacy & Safe Parsing Contract

- **Strictly forbidden filters:** `gay` and `trans` are never rendered in UI, accepted by `normalizeFilters()`, stored in settings/history, or emitted in any URL or broker request.
- **NSFW off by default:** `nsfw` defaults to `false` on every search unless `rt_vnsfw=1` is explicitly present on the current search URL. Omitted/`false` omits `nsfw` from `infini.wtf` URLs; turning `nsfw` off fires `clear-cache({ nsfwOnly: true })` so `|1|` cached results are purged immediately.
- **Cache isolation:** `cacheKey(spec)` encodes `kind|target|nsfw(0/1)|mediaType|time` so safe and `nsfw=true` result sets never bleed across modes.
- **Credential-free, re-encoded uploads.** Worker fetches omit credentials and referrers. Manifest V3 content scripts follow page CORS, so when that blocks a post’s still, the background reads a bounded image from an approved host and returns it for local processing. Clipboard, file, and post images are resized to at most 1280 px and re-encoded as WebP or JPEG before hashing and upload. `FileReader` reads the encoded canvas output without calling typed-array methods on a Firefox cross-context buffer. [MDN content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts), [Mozilla bug 1868675](https://bugzilla.mozilla.org/show_bug.cgi?id=1868675)
- **Zero HTML sinks & bounded streams:** `parseGridCells()` and `parseSuggestions()` in `visual-search-model.js` use a linear quote-aware tag scanner without DOM HTML injection (`innerHTML`/`outerHTML`/`insertAdjacentHTML` are never used). Worker streams enforce byte limits (`2 MB` HTML, `10 MB` image, `16 MB` video) and exponential backoff (`rt-visual-backoff-v1`) on 429/503 responses.

## Lifecycle & Transition Matrix (T1–T16)

| Case | Scenario | Controller Behavior & Invariants |
|---|---|---|
| T1 | Initial load with `rt_visual=1` | `visual-search-boot.js` sets `html[data-rt-visual-active]` at `document_start`; controller hides native `<main>` children via `suppressNativeInMain()` (`hidden` + `data-rt-visual-hidden`), mounts `.rt-vs-host` (`[data-rt-ui="visual-search"]`), marks `data-rt-visual-ready`, then dispatches `reddit:route` cleanly under `dispatchingRoute` guard. |
| T2 | Click Visual result tile -> Reddit post | `startDeparture({ clickedUuid, clickedOffset, expectPost: true })` saves results and the scroll anchor in `parks` and holds `.rt-vs-host` and native suppression on the outgoing `<main>` until Reddit replaces `<main>` or inserts `shreddit-post[view-context="CommentsPage"]` (with a 6-second timeout). The opened post scrolls to the top unless the reader intervenes. |
| T3 | Browser Back from Reddit post -> Visual | When search DOM arrives, `adoptPark()` reuses a small parked gallery or rebuilds a larger one from its saved results, both with zero refetch. `restoreScrollAfterReturn()` restores the clicked tile offset or saved `scrollY` and cancels on `wheel`, `touchstart`, `pointerdown`, or `keydown`. |
| T4 | Browser Forward back to post | Re-enters the outgoing departure hold with results and their scroll anchor saved in `parks`. |
| T5 | Native `Media` <-> `Visual` tab switch & Back | Clicking `Visual` strips `cId`/`iId`, sets `rt_visual=1`, calls `history.pushState` + pops/syncs natively without full page reload. Clicking native `Media` (or Back to `baseNativeUrl`) saves Visual park, unmounts `.rt-vs-host`, and immediately restores `hiddenNodes` (0ms swap, no 6s hold). |
| T6 | Switch from `Visual` -> `Posts` / `All` / `Comments` | Clicking any non-Media native tab calls `startDeparture()`, holding Visual visible until Reddit replaces `<main>`, eliminating native empty/error flashes mid-transition. |
| T7 | Header camera trigger (`reddit-search-large`/`small`/`prominent-search`) | Injects 1 button (`[data-rt-ui="visual-search-trigger"]`) into `trailingContent` slot (or trailing container). Opens desktop popover or phone `RTFeedSheet` with File pick, Clipboard paste, Drag & drop, and Popular feed launch. |
| T8 | Post `⋯` `"Find visually similar"` | `RTPostMenuDOM` synchronizes `"Find visually similar"` on media posts into inline menus and native phone `r-post-menu-sheet`, routing to `?q=&rt_visual=1&rt_vpost=<sub>/<id>`. |
| T9 | Unindexed Reddit post lookup | Shows seed card with post thumbnail + explicit upload button & title-search fallback (zero automatic Reddit image upload). |
| T10 | Image upload hash hit vs new upload | Checks `GET /image-queries/<sha256>` first; only POSTs when unindexed, then polls with visibility-aware interval (paused while tab hidden). |
| T11 | Filter changes (`media_type`, `time`, `nsfw`) | Replaces Visual query URL cleanly; safe -> NSFW keeps safe cache separate; NSFW -> safe calls `clear-cache({ nsfwOnly: true })`. |
| T12 | Query operator stripping | Strips `subreddit:`, `r/`, `author:`, `u/`, `flair:`, `nsfw:`, `self:`, `spoiler:`, `type:`, `site:`, `url:`, `title:`, `selftext:`, `body:` and shows honest notice banner with 1-click "Search all of Reddit". |
| T13 | Video preview under Reddit CSP | The extension’s video frame streams the clip. The MP4 fallback shares each request by URL, caches at most four object URLs within 24 MB, and stops out-of-view previews. |
| T14 | Phone viewport & bottom sheets | Media/Time filters and header upload menu open via `RTFeedSheet` on `< 768px` viewports; `.rt-vs-masonry` uses 2 columns with `16px` horizontal padding/gap and zero horizontal overflow (`scrollWidth <= innerWidth`). |
| T15 | Extension coexistence | `live-subreddit-filters.js`, `post-discovery.js`, and `subreddit-archive.js` yield when `html[data-rt-visual-active]` or `[data-rt-ui="visual-search"]` is active. `visual-search.js` re-emits `reddit:route` only after mount/teardown changes. |
| T16 | Opt-out | Setting `visualSearch: false` runs `teardownActive()`, restores hidden native `<main>` nodes, removes `.rt-vs-progress` and `[data-rt-ui="visual-search-slot"]`, restores `faceplate-tabgroup` tabs/Shadow DOM selection attributes, removes injected header/menu items, revokes `blob:` URLs, clears parks and worker cache. |

## DOM Ownership Audit

- `html[data-rt-visual-active]`, `html[data-rt-visual-ready]`, `data-rt-visual-restoring`, `data-rt-visual-hidden`: owned exclusively by `visual-search-boot.js` & `visual-search.js`.
- `[data-rt-ui="visual-search"]` (`.rt-vs-host`), `[data-rt-ui="visual-progress"]`, `[data-rt-ui="visual-search-tab"]` (`#search-results-page-tab-visual`), `[data-rt-ui="visual-search-slot"]` (inside `#search-results-page-tabgroup` Shadow DOM), `[data-rt-ui="visual-search-trigger"]`, `[data-rt-ui="visual-search-popover"]`, `[data-rt-ui="visual-search-lightbox"]`, `[data-rt-visual-menu="item"]`: owned exclusively by `visual-search.js` (ignoring mutations inside `[data-rt-ui]` and `RTPostMenuDOM.onlyMenuChanges`).
- `parks` saves up to six views for 15 minutes and keeps live markup only for galleries of up to 120 tiles. Larger galleries save their result data and scroll anchor. Opt-out clears all parks.

## Cleanup pass (2026-11-24)

User report: the tile overlay ("▶ VIDEO" and a "Similar" text button) was messy, community icons didn't load properly, the placeholders weren't Reddit's, *Search by image* needed better naming, **All** disappeared after an image search, the bottom bar linking to the Media tab should go, phones needed a better way to reach the media options (including *Preview the one I stop on*), posts opened from results ignored *Post opened directly*, and hover previews were unreliable.

### Measured on Reddit's Media tab (signed in, Chrome Dev, 1440 px and 412 px)

| Part | Reddit | Visual tab now |
|---|---|---|
| Placeholder row | `div.grid.grid-cols-2.xs:grid-cols-3.gap-x-md`; per column `shimmer-placeholder bg-shimmer rounded-2` blocks of 128, 16 and 40 px with 4 px gaps, `rgba(0,0,0,.03)`, no animation; 3 columns (347 px) desktop, 2 (182–198 px) phone | Same classes and sizes (live: 347 × 128 px desktop, 182 × 128 px phone, same colour, radius and gap), also as the load-more row |
| Community row | `mt-2xs`, 16 px `shreddit-subreddit-icon__icon`, label 14/21 px 600 `rgb(92,108,116)` | Same markup and classes; live 14/21 px 600 `rgb(92,108,116)`, icons 16 px |
| Community icon | Hover card marks the real icon `img.shreddit-subreddit-icon__icon`; old `b.thumbs.redditmedia.com` icons are transparent and drawn over the community colour (`background:#AF6401`); no icon = `community-fill` glyph in that colour | `community-icons.js` reads the marked icon and its colour (never a flair emoji), keeps colours for the session; live 10/10 icons loaded with their colours |
| Title | `text-sm font-semibold mt-2xs text-neutral-content-strong line-clamp-2` | Same (live 14/20 px 600) |
| Tile badge | `button-media` pill, top right (gallery count `1/4`) | One symbol in a 24 px dark pill: play mark (video) or GIF mark; `aria-label` Video / GIF |
| Tabs with an empty `q` | Reddit drops **All** | Image, similar and popular searches keep the search's `q` (the `rt_v*` mode still decides the results), so **All** stays (live: `all` present in similar mode) |

### Behaviour

| | Case | Expected |
|---|---|---|
| C1 | Mouse over a clip tile (videoStart / gifStart *Default* or *Preview*) | Plays muted after 200 ms; moving onto the tile's buttons keeps it; leaving the tile stops it; each clip is fetched once even when hovered twice |
| C2 | Touch, *Default* or *Preview the one I stop on* | Once scrolling rests 600 ms, the clip ≥ 60 % on screen nearest the middle plays muted; it keeps playing while ≥ 50 % visible; one at a time |
| C3 | *Autoplay* | Same pick after 150 ms, any pointer |
| C4 | *Only when I press Play* | Nothing starts by itself; the lightbox or the ⋯ sheet's *Play preview here* still play |
| C5 | Touch ⋯ beside the community | Bottom sheet: Play preview here (clips only), Find visually similar, View larger, Download, Open post |
| C6 | Open a result | `video-control.js` treats the opened post as *Post opened directly* (live: *Stay paused* held it at 0:00; *Play muted* played it) |
| C7 | Grid end | No count bar or Media tab link: a 1 px sentinel loads the next page, Reddit's placeholder row while loading, *Couldn't load more results · Try again* on failure |
| C8 | Image search entry | Chip *Search with image* (*Change image* during an image search). Popover *Search with an image*: drop zone, Upload a file, Paste image (⌘V / Ctrl+V hint), Browse popular, and a note that images are resized and stripped of metadata. Phone sheet: Choose a photo, Paste copied image, Browse popular. The image-search banner reads *Your image* with *Remove image* (back to the words searched for, or popular) |

Verification: `tests/visual-search-ui.test.cjs` (placeholder markup, icon-only badges and buttons, quiet load-more, `q` kept, hover/stop-on/autoplay/Play-only previews with one fetch per clip, the ⋯ sheet, community colours) and `tests/community-icons.test.cjs` (marked icon, glyph, colour). Live desktop and phone: `artifacts/research/verify/visual-search/after.mjs` (values above). Not verified live: uploads (no image was sent to infini.wtf), Firefox, and the phone tab row (at 412 px Reddit scrolls a fifth selected tab into view, so **All** slides under the left arrow, as it does for Comments).

## Second pass: streaming, viewer, hand-off and phones (2026-11-24)

User report: hover previews failed on some results (r/LivestreamFail clips for *hi*); no seamless carry-over into full screen or the post, and the toggles weren't followed; timeouts weren't handled; Android had no clear playback policy, and the full-screen overlay stayed open after *Open Reddit post*; the full-screen viewer looked basic and was hidden in the ⋯ menu on Android; the image-search button should be just a mark (better designed), and it was missing from the phone Home search bar; requests for an embedded-media filter and a click-behaviour option; a play mark on Reddit's own embed thumbnails; the permission prompt didn't always appear and the description was too tall.

### Findings

- The failing clips parsed fine (10/10 tiles of *hi* · Videos page 2 had video URLs) but were 9.5–13 MB. Each preview downloaded the whole MP4 in the worker, then base64 over messaging (~ +33 %), before the first frame, and anything over 16 MB failed. Reddit's `media-src` blocks `video.infini.wtf`, but `frame-src` rules don't apply to the extension's own web-accessible page.
- infini.wtf only indexes Reddit-hosted media (`i.redd.it`, `v.redd.it`, galleries; checked against Arctic Shift post data for *trailer*, *twitch clip* and *youtube*). There are no YouTube/Twitch embeds to filter, so Visual gets no *Embedded* filter; Reddit's feed Post type filter already has *Embedded media*.
- Phone Home's `prominent-search` is one large *Search Reddit* button (`#expand-search-button`, 374 × 48 px) with no input until it opens, so the header trigger never attached there.
- The broker never reported missing site access, and the popup switch never asked for it.

### Design

| | Case | Expected |
|---|---|---|
| S1 | Any clip preview, viewer clip | Streams in `visual-player.html` (web-accessible on reddit.com only; validates `https://video.infini.wtf/<id>/original.mp4` and the parent origin; talks only to its parent). Commands in, state out (`hello`, `playing`, `time` 4×/s, `error`). If no `hello` arrives within 2.5 s, later clips use the old bounded `blob:` download |
| S2 | Expand / click choice *Open in full-screen viewer* | Black full-screen viewer: community and title top left; *Find visually similar*, *Download* (desktop), *Open post*, *Close* top right; ← / → buttons, keys and swipes move through the results; swipe down, Esc or the backdrop close it. A clip continues from the tile's moment, with controls; sound follows *Media click audio* (`clickAudio`) |
| S3 | *Open post* (viewer, ⋯ sheet) or a click on a playing tile | The viewer closes, then the clip's moment goes to `video-control.js` (`rt-visual-continue`), and *Seamless post transition* decides (Keep time / From start / Reddit Default). Sound: viewer keeps its own; media click follows `clickAudio`; title follows `cardClickAudio` |
| S4 | Popup *Clicking a result* (`visualClick`) | *Open the post* (default) · *Open in full-screen viewer* · *Play clips in the grid* (images open the viewer). Titles always open the post |
| S5 | Touch | Expand sits on the media (bottom right, 32 px); Find similar, Download, Open post and Play preview here stay in the ⋯ sheet; playback still follows the start choices (C2–C4) |
| S6 | Image search entry | A 36 px icon-only button with a lens mark (viewfinder corners around a lens), also used in the header. Phone Home: a 40 px button inside the right end of *Search Reddit*, a sibling of Reddit's button |
| S7 | Slow or failed answers | Each page request has a ceiling (query 25 s, video 40 s, upload 45 s…) above the broker's own fetch timeouts; a timed-out or dropped first page retries once quietly behind the placeholders, then says *infini.wtf is taking too long* with *Try again*; rate limits say *infini.wtf asked us to slow down*. A clip that can't play turns its badge red briefly |
| S8 | Turning Visual search on | The popup asks for `infini.wtf` / `video.infini.wtf` access (the browser prompts only if it is withheld); refused leaves it off with a note. The broker answers `permission-required` when access is missing. Description shortened to one line |

### Verification

Unit: `tests/visual-search-ui.test.cjs` (frame URL and parameters, foreign messages ignored, viewer continues from the preview time, ← / →, *Open post* closes and hands over, *Play here*, frame fallback to download, lens button, phone Home trigger, timeout retry and message), `tests/video-control.test.cjs` (hand-off under Keep time / From start / Reddit Default; embed play mark), `tests/tweaks-popup.test.cjs` (access asked on, refused stays off).

Live, signed in (`artifacts/research/verify/visual-search/after2.mjs`): desktop *hi* · Videos: hover → playing in 1.15 s through the frame (no download), viewer opened with the clip continuing, ← / → over 10 results, *Open post* closed the viewer and the post's video played on from 2.4 s (7.5 s six seconds later). Phone: Home lens at 349, 60 (40 × 40) inside the search bar; expand visible on every clip tile; viewer 412 × 915; *Open post* closed it. r/videos with Embeds *Preview*: the mark showed on every YouTube still that had loaded.

Not verified: in Chromium's phone emulation every cross-site frame (the player, and an ordinary YouTube frame alike) is laid out at 1/2.625 of its size, an emulator issue, so clip sizing on phones was not checked on a real device; Firefox; the browser's permission prompt itself (unit only); image uploads.

### Lens on Reddit's own media (separate toggle, 2026-11-24)

User request: a visual search option on ordinary image, video and GIF posts, using the thumbnail for videos and GIFs, as its own toggle.

| | Case | Expected |
|---|---|---|
| L1 | Popup *Lens on images and videos* (`visualSearchMediaButton`, off by default, under Visual search) | Off: no lens anywhere. On: a 32 px lens button at 8, 8 inside the first (positioned) child of `[slot="post-media-container"]` on image, gallery, video and GIF posts. None on text and link posts, or blurred (NSFW/spoiler) media; removed when blurred or turned off |
| L2 | Mouse / touch | Hidden until the media is hovered (or focused); always shown at 90 % on touch |
| L3 | Click / tap | Never opens the post. Searches with that picture: the post's image (first gallery image), or the thumbnail (player poster) of a video or GIF. Goes to the Visual tab for the post: if infini.wtf has indexed it, its similar results; if not, the picture is uploaded (resized, metadata stripped) as an image search, without the extra *Upload post image* step the ⋯ menu asks for |

Measured live (r/popular, desktop 1440 px and phone 412 px): the media slot's first child is `div` with `position: relative` on image, gallery and video posts; lenses appeared on video, gallery and image posts and not on text posts; the lens is topmost at 8, 8; clicks opened `/search/?type=media&rt_visual=1&rt_vpost=<sub>/<id>` and not the post. The probe left the page right after the click, so the not-indexed upload was checked by unit test only (`tests/visual-search-ui.test.cjs`).

### Header lens timing (2026-11-24)

User report: the lens appeared a moment after the search bar on first load. Measured live (bar visible → lens visible): desktop +75 to +365 ms, phone +550 to +565 ms, because the lens was drawn by `visual-search.js` (document_idle) after its settings round trip, and Reddit renders the input inside the search host's shadow root, which the document observer cannot see. Now `visual-search-boot.js` (document_start) draws it (`RTVisualLens`): from the tab's session flag, or on a tab's first page from its own early settings request; it watches the document and each search host's shadow root and checks inside the observer callback (before paint). `visual-search.js` reuses the same button and answers a click made before it was ready. Live after: desktop 0 ms, phone 0–1 ms after the bar (Home, community, Home again). Unit: "the header lens is drawn at document start, before visual-search.js has its settings".

## Everyday polish (2026-11-25)

User report: a Visual tab inside profile search, no way to move between results in the phone viewer, no viewer on Reddit's Media tab, a second lens in the results row, "Could not read the Reddit image directly", no lens on embedded media, and Back after the post lens moving forward again.

### Findings (signed-in Chrome Dev, 412 px phone)

- Profile search (`/user/<name>/search/`) is drawn by profile discovery with the id `search-results-page-tabgroup`, so the Visual tab was injected there (tabs measured: Posts, Media, Visual, Comments).
- The viewer hid its side arrows on phones and relied on swipes on the stage, but a clip plays in the player frame, which receives every touch over it.
- Reddit's Media tab tiles carry `packaged-media-json` with direct MP4s on `packaged-media.redd.it` (220p to 1080p). The page's CSP allows them, so a plain `<video>` plays them in the page. Most tiles are one `<a>` around everything; the title is in the tile's `data-faceplate-tracking-context` (`post.title`).
- Reddit’s image hosts (`i.redd.it`, `preview.redd.it`, `external-preview.redd.it`) returned `Access-Control-Allow-Origin: https://www.reddit.com` in the 2026-11-25 curl checks. A read from another page origin needs a background read with host permission.
- The post lens opens `rt_vpost`; for an unindexed post the upload then pushed the results URL, so Back landed on `rt_vpost`, which uploaded and pushed forward again.

### Behaviour

- No Visual tab on profile search scopes; an image search started there goes to the global Visual tab.
- Viewer on phones: a bottom bar with Previous, the count and Next; the player frame reports horizontal swipes (`swipe` message: `next`, `previous`, `down` closes). Near the end of what is loaded, the grid's next page loads too.
- Reddit's Media tab: a full-screen button on each tile (top right; on hover with a mouse, always on touch) opens the same viewer. Clips play Reddit's MP4 (tallest up to 720p) from the tile's moment; the tile behind the viewer scrolls into place so Reddit keeps loading and Close returns there. *Find visually similar* searches with the post's picture; Download is hidden for these.
- Touch: pressing and holding a clip in the Visual grid (300 ms, finger still) previews it muted while held; lifting stops it and is not a tap. A clip already previewing keeps playing.
- The results row has no upload lens when the search bar has one.
- Post pictures use a page-context read first and fall back to the background when a permitted still host requires it. The Visual controller uses the single-message form of `runtime.sendMessage` for background requests. [MDN runtime.sendMessage](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/runtime/sendMessage)
- The lens also appears on embedded media; it searches with the embed's still (Reddit's `external-preview.redd.it` copy first, then the provider's).
- An image search from a post replaces that post's entry (`rt_vpost`) instead of pushing; Back returns to the feed at the same position.
- While infini.wtf analyses a new picture, the header says so, and after about 8 s the wait is explained (it can take up to half a minute).

### Verification

- Live (phone, 412 px): profile search tabs Posts, Media, Comments; 14/14 Media tab tiles got the button; the viewer played `m2-res_720p.mp4` from 3.4 s, moved to 2 / 14 with the bar, and closed; the Visual row had no second lens; lens → Visual search → Back returned to `/r/aww/` at the same scroll position (1187 px).
- Unit: profile scope, phone bar and frame swipes, hold preview, `rt_vpost` replace, embed stills, Media tab viewer.
- Not verified: press-and-hold on a real touch screen (Playwright has no long-press without raw CDP), Firefox, the browser's permission prompt for the image hosts.

### Embed lens follow-up (2026-11-25)

The lens appeared only on embed posts whose player had already drawn (4 of 12 on r/videos): players render lazily inside the embed's shadow root, which the page observer can't see. Every `shreddit-embed` carries its player address in its `html` attribute from the start, so YouTube's still is derived from the video id (`i.ytimg.com/vi/<id>/hqdefault.jpg`, CORS `*`), and embedly widgets give theirs in an `image` parameter. Lens placement is also re-checked when scrolling rests. Live after: 24 of 24 embed posts on r/videos (phone).

### Every embed provider, and two new options (2026-11-25)

- Embeds whose player address gives no still (any provider but YouTube and embedly widgets) now get the lens and the ⋯ *Find visually similar* item too. On the Visual tab, when the page gave no picture or only the provider's copy, the still comes from the post's own Reddit data (`/comments/<id>.json`, then its feed partial): Reddit's `external-preview.redd.it` copy, which a Reddit page can read. A provider's copy can't be read from a Reddit page (measured: Streamable's CDN), so it is only used when Reddit has none. Live: a Streamable post on r/LivestreamFail searched with Reddit's copy and went on to "Finding images that look like yours…".
- **NSFW results by default** (popup, off by default): with it on, the Visual tab starts with NSFW included. A Visual URL names NSFW only when it differs from the reader's default (`rt_vnsfw=1` or `rt_vnsfw=0`), so the tab, the lens, the ⋯ item and image search all follow it.

### Back, galleries and cancelling (2026-12-02)

- **Finding.** On a push from a feed, `sync()` mounted the results into the outgoing `<main>`. Live on Home: the document went from 18,344 to 901 px and `scrollY` from 5,592 to 1, 88 ms after the click; Reddit (`history.scrollRestoration = manual`) remembered 1. `waitingForReplacedMain` only covered Back and Forward.
- **T17 Open from a page that isn't search.** `holdForOutgoingPage()`: the page last seen on a non-search address is left untouched (no mount, no `data-rt-visual-active`) until Reddit replaces `<main>` or search DOM arrives, 8 s at most. Live after: 5,592 → Visual → Back 5,592, the post at the same offset, also when going Back at 250 ms, 1.5 s and 7 s.
- **T18 Leave before it finishes.** Every way out of Visual calls `cancelSearch()` (new generation, polling stopped); parked views that were still loading start again when returned to. An upload started on another page belongs to that address: leaving it or closing the panel drops the answer. `commitUploadUuid()` and the resumed poll do nothing off a Visual address.
- **T19 Gallery.** `RTDownloadModel.galleryCurrent()` reads the page Reddit's carousel announces (`faceplate-carousel[current-aria-live-msg]`, "Item 2 of 9"), then page visibility. Any image after the first is `rt_vpost=<sub>/<id>/<n>` and is searched with that picture, since the index knows a post by one picture. The ⋯ item still asks before uploading.

### Current frame, and reverse image search (2026-12-02)

- **Frame.** `captureFrame(root)`: the player's video when it has data and `currentTime > 0.05`. Drawn at most 960 px, JPEG. Reddit's plain MP4s (`packaged-media.redd.it`) taint the canvas (measured), but allow anonymous CORS reads (measured), so a second unseen video with `crossOrigin="anonymous"` is moved to the same time and drawn (6 s at most, two sources). MSE streams are the page's own and are drawn directly. Null means the thumbnail. The seed is `rt_vpost=<sub>/<id>/f<ms in base 36>` with the picture as a `data:` URL in this tab's session storage; a frame is never looked up in the index, and is uploaded from the page without any fetch. If the address changes while a frame is read, it is dropped. Live on r/oddlysatisfying: 3.46 s into a clip, the 480 px frame was shown and searched; Back returned to 1,492 of 1,492 px.
- **Reverse search** (`reverse-search.js`, setting `reverseImageSearch`, off). Twelve sites, each with its own setting (`reverse<Name>`) and icon: Google Lens, Bing, Yandex, TinEye on; Copyseeker, SauceNAO, ascii2d, IQDB, trace.moe, AnimeTrace, ImgOps, FotoForensics off. All take the picture's address. Tried with an i.redd.it picture: Yandex, Bing, TinEye, trace.moe, AnimeTrace and ImgOps answered; IQDB queued it; Copyseeker began a scan that had not finished after 45 s; Google, SauceNAO, ascii2d and FotoForensics showed the automated browser a check (not passed). Left out after trying: Baidu (can't fetch i.redd.it), Sogou and Naver (no address search), 360 (nothing found), Danbooru (needs an account), KarmaDecay, RepostSleuth and kheina (down), Jimpl (Reddit strips metadata), and face search sites (people should not be looked up by face). Posting a file was refused by Google (403) and TinEye (405) and ignored by Yandex and Bing, so frames go to Visual search only, and can be copied.
- **Icons.** `search-icons.js`: the sites' own favicons, re-encoded at 48 px as `data:` URLs (12 KB in all), on a white tile. Shown without any request; used in the list and beside each switch.
- **⋯ menu.** The row makes Reddit's `devvit-context-actions` slot when a post has none, and replaces *Find visually similar* (its list offers it). `RTPostMenuDOM.holds()` also finds rows that are out in the open submenu: features that looked only in the menu re-added theirs without end. Our rows collapse into *Reddit Tweaks* only past four. Choosing it closes Reddit's menu after the press: during it, the dropdown keeps itself open.
- **Address.** `publicImage()`: https only; i.redd.it without its query; a preview.redd.it name that contains the original's becomes i.redd.it; everything else as it is.
- **A frame on these sites** (revised the same day). Automatic upload from the post's list is gone: it waited 4 to 10 s for infini.wtf, and on a slow day (93 s measured for one upload) far longer. A frame reaches the sites from the Visual search page instead, where it is already uploaded and analysed: a row of the reader's sites (`buildSitesRow`) asks `upload-address` at the press (its signed S3 address lasts 300 s) and the worker opens the site (`open-site`). A post's own picture goes as its public address. `reverseCopyFrame` is now on (`manual`, the default; an old `auto` reads as on) or `off`.
- **Entry points.** A row in the ⋯ menu (image, gallery, video, GIF and embed posts, not blurred ones), and the lens: Visual search's own when it is on (it asks `RTReverseSearch.open` first), otherwise one drawn here (`reverseLens`). The list is a menu at the button, a sheet on phones. Tabs open with `noopener,noreferrer` (checked live: no opener, no referrer).
- Not checked: Firefox, a real phone, the copied frame pasted into another site.

## Performance update (2026-12-03)

The extension keeps up to six parked views for 15 minutes, four saved search seeds and eight upload previews. Full-size frame data stays in memory. Closing the viewer no longer forces a full-document style recalculation.

## Performance update (2026-12-04)

The broker reads result cells and pagination in one HTML pass. Local mutations update affected posts, menus, and native Media tiles. The overflow menu and media lens share one post pass when they first enable or their availability setting changes. Ordinary route refreshes update the tabs and header. The mutation observer handles arriving or changed post cards. Leaving Reddit’s search tabs disconnects their shadow-root observer. Video preview selection runs after scrolling pauses and measures the intersecting posters, plus the current player if present. A preview still starts at 60% visibility and stays selected while at least half visible. With Play only or hover-only modes, there is no viewport preview observer. Restoring a video on Back checks when its post appears and backs off to 500 ms between retries, for at most 10 seconds.

An active gallery stops at 50 pages or 2,000 results. Each result keeps its masonry position, title, links, and keyboard controls. The thumbnail, community icon, and button icons mount within 800 px above and below the viewport or when a tile receives keyboard focus. They are released as the tile leaves that range, with the active player retained until preview playback stops. Without IntersectionObserver, the gallery renders all details and measures eligible posters as before. In the pagination fixture, 80 results keep their links while the mounted thumbnail count follows the intersecting tiles.

The worker keeps 30 cached replies under a 2 MiB estimated payload budget, with least recently used eviction. Up to three broker reads run at once. Six more can wait for up to 10 seconds. Opt-out drops waiters, cancels pending UI passes, revokes retained object URLs, and blocks active replies from refilling the cache. In-flight worker reads finish within their existing transport deadlines. The local MP4 fallback allows two outstanding fetches per tab.

Synthetic checks cover mutation scoping, a 160-tile gallery rebuilt on Back without new requests, eviction of large replies, and queue cleanup on opt-out.

### Reverse lens updates (2026-12-04)

When Reverse search owns the lens, the first scan adds it to eligible posts. Later DOM and blur updates recheck affected posts, with one repass on route change. Ordinary scrolling schedules no Reverse search lens scan. The menu and lens watchers follow their settings and disconnect on disable. Visual Search continues to own the shared lens when both options are enabled. The desktop popup and phone sheet subscribe to the shared route signal while open. Navigation dismisses them and releases any held media frame.
