import { env } from './env';
import { ANY_EMBED, controlFrame, liteYouTube, youTubeFrame, youTubeLite } from '../embed-frames';
import { frameKind } from '../embed-protocol';
import { BLURRED, COMMENT, PLAYERS } from './constants';
import { urlKey } from './helpers';
import type { Videos } from './controller';
import type {
  Embed,
  Player,
  PostMediaSnapshot,
  PostMediaTarget,
  PostRestore,
  RestoreOptions,
  SavedMedia
} from './types';

export const postHoldMethods = {
  // Shared Visual Search media contract: snapshot, freeze/hold, release, and Back-restore for native + embed media.
  // Works in both active and passive (default settings) modes without leaking user-owned state or blocking hover previews.
  postMediaTarget(this: Videos, post?: HTMLElement | null): PostMediaTarget | null {
    if (!post?.querySelectorAll) return null;
    const inComment = Boolean(post.closest?.(COMMENT) || post.matches?.(COMMENT));
    const own = (node: Element) => inComment || !node.closest?.(COMMENT);
    if (post.matches?.(PLAYERS)) return { kind: 'native', player: post, video: this.video(post) };
    if (post.matches?.(ANY_EMBED)) return { kind: liteYouTube(post) ? 'youtube' : 'embed', embed: post };
    const players = [...post.querySelectorAll<Player>(PLAYERS)].filter(own);
    const player = players.find((node) => node.isConnected && !node.closest(BLURRED)) || players[0] || null;
    if (player) return { kind: 'native', player, video: this.video(player) };
    const embeds = [...post.querySelectorAll<HTMLElement>(ANY_EMBED)].filter(own);
    const embed = embeds.find((node) => node.isConnected && !node.closest(BLURRED)) || embeds[0] || null;
    if (embed) return { kind: liteYouTube(embed) ? 'youtube' : 'embed', embed };
    const rawVideo = [...post.querySelectorAll('video')].find(own) || null;
    if (rawVideo) return { kind: 'native', player: rawVideo, video: rawVideo };
    return null;
  },
  clearPostRestores(this: Videos, onlyDifferentUrl = false) {
    const base = this.win.location?.href || 'https://www.reddit.com';
    const here = urlKey(base, base);
    for (const restore of [...this.activeRestores]) {
      if (
        onlyDifferentUrl &&
        restore.post?.isConnected &&
        (!restore.url || urlKey(restore.url, base) === here)
      )
        continue;
      restore.dispose();
    }
  },
  snapshotPostMedia(this: Videos, post: HTMLElement): PostMediaSnapshot | null {
    const target = this.postMediaTarget(post);
    if (!target) return null;
    if (target.kind === 'native') {
      const { video } = target;
      if (!video) return null;
      const time = Number.isFinite(video.currentTime) && video.currentTime >= 0 ? video.currentTime : 0;
      const paused = Boolean(video.paused || video.ended);
      const muted = Boolean(video.muted);
      return { kind: 'native', played: !paused || time > 0.05, time, paused, muted };
    }
    const { embed } = target;
    if (target.kind === 'youtube') {
      embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
      const ytState = embed.dataset.rtEmbedState || '';
      const ytTime = Number(embed.dataset.rtEmbedTime);
      const hasYtTime = Number.isFinite(ytTime) && ytTime >= 0;
      const ytFrame = youTubeFrame(embed);
      const frameState = ytFrame ? this.frames.get(ytFrame) : null;
      const progress = frameState?.progress;
      const previewActive = this.ePreview?.embed === embed && this.ePreview.active;
      const playing =
        ytState === 'playing' ||
        (ytState === '' && Boolean(frameState?.playing || (previewActive && this.ePreview!.playing)));
      const time = hasYtTime
        ? ytTime
        : Number.isFinite(progress?.time) && progress!.time >= 0
          ? progress!.time
          : 0;
      const paused = ytState === 'paused' ? true : ytState === 'playing' ? false : !playing;
      const muted =
        embed.dataset.rtEmbedMuted === 'true'
          ? true
          : embed.dataset.rtEmbedMuted === 'false'
            ? false
            : typeof progress?.muted === 'boolean'
              ? progress.muted
              : Boolean(previewActive);
      return { kind: 'youtube', played: playing || time > 0.05, time, paused, muted };
    }
    const frame = controlFrame(embed);
    if (frame?.dataset.rtParked) return { kind: 'embed', played: false, time: 0, paused: true, muted: true };
    const state = frame ? this.frames.get(frame) : null;
    const progress = state?.progress;
    const previewActive = this.ePreview?.embed === embed && this.ePreview.active;
    const time = Number.isFinite(progress?.time) && progress!.time >= 0 ? progress!.time : 0;
    const playing = Boolean(
      state?.playing || (previewActive && (this.ePreview!.playing || state?.kind === 'flags'))
    );
    const paused = !playing;
    const muted =
      typeof progress?.muted === 'boolean'
        ? progress.muted
        : typeof state?.level?.muted === 'boolean'
          ? state.level.muted
          : Boolean(previewActive);
    return { kind: 'embed', played: playing || time > 0.05, time, paused, muted };
  },
  holdPostMedia(this: Videos, post: HTMLElement, { keepMenuOpen = false } = {}) {
    const target = this.postMediaTarget(post);
    if (!target) return null;
    const snap = this.snapshotPostMedia(post);
    if (!snap || !snap.played) return null;
    const result = { ...snap, wasPlaying: !snap.paused };
    if (keepMenuOpen) {
      const card = post.closest?.('shreddit-post') || post;
      this.menuHeldPosts.add(post);
      this.menuHeldPosts.add(card);
    }
    if (target.kind === 'native') {
      const { player, video } = target;
      this.playerRestores.get(player)?.dispose?.();
      if (this.hovered === player) {
        this.win.clearTimeout(this.hoverTimer);
        this.win.clearTimeout(this.leaveTimer);
        this.hovered = null;
        this.viewing = false;
        env.Overlay.loading(player.shadowRoot?.querySelector?.('[data-rt-video-play]'), false);
        const preview = this.previews.get(player);
        if (preview?.active) {
          preview.active = false;
          if (!preview.video.paused) preview.video.pause();
          this.releaseMuted(player);
          preview.video.muted = preview.muted;
        }
        this.previews.delete(player);
      } else if (this.loops.has(player)) {
        this.stopLoop(player);
      }
      if (video) {
        if (!video.paused) video.pause();
        this.started.delete(video);
      }
      return result;
    }
    const { embed } = target;
    if (this.ePreview?.embed === embed) {
      const preview = this.ePreview;
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
      this.restoreHost(preview);
    }
    this.stopWatchingFeedSound(embed);
    delete embed.dataset.rtEmbedUsed;
    if (target.kind === 'youtube') {
      const ytFrame = youTubeFrame(embed);
      if (ytFrame && (this.frames.get(ytFrame)?.direct || ytFrame.dataset.rtDirect === 'true')) {
        this.postDirect(ytFrame, 'pause', { freeze: true });
        const ytState = this.frames.get(ytFrame);
        if (ytState) ytState.playing = false;
      }
      embed.dispatchEvent(new this.win.Event('rt-embed-pause', { bubbles: true, cancelable: true }));
      this.ensureShield(embed);
      return result;
    }
    const frame = controlFrame(embed);
    if (frame && !frame.dataset.rtParked) {
      const state = this.frames.get(frame);
      if (state?.direct || frame.dataset.rtDirect === 'true') {
        this.postDirect(frame, 'pause', { freeze: true });
        if (state) {
          state.playing = false;
          state.pendingStart = null;
        }
      } else if ((state?.kind || frameKind(frame)) !== 'flags') {
        this.command(frame, 'pause');
      }
    }
    this.ensureShield(embed);
    return result;
  },
  releasePostMediaHold(this: Videos, post?: HTMLElement | null) {
    if (!post) return;
    const card = post.closest?.('shreddit-post') || post;
    this.menuHeldPosts.delete(post);
    this.menuHeldPosts.delete(card);
    const target = this.postMediaTarget(post);
    if (!target) return;
    if (target.kind === 'native') {
      if (this.hovered === target.player) this.abandonPreview(target.player);
      return;
    }
    const { embed } = target;
    if (this.ePreview?.embed === embed) this.stopEmbed();
    if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed)) {
      delete embed.dataset.rtEmbedUsed;
      this.ensureShield(embed);
    }
  },
  restorePostMedia(this: Videos, post?: HTMLElement | null, saved?: SavedMedia | null) {
    if (this.dead || !post?.isConnected || !saved) return false;
    const time = Number(saved.time);
    if (!Number.isFinite(time) || time < 0) return false;
    const wantPaused = saved.paused !== false,
      wantMuted = saved.muted === true;
    const target = this.postMediaTarget(post);
    if (!target) return false;
    if (saved.kind === 'native' && target.kind !== 'native') return false;
    if (saved.kind === 'youtube' && target.kind !== 'youtube') return false;
    if (saved.kind === 'embed' && target.kind === 'native') return false;
    this.postRestores.get(post)?.dispose?.();
    const base = this.win.location?.href || 'https://www.reddit.com';
    const opts = { time, wantPaused, wantMuted, url: urlKey(saved.url || base, base) };
    if (target.kind === 'native') return this.restoreNativePost(post, target.player, opts);
    if (target.kind === 'youtube') return this.restoreYouTubePost(post, target.embed, opts);
    return this.restoreEmbedPost(post, target.embed, opts);
  },
  restoreYouTubePost(
    this: Videos,
    post: HTMLElement,
    embed: Embed,
    { time, wantPaused, wantMuted, url }: RestoreOptions
  ) {
    const lite = youTubeLite(embed);
    if (!lite) return false;
    // Nothing to put back: a paused frame at the start (YouTube's pre-roll ad reads as 0). Reddit's still stays and the
    // player isn't woken, since lite-youtube always loads it with autoplay.
    if (wantPaused && !(time > 0.25) && !youTubeFrame(embed) && !lite.classList.contains('lyt-activated'))
      return true;
    if (this.directEmbed?.embed === embed || this.isDetailEmbed(embed)) {
      this.endDirectEmbed();
      if (this.isDetailEmbed(embed)) this.landing = '';
    }
    if (this.ePreview?.embed === embed) {
      const preview = this.ePreview;
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
    }
    this.stopWatchingFeedSound(embed);
    delete embed.dataset.rtEmbedUsed;
    this.uncover(embed);
    embed.dataset.rtStart = String(time);
    embed.dataset.rtMuted = String(wantMuted);
    embed.dataset.rtPaused = String(wantPaused);
    const unhandled = embed.dispatchEvent(
      new this.win.Event('rt-embed-restore', { bubbles: true, cancelable: true })
    );
    if (unhandled) {
      delete embed.dataset.rtStart;
      delete embed.dataset.rtMuted;
      delete embed.dataset.rtPaused;
    }
    const ytFrame = youTubeFrame(embed);
    const req = { time, paused: wantPaused, muted: wantPaused || wantMuted, restore: true };
    let directSent = false;
    if (ytFrame) {
      const state = this.frames.get(ytFrame) || this.frameState(ytFrame);
      state.restoringUntil = this.win.performance.now() + 3000;
      state.restoringPaused = wantPaused;
      if (state.direct || ytFrame.dataset.rtDirect === 'true') {
        this.postDirect(ytFrame, 'seek', req);
        directSent = true;
      } else if (this.expectDirect(ytFrame)) {
        state.directSeek = req;
      }
    }
    if (unhandled && !directSent) return false;
    if (this.active && this.startMode('embed') !== 'default') this.watchEmbed(embed);
    if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed))
      this.ensureShield(embed);
    let timer: number | undefined;
    const restore: PostRestore = {
      post,
      url,
      disposed: false,
      dispose: () => {
        if (restore.disposed) return;
        restore.disposed = true;
        this.win.clearTimeout(timer);
        if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
        this.activeRestores.delete(restore);
      }
    };
    this.postRestores.set(post, restore);
    this.activeRestores.add(restore);
    timer = this.win.setTimeout(() => restore.dispose(), 4500);
    return true;
  }
};
