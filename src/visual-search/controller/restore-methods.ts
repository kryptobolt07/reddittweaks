import type { VisualSearchController } from './controller';
import type { Park, PostSeed, PostSeedRef, RestoreState } from './types';
import { embedFrame } from '../frame-capture';
import { NATIVE_MEDIA_PLAYER } from '../native-media';
import {
  PLAYER_KEY,
  PLAYER_WAIT_MS,
  POST_SCROLL_WAIT_MS,
  POST_SEED_PREFIX,
  RETURN_RESTORE_MS,
  UPLOAD_META_PREFIX
} from './constants';
import { seedKey, urlKey } from './helpers';
import { postById, restoreEmbed, restoreNative, sameReturnUrl, savedPlayer } from './player-state';

export const restoreMethods = {
  // Back to the page a search started from: its video where it was. Reddit may draw the post a moment later.
  restorePlayer(this: VisualSearchController) {
    if (this.dead) return;
    const saved = savedPlayer();
    if (!saved || !sameReturnUrl(saved.url, urlKey())) return;
    if (
      this.restoreState &&
      this.restoreState.savedAt === saved.at &&
      this.restoreState.postId === saved.postId &&
      sameReturnUrl(this.restoreState.url, saved.url)
    ) {
      this.restoreState.tryNow();
      return;
    }
    this.cancelRestore();
    const token = ++this.restoreToken;
    const until = performance.now() + PLAYER_WAIT_MS;
    const prepared = new WeakSet<Element>();
    const preparedFeed = new Set<Element>();
    const releaseFeedPlayer = (player: Element) => {
      if (!player || !preparedFeed.delete(player)) return;
      try {
        player.dispatchEvent(new Event('rt-release-feed-preview', { bubbles: true }));
      } catch {}
    };
    const releasePrepared = () => {
      for (const player of [...preparedFeed]) releaseFeedPlayer(player);
    };
    const consume = () => {
      try {
        const cur = JSON.parse(sessionStorage.getItem(PLAYER_KEY) || 'null');
        if (cur && cur.at === saved.at && cur.postId === saved.postId) sessionStorage.removeItem(PLAYER_KEY);
      } catch {}
    };
    const done = (keepPrepared = false) => {
      if (this.restoreToken === token) {
        clearTimeout(this.restoreTimer);
        this.restoreTimer = 0;
        this.restoreState = null;
      }
      if (!keepPrepared) releasePrepared();
    };
    const state: RestoreState = {
      savedAt: saved.at,
      postId: saved.postId,
      url: saved.url,
      running: false,
      tryNow: null!,
      releasePrepared
    };
    let retryDelay = 100;
    const attempt = () => {
      if (this.dead || this.restoreToken !== token || !sameReturnUrl(saved.url, urlKey())) {
        done();
        return;
      }
      if (state.running) return;
      state.running = true;
      clearTimeout(this.restoreTimer);
      this.restoreTimer = 0;
      let engaged = false;
      let keepPrepared = false;
      try {
        if (!(this.host?.isConnected && this.outgoing)) {
          const post = postById(saved.postId);
          if (post) {
            const vc = globalThis.RTVideoControlInstance;
            if (typeof vc?.restorePostMedia === 'function') {
              if (vc.restorePostMedia(post, saved)) {
                consume();
                engaged = true;
              }
            } else {
              const player = post.querySelector(NATIVE_MEDIA_PLAYER);
              const video = player?.shadowRoot?.querySelector('video') || post.querySelector('video');
              if (video) {
                if (video.readyState === 0 && player && !prepared.has(player)) {
                  prepared.add(player);
                  const type = player.getAttribute('player-type');
                  const ev =
                    type === 'post_detail_screen' ? 'rt-prepare-detail-video' : 'rt-prepare-feed-preview';
                  if (ev === 'rt-prepare-feed-preview') preparedFeed.add(player);
                  try {
                    player.dispatchEvent(new Event(ev, { bubbles: true }));
                  } catch {}
                }
                if (video.readyState >= 1) {
                  consume();
                  const release = player && preparedFeed.has(player) ? () => releaseFeedPlayer(player) : null;
                  if (release) keepPrepared = true;
                  restoreNative(video, saved, release);
                  engaged = true;
                }
              }
              if (!engaged) {
                const yt = post.querySelector<HTMLElement>('shreddit-embed[providername="YouTube"]');
                if (yt && (saved.kind === 'youtube' || !video)) {
                  yt.dataset.rtStart = String(saved.time);
                  yt.dataset.rtMuted = String(saved.muted !== false);
                  yt.dataset.rtPaused = String(saved.paused !== false);
                  const handled = !yt.dispatchEvent(
                    new Event('rt-embed-restore', { bubbles: true, cancelable: true })
                  );
                  if (handled) {
                    consume();
                    engaged = true;
                  } else {
                    delete yt.dataset.rtStart;
                    delete yt.dataset.rtMuted;
                    delete yt.dataset.rtPaused;
                  }
                }
              }
              if (!engaged) {
                const embed = embedFrame(post);
                if (embed) {
                  consume();
                  restoreEmbed(embed, saved);
                  engaged = true;
                }
              }
            }
          }
        }
      } finally {
        state.running = false;
      }
      if (engaged) {
        done(keepPrepared);
        return;
      }
      if (performance.now() < until) {
        this.restoreTimer = setTimeout(attempt, Math.min(retryDelay, until - performance.now()));
        retryDelay = retryDelay === 100 ? 250 : 500;
      } else {
        done();
      }
    };
    state.tryNow = attempt;
    this.restoreState = state;
    attempt();
  },

  restoreScrollAfterReturn(this: VisualSearchController, park: Park) {
    this.stopScrollRestore();
    const host = this.host;
    if (!host) return;
    this.userScrolledRecently = false;
    host.setAttribute('data-rt-visual-restoring', '');
    const deadline = performance.now() + RETURN_RESTORE_MS;
    let stable = 0;

    const step = () => {
      if (
        this.dead ||
        this.host !== host ||
        !host.isConnected ||
        this.userScrolledRecently ||
        performance.now() >= deadline
      ) {
        this.stopScrollRestore();
        return;
      }
      const tile = park.clickedUuid
        ? host.querySelector(
            `.rt-vs-tile[data-uuid="${globalThis.CSS?.escape ? globalThis.CSS.escape(park.clickedUuid) : String(park.clickedUuid).replace(/[^A-Za-z0-9_-]/g, '\\$&')}"]`
          )
        : null;
      const box = tile?.getBoundingClientRect?.();
      if (tile && (box?.height as number) > 0) {
        const delta = box!.top - park.clickedOffset;
        if (Math.abs(delta) >= 2) {
          stable = 0;
          window.scrollBy({ top: delta, behavior: 'instant' });
        } else if (++stable >= 2) {
          this.stopScrollRestore();
          return;
        }
      } else if (park.scrollY > 0) {
        const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        const target = Math.min(park.scrollY, max);
        if (Math.abs(window.scrollY - target) >= 2) {
          stable = 0;
          window.scrollTo({ top: target, behavior: 'instant' });
        } else if (++stable >= 2) {
          this.stopScrollRestore();
          return;
        }
      } else {
        this.stopScrollRestore();
        return;
      }
      this.restoreFrame = requestAnimationFrame(step);
    };
    step();
  },

  stopScrollRestore(this: VisualSearchController) {
    if (this.restoreFrame) {
      cancelAnimationFrame(this.restoreFrame);
      this.restoreFrame = 0;
    }
    this.host?.removeAttribute?.('data-rt-visual-restoring');
  },

  scrollOpenedPostToTop(this: VisualSearchController) {
    this.pendingPostScrollReset = false;
    clearTimeout(this.postScrollTimer);
    const started = performance.now();
    const step = () => {
      if (this.dead || this.userScrolledRecently || performance.now() - started > POST_SCROLL_WAIT_MS) return;
      if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'instant' });
      if (document.querySelector('shreddit-post[view-context="CommentsPage"]')) return;
      this.postScrollTimer = setTimeout(step, 50);
    };
    step();
  },

  // ---- Session helpers & Cleanup -----------------------------------------------------------------------------
  trackPreviewUrl(this: VisualSearchController, url?: string) {
    if (!url) return;
    this.localPreviewUrls.add(url);
    while (this.localPreviewUrls.size > 8) {
      const oldest = this.localPreviewUrls.values().next().value!;
      this.localPreviewUrls.delete(oldest);
      URL.revokeObjectURL(oldest);
    }
  },

  saveUploadPreview(this: VisualSearchController, uuid?: string, url?: string) {
    if (!uuid || !url) return;
    this.uploadPreviews.delete(uuid);
    this.uploadPreviews.set(uuid, url);
    while (this.uploadPreviews.size > 8) this.uploadPreviews.delete(this.uploadPreviews.keys().next().value!);
    if (url.startsWith('data:image/') && url.length <= 40_000)
      this.writeSessionEntry(UPLOAD_META_PREFIX, UPLOAD_META_PREFIX + uuid, url, 8);
  },

  readUploadPreview(this: VisualSearchController, key?: string) {
    if (!key) return '';
    try {
      const val = this.uploadPreviews.get(key) || sessionStorage.getItem(UPLOAD_META_PREFIX + key) || '';
      if (val.startsWith('data:image/')) return val;
      return val.startsWith('blob:') && this.localPreviewUrls.has(val) ? val : '';
    } catch {
      return '';
    }
  },

  writeSessionEntry(this: VisualSearchController, prefix: string, key: string, value: string, limit: number) {
    try {
      sessionStorage.removeItem(key);
      sessionStorage.setItem(key, value);
      const keys = Object.keys(sessionStorage).filter((name) => name.startsWith(prefix) && name !== key);
      while (keys.length >= limit) sessionStorage.removeItem(keys.shift()!);
    } catch {}
  },

  savePostSeed(this: VisualSearchController, media: PostSeed) {
    try {
      this.writeSessionEntry(
        POST_SEED_PREFIX,
        seedKey(media),
        JSON.stringify({
          subreddit: media.subreddit,
          postId: media.postId,
          ...(media.part ? { part: media.part } : {}),
          title: media.title,
          fallbackImageUrl: (media.fallbackImageUrl?.length as number) <= 2048 ? media.fallbackImageUrl : '',
          autoUpload: media.autoUpload === true
        }),
        4
      );
    } catch {}
  },

  readPostSeed(this: VisualSearchController, seed?: PostSeedRef | null): PostSeed | null {
    if (!seed) return null;
    try {
      const raw = sessionStorage.getItem(seedKey(seed));
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
};
