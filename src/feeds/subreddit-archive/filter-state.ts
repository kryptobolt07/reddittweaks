import type { FeedView, NsfwFilter, SortMode } from '../subreddit-archive-types';
import type { SubredditArchive } from './controller';
import { setParams } from './dom';

// Declared up front: the default values below read `this`, which would otherwise make the group's type circular.
export interface FilterStateMethods {
  filterState(): RTFeedFilterState;
  sortMode(): SortMode;
  applyFilters(next: RTFeedFilterState, options?: { top?: boolean }): void;
  setExtraFilters(options?: { flair?: string; nsfw?: NsfwFilter }): void;
  setViewType(next: FeedView): void;
}

export const filterStateMethods: FilterStateMethods = {
  // ---- feed controls: Reddit's row of sort / time / type dropdowns ---------------------------------------------
  filterState(this: SubredditArchive): RTFeedFilterState {
    return this.filters || { date: null, types: [], subreddits: [], sort: null };
  },

  sortMode(this: SubredditArchive): SortMode {
    const sort = this.filterState().sort;
    if (sort === 'old') return 'old';
    if (this.top) return 'top';
    if (sort === 'comments') return 'comments';
    return 'new';
  },

  applyFilters(
    this: SubredditArchive,
    next: RTFeedFilterState,
    { top = this.top }: { top?: boolean } = {}
  ): void {
    const f = globalThis.RTFeedFilters;
    this.filters = f ? f.clone(next) : next;
    this.top = top && !this.filters.sort;
    if (f) f.write(this.filters);
    setParams({ rt_top: this.top ? '1' : null });
    this.syncAll();
    this.refresh();
  },

  setExtraFilters(
    this: SubredditArchive,
    {
      flair = this.flairFilter,
      nsfw = this.nsfwFilter
    }: {
      flair?: string;
      nsfw?: NsfwFilter;
    } = {}
  ): void {
    this.flairFilter = String(flair || '').trim();
    this.nsfwFilter = ['only', 'hide'].includes(nsfw) ? nsfw : '';
    setParams({
      rt_flair: this.flairFilter || null,
      rt_nsfw: this.nsfwFilter === 'only' ? '1' : this.nsfwFilter === 'hide' ? '0' : null
    });
    this.syncAll();
    this.refresh();
  },

  setViewType(this: SubredditArchive, next: FeedView): void {
    const view = next === 'compactView' ? 'compactView' : 'cardView';
    if (this.viewType === view) return;
    this.viewType = view;
    setParams({ feedViewType: view === 'compactView' ? 'compactView' : null });
    for (const state of this.states.values()) {
      state.cardWindow?.clear();
      state.cards.clear();
    }
    this.syncAll();
    this.renderList();
  }
};
