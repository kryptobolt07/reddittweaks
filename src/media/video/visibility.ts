import { env } from './env';
import { ANY_EMBED, EMBED, controlFrame, embedOfFrame, liteYouTube, youTubeFrame } from '../embed-frames';
import { AUTOPLAY_MS, DETAIL_PLAYER, DWELL_MS, IN_VIEW, MEDIA_NODES, PLAYERS, kinds } from './constants';
import { closedThread, commentOf, mediaKind, postId, viewMode } from './helpers';
import type { Videos } from './controller';
import type { Embed, EmbedPreview, Player, VideoEl } from './types';

type E = Embed;

export const visibilityMethods = {
  onPlay(this: Videos, player: Player, event: Event) {
    const video = event.target as VideoEl;
    if (!(video instanceof (this.doc.defaultView?.HTMLMediaElement || HTMLMediaElement))) return;
    if (closedThread(player)) {
      video.pause();
      return;
    }
    if (
      player.matches(env.Overlay.searchPlayer) &&
      player.closest(env.SEARCH_TILE) &&
      this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
    ) {
      video.pause();
      return;
    }
    const kind = mediaKind(player);
    if (kind !== 'gif') this.applyLoopPolicy(player, video);
    if (this.loops.get(player) === video) return;
    if (this.directPlay(player, video)) return;
    if (this.continued.has(video)) {
      this.exclusive(video);
      return;
    }
    const preview = this.previews.get(player);
    if (preview?.active && preview.video === video) {
      preview.played = true;
      this.exclusive(video);
      return;
    }
    const userStarted = this.userStarted(player);
    const restore = this.playerRestores?.get(player);
    if (restore && restore.wantPaused && !userStarted) {
      restore.suppressPlay(video);
      return;
    }
    if (
      kind !== 'gif' &&
      !userStarted &&
      this.desiredLoop(video) === false &&
      performance.now() - (this.endedAt.get(player) ?? -Infinity) < 200
    ) {
      video.pause();
      return;
    }
    if (userStarted) {
      this.started.add(video);
      this.previews.delete(player);
      this.away.delete(player);
      this.miniDismissed.delete(player);
      if (kind !== 'gif' && this.volumeMemory && this.savedVolume) this.applySavedVolume(player, video, true);
    } else {
      this.started.delete(video);
      if (this.blocksStart(player, kind)) {
        this.block(player, video);
        return;
      }
      if (kind !== 'gif' && this.volumeMemory && this.savedVolume)
        this.applySavedVolume(player, video, false);
    }
    delete player.dataset.rtAutoplayBlocked;
    this.exclusive(video);
  },
  // One video plays at a time (opt-in enhancement): whatever starts pauses the rest (GIFs and held post moves excluded).
  exclusive(this: Videos, source: HTMLElement) {
    if (!this.singleVideo) return;
    const origin =
      source.matches?.('video') && commentOf(source)
        ? source
        : (source.getRootNode?.() as ShadowRoot | undefined)?.host;
    if (origin?.matches?.(MEDIA_NODES) && mediaKind(origin) === 'gif') return;
    for (const embed of this.embedAway) if (embed !== source) this.embedAway.delete(embed);
    for (const player of this.players) {
      const video = this.video(player);
      if (
        !video ||
        video === source ||
        video.paused ||
        mediaKind(player) === 'gif' ||
        this.pending?.sourceVideo === video
      )
        continue;
      if (this.previews.get(player)?.active && this.hovered === player) {
        this.stopHover();
        continue;
      }
      video.pause();
    }
    // Players Reddit inserted since the last scan aren't registered yet but can already be playing.
    for (const player of this.doc.querySelectorAll<Player>(PLAYERS)) {
      if (this.players.has(player) || mediaKind(player) === 'gif') continue;
      const video = this.video(player);
      if (video && video !== source && !video.paused && this.pending?.sourceVideo !== video) video.pause();
    }
    if (this.ePreview && this.ePreview.embed !== source) this.stopEmbed();
    for (const [frame, state] of this.frames)
      if (
        (state.kind !== 'flags' || state.direct) &&
        frame.isConnected &&
        !(this.embedPending?.held && frame === this.embedPending.frame) &&
        embedOfFrame(frame) !== source
      )
        this.command(frame, 'pause');
    // Feed players that have played go back to their image (only when embedStart is overridden).
    if (this.startMode('embed') !== 'default') {
      for (const embed of this.doc.querySelectorAll<HTMLElement>(ANY_EMBED))
        if (
          embed !== source &&
          (embed.dataset.rtEmbedUsed === '1' ||
            youTubeFrame(embed) ||
            this.frames.get(controlFrame(embed)!)?.played)
        )
          this.rest(embed);
    }
    source.dispatchEvent(new this.win.Event('rt-media-exclusive', { bubbles: true, composed: true }));
  },
  // Reddit keeps the page it is leaving on screen until the destination renders, and may keep it detached for Back;
  // its videos and embeds kept playing (and sounding) meanwhile. After a route change, media that doesn't belong to
  // the destination is paused, except a video carried into the post (continue on open) or the mini player.
  queueLeftBehind(this: Videos) {
    for (const timer of this.leftBehindTimers || []) this.win.clearTimeout(timer);
    this.leftBehindTimers = [0, 500, 1500].map((delay) =>
      this.win.setTimeout(() => this.pauseLeftBehind(), delay)
    );
  },
  pauseLeftBehind(this: Videos) {
    if (this.dead || !this.active) return;
    const id = postId(this.win.location.pathname),
      pending = this.activeHandoff();
    const keep = new Set(
      [pending?.source, pending?.sourceVideo, this.mini?.node, this.mini?.slot].filter(Boolean) as Element[]
    );
    const belongs = (node: Element) => {
      if (keep.has(node) || [...keep].some((kept) => kept.contains?.(node) || node.contains?.(kept)))
        return true;
      if (id) {
        const post = node.closest?.('shreddit-post');
        return Boolean(
          commentOf(node) || post?.id === 't3_' + id || node.getAttribute?.('post-id') === 't3_' + id
        );
      }
      // A feed: only a post page's own detail media is left behind.
      return (
        node.getAttribute?.('player-type') !== DETAIL_PLAYER &&
        !node.closest?.('shreddit-post[view-context="CommentsPage"]')
      );
    };
    for (const player of this.doc.querySelectorAll<Player>(PLAYERS)) {
      const video = this.video(player);
      if (!video || video.paused || belongs(player)) continue;
      video.pause();
    }
    for (const [frame, state] of this.frames) {
      const embed = embedOfFrame(frame);
      if (!frame.isConnected || !embed || belongs(embed)) continue;
      if (state.playing && (state.kind !== 'flags' || state.direct)) this.command(frame, 'pause');
    }
    for (const embed of this.doc.querySelectorAll<HTMLElement>(EMBED))
      if (embed.dataset.rtEmbedState === 'playing' && !belongs(embed))
        embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
  },
  block(this: Videos, player: Player, video: VideoEl) {
    if (this.previews.get(player)?.active) return;
    video.pause();
    player.dataset.rtAutoplayBlocked = 'true';
  },
  onTime(this: Videos, event: Event) {
    if (this.pending?.sourceVideo === event.target) this.updatePlayback(this.pending);
  },
  observeAfterMove(this: Videos, player: Player) {
    this.manageViewport(player, this.scrollAway !== 'default' && this.isDetailMedia(player));
    if (!this.io) return;
    this.visibilityReady.set(player, Infinity);
    this.io.unobserve(player);
    // Discard feed geometry and wait for the relocated player to paint in the post (after its flight, if it flies).
    const observe = () =>
      this.win.requestAnimationFrame(() => {
        if (this.dead || !this.active) return;
        this.visibilityReady.set(player, this.win.performance.now());
        if (player.isConnected && this.players.has(player)) this.io!.observe(player);
      });
    if (player.hasAttribute('data-rt-video-flying'))
      player.addEventListener('rt-video-placed', observe, { once: true });
    else this.win.requestAnimationFrame(observe);
  },
  onVisibility(this: Videos, entries: IntersectionObserverEntry[]) {
    if (!this.active || this.dead) return;
    const pending = this.activeHandoff();
    // Feed layout settling without a scroll (cards loading in) also picks a phone preview.
    if (this.inView && !this.viewing) this.settle();
    for (const entry of entries) {
      const player = entry.target as Player,
        ready = this.visibilityReady.get(player);
      if (entry.intersectionRatio > 0 && this.direct && !this.direct.ended && this.direct.player === player)
        this.applyDirect();
      if (this.mini && (player === this.mini.slot || (player === this.mini.node && !this.mini.slot))) {
        if (entry.intersectionRatio >= 0.5) this.exitMini(false);
        continue;
      }
      if (this.feedSoundEmbeds.has(player)) {
        if (entry.intersectionRatio === 0) {
          if (liteYouTube(player))
            player.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
          else {
            const frame = controlFrame(player);
            if (frame) this.command(frame, 'pause');
          }
          this.rest(player, true);
        }
        continue;
      }
      if (this.detailEmbeds.has(player)) {
        this.onEmbedVisibility(player, entry.intersectionRatio);
        continue;
      }
      if (this.feedEmbeds.has(player)) {
        if (player === this.ePreview?.embed && entry.intersectionRatio < 0.5) this.stopEmbed();
        if (entry.intersectionRatio > 0) this.paintPoster(player);
        continue;
      }
      if (
        (ready !== undefined && !(entry.time >= ready)) ||
        (player === pending?.source && (pending.held || pending.reached))
      )
        continue;
      // A post's own video pauses or floats once fully out of view and resumes/docks when half is back;
      // a feed video pauses when less than half of it is on screen and stays paused.
      const detail = player.getAttribute('player-type') === DETAIL_PLAYER || Boolean(commentOf(player)),
        ratio = entry.intersectionRatio;
      if (ratio < 0.5 && this.loops.has(player)) this.stopLoop(player);
      const away = this.away.get(player);
      if (away) away.visible = ratio >= 0.5;
      if (ratio >= 0.5) {
        if (detail) this.resumeAway(player);
        continue;
      }
      if (detail && ratio > 0) continue;
      if (player === this.hovered) this.stopHover();
      if (this.scrollAway === 'default') continue;
      const video = this.video(player);
      if (!video || video.paused || video.ended) continue;
      if (
        this.scrollAway === 'mini' &&
        detail &&
        !commentOf(player) &&
        mediaKind(player) !== 'gif' &&
        !this.mini &&
        !this.miniDismissed.has(player)
      ) {
        if (!player.dispatchEvent(new this.win.Event('rt-mini-enter', { bubbles: true, cancelable: true }))) {
          const slot = this.doc.querySelector('[data-rt-mini-slot]');
          this.mini = { node: player, slot };
          if (slot) this.io?.observe(slot);
          continue;
        }
      }
      if (this.pauseAway || (this.scrollAway === 'mini' && !this.miniDismissed.has(player) && !this.mini)) {
        video.pause();
        player.dataset.rtPausedAway = 'true';
        if (detail) this.away.set(player, { video, time: video.currentTime, visible: false });
      }
    }
  },
  resumeAway(this: Videos, player: Player) {
    const away = this.away.get(player),
      video = this.video(player);
    if (!away || this.scrollAway === 'default' || this.doc.hidden || closedThread(player)) {
      this.away.delete(player);
      return;
    }
    if (!away.visible) return;
    if (video !== away.video || !video.paused || video.ended) {
      this.away.delete(player);
      return;
    }
    // Reddit may have unloaded the source while it was far away: reload it, then resume at the same time.
    if (video.readyState < 1) {
      if (!away.loading) {
        away.loading = true;
        if (player === video) video.load();
        else if (commentOf(player)) this.holdFeed(player);
        else player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
      }
      return;
    }
    this.away.delete(player);
    delete player.dataset.rtPausedAway;
    if (Math.abs(video.currentTime - away.time) > 0.25) video.currentTime = away.time;
    this.continued.add(video);
    this.play(player, video)?.catch?.(() => this.continued.delete(video));
  },
  onEmbedVisibility(this: Videos, embed: Embed, ratio: number) {
    if (this.scrollAway === 'default' || !this.isDetailEmbed(embed) || this.doc.hidden) return;
    const youtube = liteYouTube(embed),
      frame = youtube ? null : controlFrame(embed);
    if (ratio >= 0.5) {
      if (this.mini?.node === embed) {
        this.exitMini(false);
        return;
      }
      if (!this.embedAway.delete(embed)) return;
      if (youtube) embed.dispatchEvent(new this.win.Event('rt-embed-return', { bubbles: true }));
      else if (frame) this.command(frame, 'play');
      return;
    }
    if (ratio > 0 || this.embedAway.has(embed)) return;
    let playing = false;
    if (youtube) {
      embed.dispatchEvent(new this.win.Event('rt-embed-snapshot', { bubbles: true }));
      playing = embed.dataset.rtEmbedState === 'playing';
    } else if (frame) {
      playing = Boolean(this.frames.get(frame)?.playing);
    }
    if (this.scrollAway === 'mini' && playing && !this.mini && !this.miniDismissed.has(embed)) {
      if (!embed.dispatchEvent(new this.win.Event('rt-mini-enter', { bubbles: true, cancelable: true }))) {
        this.mini = { node: embed, slot: null };
        return;
      }
      // Firefox / no moveBefore: gracefully fall back to pause & resume.
    }
    if (youtube) {
      const state = embed.dataset.rtEmbedState;
      if (state === 'playing') this.embedAway.add(embed);
      if (state !== 'paused')
        embed.dispatchEvent(new this.win.Event('rt-embed-offscreen', { bubbles: true }));
    } else if (frame && playing) {
      if (this.command(frame, 'pause')) this.embedAway.add(embed);
    }
  },
  settle(this: Videos) {
    this.win.clearTimeout(this.settleTimer);
    this.win.clearTimeout(this.dwellTimer);
    const modes = kinds.map((kind) => this.startMode(kind));
    if (modes.includes('autoplay'))
      this.settleTimer = this.win.setTimeout(() => this.pickInView(false), AUTOPLAY_MS);
    if (this.touch && modes.includes('preview'))
      this.dwellTimer = this.win.setTimeout(() => this.pickInView(true), DWELL_MS);
  },
  // After scrolling stops, the feed video at least 60 % visible and nearest the middle of the screen previews, one at a
  // time; a playing preview keeps going while it stays at least half on screen.
  pickInView(this: Videos, settled = true, activated = false) {
    if (
      this.dead ||
      !this.active ||
      this.doc.hidden ||
      this.pending?.held ||
      this.embedPending?.held ||
      this.doc.documentElement.hasAttribute('data-rt-vs-viewer')
    )
      return;
    // Once the viewer has taken over an embed, a nearby automatic preview cannot steal playback or its controls.
    if (
      [...this.feedSoundEmbeds].some(
        (embed) => embed.isConnected && this.feedEmbed(embed) && !this.outsideViewport(embed)
      )
    )
      return;
    const height = this.win.innerHeight,
      middle = height / 2;
    let best: Player | null = null,
      distance = Infinity;
    const candidates = [...this.players]
      .filter((player) => this.previewable(player))
      .concat([...this.doc.querySelectorAll<Embed>(ANY_EMBED)].filter((embed) => this.feedEmbed(embed)));
    for (const node of candidates) {
      if (
        this.menuHeldPosts?.has(node) ||
        this.menuHeldPosts?.has(node.closest?.('shreddit-post')) ||
        this.menuHeldPosts?.has(this.cardOf(node))
      )
        continue;
      const kind = mediaKind(node),
        mode = this.startMode(kind);
      if (!node.isConnected || !viewMode(mode, this.touch) || (mode === 'preview' && !settled)) continue;
      if (kind === 'embed' && node.dataset.rtEmbedUsed === '1') continue;
      const box = node.getBoundingClientRect();
      if (!(box.height > 0)) continue;
      const shown = (Math.min(box.top + box.height, height) - Math.max(box.top, 0)) / box.height,
        gap = Math.abs(box.top + box.height / 2 - middle);
      if (kind === 'gif') {
        if (shown >= IN_VIEW) this.startLoop(node, activated);
        else if (shown < 0.5) this.stopLoop(node);
        continue;
      }
      if (shown >= IN_VIEW && gap < distance) {
        best = node;
        distance = gap;
      }
    }
    if (
      best &&
      ((best === this.hovered &&
        this.previews.get(best)?.active &&
        !(activated && this.video(best)?.paused)) ||
        best === this.ePreview?.embed)
    )
      return;
    if ((this.hovered && !this.viewing) || (this.ePreview && !this.ePreview.view)) return;
    if (
      !settled &&
      this.startMode(mediaKind(this.hovered || this.ePreview?.embed)) === 'preview' &&
      (this.viewing || this.ePreview?.view)
    )
      return;
    this.stopHover();
    if (!best) return;
    if (best.matches(ANY_EMBED)) {
      const preview = (this.ePreview = { embed: best, card: best.closest<E>('shreddit-post')!, view: true });
      this.startEmbed(preview);
      return;
    }
    this.hovered = best;
    this.viewing = true;
    this.startPreview(best, activated);
  }
};
