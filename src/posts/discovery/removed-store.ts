import type { Discovery } from './controller';
import type { NativeIdentity } from '../native-removal';
import type { Current, DiscoveryPost, ListState, ProfileRoute } from './types';
import type { RemovalRun, SavedRemoved, StoredRemoval } from './removal-types';
import { env } from './env';
import { button, itemKey } from './dom-helpers';
import { pageRoute } from './route-identity';

interface RemovedStoreMethods {
  openRemovedFromStore(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    live: Current,
    options?: { resume?: boolean }
  ): Promise<void>;
  refreshLoadedRemoved(
    this: Discovery,
    state: ListState,
    me: NativeIdentity,
    current: Current
  ): Promise<void>;
  loadNextOwnPage(this: Discovery): Promise<void> | void;
  loadRemovedPage(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    options?: { replace?: boolean }
  ): Promise<void>;
  storedRemovalPost(
    this: Discovery,
    known: StoredRemoval | undefined,
    context: ProfileRoute
  ): DiscoveryPost | null;
  applyStoredRemoval(this: Discovery, post: DiscoveryPost, known: StoredRemoval): void;
  applyRemovalRecords(this: Discovery, records: StoredRemoval[], context?: ProfileRoute): void;
  refreshRemovalPill(this: Discovery, post: DiscoveryPost): void;
  syncCheckAll(this: Discovery, state?: ListState | null): void;
  checkEverything(this: Discovery): Promise<void> | void;
}

