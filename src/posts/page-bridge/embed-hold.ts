/* Feed embed holding, release, snapshot, restore and volume events. */

import { env } from './env';
import { route } from './page-reads';
import { heldMuted, quietly } from './stream-quality';
import type { RedditEmbed, RedditPlayer, YTPlayer } from './types';
import {
  FLIGHT_MS,
  anchorOffset,
  cornerOf,
  coveredMedia,
  createStage,
  detailEmbed,
  flightOrigin,
  markMove,
  moveEmbedFrame,
  picture,
  preserveEmbedPlayback,
  roundClip,
  unclipDuringFlight,
  videoPlayers
} from './video-hold';
import {
  followYouTube,
  liteOf,
  liveYouTubePlayer,
  muteYouTube,
  mutedByUs,
  ours,
  playYouTubeWithSound,
  restoringYouTube,
  youTubeCall,
  youTubePlayer,
  ytLites,
  ytPlayers
} from './youtube-control';

// Move the browsing context itself, so providers can keep playing even after Reddit removes the feed.
// Other providers (Streamable, Twitch, Dailymotion, …): Reddit renders their oEmbed iframe directly in the embed.
export const rawFrame = (embed: RedditEmbed | null | undefined) => {
  const frame = embed?.shadowRoot?.querySelector?.<HTMLIFrameElement>('iframe');
  return frame && !frame.closest('lite-youtube,lite-vimeo') ? frame : null;
};

// Vimeo: Reddit's lite-vimeo makes its player inside its own shadow root once started.
export const vimeoLite = (embed: RedditEmbed | null | undefined) =>
  embed?.shadowRoot?.querySelector?.<HTMLElement>('lite-vimeo') || null;

export const playerFrame = (embed: RedditEmbed | null | undefined) =>
  rawFrame(embed) || vimeoLite(embed)?.shadowRoot?.querySelector?.<HTMLIFrameElement>('iframe') || null;

export function releaseEmbed() {
  const held = env.heldEmbed;
  if (!held) return;
  env.heldEmbed = null;
  markMove();
  held.restorePause();
  if (held.slot?.isConnected) {
    moveEmbedFrame(held.slot.parentNode!, held.ifr, held.slot);
    restoreStyle(held.ifr, held.style);
  } else if (held.home?.isConnected) {
    moveEmbedFrame(held.home, held.ifr, held.next?.parentNode === held.home ? held.next : null);
    restoreStyle(held.ifr, held.style);
  }
  held.slot?.remove();
  if (held.lite) restoreStyle(held.lite, held.liteStyle);
  if (held.vimeo) restoreStyle(held.vimeo, held.vimeoStyle);
  held.stage.remove();
}

export const restoreStyle = (node: Element, value: string | null | undefined) => {
  if (value === null) node.removeAttribute('style');
  else node.setAttribute('style', value!);
};

