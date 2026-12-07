import type { Discovery } from './controller';
import { env } from './env';
import { FEED_TRIGGER, mediaTypes, searchProofs } from './constants';
import { itemKey, replaceUrl } from './dom-helpers';
import type { DiscoveryPost, FeedFilterState, ProfileRoute } from './types';

export const filtersCoreMethods = {
  // Feed filters: date, post type, subreddit and the archive-backed Old sort. State lives in
  // rt_* URL params; context.key ignores them, so changing a filter never resets discovery.
  rtActive(this: Discovery) {
    const f = globalThis.RTFeedFilters;
    return Boolean(f && this.rtFilters && f.isActive(this.rtFilters));
  },

  archiveQueryOn(this: Discovery) {
    return (
      !this.isOwnList() &&
      (this.isSearch() || this.rtActive()) &&
      Boolean(globalThis.RTArchiveQuery?.search) &&
      Boolean(this.settings.archiveDiscovery)
    );
  },

  oldSort(this: Discovery) {
    return (
      (this.isSearch()
        ? this.effectiveSort() === 'old'
        : this.rtActive() && this.rtFilters!.sort === 'old') && this.archiveQueryOn()
    );
  },

  // Filtered archive pages are placed by date among Reddit's cards instead of waiting for a shared frontier.
  freeMerge(this: Discovery) {
    return (
      this.isSearch() ||
      this.oldSort() ||
      (this.blockedProfile && !(this.blockedUseSearch && this.kinds().length > 1)) ||
      (this.archiveQueryOn() && (this.context?.sort === 'new' || this.archiveOnly))
    );
  },

  rtPredicate(this: Discovery) {
    const f = globalThis.RTFeedFilters,
      sig = JSON.stringify(f!.serialize(this.rtFilters!)) + ':' + Math.floor(Date.now() / 60000);
    if (this.rtPred?.sig !== sig) this.rtPred = { sig, fn: f!.predicate(this.rtFilters!) };
    return this.rtPred!.fn;
  },

  filterItem(this: Discovery, post: DiscoveryPost, proof: RTSearchNativeFacts | null = null) {
    const f = globalThis.RTFeedFilters,
      key = itemKey(post),
      source = [this.archived.get(key), this.live.get(key)].find((item) => item?.postType) || post;
    const type =
      post.kind === 'comment' ? '' : (post.source === 'reddit' && proof?.type) || f!.inferType(source);
    return { created: post.created, kind: post.kind, subreddit: post.subreddit, postType: type };
  },

  filterMatch(this: Discovery, post: DiscoveryPost, { hydrate = false }: { hydrate?: boolean } = {}) {
    if (this.isOwnList()) return this.ownListMatch(post);
    if (this.isSearch()) {
      const node = this.nodes.get(itemKey(post)),
        savedProof = searchProofs.get(node!),
        native = savedProof ? null : node?.querySelector('shreddit-post,shreddit-profile-comment');
      const proof = savedProof || (native && env.M.searchNativeFacts(native));
      const f = globalThis.RTFeedFilters,
        pendingType = hydrate && post.source === 'reddit' && (!proof || proof.comment),
        state = {
          ...this.rtFilters,
          types: this.searchKind() === 'comment' || pendingType ? [] : this.rtFilters!.types
        };
      const item = this.filterItem(post, proof);
      if (!f!.predicate(state as FeedFilterState)(item)) return false;
      if (this.context!.type === 'media' && !pendingType && !mediaTypes.includes(item.postType)) return false;
      // Native cards can prove a type that search metadata did not carry.
      if (
        !pendingType &&
        (post.source !== 'reddit' || this.searchReddit!.residual) &&
        !globalThis.RCSCore!.matchRecord(this.searchParsed, env.M.searchRecord(post, proof))
      )
        return false;
      return true;
    }
    return !this.rtActive() || this.rtPredicate()(this.filterItem(post));
  },

  nativeItem(this: Discovery, native: HTMLElement | null | undefined, entry: { timestamp: number }) {
    const kind = native?.matches?.('shreddit-profile-comment') ? 'comment' : 'post',
      href = native?.querySelector?.('a[href^="/r/"]')?.getAttribute('href') || '';
    return {
      kind,
      created: entry.timestamp,
      subreddit:
        native?.getAttribute('subreddit-name') ||
        native?.getAttribute('subreddit-prefixed-name') ||
        href.match(/^\/r\/([^/]+)/)?.[1] ||
        '',
      postType:
        kind === 'comment'
          ? ''
          : native
            ? (globalThis.RTFeedFilters?.inferType?.(native) ?? native.getAttribute('post-type')) || ''
            : ''
    };
  },

  syncFiltersFromUrl(this: Discovery) {
    const f = globalThis.RTFeedFilters;
    if (!f || this.context?.kind !== 'profile' || this.rtSearch === location.search) return;
    this.rtSearch = location.search;
    const next = this.readFilters();
    if (!f.equal(next!, this.rtFilters || f.empty()))
      this.setFilters(next as FeedFilterState, { write: false });
  },

  feedStart(this: Discovery) {
    const own = this.sectionFilters?.button,
      ownBox = own?.isConnected ? own.getBoundingClientRect() : null;
    if (ownBox && (ownBox.width || ownBox.height)) return own;
    const button = this.activityDropdown?.isConnected
      ? this.activityDropdown.querySelector(FEED_TRIGGER)
      : null;
    const box = button?.getBoundingClientRect();
    return box && (box.width || box.height) ? button : this.feed;
  },

  withFilterViewport(this: Discovery, change: () => void) {
    if (this.changingFeedFilter) return change();
    const keepStart = globalThis.RTFeedFilters?.keepFeedStart;
    // Apply the new list immediately and let the toolbar own scroll placement for this update.
    this.changingFeedFilter = true;
    try {
      return keepStart ? keepStart(this.feedStart(), change) : change();
    } finally {
      this.changingFeedFilter = false;
    }
  },

  updateFilterBatch(this: Discovery) {
    this.activeProfileBatch = null;
    this.nativeBatch.queue = this.nativeBatch.queue.filter((node: HTMLElement) => {
      const post = this.postMetadata.get(node.dataset.key!);
      if (post && this.eligibleProfilePost(post, node)) return true;
      node.dataset.rtNativeState = 'idle';
      return false;
    });
  },

  setActivityFilter(this: Discovery, value: string, close: () => void) {
    if (this.activityFilter === value) {
      close();
      return;
    }
    this.withFilterViewport(() => {
      this.activityFilter = value;
      this.updateFilterBatch();
      if (this.checkArchiveStatusInFilter()) this.verifyArchiveStatuses(this.archived.values());
      else {
        this.verifyQueue.length = 0;
        this.verifyQueued.clear();
        this.verifyRetry = [];
        this.clearSourceRetries((key: string) => key === 'verify');
      }
      this.syncActivityPresentation();
      this.ensureActivityMenu();
      this.render({ reuseCards: true });
      close();
      this.ensureActivityArchive();
      this.ensureBlockedHidden();
      if (this.batchedProfile) this.advanceProfileBatch(true);
    });
  },

  setFilters(this: Discovery, next: FeedFilterState, { write = true }: { write?: boolean } = {}) {
    const f = globalThis.RTFeedFilters;
    if (!f || this.context?.kind !== 'profile') return;
    next = f.clone(next);
    next.subreddits = next.subreddits.slice(0, f.maxSubreddits);
    if (this.context.section) next.sort = null;
    const prev = this.rtFilters || f.empty();
    if (f.equal(prev, next)) return;
    // A section only chooses among what it has read (its walk has no date window); Removed's search reads its window again.
    if (this.context.section) {
      this.withFilterViewport(() => {
        this.rtFilters = next;
        this.rtPred = null;
        if (write) f.write(next);
        this.rtSearch = location.search;
        const state = this.listState;
        if (state?.localPage && this.context!.list === 'removed')
          this.loadRemovedPage(state, this.context as ProfileRoute, { replace: true });
        else if (state?.localPage && this.context!.list === 'history')
          this.loadViewedPage(state, this.context as ProfileRoute, { replace: true });
        else this.renderOwnList();
        this.renderFilterChips();
        this.syncFilterMenu();
      });
      return;
    }
    if (this.isOwnList()) {
      const dateChanged =
        this.context.list === 'removed' && JSON.stringify(prev.date) !== JSON.stringify(next.date);
      this.rtFilters = next;
      this.rtPred = null;
      if (write) {
        const url = new URL(location.href);
        for (const name of ['rt_date', 'rt_type', 'rt_sub', 'rt_sort']) url.searchParams.delete(name);
        for (const [name, value] of Object.entries(f.serialize(next)))
          url.searchParams.set(name, value as string);
        replaceUrl(url);
      }
      this.rtSearch = location.search;
      this.searchParkAt = this.searchParkKey();
      this.renderFilterChips();
      this.syncFilterMenu();
      if (dateChanged) {
        this.generation = ++env.generationSeq;
        for (const c of this.controllers) c.abort();
        this.controllers.clear();
        this.listState = {
          items: new Map(),
          scanned: 0,
          loading: false,
          done: false,
          capped: false,
          error: '',
          after: null
        };
        this.loadOwnList();
      } else this.renderOwnList();
      return;
    }
    if (this.isSearch()) {
      this.restartSearch(next, { write });
      return;
    }
    // Cards released while filtering are gone from the page; only Reddit can bring them back.
    if (this.releasedNative) {
      this.releasedNative = 0;
      f.write(next);
      this.reloadPage();
      return;
    }
    this.withFilterViewport(() => {
      this.rtFilters = next;
      this.rtPred = null;
      if (write) {
        f.write(next);
      }
      this.rtSearch = location.search;
      this.applyFilters(prev);
    });
  },

  applyFilters(this: Discovery, prev: FeedFilterState) {
    this.renderFilterChips();
    if (this.rtAgg && this.rtAgg.key !== this.aggKey()) this.rtAgg = null;
    this.syncFilterMenu();
    this.renderSubredditOptions();
    if (!this.host?.isConnected) return;
    const generation = this.generation;
    // A changed archive query (date window, subreddit, direction) starts a fresh archive stream; what is loaded stays.
    if (
      (this.archiveSig !== undefined || this.oldSort()) &&
      this.archiveSigNow() !== this.archiveSig &&
      this.settings.archiveDiscovery
    ) {
      this.beforeByKind = {};
      this.archiveMore = {};
      this.moreArchive = false;
      if (this.sourceNotices) delete this.sourceNotices.searched;
      for (const kind of this.kinds()) this.sourceFrontiers.delete('archive-' + kind);
      if (
        this.archiveOnly ||
        this.freeMerge() ||
        this.context!.sort === 'new' ||
        this.activityFilter === 'deleted'
      ) {
        const go = () => {
          if (generation === this.generation) this.loadArchive();
        };
        if (this.archiveBusy) this.archiveRun!.then(go, go);
        else go();
      }
    }
    if (prev.sort === 'old' && !this.rtFilters!.sort && !this.loaded && !this.busy && !this.archiveOnly)
      this.loadReddit();
    this.updateFilterBatch();
    this.render({ reuseCards: true });
  }
};
