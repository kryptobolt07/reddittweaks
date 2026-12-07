import type { Discovery } from './controller';
import { env } from './env';
import { profileBatchSize } from './constants';
import { itemKey, make } from './dom-helpers';
import { historyNsfw, pageRoute } from './route-identity';
import type {
  CardNode,
  Current,
  DiscoveryPost,
  ListState,
  ProfileRoute,
  ViewedHistoryResponse
} from './types';

type E = Element;
type H = HTMLElement;

interface ViewedHistoryMethods {
  appendRemovedPage(this: Discovery, state: ListState, items: DiscoveryPost[]): void;
  revealRemovedPrefix(this: Discovery): void;
  syncRemovedTopLoader(this: Discovery, posts?: DiscoveryPost[]): boolean;
  mergeViewedHistory(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    current: Current
  ): Promise<void>;
  loadViewedPage(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    options?: { replace?: boolean }
  ): Promise<void>;
  addViewedRows(this: Discovery, state: ListState, result: ViewedHistoryResponse, limit: number): void;
  revealMoreHistory(this: Discovery): Promise<void> | void;
  observeHistoryTail(this: Discovery): void;
  updateSearchEmpty(this: Discovery, show: boolean, slot?: 'listEmpty' | 'searchEmpty'): void;
}

export const viewedHistoryMethods: ViewedHistoryMethods = {
  appendRemovedPage(this: Discovery, state: ListState, items: DiscoveryPost[]): void {
    const tail = this.renderedPosts.at(-1);
    if (
      !tail ||
      items.some((post) => post.created > tail.created) ||
      this.loading?.parentElement !== this.feed
    ) {
      this.withFeedViewport(() => this.renderOwnList());
      return;
    }
    const fragment = document.createDocumentFragment(),
      queued: CardNode[] = [];
    for (const post of items) {
      if (!this.ownListMatch(post)) continue;
      const node = this.ownListCard(post, state);
      fragment.append(node);
      this.renderedPosts.push(post);
      this.live.set(itemKey(post), post);
      if (node.dataset.rtNativeState === 'idle') queued.push(node);
      else {
        node.rtShown = true;
        state.localPage!.hasDrawn = true;
      }
    }
    this.feed!.insertBefore(fragment, this.loading);
    for (const node of queued) this.queueNative(node);
    if (!state.localPage!.next) {
      this.historyObserver?.disconnect();
      this.historyObserver = null;
    }
  },

  /* Removed section (spec §27): the list fills top-down like Reddit's feed. Archive cards draw at once while live cards
       wait for Reddit's renderer, so a drawn card waits (data-rt-order-pending) behind the first undrawn card above it;
       older items never stand at the top only to be pushed down. A card once shown is never held again, so a new item
       inserted above (under the top loader) never blanks the cards below it. Cards that land above ones already shown get the
       entrance animation. A blocked renderer releases everything (its notice says why). */
  revealRemovedPrefix(this: Discovery): void {
    if (!this.context?.section || !this.feed) return;
    const page = this.listState?.localPage,
      release = Boolean(this.nativeBatch?.blocked || page),
      entering: CardNode[] = [],
      shown = new Set<Element>();
    let blocked = false;
    for (const post of this.renderedPosts || []) {
      const node = this.nodes.get(itemKey(post));
      if (!node || node.hidden) continue;
      const drawn = ['ready', 'failed'].includes(node.dataset.rtNativeState!),
        hold = blocked && drawn && !release && !node.rtShown;
      if (node.hasAttribute('data-rt-order-pending') !== hold)
        node.toggleAttribute('data-rt-order-pending', hold);
      if (drawn && !hold) {
        if (node.rtShown) shown.add(node);
        else {
          node.rtShown = true;
          entering.push(node);
        }
      }
      if (!drawn) blocked = true;
    }
    if (entering.length && shown.size) this.animateEntrance(entering, shown);
    if (page && (shown.size || entering.length)) page.hasDrawn = true;
  },

  /* Newer items than the first card can still arrive while the walk checks your newest pages and the archive history
       reads its newest records: Reddit's loading skeleton holds their place above the first card until they are settled,
       so nothing appears above what you are reading without a cue. */
  // It holds the top only while the list first settles (topLoaderMs, 10 s): newer items can wait minutes on paced
  // signed-out checks, and a loader that long sat over finished results. Later arrivals slide in with the entrance
  // animation (revealRemovedPrefix). It is re-checked whenever loading changes (updateProfileLoading), not only on
  // render, so it never outlives the load. While it shows, the bottom loader does not: one loader at a time.
  syncRemovedTopLoader(this: Discovery, posts: DiscoveryPost[] = this.renderedPosts || []): boolean {
    const feed = this.feed;
    if (!this.context?.section || this.context.list !== 'removed' || !feed) return false;
    const state = this.listState,
      top = posts.length ? Number(posts[0].created) || 0 : null,
      now = Date.now(),
      limit = this.topLoaderMs ?? 10000;
    if (state && top != null && state.loading && state.topLoaderSince == null) state.topLoaderSince = now;
    const fresh = state?.topLoaderSince != null && now - state.topLoaderSince < limit;
    if (fresh && !this.topLoaderTimer)
      this.topLoaderTimer = setTimeout(
        () => {
          this.topLoaderTimer = null;
          if (!this.dead && this.listState === state) this.updateProfileLoading();
        },
        limit - (now - state.topLoaderSince!) + 20
      );
    const pending =
      fresh &&
      Boolean(state?.loading) &&
      !state.walkPaused &&
      !state.storeOpen &&
      top != null &&
      (!state.liveTail?.overview ||
        state.liveTail.overview > top ||
        [...state.items.values()].some(
          (post) =>
            !post.removal &&
            !post.saved &&
            post.source !== 'arctic-shift' &&
            (Number(post.created) || 0) > top
        ) ||
        (Boolean(state.historyPending) &&
          ['post', 'comment'].some((kind) => (state.historyTail?.[kind] ?? Infinity) > top)));
    let loader = feed.rtTopLoading;
    if (pending && !loader) {
      loader = feed.rtTopLoading = make('div', 'rt-post-loading');
      loader.dataset.rtUi = 'removed-top-loading';
      loader.setAttribute('aria-label', 'Checking newer items');
      loader.append(this.feedLoader());
    }
    if (!loader) return false;
    if (loader.hidden === pending) loader.hidden = !pending;
    if (pending && feed.firstElementChild !== loader) feed.prepend(loader);
    return pending;
  },

  /* Reddit's own no-results view (spec §30) ends every empty profile search: plain search, Removed and the other lists.
       Reddit's title is kept and names the actual query; Removed replaces the hint only while items remain unverified. */
  /* Viewed-posts History (docs/viewed-history-spec.md): Reddit's own recent views first, then the older posts this device
       recorded, newest first, without repeats, up to the History limit. Reddit's 20 reads nothing. */
  async mergeViewedHistory(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    current: Current
  ): Promise<void> {
    const limit = this.settings.historyLimit ?? 20,
      nsfw = historyNsfw(this.settings);
    if ((limit === 20 && !nsfw) || !this.viewedHistory) return;
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!me || me.username.toLowerCase() !== context.username.toLowerCase())
      throw Error('Could not verify the account for recorded History.');
    const seeded = await this.viewedHistory({
      action: 'seed',
      owner: me.owner,
      username: me.username,
      items: [...state.items.values()].slice(0, 100)
    });
    if (!current()) return;
    if (!seeded?.ok) throw Error(seeded?.error || 'Recent History could not be saved.');
    if (context.section) {
      state.nativeHistory = new Map(state.items);
      await this.loadViewedPage(state, context, { replace: true });
      return;
    }
    const result = await this.viewedHistory({ action: 'load', owner: me.owner, username: me.username });
    if (!current()) return;
    if (!result?.ok || !Array.isArray(result.items))
      throw Error(result?.error || 'Recorded History could not be loaded.');
    this.addViewedRows(state, result, limit);
    this.renderOwnList();
  },

  async loadViewedPage(
    this: Discovery,
    state: ListState,
    context: ProfileRoute,
    { replace = false }: { replace?: boolean } = {}
  ): Promise<void> {
    const me = globalThis.RTNativeRemoval?.identity(document);
    if (!state.nativeHistory || !me || me.username.toLowerCase() !== context.username.toLowerCase()) return;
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
      const result = await this.viewedHistory({
        action: 'page',
        owner: me.owner,
        username: me.username,
        params,
        before: page.next,
        nativeIds: [...state.nativeHistory.values()].map((post) => post.fullname)
      });
      if (!current()) return;
      if (!result?.ok || !Array.isArray(result.items))
        throw Error(result?.error || 'Recorded History could not be loaded.');
      this.withFeedViewport(() => {
        if (replace) {
          state.items = new Map(state.nativeHistory);
          state.revealed = profileBatchSize;
          state.viewedOpened = result.opened || {};
          for (const key of this.nodes.keys()) if (!state.items.has(key)) this.dropCard(key);
        } else state.revealed! += profileBatchSize;
        this.addViewedRows(state, result, this.settings.historyLimit ?? 20);
        page.next = result.next!;
        page.ready = true;
        this.renderOwnList();
      });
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

  addViewedRows(this: Discovery, state: ListState, result: ViewedHistoryResponse, limit: number): void {
    // Reddit leaves NSFW posts out of its History, so those belong among its rows, not after them: below every row
    // known to have been opened later (seeded rows carry no real time).
    const opened = new Map<string, number | undefined>(Object.entries(state.viewedOpened || {})),
      between: DiscoveryPost[] = [];
    for (const raw of result.items!) if (!raw.seeded) opened.set(raw.fullname, raw.viewedAt);
    for (const raw of result.items!) {
      if (limit > 0 && limit !== 20 && state.items.size + between.length >= limit) break;
      const post = env.M.normalizePost({
        id: raw.id,
        title: raw.title,
        subreddit: raw.subreddit,
        author: raw.author,
        created_utc: raw.created,
        permalink: raw.permalink,
        over_18: raw.over18 === true,
        spoiler: raw.spoiler === true,
        score: raw.score,
        num_comments: raw.comments,
        thumbnail: raw.thumbnail,
        is_self: raw.postType === 'text'
      }) as DiscoveryPost | null;
      if (!post || state.items.has(itemKey(post))) continue;
      if (raw.postType) post.postType = raw.postType;
      if (!Number.isFinite(raw.score)) post.factsUnknown = true;
      post.viewedAt = raw.viewedAt;
      if (post.over18 && !raw.seeded) between.push(post);
      else state.items.set(itemKey(post), post);
    }
    if (between.length) {
      const rows = [...state.items.values()],
        at = (row: DiscoveryPost) => row.viewedAt ?? opened.get(row.fullname);
      const later = new Array(rows.length + 1).fill(-Infinity);
      for (let i = rows.length - 1; i >= 0; i--) later[i] = Math.max(later[i + 1], at(rows[i]) ?? -Infinity);
      state.items.clear();
      let next = 0;
      const add = (row: DiscoveryPost) => state.items.set(itemKey(row), row);
      rows.forEach((row, i) => {
        while (next < between.length && between[next].viewedAt! > later[i]) add(between[next++]);
        add(row);
      });
      while (next < between.length) add(between[next++]);
    }
  },

  revealMoreHistory(this: Discovery): Promise<void> | void {
    const state = this.listState;
    if (state?.hiddenHistory && (state.hiddenHistory >= profileBatchSize || !state.localPage?.next)) {
      state.revealed! += profileBatchSize;
      this.renderOwnList();
      return;
    }
    if (!state?.localPage?.next) return;
    if (this.context!.list === 'history') return this.loadViewedPage(state, this.context as ProfileRoute);
    return this.loadRemovedPage(state, this.context as ProfileRoute);
  },

  observeHistoryTail(this: Discovery): void {
    if (this.historyObserver || typeof IntersectionObserver !== 'function' || !this.loading) return;
    this.historyObserver = new IntersectionObserver(
      (entries) => {
        if (!this.listState?.localPage?.error && entries.some((entry) => entry.isIntersecting))
          this.revealMoreHistory();
      },
      { rootMargin: '800px' }
    );
    this.historyObserver.observe(this.loading);
  },

  updateSearchEmpty(this: Discovery, show: boolean, slot: 'listEmpty' | 'searchEmpty' = 'listEmpty'): void {
    let empty = this[slot];
    if (!show) {
      if (empty) empty.hidden = true;
      return;
    }
    if (!empty || empty.dataset.rtUi !== 'search-empty') {
      empty?.remove();
      empty = this[slot] = make('div');
      empty.id = 'rt-search-empty-' + crypto.randomUUID();
      empty.dataset.rtUi = 'search-empty';
      empty.setAttribute('role', 'status');
      empty.addEventListener('click', (event) => {
        if (event.composedPath().some((node) => (node as E)?.matches?.('button,[role="button"]')))
          this.fillHeaderSearch(this.context?.q || '');
      });
    }
    if (empty.parentElement !== this.feed) this.feed!.append(empty);
    empty.hidden = false;
    const text = () => {
      const view = empty!.querySelector('[data-testid="search-error-message"]'),
        leaves = [...empty!.querySelectorAll<H>('*')].filter((node) => !node.children.length);
      const title =
        view?.querySelector<H>(':scope > div') ||
        empty!.querySelector<H>('h1,h2,[role="heading"]') ||
        leaves.find((node) => /couldn.t find any results/i.test(node.textContent!));
      const description =
        (view ? view.querySelectorAll<H>(':scope > div')[1] : null) ||
        empty!.querySelector<H>('p') ||
        leaves.find((node) => /double.check your spelling/i.test(node.textContent!));
      if (title) {
        const base = (title.dataset.rtBase ||= (
            title.textContent!.match(/^\s*(.*?couldn.t find any results)/i)?.[1] || title.textContent!
          ).trim()),
          q = (this.context?.q || '').trim(),
          want = q ? base + ' for "' + q + '"' : base;
        if (title.textContent !== want) title.textContent = want;
      }
      if (description) {
        const base = (description.dataset.rtBase ??= description.textContent!.trim()),
          counts = this.context?.list === 'removed' ? this.removedCounts() : null,
          unknown = counts ? counts.unknownPosts + counts.unknownComments : 0,
          want = unknown
            ? unknown + ' items could not be verified. Try a wider time range or adjust your filters.'
            : base;
        if (description.textContent !== want) description.textContent = want;
      }
    };
    const failed = () =>
      this.setStatus(
        this.context?.list === 'removed'
          ? 'No matching removals were found; Reddit’s empty search view could not be loaded.'
          : 'No results were found; Reddit’s empty search view could not be loaded.',
        true
      );
    if (empty.rtNativeEmptyReady) {
      text();
      return;
    }
    if (empty.rtNativeEmptyFailed) {
      failed();
      return;
    }
    if (empty.rtNativeEmptyTask) return;
    const generation = this.generation,
      context = this.context!;
    empty.append(this.feedLoader());
    empty.rtNativeEmptyTask = this.request({
      action: 'render-search-empty',
      username: context.username,
      target: empty.id
    })
      .then((result) => {
        if (this.generation !== generation || this[slot] !== empty || !empty!.isConnected) return;
        if (!result?.rendered) throw Error('Reddit’s native empty view was unavailable.');
        empty!.rtNativeEmptyReady = true;
        text();
      })
      .catch(() => {
        if (this.generation !== generation || this[slot] !== empty) return;
        empty!.replaceChildren();
        empty!.rtNativeEmptyFailed = true;
        failed();
      })
      .finally(() => {
        empty!.rtNativeEmptyTask = null;
      });
  }
};
