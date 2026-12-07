import type { Discovery } from './controller';
import { publicBlockedNote } from './constants';
import { itemKey } from './dom-helpers';
import type { CardNode, NativeEntry } from './types';

export const dedupeSummaryMethods = {
  deduplicate(this: Discovery): void {
    if (this.isOwnList()) return;
    if (!this.host || this.context!.kind !== 'profile') return;
    if (this.deferWhileScrolling('deduplicate', () => this.deduplicate())) return;
    return this.withFeedViewport(() => {
      this.syncActivityPresentation();
      const entries = this.nativeEntries(),
        visible = this.visibleIds(entries),
        sort = this.effectiveSort(),
        normal = entries.filter(
          (e) =>
            !e.pinned &&
            (sort === 'top' ? Number.isFinite(e.score) : sort === 'hot' || Number.isFinite(e.timestamp))
        ),
        rank = new Map(this.renderedPosts.map((post, index) => [post.fullname, index]));
      this.syncNativeOrder(entries);
      const continuation = this.nativeContinuation();
      const horizon = this.freeMerge()
        ? -Infinity
        : continuation && sort !== 'hot'
          ? normal.length
            ? normal.reduce(
                (min, entry) => Math.min(min, sort === 'top' ? entry.score : Math.floor(entry.timestamp)),
                Infinity
              )
            : sort === 'new'
              ? Infinity
              : -Infinity
          : -Infinity;
      this.updateNativeReach(continuation, normal);
      const nativeTail = continuation
        ? (() => {
            let n = continuation;
            while (n.parentElement && n.parentElement !== this.feed) n = n.parentElement;
            return n.parentElement === this.feed ? n : null;
          })()
        : null;
      // Our sentinel is also a real tail. Using null here appended stable
      // cards past it on every scan, then moved the sentinel back again. Those
      // remove/reinsert cycles disrupt native virtualization and scroll anchors.
      const tail = nativeTail || (this.loading?.parentElement === this.feed ? this.loading : null);
      const buckets = new Map<Element | null, CardNode[]>(),
        entriesByName = new Map<string, NativeEntry[]>(),
        oldMode = this.oldSort();
      let count = 0,
        deferred = 0;
      for (const entry of entries) {
        const list = entriesByName.get(entry.fullname);
        if (list) list.push(entry);
        else entriesByName.set(entry.fullname, [entry]);
      }
      // Keep only entries that could be the first match in native DOM order. Their descending keys
      // allow a binary search even if Reddit's cards don't arrive in strict score/date order.
      const insertionPoints: { node: HTMLElement; value: number }[] = [];
      if (!oldMode)
        for (const entry of normal) {
          const value =
            sort === 'top' ? entry.score : sort === 'hot' ? -rank.get(entry.fullname)! : entry.timestamp;
          if (value < (insertionPoints.at(-1)?.value ?? Infinity))
            insertionPoints.push({ node: entry.top, value });
        }
      for (const post of this.renderedPosts || []) {
        const node = this.nodes.get(itemKey(post));
        if (!node) continue;
        const slot = this.feedSlot(node),
          virtualized = slot !== node;
        if (
          !virtualized &&
          this.omitArchiveCard(post, node) &&
          !this.activeProfileBatch?.nodes.includes(node)
        ) {
          this.dropCard(itemKey(post));
          continue;
        }
        const pendingDuplicate =
          this.publishedCards.has(itemKey(post)) &&
          (entriesByName.get(post.fullname) || []).some((entry) =>
            entry.node.hasAttribute('data-rt-order-pending')
          );
        const duplicate = visible.has(post.fullname) && !pendingDuplicate && !oldMode,
          older =
            this.activityFilter !== 'deleted' &&
            !duplicate &&
            !this.publishedCards.has(itemKey(post)) &&
            (sort === 'top' ? post.score : post.created) < horizon;
        const staged =
          this.batchedProfile &&
          (!this.publishedCards.has(itemKey(post)) ||
            !['ready', 'failed'].includes(node.dataset.rtNativeState!));
        const matches = this.matchesActivity(post, node, visible),
          hide = duplicate || older || staged || !matches;
        if (node.hidden !== hide) node.hidden = hide;
        const deferral = older ? 'older' : '';
        if (node.getAttribute('data-deferred') !== deferral) node.setAttribute('data-deferred', deferral);
        if (virtualized && slot.hidden !== node.hidden) slot.hidden = node.hidden;
        if (node.hidden) {
          if (duplicate) {
            const entry = entriesByName.get(post.fullname)?.[0],
              original = this.virtualOriginal(entry?.node!),
              native = original?.matches('shreddit-post,shreddit-profile-comment')
                ? original
                : original?.querySelector<HTMLElement>('shreddit-post,shreddit-profile-comment');
            if (native) {
              const archive = this.archived.get(itemKey(post)),
                status = this.verifiedStatus(post, native),
                owned =
                  archive?.source === 'arctic-shift' &&
                  archive.fullname === post.fullname &&
                  archive.author.toLowerCase() === this.context!.username!.toLowerCase();
              if ((owned && ['deleted', 'removed'].includes(status)) || this.recoverBody(post, native)) {
                this.nativeDecorations.set(native, true);
                this.decorateNative(post, native);
              }
            }
          }
          this.nativeObserver?.unobserve(node);
          if (older) deferred++;
          if (!virtualized && !this.publishedCards.has(itemKey(post)) && node.parentElement !== this.results)
            this.results!.append(node);
          continue;
        }
        if (!node.firstChild && !['ready', 'failed'].includes(node.dataset.rtNativeState!))
          node.append(this.placeholder());
        count++;
        // A newly fetched native duplicate may still be behind the merge gate.
        // Retain its displayed peer in the same slot until native handoff.
        if (pendingDuplicate && slot.parentElement === this.feed) continue;
        const value = sort === 'top' ? post.score : sort === 'hot' ? -rank.get(post.fullname)! : post.created;
        let lo = 0,
          hi = insertionPoints.length;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2),
            entry = insertionPoints[mid];
          if (sort === 'hot' ? entry.value < value : entry.value <= value) hi = mid;
          else lo = mid + 1;
        }
        const target = insertionPoints[lo]?.node || tail;
        if (!buckets.has(target)) buckets.set(target, []);
        buckets.get(target)!.push(slot);
      }
      // Reconcile only extension-owned cards. Reddit retains ownership and order of its nodes.
      for (const [target, nodes] of buckets) {
        let anchor = target;
        for (let i = nodes.length - 1; i >= 0; i--) {
          const node = nodes[i];
          if (
            !this.virtualNodes.has(node) &&
            (node.parentElement !== this.feed || node.nextElementSibling !== anchor)
          )
            this.feed!.insertBefore(node, anchor);
          anchor = node;
        }
      }
      for (const nodes of buckets.values())
        for (const node of nodes)
          if (node.dataset.rtNativeState === 'idle') {
            if (this.nativeObserver) this.nativeObserver.observe(node);
            else this.queueNative(node);
          }
      this.filterNativeEntries(entries);
      this.syncNativeRules(entries);
      this.summaryCounts = { count, deferred };
      this.updateActivityEmptyState();
      this.scheduleRecovery();
      if (this.emptyFeed) {
        this.emptyFeed.hidden =
          this.activityFilter !== 'all' || this.rtActive() || count > 0 || this.emptyWasHidden!;
        this.emptyFeed.toggleAttribute('data-rt-empty-suppressed', count > 0);
      }
      if (!this.busy && this.status!.dataset.error !== 'true') this.summarize();
      this.updateProfileLoading();
      this.capturePresentedFeed();
    });
  },

  // Search keeps Reddit's spacing (spec §30): its first result and no-results view sit 8px under the scope switcher.
  // The controls row is drawn inside the filter row, so it keeps no margins or flex box, and an empty toolbar
  // (display:contents in search) must not stop that margin from collapsing.
  /* Reddit's faceplate-timeago renders <time datetime title>6mo ago</time> into itself once Reddit has loaded its script,
       which some search pages (Removed comments, Media) never do. An element still empty shortly after drawing gets
       the same markup, so a row always shows its time. */
  timeFallback(this: Discovery, element: HTMLElement, ts: number) {
    setTimeout(() => {
      if (element.querySelector('time') || !element.parentNode || !Number.isFinite(ts)) return;
      const date = new Date(ts * 1000),
        seconds = Math.max(0, Math.floor(Date.now() / 1000 - ts)),
        format = new Intl.RelativeTimeFormat('en', { style: 'narrow', numeric: 'always' });
      const days = Math.floor(seconds / 86400),
        text =
          seconds < 60
            ? 'just now'
            : seconds < 3600
              ? format.format(-Math.floor(seconds / 60), 'minute')
              : seconds < 86400
                ? format.format(-Math.floor(seconds / 3600), 'hour')
                : days < 30
                  ? format.format(-days, 'day')
                  : days < 365
                    ? format.format(-Math.floor(days / 30), 'month')
                    : format.format(-Math.floor(days / 365), 'year');
      const node = document.createElement('time');
      node.setAttribute('datetime', date.toISOString());
      node.title = date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' });
      node.textContent = text;
      element.replaceWith(node);
    }, this.timeFallbackMs ?? 600);
  },

  syncSearchLayout(this: Discovery) {
    const search = this.isSearch();
    this.host?.toggleAttribute('data-rt-search', search);
    if (this.controlsTarget && this.controlsTarget.className !== 'contents') {
      this.controlsTarget.classList.toggle('my-md', !search);
      this.controlsTarget.classList.toggle('flex', !search);
    }
  },

  summarize(this: Discovery) {
    this.syncSearchLayout();
    if (this.isOwnList()) {
      this.summarizeOwnList();
      return;
    }
    const { count = 0, deferred = 0 } = this.summaryCounts || {},
      noun =
        this.context!.view === 'comments'
          ? count === 1
            ? 'comment'
            : 'comments'
          : this.context!.view === 'overview'
            ? count === 1
              ? 'item'
              : 'items'
            : count === 1
              ? 'post'
              : 'posts';
    const archiveView = this.activityFilter === 'deleted' && this.settings.archiveDiscovery,
      errors = Object.entries(this.sourceErrors || {})
        .filter(
          ([key, value]) =>
            value &&
            !key.startsWith('metadata-') &&
            !(archiveView && ['post', 'comment', 'comment-public', 'request'].includes(key))
        )
        .map(([, value]) => value);
    this.setStatus(
      errors.length
        ? errors.join(' ')
        : this.nativeBatch.blocked
          ? 'Reddit is limiting card requests. Select Refresh activity to retry.'
          : count
            ? `${count} ${this.archiveOnly ? 'archived' : this.blockedProfile ? 'public' : 'additional'} ${noun}${this.rtActive() ? ' · Search and archive coverage may be incomplete' : ''}`
            : this.busy || this.archiveBusy || this.hasMoreProfile()
              ? this.rtActive()
                ? 'No matches loaded yet'
                : 'Checking activity…'
              : this.rtActive()
                ? 'No matches in loaded activity'
                : 'Activity checked',
      errors.length > 0 || this.nativeBatch.blocked === true
    );
    if (this.isSearch() && !errors.length && !this.nativeBatch.blocked)
      this.setStatus(
        this.searchParsed!.invalid
          ? this.searchParsed!.errors.join('. ')
          : count
            ? count + ' results · Search and archive coverage may be incomplete'
            : 'Search and archive coverage may be incomplete',
        Boolean(this.searchParsed!.invalid)
      );
    if (this.isSearch()) {
      if (this.searchParsed!.invalid) this.sourceNotices.query = this.searchParsed!.errors.join('. ');
      // Local filtering stays in the status for assistive tech; search shows no banner above Reddit's first result.
      else delete this.sourceNotices.query;
    }
    // Quiet notes: a source paused on purpose, never a failure banner.
    if (this.notice) {
      const notes = [...new Set(Object.values(this.sourceNotices || {}).filter(Boolean))],
        text = notes.join(' · ');
      if (this.notice.textContent !== text) this.notice.textContent = text;
      this.notice.hidden = !notes.length;
      this.notice.title = notes.includes(publicBlockedNote)
        ? 'Reddit refused the extension’s logged-out comment search (HTTP 403). It is skipped for about 10 minutes; signed-in search, Reddit’s own feed and the archive keep loading.'
        : '';
    }
    if (this.archiveOnly || this.blockedProfile) this.updateArchiveSummary();
    if (this.archiveOnly && this.settings.archiveDiscovery) {
      this.archiveEmpty!.hidden =
        this.isSearch() ||
        this.activityFilter !== 'all' ||
        !this.archiveLoaded ||
        count > 0 ||
        this.renderedPosts.length > 0;
      this.archiveEmpty!.textContent =
        'No archived activity found for this username. Archive coverage may be incomplete.';
    } else if (this.blockedProfile) {
      this.archiveEmpty!.hidden =
        this.isSearch() ||
        this.activityFilter !== 'all' ||
        (!this.loaded && !this.archiveLoaded) ||
        count > 0 ||
        this.renderedPosts.length > 0;
      this.archiveEmpty!.textContent = 'No public activity found for this username.';
    }
    this.status!.title =
      (deferred
        ? `${deferred} older discoveries will appear when Reddit loads that part of the feed. `
        : '') +
      [
        ...new Set(
          Object.entries(this.sourceErrors || {})
            .filter(([key, value]) => key.startsWith('metadata-') && value)
            .map(([, value]) => value)
        ),
        'Search and archive coverage may be incomplete.'
      ].join(' ');
  },

  setStatus(this: Discovery, text: string, error = false) {
    if (
      this.isSearch() &&
      !this.isOwnList() &&
      !this.searchParsed?.invalid &&
      (this.searchReddit?.residual || this.searchArchiveLocal) &&
      !text.includes('filtered locally') &&
      !(error && this.sourceNotices?.query)
    )
      text +=
        ' · Some matches filtered locally' +
        (text.includes('may be incomplete') ? '' : ' · Results may be incomplete');
    this.status!.textContent = text;
    this.status!.dataset.error = String(error);
  }
};
