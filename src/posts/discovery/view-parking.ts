import type { Discovery } from './controller';
import type { Context, DiscoveryRoute, FeedNode, ParkedViewState, ProfileRoute, SourceRetry } from './types';
import { env } from './env';
import { parkLimit, profileBatchSize, sharedKeys } from './constants';
import { nativeBatchState } from './dom-helpers';
import { pageRoute } from './route-identity';

type Bag = Record<string, unknown>;

interface ViewParkingMethods {
  searchParkKey(this: Discovery, context?: Context | null): string;
  hasSearchPark(this: Discovery, context?: DiscoveryRoute | null): boolean;
  parkSearch(this: Discovery, options?: { keepVisible?: boolean }): boolean;
  restoreSearchPark(this: Discovery, context: DiscoveryRoute, main: Element): boolean;
  leaveProfile(this: Discovery, options?: { retainNavigation?: boolean; always?: boolean }): void;
  parkedFor(
    this: Discovery,
    context: DiscoveryRoute,
    returning?: boolean
  ): [FeedNode, ParkedViewState] | null;
  adopt(this: Discovery, feed: FeedNode, state: ParkedViewState): void;
  resumeWork(
    this: Discovery,
    generation: number,
    interrupted: Set<string>,
    retries: Map<string, SourceRetry>,
    firstLoad: boolean
  ): void;
  discardParked(this: Discovery, state: ParkedViewState): void;
  discardAllParked(this: Discovery): void;
}

