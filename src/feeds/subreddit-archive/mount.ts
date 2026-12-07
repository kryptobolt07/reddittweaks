import type { CommunityKind, ThreadRoute } from '../subreddit-archive-types';
import { FEED_STASH_TTL, mountedAttr } from './constants';
import type { SubredditArchive } from './controller';
import { make } from './dom';
import { hold, release } from './notice';

export const mountMethods = {
  // ---- feed page ----------------------------------------------------------------------------------------------
  mount(this: SubredditArchive, modal: HTMLElement, kind: CommunityKind, thread: ThreadRoute | null = null) {
    this.syncStyles(true);
    const name = modal.getAttribute('subredditname')!,
      f = globalThis.RTFeedFilters,
      params = new URLSearchParams(location.search);
    this.name = name;
    this.kind = kind;
    this.filters = f ? f.read(location) : null;
    this.top = params.get('rt_top') === '1';
    this.viewType = params.get('feedViewType') === 'compactView' ? 'compactView' : 'cardView';
    this.flairFilter = (params.get('rt_flair') || '').trim();
    this.nsfwFilter = params.get('rt_nsfw') === '1' ? 'only' : params.get('rt_nsfw') === '0' ? 'hide' : '';
    this.mobileTab = 'feed';
    const stash = this.feedStash,
      reuse = stash && stash.name === name!.toLowerCase() && Date.now() - stash.at < FEED_STASH_TTL;
    if (stash && (!reuse || !thread)) this.clearFeedStash();
    this.states = !thread && reuse ? stash.states : new Map();
    if (!thread && !reuse) this.feedScrollY = undefined;
    if (!thread && reuse) {
      for (const state of this.states.values()) {
        state.loading = false;
        for (const [id, ref] of state.stashedCards || []) {
          const card = ref.deref();
          if (card) state.cards.set(id, card);
        }
        state.stashedCards = null;
        for (const [id, gap] of state.stashedGaps || []) {
          const slot = make('div', gap.className);
          slot.dataset.fullname = id;
          slot.dataset.rtUi = gap.ui;
          slot.setAttribute('data-rt-archive-gap', '');
          slot.setAttribute('aria-hidden', 'true');
          slot.style.cssText = gap.style;
          if (gap.media) slot.dataset.rtArchiveMediaState = gap.media;
          state.cards.set(id, slot);
        }
        state.stashedGaps = null;
      }
      this.restoreFeedScroll(stash.scrollY!);
    }
    const layout = (this.layout = make('div', 'grid-container theme-rpl grid ' + this.navigationClass()));
    layout.dataset.rtUi = 'archive-subreddit';
    layout.dataset.rtSubreddit = name;
    layout.dir = 'ltr';
    const subgrid = make(
      'div',
      'subgrid-container m:col-start-2 box-border flex flex-col order-2 w-full m:w-[1120px] xs:px-md m:px-lg mx-auto min-h-[calc(100dvh_-_var(--shreddit-header-height))] justify-stretch'
    );
    subgrid.id = 'subgrid-container';
    this.headerEl = make('div', 'masthead w-full relative subreddit-feed-masthead rt-sra-header');
    this.headerEl.dataset.rtUi = 'archive-header';
    this.renderHeader();
    const columns = make(
      'div',
      'main-container gap-lg w-full flex-1 grid place-content-between grid-cols-[minmax(0,1fr)] fixed-sidebar xs:[&.fixed-sidebar]:grid-cols-[minmax(0,756px)_minmax(0,316px)] xs:[&.flex-sidebar]:grid-cols-[minmax(0,756px)_auto]'
    );
    const main = (this.mainEl = make('main', 'main w-full min-w-0' + (thread ? ' rt-sra-post-page' : '')));
    main.id = 'main-content';
    this.listEl = make('shreddit-feed', 'nd:visible');
    this.listEl.dataset.rtArchiveFeed = 'true';
    this.listEl.setAttribute('aria-live', 'polite');
    this.startScrollKeeper(this.listEl);
    this.listEl.addEventListener('click', (event) => {
      const pill = (event.target as HTMLElement | null)?.closest?.<HTMLElement>(
        '.rt-archive-flair-pill[data-rt-flair]'
      );
      if (!pill || this.mounted?.thread) return;
      event.preventDefault();
      event.stopPropagation();
      const flair = pill.dataset.rtFlair || '';
      this.setExtraFilters({ flair: this.flairFilter === flair ? '' : flair });
    });
    this.footEl = make('div', 'rt-sra-foot');
    this.sentinel = make('div', 'rt-sra-sentinel');
    this.sentinel.setAttribute('aria-hidden', 'true');
    this.statusTop = make('p', 'rt-sra-note text-12 text-neutral-content-weak');
    this.statusTop.hidden = true;
    if (!thread)
      main.append(
        this.buildControls(),
        make('hr', 'border-0 border-b-sm border-solid border-b-neutral-border-weak')
      );
    main.append(this.statusTop, this.listEl, this.footEl, this.sentinel);
    const sidebar = (this.sidebarEl = make(
      'aside',
      'rt-sra-sidebar-rail right-sidebar min-w-0 w-[316px] max-w-[316px] hidden xs:block styled-scrollbars xs:sticky xs:top-[56px] xs:max-h-screen-without-header xs:overflow-y-auto xs:overflow-x-hidden'
    ));
    sidebar.id = 'right-sidebar-container';
    this.sidebarThread = Boolean(thread);
    this.mobileTabsEl = thread ? null : this.buildMobileTabs();
    this.mobileAboutEl = thread ? null : make('div', 'rt-sra-mobile-about');
    if (this.mobileAboutEl) {
      this.mobileAboutEl.dataset.rtUi = 'archive-mobile-about';
      this.mobileAboutEl.hidden = true;
    }
    this.renderSidebar();
    columns.append(main, sidebar);
    if (this.mobileAboutEl) columns.append(this.mobileAboutEl);
    subgrid.append(
      ...(thread ? [] : [this.headerEl, ...(this.mobileTabsEl ? [this.mobileTabsEl] : [])]),
      columns
    );
    layout.append(subgrid);
    this.mountNavigation(layout, name);
    modal.before(layout);
    modal.setAttribute(mountedAttr, 'true');
    hold(modal);
    document.documentElement.setAttribute('data-rt-subreddit-archive', '');
    this.mounted = { modal, kind, name, thread };
    this.loadNavigation();
    if (typeof IntersectionObserver === 'function') {
      this.io = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            if (this.mounted?.thread)
              (this.loadMoreThread as (_options?: { auto?: boolean }) => void)({ auto: true });
            else this.loadMore({ auto: true });
          }
        },
        { rootMargin: '800px 0px' }
      );
      this.io.observe(this.sentinel);
    }
    this.loadMeta(name, () => {
      if (this.mounted?.name === name) {
        this.renderHeader();
        this.renderSidebar();
      }
    });
    if (thread) {
      this.threadViewport = globalThis.matchMedia?.('(max-width:639px)');
      this.threadViewport?.addEventListener('change', this.onThreadViewport);
      const seen = this.recentPosts?.get('t3_' + thread.postId);
      this.threadState = {
        route: thread,
        post: seen && seen.subreddit?.toLowerCase() === name!.toLowerCase() ? seen : null,
        items: [],
        seen: new Set(),
        hasMore: true,
        loading: false,
        cursor: null
      };
      this.loadThread();
    } else {
      this.syncAll();
      this.refresh();
      if (!reuse) this.restoreFeedAnchor();
      this.mountedBefore = true;
    }
  },

  unmount(this: SubredditArchive) {
    const m = this.mounted;
    if (!m) return;
    this.mounted = null;
    this.cancelFeedRestore?.();
    if (this.anchorFrame) cancelAnimationFrame(this.anchorFrame);
    this.anchorFrame = 0;
    if (this.threadState) {
      this.cancelAutoRetry(this.threadState);
      this.threadState.modulesController?.abort();
      this.threadState.commentWindow?.clear();
    }
    this.scrollKeeper?.stop();
    this.scrollKeeper = null;
    this.threadState = null;
    this.savedFeedAnchor = null;
    this.threadViewport?.removeEventListener('change', this.onThreadViewport);
    this.threadViewport = null;
    this.chipsMedia?.removeEventListener?.('change', this.onChipsMedia);
    this.chipsMedia = null;
    globalThis.RTFeedFilters?.releaseRail?.(this.chipsEl);
    this.io?.disconnect();
    this.io = null;
    this.picker?.close(false);
    this.closeMenus();
    const stashFeed = !m.thread && !this.dead && this.enabled;
    for (const state of this.states.values()) this.retireFeedState(state, { stashCards: stashFeed! });
    if (stashFeed) {
      this.clearFeedStash();
      this.feedStash = {
        name: m.name.toLowerCase(),
        states: this.states,
        scrollY: this.feedScrollY ?? scrollY,
        at: Date.now()
      };
      this.feedStashTimer = setTimeout(() => this.clearFeedStash(), FEED_STASH_TTL);
    }
    this.states = new Map();
    // Keep the left nav (rendered, loading, or showing its fallback): the next mount of the same community moves it
    // instead of re-rendering from an empty placeholder (no blank nav). A loading nav keeps its request;
    // mountNavigation aborts it if the nav isn't reused.
    const nav = this.navigation,
      keep = ['loading', 'ready', 'failed'].includes(nav?.dataset.state!);
    this.navigation = null;
    if (keep && nav!.dataset.state === 'loading') this.keptNavigationController = this.navigationController;
    else this.navigationController?.abort();
    this.navigationController = null;
    this.keptNavigation = keep ? nav : null;
    nav?.remove();
    this.layout?.remove();
    this.layout = null;
    m.modal.removeAttribute(mountedAttr);
    document.documentElement.removeAttribute('data-rt-subreddit-archive');
    if (m.modal.isConnected) release(m.modal);
    this.mainEl =
      this.listEl =
      this.footEl =
      this.statusTop =
      this.sentinel =
      this.headerEl =
      this.sidebarEl =
      this.mobileTabsEl =
      this.mobileAboutEl =
        null;
    this.sortMenu =
      this.dateMenu =
      this.typeMenu =
      this.menuRows =
      this.chipsEl =
      this.viewBtn =
      this.phoneOptionsBtn =
      this.phoneViewBtn =
      this.coverageEl =
      this.postersEl =
        null;
  },

  clearFeedStash(this: SubredditArchive) {
    clearTimeout(this.feedStashTimer);
    this.feedStashTimer = 0;
    this.feedStash = null;
  }
};
