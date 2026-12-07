import type { UnifiedSearch } from './controller';
import type { ViewportSnapshot } from './types';

export const viewportMethods = {
  // Capture before native routing can hide the list and reset its scrollTop.
  // Anchor by stable result ID so native catch-up does not move the viewport.
  resetSearchPosition(this: UnifiedSearch) {
    const key = JSON.stringify([
      this.scope,
      this.queryValue().trim(),
      this.filter,
      this.chatType,
      this.from,
      this.sort,
      this.wholeWord,
      this.dates
    ]);
    if (key === this.positionKey) return;
    this.cancelJump();
    this.positionKey = key;
    this.positionRevision = (this.positionRevision || 0) + 1;
    this.returnViewport = this.resumeViewport = this.pendingResumeViewport = null;
    this.anchoredTop = undefined;
    this.results.scrollTop = this.lastScrollTop = 0;
    this.active = '';
    this.navigating = false;
    this.input.removeAttribute('aria-activedescendant');
    this.renderedWindow = '';
  },
  captureViewport(this: UnifiedSearch) {
    const top = this.results.scrollTop,
      item = this.items.find((item) => item.offset + item.height > top);
    return {
      top,
      key: item?.key,
      kind: item?.kind,
      text: item?.text,
      within: item ? top - item.offset : 0
    };
  },
  restoreViewport(this: UnifiedSearch, viewport: ViewportSnapshot | null | undefined) {
    if (!viewport) return;
    const item = this.items.find((item) =>
      viewport.key ? item.key === viewport.key : item.kind === viewport.kind && item.text === viewport.text
    );
    const top = Math.max(0, item ? item.offset + viewport.within : viewport.top);
    this.renderedWindow = '';
    this.renderWindow(false, top);
  },
  releaseResultWindow(this: UnifiedSearch) {
    this.items = [];
    this.itemsByKey?.clear();
    this.itemsStamp = this.renderedWindow = '';
    this.anchoredTop = undefined;
    this.totalHeight = 0;
    this.rowCache.clear();
    this.imageCache.clear();
    this.dayRows?.clear();
    this.topSpacer = this.bottomSpacer = this.carriedDay = this.loadingSkeleton = null;
    this.mediaView?.clear();
    this.results.replaceChildren();
  }
};
