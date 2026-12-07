import type { VisualSearchController } from './controller';
import type { Park, ParsedVisualUrl, VisualState } from './types';
import { LEAVE_FAILSAFE_MS, MAX_PARKED_TILES, MAX_PARKS, PARK_TTL_MS } from './constants';
import { env } from './env';
import { historyEntry, isPhone, urlKey } from './helpers';

export const hostMethods = {
  ensureActiveVisual(this: VisualSearchController, parsed: ParsedVisualUrl, main: HTMLElement | null) {
    const wasActive = document.documentElement?.hasAttribute('data-rt-visual-active');
    document.documentElement?.setAttribute('data-rt-visual-active', '');
    document.documentElement?.setAttribute('data-rt-visual-ready', '');

    if (!main) {
      if (!wasActive) this.notifyOtherModules();
      return;
    }
    const entryKey = historyEntry();
    const currentUrl = urlKey(location.href);

    if (main !== this.mountedMain) {
      this.baseNativeUrl = urlKey(env.Model.stripVisualParams(location.href).href);
    }

    // Hide Reddit's native children in <main> (excluding our own host and scoped switcher/tabgroup).
    this.suppressNativeInMain(main);

    // If our active host already matches this route & is in main, keep it attached and done.
    if (this.host && this.activeKey === currentUrl) {
      if (this.host.parentElement !== main || main.firstElementChild !== this.host) {
        main.prepend(this.host);
      }
      this.mountedMain = main;
      if (!['hashing', 'uploading', 'embedding', 'fetching'].includes(this.state?.status as string)) {
        this.finishProgress();
      }
      if (!wasActive) this.notifyOtherModules();
      return;
    }

    // Check parked view first (Back/Forward from post or native tab): zero refetch, synchronous adoption!
    const park = this.takePark(entryKey, currentUrl);
    if (park && park.settingsRev === this.settingsRevision) {
      this.adoptPark(park, main, parsed);
      this.finishProgress();
      if (!wasActive) this.notifyOtherModules();
      return;
    }

    // Fresh view for this route.
    this.mountFreshVisual(main, parsed, currentUrl);
    if (!wasActive) this.notifyOtherModules();
  },

  suppressNativeInMain(this: VisualSearchController, main?: HTMLElement | null) {
    if (!main) return;
    for (const [node, wasHidden] of this.hiddenNodes)
      if (!node.isConnected) {
        node.hidden = Boolean(wasHidden);
        node.removeAttribute('data-rt-visual-hidden');
        this.hiddenNodes.delete(node);
      }
    for (const child of [...main.children] as HTMLElement[]) {
      if (
        child === this.host ||
        child.matches?.('[data-rt-ui="visual-search"], #search-results-page-tabgroup')
      )
        continue;
      if (child.querySelector?.('#search-results-page-tabgroup')) continue;
      if (!this.hiddenNodes.has(child)) this.hiddenNodes.set(child, child.hidden);
      child.hidden = true;
      child.setAttribute('data-rt-visual-hidden', '');
    }
  },

  restoreHiddenNodes(this: VisualSearchController) {
    for (const [node, wasHidden] of this.hiddenNodes) {
      node.hidden = Boolean(wasHidden);
      node.removeAttribute('data-rt-visual-hidden');
    }
    this.hiddenNodes.clear();
  },

  isHostParked(this: VisualSearchController, host?: HTMLElement | null) {
    if (!host) return false;
    for (const p of this.parks.values()) if (p.host === host) return true;
    return false;
  },

  mountFreshVisual(
    this: VisualSearchController,
    main: HTMLElement,
    parsed: ParsedVisualUrl | null,
    currentUrl: string
  ) {
    this.stopVideoPreview();
    this.stopPolling();
    this.stopScrollRestore();
    this.moreIO?.disconnect();
    this.mountedMain = main;
    this.activeKey = currentUrl;
    this.activeSpecKey = parsed!.spec ? env.Model.cacheKey(parsed!.spec) : '';

    const host = this.host && !this.isHostParked(this.host) ? this.host : this.buildHost();
    if (this.host && this.host !== host) this.host.remove();
    for (const stray of main.querySelectorAll('[data-rt-ui="visual-search"]')) {
      if (stray !== host) stray.remove();
    }
    this.host = host;
    if (host.parentElement !== main || main.firstElementChild !== host) main.prepend(host);
    this.state = {
      status: 'idle',
      items: [],
      related: [],
      error: '',
      code: '',
      retryAt: 0,
      skippedCount: 0,
      page: 1,
      hasMore: false,
      nextPage: 0,
      loadingMore: false,
      loadMoreError: '',
      seenUuids: new Set(),
      subIconNodes: new Map(),
      masonryEl: null,
      masonryCols: [],
      colHeights: [],
      footEl: null,
      pollAttempt: 0,
      uploadStatusText: '',
      uploadPreviewUrl: this.readUploadPreview(parsed!.uploadUuid || parsed!.uploadHash),
      postSeed: parsed!.postSeed ? this.readPostSeed(parsed!.postSeed) : null,
      indexedViewId: parsed!.viewId || '',
      parsed
    } as VisualState;
    this.renderHost();
    this.startLoad(parsed!);
  },

  adoptPark(this: VisualSearchController, park: Park, main: HTMLElement, parsed: ParsedVisualUrl) {
    this.stopVideoPreview();
    this.stopPolling();
    this.stopScrollRestore();
    this.moreIO?.disconnect();
    this.masonry.disconnect();
    const host = park.host || this.buildHost();
    if (this.host && this.host !== host) this.host.remove();
    for (const stray of main.querySelectorAll('[data-rt-ui="visual-search"]')) {
      if (stray !== host) stray.remove();
    }
    this.host = host;
    this.state = park.state;
    this.state.parsed = parsed;
    this.mountedMain = main;
    this.activeKey = urlKey(location.href);
    this.activeSpecKey = parsed.spec ? env.Model.cacheKey(parsed.spec) : '';

    this.suppressNativeInMain(main);
    if (this.host.parentElement !== main || main.firstElementChild !== this.host) {
      main.prepend(this.host);
    }
    if (
      !park.host ||
      (this.state.status === 'ready' && this.state.masonryCols?.length !== (isPhone() ? 2 : 3))
    ) {
      this.renderHost();
    } else {
      this.masonry.resume(this.state.masonryEl);
      this.observeMoreSentinel();
    }

    if (park.scrollY > 0 || park.clickedUuid) {
      this.restoreScrollAfterReturn(park);
    }
    this.settlePreviews();
    // If interrupted during active polling or loading, resume instead of leaving a dead spinner.
    if (['hashing', 'uploading', 'embedding', 'fetching'].includes(this.state.status)) {
      this.startLoad(parsed);
    }
  },

  savePark(this: VisualSearchController, { clickedUuid = '', clickedOffset = 0 } = {}) {
    if (!this.host || !this.state || !this.activeKey) return null;
    const entry = historyEntry();
    const key = this.activeKey;
    const keepHost = this.state.items.length <= MAX_PARKED_TILES;
    const state = { ...this.state };
    if (!keepHost)
      Object.assign(state, { masonryEl: null, masonryCols: [], footEl: null, subIconNodes: new Map() });
    const park = {
      host: keepHost ? this.host : null,
      urlKey: key,
      state,
      scrollY: window.scrollY || 0,
      clickedUuid,
      clickedOffset,
      parkedAt: Date.now(),
      settingsRev: this.settingsRevision
    };
    this.parks.delete(entry);
    this.parks.set(entry, park);
    while (this.parks.size > MAX_PARKS) {
      const oldKey = this.parks.keys().next().value;
      this.parks.delete(oldKey!);
    }
    this.expireParks();
    return park;
  },

  expireParks(this: VisualSearchController) {
    clearTimeout(this.parkExpiry);
    this.parkExpiry = 0;
    const now = Date.now();
    for (const [entry, park] of this.parks) if (now - park.parkedAt >= PARK_TTL_MS) this.parks.delete(entry);
    const oldest = this.parks.values().next().value;
    if (oldest)
      this.parkExpiry = setTimeout(
        () => this.expireParks(),
        Math.max(1, PARK_TTL_MS - (now - oldest.parkedAt))
      );
  },

  takePark(this: VisualSearchController, entryKey: string, currentUrl: string) {
    this.expireParks();
    let park = this.parks.get(entryKey);
    if (park?.urlKey !== currentUrl) {
      const entry = [...this.parks].reverse().find(([, value]) => value.urlKey === currentUrl);
      if (!entry) return null;
      [entryKey, park] = entry;
    }
    this.parks.delete(entryKey);
    this.expireParks();
    return park;
  },

  // The reader left: whatever this search was still waiting for must not act on the page they went to. What was on
  // screen is parked by then, and starts again if they come back to it.
  cancelSearch(this: VisualSearchController) {
    this.gen++;
    this.pendingUpload = '';
    this.stopPolling();
    if (this.state) this.state.loadingMore = false;
  },

  startDeparture(
    this: VisualSearchController,
    { clickedUuid = '', clickedOffset = 0, expectPost = false } = {}
  ) {
    if (!this.host?.isConnected || !this.mountedMain) return;
    this.stopVideoPreview();
    this.stopPolling();
    this.closeDropdown();
    this.cancelSearch();
    this.savePark({ clickedUuid, clickedOffset });
    if (expectPost) {
      this.pendingPostScrollReset = true;
      this.userScrolledRecently = false;
    }
    const main = this.mountedMain;
    const host = this.host;
    clearTimeout(this.outgoing?.timer);
    const timer = setTimeout(() => {
      if (this.outgoing?.host === host) this.releaseOutgoing({ keepHost: false });
    }, LEAVE_FAILSAFE_MS);
    this.outgoing = { main, host, timer };
  },

  releaseOutgoing(this: VisualSearchController, { keepHost = false } = {}) {
    const out = this.outgoing;
    if (!out) return;
    this.outgoing = null;
    clearTimeout(out.timer);
    if (!keepHost) {
      this.moreIO?.disconnect();
      this.masonry.disconnect();
      this.watchPreviewCandidates(null);
      this.finishProgress();
      if (out.host === this.host) this.host = null;
      this.restoreHiddenNodes();
      this.state = null;
      out.host?.remove();
      this.mountedMain = null;
      this.activeKey = '';
      this.activeSpecKey = '';
      if (!env.Model.parseVisualUrl(location.href)?.active) {
        document.documentElement?.removeAttribute('data-rt-visual-active');
        document.documentElement?.removeAttribute('data-rt-visual-ready');
        this.notifyOtherModules();
        this.restorePlayer();
      }
    }
  },

  unmountVisualHost(this: VisualSearchController) {
    if (!this.host && !this.state && !this.mountedMain && !this.hiddenNodes.size) return;
    this.stopVideoPreview();
    this.cancelSearch();
    this.stopScrollRestore();
    this.moreIO?.disconnect();
    this.masonry.disconnect();
    this.watchPreviewCandidates(null);
    this.finishProgress();
    this.closeDropdown();
    this.host?.remove();
    this.host = null;
    this.state = null;
    this.mountedMain = null;
    this.activeKey = '';
    this.activeSpecKey = '';
    this.restoreHiddenNodes();
  },

  teardownActive(this: VisualSearchController) {
    this.syncStyles(false);
    this.syncObserver();
    this.scheduleEpoch++;
    if (this.queuedFrame) cancelAnimationFrame(this.queuedFrame);
    this.queuedFrame = 0;
    this.queued = false;
    if (this.previewScrollFrame) cancelAnimationFrame(this.previewScrollFrame);
    this.previewScrollFrame = 0;
    this.gen++;
    this.cancelRestore();
    this.leavingToVisual = '';
    clearTimeout(this.leavingTimer);
    this.leavingTimer = 0;
    this.stopPolling();
    this.stopScrollRestore();
    clearTimeout(this.postScrollTimer);
    clearTimeout(this.outgoing?.timer);
    clearTimeout(this.waitingTimer);
    clearTimeout(this.progressTimer);
    this.progressBar?.remove();
    this.progressBar = null;
    this.progressTimer = 0;
    this.moreIO?.disconnect();
    this.outgoing = null;
    this.waitingForReplacedMain = null;
    this.waitingTimer = 0;
    this.closeDropdown();
    this.closeUploadPopover();
    this.closeLightbox();
    this.stopVideoPreview();
    clearTimeout(this.settleTimer);
    this.settleTimer = 0;
    this.endHold(false);
    this.fileInput?.remove();
    this.fileInput = null;
    for (const player of this.players.values()) this.dropPlayer(player);
    this.unmountVisualHost();
    this.teardownSearchTabs();
    this.teardownHeaderTriggers();
    this.teardownPostMenus();
    this.teardownMediaLenses();
    this.teardownNativeMediaViewer();
    this.parks.clear();
    clearTimeout(this.parkExpiry);
    this.parkExpiry = 0;
    clearTimeout(this.suppressClickTimer);
    this.suppressClickTimer = 0;
    this.suppressClickTarget = null;
    this.uploadPreviews.clear();
    for (const blob of this.videoBlobs.values()) URL.revokeObjectURL(blob.url);
    this.videoBlobs.clear();
    this.videoBlobBytes = 0;
    this.videoFetches.clear();
    this.nativeVideoLookups.clear();
    for (const objUrl of this.localPreviewUrls) URL.revokeObjectURL(objUrl);
    this.localPreviewUrls.clear();
    if (document.documentElement?.hasAttribute('data-rt-visual-active')) {
      document.documentElement.removeAttribute('data-rt-visual-active');
      document.documentElement.removeAttribute('data-rt-visual-ready');
      this.notifyOtherModules();
    }
  },

  destroy(this: VisualSearchController) {
    if (this.dead) return;
    this.dead = true;
    clearTimeout(this.settingsRetry);
    clearTimeout(this.lensTimer);
    this.cancelRestore();
    clearTimeout(this.leavingTimer);
    this.leavingTimer = 0;
    this.stopDocumentObservation?.();
    this.stopDocumentObservation = undefined;
    this.moreIO?.disconnect();
    this.videoIO?.disconnect();
    this.phoneMedia?.removeEventListener?.('change', this.onMediaChange);
    const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
    const storage = (globalThis.browser || globalThis.chrome)?.storage;
    try {
      storage?.onChanged?.removeListener!(this.onStorage);
    } catch {}
    try {
      runtime?.onMessage?.removeListener!(this.onSettingsMsg);
    } catch {}
    document.removeEventListener('pointerdown', this.onDocPointerDown, true);
    document.removeEventListener('pointermove', this.onHoldMove, true);
    for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, this.onHoldEnd, true);
    document.removeEventListener('contextmenu', this.onHoldMenu, true);
    this.endHold(false);
    document.removeEventListener('click', this.onDocClick, true);
    document.removeEventListener('keydown', this.onDocKeydown, true);
    document.removeEventListener('pointerover', this.onDocOver, true);
    document.removeEventListener('pointerout', this.onDocOut, true);
    document.removeEventListener('submit', this.onDocSubmit, true);
    document.removeEventListener('paste', this.onDocPaste, true);
    document.removeEventListener('visibilitychange', this.onVisibility);
    document.removeEventListener('reddit:route', this.onRoute);
    window.removeEventListener('popstate', this.onRoute);
    window.removeEventListener('pageshow', this.onPageShow);
    globalThis.navigation?.removeEventListener('currententrychange', this.onRoute);
    window.removeEventListener('scroll', this.onScrollPause);
    for (const evt of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.removeEventListener(evt, this.returnInputHandler, true);
    }
    this.fileInput?.remove();
    this.teardownActive();
  }
};
