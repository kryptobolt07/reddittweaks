/* Videos (docs/video-control-spec.md): enforce Reddit's own "Autoplay media" off, which its phone layout ignores, pause
   a playing video as soon as it is mostly scrolled away, muted YouTube-style previews (hover on desktop, optionally the
   video in view on phones), and keep playing the same video when its post opens. Reddit's player (shreddit-player)
   keeps its <video> in an open shadow root and starts it from script, so its non-bubbling play event is caught there
   in the capture phase. */
(() => {
  'use strict';
  if (globalThis.RTVideoControl || window.top !== window) return;
  const Overlay = globalThis.RTVideoOverlay;
  const PLAYERS = 'shreddit-player, shreddit-player-2',
    GESTURE_MS = 1500,
    HOVER_MS = 300,
    LEAVE_MS = 250,
    FADE_MS = 200,
    IN_VIEW = 0.6,
    DWELL_MS = 600,
    AUTOPLAY_MS = 150,
    PROBE_MS = 2500,
    HOLD_2X_MOUSE_MS = 300,
    HOLD_2X_TOUCH_MS = 350,
    HOLD_RING_MS = 90,
    HOLD_PREVIEW_MS = 300,
    PREF_KEY = 'rt-video-autoplay-v1',
    PREF_TTL = 3600000,
    CONTINUE_KEY = 'rt-video-continue-v1',
    CONTINUE_MS = 12000,
    VOLUME_KEY = 'rt-video-volume-v1',
    DIRECT_PREPARE_MS = 1500,
    DIRECT_TRIAL_MS = 250,
    HELLO_MS = 3500,
    PLAY_SETTLE_MS = 1500,
    EMBED_TRIAL_MS = 1500,
    PREVIEW_STALL_MS = 4000;
  const UI_CONTROL_SEL =
    'reddit-header-small,reddit-header-large,reddit-search-small,reddit-search-large,faceplate-search-input,dialog,[role="dialog"],[role="menu"],[role="menuitem"],button,a[href],input,textarea,[data-rt-ui="feed-sheet"]';
  const COMMENT = 'shreddit-comment',
    MEDIA_NODES = PLAYERS + ', ' + COMMENT + ' video';
  const commentOf = (node) => node?.closest?.(COMMENT);
  const closedThread = (node) =>
    Boolean(
      commentOf(node) && node.closest('shreddit-comment[collapsed],details:not([open]),[hidden], [inert]')
    );
  const PLAY_BUTTON = '.poster-play-button,.play-pause-button';
  const SOUND_CONTROL = '.mute-button,.volume-slider';
  const PLAYER_CONTROLS =
    'button,a[href],input,select,textarea,[role="button"],[role="slider"],[role="menu"],[role="menuitem"],.fullscreen-button,.captions-button,.settings-button,[slot="controls"],vds-time-slider,media-time-range';
  const FEED_PLAYER = 'in_feed_player',
    DETAIL_PLAYER = 'post_detail_screen',
    SEARCH_PLAYER = 'search_results';
  // Reddit's Media search tab plays its tiles with search_results players: feed media for start policies and previews.
  const feedPlayer = (player) => {
    const type = player?.getAttribute?.('player-type');
    return type === FEED_PLAYER || (type === SEARCH_PLAYER && Boolean(player.closest?.(SEARCH_TILE)));
  };
  const SEARCH_TILE = Overlay.searchTile,
    SEARCH_RESULT = SEARCH_TILE + ',[data-rt-ui="visual-search"] .rt-vs-tile';
  // YouTube embeds Reddit renders as lite-youtube with the YouTube player API (controlled by the page bridge).
  const EMBED = 'shreddit-embed[providername="YouTube"]',
    EMBED_KEY = 'rt-embed-continue-v1',
    ANY_EMBED = 'shreddit-embed';
  const DISCOVERY_NODES = PLAYERS + ',video,' + ANY_EMBED;
  const EMBED_UI =
    '[data-rt-ui],[data-rt-pre-still],[data-rt-pre-mark],[data-rt-parked-still],[data-rt-parked-cover],[data-rt-parked-play],[data-rt-parked-label],[data-rt-embed-shield]';
  const BLURRED = 'shreddit-blurred-container[blurred]',
    NSFW_GATE = 'shreddit-blurred-container[reason="nsfw"]',
    POST_MEDIA = '[slot="post-media-container"]';
  function nativeRevealButton(gate) {
    const button = gate.shadowRoot?.querySelector('button');
    return button && !button.disabled && !button.form && button.getAttribute('aria-disabled') !== 'true'
      ? button
      : null;
  }
  // Other providers (Streamable, Twitch, Dailymotion, …): Reddit renders their oEmbed iframe directly in the embed.
  const rawFrame = (embed) => {
    const frame = embed?.shadowRoot?.querySelector?.('iframe');
    return frame && !frame.closest('lite-youtube,lite-vimeo') ? frame : null;
  };
  const embedOfFrame = (frame) => {
    const host = frame.getRootNode()?.host;
    return host?.matches?.(ANY_EMBED) ? host : host?.getRootNode()?.host;
  };
  const FLAGS = [
    [/(^|\.)twitch\.tv$/i, { autoplay: 'true', muted: 'true' }],
    [/(^|\.)dailymotion\.com$/i, { autoplay: '1', mute: '1' }],
    [/./, { autoplay: '1', muted: '1', mute: '1' }]
  ];
  // Control protocols of the players Reddit embeds as plain iframes (read from Reddit's stored embed code 2026-11-19):
  // Embedly's wrapper (Streamable, Vimeo, Twitch, some YouTube) speaks player.js; YouTube's own player its iframe API
  // (Reddit's embed code has enablejsapi=1); Vimeo's player its message API. RedGIFs and others take only address flags.
  function frameKind(frame) {
    let url;
    try {
      url = new URL(frame.getAttribute('src') || '', 'https://www.reddit.com');
    } catch {
      return 'flags';
    }
    if (/(^|\.)embedly\.com$/i.test(url.hostname)) return 'playerjs';
    if (/(^|\.)youtube(-nocookie)?\.com$/i.test(url.hostname) && url.searchParams.get('enablejsapi') === '1')
      return 'youtube';
    if (/^player\.vimeo\.com$/i.test(url.hostname)) return 'vimeo';
    return 'flags';
  }
  function frameMessage(kind, method) {
    if (kind === 'playerjs') return JSON.stringify({ context: 'player.js', version: '0.0.11', method });
    // Vimeo keeps muted apart from volume: a player loaded with muted=1 stays silent at any volume until setMuted(false).
    if (kind === 'vimeo')
      return method === 'mute'
        ? [JSON.stringify({ method: 'setMuted', value: true })]
        : method === 'unmute'
          ? [JSON.stringify({ method: 'setMuted', value: false })]
          : JSON.stringify({ method });
    if (kind === 'youtube')
      return JSON.stringify({
        event: 'command',
        func: { play: 'playVideo', pause: 'pauseVideo', mute: 'mute', unmute: 'unMute' }[method],
        args: []
      });
    return '';
  }
  // The viewer's level (volume 0–1, muted) in a player's own protocol. YouTube and player.js count to 100.
  function levelMessages(kind, { volume, muted }) {
    const messages = [];
    if (kind === 'vimeo') {
      if (volume > 0) messages.push(JSON.stringify({ method: 'setVolume', value: volume }));
      if (muted) messages.push(JSON.stringify({ method: 'setMuted', value: true }));
    } else if (kind === 'youtube') {
      if (volume > 0)
        messages.push(
          JSON.stringify({ event: 'command', func: 'setVolume', args: [Math.round(volume * 100)] })
        );
      if (muted) messages.push(JSON.stringify({ event: 'command', func: 'mute', args: [] }));
    } else if (kind === 'playerjs') {
      const say = (method, value) =>
        messages.push(
          JSON.stringify({
            context: 'player.js',
            version: '0.0.11',
            method,
            ...(value === undefined ? {} : { value })
          })
        );
      if (volume > 0) say('setVolume', Math.round(volume * 100));
      if (muted) say('mute');
    }
    return messages;
  }
  // What a player without our script says its level is now, or null.
  function frameLevel(kind, raw) {
    let data = raw;
    if (typeof data === 'string') {
      if (!/volume|muted/.test(data)) return null;
      try {
        data = JSON.parse(data);
      } catch {
        return null;
      }
    }
    if (!data || typeof data !== 'object') return null;
    const info =
      kind === 'vimeo' && data.event === 'volumechange'
        ? data.data
        : kind === 'youtube' && (data.event === 'infoDelivery' || data.event === 'initialDelivery')
          ? data.info
          : null;
    if (!info || typeof info !== 'object') return null;
    const volume = Number.isFinite(info.volume)
        ? Math.max(0, Math.min(1, kind === 'youtube' ? info.volume / 100 : info.volume))
        : undefined,
      muted = typeof info.muted === 'boolean' ? info.muted : undefined;
    return volume === undefined && muted === undefined ? null : { volume, muted };
  }
  // Whether a player's message says it started playing, or is ready for commands.
  function frameEvent(kind, raw) {
    let data = raw;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        return '';
      }
    }
    if (!data || typeof data !== 'object') return '';
    if (kind === 'playerjs')
      return data.context !== 'player.js'
        ? ''
        : data.event === 'play'
          ? 'play'
          : ['pause', 'ended'].includes(data.event)
            ? 'pause'
            : 'ready';
    if (kind === 'vimeo')
      return ['pause', 'ended'].includes(data.event)
        ? 'pause'
        : ['play', 'ready'].includes(data.event)
          ? data.event
          : '';
    if (kind === 'youtube') {
      const state =
        data.event === 'onStateChange'
          ? data.info
          : data.event === 'infoDelivery'
            ? data.info?.playerState
            : null;
      return state === 1
        ? 'play'
        : state === 0 || state === 2
          ? 'pause'
          : data.event === 'onReady'
            ? 'ready'
            : '';
    }
    return '';
  }
  // Vimeo: Reddit renders its own lite-vimeo placeholder (read from Reddit's code 2026-11-19): a click adds
  // player.vimeo.com/video/<id>?dnt=1 inside its shadow root, with autoplay=1 only when it has both autoload and autoplay.
  const vimeoLite = (embed) => embed?.shadowRoot?.querySelector?.('lite-vimeo') || null;
  // The player frame that can be driven: a plain provider iframe, or Vimeo's once lite-vimeo made it (activate: make it
  // now, playing with the requested sound state).
  function controlFrame(embed, activate = '') {
    const raw = rawFrame(embed);
    if (raw) return raw;
    const lite = vimeoLite(embed);
    if (!lite) return null;
    let frame = lite.shadowRoot?.querySelector('iframe') || null;
    if (!frame && activate) {
      lite.setAttribute('autoload', '');
      lite.setAttribute('autoplay', 'autoplay');
      lite.click();
      frame = lite.shadowRoot?.querySelector('iframe') || null;
      if (frame) {
        try {
          const url = new URL(frame.getAttribute('src'));
          url.searchParams.set('autoplay', '1');
          url.searchParams.set('muted', activate === 'muted' ? '1' : '0');
          allowAutoplay(frame);
          frame.setAttribute('src', url.href);
        } catch {}
      }
    }
    return frame;
  }
  const youTubeLite = (embed) => embed?.shadowRoot?.querySelector?.('lite-youtube') || null;
  // A YouTube embed Reddit renders as its lite-youtube player (driven through YouTube's API). A YouTube playlist comes
  // through Embedly instead (an ordinary provider frame): sent down the YouTube path, its preview found no player and
  // was cancelled at once, so it never played on hover (measured in Brave 2026-12-03).
  const liteYouTube = (embed) => Boolean(embed?.matches?.(EMBED) && youTubeLite(embed));
  const youTubeFrame = (embed) => {
    const lite = youTubeLite(embed);
    return lite?.querySelector?.('iframe') || lite?.shadowRoot?.querySelector?.('iframe') || null;
  };
  const embedHosts = globalThis.RTEmbedHosts;
  // A player reloaded to start by itself may play sound only if its frame is allowed to autoplay (Reddit's Embedly
  // frames are; a RedGIFs one may not be). The permission applies from its next load.
  function allowAutoplay(frame) {
    const allow = frame.getAttribute('allow') || '';
    if (!/(^|;)\s*autoplay\b/.test(allow))
      frame.setAttribute(
        'allow',
        (allow.trim() ? allow.trim().replace(/;?$/, '; ') : '') + 'autoplay; fullscreen; picture-in-picture'
      );
  }
  const posterOK = (url) =>
    typeof url === 'string' && url.length <= 2048 && /^https:\/\/[^\s"'()\\]+$/.test(url);
  const thumbAttrs = (node) =>
    ['poster', 'thumbnail-url', 'thumbnail', 'preview-image', 'preview-url'].map((name) =>
      node?.getAttribute(name)
    );
  function templateAddress(embed) {
    for (const name of ['embedly-iframe', 'embed-html', 'html']) {
      const src = /<iframe\b[^>]*\ssrc\s*=\s*(['"])(.*?)\1/i.exec(embed.getAttribute(name) || '')?.[2];
      if (src) return src.replaceAll('&amp;', '&');
    }
    return '';
  }
  function embedAddress(embed) {
    const frame = controlFrame(embed),
      lite = vimeoLite(embed);
    const original = frame?.dataset.rtSrc || frame?.getAttribute('src') || templateAddress(embed);
    const vimeo = lite?.getAttribute('videoid') || lite?.getAttribute('video-id');
    try {
      return new URL(
        original || (/^\d+$/.test(vimeo || '') ? 'https://player.vimeo.com/video/' + vimeo : '')
      );
    } catch {
      return null;
    }
  }
  const sourceAddress = (url) =>
    url?.hostname === 'cdn.embedly.com' ? url.searchParams.get('src') : url?.href;
  function embedPosters(embed) {
    const url = embedAddress(embed),
      lite = vimeoLite(embed) || youTubeLite(embed);
    const image =
      lite?.shadowRoot?.querySelector('img') ||
      embed.shadowRoot?.querySelector('img:not([data-rt-parked-still],[data-rt-pre-still])');
    let markup;
    try {
      markup = new URL(templateAddress(embed));
    } catch {}
    const widgetImages = [url, markup].map((address) =>
      address?.hostname === 'cdn.embedly.com' ? address.searchParams.get('image') : ''
    );
    const style = lite?.getAttribute('style') || '';
    return [
      ...thumbAttrs(embed),
      ...thumbAttrs(lite),
      image?.currentSrc || image?.src,
      ...widgetImages,
      /url\(['"]?(https:\/\/[^'"()\s]+)['"]?\)/.exec(style)?.[1]
    ].filter(posterOK);
  }
  // A still from Reddit's own feed partial for one post (/svc/shreddit/partial-feed-post/t3_<id>, measured 2026-12-06):
  // a player's poster, the post's image, or an embed's thumbnail. Reddit refuses the batched lookups (/api/info.json,
  // /by_id: HTTP 403, measured 2026-11-20) and the per-post /comments/<id>.json is a legacy endpoint, so these go one at
  // a time, spaced out, and stop for a while on a refusal.
  let stillsPausedUntil = 0;
  // YouTube embeds carry no picture in the partial. Their still is YouTube's standard thumbnail for the video ID in the
  // embed's own address: the same i.ytimg.com image Reddit's post data named (oembed thumbnail_url), with no request.
  const youtubeStill = (address) => {
    try {
      const url = new URL(address);
      if (!/^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(url.hostname)) return '';
      const id = /^\/embed\/([A-Za-z0-9_-]{11})$/.exec(url.pathname)?.[1];
      return id ? 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg' : '';
    } catch {
      return '';
    }
  };
  const partialPostStills = (html) => {
    if (typeof html !== 'string' || !html) return [];
    const out = [],
      add = (url) => {
        const clean = typeof url === 'string' ? url.replace(/&amp;/gi, '&').trim() : '';
        if (
          posterOK(clean) &&
          !/(?:\/avatars\/|snoovatar|icon-|\.svg(?:$|\?))/i.test(clean) &&
          !out.includes(clean)
        )
          out.push(clean);
      };
    const doc = globalThis.RTRuntime.parseHtml(html);
    for (const embed of doc.querySelectorAll('shreddit-embed')) {
      for (const attr of thumbAttrs(embed)) add(attr);
      const t = templateAddress(embed);
      if (t) {
        try {
          const u = new URL(t);
          if (u.hostname === 'cdn.embedly.com') {
            add(u.searchParams.get('image'));
            add(youtubeStill(u.searchParams.get('src')));
          }
        } catch {}
        add(youtubeStill(t));
      }
    }
    for (const node of doc.querySelectorAll(
      '[poster],[thumbnail-url],[thumbnail],[preview-image],[preview-url]'
    ))
      for (const attr of thumbAttrs(node)) add(attr);
    for (const player of doc.querySelectorAll('shreddit-player[preview],shreddit-player-2[preview]'))
      add(player.getAttribute('preview'));
    for (const img of doc.querySelectorAll(
      '[slot="post-media-container"] img[src],[slot="thumbnail"] img[src],shreddit-embed img[src],shreddit-player-2 img[src],img[src*="redd.it/"]'
    ))
      add(img.getAttribute('src'));
    return out;
  };
  // Two reads at a time, in the order given (nearest the screen first); each still is reported as soon as it's read.
  async function readPostStills(
    ids,
    onFound,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  ) {
    const out = {},
      queue = [...ids];
    const worker = async () => {
      while (queue.length && Date.now() >= stillsPausedUntil) {
        const id = queue.shift(),
          cleanId = id.replace(/^t3_/, '');
        try {
          // Firefox content scripts fetch as the extension; content.fetch reads as the page, like Chrome's.
          const read = globalThis.content?.fetch ? globalThis.content.fetch.bind(globalThis.content) : fetch;
          const part = await read(
            new URL('/svc/shreddit/partial-feed-post/t3_' + cleanId, location.origin).href,
            {
              credentials: 'include',
              headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
            }
          );
          if (part.status === 403 || part.status === 429) {
            stillsPausedUntil = Date.now() + 300000;
            break;
          }
          if (part.ok) {
            const html = await part.text();
            let urls = partialPostStills(html);
            // An embed Reddit gives no picture in its card (RedGIFs, Streamable, Vimeo…): the compact card carries
            // Reddit's own small thumbnail (external-preview.redd.it, 140×105, measured 2026-12-06).
            if (!urls.length && /<shreddit-embed\b/i.test(html) && Date.now() >= stillsPausedUntil) {
              const compact = await read(
                new URL('/svc/shreddit/partial-feed-post/t3_' + cleanId + '?fvt=compactView', location.origin)
                  .href,
                {
                  credentials: 'include',
                  headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }
                }
              );
              if (compact.status === 403 || compact.status === 429) {
                stillsPausedUntil = Date.now() + 300000;
                break;
              }
              if (compact.ok) urls = partialPostStills(await compact.text());
            }
            if (urls.length) {
              out[id] = urls;
              onFound?.(id, urls);
            }
          }
        } catch {}
        if (queue.length) await wait(150);
      }
    };
    await Promise.all([worker(), worker()]);
    return out;
  }
  async function readPosters(ids, sources, onFound) {
    const items = ids.flatMap((id) => (sources.get(id) ? [[id, sources.get(id)]] : []));
    const api = globalThis.browser || globalThis.chrome;
    let found = {};
    try {
      found =
        (items.length ? await api?.runtime?.sendMessage?.({ scope: 'rt-embed-posters', items }) : {}) || {};
    } catch {}
    for (const [id, url] of Object.entries(found)) if (posterOK(url)) onFound?.(id, url, true);
    const missing = ids.filter((id) => !posterOK(found[id]));
    return missing.length ? { ...found, ...(await readPostStills(missing, onFound)) } : found;
  }
  // The player's address without a request to start by itself (also inside Embedly's wrapper).
  function idleSource(src) {
    let url;
    try {
      url = new URL(src);
    } catch {
      return src;
    }
    if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src'))
      url.searchParams.set('src', idleSource(url.searchParams.get('src')));
    for (const key of ['autoplay', 'auto_play'])
      if (['1', 'true'].includes(url.searchParams.get(key))) url.searchParams.delete(key);
    return url.href;
  }
  function isYouTubeSource(src) {
    let url;
    try {
      url = new URL(src);
    } catch {
      return false;
    }
    if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src'))
      return isYouTubeSource(url.searchParams.get('src'));
    return /(^|\.)youtube(-nocookie)?\.com$/i.test(url.hostname);
  }
  function flagged(src, sound) {
    let url;
    try {
      url = new URL(src);
    } catch {
      return src;
    }
    // Embedly's wrapper: the flags belong on the provider's own address inside it.
    if (/(^|\.)embedly\.com$/i.test(url.hostname) && url.searchParams.get('src')) {
      url.searchParams.set('src', flagged(url.searchParams.get('src'), sound));
      return url.href;
    }
    const flags = FLAGS.find(([host]) => host.test(url.hostname))[1];
    for (const [key, value] of Object.entries(flags)) {
      if (!sound || key === 'autoplay') url.searchParams.set(key, value);
      else if (value === 'true') url.searchParams.set(key, 'false');
      else url.searchParams.delete(key);
    }
    return url.href;
  }
  const postId = (path) =>
    /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(path)?.[1].toLowerCase() || '';
  const urlKey = (raw, base) => {
    if (!raw) return '';
    try {
      const u = new URL(raw, base || 'https://www.reddit.com');
      return (u.pathname.replace(/\/+$/, '') || '/') + u.search;
    } catch {
      return String(raw).replace(/\/+$/, '');
    }
  };
  const { videoSettings } = globalThis.RTPostModel;
  // The post a tab first loaded (Post opened directly): the document's own navigation entry, still on screen, and not
  // reached by a feed-to-post continuation saved for it. In-app routes never count.
  function landingPost(win) {
    let path = win.location.pathname;
    try {
      const entry = win.performance?.getEntriesByType?.('navigation')?.[0];
      if (entry?.name) path = new URL(entry.name).pathname;
    } catch {}
    const id = postId(path);
    if (!id || id !== postId(win.location.pathname)) return '';
    try {
      for (const key of [CONTINUE_KEY, EMBED_KEY]) {
        const saved = JSON.parse(win.sessionStorage.getItem(key) || 'null'),
          age = Date.now() - (saved?.at ?? NaN);
        if (saved?.id === id && age >= 0 && age < CONTINUE_MS) return '';
      }
    } catch {}
    return id;
  }
  const dropPreStill = (root) => {
    root?.querySelector('[data-rt-pre-still]')?.remove();
    root?.querySelector('[data-rt-pre-mark]')?.remove();
  };
  const kinds = ['video', 'gif', 'embed'];
  const mediaKind = (node) => (node?.matches?.(ANY_EMBED) ? 'embed' : Overlay.isGif(node) ? 'gif' : 'video');
  const viewMode = (mode, touch) => mode === 'autoplay' || (touch && mode === 'preview');
  const owner = globalThis.RTRuntime.account;
  // Reddit's preference, from its settings page (the prefs API needs a token the page does not expose).
  async function readAutoplayDisabled({
    doc = document,
    fetcher = globalThis.fetch,
    store = globalThis.sessionStorage
  } = {}) {
    const me = owner(doc);
    if (!me) return null;
    try {
      const saved = JSON.parse(store?.getItem(PREF_KEY) || 'null');
      if (saved?.owner === me && Date.now() - saved.at < PREF_TTL && typeof saved.disabled === 'boolean')
        return saved.disabled;
    } catch {}
    try {
      const html = await (
        await fetcher('/settings/preferences', { credentials: 'include', cache: 'no-store' })
      ).text();
      const match = /isVideoAutoplayDisabled(?:&quot;|")\s*:\s*(true|false)/.exec(html);
      if (!match) return null;
      const disabled = match[1] === 'true';
      try {
        store?.setItem(PREF_KEY, JSON.stringify({ owner: me, disabled, at: Date.now() }));
      } catch {}
      return disabled;
    } catch {
      return null;
    }
  }
  function parseSavedVolume(saved) {
    return saved &&
      typeof saved === 'object' &&
      Number.isFinite(saved.volume) &&
      saved.volume >= 0 &&
      saved.volume <= 1
      ? { volume: saved.volume, muted: saved.muted === true }
      : null;
  }
  function readLocalVolume(win) {
    try {
      return parseSavedVolume(JSON.parse(win?.localStorage?.getItem(VOLUME_KEY) || 'null'));
    } catch {
      return null;
    }
  }
  function writeLocalVolume(win, value) {
    try {
      win?.localStorage?.setItem(VOLUME_KEY, JSON.stringify(value));
    } catch {}
  }
  function readStoredVolume(win) {
    const api = win?.browser || win?.chrome || globalThis.browser || globalThis.chrome;
    if (api?.storage?.local?.get) {
      try {
        return Promise.resolve(api.storage.local.get(VOLUME_KEY)).then(
          (res) => parseSavedVolume(res?.[VOLUME_KEY]) || readLocalVolume(win),
          () => readLocalVolume(win)
        );
      } catch {}
    }
    return Promise.resolve(readLocalVolume(win));
  }
  function writeStoredVolume(win, value) {
    const api = win?.browser || win?.chrome || globalThis.browser || globalThis.chrome;
    if (api?.storage?.local?.set) {
      try {
        Promise.resolve(api.storage.local.set({ [VOLUME_KEY]: value })).catch(() =>
          writeLocalVolume(win, value)
        );
        return;
      } catch {}
    }
    writeLocalVolume(win, value);
  }
  class Videos {
    constructor({
      doc = document,
      readSettings,
      readPreference = readAutoplayDisabled,
      readDirect = null,
      readVolume = null,
      saveVolume = null,
      observe = true,
      landing
    } = {}) {
      this.doc = doc;
      this.win = doc.defaultView;
      this.settings = {};
      this.autoplayDisabled = null;
      this.players = new Set();
      this.attached = new WeakSet();
      this.previews = new WeakMap();
      this.started = new WeakSet();
      this.continued = new WeakSet();
      this.gesture = { at: -Infinity, path: [] };
      this.dead = false;
      this.active = false;
      this.observe = observe;
      this.visibilityReady = new WeakMap();
      this.fading = new WeakMap();
      this.away = new WeakMap();
      this.loops = new Map();
      this.detailEmbeds = new Set();
      this.embedAway = new Set();
      this.feedEmbeds = new Set();
      this.feedSoundEmbeds = new Set();
      this.managedViewport = new Set();
      this.menuHeldPosts = new WeakSet();
      this.postRestores = new WeakMap();
      this.playerRestores = new WeakMap();
      this.activeRestores = new Set();
      this.revealedMediaGates = new WeakSet();
      this.miniDismissed = new WeakSet();
      this.mini = null;
      this.landing = landing ?? landingPost(this.win);
      this.direct = null;
      this.directEmbed = null;
      this.endedAt = new WeakMap();
      this.hold2x = null;
      this.suppressClickUntil = -Infinity;
      this.suppressClickTarget = null;
      this.savedVolume = null;
      this.volumeSaveTimer = null;
      this.levelRevision = 0;
      this.levelled = new WeakMap();
      this.readVolume = readVolume || (() => readStoredVolume(this.win));
      this.saveVolume = saveVolume || ((val) => writeStoredVolume(this.win, val));
      this.choice = videoSettings({});
      this.frames = new RTPostModel.WeakElementMap();
      this.frameSources = new WeakMap();
      this.posters = new Map();
      this.providerPosters = new Set();
      this.posterWanted = new Map();
      this.watchedEmbeds = new RTPostModel.WeakElementMap();
      this.posterNodes = new Set();
      this.preparedPosters = new WeakSet();
      this.warmedPosters = new Map();
      this.posterQuality = new Map();
      this.posterDeferred = new Set();
      this.posterEpoch = 0;
      this.readPosters = readPosters;
      this.onGesture = (event) => {
        if (!this.active || this.dead) return;
        if (!event.isTrusted && !globalThis.__rtVideoControlTest) return;
        const path = event.composedPath();
        this.gesture = { at: performance.now(), path };
        if (this.direct) this.directGesture(event, path);
        if (this.directEmbed) this.directEmbedGesture(event, path);
        if (event.type === 'pointerdown') {
          // A press on a preview's own sound controls (mute button, volume slider) makes it the viewer's before the slider
          // moves, so the level set is kept (and remembered) instead of muted again by the preview.
          if (event.button === 0 && path.some((node) => node.matches?.(SOUND_CONTROL))) {
            const player = path.find((node) => node.matches?.(PLAYERS)),
              preview = player && this.previews.get(player);
            if (preview?.active && mediaKind(player) !== 'gif') this.promotePreview(player, 'control');
          }
          if (this.holdFor2x) this.startHold2x(event, path);
          if (event.pointerType === 'touch' || event.pointerType === 'pen')
            this.startHoldPreview(event, path);
          return;
        }
        if (event.type === 'click' && event.button === 0) {
          if (
            performance.now() < this.suppressClickUntil &&
            (!this.suppressClickTarget || path.includes(this.suppressClickTarget))
          ) {
            this.suppressClickUntil = -Infinity;
            this.suppressClickTarget = null;
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
          }
          const gate = path.find((node) => node.matches?.(NSFW_GATE + '[blurred]'));
          const card = gate?.closest('shreddit-post[id]');
          if (
            card &&
            gate.closest(POST_MEDIA) &&
            nativeRevealButton(gate) &&
            path.includes(gate.shadowRoot) &&
            card.id !== 't3_' + postId(this.win.location.pathname)
          ) {
            this.revealedMediaGates.add(gate);
          }
        }
        const lite = path.find((node) => node.matches?.('lite-youtube,lite-vimeo')),
          embed = path.find((node) => node.matches?.(ANY_EMBED));
        if (
          event.type === 'click' &&
          event.button === 0 &&
          lite &&
          this.feedEmbed(embed) &&
          this.ePreview?.embed !== embed
        ) {
          embed.dataset.rtEmbedUsed = '1';
          if (this.startMode('embed') !== 'default') this.watchFeedSound(embed);
        }
        const player = path.find((node) => node.matches?.(MEDIA_NODES));
        if (!player || closedThread(player)) return;
        this.attach(player);
        const video = this.video(player);
        if (event.type === 'click' && event.button === 0) {
          this.handleVideoClick(player, video, event, path);
        } else if (video && !video.paused && this.previews.get(player)?.video !== video) {
          this.started.add(video);
        }
      };
      this.onPointerMove = (event) => {
        if (event.pointerType === 'mouse') this.pointer = { x: event.clientX, y: event.clientY };
        const held = this.holdPreview;
        if (held && !held.engaged && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 10)
          this.endHoldPreview(false);
        if (!this.hold2x || this.hold2x.engaged) return;
        if (Math.hypot(event.clientX - this.hold2x.x, event.clientY - this.hold2x.y) > 10)
          this.endHold2x(false);
      };
      this.onPointerEnd = (event) => {
        this.endHold2x(event.type === 'pointerup');
        this.endHoldPreview(event.type === 'pointerup');
      };
      this.onPreviewActivation = (event) => {
        if (!this.active || this.doc.hidden || (!event.isTrusted && !globalThis.__rtVideoControlTest)) return;
        if (
          event.type === 'keydown' &&
          (event.repeat || event.key === 'Escape' || event.metaKey || event.ctrlKey || event.altKey)
        )
          return;
        if (event.button > 0 || event.isPrimary === false || this.holdPreview || this.hold2x) return;
        // Taps on the selected player or on header/search/dialog/button UI controls are left alone.
        const activationPath = event.composedPath();
        if (activationPath.some((node) => node.matches?.(MEDIA_NODES + ',' + ANY_EMBED))) return;
        if (activationPath.some((node) => node.matches?.(UI_CONTROL_SEL))) return;
        const retryHover = this.previewNeedsActivation === 'hover';
        const retryInView =
          this.previewNeedsActivation === 'view' ||
          this.loopNeedsActivation ||
          [...this.loops.values()].some((video) => video.paused) ||
          (this.viewing && this.video(this.hovered)?.paused);
        this.previewNeedsActivation = false;
        this.loopNeedsActivation = false;
        if (retryInView) this.pickInView(true, true);
        if (retryHover) this.recheckPointer();
        const preview = this.ePreview;
        if (
          preview?.active &&
          (preview.view || preview.startedBeforeActivation) &&
          !this.outsideViewport(preview.embed)
        )
          this.retryEmbedPreview(preview);
      };
      this.onViewerState = () => {
        if (this.doc.documentElement.hasAttribute('data-rt-vs-viewer')) {
          this.endHoldPreview(false);
          this.stopHover();
          for (const player of [...this.loops.keys()]) this.stopLoop(player);
        } else if (this.inView) this.settle();
        else this.recheckPointer();
      };
      this.onContextMenu = (event) => {
        if (this.hold2x?.engaged || this.holdPreview) event.preventDefault();
      };
      this.onHover = (event) => this.hover(event);
      this.onTabVisibility = () => {
        if (this.doc.hidden) {
          this.stopHover();
          this.endHold2x(false);
          for (const player of [...this.loops.keys()]) this.stopLoop(player);
          return;
        }
        // Granting Direct embed controls happens in the popup, away from this tab.
        this.refreshDirect();
        if (this.inView) this.settle();
        else this.recheckPointer();
      };
      this.onCommentToggle = (event) => {
        if (commentOf(event.target)) this.syncCommentVisibility();
      };
      // Phones, like YouTube's feed: a preview starts once scrolling has stopped for a moment.
      this.onScroll = () => {
        if (this.hold2x && !this.hold2x.engaged) this.endHold2x(false);
        if (this.holdPreview && !this.holdPreview.engaged) this.endHoldPreview(false);
        if (
          this.ePreview?.embed &&
          (!this.ePreview.embed.isConnected || this.outsideViewport(this.ePreview.embed))
        )
          this.stopEmbed();
        if (this.inView) this.settle();
        else if (this.pointer) {
          this.win.clearTimeout(this.pointerTimer);
          this.pointerTimer = this.win.setTimeout(() => this.recheckPointer(), 150);
        }
        // At most once a frame, and not at all once a scan found no embed to start on this post.
        if (
          this.landing &&
          this.directOpen !== 'default' &&
          !this.directEmbedNone &&
          !this.directScrollFrame &&
          (!this.directEmbed || (this.directEmbed.phase === 'start' && !this.directEmbed.ended))
        )
          this.directScrollFrame = this.win.requestAnimationFrame(() => {
            this.directScrollFrame = 0;
            this.applyDirectEmbed(true);
          });
      };
      this.onRemember = (event) => this.remember(event);
      this.onVisualContinue = (event) => this.continueFromVisual(event.detail);
      this.onEmbedLink = (event) => {
        const path = event.composedPath(),
          embed = path.find((node) => node.matches?.(ANY_EMBED)),
          link = path.find((node) => node.matches?.('a[href]'));
        if (!embed || !link || !this.blockEmbedLinks(!this.isDetailEmbed(embed))) return;
        if (/^https?:/.test(link.href) && new URL(link.href).origin !== this.win.location.origin) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      };
      this.onRoute = () => {
        this.previewNeedsActivation = this.loopNeedsActivation = false;
        this.hideSoundPrompt();
        this.endHoldPreview(false);
        this.stopHover();
        this.endHold2x(false);
        this.exitMini(false);
        this.clearPostRestores(true);
        this.handoff();
        this.adoptResultOpen();
        this.schedule();
        this.queueLeftBehind();
      };
      this.onBack = () => {
        this.previewNeedsActivation = this.loopNeedsActivation = false;
        this.stopHover();
        this.endHold2x(false);
        this.exitMini(false);
        this.clearPostRestores(true);
        this.clearHandoff();
        this.clearEmbedHandoff();
        this.directPlayer();
      };
      this.onMiniDismissed = (event) => {
        const node = event.target;
        if (node) this.miniDismissed.add(node);
        if (this.mini?.slot) this.io?.unobserve(this.mini.slot);
        this.mini = null;
      };
      this.onPageExit = () => {
        const pending = this.activeHandoff();
        if (pending?.sourceVideo) {
          this.updatePlayback(pending);
          this.saveHandoff();
        }
        this.win.clearTimeout(this.expiry);
        this.pending?.layoutObserver?.disconnect();
        this.releaseHeldVideo();
        this.releaseHeldEmbed();
        this.exitMini(false);
        this.endHold2x(false);
        this.stopHover();
        this.pending = null;
      };
      // The page bridge reports a YouTube player that started (by its own controls, a preview or a continuation).
      this.onEmbedPlaying = (event) => {
        const embed = event.target;
        if (!embed?.matches?.(EMBED)) return;
        if (this.embedPending?.held) {
          if (this.embedPending.source === embed) return;
          if (this.isDetailEmbed(embed)) {
            embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
            return;
          }
        }
        if (this.directEmbedBlocks(embed)) {
          embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
          return;
        }
        if (
          this.startMode('embed') === 'play' &&
          this.feedEmbed(embed) &&
          embed.dataset.rtEmbedUsed !== '1'
        ) {
          embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
          this.cover(embed, true);
          return;
        }
        if (this.ePreview?.embed === embed) this.ePreview.playing = true;
        if (this.ePreview?.embed !== embed) this.rememberedEmbedVolume(embed);
        this.exclusive(embed);
      };
      this.onEmbedPaused = (event) => {
        const embed = event.target;
        if (embed?.matches?.(EMBED) && this.ePreview?.embed === embed) this.ePreview.playing = false;
      };
      // The page bridge reports a level the viewer set in a YouTube player.
      this.onEmbedLevel = (event) => {
        const embed = event.target;
        if (!embed?.matches?.(EMBED)) return;
        let level = null;
        try {
          level = JSON.parse(embed.dataset.rtLevel);
        } catch {}
        delete embed.dataset.rtLevel;
        if (level && this.ePreview?.embed !== embed) this.recordEmbedLevel(embed, level);
      };
      this.onVolumeStored = (event) => {
        if (event.key === VOLUME_KEY) {
          try {
            this.takeSaved(parseSavedVolume(JSON.parse(event.newValue)));
          } catch {}
        }
      };
      // Clicking into an embed's player moves focus into its iframe (the page sees a blur): that embed is in use, so other
      // videos pause (when singleVideo is on), and opening its post carries it over (when videoOpenPost is on).
      this.onFrameFocus = () =>
        this.win.setTimeout(() => {
          if (!this.active || this.dead) return;
          const active = this.doc.activeElement;
          if (!active?.matches?.(ANY_EMBED)) return;
          if (this.directEmbed?.embed === active) this.endDirectEmbed();
          active.dataset.rtEmbedUsed = '1';
          this.dropShield(active);
          if (this.feedEmbed(active) && this.startMode('embed') !== 'default') this.watchFeedSound(active);
          this.exclusive(active);
        }, 0);
      this.onFrameMessage = (event) => {
        if (!this.active || !event.source) return;
        let frame = this.frameSources.get(event.source)?.deref();
        if (
          !frame &&
          event.data?.rtMedia === 'hello' &&
          embedHosts?.allOrigins.includes(event.origin + '/*')
        ) {
          const candidate = this.findFrame(event.source);
          if (candidate && event.origin === this.embedOrigin(candidate)) frame = candidate;
        }
        if (!frame?.isConnected || frame.contentWindow !== event.source) return;
        const state = this.frameState(frame);
        if (event.data?.rtMedia && event.origin === this.embedOrigin(frame)) {
          const method = event.data.rtMedia;
          if (method === 'hello') {
            const first = !state.direct,
              embed = embedOfFrame(frame);
            state.direct = true;
            state.lapsed = false;
            state.pendingStart = null;
            state.queue.clear();
            // Visual search asks only a player whose script answers (visual-search.js, embedFrame).
            frame.dataset.rtDirect = 'true';
            if (typeof event.data.playing === 'boolean') state.playing = event.data.playing;
            if (state.playing) state.played = true;
            if (this.ePreview?.embed === embed && typeof event.data.playing === 'boolean')
              this.ePreview.playing = event.data.playing;
            if (this.ePreview?.frame?.frame === frame) {
              // A preview that began behind the click layer continues layerless: the frame reports taps itself.
              const preview = this.ePreview;
              if (preview.active && !preview.direct) {
                preview.layer?.remove();
                preview.layer = null;
                preview.sound = null;
                preview.direct = true;
                this.postDirect(frame, 'preview', { on: true });
              }
              this.labelEmbedSound(preview);
            } else if (this.ePreview?.ytDirect && this.ePreview.embed === embed) {
              this.ePreview.ytFrame = frame;
              this.postDirect(frame, 'preview', { on: true });
            }
            this.win.clearTimeout(state.helloTimer);
            state.helloTimer = null;
            this.framePolicy(frame, state.block, true);
            this.applyDirectEmbed();
            this.syncDirectEnhancements(frame);
            if (state.directSound) {
              this.postDirect(frame, state.directSound);
              state.directSound = '';
            }
            if (state.directSeek) {
              const req = state.directSeek;
              state.directSeek = null;
              this.postDirect(frame, 'seek', req);
            } else if (state.directPlayback) {
              this.postDirect(frame, state.directPlayback);
              state.directPlayback = '';
            } else if (this.embedPending?.frame !== frame) {
              if (this.embedPending?.held && this.isDetailEmbed(embed)) this.postDirect(frame, 'pause');
              else if (this.feedEmbed(embed) && this.startMode('embed') !== 'default')
                this.postDirect(frame, this.idleChoice(frame));
              else if (first) this.postDirect(frame, 'release');
            }
            if (this.isDetailEmbed(embed) && this.scrollAway !== 'default') this.manageViewport(embed, true);
            if (event.data.rendered === true) this.embedRendered(frame, state);
            this.embedHandoff();
          } else if (state.direct && method === 'rendered') this.embedRendered(frame, state);
          else if (state.direct && method === 'progress') {
            const { time, muted } = event.data;
            if (Number.isFinite(time) && time >= 0 && time <= 86400 && typeof muted === 'boolean')
              state.progress = { time, muted };
          } else if (state.direct && method === 'level') {
            if (!(this.ePreview?.embed === embedOfFrame(frame)))
              this.recordEmbedLevel(frame, { volume: event.data.volume, muted: event.data.muted });
          } else if (state.direct && ['play', 'pause'].includes(method))
            this.framePlayback(frame, state, method, event.data.user === true, event.data.restore === true);
          else if (state.direct && (method === 'tap' || method === 'take')) {
            const preview = this.ePreview;
            if (preview?.active && (preview.frame?.frame === frame || preview.ytFrame === frame)) {
              if (method === 'tap') this.useEmbed(preview, false);
              // A press on the player's own controls: it is the viewer's as it stands, with whatever that press did to it.
              else this.promoteEmbed(preview, false, false, true);
            }
          }
          return;
        }
        if (state.direct) return;
        const level = frameLevel(state.kind, event.data);
        if (level) this.frameLevelReport(frame, state, level);
        const kind = frameEvent(state.kind, event.data);
        if (kind && !state.readySeen) {
          state.readySeen = true;
          state.pendingStart = null;
          this.flushFrameCommands(frame, state);
          this.subscribe(frame, state);
        }
        this.framePlayback(frame, state, kind);
      };
      this.readPreference = readPreference;
      this.preference = null;
      // Whether direct embed controls are on: then a player that starts by itself is held on its first frame, not unloaded.
      this.directReady = false;
      this.readDirect = readDirect;
      this.directOrigins = new Set();
      const direct = Promise.resolve(readDirect?.()).then(
        (value) => this.setDirect(value),
        () => {}
      );
      const vol = Promise.resolve(this.readVolume?.()).then(
        (value) => {
          if (value && typeof value === 'object') this.savedVolume = value;
        },
        () => {}
      );
      this.ready = Promise.all([readSettings?.(), direct, vol]).then(
        ([s]) => {
          this.configure(s || {});
        },
        () => this.configure({})
      );
    }
    isPassive(c = this.choice) {
      return (
        c.videoStart === 'default' &&
        c.embedStart === 'default' &&
        c.gifStart === 'default' &&
        c.mediaClickAction === 'default' &&
        c.embedBlockLinks === 'off' &&
        !c.singleVideo &&
        !c.volumeMemory &&
        c.videoScrollAway === 'default' &&
        c.videoOpenPost === 'default' &&
        !c.holdFor2x &&
        c.loopPolicy === 'default' &&
        c.streamQuality === 'auto' &&
        (c.videoDirectOpen || 'default') === 'default'
      );
    }
    activate() {
      if (this.active || this.dead) return;
      this.active = true;
      const doc = this.doc,
        win = this.win;
      // A click follows the browser's activation of the tap, and avoids retrying as a finger lifts after scrolling.
      for (const type of ['click', 'keydown']) win.addEventListener(type, this.onPreviewActivation, true);
      for (const type of ['pointerdown', 'keydown', 'click'])
        doc.addEventListener(type, this.onGesture, true);
      doc.addEventListener('pointermove', this.onPointerMove, true);
      for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, this.onPointerEnd, true);
      doc.addEventListener('contextmenu', this.onContextMenu, true);
      for (const type of ['pointerover', 'pointerout']) doc.addEventListener(type, this.onHover, true);
      doc.addEventListener('visibilitychange', this.onTabVisibility);
      doc.addEventListener('toggle', this.onCommentToggle, true);
      win.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
      doc.addEventListener('click', this.onRemember, true);
      for (const type of ['click', 'auxclick']) doc.addEventListener(type, this.onEmbedLink, true);
      doc.addEventListener('reddit:route', this.onRoute);
      doc.addEventListener('rt-visual-continue', this.onVisualContinue);
      doc.addEventListener('rt-media-viewer-state', this.onViewerState);
      doc.addEventListener('rt-embed-playing', this.onEmbedPlaying);
      doc.addEventListener('rt-embed-paused', this.onEmbedPaused);
      doc.addEventListener('rt-embed-level', this.onEmbedLevel);
      win.addEventListener('storage', this.onVolumeStored);
      doc.addEventListener('rt-mini-dismissed', this.onMiniDismissed);
      win.addEventListener('blur', this.onFrameFocus);
      win.addEventListener('message', this.onFrameMessage);
      win.addEventListener('popstate', this.onBack);
      win.addEventListener('pagehide', this.onPageExit);
      this.io =
        typeof IntersectionObserver === 'function'
          ? new IntersectionObserver((entries) => this.onVisibility(entries), {
              threshold: [0, 0.5, IN_VIEW, 1]
            })
          : null;
      const screen = win.innerHeight || 800;
      this.posterIO =
        typeof IntersectionObserver === 'function'
          ? new IntersectionObserver(
              (entries) => {
                if (this.dead || !this.active) return;
                for (const entry of entries)
                  if (entry.isIntersecting && this.posterDeferred.has(entry.target))
                    this.paintPoster(entry.target);
              },
              { rootMargin: `${Math.round(screen * 1.5)}px 0px ${screen * 5}px 0px` }
            )
          : null;
      this.mo = this.observe ? new MutationObserver((records) => this.handleMutations(records)) : null;
      this.mo?.observe(doc.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['collapsed', 'blurred']
      });
      if (this.observe && win.customElements && !this.waitingForMediaDefinitions) {
        this.waitingForMediaDefinitions = true;
        for (const tag of ['shreddit-player', 'shreddit-player-2', 'shreddit-embed']) {
          if (!win.customElements.get(tag)) win.customElements.whenDefined(tag).then(() => this.schedule());
        }
      }
    }
    deactivate() {
      if (!this.active) return;
      this.active = false;
      // Fully passive again: every video gets its own loop setting back.
      for (const player of this.players) {
        const video = this.video(player);
        if (video && this.loopOriginal?.has(video)) {
          video.loop = this.loopOriginal.get(video);
          this.loopOriginal.delete(video);
        }
      }
      const doc = this.doc,
        win = this.win;
      this.mo?.disconnect();
      this.mo = null;
      win.clearTimeout(this.scanTimer);
      this.scanTimer = 0;
      if (this.directScrollFrame) win.cancelAnimationFrame(this.directScrollFrame);
      this.directScrollFrame = 0;
      this.io?.disconnect();
      this.io = null;
      this.posterIO?.disconnect();
      this.posterIO = null;
      win.clearTimeout(this.posterTimer);
      this.posterTimer = null;
      win.clearTimeout(this.settleTimer);
      win.clearTimeout(this.dwellTimer);
      win.clearTimeout(this.pointerTimer);
      win.clearTimeout(this.previewWatch);
      this.retryPreview = null;
      this.previewNeedsActivation = this.loopNeedsActivation = false;
      win.clearTimeout(this.volumeSaveTimer);
      this.volumeSaveTimer = null;
      this.stopHover();
      this.endHoldPreview(false);
      this.endHold2x(false);
      this.exitMini(false);
      for (const player of [...this.loops.keys()]) this.stopLoop(player);
      for (const [embed, obs] of this.watchedEmbeds) {
        obs.disconnect();
        this.watchedEmbeds.delete(embed);
      }
      this.releaseParkedEmbeds();
      for (const node of [...this.managedViewport]) this.manageViewport(node, false);
      for (const type of ['pointerdown', 'keydown', 'click'])
        doc.removeEventListener(type, this.onGesture, true);
      for (const type of ['click', 'keydown']) win.removeEventListener(type, this.onPreviewActivation, true);
      doc.removeEventListener('pointermove', this.onPointerMove, true);
      for (const type of ['pointerup', 'pointercancel'])
        win.removeEventListener(type, this.onPointerEnd, true);
      doc.removeEventListener('contextmenu', this.onContextMenu, true);
      for (const type of ['pointerover', 'pointerout']) doc.removeEventListener(type, this.onHover, true);
      doc.removeEventListener('visibilitychange', this.onTabVisibility);
      doc.removeEventListener('toggle', this.onCommentToggle, true);
      win.removeEventListener('scroll', this.onScroll, { capture: true });
      doc.removeEventListener('click', this.onRemember, true);
      for (const type of ['click', 'auxclick']) doc.removeEventListener(type, this.onEmbedLink, true);
      doc.removeEventListener('reddit:route', this.onRoute);
      doc.removeEventListener('rt-visual-continue', this.onVisualContinue);
      doc.removeEventListener('rt-media-viewer-state', this.onViewerState);
      doc.removeEventListener('rt-embed-playing', this.onEmbedPlaying);
      doc.removeEventListener('rt-embed-paused', this.onEmbedPaused);
      doc.removeEventListener('rt-embed-level', this.onEmbedLevel);
      win.removeEventListener('storage', this.onVolumeStored);
      doc.removeEventListener('rt-mini-dismissed', this.onMiniDismissed);
      win.removeEventListener('blur', this.onFrameFocus);
      win.removeEventListener('message', this.onFrameMessage);
      win.removeEventListener('popstate', this.onBack);
      win.removeEventListener('pagehide', this.onPageExit);
      this.players.clear();
      this.detailEmbeds.clear();
      this.feedEmbeds.clear();
      this.feedSoundEmbeds.clear();
      this.embedAway.clear();
      this.away = new WeakMap();
      this.posterDeferred.clear();
      this.posterNodes.clear();
      this.posterEpoch++;
      this.loadingPosters = false;
      for (const pending of this.warmedPosters.values()) pending.cancel(true);
      this.warmedPosters.clear();
      this.posterQuality.clear();
      this.posterWanted.clear();
      this.posters.clear();
      this.providerPosters.clear();
      this.preparedPosters = new WeakSet();
      this.gesture = { at: -Infinity, path: [] };
      this._lastAttached = null;
      this.suppressClickTarget = null;
      this.clearPostRestores(false);
      this.clearHandoff();
      this.clearEmbedHandoff();
      this.endDirect();
      this.endDirectEmbed();
      for (const [frame] of this.frames) this.dropFrameState(frame);
      this.frameSources = new WeakMap();
    }
    releaseParkedEmbeds() {
      for (const embed of this.doc.querySelectorAll(ANY_EMBED)) {
        this.uncover(embed);
        this.dropShield(embed);
        const frame = controlFrame(embed);
        if (frame?.dataset.rtParked) {
          const original = frame.dataset.rtSrc || '';
          delete frame.dataset.rtParked;
          delete frame.dataset.rtSrc;
          if (original) frame.setAttribute('src', original);
        } else {
          const direct = frame || youTubeFrame(embed);
          if (direct && this.frames.get(direct)?.direct) {
            this.postDirect(direct, 'preview', { on: false });
            this.postDirect(direct, 'release');
          }
        }
      }
    }
    syncDirectEnhancements(frame) {
      if (!this.frames.get(frame)?.direct) return;
      this.postDirect(frame, 'loop', { policy: this.loopPolicy });
      this.postDirect(frame, 'hold2x', { enabled: this.holdFor2x });
      this.postLevel(frame);
    }
    configure(settings) {
      const before = this.choice;
      this.settings = settings || {};
      this.choice = videoSettings(this.settings);
      if (this.configured && this.directOpen !== (before.videoDirectOpen || 'default')) {
        this.endDirect();
        this.endDirectEmbed();
        this.landing = '';
      }
      const root = this.doc.documentElement;
      root?.toggleAttribute?.('data-rt-embed-override', this.startMode('embed') !== 'default');
      if (this.streamQuality === 'auto') root?.removeAttribute?.('data-rt-stream-quality');
      else root?.setAttribute?.('data-rt-stream-quality', this.streamQuality);
      if (this.isPassive()) {
        this.deactivate();
        this.configured = true;
        return;
      }
      const reactivating = !this.active && this.configured;
      if (!this.active) this.activate();
      const active = this.hovered || this.ePreview?.embed,
        kind = mediaKind(active);
      if (active && this.startMode(kind, before) !== this.startMode(kind)) this.stopHover();
      if (this.startMode('gif', before) !== this.startMode('gif'))
        for (const player of [...this.loops.keys()]) this.stopLoop(player);
      if (this.startMode('embed') !== 'preview' && this.startMode('embed', before) === 'preview') {
        for (const embed of this.doc.querySelectorAll(ANY_EMBED)) this.dropShield(embed);
      }
      if (this.startMode('embed') === 'default' && this.startMode('embed', before) !== 'default') {
        for (const [embed, obs] of this.watchedEmbeds) {
          obs.disconnect();
          this.watchedEmbeds.delete(embed);
        }
        this.releaseParkedEmbeds();
      }
      if (!this.holdFor2x) this.endHold2x(false);
      if (this.scrollAway !== 'mini') this.exitMini(false);
      if (this.scrollAway === 'default') {
        this.embedAway.clear();
        this.away = new WeakMap();
        for (const node of [...this.managedViewport]) this.manageViewport(node, false);
      }
      if (!this.continueOnOpen) {
        this.clearHandoff();
        this.clearEmbedHandoff();
      } else if (!this.configured) this.restoreHandoff();
      if (this.pending?.saved?.id && this.pending.saved.id === this.landing) this.landing = '';
      for (const [frame, state] of this.frames)
        if (frame.isConnected && state.direct) this.syncDirectEnhancements(frame);
      this.configured = true;
      this.scan();
      if (reactivating && this.directReady) {
        for (const [frame] of this.frames) if (this.grantedFrame(frame)) this.postDirect(frame, 'attach');
      }
      // Visibility reports that arrived before the settings did still choose the in-view preview.
      if (this.inView) this.settle();
      else if (this.viewing || this.ePreview?.view) this.stopHover();
      this.recheckPointer();
      for (const player of this.players) {
        const video = this.video(player);
        if (!video) continue;
        if (mediaKind(player) !== 'gif') {
          this.applyLoopPolicy(player, video);
          if (
            this.volumeMemory &&
            this.savedVolume &&
            !this.previews.get(player)?.active &&
            !this._lastAttached?.has(player)
          )
            this.applySavedVolume(player, video, false);
        }
        if (
          this.blocksStart(player) &&
          !video.paused &&
          !this.started.has(video) &&
          !this.continued.has(video) &&
          !this.loops.has(player) &&
          !this.directManaged(video)
        ) {
          this.block(player, video);
        }
      }
    }
    get touch() {
      this.touchQuery ||= this.win.matchMedia?.('(hover: none) and (pointer: coarse)');
      return this.touchQuery?.matches === true;
    }
    startMode(kind, settings = this.choice) {
      return settings[kind + 'Start'];
    }
    // Whether a start Reddit makes by itself is stopped. Autoplay and Preview choose among feed and comment media only,
    // so a post's own video or GIF keeps Reddit's start there (blocking it left it paused for good, measured
    // 2026-11-23); Only when I press Play stops it everywhere.
    blocksStart(player, kind = mediaKind(player)) {
      const mode = this.startMode(kind);
      return (
        mode !== 'default' && (mode === 'play' || player.getAttribute?.('player-type') !== DETAIL_PLAYER)
      );
    }
    get clickAction() {
      return this.choice.mediaClickAction;
    }
    get clickAudio() {
      return this.choice.clickAudio;
    }
    get singleVideo() {
      return this.choice.singleVideo === true;
    }
    get volumeMemory() {
      return this.choice.volumeMemory === true;
    }
    get scrollAway() {
      return this.choice.videoScrollAway;
    }
    get pauseAway() {
      return this.choice.videoScrollAway === 'pause';
    }
    get unmutePreview() {
      return this.choice.clickAudio === 'unmute';
    }
    get continueOnOpen() {
      return this.choice.videoOpenPost === 'position' || this.choice.videoOpenPost === 'start';
    }
    get restartPreview() {
      return this.choice.videoOpenPost === 'start';
    }
    get cardClickAudio() {
      return this.choice.cardClickAudio || 'keep';
    }
    get directOpen() {
      return this.choice.videoDirectOpen || 'default';
    }
    // Whether media carried into its post should have sound. A click on the video itself (openPost sets this.opening)
    // follows clickAudio; a click on the card around it (title, body, whitespace) follows cardClickAudio.
    wantOpenSound(wasMuted, { isPreview = false } = {}) {
      if (this.opening || !this.cardOpen) return wasMuted ? this.unmutePreview : true;
      const policy = this.cardClickAudio;
      if (policy === 'unmute') return true;
      if (policy === 'muted') return false;
      return isPreview ? this.unmutePreview : !wasMuted;
    }
    get holdFor2x() {
      return this.choice.holdFor2x === true;
    }
    get loopPolicy() {
      return this.choice.loopPolicy;
    }
    get streamQuality() {
      return this.choice.streamQuality;
    }
    blockEmbedLinks(feed) {
      return (
        this.choice.embedBlockLinks === 'both' || this.choice.embedBlockLinks === (feed ? 'feed' : 'posts')
      );
    }
    get inView() {
      return kinds.some((kind) => viewMode(this.startMode(kind), this.touch));
    }
    playback(video) {
      return {
        time: video.currentTime,
        muted: video.muted,
        volume: this.fading.get(video) ?? video.volume,
        rate: video.playbackRate
      };
    }
    targetVolume(video) {
      if (this.volumeMemory && this.savedVolume && this.savedVolume.volume > 0)
        return this.savedVolume.volume;
      return video.volume > 0 ? video.volume : 0.5;
    }
    hasAudio(player, video) {
      if (player?.hasAudio === false || player?.getAttribute?.('has-audio') === 'false') return false;
      if (video && video.mozHasAudio === false) return false;
      const muteBtn = player?.shadowRoot?.querySelector?.('.mute-button');
      if (muteBtn && (muteBtn.disabled || muteBtn.getAttribute('aria-disabled') === 'true')) return false;
      return true;
    }
    // What volume memory has for an embedded player (docs/video-control-spec.md, L1–L10). Its volume is never 0, which a
    // player would show as unmuted at 0: silence is always the player's own mute.
    get embedLevel() {
      if (!this.volumeMemory || !this.savedVolume) return null;
      const { volume, muted } = this.savedVolume;
      return { volume: volume > 0 ? volume : 0, muted: muted === true || !(volume > 0) };
    }
    // Each player takes the remembered level once, and again only after another video changed it.
    takesLevel(player) {
      if (!this.embedLevel || this.levelled.get(player) === this.levelRevision) return false;
      this.levelled.set(player, this.levelRevision);
      return true;
    }
    rememberedEmbedVolume(embed) {
      if (!this.takesLevel(embed)) return;
      const { volume, muted } = this.embedLevel;
      embed.dataset.rtTargetVolume = String(volume);
      embed.dataset.rtTargetMuted = String(muted);
      embed.dispatchEvent(new this.win.Event('rt-embed-volume', { bubbles: true }));
    }
    // The same for other providers' frames. A frame with our script applies it by itself.
    rememberedFrameVolume(frame) {
      const state = this.frameState(frame);
      if (state.direct || state.kind === 'flags' || !this.takesLevel(frame)) return;
      const { volume, muted } = this.embedLevel;
      state.commandAt = this.win.performance.now();
      for (const data of levelMessages(state.kind, { volume, muted })) this.post(frame, data);
    }
    // A YouTube preview plays muted at the remembered level, so its own unmute button (or ours) brings that level, not
    // YouTube's 100, which would then be remembered as the viewer's (measured in Brave 2026-12-03).
    markPreviewLevel(embed) {
      const level = this.volumeMemory && this.savedVolume?.volume > 0 ? this.savedVolume.volume : null;
      if (level !== null) embed.dataset.rtPreviewLevel = String(level);
      else delete embed.dataset.rtPreviewLevel;
    }
    // The viewer asked for sound: a remembered mute ends.
    wantsSound() {
      if (this.embedLevel?.muted) this.keepLevel({ volume: this.embedLevel.volume || 0.5, muted: false });
    }
    // A YouTube player plays with sound: at its own volume, or the remembered one.
    embedSound(embed) {
      this.wantsSound();
      this.rememberedEmbedVolume(embed);
      const ytFrame = youTubeFrame(embed);
      if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
      embed.dispatchEvent(new this.win.Event('rt-embed-sound', { bubbles: true }));
    }
    // The viewer changed the level inside an embed. 0 is a mute: the last audible volume is kept for when sound returns.
    recordEmbedLevel(player, { volume, muted }) {
      if (
        !this.volumeMemory ||
        !Number.isFinite(volume) ||
        volume < 0 ||
        volume > 1 ||
        typeof muted !== 'boolean'
      )
        return;
      const audible = volume > 0 ? volume : this.savedVolume?.volume > 0 ? this.savedVolume.volume : 1,
        next = { volume: audible, muted: muted || volume === 0 };
      if (this.savedVolume?.volume !== next.volume || this.savedVolume?.muted !== next.muted)
        this.keepLevel(next, player);
      this.levelled.set(player, this.levelRevision);
    }
    keepLevel(value, source = null) {
      this.savedVolume = value;
      this.levelRevision++;
      this.win.clearTimeout(this.volumeSaveTimer);
      this.volumeSaveTimer = this.win.setTimeout(() => this.saveVolume(this.savedVolume), 150);
      this.shareLevel(source);
    }
    // Controlled frames keep the level themselves, for their next start.
    shareLevel(source = null) {
      for (const [frame, state] of this.frames)
        if (state.direct && frame !== source) this.postLevel(frame, true);
    }
    postLevel(frame, later = false) {
      if (!this.volumeMemory) return;
      const level = this.embedLevel || { volume: 0, muted: false };
      this.postDirect(frame, 'volume', { ...level, later });
    }
    // Another tab (or window) changed it.
    takeSaved(value) {
      if (!value || (value.volume === this.savedVolume?.volume && value.muted === this.savedVolume?.muted))
        return;
      this.savedVolume = value;
      this.levelRevision++;
      this.shareLevel();
    }
    applySavedVolume(player, video, allowUnmute = false) {
      if (!this.volumeMemory || !this.savedVolume || !video || mediaKind(player) === 'gif') return;
      const { volume, muted } = this.savedVolume;
      // The level only: never 0 (silence is a mute) and never a change of mute, which stays Reddit's or the viewer's.
      if (Number.isFinite(volume) && volume > 0 && volume <= 1) {
        if (player?.matches?.(PLAYERS)) {
          player.dataset.rtTargetVolume = String(volume);
          player.dispatchEvent(new this.win.Event('rt-video-volume', { bubbles: true }));
        }
        if (video.volume !== volume) video.volume = volume;
      }
      if (allowUnmute && !muted && volume > 0 && this.hasAudio(player, video)) {
        video.muted = false;
      } else if (allowUnmute && muted) {
        video.muted = true;
      }
    }
    recordVolume(video) {
      if (!this.volumeMemory || !video || !Number.isFinite(video.volume)) return;
      const next = { volume: Math.max(0, Math.min(1, video.volume)), muted: Boolean(video.muted) };
      if (next.volume !== this.savedVolume?.volume || next.muted !== this.savedVolume?.muted)
        this.keepLevel(next);
    }
    desiredLoop(video) {
      if (this.loopPolicy === 'always') return true;
      if (this.loopPolicy === 'never') return false;
      if (this.loopPolicy === 'short')
        return Number.isFinite(video.duration) && video.duration > 0 && video.duration < 30;
      return null;
    }
    // The video's own loop value is kept the first time a policy changes it, and put back for Default.
    applyLoopPolicy(player, video) {
      if (!video || mediaKind(player) === 'gif') return;
      this.loopOriginal ||= new WeakMap();
      if (this.loopPolicy === 'default' || !this.active) {
        if (this.loopOriginal.has(video)) {
          video.loop = this.loopOriginal.get(video);
          this.loopOriginal.delete(video);
        }
        return;
      }
      const want = this.desiredLoop(video);
      if (want === null) return;
      if (!this.loopOriginal.has(video)) this.loopOriginal.set(video, video.loop);
      video.loop = want;
    }
    startHold2x(event, path) {
      if (event.button > 0) return;
      const player = path.find((node) => node.matches?.(MEDIA_NODES));
      if (!player || closedThread(player) || mediaKind(player) === 'gif') return;
      const video = this.video(player);
      if (!video || video.paused || video.ended) return;
      if (path.some((node) => node.matches?.(PLAYER_CONTROLS + ',' + SOUND_CONTROL + ',' + PLAY_BUTTON)))
        return;
      if (path[0] !== video) return;
      const isTouch = event.pointerType === 'touch' || event.pointerType === 'pen';
      const rect = video.getBoundingClientRect();
      if (isTouch && rect.width > 0 && event.clientX - rect.left < rect.width * 0.6) return;
      this.endHold2x(false);
      const state = {
        player,
        video,
        x: event.clientX,
        y: event.clientY,
        rate: video.playbackRate || 1,
        engaged: false,
        pill: null,
        timer: null
      };
      state.timer = this.win.setTimeout(
        () => {
          if (this.hold2x !== state || this.dead || !video.isConnected || video.paused || video.ended) return;
          state.engaged = true;
          state.rate = video.playbackRate || 1;
          video.playbackRate = 2;
          const host = player.shadowRoot || player.parentElement || this.doc.body;
          if (
            host &&
            host !== this.doc.body &&
            host !== player.shadowRoot &&
            this.win.getComputedStyle(host).position === 'static'
          ) {
            state.host = host;
            state.hostPos = host.style.position;
            host.style.position = 'relative';
          }
          if (player.shadowRoot && this.win.getComputedStyle(player).position === 'static') {
            state.host = player;
            state.hostPos = player.style.position;
            player.style.position = 'relative';
          }
          const pill = this.doc.createElement('div');
          pill.dataset.rtSpeedPill = '';
          pill.textContent = '2× ▶▶';
          Object.assign(pill.style, {
            position: 'absolute',
            top: '12px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: '20',
            padding: '4px 10px',
            borderRadius: '999px',
            background: 'rgba(0,0,0,.78)',
            color: '#fff',
            font: '600 12px/16px system-ui,sans-serif',
            pointerEvents: 'none',
            letterSpacing: '0.02em'
          });
          host?.append(pill);
          state.pill = pill;
        },
        isTouch ? HOLD_2X_TOUCH_MS : HOLD_2X_MOUSE_MS
      );
      this.hold2x = state;
    }
    // Search Media tab on touch: holding a clip shows the loading ring and preloads it in parallel; once the hold
    // completes, muted playback latches on and keeps playing after lifting the finger. Holding a clip that is already
    // playing toggles it off. Moving the finger first (a scroll) or lifting early cancels cleanly.
    startHoldPreview(event, path) {
      this.endHoldPreview(false);
      if (
        event.button > 0 ||
        event.isPrimary === false ||
        !this.touch ||
        this.pending?.held ||
        this.embedPending?.held
      )
        return;
      const player = path.find((node) => node.matches?.(MEDIA_NODES));
      if (
        !player ||
        player.getAttribute('player-type') !== SEARCH_PLAYER ||
        !player.closest?.(SEARCH_TILE) ||
        closedThread(player)
      )
        return;
      // Only the player's own sliders and sound button are excluded: the tile's link and the big Play button wrap the clip.
      if (
        path
          .slice(0, path.indexOf(player))
          .some((node) =>
            node.matches?.(SOUND_CONTROL + ',input,[role="slider"],vds-time-slider,media-time-range')
          )
      )
        return;
      const video = this.video(player);
      const wasPlaying = Boolean(video && !video.paused);
      const overlayBtn = player.shadowRoot?.querySelector?.('[data-rt-video-play]') || null;
      const state = {
        player,
        overlayBtn,
        x: event.clientX,
        y: event.clientY,
        engaged: false,
        wasPlaying,
        preloading: false,
        prevMuted: video?.muted,
        ringTimer: 0,
        timer: 0
      };
      if (!wasPlaying) {
        state.ringTimer = this.win.setTimeout(() => {
          if (this.holdPreview !== state || this.dead || !player.isConnected) return;
          state.preloading = true;
          if (!state.overlayBtn)
            state.overlayBtn = player.shadowRoot?.querySelector?.('[data-rt-video-play]') || null;
          Overlay.loading(state.overlayBtn, true);
          this.attach(player);
          const v = this.video(player);
          if (v && v.paused) {
            state.prevMuted = v.muted;
            v.muted = true;
            if (v.preload === 'none' || !v.preload) v.preload = 'auto';
            this.holdFeed(player);
            if (v.readyState === 0 && (v.currentSrc || v.getAttribute('src'))) {
              try {
                v.load?.();
              } catch {}
            }
          }
        }, HOLD_RING_MS);
      }
      state.timer = this.win.setTimeout(() => {
        if (this.holdPreview !== state || this.dead || !player.isConnected) return;
        state.engaged = true;
        if (state.wasPlaying) {
          if (this.hovered === player) this.stopHover();
          else {
            const v = this.video(player);
            if (v && !v.paused) v.pause();
          }
          return;
        }
        this.stopHover();
        this.hovered = player;
        this.viewing = false;
        if (!this.startPreview(player, true)) Overlay.loading(state.overlayBtn, false);
      }, HOLD_PREVIEW_MS);
      this.holdPreview = state;
    }
    endHoldPreview(released = false) {
      const state = this.holdPreview;
      if (!state) return;
      this.holdPreview = null;
      this.win.clearTimeout(state.ringTimer);
      this.win.clearTimeout(state.timer);
      if (!state.engaged) {
        if (state.preloading) {
          Overlay.loading(state.overlayBtn, false);
          const v = this.video(state.player);
          if (v && v.paused && this.hovered !== state.player) {
            this.releaseMuted(state.player);
            if (typeof state.prevMuted === 'boolean') v.muted = state.prevMuted;
          }
        }
        return;
      }
      if (released) {
        this.suppressClickUntil = performance.now() + 500;
        this.suppressClickTarget = state.player.closest(SEARCH_TILE) || state.player;
      }
    }
    endHold2x(swallowClick = false) {
      if (!this.hold2x) return;
      const h = this.hold2x;
      this.hold2x = null;
      this.win.clearTimeout(h.timer);
      if (h.engaged) {
        try {
          h.video.playbackRate = h.rate;
        } catch {}
        h.pill?.remove();
        if (h.host) h.host.style.position = h.hostPos || '';
        if (swallowClick) {
          this.suppressClickUntil = performance.now() + 120;
          this.suppressClickTarget = h.player;
        }
      }
    }
    enterFullscreen(player, video) {
      const btn = player?.shadowRoot?.querySelector?.('.fullscreen-button, [aria-label*="fullscreen" i]');
      if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
        btn.click();
        return;
      }
      if (typeof player?.requestFullscreen === 'function') {
        Promise.resolve(player.requestFullscreen()).catch(() => {});
        return;
      }
      if (typeof video?.requestFullscreen === 'function') {
        Promise.resolve(video.requestFullscreen()).catch(() => {});
        return;
      }
      if (typeof video?.webkitEnterFullscreen === 'function') {
        try {
          video.webkitEnterFullscreen();
        } catch {}
      }
    }
    enterEmbedFullscreen(embed) {
      const frame = youTubeLite(embed)?.querySelector('iframe') || controlFrame(embed);
      if (typeof frame?.requestFullscreen === 'function') {
        Promise.resolve(frame.requestFullscreen()).catch(() => {});
        return;
      }
      if (typeof embed?.requestFullscreen === 'function') {
        Promise.resolve(embed.requestFullscreen()).catch(() => {});
      }
    }
    exitMini(dismissed = false) {
      if (!this.mini) return;
      if (this.mini.slot) this.io?.unobserve(this.mini.slot);
      this.mini = null;
      this.doc.dispatchEvent(new this.win.Event('rt-mini-exit'));
    }
    // Sound is turned on through Reddit's own volume state (the page bridge), so the post's player keeps it, then comes
    // in over 200 ms instead of at full volume.
    fadeIn(video, volume, player) {
      player?.dispatchEvent(new this.win.Event('rt-video-sound', { bubbles: true }));
      if (!(volume > 0)) {
        video.muted = false;
        return;
      }
      const begin = performance.now();
      this.fading.set(video, volume);
      video.volume = 0;
      video.muted = false;
      const step = () => {
        if (this.fading.get(video) !== volume || this.dead) return;
        const t = Math.min(1, (performance.now() - begin) / FADE_MS);
        video.volume = volume * t;
        if (t < 1) this.win.setTimeout(step, 16);
        else this.fading.delete(video);
      };
      step();
    }
    schedule() {
      if (this.scanTimer || this.dead || !this.active) return;
      this.scanTimer = this.win.setTimeout(() => {
        this.scanTimer = 0;
        this.scan();
      }, 200);
    }
    handleMutations(records) {
      if (this.dead || !this.active) return;
      const media = new Set();
      let collapsed = false;
      for (const record of records) {
        const target = record.target;
        if (target.closest?.(EMBED_UI)) continue;
        if (record.attributeName === 'collapsed' && target.matches(COMMENT)) collapsed = true;
        if (record.attributeName === 'blurred') {
          for (const node of target.querySelectorAll(DISCOVERY_NODES)) media.add(node);
          continue;
        }
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node.nodeType !== 1 || node.matches(EMBED_UI)) continue;
          const parent = target.closest?.(DISCOVERY_NODES);
          if (parent) media.add(parent);
          if (node.matches(DISCOVERY_NODES)) media.add(node);
          for (const descendant of node.querySelectorAll(DISCOVERY_NODES)) media.add(descendant);
        }
      }
      if (collapsed) this.syncCommentVisibility();
      if (!media.size) return;
      const connected = [];
      const embeds = [];
      for (const node of media) {
        if (!node.isConnected) {
          this.forgetMedia(node);
          continue;
        }
        if (node.matches(ANY_EMBED)) embeds.push(node);
        else if (node.matches(MEDIA_NODES)) connected.push(node);
      }
      this.scanMedia(connected, embeds);
    }
    forgetMedia(node) {
      this.posterNodes.delete(node);
      this.stopDeferringPoster(node);
      this.manageViewport(node, false);
      const observer = this.watchedEmbeds.get(node);
      if (observer) {
        observer.disconnect();
        this.watchedEmbeds.delete(node);
      }
      if (node.matches(ANY_EMBED)) {
        this.dropFrameState(controlFrame(node));
        this.dropFrameState(youTubeFrame(node));
      }
      if (this.ePreview?.embed === node) this.stopEmbed();
      if (this.hovered === node) this.stopHover();
      this.stopWatchingFeedSound(node);
      this.feedEmbeds.delete(node);
      this.detailEmbeds.delete(node);
      this.embedAway.delete(node);
      this.stopLoop(node);
      this.players.delete(node);
      this.previews.delete(node);
      this.io?.unobserve(node);
    }
    scan() {
      if (!this.active || this.dead) return;
      for (const node of this.posterNodes) if (!node.isConnected) this.posterNodes.delete(node);
      for (const node of this.managedViewport) if (!node.isConnected) this.manageViewport(node, false);
      for (const [embed, observer] of this.watchedEmbeds)
        if (!embed.isConnected) {
          observer.disconnect();
          this.watchedEmbeds.delete(embed);
        }
      for (const node of this.posterDeferred) if (!node.isConnected) this.stopDeferringPoster(node);
      for (const embed of this.feedSoundEmbeds)
        if (!embed.isConnected || !this.feedEmbed(embed)) this.stopWatchingFeedSound(embed);
      for (const embed of this.feedEmbeds)
        if (!embed.isConnected || this.isDetailEmbed(embed)) {
          if (this.ePreview?.embed === embed) this.stopEmbed();
          this.feedEmbeds.delete(embed);
          this.io?.unobserve(embed);
        }
      if (this.ePreview?.embed && !this.ePreview.embed.isConnected) this.stopEmbed();
      for (const player of this.players)
        if (!player.isConnected) {
          this.forgetMedia(player);
        }
      for (const embed of this.detailEmbeds)
        if (!embed.isConnected || !this.isDetailEmbed(embed)) {
          this.detailEmbeds.delete(embed);
          this.embedAway.delete(embed);
          this.io?.unobserve(embed);
          this.manageViewport(embed, false);
        }
      this.scanMedia(this.doc.querySelectorAll(MEDIA_NODES), this.doc.querySelectorAll(ANY_EMBED));
    }
    scanMedia(players, embeds) {
      const embedOverride = this.startMode('embed') !== 'default';
      const manageDetail = this.scrollAway !== 'default';
      const attachedNow = new Set();
      for (const player of players) {
        const had = this.players.has(player);
        this.attach(player);
        Overlay.styleNative(player.shadowRoot?.querySelector('shreddit-media-ui')?.shadowRoot);
        if (feedPlayer(player)) Overlay.bindPlayer(player);
        if (!had && this.players.has(player)) attachedNow.add(player);
        if (this.startMode(mediaKind(player)) !== 'default' && feedPlayer(player)) this.observePoster(player);
        if (player.matches(PLAYERS)) this.manageViewport(player, manageDetail && this.isDetailMedia(player));
      }
      this._lastAttached = attachedNow;
      if (attachedNow.size || (this.retryPreview && !this.retryPreview.isConnected)) this.retryPreview = null;
      if (attachedNow.size) this.recheckPointer();
      for (const embed of embeds) {
        if (embedOverride) {
          this.watchEmbed(embed);
          if (this.configured && this.stillWanted(embed)) this.observePoster(embed);
        }
        const frame = controlFrame(embed) || youTubeFrame(embed),
          state = frame && this.frameState(frame);
        if (state) this.framePolicy(frame, this.blockEmbedLinks(!this.isDetailEmbed(embed)));
        if (!this.isDetailEmbed(embed)) {
          if (
            embedOverride &&
            !this.feedEmbeds.has(embed) &&
            (this.feedEmbed(embed) || this.stillWanted(embed))
          ) {
            this.feedEmbeds.add(embed);
            this.io?.observe(embed);
          }
          continue;
        }
        if (manageDetail) this.trackDetailEmbed(embed, state);
      }
      if (this.configured && embedOverride) this.parkIdle(embeds);
      this.handoff();
      this.embedHandoff();
      this.applyDirect();
      this.applyDirectEmbed();
    }
    trackDetailEmbed(embed, state) {
      if (this.scrollAway === 'default') return;
      if (!this.detailEmbeds.has(embed)) {
        this.detailEmbeds.add(embed);
        this.io?.observe(embed);
      }
      if (state === undefined) {
        const frame = controlFrame(embed);
        state = frame && this.frameState(frame);
      }
      this.manageViewport(
        embed,
        embed.matches(EMBED) || Boolean(state && (state.direct || state.kind !== 'flags'))
      );
    }
    attach(player) {
      const direct = player.matches('video'),
        root = direct ? player : player.shadowRoot;
      if (this.players.has(player) || !root) return;
      this.players.add(player);
      this.io?.observe(player);
      if (this.inView && !this.viewing) this.settle();
      const video = this.video(player);
      if (video && mediaKind(player) !== 'gif') {
        this.applyLoopPolicy(player, video);
        if (this.volumeMemory && this.savedVolume && !this.previews.get(player)?.active)
          this.applySavedVolume(player, video, false);
      }
      if (this.attached.has(player)) return;
      this.attached.add(player);
      if (direct) player.controls = true;
      root.addEventListener(
        'play',
        (event) => {
          if (this.active && !this.dead) this.onPlay(player, event);
        },
        true
      );
      root.addEventListener(
        'timeupdate',
        (event) => {
          if (this.active && !this.dead) this.onTime(event);
        },
        true
      );
      root.addEventListener(
        'pause',
        (event) => {
          if (!this.active || this.dead) return;
          if (event.target.paused) this.continued.delete(event.target);
          if (
            this.direct?.phase === 'trial' &&
            this.direct.video === event.target &&
            !this.userStarted(player)
          )
            this.directFallback(this.direct);
        },
        true
      );
      // Reddit re-applies its saved volume when a video starts; a preview stays muted until it plays for real.
      root.addEventListener(
        'volumechange',
        (event) => {
          if (!this.active || this.dead) return;
          const preview = this.previews.get(player);
          if (preview?.active && preview.video === event.target && !event.target.muted) {
            event.target.muted = true;
            return;
          }
          if (this.directKeepsMuted(player, event.target)) return;
          if (
            this.volumeMemory &&
            mediaKind(player) !== 'gif' &&
            !this.fading.has(event.target) &&
            (this.started.has(event.target) || this.userStarted(player))
          ) {
            this.recordVolume(event.target);
          }
        },
        true
      );
      root.addEventListener(
        'durationchange',
        (event) => {
          if (!this.active || this.dead) return;
          if (mediaKind(player) !== 'gif') this.applyLoopPolicy(player, event.target);
        },
        true
      );
      root.addEventListener(
        'ended',
        (event) => {
          if (!this.active || this.dead || mediaKind(player) === 'gif') return;
          const v = event.target,
            want = this.desiredLoop(v);
          if (want === true) {
            v.currentTime = 0;
            this.play(player, v)?.catch?.(() => {});
          } else if (want === false) {
            this.endedAt.set(player, performance.now());
          }
        },
        true
      );
      root.addEventListener(
        'loadedmetadata',
        (event) => {
          if (!this.active || this.dead) return;
          const preview = this.previews.get(player);
          if (mediaKind(player) !== 'gif') {
            this.applyLoopPolicy(player, event.target);
            if (this.volumeMemory && this.savedVolume && !preview?.active)
              this.applySavedVolume(player, event.target, false);
          }
          if (preview?.active && preview.video === event.target) {
            if (preview.resumeTime > 0.25 && Math.abs(event.target.currentTime - preview.resumeTime) > 0.25) {
              const clamped =
                Number.isFinite(event.target.duration) && event.target.duration > 0
                  ? Math.min(preview.resumeTime, Math.max(0, event.target.duration - 0.1))
                  : preview.resumeTime;
              try {
                event.target.currentTime = clamped;
              } catch {}
              preview.resumeTime = 0;
            }
            this.playPreview(player, preview);
          } else if (this.retryPreview === player) {
            this.retryPreview = null;
            this.recheckPointer();
            if (this.inView) this.settle();
          }
          if (this.loops.get(player) === event.target) this.playLoop(player, event.target);
          if (this.away.get(player)?.loading) this.resumeAway(player);
          this.handoff();
          this.applyDirect();
        },
        true
      );
      if (
        (commentOf(player) || (player.matches(Overlay.searchPlayer) && player.closest(SEARCH_TILE))) &&
        video &&
        !video.paused &&
        this.blocksStart(player)
      )
        this.block(player, video);
    }
    video(player) {
      return player.matches('video') ? player : player.shadowRoot?.querySelector('video') || null;
    }
    isDetailMedia(player) {
      const id = postId(this.win.location.pathname),
        comment = commentOf(player);
      return Boolean(
        id &&
          (comment
            ? comment.getAttribute('postid') === 't3_' + id
            : player.getAttribute('player-type') === DETAIL_PLAYER &&
              player.getAttribute('post-id') === 't3_' + id)
      );
    }
    isDetailEmbed(embed) {
      const id = postId(this.win.location.pathname);
      return Boolean(
        id &&
          embed?.closest('shreddit-post')?.id === 't3_' + id &&
          !embed.closest('shreddit-feed,shreddit-comment')
      );
    }
    manageViewport(node, enabled) {
      if (enabled) {
        if (this.managedViewport.has(node)) return;
        if (
          !node.dispatchEvent(
            new this.win.Event('rt-manage-media-viewport', { bubbles: true, cancelable: true })
          )
        )
          this.managedViewport.add(node);
      } else if (this.managedViewport.delete(node)) {
        node.dispatchEvent(new this.win.Event('rt-restore-media-viewport', { bubbles: true }));
      }
    }
    userStarted(player) {
      return performance.now() - this.gesture.at < GESTURE_MS && this.gesture.path.includes(player);
    }
    previewable(player) {
      return feedPlayer(player) || Boolean(commentOf(player) && !closedThread(player));
    }
    syncCommentVisibility() {
      for (const player of this.players) {
        if (!closedThread(player)) continue;
        if (this.hovered === player) this.stopHover();
        this.stopLoop(player);
        this.away.delete(player);
        delete player.dataset.rtPausedAway;
        const video = this.video(player);
        if (video && !video.paused) video.pause();
      }
      if (this.inView) this.settle();
    }
    // A preview belongs to its post card: moving to the title, flair or votes keeps it; leaving the card pauses it.
    cardOf(player) {
      return (
        (commentOf(player) ? player.closest('figure') : player.closest(SEARCH_TILE + ',shreddit-post')) ||
        player.parentElement ||
        player
      );
    }
    pointerPlayer(path) {
      return (
        path.find((node) => node.matches?.(MEDIA_NODES)) ||
        path.find((node) => node.matches?.(SEARCH_TILE + ' a[href]'))?.querySelector(Overlay.searchPlayer)
      );
    }
    hover(event) {
      if (
        !this.configured ||
        this.pending?.held ||
        this.embedPending?.held ||
        event.pointerType !== 'mouse' ||
        this.doc.documentElement.hasAttribute('data-rt-vs-viewer') ||
        (!event.isTrusted && !globalThis.__rtVideoControlTest)
      )
        return;
      const path = event.composedPath(),
        to = event.relatedTarget,
        within = (node, root) => Boolean(node?.nodeType && (node === root || root.contains(node)));
      if (this.embedHover(event, path, to, within)) return;
      const current = this.hovered,
        card = current && this.cardOf(current),
        player = this.pointerPlayer(path);
      if (event.type === 'pointerout') {
        if (
          !current ||
          (player === current &&
            (within(to, current) ||
              (current.matches(Overlay.searchPlayer) &&
                current.closest('a[href]') &&
                within(to, current.closest('a[href]')))))
        )
          return;
        const preview = this.previews.get(current);
        // Before it plays, the preview is the player's alone; once playing, it belongs to the card.
        if (!preview?.active || !preview.played) {
          if (player === current) this.stopHover();
          return;
        }
        if (!path.includes(card) || within(to, card) || this.menuHeldPosts?.has(card)) return;
        this.win.clearTimeout(this.leaveTimer);
        this.leaveTimer = this.win.setTimeout(() => {
          if (this.hovered === current && !this.menuHeldPosts?.has(card)) this.stopHover();
        }, LEAVE_MS);
        return;
      }
      if (current && path.includes(card)) this.win.clearTimeout(this.leaveTimer);
      if (
        !player ||
        this.startMode(mediaKind(player)) !== 'preview' ||
        !this.previewable(player) ||
        event.buttons ||
        current === player
      )
        return;
      if (this.menuHeldPosts?.has(this.cardOf(player))) return;
      if (within(to, player)) return;
      this.stopHover();
      this.hovered = player;
      this.hoverTimer = this.win.setTimeout(() => this.startPreview(player), HOVER_MS);
    }
    refreshDirect() {
      if (!this.readDirect) return;
      Promise.resolve(this.readDirect()).then(
        (value) => this.setDirect(value),
        () => {}
      );
    }
    // true (original players only) or {core, origins}: extra providers count only once granted.
    // Unknown (the background did not answer) changes nothing.
    setDirect(value) {
      if (value == null) return;
      const covers = (frame) => Boolean(this.directReady && this.grantedFrame(frame)),
        before = new Map([...this.frames].map(([frame]) => [frame, covers(frame)]));
      this.directReady = value === true || value?.core === true;
      this.directOrigins = new Set(
        Array.isArray(value?.origins) ? value.origins.filter((origin) => typeof origin === 'string') : []
      );
      // The first answer is where the page starts from: nothing was taken or given back yet.
      const first = !this.directKnown;
      this.directKnown = true;
      if (first) return;
      if (this.ePreview?.ytDirect && !(this.directReady && this.originGranted('https://www.youtube.com')))
        this.stopEmbed();
      for (const [frame, state] of [...this.frames]) {
        const now = covers(frame);
        if (now === before.get(frame) || !frame.isConnected) continue;
        if (now) this.takeBack(frame, state);
        else this.letGo(frame, state);
      }
    }
    // Access went away while the player is on the page: it returns to its own behaviour (docs/popup-settings-spec.md, A5).
    letGo(frame, state) {
      if (this.ePreview?.frame?.frame === frame || this.ePreview?.ytFrame === frame) this.stopEmbed();
      this.postDirect(frame, 'detach');
      this.win.clearTimeout(state.helloTimer);
      state.helloTimer = null;
      state.direct = false;
      state.lapsed = false;
      state.progress = null;
      state.directSound = '';
      state.directPlayback = '';
      state.queue.clear();
      delete frame.dataset.rtDirect;
    }
    // Access came back: a player that already holds the script answers hello. One that loaded meanwhile has no script
    // until it loads again, so it is not waited for (A6).
    takeBack(frame, state) {
      if (state.direct) return;
      state.lapsed = true;
      state.directSound = '';
      state.directPlayback = '';
      this.postDirect(frame, 'attach');
    }
    // A pointer already resting on a video gets no new pointerover: when settings arrive, a player attaches, the tab
    // shows again or scrolling stops, the media under the last known pointer position is treated as just hovered
    // (docs/feed-controls-ux-plan.md, 11).
    recheckPointer() {
      if (
        !this.active ||
        this.dead ||
        !this.configured ||
        !this.pointer ||
        this.doc.hidden ||
        this.hovered ||
        this.ePreview
      )
        return;
      if (!kinds.some((kind) => this.startMode(kind) === 'preview')) return;
      const target = this.doc.elementFromPoint?.(this.pointer.x, this.pointer.y);
      if (!target) return;
      const path = [];
      for (let node = target; node; node = node.parentNode || node.host) path.push(node);
      path.push(this.win);
      if (!this.pointerPlayer(path) && !path.some((node) => node.matches?.(ANY_EMBED))) return;
      this.hover({
        type: 'pointerover',
        pointerType: 'mouse',
        isTrusted: true,
        buttons: 0,
        relatedTarget: null,
        composedPath: () => path
      });
    }
    // A failed start must not leave the player marked as hovered or in view: every later pointerover inside it, and every
    // in-view pick, would then return early until another video was played by hand.
    abandonPreview(player, retry = false) {
      if (this.hovered === player) {
        this.win.clearTimeout(this.hoverTimer);
        this.hovered = null;
        this.viewing = false;
      }
      if (retry) this.retryPreview = player;
    }
    startPreview(player, activated = false) {
      const video = this.video(player);
      if (this.hovered !== player) return false;
      if (!player.isConnected) {
        this.abandonPreview(player);
        return false;
      }
      if (
        this.doc.hidden ||
        closedThread(player) ||
        this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
      ) {
        this.abandonPreview(player);
        return false;
      }
      // Not hydrated yet: try again once the player attaches or reports metadata.
      if (!video) {
        this.abandonPreview(player, true);
        return false;
      }
      if (!video.paused || video.ended || this.started.has(video)) {
        this.abandonPreview(player);
        return false;
      }
      if (mediaKind(player) !== 'gif')
        for (const other of this.players) {
          const media = this.video(other);
          if (mediaKind(other) !== 'gif' && media && !media.paused && this.started.has(media)) {
            this.abandonPreview(player);
            return false;
          }
        }
      const restore = this.playerRestores?.get(player);
      let resumeTime = 0;
      if (restore) {
        const target = restore.time;
        restore.dispose();
        if (target > 0.25) {
          if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.25) {
            const clamped =
              Number.isFinite(video.duration) && video.duration > 0
                ? Math.min(target, Math.max(0, video.duration - 0.1))
                : target;
            try {
              video.currentTime = clamped;
            } catch {}
          } else if (video.readyState < 1) resumeTime = target;
        }
      }
      if (this.retryPreview === player) this.retryPreview = null;
      this.attach(player);
      const previous = this.previews.get(player);
      const preview = {
        video,
        muted: video.muted,
        active: true,
        played: previous?.video === video && previous.played,
        resumeTime
      };
      this.previews.set(player, preview);
      video.muted = true;
      this.holdFeed(player);
      if (
        activated ||
        video.readyState >= 1 ||
        (player.matches(Overlay.searchPlayer) && video.getAttribute('src'))
      )
        this.playPreview(player, preview);
      // A preview that never gets metadata or never plays is dropped, so the next hover or pick can try again.
      this.win.clearTimeout(this.previewWatch);
      this.previewWatch = this.win.setTimeout(() => {
        if (
          this.previews.get(player) === preview &&
          preview.active &&
          preview.video.paused &&
          this.hovered === player
        )
          this.failPreview();
      }, PREVIEW_STALL_MS);
      return true;
    }
    startLoop(player, activated = false) {
      const video = this.video(player);
      if (!video || this.started.has(video)) return;
      if (this.loops.get(player) === video) {
        if (activated) this.playLoop(player, video);
        return;
      }
      this.loops.set(player, video);
      video.muted = true;
      video.loop = true;
      this.holdFeed(player);
      if (activated || video.readyState >= 1) this.playLoop(player, video);
    }
    playLoop(player, video) {
      if (!closedThread(player) && video.paused)
        this.play(player, video)?.catch?.(() => {
          if (this.loops.get(player) !== video || !video.paused) return;
          this.loopNeedsActivation = true;
          this.stopLoop(player);
        });
    }
    // Previews and automatic loops hold Reddit's player muted (page bridge, rt-prepare-feed-preview); this hands it back.
    // Previews and loops hold Reddit's player muted (page bridge). The level it keeps meanwhile is the remembered one when
    // Remember volume has one; otherwise the bridge takes Reddit's saved level.
    holdFeed(player) {
      const level = this.volumeMemory && this.savedVolume?.volume > 0 ? this.savedVolume.volume : null;
      if (level !== null) player.dataset.rtHoldLevel = String(level);
      else delete player.dataset.rtHoldLevel;
      player.dispatchEvent(new this.win.Event('rt-prepare-feed-preview', { bubbles: true }));
    }
    releaseMuted(player) {
      player?.dispatchEvent?.(new this.win.Event('rt-release-feed-preview', { bubbles: true }));
    }
    stopLoop(player) {
      const video = this.loops.get(player);
      this.loops.delete(player);
      if (video) this.releaseMuted(player);
      if (video && !video.paused) video.pause();
    }
    // Playback goes through Reddit's own player (page bridge) so its controls show the playing state; a direct
    // <video>.play() left Reddit's play icon and poster up (measured 2026-11-19).
    play(player, video) {
      if (!player.dispatchEvent(new this.win.Event('rt-play-video', { bubbles: true, cancelable: true }))) {
        // Reddit's own player took the start and swallows its outcome: settle by whether the video is playing soon after,
        // so a refused start still reaches the callers' fallbacks.
        return new Promise((resolve, reject) => {
          if (!video.paused) {
            resolve();
            return;
          }
          let timer = 0;
          const done = (ok) => {
            this.win.clearTimeout(timer);
            video.removeEventListener('playing', onPlay);
            ok ? resolve() : reject(Error('Playback did not start.'));
          };
          const onPlay = () => done(true);
          video.addEventListener('playing', onPlay);
          timer = this.win.setTimeout(() => done(!video.paused), PLAY_SETTLE_MS);
        });
      }
      return video.play();
    }
    playPreview(player, preview) {
      if (preview.requested || this.hovered !== player) return;
      preview.requested = true;
      const { video } = preview;
      const waiting = () =>
        this.hovered === player && this.previews.get(player) === preview && preview.active && video.paused;
      this.play(player, video)?.catch?.(async () => {
        if (!waiting()) return;
        // A Media tile's native controller can decline playback while its viewport state catches up.
        // The same muted video can start directly without waiting for another hover or a click.
        if (player.matches(Overlay.searchPlayer) && (video.currentSrc || video.getAttribute('src'))) {
          try {
            await video.play();
            return;
          } catch {}
        }
        if (waiting()) this.failPreview();
      });
    }
    failPreview() {
      this.previewNeedsActivation = this.viewing ? 'view' : 'hover';
      this.stopHover();
    }
    stopHover() {
      this.stopEmbed();
      this.win.clearTimeout(this.hoverTimer);
      this.win.clearTimeout(this.leaveTimer);
      this.viewing = false;
      const player = this.hovered;
      this.hovered = null;
      if (player) Overlay.loading(player.shadowRoot?.querySelector?.('[data-rt-video-play]'), false);
      const preview = player && this.previews.get(player);
      if (!preview?.active) return;
      preview.active = false;
      preview.video.pause();
      this.releaseMuted(player);
      preview.video.muted = preview.muted;
      if (!preview.played) this.previews.delete(player);
    }
    // Unified Click & Audio Interaction Matrix with strict click-target isolation (video surface only; controls/card stay native).
    handleVideoClick(player, video, event, path) {
      if (!video) return;
      const restore = this.playerRestores?.get(player);
      if (restore) {
        const target = restore.time;
        restore.dispose();
        if (target > 0.25 && video.readyState >= 1 && video.currentTime < 0.25) {
          const clamped =
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.min(target, Math.max(0, video.duration - 0.1))
              : target;
          try {
            video.currentTime = clamped;
          } catch {}
        }
      }
      const preview = this.previews.get(player);
      const isPreview = Boolean(preview && preview.video === video);
      // GIFs are strictly independent and never inherit video click/audio rules.
      if (mediaKind(player) === 'gif') {
        if (isPreview) {
          this.previews.delete(player);
          this.started.add(video);
          if (this.hovered === player) {
            this.hovered = null;
            this.viewing = false;
          }
        }
        return;
      }
      if (path.some((node) => node.matches?.(SOUND_CONTROL))) {
        if (isPreview) this.promotePreview(player, 'control');
        else if (!video.paused) this.started.add(video);
        return;
      }
      const playButton = path.some((node) => node.matches?.(PLAY_BUTTON));
      if (playButton) {
        if (isPreview) {
          if (!preview.played) {
            this.stopHover();
            return;
          }
          event.preventDefault();
          event.stopImmediatePropagation();
          const wantSound = this.clickAction === 'default' ? true : this.clickAudio === 'unmute';
          this.promotePreview(player, 'inline', wantSound);
        }
        return;
      }
      // Strict isolation: never intercept native player controls (captions, scrubber, fullscreen, settings, links).
      if (path.some((node) => node.matches?.(PLAYER_CONTROLS))) return;
      if (path[0] !== video) return;
      if (isPreview && !preview.played) {
        this.stopHover();
        return;
      }
      const action = this.clickAction,
        wantSound = this.clickAudio === 'unmute';
      const detailOrComment = this.isDetailMedia(player) || Boolean(commentOf(player));
      const effective = action === 'open' && detailOrComment ? 'inline' : action;
      if (effective === 'default') {
        if (isPreview) {
          this.previews.delete(player);
          this.started.add(video);
          if (this.hovered === player) {
            this.hovered = null;
            this.viewing = false;
          }
        } else if (!video.paused) this.started.add(video);
        return;
      }
      if (effective === 'open') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!isPreview && !video.paused) {
          this.started.add(video);
          if (wantSound && video.muted && this.hasAudio(player, video))
            this.fadeIn(video, this.targetVolume(video), player);
        }
        if (this.openPost(player)) {
          if (isPreview && !this.continueOnOpen) this.promotePreview(player, 'inline', wantSound);
          return;
        }
      }
      if (effective === 'fullscreen') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (isPreview) {
          this.promotePreview(player, 'inline', wantSound);
        } else {
          this.started.add(video);
          if (wantSound && video.muted && this.hasAudio(player, video))
            this.fadeIn(video, this.targetVolume(video), player);
          else if (!wantSound) video.muted = true;
          if (video.paused) this.play(player, video)?.catch?.(() => {});
        }
        this.enterFullscreen(player, video);
        return;
      }
      // effective === 'inline' (Play/Control in feed):
      if (!video.paused) {
        if (video.muted) {
          if (wantSound && this.hasAudio(player, video)) {
            // Unmute-first priority: 1st click unmutes in place without pausing; 2nd click passes through to pause.
            event.preventDefault();
            event.stopImmediatePropagation();
            if (isPreview) this.promotePreview(player, 'inline', true);
            else {
              this.started.add(video);
              this.fadeIn(video, this.targetVolume(video), player);
            }
            return;
          }
          if (isPreview) {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.promotePreview(player, 'inline', false);
            return;
          }
          return; // Already user-owned muted (or silent video): pass through to native pause.
        }
        if (isPreview) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.promotePreview(player, 'inline', true);
        }
        return; // Already playing & unmuted: 2nd click passes through to native pause.
      }
      // Paused video clicked with inline action: start playing with chosen clickAudio.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isPreview) {
        this.promotePreview(player, 'inline', wantSound);
        return;
      }
      this.started.add(video);
      if (wantSound && this.hasAudio(player, video)) this.fadeIn(video, this.targetVolume(video), player);
      else video.muted = true;
      this.play(player, video)?.catch?.(() => {});
    }
    post(frame, data) {
      try {
        frame.contentWindow?.postMessage(
          data,
          new URL(frame.getAttribute('src') || '', this.win.location.href).origin
        );
      } catch {}
    }
    embedOrigin(frame) {
      return embedHosts?.playerOrigin(frame.getAttribute('src')) || '';
    }
    postDirect(frame, rtMedia, fields) {
      const origin = this.embedOrigin(frame);
      if (origin) frame.contentWindow?.postMessage({ rtMedia, ...fields }, origin);
    }
    held(state) {
      return Boolean(
        state.direct ||
          (this.directReady &&
            state.kind === 'flags' &&
            !state.lapsed &&
            state.frame &&
            this.grantedFrame(state.frame))
      );
    }
    // A supported player address whose provider is covered by the current grant (the original players, or an extra
    // provider granted host by host).
    grantedFrame(frame) {
      const src = frame.dataset.rtParked ? frame.dataset.rtSrc : frame.getAttribute('src');
      return this.originGranted(embedHosts?.playerOrigin(src || ''));
    }
    originGranted(origin) {
      return Boolean(origin && (!embedHosts.isExtra?.(origin) || this.directOrigins.has(origin)));
    }
    // Reddit's own lite-youtube creates its iframe only when activated, inside its shadow root: the scan never registers
    // it, so its hello is matched here.
    findFrame(source) {
      for (const embed of this.doc.querySelectorAll(ANY_EMBED)) {
        const lite = embed.shadowRoot?.querySelector('lite-youtube');
        for (const frame of [
          ...(embed.shadowRoot?.querySelectorAll('iframe') || []),
          ...(lite?.shadowRoot?.querySelectorAll('iframe') || []),
          ...(lite?.querySelectorAll('iframe') || [])
        ])
          if (frame.contentWindow === source) return frame;
      }
      return null;
    }
    // A frame the extension can drive from inside (its frame script said hello), or one expected to (Direct embed controls
    // granted and a supported player address) until it says hello or HELLO_MS pass without one. Such a player keeps its
    // own picture and controls: no still, cover or click layer is put over it.
    expectDirect(frame) {
      const state = this.frameState(frame);
      if (state.direct) return true;
      if (!this.directReady || state.noHello || state.lapsed) return false;
      if (!this.grantedFrame(frame)) return false;
      if (!frame.dataset.rtParked && !state.helloTimer)
        state.helloTimer = this.win.setTimeout(() => {
          state.helloTimer = null;
          if (state.direct || !frame.isConnected || frame.dataset.rtParked || this.dead) return;
          state.noHello = true;
          const embed = embedOfFrame(frame);
          if (
            this.active &&
            embed?.matches?.(ANY_EMBED) &&
            this.feedEmbed(embed) &&
            this.startMode('embed') !== 'default'
          )
            this.syncIdleEmbed(embed);
        }, HELLO_MS);
      return true;
    }
    dropCover(embed) {
      embed.shadowRoot?.querySelector('[data-rt-parked-cover]')?.remove();
    }
    // What a player that just loaded should do: feed players wait (on their first frame) unless chosen; others play.
    idleChoice(frame) {
      const embed = embedOfFrame(frame);
      if (!embed?.matches?.(ANY_EMBED) || !this.feedEmbed(embed)) return 'play';
      return this.ePreview?.embed === embed || embed.dataset.rtEmbedUsed === '1' ? 'play' : 'pause';
    }
    framePolicy(frame, block, force = false) {
      const state = this.frameState(frame);
      if (!force && state.block === block) return;
      state.block = block;
      this.postDirect(frame, 'policy', { block });
    }
    framePlayback(frame, state, kind, user = false, restore = false) {
      const embed = embedOfFrame(frame),
        pending = this.embedPending;
      if (kind === 'play' || kind === 'pause') {
        state.reported = kind;
        if (this.ePreview?.embed === embed) this.ePreview.playing = kind === 'play';
      }
      if (kind === 'pause') {
        state.playing = false;
        if (this.directEmbed?.frame === frame && this.directEmbed.phase === 'trial')
          this.directEmbedFallback(this.directEmbed);
      }
      if (kind !== 'play') return;
      if (restore || (state.restoringUntil && this.win.performance.now() < state.restoringUntil)) {
        if (
          state.restoringPaused &&
          !user &&
          this.ePreview?.embed !== embed &&
          embed?.dataset.rtEmbedUsed !== '1'
        ) {
          if (!state.direct) this.command(frame, 'pause');
          state.playing = false;
          return;
        }
        state.playing = true;
        return;
      }
      state.played = true;
      state.playing = true;
      if (this.directEmbedBlocks(embed, user)) {
        this.command(frame, 'pause');
        return;
      }
      if (pending?.held) {
        if (pending.frame === frame) return;
        if (this.isDetailEmbed(embed)) {
          this.command(frame, 'pause');
          return;
        }
      }
      if (!embed?.matches?.(ANY_EMBED) || this.ePreview?.embed === embed) return;
      if (this.feedEmbed(embed) && embed.dataset.rtEmbedUsed !== '1' && !user) {
        if (this.startMode('embed') === 'play') {
          this.command(frame, 'pause');
          if (!this.expectDirect(frame)) this.cover(embed, true, true);
          return;
        }
        if (this.startMode('embed') === 'preview' && state.direct) {
          this.command(frame, 'pause');
          this.ensureShield(embed);
          return;
        }
      }
      embed.dataset.rtEmbedUsed = '1';
      this.dropShield(embed);
      if (this.feedEmbed(embed) && this.startMode('embed') !== 'default') this.watchFeedSound(embed);
      this.exclusive(embed);
      this.rememberedFrameVolume(frame);
    }
    // A player without our script reports its level. Ours and a preview's are not the viewer's.
    frameLevelReport(frame, state, level) {
      const before = state.level;
      state.level = { volume: level.volume ?? before?.volume, muted: level.muted ?? before?.muted ?? false };
      if (!before || (before.volume === state.level.volume && before.muted === state.level.muted)) return;
      if (
        this.win.performance.now() - (state.commandAt ?? -Infinity) < 700 ||
        this.ePreview?.embed === embedOfFrame(frame)
      )
        return;
      this.recordEmbedLevel(frame, state.level);
    }
    frameState(frame) {
      let state = this.frames.get(frame);
      if (!state) {
        state = { kind: frameKind(frame), queue: new Map(), frame };
        this.frames.set(frame, state);
        if (state.kind !== 'flags') this.subscribe(frame, state);
        state.load = () => {
          if (!this.active || this.frames.get(frame) !== state) return;
          if (frame.contentWindow) this.frameSources.set(frame.contentWindow, new WeakRef(frame));
          if (frame.dataset.rtParked) return;
          state.lapsed = false;
          this.framePolicy(frame, state.block, true);
          if (frame.dataset.rtWaiting === '1') {
            this.win.clearTimeout(state.drawTimer);
            state.drawTimer = this.win.setTimeout(
              () => this.finishEmbedDraw(frame),
              this.held(state) ? 1800 : 400
            );
          }
          if (state.direct || state.kind === 'flags') return;
          this.subscribe(frame, state);
          this.win.clearTimeout(state.flushTimer);
          state.flushTimer = this.win.setTimeout(() => {
            state.flushTimer = 0;
            this.flushFrameCommands(frame, state, Boolean(state.readySeen));
          }, 300);
        };
        frame.addEventListener('load', state.load);
      }
      const source = frame.contentWindow;
      if (source && this.frameSources.get(source)?.deref() !== frame)
        this.frameSources.set(source, new WeakRef(frame));
      return state;
    }
    dropFrameState(frame) {
      const state = frame && this.frames.get(frame);
      if (!state) return;
      for (const timer of [state.helloTimer, state.drawTimer, state.flushTimer, state.probeTimer])
        this.win.clearTimeout(timer);
      frame.removeEventListener('load', state.load);
      delete frame.dataset.rtDirect;
      this.frames.delete(frame);
      if (frame.contentWindow) this.frameSources.delete(frame.contentWindow);
    }
    flushFrameCommands(frame, state, clear = true) {
      for (const messages of state.queue.values()) for (const data of messages) this.post(frame, data);
      if (clear) state.queue.clear();
    }
    subscribe(frame, state) {
      if (state.kind === 'playerjs')
        for (const value of ['ready', 'play', 'pause', 'ended'])
          this.post(
            frame,
            JSON.stringify({
              context: 'player.js',
              version: '0.0.11',
              method: 'addEventListener',
              value,
              listener: 'rt-' + value
            })
          );
      else if (state.kind === 'vimeo')
        for (const value of ['ready', 'play', 'pause', 'ended', 'volumechange'])
          this.post(frame, JSON.stringify({ method: 'addEventListener', value }));
      else if (state.kind === 'youtube') this.post(frame, JSON.stringify({ event: 'listening', id: 'rt' }));
    }
    // Sends now and again once the player says it is ready (commands before that are dropped by these players).
    command(frame, method, fields) {
      const state = this.frameState(frame),
        sound = method === 'mute' || method === 'unmute';
      if (!state.direct && this.embedOrigin(frame)) {
        if (sound) state.directSound = method;
        else state.directPlayback = method;
      }
      if (!state.direct && state.kind === 'flags') return false;
      if (method === 'play') {
        state.played = true;
        state.playing = true;
      } else if (method === 'pause') {
        state.playing = false;
        state.pendingStart = null;
      }
      if (state.direct) {
        this.postDirect(frame, method, fields);
        return true;
      }
      if (sound) state.commandAt = this.win.performance.now();
      const messages = [].concat(frameMessage(state.kind, method)),
        channel = sound ? 'sound' : 'playback';
      for (const data of messages) this.post(frame, data);
      state.queue.delete(channel);
      state.queue.set(channel, messages);
      // Embedly relays player.js only for some providers: a player that never answers is driven by address flags instead.
      if (state.kind === 'playerjs' && !state.readySeen && !state.probe) {
        state.probe = true;
        this.post(
          frame,
          JSON.stringify({
            context: 'player.js',
            version: '0.0.11',
            method: 'getPaused',
            listener: 'rt-probe'
          })
        );
        state.probeTimer = this.win.setTimeout(() => {
          state.probeTimer = 0;
          if (state.readySeen || state.direct || !frame.isConnected) return;
          state.kind = 'flags';
          state.queue.clear();
          const preview = this.ePreview;
          if (preview?.active && preview.frame?.frame === frame) {
            preview.frame.kind = 'flags';
            this.labelEmbedSound(preview);
          }
          if (state.pendingStart && !frame.dataset.rtParked) {
            const { src, sound } = state.pendingStart;
            allowAutoplay(frame);
            frame.setAttribute('src', flagged(src, sound));
          }
          state.pendingStart = null;
        }, PROBE_MS);
      }
      return true;
    }
    // Like Reddit's own YouTube and Vimeo placeholders: the post's preview image with a play button stands in for a
    // player that is not the one chosen to play. A player with no control protocol (RedGIFs plays itself, muted and
    // looping, as soon as it loads) is also unloaded, so it never downloads or plays unseen; one with controls stays
    // loaded and paused under the image (as YouTube's phone feed returns to the thumbnail), so it resumes where it was.
    park(embed, frame, keepCover = false, layout) {
      if (frame.dataset.rtParked) return;
      delete frame.dataset.rtWaiting;
      delete frame.dataset.rtDirect;
      this.dropShield(embed);
      const state = this.frameState(frame);
      this.win.clearTimeout(state.helloTimer);
      state.helloTimer = null;
      this.win.clearTimeout(state.drawTimer);
      state.drawTimer = null;
      state.queue.clear();
      Object.assign(state, {
        rendered: false,
        direct: false,
        readySeen: false,
        probe: false,
        directSound: '',
        directPlayback: '',
        directSeek: null,
        pendingStart: null
      });
      frame.dataset.rtSrc = frame.getAttribute('src') || '';
      frame.dataset.rtParked = '1';
      frame.setAttribute('src', 'about:blank');
      this.cover(embed, false, keepCover, layout);
    }
    cover(embed, loaded, keep = false, layout) {
      const root = embed.shadowRoot;
      if (!root) return;
      this.dropShield(embed);
      dropPreStill(root);
      const old = root.querySelector('[data-rt-parked-cover]');
      if (old) {
        if (!loaded) delete old.dataset.rtLoaded;
        if (keep) old.dataset.rtKeepCover = '';
        return;
      }
      if ((layout?.embedPosition ?? this.win.getComputedStyle(embed).position) === 'static')
        embed.style.position = 'relative';
      const cover = this.doc.createElement('div');
      cover.dataset.rtParkedCover = '';
      cover.setAttribute('role', 'button');
      cover.setAttribute('aria-label', 'Play');
      cover.tabIndex = 0;
      if (loaded) cover.dataset.rtLoaded = '';
      if (keep) cover.dataset.rtKeepCover = '';
      Object.assign(cover.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '4',
        cursor: 'pointer',
        backgroundColor: loaded ? 'transparent' : 'var(--color-neutral-background-weak,#f6f8f9)',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
        alignItems: 'center',
        justifyContent: 'center'
      });
      const play = Overlay.mark(this.doc);
      play.dataset.rtParkedPlay = '';
      play.style.position = 'relative';
      cover.append(play);
      // With no usable still: the provider's name under the play button (data-rt-placeholder).
      const name = embed.getAttribute('providername');
      if (name) {
        const label = this.doc.createElement('span');
        label.dataset.rtParkedLabel = '';
        label.textContent = name;
        Object.assign(label.style, {
          position: 'relative',
          color: 'var(--color-neutral-content,#2a3c42)',
          font: '600 13px/16px system-ui,sans-serif'
        });
        cover.append(label);
      }
      const start = (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.playCovered(embed);
      };
      cover.addEventListener('click', start);
      cover.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') start(event);
      });
      root.append(cover);
      this.paintPoster(embed, layout);
    }
    uncover(embed) {
      embed.shadowRoot?.querySelector('[data-rt-parked-cover]')?.remove();
      dropPreStill(embed.shadowRoot);
    }
    // Transparent hover-catching shield over an idle (paused/rested, non-rtEmbedUsed) activated cross-origin iframe in
    // preview mode, so re-entering anywhere on the embed reliably fires pointerover (exposed cross-origin iframes swallow it).
    dropShield(embed) {
      embed?.shadowRoot?.querySelector?.('[data-rt-embed-shield]')?.remove();
      const lite = youTubeLite(embed);
      lite?.querySelector?.('[data-rt-embed-shield]')?.remove();
      lite?.shadowRoot?.querySelector?.('[data-rt-embed-shield]')?.remove();
    }
    ensureShield(embed, layout) {
      if (!this.active || this.dead || !embed?.isConnected || this.startMode('embed') !== 'preview') return;
      if (
        !this.feedEmbed(embed) ||
        embed.dataset.rtEmbedUsed === '1' ||
        this.ePreview?.embed === embed ||
        this.embedPending?.source === embed
      )
        return;
      const root = embed.shadowRoot;
      if (!root || root.querySelector('[data-rt-parked-cover]')) return;
      let host = null,
        posNode = embed;
      if (liteYouTube(embed)) {
        const lite = youTubeLite(embed);
        if (!lite || (!lite.classList.contains('lyt-activated') && !youTubeFrame(embed))) return;
        host =
          lite.shadowRoot && !lite.querySelector('iframe') && lite.shadowRoot.querySelector('iframe')
            ? lite.shadowRoot
            : lite;
        posNode = lite;
      } else {
        const frame = controlFrame(embed);
        if (!frame || frame.dataset.rtParked) return;
        host = root;
      }
      if (host.querySelector('[data-rt-embed-shield]')) return;
      const position = posNode === embed ? layout?.embedPosition : layout?.litePosition;
      if ((position ?? this.win.getComputedStyle(posNode).position) === 'static')
        posNode.style.position = 'relative';
      const shield = this.doc.createElement('div');
      shield.dataset.rtEmbedShield = '';
      shield.setAttribute('aria-hidden', 'true');
      Object.assign(shield.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '4',
        background: 'transparent',
        cursor: 'pointer'
      });
      shield.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.playCovered(embed);
      });
      host.append(shield);
    }
    // A tap on the image plays that player, respecting clickAudio/fullscreen when configured.
    playCovered(embed) {
      this.dropShield(embed);
      const existingFrame = liteYouTube(embed) ? youTubeFrame(embed) : controlFrame(embed);
      const existingState = existingFrame && this.frames.get(existingFrame);
      if (existingState) {
        existingState.restoringUntil = 0;
        existingState.restoringPaused = false;
        existingState.directSeek = null;
        existingState.queue.delete('restore');
        if (existingState.directPlayback === 'pause') existingState.directPlayback = '';
      }
      if (this.ePreview?.embed !== embed) this.stopEmbed();
      else {
        const preview = this.ePreview;
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
        this.restoreHost(preview);
      }
      embed.dataset.rtEmbedUsed = '1';
      this.watchFeedSound(embed);
      const wantSound = this.clickAction === 'default' || this.clickAudio === 'unmute';
      const frame = controlFrame(embed);
      if (frame?.dataset.rtParked) {
        const src = frame.dataset.rtSrc;
        this.unpark(embed, frame, flagged(src, wantSound));
        if (wantSound) this.frameSound({ frame, src }, false);
        else {
          this.command(frame, 'mute');
          this.command(frame, 'play');
        }
      } else {
        this.uncover(embed);
        if (liteYouTube(embed)) {
          const lite = youTubeLite(embed),
            ytFrame = youTubeFrame(embed);
          if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
          if (lite && !lite.classList.contains('lyt-activated')) lite.click();
          else if (wantSound) this.embedSound(embed);
          else embed.dispatchEvent(new this.win.Event('rt-embed-use-muted', { bubbles: true }));
        } else {
          const player = frame || controlFrame(embed, wantSound ? 'audible' : 'muted');
          if (player) {
            if (wantSound) this.frameSound({ frame: player, src: player.src }, false);
            else {
              this.command(player, 'mute');
              this.command(player, 'play');
            }
          }
        }
      }
      if (this.clickAction === 'fullscreen') this.enterEmbedFullscreen(embed);
      this.exclusive(embed);
    }
    // A feed player that stops being the one playing goes back to its image: unloaded if it has no controls, paused
    // underneath otherwise.
    rest(embed, keepCover = false) {
      if (!this.feedEmbed(embed) || this.ePreview?.embed === embed || this.embedPending?.source === embed)
        return;
      if (this.menuHeldPosts?.has(embed.closest('shreddit-post'))) {
        this.ensureShield(embed);
        return;
      }
      this.stopWatchingFeedSound(embed);
      this.preparePoster(embed);
      if (liteYouTube(embed)) {
        if (youTubeFrame(embed) || youTubeLite(embed)?.classList.contains('lyt-activated')) {
          delete embed.dataset.rtEmbedUsed;
          if (keepCover) this.cover(embed, true, true);
          else {
            this.dropCover(embed);
            this.ensureShield(embed);
          }
        }
        return;
      }
      const frame = controlFrame(embed);
      if (!frame) return;
      delete embed.dataset.rtEmbedUsed;
      const state = this.frameState(frame);
      // A player driven from inside is paused by the caller and keeps its own paused picture and controls.
      if (this.expectDirect(frame)) {
        this.dropCover(embed);
        this.ensureShield(embed);
        return;
      }
      if (state.kind === 'flags' && !this.held(state)) this.park(embed, frame, keepCover);
      else if (!frame.dataset.rtParked) this.cover(embed, true, keepCover);
    }
    watchFeedSound(embed) {
      if (!this.io || !this.feedEmbed(embed)) return;
      this.feedSoundEmbeds.add(embed);
      this.io.observe(embed);
    }
    stopWatchingFeedSound(embed) {
      if (this.feedSoundEmbeds.delete(embed) && !this.feedEmbeds.has(embed)) this.io?.unobserve(embed);
    }
    // Queued as its post arrives; prepared at the end of the scan, nearest the screen first.
    observePoster(node) {
      if (this.preparedPosters.has(node) || this.posterNodes.has(node)) return;
      this.posterNodes.add(node);
      if (!this.posterFlush) this.posterFlush = Promise.resolve().then(() => this.preparePosters());
    }
    preparePosters() {
      this.posterFlush = null;
      if (this.dead || !this.active) return;
      const middle = (this.win.innerHeight || 800) / 2;
      const nodes = [];
      for (const node of this.posterNodes) {
        if (!node.isConnected) continue;
        const layout = node.matches(ANY_EMBED) ? this.measureEmbed(node) : null;
        const box = layout?.box || node.getBoundingClientRect();
        nodes.push({ node, layout, distance: Math.abs(box.top + box.height / 2 - middle) });
      }
      nodes.sort((a, b) => a.distance - b.distance);
      this.posterNodes.clear();
      for (const { node, layout } of nodes) {
        this.preparedPosters.add(node);
        this.preparePoster(node, layout);
      }
    }
    preparePoster(node, layout) {
      if (node.matches(ANY_EMBED)) {
        this.paintPoster(node, layout);
        return;
      }
      const card = node.closest('shreddit-post');
      const image = card?.querySelector('img[slot="thumbnail"],img[data-post-media-primary]');
      const url = [
        this.video(node)?.getAttribute('poster'),
        ...thumbAttrs(node),
        image?.currentSrc || image?.src
      ].find(posterOK);
      if (url) this.warmPoster(url);
    }
    warmPoster(url, embed) {
      if (this.dead || !this.active || this.posterQuality.has(url)) return;
      const current = this.warmedPosters.get(url);
      if (current) {
        if (embed) current.consumers.set(embed, true);
        return;
      }
      if (this.warmedPosters.size >= 48) return;
      const image = new this.win.Image();
      const consumers = new RTPostModel.WeakElementMap(),
        pending = { image, consumers };
      if (embed) consumers.set(embed, true);
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      // Update only the embeds that tried this image. Keep its settled result when discarding the preload object.
      const repaint = (event) => {
        if (this.warmedPosters.get(url) !== pending || this.dead || !this.active) return;
        pending.cancel();
        this.warmedPosters.delete(url);
        this.posterQuality.set(
          url,
          event?.type !== 'error' && image.naturalWidth >= 160 && image.naturalHeight >= 90
        );
        if (this.posterQuality.size > 512) this.posterQuality.delete(this.posterQuality.keys().next().value);
        for (const [node] of consumers) if (node.isConnected) this.paintPoster(node);
      };
      const timer = this.win.setTimeout(() => {
        pending.cancel(true);
        if (this.warmedPosters.get(url) === pending) this.warmedPosters.delete(url);
      }, 8000);
      pending.cancel = (abort) => {
        this.win.clearTimeout(timer);
        image.removeEventListener?.('load', repaint);
        image.removeEventListener?.('error', repaint);
        if (abort) image.removeAttribute?.('src');
      };
      image.addEventListener?.('load', repaint);
      image.addEventListener?.('error', repaint);
      this.warmedPosters.set(url, pending);
      image.src = url;
      image.decode?.().catch(() => {});
    }
    queuePoster(id, src) {
      if (!/^t3_[a-z0-9]+$/i.test(id || '')) return;
      if (this.posters.has(id)) {
        if (!this.providerPosters.delete(id)) return;
        src = null; // The provider image failed; try Reddit's post data without repeating the metadata request.
      }
      if (this.posterWanted.has(id)) return;
      this.posterWanted.set(id, src);
      if (!this.posterTimer && !this.loadingPosters)
        this.posterTimer = this.win.setTimeout(() => this.loadPosters(), 60);
    }
    // A still is used once it has loaded at a real size (at least 160×90); until it loads it is assumed fine.
    posterUsable(url, embed) {
      if (this.posterQuality.has(url)) return this.posterQuality.get(url);
      this.warmPoster(url, embed);
      const seen = this.warmedPosters.get(url)?.image;
      if (!seen?.complete) return true;
      return seen.naturalWidth >= 160 && seen.naturalHeight >= 90;
    }
    nativePoster(embed) {
      const image = embed
        .closest('shreddit-post')
        ?.querySelector('img[slot="thumbnail"],img[data-post-media-primary]');
      return [...embedPosters(embed), image?.currentSrc || image?.src].find(
        (url) => posterOK(url) && this.posterUsable(url, embed)
      );
    }
    stopDeferringPoster(embed) {
      if (this.posterDeferred.delete(embed)) this.posterIO?.unobserve(embed);
    }
    requestPoster(embed, id, layout) {
      const screen = this.win.innerHeight || 800,
        box = layout?.box || embed.getBoundingClientRect();
      if (this.posterIO && (box.top > screen * 6 || (box.bottom ?? box.top + box.height) < -screen * 1.5)) {
        if (!this.posterDeferred.has(embed)) {
          this.posterDeferred.add(embed);
          this.posterIO.observe(embed);
        }
        return;
      }
      this.stopDeferringPoster(embed);
      this.queuePoster(id, sourceAddress(embedAddress(embed)));
    }
    // Until Reddit's player for a card has drawn (Reddit inserts it only near the screen), the card shows its still, so
    // it never scrolls in as a black box. Players with Reddit's own placeholder (YouTube, Vimeo) already show one.
    preStill(embed, found, layout) {
      const root = embed.shadowRoot,
        id = embed.closest('shreddit-post')?.id;
      if (!root || !id) return;
      // A poster batch that lands after embed overrides were turned off must not cover a player nothing manages now.
      if (!this.active || this.startMode('embed') === 'default') {
        dropPreStill(root);
        return;
      }
      const frame = controlFrame(embed);
      const waiting = frame?.dataset.rtWaiting === '1';
      const idle = !vimeoLite(embed) && !frame && !embed.dataset.rtEmbedPreview && !embed.dataset.rtEmbedUsed;
      const wanted =
        found &&
        !youTubeLite(embed) &&
        !root.querySelector('[data-rt-parked-cover]') &&
        (waiting || idle) &&
        this.stillWanted(embed);
      let still = root.querySelector('[data-rt-pre-still]');
      if (!wanted) {
        dropPreStill(root);
        return;
      }
      if (!still) {
        if ((layout?.embedPosition ?? this.win.getComputedStyle(embed).position) === 'static')
          embed.style.position = 'relative';
        still = this.doc.createElement('img');
        still.dataset.rtPreStill = '';
        still.alt = '';
        still.referrerPolicy = 'no-referrer';
        still.decoding = 'async';
        Object.assign(still.style, {
          position: 'absolute',
          inset: '0',
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          backgroundColor: 'var(--color-neutral-background-weak,#f6f8f9)',
          zIndex: '3',
          pointerEvents: 'none'
        });
        const mark = Overlay.center(this.doc.createElement('span'));
        mark.dataset.rtPreMark = '';
        mark.hidden = true;
        mark.style.zIndex = '3';
        mark.style.pointerEvents = 'none';
        mark.append(Overlay.mark(this.doc));
        still.addEventListener('load', () => {
          mark.hidden = false;
        });
        still.addEventListener('error', () => {
          mark.hidden = true;
        });
        root.append(still, mark);
      }
      if (still.getAttribute('src') !== found) {
        still.src = found;
        const mark = root.querySelector('[data-rt-pre-mark]');
        if (mark) mark.hidden = !(still.complete && still.naturalWidth);
      }
    }
    // A player Reddit inserts keeps the still over it until it has loaded and had a moment to draw.
    awaitDraw(frame) {
      if (frame.dataset.rtWaiting) return;
      frame.dataset.rtWaiting = '1';
      this.frameState(frame).rendered = false;
    }
    embedRendered(frame, state) {
      state.rendered = true;
      this.finishEmbedDraw(frame);
    }
    finishEmbedDraw(frame) {
      if (frame.dataset.rtWaiting !== '1' || frame.dataset.rtParked) return;
      frame.dataset.rtWaiting = '0';
      const embed = embedOfFrame(frame);
      if (embed?.matches(ANY_EMBED)) this.paintPoster(embed);
    }
    paintPoster(embed, layout) {
      const id = embed.closest('shreddit-post')?.id;
      if (!id) return;
      const native = this.nativePoster(embed),
        cached = this.posters.get(id);
      const found = native || cached?.find((url) => this.posterUsable(url, embed));
      if (!found && this.stillWanted(embed)) this.requestPoster(embed, id, layout);
      else this.stopDeferringPoster(embed);
      this.preStill(embed, found, layout);
      const cover = embed.shadowRoot?.querySelector('[data-rt-parked-cover]'),
        frame = controlFrame(embed);
      if (!cover) {
        if (
          found &&
          !frame &&
          vimeoLite(embed) &&
          !embed.dataset.rtEmbedPreview &&
          !embed.dataset.rtEmbedUsed &&
          this.stillWanted(embed)
        ) {
          this.cover(embed, false, false, layout);
        }
        return;
      }
      const url = found && !('rtLoaded' in cover.dataset) ? found : '';
      if (!url && !frame && vimeoLite(embed)) {
        cover.remove();
        return;
      }
      // An <img> without a referrer: RedGIFs serves its stills only then (a CSS background sends Reddit as referrer).
      let still = cover.querySelector('[data-rt-parked-still]');
      if (url && !still) {
        still = this.doc.createElement('img');
        still.dataset.rtParkedStill = '';
        still.alt = '';
        still.referrerPolicy = 'no-referrer';
        still.decoding = 'async';
        Object.assign(still.style, {
          position: 'absolute',
          inset: '0',
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          pointerEvents: 'none'
        });
        cover.prepend(still);
      }
      if (url) {
        if (still.getAttribute('src') !== url) still.src = url;
      } else still?.remove();
      cover.dataset.rtStill = url || '';
      cover.toggleAttribute('data-rt-placeholder', !url && !('rtLoaded' in cover.dataset));
      const label = cover.querySelector('[data-rt-parked-label]');
      if (label) label.hidden = !cover.hasAttribute('data-rt-placeholder');
      // A player driven from inside that was unloaded off screen loads idle once in view, its own first frame showing.
      if (
        frame?.dataset.rtParked &&
        !('rtKeepCover' in cover.dataset) &&
        this.feedEmbed(embed) &&
        !this.outsideViewport(embed, layout?.box) &&
        this.expectDirect(frame)
      ) {
        this.unpark(embed, frame, idleSource(frame.dataset.rtSrc), layout);
        return;
      }
      // No usable image for an unloaded player with controls: load it idle, so its own first frame or poster shows.
      if (
        !url &&
        frame?.dataset.rtParked &&
        this.frameState(frame).kind !== 'flags' &&
        this.feedEmbed(embed) &&
        !this.outsideViewport(embed, layout?.box)
      ) {
        this.unpark(embed, frame, idleSource(frame.dataset.rtSrc), layout);
        return;
      }
      // No usable image for a loaded player: its own paused first frame or poster shows instead.
      if ('rtLoaded' in cover.dataset && !('rtKeepCover' in cover.dataset)) {
        cover.remove();
        this.ensureShield(embed, layout);
        return;
      }
    }
    paintPosters(ids) {
      if (!ids.length) return;
      const wanted = new Set(ids);
      const selector = ids.every((id) => /^t3_[a-z0-9]+$/i.test(id))
        ? ids.map((id) => 'shreddit-post[id="' + id + '"] ' + ANY_EMBED).join(',')
        : ANY_EMBED;
      for (const embed of this.doc.querySelectorAll(selector))
        if (wanted.has(embed.closest('shreddit-post')?.id)) this.paintPoster(embed);
    }
    // Missing images are requested in small batches after their cards approach the viewport.
    async loadPosters() {
      this.posterTimer = null;
      if (this.dead || !this.active) return;
      const epoch = this.posterEpoch;
      const sources = new Map();
      for (const [id, src] of this.posterWanted) {
        sources.set(id, src);
        if (sources.size === 8) break;
      }
      const ids = [...sources.keys()];
      if (!ids.length) return;
      for (const id of ids) this.posterWanted.delete(id);
      for (const id of ids) this.posters.set(id, []);
      this.loadingPosters = true;
      // Each still is painted the moment it's found, not when the whole batch is done.
      const paint = (id, value, provider = false) => {
        const urls = [].concat(value || []).filter(posterOK);
        if (this.dead || epoch !== this.posterEpoch || !urls.length || this.posters.get(id)?.length) return;
        this.posters.set(id, urls);
        if (provider) this.providerPosters.add(id);
        this.paintPosters([id]);
      };
      let found = {};
      try {
        found = await this.readPosters(ids, sources, paint);
      } catch {}
      if (this.dead || epoch !== this.posterEpoch) return;
      this.loadingPosters = false;
      for (const [id, urls] of Object.entries(found || {})) paint(id, urls);
      // Keep settled misses in the same bound as successful lookups.
      while (this.posters.size > 512) {
        const oldest = this.posters.keys().next().value;
        this.posters.delete(oldest);
        this.providerPosters.delete(oldest);
      }
      if (this.posterWanted.size && !this.posterTimer)
        this.posterTimer = this.win.setTimeout(() => this.loadPosters(), 60);
      this.paintPosters(ids);
    }
    // Iframes Reddit adds inside an embed (when it comes near the screen) are caught before they load, unless chosen.
    watchEmbed(embed) {
      if (!embed.shadowRoot || this.watchedEmbeds.has(embed)) return;
      const root = embed.shadowRoot;
      const observer = new this.win.MutationObserver((records) => {
        if (
          records.every(
            (record) =>
              record.target.closest?.(EMBED_UI) ||
              [...record.addedNodes, ...record.removedNodes].every((node) => node.matches?.(EMBED_UI))
          )
        )
          return;
        if (
          this.dead ||
          !this.active ||
          !this.configured ||
          !this.feedEmbed(embed) ||
          this.ePreview?.embed === embed ||
          this.embedPending?.source === embed ||
          embed.dataset.rtEmbedUsed === '1'
        )
          return;
        const frame = controlFrame(embed);
        if (frame && root.querySelector('[data-rt-pre-still]')) this.awaitDraw(frame);
        this.observePoster(embed);
        this.syncIdleEmbed(embed);
        this.paintPoster(embed);
        if (this.startMode('embed') === 'preview') this.ensureShield(embed);
        this.recheckPointer();
      });
      observer.observe(embed.shadowRoot, { childList: true, subtree: true });
      this.watchedEmbeds.set(embed, observer);
    }
    unpark(embed, frame, src, layout) {
      if (!frame.dataset.rtParked) return false;
      const original = frame.dataset.rtSrc || '';
      delete frame.dataset.rtParked;
      delete frame.dataset.rtSrc;
      const state = this.frames.get(frame);
      if (state) {
        state.noHello = false;
        state.probe = false;
      }
      this.awaitDraw(frame);
      this.uncover(embed);
      this.paintPoster(embed, layout);
      allowAutoplay(frame);
      frame.setAttribute('src', src || original);
      return true;
    }
    measureEmbed(embed) {
      const lite = youTubeLite(embed);
      return {
        box: embed.getBoundingClientRect(),
        embedPosition: this.win.getComputedStyle(embed).position,
        litePosition: lite ? this.win.getComputedStyle(lite).position : null
      };
    }
    outsideViewport(node, box = node.getBoundingClientRect()) {
      const { top, bottom, height } = box;
      return height > 0 && (top >= this.win.innerHeight || (bottom ?? top + height) <= 0);
    }
    syncIdleEmbed(embed, layout) {
      if (this.embedPending?.source === embed || this.menuHeldPosts?.has(embed.closest('shreddit-post')))
        return;
      const frame = controlFrame(embed);
      if (!frame || frame.dataset.rtParked) {
        if (liteYouTube(embed)) this.ensureShield(embed, layout);
        return;
      }
      this.framePolicy(frame, this.blockEmbedLinks(true));
      const state = this.frameState(frame),
        onlyOnPlay = this.startMode('embed') === 'play';
      if (!state.played && this.outsideViewport(embed, layout?.box)) {
        this.park(embed, frame, false, layout);
        return;
      }
      // A player driven from inside shows its own first frame and controls; it is held there through the frame (its hello
      // is answered with pause), never covered or unloaded in view.
      if (this.expectDirect(frame)) {
        this.dropCover(embed);
        if (
          onlyOnPlay &&
          state.playing &&
          this.ePreview?.embed !== embed &&
          embed.dataset.rtEmbedUsed !== '1'
        )
          this.command(frame, 'pause');
        else if (this.startMode('embed') === 'preview') this.ensureShield(embed, layout);
        return;
      }
      // A player that starts by itself is unloaded behind its image, unless direct controls hold it on its first frame.
      // One with controls stays loaded: idle, it shows its own first frame or poster (On Play pauses it if it starts).
      if (state.kind === 'flags' && !this.held(state)) {
        this.park(embed, frame, false, layout);
        return;
      }
      // On Play: a player with controls waits behind Reddit's own still when there is one (nothing loads until tapped).
      if (onlyOnPlay && frame === rawFrame(embed) && !state.played && this.nativePoster(embed)) {
        this.park(embed, frame, false, layout);
        return;
      }
      if (onlyOnPlay && state.playing) {
        this.command(frame, 'pause');
        this.cover(embed, true, true, layout);
      } else if (this.startMode('embed') === 'preview') this.ensureShield(embed, layout);
    }
    // Keep raw On Play and flag-driven players behind their covers until chosen.
    parkIdle(embeds) {
      // Measure the affected embeds before parking or covering any of them.
      const list = [];
      for (const embed of embeds) {
        if (!this.feedEmbed(embed) || embed.dataset.rtEmbedUsed === '1' || this.ePreview?.embed === embed)
          continue;
        list.push([embed, this.measureEmbed(embed)]);
      }
      for (const [embed, layout] of list) if (embed.isConnected) this.syncIdleEmbed(embed, layout);
    }
    // A feed card's embed whose player Reddit has not inserted yet still names it in its markup (embed-html, Embedly).
    stillWanted(embed) {
      const card = embed?.closest?.('shreddit-post');
      return Boolean(
        card?.id &&
          postId(this.win.location.pathname) !== card.id.replace(/^t3_/, '') &&
          (this.feedEmbed(embed) || embedAddress(embed))
      );
    }
    feedEmbed(embed) {
      const card = embed?.closest?.('shreddit-post');
      return Boolean(
        card?.id &&
          !embed.closest(BLURRED) &&
          embed.matches(ANY_EMBED) &&
          (embed.matches(EMBED) || rawFrame(embed) || vimeoLite(embed)) &&
          postId(this.win.location.pathname) !== card.id.replace(/^t3_/, '')
      );
    }
    // Desktop hover over a feed YouTube embed, with the same card grace as a video. Returns true when it handled the event.
    embedHover(event, path, to, within) {
      const current = this.ePreview,
        embed = path.find((node) => node.matches?.(ANY_EMBED));
      if (event.type === 'pointerout') {
        if (path[0]?.dataset?.rtEmbedShield !== undefined && !path[0].isConnected) return true;
        if (!current || current.view) return Boolean(embed);
        if (this.menuHeldPosts?.has(current.card)) return Boolean(embed) || path.includes(current.card);
        if (!current.active) {
          if (path.includes(current.embed) && !within(to, current.embed)) this.stopEmbed();
          return true;
        }
        if (path.includes(current.card) && !within(to, current.card)) {
          this.win.clearTimeout(current.leave);
          current.leave = this.win.setTimeout(() => {
            if (this.ePreview === current && !this.menuHeldPosts?.has(current.card)) this.stopEmbed();
          }, LEAVE_MS);
        }
        return Boolean(embed) || path.includes(current.card);
      }
      if (current && path.includes(current.card)) this.win.clearTimeout(current.leave);
      if (!embed) return false;
      if (
        !this.feedEmbed(embed) ||
        embed.dataset.rtEmbedUsed === '1' ||
        this.startMode('embed') !== 'preview' ||
        event.buttons ||
        current?.embed === embed
      )
        return true;
      if (this.menuHeldPosts?.has(embed.closest('shreddit-post'))) return true;
      this.stopHover();
      const preview = (this.ePreview = { embed, card: embed.closest('shreddit-post') });
      preview.timer = this.win.setTimeout(() => this.startEmbed(preview), HOVER_MS);
      return true;
    }
    startEmbed(preview) {
      const { embed } = preview;
      if (this.ePreview !== preview) return;
      if (this.doc.hidden || !embed.isConnected || this.outsideViewport(embed)) {
        this.stopEmbed();
        return;
      }
      preview.startedBeforeActivation = this.win.navigator?.userActivation?.hasBeenActive === false;
      this.preparePoster(embed);
      embed.dataset.rtEmbedPreview = 'on';
      if (vimeoLite(embed) || embed.shadowRoot?.querySelector('[data-rt-parked-cover][data-rt-loaded]'))
        this.uncover(embed);
      let host;
      if (liteYouTube(embed)) {
        const ytDirect = Boolean(
          this.directReady &&
            ['https://www.youtube.com', 'https://www.youtube-nocookie.com'].some((origin) =>
              this.originGranted(origin)
            )
        );
        const syncYtFrame = (frame) => {
          const st = frame && this.frames.get(frame);
          if (st) {
            st.restoringUntil = 0;
            st.restoringPaused = false;
            st.directSeek = null;
            if (st.directPlayback === 'pause') st.directPlayback = '';
          }
          if (st?.direct) {
            preview.ytFrame = frame;
            if (ytDirect) this.postDirect(frame, 'preview', { on: true });
            this.postDirect(frame, 'play');
          }
        };
        const ytFrame = youTubeFrame(embed);
        syncYtFrame(ytFrame);
        this.markPreviewLevel(embed);
        if (
          embed.dispatchEvent(new this.win.Event('rt-embed-preview', { bubbles: true, cancelable: true }))
        ) {
          this.stopEmbed();
          return;
        }
        host = embed.shadowRoot?.querySelector('lite-youtube') || embed;
        const afterFrame = youTubeFrame(embed);
        if (afterFrame && afterFrame !== ytFrame) syncYtFrame(afterFrame);
        // Direct embed controls granted for YouTube: its own controls work and its frame reports taps; no layer.
        if (ytDirect) {
          preview.active = true;
          preview.direct = true;
          preview.ytDirect = true;
          this.dropShield(embed);
          return;
        }
      } else {
        const frame = controlFrame(embed, 'muted'),
          src = frame?.dataset.rtParked ? frame.dataset.rtSrc : frame?.getAttribute('src');
        if (!frame || !src) {
          this.stopEmbed();
          return;
        }
        const state = this.frameState(frame),
          kind = this.held(state) ? 'direct' : state.kind;
        state.restoringUntil = 0;
        state.restoringPaused = false;
        state.directSeek = null;
        state.queue.delete('restore');
        if (kind === 'playerjs' && !state.readySeen) state.pendingStart = { src, sound: false };
        this.framePolicy(frame, this.blockEmbedLinks(this.feedEmbed(embed)));
        preview.frame = { frame, src, kind, position: embed.style.position };
        // A frame driven from inside reports clicks on its own video surface (tap) or controls (take): no layer over it.
        if (state.direct) {
          this.unpark(embed, frame, flagged(src, false));
          allowAutoplay(frame);
          this.postDirect(frame, 'preview', { on: true });
          this.command(frame, 'mute');
          this.command(frame, 'play');
          if (vimeoLite(embed) && !state.rendered) {
            this.awaitDraw(frame);
            this.paintPoster(embed);
          }
          preview.active = true;
          preview.direct = true;
          this.dropShield(embed);
          return;
        }
        // A player with a control protocol starts muted in place; others load with the provider's own flags.
        if (kind === 'flags') {
          if (!this.unpark(embed, frame, flagged(src, false))) {
            allowAutoplay(frame);
            frame.setAttribute('src', flagged(src, false));
          }
        } else {
          this.unpark(embed, frame, flagged(src, false));
          allowAutoplay(frame);
          this.command(frame, 'mute');
          this.command(frame, 'play');
        }
        if (vimeoLite(embed) && !state.rendered) {
          this.awaitDraw(frame);
          this.paintPoster(embed);
        }
        // Granted and its hello still on the way: no layer either; the hello turns tap reporting on.
        if (kind === 'direct' && this.expectDirect(frame)) {
          preview.active = true;
          this.dropShield(embed);
          return;
        }
        // The layer sits in the embed's shadow root over its iframe.
        if (this.win.getComputedStyle(embed).position === 'static') embed.style.position = 'relative';
        host = embed.shadowRoot;
      }
      preview.active = true;
      // While it previews, a layer over the embed takes the click (the iframe would otherwise play it in place).
      const layer = (preview.layer = this.doc.createElement('div'));
      layer.dataset.rtEmbedLayer = '';
      layer.setAttribute('role', this.clickAction === 'open' ? 'link' : 'button');
      const layerLabel =
        this.clickAction === 'open'
          ? 'Open post'
          : this.clickAction === 'fullscreen'
            ? 'Open in fullscreen'
            : this.clickAudio === 'unmute'
              ? 'Play with sound'
              : 'Show controls, stay muted';
      layer.setAttribute('aria-label', layerLabel);
      layer.tabIndex = 0;
      Object.assign(layer.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '5',
        cursor: 'pointer',
        background: 'transparent'
      });
      const sound = (preview.sound = this.doc.createElement('button'));
      sound.type = 'button';
      this.labelEmbedSound(preview);
      Object.assign(sound.style, {
        position: 'absolute',
        right: '12px',
        bottom: '12px',
        width: '32px',
        height: '32px',
        border: '0',
        borderRadius: '999px',
        background: 'rgba(0,0,0,.6)',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        padding: '0'
      });
      sound.innerHTML =
        '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.2 3.2 5.3 6.6H2.6a.9.9 0 0 0-.9.9v5a.9.9 0 0 0 .9.9h2.7l3.9 3.4a.9.9 0 0 0 1.5-.7V3.9a.9.9 0 0 0-1.5-.7Zm9 4.1-1.3-1.3-2.1 2.2-2.1-2.2-1.3 1.3 2.1 2.2-2.1 2.1 1.3 1.3 2.1-2.1 2.1 2.1 1.3-1.3-2.1-2.1 2.1-2.2Z"/></svg>';
      layer.append(sound);
      layer.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.useEmbed(preview, event.composedPath().includes(sound));
      });
      layer.addEventListener('keydown', (event) => {
        if (event.target === layer && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          this.useEmbed(preview, false);
        }
      });
      host.append(layer);
      this.dropShield(embed);
    }
    labelEmbedSound(preview) {
      if (!preview.sound) return;
      const label =
        preview.frame?.kind === 'flags' && !this.held(this.frameState(preview.frame.frame))
          ? 'Use player’s sound control'
          : 'Turn sound on';
      preview.sound.setAttribute('aria-label', label);
      preview.sound.title = label;
    }
    retryEmbedPreview(preview) {
      if (preview.playing) return;
      if (!preview.frame) {
        const ytFrame = youTubeFrame(preview.embed),
          ytState = ytFrame && this.frames.get(ytFrame);
        if (ytState) {
          ytState.restoringUntil = 0;
          ytState.restoringPaused = false;
          ytState.directSeek = null;
          if (ytState.directPlayback === 'pause') ytState.directPlayback = '';
        }
        if (ytState?.direct) {
          preview.ytFrame = ytFrame;
          if (preview.ytDirect) this.postDirect(ytFrame, 'preview', { on: true });
          this.postDirect(ytFrame, 'play');
        }
        this.markPreviewLevel(preview.embed);
        preview.embed.dispatchEvent(
          new this.win.Event('rt-embed-preview', { bubbles: true, cancelable: true })
        );
        return;
      }
      const { frame, src, kind } = preview.frame;
      if (!frame.isConnected) return;
      const state = this.frameState(frame);
      if (kind === 'flags' && !state.direct) {
        // A flag-only player cannot report playback. Try its muted URL once after page interaction.
        if (preview.startedBeforeActivation && !preview.reloadedAfterActivation) {
          preview.reloadedAfterActivation = true;
          allowAutoplay(frame);
          frame.setAttribute('src', flagged(src, false));
        }
      } else {
        this.command(frame, 'mute');
        this.command(frame, 'play');
      }
    }
    useEmbed(preview, sound) {
      if (this.ePreview !== preview) return;
      const wantSound = sound || this.clickAudio === 'unmute';
      if (!sound && this.clickAction === 'open' && this.openPost(preview.embed)) {
        if (this.ePreview === preview) this.promoteEmbed(preview, wantSound, false);
        return;
      }
      this.promoteEmbed(preview, wantSound, !sound);
      if (!sound && this.clickAction === 'fullscreen') this.enterEmbedFullscreen(preview.embed);
    }
    // The preview becomes the user's: the layer goes, it keeps playing, with sound when chosen.
    promoteEmbed(preview, sound, reload, viewer = false) {
      if (this.ePreview !== preview) return;
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
      this.dropShield(preview.embed);
      preview.embed.dataset.rtEmbedUsed = '1';
      this.watchFeedSound(preview.embed);
      if (preview.frame) {
        this.restoreHost(preview);
        if (sound) this.frameSound(preview.frame, reload);
        else if (preview.view && !preview.playing) {
          this.command(preview.frame.frame, 'mute');
          this.command(preview.frame.frame, 'play');
        }
        return;
      }
      // Nothing more for a press on its own controls: forcing play-muted then undid the viewer's own unmute (or pause)
      // whenever YouTube was still loading (measured in Brave 2026-12-03).
      if (viewer) return;
      const ytFrame = youTubeFrame(preview.embed);
      if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
      if (sound) this.embedSound(preview.embed);
      else preview.embed.dispatchEvent(new this.win.Event('rt-embed-use-muted', { bubbles: true }));
    }
    frameSound({ frame, src }, reload = true) {
      const state = this.frameState(frame);
      if (reload && state.kind === 'playerjs' && !state.readySeen) state.pendingStart = { src, sound: true };
      this.soundOn(frame);
      this.command(frame, 'play');
    }
    // Sound for the viewer: at the remembered volume.
    soundOn(frame) {
      this.wantsSound();
      this.command(frame, 'unmute');
      this.rememberedFrameVolume(frame);
    }
    restoreHost(preview) {
      if (preview.frame) preview.embed.style.position = preview.frame.position || '';
    }
    // The preview's click layer goes, or a frame driven from inside stops reporting taps.
    dropLayer(preview) {
      preview.layer?.remove();
      preview.layer = null;
      delete preview.embed.dataset.rtEmbedPreview;
      if (preview.direct && preview.frame?.frame?.isConnected)
        this.postDirect(preview.frame.frame, 'preview', { on: false });
      if (preview.ytFrame?.isConnected) this.postDirect(preview.ytFrame, 'preview', { on: false });
      preview.direct = false;
      preview.ytFrame = null;
    }
    stopEmbed() {
      const preview = this.ePreview;
      if (!preview) return;
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
      const menuHeld = this.menuHeldPosts?.has(preview.card);
      if (preview.frame) {
        this.restoreHost(preview);
        const { frame, src, kind } = preview.frame;
        if (preview.active && frame.isConnected) {
          if (menuHeld) {
            const st = this.frames.get(frame);
            if (st?.direct) {
              this.postDirect(frame, 'pause', { freeze: true });
              st.playing = false;
              st.pendingStart = null;
            } else if (kind !== 'flags' || this.held(this.frameState(frame))) this.command(frame, 'pause');
            this.ensureShield(preview.embed);
          } else if (kind !== 'flags' || this.held(this.frameState(frame))) {
            this.command(frame, 'pause');
            if (!isYouTubeSource(src)) this.command(frame, 'unmute', { restore: true });
            this.rest(preview.embed);
          } else if (this.feedEmbed(preview.embed)) {
            frame.setAttribute('src', src);
            this.park(preview.embed, frame);
          } else frame.setAttribute('src', src);
        }
        return;
      }
      if (preview.active) {
        if (menuHeld) {
          preview.embed.dispatchEvent(
            new this.win.Event('rt-embed-pause', { bubbles: true, cancelable: true })
          );
          this.ensureShield(preview.embed);
        } else {
          preview.embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
          this.rest(preview.embed);
        }
      }
    }
    // Opening a post whose YouTube embed plays (or previews) continues it in the post's embed at the same second.
    rememberEmbed(embed, id) {
      const preview = this.ePreview?.embed === embed && this.ePreview.active ? this.ePreview : null;
      const reveal = this.revealedMediaGates.has(embed.closest(NSFW_GATE));
      const handoff = {
        id,
        from: this.win.location.pathname,
        source: embed,
        sourceCard: embed.closest('shreddit-post'),
        reveal,
        owner: owner(this.doc)
      };
      // Other providers: no position to read, but the same iframe (previewing, or one you clicked into) moves into the post.
      if (!liteYouTube(embed)) {
        const frame = controlFrame(embed),
          state = this.frames.get(frame);
        if (
          !preview &&
          embed.dataset.rtEmbedUsed !== '1' &&
          !(this.startMode('embed') === 'default' && state?.playing)
        )
          return false;
        if (!preview && state?.playing === false) return false;
        const progress = state?.progress;
        const wantSound = this.wantOpenSound(preview ? true : (progress?.muted ?? true), {
          isPreview: Boolean(preview)
        });
        if (preview) {
          this.ePreview = null;
          this.win.clearTimeout(preview.timer);
          this.win.clearTimeout(preview.leave);
          this.dropLayer(preview);
          this.restoreHost(preview);
          if (wantSound) this.frameSound(preview.frame, false);
        }
        this.clearEmbedHandoff();
        if (!this.continueOnOpen) return false;
        const resume = progress
          ? {
              id,
              owner: owner(this.doc),
              at: Date.now(),
              generic: true,
              time: this.restartPreview ? 0 : progress.time,
              muted: !wantSound
            }
          : null;
        if (resume)
          try {
            this.win.sessionStorage.setItem(EMBED_KEY, JSON.stringify(resume));
          } catch {}
        const held = !embed.dispatchEvent(
          new this.win.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true })
        );
        const sound = wantSound ? preview?.frame : null;
        if (!held && !sound && !resume && !reveal) return false;
        this.stopWatchingFeedSound(embed);
        this.watchEmbedHandoff({ ...handoff, held, generic: true, sound, frame, resume });
        return true;
      }
      if (!this.continueOnOpen) return false;
      embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
      const time = Number(embed.dataset.rtEmbedTime);
      if (!preview && (embed.dataset.rtEmbedState !== 'playing' || !Number.isFinite(time) || time < 0))
        return false;
      const wasMuted = preview ? true : embed.dataset.rtEmbedMuted === 'true';
      const muted = !this.wantOpenSound(wasMuted, { isPreview: Boolean(preview) });
      const restart = Boolean(this.restartPreview);
      this.clearEmbedHandoff();
      try {
        this.win.sessionStorage.setItem(
          EMBED_KEY,
          JSON.stringify({
            id,
            owner: owner(this.doc),
            at: Date.now(),
            time: restart || !Number.isFinite(time) || time < 0 ? 0 : time,
            muted
          })
        );
      } catch {}
      if (preview) {
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
      }
      // The same YouTube player moves into the post (page bridge); without it, the post's embed starts at this second.
      const frame = youTubeLite(embed)?.querySelector('iframe');
      const held = !embed.dispatchEvent(
        new this.win.Event('rt-hold-feed-embed', { bubbles: true, cancelable: true })
      );
      this.stopWatchingFeedSound(embed);
      this.watchEmbedHandoff({ ...handoff, held, restart, frame });
      if (held && wasMuted && !muted) this.embedSound(embed);
      if (!held) embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
      return true;
    }
    watchEmbedHandoff(pending) {
      this.embedPending = pending;
      const watch = () => {
        if (this.embedPending !== pending || this.dead) return;
        this.embedHandoff();
        if (this.embedPending === pending) this.win.requestAnimationFrame(watch);
      };
      this.win.requestAnimationFrame(watch);
      this.embedExpiry = this.win.setTimeout(() => this.clearEmbedHandoff(), CONTINUE_MS);
    }
    readyPostMedia(target, pending, id) {
      // Reddit can mount its blur before the player, or replace the blur's button during hydration.
      const post =
        !target &&
        (pending?.held || pending?.reveal) &&
        [...this.doc.querySelectorAll('shreddit-post[id="t3_' + id + '"]')].find(
          (card) => card !== pending.sourceCard && !card.closest('shreddit-feed,shreddit-comment')
        );
      const gate = target?.closest(BLURRED) || post?.querySelector?.(POST_MEDIA + ' ' + BLURRED);
      if (
        gate?.matches(NSFW_GATE) &&
        gate.closest(POST_MEDIA) &&
        !gate.parentElement?.closest(BLURRED) &&
        pending?.reveal &&
        (pending.saved?.owner ?? pending.owner) === owner(this.doc)
      ) {
        const button = nativeRevealButton(gate);
        if (button && button.checkVisibility?.({ visibilityProperty: true }) !== false) {
          const attempted = (pending.revealButtons ??= new WeakSet());
          if (!attempted.has(button)) {
            attempted.add(button);
            button.click();
          }
        }
      } else if (gate && pending?.held) {
        this.doc.dispatchEvent(new this.win.Event('rt-conceal-held-media'));
      }
      return Boolean(target?.isConnected && !target.closest(BLURRED));
    }
    detailEmbedForHandoff(selector, pending) {
      const source = pending?.source,
        media = source?.closest(POST_MEDIA);
      return [...this.doc.querySelectorAll(selector)].find(
        (embed) => embed !== source && this.isDetailEmbed(embed) && (!media || embed.closest(POST_MEDIA))
      );
    }
    embedHandoff() {
      const pending = this.embedPending;
      if (pending && this.win.location.pathname === pending.from) return;
      if (pending?.held && !(pending.frame || pending.source).isConnected) this.releaseHeldEmbed();
      const generic = pending?.generic ? pending : null;
      if (generic) {
        const id = postId(this.win.location.pathname);
        if (id !== generic.id) {
          if (this.win.location.pathname !== generic.from) this.clearEmbedHandoff();
          return;
        }
        const target = this.detailEmbedForHandoff(ANY_EMBED, pending);
        if (!this.readyPostMedia(target, pending, id)) return;
        if (generic.held) {
          if (!('rtIncoming' in target.dataset)) {
            target.dataset.rtIncoming = target.style.visibility;
            target.style.visibility = 'hidden';
          }
          if (
            target.dispatchEvent(
              new this.win.Event('rt-place-held-embed', { bubbles: true, cancelable: true })
            )
          )
            return;
          target.style.visibility = target.dataset.rtIncoming;
          delete target.dataset.rtIncoming;
          this.trackDetailEmbed(target);
          if (generic.frame?.isConnected) this.framePolicy(generic.frame, this.blockEmbedLinks(false));
          if (generic.sound?.frame.isConnected) this.frameSound(generic.sound, false);
        } else if (generic.resume) {
          if (!this.restoreEmbedPosition(target, generic.resume)) return;
        } else if (generic.sound) {
          const frame = controlFrame(target, 'audible');
          if (!frame) return;
          this.framePolicy(frame, this.blockEmbedLinks(false));
          this.frameSound({ frame, src: frame.src }, false);
        }
        this.embedPending = null;
        this.clearEmbedHandoff();
        return;
      }
      let saved;
      try {
        saved = JSON.parse(this.win.sessionStorage.getItem(EMBED_KEY) || 'null');
      } catch {}
      if (!saved) return;
      const id = postId(this.win.location.pathname),
        age = Date.now() - saved.at;
      if (!this.continueOnOpen || !(age >= 0 && age < CONTINUE_MS) || saved.owner !== owner(this.doc)) {
        this.clearEmbedHandoff();
        return;
      }
      if (saved.id !== id) {
        if (pending && this.win.location.pathname !== pending.from) this.clearEmbedHandoff();
        return;
      }
      // Reddit keeps the outgoing feed (with this post's card) in the page: only the post's own embed continues.
      const embed = this.detailEmbedForHandoff(saved.generic ? ANY_EMBED : EMBED, pending);
      if (!this.readyPostMedia(embed, pending, id)) return;
      if (saved.generic) {
        if (
          Number.isFinite(saved.time) &&
          saved.time >= 0 &&
          saved.time <= 86400 &&
          typeof saved.muted === 'boolean' &&
          this.restoreEmbedPosition(embed, saved)
        )
          this.clearEmbedHandoff();
        return;
      }
      if (pending?.held) {
        // Waits until Reddit has laid out the post's embed; its own thumbnail and play button stay hidden meanwhile.
        if (!('rtIncoming' in embed.dataset)) {
          embed.dataset.rtIncoming = embed.style.visibility;
          embed.style.visibility = 'hidden';
        }
        if (
          embed.dispatchEvent(new this.win.Event('rt-place-held-embed', { bubbles: true, cancelable: true }))
        )
          return;
        embed.style.visibility = embed.dataset.rtIncoming;
        delete embed.dataset.rtIncoming;
        this.trackDetailEmbed(embed);
        this.embedPending = null;
        this.clearEmbedHandoff();
        if (pending.restart) {
          embed.dataset.rtStart = '0';
          embed.dataset.rtMuted = String(saved.muted === true);
          embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true }));
        }
        return;
      }
      embed.dataset.rtStart = String(saved.time);
      embed.dataset.rtMuted = String(saved.muted === true);
      if (!embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true })))
        this.clearEmbedHandoff();
    }
    restoreEmbedPosition(embed, { time, muted }) {
      const frame = controlFrame(embed, 'muted');
      if (!frame || !this.frameState(frame).direct) return false;
      this.postDirect(frame, 'resume', { time, muted });
      return true;
    }
    clearEmbedHandoff() {
      this.win.clearTimeout(this.embedExpiry);
      for (const embed of this.doc.querySelectorAll('[data-rt-incoming]')) {
        embed.style.visibility = embed.dataset.rtIncoming;
        delete embed.dataset.rtIncoming;
      }
      this.releaseHeldEmbed();
      this.embedPending = null;
      try {
        this.win.sessionStorage.removeItem(EMBED_KEY);
      } catch {}
    }
    releaseHeldEmbed() {
      if (!this.embedPending?.held) return;
      this.embedPending.held = false;
      this.doc.dispatchEvent(new this.win.Event('rt-release-feed-embed'));
    }
    // Follow the card's own permalink, so Reddit routes it and the playing preview continues into the post.
    openPost(player) {
      const card = player.closest('shreddit-post'),
        id = card?.id?.replace(/^t3_/, '');
      if (!/^[a-z0-9]{1,10}$/i.test(id || '')) return false;
      const samePost = (href) => {
        try {
          const url = new URL(href, this.win.location.href);
          return url.origin === this.win.location.origin && postId(url.pathname) === id;
        } catch {
          return false;
        }
      };
      const links = [...card.querySelectorAll('a[href]')].filter(
        (link) =>
          !link.closest(PLAYERS) &&
          (!link.target || link.target === '_self') &&
          !link.hasAttribute('download') &&
          samePost(link.href)
      );
      let link =
        links.find((link) => link.slot === 'full-post-link') ||
        links.find((link) => link.slot === 'title') ||
        links[0];
      const temporary = !link;
      if (temporary) {
        const href = ['permalink', 'content-href']
          .map((name) => card.getAttribute(name))
          .find((value) => value && samePost(value));
        link = this.doc.createElement('a');
        link.hidden = true;
        link.href = href || '/comments/' + id + '/';
        card.append(link);
      }
      this.opening = link;
      try {
        link.click();
      } finally {
        this.opening = null;
        if (temporary) link.remove();
      }
      return true;
    }
    promotePreview(player, action, wantSound = null) {
      const preview = this.previews.get(player);
      if (!preview || (!preview.played && !(action === 'control' && preview.active))) return;
      const video = preview.video;
      this.previews.delete(player);
      this.started.add(video);
      this.releaseMuted(player);
      if (this.hovered === player) this.stopHover();
      if (action === 'control') return;
      const unmute =
        wantSound !== null ? wantSound : action === 'here' || (action === 'open' && this.unmutePreview);
      if (action === 'open' && this.restartPreview) video.currentTime = 0;
      if (unmute && this.hasAudio(player, video)) this.fadeIn(video, this.targetVolume(video), player);
      else video.muted = true;
      if (video.paused) {
        this.continued.add(video);
        this.play(player, video)?.catch?.(() => this.continued.delete(video));
      }
    }
    remember(event) {
      if (
        !this.configured ||
        (!event.isTrusted && !globalThis.__rtVideoControlTest && event.target !== this.opening) ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const path = event.composedPath();
      if (path.some((node) => node.matches?.('[data-rt-video-play]'))) return;
      const link = path.find((node) => node.matches?.('a[href]'));
      const result = path.find((node) => node.matches?.(SEARCH_RESULT));
      if (result) {
        if (link && !path.slice(0, path.indexOf(link)).some((node) => node.matches?.(PLAYER_CONTROLS)))
          this.openFromResult(link, result);
        return;
      }
      if (path.some((node) => node.matches?.(PLAYERS))) return;
      const card = path.find((node) => node.matches?.('shreddit-post'));
      if (!link || !card || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, this.win.location.href),
        id = postId(url.pathname);
      if (
        url.origin !== this.win.location.origin ||
        !id ||
        card.id !== 't3_' + id ||
        postId(this.win.location.pathname) === id
      )
        return;
      this.cardOpen = !this.opening;
      try {
        this.rememberCard(card, id);
      } finally {
        this.cardOpen = false;
      }
    }
    // Preserve an active Media preview. Idle result tiles follow the direct-open policy.
    openFromResult(link, result) {
      if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      let url;
      try {
        url = new URL(link.href, this.win.location.href);
      } catch {
        return;
      }
      const id = postId(url.pathname);
      if (url.origin !== this.win.location.origin || !id || postId(this.win.location.pathname) === id) return;
      this.resultOpen = { id, at: Date.now() };
      if (!result.matches(SEARCH_TILE)) return;
      const player = result.querySelector(Overlay.searchPlayer);
      if (player?.getAttribute('post-id') !== 't3_' + id || player.closest(BLURRED)) return;
      const time = Overlay.playingTime(this.video(player));
      if (time !== null)
        this.continueFromVisual({
          id,
          time,
          source: link.contains(player) ? 'media' : 'title',
          gif: Overlay.isGif(player)
        });
    }
    // Media and Visual search use the same detail-player handoff as feed previews.
    continueFromVisual(detail) {
      if (!this.configured || !this.continueOnOpen || !detail) return;
      const id = String(detail.id || '').toLowerCase(),
        time = Number(detail.time);
      if (!/^[a-z0-9]{1,10}$/.test(id) || !Number.isFinite(time) || time < 0) return;
      const muted =
        detail.gif === true ||
        (detail.source === 'viewer'
          ? detail.muted !== false
          : detail.source === 'title'
            ? this.cardClickAudio !== 'unmute'
            : !this.unmutePreview);
      this.clearHandoff();
      const saved = {
        id,
        owner: owner(this.doc),
        at: Date.now(),
        time: this.restartPreview ? 0 : time,
        muted,
        volume: this.volumeMemory && this.savedVolume?.volume > 0 ? this.savedVolume.volume : 0.5,
        rate: 1
      };
      this.pending = { saved, from: this.win.location.pathname, reached: false };
      this.saveHandoff();
      this.expiry = this.win.setTimeout(() => this.clearHandoff(), CONTINUE_MS);
    }
    // Called on the route change: the post Reddit has just opened is the result that was clicked.
    adoptResultOpen() {
      const open = this.resultOpen;
      this.resultOpen = null;
      if (
        !open ||
        Date.now() - open.at > CONTINUE_MS ||
        postId(this.win.location.pathname) !== open.id ||
        this.pending?.saved?.id === open.id
      )
        return;
      this.endDirect();
      this.endDirectEmbed();
      this.direct = null;
      this.directEmbed = null;
      this.directEmbedNone = false;
      this.landing = open.id;
    }
    rememberCard(card, id) {
      const embed = [...card.querySelectorAll(ANY_EMBED)].find((node) => this.feedEmbed(node));
      if (embed && this.continueOnOpen && this.rememberEmbed(embed, id)) return;
      if (!this.continueOnOpen) return;
      const source = [...card.querySelectorAll(PLAYERS)].find(
        (player) => player.getAttribute('player-type') === FEED_PLAYER
      );
      const sourceVideo = source && this.video(source);
      const wasPreview = Boolean(sourceVideo && this.previews.get(source)?.video === sourceVideo);
      if (wasPreview) this.promotePreview(source, 'open', this.wantOpenSound(true, { isPreview: true }));
      const nativePlaying = Boolean(
        source && this.startMode(mediaKind(source)) === 'default' && !this.previews.has(source)
      );
      if (
        !sourceVideo ||
        sourceVideo.paused ||
        sourceVideo.ended ||
        (!this.started.has(sourceVideo) && !nativePlaying) ||
        this.previews.has(source) ||
        source.closest(BLURRED)
      )
        return;
      if (this.cardOpen && !wasPreview) {
        const wantSound = this.wantOpenSound(sourceVideo.muted, { isPreview: false });
        if (wantSound && sourceVideo.muted && this.hasAudio(source, sourceVideo)) {
          this.started.add(sourceVideo);
          this.fadeIn(sourceVideo, this.targetVolume(sourceVideo), source);
        } else if (!wantSound && !sourceVideo.muted) sourceVideo.muted = true;
      }
      if (this.restartPreview) sourceVideo.currentTime = 0;
      this.clearHandoff();
      const saved = { id, owner: owner(this.doc), at: Date.now(), ...this.playback(sourceVideo) };
      if (this.restartPreview) saved.time = 0;
      const pending = (this.pending = {
        saved,
        source,
        sourceVideo,
        sourceCard: card,
        from: this.win.location.pathname,
        reached: false,
        reveal: this.revealedMediaGates.has(source.closest(NSFW_GATE))
      });
      this.saveHandoff();
      pending.held = !source.dispatchEvent(
        new this.win.Event('rt-hold-feed-video', { bubbles: true, cancelable: true })
      );
      this.expiry = this.win.setTimeout(() => this.clearHandoff(), CONTINUE_MS);
      if (pending.held || pending.reveal) {
        const watch = () => {
          if (this.pending !== pending || this.dead) return;
          this.handoff();
          if (this.pending === pending) this.win.requestAnimationFrame(watch);
        };
        this.win.requestAnimationFrame(watch);
      }
    }
    saveHandoff() {
      try {
        this.win.sessionStorage.setItem(CONTINUE_KEY, JSON.stringify(this.pending.saved));
      } catch {}
    }
    clearHandoff() {
      this.win.clearTimeout(this.expiry);
      this.pending?.layoutObserver?.disconnect();
      this.releaseHeldVideo();
      this.pending = null;
      try {
        this.win.sessionStorage.removeItem(CONTINUE_KEY);
      } catch {}
    }
    releaseHeldVideo() {
      if (this.pending?.held) {
        this.pending.held = false;
        this.doc.dispatchEvent(new this.win.Event('rt-release-feed-video'));
      }
    }
    restoreHandoff() {
      let saved;
      try {
        saved = JSON.parse(this.win.sessionStorage.getItem(CONTINUE_KEY) || 'null');
      } catch {}
      if (
        saved &&
        saved.id === postId(this.win.location.pathname) &&
        saved.owner === owner(this.doc) &&
        Number.isFinite(saved.time) &&
        saved.time >= 0 &&
        Number.isFinite(saved.volume) &&
        saved.volume >= 0 &&
        saved.volume <= 1 &&
        Number.isFinite(saved.rate) &&
        saved.rate >= 0.25 &&
        saved.rate <= 4
      ) {
        this.pending = { saved, reached: true };
      } else if (saved) this.clearHandoff();
    }
    activeHandoff() {
      const pending = this.pending;
      if (!pending || this.dead) return null;
      const path = this.win.location.pathname,
        samePost = postId(path) === pending.saved.id,
        age = Date.now() - pending.saved.at;
      if (
        !this.continueOnOpen ||
        !(age >= 0 && age < CONTINUE_MS) ||
        (!samePost && (pending.reached || path !== pending.from))
      ) {
        this.clearHandoff();
        return null;
      }
      if (samePost) pending.reached = true;
      return pending;
    }
    updatePlayback(pending) {
      if (pending.sourceVideo?.isConnected) Object.assign(pending.saved, this.playback(pending.sourceVideo));
    }
    waitForDetailLayout(pending, player) {
      if (!this.win.ResizeObserver) return false;
      const { width, height } = player.getBoundingClientRect();
      if (width && height) return false;
      if (pending.layoutTarget !== player) {
        pending.layoutObserver?.disconnect();
        pending.layoutTarget = player;
        pending.layoutObserver = new this.win.ResizeObserver(() => this.handoff());
        pending.layoutObserver.observe(player);
      }
      return true;
    }
    handoff() {
      const pending = this.activeHandoff();
      if (!pending?.reached) return;
      if (pending.held && !pending.sourceVideo.isConnected) this.releaseHeldVideo();
      const { id } = pending.saved;
      const player = [
        ...this.doc.querySelectorAll(`[player-type="${DETAIL_PLAYER}"][post-id="t3_${id}"]:is(${PLAYERS})`)
      ].find((node) => !node.closest('shreddit-comment'));
      if (!this.readyPostMedia(player, pending, id)) return;
      if (pending.held && this.waitForDetailLayout(pending, player)) return;
      if (pending.held && player.checkVisibility?.({ visibilityProperty: true }) === false) return;
      if (pending.held) {
        if (player.localName === pending.source.localName) {
          if (
            !player.dispatchEvent(
              new this.win.Event('rt-place-held-video', { bubbles: true, cancelable: true })
            )
          ) {
            pending.held = false;
            this.observeAfterMove(pending.source);
            this.clearHandoff();
          }
          return;
        }
        this.releaseHeldVideo();
      }
      this.attach(player);
      const video = this.video(player);
      if (!video) return;
      if (video.readyState < 1) {
        if (pending.loadingVideo !== video) {
          pending.loadingVideo = video;
          player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
        }
        return;
      }
      this.updatePlayback(pending);
      const { time, muted, volume, rate } = pending.saved;
      this.clearHandoff();
      this.previews.delete(player);
      delete player.dataset.rtAutoplayBlocked;
      if (pending.sourceVideo === video && !video.paused) return;
      if (pending.sourceVideo && !pending.sourceVideo.paused) pending.sourceVideo.pause();
      video.currentTime = Number.isFinite(video.duration)
        ? Math.min(time, Math.max(0, video.duration - 0.1))
        : time;
      video.playbackRate = rate;
      if (muted || mediaKind(player) === 'gif') {
        video.volume = volume;
        video.muted = true;
      } else this.fadeIn(video, volume, player);
      this.continued.add(video);
      this.play(player, video)?.catch?.(() => this.continued.delete(video));
    }
    // Post opened directly (docs/video-control-spec.md): the post's own native video on the tab's first page follows
    // videoDirectOpen until the reader uses its controls. Posts reached in-app or by continuation are never managed.
    directPlayer() {
      if (!this.landing) return null;
      const id = postId(this.win.location.pathname);
      if (id !== this.landing) {
        this.landing = '';
        this.endDirect();
        return null;
      }
      if (this.directOpen === 'default' || this.direct?.ended || this.pending?.saved?.id === id) return null;
      return (
        [
          ...this.doc.querySelectorAll(`[player-type="${DETAIL_PLAYER}"][post-id="t3_${id}"]:is(${PLAYERS})`)
        ].find((node) => !node.closest('shreddit-comment') && mediaKind(node) !== 'gif') || null
      );
    }
    directState(player) {
      const state = this.direct;
      return state &&
        !state.ended &&
        state.player === player &&
        this.landing &&
        this.directPlayer() === player
        ? state
        : null;
    }
    directManaged(video) {
      const state = this.direct;
      return Boolean(state && !state.ended && state.mode !== 'paused' && state.video === video);
    }
    endDirect() {
      const state = this.direct;
      if (!state || state.ended) return;
      state.ended = true;
      this.win.clearTimeout(state.prepareTimer);
      this.hideSoundPrompt(state.player);
    }
    applyDirect() {
      const player = this.directPlayer();
      if (!player) return;
      let state = this.direct;
      if (!state || state.player !== player) {
        this.win.clearTimeout(state?.prepareTimer);
        state = this.direct = { player, video: null, mode: this.directOpen, phase: 'start', ended: false };
      }
      this.attach(player);
      const video = this.video(player);
      if (!video) return;
      if (state.video !== video) {
        state.video = video;
        state.requested = false;
        state.phase = 'start';
      }
      if (state.mode === 'paused') {
        if (!video.paused && !this.started.has(video)) this.block(player, video);
        return;
      }
      if (!video.paused) {
        this.directPlay(player, video);
        return;
      }
      // Like Reddit's own autoplay, a video scrolled out of view (a reload keeps the scroll position) waits until it is seen.
      if (state.requested || this.outsideViewport(player)) return;
      if (video.readyState < 1) {
        // Reddit loads the source itself as it starts; ask its own loader only if nothing has arrived after a moment.
        if (!state.prepareTimer)
          state.prepareTimer = this.win.setTimeout(() => {
            if (this.direct === state && !state.ended && state.video?.readyState < 1)
              player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
          }, DIRECT_PREPARE_MS);
        return;
      }
      state.requested = true;
      delete player.dataset.rtAutoplayBlocked;
      video.muted = true;
      this.play(player, video)?.catch?.(() => {
        if (this.direct === state) state.requested = false;
      });
    }
    // A play of the managed video: Stay paused stops anything the reader did not start; the other choices let it run
    // whatever the feed start option says, muted or trying for sound.
    directPlay(player, video) {
      const state = this.directState(player);
      if (!state || state.video !== video) return false;
      if (state.mode === 'paused') {
        if (this.userStarted(player)) {
          this.endDirect();
          return false;
        }
        this.block(player, video);
        return true;
      }
      delete player.dataset.rtAutoplayBlocked;
      if (state.mode === 'muted') {
        if (!video.muted) video.muted = true;
        state.phase = 'playing';
      } else if (state.phase === 'start') this.directSound(state);
      this.exclusive(video);
      return true;
    }
    directKeepsMuted(player, video) {
      const state = this.directState(player);
      if (
        !state ||
        state.mode !== 'muted' ||
        state.video !== video ||
        video.muted ||
        this.userStarted(player)
      )
        return false;
      video.muted = true;
      return true;
    }
    // Before any interaction the browser decides whether sound may play (measured: Chrome pauses a playing video that is
    // unmuted, and refuses an unmuted play()). Try it on the playing video; if refused, play muted and turn the sound on at
    // the first click, tap or key press on the page.
    directSound(state) {
      const { player, video } = state;
      if (!this.hasAudio(player, video)) {
        state.phase = 'playing';
        return;
      }
      const policy = this.win.navigator?.getAutoplayPolicy?.(video);
      if (policy === 'allowed-muted' || policy === 'disallowed') {
        this.directFallback(state);
        return;
      }
      state.phase = 'trial';
      video.volume = this.targetVolume(video);
      video.muted = false;
      if (video.paused) {
        this.directFallback(state);
        return;
      }
      this.win.setTimeout(() => {
        if (this.direct !== state || state.phase !== 'trial') return;
        if (video.paused || video.muted) {
          this.directFallback(state);
          return;
        }
        state.phase = 'playing';
        // Reddit's own volume state follows, as its sound button does, so its controls show the sound on.
        player.dispatchEvent(new this.win.Event('rt-video-sound', { bubbles: true }));
      }, DIRECT_TRIAL_MS);
    }
    directFallback(state) {
      if (state.ended || state.phase === 'fallback') return;
      state.phase = 'fallback';
      const { player, video } = state;
      video.muted = true;
      if (video.paused) this.play(player, video)?.catch?.(() => {});
      if (state.mode === 'sound') this.showSoundPrompt(player);
    }
    // Browsers refuse sound until the reader has interacted with the page (a new tab, a typed address, a link from another
    // site). Play with sound then plays muted, and says so the way YouTube does: a button on the player. Its click (like
    // any click or key away from the player) is the interaction that lets the sound on (directGesture).
    showSoundPrompt(target) {
      this.hideSoundPrompt();
      const doc = this.doc,
        win = this.win,
        button = doc.createElement('button');
      button.type = 'button';
      button.dataset.rtUi = 'direct-sound';
      button.setAttribute('aria-label', 'Turn on sound');
      button.innerHTML =
        '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.2 3.2 5.3 6.6H2.6a.9.9 0 0 0-.9.9v5a.9.9 0 0 0 .9.9h2.7l3.9 3.4a.9.9 0 0 0 1.5-.7V3.9a.9.9 0 0 0-1.5-.7Zm9 4.1-1.3-1.3-2.1 2.2-2.1-2.2-1.3 1.3 2.1 2.2-2.1 2.1 1.3 1.3 2.1-2.1 2.1 2.1 1.3-1.3-2.1-2.1 2.1-2.2Z"/></svg><span>Turn on sound</span>';
      Object.assign(button.style, {
        position: 'fixed',
        zIndex: '2147482000',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '32px',
        padding: '0 12px',
        border: '0',
        borderRadius: '999px',
        background: 'rgba(0,0,0,.72)',
        color: '#fff',
        font: '600 13px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
        cursor: 'pointer',
        boxShadow: '0 1px 4px rgba(0,0,0,.3)'
      });
      const place = () => {
        if (!target.isConnected) {
          this.hideSoundPrompt();
          return;
        }
        const box = target.getBoundingClientRect(),
          shown = box.height > 0 && box.bottom > 40 && box.top < win.innerHeight - 40;
        button.hidden = !shown;
        button.style.left = Math.round(box.left + 12) + 'px';
        button.style.top = Math.round(Math.max(box.top, 0) + 12) + 'px';
      };
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.hideSoundPrompt();
      });
      win.addEventListener('scroll', place, { passive: true, capture: true });
      win.addEventListener('resize', place, { passive: true });
      (doc.body || doc.documentElement).append(button);
      place();
      this.soundPrompt = { button, target, place };
    }
    hideSoundPrompt(target = null) {
      const prompt = this.soundPrompt;
      if (!prompt || (target && prompt.target !== target)) return;
      this.soundPrompt = null;
      prompt.button.remove();
      this.win.removeEventListener('scroll', prompt.place, { capture: true });
      this.win.removeEventListener('resize', prompt.place);
    }
    directGesture(event, path) {
      const state = this.direct;
      if (!state || state.ended) return;
      if (path.includes(state.player)) {
        this.endDirect();
        return;
      }
      if (state.phase !== 'fallback' || !(event.type === 'click' || event.type === 'keydown')) return;
      const activation = this.win.navigator?.userActivation;
      if (activation && !activation.isActive) return;
      const { player, video } = state;
      this.endDirect();
      if (!player.isConnected || video.paused || !video.muted || this.outsideViewport(player)) return;
      this.started.add(video);
      this.fadeIn(video, this.targetVolume(video), player);
    }
    // Post opened directly, for the post's own embedded player (docs/video-control-spec.md, Media playback fixes): the
    // same landing as the native video, driven through the page bridge (YouTube), the provider's protocol, or the frame
    // script, until the reader uses that player.
    directEmbedTarget() {
      if (!this.landing || this.directOpen === 'default' || this.directEmbed?.ended) return null;
      const id = postId(this.win.location.pathname);
      if (id !== this.landing || this.embedPending || this.pending?.saved?.id === id) return null;
      return (
        [...this.doc.querySelectorAll(`shreddit-post[id="t3_${id}"] ${ANY_EMBED}`)].find(
          (embed) => this.isDetailEmbed(embed) && !embed.closest(BLURRED)
        ) || null
      );
    }
    applyDirectEmbed(fromScroll = false) {
      if (this.dead || !this.active) return;
      if (!fromScroll) this.directEmbedNone = false;
      const embed = this.directEmbedTarget();
      if (!embed) {
        if (fromScroll) this.directEmbedNone = true;
        return;
      }
      let st = this.directEmbed;
      if (!st || st.embed !== embed) {
        this.endDirectEmbed();
        st = this.directEmbed = { embed, frame: null, mode: this.directOpen, phase: 'start', ended: false };
      }
      if (st.mode === 'paused') {
        this.directEmbedHold(st);
        return;
      }
      if (st.phase !== 'start' || this.doc.hidden || this.outsideViewport(embed)) return;
      // Sound is tried unless the browser says up front that it would refuse (Firefox's getAutoplayPolicy); refused, it
      // plays muted and the sound comes with the first click, tap or key press.
      const policy = this.win.navigator?.getAutoplayPolicy?.('mediaelement');
      const sound = st.mode === 'sound' && policy !== 'allowed-muted' && policy !== 'disallowed';
      if (liteYouTube(embed)) {
        if (!youTubeLite(embed)) return;
        embed.dataset.rtStart = '0';
        embed.dataset.rtMuted = String(!sound);
        if (embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true })))
          return;
      } else {
        const frame = controlFrame(embed, sound ? 'audible' : 'muted');
        if (!frame || frame.dataset.rtParked) return;
        st.frame = frame;
        const state = this.frameState(frame);
        if (state.kind !== 'flags' || this.expectDirect(frame)) {
          if (state.kind === 'playerjs' && !state.readySeen && !state.direct)
            state.pendingStart = { src: frame.getAttribute('src'), sound };
          if (sound) this.soundOn(frame);
          else this.command(frame, 'mute');
          this.command(frame, 'play');
        }
      }
      st.phase = sound ? 'trial' : st.mode === 'sound' ? 'fallback' : 'playing';
      if (sound) st.trialTimer = this.win.setTimeout(() => this.directEmbedCheck(st), EMBED_TRIAL_MS);
    }
    // Stay paused: Reddit does not start a YouTube embed; a frame is told to wait on its first frame, or paused when it
    // reports a start; a player that starts by itself and cannot be driven stays unloaded behind its still until tapped.
    directEmbedHold(st) {
      if (st.held) return;
      const embed = st.embed;
      if (liteYouTube(embed)) {
        st.held = true;
        return;
      }
      const frame = controlFrame(embed);
      if (!frame) return;
      st.frame = frame;
      st.held = true;
      if (this.expectDirect(frame)) {
        this.command(frame, 'pause');
        return;
      }
      if (this.frameState(frame).kind === 'flags' && !frame.dataset.rtParked) this.park(embed, frame);
    }
    directEmbedCheck(st) {
      if (this.directEmbed !== st || st.ended || st.phase !== 'trial') return;
      const embed = st.embed;
      if (liteYouTube(embed)) {
        embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
        if (embed.dataset.rtEmbedState === 'playing' && embed.dataset.rtEmbedMuted === 'false') {
          st.phase = 'playing';
          return;
        }
      } else {
        const state = st.frame && this.frames.get(st.frame);
        if (state?.reported === 'play' && state.progress?.muted !== true) {
          st.phase = 'playing';
          return;
        }
      }
      this.directEmbedFallback(st);
    }
    directEmbedFallback(st) {
      if (st.ended || st.phase === 'fallback') return;
      st.phase = 'fallback';
      this.win.clearTimeout(st.trialTimer);
      const embed = st.embed;
      if (liteYouTube(embed)) {
        const time = Number(embed.dataset.rtEmbedTime);
        embed.dataset.rtStart = String(Number.isFinite(time) && time >= 0 ? time : 0);
        embed.dataset.rtMuted = 'true';
        embed.dispatchEvent(new this.win.Event('rt-embed-continue', { bubbles: true, cancelable: true }));
      } else if (st.frame?.isConnected) {
        this.command(st.frame, 'mute');
        this.command(st.frame, 'play');
      }
      if (st.mode === 'sound') this.showSoundPrompt(embed);
    }
    directEmbedBlocks(embed, user = false) {
      const st = this.directEmbed;
      if (!st || st.ended || st.mode !== 'paused' || st.embed !== embed) return false;
      if (user || (performance.now() - this.gesture.at < GESTURE_MS && this.gesture.path.includes(embed))) {
        this.endDirectEmbed();
        return false;
      }
      return true;
    }
    directEmbedGesture(event, path) {
      const st = this.directEmbed;
      if (!st || st.ended) return;
      if (
        path.includes(st.embed) ||
        !st.embed.isConnected ||
        postId(this.win.location.pathname) !== this.landing
      ) {
        this.endDirectEmbed();
        return;
      }
      if (st.phase !== 'fallback' || !(event.type === 'click' || event.type === 'keydown')) return;
      const activation = this.win.navigator?.userActivation;
      if (activation && !activation.isActive) return;
      this.endDirectEmbed();
      if (this.outsideViewport(st.embed)) return;
      if (liteYouTube(st.embed)) {
        st.embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
        if (st.embed.dataset.rtEmbedState === 'playing') this.embedSound(st.embed);
      } else if (st.frame?.isConnected && this.frames.get(st.frame)?.reported !== 'pause') {
        this.soundOn(st.frame);
        this.command(st.frame, 'play');
      }
    }
    endDirectEmbed() {
      const st = this.directEmbed;
      if (!st || st.ended) return;
      st.ended = true;
      this.win.clearTimeout(st.trialTimer);
      this.hideSoundPrompt(st.embed);
    }
    onPlay(player, event) {
      const video = event.target;
      if (!(video instanceof (this.doc.defaultView?.HTMLMediaElement || HTMLMediaElement))) return;
      if (closedThread(player)) {
        video.pause();
        return;
      }
      if (
        player.matches(Overlay.searchPlayer) &&
        player.closest(SEARCH_TILE) &&
        this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
      ) {
        video.pause();
        return;
      }
      const kind = mediaKind(player);
      if (kind !== 'gif') this.applyLoopPolicy(player, video);
      if (this.loops.get(player) === video) return;
      if (this.directPlay(player, video)) return;
      if (this.continued.has(video)) {
        this.exclusive(video);
        return;
      }
      const preview = this.previews.get(player);
      if (preview?.active && preview.video === video) {
        preview.played = true;
        this.exclusive(video);
        return;
      }
      const userStarted = this.userStarted(player);
      const restore = this.playerRestores?.get(player);
      if (restore && restore.wantPaused && !userStarted) {
        restore.suppressPlay(video);
        return;
      }
      if (
        kind !== 'gif' &&
        !userStarted &&
        this.desiredLoop(video) === false &&
        performance.now() - (this.endedAt.get(player) ?? -Infinity) < 200
      ) {
        video.pause();
        return;
      }
      if (userStarted) {
        this.started.add(video);
        this.previews.delete(player);
        this.away.delete(player);
        this.miniDismissed.delete(player);
        if (kind !== 'gif' && this.volumeMemory && this.savedVolume)
          this.applySavedVolume(player, video, true);
      } else {
        this.started.delete(video);
        if (this.blocksStart(player, kind)) {
          this.block(player, video);
          return;
        }
        if (kind !== 'gif' && this.volumeMemory && this.savedVolume)
          this.applySavedVolume(player, video, false);
      }
      delete player.dataset.rtAutoplayBlocked;
      this.exclusive(video);
    }
    // One video plays at a time (opt-in enhancement): whatever starts pauses the rest (GIFs and held post moves excluded).
    exclusive(source) {
      if (!this.singleVideo) return;
      const origin = source.matches?.('video') && commentOf(source) ? source : source.getRootNode?.()?.host;
      if (origin?.matches?.(MEDIA_NODES) && mediaKind(origin) === 'gif') return;
      for (const embed of this.embedAway) if (embed !== source) this.embedAway.delete(embed);
      for (const player of this.players) {
        const video = this.video(player);
        if (
          !video ||
          video === source ||
          video.paused ||
          mediaKind(player) === 'gif' ||
          this.pending?.sourceVideo === video
        )
          continue;
        if (this.previews.get(player)?.active && this.hovered === player) {
          this.stopHover();
          continue;
        }
        video.pause();
      }
      // Players Reddit inserted since the last scan aren't registered yet but can already be playing.
      for (const player of this.doc.querySelectorAll(PLAYERS)) {
        if (this.players.has(player) || mediaKind(player) === 'gif') continue;
        const video = this.video(player);
        if (video && video !== source && !video.paused && this.pending?.sourceVideo !== video) video.pause();
      }
      if (this.ePreview && this.ePreview.embed !== source) this.stopEmbed();
      for (const [frame, state] of this.frames)
        if (
          (state.kind !== 'flags' || state.direct) &&
          frame.isConnected &&
          !(this.embedPending?.held && frame === this.embedPending.frame) &&
          embedOfFrame(frame) !== source
        )
          this.command(frame, 'pause');
      // Feed players that have played go back to their image (only when embedStart is overridden).
      if (this.startMode('embed') !== 'default') {
        for (const embed of this.doc.querySelectorAll(ANY_EMBED))
          if (
            embed !== source &&
            (embed.dataset.rtEmbedUsed === '1' ||
              youTubeFrame(embed) ||
              this.frames.get(controlFrame(embed))?.played)
          )
            this.rest(embed);
      }
      source.dispatchEvent(new this.win.Event('rt-media-exclusive', { bubbles: true, composed: true }));
    }
    // Reddit keeps the page it is leaving on screen until the destination renders, and may keep it detached for Back;
    // its videos and embeds kept playing (and sounding) meanwhile. After a route change, media that doesn't belong to
    // the destination is paused, except a video carried into the post (continue on open) or the mini player.
    queueLeftBehind() {
      for (const timer of this.leftBehindTimers || []) this.win.clearTimeout(timer);
      this.leftBehindTimers = [0, 500, 1500].map((delay) =>
        this.win.setTimeout(() => this.pauseLeftBehind(), delay)
      );
    }
    pauseLeftBehind() {
      if (this.dead || !this.active) return;
      const id = postId(this.win.location.pathname),
        pending = this.activeHandoff();
      const keep = new Set(
        [pending?.source, pending?.sourceVideo, this.mini?.node, this.mini?.slot].filter(Boolean)
      );
      const belongs = (node) => {
        if (keep.has(node) || [...keep].some((kept) => kept.contains?.(node) || node.contains?.(kept)))
          return true;
        if (id) {
          const post = node.closest?.('shreddit-post');
          return Boolean(
            commentOf(node) || post?.id === 't3_' + id || node.getAttribute?.('post-id') === 't3_' + id
          );
        }
        // A feed: only a post page's own detail media is left behind.
        return (
          node.getAttribute?.('player-type') !== DETAIL_PLAYER &&
          !node.closest?.('shreddit-post[view-context="CommentsPage"]')
        );
      };
      for (const player of this.doc.querySelectorAll(PLAYERS)) {
        const video = this.video(player);
        if (!video || video.paused || belongs(player)) continue;
        video.pause();
      }
      for (const [frame, state] of this.frames) {
        const embed = embedOfFrame(frame);
        if (!frame.isConnected || !embed || belongs(embed)) continue;
        if (state.playing && (state.kind !== 'flags' || state.direct)) this.command(frame, 'pause');
      }
      for (const embed of this.doc.querySelectorAll(EMBED))
        if (embed.dataset.rtEmbedState === 'playing' && !belongs(embed))
          embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
    }
    block(player, video) {
      if (this.previews.get(player)?.active) return;
      video.pause();
      player.dataset.rtAutoplayBlocked = 'true';
    }
    onTime(event) {
      if (this.pending?.sourceVideo === event.target) this.updatePlayback(this.pending);
    }
    observeAfterMove(player) {
      this.manageViewport(player, this.scrollAway !== 'default' && this.isDetailMedia(player));
      if (!this.io) return;
      this.visibilityReady.set(player, Infinity);
      this.io.unobserve(player);
      // Discard feed geometry and wait for the relocated player to paint in the post (after its flight, if it flies).
      const observe = () =>
        this.win.requestAnimationFrame(() => {
          if (this.dead || !this.active) return;
          this.visibilityReady.set(player, this.win.performance.now());
          if (player.isConnected && this.players.has(player)) this.io.observe(player);
        });
      if (player.hasAttribute('data-rt-video-flying'))
        player.addEventListener('rt-video-placed', observe, { once: true });
      else this.win.requestAnimationFrame(observe);
    }
    onVisibility(entries) {
      if (!this.active || this.dead) return;
      const pending = this.activeHandoff();
      // Feed layout settling without a scroll (cards loading in) also picks a phone preview.
      if (this.inView && !this.viewing) this.settle();
      for (const entry of entries) {
        const player = entry.target,
          ready = this.visibilityReady.get(player);
        if (entry.intersectionRatio > 0 && this.direct && !this.direct.ended && this.direct.player === player)
          this.applyDirect();
        if (this.mini && (player === this.mini.slot || (player === this.mini.node && !this.mini.slot))) {
          if (entry.intersectionRatio >= 0.5) this.exitMini(false);
          continue;
        }
        if (this.feedSoundEmbeds.has(player)) {
          if (entry.intersectionRatio === 0) {
            if (liteYouTube(player))
              player.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
            else {
              const frame = controlFrame(player);
              if (frame) this.command(frame, 'pause');
            }
            this.rest(player, true);
          }
          continue;
        }
        if (this.detailEmbeds.has(player)) {
          this.onEmbedVisibility(player, entry.intersectionRatio);
          continue;
        }
        if (this.feedEmbeds.has(player)) {
          if (player === this.ePreview?.embed && entry.intersectionRatio < 0.5) this.stopEmbed();
          if (entry.intersectionRatio > 0) this.paintPoster(player);
          continue;
        }
        if (
          (ready !== undefined && !(entry.time >= ready)) ||
          (player === pending?.source && (pending.held || pending.reached))
        )
          continue;
        // A post's own video pauses or floats once fully out of view and resumes/docks when half is back;
        // a feed video pauses when less than half of it is on screen and stays paused.
        const detail = player.getAttribute('player-type') === DETAIL_PLAYER || Boolean(commentOf(player)),
          ratio = entry.intersectionRatio;
        if (ratio < 0.5 && this.loops.has(player)) this.stopLoop(player);
        const away = this.away.get(player);
        if (away) away.visible = ratio >= 0.5;
        if (ratio >= 0.5) {
          if (detail) this.resumeAway(player);
          continue;
        }
        if (detail && ratio > 0) continue;
        if (player === this.hovered) this.stopHover();
        if (this.scrollAway === 'default') continue;
        const video = this.video(player);
        if (!video || video.paused || video.ended) continue;
        if (
          this.scrollAway === 'mini' &&
          detail &&
          !commentOf(player) &&
          mediaKind(player) !== 'gif' &&
          !this.mini &&
          !this.miniDismissed.has(player)
        ) {
          if (
            !player.dispatchEvent(new this.win.Event('rt-mini-enter', { bubbles: true, cancelable: true }))
          ) {
            const slot = this.doc.querySelector('[data-rt-mini-slot]');
            this.mini = { node: player, slot };
            if (slot) this.io?.observe(slot);
            continue;
          }
        }
        if (this.pauseAway || (this.scrollAway === 'mini' && !this.miniDismissed.has(player) && !this.mini)) {
          video.pause();
          player.dataset.rtPausedAway = 'true';
          if (detail) this.away.set(player, { video, time: video.currentTime, visible: false });
        }
      }
    }
    resumeAway(player) {
      const away = this.away.get(player),
        video = this.video(player);
      if (!away || this.scrollAway === 'default' || this.doc.hidden || closedThread(player)) {
        this.away.delete(player);
        return;
      }
      if (!away.visible) return;
      if (video !== away.video || !video.paused || video.ended) {
        this.away.delete(player);
        return;
      }
      // Reddit may have unloaded the source while it was far away: reload it, then resume at the same time.
      if (video.readyState < 1) {
        if (!away.loading) {
          away.loading = true;
          if (player === video) video.load();
          else if (commentOf(player)) this.holdFeed(player);
          else player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
        }
        return;
      }
      this.away.delete(player);
      delete player.dataset.rtPausedAway;
      if (Math.abs(video.currentTime - away.time) > 0.25) video.currentTime = away.time;
      this.continued.add(video);
      this.play(player, video)?.catch?.(() => this.continued.delete(video));
    }
    onEmbedVisibility(embed, ratio) {
      if (this.scrollAway === 'default' || !this.isDetailEmbed(embed) || this.doc.hidden) return;
      const youtube = liteYouTube(embed),
        frame = youtube ? null : controlFrame(embed);
      if (ratio >= 0.5) {
        if (this.mini?.node === embed) {
          this.exitMini(false);
          return;
        }
        if (!this.embedAway.delete(embed)) return;
        if (youtube) embed.dispatchEvent(new this.win.Event('rt-embed-return', { bubbles: true }));
        else if (frame) this.command(frame, 'play');
        return;
      }
      if (ratio > 0 || this.embedAway.has(embed)) return;
      let playing = false;
      if (youtube) {
        embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
        playing = embed.dataset.rtEmbedState === 'playing';
      } else if (frame) {
        playing = Boolean(this.frames.get(frame)?.playing);
      }
      if (this.scrollAway === 'mini' && playing && !this.mini && !this.miniDismissed.has(embed)) {
        if (!embed.dispatchEvent(new this.win.Event('rt-mini-enter', { bubbles: true, cancelable: true }))) {
          this.mini = { node: embed, slot: null };
          return;
        }
        // Firefox / no moveBefore: gracefully fall back to pause & resume.
      }
      if (youtube) {
        const state = embed.dataset.rtEmbedState;
        if (state === 'playing') this.embedAway.add(embed);
        if (state !== 'paused')
          embed.dispatchEvent(new this.win.Event('rt-embed-offscreen', { bubbles: true }));
      } else if (frame && playing) {
        if (this.command(frame, 'pause')) this.embedAway.add(embed);
      }
    }
    settle() {
      this.win.clearTimeout(this.settleTimer);
      this.win.clearTimeout(this.dwellTimer);
      const modes = kinds.map((kind) => this.startMode(kind));
      if (modes.includes('autoplay'))
        this.settleTimer = this.win.setTimeout(() => this.pickInView(false), AUTOPLAY_MS);
      if (this.touch && modes.includes('preview'))
        this.dwellTimer = this.win.setTimeout(() => this.pickInView(true), DWELL_MS);
    }
    // After scrolling stops, the feed video at least 60 % visible and nearest the middle of the screen previews, one at a
    // time; a playing preview keeps going while it stays at least half on screen.
    pickInView(settled = true, activated = false) {
      if (
        this.dead ||
        !this.active ||
        this.doc.hidden ||
        this.pending?.held ||
        this.embedPending?.held ||
        this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
      )
        return;
      // Once the viewer has taken over an embed, a nearby automatic preview cannot steal playback or its controls.
      if (
        [...this.feedSoundEmbeds].some(
          (embed) => embed.isConnected && this.feedEmbed(embed) && !this.outsideViewport(embed)
        )
      )
        return;
      const height = this.win.innerHeight,
        middle = height / 2;
      let best = null,
        distance = Infinity;
      const candidates = [...this.players]
        .filter((player) => this.previewable(player))
        .concat([...this.doc.querySelectorAll(ANY_EMBED)].filter((embed) => this.feedEmbed(embed)));
      for (const node of candidates) {
        if (
          this.menuHeldPosts?.has(node) ||
          this.menuHeldPosts?.has(node.closest?.('shreddit-post')) ||
          this.menuHeldPosts?.has(this.cardOf(node))
        )
          continue;
        const kind = mediaKind(node),
          mode = this.startMode(kind);
        if (!node.isConnected || !viewMode(mode, this.touch) || (mode === 'preview' && !settled)) continue;
        if (kind === 'embed' && node.dataset.rtEmbedUsed === '1') continue;
        const box = node.getBoundingClientRect();
        if (!(box.height > 0)) continue;
        const shown = (Math.min(box.top + box.height, height) - Math.max(box.top, 0)) / box.height,
          gap = Math.abs(box.top + box.height / 2 - middle);
        if (kind === 'gif') {
          if (shown >= IN_VIEW) this.startLoop(node, activated);
          else if (shown < 0.5) this.stopLoop(node);
          continue;
        }
        if (shown >= IN_VIEW && gap < distance) {
          best = node;
          distance = gap;
        }
      }
      if (
        best &&
        ((best === this.hovered &&
          this.previews.get(best)?.active &&
          !(activated && this.video(best)?.paused)) ||
          best === this.ePreview?.embed)
      )
        return;
      if ((this.hovered && !this.viewing) || (this.ePreview && !this.ePreview.view)) return;
      if (
        !settled &&
        this.startMode(mediaKind(this.hovered || this.ePreview?.embed)) === 'preview' &&
        (this.viewing || this.ePreview?.view)
      )
        return;
      this.stopHover();
      if (!best) return;
      if (best.matches(ANY_EMBED)) {
        const preview = (this.ePreview = { embed: best, card: best.closest('shreddit-post'), view: true });
        this.startEmbed(preview);
        return;
      }
      this.hovered = best;
      this.viewing = true;
      this.startPreview(best, activated);
    }
    // Shared Visual Search media contract: snapshot, freeze/hold, release, and Back-restore for native + embed media.
    // Works in both active and passive (default settings) modes without leaking user-owned state or blocking hover previews.
    postMediaTarget(post) {
      if (!post?.querySelectorAll) return null;
      const inComment = Boolean(post.closest?.(COMMENT) || post.matches?.(COMMENT));
      const own = (node) => inComment || !node.closest?.(COMMENT);
      if (post.matches?.(PLAYERS)) return { kind: 'native', player: post, video: this.video(post) };
      if (post.matches?.(ANY_EMBED)) return { kind: liteYouTube(post) ? 'youtube' : 'embed', embed: post };
      const players = [...post.querySelectorAll(PLAYERS)].filter(own);
      const player = players.find((node) => node.isConnected && !node.closest(BLURRED)) || players[0] || null;
      if (player) return { kind: 'native', player, video: this.video(player) };
      const embeds = [...post.querySelectorAll(ANY_EMBED)].filter(own);
      const embed = embeds.find((node) => node.isConnected && !node.closest(BLURRED)) || embeds[0] || null;
      if (embed) return { kind: liteYouTube(embed) ? 'youtube' : 'embed', embed };
      const rawVideo = [...post.querySelectorAll('video')].find(own) || null;
      if (rawVideo) return { kind: 'native', player: rawVideo, video: rawVideo };
      return null;
    }
    clearPostRestores(onlyDifferentUrl = false) {
      const base = this.win.location?.href || 'https://www.reddit.com';
      const here = urlKey(base, base);
      for (const restore of [...this.activeRestores]) {
        if (
          onlyDifferentUrl &&
          restore.post?.isConnected &&
          (!restore.url || urlKey(restore.url, base) === here)
        )
          continue;
        restore.dispose();
      }
    }
    snapshotPostMedia(post) {
      const target = this.postMediaTarget(post);
      if (!target) return null;
      if (target.kind === 'native') {
        const { video } = target;
        if (!video) return null;
        const time = Number.isFinite(video.currentTime) && video.currentTime >= 0 ? video.currentTime : 0;
        const paused = Boolean(video.paused || video.ended);
        const muted = Boolean(video.muted);
        return { kind: 'native', played: !paused || time > 0.05, time, paused, muted };
      }
      const { embed } = target;
      if (target.kind === 'youtube') {
        embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
        const ytState = embed.dataset.rtEmbedState || '';
        const ytTime = Number(embed.dataset.rtEmbedTime);
        const hasYtTime = Number.isFinite(ytTime) && ytTime >= 0;
        const ytFrame = youTubeFrame(embed);
        const frameState = ytFrame ? this.frames.get(ytFrame) : null;
        const progress = frameState?.progress;
        const previewActive = this.ePreview?.embed === embed && this.ePreview.active;
        const playing =
          ytState === 'playing' ||
          (ytState === '' && Boolean(frameState?.playing || (previewActive && this.ePreview.playing)));
        const time = hasYtTime
          ? ytTime
          : Number.isFinite(progress?.time) && progress.time >= 0
            ? progress.time
            : 0;
        const paused = ytState === 'paused' ? true : ytState === 'playing' ? false : !playing;
        const muted =
          embed.dataset.rtEmbedMuted === 'true'
            ? true
            : embed.dataset.rtEmbedMuted === 'false'
              ? false
              : typeof progress?.muted === 'boolean'
                ? progress.muted
                : Boolean(previewActive);
        return { kind: 'youtube', played: playing || time > 0.05, time, paused, muted };
      }
      const frame = controlFrame(embed);
      if (frame?.dataset.rtParked)
        return { kind: 'embed', played: false, time: 0, paused: true, muted: true };
      const state = frame ? this.frames.get(frame) : null;
      const progress = state?.progress;
      const previewActive = this.ePreview?.embed === embed && this.ePreview.active;
      const time = Number.isFinite(progress?.time) && progress.time >= 0 ? progress.time : 0;
      const playing = Boolean(
        state?.playing || (previewActive && (this.ePreview.playing || state?.kind === 'flags'))
      );
      const paused = !playing;
      const muted =
        typeof progress?.muted === 'boolean'
          ? progress.muted
          : typeof state?.level?.muted === 'boolean'
            ? state.level.muted
            : Boolean(previewActive);
      return { kind: 'embed', played: playing || time > 0.05, time, paused, muted };
    }
    holdPostMedia(post, { keepMenuOpen = false } = {}) {
      const target = this.postMediaTarget(post);
      if (!target) return null;
      const snap = this.snapshotPostMedia(post);
      if (!snap || !snap.played) return null;
      const result = { ...snap, wasPlaying: !snap.paused };
      if (keepMenuOpen) {
        const card = post.closest?.('shreddit-post') || post;
        this.menuHeldPosts.add(post);
        this.menuHeldPosts.add(card);
      }
      if (target.kind === 'native') {
        const { player, video } = target;
        this.playerRestores.get(player)?.dispose?.();
        if (this.hovered === player) {
          this.win.clearTimeout(this.hoverTimer);
          this.win.clearTimeout(this.leaveTimer);
          this.hovered = null;
          this.viewing = false;
          Overlay.loading(player.shadowRoot?.querySelector?.('[data-rt-video-play]'), false);
          const preview = this.previews.get(player);
          if (preview?.active) {
            preview.active = false;
            if (!preview.video.paused) preview.video.pause();
            this.releaseMuted(player);
            preview.video.muted = preview.muted;
          }
          this.previews.delete(player);
        } else if (this.loops.has(player)) {
          this.stopLoop(player);
        }
        if (video) {
          if (!video.paused) video.pause();
          this.started.delete(video);
        }
        return result;
      }
      const { embed } = target;
      if (this.ePreview?.embed === embed) {
        const preview = this.ePreview;
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
        this.restoreHost(preview);
      }
      this.stopWatchingFeedSound(embed);
      delete embed.dataset.rtEmbedUsed;
      if (target.kind === 'youtube') {
        const ytFrame = youTubeFrame(embed);
        if (ytFrame && (this.frames.get(ytFrame)?.direct || ytFrame.dataset.rtDirect === 'true')) {
          this.postDirect(ytFrame, 'pause', { freeze: true });
          const ytState = this.frames.get(ytFrame);
          if (ytState) ytState.playing = false;
        }
        embed.dispatchEvent(new this.win.Event('rt-embed-pause', { bubbles: true, cancelable: true }));
        this.ensureShield(embed);
        return result;
      }
      const frame = controlFrame(embed);
      if (frame && !frame.dataset.rtParked) {
        const state = this.frames.get(frame);
        if (state?.direct || frame.dataset.rtDirect === 'true') {
          this.postDirect(frame, 'pause', { freeze: true });
          if (state) {
            state.playing = false;
            state.pendingStart = null;
          }
        } else if ((state?.kind || frameKind(frame)) !== 'flags') {
          this.command(frame, 'pause');
        }
      }
      this.ensureShield(embed);
      return result;
    }
    releasePostMediaHold(post) {
      if (!post) return;
      const card = post.closest?.('shreddit-post') || post;
      this.menuHeldPosts.delete(post);
      this.menuHeldPosts.delete(card);
      const target = this.postMediaTarget(post);
      if (!target) return;
      if (target.kind === 'native') {
        if (this.hovered === target.player) this.abandonPreview(target.player);
        return;
      }
      const { embed } = target;
      if (this.ePreview?.embed === embed) this.stopEmbed();
      if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed)) {
        delete embed.dataset.rtEmbedUsed;
        this.ensureShield(embed);
      }
    }
    restorePostMedia(post, saved) {
      if (this.dead || !post?.isConnected || !saved) return false;
      const time = Number(saved.time);
      if (!Number.isFinite(time) || time < 0) return false;
      const wantPaused = saved.paused !== false,
        wantMuted = saved.muted === true;
      const target = this.postMediaTarget(post);
      if (!target) return false;
      if (saved.kind === 'native' && target.kind !== 'native') return false;
      if (saved.kind === 'youtube' && target.kind !== 'youtube') return false;
      if (saved.kind === 'embed' && target.kind === 'native') return false;
      this.postRestores.get(post)?.dispose?.();
      const base = this.win.location?.href || 'https://www.reddit.com';
      const opts = { time, wantPaused, wantMuted, url: urlKey(saved.url || base, base) };
      if (target.kind === 'native') return this.restoreNativePost(post, target.player, opts);
      if (target.kind === 'youtube') return this.restoreYouTubePost(post, target.embed, opts);
      return this.restoreEmbedPost(post, target.embed, opts);
    }
    restoreNativePost(post, player, { time, wantPaused, wantMuted, url }) {
      const initialVideo = this.video(player);
      if (!initialVideo) return false;
      if (this.direct?.player === player || this.isDetailMedia(player)) {
        this.endDirect();
        if (this.isDetailMedia(player)) this.landing = '';
      }
      this.playerRestores.get(player)?.dispose?.();
      if (this.active) this.attach(player);
      this.started.delete(initialVideo);
      this.continued.delete(initialVideo);
      this.away.delete(player);
      delete player.dataset.rtPausedAway;
      delete player.dataset.rtAutoplayBlocked;
      if (this.hovered === player && !this.previews.get(player)?.active) this.abandonPreview(player);
      const clamp = (video) =>
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(time, Math.max(0, video.duration - 0.1))
          : time;
      const restore = {
        post,
        player,
        url,
        time,
        wantPaused,
        wantMuted,
        video: null,
        prepared: new WeakSet(),
        heldFeedMuted: false,
        disposed: false,
        timer: 0,
        obs: null,
        suppressPlay: (video) => {
          if (restore.disposed) return;
          if (video.readyState >= 1) {
            const target = clamp(video);
            if (Math.abs(video.currentTime - target) > 0.25) {
              try {
                video.currentTime = target;
              } catch {}
            }
          }
          if (!video.paused) video.pause();
        },
        dispose: () => {
          if (restore.disposed) return;
          restore.disposed = true;
          this.win.clearTimeout(restore.timer);
          restore.obs?.disconnect();
          restore.obs = null;
          unbindVideo(restore.video);
          player.removeEventListener('pointerdown', onUserInput, true);
          player.removeEventListener('keydown', onUserInput, true);
          if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
          if (this.playerRestores.get(player) === restore) this.playerRestores.delete(player);
          this.activeRestores.delete(restore);
          if (restore.heldFeedMuted) {
            restore.heldFeedMuted = false;
            this.releaseMuted(player);
            const v = restore.video;
            if (v?.isConnected && v.paused && !this.previews.get(player)?.active) v.muted = wantMuted;
          }
        }
      };
      const restoreDeadline = performance.now() + 10000;
      const refreshTimer = () => {
        this.win.clearTimeout(restore.timer);
        restore.timer = this.win.setTimeout(
          () => restore.dispose(),
          Math.min(3500, restoreDeadline - performance.now())
        );
      };
      const prepare = (video) => {
        if (!video || video.readyState >= 1 || restore.prepared.has(video)) return;
        restore.prepared.add(video);
        if (player === video) {
          try {
            video.load?.();
          } catch {}
          return;
        }
        if (player.getAttribute?.('player-type') === DETAIL_PLAYER && !commentOf(player)) {
          player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
        } else {
          restore.heldFeedMuted = true;
          this.holdFeed(player);
        }
        if (video.readyState === 0 && (video.currentSrc || video.getAttribute('src'))) {
          try {
            video.load?.();
          } catch {}
        }
      };
      const apply = (video) => {
        if (restore.disposed || this.dead || !player.isConnected) {
          if (!player.isConnected) restore.dispose();
          return;
        }
        if (!video?.isConnected) return;
        if (this.previews.get(player)?.active && this.previews.get(player).video === video) {
          restore.dispose();
          return;
        }
        if (this.started.has(video) || this.userStarted(player)) {
          if (video.readyState >= 1 && time > 0.25 && video.currentTime < 0.25) {
            try {
              video.currentTime = clamp(video);
            } catch {}
          }
          restore.dispose();
          return;
        }
        if (video.readyState < 1) {
          prepare(video);
          if (wantPaused && !video.paused) video.pause();
          return;
        }
        const target = clamp(video);
        if (Math.abs(video.currentTime - target) > 0.25) {
          try {
            video.currentTime = target;
          } catch {}
        }
        if (wantPaused) {
          if (!video.paused) video.pause();
          if (wantMuted && !video.muted) video.muted = true;
          else if (!wantMuted && !restore.heldFeedMuted && video.muted) video.muted = false;
          return;
        }
        video.muted = wantMuted;
        if (video.paused) {
          this.continued.add(video);
          this.play(player, video)?.catch?.(() => this.continued.delete(video));
        }
        restore.dispose();
      };
      const onMeta = (event) => apply(event.currentTarget);
      const onEmptied = (event) => {
        const v = event.currentTarget;
        restore.prepared.delete(v);
        refreshTimer();
        prepare(v);
      };
      const onNativePlay = (event) => {
        const v = event.currentTarget;
        if (this.previews.get(player)?.active && this.previews.get(player).video === v) {
          restore.dispose();
          return;
        }
        if (this.started.has(v) || this.userStarted(player)) {
          if (v.readyState >= 1 && time > 0.25 && v.currentTime < 0.25) {
            try {
              v.currentTime = clamp(v);
            } catch {}
          }
          restore.dispose();
          return;
        }
        if (wantPaused) apply(v);
      };
      const onTimeUpdate = (event) => {
        const v = event.currentTarget;
        if (restore.disposed || !wantPaused || v.readyState < 1) return;
        if (this.previews.get(player)?.active && this.previews.get(player).video === v) {
          restore.dispose();
          return;
        }
        if (time > 0.5 && v.currentTime < 0.25) {
          try {
            v.currentTime = clamp(v);
          } catch {}
        }
        if (!v.paused && !this.started.has(v) && !this.userStarted(player)) v.pause();
      };
      const onUserInput = (event) => {
        if (!event.isTrusted && !globalThis.__rtVideoControlTest) return;
        const v = this.video(player);
        if (v && v.readyState >= 1 && time > 0.25 && v.currentTime < 0.25) {
          try {
            v.currentTime = clamp(v);
          } catch {}
        }
        restore.dispose();
      };
      const unbindVideo = (video) => {
        if (!video) return;
        for (const type of ['loadedmetadata', 'loadeddata', 'canplay'])
          video.removeEventListener(type, onMeta);
        video.removeEventListener('emptied', onEmptied);
        video.removeEventListener('play', onNativePlay);
        video.removeEventListener('timeupdate', onTimeUpdate);
      };
      const bindVideo = (video) => {
        if (!video || restore.video === video) return;
        unbindVideo(restore.video);
        restore.video = video;
        this.started.delete(video);
        this.continued.delete(video);
        for (const type of ['loadedmetadata', 'loadeddata', 'canplay']) video.addEventListener(type, onMeta);
        video.addEventListener('emptied', onEmptied);
        video.addEventListener('play', onNativePlay);
        video.addEventListener('timeupdate', onTimeUpdate);
      };
      this.postRestores.set(post, restore);
      this.playerRestores.set(player, restore);
      this.activeRestores.add(restore);
      player.addEventListener('pointerdown', onUserInput, true);
      player.addEventListener('keydown', onUserInput, true);
      if (player !== initialVideo && player.shadowRoot && typeof this.win.MutationObserver === 'function') {
        restore.obs = new this.win.MutationObserver(() => {
          if (restore.disposed) return;
          const current = this.video(player);
          if (current && current !== restore.video) {
            bindVideo(current);
            refreshTimer();
            apply(current);
          }
        });
        restore.obs.observe(player.shadowRoot, { childList: true, subtree: true });
      }
      refreshTimer();
      bindVideo(initialVideo);
      apply(initialVideo);
      return true;
    }
    restoreYouTubePost(post, embed, { time, wantPaused, wantMuted, url }) {
      const lite = youTubeLite(embed);
      if (!lite) return false;
      // Nothing to put back: a paused frame at the start (YouTube's pre-roll ad reads as 0). Reddit's still stays and the
      // player isn't woken, since lite-youtube always loads it with autoplay.
      if (wantPaused && !(time > 0.25) && !youTubeFrame(embed) && !lite.classList.contains('lyt-activated'))
        return true;
      if (this.directEmbed?.embed === embed || this.isDetailEmbed(embed)) {
        this.endDirectEmbed();
        if (this.isDetailEmbed(embed)) this.landing = '';
      }
      if (this.ePreview?.embed === embed) {
        const preview = this.ePreview;
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
      }
      this.stopWatchingFeedSound(embed);
      delete embed.dataset.rtEmbedUsed;
      this.uncover(embed);
      embed.dataset.rtStart = String(time);
      embed.dataset.rtMuted = String(wantMuted);
      embed.dataset.rtPaused = String(wantPaused);
      const unhandled = embed.dispatchEvent(
        new this.win.Event('rt-embed-restore', { bubbles: true, cancelable: true })
      );
      if (unhandled) {
        delete embed.dataset.rtStart;
        delete embed.dataset.rtMuted;
        delete embed.dataset.rtPaused;
      }
      const ytFrame = youTubeFrame(embed);
      const req = { time, paused: wantPaused, muted: wantPaused || wantMuted, restore: true };
      let directSent = false;
      if (ytFrame) {
        const state = this.frames.get(ytFrame) || this.frameState(ytFrame);
        state.restoringUntil = this.win.performance.now() + 3000;
        state.restoringPaused = wantPaused;
        if (state.direct || ytFrame.dataset.rtDirect === 'true') {
          this.postDirect(ytFrame, 'seek', req);
          directSent = true;
        } else if (this.expectDirect(ytFrame)) {
          state.directSeek = req;
        }
      }
      if (unhandled && !directSent) return false;
      if (this.active && this.startMode('embed') !== 'default') this.watchEmbed(embed);
      if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed))
        this.ensureShield(embed);
      let timer;
      const restore = {
        post,
        url,
        disposed: false,
        dispose: () => {
          if (restore.disposed) return;
          restore.disposed = true;
          this.win.clearTimeout(timer);
          if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
          this.activeRestores.delete(restore);
        }
      };
      this.postRestores.set(post, restore);
      this.activeRestores.add(restore);
      timer = this.win.setTimeout(() => restore.dispose(), 4500);
      return true;
    }
    restoreEmbedPost(post, embed, { time, wantPaused, wantMuted, url }) {
      if (this.directEmbed?.embed === embed || this.isDetailEmbed(embed)) {
        this.endDirectEmbed();
        if (this.isDetailEmbed(embed)) this.landing = '';
      }
      if (this.ePreview?.embed === embed) {
        const preview = this.ePreview;
        this.ePreview = null;
        this.win.clearTimeout(preview.timer);
        this.win.clearTimeout(preview.leave);
        this.dropLayer(preview);
        this.restoreHost(preview);
      }
      this.stopWatchingFeedSound(embed);
      delete embed.dataset.rtEmbedUsed;
      this.uncover(embed);
      let frame = controlFrame(embed),
        activatedVimeo = false;
      if (!frame && vimeoLite(embed)) {
        frame = controlFrame(embed, wantPaused || wantMuted ? 'muted' : 'audible');
        activatedVimeo = Boolean(frame);
        delete embed.dataset.rtEmbedUsed;
        this.stopWatchingFeedSound(embed);
      }
      if (!frame) return false;
      if (activatedVimeo && wantPaused) {
        try {
          const u = new URL(frame.getAttribute('src') || '', this.win.location.href);
          u.searchParams.set('autoplay', '0');
          u.searchParams.set('muted', '1');
          if (time > 0.25 && !u.hash) u.hash = 't=' + Math.floor(time) + 's';
          frame.setAttribute('src', u.href);
        } catch {}
      } else if (frame.dataset.rtParked) {
        const original = frame.dataset.rtSrc || '';
        this.unpark(embed, frame, wantPaused ? idleSource(original) : flagged(original, !wantMuted));
      }
      const state = this.frameState(frame);
      state.restoringUntil = this.win.performance.now() + 3000;
      state.restoringPaused = wantPaused;
      if (wantPaused) {
        state.playing = false;
        state.pendingStart = null;
      }
      const req = { time, paused: wantPaused, muted: wantPaused || wantMuted, restore: true };
      const isDirect = Boolean(state.direct || frame.dataset.rtDirect === 'true' || this.expectDirect(frame));
      let passiveListener = null,
        timer = 0;
      const restore = {
        post,
        url,
        disposed: false,
        dispose: () => {
          if (restore.disposed) return;
          restore.disposed = true;
          this.win.clearTimeout(timer);
          if (passiveListener) this.win.removeEventListener('message', passiveListener);
          passiveListener = null;
          if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
          this.activeRestores.delete(restore);
        }
      };
      const sendProtocol = () => {
        const msgs = [];
        if (state.kind === 'vimeo') {
          msgs.push(JSON.stringify({ method: 'setMuted', value: wantPaused || wantMuted }));
          msgs.push(JSON.stringify({ method: 'setCurrentTime', value: time }));
          msgs.push(JSON.stringify({ method: wantPaused ? 'pause' : 'play' }));
        } else if (state.kind === 'playerjs') {
          msgs.push(
            JSON.stringify({
              context: 'player.js',
              version: '0.0.11',
              method: wantPaused || wantMuted ? 'mute' : 'unmute'
            })
          );
          msgs.push(
            JSON.stringify({ context: 'player.js', version: '0.0.11', method: 'setCurrentTime', value: time })
          );
          msgs.push(
            JSON.stringify({ context: 'player.js', version: '0.0.11', method: wantPaused ? 'pause' : 'play' })
          );
        } else if (state.kind === 'youtube') {
          msgs.push(
            JSON.stringify({ event: 'command', func: wantPaused || wantMuted ? 'mute' : 'unMute', args: [] })
          );
          msgs.push(JSON.stringify({ event: 'command', func: 'seekTo', args: [time, true] }));
          msgs.push(
            JSON.stringify({ event: 'command', func: wantPaused ? 'pauseVideo' : 'playVideo', args: [] })
          );
        }
        if (msgs.length) {
          state.commandAt = this.win.performance.now();
          for (const data of msgs) this.post(frame, data);
          state.queue.delete('restore');
          state.queue.set('restore', msgs);
        }
      };
      if (isDirect) {
        if (state.direct || frame.dataset.rtDirect === 'true') {
          this.postDirect(frame, 'seek', req);
        } else {
          state.directSeek = req;
          this.postDirect(frame, 'seek', req);
        }
        if (!this.active && !state.direct) {
          passiveListener = (event) => {
            if (restore.disposed || !frame.isConnected) return;
            if (
              event.source === frame.contentWindow &&
              event.data?.rtMedia === 'hello' &&
              event.origin === this.embedOrigin(frame)
            ) {
              this.postDirect(frame, 'seek', req);
              restore.dispose();
            }
          };
          this.win.addEventListener('message', passiveListener);
        }
      } else {
        sendProtocol();
        if (!this.active && state.kind !== 'flags') {
          passiveListener = (event) => {
            if (restore.disposed || !frame.isConnected || event.source !== frame.contentWindow) return;
            const ev = frameEvent(state.kind, event.data);
            if (ev === 'ready') {
              sendProtocol();
              restore.dispose();
            }
          };
          this.win.addEventListener('message', passiveListener);
        }
      }
      if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed))
        this.ensureShield(embed);
      this.postRestores.set(post, restore);
      this.activeRestores.add(restore);
      timer = this.win.setTimeout(() => restore.dispose(), 4000);
      return true;
    }
    destroy() {
      for (const timer of this.leftBehindTimers || []) this.win.clearTimeout(timer);
      this.hideSoundPrompt();
      this.dead = true;
      this.clearPostRestores(false);
      this.deactivate();
      if (globalThis.RTVideoControlInstance === this) globalThis.RTVideoControlInstance = null;
      this.doc.documentElement?.removeAttribute?.('data-rt-embed-override');
      this.doc.documentElement?.removeAttribute?.('data-rt-stream-quality');
    }
  }
  globalThis.RTVideoControl = Object.freeze({ Videos, readAutoplayDisabled });
  if (globalThis.chrome?.runtime?.id && !globalThis.__rtVideoControlTest) {
    const read = async () => {
      const r = await (globalThis.RTCore?.settings.getResponse() ||
        chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
      return r?.ok ? r.settings : {};
    };
    const direct = () =>
      chrome.runtime.sendMessage({ scope: 'rt-embed-direct' }).then(
        (value) => value,
        () => null
      );
    const videos = new Videos({ readSettings: read, readDirect: direct });
    globalThis.RTVideoControlInstance = videos;
    // Where content scripts may read extension storage (Firefox), the level is kept there: other tabs hear of it here.
    chrome.storage?.onChanged?.addListener?.((changes, area) => {
      if (area === 'local' && changes?.[VOLUME_KEY])
        videos.takeSaved(parseSavedVolume(changes[VOLUME_KEY].newValue));
    });
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (
        message?.scope === 'rt-embed-direct' &&
        message.action === 'changed' &&
        sender?.id === chrome.runtime.id
      )
        videos.setDirect({ core: message.core === true, origins: message.origins });
    });
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (
        message?.scope === 'rt-posts' &&
        message.action === 'settings-changed' &&
        sender?.id === chrome.runtime.id
      ) {
        videos.refreshDirect();
        videos.configure(message.settings);
      }
    });
    // Visiting Reddit's own settings re-reads the preference next time.
    if (/^\/settings\//.test(location.pathname))
      try {
        sessionStorage.removeItem(PREF_KEY);
      } catch {}
  }
})();