export const removedStoreMethods: RemovedStoreMethods = {
  /* Removed opens from a saved page without starting a profile walk. A recent check can run on open, and stale
       results are rechecked as their cards approach the viewport. */
  async openRemovedFromStore(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    live: Current,
    { resume = false }: { resume?: boolean } = {}
  ): Promise<void> {
    // Leaving mid-open (Back, another tab) parks the view; returning resumes it from the store without a new run.
    const current = () => {
      const ok = live();
      if (!ok && this.listState === state) state.interrupted = true;
      return ok;
    };
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!resume) {
      state.items.clear();
      state.removalNotes = new Set();
      state.scanned = 0;
      state.error = '';
      state.capped = false;
      state.archiveHistory = new Map();
      state.liveTail = {};
      state.historyTail = {};
      state.historyPending = false;
    }
    state.storeOpen = true;
    state.loading = false;
    state.done = true;
    state.native = true;
    state.publicChecks = Boolean(me);
    this.discover.disabled = false;
    if (!me || me.username.toLowerCase() !== context.username.toLowerCase()) {
      state.error = 'Could not verify the signed-in account for Removed.';
      this.renderOwnList();
      return;
    }
    Promise.resolve()
      .then(() => this.removalCache({ action: 'list-seen', owner: me.owner, username: me.username }))
      .catch(() => {});
    if (!resume || !state.localPage?.ready) await this.loadRemovedPage(state, context, { replace: true });
    else await this.refreshLoadedRemoved(state, me, current);
    if (!current()) return;
    this.renderOwnList();
    this.syncCheckAll(state);
    if (resume && state.opened) return this.startRemovedRechecks(state, context);
    state.opened = true;
    if (!this.removedCheckOn('removalCheckOnOpen')) return this.startRemovedRechecks(state, context);
    state.checking = true;
    this.summarizeOwnList();
    const checker = this.removalChecker?.();
    let run: RemovalRun | null = null;
    const controller = (state.openCheck = new AbortController());
    this.controllers.add(controller);
    try {
      run = checker ? await checker.runNow('open', { view: true, signal: controller.signal }) : null;
    } catch {
    } finally {
      this.controllers.delete(controller);
      if (state.openCheck === controller) state.openCheck = null;
    }
    if (!current()) return;
    state.checking = false;
    if (controller.signal.aborted) return this.startRemovedRechecks(state, context);
    state.storeEmpty = state.storeEmpty && !run?.records?.length;
    if (run?.granted === false && run.reason !== 'off')
      state.removalNotes!.add(
        run.reason === 'backoff'
          ? 'Reddit paused signed-out checks; showing stored results until ' +
              new Date(run.retryAt!).toLocaleTimeString() +
              '.'
          : run.reason === 'budget'
            ? 'This hour’s checks are used up; showing stored results.'
            : 'Another tab is checking; showing stored results.'
      );
    if (run?.refused) state.removalNotes!.add('Reddit paused checks. Showing the results we already have.');
    if (run?.unchecked)
      state.removalNotes!.add(run.unchecked + ' items read in this check still need verification.');
    this.applyRemovalRecords(run?.records || [], context);
    this.startRemovedRechecks(state, context);
  },

  async refreshLoadedRemoved(
    this: Discovery,
    state: ListState,
    me: NativeIdentity,
    current: Current
  ): Promise<void> {
    const posts = [...state.items.values()].filter((post) => post.source !== 'arctic-shift');
    let changed = false;
    for (let i = 0; i < posts.length; i += 200) {
      const batch = posts.slice(i, i + 200);
      let result;
      try {
        result = await this.removalCache({
          action: 'lookup',
          owner: me.owner,
          username: me.username,
          fullnames: batch.map((post) => post.fullname)
        });
      } catch {
        return;
      }
      if (!current() || !result?.ok || !result.since) return;
      this.withFeedViewport(() => {
        for (const post of batch) {
          const known = result.items?.[post.fullname];
          if (known?.state.startsWith('removed-')) {
            this.applyStoredRemoval(post, known);
            this.refreshRemovalPill(post);
          } else {
            state.items.delete(itemKey(post));
            this.dropCard(itemKey(post));
            changed = true;
          }
        }
      });
    }
    if (changed) this.renderOwnList();
  },

  loadNextOwnPage(this: Discovery): Promise<void> | void {
    const state = this.listState,
      context = this.context;
    if (!state?.localPage || !context?.section) return;
    if (context.list === 'removed')
      return this.loadRemovedPage(state, context as ProfileRoute, { replace: !state.localPage.ready });
    if (context.list === 'history')
      return state.localPage.ready
        ? this.revealMoreHistory()
        : this.loadViewedPage(state, context as ProfileRoute, { replace: true });
  },

  async loadRemovedPage(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    { replace = false }: { replace?: boolean } = {}
  ): Promise<void> {
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!me || me.username.toLowerCase() !== context.username.toLowerCase()) return;
    if (replace) state.localPage = { next: null, ready: false };
    const page = state.localPage,
      generation = this.generation;
    if (!page || page.pending || (!replace && !page.next)) return;
    const current = () =>
      !this.dead &&
      this.generation === generation &&
      this.listState === state &&
      state.localPage === page &&
      pageRoute()?.key === context.key &&
      globalThis.RTNativeRemoval?.identity(document)?.owner === me.owner;
    page.pending = true;
    page.error = '';
    state.error = '';
    this.updateProfileLoading();
    try {
      const params = globalThis.RTFeedFilters!.applyToSearch(
        '',
        this.rtFilters || globalThis.RTFeedFilters!.empty()
      );
      const result = await this.removalCache({
        action: 'list-page',
        owner: me.owner,
        username: me.username,
        params,
        after: page.next
      });
      if (!current()) return;
      if (!result?.ok || !Array.isArray(result.items))
        throw Error(result?.error || 'Saved removals are unavailable.');
      const apply = () => {
        const items = replace ? new Map<string, DiscoveryPost>() : state.items,
          added: DiscoveryPost[] = [];
        for (const { snapshot, verdict } of result.items!) {
          const post = snapshot
            ? this.savedRemovedPost(snapshot, context)
            : this.storedRemovalPost(verdict, context);
          if (!post || items.has(itemKey(post))) continue;
          if (verdict && post.source !== 'arctic-shift') this.applyStoredRemoval(post, verdict);
          items.set(itemKey(post), post);
          added.push(post);
        }
        if (replace) {
          state.items = items;
          for (const key of this.nodes.keys()) if (!items.has(key)) this.dropCard(key);
        }
        state.storeSince = Number(result.since) || 0;
        state.storeEmpty = !state.storeSince;
        state.scanned = result.total!;
        page.next = result.next!;
        page.ready = true;
        if (replace) page.communities = result.communities || [];
        if (replace) this.renderOwnList();
        else this.appendRemovedPage(state, added);
        this.startRemovedRechecks(state, context, added);
      };
      if (replace) this.withFeedViewport(apply);
      else apply();
    } catch (error) {
      if (current()) state.error = page.error = (error as Error).message;
    } finally {
      page.pending = false;
      if (current()) {
        this.summarizeOwnList();
        this.updateProfileLoading();
      }
    }
  },

  storedRemovalPost(
    this: Discovery,
    known: StoredRemoval | undefined,
    context: ProfileRoute
  ): DiscoveryPost | null {
    const R = globalThis.RTRemovalModel;
    if (!known?.fullname || !String(known.state).startsWith('removed-') || !R?.STATES[known.state])
      return null;
    const id = known.fullname.slice(3),
      base = {
        id,
        author: context.username,
        subreddit: known.sub || '',
        created_utc: known.created || 0,
        permalink: known.permalink || ''
      };
    const post = (
      known.kind === 'comment' || known.fullname.startsWith('t1_')
        ? env.M.normalizeComment({
            ...base,
            body: '',
            link_id: 't3_' + (String(known.permalink || '').match(/\/comments\/([a-z0-9]+)\//i)?.[1] || '')
          })
        : env.M.normalizePost({ ...base, title: '', selftext: '', is_self: true })
    ) as DiscoveryPost | null;
    if (!post) return null;
    post.factsUnknown = true;
    post.fromStore = true;
    this.applyStoredRemoval(post, known);
    return post;
  },

  applyStoredRemoval(this: Discovery, post: DiscoveryPost, known: StoredRemoval): void {
    const R = globalThis.RTRemovalModel!;
    if (!String(known.state).startsWith('removed-')) return;
    post.removal = {
      state: known.state,
      label: R.STATES[known.state].label,
      confidence: known.confidence,
      why: known.why || '',
      flags: [...(known.flags || [])],
      removed: true
    };
    post.checkedAt = known.checkedAt;
    post.checkFailedAt = known.failedAt || 0;
    if (post.created == null || !post.created) post.created = known.created || 0;
  },

  // Fresh results from a run or a recheck: a removal updates or joins the list; an approval stays visible (with its
  // own label) until you leave; a deletion leaves; a failed check keeps the old result and its age.
  applyRemovalRecords(
    this: Discovery,
    records: StoredRemoval[],
    context: ProfileRoute = this.context as ProfileRoute
  ): void {
    const state = this.listState,
      R = globalThis.RTRemovalModel;
    if (!state || !R) return;
    let changed = false;
    for (const rec of records) {
      const key = rec.fullname?.startsWith('t1_') ? rec.fullname : rec.fullname?.slice(3),
        post = state.items.get(key);
      if (rec.state === 'unknown') {
        if (post) {
          post.checkFailedAt = rec.checkedAt;
          this.refreshRemovalPill(post);
        }
        continue;
      }
      if (rec.state.startsWith('removed-')) {
        if (post) {
          this.applyStoredRemoval(post, rec);
          post.approved = false;
          this.refreshRemovalPill(post);
        } else {
          const fresh = this.storedRemovalPost(rec, context);
          if (fresh) {
            state.items.set(itemKey(fresh), fresh);
            changed = true;
          }
        }
        continue;
      }
      if (!post || post.source === 'arctic-shift') continue;
      if (
        rec.state === 'visible' &&
        rec.proof !== 'author' &&
        rec.proof !== 'visitor' &&
        post.removal?.removed
      ) {
        post.approved = true;
        post.checkedAt = rec.checkedAt;
        this.refreshRemovalPill(post);
      } else if (rec.state === 'deleted') {
        state.items.delete(key);
        this.dropCard(key);
        changed = true;
      }
    }
    if (changed) this.withFeedViewport(() => this.renderOwnList());
    else this.summarizeOwnList();
  },

  refreshRemovalPill(this: Discovery, post: DiscoveryPost): void {
    const node = this.nodes.get(itemKey(post));
    for (const pill of node?.querySelectorAll('.rt-removal-pill') || [])
      pill.replaceWith(this.removalPill(post.removal!, post));
  },

  syncCheckAll(this: Discovery, state?: ListState | null): void {
    if (!this.context?.section || this.context.list !== 'removed' || !this.toolbar) return;
    if (!this.checkAll) {
      this.checkAll = button('Check everything', () => this.checkEverything());
      this.checkAll.className = 'rt-posts-more rt-check-all';
      this.checkAll.dataset.rtUi = 'removed-check-all';
      this.checkAll.title =
        'Read your profile and verify items in order. Checks pause when Reddit refuses a request or the hourly limit is reached.';
      this.toolbar.append(this.checkAll);
    }
    this.checkAll.hidden = !state?.storeOpen || Boolean(state.fullWalk);
  },

  // Check everything: today's full paced walk, on request only (spec §26-§33).
  checkEverything(this: Discovery): Promise<void> | void {
    const state = this.listState;
    if (!state || state.loading || !this.context?.section) return;
    this.stopRemovedRechecks();
    this.generation = ++env.generationSeq;
    for (const c of this.controllers) c.abort();
    this.controllers.clear();
    this.listState = {
      items: new Map(),
      scanned: 0,
      loading: false,
      done: false,
      capped: false,
      error: '',
      after: null,
      fullWalk: true
    };
    return this.loadOwnList();
  }
};
