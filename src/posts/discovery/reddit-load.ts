import type { Discovery } from './controller';
import { env } from './env';
import { publicBlockMs, publicBlockedNote } from './constants';
import { itemKey } from './dom-helpers';
import { pageRoute } from './route-identity';
import type {
  ArchiveOptions,
  Current,
  DiscoveryPost,
  LoadRedditOptions,
  ReadResponse,
  RequestParameters,
  SourceError,
  SourceStream
} from './types';
import type { WalkPause } from './removal-types';

type E = Error;

export const redditLoadMethods = {
  async request(
    this: Discovery,
    parameters: RequestParameters,
    controller: AbortController = new AbortController()
  ): Promise<ReadResponse> {
    const identity = parameters.action === 'own-list-identity';
    let started = Date.now(),
      timeoutRetries = 0,
      responseRetries = 0;
    if (identity) this.ownIdentityController = controller;
    else this.controllers.add(controller);
    try {
      const removalWalk =
        this.context?.list === 'removed' &&
        this.listState &&
        !this.listState.storeOpen &&
        ['own-list', 'removal-public', 'removal-public-profile'].includes(parameters.action);
      const checker = removalWalk ? this.removalChecker?.() : null,
        walkState = this.listState;
      const onPause = (grant?: WalkPause) => {
        if (this.listState !== walkState || controller.signal.aborted) return;
        walkState!.pausedReads = Math.max(0, (walkState!.pausedReads || 0) + (grant ? 1 : -1));
        walkState!.walkPaused = walkState!.pausedReads ? grant || walkState!.walkPaused : null;
        this.summarizeOwnList();
        this.updateProfileLoading();
      };
      for (;;) {
        if (Date.now() - started >= 10000)
          throw Error('Reddit requests are paused. Please try again shortly.');
        let result: ReadResponse;
        try {
          if (checker?.itemRead) {
            result = await checker.itemRead(parameters, {
              signal: controller.signal,
              manual: true,
              wait: true,
              read: this.reddit,
              onPause
            });
            started = Date.now();
          } else result = await this.reddit(parameters, controller.signal);
        } catch (error) {
          // A continuation can receive transient HTML without search markup.
          // Retry that cursor once, never treating it as history exhaustion.
          if (
            parameters.action === 'profile' &&
            !controller.signal.aborted &&
            timeoutRetries < 1 &&
            /^(Reddit request timed out\. Try again\.|Public posts took too long to load\. Try again\.)$/.test(
              (error as Error).message
            )
          ) {
            timeoutRetries++;
            started = Date.now();
            continue;
          }
          if (
            parameters.action === 'profile' &&
            parameters.after &&
            !controller.signal.aborted &&
            responseRetries < 1 &&
            /^Reddit returned an unrecognized (?:comment|post) search response\.$/.test((error as E).message)
          ) {
            responseRetries++;
            await new Promise<void>((resolve, reject) => {
              const cancel = () => {
                  clearTimeout(timer);
                  reject(Error('Post request cancelled.'));
                },
                timer = setTimeout(() => {
                  controller.signal.removeEventListener('abort', cancel);
                  resolve();
                }, 350);
              controller.signal.addEventListener('abort', cancel, { once: true });
              if (controller.signal.aborted) cancel();
            });
            continue;
          }
          throw error;
        }
        if (!result?.deferred || parameters.action === 'render-card') return result;
        const remaining = 10000 - (Date.now() - started);
        if (remaining <= 0) throw Error('Reddit requests are paused. Please try again shortly.');
        await new Promise<void>((resolve, reject) => {
          const cancel = () => {
              clearTimeout(timer);
              reject(Error('Post request cancelled.'));
            },
            timer = setTimeout(
              () => {
                controller.signal.removeEventListener('abort', cancel);
                resolve();
              },
              Math.min(remaining, Math.max(100, Number(result.retryAfterMs) || 1000))
            );
          controller.signal.addEventListener('abort', cancel, { once: true });
          if (controller.signal.aborted) cancel();
        });
      }
    } finally {
      this.controllers.delete(controller);
      if (identity && this.ownIdentityController === controller) this.ownIdentityController = null;
    }
  },

  async run(this: Discovery, task: (current: Current) => Promise<void>) {
    if (this.busy) return;
    this.batchAutoPaused = false;
    const generation = this.generation;
    this.busy = true;
    this.host!.setAttribute('aria-busy', 'true');
    this.setStatus('Checking public activity…');
    this.updateProfileLoading();
    this.discover.disabled = true;
    if (this.archiveButton) this.archiveButton.disabled = true;
    this.more.disabled = true;
    this.updateActivityEmptyState();
    try {
      await task(
        () =>
          generation === this.generation && pageRoute()?.key === this.context?.key && this.host?.isConnected
      );
    } catch (error) {
      if (generation === this.generation && pageRoute()?.key === this.context?.key) {
        this.sourceErrors.request = (error as Error).message;
        this.setStatus((error as Error).message, true);
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
        this.host!.removeAttribute('aria-busy');
        this.more.disabled = false;
        if (this.feed) {
          this.batchAutoPaused = this.primaryFailure();
          this.updateProfileLoading();
          this.updateActivityEmptyState();
        } else this.loading!.hidden = true;
        this.discover.disabled = this.archiveBusy;
        if (this.archiveButton) this.archiveButton.disabled = this.archiveBusy;
        this.ensureActivityArchive();
      }
    }
  },

  loadReddit(
    this: Discovery,
    { more = false, retry = false, keys = null, force = false }: LoadRedditOptions = {}
  ): Promise<void> | null | undefined {
    if (this.isOwnList()) return;
    if (this.isSearch() && !this.clientSearchOn()) return;
    if (this.busy) return this.redditRun;
    if (force) this.publicBlockedUntil = 0;
    if (!more && !retry) {
      this.initialPrefetchDone = false;
      this.pages = 0;
      this.recoveryChecked.clear();
      this.sourceErrors = {};
      this.sourceNotices = {};
      this.clearSourceRetries((key) => !key.startsWith('archive-'));
      this.refreshStatuses();
    }
    if (retry && !keys)
      this.clearSourceRetries(
        (key) => !key.startsWith('archive-') && !['recovery', 'replies', 'verify'].includes(key)
      );
    if (this.archiveOnly) return this.loadArchive({ more });
    if (this.nativeBatch?.blocked) {
      this.nativeBatch.blocked = false;
      this.nativeBatch.serverRetryAt = 0;
      this.drainNative(this.nativeBatch);
    }
    const frontier = this.publicationFloor(),
      blockedOverview = this.blockedOverviewStream(),
      streams: SourceStream[] = [
        ...(blockedOverview ? ['overview'] : this.kinds()).flatMap((kind) =>
          this.blockedProfile
            ? [{ kind, key: kind, stream: 'blocked' }]
            : kind === 'comment' && !this.isSearch()
              ? [
                  { kind, key: 'comment', stream: 'authenticated' },
                  ...(this.signedOutOn() ? [{ kind, key: 'comment-public', stream: 'public' }] : [])
                ]
              : [{ kind, key: kind }]
        ),
        ...this.blockedHiddenStreams()
      ]
        .filter(({ key }) => {
          if (key !== 'comment-public' || !(this.publicBlockedUntil > Date.now())) return true;
          this.sourceNotices[key] = publicBlockedNote;
          this.redMore[key] = false;
          return false;
        })
        .filter(({ key }) =>
          retry
            ? keys
              ? keys.includes(key)
              : Boolean(this.sourceErrors[key])
            : !more ||
              (this.redMore[key] &&
                (this.context!.sort !== 'new' ||
                  (this.sourceFrontiers.get(key)?.floor ?? Infinity) >= frontier))
        );
    for (const { key } of streams) {
      if (!more && !retry) this.sourceFrontiers.delete(key);
      this.sourcePending.add(key);
      this.sourceStartedAt.set(key, Date.now());
    }
    if (streams.length) this.scheduleGate(this.sourceWaitMs);
    return (this.redditRun = this.run(async (current) => {
      const errors: string[] = [];
      let succeeded = false;
      const loadStream = async ({ kind, key, stream }: SourceStream): Promise<void> => {
        if (more && !retry && !this.redMore[key]) return;
        const old = more || retry ? this.afterByKind[key] : null;
        this.pages++;
        try {
          let result: ReadResponse;
          if (this.blockedProfile) {
            const searchType = kind === 'comment' ? 'comments' : 'posts';
            // Hidden activity: what signed-out author search finds that the profile page does not list.
            if (stream === 'blocked-search')
              result = await this.request({
                action: 'blocked-profile-page',
                username: this.context!.username!,
                mode: 'search',
                type: searchType,
                sort: this.effectiveSort(),
                range: this.context!.range,
                ...(old ? { cursor: old } : {})
              });
            else if (!this.isSearch() && !this.blockedUseSearch) {
              // Reddit's own signed-out tab, in its own order: Overview is one
              // interleaved stream, never posts and comments merged after the fact.
              result = await this.request({
                action: 'blocked-profile-page',
                username: this.context!.username!,
                mode: 'profile',
                view: kind === 'overview' ? 'overview' : kind === 'comment' ? 'comments' : 'submitted',
                sort: this.effectiveSort(),
                range: this.context!.range,
                ...(old ? { after: old } : {})
              });
              if (!current()) return;
              if (
                !more &&
                !retry &&
                (result?.metadata?.curated || result?.metadata?.gated || !result?.posts?.length)
              ) {
                this.blockedUseSearch = true;
                if (result?.metadata?.curated)
                  this.sourceNotices.curated = 'Profile feed is curated · Showing public search activity';
                // Search has no overview: read one stream per kind, published
                // together up to their shared date (publicationFloor).
                if (kind === 'overview') {
                  this.redMore[key] = false;
                  for (const name of ['post', 'comment']) {
                    this.sourcePending.add(name);
                    this.sourceStartedAt.set(name, Date.now());
                  }
                  await Promise.all(
                    ['post', 'comment'].map((name) =>
                      loadStream({ kind: name, key: name, stream: 'blocked' })
                    )
                  );
                  return;
                }
                result = await this.request({
                  action: 'blocked-profile-page',
                  username: this.context!.username!,
                  mode: 'search',
                  type: searchType,
                  sort: this.effectiveSort(),
                  range: this.context!.range
                });
              }
            } else {
              result = await this.request({
                action: 'blocked-profile-page',
                username: this.context!.username!,
                mode: 'search',
                type: searchType,
                sort: this.effectiveSort(),
                range: this.isSearch() ? 'all' : this.context!.range,
                ...(this.isSearch()
                  ? { query: globalThis.RCSCore!.toRedditQuery(this.searchReddit!.server) }
                  : {}),
                ...(old ? { cursor: old } : {})
              });
            }
          } else {
            result = await this.request({
              action: 'profile',
              username: this.context!.username!,
              sort: this.effectiveSort(),
              range: this.isSearch() ? 'all' : this.context!.range,
              kind,
              ...(force ? { refresh: true } : {}),
              ...(this.isSearch()
                ? { query: globalThis.RCSCore!.toRedditQuery(this.searchReddit!.server) }
                : {}),
              ...(stream ? { stream } : {}),
              ...(old ? { after: old } : {})
            });
          }
          if (!current()) return;
          if (result?.unsupported && kind === 'post' && !this.blockedProfile)
            this.sourceNotices[key] = 'Posts of an account you blocked can’t be searched in this browser';
          const listed = this.blockedProfile && result?.mode === 'profile';
          const incoming = new Map<string, DiscoveryPost>(),
            page: DiscoveryPost[] = [];
          for (const raw of result.posts || []) {
            const p = env.M.normalizeItem(raw, { source: 'reddit' });
            if (!p || p.author.toLowerCase() !== this.context!.username!.toLowerCase()) continue;
            page.push(p);
            if (listed) (this.blockedListed ||= new Set()).add(p.fullname);
            const id = itemKey(p),
              previous = this.live.get(id);
            if (stream === 'public' && previous && this.commentOrigins.get(id) !== 'public') {
              this.live.set(id, {
                ...previous,
                over18: previous.over18 || p.over18,
                spoiler: previous.spoiler || p.spoiler
              });
              continue;
            }
            const merged = previous
              ? { ...p, over18: previous.over18 || p.over18, spoiler: previous.spoiler || p.spoiler }
              : p;
            this.live.set(id, merged);
            incoming.set(id, merged);
            if (kind === 'comment') this.commentOrigins.set(id, stream);
          }
          if (kind === 'overview') {
            if (!more && !retry)
              this.live = new Map([...incoming, ...[...this.live].filter(([id]) => !incoming.has(id))]);
          } else if (
            !more &&
            !retry &&
            (this.context!.sort === 'hot' ||
              (this.isSearch() && ['hot', 'relevance'].includes(this.effectiveSort()!))) &&
            stream !== 'public'
          ) {
            const belongs = (post: DiscoveryPost) => (post.kind === 'comment' ? 'comment' : 'post') === kind,
              group = new Map([
                ...incoming,
                ...[...this.live].filter(([id, p]) => belongs(p) && !incoming.has(id))
              ]);
            this.live = new Map(
              this.kinds().flatMap((type) =>
                type === kind
                  ? [...group]
                  : [...this.live].filter(([, p]) => (p.kind === 'comment' ? 'comment' : 'post') === type)
              )
            );
          }
          this.afterByKind[key] = result.after;
          this.redMore[key] = Boolean(result.hasMore && result.after && result.after !== old);
          this.noteSourcePage(key, page, this.redMore[key]);
          succeeded = true;
          this.loaded = true;
          delete this.sourceErrors[key];
          this.clearSourceRetries((name) => name === key);
          this.moreReddit = Object.values(this.redMore).some(Boolean);
          this.render();
        } catch (error) {
          if (!current()) return;
          this.redMore[key] = false;
          this.noteSourcePage(key, [], false);
          if (stream === 'public' && /\(HTTP 403\)/.test((error as Error).message)) {
            this.publicBlockedUntil = Date.now() + publicBlockMs;
            this.sourceNotices[key] = publicBlockedNote;
            return;
          }
          if (this.scheduleSourceRetry(key, error as SourceError, 'reddit')) return;
          this.sourceErrors[key] = (error as Error).message;
          errors.push(
            (stream === 'public'
              ? 'Public comments: '
              : kind === 'overview'
                ? ''
                : kind === 'comment'
                  ? 'Comments: '
                  : 'Posts: ') + (error as Error).message
          );
        } finally {
          if (current()) {
            this.sourcePending.delete(key);
            this.sourceStartedAt.delete(key);
          }
        }
      };
      await Promise.all(streams.map(loadStream));
      if (!current()) return;
      this.after = this.afterByKind.post;
      this.moreReddit = Object.values(this.redMore).some(Boolean);
      this.loaded = succeeded || this.loaded;
      this.render();
      if (errors.length) this.setStatus(errors.join(' '), true);
      this.discover.setAttribute('aria-label', 'Refresh activity');
    }));
  }
};
