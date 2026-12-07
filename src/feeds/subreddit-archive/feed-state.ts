import type {
  ArchiveFeedState,
  ArchiveState,
  ArchiveStateSpec,
  ArchiveThreadState
} from '../subreddit-archive-types';
import { PAGE_SIZE } from './constants';
import type { SubredditArchive } from './controller';

export const feedStateMethods = {
  // ---- loading (shared by the feed and search pages) -------------------------------------------------------------
  newState(this: SubredditArchive, key: string, spec: ArchiveStateSpec): ArchiveState {
    return {
      key,
      ...spec,
      items: [],
      seen: new Set(),
      cursor: null,
      hasMore: true,
      started: false,
      loading: false,
      error: null,
      searchedBackTo: null,
      stalled: false,
      mode: '',
      gen: 0,
      cards: new Map()
    };
  },

  // The type filter is part of the key: each filter scans the archive on its own, so its count never
  // depends on how far another filter had paged.
  feedKey(this: SubredditArchive) {
    const filters = this.filterState(),
      f = globalThis.RTFeedFilters;
    return JSON.stringify([
      filters.sort === 'old' ? 'asc' : 'desc',
      f ? f.serialize(filters)[f.params.date] || '' : '',
      [...(filters.types || [])].sort().join(','),
      this.flairFilter || '',
      this.nsfwFilter || ''
    ]);
  },

  current(this: SubredditArchive) {
    const key = this.feedKey();
    let state = this.states.get(key);
    if (!state) {
      // A new key supersedes the previous feed: cancel its requests and drop its cards, so neither
      // stale cards nor an error from a superseded request can render under the new filters.
      for (const old of this.states.values()) this.retireFeedState(old);
      this.states.clear();
      state = this.newState(key, {
        scope: 'feed',
        name: this.name,
        tab: 'posts',
        media: false,
        asc: this.filterState().sort === 'old',
        range: globalThis.RTFeedFilters?.dateRange(this.filterState()) || null,
        parsed: null,
        plan: null,
        query: '',
        flair: this.flairFilter || '',
        nsfw: this.nsfwFilter || ''
      }) as ArchiveFeedState;
      Object.assign(state, { want: PAGE_SIZE, scanFills: 0, paused: false });
      this.states.set(key, state);
    }
    state.sortMode = this.sortMode();
    return state;
  },

  cancelAutoRetry(this: SubredditArchive, state: ArchiveState | ArchiveThreadState) {
    clearTimeout(state.autoRetryTimer!);
    state.autoRetryTimer = null;
  },

  cancelFill(this: SubredditArchive, state: ArchiveState) {
    state.gen++;
    state.loading = false;
    state.fillController?.abort();
    state.fillController = null;
    this.cancelAutoRetry(state);
  },

  retireFeedState(this: SubredditArchive, state: ArchiveState, { stashCards = false } = {}) {
    this.cancelFill(state);
    state.cardWindow?.clear();
    state.cardWindow = null;
    if (stashCards) {
      state.stashedCards = new Map();
      state.stashedGaps = new Map();
      for (const [id, card] of state.cards) {
        if (card.hasAttribute('data-rt-archive-gap'))
          state.stashedGaps.set(id, {
            className: card.className,
            ui: card.dataset.rtUi,
            style: card.style.cssText,
            media: card.dataset.rtArchiveMediaState
          });
        else state.stashedCards.set(id, new WeakRef(card));
      }
    }
    state.cards.clear();
    const recent = (this.recentPosts ||= new Map());
    for (const item of state.items)
      if (item?.kind !== 'comment') {
        recent.delete(item.fullname);
        recent.set(item.fullname, item);
      }
    while (recent.size > 300) recent.delete(recent.keys().next().value);
  },

  activeFeed(this: SubredditArchive, state: ArchiveState) {
    return Boolean(this.mounted && !this.mounted.thread && this.states.get(this.feedKey()) === state);
  },

  localFilter(this: SubredditArchive) {
    return (
      (this.filterState().types || []).length > 0 || Boolean(this.flairFilter) || Boolean(this.nsfwFilter)
    );
  },

  refresh(this: SubredditArchive) {
    if (!this.mounted) return;
    const state = this.current();
    this.renderList();
    if (!state.started) this.fillFeed(state);
  },

  // auto: the scroll sentinel asked. It reveals the next page once the current one is full; it never
  // restarts a paused scan (only the user's "Search older" does).
  loadMore(this: SubredditArchive, { auto = false } = {}) {
    if (!this.mounted || this.mounted.thread) return;
    const state = this.current();
    if (state.loading || state.error || !state.started) return;
    const count = this.visibleItems(state).length;
    if (count < state.want) {
      if (!state.hasMore || (state.paused && auto)) return;
      if (!auto) {
        state.paused = false;
        state.scanFills = 0;
      }
      this.fillFeed(state);
      return;
    }
    state.want += PAGE_SIZE;
    state.scanFills = 0;
    state.paused = false;
    if (count < state.want && state.hasMore) {
      this.fillFeed(state);
      return;
    }
    this.renderList();
    // Keep one page buffered so the next reveal is immediate.
    if (count - state.want < PAGE_SIZE && state.hasMore) {
      this.fillFeed(state);
      return;
    }
    this.reobserve();
  },

  retry(this: SubredditArchive) {
    if (!this.mounted) return;
    const state = this.current();
    if (!state.loading) {
      state.error = null;
      state.scanFills = 0;
      state.paused = false;
      this.fillFeed(state);
    }
  },

  reobserve(this: SubredditArchive) {
    if (this.io && this.sentinel?.isConnected) {
      this.io.unobserve(this.sentinel);
      this.io.observe(this.sentinel);
    }
  }
};
