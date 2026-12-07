/* Runs in allowlisted player frames' own page context (Direct embed controls): while the Reddit page asks to block
   embed links (html[data-rt-block-links], set by embed-player.js), the player cannot open its own site in a new tab. */
interface YouTubePlayerElement extends HTMLElement {
  mute?(): void;
  unMute?(): void;
  isMuted?(): boolean;
  getVolume?(): number;
  setVolume?(level: number): void;
}

(() => {
  'use strict';
  const ancestors = location.ancestorOrigins;
  const topOrigin = ancestors?.length ? ancestors[ancestors.length - 1] : '';
  if (
    window.parent === window ||
    (topOrigin && !/^https:\/\/(?:(?:www|new|sh)\.)?reddit\.com$/.test(topOrigin))
  )
    return;
  const open = window.open;
  window.open = function (this: Window, ...args: Parameters<typeof open>) {
    if (document.documentElement.hasAttribute('data-rt-block-links')) return null;
    return open.apply(this, args);
  };
  // YouTube keeps mute and volume itself, apart from its <video>: only its own commands keep the two the same, so
  // embed-player.js asks here and never sets the element (docs/video-control-spec.md, M1–M8). Cancelled means done.
  document.addEventListener('rt-player-own', (event) => {
    const player = document.getElementById('movie_player') as YouTubePlayerElement | null,
      video = document.querySelector('video');
    if (
      typeof player?.mute !== 'function' ||
      typeof player.unMute !== 'function' ||
      typeof player.isMuted !== 'function'
    )
      return;
    const [method, value] = String((event as CustomEvent<unknown>).detail).split(' '),
      number = Number(value);
    try {
      if (method === 'mute') {
        if (!player.isMuted() || (video && !video.muted)) player.mute();
      } else if (method === 'unmute') {
        // Out of step (muted element, unmuted player): its unmute alone would change nothing.
        if (!player.isMuted() && video?.muted) player.mute();
        if (player.getVolume?.() === 0) player.setVolume?.(number > 0 ? Math.round(number * 100) : 50);
        if (player.isMuted()) player.unMute();
      } else if (method === 'level')
        document.documentElement.dataset.rtOwnLevel = JSON.stringify({
          volume: player.getVolume!() / 100,
          muted: player.isMuted()
        });
      else if (method === 'volume') {
        if (!(number > 0) || number > 1) return;
        player.setVolume?.(Math.round(number * 100));
      } else return;
      event.preventDefault();
    } catch {
      /* Not ready: asked again. */
    }
  });
})();
