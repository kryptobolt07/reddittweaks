import type {
  ArchiveSearch,
  ArchiveStateSpec,
  ArchiveTabGroup,
  CommunityKind,
  SearchRoute
} from '../subreddit-archive-types';
import { hiddenAttr, SEARCH_SETTLE_MS, unrankedComments, unrankedSorts, windows } from './constants';
import type { SubredditArchive } from './controller';
import { changedMatches, make } from './dom';
import { unavailable } from './notice';

export const searchPageMethods = {
  // ---- search page -----------------------------------------------------------------------------------------------
  async scanSearch(this: SubredditArchive, route: SearchRoute, records?: MutationRecord[]) {
    const key = JSON.stringify(route);
    if (this.search?.key === key) {
      this.ensureSearchMounted(records);
      return;
    }
    // A tab/sort change in the same community: Reddit is about to replace this page. Remember it so the new
    // results are not first drawn into the outgoing page at its width (layout shift).
    const previous = this.search,
      staleMain =
        previous?.host?.isConnected && previous.route.name.toLowerCase() === route.name.toLowerCase()
          ? document.querySelector('main')
          : null;
    this.unmountSearch();
    const search: ArchiveSearch = (this.search = {
      key,
      route,
      kind: null,
      checking: true,
      hidden: new globalThis.RTPostModel.WeakElementMap(),
      states: new Map(),
      staleMain,
      staleSince: Date.now()
    });
    let kind: CommunityKind = '';
    try {
      kind = await this.communityState(route.name, this.reddit);
    } catch {}
    if (this.search !== search) return;
    search.checking = false;
    search.kind = kind;
    if (!kind) {
      this.search = { key, route, kind: '', inactive: true };
      return;
    }
    this.loadMeta(route.name, () => {
      if (this.search === search) this.fillSearchSidebar(true);
    });
    this.ensureSearchMounted();
  },

  unmountSearch(this: SubredditArchive) {
    const search = this.search;
    if (!search) return;
    this.search = null;
    search.io?.disconnect();
    clearTimeout(search.settleTimer);
    for (const state of search.states?.values() || []) {
      this.cancelFill(state);
      state.cardWindow?.clear();
    }
    search.host?.remove();
    search.sidebar?.remove();
    this.restoreSearchSort(search);
    for (const [group, original] of search.tabGroups || []) {
      group.pageNames = original.names;
      group.pages = original.pages;
      group.pageIndex = original.index;
    }
    for (const [node, hidden] of search.hidden || []) {
      node.hidden = hidden;
      node.removeAttribute(hiddenAttr);
    }
    document.documentElement.removeAttribute('data-rt-subreddit-archive-search');
    this.syncIdleStyles();
  },

  // Reddit re-renders its search page on tab/sort changes: re-attach idempotently.
  ensureSearchMounted(this: SubredditArchive, records?: MutationRecord[]) {
    const search = this.search;
    if (!search || search.inactive || search.checking) return;
    this.syncStyles(true);
    const main = document.querySelector('main');
    if (!main) return;
    if (!search.host?.isConnected || search.main !== main) records = undefined;
    search.main = main;
    for (const node of changedMatches(
      records,
      '[data-testid="search-error-message"],[data-testid="search-sdui-post"],[data-testid="search-sdui-comment-unit"],[data-testid="search-post-unit"]',
      main
    )) {
      const target =
        node.closest('search-telemetry-tracker') && !(node as Element).closest('[data-rt-ui]')
          ? node.closest<HTMLElement>('search-telemetry-tracker')!
          : node;
      if (target!.closest('[data-rt-ui]')) continue;
      if (!search.hidden!.has(target)) search.hidden!.set(target, target!.hidden);
      target!.hidden = true;
      target!.setAttribute(hiddenAttr, '');
    }
    if (!search.host?.isConnected) {
      const host = search.host || this.buildSearchHost(search);
      // Loading starts at once; only placing the results waits for Reddit's page for this route (bounded).
      if (!search.started) {
        search.started = true;
        this.refreshSearch();
      }
      const wait =
        search.staleMain && main === search.staleMain
          ? SEARCH_SETTLE_MS - (Date.now() - search.staleSince!)
          : 0;
      if (wait > 0) {
        clearTimeout(search.settleTimer);
        search.settleTimer = setTimeout(() => {
          if (this.search === search) this.ensureSearchMounted();
        }, wait);
      } else {
        search.staleMain = null;
        const switcher = main.querySelector('[data-testid="search-scope-switcher"]'),
          anchor = switcher?.parentElement || null;
        if (anchor?.parentElement) anchor.after(host);
        else (main.querySelector('div.bg-neutral-background') || main).append(host);
        search.io?.disconnect();
        search.io?.observe(search.sentinel!);
      }
    }
    this.repairSearchTabs();
    this.fillSearchSidebar(false);
    this.syncSearchSort(records);
    document.documentElement.setAttribute('data-rt-subreddit-archive-search', '');
  },

  repairSearchTabs(this: SubredditArchive) {
    const search = this.search,
      group = document.querySelector<ArchiveTabGroup>('#search-results-page-tabgroup');
    // Empty banned-community results leave Reddit's linked tab group with zero
    // pages. Use its public paging API so its existing links/keyboard UI render.
    if (!search || !group || group.pages !== 0 || !('pageNames' in group)) return;
    const names = [...group.children]
      .filter((node) => node.matches('a[slot]'))
      .map((node) => node.getAttribute('slot')!);
    if (names.length !== 3 || !['posts', 'comments', 'media'].every((name) => names.includes(name))) return;
    search.tabGroups ||= new globalThis.RTPostModel.WeakElementMap();
    if (!search.tabGroups!.has(group))
      search.tabGroups!.set(group, { names: group.pageNames, pages: group.pages, index: group.pageIndex });
    group.pageNames = names;
    group.pageIndex = names.indexOf(search.route.type) + 1;
  },

  // Reddit's own sort control stays. When it names a sort the archive cannot rank, its label says what is
  // actually shown (New), and those menu options are marked unavailable. Everything is restored on leaving.
  unrankedWords(this: SubredditArchive, route: SearchRoute) {
    return (
      unrankedSorts[route.sort as keyof typeof unrankedSorts] ||
      (route.sort === 'comments' && route.type === 'comments' ? unrankedComments : null)
    );
  },

  syncSearchSort(this: SubredditArchive, records?: MutationRecord[]) {
    const search = this.search;
    if (!search?.route) return;
    const route = search.route;
    const edits = (search.sortEdits ||= new globalThis.RTPostModel.WeakElementMap());
    const textEdits = (search.sortTextEdits ||= new globalThis.RTPostModel.WeakElementMap());
    const entry = (el: Element) => {
      if (!edits.has(el)) edits.set(el, { attributes: new Map() });
      return edits.get(el)!;
    };
    const set = (el: Element, name: string, value: string) => {
      const old = el.getAttribute(name);
      if (old === value) return;
      entry(el).attributes.set(name, { old, value });
      el.setAttribute(name, value);
    };
    const skip = (node: Element) =>
      node.closest('[data-rt-ui],header,reddit-search-large,#search-results-page-tabgroup');
    const why = (word: string) =>
      "The archive can't sort by " + word + '; archived results are shown newest first.';
    const words = this.unrankedWords(route);
    if (words)
      for (const trigger of changedMatches(
        records,
        'button,[role="button"],[aria-haspopup],[slot="trigger"]'
      )) {
        if (skip(trigger) || trigger.closest('a[href*="sort="]')) continue;
        const label = trigger.textContent.replace(/\s+/g, ' ').trim(),
          word = words.find((w) => new RegExp('^(?:sort by:?\\s*)?' + w + '$', 'i').test(label));
        if (!word) continue;
        const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null)
          if (node.data.trim().toLowerCase() === word.toLowerCase()) {
            const old = node.data;
            node.data = old.replace(old.trim(), 'New');
            textEdits.set(node, { old, value: node.data });
          }
        const aria = trigger.getAttribute('aria-label');
        if (aria) set(trigger, 'aria-label', aria.replace(new RegExp(word, 'i'), 'New'));
        set(trigger, 'title', why(word));
        set(trigger, 'data-rt-archive-sort', 'new');
      }
    // Menu rows (anchors) for unrankable sorts, wherever Reddit renders the open menu.
    const unavailable = [
      ['relevance', 'Relevance'],
      ['hot', 'Hot'],
      ...(route.type === 'comments' ? unrankedComments.map((label) => ['comments', label]) : [])
    ];
    for (const anchor of changedMatches(records, 'a[href*="sort="]')) {
      if (skip(anchor) || anchor.hasAttribute('data-rt-archive-unranked')) continue;
      let sort = '';
      try {
        sort = new URL(anchor.getAttribute('href')!, location.href).searchParams.get('sort') || '';
      } catch {}
      const text = anchor.textContent.replace(/\s+/g, ' ').trim(),
        hit = unavailable.find(
          ([value, label]) => value === sort && text.toLowerCase().startsWith(label.toLowerCase())
        );
      if (!hit) continue;
      const block = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      anchor.addEventListener('click', block, true);
      entry(anchor).listener = block;
      set(anchor, 'aria-disabled', 'true');
      set(anchor, 'title', why(hit[1]));
      set(anchor, 'aria-description', 'Not available for archived results');
      set(anchor, 'data-rt-archive-unranked', '');
    }
  },

  // Undo only what is still ours: if Reddit already re-rendered a label for the next route, keep Reddit's.
  restoreSearchSort(this: SubredditArchive, search: ArchiveSearch) {
    for (const [node, { old, value }] of search.sortTextEdits || []) if (node.data === value) node.data = old;
    for (const [el, { attributes, listener }] of search.sortEdits || []) {
      if (listener) el.removeEventListener('click', listener, true);
      for (const [name, { old, value }] of attributes) {
        if (el.getAttribute(name) !== value) continue;
        if (old == null) el.removeAttribute(name);
        else el.setAttribute(name, old);
      }
    }
    search.sortTextEdits?.clear();
    search.sortEdits?.clear();
  },

  fillSearchSidebar(this: SubredditArchive, force: boolean) {
    const search = this.search;
    if (!search) return;
    const slot = document.querySelector('[data-testid="search-results-sidebar"]');
    if (!slot) return;
    if (!force && search.sidebar?.isConnected && search.sidebar.parentElement === slot) return;
    search.sidebar?.remove();
    search.sidebar = this.communityPanel(search.route.name, search.kind!);
    slot.append(search.sidebar);
  },

  buildSearchHost(this: SubredditArchive, search: ArchiveSearch) {
    const host = (search.host = make('div', 'rt-sra-results'));
    host.dataset.rtUi = 'archive-search';
    search.list = make('div', 'rt-sra-result-list');
    search.foot = make('div', 'rt-sra-foot');
    search.sentinel = make('div', 'rt-sra-sentinel');
    search.sentinel.setAttribute('aria-hidden', 'true');
    search.notice = make('p', 'rt-sra-search-note');
    search.notice.hidden = true;
    host.append(search.notice, search.list, search.foot, search.sentinel);
    if (typeof IntersectionObserver === 'function') {
      search.io = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) this.loadMoreSearch();
        },
        { rootMargin: '800px 0px' }
      );
      search.io.observe(search.sentinel);
    }
    return host;
  },

  searchSpec(
    this: SubredditArchive,
    route: SearchRoute
  ): Pick<ArchiveStateSpec, 'tab' | 'media' | 'asc' | 'range' | 'sortMode' | 'query'> {
    const tab = route.type === 'comments' ? 'comments' : 'posts',
      now = Math.floor(Date.now() / 1000);
    return {
      tab,
      media: route.type === 'media',
      asc: false,
      range: windows[route.t as keyof typeof windows]
        ? { after: now - windows[route.t as keyof typeof windows] }
        : null,
      sortMode:
        route.sort === 'top' ? 'top' : route.sort === 'comments' && tab === 'posts' ? 'comments' : 'new',
      query: route.q
    };
  },

  searchState(this: SubredditArchive) {
    const search = this.search,
      route = search!.route,
      key = JSON.stringify(route);
    let state = search!.states!.get(key);
    if (!state) {
      const spec = this.searchSpec(route),
        parsed = route.q ? this.parseSearch(route.q, spec.tab, route.name) : null;
      state = this.newState(key, {
        ...spec,
        scope: 'search',
        name: route.name,
        parsed,
        plan: parsed && !parsed.invalid ? this.searchPlan(parsed) : null
      });
      search!.states!.set(key, state);
    }
    return state;
  },

  refreshSearch(this: SubredditArchive) {
    const search = this.search;
    if (!search?.host) return;
    const state = this.searchState();
    this.renderSearch();
    if (!state.started && !state.parsed?.invalid && search.route.q)
      this.fill(state, () => this.renderSearch());
  },

  loadMoreSearch(this: SubredditArchive) {
    const search = this.search;
    if (!search?.host) return;
    const state = this.searchState();
    if (state.parsed?.invalid || state.loading || state.error || !state.hasMore || !state.started) return;
    this.fill(state, () => this.renderSearch());
  }
};
