import type { Discovery } from './controller';
import { env } from './env';
import { archiveIdBatch, removedItemBound } from './constants';
import { itemKey } from './dom-helpers';
import { pageRoute } from './route-identity';
import type { NativeIdentity } from '../native-removal';
import type { ArchiveLookupResult, DiscoveryPost, ListState, ProfileRoute } from './types';

export const ownListLoadMethods = {
  async loadOwnList(this: Discovery, { resume = false }: { resume?: boolean } = {}) {
    if (!this.isOwnList() || !this.listState || this.listState.loading) return;
    if (this.searchParsed!.invalid) {
      this.summarizeOwnList();
      return;
    }
    if (!resume) {
      this.stopRemovedRechecks();
      for (const node of this.nodes.values()) node.remove();
      this.nodes.clear();
    }
    const state = this.listState,
      context = this.context as ProfileRoute,
      generation = this.generation;
    const current = () =>
      !this.dead &&
      this.listState === state &&
      generation === this.generation &&
      pageRoute()?.key === context.key &&
      this.host?.isConnected;
    // The Removed section opens from the stored results (spec §35); the whole-profile walk runs only from Check everything.
    if (context.section && context.list === 'removed' && !state.fullWalk)
      return this.openRemovedFromStore(state, context, current, { resume });
    this.stopRemovedRechecks();
    if (this.checkAll) this.checkAll.hidden = true;
    if (resume) state.loading = true;
    else {
      state.interrupted = false;
      state.items.clear();
      state.removalNotes = new Set();
      state.scanned = 0;
      state.done = false;
      state.capped = false;
      state.error = '';
      state.loading = true;
      state.after = null;
      state.source = 'overview';
      state.postsScanned = 0;
      state.history = null;
      state.archiveHistory = new Map();
      state.visitors = {};
      state.liveTail = {};
      state.liveDone = false;
      state.confirmedEnd = null;
      state.historyTail = {};
      state.historyPending = false;
    }
    if (this.listEmpty) {
      this.listEmpty.hidden = true;
      this.listEmpty.rtNativeEmptyFailed = false;
    }
    this.discover!.disabled = true;
    this.summarizeOwnList();
    this.updateProfileLoading();
    const cursors = new Set(resume && state.after ? [state.after] : []);
    // Saved, History and the other lists are Reddit listings that end at 1,000 items; Removed reads the whole profile.
    const removed = context.list === 'removed',
      cap = this.ownListCap ?? (removed ? removedItemBound : 1000);
    if (!resume) state.window = removed && this.isSearch() ? this.ownListDateRange() : null;
    const inWindow = (post: DiscoveryPost) =>
      !state.window ||
      (post.created >= state.window.after &&
        (state.window.before == null || post.created < state.window.before) &&
        (context.type === 'comments' ? post.kind === 'comment' : post.kind !== 'comment'));
    // Removed checks each page signed out while the next page loads: one chain keeps checks in order and paced.
    let checks = Promise.resolve();
    const check = (items: DiscoveryPost[], source: string) => {
      checks = checks
        .then(() => (current() ? this.classifyRemoved(items, context, source, { pool: true }) : undefined))
        .then(() => {
          if (current()) {
            this.mergeArchiveHistory();
            this.renderOwnList();
          }
        });
      checks.catch(() => {});
    };
    try {
      if (removed && !resume) {
        await this.showSavedRemoved(state, context);
        if (!current()) return;
      }
      // Arctic Shift history (removed, then deleted) doesn't depend on the profile walk, so it starts with it.
      if (removed && !state.history) {
        state.historyPending = true;
        state.history = this.removedThenDeleted(context).finally(() => {
          state.historyPending = false;
          if (current()) this.renderOwnList();
        });
      }
      do {
        const source = removed ? state.source || 'overview' : 'overview',
          requested = state.after,
          reread = Boolean(requested) && state.confirmedEnd === source + ':' + requested;
        const result = await this.request({
          action: 'own-list',
          username: context.username,
          list: context.list,
          after: requested,
          ...(source === 'posts' ? { source } : {})
        });
        if (!current()) return;
        if (
          !Array.isArray(result.posts) ||
          !Number.isInteger(result.scanned) ||
          result.scanned! < 0 ||
          result.scanned! > 100 ||
          result.posts.length > 100 ||
          (result.hasMore && result.scanned === 0)
        )
          throw Error('Reddit returned an unexpected list page.');
        state.native = result.transport === 'native';
        // Live evidence replaces an archive record that history recovery added first for the same item.
        // A saved entry keeps its card and verdict until this item's fresh check replaces it.
        const added: DiscoveryPost[] = [];
        for (const post of result.posts) {
          if (!post?.fullname || !inWindow(post)) continue;
          const key = itemKey(post),
            had = state.items.get(key);
          if (had && had.source !== 'arctic-shift' && !had.saved) continue;
          if (had?.saved && had.source !== 'arctic-shift') post.removal ||= had.removal;
          else if (had) this.dropCard(key);
          state.items.set(key, post);
          added.push(post);
        }
        // A confirming re-read counts only items it adds.
        const counted = reread ? added.length : result.scanned!;
        if (source === 'posts') state.postsScanned! += counted;
        else state.scanned += Math.min(counted, cap - state.scanned);
        // How far back this walk has read: a page's last item is its oldest (pinned posts come first on page 1).
        const last = result.posts.at(-1);
        if (removed && last?.created) {
          state.liveTail ||= {};
          state.liveTail[source] = Math.min(state.liveTail[source] ?? Infinity, last.created);
        }
        if (removed && added.length) check(added, source);
        state.after = result.after || null;
        if (source === 'overview') state.capped = state.scanned >= cap && context.list !== 'history';
        if (result.hasMore && (!state.after || cursors.has(state.after)))
          throw Error('Reddit repeated a list cursor. List search is incomplete.');
        if (state.after) cursors.add(state.after);
        const pastWindow = Boolean(state.window && result.posts.at(-1)?.created! < state.window.after),
          ended =
            pastWindow ||
            !result.hasMore ||
            context.list === 'history' ||
            (source === 'posts' ? state.postsScanned! >= cap : state.capped);
        // Reddit sometimes ends the feed early with a short last page and no next link (measured 2026-11-16: once at
        // 1,283 of 2,094 items). A continuation that claims to be last is read once more before it is believed.
        if (
          removed &&
          !pastWindow &&
          !result.hasMore &&
          requested &&
          state.confirmedEnd !== source + ':' + requested
        ) {
          state.confirmedEnd = source + ':' + requested;
          state.after = requested;
          this.renderOwnList();
          continue;
        }
        // Then the Posts tab, always: it also covers posts if Overview was cut short or stopped at its bound (spec §26).
        if (ended && removed && source === 'overview') {
          state.source = 'posts';
          state.after = null;
          cursors.clear();
        } else state.done = ended;
        this.renderOwnList();
      } while (current() && !state.done);
      if (context.list === 'history') {
        await this.mergeViewedHistory(state, context, current);
        if (!current()) return;
      }
      // Every page was read without a safety stop: anything older that it didn't list is no longer on your profile.
      if (removed && !state.capped) state.liveDone = true;
      await checks;
      if (!current()) return;
      // Pooled archive lookups (spec §31) answer before the list is settled.
      this.flushArchiveLookups(state);
      await Promise.all(state.archiveLookups || []);
      if (!current()) return;
      if (removed && state.history) {
        await state.history;
        if (!current()) return;
        this.mergeArchiveHistory();
      }
      if (removed && state.liveDone && !state.error) this.settleSavedRemoved(state);
    } catch (error) {
      if (current()) {
        state.error = 'Could not search your ' + context.list + ': ' + (error as Error).message;
        if (/signed-in account changed|Sign in to Reddit/i.test((error as Error).message)) {
          state.items.clear();
          for (const node of this.nodes.values()) node.remove();
          this.nodes.clear();
          this.clearOwnListHeader();
          this.ownHeaderDismissed = location.pathname + ':' + context.list;
          this.ownIdentityChecked = false;
          queueMicrotask(() => {
            if (!this.dead) this.scan();
          });
        }
      }
    } finally {
      if (current()) {
        state.loading = false;
        this.discover!.disabled = false;
        this.renderOwnList();
      } else if (this.listState === state && generation === this.generation) state.interrupted = true;
    }
  },

  // Removed list (docs/own-removal-detection-spec.md U2): classify each of your items with RTRemovalModel.
  // Posts carry Reddit's own removal category; comments only count as removed when the archive captured the
  // removal (§9.1: Reddit blocks every logged-out check). Unknown is never shown as visible (R2).
  // Pooled archive removal lookups for the current list (spec §31): queued per kind, sent in requests of up to 100 IDs
  // once 100 are waiting, after a short window, or when the walk ends. Each caller gets the records for its items.
  archiveLookup(
    this: Discovery,
    posts: DiscoveryPost[],
    context: ProfileRoute,
    me?: NativeIdentity | null
  ): Promise<ArchiveLookupResult> {
    const state = this.listState;
    if (!state) return Promise.resolve({ archives: new Map(), failed: new Set() });
    const pool = (state.archivePool ||= { queue: [], timer: null });
    return new Promise((resolve) => {
      pool.queue.push({ posts, context, me, resolve });
      const waiting = pool.queue.reduce((n, entry) => n + entry.posts.length, 0);
      // Items newer than the first Removed card decide what lands above it (and keep its loader up): ask at once.
      const top =
          this.context?.section && this.renderedPosts?.length
            ? Number(this.renderedPosts[0].created) || 0
            : Infinity,
        urgent = posts.some((post) => (Number(post.created) || 0) > top);
      if (waiting >= archiveIdBatch || urgent) this.flushArchiveLookups(state);
      else if (!pool.timer)
        pool.timer = setTimeout(() => this.flushArchiveLookups(state), this.archiveBatchMs ?? 8000);
    });
  },

  async flushArchiveLookups(this: Discovery, state?: ListState | null) {
    const pool = state?.archivePool;
    if (!pool?.queue.length) return;
    clearTimeout(pool.timer!);
    pool.timer = null;
    const entries = pool.queue.splice(0),
      archives = new Map<string, DiscoveryPost>(),
      failed = new Set<string>(),
      { context, me } = entries[0],
      current = () => this.listState === state && !this.dead;
    for (const kind of ['post', 'comment']) {
      const ids = [
        ...new Set(
          entries
            .flatMap((entry) => entry.posts)
            .filter((post) => (post.kind === 'comment' ? 'comment' : 'post') === kind)
            .map((post) => post.id)
        )
      ];
      for (let index = 0; index < ids.length && current(); index += archiveIdBatch) {
        try {
          const result = await this.archive({
            action: 'archive-removal',
            username: context.username,
            ...(me ? { owner: me.owner } : {}),
            kind,
            ids: ids.slice(index, index + archiveIdBatch)
          });
          for (const raw of result.posts || []) {
            const archived = env.M.normalizeItem(raw, { source: 'arctic-shift' }) as DiscoveryPost | null;
            if (
              archived &&
              (archived.kind === 'comment') === (kind === 'comment') &&
              archived.author.toLowerCase() === context.username.toLowerCase()
            )
              archives.set(archived.fullname, archived);
          }
        } catch (error) {
          failed.add(kind);
          state!.removalNotes?.add(
            'The archive didn’t answer (' +
              (error as Error).message.replace(/\.$/, '') +
              '); some ' +
              (kind === 'comment' ? 'comments' : 'posts') +
              ' couldn’t be checked'
          );
          break;
        }
      }
    }
    for (const entry of entries) entry.resolve({ archives, failed });
  }
};
