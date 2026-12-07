import type { Discovery } from './controller';
import { pageRoute } from './route-identity';

type E = Element;
type H = HTMLElement;
interface ElRecord extends MutationRecord {
  readonly addedNodes: NodeListOf<E>;
}

export const virtualizationMethods = {
  observeBatchTail(this: Discovery) {
    this.batchObserver?.disconnect();
    this.batchObserver = null;
    if (
      this.context?.kind !== 'profile' ||
      this.context.section ||
      !this.loading ||
      typeof IntersectionObserver !== 'function'
    )
      return;
    this.batchObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.target === this.loading) {
            this.batchInView = entry.isIntersecting;
            if (entry.isIntersecting) this.continueProfile();
          }
      },
      { rootMargin: innerHeight * 2 + 'px' }
    );
    this.batchObserver.observe(this.loading);
  },

  trackVirtualization(this: Discovery, records: MutationRecord[]) {
    if (!this.feed) return;
    let retired: Set<Element> | undefined;
    for (const record of records) {
      if (
        record.target !== this.feed &&
        !((record.target as E).matches?.('faceplate-batch') && record.target.parentElement === this.feed)
      )
        continue;
      if (this.recoveryObserver)
        for (const node of record.removedNodes) {
          if (node.nodeType !== 1 || this.feed.contains(node)) continue;
          let observed = this.stopWatchingRecovery(node as E);
          const original = this.virtualOriginal(node as E);
          if (original.matches('faceplate-batch'))
            for (const child of original.children) if (this.stopWatchingRecovery(child)) observed = true;
          const peer =
            record.addedNodes.length === 1 && record.removedNodes.length === 1 ? record.addedNodes[0] : null;
          if (
            observed &&
            peer?.nodeType === 1 &&
            this.feed.contains(peer) &&
            ((node as E).matches('.virtualized-placeholder') ||
              (peer as E).matches('.virtualized-placeholder'))
          )
            this.watchRecovery(peer as E);
        }
      if (this.virtualNodes.size)
        for (const node of record.removedNodes) {
          if (node.nodeType !== 1) continue;
          if (this.virtualNodes.has(node as E)) (retired ||= new Set()).add(node as E);
          if ((node as E).matches('faceplate-batch'))
            for (const slot of (node as E).querySelectorAll('.virtualized-placeholder'))
              if (this.virtualNodes.has(slot)) (retired ||= new Set()).add(slot);
        }
      if (record.addedNodes.length !== 1 || record.removedNodes.length !== 1) continue;
      const added = record.addedNodes[0] as H,
        removed = record.removedNodes[0] as H;
      if (added.nodeType !== 1 || removed.nodeType !== 1) continue;
      if (this.virtualNodes.get(removed) === added) {
        this.forgetVirtualSlot(removed, added);
      } else if (added.matches('.virtualized-placeholder') && !this.virtualNodes.has(added)) {
        this.virtualNodes.set(added, removed);
        this.virtualSlots.set(removed, added);
        if (!this.feed.contains(added)) (retired ||= new Set()).add(added);
        if (['activity-item', 'activity-slot'].includes(removed.dataset.rtUi!)) {
          added.dataset.rtUi = 'activity-slot';
          added.hidden = removed.hidden;
        }
        if (removed.hasAttribute('data-rt-order-pending')) {
          added.setAttribute('data-rt-order-pending', '');
          this.mergePendingNodes.add(added);
        }
        if (removed.hasAttribute('data-rt-filter-hidden')) added.setAttribute('data-rt-filter-hidden', '');
        if (removed.hasAttribute('data-rt-activity-match')) added.setAttribute('data-rt-activity-match', '');
      } else continue;
      if (this.filteredNative.has(removed)) {
        this.filteredNative.set(added, this.filteredNative.get(removed)!);
        this.filteredNative.delete(removed);
      }
      if (removed.hasAttribute('data-rt-rule-collapsed')) {
        added.setAttribute('data-rt-rule-collapsed', '');
        removed.removeAttribute('data-rt-rule-collapsed');
        this.collapsedNativeRules?.delete(removed);
        this.collapsedNativeRules?.add(added);
      }
    }
    if (retired) this.pruneVirtualSlots(retired);
  },

  forgetVirtualSlot(this: Discovery, slot: Element, original: Element) {
    this.virtualNodes.delete(slot);
    if (this.virtualSlots.get(original) === slot) this.virtualSlots.delete(original);
  },

  virtualOriginal(this: Discovery, slot: Element): HTMLElement {
    while (this.virtualNodes?.has(slot)) slot = this.virtualNodes.get(slot)!;
    return slot as HTMLElement;
  },

  outerVirtualSlot<T extends Element | null | undefined>(this: Discovery, node: T): T {
    let slot: Element | undefined;
    while ((slot = this.virtualSlots?.get(node!))) node = slot as T;
    return node;
  },

  pruneVirtualSlots(this: Discovery, slots: Iterable<Element>) {
    for (const slot of slots) {
      if (!this.virtualNodes.has(slot) || this.feed!.contains(this.outerVirtualSlot(slot))) continue;
      // An orphan may wrap an older placeholder. Drop its whole chain and undo only
      // the presentation state that belonged to the discarded slot.
      for (let outer = this.outerVirtualSlot(slot); this.virtualNodes.has(outer); ) {
        const original = this.virtualNodes.get(outer)!,
          card = this.virtualOriginal(original);
        if (this.filteredNative.has(outer)) {
          card.hidden = this.filteredNative.get(outer)!;
          card.removeAttribute('data-rt-filter-hidden');
          card.removeAttribute('data-rt-activity-match');
          this.filteredNative.delete(outer);
        }
        this.mergePendingNodes.delete(outer);
        this.collapsedNativeRules.delete(outer);
        for (const name of [
          'data-rt-order-pending',
          'data-rt-filter-hidden',
          'data-rt-activity-match',
          'data-rt-rule-collapsed'
        ])
          outer.removeAttribute(name);
        this.forgetVirtualSlot(outer, original);
        outer = original;
      }
    }
  },

  flushVirtualization(this: Discovery) {
    // A source promise may run before MutationObserver delivery. Consume the
    // native swaps synchronously before locating/moving retained cards, so a
    // detached original is never mistaken for an unmounted discovery.
    if (this.flushingVirtualization) return;
    const records = this.feedPresentationObserver?.takeRecords() as ElRecord[] | undefined;
    if (!records?.length) return;
    this.flushingVirtualization = true;
    try {
      this.withFeedViewport(() => {
        this.trackVirtualization(records);
        // Draining the observer also consumes native hydration/filter changes.
        // Apply those before paint rather than dropping their presentation work.
        if (records.some((record) => !this.ownsMutation(record))) {
          const entries = this.nativeEntries();
          this.syncNativeOrder(entries);
          if (this.activityFilter !== 'all' || this.rtActive()) this.filterNativeEntries(entries);
          this.syncNativeRules(entries);
        }
        if (
          records.some(
            (record) =>
              record.type === 'childList' &&
              [...record.addedNodes].some((node) => node.nodeType === 1 && !node.closest?.('[data-rt-ui]'))
          )
        )
          this.observeNativeLoading();
      });
    } finally {
      this.flushingVirtualization = false;
    }
  },

  feedSlot<T extends HTMLElement>(this: Discovery, node: T): T {
    this.flushVirtualization();
    const slot = this.outerVirtualSlot(node);
    return slot?.parentElement === this.feed ? slot : node;
  },

  capturePresentedFeed(this: Discovery) {
    if (this.context?.kind !== 'profile' || pageRoute()?.key !== this.context.key) return;
    const entries = this.nativeEntries();
    this.presentedFeedNodes = entries.length
      ? new WeakSet(entries.map((entry) => this.virtualOriginal(entry.node)))
      : null;
  },

  presentedProfileVisible(this: Discovery) {
    if (this.context?.kind !== 'profile' || !this.host?.isConnected || !this.feed?.isConnected) return false;
    if (this.archiveOnly || this.blockedProfile)
      return Boolean(this.archiveShell?.isConnected && this.archiveShell.contains(this.feed));
    if (this.feed.closest('main')?.querySelector('shreddit-feed') !== this.feed) return false;
    const current = this.nativeEntries().map((entry) => this.virtualOriginal(entry.node));
    // Route and header changes precede the feed replacement. Retained native
    // objects (including virtualized ones) identify the outgoing view, even
    // after Reddit removes its profile tabs. IDs can recur in the post view.
    return this.presentedFeedNodes
      ? current.some((node) => this.presentedFeedNodes!.has(node))
      : current.length === 0;
  }
};
