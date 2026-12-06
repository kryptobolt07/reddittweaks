/* Stream quality wrapping and feed preview muting. */

import { filterStreamManifest, streamManifestUrl } from '../stream-manifest';
import { env } from './env';
import { route } from './page-reads';
import { releaseVideo, videoPlayers } from './video-hold';

// Stream quality (Beta): passive when html[data-rt-stream-quality] is absent ('auto').
export const activeStreamQuality = () => {
  const q = document.documentElement?.getAttribute('data-rt-stream-quality');
  return q === 'max' || q === 'saver' ? q : '';
};

export function wrapStreams() {
  if (env.streamWrapped) return;
  env.streamWrapped = true;
  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function (input, init) {
      const mode = activeStreamQuality();
      if (!mode) return nativeFetch.call(window, input, init);
      const url = typeof input === 'string' ? input : (input as any)?.url;
      const path = streamManifestUrl(url);
      if (!path) return nativeFetch.call(window, input, init);
      return nativeFetch.call(window, input, init).then(async (response) => {
        if (!response?.ok) return response;
        const text = await response.text();
        const filtered = filterStreamManifest(path, text, mode);
        const next =
          typeof Response === 'function'
            ? new Response(filtered, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers
              })
            : {
                ok: response.ok,
                status: response.status,
                statusText: response.statusText,
                headers: response.headers,
                text: async () => filtered
              };
        const resolvedUrl = response.url || (typeof url === 'string' ? url : '');
        if (resolvedUrl)
          try {
            Object.defineProperty(next, 'url', { value: resolvedUrl, configurable: true });
          } catch {}
        return next;
      });
    };
  }
  const XHR = window.XMLHttpRequest;
  const open = XHR?.prototype?.open;
  if (typeof open === 'function') {
    const xhrMeta = new WeakMap();
    XHR.prototype.open = function (method, url, ...rest) {
      const mode = activeStreamQuality(),
        path = mode ? streamManifestUrl(url) : '';
      if (path) xhrMeta.set(this, { path, mode });
      else xhrMeta.delete(this);
      return open.call(this, method, url, ...rest);
    };
    for (const prop of ['responseText', 'response']) {
      const desc = Object.getOwnPropertyDescriptor(XHR.prototype, prop);
      if (!desc?.get || !desc.configurable) continue;
      Object.defineProperty(XHR.prototype, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get() {
          const raw = desc.get.call(this),
            meta = xhrMeta.get(this);
          if (
            meta &&
            this.readyState === 4 &&
            this.status >= 200 &&
            this.status < 300 &&
            typeof raw === 'string'
          ) {
            return filterStreamManifest(meta.path, raw, meta.mode);
          }
          return raw;
        }
      });
    }
  }
}

export const mirroredQuality = () => {
  try {
    return ['max', 'saver'].includes(JSON.parse(localStorage.getItem('rt-boot-cfg-v1'))?.streamQuality);
  } catch {
    return false;
  }
};

// Reddit's volume sync (syncVolumeToActivePlayers) applies the reader's saved Reddit volume, often unmuted, to
// every active player as the feed scrolls: measured on native Reddit too, 2026-11-25. On a muted preview that is an
// unmute before any tap, which the browser refuses by pausing the video (previews that never start until something
// was played by hand), or, after a tap, sound until the extension mutes it again. While a preview or automatic loop
// uses a player, its forceMuted keeps it out of that sync; it is handed back when the preview ends or the reader
// touches that player.
// Reddit's force-mute also takes the player's volume to 0 (its initializeVolume, on the next update and on every
// re-initialisation) and nothing gives it back, so whatever unmuted it later showed sound on at 0. A held player keeps
// its real level, muted: the remembered one (Remember volume), else Reddit's saved level, else Reddit's default (never
// the element's own 1.0 before Reddit has set it up). Changes go round
// Reddit's volume sync the way its own muteForAutoplayRetry does, so no other player follows (measured 2026-12-02).
export const heldMuted = new WeakMap();

export const redditLevel = () => {
  try {
    const v = JSON.parse(localStorage.getItem('@reddit/shreddit-player-media-volume') || 'null')?.volume;
    return v > 0 && v <= 1 ? v : null;
  } catch {
    return null;
  }
};

