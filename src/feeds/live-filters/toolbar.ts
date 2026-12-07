import type { Controller } from './controller';
import type { CommunityState, NoteState, OptionsHost, PanelHandle } from './types';
import {
  flairPill,
  hideParam,
  isArchiveActive,
  isPhone,
  make,
  mediaTypes,
  menuLabel,
  nativeSearchSort,
  nativeSearchTime,
  nsfwGlyph,
  paused,
  resultsSelector,
  scopedElements,
  scopedField,
  searchDates,
  searchSorts,
  spinnerIcon,
  subParam
} from './helpers';
import { fold, route, scopeKey, type FeedScope } from '../feed-routes';
import { nsfwParam, searchParts, searchUrl, setSearchOption } from '../feed-url-filters';
import { env } from './env';

type El = HTMLElement;
type Field = HTMLInputElement | HTMLTextAreaElement;
type Doc = Document | ShadowRoot;

export const toolbarMethods = {
  placeSearchControls(this: Controller, tabs: Element | null): void {
    const sort = document.querySelector(nativeSearchSort);
    const rail = sort?.closest('div.flex.items-center');
    const anchor = tabs?.parentElement;
    const bar = this.toolbar!;
    bar?.classList.toggle('rt-community-in-search-rail', Boolean(rail));
    if (rail) {
      if (bar.parentElement !== rail) rail.append(bar);
    } else if (anchor) {
      if (anchor.nextElementSibling !== bar) anchor.after(bar);
    } else if (bar.parentElement !== this.main) {
      this.main!.prepend(bar);
    }
    const native = (el: Element | null) => el && !bar.contains(el);
    const railControls = rail ? [...rail.querySelectorAll('button,a,[role="button"]')].filter(native) : [];
    const labelOf = (el: Element) => fold(el.getAttribute('aria-label') || el.textContent).trim();
    const nativeSort = Boolean(sort) || railControls.some((el) => /sort by/.test(labelOf(el)));
    const nativeTime =
      Boolean(document.querySelector(nativeSearchTime)) ||
      railControls.some((el) =>
        /^(?:all time|past hour|past 24 hours|past week|past month|past year)$/.test(labelOf(el))
      );
    const state: Record<string, { hidden?: boolean; value?: string }> = {
      sort: {
        hidden: nativeSort,
        value: searchSorts.find(([id]) => id === this.url!.searchParams.get('sort'))?.[1]
      },
      date: {
        hidden: nativeTime,
        value: searchDates.find(([id]) => id !== 'all' && id === this.url!.searchParams.get('t'))?.[1]
      },
      flair: { value: [this.activeFlair(), this.activeNsfw() ? 'NSFW' : ''].filter(Boolean).join(' · ') },
      media: { hidden: !this.isMedia(), value: this.typeLabel() }
    };
    for (const [key, { button, text, title }] of this.searchButtons!) {
      button.hidden = Boolean(state[key].hidden);
      const label = state[key].value || title;
      if (key === 'flair') {
        const style = JSON.stringify([label, this.flairStyle(this.activeFlair())]);
        if (text.dataset.rtFlairStyle !== style) {
          text.dataset.rtFlairStyle = style;
          text.replaceChildren(this.flairSummary() || title);
        }
      } else if (text.textContent !== label) text.textContent = label;
      button.setAttribute('aria-label', title + (state[key].value ? ', ' + label : ''));
    }
  },

  updateNote(this: Controller, { mode, checkedCount, stalled, isDate, hasNativeLoader }: NoteState): void {
    const noun = (n: number) => (isDate ? (n === 1 ? 'result' : 'results') : n === 1 ? 'post' : 'posts');
    const plural = isDate ? 'results' : 'posts';
    const sig = JSON.stringify([mode, checkedCount, stalled, isDate, hasNativeLoader]);
    if (this.note?.isConnected && this.note.dataset.sig === sig) return;
    if (!this.note?.isConnected) {
      this.note = make('div', 'rt-community-state');
      this.note.dataset.rtUi = 'community-filter-note';
      if (this.feed) this.feed.before(this.note);
      else {
        const results = this.main!.querySelector('search-media-feed,' + resultsSelector);
        if (results) results.before(this.note);
        else this.main!.append(this.note);
      }
    }
    this.note.dataset.state = mode;
    this.note.dataset.sig = sig;
    this.note.replaceChildren();
    const head = make('div', 'rt-community-state-head');
    const title = make('span', 'rt-community-state-title');
    title.setAttribute('role', 'status');
    const body = make('p', 'rt-community-state-body');
    const actions = make('div', 'rt-community-state-actions');
    const clearLabel = isDate ? (mode === 'loading' ? 'Clear date' : 'Show all time') : 'Clear filters';
    const clearAction = () => {
      if (isDate && !this.isMedia()) this.go(setSearchOption(this.url!, 't', 'all'));
      else this.clearFilters();
    };
    const countText = checkedCount
      ? 'Checked ' + checkedCount.toLocaleString('en-US') + ' ' + noun(checkedCount) + ' so far'
      : '';
    if (mode === 'loading') {
      head.append(spinnerIcon(), title);
      title.textContent = isDate ? 'Looking for matching results…' : 'Looking for matching posts…';
      body.textContent = countText || 'Loading ' + plural + ' from Reddit…';
      this.note.append(head, body);
      if (!hasNativeLoader) {
        const skel = make('div', 'rt-skeleton rt-community-skeleton');
        skel.setAttribute('aria-hidden', 'true');
        for (const width of ['68%', '92%']) {
          const line = make('span', 'rt-skeleton-line rt-skeleton-fallback');
          line.style.width = width;
          skel.append(line);
        }
        this.note.append(skel);
      }
      const clearBtn = make('button', 'rt-community-action', clearLabel);
      clearBtn.type = 'button';
      clearBtn.dataset.rtCommunityClear = '';
      clearBtn.addEventListener('click', clearAction);
      actions.append(clearBtn);
      this.note.append(actions);
      return;
    }
    const badge = make('span', 'rt-community-state-icon');
    badge.setAttribute('aria-hidden', 'true');
    badge.append(env.filters.svgIcon(isDate ? 'calendar' : 'filter', 20)!);
    head.append(badge, title);
    if (mode === 'paused') {
      title.textContent = isDate ? 'No matching results in this date range yet' : 'No matching posts yet';
      body.textContent = stalled
        ? 'Reddit hasn’t loaded the next page yet.' + (countText ? ' ' + countText + '.' : '')
        : (countText ? countText + '. ' : '') + 'Older ' + plural + ' may still match.';
      const more = (this.more = make(
        'button',
        'rt-community-action rt-community-action-primary',
        'Load more'
      ));
      more.type = 'button';
      more.dataset.rtCommunityContinue = '';
      more.addEventListener('click', () => {
        const pager = this.paging?.pager;
        if (!pager) return;
        const wasStalled = Boolean(this.paging!.stalled);
        this.paging!.emptyPages = 0;
        this.paging!.stalled = false;
        this.pausedAt = 0;
        pager.removeAttribute(paused);
        if (wasStalled) pager.scrollIntoView?.({ block: 'nearest' });
        this.filterResults();
      });
      actions.append(more);
    } else {
      title.textContent = isDate ? 'No results match this date range' : 'No posts match these filters';
      body.textContent = checkedCount
        ? 'Checked ' + checkedCount.toLocaleString('en-US') + ' ' + noun(checkedCount) + ' on this page.'
        : '';
    }
    const clearBtn = make('button', 'rt-community-action', clearLabel);
    clearBtn.type = 'button';
    clearBtn.dataset.rtCommunityClear = '';
    clearBtn.addEventListener('click', clearAction);
    actions.append(clearBtn);
    this.note.append(head, ...(body.textContent ? [body] : []), actions);
  },

  updateToolbar(this: Controller): void {
    const types = this.selectedTypes();
    const flair = this.activeFlair();
    const paint = this.flairStyle(flair);
    const nsfw = this.activeNsfw();
    const period =
      !this.feed &&
      searchDates.find(([value]) => value !== 'all' && value === this.url!.searchParams.get('t'));
    const community = this.communityState();
    const awaiting = this.awaitingOption();
    const key = JSON.stringify([types, flair, period, nsfw, paint, community, awaiting?.active === true]);
    if (this.chips!.dataset.state === key) return;
    this.chips!.dataset.state = key;
    this.chips!.replaceChildren();
    const chip = (id: string, label: string, icon: string, onRemove: () => void) => {
      const element = env.filters.pill(
        { id, label, icon },
        { make, glyph: (name) => env.filters.svgIcon(name, 16)!, onRemove }
      );
      if (id === 'flair' && paint) {
        element.querySelector('.rt-filter-chip-label')!.replaceChildren(flairPill(label, paint));
        element.querySelector('[slot="leading"]')?.remove();
      }
      this.chips!.append(element);
    };
    for (const type of types)
      chip(
        'type-' + type,
        this.feed ? env.filters.typeLabels[type] : mediaTypes.get(type)!,
        env.filters.typeIcons[type],
        () => this.applyTypes(types.filter((value) => value !== type))
      );
    if (awaiting?.active) chip('awaiting', 'Awaiting approval', 'activity', () => awaiting.toggle());
    if (flair) chip('flair', flair, 'tag', () => this.applyFlair(''));
    for (const name of community.names) {
      const element = env.filters.pill(
        {
          id: 'sub:' + fold(name),
          label: (community.mode === 'hide' ? 'Hide r/' : 'r/') + name,
          icon: 'community-fill',
          community: name
        },
        {
          make,
          glyph: (icon) => env.filters.svgIcon(icon, 16)!,
          onRemove: () =>
            this.applyCommunities(
              community.mode,
              community.names.filter((value) => value !== name)
            )
        }
      );
      this.chips!.append(element);
    }
    if (nsfw) chip('nsfw', 'NSFW', nsfwGlyph, () => this.applyNsfw(false));
    if (period) chip('date', period[1], 'calendar', () => this.go(setSearchOption(this.url!, 't', 'all')));
    this.chips!.hidden = !this.chips!.childElementCount;
    // One clear-all for the summary chip and the Applied filters list: removing pills one by one replays each pill's
    // own (older) filter list and puts filters back.
    if (this.chips!.childElementCount) {
      const clear = make('button', 'rt-filter-clear', 'Clear all');
      clear.type = 'button';
      clear.hidden = true;
      clear.style.display = 'none';
      clear.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.clearFilters();
      });
      this.chips!.append(clear);
    }
    if (this.chips!.hasAttribute('data-rt-rail'))
      env.filters.fitRail?.(this.chips, { badgeFor: this.options || null });
  },

  updateLinks(this: Controller, roots?: Iterable<Element>): void {
    // Carry local types across native feed sort/view/flair changes, and
    // carry sort/date across native search result tabs.
    const used = new Set<Element>();
    const examined = roots && new Set<Element>();
    const types = this.selectedTypes().join(',');
    const nsfw = this.activeNsfw();
    const flair = this.feed && this.scope!.owner && this.url!.searchParams.get('f');
    const community: { mode?: CommunityState['mode']; names: string[] } = this.feed
      ? this.communityState()
      : { names: [] };
    const hasFilters = this.feed
      ? types || nsfw || flair || community.names.length
      : types || this.url!.searchParams.has('sort') || this.url!.searchParams.has('t');
    if (!hasFilters && !this.links.size) return;
    const selector = this.feed
      ? this.scope!.global
        ? 'shreddit-sort-dropdown a,shreddit-layout-switcher a'
        : 'a[href*="flair_name"],shreddit-sort-dropdown a,shreddit-layout-switcher a'
      : '#search-results-page-tabgroup a[href],search-sort-dropdown-menu a[href]';
    const candidates = scopedElements(document, roots ? 'a' : selector, roots);
    for (const link of candidates) {
      const old = this.links.get(link);
      if (examined && old) examined.add(link);
      if (roots && !link.matches(selector)) continue;
      const href = link.getAttribute('href');
      const original = old?.applied === href ? old.original : href;
      if (!original) continue;
      const url = new URL(original, this.url!);
      const target = route(url);
      if (
        url.origin !== this.url!.origin ||
        scopeKey(target) !== scopeKey(this.scope) ||
        target!.kind !== this.scope!.kind
      )
        continue;
      if (this.feed) {
        if (!types && !nsfw && !flair && !community.names.length) continue;
        if (types) url.searchParams.set('rt_type', types);
        if (community.names.length)
          url.searchParams.set(community.mode === 'hide' ? hideParam : subParam, community.names.join(','));
        if (nsfw) url.searchParams.set(nsfwParam, '1');
        if (flair) url.searchParams.set('f', flair);
      } else {
        if (!url.searchParams.has('type') || url.searchParams.get('q') !== this.url!.searchParams.get('q'))
          continue;
        const preserve = link.closest('search-sort-dropdown-menu') ? ['t'] : ['sort', 't'];
        if (types && url.searchParams.get('type') === 'media') url.searchParams.set('rt_type', types);
        for (const key of preserve)
          if (this.url!.searchParams.has(key) && !url.searchParams.has(key)) {
            url.searchParams.set(key, this.url!.searchParams.get(key)!);
          }
      }
      const applied = url.pathname + url.search + url.hash;
      if (applied === original) continue;
      if (applied !== href) link.setAttribute('href', applied);
      this.links.set(link, { original, applied });
      used.add(link);
    }
    for (const link of examined || this.links.keys()) if (!used.has(link)) this.restoreLink(link);
  },

  replaceLocalUrl(this: Controller, url: URL): void {
    if (url.href === location.href) {
      this.refresh();
      return;
    }
    // A filter change keeps the list's start where the reader sees it (RTFeedFilters.keepFeedStart), never a card.
    const start = this.options?.isConnected ? this.options : this.feed,
      apply = () => {
        history.replaceState(history.state, '', url.pathname + url.search + url.hash);
        this.refresh();
      };
    if (globalThis.RTFeedFilters?.keepFeedStart)
      globalThis.RTFeedFilters.keepFeedStart(start as Element | null, apply);
    else apply();
  },

  go(this: Controller, url: URL): void {
    if (url.href !== location.href) this.navigate(url);
  },

  open(this: Controller, anchor: HTMLElement = (this as OptionsHost).options!): void {
    if (!this.scope) return;
    if (this.panel) {
      this.panel.close();
      return;
    }
    if (!isPhone()) {
      this.openFeedMenu(anchor);
      return;
    }
    const button = anchor;
    button.setAttribute('aria-expanded', 'true');
    this.panel = env.sheet.open({
      title: menuLabel,
      returnFocus: button,
      onClose: () => {
        this.panel = null;
        button.setAttribute('aria-expanded', 'false');
      },
      build: (_body, ui) => this.buildPhoneFeed(ui)
    });
    this.panel.root.classList.add('rt-community-sheet');
  },

  openPanel(
    this: Controller,
    button: HTMLElement,
    root: HTMLElement,
    { phone = false, back = () => false }: { phone?: boolean; back?: () => boolean } = {}
  ): PanelHandle {
    this.panel?.close();
    const scrim = phone ? make('div', 'rt-inline-sheet-scrim') : null;
    const overflow = document.documentElement.style;
    const oldOverflow = overflow.getPropertyValue('overflow');
    const oldPriority = overflow.getPropertyPriority('overflow');
    const close = (focus = true) => {
      if (this.panel?.root !== root) return;
      this.panel = null;
      button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', keys, true);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', place);
      if (phone) {
        if (oldOverflow) overflow.setProperty('overflow', oldOverflow, oldPriority);
        else overflow.removeProperty('overflow');
      }
      root.remove();
      scrim?.remove();
      if (focus && button.isConnected) button.focus({ preventScroll: true });
    };
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(root) && !path.includes(button)) close(false);
    };
    const keys = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        (root.contains(document.activeElement) || document.activeElement === button)
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (!back()) close();
        return;
      }
      if (
        !['ArrowDown', 'ArrowUp'].includes(event.key) ||
        !root.contains(document.activeElement) ||
        document.activeElement!.matches('input,textarea')
      )
        return;
      const rows = [...root.querySelectorAll('[role^="menuitem"]:not([hidden]),[data-rt-sub-back]')];
      if (!rows.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const index = rows.indexOf(document.activeElement!);
      event.preventDefault();
      (rows[(index + step + rows.length) % rows.length] as El | undefined)?.focus({ preventScroll: true });
    };
    const place = () => {
      if (phone || !button.isConnected) return;
      const box = button.getBoundingClientRect();
      const width = root.getBoundingClientRect().width;
      const vw = document.documentElement.clientWidth || innerWidth;
      const vh = document.documentElement.clientHeight || innerHeight;
      const below = vh - box.bottom - 16;
      const above = box.top - 16;
      const flip = below < 200 && above > below;
      const x = getComputedStyle(button).direction === 'rtl' ? box.right - width : box.left;
      root.style.left = Math.max(8, Math.min(x, vw - width - 8)) + 'px';
      root.style.maxHeight = Math.max(90, flip ? above : below) + 'px';
      root.style.top = flip ? 'auto' : box.bottom + 8 + 'px';
      root.style.bottom = flip ? vh - box.top + 8 + 'px' : 'auto';
    };
    const resize = () => (isPhone() === phone ? place() : close());
    this.panel = { root, close };
    button.setAttribute('aria-expanded', 'true');
    if (scrim) {
      scrim.dataset.rtUi = 'community-filter-scrim';
      scrim.setAttribute('aria-hidden', 'true');
      document.body.append(scrim);
      overflow.setProperty('overflow', 'hidden');
    }
    document.body.append(root);
    place();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', keys, true);
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', place, { passive: true });
    return { close, place };
  },

  prepareBrowseHeader(this: Controller): void {
    const query = this.url!.searchParams.get('q');
    const base = searchParts(this.url!).query;
    if (fold(base) !== (this.scope!.owner ? '' : 'subreddit:' + fold(this.scope!.name))) return;
    for (const host of document.querySelectorAll('reddit-search-large,reddit-search-small')) {
      if (host.getAttribute('initial-query') !== query) continue;
      const root = host.shadowRoot || host;
      const field = root.querySelector('faceplate-search-input[name="q"]');
      const input = (field?.shadowRoot || root).querySelector<Field>('input[name="q"],textarea[name="q"]');
      if (input?.value === query && input !== (input.getRootNode() as Doc).activeElement) input.value = '';
    }
  },

  prepareInput(this: Controller, event: Event): void {
    if (isArchiveActive()) return;
    const url = new URL(location.href);
    const scope = (this.enabled && route(url)) as FeedScope | null;
    if (scope?.kind !== 'search') return;
    const input = scopedField(event, scope);
    if (!input) return;
    const { query } = searchParts(url);
    if (
      fold(query) === (scope.owner ? '' : 'subreddit:' + fold(scope.name)) &&
      input.value === url.searchParams.get('q')
    )
      input.value = '';
  },

  handleKey(this: Controller, event: KeyboardEvent): void {
    if (
      !this.enabled ||
      event.defaultPrevented ||
      event.key !== 'Enter' ||
      event.isComposing ||
      event.repeat ||
      event.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    const url = new URL(location.href);
    const scope = route(url);
    if (
      scope?.kind !== 'feed' ||
      scope.global ||
      !this.feed?.isConnected ||
      scopeKey(this.scope) !== scopeKey(scope)
    )
      return;
    const input = scopedField(event, scope);
    if (!input || input.value.trim()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.go(searchUrl(url, scope.name));
  }
};
