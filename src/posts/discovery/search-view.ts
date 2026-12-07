import { searchSorts } from '../discovery-route';
import type { Discovery } from './controller';
import type { BlockedProbe, Context, FeedFilterState, FeedNode, ProfileRoute } from './types';
import { env } from './env';
import { button, make, replaceUrl } from './dom-helpers';
import { pageRoute } from './route-identity';

type E = Element;
type H = HTMLElement;

interface SearchViewMethods {
  isOwnList(this: Discovery): boolean;
  isSearch(this: Discovery): boolean;
  searchKind(this: Discovery): 'comment' | 'post';
  effectiveSort(this: Discovery): string | undefined;
  clientSearchOn(this: Discovery): boolean;
  readFilters(this: Discovery, context?: Context | null): FeedFilterState | null;
  reattachSearchView(this: Discovery): boolean;
  syncRemovedChrome(this: Discovery): void;
  buildViewPill(this: Discovery): HTMLElement | null;
  mountRemovedFeed(this: Discovery, main: Element): FeedNode | null;
  mountSearchFeed(this: Discovery, main: Element): FeedNode | null;
  suppressSearchPage(this: Discovery): void;
  restartSearch(this: Discovery, next: FeedFilterState, options?: { write?: boolean }): void;
  probeBlockedProfile(this: Discovery, context: ProfileRoute): Promise<void>;
  probeArchivedProfile(this: Discovery, context: ProfileRoute): Promise<void>;
  renderBlockedUnsupportedNote(
    this: Discovery,
    context: ProfileRoute,
    notice: Element | null | undefined,
    cached?: Partial<BlockedProbe>
  ): void;
}

