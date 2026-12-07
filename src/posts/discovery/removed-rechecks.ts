import type { Discovery } from './controller';
import { env } from './env';
import { itemKey } from './dom-helpers';
import type { DiscoveryPost, ListState, ProfileRoute, Timer } from './types';
import type { RemovalCheckResult, SavedRemoved } from './removal-types';

type H = HTMLElement;

interface RemovedRechecksMethods {
  removedCheckOn(this: Discovery, key: string, settings?: RTSettings | null): boolean;
  startRemovedRechecks(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    posts?: Iterable<DiscoveryPost>
  ): void;
  stopRemovedRechecks(this: Discovery): void;
  scheduleRemovedRechecks(this: Discovery, state: ListState, context: ProfileRoute, delay: number): void;
  pumpRemovedRechecks(this: Discovery, state: ListState, context: ProfileRoute): Promise<void>;
  livePassed(this: Discovery, item: DiscoveryPost): boolean;
  mergeArchiveItem(this: Discovery, key: string): boolean;
  showSavedRemoved(this: Discovery, state: ListState, context: ProfileRoute): Promise<void>;
  savedRemovedPost(this: Discovery, raw: SavedRemoved, context: ProfileRoute): DiscoveryPost | null;
  settleSavedRemoved(this: Discovery, state: ListState): void;
  dropCard(this: Discovery, key: string): void;
  mergeArchiveHistory(this: Discovery): number;
}

