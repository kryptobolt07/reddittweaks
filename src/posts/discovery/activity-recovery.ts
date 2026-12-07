import type { Discovery } from './controller';
import { env } from './env';
import { FEED_TRIGGER } from './constants';
import { itemKey, make } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { DiscoveryPost, SourceError } from './types';

type H = HTMLElement;
type StatusInput = Pick<DiscoveryPost, 'fullname' | 'status'> & { kind?: string };
interface RecoveryCandidate {
  id: string;
  node: HTMLElement | undefined;
  kind: string;
  status: RTNormalizedPost['status'];
  native?: Element | null;
}

interface ActivityRecoveryMethods {
  openDatePicker(this: Discovery, dropdown?: Element | null): void;
  ensureActivityArchive(this: Discovery): void;
  updateActivityEmptyState(this: Discovery): void;
  nativeRestrictions(
    this: Discovery,
    native?: Element | null
  ): {
    over18: boolean;
    spoiler: boolean;
    restricted: boolean;
  };
  watchRecovery(this: Discovery, node: Element): void;
  stopWatchingRecovery(this: Discovery, node: Element): boolean;
  recoveryInView(this: Discovery, node?: HTMLElement | null): boolean;
  scheduleRecovery(this: Discovery): void;
  verifiedStatus(this: Discovery, post: StatusInput, native?: Element | null): RTNormalizedPost['status'];
  eligibleProfilePost(this: Discovery, post: DiscoveryPost, node?: HTMLElement | null): boolean;
  omitArchiveCard(this: Discovery, post: DiscoveryPost, node?: HTMLElement | null): boolean;
  matchesActivity(
    this: Discovery,
    post: DiscoveryPost,
    node?: HTMLElement | null,
    visible?: Set<string>
  ): boolean;
  syncActivityPresentation(this: Discovery): void;
}

