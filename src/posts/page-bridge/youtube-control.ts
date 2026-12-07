/* YouTube embed control: lite players, mute, sound and embed events. */

import { env } from './env';
import type { LiteYouTube, PendingYouTube, RedditEmbed, RestoringYouTube, YTLevel, YTPlayer } from './types';
import { clearFeedYouTubeActivation, detailEmbed } from './video-hold';

// YouTube embeds: Reddit renders lite-youtube with its YouTube player API (js-api) inside shreddit-embed. Previews,
// sound and continuation use that player; nothing is fetched beyond what Reddit's own activation loads.
export const ytPlayers = new WeakMap<RedditEmbed, YTPlayer>();

export const ytLites = new WeakMap<RedditEmbed, LiteYouTube>();

export const restoringYouTube = new WeakMap<RedditEmbed, RestoringYouTube>();

export const youTubeEmbed = 'shreddit-embed[providername="YouTube"]';

export const liteOf = (embed: RedditEmbed | null | undefined) => {
  if (!embed?.matches?.(youTubeEmbed)) return null;
  const lite = embed.liteYoutubeElement || embed.shadowRoot?.querySelector?.<LiteYouTube>('lite-youtube');
  return typeof lite?.activate === 'function' ? lite : null;
};

export const pendingYouTube = new WeakMap<RedditEmbed, PendingYouTube>();

export function liveYouTubePlayer(embed: RedditEmbed) {
  const player = ytPlayers.get(embed);
  if (!player) return null;
  const lite = liteOf(embed);
  if (
    !lite ||
    !lite.classList.contains('lyt-activated') ||
    (ytLites.has(embed) && ytLites.get(embed) !== lite)
  ) {
    ytPlayers.delete(embed);
    ytLites.delete(embed);
    return null;
  }
  if (typeof player.getIframe === 'function') {
    let frame: HTMLIFrameElement | null = null;
    try {
      frame = player.getIframe();
    } catch {}
    // Opening the post (held) or the floating player moves this same iframe out of its lite-youtube: still this player.
    const moved =
      frame &&
      ((env.heldEmbed?.embed === embed && env.heldEmbed.ifr === frame) ||
        (env.miniMedia?.node === embed && env.miniMedia.ifr === frame));
    if (
      frame &&
      !moved &&
      (!frame.isConnected || (lite.isConnected && !lite.contains(frame) && !lite.shadowRoot?.contains(frame)))
    ) {
      ytPlayers.delete(embed);
      ytLites.delete(embed);
      return null;
    }
  }
  return player;
}

export function youTubePlayer(embed: RedditEmbed, params: Record<string, string> = {}) {
  const lite = liteOf(embed);
  if (!lite) return Promise.resolve(null);
  const existing = pendingYouTube.get(embed);
  if (existing && existing.lite === lite) return existing.promise;
  const request = (async () => {
    if (!lite.classList.contains('lyt-activated')) {
      const own = new URLSearchParams(lite.getAttribute('params') || '');
      for (const [key, value] of Object.entries(params)) own.set(key, value);
      lite.setAttribute('params', own.toString());
      if (params.autoplay !== '0' && detailEmbed(embed)) embed.hasActivatedYouTubePlayer = true;
      await lite.activate();
    }
    const player = await lite.getYTPlayer?.();
    if (player) followYouTube(embed, player);
    return player || null;
  })();
  pendingYouTube.set(embed, { lite, promise: request });
  const cleanup = () => {
    if (pendingYouTube.get(embed)?.promise === request) pendingYouTube.delete(embed);
  };
  request.then(cleanup, cleanup);
  return request;
}

export const playerEmbeds = new WeakMap<YTPlayer, RedditEmbed>();

export const clearDetachedFeedYouTube = () => {
  for (const [embed] of env.playingEmbeds) if (!embed.isConnected) clearFeedYouTubeActivation(embed);
};

