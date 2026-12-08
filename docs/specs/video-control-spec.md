# Video & Embedded Media Controls

> Living spec — edit in place when behavior changes; do not append dated diaries.

- **Updated:** 2026-12-08
- **Files:** `src/media/video-control.ts`, `src/media/video/`, `src/media/video-overlay.ts`, `extension/embed-player.js`, `src/media/embed-player-main.ts`, `src/media/embed-player-hosts.ts`, `src/media/embed-poster-broker.ts`, `src/media/access-broker.ts`, `src/posts/page-bridge/`, `src/posts/post-model.ts`
- **Tests:** `tests/dom/video-control*.test.cjs`, `tests/dom/embed-player.test.cjs`, `tests/unit/embed-poster-broker.test.cjs`, `tests/unit/access-broker.test.cjs`
- **History Archive:** `docs/archive/video-control-history.md`

Controls playback start, click/audio handling, seamless feed-to-post transitions, direct-open behavior, volume memory, scroll-away behavior, 2× hold speed, looping, stream quality, and direct third-party embed control across feeds, posts, Media search tiles, and comments on desktop and touch devices.

## 1. Passive-Default Contract & Settings

All media settings default to passive Reddit/provider behavior. When `isPassive()` is true, the video controller attaches **zero** observers, capture listeners, embed covers/facades, autoplay blocks, or viewport overrides. Toggling any option activates live via `settings-changed`. Returning to passive tears down the extension controls and restores parked embeds and native state.

- The MAIN-world bridge gates `shreddit-embed.prototype.setupLoadObserver` on `html[data-rt-embed-override]` and HLS/DASH filtering on `html[data-rt-stream-quality]`.
- `embed-player.js` receives `{ authorized, holdFeed }` from `rt-embed-player` (`holdFeed = embedStart !== 'default' || videoDirectOpen === 'paused'`), so granted permissions never stall players when passive.
- Touch detection shares one live `(hover: none) and (pointer: coarse)` query.

| Setting key | Choices (default bold) | Scope & permission notes |
|---|---|---|
| `videoStart` | **`default`** · `autoplay` · `preview` · `play` | Native Reddit videos in feeds, Media search, comments. |
| `embedStart` | **`default`** · `autoplay` · `preview` · `play` | Feed embeds (inherits saved video choice until set). |
| `gifStart` | **`default`** · `autoplay` · `preview` · `play` | Native GIFs (`shreddit-player[gif]`). Excludes click/audio/exclusivity/volume/2×/loop/mini/quality. |
| `mediaClickAction` | **`default`** · `inline` · `open` · `fullscreen` | Trusted primary clicks on `<video>` or preview layer (`open` → `inline` on post/comment media). |
| `clickAudio` / `cardClickAudio` | **`muted`** · `unmute` / **`keep`** · `unmute` | Audio on media/fullscreen/viewer click vs card title/link click. |
| `videoOpenPost` | **`default`** · `position` · `start` | Seamless feed-to-post continuation (`position` keeps time; `start` resets to 0:00). |
| `videoDirectOpen` | **`default`** · `muted` · `sound` · `paused` | Post's own video/embed on direct open or search-tile click (hint without Direct embed controls). |
| `videoScrollAway` | **`default`** · `pause` · `mini` *(Beta)* | Post-detail media scrolled off screen (`mini` docks bottom-right via `moveBefore`; fallback `pause`). |
| `singleVideo` | **`false`** / `true` | One video/embed at a time (excludes GIF loops & held feed-to-post moves). |
| `volumeMemory` | **`false`** / `true` | Remember viewer volume/mute across native videos & embeds (hint without Direct embed controls). |
| `holdFor2x` | **`false`** / `true` | Desktop 300 ms / mobile 350 ms right-40% hold: `2× ▶▶` pill, blocks `contextmenu`, swallows click (native + direct embeds). |
| `loopPolicy` | **`default`** · `always` · `never` · `short` | Native + direct embeds (`short` `<30 s`; `never` blocks unsolicited post-`ended` restarts; excludes GIFs). |
| `streamQuality` | **`auto`** · `max` · `saver` *(Beta)* | Native `v.redd.it`: filters `HLSPlaylist.m3u8`/`DASHPlaylist.mpd` (`saver` ≤480p keeping audio). |
| `embedBlockLinks` | **`off`** · `feed` · `post` · `both` | Blocks outbound links on video surface keeping controls usable. Dimmed (`aria-disabled`) until Direct embed controls granted. |

