import type { Discovery } from './controller';
import { mediaTypes } from './constants';
import { glyph, sortIcons } from './icons';
import type {
  FilterGroup,
  FilterMenu,
  FilterMenuBuilder,
  MenuGroup,
  ReadResponse,
  SubredditAggregate,
  SubredditBucket,
  Timer
} from './types';

type ArchiveSearchArgs = Parameters<NonNullable<typeof globalThis.RTArchiveQuery>['search']>[0];
type AggReply = Awaited<ReturnType<NonNullable<typeof globalThis.RTArchiveQuery>['aggregate']>>;
type B = FilterMenuBuilder;
type G = { el?: HTMLElement; row?: HTMLElement };

export const filterMenuMethods = {
  archiveSigNow(this: Discovery) {
    if (!this.archiveQueryOn()) return 'legacy';
    const f = globalThis.RTFeedFilters!,
      s = f.serialize(this.rtFilters!);
    return JSON.stringify([
      this.isSearch() ? this.context!.q : '',
      this.oldSort() ? 'asc' : 'desc',
      s.rt_date || '',
      this.rtFilters!.subreddits.length === 1 ? this.rtFilters!.subreddits[0].toLowerCase() : '',
      this.rtFilters!.types.join(',')
    ]);
  },

  // One archive page. Unfiltered views use the established action; filters use RTArchiveQuery.search
  // (date window and a single subreddit are sent to the server, post type is always matched locally).
  async archiveFetch(this: Discovery, kind: string, more?: boolean): Promise<ReadResponse> {
    const Q = this.archiveQueryOn() ? globalThis.RTArchiveQuery : null,
      cursor = more ? this.beforeByKind[kind] : null;
    if (!Q)
      return this.archive({
        action: 'archive-profile',
        username: this.context!.username,
        kind,
        ...(cursor ? { before: cursor } : {}),
        ...(this.archiveForceUntil! > Date.now() ? { force: true } : {})
      });
    const f = globalThis.RTFeedFilters!,
      state = this.rtFilters!,
      range = f.dateRange(state),
      old = this.oldSort(),
      controller = new AbortController();
    this.controllers.add(controller);
    const args: ArchiveSearchArgs = {
      kind,
      author: this.context!.username,
      sort: old ? 'asc' : 'desc',
      maxPages: 1,
      signal: controller.signal
    };
    if (this.isSearch()) {
      args.parsed = this.searchParsed;
      if (this.context!.type === 'media')
        args.postTypes = state.types.length ? mediaTypes.filter((t) => state.types.includes(t)) : mediaTypes;
      if (args.postTypes && !args.postTypes.length) args.postTypes = ['none'];
    }
    if (range?.after != null) args.after = range.after;
    if (range?.before != null) args.before = range.before;
    if (cursor != null) args.cursor = cursor;
    if (state.subreddits.length === 1) args.subreddit = state.subreddits[0];
    if (kind === 'post' && state.types.length && !(this.isSearch() && this.context!.type === 'media'))
      args.postTypes = [...state.types];
    try {
      // search() is an async generator of pages; one page per call, the page cursor continues it.
      let page: RTArchiveSearchPage | null = null;
      for await (const next of Q.search(args)) {
        page = next;
        break;
      }
      if (!page) return { posts: [], normalized: true, before: cursor, hasMore: false, cursorStalled: false };
      const back = page.searchedBackTo == null ? NaN : Number(page.searchedBackTo),
        seconds = Number.isFinite(back) && back > 0 ? (back > 1e11 ? Math.floor(back / 1000) : back) : null;
      if (this.isSearch() && page.mode === 'local') this.searchArchiveLocal = true;
      return {
        posts: Array.isArray(page.items) ? page.items : [],
        normalized: true,
        before: page.cursor ?? null,
        hasMore: Boolean(page.hasMore),
        cursorStalled: Boolean(page.stalled),
        searchedBackTo: seconds,
        serverFiltered: Boolean(page.serverFiltered)
      };
    } finally {
      this.controllers.delete(controller);
    }
  },

  // A filtered archive result is a search window, never a complete history.
  noteSearched(this: Discovery, result: ReadResponse) {
    if (!this.sourceNotices) return;
    if (this.archiveQueryOn() && !this.isSearch() && result.hasMore && result.searchedBackTo != null) {
      const date = new Date((result.searchedBackTo as number) * 1000).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
      this.sourceNotices.searched = (this.oldSort() ? 'Searched up to ' : 'Searched back to ') + date;
    } else delete this.sourceNotices.searched;
  },

  aggKey(this: Discovery) {
    return JSON.stringify([
      this.context?.username,
      this.kinds(),
      globalThis.RTFeedFilters!.serialize(this.rtFilters || globalThis.RTFeedFilters!.empty()).rt_date || ''
    ]);
  },

  // Everything loaded so far, once per item, for the counts fallback.
  loadedItems(this: Discovery) {
    const out = new Map<string, { fullname: string; subreddit: string }>();
    for (const post of [...this.archived.values(), ...this.live.values()])
      out.set(post.fullname, { fullname: post.fullname, subreddit: post.subreddit });
    for (const entry of this.nativeEntries()) {
      if (out.has(entry.fullname)) continue;
      const slot = this.virtualOriginal(entry.node),
        native = slot.matches('shreddit-post,shreddit-profile-comment')
          ? slot
          : slot.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment');
      out.set(entry.fullname, {
        fullname: entry.fullname,
        subreddit: this.nativeItem(native, entry).subreddit
      });
    }
    return [...out.values()];
  },

  // Where the numbers in the list come from: 'archive' only when this exact query's aggregate answered.
  subredditCounts(this: Discovery) {
    if (
      this.context?.section &&
      this.context.list === 'removed' &&
      this.listState?.localPage?.communities?.length
    )
      return { source: 'loaded', entries: this.listState.localPage.communities };
    // On Removed, communities come only from removed items on the current tab (not every community you posted in).
    const removedList = this.isOwnList() && this.context?.list === 'removed',
      type = this.context?.type || 'all';
    const f = globalThis.RTFeedFilters!,
      agg = this.rtAgg,
      current = agg && agg.key === this.aggKey(),
      loaded = removedList
        ? [...(this.listState?.items.values() || [])]
            .filter(
              (post) =>
                post.removal?.removed &&
                (type === 'comments' ? post.kind === 'comment' : type === 'all' || post.kind !== 'comment')
            )
            .map((post) => ({ fullname: post.fullname, subreddit: post.subreddit }))
        : this.loadedItems();
    if (current && agg.state === 'ok')
      return {
        source: 'archive',
        entries: f.mergeCounts(
          agg.buckets,
          loaded.filter(
            (item) =>
              !this.archived.has(item.fullname) && !this.archived.has(item.fullname?.replace(/^t3_/, ''))
          )
        )
      };
    const waiting =
      !this.isOwnList() &&
      Boolean(globalThis.RTArchiveQuery?.aggregate && this.settings.archiveDiscovery) &&
      (!agg || !current || agg.state === 'loading');
    // Counts from loaded items shrink to the picked subreddits once a subreddit filter applies, which would hide every
    // other choice. Keep offering the subreddits seen before any was picked (same user, tab and dates).
    let entries: SubredditBucket[] = f.mergeCounts([], loaded);
    const scope = this.aggKey(),
      picked = this.rtFilters?.subreddits || [];
    if (!picked.length) {
      if (entries.length) this.rtSubSeen = { scope, entries };
    } else if (this.rtSubSeen?.scope === scope) {
      const byKey = new Map(this.rtSubSeen.entries.map((entry) => [entry.key.toLowerCase(), { ...entry }]));
      for (const entry of entries) {
        const known = byKey.get(entry.key.toLowerCase());
        if (!known) byKey.set(entry.key.toLowerCase(), entry);
        else known.count = Math.max(known.count, entry.count);
      }
      entries = [...byKey.values()].sort(
        (a: SubredditBucket, b: SubredditBucket) => b.count - a.count || a.key.localeCompare(b.key)
      );
    }
    return { source: waiting ? 'loading' : 'loaded', entries };
  },

  // Counts come from the archive's aggregate; if it is unavailable or slow, loaded items stand in.
  loadSubredditCounts(this: Discovery) {
    const Q = globalThis.RTArchiveQuery;
    if (this.isOwnList() || !Q?.aggregate || !this.settings.archiveDiscovery) {
      this.renderSubredditOptions();
      return;
    }
    const key = this.aggKey();
    if (this.rtAgg?.key === key) return;
    const entry: SubredditAggregate = (this.rtAgg = { key, state: 'loading', buckets: [] }),
      generation = this.generation,
      range = globalThis.RTFeedFilters!.dateRange(
        this.rtFilters || (globalThis.RTFeedFilters!.empty() as RTFeedFilterState)
      );
    const query = (kind: string) =>
      Q.aggregate({
        kind,
        author: this.context!.username,
        by: 'subreddit',
        ...(range?.after != null ? { after: range.after } : {}),
        ...(range?.before != null ? { before: range.before } : {})
      });
    let timer: Timer | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('timeout')), 8000);
    });
    Promise.race([Promise.all(this.kinds().map(query)), timeout])
      .then((results: AggReply[]) => {
        if (!results.every((result) => result?.ok === true)) throw Error('unavailable');
        entry.buckets = results.flatMap((result) => result!.buckets || []);
        entry.state = 'ok';
      })
      .catch(() => {
        entry.state = 'failed';
      })
      .finally(() => {
        clearTimeout(timer);
        if (generation === this.generation && this.rtAgg === entry) this.renderSubredditOptions();
      });
    this.renderSubredditOptions();
  },

  renderSubredditOptions(this: Discovery) {
    this.sectionFilters?.refreshCommunities();
    const m = this.rtMenu,
      f = globalThis.RTFeedFilters;
    if (!m?.sub || !f) return;
    const { source, entries } = this.subredditCounts();
    m.sub.panel.render({ entries, picked: this.rtFilters?.subreddits || [], source });
  },

  syncFilterMenu(this: Discovery) {
    if (this.sectionFilters) {
      this.sectionFilters.sync();
      globalThis.RTListFilters?.carryParams(this.feed?.closest('main'), this.rtFilters);
    }
    const m = this.rtMenu,
      f = globalThis.RTFeedFilters;
    if (!m || !f) return;
    const state = this.rtFilters || f.empty(),
      fx = m.fx;
    const set = (el: HTMLElement | null | undefined, on: boolean) => el && f.markChecked(fx, el, on);
    set(m.date.get('any'), !state.date);
    for (const preset of [...(this.isSearch() ? [{ id: 'hour' }] : []), ...f.presets])
      set(m.date.get(preset.id), state.date?.preset === preset.id);
    set(m.date.get('custom'), Boolean(state.date && !state.date.preset));
    m.typeList?.sync(state.types);
    set(m.old, this.oldSort());
    if (m.searchSort) for (const [key, el] of m.searchSort) set(el, key === this.effectiveSort());
    const value = (group: G | undefined, text: string) => {
      const el = (group?.el || group?.row)?.querySelector<HTMLElement>('[data-rt-menu-value]');
      if (el && el.textContent !== text) {
        el.textContent = text;
        el.title = text;
      }
    };
    const labels = f.valueLabels(state);
    value(m.groups.date, labels.date);
    value(m.groups.type, labels.type);
    value(m.groups.sub, labels.sub);
    const sort = this.menuGroups?.[0];
    if (sort) {
      sort.sub.toggleAttribute('data-rt-sort-old', this.oldSort());
      if (this.isSearch() || this.isOwnList())
        value(
          sort,
          (
            {
              list: 'List order',
              relevance: 'Relevance',
              new: 'New',
              old: 'Old',
              top: 'Top',
              comments: 'Most commented',
              hot: 'Hot'
            } as Record<string, string>
          )[this.effectiveSort()!]
        );
      else if (this.oldSort()) value(sort, 'Old');
    }
  },

  buildFilterMenu(this: Discovery, { row, activate, submenu, entry, open, content, menu, dropdown }: B) {
    const f = globalThis.RTFeedFilters;
    this.rtMenu = null;
    if (!f) return;
    const polished = true,
      fx: RTFeedMenuContext = { row, activate, glyph },
      current = () => f.clone(this.rtFilters || f.empty()),
      m: FilterMenu = (this.rtMenu = {
        fx,
        date: new Map(),
        types: new Map(),
        groups: {},
        sub: null,
        old: null,
        all: null,
        typeList: null
      });
    // Single choices close the whole menu; Post type and Subreddit are multi-select and stay open.
    const close = () => this.closeFeedMenu(dropdown, open);
    const option = (parent: HTMLElement, options: RTFeedMenuOption) => {
      const el = f.menuOption(fx, options);
      el.dataset.rtUi = 'filter-option';
      parent.append(el);
      return el;
    };
    const group = (
      label: string,
      icon: string,
      { key, back = true, onOpen }: { key?: string; back?: boolean; onOpen?: () => void } = {}
    ) => {
      const sub = submenu(key),
        el = entry(label, icon, sub, { back });
      el.dataset.rtUi = 'filter-group';
      el.dataset.rtFilterGroup = label;
      if (onOpen) el.rtOnOpen = onOpen;
      content.append(sub);
      menu.append(el);
      this.activityMenuRows.push(el, sub);
      return { el, sub };
    };
    // Old goes into Reddit's own Sort group. It needs the archive, so it is only offered when that can answer.
    const sortGroup = this.menuGroups?.[0];
    if (sortGroup && (this.isSearch() || this.isOwnList())) {
      // Search sorts stay in the same native submenu, with local URL state.
      for (const item of sortGroup.items) {
        item.dataset.rtSearchSortHidden = String(item.hidden);
        item.hidden = true;
      }
      m.searchSort = new Map();
      for (const [value, label, subtitle] of this.isOwnList()
        ? [
            ['list', 'List order', 'Reddit’s order'],
            ['new', 'New', 'By creation date'],
            ['old', 'Old', 'By creation date']
          ]
        : [
            ['relevance', 'Relevance', ''],
            ['new', 'New', ''],
            ['old', 'Old', 'From the archive'],
            ['top', 'Top', ''],
            ['comments', 'Most commented', 'Loaded items only'],
            ['hot', 'Hot', '']
          ]) {
        if (value === 'relevance' && !this.context!.q) continue;
        m.searchSort.set(
          value,
          option(sortGroup.sub, {
            label,
            subtitle,
            icon: sortIcons[value],
            value,
            onSelect: () => {
              close();
              const next = current();
              next.sort = value;
              this.setFilters(next);
            }
          })
        );
      }
    } else if (sortGroup && globalThis.RTArchiveQuery?.search && this.settings.archiveDiscovery) {
      m.old = option(sortGroup.sub, {
        label: 'Old',
        subtitle: 'From the archive',
        icon: 'archive',
        value: 'old',
        onSelect: () => {
          const next = current();
          next.sort = next.sort === 'old' ? null : 'old';
          this.setFilters(next);
          close();
        }
      });
      for (const item of sortGroup.items)
        if (!item.rtSortHook) {
          item.rtSortHook = () => {
            if (this.rtFilters?.sort === 'old') {
              const next = current();
              next.sort = null;
              this.setFilters(next);
            }
          };
          item.addEventListener('click', item.rtSortHook);
        }
    }
    // Profile filter rows share the same 16px outline glyphs as the main menu.
    const date = (m.groups.date = group('Date', 'calendar', { key: 'date' }));
    m.date.set(
      'any',
      option(date.sub, {
        label: 'Any time',
        icon: polished ? 'show' : false,
        value: 'any',
        onSelect: () => {
          const next = current();
          next.date = null;
          this.setFilters(next);
          close();
        }
      })
    );
    for (const preset of [
      ...(this.isSearch() ? [{ id: 'hour', label: 'Past hour' }] : []),
      ...(f.presets as RTFeedFiltersApi['presets'])
    ])
      m.date.set(
        preset.id,
        option(date.sub, {
          label: preset.label,
          icon: polished ? 'calendar' : false,
          value: preset.id,
          onSelect: () => {
            const next = current();
            next.date = next.date?.preset === preset.id ? null : { preset: preset.id };
            this.setFilters(next);
            close();
          }
        })
      );
    m.date.set(
      'custom',
      option(date.sub, {
        label: 'Custom…',
        icon: polished ? 'calendar' : false,
        value: 'custom',
        onSelect: () => {
          close();
          this.openDatePicker(dropdown);
        }
      })
    );
    if (this.context!.view !== 'comments' && !(this.isSearch() && this.searchKind() === 'comment')) {
      const type = (m.groups.type = group('Post type', 'text-post', { key: 'type' }));
      m.typeList = f.typeOptions(fx, {
        iconSize: polished ? 16 : 20,
        outline: polished,
        allIcon: polished ? 'show' : false,
        append: (el) => type.sub.append(el),
        onClear: () => {
          const next = current();
          next.types = [];
          this.setFilters(next);
        },
        onToggle: (name) => {
          const next = current();
          next.types = next.types.includes(name)
            ? next.types.filter((x) => x !== name)
            : [...next.types, name];
          this.setFilters(next);
        }
      });
      m.all = m.typeList.all;
      m.types = m.typeList.rows;
    }
    // Subreddit: its own Back + search header, then a scrolling list with community icons.
    const community = (m.groups.sub = group('Subreddit', polished ? 'community' : 'community-fill', {
      key: 'sub',
      back: false,
      onOpen: () => {
        m.sub!.panel.reset();
        this.loadSubredditCounts();
      }
    }));
    const panel = f.subredditPanel({
      ctx: fx,
      nativeHeader: polished,
      onBack: () => open(null),
      onClear: () => {
        const next = current();
        next.subreddits = [];
        this.setFilters(next);
      },
      onToggle: (name) => {
        const next = current(),
          has = next.subreddits.findIndex((x) => x.toLowerCase() === name.toLowerCase());
        if (has >= 0) next.subreddits.splice(has, 1);
        else if (next.subreddits.length < f.maxSubreddits) next.subreddits.push(name);
        else return;
        this.setFilters(next);
      }
    });
    community.sub.dataset.rtPanel = 'true';
    community.sub.append(panel.el);
    m.sub = { panel, input: panel.input, list: panel.list, note: panel.note, fx };
    this.renderSubredditOptions();
  }
};
