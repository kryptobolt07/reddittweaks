import type { Discovery } from './controller';
import { env } from './env';
import { cardSelector } from './constants';
import { elementChildren, itemKey } from './dom-helpers';
import type { NativeEntry } from './types';

export const nativeOrderMethods = {
  // Reddit's shell around its cards: the feed's children and those of its
  // faceplate-batch wrappers. Never descends into cards or our own elements;
  // pagers and loaders (the only shell nodes with content) are searched inside.
  shellNodes(this: Discovery) {
    const out: HTMLElement[] = [];
    if (!this.feed) return out;
    for (const child of elementChildren(this.feed)) {
      if (child.localName === 'faceplate-batch') out.push(...elementChildren(child));
      else out.push(child);
    }
    return out;
  },

  shellQuery(this: Discovery, selector: string, { deep = false }: { deep?: boolean } = {}) {
    const found: HTMLElement[] = [];
    for (const node of this.shellNodes()) {
      if (
        node.hasAttribute('data-rt-ui') ||
        node.matches('shreddit-post,shreddit-profile-comment,.virtualized-placeholder')
      )
        continue;
      if (node.matches(selector)) found.push(node);
      if (
        deep &&
        node.matches('faceplate-partial,shreddit-feed-load-more-observer,shreddit-feed-page-loading')
      )
        found.push(...node.querySelectorAll<HTMLElement>(selector));
    }
    return found;
  },

  nativeContinuation(this: Discovery) {
    const candidates = this.shellQuery(
      'faceplate-partial[slot="load-after"]:is([loading="lazy"],[loading="programmatic"])[src],shreddit-feed-load-more-observer[cursor]'
    );
    return candidates.filter((node) => node.matches('faceplate-partial')).at(-1) || candidates.at(-1) || null;
  },

  syncNativeOrder(this: Discovery, entries: NativeEntry[]) {
    if (!this.feed) return;
    const enabled =
        this.context!.sort === 'new' &&
        this.activityFilter === 'all' &&
        (this.autoDiscover || this.loaded || this.archiveLoaded),
      visible = new Set(entries.map((entry) => entry.fullname));
    let boundary = enabled ? this.publicationFloor() : -Infinity;
    if (enabled && this.autoDiscover && !this.loaded && !this.archiveLoaded && !this.primaryFailure())
      boundary = Infinity;
    if (enabled) {
      const next = this.renderedPosts.find(
        (post) => !visible.has(post.fullname) && !this.publishedCards.has(itemKey(post))
      );
      if (next) boundary = Math.max(boundary, next.created);
    }
    const previous = this.mergePendingNodes;
    this.mergePendingNodes = new env.M.WeakElementSet();
    let waiting = false,
      release = Infinity;
    const now = Date.now();
    for (const entry of entries) {
      const original = this.virtualOriginal(entry.node);
      let pending =
        enabled &&
        !entry.pinned &&
        Number.isFinite(entry.timestamp) &&
        !this.publishedNative.has(original) &&
        !this.initialNative.has(original) &&
        entry.timestamp <= boundary;
      if (pending) {
        // Reddit's own page never waits longer than the native budget.
        if (!this.nativeSeenAt.has(original)) this.nativeSeenAt.set(original, now);
        const expires = this.nativeSeenAt.get(original)! + this.nativeWaitMs;
        if (now >= expires) pending = false;
        else release = Math.min(release, expires);
      }
      for (const node of new Set([entry.node, original])) {
        node.toggleAttribute('data-rt-order-pending', pending);
        if (pending) this.mergePendingNodes.add(node);
      }
      if (pending) waiting = true;
      else if (enabled && (entry.pinned || Number.isFinite(entry.timestamp)))
        this.publishedNative.add(original);
    }
    for (const node of previous)
      if (!this.mergePendingNodes.has(node)) node.removeAttribute('data-rt-order-pending');
    // Keep Reddit's retained cards, but pause its next pager while our search
    // has not covered their dates. Otherwise invisible native pages can walk
    // ahead endlessly without increasing the displayed combined prefix.
    this.feed.toggleAttribute('data-rt-merge-waiting', waiting);
    if (release < Infinity) this.scheduleGate(release - now);
  },

  nativeEntries(this: Discovery): NativeEntry[] {
    if (!this.feed) return [];
    this.flushVirtualization();
    // Reddit appends each later profile page as one faceplate-batch of about 25 cards (measured 2026-12-03). Every
    // card in it is its own entry: judging a batch by its first card let a filter show 24 other cards with it, or
    // hide matching ones. `top` is the feed child that holds the card, the only valid anchor for our own nodes.
    const entries: NativeEntry[] = [],
      cache = (this.entryFacts ||= new WeakMap());
    const add = (slot: HTMLElement, top: HTMLElement) => {
      const node = this.virtualOriginal(slot);
      if (node.hasAttribute('data-rt-ui')) return;
      const content = node.matches('shreddit-post,shreddit-profile-comment')
        ? node
        : node.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment');
      if (!content) return;
      // Attributes are cheap to read; a comment card has no date attribute, and the search inside it for its time
      // runs on every feed mutation, so the time found there is kept (WeakMap: it goes with the card).
      const fullname =
          content.getAttribute('comment-id') || content.getAttribute('data-feed-element-id') || content.id,
        stamp = content.getAttribute('created-timestamp');
      let timestamp = stamp ? Date.parse(stamp) / 1000 : cache.get(content);
      if (timestamp === undefined) {
        timestamp = Date.parse(content.querySelector('faceplate-timeago[ts]')?.getAttribute('ts')!) / 1000;
        if (Number.isFinite(timestamp)) cache.set(content, timestamp);
      }
      const rawScore =
        content.getAttribute('score') ??
        content.querySelector('shreddit-comment-action-row[score]')?.getAttribute('score') ??
        content.querySelector('faceplate-number[number]')?.getAttribute('number');
      entries.push({
        node: slot,
        top,
        fullname,
        timestamp,
        score: rawScore == null ? NaN : Number(rawScore),
        pinned: content.hasAttribute('stickied')
      });
    };
    for (const slot of elementChildren(this.feed)) {
      const node = this.virtualOriginal(slot);
      if (node.localName === 'faceplate-batch') {
        for (const child of elementChildren(node)) add(child, slot);
        continue;
      }
      add(slot, slot);
    }
    return entries;
  },

  syncNativeRules(this: Discovery, entries: NativeEntry[]) {
    if (!this.feed) return;
    // Reddit may append several rules separated only by empty pager observers.
    // Traverse its native batch, but never descend into cards or other content.
    const slots = new Set(entries.map((entry) => entry.node)),
      previous = this.collapsedNativeRules || new env.M.WeakElementSet(),
      collapsed = new env.M.WeakElementSet();
    let rules: HTMLElement[] = [],
      hiddenCard = false,
      leftVisible = false;
    const finish = (rightVisible: boolean) => {
      const keep = hiddenCard ? (leftVisible || rightVisible ? 1 : 0) : 1;
      for (const rule of rules.slice(keep)) collapsed.add(rule);
      rules = [];
      hiddenCard = false;
    };
    const visit = (node: HTMLElement, batch: HTMLElement | null = null) => {
      const original = this.virtualOriginal(node);
      if (original.matches('hr.border-0.border-b-sm.border-solid.border-b-neutral-border-weak')) {
        rules.push(node);
        return;
      }
      if (
        original.matches('shreddit-feed-load-more-observer') &&
        !original.children.length &&
        !original.textContent.trim() &&
        node.getBoundingClientRect().height === 0
      )
        return;
      const native =
          slots.has(node) ||
          Boolean(
            batch &&
              (original.matches('article,shreddit-post,shreddit-profile-comment') ||
                (original.matches('shreddit-feed-load-more-observer') &&
                  original.querySelector('shreddit-post,shreddit-profile-comment')))
          ),
        owned = ['activity-item', 'activity-slot'].includes(node.dataset.rtUi!);
      const hidden =
        (native &&
          (node.hasAttribute('data-rt-order-pending') ||
            node.hasAttribute('data-rt-filter-hidden') ||
            batch?.hasAttribute('data-rt-order-pending') ||
            batch?.hasAttribute('data-rt-filter-hidden'))) ||
        (owned && (node.hidden || node.hasAttribute('data-rt-retired')));
      if (hidden) {
        hiddenCard = true;
        return;
      }
      const visible = native || owned;
      finish(visible);
      leftVisible = visible;
    };
    for (const node of elementChildren(this.feed)) {
      if (node.matches('faceplate-batch')) {
        for (const child of elementChildren(node)) visit(child, node);
      } else visit(node);
    }
    finish(false);
    for (const node of previous) if (!collapsed.has(node)) node.removeAttribute('data-rt-rule-collapsed');
    for (const node of collapsed) if (!previous.has(node)) node.setAttribute('data-rt-rule-collapsed', '');
    this.collapsedNativeRules = collapsed;
  },

  // Cards of this profile's feed only: a matching card elsewhere on the page
  // (a sidebar, another tab) says nothing about what this feed shows.
  visibleIds(this: Discovery, entries: NativeEntry[] = this.nativeEntries()) {
    const ids = new Set<string>();
    if (!this.feed) return ids;
    for (const entry of entries) if (entry.fullname) ids.add(entry.fullname);
    for (const batch of elementChildren(this.feed)) {
      if (batch.localName !== 'faceplate-batch') continue;
      for (const node of elementChildren(batch)) {
        if (node.hasAttribute('data-rt-ui')) continue;
        const card = node.matches(cardSelector) ? node : node.querySelector(cardSelector);
        if (card) ids.add(card.getAttribute('comment-id') || card.getAttribute('data-fullname') || card.id);
      }
    }
    return ids;
  },

  /* Measured 2026-11-17 (phone emulation, 4x CPU, fast flicks on a long profile): re-ordering the feed forces layout
       of the whole feed, and doing it while the reader flicks starved Reddit's own frame work, so flicks reached blank
       placeholders. While the reader scrolls away from the feed end, this work waits until scrolling pauses, merged
       into one run; near the end (new cards are needed) it runs at once. */
  deferWhileScrolling(this: Discovery, key: string, run: () => void) {
    if (this.changingFeedFilter) {
      this.scrollDeferred?.delete(key);
      return false;
    }
    const idle = this.scrollIdleMs ?? 200,
      since = performance.now() - (this.lastScrollAt ?? -Infinity);
    if (since >= idle || this.batchInView) return false;
    (this.scrollDeferred ||= new Map()).set(key, run);
    if (!this.scrollDeferTimer)
      this.scrollDeferTimer = setTimeout(() => this.flushScrollDeferred(), idle - since + 10);
    return true;
  },

  flushScrollDeferred(this: Discovery) {
    this.scrollDeferTimer = null;
    if (this.dead || !this.scrollDeferred?.size) return;
    const idle = this.scrollIdleMs ?? 200,
      since = performance.now() - (this.lastScrollAt ?? -Infinity);
    if (since < idle && !this.batchInView) {
      this.scrollDeferTimer = setTimeout(() => this.flushScrollDeferred(), idle - since + 10);
      return;
    }
    const jobs = [...this.scrollDeferred.values()];
    this.scrollDeferred.clear();
    for (const job of jobs) job();
  },

  // A finished background card: publish what's ready and put the feed in order.
  reconcileFeed(this: Discovery) {
    if (this.deferWhileScrolling('reconcile', () => this.reconcileFeed())) return;
    if (!this.settleProfileBatch()) this.deduplicate();
  }
};