export function followYouTube(embed: RedditEmbed, player: YTPlayer) {
  ytPlayers.set(embed, player);
  env.playingEmbeds.set(embed, true);
  const lite = liteOf(embed);
  if (lite) ytLites.set(embed, lite);
  const watched = playerEmbeds.has(player);
  playerEmbeds.set(player, embed);
  if (watched || typeof player.addEventListener !== 'function') return;
  player.addEventListener('onStateChange', (change) => {
    const active = playerEmbeds.get(player);
    if (!active || ytPlayers.get(active) !== player) return;
    const restore = restoringYouTube.get(active);
    if (restore) {
      if (
        performance.now() > restore.until ||
        active.dataset.rtEmbedPreview === 'on' ||
        active.dataset.rtEmbedUsed === '1'
      ) {
        restoringYouTube.delete(active);
      } else if (restore.paused && (change?.data === 1 || change?.data === 3)) {
        try {
          if (restore.muted) muteYouTube(player);
          if (Math.abs((player.getCurrentTime?.() || 0) - restore.time) > 0.35)
            player.seekTo?.(restore.time, true);
          player.pauseVideo?.();
        } catch {}
        return;
      }
    }
    if (change?.data === 1 && active.dataset.rtEmbedPreview === 'on' && player.isMuted?.() === false)
      muteYouTube(player);
    if (change?.data === 1) active.dispatchEvent(new Event('rt-embed-playing', { bubbles: true }));
    else if (change?.data === 0 || change?.data === 2)
      active.dispatchEvent(new Event('rt-embed-paused', { bubbles: true }));
  });
}

export const youTubeCall = (embed: EventTarget | null, run: (player: YTPlayer) => unknown) =>
  Promise.resolve(liveYouTubePlayer(embed as RedditEmbed) || null)
    .then((player) => player && run(player))
    .catch(() => {});

// A player's own mute only, never its volume, and sound goes back only to a player we muted (M1, M4).
export const mutedByUs = new WeakSet<YTPlayer>();

export const stoppedEarly = new WeakSet<RedditEmbed>();

export function muteYouTube(player: YTPlayer) {
  if (player.isMuted?.() !== true) mutedByUs.add(player);
  ours(player, { muted: true });
  player.mute();
}

// A preview's end pauses it and leaves it muted: only the viewer turns sound on (its own button, or Unmute on click).
// Turning it back on here and off again at the next preview left YouTube's own button showing sound on over a muted
// video, so the viewer's first press did nothing (measured in Brave 2026-12-03).
export function restYouTube(player: YTPlayer) {
  player.pauseVideo();
}

// The level a YouTube player reports (its API posts it to this page) and what we last asked of it: anything else is
// the viewer's, and is told to the content script (L1, L6, L8).
export const ytLevels = new WeakMap<YTPlayer, YTLevel>();

export function ours(player: YTPlayer, change: { volume?: number; muted?: boolean }) {
  const level: YTLevel = ytLevels.get(player) || {};
  ytLevels.set(player, Object.assign(level, { at: performance.now(), asked: { ...level.asked, ...change } }));
}

export function playYouTubeWithSound(player: YTPlayer | null | undefined) {
  if (!player) return;
  mutedByUs.delete(player);
  if (player.getVolume?.() === 0) {
    ours(player, { volume: 50 });
    player.setVolume?.(50);
  }
  ours(player, { muted: false });
  player.unMute();
  player.playVideo();
}

