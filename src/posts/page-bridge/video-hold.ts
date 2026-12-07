/* Feed video and embed holding stage: flight, placement and media events. */

import { env } from './env';
import { route } from './page-reads';
import type {
  Box,
  HeldEmbed,
  HeldVideo,
  MediaController,
  RedditEmbed,
  RedditPartial,
  RedditPlayer,
  Size
} from './types';
import {
  liteOf,
  pendingYouTube,
  restoringYouTube,
  youTubeEmbed,
  ytLites,
  ytPlayers
} from './youtube-control';

export const videoPlayers = 'shreddit-player,shreddit-player-2';

export const FLIGHT_MS = 220;

export const coveredMedia = (node: Element) => node.closest('shreddit-blurred-container[blurred]');

let heldLayout: ResizeObserver | null = null;

// While a video or YouTube player waits at its card and moves into its post, the page says so, so that nothing
// hides the outgoing feed behind it (a filtered feed otherwise conceals itself during post navigation).
// Reddit adds 8–16 px above the card about 100 ms after the click, and scroll anchoring keeps the card still by
// scrolling the page; the stage, in document coordinates, rose with the scroll until the post swap (measured in Brave
// 2026-12-08). Layout changes re-glue it to its card in the same frame; scroll events cover the rest.
export const markMove = () => {
  const held = Boolean(env.heldVideo || env.heldEmbed);
  document.documentElement.toggleAttribute('data-rt-media-moving', held);
  if (held && !heldLayout && typeof ResizeObserver === 'function' && document.body) {
    heldLayout = new ResizeObserver(syncHeldStage);
    heldLayout.observe(document.body);
  } else if (!held && heldLayout) {
    heldLayout.disconnect();
    heldLayout = null;
  }
};

export function movePlayer(parent: ParentNode, player: Node, before: Node | null = null) {
  if (parent.moveBefore) parent.moveBefore(player, before);
  else parent.insertBefore(player, before);
}

export function moveEmbedFrame(parent: ParentNode, frame: HTMLElement, before: Node | null = null) {
  // Chromium can keep the old iframe layout after a state-preserving move between shadow roots.
  // Clear that layout before moving so the same browsing context paints in the destination slot.
  const style = frame.getAttribute('style');
  frame.style.setProperty('display', 'none', 'important');
  frame.getBoundingClientRect();
  try {
    movePlayer(parent, frame, before);
  } finally {
    if (style === null) frame.removeAttribute('style');
    else frame.setAttribute('style', style);
  }
}

// Stage held media in document coordinates (position: absolute) so scrolling stays 100 % free and the compositor
// scrolls the stage in pixel lockstep with its feed card. When Reddit hides the feed or resets scrollY for the post
// swap, pin the stage to its last on-screen viewport rect until placement; user scrolling while pinned conceals it
// (never floating as a detached overlay, never pausing playback).
export const onScreen = (box: Box | null | undefined) =>
  Boolean(
    box && box.width && box.height && box.top + box.height > 0 && box.top < (window.innerHeight || 800)
  );

export function createStage(rect: Box, corner: number) {
  const stage = document.createElement('div');
  stage.setAttribute('aria-hidden', 'true');
  const sx = window.scrollX || 0,
    sy = window.scrollY || 0;
  const bodyPos = getComputedStyle(document.body).position;
  const origin =
    bodyPos && bodyPos !== 'static' ? document.body.getBoundingClientRect() : { left: -sx, top: -sy };
  Object.assign(stage.style, {
    position: 'absolute',
    zIndex: '3',
    pointerEvents: 'none',
    overflow: 'hidden',
    left: rect.left - origin.left + 'px',
    top: rect.top - origin.top + 'px',
    width: rect.width + 'px',
    height: rect.height + 'px',
    borderRadius: corner + 'px'
  });
  document.body.append(stage);
  return stage;
}

export const anchorOf = (held: HeldVideo | HeldEmbed) => held.slot || held.lite || held.vimeo || held.embed;

export function anchorOffset(anchor: Element | null | undefined, rect: Box) {
  const box = anchor?.getBoundingClientRect();
  return box?.width && box.height
    ? { left: rect.left - box.left, top: rect.top - box.top }
    : { left: 0, top: 0 };
}

