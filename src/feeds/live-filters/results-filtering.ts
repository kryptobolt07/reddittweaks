import type { Controller } from './controller';
import {
  feedPagerSelector,
  feedUnits,
  hidden,
  mediaTypes,
  mediaUnits,
  nonPostModules,
  paused,
  releasedAttr,
  resultsSelector,
  scopedElements
} from './helpers';
import { fold } from '../feed-routes';
import {
  archiveNodeKey,
  cardCommunity,
  cardFlair,
  cardTimestamp,
  externalVideo,
  mediaType,
  nsfwCard
} from '../feed-card-facts';
import { searchUrl } from '../feed-url-filters';
import { env } from './env';

export const resultsFilteringMethods = {
  clearPager(this: Controller): void {
    clearTimeout(this.loadingTimer);
    this.loadingTimer = 0;
    this.paging?.pager?.removeAttribute(paused);
    this.paging = null;
    this.pausedAt = 0;
  },

  resumeWhenScrolled(this: Controller): void {
    const paging = this.paging;
    if (!paging?.pager?.hasAttribute(paused)) return;
    if (this.pausedAt && performance.now() - this.pausedAt < 400) return;
    paging.emptyPages = 0;
    paging.stalled = false;
    this.pausedAt = 0;
    this.filterResults();
  },

  filterResults(this: Controller, roots?: Set<Element>, removed: Set<Element> = new Set<Element>()): void {
    // Feed controls start before the isolated-world post model. Upgrade on
    // the next pass once it loads, including cards already parked at startup.
    const WeakElementMap = globalThis.RTPostModel?.WeakElementMap;
    if (this.parked instanceof Map && WeakElementMap) {
      const parked = new WeakElementMap();
      for (const [unit, entry] of this.parked) parked.set(unit, entry);
      this.parked = parked;
    }
    const WeakElementSet = globalThis.RTPostModel?.WeakElementSet;
    if (this.hidden instanceof Set && WeakElementSet) {
      this.hidden = new WeakElementSet(this.hidden);
      this.detachedHidden = new WeakElementSet(this.detachedHidden);
    }
    const types = this.selectedTypes();
    const nsfw = this.feed && this.activeNsfw();
    const flair = this.feed && this.scope!.owner && fold(this.activeFlair());
    const community = this.communityState();
    const subs = community.names.length
      ? { hide: community.mode === 'hide', names: new Set(community.names.map(fold)) }
      : null;
    const active = Boolean(types.length || nsfw || flair || subs);
    this.watchFeedFacts(this.feed && active ? this.feed : null);
    this.pagerPacer?.sync();
    const parkKey = this.feed && active ? JSON.stringify([types, Boolean(nsfw), flair, community]) : '';
    if (this.feedReload) {
      if (this.feedReload.feed === this.feed && this.feedReload.sentinel.isConnected) {
        this.parkKey = parkKey;
        return;
      }
      this.clearFeedReload();
    }
    const sameFilters = parkKey === this.parkKey;
    const hasReleasedDom =
      !roots && Boolean(this.feed?.isConnected && this.feed.querySelector('[' + releasedAttr + ']'));
    // Some cards were let go: only a fresh feed can show them under the new (or cleared) filters already in the address.
    if (
      this.feed?.isConnected &&
      (this.releasedCount || hasReleasedDom) &&
      (!active || (!sameFilters && this.parkKey))
    ) {
      this.releasedCount = 0;
      this.releasedCommunities.clear();
      this.reloadFeed(parkKey);
      return;
    }
    if (!sameFilters) {
      this.restoreParked();
      this.clearArchiveContinuation();
      this.parkKey = parkKey;
    }
    const source = this.feed ? this.url!.pathname + '\n' + (this.feed.getAttribute('reload-url') || '') : '';
    if (this.feed && this.feedPagination?.source !== source) {
      this.feedPagination = { source, pager: null, seenIds: new Set(), oldestSec: Infinity, newestSec: 0 };
    }
    const recordCard = (card: Element | null | undefined) => {
      const fp = this.feedPagination;
      if (!fp || !card) return;
      const id = archiveNodeKey(card);
      if (id && fp.seenIds.size < 5000) fp.seenIds.add(id);
      const sec = cardTimestamp(card);
      if (sec != null) {
        if (sec < fp.oldestSec) fp.oldestSec = sec;
        if (sec > fp.newestSec) fp.newestSec = sec;
      }
    };
    const period = this.feed ? '' : this.url!.searchParams.get('t');
    const date = period && env.filters.dateRange({ date: { preset: period === 'day' ? '24h' : period } });
    const next = new Set<Element>();
    let matching = roots ? this.feedCounts!.matching : 0;
    let evaluatedPosts = roots ? this.feedCounts!.evaluatedPosts : 0;
    const affectedHidden = new Set<Element>();
    if (roots) {
      const touched = new Set<Element>();
      for (const changed of [roots, removed]) {
        for (const unit of scopedElements(this.feed!, feedUnits + ',[' + releasedAttr + ']', changed))
          touched.add(unit);
        for (const node of scopedElements(this.feed!, '[' + hidden + ']', changed)) affectedHidden.add(node);
      }
      for (const unit of touched) {
        const tally = this.feedTally.get(unit);
        if (!tally) continue;
        this.feedTally.delete(unit);
        evaluatedPosts -= tally.evaluated;
        matching -= tally.matching;
        if (tally.released) this.releasedCount--;
        const separator = unit.nextElementSibling;
        if (separator?.tagName === 'HR' && this.hidden.has(separator)) affectedHidden.add(separator);
      }
    } else {
      this.feedTally = new WeakMap();
      this.releasedCount = 0;
    }
    const countUnit = (unit: Element, match = false, released = false) => {
      let tally = this.feedTally.get(unit);
      if (!tally) this.feedTally.set(unit, (tally = { evaluated: 0, matching: 0, released: false }));
      tally.evaluated++;
      evaluatedPosts++;
      if (match) {
        tally.matching++;
        matching++;
      }
      if (released && !tally.released) {
        tally.released = true;
        this.releasedCount++;
      }
    };
    if (this.feed && active) {
      const wanted = new Set(types);
      const candidates: Array<[Element, Element]> = [];
      const hide = (unit: Element) => {
        next.add(unit);
        if (unit.nextElementSibling?.tagName === 'HR') next.add(unit.nextElementSibling);
      };
      for (const card of scopedElements(this.feed, 'shreddit-post', roots)) {
        const unit = card.closest('article') || card;
        const parent = unit.parentElement;
        if (parent !== this.feed && !parent?.matches('faceplate-batch,faceplate-partial')) continue;
        if (card.parentElement?.closest('shreddit-post,shreddit-ad-post')) continue;
        const replaced = this.parked.get(unit);
        if (replaced) {
          replaced.marker.remove();
          if (this.parked.delete(unit)) this.parkedCount--;
        }
        recordCard(card);
        const flairNode = flair && card.querySelector('[slot="post-flair"]');
        // Truthiness of the facts decides; the value is not always a strict boolean.
        let matches = ((!nsfw || nsfwCard(card)) &&
          (!flair || (flairNode && fold(cardFlair(flairNode)) === flair))) as boolean;
        if (matches && subs) matches = subs.names.has(fold(cardCommunity(card))) !== subs.hide;
        if (matches && wanted.size) {
          const type = env.filters.inferType(card);
          matches = wanted.has(type) || (wanted.has('video') && type === 'embed' && externalVideo(card));
        }
        countUnit(unit, matches);
        if (!matches) {
          hide(unit);
          if (unit.localName === 'article' && card.hasAttribute('post-type')) candidates.push([unit, card]);
        }
      }
      // Promoted units and in-feed community recommendations are not posts of the chosen filter;
      // hiding non-matching posts around them otherwise pulls ads and "Suggested communities" to the top.
      for (const mod of scopedElements(this.feed, nonPostModules, roots)) {
        let unit: Element = mod.closest('article') || mod;
        while (
          unit.parentElement &&
          unit.parentElement !== this.feed &&
          !unit.parentElement.matches('faceplate-batch,faceplate-partial')
        ) {
          unit = unit.parentElement;
        }
        const parent: Element | null = unit.parentElement;
        if (parent !== this.feed && !parent?.matches('faceplate-batch,faceplate-partial')) continue;
        if (unit.matches('faceplate-partial[slot="load-after"]') || unit.querySelector('shreddit-post'))
          continue;
        hide(unit);
      }
      for (const [unit, { card, marker }] of this.parked) {
        if (!unit.contains(marker)) {
          if (this.parked.delete(unit)) this.parkedCount--;
        } else if (this.feed.contains(unit) && !this.feedTally.has(unit)) {
          countUnit(unit);
          recordCard(card);
          hide(unit);
        }
      }
      for (const unit of scopedElements(this.feed, '[' + releasedAttr + ']', roots)) {
        if (!unit.querySelector('shreddit-post,shreddit-ad-post')) {
          countUnit(unit, false, true);
          hide(unit);
        } else unit.removeAttribute(releasedAttr);
      }
      this.parkHiddenCards(candidates);
    }
    if (this.isMedia() && types.length) {
      const wanted = new Set(types);
      for (const unit of this.main!.querySelectorAll(mediaUnits)) {
        evaluatedPosts++;
        if (wanted.has(mediaType(unit))) matching++;
        else next.add(unit);
      }
    }
    if (date && !this.isMedia())
      for (const unit of this.main!.querySelectorAll(resultsSelector)) {
        evaluatedPosts++;
        // New and some other sorts may ignore t on Reddit's server.
        const time = unit.querySelector('faceplate-timeago[ts],time[datetime]');
        const seconds = Date.parse(time?.getAttribute('ts') || time?.getAttribute('datetime') || '') / 1000;
        if (seconds >= date.after) matching++;
        else next.add(unit);
      }
    // A batch Reddit swapped out keeps its hidden cards hidden while the filters are the same, so it comes back right.
    if (!roots && sameFilters && active) {
      let kept = 0;
      for (const node of this.hidden)
        if (!node.isConnected && !next.has(node) && kept++ < 2000) next.add(node);
    }
    if (roots) {
      const shown = [];
      for (const node of next) {
        if (!this.hidden.has(node) || !node.hasAttribute(hidden)) node.setAttribute(hidden, '');
        this.hidden.add(node);
        this.detachedHidden.delete(node);
      }
      for (const node of affectedHidden) {
        if (next.has(node)) continue;
        if (!node.isConnected && this.hidden.has(node)) {
          this.detachedHidden.add(node);
          if (this.detachedHidden.size > 2000) {
            const oldest = this.detachedHidden.values().next().value;
            if (oldest) {
              this.detachedHidden.delete(oldest);
              this.hidden.delete(oldest);
              shown.push(oldest);
            }
          }
        } else {
          this.hidden.delete(node);
          this.detachedHidden.delete(node);
          shown.push(node);
        }
      }
      if (shown.length) this.reveal(shown);
    } else {
      this.detachedHidden.clear();
      // biome-ignore format: keep single-line JS output identical to 6d3636e
      this.detachedHidden = new ((WeakElementSet || Set) as SetConstructor)([...next].filter((node) => !node.isConnected));
      const shown = [];
      for (const node of this.hidden) if (!next.has(node)) shown.push(node);
      for (const node of next) if (!this.hidden.has(node)) node.setAttribute(hidden, '');
      this.hidden.clear();
      this.hidden = WeakElementSet ? new WeakElementSet(next) : next;
      // A reveal already under way keeps going on its own; cards hidden again meanwhile are skipped.
      if (shown.length) this.reveal(shown);
    }
    this.feedCounts = this.feed && active ? { matching, evaluatedPosts } : null;

    const checkedCount = this.feed
      ? Math.max(evaluatedPosts, this.feedPagination?.seenIds.size || 0)
      : evaluatedPosts;
    const previousPager = this.feedPagination?.pager;
    let feedPager = null;
    if (this.feed) {
      const pagerMoved =
        previousPager &&
        (!this.feed.contains(previousPager) || [...removed].some((root) => root.contains(previousPager)));
      if (!roots || pagerMoved) feedPager = [...this.feed.querySelectorAll(feedPagerSelector)].at(-1);
      else {
        if (this.feed.contains(previousPager!)) feedPager = previousPager;
        for (const pager of scopedElements(this.feed, feedPagerSelector, roots)) {
          if (!feedPager || feedPager.compareDocumentPosition(pager) & 4) feedPager = pager;
        }
      }
    }
    const reachedEnd = this.syncFeedEnd(feedPager, active, matching, evaluatedPosts, checkedCount);
    const pager = this.feed
      ? feedPager
      : [...this.main!.querySelectorAll('faceplate-partial[loading="lazy"][src*="/search/"]')].at(-1);
    const needsMore = (active || date) && !matching && (evaluatedPosts > 0 || Boolean(pager));
    if (!needsMore || reachedEnd) {
      this.clearPager();
      this.note?.remove();
      return;
    }
    // When all cards collapse, the next native loader can stay in view and
    // request many pages without a scroll. Pause after two empty continuations.
    const key = this.url!.href;
    const previous = this.paging;
    let emptyPages = previous?.key === key ? previous.emptyPages : 0;
    if (previous?.pager && previous.pager !== pager) {
      previous.pager.removeAttribute(paused);
      if (previous.key === key) emptyPages++;
    }
    const pagerChanged = previous?.pager !== pager || previous?.key !== key;
    const waiting = Boolean(pager && emptyPages >= 2);
    const stalled = Boolean(pager && !waiting && !pagerChanged && previous?.stalled);
    this.paging = { key, pager, emptyPages, stalled };
    if (pager && !waiting && !stalled) {
      if (!this.loadingTimer || pagerChanged) {
        clearTimeout(this.loadingTimer);
        this.loadingTimer = setTimeout(() => {
          this.loadingTimer = 0;
          if (
            this.dead ||
            this.paging?.pager !== pager ||
            this.paging?.key !== key ||
            pager.hasAttribute(paused)
          )
            return;
          this.paging.stalled = true;
          this.filterResults();
        }, 12000);
      }
    } else {
      clearTimeout(this.loadingTimer);
      this.loadingTimer = 0;
    }
    if (waiting && !pager!.hasAttribute(paused)) this.pausedAt = performance.now();
    if (!waiting) this.pausedAt = 0;
    pager?.toggleAttribute(paused, waiting);
    const mode = !pager ? 'empty' : waiting || stalled ? 'paused' : 'loading';
    this.updateNote({
      mode,
      checkedCount,
      stalled,
      isDate: Boolean(date && !this.isMedia()),
      hasNativeLoader: Boolean(pager?.querySelector('shreddit-feed-page-loading'))
    });
  },

  isNewSort(this: Controller): boolean {
    return (
      this.scope?.sort === 'new' ||
      Boolean(this.feedSorts?.sorting?.choices?.find((choice) => choice.selected && choice.key === 'new'))
    );
  },

  currentViewType(this: Controller): string {
    return this.feedView?.choices?.find((choice) => choice.selected)?.key || 'cardView';
  },

  olderSearchUrl(this: Controller): URL {
    const url = new URL(searchUrl(this.url!, this.scope!.name));
    url.searchParams.set('t', 'all');
    const types = this.selectedTypes();
    if (types.length && types.every((type) => mediaTypes.has(type))) {
      url.searchParams.set('type', 'media');
      url.searchParams.set('rt_type', types.join(','));
    }
    return url;
  }
};