export function installEmbedHold() {
  document.addEventListener('rt-hold-feed-embed', (event) => {
    const embed = event.target as RedditEmbed,
      lite = liteOf(embed),
      vimeo = lite ? null : vimeoLite(embed),
      ifr = lite ? lite.querySelector<HTMLIFrameElement>('iframe') : playerFrame(embed),
      player = liveYouTubePlayer(embed);
    const id = embed.closest('shreddit-post')?.id;
    if (
      !id ||
      env.heldEmbed ||
      env.heldVideo ||
      !ifr ||
      (lite && !player) ||
      coveredMedia(embed) ||
      !document.body ||
      typeof document.body.moveBefore !== 'function'
    )
      return;
    const { left, top, width, height } = ifr.getBoundingClientRect();
    if (!width || !height) return;
    const rect = { left, top, width, height },
      corner = cornerOf(ifr);
    const style = ifr.getAttribute('style'),
      liteStyle = lite?.getAttribute('style') ?? null,
      vimeoStyle = vimeo?.getAttribute('style') ?? null,
      home = ifr.parentNode,
      next = ifr.nextSibling;
    let slot: HTMLElement | null = null;
    if (!lite && !vimeo) {
      slot = document.createElement('div');
      slot.setAttribute('aria-hidden', 'true');
      Object.assign(slot.style, { width: width + 'px', height: height + 'px', visibility: 'hidden' });
      ifr.before(slot);
    }
    const stage = createStage(rect, corner);
    moveEmbedFrame(stage, ifr);
    // The emptied card would show Reddit's thumbnail and play button wherever the feed moves meanwhile.
    if (lite) lite.style.visibility = 'hidden';
    if (vimeo) vimeo.style.visibility = 'hidden';
    Object.assign(ifr.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
    env.heldEmbed = {
      embed,
      lite,
      vimeo,
      ifr,
      player,
      stage,
      slot,
      style,
      liteStyle,
      vimeoStyle,
      home,
      next,
      restorePause: preserveEmbedPlayback(embed, true),
      rect,
      offset: anchorOffset(slot || lite || vimeo || embed, rect),
      corner,
      id,
      scrollY: window.scrollY || 0,
      pinned: false,
      concealed: false
    };
    markMove();
    event.preventDefault();
  });

  document.addEventListener('rt-place-held-embed', (event) => {
    const embed = event.target as RedditEmbed,
      id = route()?.id,
      held = env.heldEmbed;
    if (
      !held ||
      !id ||
      held.id !== 't3_' + id ||
      !detailEmbed(embed) ||
      embed === held.embed ||
      embed.closest('shreddit-post')?.id !== held.id ||
      !held.ifr.isConnected ||
      coveredMedia(embed)
    )
      return;
    const lite = held.lite ? liteOf(embed) : null,
      target = held.lite ? null : playerFrame(embed);
    // A post whose lite-vimeo has not made its player yet: the moving player covers it.
    const cover = !held.lite && !target ? vimeoLite(embed) : null;
    if (held.lite ? !lite : !(target || cover)) return;
    const targetSlot = (lite || target || cover)!,
      to = targetSlot.getBoundingClientRect();
    const hiddenByUs = 'rtIncoming' in embed.dataset;
    if (
      !to.width ||
      !to.height ||
      targetSlot.checkVisibility?.({ visibilityProperty: !hiddenByUs }) === false ||
      (hiddenByUs && embed.parentElement?.checkVisibility?.({ visibilityProperty: true }) === false)
    )
      return;
    const from = flightOrigin(held),
      landing = cornerOf(targetSlot);
    env.heldEmbed = null;
    markMove();
    held.restorePause();
    held.slot?.remove();
    if (held.vimeo) restoreStyle(held.vimeo, held.vimeoStyle);
    if (lite) {
      lite.classList.add('lyt-activated');
      embed.hasActivatedYouTubePlayer = true;
      lite.playerPromise = Promise.resolve(held.player);
      for (const old of lite.querySelectorAll('iframe')) old.remove();
      restoreStyle(held.ifr, held.style);
      moveEmbedFrame(lite, held.ifr);
      followYouTube(embed, held.player!);
      // The cached feed card gets a fresh, unplayed embed for Back.
      restoreStyle(held.lite!, held.liteStyle);
      held.lite!.classList.remove('lyt-activated');
      delete held.lite!.playerPromise;
      held.embed.hasActivatedYouTubePlayer = false;
      ytPlayers.delete(held.embed);
      ytLites.delete(held.embed);
    } else if (target) {
      // The post's own iframe of the same video gives way to the one already playing.
      for (const attr of ['class', 'style', 'width', 'height']) {
        if (target.hasAttribute(attr)) held.ifr.setAttribute(attr, target.getAttribute(attr)!);
        else held.ifr.removeAttribute(attr);
      }
      moveEmbedFrame(target.parentNode!, held.ifr, target);
      target.remove();
    } else {
      if (getComputedStyle(embed).position === 'static') embed.style.position = 'relative';
      cover!.style.visibility = 'hidden';
      Object.assign(held.ifr.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
      moveEmbedFrame(embed.shadowRoot!, held.ifr);
    }
    held.stage.remove();
    const box = held.ifr.getBoundingClientRect(),
      aspect = lite ? 16 / 9 : (from?.width || held.rect.width) / (from?.height || held.rect.height);
    if (
      from &&
      typeof held.ifr.animate === 'function' &&
      box.width &&
      box.height &&
      !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      // One scale from YouTube's 16:9 picture to picture, clipped to the card's box at the start, as for videos.
      const a = picture(from, aspect),
        b = picture(box, aspect),
        scale = a.width / b.width;
      const x = from.left + from.width / 2 - box.left - box.width / 2,
        y = from.top + from.height / 2 - box.top - box.height / 2;
      if (Math.abs(x) >= 1 || Math.abs(y) >= 1 || Math.abs(scale - 1) >= 0.01) {
        const restoreClip = unclipDuringFlight(held.ifr, box);
        const timing = { duration: FLIGHT_MS, easing: 'cubic-bezier(.2,.8,.2,1)' };
        const insetX = Math.max(0, (box.width - from.width / scale) / 2),
          insetY = Math.max(0, (box.height - from.height / scale) / 2);
        const motion = held.ifr.animate(
          [{ transform: `translate(${x}px,${y}px) scale(${scale})` }, { transform: 'none' }],
          timing
        );
        held.ifr.animate(
          [
            { clipPath: roundClip(insetY, insetX, held.corner, scale) },
            { clipPath: roundClip(0, 0, landing) }
          ],
          timing
        );
        Promise.resolve(motion.finished).then(restoreClip, restoreClip);
      }
    }
    event.preventDefault();
  });

  document.addEventListener('rt-release-feed-embed', releaseEmbed);

  // Synchronous read for the content script: whether it plays, where, and with sound.
  document.addEventListener('rt-embed-snapshot', (event) => {
    const embed = event.target as RedditEmbed,
      player = liveYouTubePlayer(embed);
    delete embed.dataset.rtEmbedState;
    delete embed.dataset.rtEmbedTime;
    delete embed.dataset.rtEmbedMuted;
    try {
      if (!player?.getPlayerState) return;
      // During YouTube's pre-roll ad the state stays "unstarted" (-1) while the ad's own clock runs: the video
      // itself starts from 0.
      const state = player.getPlayerState(),
        time = player.getCurrentTime(),
        ad = state === -1 && time > 0;
      embed.dataset.rtEmbedState = state === 1 || state === 3 || ad ? 'playing' : 'paused';
      embed.dataset.rtEmbedTime = String(ad ? 0 : time);
      embed.dataset.rtEmbedMuted = String(player.isMuted());
    } catch {}
  });

  // Restore a feed or post YouTube embed on Back (data-rt-start, data-rt-muted, data-rt-paused) without unmuted bursts.
  document.addEventListener('rt-embed-restore', (event) => {
    const embed = event.target as RedditEmbed,
      start = Number(embed.dataset.rtStart),
      muted = embed.dataset.rtMuted !== 'false',
      paused = embed.dataset.rtPaused !== 'false';
    delete embed.dataset.rtStart;
    delete embed.dataset.rtMuted;
    delete embed.dataset.rtPaused;
    if (!liteOf(embed) || coveredMedia(embed) || !Number.isFinite(start) || start < 0) return;
    event.preventDefault();
    const token = { time: start, paused, muted: paused || muted, until: performance.now() + 4500 };
    if (paused) restoringYouTube.set(embed, token);
    else restoringYouTube.delete(embed);
    const apply = (player: YTPlayer | null | undefined) => {
      if (!player || !embed.isConnected) return;
      if (paused && restoringYouTube.get(embed) !== token) return;
      try {
        if (paused) {
          if (token.muted) muteYouTube(player);
          if (Math.abs((player.getCurrentTime?.() || 0) - start) > 0.35) player.seekTo?.(start, true);
          player.pauseVideo?.();
          if (!detailEmbed(embed)) embed.hasActivatedYouTubePlayer = false;
        } else {
          player.seekTo?.(start, true);
          if (muted) {
            muteYouTube(player);
            player.playVideo?.();
          } else playYouTubeWithSound(player);
        }
      } catch {}
    };
    const existing = liveYouTubePlayer(embed);
    if (existing) {
      apply(existing);
      return;
    }
    youTubePlayer(embed, {
      start: String(Math.floor(start)),
      autoplay: paused ? '0' : '1',
      ...(paused || muted ? { mute: '1' } : {})
    }).then(apply, () => {});
  });

  // The post's own embed continues where the feed's was (data-rt-start, data-rt-muted).
  document.addEventListener('rt-embed-continue', (event) => {
    const embed = event.target as RedditEmbed,
      start = Number(embed.dataset.rtStart),
      muted = embed.dataset.rtMuted === 'true',
      id = route()?.id;
    if (!liteOf(embed) || !id || !detailEmbed(embed) || coveredMedia(embed) || !(start >= 0)) return;
    event.preventDefault();
    restoringYouTube.delete(embed);
    youTubePlayer(embed, { start: String(Math.floor(start)), ...(muted ? { mute: '1' } : {}) }).then(
      (player) => {
        if (!player) return;
        player.seekTo(start, true);
        if (muted) muteYouTube(player);
        else {
          playYouTubeWithSound(player);
          return;
        }
        player.playVideo();
      },
      () => {}
    );
  });

  // Sound for a preview that plays for real goes through Reddit's own volume state, which every player follows.
  document.addEventListener('rt-video-sound', (event) => {
    const player = event.target as RedditPlayer,
      video = player.shadowRoot?.querySelector?.<HTMLVideoElement>('video'),
      volume = player.volumeController;
    if (
      !player.matches?.(videoPlayers) ||
      !video ||
      player.forceMuted ||
      typeof volume?.setVolume !== 'function'
    )
      return;
    volume.setVolume(Math.sqrt(video.volume > 0 ? video.volume : 0.25));
  });

  // Remember volume: the level only. Reddit's setVolume also unmutes (muted = !volume) and saves that as the reader's
  // sound preference, so every idle feed player showed sound on until a preview muted it again (measured 2026-12-03).
  // The volume is set out of Reddit's volume sync, the mute is left as it is, and Reddit's saved level follows with
  // its own muted choice kept.
  document.addEventListener('rt-video-volume', (event) => {
    const player = event.target as RedditPlayer,
      video = player.shadowRoot?.querySelector?.<HTMLVideoElement>('video');
    const raw = player.dataset?.rtTargetVolume;
    if (player.dataset) delete player.dataset.rtTargetVolume;
    const target = Number(raw);
    if (!player.matches?.(videoPlayers) || !video || !(target > 0 && target <= 1)) return;
    const held = heldMuted.get(player);
    if (held) held.level = target;
    const muted = video.muted;
    if (video.volume !== target)
      quietly(player, () => {
        video.volume = target;
        if (video.muted !== muted) video.muted = muted;
      });
    try {
      const key = '@reddit/shreddit-player-media-volume',
        saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (saved?.volume !== target)
        localStorage.setItem(key, JSON.stringify({ volume: target, muted: saved?.muted === true }));
    } catch {}
  });

  document.addEventListener('rt-embed-volume', (event) => {
    const embed = event.target as RedditEmbed,
      target = Number(embed.dataset?.rtTargetVolume),
      mute = embed.dataset?.rtTargetMuted === 'true';
    if (embed.dataset) {
      delete embed.dataset.rtTargetVolume;
      delete embed.dataset.rtTargetMuted;
    }
    youTubeCall(embed, (player) => {
      // Never 0: silence is the player's own mute (M6, L3).
      if (target > 0 && target <= 1) {
        const volume = Math.round(target * 100);
        ours(player, { volume });
        player.setVolume?.(volume);
      }
      if (mute) {
        mutedByUs.delete(player);
        ours(player, { muted: true });
        player.mute();
      }
    });
  });
}