// Move the document-anchored stage so its viewport box starts at (left, top), keeping its size.
function followAnchor(stage: HTMLElement, left: number, top: number) {
  const live = stage.getBoundingClientRect();
  if (!live.width || !live.height) return;
  const dx = left - live.left,
    dy = top - live.top;
  if (Math.abs(dx) >= 0.5) stage.style.left = (parseFloat(stage.style.left) || 0) + dx + 'px';
  if (Math.abs(dy) >= 0.5) stage.style.top = (parseFloat(stage.style.top) || 0) + dy + 'px';
}

export const noteUserScroll = () => {
  if (env.heldVideo || env.heldEmbed) env.userScrollAt = performance.now();
};

export function concealHeldMedia() {
  const held = env.heldVideo || env.heldEmbed;
  if (!held) return;
  held.concealed = true;
  held.stage.style.visibility = 'hidden';
}

export function pinStage(held: HeldVideo | HeldEmbed) {
  if (held.pinned || held.concealed) return;
  held.pinned = true;
  if (!onScreen(held.rect)) {
    concealHeldMedia();
    return;
  }
  Object.assign(held.stage.style, {
    position: 'fixed',
    left: held.rect.left + 'px',
    top: held.rect.top + 'px',
    width: held.rect.width + 'px',
    height: held.rect.height + 'px'
  });
}

export function syncHeldStage() {
  const held = env.heldVideo || env.heldEmbed;
  if (!held || held.concealed) return;
  const recentUser = performance.now() - env.userScrollAt < 160;
  if (held.pinned) {
    if (recentUser) concealHeldMedia();
    return;
  }
  const anchor = anchorOf(held);
  const box = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
  const visible = Boolean(box && box.width && box.height);
  if (!visible || (route()?.id && (window.scrollY || 0) === 0 && !recentUser && held.scrollY > 0)) {
    pinStage(held);
    return;
  }
  held.scrollY = window.scrollY || 0;
  const left = box!.left + held.offset.left,
    top = box!.top + held.offset.top;
  followAnchor(held.stage, left, top);
  held.rect = { left, top, width: held.rect.width, height: held.rect.height };
}

export function flightOrigin(held: HeldVideo | HeldEmbed) {
  if (held.concealed) return null;
  let from: Box = held.rect;
  if (!held.pinned) {
    const live = held.stage.getBoundingClientRect();
    if (live.width && live.height)
      from = { left: live.left, top: live.top, width: live.width, height: live.height };
  }
  return onScreen(from) ? from : null;
}

export function unclipDuringFlight(node: HTMLElement, box: Size) {
  const saved: Array<[HTMLElement, string, string, string]> = [];
  const save = (el: HTMLElement, prop: string, val: string) => {
    saved.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    el.style.setProperty(prop, val);
  };
  if (getComputedStyle(node).position === 'static') save(node, 'position', 'relative');
  save(node, 'z-index', '3');
  for (
    let el: HTMLElement | null | undefined =
        node.parentElement ||
        ((node.getRootNode?.() as ShadowRoot | undefined)?.host as HTMLElement | undefined),
      depth = 0;
    el?.nodeType === 1 && depth < 8;
    depth++
  ) {
    if (el.matches('shreddit-post')) break;
    const style = getComputedStyle(el);
    if (/hidden|clip/.test(style.overflow + ' ' + style.overflowX + ' ' + style.overflowY)) {
      const b = el.getBoundingClientRect();
      if (
        !b.width ||
        !b.height ||
        (Math.abs(b.width - box.width) <= 4 && Math.abs(b.height - box.height) <= 4)
      )
        save(el, 'overflow', 'visible');
    }
    el =
      el.parentElement ||
      ((el.getRootNode?.() as ShadowRoot | undefined)?.host as HTMLElement | undefined) ||
      null;
  }
  return () => {
    for (const [el, prop, val, prio] of saved) {
      if (val) el.style.setProperty(prop, val, prio);
      else el.style.removeProperty(prop);
    }
  };
}

// The move is over: video-control starts watching visibility again.
export function landed(player: HTMLElement) {
  player.removeAttribute('data-rt-video-flying');
  player.dispatchEvent(new Event('rt-video-placed'));
}

