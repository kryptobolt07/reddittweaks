import { controlFrame, vimeoLite } from '../embed-frames';
import { flagged, frameEvent, idleSource } from '../embed-protocol';
import { DETAIL_PLAYER } from './constants';
import { commentOf } from './helpers';
import type { Videos } from './controller';
import type { Embed, Player, PlayerRestore, PostRestore, RestoreOptions, VideoEl } from './types';

export const postRestoreMethods = {
  restoreNativePost(
    this: Videos,
    post: HTMLElement,
    player: Player,
    { time, wantPaused, wantMuted, url }: RestoreOptions
  ) {
    const initialVideo = this.video(player);
    if (!initialVideo) return false;
    if (this.direct?.player === player || this.isDetailMedia(player)) {
      this.endDirect();
      if (this.isDetailMedia(player)) this.landing = '';
    }
    this.playerRestores.get(player)?.dispose?.();
    if (this.active) this.attach(player);
    this.started.delete(initialVideo);
    this.continued.delete(initialVideo);
    this.away.delete(player);
    delete player.dataset.rtPausedAway;
    delete player.dataset.rtAutoplayBlocked;
    if (this.hovered === player && !this.previews.get(player)?.active) this.abandonPreview(player);
    const clamp = (video: VideoEl) =>
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.min(time, Math.max(0, video.duration - 0.1))
        : time;
    const restore: PlayerRestore = {
      post,
      player,
      url,
      time,
      wantPaused,
      wantMuted,
      video: null,
      prepared: new WeakSet(),
      heldFeedMuted: false,
      disposed: false,
      timer: 0,
      obs: null,
      suppressPlay: (video: VideoEl) => {
        if (restore.disposed) return;
        if (video.readyState >= 1) {
          const target = clamp(video);
          if (Math.abs(video.currentTime - target) > 0.25) {
            try {
              video.currentTime = target;
            } catch {}
          }
        }
        if (!video.paused) video.pause();
      },
      dispose: () => {
        if (restore.disposed) return;
        restore.disposed = true;
        this.win.clearTimeout(restore.timer);
        restore.obs?.disconnect();
        restore.obs = null;
        unbindVideo(restore.video);
        player.removeEventListener('pointerdown', onUserInput, true);
        player.removeEventListener('keydown', onUserInput, true);
        if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
        if (this.playerRestores.get(player) === restore) this.playerRestores.delete(player);
        this.activeRestores.delete(restore);
        if (restore.heldFeedMuted) {
          restore.heldFeedMuted = false;
          this.releaseMuted(player);
          const v = restore.video;
          if (v?.isConnected && v.paused && !this.previews.get(player)?.active) v.muted = wantMuted;
        }
      }
    };
    const restoreDeadline = performance.now() + 10000;
    const refreshTimer = () => {
      this.win.clearTimeout(restore.timer);
      restore.timer = this.win.setTimeout(
        () => restore.dispose(),
        Math.min(3500, restoreDeadline - performance.now())
      );
    };
    const prepare = (video: VideoEl | null) => {
      if (!video || video.readyState >= 1 || restore.prepared.has(video)) return;
      restore.prepared.add(video);
      if (player === video) {
        try {
          video.load?.();
        } catch {}
        return;
      }
      if (player.getAttribute?.('player-type') === DETAIL_PLAYER && !commentOf(player)) {
        player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
      } else {
        restore.heldFeedMuted = true;
        this.holdFeed(player);
      }
      if (video.readyState === 0 && (video.currentSrc || video.getAttribute('src'))) {
        try {
          video.load?.();
        } catch {}
      }
    };
    const apply = (video: VideoEl | null) => {
      if (restore.disposed || this.dead || !player.isConnected) {
        if (!player.isConnected) restore.dispose();
        return;
      }
      if (!video?.isConnected) return;
      if (this.previews.get(player)?.active && this.previews.get(player)!.video === video) {
        restore.dispose();
        return;
      }
      if (this.started.has(video) || this.userStarted(player)) {
        if (video.readyState >= 1 && time > 0.25 && video.currentTime < 0.25) {
          try {
            video.currentTime = clamp(video);
          } catch {}
        }
        restore.dispose();
        return;
      }
      if (video.readyState < 1) {
        prepare(video);
        if (wantPaused && !video.paused) video.pause();
        return;
      }
      const target = clamp(video);
      if (Math.abs(video.currentTime - target) > 0.25) {
        try {
          video.currentTime = target;
        } catch {}
      }
      if (wantPaused) {
        if (!video.paused) video.pause();
        if (wantMuted && !video.muted) video.muted = true;
        else if (!wantMuted && !restore.heldFeedMuted && video.muted) video.muted = false;
        return;
      }
      video.muted = wantMuted;
      if (video.paused) {
        this.continued.add(video);
        this.play(player, video)?.catch?.(() => this.continued.delete(video));
      }
      restore.dispose();
    };
    const onMeta = (event: Event) => apply(event.currentTarget as VideoEl);
    const onEmptied = (event: Event) => {
      const v = event.currentTarget as VideoEl;
      restore.prepared.delete(v);
      refreshTimer();
      prepare(v);
    };
    const onNativePlay = (event: Event) => {
      const v = event.currentTarget as VideoEl;
      if (this.previews.get(player)?.active && this.previews.get(player)!.video === v) {
        restore.dispose();
        return;
      }
      if (this.started.has(v) || this.userStarted(player)) {
        if (v.readyState >= 1 && time > 0.25 && v.currentTime < 0.25) {
          try {
            v.currentTime = clamp(v);
          } catch {}
        }
        restore.dispose();
        return;
      }
      if (wantPaused) apply(v);
    };
    const onTimeUpdate = (event: Event) => {
      const v = event.currentTarget as VideoEl;
      if (restore.disposed || !wantPaused || v.readyState < 1) return;
      if (this.previews.get(player)?.active && this.previews.get(player)!.video === v) {
        restore.dispose();
        return;
      }
      if (time > 0.5 && v.currentTime < 0.25) {
        try {
          v.currentTime = clamp(v);
        } catch {}
      }
      if (!v.paused && !this.started.has(v) && !this.userStarted(player)) v.pause();
    };
    const onUserInput = (event: Event) => {
      if (!event.isTrusted && !globalThis.__rtVideoControlTest) return;
      const v = this.video(player);
      if (v && v.readyState >= 1 && time > 0.25 && v.currentTime < 0.25) {
        try {
          v.currentTime = clamp(v);
        } catch {}
      }
      restore.dispose();
    };
    const unbindVideo = (video: VideoEl | null) => {
      if (!video) return;
      for (const type of ['loadedmetadata', 'loadeddata', 'canplay']) video.removeEventListener(type, onMeta);
      video.removeEventListener('emptied', onEmptied);
      video.removeEventListener('play', onNativePlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
    };
    const bindVideo = (video: VideoEl | null) => {
      if (!video || restore.video === video) return;
      unbindVideo(restore.video);
      restore.video = video;
      this.started.delete(video);
      this.continued.delete(video);
      for (const type of ['loadedmetadata', 'loadeddata', 'canplay']) video.addEventListener(type, onMeta);
      video.addEventListener('emptied', onEmptied);
      video.addEventListener('play', onNativePlay);
      video.addEventListener('timeupdate', onTimeUpdate);
    };
    this.postRestores.set(post, restore);
    this.playerRestores.set(player, restore);
    this.activeRestores.add(restore);
    player.addEventListener('pointerdown', onUserInput, true);
    player.addEventListener('keydown', onUserInput, true);
    if (player !== initialVideo && player.shadowRoot && typeof this.win.MutationObserver === 'function') {
      restore.obs = new this.win.MutationObserver(() => {
        if (restore.disposed) return;
        const current = this.video(player);
        if (current && current !== restore.video) {
          bindVideo(current);
          refreshTimer();
          apply(current);
        }
      });
      restore.obs.observe(player.shadowRoot, { childList: true, subtree: true });
    }
    refreshTimer();
    bindVideo(initialVideo);
    apply(initialVideo);
    return true;
  },
  restoreEmbedPost(
    this: Videos,
    post: HTMLElement,
    embed: Embed,
    { time, wantPaused, wantMuted, url }: RestoreOptions
  ) {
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
      this.restoreHost(preview);
    }
    this.stopWatchingFeedSound(embed);
    delete embed.dataset.rtEmbedUsed;
    this.uncover(embed);
    let frame = controlFrame(embed),
      activatedVimeo = false;
    if (!frame && vimeoLite(embed)) {
      frame = controlFrame(embed, wantPaused || wantMuted ? 'muted' : 'audible');
      activatedVimeo = Boolean(frame);
      delete embed.dataset.rtEmbedUsed;
      this.stopWatchingFeedSound(embed);
    }
    if (!frame) return false;
    if (activatedVimeo && wantPaused) {
      try {
        const u = new URL(frame.getAttribute('src') || '', this.win.location.href);
        u.searchParams.set('autoplay', '0');
        u.searchParams.set('muted', '1');
        if (time > 0.25 && !u.hash) u.hash = 't=' + Math.floor(time) + 's';
        frame.setAttribute('src', u.href);
      } catch {}
    } else if (frame.dataset.rtParked) {
      const original = frame.dataset.rtSrc || '';
      this.unpark(embed, frame, wantPaused ? idleSource(original) : flagged(original, !wantMuted));
    }
    const state = this.frameState(frame);
    state.restoringUntil = this.win.performance.now() + 3000;
    state.restoringPaused = wantPaused;
    if (wantPaused) {
      state.playing = false;
      state.pendingStart = null;
    }
    const req = { time, paused: wantPaused, muted: wantPaused || wantMuted, restore: true };
    const isDirect = Boolean(state.direct || frame.dataset.rtDirect === 'true' || this.expectDirect(frame));
    let passiveListener: ((event: MessageEvent) => void) | null = null,
      timer = 0;
    const restore: PostRestore = {
      post,
      url,
      disposed: false,
      dispose: () => {
        if (restore.disposed) return;
        restore.disposed = true;
        this.win.clearTimeout(timer);
        if (passiveListener) this.win.removeEventListener('message', passiveListener);
        passiveListener = null;
        if (this.postRestores.get(post) === restore) this.postRestores.delete(post);
        this.activeRestores.delete(restore);
      }
    };
    const sendProtocol = () => {
      const msgs = [];
      if (state.kind === 'vimeo') {
        msgs.push(JSON.stringify({ method: 'setMuted', value: wantPaused || wantMuted }));
        msgs.push(JSON.stringify({ method: 'setCurrentTime', value: time }));
        msgs.push(JSON.stringify({ method: wantPaused ? 'pause' : 'play' }));
      } else if (state.kind === 'playerjs') {
        msgs.push(
          JSON.stringify({
            context: 'player.js',
            version: '0.0.11',
            method: wantPaused || wantMuted ? 'mute' : 'unmute'
          })
        );
        msgs.push(
          JSON.stringify({ context: 'player.js', version: '0.0.11', method: 'setCurrentTime', value: time })
        );
        msgs.push(
          JSON.stringify({ context: 'player.js', version: '0.0.11', method: wantPaused ? 'pause' : 'play' })
        );
      } else if (state.kind === 'youtube') {
        msgs.push(
          JSON.stringify({ event: 'command', func: wantPaused || wantMuted ? 'mute' : 'unMute', args: [] })
        );
        msgs.push(JSON.stringify({ event: 'command', func: 'seekTo', args: [time, true] }));
        msgs.push(
          JSON.stringify({ event: 'command', func: wantPaused ? 'pauseVideo' : 'playVideo', args: [] })
        );
      }
      if (msgs.length) {
        state.commandAt = this.win.performance.now();
        for (const data of msgs) this.post(frame, data);
        state.queue.delete('restore');
        state.queue.set('restore', msgs);
      }
    };
    if (isDirect) {
      if (state.direct || frame.dataset.rtDirect === 'true') {
        this.postDirect(frame, 'seek', req);
      } else {
        state.directSeek = req;
        this.postDirect(frame, 'seek', req);
      }
      if (!this.active && !state.direct) {
        passiveListener = (event: MessageEvent) => {
          if (restore.disposed || !frame.isConnected) return;
          if (
            event.source === frame.contentWindow &&
            event.data?.rtMedia === 'hello' &&
            event.origin === this.embedOrigin(frame)
          ) {
            this.postDirect(frame, 'seek', req);
            restore.dispose();
          }
        };
        this.win.addEventListener('message', passiveListener);
      }
    } else {
      sendProtocol();
      if (!this.active && state.kind !== 'flags') {
        passiveListener = (event: MessageEvent) => {
          if (restore.disposed || !frame.isConnected || event.source !== frame.contentWindow) return;
          const ev = frameEvent(state.kind, event.data);
          if (ev === 'ready') {
            sendProtocol();
            restore.dispose();
          }
        };
        this.win.addEventListener('message', passiveListener);
      }
    }
    if (this.active && this.startMode('embed') === 'preview' && this.feedEmbed(embed))
      this.ensureShield(embed);
    this.postRestores.set(post, restore);
    this.activeRestores.add(restore);
    timer = this.win.setTimeout(() => restore.dispose(), 4000);
    return true;
  }
};
