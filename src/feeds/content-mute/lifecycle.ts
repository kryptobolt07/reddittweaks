import type { Controller } from './controller';

export const lifecycleMethods = {
  teardownAll(this: Controller) {
    this.closeMuteChoices();
    this.closeMuteManager();
    this.setPeek(false, { rescan: false });
    this.peekBar?.remove();
    this.peekBar = null;
    this.openPostBanner?.remove();
    this.openPostBanner = null;
    this.toast?.remove();
    this.toast = null;
    clearTimeout(this.toastTimer);
    this.dismissedBanners.clear();
    this.mutedUnits = new WeakSet();
    this.mutedCounts = { mutedPostCount: 0, mutedCommentCount: 0 };

    for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
      el.removeAttribute('data-rt-muted');
      el.removeAttribute('data-rt-muted-reason');
      globalThis.RTSmoothScroll?.reveal?.(el);
    }
    for (const comment of this.doc.querySelectorAll('shreddit-comment'))
      if (this.applied.has(comment)) this.restoreComment(comment);
    this.openPost = null;
    this.peekLeaving = null;
    for (const item of this.doc.querySelectorAll('[data-rt-ui="mute-menu-action"]')) {
      item.remove();
    }
    this.syncStyles(false);
    this.doc.dispatchEvent(
      new this.win.CustomEvent('rt:mutes-applied', {
        detail: { mutedPostCount: 0, mutedCommentCount: 0 }
      })
    );
  },

  // Muted posts take no space either, so a broad rule can leave Reddit's next pager in view and it loads page after
  // page. The same pacer as the feed filters (RTFeedFilters.createPagerPacer) runs while a feed holds a muted post.
  notePageArrival(this: Controller, records: MutationRecord[]) {
    const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
    if (!F?.createPagerPacer || this.dead) return;
    let arrived = false;
    const seen = (this.seenPages ||= new WeakSet());
    for (const r of records)
      for (const n of r.addedNodes) {
        if (
          n.nodeType !== 1 ||
          seen.has(n as Element) ||
          !(n as Element).matches('faceplate-batch,faceplate-partial[slot="load-after"]') ||
          !(n as Element).parentElement?.closest('shreddit-feed') ||
          (n as Element).closest('[data-rt-ui]')
        )
          continue;
        seen.add(n as Element);
        if (r.removedNodes.length !== 1) arrived = true;
      }
    if (!arrived) return;
    const feed = () => this.doc.querySelector('shreddit-feed');
    this.pagerPacer ||= F.createPagerPacer({
      win: this.win,
      scope: feed,
      active: () => Boolean(feed()?.querySelector('[data-rt-muted="true"]')),
      attr: 'data-rt-mute-paced'
    });
    this.pagerPacer.page();
  },

  destroy(this: Controller) {
    this.pagerPacer?.destroy();
    this.dead = true;
    if (this.scanFrame && this.win.cancelAnimationFrame) this.win.cancelAnimationFrame(this.scanFrame);
    this.watchDom(false);
    this.watchSelection(false);
    this.win.removeEventListener('hashchange', this.onHashChange);
    if (globalThis.chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.removeListener!(this.onRuntimeMessage);
    }
    this.teardownAll();
  }
};