export const removedRechecksMethods: RemovedRechecksMethods = {
  /* Scroll rechecks (spec §35): removed cards whose result is stale (removed within a week: after 1 h; older: after 24 h)
       are rechecked when they come within one screen, those on screen first, about one a second, at most 30 per visit.
       A card that leaves before its turn is skipped. Each card is unobserved once checked. */
  removedCheckOn(this: Discovery, key: string, settings: RTSettings | null = this.settings) {
    return globalThis.RTRemovalModel?.checkEnabled(settings, key) === true;
  },

  startRemovedRechecks(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    posts: Iterable<DiscoveryPost> = state.items.values()
  ) {
    if (typeof IntersectionObserver !== 'function' || !this.removedCheckOn('removalCheckOnScroll')) return;
    const R = globalThis.RTRemovalModel!;
    // Keep at most 100 cards nearest the viewport, which is enough for a 30-check visit.
    const rechecks = (state.rechecks ||= {
      done: 0,
      limit: this.removedRecheckLimit ?? 30,
      near: new Map(),
      observed: new WeakSet()
    });
    if (rechecks.done >= rechecks.limit) return;
    if (!this.recheckObserver) {
      const observer = (this.recheckObserver = new IntersectionObserver(
        (entries) => {
          if (this.recheckObserver !== observer) return;
          for (const entry of entries) {
            const key = (entry.target as H).dataset.key!;
            if (this.nodes.get(key) !== entry.target) continue;
            if (entry.isIntersecting) {
              if (rechecks.near.size < 100 || rechecks.near.has(key))
                rechecks.near.set(key, new WeakRef(entry.target as H));
            } else rechecks.near.delete(key);
          }
          this.pumpRemovedRechecks(state, context);
        },
        { rootMargin: '100% 0px' }
      ));
    }
    const t = Date.now();
    for (const post of posts) {
      if (
        post.source === 'arctic-shift' ||
        post.approved ||
        !post.checkedAt ||
        !R.viewStale(
          { ...post.removal, fullname: post.fullname, created: post.created, checkedAt: post.checkedAt },
          t
        )
      )
        continue;
      const node = this.nodes.get(itemKey(post));
      if (node && !rechecks.observed.has(node)) {
        rechecks.observed.add(node);
        this.recheckObserver.observe(node);
      }
    }
  },

  stopRemovedRechecks(this: Discovery) {
    this.recheckObserver?.disconnect();
    this.recheckObserver = null;
    clearTimeout(this.recheckTimer as Timer);
    this.recheckTimer = 0;
    const checks = this.listState?.rechecks;
    if (!checks) return;
    checks.controller?.abort();
    checks.near.clear();
    checks.observed = new WeakSet();
    if (checks.post) {
      checks.post.checking = false;
      this.refreshRemovalPill(checks.post);
    }
  },

  scheduleRemovedRechecks(this: Discovery, state: ListState, context: ProfileRoute, delay: number) {
    clearTimeout(this.recheckTimer as Timer);
    this.recheckTimer = setTimeout(() => {
      this.recheckTimer = 0;
      this.pumpRemovedRechecks(state, context);
    }, delay);
  },

  async pumpRemovedRechecks(this: Discovery, state: ListState, context: ProfileRoute) {
    const checks = state.rechecks,
      generation = this.generation;
    if (
      !checks ||
      checks.busy ||
      this.recheckTimer ||
      !this.recheckObserver ||
      document.visibilityState === 'hidden'
    )
      return;
    const observer = this.recheckObserver;
    const live = () =>
      !this.dead &&
      this.listState === state &&
      this.context === context &&
      this.generation === generation &&
      this.recheckObserver === observer;
    if (checks.pausedUntil! > Date.now()) {
      this.scheduleRemovedRechecks(state, context, checks.pausedUntil! - Date.now());
      return;
    }
    // Measure candidates together before painting the checking pill. IntersectionObserver updates eligibility.
    const near = [...checks.near.values()]
      .map((ref) => ref.deref())
      .filter((node) => node?.isConnected)
      .map((node) => {
        const rect = node!.getBoundingClientRect(),
          height = globalThis.innerHeight || 800;
        return {
          node: node!,
          distance: rect.bottom < 0 ? -rect.bottom : rect.top > height ? rect.top - height : 0
        };
      })
      .sort((a, b) => a.distance - b.distance);
    const next = near.find(({ node }) => {
      const post = state.items.get(node.dataset.key!);
      return !node.hidden && post?.removal?.removed && !post.approved;
    });
    const checker = this.removalChecker?.();
    if (!next || !checker || checks.done >= checks.limit) return;
    const { node } = next,
      post = state.items.get(node.dataset.key!)!,
      controller = (checks.controller = new AbortController());
    checks.busy = true;
    checks.post = post;
    post.checking = true;
    this.refreshRemovalPill(post);
    let result: RemovalCheckResult;
    try {
      result = await checker.checkItem(
        {
          fullname: post.fullname,
          kind: post.kind === 'comment' ? 'comment' : 'post',
          created: post.created,
          subreddit: post.subreddit,
          permalink: post.permalink,
          knownState: post.removal!.state,
          flags: post.removal!.flags,
          moderation: post.moderation
        },
        { view: true, stored: true, signal: controller.signal }
      );
    } catch {
      result = { denied: { reason: 'error' } };
    }
    checks.busy = false;
    checks.controller = null;
    checks.post = null;
    post.checking = false;
    if (!live()) {
      if (this.listState === state && this.context === context && this.recheckObserver && checks.near.size)
        this.scheduleRemovedRechecks(state, context, 1000);
      return;
    }
    if (result?.denied?.reason === 'busy') {
      this.refreshRemovalPill(post);
      this.scheduleRemovedRechecks(state, context, 1000);
      return;
    }
    if (result?.denied?.retryAt) {
      checks.pausedUntil = result.denied.retryAt;
      this.refreshRemovalPill(post);
      this.scheduleRemovedRechecks(state, context, Math.max(1000, checks.pausedUntil - Date.now()));
      return;
    }
    checks.near.delete(node.dataset.key!);
    this.recheckObserver.unobserve(node);
    if (result?.record) {
      checks.done++;
      this.applyRemovalRecords([result.record], context);
    }
    this.refreshRemovalPill(post);
    if (checks.done >= checks.limit) {
      this.stopRemovedRechecks();
      return;
    }
    if (result?.refused) checks.pausedUntil = result.retryAt || Date.now() + 30 * 60000;
    if (checks.near.size)
      this.scheduleRemovedRechecks(
        state,
        context,
        Math.max(this.recheckGapMs ?? 1000, (checks.pausedUntil || 0) - Date.now())
      );
  },

  /* Removed, then deleted by you (spec §18 P3): your Arctic Shift history over the time the profile walk covered.
       Items no longer on your profile that the archive recorded as removed by moderators, Reddit or AutoModerator are
       added; self-deleted items are not. Only with "Use the archive" on. */
  // A record from your archive history joins the list when nothing live has it, or when the live item turned out
  // self-deleted. A live item that is still being checked waits; mergeArchiveHistory runs again after each check.
  // The profile walk is newest first: once it has passed an item's date without listing it, the item is not on your
  // profile. Posts also count the Posts tab walk; a completed walk has passed everything (spec §27).
  livePassed(this: Discovery, item: DiscoveryPost) {
    const state = this.listState,
      tail = state?.liveTail || {};
    if (state?.liveDone) return true;
    return (
      (tail.overview ?? Infinity) < item.created ||
      (item.kind !== 'comment' && (tail.posts ?? Infinity) < item.created)
    );
  },

  mergeArchiveItem(this: Discovery, key: string) {
    const state = this.listState,
      R = globalThis.RTRemovalModel,
      item = state?.archiveHistory?.get(key);
    if (!item || !R?.afterDeletion) return false;
    const existing = state!.items.get(key),
      live = existing && !existing.saved ? existing : null;
    if (live?.source === 'arctic-shift' || (live && live.removal?.state !== 'deleted')) return false;
    if (!live && !this.livePassed(item)) return false;
    // A saved archive card for the same item is kept and redrawn in place; anything else gets a new card.
    const removal = R.afterDeletion(item, { deleted: Boolean(live), absent: !live });
    if (!removal) return false;
    item.removal = removal;
    if (existing && !(existing.saved && existing.source === 'arctic-shift')) this.dropCard(key);
    state!.items.set(key, item);
    return true;
  },

  /* The saved Removed list (spec §27): shown at once on open, so search and the list answer before the walk does.
       Each entry is marked saved until a fresh check replaces it; a complete walk drops the rest and saves its result. */
  async showSavedRemoved(this: Discovery, state: ListState, context: ProfileRoute) {
    const me = globalThis.RTNativeRemoval?.identity(document),
      R = globalThis.RTRemovalModel;
    if (!me || !R || !this.removalCache || me.username.toLowerCase() !== context.username.toLowerCase())
      return;
    // Opening Removed reviews your removals: it acknowledges new changes (the toolbar count) for this account.
    Promise.resolve()
      .then(() => this.removalCache({ action: 'list-seen', owner: me.owner, username: me.username }))
      .catch(() => {});
    let saved: { items?: SavedRemoved[]; historyAt?: number };
    try {
      saved = await this.removalCache({ action: 'list-load', owner: me.owner, username: me.username });
    } catch {
      return;
    }
    if (this.listState !== state || !Array.isArray(saved?.items)) return;
    state.savedHistoryAt = Number.isFinite(saved.historyAt) && saved.historyAt! > 0 ? saved.historyAt! : 0;
    for (const raw of saved.items) {
      const post = this.savedRemovedPost(raw, context);
      if (post && !state.items.has(itemKey(post))) state.items.set(itemKey(post), post);
    }
    if (state.items.size) this.renderOwnList();
  },

  savedRemovedPost(this: Discovery, raw: SavedRemoved, context: ProfileRoute) {
    const label = globalThis.RTRemovalModel?.STATES[raw.removal?.state!]?.label;
    if (!label || (raw.source === 'arctic-shift' && !this.settings.archiveDiscovery)) return null;
    const source = raw.source === 'arctic-shift' ? { source: 'arctic-shift' as const } : undefined,
      base = {
        id: raw.id,
        author: context.username,
        subreddit: raw.subreddit,
        created_utc: raw.created,
        score: raw.score,
        num_comments: raw.comments,
        postScore: raw.postScore,
        postComments: raw.postComments,
        thumbnail: raw.thumbnail,
        permalink: raw.permalink,
        over_18: raw.over18,
        spoiler: raw.spoiler
      };
    const post = (
      raw.kind === 'comment'
        ? env.M.normalizeComment(
            {
              ...base,
              body: raw.body,
              link_title: raw.title,
              link_id: 't3_' + (raw.permalink.match(/\/comments\/([a-z0-9]+)\//i)?.[1] || '')
            },
            source
          )
        : env.M.normalizePost({ ...base, title: raw.title, selftext: raw.body, is_self: true }, source)
    ) as DiscoveryPost | null;
    if (!post) return null;
    if (raw.postType) post.postType = raw.postType as RTPostType;
    if (!Number.isFinite(raw.score)) post.factsUnknown = true;
    post.removal = { ...raw.removal!, label, removed: true };
    post.saved = true;
    return post;
  },

  settleSavedRemoved(this: Discovery, state: ListState) {
    const keepArchive = state.archiveHistoryError || !this.settings.archiveDiscovery;
    // An incremental history read didn't re-read archive removals older than its floor: those stay from the saved list.
    const unread = (post: DiscoveryPost) =>
      post.source === 'arctic-shift' &&
      state.historyFloor != null &&
      !state.archiveHistoryError &&
      post.created < state.historyFloor;
    for (const [key, post] of state.items)
      if (post.saved && !(keepArchive && post.source === 'arctic-shift') && !unread(post)) {
        state.items.delete(key);
        this.dropCard(key);
      }
    this.renderOwnList();
    if (state.window) return; // A date-window search never replaces the saved whole-account result.
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!me || !this.removalCache) return;
    const items = [...state.items.values()]
      .filter((post) => post.removal?.removed)
      .slice(0, 2000)
      .map((post) => ({
        fullname: post.fullname,
        kind: post.kind === 'comment' ? 'comment' : 'post',
        id: post.id,
        created: post.created,
        subreddit: post.subreddit,
        permalink: post.permalink,
        title: post.title || '',
        body: post.source === 'arctic-shift' ? post.body : (post.moderation?.authorBody ?? post.body),
        source: post.source === 'arctic-shift' ? 'arctic-shift' : 'reddit',
        postType: post.postType || '',
        score: post.score,
        comments: post.comments,
        postScore: post.postScore,
        postComments: post.postComments,
        thumbnail:
          (post.media || [])
            .map((m) => (m.kind === 'video' ? m.poster : (m as RTMediaImageItem).url))
            .find(Boolean) ||
          post.thumbnail ||
          '',
        over18: post.over18 === true,
        spoiler: post.spoiler === true,
        removal: {
          state: post.removal!.state,
          confidence: post.removal!.confidence,
          why: post.removal!.why,
          flags: post.removal!.flags || []
        }
      }));
    Promise.resolve(
      this.removalCache({
        action: 'list-save',
        owner: me.owner,
        username: me.username,
        items,
        historyAt: state.historyComplete
          ? state.historyStartedAt
          : state.historyFloor != null && !state.archiveHistoryError
            ? state.savedHistoryAt
            : 0
      })
    ).catch(() => {});
  },

  // The card was drawn for a different record of this item (live or archived); the next render draws a new one.
  dropCard(this: Discovery, key: string) {
    const node = this.nodes.get(key);
    this.nodes.delete(key);
    this.postMetadata?.delete(key);
    this.publishedCards?.delete(key);
    this.listState?.rechecks?.near.delete(key);
    if (!node) return;
    this.nativeObserver?.unobserve(node);
    this.recheckObserver?.unobserve(node);
    if (node.rtEnterTimer) {
      clearTimeout(node.rtEnterTimer);
      node.rtEnterTimer = null;
    }
    const batch = this.nativeBatch,
      index = batch?.queue.indexOf(node) ?? -1;
    if (index >= 0) batch.queue.splice(index, 1);
    batch?.requests.get(node)?.abort();
    const group = this.activeProfileBatch,
      position = group?.nodes.indexOf(node) ?? -1;
    if (position >= 0) {
      group!.nodes.splice(position, 1);
      if (!group!.nodes.length) this.finishProfileBatch(group!);
    }
    const slot = this.outerVirtualSlot(node);
    this.stopWatchingRecovery(node);
    if (slot !== node) this.stopWatchingRecovery(slot);
    slot.remove();
    if (slot !== node) this.pruneVirtualSlots([slot]);
    node.remove();
  },

  mergeArchiveHistory(this: Discovery) {
    let merged = 0;
    for (const key of this.listState?.archiveHistory?.keys() || []) if (this.mergeArchiveItem(key)) merged++;
    return merged;
  }
};
