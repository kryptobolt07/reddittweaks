import type { Discovery } from './controller';
import { profileBatchSize } from './constants';
import { itemKey } from './dom-helpers';
import { pageRoute, signedOutReads } from './route-identity';
import type { ArchiveOptions, DiscoveryPost, PostStatus, SourceError } from './types';

export const verificationMethods = {
  // A blocked profile's Overview reads Reddit's signed-out overview tab as one
  // stream. Search (hidden activity, or the search tab) has no overview.
  blockedOverviewStream(this: Discovery) {
    return Boolean(
      this.blockedProfile && !this.isSearch() && !this.blockedUseSearch && this.context?.view === 'overview'
    );
  },

  // A blocked profile has no native feed to compare with: its Hidden activity is what signed-out author
  // search finds beyond the signed-out profile listing. Searched only while Hidden is chosen.
  blockedHiddenStreams(this: Discovery) {
    return this.blockedProfile &&
      !this.isSearch() &&
      !this.blockedUseSearch &&
      this.activityFilter === 'hidden'
      ? this.kinds().map((kind) => ({ kind, key: 'hidden-' + kind, stream: 'blocked-search' }))
      : [];
  },

  // An item the listing has not reached yet is not hidden. New is date ordered, so the listing covers
  // everything at or after its oldest loaded item; other sorts prove it only once the listing is read in full.
  blockedListingCovers(this: Discovery, post: DiscoveryPost) {
    if (this.blockedUseSearch) return true;
    const keys = this.blockedOverviewStream() ? ['overview'] : this.kinds();
    if (keys.every((key) => key in this.redMore && !this.redMore[key])) return true;
    if (this.context?.sort !== 'new' || !Number.isFinite(post.created)) return false;
    const floors = keys.map((key) => this.sourceFrontiers.get(key)?.floor);
    return (
      !floors.some((floor) => typeof floor !== 'number' || Number.isNaN(floor)) &&
      post.created >= Math.max(...(floors as number[]))
    );
  },

  ensureBlockedHidden(this: Discovery) {
    const streams = this.blockedHiddenStreams();
    if (!streams.length || streams.every(({ key }) => key in this.redMore || this.sourcePending.has(key)))
      return;
    if (this.busy) {
      const generation = this.generation;
      this.redditRun?.then(() => {
        if (generation === this.generation) this.ensureBlockedHidden();
      });
      return;
    }
    this.loadReddit({ retry: true, keys: streams.map(({ key }) => key) });
  },

  // Reddit never shows deleted activity to signed-out visitors: without the archive there is nothing to page for.
  blockedDeletedUnavailable(this: Discovery) {
    return Boolean(
      this.blockedProfile && this.activityFilter === 'deleted' && !this.settings.archiveDiscovery
    );
  },

  // Refresh forgets every stored status: a re-approved or restored item must not
  // keep a stale Removed or Deleted cue. Cards re-read their own markup, and
  // archive candidates are verified again where their status matters.
  checkArchiveStatusInFilter(this: Discovery) {
    return this.activityFilter === 'deleted' || (this.activityFilter === 'hidden' && !this.archiveOnly);
  },

  refreshStatuses(this: Discovery) {
    this.postStatuses.clear();
    if (this.checkArchiveStatusInFilter())
      this.verifyArchiveStatuses(this.archived.values(), { force: true });
  },

  // Archive snapshots are candidates; Reddit's own evidence decides their
  // current status. One queue serves every page. Batches use 25 IDs while the
  // bridge answers them in a single read, and drop to native-fragment pairs
  // (published as each pair finishes) once it reports per-card fallback.
  verifyArchiveStatuses(
    this: Discovery,
    page: Iterable<DiscoveryPost>,
    { force = false }: { force?: boolean } = {}
  ) {
    // Refresh re-checks known items; continuation pages skip them.
    for (const post of page)
      if (
        post.source === 'arctic-shift' &&
        (force || !this.postStatuses.has(post.fullname)) &&
        !this.verifyQueued.has(post.fullname) &&
        !this.verifyInFlight?.some((pending) => pending.fullname === post.fullname)
      ) {
        this.verifyQueued.add(post.fullname);
        this.verifyQueue.push(post);
      }
    return this.pumpVerification();
  },

  async pumpVerification(this: Discovery) {
    if (
      this.verifyActive ||
      !this.verifyQueue.length ||
      this.context?.kind !== 'profile' ||
      !this.checkArchiveStatusInFilter()
    )
      return;
    const generation = this.generation,
      context = this.context,
      current = () =>
        generation === this.generation && pageRoute()?.key === context.key && this.host?.isConnected;
    this.verifyActive = true;
    this.metadataPending++;
    this.updateProfileLoading();
    const unresolved = new Set<string>();
    try {
      while (this.verifyQueue.length && current() && this.checkArchiveStatusInFilter()) {
        const nativeOnly = this.activityFilter === 'deleted',
          anonymous = nativeOnly && this.blockedProfile && signedOutReads();
        const kind = this.verifyQueue[0].kind === 'comment' ? 'comment' : 'post',
          size = nativeOnly || anonymous ? 2 : this.statusBatch || profileBatchSize,
          batch: DiscoveryPost[] = [];
        while (
          batch.length < size &&
          this.verifyQueue.length &&
          (this.verifyQueue[0].kind === 'comment' ? 'comment' : 'post') === kind
        ) {
          const next = this.verifyQueue.shift()!;
          this.verifyQueued.delete(next.fullname);
          batch.push(next);
        }
        this.verifyInFlight = batch;
        let result;
        try {
          result = await this.request({
            action: 'status',
            username: context.username,
            kind,
            ids: batch.map((p) => p.id),
            ...(nativeOnly ? { nativeOnly: true } : {}),
            ...(anonymous ? { anonymous: true } : {})
          });
        } catch (error) {
          if (!current()) return;
          this.verifyInFlight = null;
          if (!this.checkArchiveStatusInFilter()) return;
          // A busy Reddit is retried quietly; the batch goes back in the queue.
          if (
            this.transientFailure(error as SourceError, 'reddit') &&
            this.scheduleSourceRetry('verify', error as SourceError, 'reddit')
          ) {
            this.verifyRetry.push(...batch);
            return;
          }
          unresolved.add(kind);
          this.sourceErrors['metadata-' + kind] = 'Some archive items have unverified current Reddit status.';
          this.summarize();
          continue;
        }
        if (!current()) return;
        this.verifyInFlight = null;
        if (!this.checkArchiveStatusInFilter()) return;
        this.clearSourceRetries((name) => name === 'verify');
        this.statusBatch = result.via === 'info' ? profileBatchSize : 2;
        const requested = new Map(batch.map((p) => [p.fullname, p])),
          verified = new Set<string>();
        for (const evidence of result.statuses || []) {
          const post = requested.get(evidence.fullname);
          if (!post || !['available', 'deleted', 'removed'].includes(evidence.status)) continue;
          verified.add(post.fullname);
          this.postStatuses.set(post.fullname, evidence.status as PostStatus);
          if (evidence.over18 || evidence.spoiler)
            this.archived.set(itemKey(post), {
              ...this.archived.get(itemKey(post))!,
              over18: post.over18 || evidence.over18 === true,
              spoiler: post.spoiler || evidence.spoiler === true
            });
        }
        if (verified.size < batch.length) {
          unresolved.add(kind);
          this.sourceErrors['metadata-' + kind] = 'Some archive items have unverified current Reddit status.';
        } else if (!unresolved.has(kind)) delete this.sourceErrors['metadata-' + kind];
        this.render();
      }
    } finally {
      if (generation === this.generation) {
        const interrupted = this.verifyInFlight;
        this.verifyInFlight = null;
        if (interrupted && this.checkArchiveStatusInFilter()) {
          const retry = interrupted.filter((post) => !this.verifyQueued.has(post.fullname));
          this.verifyQueue.unshift(...retry);
          for (const post of retry) this.verifyQueued.add(post.fullname);
        }
        this.verifyActive = false;
        this.metadataPending--;
        if (current()) {
          this.updateProfileLoading();
          this.updateActivityEmptyState();
          if (this.activityFilter === 'deleted' && this.batchedProfile) this.advanceProfileBatch();
        }
      }
    }
  },

  loadArchive(this: Discovery, options?: ArchiveOptions) {
    if (this.isOwnList()) return;
    if (!this.settings.archiveDiscovery || (this.isSearch() && this.searchParsed!.invalid)) return;
    if (this.archiveBusy) return this.archiveRun;
    return (this.archiveRun = this.archivePage(options));
  }
};