**Direct embed controls row:** Single popup switch (`docs/specs/popup-settings-spec.md` §3). Fully dependent rows (`embedBlockLinks`) stay visible, dimmed (`is-inactive`, `aria-disabled="true"`), clicking scrolls/focuses grant switch; partly dependent rows (`volumeMemory`, `loopPolicy`, `holdFor2x`, `videoDirectOpen`) show a 1-line hint until all providers are granted. Hidden if permissions API is absent.

## 2. Reddit DOM Contracts & Providers

- **Native players:** `shreddit-player` / `shreddit-player-2` (`in_feed_player`, `post_detail_screen`, `search_results` in `[data-id="search-media-post-unit"]`) with open shadow root `<video>`. GIFs: `shreddit-player[gif][post-type="gif"]`; comment GIFs: `figure.rte-media → shreddit-async-loader → shreddit-player[gif]` in `details` (`collapsed` halts playback & auto-resume).
- **Native hooks:** `beginDomReparent`, `playOutOfViewport`, `forceMuted` (isolates preview from `syncVolumeToActivePlayers`), `mediaSyncController._suppressVolumeSync`, `load('metadata')`, `@reddit/shreddit-player-media-volume`. On `rt_type`-filtered feeds, bridge skips `shreddit-feed` top-batch virtualization so `shreddit-embed` thumbnails do not reload.
- **Embed providers (`RTEmbedHosts`):** Core (`origins`): RedGIFs (`/ifr/`), Vimeo (`lite-vimeo`, `player.vimeo.com`, `vimeo.com`), Streamable, Twitch (`clips.twitch.tv`, `player.twitch.tv`), Embedly (`cdn.embedly.com/widgets/media.html`). Extended (`access`): YouTube (`youtube.com`, `youtube-nocookie.com`), Dailymotion, TikTok, Rumble, Kick, GIPHY, X (`platform.twitter.com`), Facebook, Instagram, Bilibili, Medal, Streamff, Streamja, Imgur, Gfycat. Audio-only (SoundCloud, Spotify) excluded. Protocols: YouTube iframe API (`lite-youtube[js-api]` + plain iframes), Vimeo message API (`play`/`pause`/`setMuted`/`setVolume`), Embedly `player.js` (2.5 s `getPaused` probe → URL flags fallback), direct frame script (`embed-player.js`/`embed-player-main.js`), flag-only reload fallback.
- **Source modules:** `src/media/embed-frames.ts` resolves Reddit’s provider wrappers and `src/media/embed-protocol.ts` translates player commands, messages, and autoplay URLs. Frame ownership, origin checks, and playback scheduling remain in the video controller. `src/posts/stream-manifest.ts` filters v.redd.it HLS and DASH representations for the MAIN-world bridge.

## 3. Playback, Click Isolation & Enhancements

