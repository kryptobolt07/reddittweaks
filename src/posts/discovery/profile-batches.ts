import type { Discovery } from './controller';
import type { DiscoveryPost, ProfileBatch, SourceRetry } from './types';
import { env } from './env';
import { profileBatchSize } from './constants';
import { button, itemKey, make } from './dom-helpers';
import { pageRoute } from './route-identity';

export const profileBatchesMethods = {
  render(this: Discovery, { reuseCards = false }: { reuseCards?: boolean } = {}) {
    if (this.isOwnList()) {
      this.renderOwnList();
      return;
    }
    return this.withFeedViewport(() => {
      this.renderVersion = (this.renderVersion || 0) + 1;
      // Old: only what every oldest-first stream has passed, so a later page never lands above cards already shown
      // (items loaded earlier for New, or a kind whose stream is behind, wait until the streams reach them).
      const oldCeiling = this.oldSort()
        ? Math.min(...this.kinds().map((kind) => this.oldCeiling?.get(kind) ?? -Infinity))
        : Infinity;
      // Hot and Top keep Reddit's ranking: archive items only add to the views that merge the archive.
      const mergesArchive =
        this.context!.sort === 'new' || this.freeMerge() || this.activityFilter !== 'all' || this.archiveOnly;
      const archivedForView: DiscoveryPost[] = [];
      for (const archived of this.archived.values()) {
        const key = itemKey(archived),
          mergedWithLive = this.live.has(key) || this.live.has(archived.fullname);
        if (mergedWithLive || (mergesArchive && (this.nodes.has(key) || !this.omitArchiveCard(archived))))
          archivedForView.push(archived);
      }
      const posts = this.oldSort()
        ? env.M.mergePosts(
            [],
            archivedForView.filter((post) => (Number(post.created) || 0) <= oldCeiling),
            { username: this.context!.username, visibleIds: [], sort: 'new' }
          ).reverse()
        : env.M.mergePosts(
            this.isSearch() && !this.clientSearchOn() ? [] : [...this.live.values()],
            archivedForView,
            {
              username: this.context!.username,
              visibleIds: this.visibleIds(),
              sort: this.effectiveSort(),
              range: this.isSearch() ? 'all' : this.context!.range
            }
          );
      this.renderedPosts = [];
      for (const post of posts) {
        const key = itemKey(post),
          previous = this.nodes.get(key);
        if (
          this.omitArchiveCard(post, previous) &&
          (!previous ||
            (this.feedSlot(previous) === previous && !this.activeProfileBatch?.nodes.includes(previous)))
        ) {
          if (previous) this.dropCard(key);
          continue;
        }
        this.renderedPosts.push(post);
        this.postMetadata.set(key, post);
        if (post.subredditIcon) globalThis.RTCommunityIcons?.prime?.(post.subreddit, post.subredditIcon);
        if (previous) {
          if (!reuseCards && previous.dataset.rtArchiveFallback === 'true')
            this.renderArchivedNative(post, previous);
          if (previous.dataset.rtNativeState === 'ready') this.decorateNative(post, previous);
        } else {
          const node = this.card(post, { staged: true });
          this.results.append(node);
          this.nodes.set(key, node);
        }
      }
      this.deduplicate();
      this.more.hidden = !this.hasMoreProfile();
      this.summarize();
      this.updateProfileLoading();
      this.updateActivityEmptyState();
      if (this.activeProfileBatch) this.settleProfileBatch();
      if (this.batchedProfile) this.advanceProfileBatch(this.forceProfileBatch === true);
      this.forceProfileBatch = false;
    });
  },

  pendingProfilePosts(this: Discovery) {
    const visible = this.visibleIds(),
      floor = this.publicationFloor();
    return this.renderedPosts.filter((post) => {
      const node = this.nodes.get(itemKey(post));
      return (
        node &&
        this.eligibleProfilePost(post, node) &&
        this.canPublishProfilePost(post, floor) &&
        (!this.publishedCards.has(itemKey(post)) ||
          !['ready', 'failed'].includes(node.getAttribute('data-rt-native-state')!)) &&
        !visible.has(post.fullname) &&
        node.getAttribute('data-deferred') !== 'older'
      );
    });
  },

  // The observer can miss a change (e.g. a filter collapsing the feed in an
  // unfocused window); a measurable loader on screen counts as visible too.
  profileTailVisible(this: Discovery) {
    const rect = this.loading!.getBoundingClientRect();
    return (
      (this.batchInView || (rect.height > 0 && !this.loading!.hidden)) &&
      rect.top <= innerHeight * 3 &&
      rect.bottom >= 0
    );
  },

  // Published cards actually on screen. Cards hidden by the current filter
  // (or as duplicates) must not count toward filling the first batch.
  shownPublished(this: Discovery) {
    let count = 0;
    for (const key of this.publishedCards) if (this.nodes.get(key)?.hidden === false) count++;
    return count;
  },

  primaryFailure(this: Discovery) {
    const archiveOnlyView = this.activityFilter === 'deleted' && this.settings.archiveDiscovery;
    return Object.entries(this.sourceErrors || {}).some(
      ([key, value]) =>
        value &&
        !/^(metadata-|recovery$)/.test(key) &&
        !(archiveOnlyView && !key.startsWith('archive-')) &&
        !(['post', 'comment', 'comment-public'].includes(key) && Object.values(this.redMore).some(Boolean))
    );
  },

  prefetchProfilePage(this: Discovery) {
    if (
      this.profileHandoff?.stage ||
      pageRoute()?.key !== this.context?.key ||
      (this.busy && this.archiveBusy) ||
      this.batchAutoPaused ||
      this.primaryFailure() ||
      this.nativeBatch.blocked ||
      !this.batchObserver ||
      !this.hasMoreProfile()
    )
      return;
    const initial = this.autoDiscover && (this.loaded || this.archiveLoaded) && !this.initialPrefetchDone;
    if (!initial && !this.profileTailVisible()) return;
    // Prime one additional cursor page on initial automatic discovery. Later
    // reads start two viewports ahead even between hydration batches. Keep
    // one bounded unpublished buffer, including native-horizon deferrals.
    const visible = this.visibleIds(),
      buffered = this.renderedPosts.filter(
        (post) => !this.publishedCards.has(itemKey(post)) && !visible.has(post.fullname)
      ).length;
    if (buffered < profileBatchSize && this.loadMore() && initial) this.initialPrefetchDone = true;
  },

  continueProfile(this: Discovery, force = false) {
    // A native continuation halo can remain mounted before its request starts.
    // It owns the visible loader, but must not block preparing our next page.
    // One provider's request in flight never blocks the other provider.
    if (this.profileHandoff?.stage || (this.busy && this.archiveBusy)) return;
    if (this.batchedProfile) {
      this.prefetchProfilePage();
      return this.advanceProfileBatch(force);
    }
    if (this.hasMoreProfile() && !this.batchAutoPaused) this.loadMore();
  },

  updateProfileLoading(this: Discovery) {
    // The loader follows the page kind (search skeleton or profile halo) once the route is known.
    if (this.loading && this.context && !this.isOwnList()) {
      const halo = this.loading.querySelector<HTMLElement>('.rt-native-loading'),
        want = this.isSearch() ? 'search' : 'feed';
      if (halo && (halo.dataset.rtLoader || 'feed') !== want) {
        const next = this.feedLoader();
        next.hidden = halo.hidden;
        halo.replaceWith(next);
      }
    }
    if (this.isOwnList()) {
      // The tail owns the next saved page. Native cards still use the renderer's bounded slots.
      const page = this.listState?.localPage;
      const drawing =
        Boolean(this.context!.section) &&
        !this.nativeBatch.blocked &&
        Boolean(this.nativeBatch.active || this.nativeBatch.queue.length) &&
        (page
          ? !page.hasDrawn
          : ![...this.nodes.values()].some(
              (node) =>
                !node.hidden &&
                !node.hasAttribute('data-rt-order-pending') &&
                ['ready', 'failed'].includes(node.dataset.rtNativeState!)
            ));
      const canAuto = page?.next && !page.error && typeof IntersectionObserver === 'function';
      const top = this.syncRemovedTopLoader(),
        hidden =
          top ||
          ((!this.listState?.loading || this.listState.walkPaused) &&
            !this.listState?.hiddenHistory &&
            !drawing &&
            !page?.pending &&
            !canAuto);
      if (this.loading && this.loading.hidden !== hidden) this.loading.hidden = hidden as boolean;
      if (page && this.more) {
        const hide =
          !(page.error || ((page.next || this.listState!.hiddenHistory) && !this.historyObserver)) ||
          page.pending;
        const label = page.error ? 'Retry loading' : 'Load more';
        if (this.more.hidden !== hide) this.more.hidden = hide as boolean;
        if (this.more.textContent !== label) this.more.textContent = label;
        if (!this.more.hasAttribute('data-rt-ui')) this.more.dataset.rtUi = 'profile-page-more';
        if (!this.more.hidden && this.more.parentElement !== this.feed) this.loading!.after(this.more);
      }
      return;
    }
    if (!this.feed || !this.loading) return;
    const pending = this.batchedProfile && this.pendingProfilePosts().length > 0,
      more = this.hasMoreProfile();
    const paused =
      this.nativeBatch.blocked ||
      ((this.batchAutoPaused || this.primaryFailure()) && !pending && !this.activeProfileBatch);
    const work =
      this.busy ||
      this.archiveBusy ||
      this.activeProfileBatch ||
      this.nativeBatch.active ||
      this.nativeBatch.queue.length ||
      this.metadataPending ||
      this.recoveryActive;
    // Quick retries stay behind the normal loader; only long waits or repeated failures get a note.
    const retrying = this.waitingRetries().filter((entry) => entry.visible !== false),
      continuation = Boolean(
        work || pending || more || this.mergePendingNodes.size || this.waitingRetries().length
      );
    const nativeLoading = this.nativeFeedLoading(),
      owner = nativeLoading ? 'native' : 'extension',
      halo = this.loading.querySelector<HTMLElement>('.rt-native-loading'),
      quiet = nativeLoading || ((paused || retrying.length > 0) && !work);
    const archiveView = this.activityFilter === 'deleted' && this.settings.archiveDiscovery,
      failedArchive = this.kinds().filter((kind) => this.sourceErrors['archive-' + kind]),
      failedSearch =
        !archiveView &&
        ['post', 'comment', 'comment-public', 'overview'].some((key) => this.sourceErrors[key]);
    let message = '',
      action: (() => unknown) | null = null,
      label = '';
    if (paused && !work) {
      if (archiveView && failedArchive.length) {
        message = 'Some archived items couldn’t be loaded. Existing results are kept.';
        label = 'Retry loading';
        action = () => {
          for (const kind of failedArchive) delete this.sourceErrors['archive-' + kind];
          this.batchAutoPaused = false;
          this.archiveMore = Object.fromEntries(
            Object.entries(this.archiveMore).concat(failedArchive.map((kind) => [kind, true]))
          );
          return this.archiveBusy
            ? undefined
            : (this.archiveRun = this.archivePage({ more: true, only: failedArchive }));
        };
      } else if (failedSearch) {
        message = 'Some search results couldn’t be loaded. Existing results are kept.';
        label = 'Retry loading';
        action = () => this.loadReddit({ retry: true });
      } else {
        message = 'Loading paused.';
        label = 'Retry loading';
        action = () => this.discover.click();
      }
    } else if (retrying.length && !work) {
      const soonest = new Map<string | undefined, SourceRetry>();
      for (const entry of retrying)
        if (!soonest.has(entry.provider) || entry.at < soonest.get(entry.provider)!.at)
          soonest.set(entry.provider, entry);
      message = [...soonest.values()].map((entry) => entry.note).join(' ');
      label = 'Retry now';
      action = () => {
        this.archiveForceUntil = Date.now() + 5000;
        for (const [key, entry] of this.sourceRetries) if (entry.timer) this.retrySource(key);
      };
    }
    // The button always runs the latest action.
    this.noteAction = action;
    // Most calls change nothing; only a real change pays for the viewport
    // transaction (which reads layout to keep the reading position).
    const note = this.loading.querySelector<HTMLElement>('[data-rt-continuation-note]');
    const dirty =
      this.loading.parentElement !== this.feed ||
      this.loading !== this.feed.lastElementChild ||
      this.loading.hidden === continuation ||
      this.feed.dataset.rtLoadingOwner !== owner ||
      (Boolean(halo) && halo!.hidden !== quiet) ||
      Boolean(message) !== Boolean(note) ||
      (Boolean(note) && note!.dataset.message !== message);
    if (dirty)
      this.withFeedViewport(() => {
        if (this.loading!.parentElement !== this.feed || this.loading !== this.feed!.lastElementChild)
          this.feed!.append(this.loading!);
        if (this.loading!.hidden === continuation) this.loading!.hidden = !continuation;
        if (this.feed!.dataset.rtLoadingOwner !== owner) this.feed!.dataset.rtLoadingOwner = owner;
        if (halo && halo.hidden !== quiet) halo.hidden = quiet;
        let current = this.loading!.querySelector<HTMLElement>('[data-rt-continuation-note]');
        if (message) {
          if (!current) {
            current = make('div', 'rt-feed-note');
            current.dataset.rtContinuationNote = 'true';
            current.setAttribute('role', 'status');
            this.loading!.append(current);
          }
          if (current.dataset.message !== message) {
            current.dataset.message = message;
            const retry = button(label, () => this.noteAction?.());
            retry.className =
              label === 'Retry now'
                ? 'button button-small button-plain'
                : 'button button-small button-bordered';
            current.replaceChildren(make('span', 'rt-feed-note-text', message), retry);
          }
        } else current?.remove();
      });
    this.more.hidden = !continuation || Boolean(this.batchObserver && (!paused || this.isSearch()));
    this.more.disabled = Boolean(this.busy || this.archiveBusy || (this.activeProfileBatch && !paused));
    const staging = this.profileHandoff?.stage,
      firstBlocked =
        this.blockedProfile && document.documentElement.hasAttribute('data-rt-profile-scope-pending');
    if (staging || firstBlocked) {
      const initialReady =
        !work &&
        (!pending || this.shownPublished() >= profileBatchSize) &&
        (this.loaded || this.archiveLoaded) &&
        !this.mergePendingNodes.size;
      const settled =
        this.nativeBatch.blocked ||
        (!work && (Boolean(message) || (initialReady && !continuation && !nativeLoading)));
      if (staging)
        this.updateProfileHandoff({
          ready: Boolean(this.profileHandoff!.activity) || initialReady,
          settled
        });
      if (firstBlocked && pageRoute()?.key === this.context!.key && (settled || this.hasProfileActivity()))
        globalThis.RTProfileNoticeGuard?.completeBlockedProfile(this.context!.username!);
    }
    if (pending && !this.activeProfileBatch && !paused && this.shownPublished() < profileBatchSize) {
      this.advanceProfileBatch();
      return;
    }
    this.prefetchProfilePage();
    if (
      !this.activeProfileBatch &&
      !(this.busy && this.archiveBusy) &&
      !paused &&
      this.batchObserver &&
      !this.loading.hidden &&
      !this.batchFrame
    ) {
      const generation = this.generation;
      this.batchFrame = requestAnimationFrame(() => {
        this.batchFrame = null;
        if (generation === this.generation && this.host?.isConnected && this.profileTailVisible())
          this.continueProfile();
      });
    }
    this.updateActivityEmptyState();
  },

  advanceProfileBatch(this: Discovery, force = false) {
    if (!this.batchedProfile || pageRoute()?.key !== this.context?.key) return;
    if (force) {
      this.batchAutoPaused = false;
      if (this.nativeBatch.blocked) {
        this.nativeBatch.blocked = false;
        this.nativeBatch.serverRetryAt = 0;
        this.drainNative(this.nativeBatch);
      }
    }
    if (
      this.activeProfileBatch ||
      this.nativeBatch.blocked ||
      (this.batchAutoPaused && !this.pendingProfilePosts().length)
    )
      return;
    if (
      !force &&
      this.shownPublished() >= profileBatchSize &&
      (!this.batchObserver || !this.profileTailVisible())
    )
      return;
    const posts = this.pendingProfilePosts().slice(0, profileBatchSize);
    if (!posts.length) {
      if (this.profileHandoff?.stage) return;
      const visible = this.visibleIds(),
        floor = this.publicationFloor(),
        waitingBoundary = this.renderedPosts.some(
          (p) =>
            !visible.has(p.fullname) &&
            !this.publishedCards.has(itemKey(p)) &&
            this.nodes.get(itemKey(p))?.dataset.deferred !== 'older' &&
            this.eligibleProfilePost(p, this.nodes.get(itemKey(p))) &&
            !this.canPublishProfilePost(p, floor)
        );
      if (
        !waitingBoundary &&
        !this.mergePendingNodes.size &&
        this.renderedPosts.some((p) => this.nodes.get(itemKey(p))?.dataset.deferred === 'older')
      )
        return;
      if (this.hasMoreProfile() && (force || (this.batchObserver && this.profileTailVisible())))
        this.loadMore();
      return;
    }
    const group = (this.activeProfileBatch = {
      generation: this.generation,
      nodes: posts.map((p) => this.nodes.get(itemKey(p))!),
      posts,
      enriching: false
    });
    this.loading!.hidden = false;
    for (const node of group.nodes)
      if (!['ready', 'failed'].includes(node.dataset.rtNativeState!)) this.queueNative(node);
    this.settleProfileBatch();
  },

  settleProfileBatch(this: Discovery) {
    const group = this.activeProfileBatch;
    if (
      !group ||
      group.enriching ||
      group.generation !== this.generation ||
      pageRoute()?.key !== this.context?.key
    )
      return;
    const visible = this.visibleIds(),
      floor = this.publicationFloor();
    let ready = 0;
    while (
      ready < group.nodes.length &&
      this.canPublishProfilePost(this.postMetadata.get(group.nodes[ready].dataset.key!)!, floor) &&
      (['ready', 'failed'].includes(group.nodes[ready].dataset.rtNativeState!) ||
        visible.has(group.nodes[ready].dataset.fullname!))
    )
      ready++;
    if (!ready) return;
    // Publish only the ready prefix. A slow later card cannot hold earlier
    // content behind a whole-page barrier or reorder the feed on completion.
    // Native cards already on screen before this publish; only insertions above
    // one of them are animated.
    const shown = new Set(
      this.nativeEntries()
        .filter(
          (e) =>
            !e.node.hidden &&
            !e.node.hasAttribute('data-rt-order-pending') &&
            !e.node.hasAttribute('data-rt-filter-hidden')
        )
        .map((e) => e.top)
    );
    const entering = group.nodes.splice(0, ready);
    for (const node of entering) this.publishedCards.add(node.dataset.key!);
    if (!group.nodes.length) this.finishProfileBatch(group);
    const staging = this.profileHandoff?.stage;
    this.deduplicate();
    if (!staging) this.animateEntrance(entering, shown);
    this.updateProfileLoading();
    return true;
  },

  finishProfileBatch(this: Discovery, group: ProfileBatch) {
    group.enriching = true;
    this.activeProfileBatch = null;
    const current = () =>
      group.generation === this.generation &&
      pageRoute()?.key === this.context?.key &&
      this.host?.isConnected;
    this.replyEnrichment = Promise.resolve(this.replyEnrichment)
      .catch(() => {})
      .then(() => {
        if (current())
          return this.enrichReplyContexts(
            group.posts.filter((post) => this.nodes.has(itemKey(post))),
            current
          );
      });
  }
};
