import { env } from './env';
import { ANY_EMBED, EMBED, controlFrame, youTubeFrame } from '../embed-frames';
import {
  COMMENT,
  DETAIL_PLAYER,
  DISCOVERY_NODES,
  EMBED_UI,
  GESTURE_MS,
  MEDIA_NODES,
  PLAYERS
} from './constants';
import { closedThread, commentOf, feedPlayer, mediaKind, postId } from './helpers';
import type { Videos } from './controller';
import type { Embed, EventPath, FrameState, Player, VideoEl } from './types';

export const scanMethods = {
  schedule(this: Videos) {
    if (this.scanTimer || this.dead || !this.active) return;
    this.scanTimer = this.win.setTimeout(() => {
      this.scanTimer = 0;
      this.scan();
    }, 200);
  },
  handleMutations(this: Videos, records: MutationRecord[]) {
    if (this.dead || !this.active) return;
    const media = new Set<HTMLElement>();
    let collapsed = false;
    for (const record of records) {
      const target = record.target as HTMLElement;
      if (target.closest?.(EMBED_UI)) continue;
      if (record.attributeName === 'collapsed' && target.matches(COMMENT)) collapsed = true;
      if (record.attributeName === 'blurred') {
        for (const node of target.querySelectorAll<HTMLElement>(DISCOVERY_NODES)) media.add(node);
        continue;
      }
      for (const node of [...record.addedNodes, ...record.removedNodes] as HTMLElement[]) {
        if (node.nodeType !== 1 || node.matches(EMBED_UI)) continue;
        const parent = target.closest?.<HTMLElement>(DISCOVERY_NODES);
        if (parent) media.add(parent);
        if (node.matches(DISCOVERY_NODES)) media.add(node);
        for (const descendant of node.querySelectorAll<HTMLElement>(DISCOVERY_NODES)) media.add(descendant);
      }
    }
    if (collapsed) this.syncCommentVisibility();
    if (!media.size) return;
    const connected = [];
    const embeds = [];
    for (const node of media) {
      if (!node.isConnected) {
        this.forgetMedia(node);
        continue;
      }
      if (node.matches(ANY_EMBED)) embeds.push(node);
      else if (node.matches(MEDIA_NODES)) connected.push(node);
    }
    this.scanMedia(connected, embeds);
  },
  forgetMedia(this: Videos, node: HTMLElement) {
    this.posterNodes.delete(node);
    this.stopDeferringPoster(node);
    this.manageViewport(node, false);
    const observer = this.watchedEmbeds.get(node);
    if (observer) {
      observer.disconnect();
      this.watchedEmbeds.delete(node);
    }
    if (node.matches(ANY_EMBED)) {
      this.dropFrameState(controlFrame(node));
      this.dropFrameState(youTubeFrame(node));
    }
    if (this.ePreview?.embed === node) this.stopEmbed();
    if (this.hovered === node) this.stopHover();
    this.stopWatchingFeedSound(node);
    this.feedEmbeds.delete(node);
    this.detailEmbeds.delete(node);
    this.embedAway.delete(node);
    this.stopLoop(node);
    this.players.delete(node);
    this.previews.delete(node);
    this.io?.unobserve(node);
  },
  scan(this: Videos) {
    if (!this.active || this.dead) return;
    for (const node of this.posterNodes) if (!node.isConnected) this.posterNodes.delete(node);
    for (const node of this.managedViewport) if (!node.isConnected) this.manageViewport(node, false);
    for (const [embed, observer] of this.watchedEmbeds)
      if (!embed.isConnected) {
        observer.disconnect();
        this.watchedEmbeds.delete(embed);
      }
    for (const node of this.posterDeferred) if (!node.isConnected) this.stopDeferringPoster(node);
    for (const embed of this.feedSoundEmbeds)
      if (!embed.isConnected || !this.feedEmbed(embed)) this.stopWatchingFeedSound(embed);
    for (const embed of this.feedEmbeds)
      if (!embed.isConnected || this.isDetailEmbed(embed)) {
        if (this.ePreview?.embed === embed) this.stopEmbed();
        this.feedEmbeds.delete(embed);
        this.io?.unobserve(embed);
      }
    if (this.ePreview?.embed && !this.ePreview.embed.isConnected) this.stopEmbed();
    for (const player of this.players)
      if (!player.isConnected) {
        this.forgetMedia(player);
      }
    for (const embed of this.detailEmbeds)
      if (!embed.isConnected || !this.isDetailEmbed(embed)) {
        this.detailEmbeds.delete(embed);
        this.embedAway.delete(embed);
        this.io?.unobserve(embed);
        this.manageViewport(embed, false);
      }
    this.scanMedia(this.doc.querySelectorAll(MEDIA_NODES), this.doc.querySelectorAll<HTMLElement>(ANY_EMBED));
  },
  scanMedia(this: Videos, players: Iterable<Player>, embeds: Iterable<Embed>) {
    const embedOverride = this.startMode('embed') !== 'default';
    const manageDetail = this.scrollAway !== 'default';
    const attachedNow = new Set<Player>();
    for (const player of players) {
      const had = this.players.has(player);
      this.attach(player);
      env.Overlay.styleNative(player.shadowRoot?.querySelector('shreddit-media-ui')?.shadowRoot);
      if (feedPlayer(player)) env.Overlay.bindPlayer(player);
      if (!had && this.players.has(player)) attachedNow.add(player);
      if (this.startMode(mediaKind(player)) !== 'default' && feedPlayer(player)) this.observePoster(player);
      if (player.matches(PLAYERS)) this.manageViewport(player, manageDetail && this.isDetailMedia(player));
    }
    this._lastAttached = attachedNow;
    if (attachedNow.size || (this.retryPreview && !this.retryPreview.isConnected)) this.retryPreview = null;
    if (attachedNow.size) this.recheckPointer();
    for (const embed of embeds) {
      if (embedOverride) {
        this.watchEmbed(embed);
        if (this.configured && this.stillWanted(embed)) this.observePoster(embed);
      }
      const frame = controlFrame(embed) || youTubeFrame(embed),
        state = frame && this.frameState(frame);
      if (state) this.framePolicy(frame, this.blockEmbedLinks(!this.isDetailEmbed(embed)));
      if (!this.isDetailEmbed(embed)) {
        if (
          embedOverride &&
          !this.feedEmbeds.has(embed) &&
          (this.feedEmbed(embed) || this.stillWanted(embed))
        ) {
          this.feedEmbeds.add(embed);
          this.io?.observe(embed);
        }
        continue;
      }
      if (manageDetail) this.trackDetailEmbed(embed, state);
    }
    if (this.configured && embedOverride) this.parkIdle(embeds);
    this.handoff();
    this.embedHandoff();
    this.applyDirect();
    this.applyDirectEmbed();
  },
  trackDetailEmbed(this: Videos, embed: Embed, state?: FrameState | null) {
    if (this.scrollAway === 'default') return;
    if (!this.detailEmbeds.has(embed)) {
      this.detailEmbeds.add(embed);
      this.io?.observe(embed);
    }
    if (state === undefined) {
      const frame = controlFrame(embed);
      state = frame && this.frameState(frame);
    }
    this.manageViewport(
      embed,
      embed.matches(EMBED) || Boolean(state && (state.direct || state.kind !== 'flags'))
    );
  },
  attach(this: Videos, player: Player) {
    const direct = player.matches('video'),
      root = direct ? player : player.shadowRoot;
    if (this.players.has(player) || !root) return;
    this.players.add(player);
    this.io?.observe(player);
    if (this.inView && !this.viewing) this.settle();
    const video = this.video(player);
    if (video && mediaKind(player) !== 'gif') {
      this.applyLoopPolicy(player, video);
      if (this.volumeMemory && this.savedVolume && !this.previews.get(player)?.active)
        this.applySavedVolume(player, video, false);
    }
    if (this.attached.has(player)) return;
    this.attached.add(player);
    if (direct) player.controls = true;
    root.addEventListener(
      'play',
      (event) => {
        if (this.active && !this.dead) this.onPlay(player, event);
      },
      true
    );
    root.addEventListener(
      'timeupdate',
      (event) => {
        if (this.active && !this.dead) this.onTime(event);
      },
      true
    );
    root.addEventListener(
      'pause',
      (event) => {
        if (!this.active || this.dead) return;
        if ((event.target as VideoEl).paused) this.continued.delete(event.target as VideoEl);
        if (
          this.direct?.phase === 'trial' &&
          this.direct.video === (event.target as VideoEl) &&
          !this.userStarted(player)
        )
          this.directFallback(this.direct);
      },
      true
    );
    // Reddit re-applies its saved volume when a video starts; a preview stays muted until it plays for real.
    root.addEventListener(
      'volumechange',
      (event) => {
        if (!this.active || this.dead) return;
        const preview = this.previews.get(player);
        if (
          preview?.active &&
          preview.video === (event.target as VideoEl) &&
          !(event.target as VideoEl).muted
        ) {
          (event.target as VideoEl).muted = true;
          return;
        }
        if (this.directKeepsMuted(player, event.target as VideoEl)) return;
        if (
          this.volumeMemory &&
          mediaKind(player) !== 'gif' &&
          !this.fading.has(event.target as VideoEl) &&
          (this.started.has(event.target as VideoEl) || this.userStarted(player))
        ) {
          this.recordVolume(event.target as VideoEl);
        }
      },
      true
    );
    root.addEventListener(
      'durationchange',
      (event) => {
        if (!this.active || this.dead) return;
        if (mediaKind(player) !== 'gif') this.applyLoopPolicy(player, event.target as VideoEl);
      },
      true
    );
    root.addEventListener(
      'ended',
      (event) => {
        if (!this.active || this.dead || mediaKind(player) === 'gif') return;
        const v = event.target as VideoEl,
          want = this.desiredLoop(v);
        if (want === true) {
          v.currentTime = 0;
          this.play(player, v)?.catch?.(() => {});
        } else if (want === false) {
          this.endedAt.set(player, performance.now());
        }
      },
      true
    );
    root.addEventListener(
      'loadedmetadata',
      (event) => {
        if (!this.active || this.dead) return;
        const preview = this.previews.get(player);
        if (mediaKind(player) !== 'gif') {
          this.applyLoopPolicy(player, event.target as VideoEl);
          if (this.volumeMemory && this.savedVolume && !preview?.active)
            this.applySavedVolume(player, event.target as VideoEl, false);
        }
        if (preview?.active && preview.video === (event.target as VideoEl)) {
          if (
            preview.resumeTime > 0.25 &&
            Math.abs((event.target as VideoEl).currentTime - preview.resumeTime) > 0.25
          ) {
            const clamped =
              Number.isFinite((event.target as VideoEl).duration) && (event.target as VideoEl).duration > 0
                ? Math.min(preview.resumeTime, Math.max(0, (event.target as VideoEl).duration - 0.1))
                : preview.resumeTime;
            try {
              (event.target as VideoEl).currentTime = clamped;
            } catch {}
            preview.resumeTime = 0;
          }
          this.playPreview(player, preview);
        } else if (this.retryPreview === player) {
          this.retryPreview = null;
          this.recheckPointer();
          if (this.inView) this.settle();
        }
        if (this.loops.get(player) === event.target) this.playLoop(player, event.target as VideoEl);
        if (this.away.get(player)?.loading) this.resumeAway(player);
        this.handoff();
        this.applyDirect();
      },
      true
    );
    if (
      (commentOf(player) || (player.matches(env.Overlay.searchPlayer) && player.closest(env.SEARCH_TILE))) &&
      video &&
      !video.paused &&
      this.blocksStart(player)
    )
      this.block(player, video);
  },
  video(this: Videos, player: Player) {
    return player.matches('video') ? player : player.shadowRoot?.querySelector('video') || null;
  },
  isDetailMedia(this: Videos, player: Player) {
    const id = postId(this.win.location.pathname),
      comment = commentOf(player);
    return Boolean(
      id &&
        (comment
          ? comment.getAttribute('postid') === 't3_' + id
          : player.getAttribute('player-type') === DETAIL_PLAYER &&
            player.getAttribute('post-id') === 't3_' + id)
    );
  },
  isDetailEmbed(this: Videos, embed?: Embed | null) {
    const id = postId(this.win.location.pathname);
    return Boolean(
      id &&
        embed?.closest('shreddit-post')?.id === 't3_' + id &&
        !embed.closest('shreddit-feed,shreddit-comment')
    );
  },
  manageViewport(this: Videos, node: HTMLElement, enabled?: boolean) {
    if (enabled) {
      if (this.managedViewport.has(node)) return;
      if (
        !node.dispatchEvent(
          new this.win.Event('rt-manage-media-viewport', { bubbles: true, cancelable: true })
        )
      )
        this.managedViewport.add(node);
    } else if (this.managedViewport.delete(node)) {
      node.dispatchEvent(new this.win.Event('rt-restore-media-viewport', { bubbles: true }));
    }
  },
  userStarted(this: Videos, player: Player) {
    return performance.now() - this.gesture.at < GESTURE_MS && this.gesture.path.includes(player);
  },
  previewable(this: Videos, player: Player) {
    return feedPlayer(player) || Boolean(commentOf(player) && !closedThread(player));
  },
  syncCommentVisibility(this: Videos) {
    for (const player of this.players) {
      if (!closedThread(player)) continue;
      if (this.hovered === player) this.stopHover();
      this.stopLoop(player);
      this.away.delete(player);
      delete player.dataset.rtPausedAway;
      const video = this.video(player);
      if (video && !video.paused) video.pause();
    }
    if (this.inView) this.settle();
  },
  // A preview belongs to its post card: moving to the title, flair or votes keeps it; leaving the card pauses it.
  cardOf(this: Videos, player: Player): HTMLElement {
    return (
      (commentOf(player) ? player.closest('figure') : player.closest(env.SEARCH_TILE + ',shreddit-post')) ||
      player.parentElement ||
      player
    );
  },
  pointerPlayer(this: Videos, path: EventPath) {
    return (
      path.find((node) => node.matches?.(MEDIA_NODES)) ||
      path
        .find((node) => node.matches?.(env.SEARCH_TILE + ' a[href]'))
        ?.querySelector(env.Overlay.searchPlayer)
    );
  }
};