export function releaseVideo() {
  if (!env.heldVideo) return;
  const { player, slot, stage, controller, restorePause } = env.heldVideo;
  env.heldVideo = null;
  markMove();
  restorePause();
  if (slot.isConnected) movePlayer(slot.parentNode!, player, slot);
  slot.remove();
  controller.endDomReparent();
  stage.remove();
}

// Reddit rounds a media box's corners on the element that clips it: the player itself or a wrapper of the same size
// (read from its computed style, not assumed). The moving player keeps the feed's corners and lands with the post's.
export function cornerOf(node: HTMLElement) {
  const box = node.getBoundingClientRect();
  for (let el: HTMLElement | null = node, depth = 0; el?.nodeType === 1 && depth < 8; depth++) {
    if (el.matches('shreddit-post')) break;
    const style = getComputedStyle(el),
      radius = parseFloat(style.borderTopLeftRadius) || 0;
    if (radius > 0 && (el === node || /hidden|clip/.test(style.overflow + ' ' + style.overflowX))) {
      const b = el.getBoundingClientRect();
      if (Math.abs(b.width - box.width) <= 2 && Math.abs(b.height - box.height) <= 2) return radius;
    }
    el =
      el.parentElement ||
      ((el.getRootNode?.() as ShadowRoot | undefined)?.host as HTMLElement | undefined) ||
      null;
  }
  return 0;
}

// A clip in the moving element's own (unscaled) units: shown at `scale`, its corners look `radius` px round.
export const roundClip = (insetY: number, insetX: number, radius: number, scale = 1) =>
  `inset(${insetY}px ${insetX}px${radius > 0 ? ` round ${radius / scale}px` : ''})`;

// The picture inside a box (Reddit's video is object-fit: contain).
export function picture(box: Size, aspect: number): Size {
  if (!(aspect > 0)) return box;
  const width = Math.min(box.width, box.height * aspect),
    height = width / aspect;
  return { width, height };
}

// Shared-element move: the held player takes Reddit's detail slot at once, then its picture travels from where it
// was in the feed card to the slot (220 ms, ease-out). Transform runs on the compositor, so Reddit rendering the post
// cannot stall it; one uniform scale keeps the picture undistorted, and a clip shows only the feed card's box at the
// start. No clamps; reduced motion skips it.
// Reddit's reparent window stays open until the move ends: its autoplay observer otherwise pauses the player while
// the moving picture is partly outside the viewport (measured 2026-11-19).
export function moveIntoSlot(
  player: RedditPlayer,
  from: Box | null,
  controller: MediaController,
  corners: { from?: number; to?: number } = {}
) {
  const video = player.shadowRoot?.querySelector<HTMLVideoElement>('video'),
    to = player.getBoundingClientRect(),
    end = () => controller.endDomReparent();
  if (
    !from ||
    typeof player.animate !== 'function' ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    !to.width ||
    !to.height
  ) {
    end();
    return;
  }
  const aspect = (video?.videoWidth as number) / (video?.videoHeight as number),
    a = picture(from, aspect),
    b = picture(to, aspect);
  const scale = aspect > 0 ? a.width / b.width : Math.min(from.width / to.width, from.height / to.height);
  const x = from.left + from.width / 2 - to.left - to.width / 2,
    y = from.top + from.height / 2 - to.top - to.height / 2;
  if (Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(scale - 1) < 0.01) {
    end();
    return;
  }
  const insetX = Math.max(0, (to.width - from.width / scale) / 2),
    insetY = Math.max(0, (to.height - from.height / scale) / 2);
  const timing = { duration: FLIGHT_MS, easing: 'cubic-bezier(.2,.8,.2,1)' };
  const restoreClip = unclipDuringFlight(player, to);
  player.setAttribute('data-rt-video-flying', '');
  const motion = player.animate(
    [{ transform: `translate(${x}px,${y}px) scale(${scale})` }, { transform: 'none' }],
    timing
  );
  motion.id = 'rt-video-placement';
  player.animate(
    [
      { clipPath: roundClip(insetY, insetX, corners.from!, scale) },
      { clipPath: roundClip(0, 0, corners.to!) }
    ],
    timing
  );
  const done = () => {
    restoreClip();
    end();
    landed(player);
  };
  Promise.resolve(motion.finished).then(done, done);
}