- **Start modes:** `autoplay` pauses unsolicited Reddit starts and plays one in-view item muted (~150 ms after scroll; never steals a post's detail video). `preview`: desktop hover **300 ms** intent + **250 ms** card grace (moving to title/flair/votes keeps playing); touch center-most card ≥60% visible **600 ms** after scroll stops (stays ≥50%). `play`: blocks native autoplay; parks non-direct embeds behind facades until tapped.
- **Media tab touch hold & refused autoplay:** Touch hold (300 ms, ≤10 px move) on Media search tiles previews muted while held, blocking long-press menu & ending click. Browser-refused muted previews retry on next ordinary page click/tap/key (never stealing player-control clicks).
- **Click isolation:** Intercepts trusted primary clicks only on `<video>` or active preview layer/facade; titles, links, NSFW gates, and player controls stay native. `inline` + `unmute`: 1st click unmutes in place without pausing (silent `has-audio="false"` skips); 2nd click pauses natively. `fullscreen` invokes native fullscreen inside gesture + `clickAudio`.
- **Route cleanup & exclusivity:** Route changes pause stray media outside destination at 0, 500, and 1500 ms (keeping held moves & mini-player). With `singleVideo`, any start (including newly inserted players & YouTube `rt-embed-playing`) pauses other videos/embeds. Hover-scrubbing is deferred (no feed VTT storyboards; raw HLS scrubbing stalls).

## 4. Seamless Feed-to-Post Transition & Direct Open

- **Feed → Post (`videoOpenPost`: `position` / `start`):** Moves same `<video>` or embed iframe via `moveBefore` without seek/reload. Outgoing feed stays visible (`html[data-rt-media-moving]`). Held player sits in document-anchored `position: absolute` stage (scrolls natively with card and re-glues to it when scroll anchoring scrolls the page for rows Reddit adds above, pins across swap, conceals if off-screen/blur-gated/scrolled while pinned). Once post slot lays out, flies in over **220 ms** ease-out on compositor (uniform scale, `clip-path`, temporarily unclipping `shreddit-post` `overflow: hidden`; skipped under `prefers-reduced-motion`). Feed NSFW reveal clicks post's native reveal button before landing. 12 s timeout (or Back/route/control) returns player to card.
- **Visual Search hand-off:** `rt-visual-continue` `{id, time, source: media|title|viewer, muted}` feeds continuation when `videoOpenPost !== 'default'` (`start` → `0`); viewer keeps own sound, media click uses `clickAudio`, title uses `cardClickAudio`.
- **Post opened directly (`videoDirectOpen`):** Applies once per direct tab landing (`landingPost`, no saved hand-off) and posts opened from Media/Visual search tiles. Covers post's own `post_detail_screen` video & `shreddit-embed` (excludes GIFs/comments); ends when reader uses controls.
  - `muted`: plays muted even if Reddit autoplay is off or session had sound.
  - `sound`: plays at remembered/Reddit volume; if browser refuses unmuted start (Chrome pauses on unmute; Firefox `navigator.getAutoplayPolicy('mediaelement') === 'allowed-muted'`), plays muted + **Turn on sound** button on player (any outside click/tap/key also enables sound).
  - `paused`: stops Reddit autoplay retries and holds embeds paused (unloads non-direct self-starters behind still) until Play.

## 5. Direct Embed Frames & Idle Stills

- **Direct frames (`embed-player.js`):** Granted provider frames (`rt-embed-direct` `{core, origins}`) are *expected direct* up to 3.5 s until `hello` (re-announces on page's first message). Frames without `<video>` (photo cards) stop watching after 15 s (recheck on press).
  - Direct frames keep own picture & controls (no still/cover/click layer).
  - Previews send `{rtMedia:'preview', on:true}`; frame turns trusted video-surface clicks into `{rtMedia:'tap'}` while clicks on buttons, sliders, ARIA menus/dialogs/listboxes, YouTube/video.js/Plyr/JW chrome, or bottom 52 px strip (players >80 px) post `{rtMedia:'take'}` and hand control to viewer.
  - Revoke sends `detach` (releases links/loop/volume/2×/previews immediately); re-grant sends `attach` (existing frames re-hello without reload).
- **Idle still order (non-direct or loading):**
  1. Still from Reddit markup (`lite-youtube`, `lite-vimeo`, Embedly `image`) or provider metadata: `<img referrerpolicy="no-referrer">` (`object-fit: contain`, ≥160×90) + 24 px top-right play mark (`[data-rt-pre-mark]`). Lookahead `rootMargin: 150% 0px 500% 0px`, nearest-first, 2 concurrent, 150 ms apart; single-post `/svc/shreddit/partial-feed-post/t3_<id>` lookup (inspects embed attributes, Embedly `image`, YouTube embed IDs → `i.ytimg.com/vi/<id>/hqdefault.jpg`, `shreddit-player`/`shreddit-player-2` `poster`/`preview`, and media `<img>`, falling back to `?fvt=compactView` for pictureless embeds; 5-min 403/429 backoff; no legacy `.json`).
  2. Idle controllable player (no `autoplay`) showing own first frame/poster.
  3. Direct-controlled self-starting player held on frame 0 from `document_start` (3 s parent timeout).
  4. Plain dark placeholder with play button & provider name. Paused players keep no cover.

## 6. Sound & Volume Memory Invariants

- **Native Reddit players (A1–A5):** **A1** Never leave touched player unmuted at 0 or set level 0. **A2** Sound turns on only via viewer action (controls, `unmute` click, sound open rule). **A3** `volumeMemory` sets `video.volume` outside `syncVolumeToActivePlayers` and writes Reddit's saved level keeping mute (never `volumeController.setVolume`). **A4** Previews/loops holding `forceMuted` stay muted at remembered → Reddit saved → `0.25` (never `1.0`), restoring inside `_suppressVolumeSync` when `initializeVolume` zeroes it. **A5** Pressing preview sound controls hands ownership over at `pointerdown`.
- **Embeds & volume memory (A6–A10, M1–M8, L1–L10):**
  - **M1–M4 / A6–A7:** Previews mute via player's own mute at remembered level (`rt-preview-level`), re-muting unsolicited unmutes until viewer acts. On end, pause; YouTube & Embedly-YouTube stay muted (A7/A10) to avoid button desync; others restore sound only if preview muted them.
  - **M5 / M7–M8 / A8–A10:** Unmute directly at own/remembered volume (no `setVolume(0)` fade; 0 → 50). Wait for YouTube API rather than forcing elements. After `take`, stop imposing prior/remembered mute until new preview. Only `lite-youtube` takes YouTube path (Embedly playlists use ordinary frame preview). `embed-player.js` masks YouTube's loading speaker-icon bug via `html[data-rt-yt-muted="1"]` while muted.
  - **L1–L10:** Records viewer volume/mute across native, YouTube/Vimeo (even without grant), and direct embeds (drag to 0 stores muted + last audible level). Applies once per start (not pause/play/seek/buffer, never previews, never extension commands). Syncs across tabs; passive when off.

## 7. Key Transitions

| Case | Expected |
|---|---|
| Cold load (V1–V5) | Resting pointer starts preview once ready (`recheckPointer`); failed starts never stick and drop after 4 s; live grant re-reads on tab show/settings change. |
| Scroll-away (V8, V8b) | Feed pauses `<50%` visible (no auto-resume; flag-only unloads). Post `pause`: pauses fully off-screen, resumes at same time ≥50% back (reloads lazy source; manual pause stays); `mini`: docks while playing, returns on scroll-back/close. |
| Cancel / Back (V9, V10) | Pre-landing cancel returns player to card playing; Back after move stops post player, feed gets fresh player. |
| Direct open (D1–D9, E1–E7) | Applies once on direct load / search tile; ignores in-app feed continuations; option changes apply to next direct load. |

## 8. Security, Performance & Honest Limits

- **Security:** Optional host permissions per provider; worker-only dynamic `scripting` registration (re-synced on startup/reload/grant change); non-Reddit top-ancestor frames bail before binding; worker checks provider grant per message.
- **Performance/memory:** Cached grant snapshot; shared pointer query; delta mutation discovery; batch read→write parking/posters; detached embeds disconnect local observers; ≤48 pending poster preloads (8 s TTL, `WeakRef` consumers); YouTube restore 4.5 s TTL; native restore 10 s deadline; disable clears timers/previews/listeners/preloads and blocks late repaints.
- **Honest limits:** Browser governs unmuted autoplay without gesture (fallback: muted + **Turn on sound** button). Full document navigation cannot move an iframe/`<video>`. Closed shadow roots / nested cross-site frames get bottom 52 px strip + ARIA rules only; X/Instagram/Facebook photo cards fall back after 3.5 s. Chromium phone emulator scales cross-origin iframes `1/2.625` (emulator bug). Pictureless non-YouTube/non-Embedly embeds fall back to `/svc/shreddit/partial-feed-post/t3_<id>?fvt=compactView` (140×105 `external-preview.redd.it` thumbnail; 403/429 guarded, 5-min backoff).

## Shared document observation

Active playback enhancements share document child-list, blur, and collapse observation. Passive mode releases that subscription. The download action shares document observation while enabled and releases it when switched off.

`src/media/embed-posters.ts` handles native and provider thumbnail selection and the existing paced Reddit partial fallback. The playback controller keeps viewport priority, its capped poster cache, and the cancellation check that prevents late results from repainting an inactive view.
