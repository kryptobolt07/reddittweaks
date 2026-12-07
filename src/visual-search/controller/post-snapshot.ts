import { embedFrame, playedVideo } from '../frame-capture';
import type { PlaybackSnapshot } from './types';
import type { CapturedFrame } from '../frame-capture';

// Read-only playback snapshot for a post's native video, YouTube embed, or direct/protocol embed.
// Coordinates with RTVideoControlInstance when available, with a passive fallback when absent.
export function snapshotPost(post?: Element | null): PlaybackSnapshot | null {
  if (!post) return null;
  const vc = globalThis.RTVideoControlInstance;
  if (typeof vc?.snapshotPostMedia === 'function') {
    return vc.snapshotPostMedia(post) || null;
  }
  const played = playedVideo(post);
  if (played) {
    return {
      kind: 'native',
      played: true,
      time: played.video.currentTime,
      paused: played.video.paused,
      muted: played.video.muted
    };
  }
  const yt = post.querySelector?.<HTMLElement>('shreddit-embed[providername="YouTube"]');
  if (yt) {
    yt.dispatchEvent(new Event('rt-embed-snapshot', { bubbles: true }));
    const st = yt.dataset.rtEmbedState;
    const t = Number(yt.dataset.rtEmbedTime);
    if (st && Number.isFinite(t) && t >= 0) {
      const playing = st === 'playing';
      return {
        kind: 'youtube',
        played: playing || t > 0.05,
        time: t,
        paused: !playing,
        muted: yt.dataset.rtEmbedMuted !== 'false'
      };
    }
  }
  if (!vc && embedFrame(post)) {
    return { kind: 'embed', played: true, time: NaN, paused: false };
  }
  return null;
}

export function mergeSnap(
  snap?: PlaybackSnapshot | null,
  frame?: CapturedFrame | null
): PlaybackSnapshot | null {
  if (!snap && !frame) return null;
  const base = snap || { kind: 'embed', played: true, paused: true, wasPlaying: true };
  return {
    ...base,
    ...(Number.isFinite(frame?.time) && frame!.time >= 0 ? { time: frame!.time } : {}),
    ...(typeof frame?.muted === 'boolean' && typeof base.muted !== 'boolean' ? { muted: frame.muted } : {})
  };
}

// A search from a video holds it on the frame being searched: the frame on screen stays the one sent.
// Returns a pre-pause snapshot when media was played, or null otherwise.
export function holdFrame(post?: Element | null, { keepMenuOpen = false } = {}): PlaybackSnapshot | null {
  if (!post) return null;
  const vc = globalThis.RTVideoControlInstance;
  if (typeof vc?.holdPostMedia === 'function') {
    const held = vc.holdPostMedia(post, { keepMenuOpen });
    return held
      ? {
          ...held,
          wasPlaying: typeof held.wasPlaying === 'boolean' ? held.wasPlaying : !held.paused,
          paused: true
        }
      : null;
  }
  const played = playedVideo(post);
  if (played) {
    const snap = {
      kind: 'native',
      played: true,
      time: played.video.currentTime,
      paused: true,
      wasPlaying: !played.video.paused,
      muted: played.video.muted
    };
    if (!played.video.paused) played.video.pause();
    return snap;
  }
  const yt = post.querySelector?.<HTMLElement>('shreddit-embed[providername="YouTube"]');
  if (yt) {
    yt.dispatchEvent(new Event('rt-embed-snapshot', { bubbles: true }));
    const st = yt.dataset.rtEmbedState;
    const t = Number(yt.dataset.rtEmbedTime);
    if (st && Number.isFinite(t) && (st === 'playing' || t > 0.05)) {
      const snap = {
        kind: 'youtube',
        played: true,
        time: t,
        paused: true,
        wasPlaying: st === 'playing',
        muted: yt.dataset.rtEmbedMuted !== 'false'
      };
      if (yt.dispatchEvent(new Event('rt-embed-pause', { bubbles: true, cancelable: true }))) {
        const inside = embedFrame(post);
        if (inside) {
          try {
            inside.frame.contentWindow!.postMessage({ rtMedia: 'pause', freeze: true }, inside.origin);
          } catch {}
        }
      }
      return snap;
    }
  }
  const embed = embedFrame(post);
  if (!embed) return null;
  try {
    embed.frame.contentWindow!.postMessage({ rtMedia: 'pause', freeze: true }, embed.origin);
  } catch {}
  return { kind: 'embed', played: true, time: NaN, paused: true, wasPlaying: true };
}

export function releaseHold(post?: Element | null) {
  if (!post) return;
  try {
    globalThis.RTVideoControlInstance?.releasePostMediaHold?.(post);
  } catch {}
}
