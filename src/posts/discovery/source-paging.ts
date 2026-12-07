import type { Discovery } from './controller';
import { env } from './env';
import { profileBatchSize, quietRetries, retryLimit } from './constants';
import { elementChildren, itemKey } from './dom-helpers';
import { pageRoute } from './route-identity';
import type {
  ArchiveOptions,
  DiscoveryPost,
  FeedViewport,
  LoadRedditOptions,
  SourceError,
  SourceRetry
} from './types';

export const sourcePagingMethods = {
  // Archive and Reddit search streams load independently; neither waits for
  // the other's request to finish.
  // Archive pages are chronological, so they merge automatically only into
  // New (and Deleted); Hot/Top keep Reddit's ranking without archive filler.
  refreshActivity(this: Discovery, { force = false }: Pick<LoadRedditOptions, 'force'> = {}) {
    if (this.isOwnList()) return this.loadOwnList();
    if (this.isSearch()) {
      if (this.searchParsed!.invalid) {
        this.summarize();
        if (this.blockedProfile) {
          this.updateProfileHandoff({ settled: true });
          globalThis.RTProfileNoticeGuard?.completeBlockedProfile(this.context!.username!);
        }
        return;
      }
      return Promise.all([
        this.clientSearchOn() ? this.loadReddit({ force }) : undefined,
        this.loadArchive()
      ]);
    }
    const merge =
      this.settings.archiveDiscovery &&
      !this.archiveOnly &&
      (this.blockedProfile ||
        this.context?.sort === 'new' ||
        this.activityFilter === 'deleted' ||
        this.oldSort());
    const reddit = this.oldSort() ? undefined : this.loadReddit({ force }),
      archive = merge ? this.loadArchive() : undefined;
    return Promise.all([reddit, archive]);
  },

  async archivePage(this: Discovery, { more = false, only = null }: ArchiveOptions = {}): Promise<void> {
    if (!more || !this.oldCeiling) this.oldCeiling = new Map();
    if (!more) {
      this.initialPrefetchDone = false;
      if (!this.busy) this.pages = 0;
      for (const key of Object.keys(this.sourceErrors))
        if (key.startsWith('archive-')) delete this.sourceErrors[key];
      this.clearSourceRetries((key) => key.startsWith('archive-'));
    }
    const generation = this.generation,
      current = () =>
        generation === this.generation && pageRoute()?.key === this.context?.key && this.host?.isConnected;
    const sig = more ? (this.archiveSig ??= this.archiveSigNow()) : (this.archiveSig = this.archiveSigNow());
    const frontier = this.publicationFloor(),
      kinds = only
        ? this.kinds().filter((kind) => only.includes(kind))
        : this.kinds().filter(
            (kind) =>
              !more ||
              (this.archiveMore[kind] &&
                (this.context!.sort !== 'new' ||
                  (this.sourceFrontiers.get('archive-' + kind)?.floor ?? Infinity) >= frontier))
          );
    for (const kind of kinds) {
      if (!more) this.sourceFrontiers.delete('archive-' + kind);
      this.sourcePending.add('archive-' + kind);
      this.sourceStartedAt.set('archive-' + kind, Date.now());
    }
    if (kinds.length) this.scheduleGate(this.sourceWaitMs);
    this.archiveBusy = true;
    this.batchAutoPaused = false;
    this.setStatus('Checking archived activity…');
    this.updateProfileLoading();
    this.discover.disabled = true;
    if (this.archiveButton) this.archiveButton.disabled = true;
    this.more.disabled = true;
    this.updateActivityEmptyState();
    try {
      const warnings: string[] = [];
      await Promise.all(
        kinds.map(async (kind) => {
          this.pages++;
          try {
            const result = await this.archiveFetch(kind, more);
            if (!current()) return;
            const page: DiscoveryPost[] = [];
            for (const raw of result.posts || []) {
              const p =
                result.normalized && raw.fullname && raw.source
                  ? raw
                  : env.M.normalizeItem(raw, { source: 'arctic-shift' });
              if (p) {
                this.archived.set(itemKey(p), p);
                page.push(p);
              }
            }
            // The filters changed while this page was loading: keep its items, drop its cursor.
            if (sig !== this.archiveSig) {
              this.render();
              return;
            }
            this.noteSearched(result);
            this.beforeByKind[kind] = result.before;
            this.archiveMore[kind] = Boolean(result.hasMore && !result.cursorStalled);
            // Old reads oldest first: remember how far up each kind's stream has come (all the way once it ends).
            if (this.oldSort()) {
              const top = page.reduce((max, p) => Math.max(max, Number(p.created) || 0), -Infinity);
              this.oldCeiling!.set(
                kind,
                this.archiveMore[kind] ? Math.max(this.oldCeiling!.get(kind) ?? -Infinity, top) : Infinity
              );
            }
            this.archiveLoaded = true;
            this.moreArchive = Object.values(this.archiveMore).some(Boolean);
            this.noteSourcePage('archive-' + kind, page, this.archiveMore[kind]);
            delete this.sourceErrors['archive-' + kind];
            this.clearSourceRetries((key) => key === 'archive-' + kind);
            // Hidden and Deleted check eligibility before card rendering. All
            // activity gets status from the cards as they become visible.
            if (page.length && this.checkArchiveStatusInFilter())
              this.verifyArchiveStatuses(page, { force: !more });
            this.render();
            if (result.cursorStalled) {
              this.sourceErrors['archive-' + kind] =
                'Archive pagination stopped at an ambiguous timestamp. History is incomplete.';
              warnings.push(this.sourceErrors['archive-' + kind]);
            }
          } catch (error) {
            if (!current()) return;
            this.archiveMore[kind] = false;
            this.noteSourcePage('archive-' + kind, [], false);
            if (this.scheduleSourceRetry('archive-' + kind, error as SourceError, 'archive')) return;
            this.sourceErrors['archive-' + kind] = (error as Error).message;
            warnings.push((error as Error).message);
          } finally {
            if (current()) {
              this.sourcePending.delete('archive-' + kind);
              this.sourceStartedAt.delete('archive-' + kind);
            }
          }
        })
      );
      if (!current()) return;
      this.moreArchive = Object.values(this.archiveMore).some(Boolean);
      this.render();
      if (warnings.length) this.setStatus(warnings.join(' '), true);
    } finally {
      if (generation === this.generation) {
        this.archiveBusy = false;
        this.discover.disabled = this.busy;
        if (this.archiveButton) this.archiveButton.disabled = this.busy;
        this.more.disabled = this.busy;
        if (this.feed) {
          this.batchAutoPaused = this.primaryFailure();
          this.updateProfileLoading();
          this.updateActivityEmptyState();
        } else this.loading!.hidden = true;
      }
    }
  },

  // Transient failures (rate limits, timeouts, gateway errors) wait and retry
  // the same cursor with backoff, showing a quiet note instead of an error.
  // After retryLimit attempts the failure is reported normally. A 403 can be Reddit's bot check: reported once.
  transientFailure(this: Discovery, error: SourceError | undefined, provider?: SourceRetry['provider']) {
    if (provider === 'archive')
      return [
        'rate-limited',
        'timeout',
        'network-error',
        'http-error',
        'busy',
        'maintenance',
        'unavailable'
      ].includes(error?.code!);
    return /rate limit|asked us to wait|requests are paused|timed out|took too long|\(HTTP (?:5\d\d|429)\)|Failed to fetch/i.test(
      error?.message || ''
    );
  },

  scheduleSourceRetry(this: Discovery, key: string, error: SourceError, provider?: SourceRetry['provider']) {
    if (!this.transientFailure(error, provider)) return false;
    const previous = this.sourceRetries.get(key),
      attempts = (previous?.attempts || 0) + 1;
    if (attempts > retryLimit) {
      this.sourceRetries.delete(key);
      return false;
    }
    const limited =
        provider === 'archive'
          ? error.code === 'rate-limited'
          : /rate limit|asked us to wait|requests are paused/i.test(error.message),
      now = Date.now();
    // A service that reports itself down gets minutes, not seconds.
    const down = provider === 'archive' && ['maintenance', 'unavailable'].includes(error.code!);
    let delay = (down ? 60 : limited ? 15 : 4) * this.retryUnitMs * 2 ** (attempts - 1);
    if (Number.isFinite(error.retryAt) && error.retryAt! > now)
      delay = Math.max(delay, error.retryAt! - now + 500);
    delay = Math.min(delay, 300000);
    const name = provider === 'archive' ? 'Arctic Shift' : 'Reddit search',
      wait =
        delay < 60000
          ? Math.ceil(delay / 1000) + ' seconds'
          : 'about ' + Math.max(1, Math.round(delay / 60000)) + ' min';
    const note = down
      ? error.code === 'maintenance'
        ? `${name} is down for maintenance. Retrying in ${wait}.`
        : `${name} is temporarily unavailable. Retrying in ${wait}.`
      : limited
        ? `${name} is limiting requests. Retrying in ${wait}.`
        : `${name} isn’t responding. Retrying in ${wait}.`;
    clearTimeout(previous?.timer!);
    const generation = this.generation,
      entry: SourceRetry = {
        attempts,
        at: now + delay,
        note,
        provider,
        visible: down || limited || attempts > quietRetries
      };
    entry.timer = setTimeout(() => {
      entry.timer = null;
      if (generation !== this.generation || !this.host?.isConnected) return;
      this.retrySource(key);
    }, delay);
    this.sourceRetries.set(key, entry);
    this.updateProfileLoading();
    return true;
  },

  async retrySource(this: Discovery, key: string) {
    const entry = this.sourceRetries.get(key);
    if (!entry) return;
    clearTimeout(entry.timer!);
    entry.timer = null;
    // Work that is not a paged source: the entry stays until the retry succeeds.
    if (key === 'recovery') {
      this.scheduleRecovery();
      return;
    }
    if (key === 'replies') return this.retryReplyEnrichment();
    if (key === 'verify') {
      const again = this.verifyRetry;
      this.verifyRetry = [];
      return this.verifyArchiveStatuses(again, { force: true });
    }
    if (key.startsWith('archive-')) {
      if (this.archiveBusy) await this.archiveRun;
      if (!this.settings.archiveDiscovery) return;
      this.archiveMore[key.slice(8)] = true;
      this.archiveRun = this.archivePage({ more: true, only: [key.slice(8)] });
      return this.archiveRun;
    }
    if (this.busy) await this.redditRun;
    return this.loadReddit({ retry: true, keys: [key] });
  },

  clearSourceRetries(this: Discovery, match: (key: string) => boolean = () => true) {
    for (const [key, entry] of this.sourceRetries || [])
      if (match(key)) {
        clearTimeout(entry.timer!);
        this.sourceRetries.delete(key);
      }
  },

  waitingRetries(this: Discovery) {
    return [...(this.sourceRetries?.values() || [])].filter((entry) => entry.timer);
  },

  hasMoreProfile(this: Discovery) {
    if (this.blockedDeletedUnavailable()) return false;
    if (this.oldSort()) return this.moreArchive;
    return this.activityFilter === 'deleted' && this.settings.archiveDiscovery
      ? this.moreArchive
      : this.moreReddit || this.moreArchive;
  },

  // Advance every provider that has a stream at the shared frontier (the
  // shallowest pending boundary). A busy provider never blocks the other.
  loadMore(this: Discovery) {
    if (this.activityFilter === 'deleted' && this.settings.archiveDiscovery) {
      if (
        !this.moreArchive ||
        this.archiveBusy ||
        this.verifyQueue.length >= profileBatchSize ||
        this.sourceRetries.get('verify')?.timer
      )
        return;
      if (this.batchedProfile) this.forceProfileBatch = true;
      return this.loadArchive({ more: true });
    }
    if (this.isSearch()) {
      if (this.searchParsed!.invalid) return;
      const reddit = this.moreReddit && this.clientSearchOn() && !this.busy,
        archive = this.moreArchive && !this.archiveBusy;
      if (!reddit && !archive) return;
      return Promise.all([
        reddit ? this.loadReddit({ more: true }) : undefined,
        archive ? this.loadArchive({ more: true }) : undefined
      ]);
    }
    if (this.batchedProfile) this.forceProfileBatch = true;
    if (this.oldSort()) {
      if (!this.moreArchive || this.archiveBusy) return;
      return this.loadArchive({ more: true });
    }
    const floor = this.publicationFloor(),
      ordered = this.context!.sort === 'new';
    const atFrontier = (key: string, more?: boolean) =>
      Boolean(more) && (!ordered || (this.sourceFrontiers.get(key)?.floor ?? Infinity) >= floor);
    const archive =
      this.moreArchive && this.kinds().some((kind) => atFrontier('archive-' + kind, this.archiveMore[kind]));
    const reddit =
      this.moreReddit && Object.keys(this.redMore).some((key) => atFrontier(key, this.redMore[key]));
    const tasks: (Promise<unknown> | null | undefined)[] = [];
    if (archive && !this.archiveBusy) tasks.push(this.loadArchive({ more: true }));
    if (reddit && !this.busy) tasks.push(this.loadReddit({ more: true }));
    if (!tasks.length && !archive && !reddit && !this.busy && !this.archiveBusy) {
      // No comparable boundary (e.g. a source without one yet): keep the
      // previous preference so continuation can still make progress.
      if (this.moreReddit) tasks.push(this.loadReddit({ more: true }));
      else if (this.moreArchive) tasks.push(this.loadArchive({ more: true }));
    }
    return tasks.length ? Promise.all(tasks) : undefined;
  },

  captureFeedViewport(this: Discovery): FeedViewport | null {
    // A parked (detached) feed must never scroll the page that replaced it.
    if (!this.feed?.isConnected || window.scrollY <= 0) return null;
    // Near the feed end the reader is looking at the last card above the
    // loader, so keep that card fixed; elsewhere keep the top visible card.
    const children = elementChildren(this.feed),
      tail =
        this.loading?.parentElement === this.feed && !this.loading!.hidden
          ? this.loading!.getBoundingClientRect()
          : null,
      atTail = Boolean(tail && tail.top < innerHeight && tail.bottom > 0);
    for (const node of atTail ? children.reverse() : children) {
      if (node.hidden || node === this.loading) continue;
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > 56 && rect.top < innerHeight)
        return { node, top: rect.top, scrollY: window.scrollY };
    }
    return null;
  },

  withFeedViewport<T>(this: Discovery, change: () => T): T {
    if (!this.feed || this.feedViewportUpdate || this.changingFeedFilter) return change();
    const feed = this.feed,
      anchor = this.captureFeedViewport();
    if (!anchor) return change();
    const properties = ['min-height', 'overflow-anchor'],
      styles = properties.map((name) => [
        name,
        feed.style.getPropertyValue(name),
        feed.style.getPropertyPriority(name)
      ]),
      height = feed.getBoundingClientRect().height;
    const restore = (name: string) => {
      const [, value, priority] = styles.find((style) => style[0] === name)!;
      if (value) feed.style.setProperty(name, value, priority);
      else feed.style.removeProperty(name);
    };
    this.feedViewportUpdate = true;
    // Reconciliation may hide a native tail before inserting its ready peers.
    // Keep the document tall until the whole synchronous update is finished;
    // otherwise bottom clamping changes scrollY between these operations.
    feed.style.setProperty('min-height', height + 'px', 'important');
    feed.style.setProperty('overflow-anchor', 'none', 'important');
    try {
      return change();
    } finally {
      restore('min-height');
      try {
        if (this.feed === feed) this.restoreFeedViewport(anchor, true);
      } finally {
        restore('overflow-anchor');
        this.feedViewportUpdate = false;
      }
    }
  },

  restoreFeedViewport(this: Discovery, anchor: FeedViewport | null | undefined, layoutUpdate = false) {
    if (
      !anchor ||
      anchor.node.parentElement !== this.feed ||
      anchor.node.hidden ||
      anchor.node.hasAttribute('data-rt-order-pending') ||
      (!layoutUpdate && window.scrollY !== anchor.scrollY)
    )
      return;
    const rect = anchor.node.getBoundingClientRect();
    if (rect.height <= 0) return;
    const delta = rect.top - anchor.top;
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
  }
};
