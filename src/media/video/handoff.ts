import { env } from './env';
import { ANY_EMBED } from '../embed-frames';
import {
  BLURRED,
  CONTINUE_KEY,
  CONTINUE_MS,
  DETAIL_PLAYER,
  FEED_PLAYER,
  NSFW_GATE,
  PLAYERS,
  PLAYER_CONTROLS
} from './constants';
import { mediaKind, postId } from './helpers';
import type { Videos } from './controller';
import type { EventPath, PendingHandoff, Player, PromoteAction, VisualContinue } from './types';

export const handoffMethods = {
  // Follow the card's own permalink, so Reddit routes it and the playing preview continues into the post.
  openPost(this: Videos, player: Player) {
    const card = player.closest<HTMLElement>('shreddit-post'),
      id = card?.id?.replace(/^t3_/, '');
    if (!/^[a-z0-9]{1,10}$/i.test(id || '')) return false;
    const samePost = (href: string) => {
      try {
        const url = new URL(href, this.win.location.href);
        return url.origin === this.win.location.origin && postId(url.pathname) === id;
      } catch {
        return false;
      }
    };
    const links = [...card!.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(
      (link) =>
        !link.closest(PLAYERS) &&
        (!link.target || link.target === '_self') &&
        !link.hasAttribute('download') &&
        samePost(link.href)
    );
    let link =
      links.find((link) => link.slot === 'full-post-link') ||
      links.find((link) => link.slot === 'title') ||
      links[0];
    const temporary = !link;
    if (temporary) {
      const href = ['permalink', 'content-href']
        .map((name) => card!.getAttribute(name))
        .find((value) => value && samePost(value));
      link = this.doc.createElement('a');
      link.hidden = true;
      link.href = href || '/comments/' + id + '/';
      card!.append(link);
    }
    this.opening = link;
    try {
      link.click();
    } finally {
      this.opening = null;
      if (temporary) link.remove();
    }
    return true;
  },
  promotePreview(this: Videos, player: Player, action?: PromoteAction, wantSound: boolean | null = null) {
    const preview = this.previews.get(player);
    if (!preview || (!preview.played && !(action === 'control' && preview.active))) return;
    const video = preview.video;
    this.previews.delete(player);
    this.started.add(video);
    this.releaseMuted(player);
    if (this.hovered === player) this.stopHover();
    if (action === 'control') return;
    const unmute =
      wantSound !== null ? wantSound : action === 'here' || (action === 'open' && this.unmutePreview);
    if (action === 'open' && this.restartPreview) video.currentTime = 0;
    if (unmute && this.hasAudio(player, video)) this.fadeIn(video, this.targetVolume(video), player);
    else video.muted = true;
    if (video.paused) {
      this.continued.add(video);
      this.play(player, video)?.catch?.(() => this.continued.delete(video));
    }
  },
  remember(this: Videos, event: MouseEvent) {
    if (
      !this.configured ||
      (!event.isTrusted && !globalThis.__rtVideoControlTest && event.target !== this.opening) ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const path = event.composedPath() as EventPath;
    if (path.some((node) => node.matches?.('[data-rt-video-play]'))) return;
    const link = path.find((node) => node.matches?.('a[href]')) as HTMLAnchorElement | undefined;
    const result = path.find((node) => node.matches?.(env.SEARCH_RESULT));
    if (result) {
      if (link && !path.slice(0, path.indexOf(link)).some((node) => node.matches?.(PLAYER_CONTROLS)))
        this.openFromResult(link, result);
      return;
    }
    if (path.some((node) => node.matches?.(PLAYERS))) return;
    const card = path.find((node) => node.matches?.('shreddit-post'));
    if (!link || !card || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    const url = new URL(link.href, this.win.location.href),
      id = postId(url.pathname);
    if (
      url.origin !== this.win.location.origin ||
      !id ||
      card.id !== 't3_' + id ||
      postId(this.win.location.pathname) === id
    )
      return;
    this.cardOpen = !this.opening;
    try {
      this.rememberCard(card, id);
    } finally {
      this.cardOpen = false;
    }
  },
  // Preserve an active Media preview. Idle result tiles follow the direct-open policy.
  openFromResult(this: Videos, link: HTMLAnchorElement | undefined, result: HTMLElement) {
    if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
    let url;
    try {
      url = new URL(link.href, this.win.location.href);
    } catch {
      return;
    }
    const id = postId(url.pathname);
    if (url.origin !== this.win.location.origin || !id || postId(this.win.location.pathname) === id) return;
    this.resultOpen = { id, at: Date.now() };
    if (!result.matches(env.SEARCH_TILE)) return;
    const player = result.querySelector<Player>(env.Overlay.searchPlayer);
    if (player?.getAttribute('post-id') !== 't3_' + id || player.closest(BLURRED)) return;
    const time = env.Overlay.playingTime(this.video(player));
    if (time !== null)
      this.continueFromVisual({
        id,
        time,
        source: link.contains(player) ? 'media' : 'title',
        gif: env.Overlay.isGif(player)
      });
  },
  // Media and Visual search use the same detail-player handoff as feed previews.
  continueFromVisual(this: Videos, detail?: VisualContinue | null) {
    if (!this.configured || !this.continueOnOpen || !detail) return;
    const id = String(detail.id || '').toLowerCase(),
      time = Number(detail.time);
    if (!/^[a-z0-9]{1,10}$/.test(id) || !Number.isFinite(time) || time < 0) return;
    const muted =
      detail.gif === true ||
      (detail.source === 'viewer'
        ? detail.muted !== false
        : detail.source === 'title'
          ? this.cardClickAudio !== 'unmute'
          : !this.unmutePreview);
    this.clearHandoff();
    const saved = {
      id,
      owner: env.owner(this.doc),
      at: Date.now(),
      time: this.restartPreview ? 0 : time,
      muted,
      volume: this.volumeMemory && this.savedVolume?.volume! > 0 ? this.savedVolume!.volume : 0.5,
      rate: 1
    };
    this.pending = { saved, from: this.win.location.pathname, reached: false };
    this.saveHandoff();
    this.expiry = this.win.setTimeout(() => this.clearHandoff(), CONTINUE_MS);
  },
  // Called on the route change: the post Reddit has just opened is the result that was clicked.
  adoptResultOpen(this: Videos) {
    const open = this.resultOpen;
    this.resultOpen = null;
    if (
      !open ||
      Date.now() - open.at > CONTINUE_MS ||
      postId(this.win.location.pathname) !== open.id ||
      this.pending?.saved?.id === open.id
    )
      return;
    this.endDirect();
    this.endDirectEmbed();
    this.direct = null;
    this.directEmbed = null;
    this.directEmbedNone = false;
    this.landing = open.id;
  },
  rememberCard(this: Videos, card: HTMLElement, id: string) {
    const embed = [...card.querySelectorAll<HTMLElement>(ANY_EMBED)].find((node) => this.feedEmbed(node));
    if (embed && this.continueOnOpen && this.rememberEmbed(embed, id)) return;
    if (!this.continueOnOpen) return;
    const source = [...card.querySelectorAll<Player>(PLAYERS)].find(
      (player) => player.getAttribute('player-type') === FEED_PLAYER
    );
    const sourceVideo = source && this.video(source);
    const wasPreview = Boolean(sourceVideo && this.previews.get(source)?.video === sourceVideo);
    if (wasPreview) this.promotePreview(source!, 'open', this.wantOpenSound(true, { isPreview: true }));
    const nativePlaying = Boolean(
      source && this.startMode(mediaKind(source)) === 'default' && !this.previews.has(source)
    );
    if (
      !sourceVideo ||
      sourceVideo.paused ||
      sourceVideo.ended ||
      (!this.started.has(sourceVideo) && !nativePlaying) ||
      this.previews.has(source) ||
      source.closest(BLURRED)
    )
      return;
    if (this.cardOpen && !wasPreview) {
      const wantSound = this.wantOpenSound(sourceVideo.muted, { isPreview: false });
      if (wantSound && sourceVideo.muted && this.hasAudio(source, sourceVideo)) {
        this.started.add(sourceVideo);
        this.fadeIn(sourceVideo, this.targetVolume(sourceVideo), source);
      } else if (!wantSound && !sourceVideo.muted) sourceVideo.muted = true;
    }
    if (this.restartPreview) sourceVideo.currentTime = 0;
    this.clearHandoff();
    const saved = { id, owner: env.owner(this.doc), at: Date.now(), ...this.playback(sourceVideo) };
    if (this.restartPreview) saved.time = 0;
    const pending: PendingHandoff = (this.pending = {
      saved,
      source,
      sourceVideo,
      sourceCard: card,
      from: this.win.location.pathname,
      reached: false,
      reveal: this.revealedMediaGates.has(source.closest(NSFW_GATE))
    });
    this.saveHandoff();
    pending.held = !source.dispatchEvent(
      new this.win.Event('rt-hold-feed-video', { bubbles: true, cancelable: true })
    );
    this.expiry = this.win.setTimeout(() => this.clearHandoff(), CONTINUE_MS);
    if (pending.held || pending.reveal) {
      const watch = () => {
        if (this.pending !== pending || this.dead) return;
        this.handoff();
        if (this.pending === pending) this.win.requestAnimationFrame(watch);
      };
      this.win.requestAnimationFrame(watch);
    }
  },
  saveHandoff(this: Videos) {
    try {
      this.win.sessionStorage.setItem(CONTINUE_KEY, JSON.stringify(this.pending!.saved));
    } catch {}
  },
  clearHandoff(this: Videos) {
    this.win.clearTimeout(this.expiry);
    this.pending?.layoutObserver?.disconnect();
    this.releaseHeldVideo();
    this.pending = null;
    try {
      this.win.sessionStorage.removeItem(CONTINUE_KEY);
    } catch {}
  },
  releaseHeldVideo(this: Videos) {
    if (this.pending?.held) {
      this.pending.held = false;
      this.doc.dispatchEvent(new this.win.Event('rt-release-feed-video'));
    }
  },
  restoreHandoff(this: Videos) {
    let saved;
    try {
      saved = JSON.parse(this.win.sessionStorage.getItem(CONTINUE_KEY) || 'null');
    } catch {}
    if (
      saved &&
      saved.id === postId(this.win.location.pathname) &&
      saved.owner === env.owner(this.doc) &&
      Number.isFinite(saved.time) &&
      saved.time >= 0 &&
      Number.isFinite(saved.volume) &&
      saved.volume >= 0 &&
      saved.volume <= 1 &&
      Number.isFinite(saved.rate) &&
      saved.rate >= 0.25 &&
      saved.rate <= 4
    ) {
      this.pending = { saved, reached: true };
    } else if (saved) this.clearHandoff();
  },
  activeHandoff(this: Videos) {
    const pending = this.pending;
    if (!pending || this.dead) return null;
    const path = this.win.location.pathname,
      samePost = postId(path) === pending.saved.id,
      age = Date.now() - pending.saved.at;
    if (
      !this.continueOnOpen ||
      !(age >= 0 && age < CONTINUE_MS) ||
      (!samePost && (pending.reached || path !== pending.from))
    ) {
      this.clearHandoff();
      return null;
    }
    if (samePost) pending.reached = true;
    return pending;
  },
  updatePlayback(this: Videos, pending: PendingHandoff) {
    if (pending.sourceVideo?.isConnected) Object.assign(pending.saved, this.playback(pending.sourceVideo));
  },
  waitForDetailLayout(this: Videos, pending: PendingHandoff, player: Player) {
    if (!this.win.ResizeObserver) return false;
    const { width, height } = player.getBoundingClientRect();
    if (width && height) return false;
    if (pending.layoutTarget !== player) {
      pending.layoutObserver?.disconnect();
      pending.layoutTarget = player;
      pending.layoutObserver = new this.win.ResizeObserver(() => this.handoff());
      pending.layoutObserver.observe(player);
    }
    return true;
  },
  handoff(this: Videos) {
    const pending = this.activeHandoff();
    if (!pending?.reached) return;
    if (pending.held && !pending.sourceVideo!.isConnected) this.releaseHeldVideo();
    const { id } = pending.saved;
    const player = [
      ...this.doc.querySelectorAll(`[player-type="${DETAIL_PLAYER}"][post-id="t3_${id}"]:is(${PLAYERS})`)
    ].find((node) => !node.closest('shreddit-comment')) as Player | undefined;
    if (!this.readyPostMedia(player, pending, id)) return;
    if (pending.held && this.waitForDetailLayout(pending, player)) return;
    if (pending.held && player.checkVisibility?.({ visibilityProperty: true }) === false) return;
    if (pending.held) {
      if (player.localName === pending.source!.localName) {
        if (
          !player.dispatchEvent(
            new this.win.Event('rt-place-held-video', { bubbles: true, cancelable: true })
          )
        ) {
          pending.held = false;
          this.observeAfterMove(pending.source!);
          this.clearHandoff();
        }
        return;
      }
      this.releaseHeldVideo();
    }
    this.attach(player);
    const video = this.video(player);
    if (!video) return;
    if (video.readyState < 1) {
      if (pending.loadingVideo !== video) {
        pending.loadingVideo = video;
        player.dispatchEvent(new this.win.Event('rt-prepare-detail-video', { bubbles: true }));
      }
      return;
    }
    this.updatePlayback(pending);
    const { time, muted, volume, rate } = pending.saved;
    this.clearHandoff();
    this.previews.delete(player);
    delete player.dataset.rtAutoplayBlocked;
    if (pending.sourceVideo === video && !video.paused) return;
    if (pending.sourceVideo && !pending.sourceVideo.paused) pending.sourceVideo.pause();
    video.currentTime = Number.isFinite(video.duration)
      ? Math.min(time, Math.max(0, video.duration - 0.1))
      : time;
    video.playbackRate = rate;
    if (muted || mediaKind(player) === 'gif') {
      video.volume = volume;
      video.muted = true;
    } else this.fadeIn(video, volume, player);
    this.continued.add(video);
    this.play(player, video)?.catch?.(() => this.continued.delete(video));
  }
};