export const searchViewMethods: SearchViewMethods = {
  isOwnList(this: Discovery) {
    return Boolean(this.context?.list && this.context.view === 'search');
  },

  isSearch(this: Discovery) {
    return this.context?.view === 'search' && !this.context.section;
  },

  searchKind(this: Discovery) {
    return this.context?.type === 'comments' ? 'comment' : 'post';
  },

  effectiveSort(this: Discovery) {
    return this.isSearch() || this.isOwnList()
      ? this.rtFilters?.sort || this.context!.sort
      : this.context?.sort;
  },

  clientSearchOn(this: Discovery) {
    return !this.archiveOnly && !this.oldSort() && !this.searchParsed?.invalid;
  },

  readFilters(this: Discovery, context: Context | null = this.context) {
    const f = globalThis.RTFeedFilters;
    if (!f) return null;
    const state = f.read(location);
    // Removed and History filter the list they have read; they have no sort of ours.
    if (context?.section) {
      state.sort = null;
      return state;
    }
    if (context?.view !== 'search') return state;
    const p = new URLSearchParams(location.search),
      sort = p.get('rt_sort');
    state.sort =
      (context.list ? ['list', 'new', 'old'] : searchSorts).includes(sort!) &&
      (sort !== 'relevance' || context.q)
        ? sort
        : null;
    if (!p.has('rt_date') && context.range !== 'all')
      state.date = { preset: (context.range === 'day' ? '24h' : context.range)! };
    return state;
  },

  reattachSearchView(this: Discovery) {
    const main = document.querySelector('main#main-content,main[role="main"],main');
    if (!main || this.host!.contains(this.feed)) return false;
    if (this.context!.section) {
      for (const [node, hidden] of this.searchHidden || [])
        if (!main.contains(node)) {
          node.hidden = hidden;
          node.removeAttribute('data-rt-search-hidden');
          this.searchHidden.delete(node);
        }
      const fresh = this.mountRemovedFeed(main);
      if (!fresh) return false;
      queueMicrotask(() => this.resumeOwnList());
      fresh.replaceWith(this.feed!);
      this.searchFeed = this.feed;
      this.feed!.before(this.host!);
      return true;
    }
    const results = [...main.children].find(
        (el) => el.matches('div.bg-neutral-background') && !el.querySelector('#search-results-page-tabgroup')
      ),
      tabs = main.querySelector('#search-results-page-tabgroup');
    if (results) results.before(this.feed!);
    else if (tabs) {
      let row = tabs;
      while (row.parentElement !== main) row = row.parentElement!;
      row.after(this.feed!);
    } else main.append(this.feed!);
    this.feed!.before(this.host!);
    this.scopeSwitcher?.remove();
    this.scopeSwitcher = null;
    this.searchHidden ||= new env.M.WeakElementMap();
    if (this.controlsTarget && !this.controlsTarget.isConnected) {
      this.clearActivityMenu();
    }
    return this.feed!.isConnected && this.host!.isConnected;
  },

  syncRemovedChrome(this: Discovery) {
    if (!this.context?.section) return;
    const main = this.feed?.closest('main');
    if (!main) return;
    const protectedNode = (node: Element) =>
      node === main ||
      node.matches('aside,#right-sidebar-container') ||
      node.closest('shreddit-feed,aside,[data-rt-ui]') ||
      node.contains(this.feed) ||
      node.contains(this.host) ||
      node.querySelector('#profile-feed-tabgroup,h1,[data-testid="profile-display-name"]');
    const hidden = new Set<H>(),
      hide = (node: H | null) => {
        if (!node || protectedNode(node)) return false;
        this.searchHidden ||= new env.M.WeakElementMap();
        if (!this.searchHidden.has(node)) this.searchHidden.set(node, node.hidden);
        node.hidden = true;
        node.setAttribute('data-rt-search-hidden', '');
        hidden.add(node);
        return true;
      };
    for (const node of main.querySelectorAll<H>(
      'create-post-entry-point-wrapper,shreddit-composer,[data-testid="create-post"],a[href$="/submit"],a[href$="/submit/"],a[href*="/submit?"],button[aria-label="Create post" i],rpl-dropdown:has(button[aria-label="Feed options"]),rpl-dropdown:has(button[data-rt-feed-trigger]),shreddit-sort-dropdown:not([sort-event="layout-view-change"]),shreddit-layout-switcher,[data-testid="feed-view-toggle"]'
    ))
      hide(node);
    // Remove empty wrapper space as well, without touching the profile heading, tab strip, sidebar or card actions.
    for (const start of [...hidden])
      for (
        let parent = start.parentElement;
        parent && !protectedNode(parent);
        parent = parent.parentElement
      ) {
        const text = [...parent.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
        if (
          text ||
          ![...parent.children].every(
            (child) =>
              (child as H).hidden ||
              child.matches('script,style') ||
              (!child.childElementCount && !child.textContent!.trim())
          )
        )
          break;
        if (!hide(parent)) break;
      }
    // Reddit's lists keep a View (Card / Compact) pill in the row under the tabs (measured on Saved 2026-12-03:
    // div.my-xs > shreddit-async-loader[bundlename=shreddit_sort_dropdown] > div.flex.h-xl > shreddit-layout-event-setter
    // > shreddit-sort-dropdown[sort-event=layout-view-change]). The Hidden shell serves that row empty when Hidden is
    // empty: a blank 48 px band and no pill. Fill it with Reddit's own dropdown, its links kept on this view; without
    // the pill parts, hide the empty row instead.
    if (this.context.list !== 'removed') return;
    const row = [
      ...main.querySelectorAll<H>('shreddit-async-loader[bundlename="shreddit_sort_dropdown"]>div.flex.h-xl')
    ].find((node) => !protectedNode(node) && !node.closest('[data-rt-search-hidden]'));
    if (!row) return;
    let pill = row.querySelector('shreddit-sort-dropdown[sort-event="layout-view-change"]');
    if (!pill && !row.childElementCount) {
      const setter = this.removedViewPill?.isConnected ? null : this.buildViewPill();
      if (setter) {
        row.append(setter);
        this.removedViewPill = setter;
        pill = setter.firstElementChild;
      } else if (!this.removedViewPill?.isConnected) hide(row.closest<H>('div.my-xs') || row);
    }
    for (const link of pill?.querySelectorAll('a[href]') || []) {
      const url = new URL(link.getAttribute('href')!, location.href);
      if (url.searchParams.get('rt_view') === 'removed') continue;
      url.searchParams.set('rt_view', 'removed');
      link.setAttribute('href', url.pathname + url.search);
    }
  },

  // Reddit's View dropdown, in the markup Reddit serves on Saved (2026-12-03), for a list row Reddit left empty.
  buildViewPill(this: Discovery) {
    const F = globalThis.RTFeedFilters;
    if (!F?.parsedElement || !F.svgIcon) return null;
    const current =
      new URLSearchParams(location.search).get('feedViewType') === 'compactView' ? 'compactView' : 'cardView';
    const setter = F.parsedElement('shreddit-layout-event-setter'),
      dropdown = F.parsedElement(
        'shreddit-sort-dropdown',
        'nd:block nd:max-h-[32px] nd:h-xl nd:invisible nd:w-[54px]'
      );
    setter.setAttribute('cookie-domain', '.reddit.com');
    setter.dataset.rtRemovedView = '';
    for (const [k, v] of Object.entries({
      'header-text': 'View',
      'button-aria-label': 'View: ' + (current === 'compactView' ? 'Compact' : 'Card'),
      'selected-item-display-type': 'icon',
      'sort-event': 'layout-view-change',
      'telemetry-source': 'layout_switch',
      'tooltip-placement': 'bottom'
    }))
      dropdown.setAttribute(k, v);
    const selected = make('div');
    selected.slot = 'selected-item';
    selected.append(F.svgIcon(current === 'compactView' ? 'classic' : 'card', 16)!);
    const tip = make('div', '', 'Change post view');
    tip.slot = 'tooltip-content';
    const items = make('div');
    items.slot = 'dropdown-items';
    for (const [value, label, icon] of [
      ['cardView', 'Card', 'card'],
      ['compactView', 'Compact', 'classic']
    ]) {
      const on = value === current,
        data = make('data');
      data.value = value;
      const li = make('li', 'relative list-none mt-0');
      li.setAttribute('rpl', '');
      li.setAttribute('role', 'presentation');
      if (on) li.setAttribute('rpl-selected', '');
      const a = make(
        'a',
        'flex justify-between relative px-md gap-xs text-secondary-plain ' +
          (on
            ? 'bg-neutral-background-selected hover:bg-neutral-background-selected'
            : 'hover:text-secondary-plain-hover active:bg-interactive-pressed') +
          ' hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-xs -outline-offset-1 no-underline'
      );
      a.setAttribute('href', '?feedViewType=' + value);
      a.style.paddingInlineEnd = '16px';
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
        box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4'),
        text = make('span', 'flex flex-col justify-center min-w-0 shrink py-[0.375rem]'),
        tail = make('span', 'flex items-center shrink-0');
      box.append(F.svgIcon(icon, 16)!);
      text.append(
        make('span', 'text-body-2', label),
        make('span', 'text-caption-1 text-secondary-plain-weak')
      );
      lead.append(box, text);
      tail.append(make('span', 'flex items-center justify-center h-lg'));
      a.append(lead, tail);
      li.append(a);
      data.append(li);
      items.append(data);
    }
    dropdown.append(selected, tip, items);
    setter.append(dropdown);
    return setter;
  },

  mountRemovedFeed(this: Discovery, main: Element) {
    const native = main.querySelector<H>('shreddit-feed:not([data-rt-ui])');
    if (!native && !document.querySelector('#profile-feed-tabgroup')) return null;
    this.searchHidden ||= new env.M.WeakElementMap();
    this.sectionNative = native;
    for (const node of [
      native,
      ...main.querySelectorAll<H>('#empty-feed-content,[data-testid="empty-state"]')
    ].filter(Boolean) as H[]) {
      if (!this.searchHidden.has(node))
        this.searchHidden.set(node, node.hasAttribute('data-rt-search-hidden') ? false : node.hidden);
      node.hidden = true;
      node.setAttribute('data-rt-search-hidden', '');
    }
    const feed = (this.searchFeed = make('shreddit-feed', 'nd:visible'));
    feed.dataset.rtUi = 'removed-feed';
    if (native) native.before(feed);
    else main.append(feed);
    return feed;
  },

  mountSearchFeed(this: Discovery, main: Element) {
    // A native feed lets the profile renderer own cards, hydration, virtualization
    // and the continuation sentinel, while Reddit retains its SPA search tabs.
    const existing = main.querySelector<FeedNode>('[data-rt-archive-feed]');
    if (existing) return existing;
    // Tabs can be outside main, and an empty-query page may never render a
    // result unit. Keep requiring native search evidence so outgoing profile
    // DOM is left alone; the debounced page observer retries late arrivals.
    if (
      !pageRoute()?.list &&
      !document.querySelector('#search-results-page-tabgroup') &&
      !main.querySelector(
        '[data-testid="search-sdui-post"],[data-testid="search-sdui-comment-unit"],[data-testid="search-error-message"]'
      )
    )
      return null;
    const feed = (this.searchFeed = make('shreddit-feed', 'nd:visible'));
    feed.dataset.rtUi = 'search-feed';
    const results = [...main.children].find(
      (el) => el.matches('div.bg-neutral-background') && !el.querySelector('#search-results-page-tabgroup')
    );
    const tabs = main.querySelector('#search-results-page-tabgroup');
    if (results) results.before(feed);
    else if (tabs) {
      let row = tabs;
      while (row.parentElement !== main) row = row.parentElement!;
      row.after(feed);
    } else main.append(feed);
    return feed;
  },

  suppressSearchPage(this: Discovery) {
    if (!this.isSearch() || this.archiveOnly || !this.feed) return;
    for (const [node, hidden] of this.searchHidden || [])
      if (!node.isConnected) {
        node.hidden = hidden;
        node.removeAttribute('data-rt-search-hidden');
        this.searchHidden.delete(node);
      }
    const hide = (node: H | null) => {
      if (
        !node ||
        node.matches('main,body,html,#search-results-page-tabgroup') ||
        node.closest('[data-rt-ui],#search-results-page-tabgroup') ||
        node.querySelector('[data-rt-ui],#search-results-page-tabgroup')
      )
        return;
      this.searchHidden ||= new env.M.WeakElementMap();
      if (!this.searchHidden.has(node)) this.searchHidden.set(node, node.hidden);
      node.hidden = true;
      node.setAttribute('data-rt-search-hidden', '');
    };
    const main = this.feed.closest('main');
    for (const el of main?.children || []) if (el.matches('div.bg-neutral-background')) hide(el as H);
    // Reddit's "Show results from all of Reddit" sits inside its hidden results block; show a copy above ours.
    const switcher = main?.querySelector(
      '[data-search-hidden] [data-testid="search-scope-switcher"],[data-rt-search-hidden] [data-testid="search-scope-switcher"]'
    );
    if (switcher && !this.scopeSwitcher?.isConnected) {
      const copy = switcher.cloneNode(true) as H;
      copy.dataset.rtUi = 'search-scope-switcher';
      copy.removeAttribute('data-testid');
      this.feed.before(copy);
      this.scopeSwitcher = copy;
    }
    // Keep the feedback actions and border with the question. Only climb
    // through an isolated banner branch, never through other search content.
    const feedbackNodes =
      main &&
      document.createTreeWalker(main, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: (node: Node) => {
          if (node.nodeType === 1)
            return (node as E).matches('[data-rt-ui],[data-rt-search-hidden],#search-results-page-tabgroup')
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_SKIP;
          return /did you find what you were looking for\?/i.test((node as Text).data)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_SKIP;
        }
      });
    const feedback: H[] = [];
    while (feedbackNodes?.nextNode()) feedback.push(feedbackNodes.currentNode.parentElement!);
    for (const el of feedback) {
      let box: H = (el.closest('div,section,aside') || el) as H;
      while (box.parentElement && box.parentElement !== main) {
        const parent = box.parentElement;
        if (
          parent.matches('main,body,html') ||
          parent.querySelector(
            '[data-rt-ui],#search-results-page-tabgroup,[data-testid="search-scope-switcher"],[data-testid="search-sdui-post"],[data-testid="search-sdui-comment-unit"]'
          )
        )
          break;
        if (
          [...parent.children].some(
            (child) =>
              child !== box &&
              child.textContent!.trim() &&
              !child.matches('button,[role="button"]') &&
              !child.querySelector('button,[role="button"]')
          )
        )
          break;
        box = parent;
      }
      hide(box);
    }
    for (const unit of main?.querySelectorAll<H>(
      '[data-testid="search-sdui-post"],[data-testid="search-post-unit"],[data-testid="search-sdui-comment-unit"],[data-testid="search-error-message"],#empty-search-results,shreddit-search-load-more,faceplate-partial[loading],shreddit-feed-load-more-observer'
    ) || [])
      hide(unit);
    // The search sort/time controls live outside main in some Reddit layouts.
    for (const spacer of document.querySelectorAll(
      '[data-testid="search-results-filter-spacer-desktop"],[data-testid="search-results-filter-spacer-mobile"]'
    )) {
      for (const child of spacer.children) hide(child as H);
    }
    // Some layouts have neither filter spacers nor sort links. Locate the
    // smallest shared row of native dropdown triggers in a sibling branch of
    // the tabs. Require sort and time controls (Safe Search is not always
    // present) and stop at protected content.
    const tabs = document.getElementById('search-results-page-tabgroup');
    const triggers = 'button,[role="button"],[aria-haspopup],[slot="trigger"]';
    const kinds = (node: Element) =>
      new Set(
        [...node.querySelectorAll(triggers)]
          .filter((el) => !el.closest('[data-rt-ui]'))
          .map((el) => {
            const label = (el.getAttribute('aria-label') || el.textContent!).trim();
            if (/^(?:relevance|hot|top|new|most comments)(?:\s|$)/i.test(label)) return 'sort';
            if (/^(?:all time|past (?:hour|24 hours|day|week|month|year))(?:\s|$)/i.test(label))
              return 'time';
            if (/^safe search(?:\s|$)/i.test(label)) return 'safe';
          })
          .filter(Boolean)
      );
    const checkedRows = new WeakSet<Element>();
    for (let branch = tabs; branch?.parentElement && !branch.matches('body'); branch = branch.parentElement) {
      for (const sibling of branch.parentElement.children) {
        if (sibling === branch || sibling.matches('[data-rt-ui]')) continue;
        for (const trigger of sibling.querySelectorAll(triggers)) {
          if (trigger.closest('[data-rt-ui]')) continue;
          for (let row = trigger.parentElement; row && sibling.contains(row); row = row.parentElement) {
            if (checkedRows.has(row)) break;
            checkedRows.add(row);
            if (
              row.matches('main,body,html') ||
              row.querySelector(
                '#search-results-page-tabgroup,[data-rt-ui],[data-testid="search-scope-switcher"],[data-testid="search-sdui-post"],[data-testid="search-sdui-comment-unit"]'
              )
            )
              break;
            {
              const found = kinds(row);
              if (found.has('sort') && found.has('time')) {
                hide(row);
                break;
              }
            }
          }
        }
      }
    }
    for (const anchor of document.querySelectorAll(
      'a[href*="/search/"][href*="sort="],a[href*="/search/"][href*="t="]'
    )) {
      if (anchor.closest('[data-rt-ui],#search-results-page-tabgroup')) continue;
      hide(anchor.closest<H>('faceplate-dropdown-menu,rpl-dropdown,faceplate-menu,shreddit-sort-dropdown'));
    }
  },

  restartSearch(this: Discovery, next: FeedFilterState, { write = true }: { write?: boolean } = {}) {
    const f = globalThis.RTFeedFilters,
      activity = this.activityFilter,
      submenu = ['type', 'sub'].includes(this.openSubmenu?.dataset.rtSubKey!)
        ? {
            key: this.openSubmenu!.dataset.rtSubKey,
            height: this.openSubmenu!.style.getPropertyValue('--rt-menu-height')
          }
        : null;
    if (write) {
      f!.write(next);
      const url = new URL(location.href);
      // Explicit Any time must override an incoming Reddit t without deleting it.
      if (!next.date && url.searchParams.has('t')) url.searchParams.set('rt_date', 'all');
      replaceUrl(url);
    }
    this.reset();
    this.scan();
    if (!this.isSearch()) return;
    this.activityFilter = activity;
    this.syncActivityPresentation();
    if (submenu) this.searchResumeMenu = submenu;
    this.ensureActivityMenu();
    this.renderFilterChips();
  },

  async probeBlockedProfile(this: Discovery, context: ProfileRoute) {
    const key = context.username.toLowerCase(),
      path = location.pathname,
      owner = env.loggedInOwner(),
      revision = this.settingsRevision;
    const pending = this.blockedProbeInFlight;
    if (pending?.path === path && pending.owner === owner && pending.revision === revision) return;
    const probe = (this.blockedProbeInFlight = { path, owner, revision });
    // A confirmed block mounts a page with Reddit's navigation: read it alongside the check.
    if (!pending) this.request({ action: 'prefetch-navigation', username: context.username }).catch(() => {});
    const current = () =>
      !this.dead &&
      this.blockedProbeInFlight === probe &&
      this.settingsRevision === revision &&
      location.pathname === path &&
      env.loggedInOwner() === owner;
    try {
      const res = await this.request({ action: 'blocked-probe', username: context.username });
      if (!current()) return;
      this.rememberBlockedProbe(key, {
        blocked: Boolean(res?.blocked),
        reason: res?.reason || '',
        profile: res?.profile || null,
        owner
      });
    } catch {
      if (!current()) return;
      this.rememberBlockedProbe(key, { blocked: false, reason: 'error', profile: null, owner });
    } finally {
      if (this.blockedProbeInFlight === probe) {
        this.blockedProbeInFlight = null;
        if (!this.dead && pageRoute()?.username?.toLowerCase() === key) this.scan();
      }
    }
  },

  // Without signed-out sessions a block can't be told from a missing account: the archive is asked whether it knows the
  // name, and only then is its profile opened (S10, S11).
  async probeArchivedProfile(this: Discovery, context: ProfileRoute) {
    const key = context.username.toLowerCase(),
      path = location.pathname,
      owner = env.loggedInOwner(),
      revision = this.settingsRevision;
    const pending = this.blockedProbeInFlight;
    if (pending?.path === path && pending.owner === owner && pending.revision === revision) return;
    const probe = (this.blockedProbeInFlight = { path, owner, revision }),
      result = {
        blocked: false,
        reason: 'unsupported',
        archived: false,
        checked: false,
        profile: null,
        owner
      };
    const current = () =>
      !this.dead &&
      this.blockedProbeInFlight === probe &&
      this.settingsRevision === revision &&
      location.pathname === path &&
      env.loggedInOwner() === owner;
    try {
      if (this.settings.archiveDiscovery) {
        const replies = await Promise.allSettled(
          ['post', 'comment'].map((kind) =>
            this.archive({ action: 'archive-profile', username: context.username, kind })
          )
        );
        result.archived = replies.some(
          (reply) => reply.status === 'fulfilled' && reply.value?.posts?.length! > 0
        );
        result.checked = result.archived || replies.every((reply) => reply.status === 'fulfilled');
      }
      if (current()) this.rememberBlockedProbe(key, result);
    } finally {
      if (this.blockedProbeInFlight === probe) {
        this.blockedProbeInFlight = null;
        if (!this.dead && pageRoute()?.username?.toLowerCase() === key) this.scan();
      }
    }
  },

  renderBlockedUnsupportedNote(
    this: Discovery,
    context: ProfileRoute,
    notice: Element | null | undefined,
    cached: Partial<BlockedProbe> = {}
  ) {
    const old = notice?.querySelector('[data-rt-ui="blocked-unsupported"]');
    const text = !this.settings.archiveDiscovery
      ? 'If this account has blocked you, this browser can’t show it. With “Use the archive” on, its archived activity would open here.'
      : cached.checked
        ? 'If this account has blocked you, this browser can’t show it, and the archive has nothing under this name.'
        : 'The archive couldn’t be reached to look for this account.';
    if (!notice || old?.firstChild?.textContent === text) return;
    old?.remove();
    const box = make('div', 'rt-blocked-unsupported');
    box.dataset.rtUi = 'blocked-unsupported';
    box.append(make('span', '', text));
    if (this.settings.archiveDiscovery && !cached.checked) {
      const btn = button(
        'Try again',
        () => {
          this.blockedProbes?.delete(context.username.toLowerCase());
          box.remove();
          this.scan();
        },
        'archive'
      );
      btn.className = 'button button-small button-bordered';
      box.append(btn);
    }
    notice.append(box);
  }
};