// The Media viewer advances the visible search's own continuation while its modal covers the page.
export const mediaContinuations = new WeakSet<RedditPartial>();

export const viewportOverrides = new WeakMap<Element, () => void>();

export const detailEmbed = (node: EventTarget | null) => {
  const id = route()?.id;
  return (
    id &&
    (node as Element).matches?.('shreddit-embed') &&
    (node as Element).closest('shreddit-post')?.id === 't3_' + id &&
    !(node as Element).closest('shreddit-feed,shreddit-comment')
  );
};

// Raw feed embeds use Reddit's loader at the viewport edge only when embed overrides are active.
export function clearFeedYouTubeActivation(embed: RedditEmbed | null | undefined) {
  if (
    !embed?.matches?.(youTubeEmbed) ||
    detailEmbed(embed) ||
    env.heldEmbed?.embed === embed ||
    env.miniMedia?.node === embed
  )
    return;
  embed.hasActivatedYouTubePlayer = false;
  ytPlayers.delete(embed);
  ytLites.delete(embed);
  pendingYouTube.delete(embed);
  restoringYouTube.delete(embed);
}

export function limitFeedEmbedLoad() {
  // The element's prototype is untyped in lib.dom; these are the members of Reddit's embed that are patched.
  const proto: RedditEmbed | undefined = customElements.get('shreddit-embed')?.prototype,
    setup = proto?.setupLoadObserver;
  if (typeof setup === 'function' && typeof IntersectionObserver === 'function' && !proto!.__rtSetupWrapped) {
    proto!.__rtSetupWrapped = true;
    proto!.setupLoadObserver = function (this: RedditEmbed, ...args: unknown[]) {
      if (
        this.matches?.(youTubeEmbed) &&
        !detailEmbed(this) &&
        !liteOf(this)?.classList.contains('lyt-activated')
      ) {
        clearFeedYouTubeActivation(this);
      }
      const provider = this.getAttribute('providername') || '';
      if (
        !document.documentElement?.hasAttribute('data-rt-embed-override') ||
        detailEmbed(this) ||
        !this.closest('shreddit-post[id]') ||
        /^(?:YouTube|Vimeo|TikTok)$/i.test(provider) ||
        typeof this.loadObserverIntersectionCallback !== 'function'
      )
        return setup.apply(this, args);
      this.loadObserver?.disconnect();
      this.loadObserver = new IntersectionObserver(this.loadObserverIntersectionCallback, {
        rootMargin: '0px'
      });
      this.loadObserver.observe(this);
    };
  }
  const pause = proto?.pausePlayback;
  if (typeof pause === 'function' && !proto!.__rtPauseWrapped) {
    proto!.__rtPauseWrapped = true;
    proto!.pausePlayback = function (this: RedditEmbed, ...args: unknown[]) {
      if (!this.isConnected) clearFeedYouTubeActivation(this);
      return pause.apply(this, args);
    };
  }
}

export function preserveEmbedPlayback(node: RedditEmbed, allowBackgroundPause = false) {
  if (typeof node.pausePlayback !== 'function') return () => {};
  const previous = node.pausePlayback,
    own = Object.hasOwn(node, 'pausePlayback');
  const skip = function (this: RedditEmbed, ...args: unknown[]) {
    if (allowBackgroundPause && document.hidden) return previous.apply(this, args);
  };
  node.pausePlayback = skip;
  return () => {
    if (node.pausePlayback === skip) {
      if (own) node.pausePlayback = previous;
      else delete node.pausePlayback;
    }
  };
}

