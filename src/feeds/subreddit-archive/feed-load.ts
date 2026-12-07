import type { ArchiveError, ArchiveFeedState, ArchiveItem, ArchiveState } from '../subreddit-archive-types';
import { mediaTypes, SCAN_FILLS, SEARCH_BUDGET_MS, SEARCH_PAGES, SEARCH_TARGET } from './constants';
import type { SubredditArchive } from './controller';
import { unavailable } from './notice';

export const feedLoadMethods = {
  async fillFeed(this: SubredditArchive, state: ArchiveFeedState): Promise<void> {
    const gen = state.gen,
      render = () => {
        if (this.activeFeed(state)) this.renderList();
      };
    await this.fill(state, render);
    if (gen !== state.gen || state.loading || state.error || !this.activeFeed(state)) return;
    if (this.visibleItems(state).length >= state.want || !state.hasMore) {
      state.scanFills = 0;
      return;
    }
    // Not enough matches yet: scan older pages (bounded), then pause with an explicit state.
    if (++state.scanFills >= SCAN_FILLS) {
      state.paused = true;
      render();
      return;
    }
    if (this.localFilter()) return this.fillFeed(state);
  },

  filterArchiveItems(
    this: SubredditArchive,
    state: ArchiveState,
    items: ArchiveItem[],
    f: RTFeedFiltersApi | undefined,
    filters: RTFeedFilterState | null,
    now: number
  ) {
    if (state.media) items = items.filter((item) => mediaTypes.includes(f ? f.inferType(item) : ''));
    if (f && filters && (filters.date || filters.types.length)) {
      const typed = filters.types.length > 0,
        test = f.predicate({ ...f.clone(filters), subreddits: [] }, now);
      items = items.filter((item) =>
        test({
          created: item.created,
          kind: item.kind,
          subreddit: item.subreddit,
          postType: typed && item.kind !== 'comment' ? f.inferType(item) : ''
        })
      );
    }
    if (state.flair) {
      const want = state.flair.toLowerCase();
      items = items.filter(
        (item) =>
          String(item.flair ?? item.link_flair_text ?? '')
            .trim()
            .toLowerCase() === want
      );
    }
    if (state.nsfw === 'only')
      items = items.filter((item) => Boolean(item.over18 ?? item.over_18 ?? item.nsfw));
    else if (state.nsfw === 'hide')
      items = items.filter((item) => !Boolean(item.over18 ?? item.over_18 ?? item.nsfw));
    return items;
  },

  visibleItems(this: SubredditArchive, state: ArchiveState): ArchiveItem[] {
    const f = globalThis.RTFeedFilters,
      filters = state.scope === 'feed' ? this.filterState() : null,
      now = Date.now() / 1000;
    const key = JSON.stringify([state.sortMode, state.media, state.flair, state.nsfw, filters]);
    const range = filters && f?.dateRange(filters, now),
      after = range?.after,
      before = range?.before;
    const memo = state.visibleMemo;
    const by =
      state.sortMode === 'top'
        ? (a: ArchiveItem, b: ArchiveItem) => (b.score || 0) - (a.score || 0) || b.created - a.created
        : state.sortMode === 'comments'
          ? (a: ArchiveItem, b: ArchiveItem) => (b.comments || 0) - (a.comments || 0) || b.created - a.created
          : null;
    let items;
    if (
      memo?.input === state.items &&
      memo.length === state.items.length &&
      memo.filterModel === f &&
      memo.key === key &&
      memo.before === before &&
      (memo.after === after || (filters?.date?.preset && after! >= memo.after! && after! <= memo.oldest))
    ) {
      items = memo.items;
    } else {
      items = this.filterArchiveItems(state, state.items, f, filters, now);
      if (by) {
        // Newly loaded pages can rank among the unseen items but never move the already shown prefix.
        const present = new Map(items.map((item) => [item.fullname, item]));
        const head = (state.rankKey === key ? state.rankShown! : [])
            .map((id) => present.get(id))
            .filter(Boolean) as ArchiveItem[],
          kept = new Set(head);
        items = head.concat(items.filter((item) => !kept.has(item)).sort(by));
        state.rankKey = key;
        state.rankShown = head.map((item) => item!.fullname);
      }
      let oldest = Infinity;
      if (filters?.date?.preset) for (const item of items) oldest = Math.min(oldest, Number(item!.created));
      state.visibleMemo = {
        input: state.items,
        length: state.items.length,
        key,
        filterModel: f,
        after,
        before,
        oldest,
        items
      };
    }
    if (by) {
      const end = Math.min(items.length, state.want || 0);
      for (let index = state.rankShown!.length; index < end; index++)
        state.rankShown!.push(items[index]!.fullname);
    }
    return items;
  },

  async fill(this: SubredditArchive, state: ArchiveState, render: () => void) {
    if (state.parsed?.invalid) return;
    const Q = globalThis.RTArchiveQuery;
    if (!Q?.search) {
      state.error = { message: 'Archive search is unavailable.' };
      state.started = true;
      render();
      return;
    }
    this.cancelAutoRetry(state);
    state.started = true;
    state.loading = true;
    state.error = null;
    const gen = state.gen,
      controller = (state.fillController = new AbortController());
    render();
    const before = this.visibleItems(state).length,
      name = state.name.toLowerCase(),
      searching = state.scope === 'search',
      startedAt = Date.now();
    const f = globalThis.RTFeedFilters,
      filters = searching ? null : this.filterState();
    let shownSoFar = before;
    try {
      const options: Parameters<NonNullable<typeof Q>['search']>[0] = {
        kind: state.tab === 'comments' ? 'comment' : 'post',
        subreddit: name,
        sort: state.asc ? 'asc' : 'desc',
        cursor: state.cursor ?? undefined,
        after: state.range?.after ?? undefined,
        before: state.range?.before ?? undefined,
        maxPages: searching ? SEARCH_PAGES : 5,
        signal: controller.signal
      };
      if (state.flair) options.flair = state.flair;
      if (state.nsfw === 'only') options.over18 = true;
      else if (state.nsfw === 'hide') options.over18 = false;
      // Text search already proved unavailable here: go straight to scanning instead of timing out again.
      if (searching && state.textLocal) options.textLocal = true;
      if (state.plan) options.parsed = state.plan.server;
      if (state.plan?.author) options.author = state.plan.author;
      if (state.tab === 'comments') options.titles = true;
      for await (const page of Q.search(options)) {
        if (gen !== state.gen) return;
        for (const item of this.filterArchiveItems(state, page.items || [], f, filters, Date.now() / 1000)) {
          if (
            state.seen.has(item.fullname) ||
            (state.plan?.residual && !globalThis.RCSCore!.matchRecord(state.parsed, this.recordFor(item)))
          )
            continue;
          state.seen.add(item.fullname);
          state.items.push(item);
        }
        state.searchedBackTo = page.searchedBackTo ?? state.searchedBackTo;
        state.hasMore = page.hasMore !== false && page.cursor != null;
        state.cursor = page.cursor ?? null;
        state.stalled = Boolean(page.stalled);
        state.mode = page.mode || '';
        if (page.hasMore && page.cursor == null) state.hasMore = false;
        if (state.stalled) state.hasMore = false;
        if (page.textLocal) state.textLocal = true;
        const shown = this.visibleItems(state).length;
        if (!state.hasMore) break;
        // A filter can leave a page empty: keep going (within the page budget) until something shows.
        if (!searching) {
          if (shown > before) break;
          continue;
        }
        // Search keeps scanning until a screenful is loaded or its page/time budget runs out; results show as they
        // arrive while Reddit's loading halo stays below them.
        if (shown >= before + SEARCH_TARGET || (shown > before && Date.now() - startedAt >= SEARCH_BUDGET_MS))
          break;
        if (shown > shownSoFar) {
          shownSoFar = shown;
          render();
        }
      }
    } catch (error) {
      if (gen !== state.gen) return;
      state.error = {
        message: (error as ArchiveError)?.message || 'The archive is unavailable.',
        code: (error as ArchiveError)?.code,
        retryAt: (error as ArchiveError)?.retryAt
      };
    } finally {
      if (state.fillController === controller) state.fillController = null;
    }
    if (gen !== state.gen) return;
    state.loading = false;
    render();
    // The sentinel may still be on screen: look again so a short page does not stall paging.
    for (const [io, sentinel] of [
      [this.io, this.sentinel],
      [this.search?.io, this.search?.sentinel]
    ] as const)
      if (io && sentinel?.isConnected) {
        io.unobserve(sentinel);
        io.observe(sentinel);
      }
  }
};
