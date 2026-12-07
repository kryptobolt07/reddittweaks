import { watchDocumentChildren } from '../../core/document-observer';
import { IN_VIEW } from './constants';
import type { Videos } from './controller';

export const lifecycleMethods = {
  activate(this: Videos) {
    if (this.active || this.dead) return;
    this.active = true;
    const doc = this.doc,
      win = this.win;
    // A click follows the browser's activation of the tap, and avoids retrying as a finger lifts after scrolling.
    for (const type of ['click', 'keydown']) win.addEventListener(type, this.onPreviewActivation, true);
    for (const type of ['pointerdown', 'keydown', 'click']) doc.addEventListener(type, this.onGesture, true);
    doc.addEventListener('pointermove', this.onPointerMove, true);
    for (const type of ['pointerup', 'pointercancel']) win.addEventListener(type, this.onPointerEnd, true);
    doc.addEventListener('contextmenu', this.onContextMenu, true);
    for (const type of ['pointerover', 'pointerout']) doc.addEventListener(type, this.onHover, true);
    doc.addEventListener('visibilitychange', this.onTabVisibility);
    doc.addEventListener('toggle', this.onCommentToggle, true);
    win.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    doc.addEventListener('click', this.onRemember, true);
    for (const type of ['click', 'auxclick']) doc.addEventListener(type, this.onEmbedLink, true);
    doc.addEventListener('reddit:route', this.onRoute);
    doc.addEventListener('rt-visual-continue', this.onVisualContinue);
    doc.addEventListener('rt-media-viewer-state', this.onViewerState);
    doc.addEventListener('rt-embed-playing', this.onEmbedPlaying);
    doc.addEventListener('rt-embed-paused', this.onEmbedPaused);
    doc.addEventListener('rt-embed-level', this.onEmbedLevel);
    win.addEventListener('storage', this.onVolumeStored);
    doc.addEventListener('rt-mini-dismissed', this.onMiniDismissed);
    win.addEventListener('blur', this.onFrameFocus);
    win.addEventListener('message', this.onFrameMessage);
    win.addEventListener('popstate', this.onBack);
    win.addEventListener('pagehide', this.onPageExit);
    this.io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => this.onVisibility(entries), {
            threshold: [0, 0.5, IN_VIEW, 1]
          })
        : null;
    const screen = win.innerHeight || 800;
    this.posterIO =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              if (this.dead || !this.active) return;
              for (const entry of entries)
                if (entry.isIntersecting && this.posterDeferred.has(entry.target as HTMLElement))
                  this.paintPoster(entry.target as HTMLElement);
            },
            { rootMargin: `${Math.round(screen * 1.5)}px 0px ${screen * 5}px 0px` }
          )
        : null;
    if (this.observe) {
      this.stopDocumentObservation = watchDocumentChildren(
        (records) => this.handleMutations(records),
        ['collapsed', 'blurred'],
        doc
      );
    }
    if (this.observe && win.customElements && !this.waitingForMediaDefinitions) {
      this.waitingForMediaDefinitions = true;
      for (const tag of ['shreddit-player', 'shreddit-player-2', 'shreddit-embed']) {
        if (!win.customElements.get(tag)) win.customElements.whenDefined(tag).then(() => this.schedule());
      }
    }
  },
  deactivate(this: Videos) {
    if (!this.active) return;
    this.active = false;
    // Fully passive again: every video gets its own loop setting back.
    for (const player of this.players) {
      const video = this.video(player);
      if (video && this.loopOriginal?.has(video)) {
        video.loop = this.loopOriginal.get(video)!;
        this.loopOriginal.delete(video);
      }
    }
    const doc = this.doc,
      win = this.win;
    this.stopDocumentObservation?.();
    this.stopDocumentObservation = undefined;
    win.clearTimeout(this.scanTimer);
    this.scanTimer = 0;
    if (this.directScrollFrame) win.cancelAnimationFrame(this.directScrollFrame);
    this.directScrollFrame = 0;
    this.io?.disconnect();
    this.io = null;
    this.posterIO?.disconnect();
    this.posterIO = null;
    win.clearTimeout(this.posterTimer!);
    this.posterTimer = null;
    win.clearTimeout(this.settleTimer);
    win.clearTimeout(this.dwellTimer);
    win.clearTimeout(this.pointerTimer);
    win.clearTimeout(this.previewWatch);
    this.retryPreview = null;
    this.previewNeedsActivation = this.loopNeedsActivation = false;
    win.clearTimeout(this.volumeSaveTimer!);
    this.volumeSaveTimer = null;
    this.stopHover();
    this.endHoldPreview(false);
    this.endHold2x(false);
    this.exitMini(false);
    for (const player of [...this.loops.keys()]) this.stopLoop(player);
    for (const [embed, obs] of this.watchedEmbeds) {
      obs.disconnect();
      this.watchedEmbeds.delete(embed);
    }
    this.releaseParkedEmbeds();
    for (const node of [...this.managedViewport]) this.manageViewport(node, false);
    for (const type of ['pointerdown', 'keydown', 'click'])
      doc.removeEventListener(type, this.onGesture, true);
    for (const type of ['click', 'keydown']) win.removeEventListener(type, this.onPreviewActivation, true);
    doc.removeEventListener('pointermove', this.onPointerMove, true);
    for (const type of ['pointerup', 'pointercancel']) win.removeEventListener(type, this.onPointerEnd, true);
    doc.removeEventListener('contextmenu', this.onContextMenu, true);
    for (const type of ['pointerover', 'pointerout']) doc.removeEventListener(type, this.onHover, true);
    doc.removeEventListener('visibilitychange', this.onTabVisibility);
    doc.removeEventListener('toggle', this.onCommentToggle, true);
    win.removeEventListener('scroll', this.onScroll, { capture: true });
    doc.removeEventListener('click', this.onRemember, true);
    for (const type of ['click', 'auxclick']) doc.removeEventListener(type, this.onEmbedLink, true);
    doc.removeEventListener('reddit:route', this.onRoute);
    doc.removeEventListener('rt-visual-continue', this.onVisualContinue);
    doc.removeEventListener('rt-media-viewer-state', this.onViewerState);
    doc.removeEventListener('rt-embed-playing', this.onEmbedPlaying);
    doc.removeEventListener('rt-embed-paused', this.onEmbedPaused);
    doc.removeEventListener('rt-embed-level', this.onEmbedLevel);
    win.removeEventListener('storage', this.onVolumeStored);
    doc.removeEventListener('rt-mini-dismissed', this.onMiniDismissed);
    win.removeEventListener('blur', this.onFrameFocus);
    win.removeEventListener('message', this.onFrameMessage);
    win.removeEventListener('popstate', this.onBack);
    win.removeEventListener('pagehide', this.onPageExit);
    this.players.clear();
    this.detailEmbeds.clear();
    this.feedEmbeds.clear();
    this.feedSoundEmbeds.clear();
    this.embedAway.clear();
    this.away = new WeakMap();
    this.posterDeferred.clear();
    this.posterNodes.clear();
    this.posterEpoch++;
    this.loadingPosters = false;
    for (const pending of this.warmedPosters.values()) pending.cancel(true);
    this.warmedPosters.clear();
    this.posterQuality.clear();
    this.posterWanted.clear();
    this.posters.clear();
    this.providerPosters.clear();
    this.preparedPosters = new WeakSet();
    this.gesture = { at: -Infinity, path: [] };
    this._lastAttached = null;
    this.suppressClickTarget = null;
    this.clearPostRestores(false);
    this.clearHandoff();
    this.clearEmbedHandoff();
    this.endDirect();
    this.endDirectEmbed();
    for (const [frame] of this.frames) this.dropFrameState(frame);
    this.frameSources = new WeakMap();
  },
  destroy(this: Videos) {
    for (const timer of this.leftBehindTimers || []) this.win.clearTimeout(timer);
    this.hideSoundPrompt();
    this.dead = true;
    this.clearPostRestores(false);
    this.deactivate();
    if (globalThis.RTVideoControlInstance === this) globalThis.RTVideoControlInstance = null;
    this.doc.documentElement?.removeAttribute?.('data-rt-embed-override');
    this.doc.documentElement?.removeAttribute?.('data-rt-stream-quality');
  }
};
