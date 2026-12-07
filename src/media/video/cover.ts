import { env } from './env';
import { controlFrame, liteYouTube, youTubeFrame, youTubeLite } from '../embed-frames';
import { flagged } from '../embed-protocol';
import { dropPreStill } from './helpers';
import type { Videos } from './controller';
import type { Embed, Layout } from './types';

export const coverMethods = {
  cover(this: Videos, embed: Embed, loaded?: boolean, keep = false, layout?: Layout | null) {
    const root = embed.shadowRoot;
    if (!root) return;
    this.dropShield(embed);
    dropPreStill(root);
    const old = root.querySelector<HTMLElement>('[data-rt-parked-cover]');
    if (old) {
      if (!loaded) delete old.dataset.rtLoaded;
      if (keep) old.dataset.rtKeepCover = '';
      return;
    }
    if ((layout?.embedPosition ?? this.win.getComputedStyle(embed).position) === 'static')
      embed.style.position = 'relative';
    const cover = this.doc.createElement('div');
    cover.dataset.rtParkedCover = '';
    cover.setAttribute('role', 'button');
    cover.setAttribute('aria-label', 'Play');
    cover.tabIndex = 0;
    if (loaded) cover.dataset.rtLoaded = '';
    if (keep) cover.dataset.rtKeepCover = '';
    Object.assign(cover.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '4',
      cursor: 'pointer',
      backgroundColor: loaded ? 'transparent' : 'var(--color-neutral-background-weak,#f6f8f9)',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      alignItems: 'center',
      justifyContent: 'center'
    });
    const play = env.Overlay.mark(this.doc);
    play.dataset.rtParkedPlay = '';
    play.style.position = 'relative';
    cover.append(play);
    // With no usable still: the provider's name under the play button (data-rt-placeholder).
    const name = embed.getAttribute('providername');
    if (name) {
      const label = this.doc.createElement('span');
      label.dataset.rtParkedLabel = '';
      label.textContent = name;
      Object.assign(label.style, {
        position: 'relative',
        color: 'var(--color-neutral-content,#2a3c42)',
        font: '600 13px/16px system-ui,sans-serif'
      });
      cover.append(label);
    }
    const start = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      this.playCovered(embed);
    };
    cover.addEventListener('click', start);
    cover.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') start(event);
    });
    root.append(cover);
    this.paintPoster(embed, layout);
  },
  uncover(this: Videos, embed: Embed) {
    embed.shadowRoot?.querySelector('[data-rt-parked-cover]')?.remove();
    dropPreStill(embed.shadowRoot);
  },
  // Transparent hover-catching shield over an idle (paused/rested, non-rtEmbedUsed) activated cross-origin iframe in
  // preview mode, so re-entering anywhere on the embed reliably fires pointerover (exposed cross-origin iframes swallow it).
  dropShield(this: Videos, embed?: Embed | null) {
    embed?.shadowRoot?.querySelector?.('[data-rt-embed-shield]')?.remove();
    const lite = youTubeLite(embed);
    lite?.querySelector?.('[data-rt-embed-shield]')?.remove();
    lite?.shadowRoot?.querySelector?.('[data-rt-embed-shield]')?.remove();
  },
  ensureShield(this: Videos, embed?: Embed | null, layout?: Layout | null) {
    if (!this.active || this.dead || !embed?.isConnected || this.startMode('embed') !== 'preview') return;
    if (
      !this.feedEmbed(embed) ||
      embed.dataset.rtEmbedUsed === '1' ||
      this.ePreview?.embed === embed ||
      this.embedPending?.source === embed
    )
      return;
    const root = embed.shadowRoot;
    if (!root || root.querySelector('[data-rt-parked-cover]')) return;
    let host = null,
      posNode = embed;
    if (liteYouTube(embed)) {
      const lite = youTubeLite(embed);
      if (!lite || (!lite.classList.contains('lyt-activated') && !youTubeFrame(embed))) return;
      host =
        lite.shadowRoot && !lite.querySelector('iframe') && lite.shadowRoot.querySelector('iframe')
          ? lite.shadowRoot
          : lite;
      posNode = lite;
    } else {
      const frame = controlFrame(embed);
      if (!frame || frame.dataset.rtParked) return;
      host = root;
    }
    if (host.querySelector('[data-rt-embed-shield]')) return;
    const position = posNode === embed ? layout?.embedPosition : layout?.litePosition;
    if ((position ?? this.win.getComputedStyle(posNode).position) === 'static')
      posNode.style.position = 'relative';
    const shield = this.doc.createElement('div');
    shield.dataset.rtEmbedShield = '';
    shield.setAttribute('aria-hidden', 'true');
    Object.assign(shield.style, {
      position: 'absolute',
      inset: '0',
      zIndex: '4',
      background: 'transparent',
      cursor: 'pointer'
    });
    shield.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.playCovered(embed);
    });
    host.append(shield);
  },
  // A tap on the image plays that player, respecting clickAudio/fullscreen when configured.
  playCovered(this: Videos, embed: Embed) {
    this.dropShield(embed);
    const existingFrame = liteYouTube(embed) ? youTubeFrame(embed) : controlFrame(embed);
    const existingState = existingFrame && this.frames.get(existingFrame);
    if (existingState) {
      existingState.restoringUntil = 0;
      existingState.restoringPaused = false;
      existingState.directSeek = null;
      existingState.queue.delete('restore');
      if (existingState.directPlayback === 'pause') existingState.directPlayback = '';
    }
    if (this.ePreview?.embed !== embed) this.stopEmbed();
    else {
      const preview = this.ePreview;
      this.ePreview = null;
      this.win.clearTimeout(preview.timer);
      this.win.clearTimeout(preview.leave);
      this.dropLayer(preview);
      this.restoreHost(preview);
    }
    embed.dataset.rtEmbedUsed = '1';
    this.watchFeedSound(embed);
    const wantSound = this.clickAction === 'default' || this.clickAudio === 'unmute';
    const frame = controlFrame(embed);
    if (frame?.dataset.rtParked) {
      const src = frame.dataset.rtSrc!;
      this.unpark(embed, frame, flagged(src, wantSound));
      if (wantSound) this.frameSound({ frame, src }, false);
      else {
        this.command(frame, 'mute');
        this.command(frame, 'play');
      }
    } else {
      this.uncover(embed);
      if (liteYouTube(embed)) {
        const lite = youTubeLite(embed),
          ytFrame = youTubeFrame(embed);
        if (ytFrame && this.frames.get(ytFrame)?.direct) this.postDirect(ytFrame, 'play');
        if (lite && !lite.classList.contains('lyt-activated')) lite.click();
        else if (wantSound) this.embedSound(embed);
        else embed.dispatchEvent(new this.win.Event('rt-embed-use-muted', { bubbles: true }));
      } else {
        const player = frame || controlFrame(embed, wantSound ? 'audible' : 'muted');
        if (player) {
          if (wantSound) this.frameSound({ frame: player, src: player.src }, false);
          else {
            this.command(player, 'mute');
            this.command(player, 'play');
          }
        }
      }
    }
    if (this.clickAction === 'fullscreen') this.enterEmbedFullscreen(embed);
    this.exclusive(embed);
  },
  // A feed player that stops being the one playing goes back to its image: unloaded if it has no controls, paused
  // underneath otherwise.
  rest(this: Videos, embed: Embed, keepCover = false) {
    if (!this.feedEmbed(embed) || this.ePreview?.embed === embed || this.embedPending?.source === embed)
      return;
    if (this.menuHeldPosts?.has(embed.closest('shreddit-post'))) {
      this.ensureShield(embed);
      return;
    }
    this.stopWatchingFeedSound(embed);
    this.preparePoster(embed);
    if (liteYouTube(embed)) {
      if (youTubeFrame(embed) || youTubeLite(embed)?.classList.contains('lyt-activated')) {
        delete embed.dataset.rtEmbedUsed;
        if (keepCover) this.cover(embed, true, true);
        else {
          this.dropCover(embed);
          this.ensureShield(embed);
        }
      }
      return;
    }
    const frame = controlFrame(embed);
    if (!frame) return;
    delete embed.dataset.rtEmbedUsed;
    const state = this.frameState(frame);
    // A player driven from inside is paused by the caller and keeps its own paused picture and controls.
    if (this.expectDirect(frame)) {
      this.dropCover(embed);
      this.ensureShield(embed);
      return;
    }
    if (state.kind === 'flags' && !this.held(state)) this.park(embed, frame, keepCover);
    else if (!frame.dataset.rtParked) this.cover(embed, true, keepCover);
  },
  watchFeedSound(this: Videos, embed: Embed) {
    if (!this.io || !this.feedEmbed(embed)) return;
    this.feedSoundEmbeds.add(embed);
    this.io.observe(embed);
  },
  stopWatchingFeedSound(this: Videos, embed: Embed) {
    if (this.feedSoundEmbeds.delete(embed) && !this.feedEmbeds.has(embed)) this.io?.unobserve(embed);
  },
  // Queued as its post arrives; prepared at the end of the scan, nearest the screen first.
  observePoster(this: Videos, node: HTMLElement) {
    if (this.preparedPosters.has(node) || this.posterNodes.has(node)) return;
    this.posterNodes.add(node);
    if (!this.posterFlush) this.posterFlush = Promise.resolve().then(() => this.preparePosters());
  }
};
