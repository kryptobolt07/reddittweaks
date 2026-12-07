import type { Discovery } from './controller';
import { env } from './env';
import { FEED_TRIGGER, PROFILE_REDDIT_SEARCH_CAPABILITIES, publishedProfileCard } from './constants';
import { button, make, pageMain } from './dom-helpers';
import { glyph } from './icons';
import { pageRoute, parseProfileSearch, signedOutReads } from './route-identity';
import type { MountIdentity } from './types';

export const feedScanMethods = {
  // What the mounted profile hangs on. While none of it is replaced, page-level
  // churn needs no reconciliation.
  mountIdentity(this: Discovery): MountIdentity {
    const main = pageMain(),
      profile = this.context?.kind === 'profile';
    return {
      main,
      feed: profile ? main?.querySelector<HTMLElement>('shreddit-feed,[data-rt-archive-feed]') || null : null,
      dropdown: profile ? this.findDropdown(main) : null,
      tabs: main?.querySelector<HTMLElement>('#profile-feed-tabgroup') || null
    };
  },

  // Cheap check against the recorded identity: what was found must still be
  // attached where it was; what was absent is looked for again.
  sameMount(this: Discovery) {
    const seen = this.mountSeen;
    if (!seen?.main?.isConnected) return false;
    const { main, feed, dropdown, tabs } = seen;
    if (feed && (!feed.isConnected || !main.contains(feed))) return false;
    // A section's Filter pill went with a row Reddit redrew, or Reddit's View row arrived after ours.
    const own = this.sectionFilters;
    if (own && (!own.bar.isConnected || (own.row && globalThis.RTListFilters?.viewRow(main)))) return false;
    if (
      dropdown
        ? !dropdown.isConnected ||
          !main.contains(dropdown) ||
          (this.activityMain && !dropdown.contains(this.activityMain))
        : this.context?.kind === 'profile' && this.findDropdown(main)
    )
      return false;
    return tabs ? tabs.isConnected && main.contains(tabs) : !main.querySelector('#profile-feed-tabgroup');
  },

  findDropdown(this: Discovery, main?: HTMLElement | null): HTMLElement | null {
    const known = this.activityDropdown;
    if (known?.isConnected && main?.contains(known)) return known;
    for (const node of main?.querySelectorAll<HTMLElement>('rpl-dropdown') || [])
      if (!node.closest('shreddit-feed') && node.querySelector(FEED_TRIGGER)) return node;
    return null;
  },

  scan(this: Discovery, { cheap = false }: { cheap?: boolean } = {}) {
    if (this.orphaned()) return;
    this.syncDiscoveryWatch();
    globalThis.RTPageArrival?.note();
    this.syncProfileNotice();
    this.syncProfileArrival();
    const nativeAccount =
      (/^\/user\//i.test(location.pathname) && globalThis.RTNativeRemoval?.identity(document)) || null;
    this.ensureOwnIdentity(nativeAccount);
    this.syncOwnListHeader();
    const context = pageRoute();
    if (context?.key !== this.context?.key) this.profileScrollRestore?.abort();
    if (this.profileReturnKey !== context?.key) this.profileReturnKey = null;
    if (this.profileHandoff && this.profileHandoff.key !== context?.key) {
      const handoff = this.profileHandoff;
      if (
        handoff.stage &&
        !handoff.activity &&
        handoff.sourceKey === this.profileReturnKey &&
        pageMain() === handoff.incoming
      )
        return;
      if (
        handoff.activity &&
        this.blockedProfile &&
        context?.kind === 'profile' &&
        context.username.toLowerCase() === this.context!.username!.toLowerCase() &&
        context.key !== handoff.sourceKey
      )
        handoff.key = context.key;
      else this.clearProfileHandoff();
    }
    if (this.blockedProfile && document.querySelector('shreddit-app[user-logged-in="false"]')) {
      this.blockedProbes?.clear();
      this.discardAllParked();
      this.reset();
    }
    if (
      this.context?.section &&
      ((nativeAccount && nativeAccount.username.toLowerCase() !== this.context.username.toLowerCase()) ||
        document.querySelector('shreddit-app[user-logged-in="false"]'))
    ) {
      this.discardAllParked();
      this.reset({ restoreImmediately: true });
    }
    const held = this.holdsOutgoingTab(context);
    this.syncRemovedTab(this.settings.postDiscovery ? nativeAccount?.owner : '', context, nativeAccount);
    if (held) {
      this.profileTransition = true;
      return;
    }
    if (this.holdsListTab(context)) return;
    this.releaseStrayHidden(context);
    // Our own History and Removed are kept for Back; a tab Reddit draws itself has nothing of ours to keep.
    // Its filters are ours, though (docs/feed-controls-ux-plan.md §18): judged on Reddit's cards, read from nowhere.
    if (context?.view === 'list-tab') {
      if (this.context) this.leaveProfile({ always: !this.context.section });
      const feed = pageMain()?.querySelector<HTMLElement>('shreddit-feed:not([data-rt-ui])') || null;
      this.listTab = {
        feed,
        path: location.pathname + location.search,
        user: context.username.toLowerCase(),
        since: 0
      };
      this.syncListFilters(feed);
      return;
    }
    this.listTab = null;
    this.listFilters?.leave();
    this.listFilters?.sweep();
    if (
      !this.isSearch() &&
      this.settings.postDiscovery &&
      (context?.kind === 'post' || (context?.kind !== 'profile' && !/^\/user\//i.test(location.pathname))) &&
      this.presentedProfileVisible()
    ) {
      this.profileOverlay = true;
      return;
    }
    if ((this.profileOverlay || this.profileTransition) && context?.key === this.context?.key) {
      this.profileOverlay = false;
      this.profileTransition = false;
      this.resumeOwnList();
      if (!this.nativeBatch.active)
        for (const node of this.nodes.values())
          if (node.dataset.rtNativeState === 'loading') node.dataset.rtNativeState = 'idle';
      for (const node of this.activeProfileBatch?.nodes || [])
        if (node.dataset.rtNativeState === 'idle') this.queueNative(node);
      this.settleProfileBatch();
      this.pumpVerification();
    }
    // Post pages belong to the thread module when it is loaded; it follows the URL
    // alone, so restoration works however the post was opened.
    if (
      (!this.settings.postDiscovery && !this.settingsError) ||
      (context?.view === 'search' &&
        ((!context.list && this.settings.archiveDiscovery && !globalThis.RTArchiveQuery?.search) ||
          !globalThis.RTFeedFilters ||
          !globalThis.RCSCore?.parseQuery)) ||
      !context ||
      (context.kind === 'post' && globalThis.RTThreadRestore) ||
      location.hostname === 'old.reddit.com'
    ) {
      // Leaving a profile for a post, subreddit, home...: park it with its feed.
      this.leaveProfile();
      this.syncDiscoveryWatch(context);
      return;
    }
    if (this.outgoingProfileVisible(context)) {
      this.profileTransition = true;
      this.rememberProfileHandoff(context);
      return;
    }
    const blockedTabChange =
      this.blockedProfile &&
      this.archiveShell?.isConnected &&
      this.archiveNotice?.isConnected &&
      context.kind === 'profile' &&
      this.context!.username!.toLowerCase() === context.username.toLowerCase() &&
      this.context!.key !== context.key &&
      (this.context!.view !== context.view || context.view === 'search');
    const aboutOpen = blockedTabChange
      ? this.archiveMain!.querySelector<HTMLDetailsElement>('[data-rt-ui="mobile-about"]')?.open
      : undefined;
    if (blockedTabChange) {
      this.rememberProfileHandoff(context, { blocked: true });
      this.archiveShell!.remove();
    }
    if (
      !this.blockedProfile &&
      this.profileReturnKey === context.key &&
      this.context?.key !== context.key &&
      this.host?.isConnected &&
      this.parkedFor(context, true) &&
      pageMain()?.querySelector('shreddit-feed') === this.feed
    )
      return;
    // Back (or Forward) to a parked profile whose feed Reddit put back.
    if (context.kind === 'profile' && (this.context?.key !== context.key || !this.host?.isConnected)) {
      const parked = this.parkedFor(context);
      if (parked) {
        if (this.context) this.leaveProfile();
        this.adopt(...parked);
        if (this.profileReturnKey === context.key) {
          this.profileReturnKey = null;
          this.clearProfileHandoff();
          this.restoreProfileScroll(parked[1].handoffScrollY, parked[1].handoffAnchor);
        }
      }
    }
    if (
      this.context?.key === context.key &&
      this.host?.isConnected &&
      (!this.feed || this.feed.isConnected) &&
      (!(this.archiveOnly || this.blockedProfile) ||
        this.archiveNotice?.isConnected ||
        this.archiveNoticeAnchor?.isConnected)
    ) {
      if (context.view === 'search') {
        this.suppressSearchPage();
        if (context.list) this.syncOwnListTabs();
        if (context.section) this.syncRemovedChrome();
      }
      this.syncFiltersFromUrl();
      if (cheap && this.sameMount()) {
        this.maybeRestoreDetail();
        this.drainNative(this.nativeBatch);
        return;
      }
      this.observeNativeLoading();
      this.observeFeedPresentation();
      this.ensureActivityMenu();
      this.maybeRestoreDetail();
      this.deduplicate();
      this.drainNative(this.nativeBatch);
      this.mountSeen = this.mountIdentity();
      return;
    }
    // Same search, but Reddit took our view out of main (hydration): put the same elements back, with
    // everything loaded, instead of rebuilding (which restarted the list and blinked the pills).
    if (
      context.view === 'search' &&
      this.context?.key === context.key &&
      this.host &&
      this.feed &&
      !this.feed.isConnected &&
      this.reattachSearchView()
    ) {
      this.scan();
      return;
    }
    // Something else is still on screen (a list, a post, another feed): no menu, cards or loader of this profile on it.
    if (
      this.context?.key !== context.key &&
      context.kind === 'profile' &&
      (context.view !== 'search' || context.section) &&
      !this.archiveOnly &&
      !this.blockedProfile &&
      globalThis.RTPageArrival?.leaving(
        (this.arrivalAgain ||= () => {
          if (!this.dead) this.scan();
        })
      )
    )
      return;
    const retainNavigation = Boolean(
      this.profileNavigation && this.settings.postDiscovery && !this.settingsError
    );
    const carry =
      this.context?.key === context.key &&
      this.settings.postDiscovery &&
      !this.settingsError &&
      this.context?.kind === 'profile' &&
      (this.loaded || this.archiveLoaded)
        ? (this.restoreRecoveredBodies(), this.flushVirtualization(), this.viewState())
        : null;
    if (carry) this.reset({ keepCards: true, retainNavigation: true });
    else if (!this.parkSearch({ keepVisible: context.view !== 'search' }) && !this.blockedProbeInFlight)
      this.leaveProfile({ retainNavigation, always: true });
    let main = pageMain();
    if (!main && context.kind === 'profile') {
      // Unavailable-account pages omit both main and shreddit-feed. Require an
      // explicit native account marker; generic 404/network pages stay native.
      const marker = document.querySelector<HTMLImageElement>('shreddit-app > div > img[alt="Deleted user"]');
      const retained = globalThis.RTProfileNoticeGuard?.unavailableNotice?.(),
        banned = document.querySelector('shreddit-app > #shreddit-forbidden:has(svg[icon-name="ban-fill"])');
      if (retained)
        main = this.mountArchiveProfile(context, retained.notice, retained.anchor, retained.state);
      else if (marker && marker.parentElement!.querySelector('h3'))
        main = this.mountArchiveProfile(context, marker.parentElement!);
      else if (
        banned &&
        /^This account (?:has been (?:banned|suspended)|is suspended)$/i.test(
          banned.querySelector('#shreddit-forbidden-title')?.textContent!.trim()!
        )
      )
        main = this.mountArchiveProfile(context, banned as HTMLElement, banned as HTMLElement, 'banned');
      else if (this.settings.postDiscovery && this.settings.blockedProfiles !== false) {
        const guard = globalThis.RTProfileNoticeGuard;
        const notFound = guard
          ? guard.notFoundNotice()
          : document.querySelector<HTMLElement>(
              'shreddit-app[user-logged-in="true"] > #shreddit-forbidden:has(#shreddit-forbidden-not_found):has(svg[icon-name="meme-fill"]):not(:has(svg[icon-name="ban-fill"],img[alt="Deleted user"]))'
            );
        if (notFound) {
          const userKey = context.username.toLowerCase(),
            cached = this.blockedProbes?.get(userKey);
          if (
            !cached ||
            cached.owner !== env.loggedInOwner() ||
            (Date.now() - cached.at > 300000 && !blockedTabChange)
          ) {
            if (signedOutReads()) this.probeBlockedProfile(context);
            else this.probeArchivedProfile(context);
            return;
          }
          guard?.resolveBlockedNotice(userKey, cached.blocked);
          if (cached.blocked) {
            const parked = [...this.parked]
              .reverse()
              .find(
                ([feed, state]) =>
                  state.blockedProfile &&
                  state.archiveNotice === notFound &&
                  state.archiveShell!.contains(feed) &&
                  state.context!.key === context.key &&
                  state.rtSearch === location.search
              );
            if (parked) {
              const [feed, state] = parked;
              if (aboutOpen !== undefined)
                state.archiveMain!.querySelector<HTMLDetailsElement>('[data-rt-ui="mobile-about"]')!.open =
                  aboutOpen;
              // A view returned to with its activity is already loaded: the first-load halo must not reappear
              // above it (it moved every card down by its own height under the restored scroll position).
              const loaded = Boolean(
                feed.querySelector(publishedProfileCard) || state.archiveEmpty?.hidden === false
              );
              if (loaded) guard?.completeBlockedProfile(userKey);
              notFound.before(state.archiveShell!);
              notFound.setAttribute('data-rt-archive-notice', 'true');
              if (loaded) this.clearProfileHandoff();
              else this.showProfileHandoff(state.archiveMain!);
              this.adopt(...parked);
              if (this.profileReturnKey === context.key) {
                this.profileReturnKey = null;
                this.restoreProfileScroll(state.handoffScrollY, state.handoffAnchor);
              }
              this.scan();
              return;
            }
            main = this.mountArchiveProfile(context, notFound, notFound, 'blocked', cached.profile);
            if (aboutOpen !== undefined)
              main!.querySelector<HTMLDetailsElement>('[data-rt-ui="mobile-about"]')!.open = aboutOpen;
          } else if (cached.reason === 'unsupported') {
            if (cached.archived && this.settings.archiveDiscovery)
              main = this.mountArchiveProfile(context, notFound, notFound, 'unverified');
            else {
              this.renderBlockedUnsupportedNote(context, notFound, cached);
              return;
            }
          }
        }
      }
    }
    if (!main) return;
    this.showProfileHandoff(main);
    if (context.view === 'search' && !this.blockedProfile && this.restoreSearchPark(context, main)) {
      this.scan();
      return;
    }
    let target = (
      context.section
        ? this.mountRemovedFeed(main)
        : context.view === 'search'
          ? this.mountSearchFeed(main)
          : context.kind === 'profile'
            ? main.querySelector('shreddit-feed:not([data-rt-ui="removed-feed"]),[data-rt-archive-feed]')
            : main.querySelector('shreddit-post')
    ) as HTMLElement | null;
    if (!target) return;
    if (this.profileReturnKey === context.key && target.matches('shreddit-feed')) {
      this.profileReturnKey = null;
      const parked = this.parkedFor(context, true);
      if (parked) {
        const [feed, state] = parked;
        target.replaceWith(feed);
        this.adopt(feed, state);
        this.restoreProfileScroll(state.handoffScrollY, state.handoffAnchor);
        this.clearProfileHandoff();
        this.scan();
        return;
      }
    }
    this.context = context;
    this.feed = context.kind === 'profile' ? target : null;
    this.rtFilters = context.kind === 'profile' ? this.readFilters(context) : null;
    this.rtPred = null;
    this.rtSearch = location.search;
    this.profilePathname = location.pathname;
    this.profileScrollY = scrollY;
    this.searchParsed = context.view === 'search' ? parseProfileSearch(context) : null;
    this.searchParkAt = this.searchParkKey(context);
    this.searchReddit = this.searchParsed
      ? globalThis.RCSCore!.splitQuery(this.searchParsed, PROFILE_REDDIT_SEARCH_CAPABILITIES)
      : null;
    this.searchArchiveLocal = false;
    if (context.view === 'search') this.suppressSearchPage();
    this.batchedProfile = Boolean(this.feed) && !context.list;
    // Cards Reddit has already painted are never pulled back behind the merge
    // gate; hiding them would flash the feed. Later native pages still wait
    // (briefly) for discovery coverage.
    if (this.feed) for (const entry of this.nativeEntries()) this.initialNative.add(entry.node);
    if (this.feed && !this.batchedProfile) this.observeNativeCards();
    this.live = new Map();
    this.archived = new Map();
    const host = (this.host = make('section', 'rt-posts'));
    host.dataset.rtUi = 'posts';
    host.setAttribute(
      'aria-label',
      context.section
        ? context.list === 'history'
          ? 'Viewed posts'
          : 'Removed posts and comments'
        : context.view === 'search'
          ? 'Search results'
          : context.kind === 'profile'
            ? 'Additional public activity'
            : 'Archived post snapshot'
    );
    host.dataset.rtContext = context.kind;
    const toolbar = (this.toolbar = make('div', 'rt-posts-toolbar'));
    if (context.section) toolbar.style.minHeight = '0';
    const noun =
      context.view === 'comments' ? 'comments' : context.view === 'overview' ? 'activity' : 'posts';
    this.discover = button(
      this.settingsError
        ? 'Retry discovery'
        : context.kind === 'profile'
          ? 'Discover ' + noun
          : 'Check archived post',
      () =>
        this.settingsError
          ? this.retrySettings()
          : this.archiveOnly
            ? this.loadArchive()
            : context.kind === 'profile'
              ? this.refreshActivity({ force: true })
              : this.loadDetail(),
      'search'
    );
    this.discover.title =
      context.kind === 'profile'
        ? 'Find public ' + noun + ' through Reddit search, including activity omitted from this profile feed'
        : 'Look for a separate archived snapshot without replacing the current post';
    if (context.kind === 'post' && !this.settings.archiveDiscovery && !this.settingsError) {
      this.discover.disabled = true;
      this.discover.title = 'Enable Arctic Shift archive discovery in Reddit Tweaks to check this post.';
    }
    this.discover.setAttribute('aria-label', this.discover.textContent);
    this.discover.textContent = '';
    this.discover.append(glyph(context.kind === 'profile' ? 'refresh' : 'archive'));
    if (this.archiveOnly) {
      this.discover.setAttribute('aria-label', 'Search archive');
      this.discover.title = 'Find archived public posts and comments for this unavailable account';
      this.discover.replaceChildren(glyph('archive'));
      this.discover.disabled = !this.settingsError && !this.settings.archiveDiscovery;
    }
    // Profile refresh belongs in Sort & filter, including while Reddit replaces that menu.
    this.discover.hidden = context.kind === 'profile' && !this.settingsError;
    toolbar.append(this.discover);
    // The archive now loads with Reddit discovery whenever it is enabled;
    // Refresh activity reloads both providers.
    this.archiveButton = null;
    this.status = make('p', 'rt-posts-status');
    this.status.setAttribute('role', 'status');
    this.results = make('div', 'rt-posts-results');
    this.loading = make('div', 'rt-post-loading');
    this.loading.hidden = true;
    this.loading.setAttribute('aria-label', 'Loading posts');
    this.loading.append(this.feedLoader());
    this.more = button('Load more', () =>
      this.listState?.localPage
        ? this.loadNextOwnPage()
        : this.batchedProfile
          ? this.advanceProfileBatch(true)
          : this.loadMore()
    );
    this.more.className = 'rt-posts-more';
    this.more.hidden = true;
    this.notice = make('p', 'rt-posts-notice');
    this.notice.setAttribute('role', 'note');
    this.notice.hidden = true;
    toolbar.append(this.status, this.notice);
    host.append(toolbar, this.loading, this.results, this.more);
    if (context.kind === 'profile' && !context.section) {
      this.rtChips = make('div', 'rt-filter-chips');
      this.rtChips.dataset.rtUi = 'filter-chips';
      this.rtChips.hidden = true;
      host.prepend(this.rtChips);
      this.renderFilterChips();
    }
    if (context.kind === 'profile') {
      target.before(host);
      if (this.archiveEmpty?.parentElement === target.parentElement) target.before(this.archiveEmpty);
      this.results.hidden = true;
      this.more.textContent = context.view === 'search' ? 'Load more' : 'More discoveries';
      toolbar.append(this.more);
    } else target.after(host);
    if (context.kind === 'profile') {
      this.loading.dataset.rtUi = 'profile-loading';
      this.loading.slot = 'load-after';
      this.feed!.append(this.loading);
      this.observeBatchTail();
    }
    if ((this.archiveOnly || this.blockedProfile) && this.autoDiscover) this.loadNavigation();
    // The Removed section already records the native empty notice in searchHidden before hiding it.
    this.emptyFeed = context.section ? null : main.querySelector<HTMLElement>('#empty-feed-content');
    this.emptyWasHidden = this.emptyFeed?.hidden;
    const restored = context.kind === 'profile' && this.carryOver(carry);
    if (restored) this.render({ reuseCards: true });
    this.observeNativeLoading();
    this.observeFeedPresentation();
    this.ensureActivityMenu();
    if (context.list) {
      this.syncOwnListTabs();
      this.listState = {
        items: new Map(),
        scanned: 0,
        loading: false,
        done: false,
        capped: false,
        error: '',
        after: null
      };
      this.more.hidden = true;
      this.discover.title = 'Refresh your ' + context.list + ' list';
      this.discover.setAttribute('aria-label', this.discover.title);
      this.loading.setAttribute('aria-label', 'Loading ' + context.list + ' items');
      this.summarizeOwnList();
    }
    if (this.settingsError)
      this.setStatus('Discovery settings could not be loaded. Select Retry discovery.', true);
    else if (context.kind === 'profile' && this.autoDiscover && !restored)
      queueMicrotask(() => {
        if (this.host === host) {
          if (this.isSearch()) this.refreshActivity();
          else if (this.archiveOnly) {
            if (this.settings.archiveDiscovery) this.loadArchive();
          } else this.refreshActivity();
        }
      });
    this.maybeRestoreDetail();
    this.capturePresentedFeed();
    this.mountSeen = this.mountIdentity();
    this.syncDiscoveryWatch(context);
  }
};