export const activityRecoveryMethods: ActivityRecoveryMethods = {
  // Calendar for Custom…: the same one as everywhere (docs/date-picker-mobile-spec.md).
  openDatePicker(this: Discovery, dropdown?: Element | null) {
    const Picker = globalThis.RCSDatePicker;
    if (!Picker) return;
    this.rtPicker?.close(false);
    const picker = (this.rtPicker = Picker.hosted({
      label: 'Filter activity by date',
      anchor: () => dropdown?.querySelector(FEED_TRIGGER),
      onChange: (bounds) => {
        const next = globalThis.RTFeedFilters!.clone(
          this.rtFilters || (globalThis.RTFeedFilters!.empty() as RTFeedFilterState)
        );
        next.date = Picker.toRange(bounds);
        this.setFilters(next);
      },
      onClose: () => {
        if (this.rtPicker === picker) this.rtPicker = null;
      }
    }));
    picker.applied = Picker.fromRange(this.rtFilters?.date);
    picker.show();
  },

  ensureActivityArchive(this: Discovery) {
    if (this.isOwnList()) return;
    if (
      this.activityFilter !== 'deleted' ||
      !this.settings.archiveDiscovery ||
      this.archiveLoaded ||
      this.activityArchiveAttempted ||
      this.archiveBusy
    )
      return;
    this.activityArchiveAttempted = true;
    this.loadArchive();
  },

  updateActivityEmptyState(this: Discovery) {
    if (this.isOwnList()) return;
    if (!this.feed || (!this.isSearch() && this.activityFilter === 'all' && !this.rtActive())) {
      if (this.activityEmpty) this.activityEmpty.hidden = true;
      return;
    }
    const nativeMatches = this.nativeEntries().some(
      (e) => !e.node.hidden && !e.node.hasAttribute('data-rt-filter-hidden')
    );
    const ownMatches = [...this.nodes.values()].some(
      (n) => !n.hidden && this.feedSlot(n).parentElement === this.feed
    );
    const working =
      this.waitingRetries().length ||
      this.busy ||
      this.archiveBusy ||
      this.activeProfileBatch ||
      this.metadataPending ||
      this.recoveryActive ||
      this.nativeBatch.active ||
      this.nativeBatch.queue.length ||
      this.nativeFeedLoading();
    const errors =
      Object.values(this.sourceErrors || {}).some(Boolean) || this.status?.dataset.error === 'true';
    const show =
      !nativeMatches &&
      !ownMatches &&
      !working &&
      !errors &&
      !this.hasMoreProfile() &&
      (this.loaded || this.archiveLoaded);
    if (this.isSearch()) {
      if (this.activityEmpty) this.activityEmpty.hidden = true;
      this.updateSearchEmpty(show, 'searchEmpty');
      return;
    }
    if (!show) {
      if (this.activityEmpty) this.activityEmpty.hidden = true;
      return;
    }
    if (!this.activityEmpty) {
      const empty = (this.activityEmpty = make(
        'div',
        'mt-[100px] flex justify-center items-center flex-col'
      ));
      empty.dataset.rtUi = 'activity-empty';
      empty.setAttribute('role', 'status');
      // Reddit's native rpl empty-state structure; a separate identity keeps the
      // profile privacy-notice guard from capturing this adapted presentation.
      const root = make('div', 'flex flex-col items-center w-full');
      root.setAttribute('rpl', '');
      const creative = make('div', 'w-full flex flex-col items-center overflow-hidden box-border');
      creative.dataset.testid = 'empty-state-creative';
      const image = make('img', 'mb-0 mt-lg mb-lg');
      image.src = 'https://www.redditstatic.com/shreddit/assets/snoo_wave.png';
      image.alt = 'Image of a Snoo waving';
      image.width = 128;
      image.loading = 'lazy';
      creative.append(image);
      const body = make('div', 'flex flex-col w-full items-center box-border px-md gap-md pb-md'),
        copy = make('div', 'max-w-[480px] flex flex-col items-center text-center');
      this.emptyTitle = make('div', 'text-title-2 text-neutral-content-strong');
      this.emptyTitle.setAttribute('role', 'heading');
      this.emptyTitle.setAttribute('aria-level', '2');
      copy.append(
        this.emptyTitle,
        make(
          'div',
          'text-body-1 text-neutral-content-weak',
          'In loaded activity. Search and archive coverage may be incomplete.'
        )
      );
      body.append(copy);
      root.append(creative, body);
      empty.append(root);
      const template = (globalThis.RTProfileNoticeGuard?.emptyTemplate?.() ||
        this.emptyFeed?.cloneNode(true)) as Element | undefined;
      if (
        template?.querySelector('[data-testid="empty-state-creative"]') &&
        template.querySelector('[role="heading"],h2')
      ) {
        empty.className = template.className;
        empty.replaceChildren(...template.childNodes);
        for (const child of empty.querySelectorAll('[id]')) child.removeAttribute('id');
        this.emptyTitle = empty.querySelector<H>('[role="heading"],h2');
        const description = empty.querySelector('.text-body-1');
        if (description)
          description.textContent = 'In loaded activity. Search and archive coverage may be incomplete.';
      }
      this.feed.before(empty);
    }
    const noun =
      this.context!.view === 'comments'
        ? 'comments'
        : this.context!.view === 'posts'
          ? 'posts'
          : 'posts or comments';
    const text = this.isSearch()
      ? this.context!.q
        ? 'Hm... we couldn\'t find any results for "' + this.context!.q + '"'
        : 'No ' + (this.searchKind() === 'comment' ? 'comments' : 'posts') + ' found'
      : this.blockedDeletedUnavailable()
        ? 'Deleted activity needs the archive'
        : 'No ' + (this.activityFilter === 'all' ? '' : this.activityFilter + ' ') + noun + ' found';
    if (this.emptyTitle!.textContent !== text) this.emptyTitle!.textContent = text;
    this.activityEmpty.hidden = false;
  },

  nativeRestrictions(this: Discovery, native?: Element | null) {
    const over18 = Boolean(native?.matches('[nsfw],[is-nsfw],[over-18]')),
      spoiler = Boolean(native?.hasAttribute('spoiler'));
    return {
      over18,
      spoiler,
      restricted:
        over18 || spoiler || Boolean(native?.querySelector('shreddit-content-gate,[slot="nsfw-blocker"]'))
    };
  },

  watchRecovery(this: Discovery, node: Element) {
    if (typeof IntersectionObserver !== 'function' || this.recoveryObserved.has(node)) return;
    if (!this.recoveryObserver) {
      const observer = (this.recoveryObserver = new IntersectionObserver(
        (entries) => {
          if (observer !== this.recoveryObserver) return;
          let near = false;
          for (const entry of entries) {
            if (!entry.target.isConnected) this.stopWatchingRecovery(entry.target);
            else if (entry.isIntersecting) near = true;
          }
          if (near) this.scheduleRecovery();
        },
        { rootMargin: '200px' }
      ));
    }
    this.recoveryObserved.add(node);
    this.recoveryObserver.observe(node);
  },

  stopWatchingRecovery(this: Discovery, node: Element) {
    if (!this.recoveryObserved?.delete(node)) return false;
    this.recoveryObserver?.unobserve(node);
    return true;
  },

  recoveryInView(this: Discovery, node?: HTMLElement | null) {
    if (!node) return false;
    const slot = this.feedSlot(node);
    if (!slot.isConnected || slot.hidden || slot.hasAttribute('data-rt-filter-hidden')) return false;
    const rect = slot.getBoundingClientRect();
    if (rect.bottom >= 0 && rect.top <= innerHeight + 200) return true;
    this.watchRecovery(slot);
    return false;
  },

  scheduleRecovery(this: Discovery) {
    if (this.isOwnList()) return;
    if (
      this.isSearch() ||
      this.context?.kind !== 'profile' ||
      !this.settings.archiveDiscovery ||
      !this.settings.restoreDeletedContent ||
      this.archiveOnly ||
      this.recoveryTimer ||
      this.recoveryActive ||
      this.sourceRetries?.get('recovery')?.timer
    )
      return;
    const candidates = new Map<string, RecoveryCandidate>();
    for (const post of this.renderedPosts || []) {
      const key = itemKey(post);
      if (post.archivedBody || this.archived.has(key) || this.recoveryChecked.has(post.fullname)) continue;
      const node = this.nodes.get(key),
        status = this.verifiedStatus(post, node?.querySelector('shreddit-post,shreddit-profile-comment'));
      if (['deleted', 'removed'].includes(status) && this.recoveryInView(node))
        candidates.set(post.fullname, {
          id: post.id,
          node,
          kind: post.kind === 'comment' ? 'comment' : 'post',
          status
        });
    }
    for (const entry of this.nativeEntries()) {
      const original = this.virtualOriginal(entry.node),
        native = original.matches('shreddit-post,shreddit-profile-comment')
          ? original
          : original.querySelector('shreddit-post,shreddit-profile-comment'),
        kind = native?.matches('shreddit-profile-comment') ? 'comment' : 'post',
        status = this.verifiedStatus({ fullname: entry.fullname, kind, status: 'unknown' }, native);
      if (
        ['deleted', 'removed'].includes(status) &&
        !this.recoveryChecked.has(entry.fullname) &&
        !this.archived.has(kind === 'comment' ? entry.fullname : entry.fullname?.replace(/^t3_/, '')) &&
        this.recoveryInView(entry.node)
      )
        candidates.set(entry.fullname, {
          id: entry.fullname?.replace(/^t[13]_/, ''),
          kind,
          status,
          node: entry.node,
          native
        });
    }
    if (!candidates.size) return;
    const generation = this.generation,
      context = this.context;
    this.recoveryTimer = setTimeout(async () => {
      this.recoveryTimer = null;
      if (generation !== this.generation) return;
      this.recoveryActive = true;
      this.updateProfileLoading();
      const current = () =>
        generation === this.generation &&
        pageRoute()?.key === context.key &&
        this.settings.archiveDiscovery &&
        this.settings.restoreDeletedContent;
      // Ids count as checked only once the archive has answered; a failed request leaves them for the retry.
      let group: [string, RecoveryCandidate][] = [];
      try {
        for (const kind of ['post', 'comment']) {
          group = [...candidates.entries()]
            .filter(([, p]) => p.kind === kind && this.recoveryInView(p.node))
            .slice(0, 25);
          if (!group.length) continue;
          const result = await this.archive({
            action: 'archive-recover',
            username: context.username,
            kind,
            ids: group.map(([, p]) => p.id)
          });
          if (!current()) return;
          for (const [id] of group) this.recoveryChecked.add(id);
          this.clearSourceRetries((name) => name === 'recovery');
          for (const raw of result.posts || []) {
            const archived = env.M.normalizeItem(raw, { source: 'arctic-shift' }) as DiscoveryPost | null;
            if (!archived || archived.author.toLowerCase() !== context.username.toLowerCase()) continue;
            const proof = candidates.get(archived.fullname);
            if (!proof) continue;
            if (!this.archived.has(itemKey(archived))) this.recoveredKeys.add(itemKey(archived));
            this.archived.set(itemKey(archived), archived);
            const existing = this.live.get(itemKey(archived));
            const restrictions = this.nativeRestrictions(
              proof.native ||
                proof.node?.querySelector('shreddit-post,shreddit-profile-comment') ||
                proof.node
            );
            this.live.set(itemKey(archived), {
              ...archived,
              ...existing,
              over18: archived.over18 || existing?.over18 || restrictions.over18,
              spoiler: archived.spoiler || existing?.spoiler || restrictions.spoiler,
              source: 'reddit',
              status: proof.status,
              body: '[' + (proof.status === 'removed' ? 'removed' : 'deleted') + ']'
            });
          }
          delete this.sourceErrors.recovery;
          this.render();
        }
      } catch (error) {
        if (current()) {
          // A busy or briefly unavailable archive is retried quietly with backoff.
          if (
            this.transientFailure(error as SourceError, 'archive') &&
            this.scheduleSourceRetry('recovery', error as SourceError, 'archive')
          )
            return;
          for (const [id] of group) this.recoveryChecked.add(id);
          this.sourceErrors.recovery = (error as Error).message;
          this.setStatus('Archived details could not be loaded. Select Refresh activity to retry.', true);
        }
      } finally {
        if (generation === this.generation) {
          this.recoveryActive = false;
          this.updateProfileLoading();
          this.updateActivityEmptyState();
          this.scheduleRecovery();
        }
      }
    }, 80);
  },

  verifiedStatus(this: Discovery, post: StatusInput, native?: Element | null) {
    if (['deleted', 'removed'].includes(post.status)) return post.status;
    const stored = this.postStatuses.get(post.fullname);
    if (!native) return stored || post.status;
    const state = native.getAttribute('item-state')?.toLowerCase(),
      body = native.querySelector(
        post.kind === 'comment' ? '[id$="-post-rtjson-content"],.md' : '[slot="text-body"]'
      ),
      text =
        body?.querySelector('[data-rt-original-text]')?.getAttribute('data-rt-original-text') ||
        body?.textContent?.trim();
    // The restored body keeps Reddit's original notice in data-rt-original-text.
    const status = (env.M.domStatus(native) || env.M.noticeStatus(text)) as RTNormalizedPost['status'] | '';
    if (status) this.postStatuses.set(post.fullname, status as 'available' | 'deleted' | 'removed');
    return status || stored || post.status;
  },

  eligibleProfilePost(this: Discovery, post: DiscoveryPost, node?: HTMLElement | null) {
    // Search metadata omits the true type. Hydrate the native fragment before
    // applying type/media filters; date and community still narrow candidates.
    if (!this.filterMatch(post, { hydrate: this.isSearch() })) return false;
    if (this.activityFilter !== 'deleted') return true;
    const status = this.verifiedStatus(post, node?.querySelector('shreddit-post,shreddit-profile-comment'));
    // Only Reddit-proven deletions or removals qualify for a Deleted card.
    return ['deleted', 'removed'].includes(status);
  },

  omitArchiveCard(this: Discovery, post: DiscoveryPost, node?: HTMLElement | null) {
    return (
      this.activityFilter === 'deleted' &&
      post.source === 'arctic-shift' &&
      !['deleted', 'removed'].includes(
        this.verifiedStatus(post, node?.querySelector('shreddit-post,shreddit-profile-comment'))
      )
    );
  },

  matchesActivity(
    this: Discovery,
    post: DiscoveryPost,
    node?: HTMLElement | null,
    visible: Set<string> = this.visibleIds()
  ) {
    if (!this.filterMatch(post)) return false;
    if (this.activityFilter === 'all') return true;
    const status = this.verifiedStatus(
      post,
      node?.matches?.('shreddit-post,shreddit-profile-comment')
        ? node
        : node?.querySelector('shreddit-post,shreddit-profile-comment')
    );
    if (this.isSearch() && this.activityFilter === 'hidden')
      return post.source === 'arctic-shift' && status === 'available' && !this.live.has(itemKey(post));
    if (this.blockedProfile && this.activityFilter === 'hidden')
      return (
        !['deleted', 'removed'].includes(status) &&
        !this.blockedListed?.has(post.fullname) &&
        this.blockedListingCovers(post)
      );
    return this.activityFilter === 'deleted'
      ? ['deleted', 'removed'].includes(status)
      : (post.source === 'reddit' || status === 'available') &&
          !['deleted', 'removed'].includes(status) &&
          !visible.has(post.fullname);
  },

  syncActivityPresentation(this: Discovery) {
    if (this.isOwnList()) return;
    if (!this.feed) return;
    if (this.activityFilter === 'all') this.feed.removeAttribute('data-rt-activity');
    else if (this.feed.dataset.rtActivity !== this.activityFilter)
      this.feed.dataset.rtActivity = this.activityFilter;
  }
};
