import type { Discovery } from './controller';
import { pageRoute } from './route-identity';
import type { DiscoveryPost, NativeEntry } from './types';

type E = Element;

export const feedPresentationMethods = {
  observeFeedPresentation(this: Discovery) {
    if (this.feedPresentationObserver || !this.feed) return;
    const feed = this.feed;
    this.feedPresentationObserver = new MutationObserver((records) => {
      if (this.feed !== feed) return;
      this.notePageArrival(records);
      this.trackVirtualization(records);
      if (this.context?.key !== pageRoute()?.key) {
        this.scan();
        return;
      }
      // Scrolling swaps cards for placeholders constantly. Those swaps carry our
      // state over in trackVirtualization, so they need no reconciliation pass.
      const swap = (r: MutationRecord) =>
        r.type === 'childList' &&
        r.addedNodes.length === 1 &&
        r.removedNodes.length === 1 &&
        [r.addedNodes[0], r.removedNodes[0]].some(
          (n) => n.nodeType === 1 && (n as E).matches('.virtualized-placeholder')
        );
      if (records.every((r) => this.ownsMutation(r) || swap(r))) return;
      // CSS gates newly inserted native cards immediately. Qualify them in
      // this mutation microtask, before paint, without the general scan delay.
      this.deduplicate();
      if (
        records.some(
          (r) =>
            r.type === 'childList' &&
            [...r.addedNodes].some((n) => n.nodeType === 1 && !(n as E).closest?.('[data-rt-ui]'))
        )
      )
        this.observeNativeLoading();
      this.updateProfileLoading();
    });
    this.feedPresentationObserver.observe(feed, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'item-state',
        'deleted',
        'removed',
        'hidden',
        'data-feed-element-id',
        'comment-id',
        'id',
        'created-timestamp'
      ]
    });
  },

  // While a filter hides Reddit's cards, its pager is paced (RTFeedFilters.createPagerPacer): seen here, in the same
  // mutation callback that delivers a page, before Reddit's observer can see the next pager.
  pacingActive(this: Discovery) {
    return (
      this.context?.kind === 'profile' &&
      !this.isSearch() &&
      !this.isOwnList() &&
      !this.context.section &&
      !this.oldSort() &&
      (this.rtActive() || this.activityFilter !== 'all') &&
      Boolean(this.feed?.isConnected)
    );
  },

  notePageArrival(this: Discovery, records: MutationRecord[]) {
    const f = globalThis.RTFeedFilters;
    if (!f?.createPagerPacer) return;
    this.pagerPacer ||= f.createPagerPacer({
      scope: () => this.feed,
      active: () => this.pacingActive()
    });
    const seen = (this.seenPages ||= new WeakSet());
    let arrived = false;
    for (const record of records)
      for (const node of record.addedNodes) {
        if (
          node.nodeType !== 1 ||
          seen.has(node as E) ||
          (node as E).closest?.('[data-rt-ui]') ||
          !(node as E).matches('faceplate-batch,faceplate-partial[slot="load-after"]')
        )
          continue;
        seen.add(node as E);
        if (record.removedNodes.length !== 1) arrived = true;
      }
    if (arrived) this.pagerPacer.page();
  },

  filterNativeEntries(this: Discovery, entries: NativeEntry[]) {
    const paced = this.pacingActive();
    if (paced !== this.pacedOn) {
      this.pacedOn = paced;
      this.pagerPacer?.sync();
    }
    const rt = this.rtActive(),
      predicate = rt ? this.rtPredicate() : null,
      old = this.oldSort(),
      activity = this.activityFilter !== 'all';
    for (const entry of entries) {
      const node = entry.node,
        original = this.virtualOriginal(node),
        native = original.matches('shreddit-post,shreddit-profile-comment')
          ? original
          : original.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment'),
        kind = native?.matches('shreddit-profile-comment') ? 'comment' : 'post',
        post = { fullname: entry.fullname, kind, status: 'unknown' as const, source: 'reddit' as const };
      if (!activity && !rt) {
        if (this.filteredNative.has(node)) {
          const hidden = this.filteredNative.get(node)!;
          node.hidden = hidden;
          if (original !== node) original.hidden = hidden;
          this.filteredNative.delete(node);
        }
        node.removeAttribute('data-rt-filter-hidden');
        node.removeAttribute('data-rt-activity-match');
        if (original !== node) {
          original.removeAttribute('data-rt-filter-hidden');
          original.removeAttribute('data-rt-activity-match');
        }
        continue;
      }
      if (!this.filteredNative.has(node)) this.filteredNative.set(node, node.hidden);
      // Old replaces the feed with the archive's list; date, type and subreddit hide what does not match.
      let hidden =
        activity &&
        (this.activityFilter === 'hidden' ||
          !['deleted', 'removed'].includes(this.verifiedStatus(post, native)));
      if (!hidden && rt) hidden = old || !predicate!(this.nativeItem(native, entry));
      if (!hidden && this.activityFilter === 'deleted' && native && !this.nativeDecorations.has(native)) {
        const key = kind === 'comment' ? entry.fullname : entry.fullname?.replace(/^t3_/, '');
        const archived = this.archived.get(key);
        if (
          archived?.source === 'arctic-shift' &&
          archived.fullname === entry.fullname &&
          archived.author.toLowerCase() === this.context!.username!.toLowerCase()
        ) {
          this.nativeDecorations.set(native, true);
          this.decorateNative(archived, native);
        }
      }
      if (node.hidden !== hidden) node.hidden = hidden;
      node.toggleAttribute('data-rt-filter-hidden', hidden);
      node.toggleAttribute('data-rt-activity-match', activity && !hidden);
      if (original !== node) {
        original.toggleAttribute('data-rt-filter-hidden', hidden);
        original.toggleAttribute('data-rt-activity-match', activity && !hidden);
      }
    }
    if (rt && !activity && !old) this.releaseHiddenNative(entries);
  },

  /* A sparse filter hides most of what Reddit loads, and hidden cards take no space, so Reddit keeps loading: each
       comment kept costs about 950 nodes. Only the newest nativeKeepLimit filtered-out cards stay; older ones leave the
       page with their rule (nothing shifts: they had no height). Changing the filter after a release reloads once, as
       the subreddit feed does, because those cards are gone. Cards Reddit has virtualized, the card holding focus and
       the pager Reddit continues from are never touched. */
  reloadPage(this: Discovery) {
    location.reload();
  },

  releaseHiddenNative(this: Discovery, entries: NativeEntry[]) {
    const limit = this.nativeKeepLimit ?? 15,
      continuation = this.nativeContinuation(),
      active = document.activeElement;
    const hidden = entries.filter(
      ({ node }) =>
        node.isConnected &&
        this.virtualOriginal(node) === node &&
        node.hasAttribute('data-rt-filter-hidden') &&
        node !== continuation &&
        !node.contains(continuation) &&
        !node.contains(active)
    );
    if (hidden.length <= limit) return;
    for (const { node } of hidden.slice(0, hidden.length - limit)) {
      const rule = node.nextElementSibling;
      if (rule?.matches('hr.border-0.border-b-sm.border-solid.border-b-neutral-border-weak')) rule.remove();
      node.remove();
      this.filteredNative.delete(node);
      this.releasedNative = (this.releasedNative || 0) + 1;
    }
  },

  updateArchiveSummary(this: Discovery) {
    if (!this.archiveStats) return;
    const posts = this.renderedPosts || [],
      times = posts.map((p) => p.created),
      date = (value: number) =>
        new Date(value * 1000).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric'
        });
    const set = (key: string, value: string) => {
      if (this.archiveStats![key].textContent !== value) this.archiveStats![key].textContent = value;
      if (this.mobileArchiveStats?.[key] && this.mobileArchiveStats[key].textContent !== value)
        this.mobileArchiveStats[key].textContent = value;
    };
    set('posts', String(posts.filter((p) => p.kind !== 'comment').length));
    set('comments', String(posts.filter((p) => p.kind === 'comment').length));
    set('oldest', times.length ? date(Math.min(...times)) : '—');
    set('newest', times.length ? date(Math.max(...times)) : '—');
  },

  retrySettings(this: Discovery) {
    this.reset();
    return this.loadSettings();
  },

  // A post-type filter matches no comment, so Overview then pages through posts only.
  kinds(this: Discovery) {
    if (this.isSearch()) return [this.searchKind()];
    return this.context!.view === 'overview'
      ? this.rtFilters?.types?.length
        ? ['post']
        : ['post', 'comment']
      : [this.context!.view === 'comments' ? 'comment' : 'post'];
  },

  noteSourcePage(this: Discovery, key: string, posts: DiscoveryPost[], more: boolean) {
    const values = posts
        .map((post) => (this.context!.sort === 'top' ? post.score : post.created))
        .filter(Number.isFinite),
      previous = this.sourceFrontiers.get(key);
    this.sourceFrontiers.set(key, {
      more,
      floor: more ? (values.length ? Math.min(...values) : (previous?.floor ?? -Infinity)) : -Infinity
    });
  },

  publicationFloor(this: Discovery) {
    // Descending source pages have different depths. Only publish the shared
    // covered prefix; a later page from a shallower stream can otherwise
    // insert newer comments above already published posts (or vice versa).
    // Empty cursor pages establish no date boundary. They remain pageable,
    // but must not pin a healthy stream behind an infinite publication floor.
    // A request still unanswered after sourceWaitMs no longer holds the
    // others back; its late results are placed by date when they arrive.
    const now = Date.now(),
      waiting = (key: string) => this.sourcePending.has(key) && !this.sourceOverdue(key, now);
    if (this.freeMerge()) return -Infinity;
    const applies = (key: string) => this.activityFilter !== 'deleted' || key.startsWith('archive-');
    let floor = -Infinity;
    for (const key of this.sourcePending)
      if (applies(key) && !this.sourceFrontiers.has(key) && waiting(key)) return Infinity;
    // Archive Top pages are chronological, not score-ordered. Only New
    // has a comparable continuation boundary across every provider.
    if (this.context!.sort !== 'new')
      return [...this.sourcePending].some((key) => applies(key) && waiting(key)) ? Infinity : -Infinity;
    for (const [key, state] of this.sourceFrontiers)
      if (applies(key) && state.more && (!this.sourcePending.has(key) || waiting(key)))
        floor = Math.max(floor, state.floor);
    return floor;
  },

  sourceOverdue(this: Discovery, key: string, now = Date.now()) {
    const started = this.sourceStartedAt?.get(key);
    return started != null && now - started >= this.sourceWaitMs;
  },

  // One timer re-evaluates the merge gates when the earliest budget expires.
  scheduleGate(this: Discovery, delay: number) {
    const at = Date.now() + Math.max(0, delay);
    if (this.gateTimer && this.gateAt <= at) return;
    clearTimeout(this.gateTimer!);
    this.gateAt = at;
    const generation = this.generation;
    this.gateTimer = setTimeout(() => {
      this.gateTimer = null;
      this.gateAt = Infinity;
      if (generation !== this.generation || !this.host?.isConnected || pageRoute()?.key !== this.context?.key)
        return;
      this.render({ reuseCards: true });
    }, Math.max(0, delay) + 16);
  },

  canPublishProfilePost(this: Discovery, post: DiscoveryPost, floor: number = this.publicationFloor()) {
    return (this.context!.sort === 'top' ? post.score : post.created) >= floor;
  }
};