export function quietly(player, change) {
  const sync = player.mediaSyncController;
  try {
    if (sync) sync._suppressVolumeSync = true;
    change();
  } catch {
  } finally {
    if (sync)
      setTimeout(() => {
        sync._suppressVolumeSync = false;
      }, 0);
  }
}

export function keepLevel(player, video, level) {
  if (video && level > 0 && video.volume !== level)
    quietly(player, () => {
      video.volume = level;
    });
}

export function holdMuted(player) {
  if (player.forceMuted || heldMuted.has(player)) return;
  const video = player.shadowRoot?.querySelector('video'),
    hint = Number(player.dataset?.rtHoldLevel);
  if (player.dataset) delete player.dataset.rtHoldLevel;
  const level = (hint > 0 && hint <= 1 ? hint : null) ?? redditLevel() ?? 0.25;
  const held = {
    level,
    onVolume: (event) => {
      if (heldMuted.get(player) === held && event.target?.matches?.('video'))
        keepLevel(player, event.target, held.level);
    }
  };
  heldMuted.set(player, held);
  player.shadowRoot?.addEventListener('volumechange', held.onVolume, true);
  try {
    player.forceMuted = true;
  } catch {
    heldMuted.delete(player);
    player.shadowRoot?.removeEventListener('volumechange', held.onVolume, true);
    return;
  }
  keepLevel(player, video, held.level);
}

export function releaseMuted(player) {
  const held = heldMuted.get(player);
  if (!held) return;
  heldMuted.delete(player);
  player.shadowRoot?.removeEventListener('volumechange', held.onVolume, true);
  try {
    player.forceMuted = false;
  } catch {}
  keepLevel(player, player.shadowRoot?.querySelector('video'), held.level);
}

export function installStreamQuality() {
  if (activeStreamQuality() || mirroredQuality()) wrapStreams();
  else {
    const wanted = new MutationObserver(() => {
      if (activeStreamQuality()) {
        wanted.disconnect();
        wrapStreams();
      }
    });
    const watch = () =>
      wanted.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-rt-stream-quality']
      });
    if (document.documentElement) watch();
    else
      document.addEventListener(
        'readystatechange',
        () => {
          if (document.documentElement && !env.streamWrapped) watch();
        },
        { once: true }
      );
  }

  document.addEventListener('rt-release-feed-video', releaseVideo);

  document.addEventListener('rt-release-feed-preview', (event) => {
    if ((event.target as any)?.matches?.(videoPlayers)) releaseMuted(event.target);
  });

  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!event.isTrusted) return;
      const player = event.composedPath().find((node: any) => node?.matches?.(videoPlayers));
      if (player) releaseMuted(player);
    },
    true
  );

  document.addEventListener('rt-prepare-feed-preview', (event) => {
    const player: any = event.target;
    if (!player.matches?.(videoPlayers)) return;
    const comment = player.closest('shreddit-comment'),
      id = route()?.id;
    const allowed = comment
      ? id &&
        comment.getAttribute('postid') === 't3_' + id &&
        !player.closest('shreddit-comment[collapsed],details:not([open]),[hidden],[inert]')
      : (player.getAttribute('player-type') === 'in_feed_player' &&
          player.closest('shreddit-post')?.id === player.getAttribute('post-id')) ||
        (player.getAttribute('player-type') === 'search_results' &&
          Boolean(player.closest('[data-id="search-media-post-unit"]')));
    if (!allowed) return;
    holdMuted(player);
    player.mediaSyncController?.muteForAutoplayRetry?.();
    const video = player.shadowRoot?.querySelector('video');
    if (video) {
      video.muted = true;
      if (video.readyState === 0) player.load?.('metadata')?.catch?.(() => {});
    }
  });

  // A lazy native player needs Reddit's own media loader before its <video> has metadata.
  document.addEventListener('rt-prepare-detail-video', (event) => {
    const player: any = event.target,
      id = route()?.id;
    if (
      !id ||
      !player.matches?.(':is(shreddit-player,shreddit-player-2)[player-type="post_detail_screen"]') ||
      player.getAttribute('post-id') !== 't3_' + id ||
      typeof player.load !== 'function'
    )
      return;
    player.load('metadata')?.catch?.(() => {});
  });
}
