import type { Controller } from './controller';
import type { LiveGlobals } from './types';
import { cardCommunity, filterFacts, postFactAttributes } from '../feed-card-facts';
import { watchDocumentChildren } from '../../core/document-observer';
import {
  archiveRootAttrs,
  cancelFrame,
  feedBatches,
  feedCards,
  feedPagerSelector,
  feedUnits,
  hidden,
  isArchiveNode,
  maxReleasedCommunities,
  nextFrame,
  parkAfter,
  parkLimit,
  postId,
  releasedAttr,
  revealNow,
  revealPerFrame,
  scopedElements
} from './helpers';
import { fold, route } from '../feed-routes';
import { env } from './env';

export const parkingMethods = {
  watchFeedFacts(this: Controller, feed: Element | null): void {
    if (feed === this.factFeed) return;
    this.factObserver.disconnect();
    this.factFeed = feed;
    if (feed)
      this.factObserver.observe(feed, {
        subtree: true,
        attributes: true,
        attributeFilter: postFactAttributes,
        characterData: true
      });
  },

  observePage(this: Controller, active: boolean): void {
    if (active) {
      this.stopPageObservation ||= watchDocumentChildren(this.onPageMutations);
      if (!this.rootObserver && document.documentElement) {
        this.rootObserver = new MutationObserver(() => this.schedule());
        this.rootObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: archiveRootAttrs
        });
      }
    } else {
      this.stopPageObservation?.();
      this.stopPageObservation = undefined;
      this.rootObserver?.disconnect();
      this.rootObserver = undefined;
    }
  },

  onMutations(this: Controller, records: MutationRecord[]): void {
    if ((!this.enabled && !this.waitingForSettings) || (!this.scope && !route())) return;
    this.notePageArrival(records);
    if (
      this.departure?.opened &&
      !this.departure.feed.isConnected &&
      postId(location.pathname) === this.departure.id
    ) {
      this.releaseDeparture();
      this.refresh();
      return;
    }
    const feed = this.feed,
      roots = new Set<Element>(),
      removed = new Set<Element>();
    let relevant = false,
      urgent = false;
    let local = Boolean(
      this.feedCounts &&
        !this.queued &&
        !this.returnEntry &&
        !this.departure &&
        !this.feedReload &&
        feed?.isConnected &&
        this.toolbar?.isConnected &&
        this.url?.href === location.href &&
        this.filtering()
    );
    for (const record of records) {
      const target = (
        record.target.nodeType === 1 ? record.target : record.target.parentElement
      ) as Element | null;
      if (
        !target ||
        this.isParkingMutation(record) ||
        (globalThis as LiveGlobals).RTPostMenuDOM?.isMenuMutation(record) ||
        target.closest('[data-rt-ui]')
      )
        continue;
      const card = target.closest(feedCards);
      const unit = target.closest('article') || card;
      if (record.type !== 'childList') {
        if (record.type === 'characterData' && !target.closest('[slot="post-flair"]')) continue;
        if (
          record.attributeName === 'href' &&
          this.links.get(target)?.applied === target.getAttribute('href')
        )
          continue;
        if (['src', 'data-src'].includes(record.attributeName!) && !target.matches('iframe')) continue;
        if (!card || !feed?.contains(unit)) continue;
        relevant = true;
        if (local) roots.add(unit!);
        continue;
      }

      const changed = ([...record.addedNodes, ...record.removedNodes] as Element[]).filter(
        (node) => node.nodeType === 1 && (!node.matches('[data-rt-ui]') || isArchiveNode(node))
      );
      const textFact = target.closest('[slot="post-flair"]');
      if (!changed.length && !textFact) continue;
      const inCard =
        card && !changed.some((node) => node.matches(feedUnits) || node.querySelector(feedCards));
      if (
        inCard &&
        !target.closest(filterFacts) &&
        !changed.some((node) => node.matches(filterFacts) || node.querySelector(filterFacts))
      )
        continue;
      relevant = true;
      if (!inCard) urgent = true;
      if (!local) continue;

      if (!feed!.contains(target)) {
        local = false;
        continue;
      }
      if (unit) roots.add(unit);
      else if (target === feed || target.matches(feedBatches)) {
        for (const node of record.addedNodes as NodeListOf<Element>) {
          if (node.nodeType !== 1 || node.matches('[data-rt-ui]')) continue;
          roots.add(node);
          if (node.matches('hr') && node.previousElementSibling) roots.add(node.previousElementSibling);
        }
        const sibling = record.nextSibling as Element | null;
        const separator = sibling?.nodeType === 1 ? sibling : sibling?.nextElementSibling;
        if (separator?.tagName === 'HR') {
          roots.add(separator);
          if (separator.previousElementSibling) roots.add(separator.previousElementSibling);
        }
      } else if (!target.matches(feedPagerSelector)) {
        local = false;
      }
      for (const node of record.removedNodes as NodeListOf<Element>) {
        if (node.nodeType === 1 && !node.matches('[data-rt-ui]')) removed.add(node);
      }
    }
    if (!relevant) return;
    if (!local || roots.size + removed.size > 128) {
      this.schedule(urgent);
      return;
    }

    for (const root of roots) {
      if (!feed!.contains(root)) {
        roots.delete(root);
        continue;
      }
      for (let parent = root.parentElement; parent && parent !== feed; parent = parent.parentElement) {
        if (roots.has(parent)) {
          roots.delete(root);
          break;
        }
      }
    }
    for (const link of scopedElements(feed!, 'a', removed)) {
      if (!feed!.contains(link)) this.restoreLink(link);
    }
    this.collectFlairs(roots);
    this.filterResults(roots, removed);
    this.updateToolbar();
    this.updateLinks(roots);
  },

  schedule(this: Controller, urgent = true): void {
    if (this.dead) return;
    // A frame-deferred pass is promoted when something urgent arrives meanwhile.
    if (this.queued && !(urgent && this.queuedFrame)) return;
    this.queued = true;
    const run = () => {
      this.queued = false;
      if (!this.dead) this.refresh();
    };
    // Feed and route changes run in this microtask, before the frame (docs/feed-controls-ux-plan.md, F1-F3). Churn
    // inside cards that are already there (players, hover cards) waits for the next frame: it changes nothing a pass
    // decides, and each pass reads every card in the feed. A hidden tab runs no frames.
    if (
      !urgent &&
      (globalThis.requestAnimationFrame as typeof requestAnimationFrame | undefined) &&
      document.visibilityState !== 'hidden'
    ) {
      this.queuedFrame = true;
      requestAnimationFrame(() => {
        if (this.queuedFrame) {
          this.queuedFrame = false;
          run();
        }
      });
    } else {
      this.queuedFrame = false;
      queueMicrotask(run);
    }
  },

  clearHidden(this: Controller): void {
    this.restoreParked();
    for (const node of this.hidden) node.removeAttribute(hidden);
    this.hidden.clear();
    this.detachedHidden.clear();
    this.flushReveal();
  },

  reveal(this: Controller, nodes: Iterable<Element>): void {
    const queue = (this.revealQueue || []).filter((node) => !this.hidden.has(node));
    queue.push(...nodes);
    this.revealQueue = null;
    if (this.revealFrame) cancelFrame(this.revealFrame);
    this.revealFrame = 0;
    if (queue.length <= revealNow) {
      for (const node of queue) node.removeAttribute(hidden);
      return;
    }
    const ordered = [];
    for (const node of queue) {
      // Detached (a batch Reddit keeps for later) costs no layout.
      if (!node.isConnected) {
        node.removeAttribute(hidden);
        continue;
      }
      ordered.push(node);
    }
    ordered.sort((a, b) =>
      a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
    for (const node of ordered.splice(0, revealNow)) node.removeAttribute(hidden);
    if (!ordered.length) return;
    this.revealQueue = ordered;
    const step = () => {
      this.revealFrame = 0;
      const list = this.revealQueue;
      if (!list?.length || this.dead) {
        this.revealQueue = null;
        return;
      }
      for (const node of list.splice(0, revealPerFrame))
        if (!this.hidden.has(node)) node.removeAttribute(hidden);
      if (list.length) this.revealFrame = nextFrame(step);
      else this.revealQueue = null;
    };
    this.revealFrame = nextFrame(step);
  },

  flushReveal(this: Controller): void {
    if (this.revealFrame) cancelFrame(this.revealFrame);
    this.revealFrame = 0;
    for (const node of this.revealQueue || []) if (!this.hidden.has(node)) node.removeAttribute(hidden);
    this.revealQueue = null;
  },

  isParkingMutation(this: Controller, { addedNodes, removedNodes }: MutationRecord): boolean {
    if (addedNodes.length !== 1 || removedNodes.length !== 1) return false;
    return this.parkMarkers.has(addedNodes[0]) || this.parkMarkers.has(removedNodes[0]);
  },

  clearFeedReload(this: Controller): void {
    const state = this.feedReload;
    if (!state) return;
    clearTimeout(state.checkTimer);
    clearTimeout(state.safetyTimer);
    if (state.sentinel?.isConnected) state.sentinel.remove();
    this.feedReload = null;
  },

  hardReloadFeed(this: Controller): void {
    location.reload();
  },

  reloadFeed(this: Controller, nextParkKey = ''): void {
    this.clearFeedReload();
    this.flushReveal();
    this.parked.clear();
    this.parkedCount = 0;
    this.releasedCount = 0;
    this.releasedCommunities.clear();
    this.hidden.clear();
    this.detachedHidden.clear();
    this.clearPager();
    this.clearArchiveContinuation();
    this.note?.remove();
    this.note = null;
    this.endNote?.remove();
    this.endNote = null;
    this.feedPagination = null;
    this.parkKey = nextParkKey;
    const feed = this.feed;
    if (!feed?.isConnected || !feed.getAttribute('reload-url')) {
      this.hardReloadFeed();
      return;
    }
    const start = this.options?.isConnected ? this.options : feed;
    if (env.filters.pastFeedStart?.(start)) env.filters.toFeedStart(start);
    const sentinel = document.createComment('rt-feed-reload');
    feed.prepend(sentinel);
    const state = (this.feedReload = { feed, sentinel, checkTimer: 0, safetyTimer: 0 });
    feed.dispatchEvent(new Event('component-reload'));
    state.checkTimer = setTimeout(() => {
      if (this.dead || this.feedReload !== state) return;
      if (!sentinel.isConnected) {
        this.clearFeedReload();
        this.schedule();
        return;
      }
      if (feed.shadowRoot?.querySelector('shreddit-loading,rpl-alert-banner')) return;
      this.clearFeedReload();
      this.hardReloadFeed();
    }, 350);
    state.safetyTimer = setTimeout(() => {
      if (this.dead || this.feedReload !== state) return;
      this.clearFeedReload();
      this.schedule();
    }, 15000);
  },

  restoreParked(this: Controller): void {
    this.releasedCount = 0;
    this.releasedCommunities.clear();
    for (const [unit, { card, marker }] of this.parked) {
      if (!unit.contains(marker)) continue;
      if (unit.querySelector('shreddit-post,shreddit-ad-post')) marker.remove();
      else marker.replaceWith(card);
    }
    this.parked.clear();
    this.parkedCount = 0;
    this.parkKey = '';
  },

  rememberReleasedCommunity(this: Controller, card: Element | null | undefined): void {
    if (!card) return;
    const name = cardCommunity(card);
    if (!/^(?:u_)?[a-z0-9_-]{2,21}$/i.test(name)) return;
    const key = fold(name);
    const entry = this.releasedCommunities.get(key) || { name, count: 0 };
    entry.count++;
    this.releasedCommunities.set(key, entry);
    if (this.releasedCommunities.size > maxReleasedCommunities)
      this.releasedCommunities.delete(this.releasedCommunities.keys().next().value!);
  },

  releaseParkedUnit(this: Controller, unit: Element, card: Element | undefined): void {
    this.rememberReleasedCommunity(card);
    unit.setAttribute(releasedAttr, '');
    const tally = this.feedTally.get(unit);
    if (tally && !tally.released) {
      tally.released = true;
      this.releasedCount++;
    }
  },

  parkHiddenCards(this: Controller, candidates: Array<[Element, Element]>): void {
    const total = this.parkedCount + candidates.length;
    if (!this.parkedCount && !this.releasedCount && total < parkAfter) return;
    const releaseAll = this.releasedCount > 0 || total > parkLimit;
    // Keep Reddit's article, separator, and batch in the feed. A detached card's
    // subtree stays out of the native menu's document-wide style recalculation.
    for (const [unit, card] of candidates) {
      if (unit.querySelectorAll('shreddit-post').length !== 1) continue;
      if (this.links.size) for (const link of card.querySelectorAll('a')) this.restoreLink(link);
      const marker = document.createComment('filtered post');
      this.parkMarkers.add(marker);
      if (releaseAll) {
        this.releaseParkedUnit(unit, card);
      } else {
        this.parked.set(unit, { card, marker });
        this.parkedCount++;
      }
      card.replaceWith(marker);
    }
    if (!releaseAll) return;
    // Once past parkLimit, any filter change reloads the feed cleanly, so holding parked cards only wastes RAM.
    for (const [unit, entry] of this.parked) {
      this.releaseParkedUnit(unit, entry?.card);
      this.parked.delete(unit);
      this.parkedCount--;
    }
    this.parkedCount = 0;
  },

  restoreLink(this: Controller, link: Element): void {
    const entry = this.links.get(link);
    if (!entry) return;
    if (link.getAttribute('href') === entry.applied) link.setAttribute('href', entry.original);
    this.links.delete(link);
  },

  restoreLinks(this: Controller): void {
    for (const link of this.links.keys()) this.restoreLink(link);
  }
};
