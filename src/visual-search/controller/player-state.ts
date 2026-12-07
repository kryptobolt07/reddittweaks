import { playedVideo } from '../frame-capture';
import type { PlaybackSnapshot, PostMedia, SavedPlayer } from './types';
import { PLAYER_HOLD_MS, PLAYER_KEY, PLAYER_MS } from './constants';
import { urlKey } from './helpers';
import { snapshotPost } from './post-snapshot';

export const normReturnUrl = (href?: string | null) => {
  try {
    const u = new URL(href as string, location.origin);
    const path = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname;
    return path + u.search;
  } catch {
    return String(href || '');
  }
};

export const sameReturnUrl = (a?: string | null, b?: string | null) =>
  Boolean(a && b) && normReturnUrl(a) === normReturnUrl(b);

export function isVisiblePost(post?: HTMLElement | null) {
  if (!post?.isConnected) return false;
  if (post.hidden || post.closest('[hidden], [data-rt-visual-hidden], [data-rt-profile-handoff]'))
    return false;
  if (typeof post.checkVisibility === 'function') {
    try {
      if (!post.checkVisibility({ visibilityProperty: true })) return false;
    } catch {}
  } else if (globalThis.getComputedStyle?.(post)?.display === 'none') {
    return false;
  }
  return true;
}

// Media names a post without its t3_ prefix. Prefer the visible detail post on post pages and feed post on feeds.
export function postById(id?: string | null) {
  const key = String(id || '').replace(/^t3_/i, '');
  if (!/^[a-z0-9]+$/i.test(key)) return null;
  const all = [
    ...document.querySelectorAll<HTMLElement>(
      `shreddit-post[id="t3_${key}" i], shreddit-post[id="${key}" i], shreddit-post[post-id="t3_${key}" i], shreddit-post[post-id="${key}" i]`
    )
  ];
  const pool = all.filter(isVisiblePost);
  if (!pool.length) return null;
  if (pool.length === 1) return pool[0];
  if (/\/comments\/[a-z0-9]+/i.test(location.pathname)) {
    return (
      pool.find((p) => p.getAttribute('view-context') === 'CommentsPage') ||
      pool.find((p) => !p.closest('shreddit-feed')) ||
      pool[0]
    );
  }
  return (
    pool.find(
      (p) => p.getAttribute('view-context') !== 'CommentsPage' && Boolean(p.closest('shreddit-feed'))
    ) ||
    pool.find((p) => p.getAttribute('view-context') !== 'CommentsPage') ||
    pool[0]
  );
}

export function rememberPlayer(
  media?: Partial<PostMedia> | null,
  post: Element | null = null,
  snap: PlaybackSnapshot | null = null
) {
  try {
    const target = post?.isConnected ? post : media?.postId ? postById(media.postId) : null;
    // A search from Visual search's own results leaves the feed's video as it was saved.
    if (!target) return;
    const current = snap || snapshotPost(target);
    const part = String(media?.part || '');
    const partTime = /^f[0-9a-z]+$/.test(part) ? parseInt(part.slice(1), 36) / 1000 : NaN;
    const time = Number.isFinite(current?.time) && current!.time! >= 0 ? current!.time! : partTime;
    if (
      !Number.isFinite(time) ||
      time < 0 ||
      (current && current.played === false && !Number.isFinite(partTime))
    ) {
      sessionStorage.removeItem(PLAYER_KEY);
      return;
    }
    const kind =
      current?.kind ||
      (playedVideo(target)
        ? 'native'
        : target.querySelector?.('shreddit-embed[providername="YouTube"]')
          ? 'youtube'
          : target.querySelector?.('shreddit-embed')
            ? 'embed'
            : 'native');
    const wasPlaying =
      typeof current?.wasPlaying === 'boolean' ? current.wasPlaying : current ? !current.paused : true;
    const paused = typeof current?.paused === 'boolean' ? current.paused : true;
    const muted = typeof current?.muted === 'boolean' ? current.muted : true;
    sessionStorage.setItem(
      PLAYER_KEY,
      JSON.stringify({
        url: urlKey(),
        postId: media!.postId,
        kind,
        time,
        wasPlaying,
        paused,
        muted,
        at: Date.now()
      })
    );
  } catch {}
}

export function savedPlayer(): SavedPlayer | null {
  let saved: SavedPlayer | null = null;
  try {
    saved = JSON.parse(sessionStorage.getItem(PLAYER_KEY) || 'null');
  } catch {}
  if (!saved || typeof saved.postId !== 'string' || !Number.isFinite(saved.time) || saved.time < 0)
    return null;
  if (!(Date.now() - saved.at < PLAYER_MS)) {
    try {
      sessionStorage.removeItem(PLAYER_KEY);
    } catch {}
    return null;
  }
  return saved;
}

// Passive fallback when video-control.js is not loaded: put the video back where it was for a moment
// unless the viewer presses or types first.
export function restoreNative(
  video: HTMLVideoElement,
  saved: SavedPlayer,
  onDone: (() => void) | null = null
) {
  const end = performance.now() + PLAYER_HOLD_MS;
  let acted = false;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    for (const type of events) video.removeEventListener(type, place);
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, act, true);
    try {
      onDone?.();
    } catch {}
  };
  const act = () => {
    acted = true;
    cleanup();
  };
  const place = () => {
    if (acted || performance.now() > end) return;
    const time = Number.isFinite(video.duration)
      ? Math.min(saved.time, Math.max(0, video.duration - 0.1))
      : saved.time;
    if (Math.abs(video.currentTime - time) > 0.25) video.currentTime = time;
    if (saved.paused !== false) {
      if (!video.paused) video.pause();
    } else if (video.paused) {
      video.play?.()?.catch?.(() => {});
    }
  };
  const events = ['play', 'playing', 'loadedmetadata', 'loadeddata', 'canplay', 'seeked'];
  for (const type of events) video.addEventListener(type, place);
  for (const type of ['pointerdown', 'keydown'])
    window.addEventListener(type, act, { capture: true, once: true });
  const timer = setTimeout(cleanup, PLAYER_HOLD_MS);
  place();
}

// Passive fallback when video-control.js is not loaded: seek the direct embed cleanly without locking sound/holding.
export function restoreEmbed(
  { frame, origin }: { frame: HTMLIFrameElement; origin: string },
  saved: SavedPlayer
) {
  try {
    frame.contentWindow!.postMessage(
      {
        rtMedia: 'seek',
        time: saved.time,
        paused: saved.paused !== false,
        muted: saved.muted !== false,
        restore: true
      },
      origin
    );
  } catch {}
}
