import type { Discovery } from './controller';
import type { ParkedViewState } from './types';
import { env } from './env';
import { sharedKeys } from './constants';
import { nativeBatchState } from './dom-helpers';
import { pageRoute } from './route-identity';

type H = HTMLElement;
type Bag = Record<string, unknown>;
type R = {
  retainNavigation?: boolean;
  detach?: boolean;
  keepCards?: boolean;
  restoreImmediately?: boolean;
};

export const viewResetMethods = {
  reset(
    this: Discovery,
    { retainNavigation = false, detach = false, keepCards = false, restoreImmediately = false }: R = {}
  ) {
    this.stopRemovedRechecks();
    this.flushVirtualization();
    const oldBatch = this.nativeBatch;
    this.nativeBatch = nativeBatchState();
    if (oldBatch) {
      oldBatch.queue.length = 0;
      oldBatch.overflowCursor = null;
      for (const controller of oldBatch.requests.values()) controller.abort();
      oldBatch.requests.clear();
    }
    clearTimeout(this.scrollDeferTimer!);
    this.scrollDeferTimer = null;
    this.scrollDeferred?.clear();
    clearTimeout(this.holdTimer!);
    this.holdTimer = null;
    this.holdKey = '';
    clearTimeout(this.stripShowTimer!);
    this.stripShowTimer = null;
    this.stripGroup?.removeAttribute('data-rt-strip-placing');
    if (this.removedTabWrites?.frame) {
      cancelAnimationFrame(this.removedTabWrites.frame);
      this.removedTabWrites.frame = 0;
      this.removedTabWrites.n = 0;
    }
    this.pagerPacer?.destroy();
    this.pagerPacer = null;
    if (this.rtChips) globalThis.RTFeedFilters?.releaseRail?.(this.rtChips);
    for (const node of this.nodes.values())
      if (node.rtEnterTimer) {
        clearTimeout(node.rtEnterTimer);
        node.rtEnterTimer = null;
        node.classList.remove('rt-native-enter', 'rt-native-inserted');
      }
    this.clearHeaderFilters({ keepElements: this.keepSearchControls() });
    this.listState = null;
    clearTimeout(this.topLoaderTimer!);
    this.topLoaderTimer = null;
    this.nativeReach = undefined;
    this.continuationSeenAt = undefined;
    this.historyObserver?.disconnect();
    this.historyObserver = null;
    if (!detach) {
      this.listEmpty?.remove();
      this.searchEmpty?.remove();
    }
    this.listEmpty = null;
    this.searchEmpty = null;
    const tabs = this.listTabs,
      tabShell = this.listTabsShell;
    const undoTabs = () => {
      for (const [tab, state] of tabs || []) {
        tab.setAttribute('href', state.href!);
        tab.toggleAttribute('faceplate-tab-selected', state.selected);
        if (state.current == null) tab.removeAttribute('aria-current');
        else tab.setAttribute('aria-current', state.current);
        tab.removeEventListener('click', state.click, true);
      }
      tabShell?.remove();
    };
    // A parked list search keeps its tabs on screen; whatever Reddit didn't replace is put back after its page loads.
    if (!detach || !this.parkingVisible || this.leaveRestoreMs === 0 || !tabs) undoTabs();
    else
      setTimeout(() => {
        const now = pageRoute();
        if (!(now?.kind === 'profile' && now.view === 'search') || !tabShell?.isConnected) undoTabs();
      }, this.leaveRestoreMs ?? 5000);
    this.listTabs = null;
    this.listTabsShell = null;
    // Search owns a separate feed; Reddit's original result objects stay in place.
    // Leaving search (opening a result): Reddit's own results stay hidden until Reddit replaces the page,
    // so its unfiltered list never flashes during the transition. Turning the feature off still restores them.
    const route = pageRoute(),
      leavingSearch =
        !restoreImmediately &&
        !this.dead &&
        this.settings?.postDiscovery !== false &&
        !(route?.kind === 'profile' && route.view === 'search');
    const restore = (entries: Iterable<[HTMLElement, HTMLElement['hidden']]>) => {
      for (const [node, hidden] of entries)
        if (node.hasAttribute('data-rt-search-hidden')) {
          node.hidden = hidden;
          node.removeAttribute('data-rt-search-hidden');
        }
    };
    clearTimeout(this.leaveRestoreTimer!);
    this.leaveRestoreTimer = null;
    const pendingLeave = this.leaveHidden || [];
    this.leaveHidden = null;
    // Only the page being left is held; a page Reddit has already put back (Back) shows at once.
    const leftMain = this.searchFeed?.closest('main') || this.feed?.closest('main');
    if (leavingSearch && leftMain)
      for (const entry of this.searchHidden || [])
        if (!leftMain.contains(entry[0])) {
          restore([entry]);
          this.searchHidden.delete(entry[0]);
        }
    if (leavingSearch && this.searchHidden?.size && this.leaveRestoreMs !== 0) {
      // Anything Reddit didn't replace comes back once its page has had time to load.
      const entries = new env.M.WeakElementMap<HTMLElement, HTMLElement['hidden']>();
      for (const [node, hidden] of [...pendingLeave, ...this.searchHidden])
        if (!entries.has(node)) entries.set(node, hidden);
      this.leaveHidden = entries;
      this.leaveRestoreTimer = setTimeout(() => {
        this.leaveRestoreTimer = null;
        if (this.leaveHidden === entries) {
          this.leaveHidden = null;
          const now = pageRoute();
          if (!(now?.kind === 'profile' && now.view === 'search'))
            restore([...entries].filter(([node]) => node.isConnected));
        }
      }, this.leaveRestoreMs ?? 5000);
    } else restore([...pendingLeave, ...(this.searchHidden || [])]);
    // detach (a parked search): everything stays on screen until Reddit replaces the page.
    if (!detach) this.scopeSwitcher?.remove();
    this.scopeSwitcher = null;
    this.searchHidden = new env.M.WeakElementMap();
    if (!detach) {
      this.searchFeed?.remove();
      this.removedViewPill?.remove();
      this.removedViewPill = null;
    }
    this.searchFeed = null;
    this.searchResumeMenu = null;
    this.searchRestoringMenu = false;
    // detach: stop all work but leave every change inside the retained feed.
    const undo = !detach;
    if (undo)
      for (const node of this.collapsedNativeRules || []) node.removeAttribute('data-rt-rule-collapsed');
    this.collapsedNativeRules = new env.M.WeakElementSet();
    if (undo) {
      for (const node of this.mergePendingNodes || []) node.removeAttribute('data-rt-order-pending');
      this.feed?.removeAttribute('data-rt-merge-waiting');
    }
    this.mergePendingNodes = new env.M.WeakElementSet();
    this.publishedNative = new WeakSet();
    if (undo) {
      this.feed?.removeAttribute('data-rt-activity');
      this.feed?.removeAttribute('data-rt-loading-owner');
    }
    this.feedPresentationObserver?.disconnect();
    this.feedPresentationObserver = null;
    this.feed?.removeAttribute('data-rt-filter-paced');
    this.pacedOn = false;
    if (undo) for (const style of this.nativeLoadingStyles || []) style.remove();
    this.nativeLoadingStyles = new Set();
    if (undo)
      for (const [node, hidden] of this.filteredNative || []) {
        (node as H).hidden = hidden;
        node.removeAttribute('data-rt-filter-hidden');
        node.removeAttribute('data-rt-activity-match');
        const original = this.virtualOriginal(node);
        if (original !== node) {
          (original as H).hidden = hidden;
          original.removeAttribute('data-rt-filter-hidden');
          original.removeAttribute('data-rt-activity-match');
        }
      }
    if (undo) {
      this.clearActivityMenu();
      this.controlsTarget?.remove();
      this.sectionFilters?.destroy();
    } else {
      this.detachActivityMenu();
      this.sectionFilters?.close(false);
    }
    this.controlsTarget = null;
    if (this.commentSort && undo) {
      this.commentSort.node.hidden = this.commentSort.hidden;
      this.commentSort.node.removeAttribute('data-rt-comment-sort-suppressed');
      this.commentSort = null;
    }
    this.commentSort = null;
    this.activityArchiveAttempted = false;
    if (undo) this.activityEmpty?.remove();
    this.activityEmpty = null;
    this.activityFilter = 'all';
    this.filteredNative = new env.M.WeakElementMap();
    this.releasedNative = 0;
    this.postStatuses = new Map();
    if (undo) {
      this.restoreRecoveredBodies();
      this.profileNavigation?.remove();
    } else this.forgetRecoveredBodies();
    if (!retainNavigation) {
      this.profileNavigation = null;
      this.navigationLease = crypto.randomUUID();
    } else if (this.profileNavigation?.dataset.state === 'loading')
      this.profileNavigation.dataset.state = 'idle';
    if (undo) {
      this.archiveNotice?.removeAttribute('data-rt-archive-notice');
      this.archiveShell?.remove();
      document.querySelector('[data-rt-ui="blocked-unsupported"]')?.remove();
    }
    this.archiveNotice =
      this.archiveNoticeAnchor =
      this.archiveShell =
      this.archiveMain =
      this.archiveStats =
      this.mobileArchiveStats =
      this.avatarSlot =
      this.avatarPlaceholder =
        null;
    this.profileOverlay = false;
    this.profileTransition = false;
    this.presentedFeedNodes = null;
    this.archiveOnly = false;
    this.blockedProfile = false;
    this.blockedUseSearch = false;
    this.blockedListed = new Set();
    this.accountState = '';
    this.generation = ++env.generationSeq;
    this.recoveryObserver?.disconnect();
    this.recoveryObserver = null;
    this.recoveryObserved = new WeakSet();
    clearTimeout(this.recoveryTimer!);
    this.recoveryTimer = null;
    clearTimeout(this.nativeResumeTimer!);
    this.nativeResumeTimer = null;
    this.nativeObserver?.disconnect();
    this.nativeObserver = null;
    this.batchObserver?.disconnect();
    this.batchObserver = null;
    this.nativeLoadingObserver?.disconnect();
    this.nativeLoadingObserver = null;
    this.nativeLoadingRoot = null;
    if (this.batchFrame) cancelAnimationFrame(this.batchFrame);
    this.batchFrame = null;
    this.activeProfileBatch = null;
    this.replyEnrichment = null;
    this.publishedCards = new Set();
    this.batchedProfile = false;
    this.batchInView = false;
    this.batchAutoPaused = false;
    this.forceProfileBatch = false;
    this.nativeRetries = new WeakMap();
    this.postMetadata = new Map();
    this.replyContexts = new Map();
    this.replyAuthors = new Map();
    this.replyArchiveChecked = new Set();
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    if (this.emptyFeed && undo) {
      this.emptyFeed.hidden = this.emptyWasHidden!;
      this.emptyFeed.removeAttribute('data-rt-empty-suppressed');
    }
    this.emptyFeed = null;
    if (undo && !keepCards)
      for (const node of this.nodes.values()) {
        const slot = this.feedSlot(node);
        if (slot !== node) {
          // Reddit still owns this placeholder and may restore its detached node.
          // Retire both without removing a slot from its virtualization stack.
          slot.dataset.rtRetired = 'true';
          node.dataset.rtRetired = 'true';
          node.replaceChildren();
          node.hidden = true;
        } else node.remove();
      }
    this.virtualNodes = new env.M.WeakElementMap();
    this.virtualSlots = new WeakMap();
    if (undo) {
      this.loading?.remove();
      this.host?.remove();
      this.rtChips?.remove();
    }
    this.loading = null;
    this.host = null;
    this.feed = null;
    this.context = null;
    this.live = new Map();
    this.commentOrigins = new Map();
    this.archived = new Map();
    if (undo) this.nodes.clear();
    else this.nodes = new Map();
    this.after = this.before = null;
    this.loaded = false;
    this.archiveLoaded = false;
    this.moreReddit = this.moreArchive = false;
    this.sourceErrors = {};
    this.sourceNotices = {};
    for (const entry of this.sourceRetries?.values() || []) clearTimeout(entry.timer!);
    this.sourceRetries = new Map();
    this.metadataPending = 0;
    this.recoveryChecked = new Set();
    this.recoveryActive = false;
    this.detailRecoveryStarted = false;
    this.busy = false;
    this.archiveBusy = false;
    this.initialPrefetchDone = false;
    this.sourcePending = new Set();
    this.sourceFrontiers = new Map();
    this.sourceStartedAt = new Map();
    this.nativeSeenAt = new WeakMap();
    this.initialNative = new WeakSet();
    clearTimeout(this.gateTimer!);
    this.gateTimer = null;
    this.gateAt = Infinity;
    this.redditRun = null;
    this.archiveRun = null;
    this.verifyQueue = [];
    this.verifyQueued = new Set();
    this.verifyRetry = [];
    this.verifyInFlight = null;
    this.recoveredKeys = new Set();
    this.mountSeen = null;
    this.verifyActive = false;
    this.pages = 0;
    this.afterByKind = {};
    this.beforeByKind = {};
    this.redMore = {};
    this.archiveMore = {};
    this.renderedPosts = [];
    this.summaryCounts = null;
    this.archiveSig = undefined;
    this.rtChips = null;
    this.sectionFilters = null;
    this.rtSearch = null;
    this.rtAgg = null;
    this.rtMenu = null;
  },

  // Leaving a profile parks its whole discovery state with its feed element.
  // Reddit keeps that element (cards included) and puts it back on Back with
  // its own scroll restore, so nothing is removed, copied or re-inserted:
  // work stops, every change stays in the retained feed, and the state is
  // adopted again when that feed returns. Up to parkLimit profiles are kept;
  // older ones are torn down properly.
  viewState(this: Discovery): ParkedViewState {
    const state: ParkedViewState = {};
    // Dynamic property snapshot of everything not in sharedKeys.
    // biome-ignore format: keep single line for check-types-only
    for (const key of Object.keys(this)) if (!sharedKeys.has(key)) (state as unknown as Bag)[key] = (this as unknown as Bag)[key];
    state.nodes = new Map(this.nodes);
    if (this.verifyInFlight) {
      state.verifyQueue = [...this.verifyInFlight, ...this.verifyQueue];
      state.verifyQueued = new Set(state.verifyQueue.map((post) => post.fullname));
      state.verifyInFlight = null;
    }
    return state;
  },

  parkedViewState(this: Discovery): ParkedViewState {
    const state = this.viewState();
    // Timers, observers and request closures belong to the running view.
    // Back reuses the cards, cursors and unfinished publication batch.
    for (const key of [
      'nativeBatch',
      'nativeObserver',
      'batchObserver',
      'feedPresentationObserver',
      'nativeLoadingObserver',
      'nativeLoadingRoot',
      'historyObserver',
      'recoveryObserver',
      'recoveryObserved',
      'recheckObserver',
      'batchFrame',
      'gateTimer',
      'topLoaderTimer',
      'recoveryTimer',
      'recheckTimer',
      'redditRun',
      'archiveRun',
      'replyEnrichment'
    ])
      (state as unknown as Bag)[key] = null;
    state.controllers = new Set();
    state.sourceRetries = new Map(
      [...this.sourceRetries].map(([key, entry]) => [key, { ...entry, timer: null }])
    );
    return state;
  },

  // Only a view Reddit has taken out of the page is parked; anything still
  // displayed is torn down as before.
  parkable(this: Discovery) {
    return (
      (this.context?.view !== 'search' || this.blockedProfile) &&
      Boolean(
        this.settings.postDiscovery &&
          !this.settingsError &&
          this.context?.kind === 'profile' &&
          this.feed &&
          !this.feed.isConnected &&
          location.hostname !== 'old.reddit.com'
      )
    );
  },

  // Reddit replaced the feed of the profile being viewed: keep what was
  // loaded and move the same rendered cards into the new feed.
  carryOver(this: Discovery, state: ParkedViewState | null | undefined) {
    if (!state || state.archiveOnly !== this.archiveOnly || state.blockedProfile !== this.blockedProfile)
      return false;
    // Dynamic property carry-over from parked view snapshot.
    for (const name of [
      'live',
      'archived',
      'commentOrigins',
      'nodes',
      'publishedCards',
      'replyContexts',
      'replyAuthors',
      'replyArchiveChecked',
      'sourceFrontiers',
      'sourceErrors',
      'recoveryChecked',
      'activityFilter',
      'postStatuses',
      'archiveSig',
      'loaded',
      'archiveLoaded',
      'pages',
      'moreReddit',
      'moreArchive',
      'initialPrefetchDone',
      'afterByKind',
      'beforeByKind',
      'redMore',
      'archiveMore',
      'recoveredKeys',
      'verifyQueue',
      'verifyQueued',
      'verifyRetry',
      'blockedUseSearch',
      'blockedListed'
    ])
      if (name in state) (this as unknown as Bag)[name] = (state as unknown as Bag)[name];
    for (const node of this.nodes.values()) {
      node.classList.remove('rt-native-enter', 'rt-native-inserted');
      if (['loading', 'queued'].includes(node.dataset.rtNativeState!)) node.dataset.rtNativeState = 'idle';
      this.results.append(node);
    }
    const generation = this.generation;
    queueMicrotask(() =>
      this.resumeWork(generation, new Set(state.sourcePending || []), state.sourceRetries || new Map(), false)
    );
    return true;
  }
};