export function installYoutubeControl() {
  document.addEventListener('reddit:route', clearDetachedFeedYouTube);

  window.addEventListener('popstate', clearDetachedFeedYouTube);

  document.addEventListener('rt-media-exclusive', (event) => {
    const path = event.composedPath();
    for (const [embed] of env.playingEmbeds) {
      if (!embed.isConnected) {
        env.playingEmbeds.delete(embed);
        continue;
      }
      if (path.includes(embed) || env.heldEmbed?.embed === embed) continue;
      try {
        const player = liveYouTubePlayer(embed),
          state = player?.getPlayerState?.();
        if (state === 1 || state === 3) player!.pauseVideo();
      } catch {}
    }
  });

  window.addEventListener('message', (event) => {
    if (
      !/^https:\/\/www\.youtube(?:-nocookie)?\.com$/.test(event.origin) ||
      typeof event.data !== 'string' ||
      !/"(?:volume|muted)"/.test(event.data)
    )
      return;
    let info: { volume?: number; muted?: boolean } | null | undefined;
    try {
      const data = JSON.parse(event.data);
      info = /^(?:infoDelivery|initialDelivery)$/.test(data?.event) ? data.info : null;
    } catch {}
    if (!info || typeof info !== 'object') return;
    for (const [embed] of env.playingEmbeds) {
      const player = liveYouTubePlayer(embed);
      let frame: HTMLIFrameElement | null | undefined;
      try {
        frame = player?.getIframe?.();
      } catch {}
      if (!frame || frame.contentWindow !== event.source) continue;
      const level: YTLevel = ytLevels.get(player!) || {};
      ytLevels.set(player!, level);
      const before = level.seen,
        seen = {
          volume: Number.isFinite(info.volume) ? info.volume : before?.volume,
          muted: typeof info.muted === 'boolean' ? info.muted : before?.muted
        };
      level.seen = seen;
      if (!before || (seen.volume === before.volume && seen.muted === before.muted)) return;
      // Ours only when every part that changed is what we asked for.
      const asked = level.asked || {},
        expected = (['volume', 'muted'] as const).every(
          (part) => seen[part] === before[part] || asked[part] === seen[part]
        );
      if (
        embed.dataset.rtEmbedPreview === 'on' ||
        restoringYouTube.has(embed) ||
        performance.now() - (level.at ?? -Infinity) < 700 ||
        (expected && performance.now() - level.at! < 3000)
      )
        return;
      level.asked = {};
      if (!Number.isFinite(seen.volume) || typeof seen.muted !== 'boolean') return;
      embed.dataset.rtLevel = JSON.stringify({
        volume: Math.max(0, Math.min(1, seen.volume! / 100)),
        muted: seen.muted
      });
      embed.dispatchEvent(new Event('rt-embed-level', { bubbles: true }));
      return;
    }
  });

  // A YouTube video the user starts with its own play button is followed too, so opening its post continues it.
  document.addEventListener(
    'click',
    (event) => {
      const embed = event.composedPath().find((node) => (node as RedditEmbed).matches?.(youTubeEmbed)) as
          | RedditEmbed
          | undefined,
        lite = liteOf(embed);
      if (embed) restoringYouTube.delete(embed);
      if (lite)
        setTimeout(() => {
          if (lite.classList.contains('lyt-activated'))
            Promise.resolve(lite.getYTPlayer!()).then(
              (player) => {
                if (player) {
                  followYouTube(embed!, player);
                  if (player.getPlayerState?.() === 1)
                    embed!.dispatchEvent(new Event('rt-embed-playing', { bubbles: true }));
                }
              },
              () => {}
            );
        }, 0);
    },
    true
  );

  document.addEventListener('rt-embed-preview', (event) => {
    const embed = event.target as RedditEmbed,
      lite = liteOf(embed);
    const level = Number(embed.dataset?.rtPreviewLevel);
    if (embed.dataset) delete embed.dataset.rtPreviewLevel;
    if (!lite) return;
    event.preventDefault();
    const restore = restoringYouTube.get(embed);
    restoringYouTube.delete(embed);
    const fresh = !lite.classList.contains('lyt-activated');
    const play = (player: YTPlayer | null | undefined) => {
      if (!player) return;
      if (fresh) mutedByUs.add(player);
      if (embed.dataset.rtEmbedPreview === 'on') {
        if (restore && restore.time > 0.25 && (player.getCurrentTime?.() || 0) < 0.5) {
          try {
            player.seekTo?.(restore.time, true);
          } catch {}
        }
        // Muted at the remembered level: whatever unmutes it later (YouTube's own button too) brings that level.
        const volume = level > 0 && level <= 1 ? Math.round(level * 100) : null;
        if (volume !== null && player.getVolume?.() !== volume) {
          ours(player, { volume });
          player.setVolume?.(volume);
        }
        muteYouTube(player);
        player.playVideo();
      }
      // Ready only after the preview ended: it must not play on by itself.
      else if (stoppedEarly.delete(embed)) restYouTube(player);
    };
    const player = liveYouTubePlayer(embed);
    stoppedEarly.delete(embed);
    if (player) play(player);
    else
      youTubePlayer(embed, {
        mute: '1',
        autoplay: '1',
        ...((restore?.time as number) > 0.25 ? { start: String(Math.floor(restore!.time)) } : {})
      }).then(play, () => {});
  });

  document.addEventListener('rt-embed-use-muted', (event) => {
    const embed = event.target as RedditEmbed;
    restoringYouTube.delete(embed);
    const play = (player: YTPlayer | null | undefined) => {
      if (embed.isConnected && embed.dataset.rtEmbedUsed === '1' && player) {
        // Handed over muted: its sound is the viewer's from here.
        mutedByUs.delete(player);
        if (player.getPlayerState?.() !== 1) {
          player.mute();
          player.playVideo();
        }
      }
    };
    const player = liveYouTubePlayer(embed);
    if (player) play(player);
    else {
      stoppedEarly.delete(embed);
      pendingYouTube
        .get(embed)
        ?.promise?.then(play)
        .catch(() => {});
    }
  });

  // Freeze YouTube on its current frame without altering sound or triggering a cover/auto-re-activation.
  document.addEventListener('rt-embed-pause', (event) => {
    const embed = event.target as RedditEmbed,
      lite = liteOf(embed);
    if (!embed?.matches?.(youTubeEmbed)) return;
    event.preventDefault();
    restoringYouTube.delete(embed);
    if (!detailEmbed(embed)) embed.hasActivatedYouTubePlayer = false;
    const player = liveYouTubePlayer(embed);
    if (player) {
      try {
        player.pauseVideo?.();
      } catch {}
      return;
    }
    if (pendingYouTube.has(embed)) stoppedEarly.add(embed);
    if (lite?.classList.contains('lyt-activated')) {
      try {
        embed.pauseYouTubePlayback?.();
      } catch {}
      Promise.resolve(lite.getYTPlayer?.()).then(
        (p) => {
          if (p) {
            followYouTube(embed, p);
            p.pauseVideo?.();
          }
        },
        () => {}
      );
    }
  });

  // End of a preview: pause where it is and restore sound for the user's own play button.
  document.addEventListener('rt-embed-stop', (event) => {
    const embed = event.target as RedditEmbed;
    restoringYouTube.delete(embed);
    if (!detailEmbed(embed) && embed?.matches?.(youTubeEmbed)) embed.hasActivatedYouTubePlayer = false;
    if (!liveYouTubePlayer(embed) && pendingYouTube.has(embed)) stoppedEarly.add(embed);
    youTubeCall(embed, restYouTube);
  });

  document.addEventListener('rt-embed-offscreen', (event) => {
    const embed = event.target as RedditEmbed;
    if (!detailEmbed(embed) || !embed.matches(youTubeEmbed)) return;
    const player = liveYouTubePlayer(embed);
    if (player) player.pauseVideo();
    else embed.pauseYouTubePlayback?.();
  });

  document.addEventListener('rt-embed-return', (event) => {
    if (detailEmbed(event.target)) youTubeCall(event.target, (player) => player.playVideo());
  });

  document.addEventListener('rt-embed-sound', (event) => {
    const embed = event.target as RedditEmbed,
      player = liveYouTubePlayer(embed);
    restoringYouTube.delete(embed);
    if (player) {
      try {
        playYouTubeWithSound(player);
      } catch {}
      return;
    }
    stoppedEarly.delete(embed);
    pendingYouTube
      .get(embed)
      ?.promise?.then((ready) => {
        if (embed.isConnected) playYouTubeWithSound(ready);
      })
      .catch(() => {});
  });
}
