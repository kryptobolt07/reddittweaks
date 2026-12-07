import type { VisualSearchController } from './controller';
import type { NativeClip, NativeLookup, PreviewEntry, VisualItem } from './types';

type EL = EventListener;
type ActEvent = Omit<PointerEvent & KeyboardEvent, 'composedPath'> & {
  composedPath?(): HTMLElement[];
};
import { base64ToBlob } from '../image-preparation';
import { nativeMediaItem, readNativeVideo } from '../native-media';
import {
  MAX_VIDEO_BLOBS,
  MAX_VIDEO_BLOB_BYTES,
  MAX_VIDEO_FETCHES,
  PREVIEW_TILE,
  UI_CONTROL_SEL
} from './constants';
import { env } from './env';
import { canHover, make, reducedMotion } from './helpers';

export const previewMethods = {
  // How a tile's clip may start, from the reader's video and GIF start choices: 'hover' with a mouse, 'stop' (the one
  // you stop on) with touch, 'auto' (in view) for Autoplay, 'none' for Only when I press Play.
  previewMode(
    this: VisualSearchController,
    media: HTMLElement | null | undefined,
    mouse = false,
    hover = canHover(),
    reduce = reducedMotion()
  ) {
    const kind = media?.dataset.rtNativeVideo || media?.dataset.kind;
    return this.previewModeFor(kind, media?.hasAttribute('data-rt-native-video'), mouse, hover, reduce);
  },

  previewModeFor(
    this: VisualSearchController,
    kind: string | undefined,
    native: boolean | undefined,
    mouse: boolean,
    hover: boolean,
    reduce: boolean
  ) {
    const mode = this.mediaChoice?.[kind === 'gif' ? 'gif' : 'video'] || 'default';
    if (mode === 'play' || (mode === 'default' && (reduce || native))) return 'none';
    if (mode === 'autoplay') return 'auto';
    return mouse || hover ? 'hover' : 'stop';
  },

  stopVideoPreview(this: VisualSearchController) {
    const cur = this.hoveredPreview;
    if (!cur) return;
    this.hoveredPreview = null;
    clearTimeout(cur.timer);
    cur.cancelActivation?.();
    env.Overlay.loading(cur.overlay, false);
    delete cur.media?.dataset?.previewing;
    if (cur.media) this.videoIO?.unobserve?.(cur.media);
    if (cur.player) this.dropPlayer(cur.player);
    if (cur.video) {
      try {
        cur.video.pause();
      } catch {}
      cur.video.removeAttribute('src');
      try {
        cur.video.load();
      } catch {}
      cur.video.remove();
    }
    this.masonry.releaseTileDetails(cur.media.closest('.rt-vs-tile'));
  },

  // Where the tile's clip is now (seconds), for the viewer and the post to continue from.
  previewTime(this: VisualSearchController, media?: HTMLElement | null) {
    const cur = this.hoveredPreview;
    if (!cur || cur.media !== media || media.dataset.previewing !== 'playing') return null;
    if (cur.player) return cur.player.paused === true ? null : cur.player.time;
    return env.Overlay.playingTime(cur.video);
  },

  checkVideoVisibility(this: VisualSearchController) {
    const media = this.hoveredPreview?.media;
    if (!media || !media.isConnected) {
      this.stopVideoPreview();
      return;
    }
    const rect = media.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > (window.innerHeight || 900)) this.stopVideoPreview();
  },

  // One fetch per clip, shared by every caller while it is in flight; the last few clips stay as blob: URLs.
  getVideoBlobUrl(this: VisualSearchController, videoUrl: string): Promise<string> {
    if (this.videoBlobs.has(videoUrl)) {
      const existing = this.videoBlobs.get(videoUrl);
      this.videoBlobs.delete(videoUrl);
      this.videoBlobs.set(videoUrl, existing!);
      return Promise.resolve(existing!.url);
    }
    if (this.videoFetches.has(videoUrl)) return this.videoFetches.get(videoUrl)!;
    if (this.videoFetches.size >= MAX_VIDEO_FETCHES)
      return Promise.reject(Error('Video previews are busy. Try again shortly.'));
    const job = this.send({ action: 'fetch-video', url: videoUrl })
      .then((res) => {
        if (!res?.ok || !res.base64) throw Error(res?.error || 'Video preview unavailable.');
        if (this.dead || !this.enabled || this.videoFetches.get(videoUrl) !== job)
          throw Error('Visual search stopped.');
        const blob = base64ToBlob(res.base64, res.mimeType || 'video/mp4');
        const objUrl = URL.createObjectURL(blob);
        this.videoBlobs.set(videoUrl, { url: objUrl, bytes: blob.size });
        this.videoBlobBytes += blob.size;
        while (this.videoBlobs.size > MAX_VIDEO_BLOBS || this.videoBlobBytes > MAX_VIDEO_BLOB_BYTES) {
          const [oldKey, old] = this.videoBlobs.entries().next().value!;
          this.videoBlobs.delete(oldKey);
          this.videoBlobBytes -= old.bytes;
          if (this.hoveredPreview?.video?.src === old.url) this.stopVideoPreview();
          URL.revokeObjectURL(old.url);
        }
        return objUrl;
      })
      .finally(() => {
        if (this.videoFetches.get(videoUrl) === job) this.videoFetches.delete(videoUrl);
      });
    this.videoFetches.set(videoUrl, job);
    return job;
  },

  resolveNativeClip(this: VisualSearchController, item: VisualItem): Promise<NativeClip | null> {
    if (item.sources!.length) return Promise.resolve(item as NativeClip);
    const account = document.querySelector('shreddit-app')?.getAttribute('logged-in-user-id') || '';
    const key = account + ':' + item.postId;
    const existing = this.nativeVideoLookups.get(key);
    if ((existing?.expires as number) > Date.now()) return existing!.promise;
    if (this.nativeVideoLookups.size >= 20)
      this.nativeVideoLookups.delete(this.nativeVideoLookups.keys().next().value!);
    const entry = { expires: Date.now() + 5 * 60_000 } as NativeLookup;
    entry.promise = readNativeVideo(item as { postId: string; permalink: string }).then((clip) => {
      if (!clip) entry.expires = Date.now() + 1500;
      return clip;
    });
    this.nativeVideoLookups.set(key, entry);
    return entry.promise;
  },

  markNativeGif(this: VisualSearchController, item: VisualItem) {
    item.isGif = true;
    const media = item.posterVideo;
    if (!media?.hasAttribute('data-rt-native-video')) return;
    media.dataset.rtNativeVideo = 'gif';
    const mark = media.querySelector('[data-rt-ui="native-media-play"]');
    if (mark) env.Overlay.setKind(mark, true);
  },

  // Plays one tile's clip muted and looping in place; starting another stops the first. Streams through a player
  // frame when it can, else downloads the clip as a blob: (bounded, see the broker).
  startPreview(
    this: VisualSearchController,
    media: HTMLElement | null | undefined,
    { delay = 0, manual = false, preload = false } = {}
  ) {
    if (!media?.matches(PREVIEW_TILE) || !media.isConnected) return;
    if (this.hoveredPreview?.media === media) {
      if (manual && !preload) {
        this.hoveredPreview.manual = true;
        this.hoveredPreview.cancelActivation?.();
        if (this.hoveredPreview.preload) this.hoveredPreview.activate?.();
        else this.hoveredPreview.retry?.();
      }
      return;
    }
    this.stopVideoPreview();
    this.masonry.renderTileDetails(media.closest('.rt-vs-tile'));
    const videoUrl = media.dataset.videoUrl;
    const native = media.hasAttribute('data-rt-native-video');
    const overlay = media.querySelector<HTMLElement>('[data-rt-ui="native-media-play"], .rt-vs-video-mark');
    const entry: PreviewEntry = {
      media,
      videoUrl,
      video: null,
      player: null,
      manual,
      preload,
      playCommanded: false,
      timer: 0,
      overlay
    };
    this.hoveredPreview = entry;
    const playing = () => {
      if (this.hoveredPreview !== entry) return;
      entry.cancelActivation?.();
      env.Overlay.loading(overlay, false);
      media.dataset.previewing = 'playing';
    };
    entry.activate = () => {
      if (this.dead || this.hoveredPreview !== entry || !media.isConnected) return;
      entry.preload = false;
      entry.manual = true;
      if (media.dataset.previewing !== 'playing') {
        media.dataset.previewing = 'loading';
        env.Overlay.loading(overlay, true);
      }
      if (entry.player) {
        if (entry.player.hello && !entry.playCommanded) {
          entry.playCommanded = true;
          this.commandPlayer(entry.player, 'play');
        }
        return;
      }
      if (entry.video && entry.retry) entry.retry();
    };
    const direct = (sources: string[]) => {
      if (this.dead || this.hoveredPreview !== entry || !media.isConnected) return;
      if (!sources.length) {
        this.previewFailed(entry);
        return;
      }
      const video = make('video', 'rt-vs-video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.setAttribute('aria-hidden', 'true');
      entry.video = video;
      let index = 0;
      const next = () => {
        if (this.hoveredPreview !== entry) return;
        if (++index < sources.length) {
          video.src = sources[index];
          if (!entry.preload) play();
          else {
            try {
              video.load?.();
            } catch {}
          }
        } else this.previewFailed(entry);
      };
      const play = () => {
        env.Overlay.loading(overlay, true);
        const src = video.src;
        video.play()?.then(playing, (error) => {
          if (this.hoveredPreview !== entry || video.src !== src) return;
          if (error?.name === 'NotAllowedError') this.waitForPreviewActivation(entry, play);
          else if (!video.error) next();
        });
      };
      video.addEventListener('error', next);
      entry.retry = play;
      video.src = sources[0];
      media.append(video);
      this.videoIO?.observe?.(media);
      if (entry.preload) {
        try {
          video.load?.();
        } catch {}
      } else play();
    };
    const viaBlob = async () => {
      try {
        direct([await this.getVideoBlobUrl(videoUrl!)]);
      } catch {
        if (this.hoveredPreview === entry) this.previewFailed(entry);
      }
    };
    const run = () => {
      if (
        this.dead ||
        this.hoveredPreview !== entry ||
        !media.isConnected ||
        document.visibilityState === 'hidden'
      )
        return;
      media.dataset.previewing = 'loading';
      env.Overlay.loading(overlay, true);
      if (native) {
        const item = nativeMediaItem(media.closest(env.NATIVE_MEDIA_TILE));
        if (item?.posterVideo === media)
          this.resolveNativeClip(item).then((clip) => {
            if (this.hoveredPreview !== entry || !media.isConnected) return;
            if (clip?.isGif) this.markNativeGif(item);
            if (!entry.manual && this.previewMode(media, entry.mouse) === 'none') this.stopVideoPreview();
            else direct(clip?.sources || []);
          });
        else this.previewFailed(entry);
        return;
      }
      const player = this.makePlayerFrame(videoUrl!, {
        mode: 'preview',
        preload: entry.preload,
        onMessage: (msg) => {
          if (this.hoveredPreview !== entry) return;
          if (msg.type === 'unavailable' || msg.type === 'error') {
            this.dropPlayer(player);
            entry.player = null;
            viaBlob();
            return;
          }
          if ((msg.type === 'hello' || msg.type === 'ready') && !entry.preload && !entry.playCommanded) {
            entry.playCommanded = true;
            this.commandPlayer(player, 'play');
            return;
          }
          if (msg.type === 'playing' || (msg.type === 'time' && !msg.paused)) {
            if (!entry.preload) playing();
          } else if (msg.type === 'blocked' && !entry.preload)
            this.waitForPreviewActivation(entry, () => {
              env.Overlay.loading(overlay, true);
              this.commandPlayer(player, 'play');
            });
        }
      });
      if (!player) {
        viaBlob();
        return;
      }
      entry.player = player;
      media.append(player.frame);
      this.videoIO?.observe?.(media);
    };
    if (delay > 0) entry.timer = setTimeout(run, delay);
    else run();
  },

  waitForPreviewActivation(this: VisualSearchController, entry: PreviewEntry, play: () => void) {
    if (entry.cancelActivation) return;
    env.Overlay.loading(entry.overlay, false);
    delete entry.media.dataset.previewing;
    const cancel = () => {
      for (const type of ['click', 'keydown']) window.removeEventListener(type, retry as EL, true);
      entry.cancelActivation = null;
    };
    const retry = (event: ActEvent) => {
      if (!event.isTrusted && !globalThis.__rtVisualSearchTest) return;
      if (
        event.button > 0 ||
        event.isPrimary === false ||
        event.repeat ||
        event.key === 'Escape' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return;
      if ((event.composedPath?.() || []).some((node) => node?.matches?.(UI_CONTROL_SEL))) return;
      cancel();
      if (!this.dead && this.hoveredPreview === entry && entry.media.isConnected) play();
    };
    entry.cancelActivation = cancel;
    for (const type of ['click', 'keydown']) window.addEventListener(type, retry as EL, true);
  },

  // A clip that could not play: say so on its badge for a moment, then leave the tile as it was.
  previewFailed(this: VisualSearchController, entry: PreviewEntry) {
    const media = entry.media;
    if (this.hoveredPreview === entry) this.stopVideoPreview();
    if (!media?.isConnected) return;
    media.dataset.previewing = 'failed';
    setTimeout(() => {
      if (media.dataset.previewing === 'failed') delete media.dataset.previewing;
    }, 2400);
  },

  previewRoot(this: VisualSearchController) {
    if (this.host?.isConnected && this.state?.status === 'ready') return this.host;
    return this.nativePosterPreviews?.isConnected ? this.nativePosterPreviews : null;
  }
};
