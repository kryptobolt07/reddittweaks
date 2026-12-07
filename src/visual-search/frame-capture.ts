/* Capture the currently displayed frame without taking control of Reddit's player. */

import { NATIVE_MEDIA_PLAYER, nativeVideoSources } from './native-media';

interface EmbedFrame {
  frame: HTMLIFrameElement;
  origin: string;
}

export interface CapturedFrame {
  url: string;
  time: number;
  paused?: boolean;
  muted?: boolean;
}

const FRAME_DIM = 960,
  FRAME_WAIT_MS = 6000;
// A video that has been played: before that its picture is the thumbnail.
export function playedVideo(root: Element | null | undefined) {
  const player = root?.querySelector?.(NATIVE_MEDIA_PLAYER);
  const video = player?.shadowRoot?.querySelector('video') || root?.querySelector?.('video');
  return video && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime > 0.05
    ? { player, video }
    : null;
}
function drawFrame(video: HTMLVideoElement) {
  const scale = Math.min(1, FRAME_DIM / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', 0.86);
  return url.startsWith('data:image/jpeg;base64,') ? url : '';
}
// Reddit's player shows a plain MP4, which a canvas may not read back. Its server allows the same file to be read, so
// a second, unseen video is moved to the same moment and that one is drawn.
function frameFromSource(src: string, time: number) {
  return new Promise<string>((resolve) => {
    const video = document.createElement('video');
    let finished = false;
    const done = (url: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {}
      video.remove();
      resolve(url);
    };
    const timer = setTimeout(() => done(''), FRAME_WAIT_MS);
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.preload = 'auto';
    video.addEventListener('error', () => done(''), { once: true });
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.currentTime = Math.min(time, Math.max(0, (video.duration || time) - 0.05));
      },
      { once: true }
    );
    video.addEventListener(
      'seeked',
      () => {
        try {
          done(drawFrame(video));
        } catch {
          done('');
        }
      },
      { once: true }
    );
    // Firefox rejects the anonymous media load when src is set from its extension sandbox.
    if (typeof globalThis.cloneInto === 'function' && document.body) {
      video.hidden = true;
      video.dataset.rtFrameSource = src;
      document.body.append(video);
      const handled = !video.dispatchEvent(
        new Event('rt-load-frame-source', { bubbles: true, cancelable: true })
      );
      delete video.dataset.rtFrameSource;
      if (handled) return;
    }
    video.src = src;
  });
}
// An embedded player the extension's own script runs in (Direct embed controls): it can read its frame, the page can't.
// Search light/shadow roots of shreddit-embed, lite-youtube, and lite-vimeo.
function findEmbedIframe(embed: Element | null | undefined): HTMLIFrameElement | null {
  if (!embed) return null;
  const sr = embed.shadowRoot;
  const lite =
    sr?.querySelector('lite-youtube, lite-vimeo') || embed.querySelector('lite-youtube, lite-vimeo');
  return (
    sr?.querySelector<HTMLIFrameElement>('iframe[src]') ||
    lite?.shadowRoot?.querySelector<HTMLIFrameElement>('iframe[src]') ||
    lite?.querySelector<HTMLIFrameElement>('iframe[src]') ||
    embed.querySelector<HTMLIFrameElement>('iframe[src]') ||
    null
  );
}
export function embedFrame(root: Element | null | undefined): EmbedFrame | null {
  const embed = root?.matches?.('shreddit-embed') ? root : root?.querySelector?.('shreddit-embed');
  const frame = findEmbedIframe(embed);
  if (!frame || frame.dataset.rtParked === '1') return null;
  const origin = globalThis.RTEmbedHosts?.playerOrigin?.(frame.getAttribute('src'));
  return origin && frame.contentWindow && frame.dataset.rtDirect === 'true' ? { frame, origin } : null;
}
function askEmbedFrame({ frame, origin }: EmbedFrame) {
  return new Promise<CapturedFrame | null>((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const done = (value: CapturedFrame | null) => {
      clearTimeout(timer);
      window.removeEventListener('message', listen);
      resolve(value);
    };
    const listen = (event: MessageEvent) => {
      const data = event.data;
      if (
        event.source !== frame.contentWindow ||
        event.origin !== origin ||
        data?.rtMedia !== 'frame-data' ||
        data.id !== id
      )
        return;
      const time = Number(data.time);
      const url =
        typeof data.url === 'string' &&
        data.url.startsWith('data:image/jpeg;base64,') &&
        data.url.length < 4_000_000
          ? data.url
          : '';
      // Even when a cross-origin <video> taints canvas (no url), keep its playback time for Back restoration.
      if (!Number.isFinite(time) || time < 0 || (!url && !(time > 0.05))) {
        done(null);
        return;
      }
      done({
        url,
        time,
        ...(typeof data.paused === 'boolean' ? { paused: data.paused } : {}),
        ...(typeof data.muted === 'boolean' ? { muted: data.muted } : {})
      });
    };
    const timer = setTimeout(() => done(null), 2500);
    window.addEventListener('message', listen);
    try {
      frame.contentWindow!.postMessage({ rtMedia: 'frame', id }, origin);
    } catch {
      done(null);
    }
  });
}
// {url, time} of the frame on screen, or null when the video hasn't played or can't be read: the thumbnail serves then.
export async function captureFrame(root: Element | null | undefined): Promise<CapturedFrame | null> {
  const played = playedVideo(root);
  if (!played) {
    const inside = embedFrame(root);
    return inside ? askEmbedFrame(inside) : null;
  }
  const time = played.video.currentTime;
  // Streams (MSE) belong to the page and can be read as they are.
  try {
    const url = drawFrame(played.video);
    if (url) return { url, time };
  } catch {}
  const direct = globalThis.RTVideoOverlay.redditVideo(played.video.currentSrc);
  const sources = [...new Set([direct, ...(played.player ? nativeVideoSources(played.player) : [])])].filter(
    (u) => u && !/\.m3u8(?:$|\?)/i.test(u)
  );
  for (const src of sources.slice(0, 2)) {
    const url = await frameFromSource(src, time);
    if (url) return { url, time };
  }
  return null;
}
export const withFrame = <Media extends object>(media: Media, frame: CapturedFrame | null) =>
  frame?.url && Number.isFinite(frame.time)
    ? { ...media, fallbackImageUrl: frame.url, part: 'f' + Math.round(frame.time * 1000).toString(36) }
    : media;
