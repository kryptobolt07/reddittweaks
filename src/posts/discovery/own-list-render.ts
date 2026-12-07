import type { Discovery } from './controller';
import { env } from './env';
import { mediaTypes } from './constants';
import { itemKey, link, make } from './dom-helpers';
import { historyNsfw, listLabel, pageRoute } from './route-identity';
import type { DiscoveryPost, FeedPredicate, ListState } from './types';

type E = Element;
type H = HTMLElement;
type A = HTMLAnchorElement;
interface CompiledMatch {
  range: { after: number; before: number | null } | null;
  posts: FeedPredicate;
  comments: FeedPredicate;
}

export const ownListRenderMethods = {
  // Reddit's own search controls (sort, Safe Search) link to plain profile search. In a list search a click keeps the
  // list, its type and filters: New and Old order the list by date; Relevance and Top keep its original order.
  watchOwnListLinks(this: Discovery) {
    if (this.onOwnListLink) return;
    this.onOwnListLink = (event: MouseEvent) => {
      if (
        this.dead ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const path = event.composedPath?.() || [],
        anchor = path.find((node) => (node as E)?.tagName === 'A' && (node as E).hasAttribute('href')) as
          | A
          | undefined;
      if (!anchor || anchor.closest('[data-rt-ui]')) return;
      // Only links inside Reddit's search controls; our own deliberate moves to plain profile search pass through.
      if (
        !path.some((node) =>
          (node as E)?.matches?.(
            'search-sort-dropdown-menu,filter-drawer,[id^="search_modifier"],search-results-page-tabs'
          )
        )
      )
        return;
      const route = pageRoute();
      if (
        route?.view !== 'search' ||
        !route.list ||
        route.section ||
        !this.settings.postDiscovery ||
        this.context?.key !== route.key
      )
        return;
      let url;
      try {
        url = new URL(anchor.getAttribute('href')!, location.href);
      } catch {
        return;
      }
      const same = (path: string) => path.replace(/\/?$/, '/').toLowerCase();
      if (
        url.origin !== location.origin ||
        same(url.pathname) !== same(location.pathname) ||
        url.searchParams.has('rt_list')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const next = new URLSearchParams(url.search),
        sorted = next.has('sort');
      next.delete('iId');
      next.set('rt_list', route.list);
      if (!['posts', 'comments', 'media'].includes(next.get('type')!)) next.set('type', route.type!);
      if (sorted && !['new', 'old'].includes(next.get('sort')!)) next.delete('sort');
      for (const [name, value] of new URLSearchParams(location.search))
        if (/^rt_(?:date|type|sub|sort)$/.test(name) && !(sorted && name === 'rt_sort') && !next.has(name))
          next.set(name, value);
      const link = make('a');
      link.href = '/user/' + encodeURIComponent(route.username) + '/search/?' + next;
      link.hidden = true;
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
    };
    window.addEventListener('click', this.onOwnListLink, true);
  },

  syncOwnListTabs(this: Discovery) {
    if (!this.isSearch()) return;
    this.watchOwnListLinks();
    const id = 'rt-own-list-types',
      native = document.getElementById('search-results-page-tabgroup'),
      reuse = Boolean(native?.querySelector(':scope > a[href]'));
    // Reddit's own Posts / Comments / Media row is reused when the page has one, exactly as profile search shows it:
    // its links are scoped to the list and clicks navigate. Its in-flow row also sizes the sticky search header,
    // which keeps the first result clear of the filter row (measured 2026-11-16). Our copy is only for pages without it.
    if (reuse) {
      document.getElementById(id)?.remove();
      if (this.listTabsShell) this.listTabsShell = null;
    }
    let tabs = reuse ? native : document.getElementById(id);
    if (!tabs) {
      const shell = document.createElement('template');
      shell.innerHTML = '<faceplate-tabgroup class="nd:flex nd:gap-xs nd:w-fit mb-md"></faceplate-tabgroup>';
      tabs = this.listTabsShell = shell.content.firstElementChild as HTMLElement;
      tabs.id = id;
      tabs.dataset.rtUi = 'own-list-tabs';
      tabs.setAttribute('appearance', 'hug');
      tabs.setAttribute('aria-label', 'Search result type');
      const template =
          native?.querySelector('a[href]') || document.querySelector('#profile-feed-tabgroup a[href]'),
        cls =
          template?.className.replace(
            /(?:bg-secondary-background-selected|!text-neutral-content-strong|tab-selected)/g,
            ''
          ) ||
          'button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex';
      for (const type of ['posts', 'comments', 'media']) {
        const tab = link('', '?type=' + type, cls),
          body = make('span', 'flex items-center justify-center'),
          label = make('span', 'flex items-center gap-xs', listLabel(type));
        body.append(label);
        tab.append(body);
        tab.id = 'rt-own-list-tab-' + type;
        tab.setAttribute('rpl', '');
        tabs.append(tab);
      }
    }
    const sort = document.querySelector(
        'search-sort-dropdown-menu:not([hidden]),filter-drawer#search_modifier_post_sort,filter-drawer[id^="search_modifier"]'
      ),
      row = sort?.closest('div.flex.items-center'),
      before = row || native || this.host || this.feed;
    if (
      !reuse &&
      (!tabs.isConnected || (row && tabs.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_PRECEDING))
    )
      before!.before(tabs);
    this.listTabs ||= new Map();
    for (const tab of tabs.querySelectorAll<A>('a[href]')) {
      const url = new URL(tab.getAttribute('href')!, location.href),
        type =
          tab.dataset.rtListType ||
          url.searchParams.get('type') ||
          tab.id.match(/-(posts|comments|media)$/)?.[1];
      if (!['posts', 'comments', 'media'].includes(type!)) continue;
      const params = new URLSearchParams(location.search);
      params.set('rt_list', this.context!.list!);
      params.set('type', type!);
      if (!this.listTabs.has(tab)) {
        const click = (event: MouseEvent) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          const anchor = make('a');
          anchor.href = tab.href;
          anchor.hidden = true;
          document.body.append(anchor);
          try {
            anchor.click();
          } finally {
            anchor.remove();
          }
        };
        this.listTabs.set(tab, {
          href: tab.getAttribute('href'),
          selected: tab.hasAttribute('faceplate-tab-selected'),
          current: tab.getAttribute('aria-current'),
          click
        });
        tab.addEventListener('click', click, true);
      }
      const href = '/user/' + encodeURIComponent(this.context!.username!) + '/search/?' + params;
      if (tab.getAttribute('href') !== href) tab.setAttribute('href', href);
      tab.toggleAttribute('faceplate-tab-selected', type === this.context!.type);
      if (type === this.context!.type) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    if (reuse) return;
    // Reddit's tab group draws only slotted tabs, up to its pages count, and its selected look is classes on the tab
    // (measured 2026-11-16): Posts, Comments and Media have one slot each, with the selected type highlighted.
    const ordered = [...tabs.querySelectorAll<A>(':scope > a[href]')];
    let selectedIndex = 0;
    ordered.forEach((tab, index) => {
      const slot = 'page-' + (index + 1);
      if (tab.getAttribute('slot') !== slot) tab.setAttribute('slot', slot);
      const type =
          tab.dataset.rtListType ||
          new URL(tab.getAttribute('href')!, location.href).searchParams.get('type'),
        on = type === this.context!.type;
      if (on) selectedIndex = index + 1;
      for (const name of ['bg-secondary-background-selected', '!text-neutral-content-strong', 'tab-selected'])
        tab.classList.toggle(name, on);
      tab.style.backgroundColor = on ? 'var(--color-secondary-background-selected)' : 'transparent';
      tab.tabIndex = on ? 0 : -1;
    });
    this.setTabgroupPages(tabs, ordered.length, selectedIndex);
  },

  // These are observed native attributes. DOM is shared with the page world; its custom-element registry and
  // JS properties need not be visible here. Attributes also configure elements that upgrade after this scan.
  setTabgroupPages(this: Discovery, group: Element, pages: number, index = 0) {
    const set = (name: string, value: number) => {
      if (group.getAttribute(name) !== String(value)) group.setAttribute(name, String(value));
    };
    set('pages', pages);
    if (index) set('pageindex', index);
    // Reddit can reset the component's pages property without touching the attribute, which then hides
    // our extra tab. Writing the attribute again makes the component redraw every requested tab.
    const drawn = group.shadowRoot?.querySelectorAll('.tablist > [role="tab"]').length;
    if (drawn && drawn !== pages) {
      group.removeAttribute('pages');
      group.setAttribute('pages', String(pages));
    }
  },

  ownListDateRange(this: Discovery) {
    const f = globalThis.RTFeedFilters;
    if (!f) return null;
    const ranges = [f.dateRange(this.rtFilters || f.empty())];
    if (this.context?.range && this.context.range !== 'all')
      ranges.push(
        f.dateRange({ date: { preset: this.context.range === 'day' ? '24h' : this.context.range } })
      );
    const active = ranges.filter(Boolean) as { after: number; before: number | null }[];
    if (!active.length) return null;
    const upper = active.map((r) => r.before).filter(Number.isFinite) as number[];
    return {
      after: Math.max(...active.map((r) => r.after)),
      before: upper.length ? Math.min(...upper) : null
    };
  },

  ownListDateMatch(this: Discovery, post: DiscoveryPost) {
    const range = this.ownListDateRange();
    return !range || (post.created >= range.after && (range.before == null || post.created < range.before));
  },

  ownListMatch(this: Discovery, post: DiscoveryPost, compiled?: CompiledMatch) {
    const range = compiled ? compiled.range : this.ownListDateRange();
    if (
      this.searchParsed?.invalid ||
      (range && !(post.created >= range.after && (range.before == null || post.created < range.before)))
    )
      return false;
    if (this.context!.list === 'removed' && !post.removal?.removed) return false;
    const comment = post.kind === 'comment';
    if (this.context!.type === 'comments' ? !comment : this.context!.type !== 'all' && comment) return false;
    if (this.context!.type === 'media' && !mediaTypes.includes(post.postType!)) return false;
    const match = compiled
      ? comment
        ? compiled.comments
        : compiled.posts
      : globalThis.RTFeedFilters!.predicate({
          ...this.rtFilters!,
          types: comment && this.context!.type === 'comments' ? [] : this.rtFilters!.types
        });
    return (
      match(post) &&
      (!this.context!.q || globalThis.RCSCore!.matchRecord(this.searchParsed, env.M.searchRecord(post)))
    );
  },

  summarizeOwnList(this: Discovery) {
    this.syncSearchLayout();
    if (!this.status) return;
    const state = this.listState;
    if (!state) return;
    const error = this.searchParsed!.invalid ? this.searchParsed!.errors.join('. ') : state.error;
    if (this.context!.list === 'removed') {
      this.summarizeRemoved(error);
      return;
    }
    this.setStatus(
      error ||
        'Searched ' +
          (this.context!.list === 'history' ? state.items.size : state.scanned).toLocaleString('en-US') +
          ' ' +
          this.context!.list +
          ' items' +
          (state.loading ? ' · Loading…' : ''),
      Boolean(error)
    );
    const notes: string[] = [];
    if (this.searchParsed!.invalid) notes.push(error);
    if (this.context!.list === 'history')
      notes.push(
        (this.settings.historyLimit ?? 20) === 20
          ? 'History only includes your ~20 most recently viewed posts' +
              (historyNsfw(this.settings) ? ' and the newest 20 NSFW posts opened on this device' : '')
          : 'History grows as you browse on this device' +
              (this.settings.historyLimit
                ? ' (saving up to ' + this.settings.historyLimit.toLocaleString('en-US') + ' posts)'
                : ' (no saving limit)')
      );
    if (state.capped) notes.push('Reddit only returns the newest 1,000 items');
    if (state.error) notes.push('List search is incomplete. Select Refresh to retry.');
    if (this.notice) {
      this.notice.textContent = notes.join(' · ');
      this.notice.hidden = !notes.length;
    }
    this.status.title = 'Searches only the list items Reddit returned in this session.';
  },

  ownListCard(this: Discovery, post: DiscoveryPost, state: ListState) {
    const key = itemKey(post);
    let node = this.nodes.get(key);
    if (!node) {
      node = this.card(post);
      this.nodes.set(key, node);
      if (!this.context!.section) this.showSearchUnit(post, node);
    } else if (
      !this.context!.section &&
      this.postMetadata.get(key)?.saved &&
      this.postMetadata.get(key) !== post
    )
      this.showSearchUnit(post, node);
    node.toggleAttribute('data-rt-paged-card', Boolean(state.localPage));
    this.postMetadata.set(key, post);
    if (this.context!.section && post.source === 'arctic-shift' && post.removal?.removed) {
      this.renderArchivedNative(post, node);
      this.decorateNative(post, node);
    }
    node.hidden = false;
    return node;
  },

  renderOwnList(this: Discovery) {
    const state = this.listState;
    if (!state || !this.feed) return;
    const filters = globalThis.RTFeedFilters!,
      match = filters.predicate(this.rtFilters!);
    const compiled = {
      range: this.ownListDateRange(),
      posts: match,
      comments:
        this.context!.type === 'comments' ? filters.predicate({ ...this.rtFilters!, types: [] }) : match
    };
    const posts = [...state.items.values()].filter((post) => this.ownListMatch(post, compiled)),
      sort = this.effectiveSort();
    if (sort === 'new' || sort === 'old')
      posts.sort((a, b) => (sort === 'old' ? 1 : -1) * (a.created - b.created));
    // Removed merges profile items with archive-recovered deletions, so it keeps Reddit's newest-first profile order.
    else if (this.context!.list === 'removed')
      posts.sort((a, b) => (Number(b.created) || 0) - (Number(a.created) || 0));
    // The History tab draws its cards 25 at a time as you scroll: each card is a Reddit read.
    const historyTab = this.context!.section && this.context!.list === 'history';
    if (historyTab) {
      state.revealed ||= 25;
      state.hiddenHistory = Math.max(0, posts.length - state.revealed);
      posts.length = Math.min(posts.length, state.revealed);
    }
    for (const node of this.nodes.values()) node.hidden = true;
    for (const post of posts) this.ownListCard(post, state);
    // Reddit's feed swaps off-screen cards for same-height placeholders and swaps them back on scroll. Order whatever
    // currently holds each card's place, so a re-render never pulls a swapped card back in beside its placeholder
    // (which left blanks and shifted the page), and move nothing that is already in place.
    this.flushVirtualization();
    const slots = new Map<HTMLElement, Element>();
    for (const placeholder of this.virtualNodes.keys())
      if (placeholder.parentElement === this.feed) slots.set(this.virtualOriginal(placeholder), placeholder);
    let before: Node | null = this.loading;
    for (const post of [...posts].reverse()) {
      const node = this.nodes.get(itemKey(post))!,
        slot = (slots.get(node) as H | undefined) || node;
      if (slot !== node) slot.hidden = node.hidden;
      if (slot.nextSibling !== before) this.feed.insertBefore(slot, before);
      before = slot;
    }
    for (const [original, placeholder] of slots)
      if ((placeholder as H).hidden !== original.hidden) (placeholder as H).hidden = original.hidden;
    // Cards stay undrawn (display:none) until Reddit's card is ready, so a scroll watcher never sees them: queue them.
    if (this.context!.section)
      for (const post of posts) {
        const node = this.nodes.get(itemKey(post))!;
        if (node.dataset.rtNativeState === 'idle') this.queueNative(node);
      }
    this.renderedPosts = posts;
    this.live = new Map(state.items);
    this.more!.hidden = true;
    this.renderFilterChips();
    this.renderSubredditOptions();
    this.summarizeOwnList();
    this.syncRemovedTopLoader(posts);
    this.revealRemovedPrefix();
    this.updateProfileLoading();
    if (state.hiddenHistory || (state.localPage?.next && !state.localPage.error)) this.observeHistoryTail();
    else if (this.historyObserver) {
      this.historyObserver.disconnect();
      this.historyObserver = null;
    }
    if (this.isSearch()) {
      this.updateSearchEmpty(
        !posts.length &&
          !state.loading &&
          !state.error &&
          !state.archiveHistoryError &&
          !this.searchParsed!.invalid &&
          state.done
      );
      return;
    }
    if (!this.listEmpty) {
      this.listEmpty = make('p', 'rt-posts-notice');
      this.listEmpty.dataset.rtUi = 'own-list-empty';
      this.feed.append(this.listEmpty);
    }
    this.listEmpty.hidden =
      posts.length > 0 || state.loading || Boolean(state.error) || this.searchParsed!.invalid || !state.done;
    this.listEmpty.textContent =
      this.context!.list === 'removed'
        ? this.removedEmptyText()
        : 'No matches in the ' +
          state.scanned.toLocaleString('en-US') +
          ' ' +
          this.context!.list +
          ' items Reddit returned.';
  }
};
