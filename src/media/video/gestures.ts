import { env } from './env';
import { controlFrame, youTubeLite } from '../embed-frames';
import {
  FADE_MS,
  HOLD_2X_MOUSE_MS,
  HOLD_2X_TOUCH_MS,
  HOLD_PREVIEW_MS,
  HOLD_RING_MS,
  MEDIA_NODES,
  PLAYER_CONTROLS,
  PLAY_BUTTON,
  SEARCH_PLAYER,
  SOUND_CONTROL
} from './constants';
import { closedThread, commentOf, mediaKind } from './helpers';
import type { Videos } from './controller';
import type { Embed, EventPath, Hold2x, Player, VideoEl } from './types';

type Btn = HTMLButtonElement;

export const gesturesMethods = {
  startHold2x(this: Videos, event: PointerEvent, path: EventPath) {
    if (event.button > 0) return;
    const player = path.find((node) => node.matches?.(MEDIA_NODES));
    if (!player || closedThread(player) || mediaKind(player) === 'gif') return;
    const video = this.video(player);
    if (!video || video.paused || video.ended) return;
    if (path.some((node) => node.matches?.(PLAYER_CONTROLS + ',' + SOUND_CONTROL + ',' + PLAY_BUTTON)))
      return;
    if (path[0] !== video) return;
    const isTouch = event.pointerType === 'touch' || event.pointerType === 'pen';
    const rect = video.getBoundingClientRect();
    if (isTouch && rect.width > 0 && event.clientX - rect.left < rect.width * 0.6) return;
    this.endHold2x(false);
    const state: Hold2x = {
      player,
      video,
      x: event.clientX,
      y: event.clientY,
      rate: video.playbackRate || 1,
      engaged: false,
      pill: null,
      timer: null
    };
    state.timer = this.win.setTimeout(
      () => {
        if (this.hold2x !== state || this.dead || !video.isConnected || video.paused || video.ended) return;
        state.engaged = true;
        state.rate = video.playbackRate || 1;
        video.playbackRate = 2;
        const host = player.shadowRoot || player.parentElement || this.doc.body;
        if (
          host &&
          host !== this.doc.body &&
          host !== player.shadowRoot &&
          this.win.getComputedStyle(host as HTMLElement).position === 'static'
        ) {
          state.host = host as HTMLElement;
          state.hostPos = (host as HTMLElement).style.position;
          (host as HTMLElement).style.position = 'relative';
        }
        if (player.shadowRoot && this.win.getComputedStyle(player).position === 'static') {
          state.host = player;
          state.hostPos = player.style.position;
          player.style.position = 'relative';
        }
        const pill = this.doc.createElement('div');
        pill.dataset.rtSpeedPill = '';
        pill.textContent = '2× ▶▶';
        Object.assign(pill.style, {
          position: 'absolute',
          top: '12px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: '20',
          padding: '4px 10px',
          borderRadius: '999px',
          background: 'rgba(0,0,0,.78)',
          color: '#fff',
          font: '600 12px/16px system-ui,sans-serif',
          pointerEvents: 'none',
          letterSpacing: '0.02em'
        });
        host?.append(pill);
        state.pill = pill;
      },
      isTouch ? HOLD_2X_TOUCH_MS : HOLD_2X_MOUSE_MS
    );
    this.hold2x = state;
  },
  // Search Media tab on touch: holding a clip shows the loading ring and preloads it in parallel; once the hold
  // completes, muted playback latches on and keeps playing after lifting the finger. Holding a clip that is already
  // playing toggles it off. Moving the finger first (a scroll) or lifting early cancels cleanly.
  startHoldPreview(this: Videos, event: PointerEvent, path: EventPath) {
    this.endHoldPreview(false);
    if (
      event.button > 0 ||
      event.isPrimary === false ||
      !this.touch ||
      this.pending?.held ||
      this.embedPending?.held
    )
      return;
    const player = path.find((node) => node.matches?.(MEDIA_NODES));
    if (
      !player ||
      player.getAttribute('player-type') !== SEARCH_PLAYER ||
      !player.closest?.(env.SEARCH_TILE) ||
      closedThread(player)
    )
      return;
    // Only the player's own sliders and sound button are excluded: the tile's link and the big Play button wrap the clip.
    if (
      path
        .slice(0, path.indexOf(player))
        .some((node) =>
          node.matches?.(SOUND_CONTROL + ',input,[role="slider"],vds-time-slider,media-time-range')
        )
    )
      return;
    const video = this.video(player);
    const wasPlaying = Boolean(video && !video.paused);
    const overlayBtn = player.shadowRoot?.querySelector?.('[data-rt-video-play]') || null;
    const state = {
      player,
      overlayBtn,
      x: event.clientX,
      y: event.clientY,
      engaged: false,
      wasPlaying,
      preloading: false,
      prevMuted: video?.muted,
      ringTimer: 0,
      timer: 0
    };
    if (!wasPlaying) {
      state.ringTimer = this.win.setTimeout(() => {
        if (this.holdPreview !== state || this.dead || !player.isConnected) return;
        state.preloading = true;
        if (!state.overlayBtn)
          state.overlayBtn = player.shadowRoot?.querySelector?.('[data-rt-video-play]') || null;
        env.Overlay.loading(state.overlayBtn, true);
        this.attach(player);
        const v = this.video(player);
        if (v && v.paused) {
          state.prevMuted = v.muted;
          v.muted = true;
          if (v.preload === 'none' || !v.preload) v.preload = 'auto';
          this.holdFeed(player);
          if (v.readyState === 0 && (v.currentSrc || v.getAttribute('src'))) {
            try {
              v.load?.();
            } catch {}
          }
        }
      }, HOLD_RING_MS);
    }
    state.timer = this.win.setTimeout(() => {
      if (this.holdPreview !== state || this.dead || !player.isConnected) return;
      state.engaged = true;
      if (state.wasPlaying) {
        if (this.hovered === player) this.stopHover();
        else {
          const v = this.video(player);
          if (v && !v.paused) v.pause();
        }
        return;
      }
      this.stopHover();
      this.hovered = player;
      this.viewing = false;
      if (!this.startPreview(player, true)) env.Overlay.loading(state.overlayBtn, false);
    }, HOLD_PREVIEW_MS);
    this.holdPreview = state;
  },
  endHoldPreview(this: Videos, released = false) {
    const state = this.holdPreview;
    if (!state) return;
    this.holdPreview = null;
    this.win.clearTimeout(state.ringTimer);
    this.win.clearTimeout(state.timer);
    if (!state.engaged) {
      if (state.preloading) {
        env.Overlay.loading(state.overlayBtn, false);
        const v = this.video(state.player);
        if (v && v.paused && this.hovered !== state.player) {
          this.releaseMuted(state.player);
          if (typeof state.prevMuted === 'boolean') v.muted = state.prevMuted;
        }
      }
      return;
    }
    if (released) {
      this.suppressClickUntil = performance.now() + 500;
      this.suppressClickTarget = state.player.closest(env.SEARCH_TILE) || state.player;
    }
  },
  endHold2x(this: Videos, swallowClick = false) {
    if (!this.hold2x) return;
    const h = this.hold2x;
    this.hold2x = null;
    this.win.clearTimeout(h.timer!);
    if (h.engaged) {
      try {
        h.video.playbackRate = h.rate;
      } catch {}
      h.pill?.remove();
      if (h.host) h.host.style.position = h.hostPos || '';
      if (swallowClick) {
        this.suppressClickUntil = performance.now() + 120;
        this.suppressClickTarget = h.player;
      }
    }
  },
  enterFullscreen(this: Videos, player: Player, video: VideoEl) {
    const btn = player?.shadowRoot?.querySelector?.<Btn>('.fullscreen-button, [aria-label*="fullscreen" i]');
    if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
      btn.click();
      return;
    }
    if (typeof player?.requestFullscreen === 'function') {
      Promise.resolve(player.requestFullscreen()).catch(() => {});
      return;
    }
    if (typeof video?.requestFullscreen === 'function') {
      Promise.resolve(video.requestFullscreen()).catch(() => {});
      return;
    }
    if (typeof video?.webkitEnterFullscreen === 'function') {
      try {
        video.webkitEnterFullscreen();
      } catch {}
    }
  },
  enterEmbedFullscreen(this: Videos, embed: Embed) {
    const frame = youTubeLite(embed)?.querySelector('iframe') || controlFrame(embed);
    if (typeof frame?.requestFullscreen === 'function') {
      Promise.resolve(frame.requestFullscreen()).catch(() => {});
      return;
    }
    if (typeof embed?.requestFullscreen === 'function') {
      Promise.resolve(embed.requestFullscreen()).catch(() => {});
    }
  },
  exitMini(this: Videos, dismissed = false) {
    if (!this.mini) return;
    if (this.mini.slot) this.io?.unobserve(this.mini.slot);
    this.mini = null;
    this.doc.dispatchEvent(new this.win.Event('rt-mini-exit'));
  },
  // Sound is turned on through Reddit's own volume state (the page bridge), so the post's player keeps it, then comes
  // in over 200 ms instead of at full volume.
  fadeIn(this: Videos, video: VideoEl, volume: number, player?: Player) {
    player?.dispatchEvent(new this.win.Event('rt-video-sound', { bubbles: true }));
    if (!(volume > 0)) {
      video.muted = false;
      return;
    }
    const begin = performance.now();
    this.fading.set(video, volume);
    video.volume = 0;
    video.muted = false;
    const step = () => {
      if (this.fading.get(video) !== volume || this.dead) return;
      const t = Math.min(1, (performance.now() - begin) / FADE_MS);
      video.volume = volume * t;
      if (t < 1) this.win.setTimeout(step, 16);
      else this.fading.delete(video);
    };
    step();
  },
  // Unified Click & Audio Interaction Matrix with strict click-target isolation (video surface only; controls/card stay native).
  handleVideoClick(
    this: Videos,
    player: Player,
    video: VideoEl | null,
    event: PointerEvent,
    path: EventPath
  ) {
    if (!video) return;
    const restore = this.playerRestores?.get(player);
    if (restore) {
      const target = restore.time;
      restore.dispose();
      if (target > 0.25 && video.readyState >= 1 && video.currentTime < 0.25) {
        const clamped =
          Number.isFinite(video.duration) && video.duration > 0
            ? Math.min(target, Math.max(0, video.duration - 0.1))
            : target;
        try {
          video.currentTime = clamped;
        } catch {}
      }
    }
    const preview = this.previews.get(player);
    const isPreview = Boolean(preview && preview.video === video);
    // GIFs are strictly independent and never inherit video click/audio rules.
    if (mediaKind(player) === 'gif') {
      if (isPreview) {
        this.previews.delete(player);
        this.started.add(video);
        if (this.hovered === player) {
          this.hovered = null;
          this.viewing = false;
        }
      }
      return;
    }
    if (path.some((node) => node.matches?.(SOUND_CONTROL))) {
      if (isPreview) this.promotePreview(player, 'control');
      else if (!video.paused) this.started.add(video);
      return;
    }
    const playButton = path.some((node) => node.matches?.(PLAY_BUTTON));
    if (playButton) {
      if (isPreview) {
        if (!preview!.played) {
          this.stopHover();
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        const wantSound = this.clickAction === 'default' ? true : this.clickAudio === 'unmute';
        this.promotePreview(player, 'inline', wantSound);
      }
      return;
    }
    // Strict isolation: never intercept native player controls (captions, scrubber, fullscreen, settings, links).
    if (path.some((node) => node.matches?.(PLAYER_CONTROLS))) return;
    if (path[0] !== video) return;
    if (isPreview && !preview!.played) {
      this.stopHover();
      return;
    }
    const action = this.clickAction,
      wantSound = this.clickAudio === 'unmute';
    const detailOrComment = this.isDetailMedia(player) || Boolean(commentOf(player));
    const effective = action === 'open' && detailOrComment ? 'inline' : action;
    if (effective === 'default') {
      if (isPreview) {
        this.previews.delete(player);
        this.started.add(video);
        if (this.hovered === player) {
          this.hovered = null;
          this.viewing = false;
        }
      } else if (!video.paused) this.started.add(video);
      return;
    }
    if (effective === 'open') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!isPreview && !video.paused) {
        this.started.add(video);
        if (wantSound && video.muted && this.hasAudio(player, video))
          this.fadeIn(video, this.targetVolume(video), player);
      }
      if (this.openPost(player)) {
        if (isPreview && !this.continueOnOpen) this.promotePreview(player, 'inline', wantSound);
        return;
      }
    }
    if (effective === 'fullscreen') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (isPreview) {
        this.promotePreview(player, 'inline', wantSound);
      } else {
        this.started.add(video);
        if (wantSound && video.muted && this.hasAudio(player, video))
          this.fadeIn(video, this.targetVolume(video), player);
        else if (!wantSound) video.muted = true;
        if (video.paused) this.play(player, video)?.catch?.(() => {});
      }
      this.enterFullscreen(player, video);
      return;
    }
    // effective === 'inline' (Play/Control in feed):
    if (!video.paused) {
      if (video.muted) {
        if (wantSound && this.hasAudio(player, video)) {
          // Unmute-first priority: 1st click unmutes in place without pausing; 2nd click passes through to pause.
          event.preventDefault();
          event.stopImmediatePropagation();
          if (isPreview) this.promotePreview(player, 'inline', true);
          else {
            this.started.add(video);
            this.fadeIn(video, this.targetVolume(video), player);
          }
          return;
        }
        if (isPreview) {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.promotePreview(player, 'inline', false);
          return;
        }
        return; // Already user-owned muted (or silent video): pass through to native pause.
      }
      if (isPreview) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.promotePreview(player, 'inline', true);
      }
      return; // Already playing & unmuted: 2nd click passes through to native pause.
    }
    // Paused video clicked with inline action: start playing with chosen clickAudio.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (isPreview) {
      this.promotePreview(player, 'inline', wantSound);
      return;
    }
    this.started.add(video);
    if (wantSound && this.hasAudio(player, video)) this.fadeIn(video, this.targetVolume(video), player);
    else video.muted = true;
    this.play(player, video)?.catch?.(() => {});
  }
};