export function installVideoHold() {
  for (const type of ['wheel', 'touchmove', 'pointerdown'])
    addEventListener(type, noteUserScroll, { capture: true, passive: true });

  addEventListener(
    'keydown',
    (event) => {
      if (
        (env.heldVideo || env.heldEmbed) &&
        [
          ' ',
          'PageDown',
          'PageUp',
          'Home',
          'End',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight'
        ].includes(event.key)
      )
        noteUserScroll();
    },
    { capture: true, passive: true }
  );

  addEventListener('scroll', syncHeldStage, { capture: true, passive: true });

  document.addEventListener('rt-conceal-held-media', concealHeldMedia);

  document.addEventListener('rt-hold-feed-video', (event) => {
    const player = event.target as RedditPlayer,
      id = player.getAttribute?.('post-id'),
      controller = player.mediaFbpController;
    const video = player.shadowRoot?.querySelector<HTMLVideoElement>('video');
    if (
      env.heldVideo ||
      !player.matches?.(videoPlayers) ||
      player.getAttribute('player-type') !== 'in_feed_player' ||
      !id ||
      player.closest('shreddit-post')?.id !== id ||
      !video ||
      video.paused ||
      video.ended ||
      typeof controller?.beginDomReparent !== 'function' ||
      typeof controller.endDomReparent !== 'function' ||
      controller.shouldPreserveMedia?.() ||
      typeof player.pause !== 'function' ||
      coveredMedia(player)
    )
      return;
    const { left, top, width, height } = player.getBoundingClientRect();
    if (!width || !height || !document.body || env.heldEmbed) return;
    // The feed stays on screen as Reddit leaves it; the video stays glued to its card in document coordinates so
    // scrolling remains 100 % free until the post is laid out.
    const rect = { left, top, width, height },
      corner = cornerOf(player);
    const slot = document.createElement('div');
    slot.setAttribute('aria-hidden', 'true');
    slot.style.height = height + 'px';
    player.before(slot);
    const stage = createStage(rect, corner);
    const pause = player.pause,
      ownPause = Object.hasOwn(player, 'pause');
    function preserveNavigation(this: RedditPlayer, reason?: string, ...args: unknown[]) {
      // Reddit calls the background pause for both route changes and actual tab visibility.
      if (reason === 'background' && document.visibilityState === 'visible') return;
      return pause.call(this, reason, ...args);
    }
    player.pause = preserveNavigation;
    const restorePause = () => {
      if (player.pause !== preserveNavigation) return;
      if (ownPause) player.pause = pause;
      else delete player.pause;
    };
    controller.beginDomReparent();
    movePlayer(stage, player);
    env.heldVideo = {
      player,
      id,
      slot,
      stage,
      controller,
      restorePause,
      rect,
      offset: anchorOffset(slot, rect),
      corner,
      scrollY: window.scrollY || 0,
      pinned: false,
      concealed: false
    };
    markMove();
    event.preventDefault();
  });

  document.addEventListener('rt-place-held-video', (event) => {
    const detail = event.target as RedditPlayer,
      id = route()?.id;
    if (
      !env.heldVideo ||
      !id ||
      env.heldVideo.id !== 't3_' + id ||
      !detail.matches?.(videoPlayers) ||
      detail.getAttribute('player-type') !== 'post_detail_screen' ||
      detail.getAttribute('post-id') !== env.heldVideo.id ||
      detail.closest('shreddit-post')?.id !== env.heldVideo.id ||
      detail.closest('shreddit-comment') ||
      detail.localName !== env.heldVideo.player.localName ||
      !env.heldVideo.player.isConnected ||
      coveredMedia(detail) ||
      detail.checkVisibility?.({ visibilityProperty: true }) === false
    )
      return;
    const held = env.heldVideo,
      from = flightOrigin(held),
      { player, slot, stage, controller, restorePause, corner } = held,
      landing = cornerOf(detail);
    env.heldVideo = null;
    markMove();
    // A post player re-applies Reddit's session sound state when the move ends (and mutes autoplay without one); a
    // video playing with sound keeps it.
    const video = player.shadowRoot?.querySelector<HTMLVideoElement>('video');
    if (video && !video.muted && video.volume > 0 && !player.forceMuted)
      player.volumeController?.setVolume?.(Math.sqrt(video.volume));
    // Keep a fresh feed player in Reddit's cached card for Back navigation.
    slot.replaceWith(player.cloneNode(true));
    for (const name of [
      'class',
      'style',
      'slot',
      'player-type',
      'data-post-click-location',
      'priority',
      'is-mobile',
      'hide-autoplay-toggle'
    ]) {
      const value = detail.getAttribute(name);
      if (value === null) player.removeAttribute(name);
      else if (player.getAttribute(name) !== value) player.setAttribute(name, value);
    }
    movePlayer(detail.parentNode!, player, detail);
    detail.remove();
    restorePause();
    stage.remove();
    moveIntoSlot(player, from, controller, { from: corner, to: landing });
    event.preventDefault();
  });

  // Our plays go through Reddit's player, which keeps its controls, poster and session in step with the video.
  document.addEventListener('rt-play-video', (event) => {
    const player = event.target as RedditPlayer;
    if (
      !player.matches?.(videoPlayers) ||
      typeof player.play !== 'function' ||
      !player.mediaActionsController
    )
      return;
    // Reddit's play() refuses (pauses) until its own visibility observer has seen the player; play directly then.
    if (player.mediaVisibilityController?.isVideoInView?.() === false && !player.playOutOfViewport) return;
    event.preventDefault();
    Promise.resolve(player.play()).catch(() => {});
  });

  // Assign the fallback frame URL with Reddit's page origin so Firefox can make the ordinary anonymous CORS request.
  document.addEventListener('rt-load-frame-source', (event) => {
    const video = event.target as HTMLVideoElement;
    if (!video.matches?.('video[hidden][data-rt-frame-source]') || video.crossOrigin !== 'anonymous') return;
    video.src = video.dataset.rtFrameSource!;
    event.preventDefault();
  });

  document.addEventListener('rt-load-media-page', (event) => {
    const partial = event.target as RedditPartial;
    if (
      !document.documentElement.hasAttribute('data-rt-vs-viewer') ||
      !partial?.isConnected ||
      !partial.matches?.('main faceplate-partial[loading="lazy"][src]') ||
      typeof partial.loadContent !== 'function'
    )
      return;
    let previous = partial.previousElementSibling;
    while (previous?.matches('faceplate-loader, script, style')) previous = previous.previousElementSibling;
    if (!previous?.matches('search-media-feed')) return;
    let url: URL;
    try {
      url = new URL(partial.getAttribute('src')!, location.href);
    } catch {
      return;
    }
    if (
      url.origin !== location.origin ||
      url.pathname !== '/svc/shreddit/search/' ||
      url.searchParams.get('type') !== 'media' ||
      !url.searchParams.has('cursor')
    )
      return;
    event.preventDefault();
    if (partial.isLoading || mediaContinuations.has(partial)) return;
    mediaContinuations.add(partial);
    Promise.resolve()
      .then(() => partial.isConnected && partial.loadContent!())
      .catch(() => {})
      .finally(() => mediaContinuations.delete(partial));
  });

  if (customElements.get('shreddit-embed')) limitFeedEmbedLoad();
  else customElements.whenDefined('shreddit-embed').then(limitFeedEmbedLoad);

  // Let the content script apply the reader's full-offscreen policy before native visibility pauses the same player.
  document.addEventListener('rt-manage-media-viewport', (event) => {
    const node = event.target as RedditPlayer & RedditEmbed;
    if (viewportOverrides.has(node)) {
      event.preventDefault();
      return;
    }
    if (detailEmbed(node) && typeof node.pausePlayback === 'function') {
      viewportOverrides.set(node, preserveEmbedPlayback(node));
    } else {
      const id = route()?.id,
        comment = node.closest?.('shreddit-comment');
      if (
        !id ||
        !node.matches?.(videoPlayers) ||
        typeof node.playOutOfViewport !== 'boolean' ||
        (comment
          ? comment.getAttribute('postid') !== 't3_' + id
          : node.getAttribute('player-type') !== 'post_detail_screen' ||
            node.getAttribute('post-id') !== 't3_' + id)
      )
        return;
      const old = node.playOutOfViewport;
      node.playOutOfViewport = true;
      viewportOverrides.set(node, () => {
        node.playOutOfViewport = old;
      });
    }
    event.preventDefault();
  });

  document.addEventListener('rt-restore-media-viewport', (event) => {
    const node = event.target as Element,
      restore = viewportOverrides.get(node);
    restore?.();
    viewportOverrides.delete(node);
  });
}
