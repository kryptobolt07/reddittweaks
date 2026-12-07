import {
  ANY_EMBED,
  EMBED,
  allowAutoplay,
  controlFrame,
  embedAddress,
  liteYouTube,
  rawFrame,
  vimeoLite,
  youTubeFrame,
  youTubeLite
} from '../embed-frames';
import { flagged, isYouTubeSource } from '../embed-protocol';
import { BLURRED, EMBED_UI, HOVER_MS, LEAVE_MS } from './constants';
import { postId } from './helpers';
import type { Videos } from './controller';
import type { Embed, EmbedPreview, EventPath, Frame, HoverEvent, Layout } from './types';

type El = Element;

export const embedMethods = {
  releaseParkedEmbeds(this: Videos) {
    for (const embed of this.doc.querySelectorAll<HTMLElement>(ANY_EMBED)) {
      this.uncover(embed);
      this.dropShield(embed);
      const frame = controlFrame(embed);
      if (frame?.dataset.rtParked) {
        const original = frame.dataset.rtSrc || '';
        delete frame.dataset.rtParked;
        delete frame.dataset.rtSrc;
        if (original) frame.setAttribute('src', original);
      } else {
        const direct = frame || youTubeFrame(embed);
        if (direct && this.frames.get(direct)?.direct) {
          this.postDirect(direct, 'preview', { on: false });
          this.postDirect(direct, 'release');
        }
      }
    }
  },
  // Iframes Reddit adds inside an embed (when it comes near the screen) are caught before they load, unless chosen.
  watchEmbed(this: Videos, embed: Embed) {
    if (!embed.shadowRoot || this.watchedEmbeds.has(embed)) return;
    const root = embed.shadowRoot;
    const observer = new this.win.MutationObserver((records) => {
      if (
        records.every(
          (record) =>
            (record.target as El).closest?.(EMBED_UI) ||
            [...record.addedNodes, ...record.removedNodes].every((node) => (node as El).matches?.(EMBED_UI))
        )
      )
        return;
      if (
        this.dead ||
        !this.active ||
        !this.configured ||
        !this.feedEmbed(embed) ||
        this.ePreview?.embed === embed ||
        this.embedPending?.source === embed ||
        embed.dataset.rtEmbedUsed === '1'
      )
        return;
      const frame = controlFrame(embed);
      if (frame && root.querySelector('[data-rt-pre-still]')) this.awaitDraw(frame);
      this.observePoster(embed);
      this.syncIdleEmbed(embed);
      this.paintPoster(embed);
      if (this.startMode('embed') === 'preview') this.ensureShield(embed);
      this.recheckPointer();
    });
    observer.observe(embed.shadowRoot, { childList: true, subtree: true });
    this.watchedEmbeds.set(embed, observer);
  },
  unpark(this: Videos, embed: Embed, frame: Frame, src?: string, layout?: Layout | null) {
    if (!frame.dataset.rtParked) return false;
    const original = frame.dataset.rtSrc || '';
    delete frame.dataset.rtParked;
    delete frame.dataset.rtSrc;
    const state = this.frames.get(frame);
    if (state) {
      state.noHello = false;
      state.probe = false;
    }
    this.awaitDraw(frame);
    this.uncover(embed);
    this.paintPoster(embed, layout);
    allowAutoplay(frame);
    frame.setAttribute('src', src || original);
    return true;
  },
  measureEmbed(this: Videos, embed: Embed) {
    const lite = youTubeLite(embed);
    return {
      box: embed.getBoundingClientRect(),
      embedPosition: this.win.getComputedStyle(embed).position,
      litePosition: lite ? this.win.getComputedStyle(lite).position : null
    };
  },
  outsideViewport(
    this: Videos,
    node: HTMLElement,
    box: Pick<DOMRect, 'top' | 'bottom' | 'height'> = node.getBoundingClientRect()
  ) {
    const { top, bottom, height } = box;
    return height > 0 && (top >= this.win.innerHeight || (bottom ?? top + height) <= 0);
  },
  syncIdleEmbed(this: Videos, embed: Embed, layout?: Layout | null) {
    if (this.embedPending?.source === embed || this.menuHeldPosts?.has(embed.closest('shreddit-post')))
      return;
    const frame = controlFrame(embed);
    if (!frame || frame.dataset.rtParked) {
      if (liteYouTube(embed)) this.ensureShield(embed, layout);
      return;
    }
    this.framePolicy(frame, this.blockEmbedLinks(true));
    const state = this.frameState(frame),
      onlyOnPlay = this.startMode('embed') === 'play';
    if (!state.played && this.outsideViewport(embed, layout?.box)) {
      this.park(embed, frame, false, layout);
      return;
    }
    // A player driven from inside shows its own first frame and controls; it is held there through the frame (its hello
    // is answered with pause), never covered or unloaded in view.
    if (this.expectDirect(frame)) {
      this.dropCover(embed);
      if (onlyOnPlay && state.playing && this.ePreview?.embed !== embed && embed.dataset.rtEmbedUsed !== '1')
        this.command(frame, 'pause');
      else if (this.startMode('embed') === 'preview') this.ensureShield(embed, layout);
      return;
    }
    // A player that starts by itself is unloaded behind its image, unless direct controls hold it on its first frame.
    // One with controls stays loaded: idle, it shows its own first frame or poster (On Play pauses it if it starts).
    if (state.kind === 'flags' && !this.held(state)) {
      this.park(embed, frame, false, layout);
      return;
    }
    // On Play: a player with controls waits behind Reddit's own still when there is one (nothing loads until tapped).
    if (onlyOnPlay && frame === rawFrame(embed) && !state.played && this.nativePoster(embed)) {
      this.park(embed, frame, false, layout);
      return;
    }
    if (onlyOnPlay && state.playing) {
      this.command(frame, 'pause');
      this.cover(embed, true, true, layout);
    } else if (this.startMode('embed') === 'preview') this.ensureShield(embed, layout);
  },
  // Keep raw On Play and flag-driven players behind their covers until chosen.
  parkIdle(this: Videos, embeds: Iterable<Embed>) {
    // Measure the affected embeds before parking or covering any of them.
    const list: [Embed, Layout][] = [];
    for (const embed of embeds) {
      if (!this.feedEmbed(embed) || embed.dataset.rtEmbedUsed === '1' || this.ePreview?.embed === embed)
        continue;
      list.push([embed, this.measureEmbed(embed)]);
    }
    for (const [embed, layout] of list) if (embed.isConnected) this.syncIdleEmbed(embed, layout);
  },
  // A feed card's embed whose player Reddit has not inserted yet still names it in its markup (embed-html, Embedly).
  stillWanted(this: Videos, embed: Embed) {
    const card = embed?.closest?.('shreddit-post');
    return Boolean(
      card?.id &&
        postId(this.win.location.pathname) !== card.id.replace(/^t3_/, '') &&
        (this.feedEmbed(embed) || embedAddress(embed))
    );
  },
  feedEmbed(this: Videos, embed?: Embed | null) {
    const card = embed?.closest?.('shreddit-post');
    return Boolean(
      card?.id &&
        !embed!.closest(BLURRED) &&
        embed!.matches(ANY_EMBED) &&
        (embed!.matches(EMBED) || rawFrame(embed) || vimeoLite(embed)) &&
        postId(this.win.location.pathname) !== card.id.replace(/^t3_/, '')
    );
  },
  // Desktop hover over a feed YouTube embed, with the same card grace as a video. Returns true when it handled the event.
  embedHover(
    this: Videos,
    event: HoverEvent,
    path: EventPath,
    to: Node | null,
    within: (node: Node | null, root: Node) => boolean
  ) {
    const current = this.ePreview,
      embed = path.find((node) => node.matches?.(ANY_EMBED));
    if (event.type === 'pointerout') {
      if (path[0]?.dataset?.rtEmbedShield !== undefined && !path[0].isConnected) return true;
      if (!current || current.view) return Boolean(embed);
      if (this.menuHeldPosts?.has(current.card)) return Boolean(embed) || path.includes(current.card);
      if (!current.active) {
        if (path.includes(current.embed) && !within(to, current.embed)) this.stopEmbed();
        return true;
      }
      if (path.includes(current.card) && !within(to, current.card)) {
        this.win.clearTimeout(current.leave);
        current.leave = this.win.setTimeout(() => {
          if (this.ePreview === current && !this.menuHeldPosts?.has(current.card)) this.stopEmbed();
        }, LEAVE_MS);
      }
      return Boolean(embed) || path.includes(current.card);
    }
    if (current && path.includes(current.card)) this.win.clearTimeout(current.leave);
    if (!embed) return false;
    if (
      !this.feedEmbed(embed) ||
      embed.dataset.rtEmbedUsed === '1' ||
      this.startMode('embed') !== 'preview' ||
      event.buttons ||
      current?.embed === embed
    )
      return true;
    if (this.menuHeldPosts?.has(embed.closest('shreddit-post'))) return true;
    this.stopHover();
    const preview: EmbedPreview = (this.ePreview = { embed, card: embed.closest<Embed>('shreddit-post')! });
    preview.timer = this.win.setTimeout(() => this.startEmbed(preview), HOVER_MS);
    return true;
  },
  startEmbed(this: Videos, preview: EmbedPreview) {
    const { embed } = preview;
    if (this.ePreview !== preview) return;
    if (this.doc.hidden || !embed.isConnected || this.outsideViewport(embed)) {
      this.stopEmbed();
      return;
    }
    preview.startedBeforeActivation = this.win.navigator?.userActivation?.hasBeenActive === false;
    this.preparePoster(embed);
    embed.dataset.rtEmbedPreview = 'on';
    if (vimeoLite(embed) || embed.shadowRoot?.querySelector('[data-rt-parked-cover][data-rt-loaded]'))
      this.uncover(embed);
    let host;
    if (liteYouTube(embed)) {
      const ytDirect = Boolean(
        this.directReady &&
          ['https://www.youtube.com', 'https://www.youtube-nocookie.com'].some((origin) =>
            this.originGranted(origin)
          )
      );
      const syncYtFrame = (frame: Frame | null) => {
        const st = frame && this.frames.get(frame);
        if (st) {
          st.restoringUntil = 0;
          st.restoringPaused = false;
          st.directSeek = null;
          if (st.directPlayback === 'pause') st.directPlayback = '';
        }
        if (st?.direct) {
          preview.ytFrame = frame;
          if (ytDirect) this.postDirect(frame!, 'preview', { on: true });
          this.postDirect(frame!, 'play');
        }
      };
      const ytFrame = youTubeFrame(embed);
      syncYtFrame(ytFrame);
      this.markPreviewLevel(embed);
      if (embed.dispatchEvent(new this.win.Event('rt-embed-preview', { bubbles: true, cancelable: true }))) {
        this.stopEmbed();
        return;
      }
      host = embed.shadowRoot?.querySelector('lite-youtube') || embed;
      const afterFrame = youTubeFrame(embed);
      if (afterFrame && afterFrame !== ytFrame) syncYtFrame(afterFrame);
      // Direct embed controls granted for YouTube: its own controls work and its frame reports taps; no layer.
      if (ytDirect) {
        preview.active = true;
        preview.direct = true;
        preview.ytDirect = true;
        this.dropShield(embed);
        return;
      }
    } else {
      const frame = controlFrame(embed, 'muted'),
        src = frame?.dataset.rtParked ? frame.dataset.rtSrc : frame?.getAttribute('src');
      if (!frame || !src) {
        this.stopEmbed();
        return;
      }
      const state = this.frameState(frame),
        kind = this.held(state) ? 'direct' : state.kind;
      state.restoringUntil = 0;
      state.restoringPaused = false;
      state.directSeek = null;
      state.queue.delete('restore');
      if (kind === 'playerjs' && !state.readySeen) state.pendingStart = { src, sound: false };
      this.framePolicy(frame, this.blockEmbedLinks(this.feedEmbed(embed)));
      preview.frame = { frame, src, kind, position: embed.style.position };
      // A frame driven from inside reports clicks on its own video surface (tap) or controls (take): no layer over it.
      if (state.direct) {
        this.unpark(embed, frame, flagged(src, false));
        allowAutoplay(frame);
        this.postDirect(frame, 'preview', { on: true });
        this.command(frame, 'mute');
        this.command(frame, 'play');
        if (vimeoLite(embed) && !state.rendered) {
          this.awaitDraw(frame);
          this.paintPoster(embed);
        }
        preview.active = true;
        preview.direct = true;
        this.dropShield(embed);
        return;
      }
      // A player with a control protocol starts muted in place; others load with the provider's own flags.
      if (kind === 'flags') {
        if (!this.unpark(embed, frame, flagged(src, false))) {
          allowAutoplay(frame);
          frame.setAttribute('src', flagged(src, false));
        }
      } else {
        this.unpark(embed, frame, flagged(src, false));
        allowAutoplay(frame);
        this.command(frame, 'mute');
        this.command(frame, 'play');
      }
      if (vimeoLite(embed) && !state.rendered) {
        this.awaitDraw(frame);
        this.paintPoster(embed);
      }
      // Granted and its hello still on the way: no layer either; the hello turns tap reporting on.
      if (kind === 'direct' && this.expectDirect(frame)) {
        preview.active = true;
        this.dropShield(embed);
        return;
      }
      // The layer sits in the embed's shadow root over its iframe.
      if (this.win.getComputedStyle(embed).position === 'static') embed.style.position = 'relative';
      host = embed.shadowRoot;
    }
    preview.active = true;
    // While it previews, a layer over the embed takes the click (the iframe would otherwise play it in place).
    const layer = (preview.layer = this.doc.createElement('div'));
    layer.dataset.rtEmbedLayer = '';
    layer.setAttribute('role', this.clickAction === 'open' ? 'link' : 'button');
    const layerLabel =
      this.clickAction === 'open'
        ? 'Open post'
        : this.clickAction === 'fullscreen'
          ? 'Open in fullscreen'
          : this.clickAudio === 'unmute'
            ? 'Play with sound'
            : 'Show controls, stay muted';
    layer.setAttribute('aria-label', layerLabel);
    layer.tabIndex = 0;
    Object.assign(layer.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '5',
      cursor: 'pointer',
      background: 'transparent'
    });
    const sound = (preview.sound = this.doc.createElement('button'));
    sound.type = 'button';
    this.labelEmbedSound(preview);
    Object.assign(sound.style, {
      position: 'absolute',
      right: '12px',
      bottom: '12px',
      width: '32px',
      height: '32px',
      border: '0',
      borderRadius: '999px',
      background: 'rgba(0,0,0,.6)',
      color: '#fff',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      cursor: 'pointer',
      padding: '0'
    });
    sound.innerHTML =
      '<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M9.2 3.2 5.3 6.6H2.6a.9.9 0 0 0-.9.9v5a.9.9 0 0 0 .9.9h2.7l3.9 3.4a.9.9 0 0 0 1.5-.7V3.9a.9.9 0 0 0-1.5-.7Zm9 4.1-1.3-1.3-2.1 2.2-2.1-2.2-1.3 1.3 2.1 2.2-2.1 2.1 1.3 1.3 2.1-2.1 2.1 2.1 1.3-1.3-2.1-2.1 2.1-2.2Z"/></svg>';
    layer.append(sound);
    layer.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.useEmbed(preview, event.composedPath().includes(sound));
    });
    layer.addEventListener('keydown', (event) => {
      if (event.target === layer && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        this.useEmbed(preview, false);
      }
    });
    host!.append(layer);
    this.dropShield(embed);
  },
  labelEmbedSound(this: Videos, preview: EmbedPreview) {
    if (!preview.sound) return;
    const label =
      preview.frame?.kind === 'flags' && !this.held(this.frameState(preview.frame.frame))
        ? 'Use player’s sound control'
        : 'Turn sound on';
    preview.sound.setAttribute('aria-label', label);
    preview.sound.title = label;
  },
  retryEmbedPreview(this: Videos, preview: EmbedPreview) {
    if (preview.playing) return;
    if (!preview.frame) {
      const ytFrame = youTubeFrame(preview.embed),
        ytState = ytFrame && this.frames.get(ytFrame);
      if (ytState) {
        ytState.restoringUntil = 0;
        ytState.restoringPaused = false;
        ytState.directSeek = null;
        if (ytState.directPlayback === 'pause') ytState.directPlayback = '';
      }
      if (ytState?.direct) {
        preview.ytFrame = ytFrame;
        if (preview.ytDirect) this.postDirect(ytFrame!, 'preview', { on: true });
        this.postDirect(ytFrame!, 'play');
      }
      this.markPreviewLevel(preview.embed);
      preview.embed.dispatchEvent(
        new this.win.Event('rt-embed-preview', { bubbles: true, cancelable: true })
      );
      return;
    }
    const { frame, src, kind } = preview.frame;
    if (!frame.isConnected) return;
    const state = this.frameState(frame);
    if (kind === 'flags' && !state.direct) {
      // A flag-only player cannot report playback. Try its muted URL once after page interaction.
      if (preview.startedBeforeActivation && !preview.reloadedAfterActivation) {
        preview.reloadedAfterActivation = true;
        allowAutoplay(frame);
        frame.setAttribute('src', flagged(src, false));
      }
    } else {
      this.command(frame, 'mute');
      this.command(frame, 'play');
    }
  },
  useEmbed(this: Videos, preview: EmbedPreview, sound?: boolean) {
    if (this.ePreview !== preview) return;
    const wantSound = sound || this.clickAudio === 'unmute';
    if (!sound && this.clickAction === 'open' && this.openPost(preview.embed)) {
      if (this.ePreview === preview) this.promoteEmbed(preview, wantSound, false);
      return;
    }
    this.promoteEmbed(preview, wantSound, !sound);
    if (!sound && this.clickAction === 'fullscreen') this.enterEmbedFullscreen(preview.embed);
  },
  // The preview becomes the user's: the layer goes, it keeps playing, with sound when chosen.
  promoteEmbed(this: Videos, preview: EmbedPreview, sound?: boolean, reload?: boolean, viewer = false) {
    if (this.ePreview !== preview) return;
    this.ePreview = null;
    this.win.clearTimeout(preview.timer);
    this.win.clearTimeout(preview.leave);
    this.dropLayer(preview);
    this.dropShield(preview.embed);
    preview.embed.dataset.rtEmbedUsed = '1';
    this.watchFeedSound(preview.embed);
    if (preview.frame) {
      this.restoreHost(preview);
      if (sound) this.frameSound(preview.frame, reload);
      else if (preview.view && !preview.playing) {
        this.command(preview.frame.frame, 'mute');
        this.command(preview.frame.frame, 'play');
      }
      return;
    }
    // Nothing more for a press on its own controls: forcing play-muted then undid the viewer's own unmute (or pause)
    // whenever YouTube was still loading (measured in Brave 2026-12-03).
    if (viewer) return;
    const ytFrame = youTubeFrame(preview.embed);
    if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
    if (sound) this.embedSound(preview.embed);
    else preview.embed.dispatchEvent(new this.win.Event('rt-embed-use-muted', { bubbles: true }));
  },
  frameSound(this: Videos, { frame, src }: { frame: Frame; src: string }, reload = true) {
    const state = this.frameState(frame);
    if (reload && state.kind === 'playerjs' && !state.readySeen) state.pendingStart = { src, sound: true };
    this.soundOn(frame);
    this.command(frame, 'play');
  },
  // Sound for the viewer: at the remembered volume.
  soundOn(this: Videos, frame: Frame) {
    this.wantsSound();
    this.command(frame, 'unmute');
    this.rememberedFrameVolume(frame);
  },
  restoreHost(this: Videos, preview: EmbedPreview) {
    if (preview.frame) preview.embed.style.position = preview.frame.position || '';
  },
  // The preview's click layer goes, or a frame driven from inside stops reporting taps.
  dropLayer(this: Videos, preview: EmbedPreview) {
    preview.layer?.remove();
    preview.layer = null;
    delete preview.embed.dataset.rtEmbedPreview;
    if (preview.direct && preview.frame?.frame?.isConnected)
      this.postDirect(preview.frame.frame, 'preview', { on: false });
    if (preview.ytFrame?.isConnected) this.postDirect(preview.ytFrame, 'preview', { on: false });
    preview.direct = false;
    preview.ytFrame = null;
  },
  stopEmbed(this: Videos) {
    const preview = this.ePreview;
    if (!preview) return;
    this.ePreview = null;
    this.win.clearTimeout(preview.timer);
    this.win.clearTimeout(preview.leave);
    this.dropLayer(preview);
    const menuHeld = this.menuHeldPosts?.has(preview.card);
    if (preview.frame) {
      this.restoreHost(preview);
      const { frame, src, kind } = preview.frame;
      if (preview.active && frame.isConnected) {
        if (menuHeld) {
          const st = this.frames.get(frame);
          if (st?.direct) {
            this.postDirect(frame, 'pause', { freeze: true });
            st.playing = false;
            st.pendingStart = null;
          } else if (kind !== 'flags' || this.held(this.frameState(frame))) this.command(frame, 'pause');
          this.ensureShield(preview.embed);
        } else if (kind !== 'flags' || this.held(this.frameState(frame))) {
          this.command(frame, 'pause');
          if (!isYouTubeSource(src)) this.command(frame, 'unmute', { restore: true });
          this.rest(preview.embed);
        } else if (this.feedEmbed(preview.embed)) {
          frame.setAttribute('src', src);
          this.park(preview.embed, frame);
        } else frame.setAttribute('src', src);
      }
      return;
    }
    if (preview.active) {
      if (menuHeld) {
        preview.embed.dispatchEvent(
          new this.win.Event('rt-embed-pause', { bubbles: true, cancelable: true })
        );
        this.ensureShield(preview.embed);
      } else {
        preview.embed.dispatchEvent(new this.win.Event('rt-embed-stop', { bubbles: true }));
        this.rest(preview.embed);
      }
    }
  }
};
