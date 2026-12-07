/* Mini player dock for held media. */

import { playerFrame, restoreStyle, vimeoLite } from './embed-hold';
import { env } from './env';
import { route } from './page-reads';
import {
  coveredMedia,
  detailEmbed,
  moveEmbedFrame,
  movePlayer,
  preserveEmbedPlayback,
  videoPlayers
} from './video-hold';
import type { MiniMedia, RedditEmbed, RedditPlayer } from './types';
import { liteOf, youTubeCall } from './youtube-control';

export function exitMini(dismissed = false) {
  const current = env.miniMedia;
  if (!current) return;
  env.miniMedia = null;
  const {
    node,
    player,
    ifr,
    slot,
    dock,
    controller,
    restorePause,
    style,
    lite,
    vimeo,
    liteStyle,
    vimeoStyle,
    home,
    next
  } = current;
  if (dismissed) {
    if (player) {
      const v = player.shadowRoot?.querySelector<HTMLVideoElement>('video');
      if (v && !v.paused) v.pause();
    } else if (lite) youTubeCall(node, (p) => p.pauseVideo?.());
  }
  restorePause?.();
  if (player) {
    restoreStyle(player, style);
    if (slot?.isConnected) movePlayer(slot.parentNode!, player, slot);
    slot?.remove();
    controller?.endDomReparent?.();
  } else if (ifr) {
    restoreStyle(ifr, style);
    if (home?.isConnected) moveEmbedFrame(home, ifr, next?.parentNode === home ? next : null);
    if (lite) restoreStyle(lite, liteStyle);
    if (vimeo) restoreStyle(vimeo, vimeoStyle);
  }
  dock?.remove();
  if (dismissed) node?.dispatchEvent(new Event('rt-mini-dismissed', { bubbles: true }));
}

export function createMiniDock(node: HTMLElement, anchor: HTMLElement) {
  const narrow = (window.innerWidth || 800) < 500;
  const dock = document.createElement('div');
  dock.dataset.rtMiniDock = '';
  dock.setAttribute('role', 'region');
  dock.setAttribute('aria-label', 'Mini-player');
  Object.assign(dock.style, {
    position: 'fixed',
    right: narrow ? '12px' : '16px',
    bottom: '72px',
    zIndex: '9999',
    width: narrow ? '200px' : '320px',
    maxWidth: 'calc(100vw - 24px)',
    aspectRatio: '16 / 9',
    background: '#000',
    borderRadius: '12px',
    overflow: 'hidden',
    boxShadow: '0 8px 28px rgba(0,0,0,.45)',
    border: '1px solid rgba(255,255,255,.14)'
  });
  const bar = document.createElement('div');
  bar.dataset.rtMiniBar = '';
  Object.assign(bar.style, {
    position: 'absolute',
    top: '6px',
    right: '6px',
    zIndex: '10',
    display: 'flex',
    gap: '4px'
  });
  const btnStyle = {
    width: '28px',
    height: '28px',
    border: '0',
    borderRadius: '999px',
    background: 'rgba(0,0,0,.72)',
    color: '#fff',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0',
    font: '600 14px/1 system-ui,sans-serif'
  };
  const back = document.createElement('button');
  back.type = 'button';
  back.dataset.rtMiniBack = '';
  back.setAttribute('aria-label', 'Back to video');
  back.title = 'Back to video';
  back.textContent = '↑';
  Object.assign(back.style, btnStyle);
  back.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    const target = anchor?.isConnected ? anchor : node;
    exitMini(false);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.dataset.rtMiniClose = '';
  close.setAttribute('aria-label', 'Close mini-player');
  close.title = 'Close mini-player';
  close.textContent = '×';
  Object.assign(close.style, btnStyle);
  close.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    exitMini(true);
  });
  bar.append(back, close);
  dock.append(bar);
  document.body.append(dock);
  return dock;
}

export function installMiniPlayer() {
  document.addEventListener('rt-mini-enter', (event) => {
    const node = event.target as RedditPlayer & RedditEmbed,
      id = route()?.id;
    if (!id || env.miniMedia || env.heldVideo || env.heldEmbed || !document.body || coveredMedia(node))
      return;
    if (
      node.matches?.(videoPlayers) &&
      node.getAttribute('player-type') === 'post_detail_screen' &&
      node.getAttribute('post-id') === 't3_' + id &&
      !node.closest('shreddit-comment')
    ) {
      const video = node.shadowRoot?.querySelector<HTMLVideoElement>('video');
      if (!video || video.paused || video.ended) return;
      const box = node.getBoundingClientRect(),
        height = box.height || 300;
      const slot = document.createElement('div');
      slot.dataset.rtMiniSlot = '';
      slot.setAttribute('aria-hidden', 'true');
      slot.style.height = height + 'px';
      node.before(slot);
      const style = node.getAttribute('style');
      const controller = node.mediaFbpController;
      controller?.beginDomReparent?.();
      const dock = createMiniDock(node, slot);
      Object.assign(node.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
      movePlayer(dock, node);
      env.miniMedia = { node, player: node, slot, dock, controller, style };
      event.preventDefault();
      return;
    }
    if (detailEmbed(node) && typeof document.body.moveBefore === 'function') {
      const lite = liteOf(node),
        vimeo = lite ? null : vimeoLite(node),
        ifr = lite ? lite.querySelector<HTMLIFrameElement>('iframe') : playerFrame(node);
      if (!ifr) return;
      const style = ifr.getAttribute('style'),
        liteStyle = lite?.getAttribute('style') ?? null,
        vimeoStyle = vimeo?.getAttribute('style') ?? null;
      const home = ifr.parentNode,
        next = ifr.nextSibling;
      const dock = createMiniDock(node, node);
      const restorePause = preserveEmbedPlayback(node, true);
      moveEmbedFrame(dock, ifr);
      if (lite) lite.style.visibility = 'hidden';
      if (vimeo) vimeo.style.visibility = 'hidden';
      Object.assign(ifr.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
      env.miniMedia = {
        node,
        ifr,
        dock,
        restorePause,
        style,
        lite,
        vimeo,
        liteStyle,
        vimeoStyle,
        home,
        next
      };
      event.preventDefault();
    }
  });

  document.addEventListener('rt-mini-exit', () => exitMini(false));

  window.addEventListener('pagehide', () => exitMini(false));
}
