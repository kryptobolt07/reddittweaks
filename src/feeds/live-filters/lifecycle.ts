import type { Controller } from './controller';
import {
  historyEntry,
  isArchiveActive,
  make,
  menuLabel,
  releasedAttr,
  returnInputs,
  signedOut,
  sortBoot
} from './helpers';
import { inspectFeedMeta, inspectReloadUrl, inspectSortBar, route, scopeKey } from '../feed-routes';
import type { FeedScope } from '../feed-routes';
import { env } from './env';

export const lifecycleMethods = {
  setEnabled(this: Controller, enabled: boolean): void {
    if (this.enabled === enabled && !this.waitingForSettings) return;
    this.waitingForSettings = false;
    this.enabled = enabled;
    if (!enabled) {
      const feed = this.feed;
      const hadReleased = Boolean(
        feed?.isConnected && (this.releasedCount || feed.querySelector('[' + releasedAttr + ']'))
      );
      this.positions.clear();
      document.documentElement?.removeAttribute('data-rt-unapproved-menu');
      globalThis.RTUnapprovedFilter?.useMenu?.(false);
      this.refresh();
      if (hadReleased && feed!.isConnected && feed!.getAttribute('reload-url')) {
        feed!.dispatchEvent(new Event('component-reload'));
      }
      return;
    }
    this.refresh();
  },

  setArchiveEnabled(this: Controller, enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.archiveEnabled === next) return;
    this.archiveEnabled = next;
    if (!next) this.clearArchiveContinuation();
    if (this.feed?.isConnected) this.refresh();
  },

  pacingActive(this: Controller): boolean {
    const scope = this.feed || this.main;
    if (!this.enabled || !scope?.isConnected) return false;
    return this.filtering() || Boolean(!this.feed && this.url?.searchParams.get('t'));
  },

  notePageArrival(this: Controller, records: MutationRecord[]): void {
    if (!env.filters?.createPagerPacer) return;
    this.pagerPacer ||= env.filters.createPagerPacer({
      scope: () => this.feed || this.main,
      active: () => this.pacingActive()
    });
    const seen = (this.seenPages ||= new WeakSet());
    let arrived = false;
    for (const record of records)
      for (const node of record.addedNodes as NodeListOf<Element>) {
        if (
          node.nodeType !== 1 ||
          seen.has(node) ||
          node.closest?.('[data-rt-ui]') ||
          !node.matches(
            'faceplate-batch,faceplate-partial[slot="load-after"],faceplate-partial[loading="lazy"][src*="/search/"]'
          )
        )
          continue;
        seen.add(node);
        if (record.removedNodes.length !== 1) arrived = true;
      }
    if (arrived) this.pagerPacer.page();
  },

  filtering(this: Controller): boolean {
    return Boolean(
      this.selectedTypes().length ||
        this.activeNsfw() ||
        (this.scope?.owner && this.activeFlair()) ||
        this.communityState().names.length
    );
  },

  clear(this: Controller): void {
    this.leaving = null;
    this.clearFeedReload();
    this.panel?.close();
    // Awaiting approval lives in this menu only while it is mounted on a community.
    const root = globalThis.document?.documentElement;
    if (root?.hasAttribute('data-rt-unapproved-menu')) {
      root.removeAttribute('data-rt-unapproved-menu');
      globalThis.RTUnapprovedFilter?.useMenu?.(false);
      this.awaitingFor = '';
    }
    env.filters.releaseRail?.(this.chips);
    this.toolbar?.remove();
    this.chips?.remove();
    this.note?.remove();
    this.endNote?.remove();
    this.clearArchiveContinuation();
    this.feedPagination = null;
    this.feedCounts = null;
    this.feedTally = new WeakMap();
    this.watchFeedFacts(null);
    (this.feed || this.main)?.removeAttribute('data-rt-filter-paced');
    this.toolbar =
      this.options =
      this.chips =
      this.note =
      this.endNote =
      this.feed =
      this.main =
      this.scope =
        null;
    this.clearHidden();
    this.setReplacedSorts([]);
    this.setNativeSorts([]);
    this.feedSorts = null;
    this.clearPager();
    this.restoreLinks();
  },

  refresh(this: Controller): void {
    const url = new URL(location.href);
    if (!this.enabled || (this.returnEntry && this.returnEntry !== historyEntry())) this.finishReturn();
    const current = route(url);
    this.observePage(
      Boolean((this.enabled || this.waitingForSettings) && (current || this.departure || this.leaving))
    );
    const archive = Boolean(current && isArchiveActive());
    const boot = Boolean((this.enabled || this.waitingForSettings) && current?.kind === 'feed' && !archive);
    // While the outgoing feed is still on screen, Reddit may re-render its sort and View switches for the new
    // address; the boot rule keeps them hidden next to the held Sort & filter until the feed leaves.
    if (this.holdDeparture(url) || (this.enabled && this.stillLeaving(current))) {
      document.documentElement?.toggleAttribute(sortBoot, boot || Boolean(this.toolbar?.isConnected));
      return;
    }
    // A page without this menu is still on screen: the menu must not appear on it, nor hide its sort, on the way out.
    const mounted = Boolean(
      this.toolbar?.isConnected &&
        this.scope &&
        current &&
        this.scope.kind === current.kind &&
        scopeKey(this.scope) === scopeKey(current)
    );
    if (
      this.enabled &&
      current &&
      !mounted &&
      globalThis.RTPageArrival?.leaving((this.arrivalAgain ||= () => this.schedule()))
    ) {
      this.clear();
      document.documentElement?.removeAttribute(sortBoot);
      return;
    }
    document.documentElement?.toggleAttribute(sortBoot, boot);
    if (!current) this.observePage(false);
    // False when disabled; the checks below treat it like no scope.
    const scope = (this.enabled && current) as FeedScope | null;
    const main = document.querySelector('main');
    // False off a feed; every use below tests it for truth.
    const feed = (scope?.kind === 'feed' && main?.querySelector('shreddit-feed')) as Element | null;
    const tabs = (scope?.kind === 'search' &&
      document.querySelector('#search-results-page-tabgroup')) as Element | null;
    const search =
      scope?.kind === 'search' &&
      (tabs ||
        main?.querySelector(
          '[slot="filters"],search-media-feed,[data-testid="search-sdui-post"],[data-testid="search-error-message"]'
        ));
    if (!scope || !main || (!feed && !search) || main.closest('[data-rt-ui]') || archive) {
      this.clear();
      return;
    }
    // Native SPA changes the URL before replacing its outgoing feed.
    if (feed) {
      const reloadVerdict = inspectReloadUrl(
        feed.getAttribute('reload-url'),
        scope,
        location.href,
        signedOut
      );
      if (reloadVerdict === 'mismatch') {
        this.giveUp();
        return;
      }
      const metaVerdict = inspectFeedMeta(feed, scope, signedOut);
      if (metaVerdict === 'mismatch') {
        this.giveUp();
        return;
      }
      const confirmed = reloadVerdict === 'match' || metaVerdict === 'match';
      const previousOwner = this.feedOwners.get(feed);
      if (!confirmed) {
        if (previousOwner && previousOwner !== scopeKey(scope)) {
          this.giveUp();
          return;
        }
        if (inspectSortBar(main, scope, url, this.links) === 'mismatch') {
          this.giveUp();
          return;
        }
      }
      this.feedOwners.set(feed, scopeKey(scope));
    }
    if (
      this.main !== main ||
      this.feed !== feed ||
      this.scope?.kind !== scope.kind ||
      scopeKey(this.scope) !== scopeKey(scope)
    ) {
      this.clear();
      this.main = main;
      this.feed = feed;
      this.scope = scope;
    }
    this.url = url;
    if (!this.toolbar?.isConnected) {
      this.panel?.close();
      this.mount(tabs);
    }
    this.collectFlairs();
    if (this.feed) this.placeFeedControls();
    else this.placeSearchControls(tabs);
    this.filterResults();
    this.restoreAfterBack();
    this.updateToolbar();
    this.updateLinks();
    if (!this.feed) this.prepareBrowseHeader();
  },

  mount(this: Controller, tabs: Element | null): void {
    // A rail left beside Reddit's controls when Reddit re-rendered them goes with the old toolbar.
    env.filters.releaseRail?.(this.chips);
    this.chips?.remove();
    this.endNote?.remove();
    const bar = (this.toolbar = make('div', 'rt-community-controls'));
    bar.dataset.rtUi = 'community-filters';
    this.chips = make('div', 'rt-community-chips rt-filter-chips');
    this.chips.dataset.rtUi = 'community-chips';
    if (this.feed) {
      // Same name as the profile's menu, which this toolbar mirrors (docs/feed-controls-ux-plan.md, 1).
      const options = (this.options = make(
        'button',
        'rt-search-inline-filter rt-community-button',
        menuLabel
      ));
      options.type = 'button';
      options.dataset.rtFeedTrigger = '';
      options.dataset.rtCommunityOptions = '';
      options.setAttribute('aria-haspopup', 'true');
      options.setAttribute('aria-expanded', 'false');
      options.append(env.filters.svgIcon('caret-down', 16)!);
      options.prepend(env.filters.svgIcon('filter', 16)!);
      options.addEventListener('click', () => this.open());
      bar.append(options, this.chips);
      if (this.scope!.surface === 'subreddit') {
        document.documentElement?.setAttribute('data-rt-unapproved-menu', '');
        globalThis.RTUnapprovedFilter?.useMenu?.(true);
        this.watchAwaiting();
        if (!globalThis.RTUnapprovedFilter)
          document.addEventListener(
            'rt-unapproved-ready',
            () => {
              this.awaitingFor = '';
              this.watchAwaiting();
            },
            { once: true }
          );
      }
      this.placeFeedControls();
      return;
    }
    this.searchButtons = new Map();
    for (const [key, title] of [
      ['sort', 'Sort'],
      ['date', 'Date'],
      ['flair', 'Flair'],
      ['media', 'Media type']
    ]) {
      const button = make('button', 'rt-search-inline-filter');
      button.type = 'button';
      button.dataset.rtCommunitySearch = key;
      button.setAttribute('aria-haspopup', 'true');
      button.setAttribute('aria-expanded', 'false');
      const text = make('span', '', title);
      button.append(text, env.filters.svgIcon('caret-down', 16)!);
      button.addEventListener('click', () => this.openSearchMenu(button, key, title));
      this.searchButtons.set(key, { button, text, title });
      bar.append(button);
    }
    bar.append(this.chips);
    this.placeSearchControls(tabs);
  },

  destroy(this: Controller): void {
    if (this.dead) return;
    this.dead = true;
    this.finishReturn();
    this.releaseDeparture();
    this.clear();
    this.awaitingOff?.();
    document.documentElement?.removeAttribute(sortBoot);
    document.documentElement?.removeAttribute('data-rt-unapproved-menu');
    this.observePage(false);
    this.pagerPacer?.destroy();
    window.removeEventListener('popstate', this.onHistory);
    window.navigation?.removeEventListener('navigate', this.onNavigate);
    document.removeEventListener('rt-leaving-page', this.onLeaving);
    window.navigation?.removeEventListener('currententrychange', this.onEntry);
    for (const type of returnInputs) window.removeEventListener(type, this.onReturnInput, true);
    document.removeEventListener('reddit:route', this.onRoute);
    document.removeEventListener('click', this.onPostClick, true);
    document.removeEventListener('keydown', this.onKeys, true);
    document.removeEventListener('focusin', this.onFocus, true);
    window.removeEventListener('scroll', this.onScroll);
    this.phoneLayout?.removeEventListener?.('change', this.onRoute);
  }
};
