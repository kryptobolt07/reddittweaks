import type { UnifiedSearch } from './controller';
import type { ChatRecord } from './types';

export const dataMethods = {
  async ensureData(this: UnifiedSearch, force = false, reconcile = false): Promise<void> {
    if (
      this.contextInvalidated ||
      this.suspended ||
      this.destroyed ||
      this.loading ||
      !globalThis.RCSDirectory ||
      (this.stoppedByUser && !force) ||
      (this.complete && !force && !reconcile) ||
      (globalThis.RCSDirectory as RCSDirectorySearchApi).getStartup?.().pending
    )
      return;
    this.directoryStarted = true;
    this.stoppedByUser = false;
    this.loading = true;
    this.notice = '';
    this.updateControls();
    const generation = this.generation;
    const scheduleProgress = () => {
      if (this.ensureFrame) return;
      this.ensureFrame = requestAnimationFrame(() => {
        this.ensureFrame = 0;
        if (generation !== this.generation || this.destroyed) return;
        this.updateControls();
        if (!this.queryPending && !this.panel.hidden) {
          this.makeItems();
          this.renderWindow();
        }
      });
    };
    const task = (RCSDirectory as RCSDirectorySearchApi).load(force, (progress) => {
      if (generation !== this.generation || this.destroyed) return;
      if (progress?.records?.length) {
        this.senderChoicesCache = null;
        this.cacheVersion = (this.cacheVersion || 0) + 1;
      }
      for (const record of progress?.records || [])
        if (record.id) this.cache.set(record.id, { ...this.cache.get(record.id), ...(record as ChatRecord) });
      scheduleProgress();
    });
    this.dataTask = task;
    try {
      const records = await task.promise;
      if (generation !== this.generation || this.destroyed) return;
      this.senderChoicesCache = null;
      this.cacheVersion = (this.cacheVersion || 0) + 1;
      for (const record of records || [])
        if (record.id) this.cache.set(record.id, { ...this.cache.get(record.id), ...(record as ChatRecord) });
      this.complete = Boolean(
        (RCSDirectory as RCSDirectorySearchApi).getStartup?.().entry?.directoryComplete
      );
      const owner = RCSDirectory!.getOwner?.();
      if (owner) this.setOwner(owner);
    } catch (error) {
      if (generation === this.generation && !this.destroyed)
        this.notice = this.cache.size
          ? 'Saved conversations available · updates unavailable'
          : (error as Error).message || 'Conversations unavailable';
    } finally {
      cancelAnimationFrame(this.ensureFrame!);
      this.ensureFrame = 0;
      if (this.dataTask === task) {
        this.loading = false;
        this.dataTask = null;
        if (!this.queryPending) this.render();
        else this.updateControls();
      }
    }
  },
  cancelLoad(this: UnifiedSearch) {
    cancelAnimationFrame(this.ensureFrame!);
    this.ensureFrame = 0;
    this.stoppedByUser = true;
    this.dataTask?.cancel();
    this.dataTask = null;
    this.loading = false;
  },
  clearPreviews(this: UnifiedSearch) {
    clearTimeout(this.previewTimer!);
    this.previewTimer = null;
    this.previewTried?.clear();
    this.previewResults?.clear();
    this.previewQueue?.clear();
  },
  resetSaved(this: UnifiedSearch) {
    this.clearPreviews();
    this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
    this.stopBackfill(false);
    this.backfillStoppedKey = this.backfillPausedKey = this.backfillDoneKey = this.backfillCoverageKey = '';
    this.backfillTarget = 20;
    this.failedKey = this.searchError = this.cacheError = '';
    this.cacheProgress = null;
    cancelAnimationFrame(this.mediaFrame!);
    this.mediaFrame = 0;
    cancelAnimationFrame(this.ensureFrame!);
    this.ensureFrame = 0;
    this.changedMedia?.clear();
    this.mediaView?.clear();
    this.queryState?.clear();
    this.tabStates = {};
    this.chatType = this.filter = 'all';
    this.sort = 'newest';
    this.savedMediaCounts = null;
    this.mediaCountKey = '';
    this.availableMediaTypes = new Set(['image', 'gif', 'link']);
    this.countKey = '';
    this.appliedKey = '';
    this.senderPickerDismissed = false;
    clearTimeout(this.captureTimer!);
    this.captureTimer = null;
    this.importing = false;
    this.cancelJump();
    this.generation++;
    this.cancelLoad();
    this.owner = '';
    this.savingError = '';
    this.senderChoicesCache = null;
    this.peopleCountCache?.clear();
    this.cacheVersion = (this.cacheVersion || 0) + 1;
    this.stoppedByUser = false;
    if (!this.cache.size) this.directoryStarted = false;
    this.pendingNavigation = '';
    this.closeSuggestions();
    this.recent = [];
    this.savedHits = [];
    this.searchRevision = undefined;
    this.savedTotal = this.savedRooms = 0;
    this.hasMore = false;
    this.appliedKey = '';
    this.inFlightKey = '';
    this.searching = false;
    this.dirty = false;
    this.queued = false;
    this.summaries.clear();
    this.releaseResultWindow();
    this.messageHeights.clear();
    this.keyHeights?.clear();
    this.active = '';
    this.input.removeAttribute('aria-activedescendant');
  },
  destroy(this: UnifiedSearch) {
    globalThis.RCSFilterRail?.release?.(this.chips);
    this.clearPreviews();
    this.summaries.clear();
    this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
    this.stopBackfill(false);
    this.datePicker?.close(false);
    this.menuOutsideGuard?.();
    document.fonts?.removeEventListener?.('loadingdone', this.nativeStyleChange);
    this.nativeThemeObserver?.disconnect();
    this.nativeStyleQueued = false;
    this.mediaView?.clear();
    this.adapter.releaseSearchLayer?.(this.host);
    this.destroyed = true;
    this.cancelJump();
    this.generation++;
    this.cancelLoad();
    clearTimeout(this.captureTimer!);
    clearTimeout(this.queryTimer);
    cancelAnimationFrame(this.scrollFrame!);
    this.scrollFrame = 0;
    cancelAnimationFrame(this.mediaFrame!);
    this.mediaFrame = 0;
    cancelAnimationFrame(this.ensureFrame!);
    this.ensureFrame = 0;
    this.changedMedia?.clear();
    this.savedUnsubscribe?.();
    this.resizeObserver?.disconnect();
    document.removeEventListener('keydown', this.shortcutHandler);
    document.removeEventListener('pointerdown', this.outside);
    document.removeEventListener('focusin', this.focusOutside);
    this.releaseResultWindow();
    this.messageHeights.clear();
    this.host.remove();
  }
};