export const viewParkingMethods: ViewParkingMethods = {
  // Search results live in our own feed, and Reddit rebuilds its search page on Back, so a search
  // is parked by its address and put back into the rebuilt page (see restoreSearchPark).
  searchParkKey(this: Discovery, context: Context | null = this.context) {
    if (context?.section) return context.key;
    return context?.view === 'search'
      ? context.key +
          '|' +
          new URLSearchParams(
            [...new URLSearchParams(location.search)].filter(([name]) => /^rt_/.test(name))
          ).toString()
      : '';
  },

  hasSearchPark(this: Discovery, context: DiscoveryRoute | null = pageRoute()) {
    return (
      !this.dead &&
      this.settings.postDiscovery &&
      !this.settingsPending &&
      !this.settingsError &&
      context?.view === 'search' &&
      Boolean(this.searchParks?.has(this.searchParkKey(context)))
    );
  },

  parkSearch(this: Discovery, { keepVisible = false }: { keepVisible?: boolean } = {}) {
    const route = pageRoute();
    if (
      this.blockedProfile ||
      !this.searchParkAt ||
      this.context?.view !== 'search' ||
      !this.host ||
      !this.feed ||
      this.dead ||
      this.settingsError ||
      !this.settings.postDiscovery ||
      (route?.key === this.context.key && this.host.isConnected) ||
      (!this.listState && !this.nodes.size)
    )
      return false;
    const clicked =
      this.profileClickScroll?.key === this.context.key && Date.now() - this.profileClickScroll.at < 5000
        ? this.profileClickScroll
        : null;
    if (this.listState?.storeOpen) {
      this.stopRemovedRechecks();
      for (const [key, post] of this.listState.items)
        if (post.approved) {
          this.listState.items.delete(key);
          this.dropCard(key);
        }
      this.listState.opened = false;
      this.listState.interrupted = true;
      this.listState.rechecks = null;
    }
    this.flushVirtualization();
    const state = this.parkedViewState();
    state.parkedAt = Date.now();
    state.scrollY = clicked ? clicked.y : window.scrollY;
    state.scrollAnchor = clicked?.anchor || this.captureFeedViewport();
    for (const node of this.nodes.values()) node.classList.remove('rt-native-enter', 'rt-native-inserted');
    this.searchParks ||= new Map();
    const key = this.searchParkAt;
    const old = this.searchParks.get(key);
    if (old) {
      this.searchParks.delete(key);
      this.discardParked(old.state);
    }
    this.searchParks.set(key, { state, feed: this.feed });
    // Opening a result: the parked results stay visible while Reddit loads that page, and go with Reddit's page.
    // Another search (tab, query) mounts at once, so its parked predecessor leaves the screen now.
    const pieces = [this.host, this.feed, this.scopeSwitcher, this.listTabsShell];
    this.parkingVisible = keepVisible;
    try {
      this.reset({ detach: true, retainNavigation: true });
    } finally {
      this.parkingVisible = false;
    }
    if (!keepVisible) for (const piece of pieces) piece?.remove();
    while (this.searchParks.size > 3) {
      const [oldKey, parked] = this.searchParks.entries().next().value!;
      this.searchParks.delete(oldKey);
      this.discardParked(parked.state);
    }
    return true;
  },

  restoreSearchPark(this: Discovery, context: DiscoveryRoute, main: Element) {
    const key = this.searchParkKey(context),
      park = key && this.searchParks?.get(key);
    if (!park) return false;
    this.searchParks!.delete(key);
    if (Date.now() - park.state.parkedAt! > 15 * 60000) {
      this.discardParked(park.state);
      return false;
    }
    const target = context.section ? this.mountRemovedFeed(main) : this.mountSearchFeed(main);
    const hidden = this.searchHidden;
    if (!target) {
      this.searchParks!.set(key, park);
      return false;
    }
    if (this.context) this.leaveProfile({ always: true });
    this.scopeSwitcher = null;
    target.replaceWith(park.feed!);
    this.adopt(park.feed!, park.state);
    this.searchFeed = park.feed;
    this.searchParkAt = key;
    if (this.host!.nextElementSibling !== park.feed) park.feed!.before(this.host!);
    (this.scopeSwitcher as HTMLElement | null)?.remove();
    this.scopeSwitcher = null;
    this.listEmpty =
      this.listEmpty?.isConnected && park.feed!.contains(this.listEmpty) ? this.listEmpty : null;
    this.searchEmpty =
      this.searchEmpty?.isConnected && park.feed!.contains(this.searchEmpty) ? this.searchEmpty : null;
    // The rebuilt page has fresh Reddit results to hide, and cards that never rendered are observed again.
    this.searchHidden = context.section ? hidden : new env.M.WeakElementMap();
    this.suppressSearchPage();
    this.observeNativeCards();
    for (const node of this.nodes.values())
      if (!node.hidden && node.dataset.rtNativeState === 'idle') {
        if (this.nativeObserver) this.nativeObserver.observe(node);
        else this.queueNative(node);
      }
    this.renderFilterChips();
    if (context.list) this.syncOwnListTabs();
    const y = park.state.scrollY || 0;
    if (y || park.state.scrollAnchor) this.restoreProfileScroll(y, park.state.scrollAnchor);
    return true;
  },

  leaveProfile(
    this: Discovery,
    { retainNavigation = false, always = false }: { retainNavigation?: boolean; always?: boolean } = {}
  ) {
    if (!always && this.parkSearch({ keepVisible: true })) return;
    if (!this.parkable()) {
      if (always || this.host || this.context) this.reset({ retainNavigation });
      return;
    }
    this.flushVirtualization();
    const feed = this.feed!,
      state = this.parkedViewState();
    const clicked =
      this.profileClickScroll?.key === this.context!.key && Date.now() - this.profileClickScroll!.at < 5000
        ? this.profileClickScroll
        : null;
    if (this.profileHandoff?.sourceKey === this.context!.key) {
      state.handoffScrollY = this.profileHandoff!.scrollY;
      state.handoffAnchor = this.profileHandoff!.anchor || null;
    } else if (clicked) {
      state.handoffScrollY = clicked.y;
      state.handoffAnchor = clicked.anchor || null;
    } else if (this.profileScrollY !== undefined) {
      state.handoffScrollY = this.profileScrollY;
      state.handoffAnchor = this.profileScrollAnchor || null;
    }
    // Reattaching the feed would replay entrance animations; they already ran.
    for (const node of this.nodes.values()) node.classList.remove('rt-native-enter', 'rt-native-inserted');
    this.parked.delete(feed);
    this.parked.set(feed, state);
    // Reddit may leave our header in place while swapping the feed (tab change).
    const host = this.host;
    this.reset({ detach: true, retainNavigation: true });
    if (host?.isConnected && !host.contains(feed)) host.remove();
    while (this.parked.size > parkLimit) {
      const [old, parked] = this.parked.entries().next().value!;
      this.parked.delete(old);
      this.discardParked(parked);
    }
  },

  parkedFor(this: Discovery, context: DiscoveryRoute, returning = false) {
    for (const [feed, state] of [...this.parked].reverse()) {
      if (state.context?.key !== context.key || !state.host) continue;
      if (
        feed.isConnected ||
        (returning &&
          !state.archiveOnly &&
          !state.blockedProfile &&
          state.handoffScrollY !== undefined &&
          state.rtSearch === location.search)
      )
        return [feed, state];
    }
    return null;
  },

  adopt(this: Discovery, feed: FeedNode, state: ParkedViewState) {
    this.parked.delete(feed);
    // Dynamic property restore from viewState()/parkedViewState() snapshot.
    for (const [key, value] of Object.entries(state)) (this as unknown as Bag)[key] = value;
    this.pruneVirtualSlots(this.virtualNodes.keys());
    if (!this.host!.isConnected && !this.host!.contains(feed)) feed.before(this.host!);
    // Work cut off by parking, resumed below.
    // A list search keeps its own progress (listState); it never sets the profile's loaded flags.
    const interrupted = new Set(state.sourcePending || []),
      retries = state.sourceRetries || new Map(),
      firstLoad = state.listState ? false : !state.loaded && !state.archiveLoaded;
    // Fresh generation: anything still in flight from before parking is ignored.
    this.generation = ++env.generationSeq;
    this.controllers = new Set();
    this.busy = this.archiveBusy = this.verifyActive = false;
    this.redditRun = this.archiveRun = null;
    this.sourcePending = new Set();
    this.metadataPending = 0;
    this.replyEnrichment = null;
    this.pacedOn = false;
    this.profileOverlay = this.profileTransition = false;
    this.gateTimer = null;
    this.gateAt = Infinity;
    // Flags and controls that only describe work in flight start clean.
    this.recoveryActive = false;
    this.recoveryTimer = null;
    this.batchFrame = null;
    this.batchAutoPaused = false;
    this.forceProfileBatch = false;
    this.mountSeen = null;
    if (this.discover) this.discover.disabled = false;
    if (this.more) this.more.disabled = false;
    this.host!.removeAttribute('aria-busy');
    for (const entry of retries.values()) clearTimeout(entry.timer!);
    this.sourceRetries = new Map();
    // Queued and loading renders were dropped with the old queue; queue them again.
    this.nativeBatch = nativeBatchState();
    for (const node of this.nodes.values())
      if (['loading', 'queued'].includes(node.dataset.rtNativeState!)) node.dataset.rtNativeState = 'idle';
    for (const key of [
      'feedPresentationObserver',
      'nativeLoadingObserver',
      'nativeLoadingRoot',
      'recoveryObserver',
      'nativeObserver'
    ])
      (this as unknown as Bag)[key] = null;
    this.recoveryObserved = new WeakSet();
    // Rebuild the activity menu from Reddit's rows; it reconnects its observer.
    this.clearActivityMenu();
    this.observeBatchTail();
    // Cards whose render was cut off by leaving are queued again, as part of
    // the same (re-stamped) batch.
    if (this.activeProfileBatch) {
      this.activeProfileBatch.generation = this.generation;
      this.activeProfileBatch.enriching = false;
    }
    for (const node of this.activeProfileBatch?.nodes || [])
      if (node.dataset.rtNativeState === 'idle') this.queueNative(node);
    this.settleProfileBatch();
    const generation = this.generation;
    queueMicrotask(() => this.resumeWork(generation, interrupted, retries, firstLoad));
  },

  // Continue what parking (or a feed replacement) interrupted: re-arm retries
  // for their remaining wait, restart streams that were cut off mid-request,
  // or the whole first load if it never finished. Never leave a view that
  // claims "Activity checked" while something was dropped.
  resumeWork(
    this: Discovery,
    generation: number,
    interrupted: Set<string>,
    retries: Map<string, SourceRetry>,
    firstLoad: boolean
  ) {
    if (generation !== this.generation || !this.host?.isConnected) return;
    // Resume incomplete lists; returning to History refreshes recent views and locally recorded visits.
    if (this.isOwnList() && this.listState) {
      const list = this.listState;
      if (list.storeOpen) {
        this.loadOwnList({ resume: true });
        return;
      }
      list.walkPaused = null;
      list.pausedReads = 0;
      if (
        this.context!.list === 'history' &&
        list.done &&
        !(list.localPage?.ready && list.revealed! > profileBatchSize)
      ) {
        list.loading = false;
        this.loadOwnList();
        return;
      }
      if (!list.done && !list.error) {
        list.loading = false;
        this.loadOwnList({ resume: true });
      }
      this.renderOwnList();
      this.updateProfileLoading();
      return;
    }
    for (const [key, entry] of retries) {
      this.sourceRetries.set(key, entry);
      entry.timer = setTimeout(
        () => {
          entry.timer = null;
          if (generation !== this.generation || !this.host?.isConnected) return;
          this.retrySource(key);
        },
        Math.max(0, (entry.at || 0) - Date.now())
      );
    }
    if (firstLoad) {
      if ((interrupted.size || this.autoDiscover) && this.context?.kind === 'profile') {
        if (this.archiveOnly) {
          if (this.settings.archiveDiscovery) this.loadArchive();
        } else this.refreshActivity();
      }
    } else {
      const pending = [...interrupted].filter((key) => !retries.has(key)),
        reddit = pending.filter((key) => !key.startsWith('archive-')),
        archive = pending.filter((key) => key.startsWith('archive-')).map((key) => key.slice(8));
      if (reddit.length) this.loadReddit({ retry: true, keys: reddit });
      if (archive.length && this.settings.archiveDiscovery) {
        for (const kind of archive) this.archiveMore[kind] = true;
        this.archiveRun = this.archivePage({ more: true, only: archive });
      }
    }
    this.pumpVerification();
    this.updateProfileLoading();
  },

  discardParked(this: Discovery, state: ParkedViewState) {
    const current = this.viewState(),
      navigation = this.profileNavigation;
    // Dynamic property swap to run reset() on a parked view snapshot, then restore current.
    for (const [key, value] of Object.entries(state)) (this as unknown as Bag)[key] = value;
    this.controllers = new Set();
    this.profileNavigation = null;
    try {
      this.reset({ retainNavigation: true });
    } finally {
      // biome-ignore format: keep single line for check-types-only
      for (const key of Object.keys(this)) if (!sharedKeys.has(key) && !(key in current)) delete (this as unknown as Bag)[key];
      Object.assign(this, current);
      this.profileNavigation = navigation;
      if (state.archiveNotice && this.archiveNotice === state.archiveNotice && this.archiveShell?.isConnected)
        this.archiveNotice.setAttribute('data-rt-archive-notice', 'true');
    }
  },

  discardAllParked(this: Discovery) {
    this.clearProfileHandoff();
    this.profileReturnKey = null;
    this.profileScrollRestore?.abort();
    this.profileClickScroll = null;
    const states = [
      ...this.parked.values(),
      ...[...(this.searchParks?.values() || [])].map((park) => park.state)
    ];
    this.parked.clear();
    this.searchParks?.clear();
    for (const state of states) this.discardParked(state);
  }
};
