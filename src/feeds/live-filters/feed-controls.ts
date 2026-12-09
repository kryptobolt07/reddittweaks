import type { Controller } from './controller';
import type { AwaitingOption, FeedView, SortChoice, SortGroup, ViewChoice } from './types';
import {
  feedSortIcons,
  hideParam,
  isPhone,
  nativeFeedSort,
  nativeView,
  sortNative,
  sortReplaced,
  subParam,
  topPeriods,
  viewLabels
} from './helpers';
import { fold, globalSorts, route, scopeKey } from '../feed-routes';
import { nsfwParam } from '../feed-url-filters';
import { env } from './env';

export const feedControlsMethods = {
  placeFeedControls(this: Controller): void {
    this.readFeedSorts();
    const sort =
      this.feedSorts?.sorting?.node ||
      this.feedSorts?.range?.node ||
      this.main!.querySelector(nativeFeedSort);
    const rail = !this.scope!.owner || !isPhone() ? sort?.closest('div.flex.items-center') : null;
    const bar = this.toolbar!;
    bar?.classList.toggle('rt-community-in-feed-rail', Boolean(rail));
    this.chips!.toggleAttribute('data-rt-rail', Boolean(rail));
    if (!rail) env.filters.releaseRail?.(this.chips);
    if (rail) {
      if (bar.parentElement !== rail) rail.append(bar);
      this.placeFeedChips(rail);
    } else {
      if (this.chips!.parentElement !== bar) bar.append(this.chips!);
      if (this.feed && bar.nextElementSibling !== this.feed) this.feed.before(bar);
    }
  },

  placeFeedChips(this: Controller, rail: Element): void {
    let group = rail;
    while (
      group.parentElement &&
      group.parentElement !== this.main &&
      !group.parentElement.matches('div.flex.justify-between')
    )
      group = group.parentElement;
    const row = group.parentElement;
    if (!row || row === this.main) {
      if (this.chips!.parentElement !== this.toolbar) this.toolbar!.append(this.chips!);
      return;
    }
    if (isPhone()) {
      if (this.chips!.nextElementSibling !== group) group.before(this.chips!);
    } else if (group.nextElementSibling !== this.chips) group.after(this.chips!);
  },

  setReplacedSorts(this: Controller, nodes: Iterable<Element>): void {
    const next = new Set<Element>(nodes);
    for (const node of this.replacedSorts || []) {
      if (!next.has(node)) node.removeAttribute(sortReplaced);
    }
    for (const node of next) {
      if (!node.hasAttribute(sortReplaced)) node.setAttribute(sortReplaced, '');
    }
    this.replacedSorts = next;
  },

  setNativeSorts(this: Controller, nodes: Iterable<Element>): void {
    const next = new Set<Element>(nodes);
    for (const node of this.nativeSorts || []) if (!next.has(node)) node.removeAttribute(sortNative);
    for (const node of next) node.setAttribute(sortNative, '');
    this.nativeSorts = next;
  },

  readFeedSorts(this: Controller): void {
    const dropDowns = [...this.main!.querySelectorAll('shreddit-sort-dropdown:not([hidden])')];
    const sort =
      dropDowns.find((node) => node.getAttribute('sort-event') === 'feed-sort-change') ||
      dropDowns.find(
        (node) => !node.hasAttribute('sort-event') && node.getAttribute('header-text') !== 'View'
      );
    const time = dropDowns.find((node) => node.getAttribute('sort-event') === 'feed-time-sort-change');
    const country = dropDowns.find((node) => node.getAttribute('sort-event') === 'feed-country-sort-change');
    const state = dropDowns.find((node) => node.getAttribute('sort-event') === 'feed-state-sort-change');
    // Signed out, the home feed and Popular are the same listing: Reddit's home sort links point at
    // /r/popular/*. Accept that pair so the filter menu offers the native sorts instead of dropping them.
    const sameFeed = (target: ReturnType<typeof route>) =>
      Boolean(
        target?.kind === 'feed' &&
          this.scope &&
          (scopeKey(target) === scopeKey(this.scope) ||
            (target.global &&
              this.scope.global &&
              ((this.scope.surface === 'home' && target.surface === 'popular') ||
                (this.scope.surface === 'popular' && target.surface === 'home'))))
      );
    const read = (
      node: Element | undefined,
      kind: 'sort' | 'time' | 'country' | 'state' = 'sort'
    ): (SortGroup & { node: Element }) | null => {
      if (!node) return null;
      const current = node.querySelector('[slot="selected-item"]')?.textContent.trim() || '';
      const choices = new Map<string, SortChoice>();
      const currentKey =
        kind === 'time'
          ? this.url!.searchParams.get('t')
          : kind === 'country' || kind === 'state'
            ? fold(this.url!.searchParams.get('geo_filter') || 'global')
            : this.scope!.sort;
      for (const link of node.querySelectorAll('a[href],rpl-menu-item[href]')) {
        const hrefNow = link.getAttribute('href');
        const patched = this.links.get(link);
        const href = patched?.applied === hrefNow ? patched!.original : hrefNow;
        const label = (link.getAttribute('aria-label') || link.textContent).trim();
        let url;
        try {
          url = new URL(href!, this.url!);
        } catch {
          continue;
        }
        const target = route(url);
        if (!label || url.origin !== this.url!.origin || !sameFeed(target)) continue;
        const sortKey =
          target!.sort ||
          (target!.surface === 'home' && globalSorts.includes(fold(label)) ? fold(label) : '');
        const key =
          kind === 'time'
            ? url.searchParams.get('t')
            : kind === 'country' || kind === 'state'
              ? fold(url.searchParams.get('geo_filter') || 'global')
              : sortKey;
        if (!key) continue;
        const selected =
          kind === 'country' || kind === 'state'
            ? key === currentKey || fold(label) === fold(current)
            : currentKey
              ? key === currentKey
              : fold(label) === fold(current);
        choices.set(key, {
          key,
          label,
          selected,
          url,
          icon:
            kind === 'time'
              ? 'calendar'
              : kind === 'country' || kind === 'state'
                ? 'browser'
                : feedSortIcons[key] || 'sort'
        });
      }
      if (!choices.size) return null;
      return {
        node,
        current: [...choices.values()].find((choice) => choice.selected)?.label || current,
        choices: [...choices.values()]
      };
    };
    const sorting = read(sort);
    const top = sorting?.choices.find((choice) => choice.key === 'top');
    let range: SortGroup | null = sorting ? read(time, 'time') : null;
    if (!range && top) {
      const current = top.selected ? this.url!.searchParams.get('t') : null;
      const choices = topPeriods.map(([key, label]) => {
        const url = new URL(top.url);
        url.searchParams.set('t', key);
        return { key, label, selected: key === current, url, icon: 'calendar' };
      });
      range = { current: choices.find((choice) => choice.selected)?.label || '', choices };
    }
    const countries = read(country, 'country');
    const states = read(state, 'state');
    this.feedSorts = { sorting, range, country: countries, state: states };
    this.feedView = this.readView();
    this.setReplacedSorts(
      [sorting?.node, range?.node, countries?.node, states?.node, this.feedView?.node].filter(
        Boolean
      ) as Element[]
    );
    this.setNativeSorts(
      [sorting ? null : sort, range ? null : time, countries ? null : country, states ? null : state].filter(
        Boolean
      ) as Element[]
    );
  },

  readView(this: Controller): FeedView | null {
    // Reddit renders the switch as a View dropdown (both choices) or, on some feeds, as a layout switcher that links
    // only to the other layout. Either way the row offers Card and Compact; a choice Reddit didn't render opens the
    // feed with its feedViewType, as Reddit's own links do.
    const node =
      this.main?.querySelector(nativeView + ':not([hidden])') ||
      this.main?.querySelector('shreddit-layout-switcher:not([hidden])');
    if (!node || node.closest('[data-rt-ui],shreddit-feed')) return null;
    const keyOf = (value: string | null | undefined) =>
      /compact/i.test(value || '') ? 'compactView' : /card/i.test(value || '') ? 'cardView' : '';
    const found = new Map<string, ViewChoice>();
    for (const link of node.querySelectorAll<HTMLElement>('a[href],rpl-menu-item[href]')) {
      let key = '';
      try {
        key = keyOf(new URL(link.getAttribute('href')!, location.href).searchParams.get('feedViewType'));
      } catch {}
      const label = (link.querySelector('.text-body-2')?.textContent || link.textContent).trim();
      key ||= keyOf(label);
      if (!key || found.has(key)) continue;
      found.set(key, {
        key,
        link,
        label: label || viewLabels[key],
        selected: Boolean(link.closest('li')?.hasAttribute('rpl-selected')),
        icon: link.querySelector('svg')
      });
    }
    const switcher = node.localName === 'shreddit-layout-switcher';
    let current =
      keyOf(new URL(location.href).searchParams.get('feedViewType')) ||
      [...found.values()].find((choice) => choice.selected)?.key ||
      keyOf((node.getAttribute('button-aria-label') || '').replace(/^View:?/i, '')) ||
      keyOf(node.querySelector('[slot="selected-item"]')?.textContent);
    // A switcher's one link is the layout you'd switch to.
    if (!current && switcher && found.size === 1)
      current = found.has('cardView') ? 'compactView' : 'cardView';
    current ||= 'cardView';
    const choices = Object.keys(viewLabels).map((key) => {
      const choice = found.get(key) || { key, link: null, label: viewLabels[key], icon: null };
      return { ...choice, selected: key === current };
    });
    return { node, choices, current: viewLabels[current] };
  },

  viewIcon(this: Controller, choice: ViewChoice | undefined, size: number): Element {
    const icon = choice?.icon?.cloneNode(true) as Element | undefined;
    if (!icon)
      return (
        env.filters.svgIcon(choice?.key === 'compactView' ? 'compact' : 'card', size) ||
        env.filters.svgIcon('card', size)!
      );
    icon.setAttribute('width', String(size));
    icon.setAttribute('height', String(size));
    return icon;
  },

  chooseView(this: Controller, choice: ViewChoice | undefined): void {
    if (!choice) return;
    this.panel?.close();
    if (choice.link?.isConnected) {
      choice.link.click();
      return;
    }
    if (choice.selected || !choice.key) return;
    const url = new URL(location.href);
    url.searchParams.set('feedViewType', choice.key);
    location.assign(url.href);
  },

  awaitingApi(this: Controller): NonNullable<typeof RTUnapprovedFilter> | null {
    const api = globalThis.RTUnapprovedFilter;
    return this.scope?.surface === 'subreddit' && this.feed && typeof api?.setActive === 'function'
      ? api
      : null;
  },

  watchAwaiting(this: Controller): void {
    const api = this.awaitingApi();
    if (!api) return;
    const name = fold(this.scope!.name);
    if (this.awaitingFor === name) return;
    this.awaitingFor = name;
    this.awaitingOff?.();
    this.awaitingOff = api.onChange?.((state) => {
      if (fold(state?.subreddit || '') !== this.awaitingFor) return;
      this.awaitingState = { ...this.awaitingState, ...state };
      this.updateToolbar();
    });
    this.awaitingState = { subreddit: name, active: api.active?.() === true };
    Promise.resolve(api.availability?.(this.scope!.name)).then(
      (answer) => {
        if (this.awaitingFor !== name || !answer) return;
        this.awaitingState = { ...this.awaitingState, ...answer, active: api.active?.() === true };
        this.updateToolbar();
      },
      () => {}
    );
  },

  awaitingOption(this: Controller): AwaitingOption | null {
    const api = this.awaitingApi(),
      state = this.awaitingState;
    if (!api || !state || fold(state.subreddit || '') !== fold(this.scope!.name)) return null;
    if (!state.available && state.reason !== 'archive-off') return null;
    const active = api.active?.() === true;
    return {
      active,
      disabled: !state.available,
      note: !state.available
        ? 'Needs Use the archive (Reddit Tweaks › Arctic Shift Archive)'
        : state.source === 'modqueue'
          ? 'From your mod queue'
          : 'Held for review, from Arctic Shift (last 7 days)',
      toggle: () => {
        if (state.available)
          Promise.resolve(api.setActive(!active)).then(
            () => this.updateToolbar(),
            () => {}
          );
      }
    };
  },

  chooseFeedSort(this: Controller, choice: SortChoice): void {
    const url = new URL(choice.url);
    const carry = this.scope?.global
      ? ['rt_type', subParam, hideParam, 'geo_filter', 'feedViewType', 't']
      : this.scope?.owner
        ? ['rt_type', nsfwParam, 'f', subParam, hideParam, 'geo_filter', 'feedViewType', 't']
        : ['rt_type', nsfwParam, 'f', 'geo_filter', 'feedViewType', 't'];
    for (const name of carry) {
      const value = this.url!.searchParams.get(name);
      // A choice's own destination (Top's t, a country or state's geo_filter) wins over the old value.
      if (value && (!['t', 'geo_filter'].includes(name) || !url.searchParams.has(name)))
        url.searchParams.set(name, value);
    }
    this.go(url);
  }
};
