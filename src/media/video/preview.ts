import { env } from './env';
import { ANY_EMBED } from '../embed-frames';
import { HOVER_MS, LEAVE_MS, PLAY_SETTLE_MS, PREVIEW_STALL_MS, kinds } from './constants';
import { closedThread, mediaKind } from './helpers';
import type { Videos } from './controller';
import type { EventPath, Frame, FrameState, HoverEvent, Player, Preview, VideoEl } from './types';

type PathNode = Node & { host?: PathNode };
type EP = EventPath;

export const previewMethods = {
  desiredLoop(this: Videos, video: VideoEl) {
    if (this.loopPolicy === 'always') return true;
    if (this.loopPolicy === 'never') return false;
    if (this.loopPolicy === 'short')
      return Number.isFinite(video.duration) && video.duration > 0 && video.duration < 30;
    return null;
  },
  // The video's own loop value is kept the first time a policy changes it, and put back for Default.
  applyLoopPolicy(this: Videos, player: Player, video: VideoEl | null) {
    if (!video || mediaKind(player) === 'gif') return;
    this.loopOriginal ||= new WeakMap();
    if (this.loopPolicy === 'default' || !this.active) {
      if (this.loopOriginal.has(video)) {
        video.loop = this.loopOriginal.get(video)!;
        this.loopOriginal.delete(video);
      }
      return;
    }
    const want = this.desiredLoop(video);
    if (want === null) return;
    if (!this.loopOriginal.has(video)) this.loopOriginal.set(video, video.loop);
    video.loop = want;
  },
  hover(this: Videos, event: HoverEvent) {
    if (
      !this.configured ||
      this.pending?.held ||
      this.embedPending?.held ||
      event.pointerType !== 'mouse' ||
      this.doc.documentElement.hasAttribute('data-rt-vs-viewer') ||
      (!event.isTrusted && !globalThis.__rtVideoControlTest)
    )
      return;
    const path = event.composedPath() as EventPath,
      to = event.relatedTarget as Node | null,
      within = (node: Node | null, root: Node) =>
        Boolean(node?.nodeType && (node === root || root.contains(node)));
    if (this.embedHover(event, path, to, within)) return;
    const current = this.hovered,
      card = current && this.cardOf(current),
      player = this.pointerPlayer(path);
    if (event.type === 'pointerout') {
      if (
        !current ||
        (player === current &&
          (within(to, current) ||
            (current.matches(env.Overlay.searchPlayer) &&
              current.closest('a[href]') &&
              within(to, current.closest('a[href]')!))))
      )
        return;
      const preview = this.previews.get(current);
      // Before it plays, the preview is the player's alone; once playing, it belongs to the card.
      if (!preview?.active || !preview.played) {
        if (player === current) this.stopHover();
        return;
      }
      if (!path.includes(card!) || within(to, card!) || this.menuHeldPosts?.has(card)) return;
      this.win.clearTimeout(this.leaveTimer);
      this.leaveTimer = this.win.setTimeout(() => {
        if (this.hovered === current && !this.menuHeldPosts?.has(card)) this.stopHover();
      }, LEAVE_MS);
      return;
    }
    if (current && path.includes(card!)) this.win.clearTimeout(this.leaveTimer);
    if (
      !player ||
      this.startMode(mediaKind(player)) !== 'preview' ||
      !this.previewable(player) ||
      event.buttons ||
      current === player
    )
      return;
    if (this.menuHeldPosts?.has(this.cardOf(player))) return;
    if (within(to, player)) return;
    this.stopHover();
    this.hovered = player;
    this.hoverTimer = this.win.setTimeout(() => this.startPreview(player), HOVER_MS);
  },
  // Access went away while the player is on the page: it returns to its own behaviour (docs/popup-settings-spec.md, A5).
  letGo(this: Videos, frame: Frame, state: FrameState) {
    if (this.ePreview?.frame?.frame === frame || this.ePreview?.ytFrame === frame) this.stopEmbed();
    this.postDirect(frame, 'detach');
    this.win.clearTimeout(state.helloTimer!);
    state.helloTimer = null;
    state.direct = false;
    state.lapsed = false;
    state.progress = null;
    state.directSound = '';
    state.directPlayback = '';
    state.queue.clear();
    delete frame.dataset.rtDirect;
  },
  // Access came back: a player that already holds the script answers hello. One that loaded meanwhile has no script
  // until it loads again, so it is not waited for (A6).
  takeBack(this: Videos, frame: Frame, state: FrameState) {
    if (state.direct) return;
    state.lapsed = true;
    state.directSound = '';
    state.directPlayback = '';
    this.postDirect(frame, 'attach');
  },
  // A pointer already resting on a video gets no new pointerover: when settings arrive, a player attaches, the tab
  // shows again or scrolling stops, the media under the last known pointer position is treated as just hovered
  // (docs/feed-controls-ux-plan.md, 11).
  recheckPointer(this: Videos) {
    if (
      !this.active ||
      this.dead ||
      !this.configured ||
      !this.pointer ||
      this.doc.hidden ||
      this.hovered ||
      this.ePreview
    )
      return;
    if (!kinds.some((kind) => this.startMode(kind) === 'preview')) return;
    const target = this.doc.elementFromPoint?.(this.pointer.x, this.pointer.y);
    if (!target) return;
    const path: EventTarget[] = [];
    for (let node: PathNode | null = target; node; node = node.parentNode || node.host!) path.push(node);
    path.push(this.win);
    if (!this.pointerPlayer(path as EP) && !(path as EP).some((node) => node.matches?.(ANY_EMBED))) return;
    this.hover({
      type: 'pointerover',
      pointerType: 'mouse',
      isTrusted: true,
      buttons: 0,
      relatedTarget: null,
      composedPath: () => path
    });
  },
  // A failed start must not leave the player marked as hovered or in view: every later pointerover inside it, and every
  // in-view pick, would then return early until another video was played by hand.
  abandonPreview(this: Videos, player: Player, retry = false) {
    if (this.hovered === player) {
      this.win.clearTimeout(this.hoverTimer);
      this.hovered = null;
      this.viewing = false;
    }
    if (retry) this.retryPreview = player;
  },
  startPreview(this: Videos, player: Player, activated = false) {
    const video = this.video(player);
    if (this.hovered !== player) return false;
    if (!player.isConnected) {
      this.abandonPreview(player);
      return false;
    }
    if (
      this.doc.hidden ||
      closedThread(player) ||
      this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
    ) {
      this.abandonPreview(player);
      return false;
    }
    // Not hydrated yet: try again once the player attaches or reports metadata.
    if (!video) {
      this.abandonPreview(player, true);
      return false;
    }
    if (!video.paused || video.ended || this.started.has(video)) {
      this.abandonPreview(player);
      return false;
    }
    if (mediaKind(player) !== 'gif')
      for (const other of this.players) {
        const media = this.video(other);
        if (mediaKind(other) !== 'gif' && media && !media.paused && this.started.has(media)) {
          this.abandonPreview(player);
          return false;
        }
      }
    const restore = this.playerRestores?.get(player);
    let resumeTime = 0;
    if (restore) {
      const target = restore.time;
      restore.dispose();
      if (target > 0.25) {
        if (video.readyState >= 1 && Math.abs(video.currentTime - target) > 0.25) {
          const clamped =
            Number.isFinite(video.duration) && video.duration > 0
              ? Math.min(target, Math.max(0, video.duration - 0.1))
              : target;
          try {
            video.currentTime = clamped;
          } catch {}
        } else if (video.readyState < 1) resumeTime = target;
      }
    }
    if (this.retryPreview === player) this.retryPreview = null;
    this.attach(player);
    const previous = this.previews.get(player);
    const preview = {
      video,
      muted: video.muted,
      active: true,
      played: previous?.video === video && previous.played,
      resumeTime
    };
    this.previews.set(player, preview);
    video.muted = true;
    this.holdFeed(player);
    if (
      activated ||
      video.readyState >= 1 ||
      (player.matches(env.Overlay.searchPlayer) && video.getAttribute('src'))
    )
      this.playPreview(player, preview);
    // A preview that never gets metadata or never plays is dropped, so the next hover or pick can try again.
    this.win.clearTimeout(this.previewWatch);
    this.previewWatch = this.win.setTimeout(() => {
      if (
        this.previews.get(player) === preview &&
        preview.active &&
        preview.video.paused &&
        this.hovered === player
      )
        this.failPreview();
    }, PREVIEW_STALL_MS);
    return true;
  },
  startLoop(this: Videos, player: Player, activated = false) {
    const video = this.video(player);
    if (!video || this.started.has(video)) return;
    if (this.loops.get(player) === video) {
      if (activated) this.playLoop(player, video);
      return;
    }
    this.loops.set(player, video);
    video.muted = true;
    video.loop = true;
    this.holdFeed(player);
    if (activated || video.readyState >= 1) this.playLoop(player, video);
  },
  playLoop(this: Videos, player: Player, video: VideoEl) {
    if (!closedThread(player) && video.paused)
      this.play(player, video)?.catch?.(() => {
        if (this.loops.get(player) !== video || !video.paused) return;
        this.loopNeedsActivation = true;
        this.stopLoop(player);
      });
  },
  // Previews and automatic loops hold Reddit's player muted (page bridge, rt-prepare-feed-preview); this hands it back.
  // Previews and loops hold Reddit's player muted (page bridge). The level it keeps meanwhile is the remembered one when
  // Remember volume has one; otherwise the bridge takes Reddit's saved level.
  holdFeed(this: Videos, player: Player) {
    const level = this.volumeMemory && this.savedVolume?.volume! > 0 ? this.savedVolume!.volume : null;
    if (level !== null) player.dataset.rtHoldLevel = String(level);
    else delete player.dataset.rtHoldLevel;
    player.dispatchEvent(new this.win.Event('rt-prepare-feed-preview', { bubbles: true }));
  },
  releaseMuted(this: Videos, player?: Player | null) {
    player?.dispatchEvent?.(new this.win.Event('rt-release-feed-preview', { bubbles: true }));
  },
  stopLoop(this: Videos, player: Player) {
    const video = this.loops.get(player);
    this.loops.delete(player);
    if (video) this.releaseMuted(player);
    if (video && !video.paused) video.pause();
  },
  // Playback goes through Reddit's own player (page bridge) so its controls show the playing state; a direct
  // <video>.play() left Reddit's play icon and poster up (measured 2026-11-19).
  play(this: Videos, player: Player, video: VideoEl) {
    if (!player.dispatchEvent(new this.win.Event('rt-play-video', { bubbles: true, cancelable: true }))) {
      // Reddit's own player took the start and swallows its outcome: settle by whether the video is playing soon after,
      // so a refused start still reaches the callers' fallbacks.
      return new Promise<void>((resolve, reject) => {
        if (!video.paused) {
          resolve();
          return;
        }
        let timer = 0;
        const done = (ok: boolean) => {
          this.win.clearTimeout(timer);
          video.removeEventListener('playing', onPlay);
          ok ? resolve() : reject(Error('Playback did not start.'));
        };
        const onPlay = () => done(true);
        video.addEventListener('playing', onPlay);
        timer = this.win.setTimeout(() => done(!video.paused), PLAY_SETTLE_MS);
      });
    }
    return video.play();
  },
  playPreview(this: Videos, player: Player, preview: Preview) {
    if (preview.requested || this.hovered !== player) return;
    preview.requested = true;
    const { video } = preview;
    const waiting = () =>
      this.hovered === player && this.previews.get(player) === preview && preview.active && video.paused;
    this.play(player, video)?.catch?.(async () => {
      if (!waiting()) return;
      // A Media tile's native controller can decline playback while its viewport state catches up.
      // The same muted video can start directly without waiting for another hover or a click.
      if (player.matches(env.Overlay.searchPlayer) && (video.currentSrc || video.getAttribute('src'))) {
        try {
          await video.play();
          return;
        } catch {}
      }
      if (waiting()) this.failPreview();
    });
  },
  failPreview(this: Videos) {
    this.previewNeedsActivation = this.viewing ? 'view' : 'hover';
    this.stopHover();
  },
  stopHover(this: Videos) {
    this.stopEmbed();
    this.win.clearTimeout(this.hoverTimer);
    this.win.clearTimeout(this.leaveTimer);
    this.viewing = false;
    const player = this.hovered;
    this.hovered = null;
    if (player) env.Overlay.loading(player.shadowRoot?.querySelector?.('[data-rt-video-play]'), false);
    const preview = player && this.previews.get(player);
    if (!preview?.active) return;
    preview.active = false;
    preview.video.pause();
    this.releaseMuted(player);
    preview.video.muted = preview.muted;
    if (!preview.played) this.previews.delete(player!);
  }
};
