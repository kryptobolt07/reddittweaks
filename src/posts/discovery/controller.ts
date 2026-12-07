import { installMethods } from '../../core/install-methods';
import { env } from './env';
import { nativeWaitMs, sourceWaitMs } from './constants';
import { archiveRead, redditRead, settingsRead } from './reads';
import { ownListCandidate, pageRoute, rememberIdentity } from './route-identity';
import { settingsArrivalMethods } from './settings-arrival';
import { viewResetMethods } from './view-reset';
import { viewParkingMethods } from './view-parking';
import { virtualizationMethods } from './virtualization';
import { tabStripHandoffMethods } from './tab-strip-handoff';
import { feedScanMethods } from './feed-scan';
import { ownListHeaderMethods } from './own-list-header';
import { ownListRenderMethods } from './own-list-render';
import { viewedHistoryMethods } from './viewed-history';
import { ownListLoadMethods } from './own-list-load';
import { removedClassifyMethods } from './removed-classify';
import { removedStoreMethods } from './removed-store';
import { removedRechecksMethods } from './removed-rechecks';
import { removedSummaryMethods } from './removed-summary';
import { searchViewMethods } from './search-view';
import { archiveProfileMethods } from './archive-profile';
import { removedTabMenuMethods } from './removed-tab-menu';
import { phoneSheetMethods } from './phone-sheet';
import { activityMenuMethods } from './activity-menu';
import { inlineMenuMethods } from './inline-menu';
import { filtersCoreMethods } from './filters-core';
import { headerFiltersMethods } from './header-filters';
import { filterMenuMethods } from './filter-menu';
import { activityRecoveryMethods } from './activity-recovery';
import { feedPresentationMethods } from './feed-presentation';
import { nativeOrderMethods } from './native-order';
import { dedupeSummaryMethods } from './dedupe-summary';
import { redditLoadMethods } from './reddit-load';
import { verificationMethods } from './verification';
import { sourcePagingMethods } from './source-paging';
import { profileBatchesMethods } from './profile-batches';
import { cardChromeMethods } from './card-chrome';
import { archivedNativeMethods } from './archived-native';
import { subredditArchivePostMethods } from './subreddit-archive-post';
import { searchUnitMethods } from './search-unit';
import { nativeQueueMethods } from './native-queue';
import { recoveryMethods } from './recovery';
import { nativeDecorateMethods } from './native-decorate';

type SettingsArrivalMethods = typeof settingsArrivalMethods;
type ViewResetMethods = typeof viewResetMethods;
type ViewParkingMethods = typeof viewParkingMethods;
type VirtualizationMethods = typeof virtualizationMethods;
type TabStripHandoffMethods = typeof tabStripHandoffMethods;
type FeedScanMethods = typeof feedScanMethods;
type OwnListHeaderMethods = typeof ownListHeaderMethods;
type OwnListRenderMethods = typeof ownListRenderMethods;
type ViewedHistoryMethods = typeof viewedHistoryMethods;
type OwnListLoadMethods = typeof ownListLoadMethods;
type RemovedClassifyMethods = typeof removedClassifyMethods;
type RemovedStoreMethods = typeof removedStoreMethods;
type RemovedRechecksMethods = typeof removedRechecksMethods;
type RemovedSummaryMethods = typeof removedSummaryMethods;
type SearchViewMethods = typeof searchViewMethods;
type ArchiveProfileMethods = typeof archiveProfileMethods;
type RemovedTabMenuMethods = typeof removedTabMenuMethods;
type PhoneSheetMethods = typeof phoneSheetMethods;
type ActivityMenuMethods = typeof activityMenuMethods;
type InlineMenuMethods = typeof inlineMenuMethods;
type FiltersCoreMethods = typeof filtersCoreMethods;
type HeaderFiltersMethods = typeof headerFiltersMethods;
type FilterMenuMethods = typeof filterMenuMethods;
type ActivityRecoveryMethods = typeof activityRecoveryMethods;
type FeedPresentationMethods = typeof feedPresentationMethods;
type NativeOrderMethods = typeof nativeOrderMethods;
type DedupeSummaryMethods = typeof dedupeSummaryMethods;
type RedditLoadMethods = typeof redditLoadMethods;
type VerificationMethods = typeof verificationMethods;
type SourcePagingMethods = typeof sourcePagingMethods;
type ProfileBatchesMethods = typeof profileBatchesMethods;
type CardChromeMethods = typeof cardChromeMethods;
type ArchivedNativeMethods = typeof archivedNativeMethods;
type SubredditArchivePostMethods = typeof subredditArchivePostMethods;
type SearchUnitMethods = typeof searchUnitMethods;
type NativeQueueMethods = typeof nativeQueueMethods;
type RecoveryMethods = typeof recoveryMethods;
type NativeDecorateMethods = typeof nativeDecorateMethods;

export interface Discovery
  extends SettingsArrivalMethods,
    ViewResetMethods,
    ViewParkingMethods,
    VirtualizationMethods,
    TabStripHandoffMethods,
    FeedScanMethods,
    OwnListHeaderMethods,
    OwnListRenderMethods,
    ViewedHistoryMethods,
    OwnListLoadMethods,
    RemovedClassifyMethods,
    RemovedStoreMethods,
    RemovedRechecksMethods,
    RemovedSummaryMethods,
    SearchViewMethods,
    ArchiveProfileMethods,
    RemovedTabMenuMethods,
    PhoneSheetMethods,
    ActivityMenuMethods,
    InlineMenuMethods,
    FiltersCoreMethods,
    HeaderFiltersMethods,
    FilterMenuMethods,
    ActivityRecoveryMethods,
    FeedPresentationMethods,
    NativeOrderMethods,
    DedupeSummaryMethods,
    RedditLoadMethods,
    VerificationMethods,
    SourcePagingMethods,
    ProfileBatchesMethods,
    CardChromeMethods,
    ArchivedNativeMethods,
    SubredditArchivePostMethods,
    SearchUnitMethods,
    NativeQueueMethods,
    RecoveryMethods,
    NativeDecorateMethods {
  [key: string]: any;
}

export class Discovery {
  declare removalCache: any;
  declare removalChecker: any;
  declare viewedHistory: any;
  declare nativeWaitMs: any;
  declare retryUnitMs: any;
  declare sourceWaitMs: any;
  declare runtimeId: any;
  declare navigationLease: any;
  declare parked: any;
  declare profileOwner: any;
  declare nativeRenderer: any;
  declare autoDiscover: any;
  declare reddit: any;
  declare archive: any;
  declare readSettings: any;
  declare settings: any;
  declare settingsRevision: any;
  declare generation: any;
  declare controllers: any;
  declare nodes: any;
  declare host: any;
  declare settingsPending: any;
  declare onRoute: any;
  declare ownIdentityChecked: any;
  declare profileReturnKey: any;
  declare onSettings: any;
  declare onUserScroll: any;
  declare lastScrollAt: any;
  declare profileScrollY: any;
  declare profileAnchorAt: any;
  declare profileScrollAnchor: any;
  declare onFeedClick: any;
  declare profileClickScroll: any;
  declare onOwnSubmit: any;
  declare onOwnFocus: any;
  declare onEmptyProfileSearch: any;
  declare onDocumentRecords: any;
  declare searchReattachQueued: any;
  declare unsubscribeRoute: any;
  declare onWorkerSettings: any;
  declare avatarUnsubscribe: any;
  declare ready: any;

  constructor({
    reddit = redditRead,
    archive = archiveRead,
    readSettings = settingsRead,
    observe = true,
    autoDiscover = observe,
    nativeRenderer = null,
    timing = {},
    removalCache = (message?) => chrome.runtime.sendMessage({ scope: 'rt-removal', ...message }),
    removalChecker = () => globalThis.RTOwnRemovalInstance?.checker,
    viewedHistory = (message?) => chrome.runtime.sendMessage({ scope: 'rt-viewed', ...message })
  } = {}) {
    this.removalCache = removalCache;
    this.removalChecker = removalChecker;
    this.viewedHistory = viewedHistory;
    this.nativeWaitMs = (timing as any).nativeWaitMs ?? nativeWaitMs;
    this.retryUnitMs = (timing as any).retryUnitMs ?? 1000;
    this.sourceWaitMs = (timing as any).sourceWaitMs ?? sourceWaitMs;
    this.runtimeId = globalThis.chrome?.runtime?.id;
    this.navigationLease = crypto.randomUUID();
    this.parked = new Map();
    this.profileOwner = globalThis.RCSDirectory?.getOwner?.() || '';
    this.nativeRenderer = nativeRenderer;
    this.autoDiscover = autoDiscover;
    this.reddit = reddit;
    this.archive = archive;
    this.readSettings = readSettings;
    this.settings = { postDiscovery: false, archiveDiscovery: false };
    this.settingsRevision = 0;
    this.generation = 0;
    this.controllers = new Set();
    this.nodes = new Map();
    this.host = null;
    this.settingsPending = true;
    this.syncProfileNotice();
    // The signed-in account is checked again on every route, but the last confirmed one stays in use meanwhile
    // (every list request re-confirms it in the page world), so Back to a parked list doesn't wait or flash.
    this.onRoute = (event?) => {
      globalThis.RTFeedSheet?.close();
      if (ownListCandidate()) this.ownIdentityChecked = false;
      this.syncProfileNotice();
      const route = pageRoute();
      if (route?.key !== this.context?.key) this.profileScrollRestore?.abort();
      if (event?.type === 'popstate' || event?.navType === 'traverse')
        this.profileReturnKey =
          route?.kind === 'profile' &&
          (this.blockedProfile || (route.view !== 'search' && this.parkedFor(route, true)))
            ? route.key
            : null;
      if (event?.prevHref && new URL(event.prevHref).pathname !== location.pathname)
        this.watchProfileArrival(route);
      this.syncDiscoveryWatch(route);
      if (this.blockedProfile || this.profileHandoff || this.profileReturnKey || this.hasSearchPark(route))
        this.scan();
      else this.schedule();
    };
    this.onSettings = (changes?, area?) => {
      if (area === 'local' && changes[env.key])
        this.applySettings(env.M.normalizeSettings(changes[env.key].newValue));
    };
    this.onUserScroll = () => {
      this.lastScrollAt = performance.now();
      if (this.context?.kind === 'profile' && this.profilePathname === location.pathname) {
        this.profileScrollY = scrollY;
        if (scrollY > 0 && (!this.profileAnchorAt || this.lastScrollAt - this.profileAnchorAt > 120)) {
          this.profileAnchorAt = this.lastScrollAt;
          this.profileScrollAnchor = this.captureFeedViewport();
        }
      }
    };
    this.onFeedClick = (event?) => {
      if (
        this.context?.kind !== 'profile' ||
        !this.feed?.isConnected ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const path = event.composedPath?.() || [];
      if (!path.includes(this.feed)) return;
      let card = null;
      for (const node of path) {
        if (node?.parentElement === this.feed) {
          card = node;
          break;
        }
      }
      const rect = card && !card.hidden && card !== this.loading ? card.getBoundingClientRect() : null;
      const anchor =
        rect && rect.height > 0
          ? { node: card, top: rect.top, scrollY: window.scrollY }
          : this.captureFeedViewport();
      this.profileClickScroll = { key: this.context.key, y: window.scrollY, anchor, at: Date.now() };
    };
    if (!observe) document.addEventListener('click', this.onFeedClick, true);
    this.onOwnSubmit = (event?) => this.submitBlockedSearch(event) || this.submitOwnList(event);
    if (!observe) document.addEventListener('submit', this.onOwnSubmit, true);
    this.onOwnFocus = () => this.syncOwnListHeader();
    if (!observe) document.addEventListener('focusin', this.onOwnFocus, true);
    this.onEmptyProfileSearch = (event?) => {
      if (this.onOwnSubmit(event)) return;
      if (
        this.orphaned() ||
        this.settingsPending ||
        this.settingsError ||
        !this.settings.postDiscovery ||
        event.defaultPrevented ||
        event.key !== 'Enter' ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      const route = pageRoute(),
        path = event.composedPath();
      if (route?.kind !== 'profile' || route.view === 'search') return;
      const input = path[0],
        form = path.find((node) => node.matches?.('form')),
        host = path.find((node) => node.matches?.('reddit-search-large')),
        field = path.find((node) => node.matches?.('faceplate-search-input[name="q"]'));
      // Hydrated search uses a textarea inside the field's shadow root; SSR
      // uses a plain input. Require the current scope pill in either layout.
      const chipSelector =
          '.scoped-search-pill,rpl-input-chip[slot="chips"],#search-input-remove-filter,#search-input-chip',
        scoped = field?.querySelector(chipSelector) || form?.querySelector(chipSelector);
      if (
        !input?.matches?.('input[name="q"],textarea[name="q"]') ||
        input.value !== '' ||
        !form ||
        !host ||
        !scoped
      )
        return;
      let scope;
      try {
        scope = JSON.parse(host.getAttribute('scope'));
      } catch {
        return;
      }
      if (
        scope?.type !== 'profile' ||
        String(scope.name || '').toLowerCase() !== route.username.toLowerCase() ||
        String(scope.path || '')
          .replace(/\/$/, '')
          .toLowerCase() !==
          '/user/' + route.username.toLowerCase()
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const anchor = document.createElement('a');
      anchor.href = '/user/' + route.username + '/search/';
      anchor.hidden = true;
      document.body.append(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
      }
    };
    if (!observe) document.addEventListener('keydown', this.onEmptyProfileSearch, true);
    // Changes inside the observed feed are handled by its own observer; only
    // route/page-level changes need a scan.
    if (observe) {
      this.onDocumentRecords = (records?) => {
        if (this.orphaned() || this.settingsError || globalThis.RTPostMenuDOM?.onlyMenuChanges(records))
          return;
        this.syncProfileNotice(true);
        this.syncOwnListHeader();
        this.syncTabStrip();
        if (this.feed) this.trackVirtualization(records);
        const handoff = this.profileHandoff;
        if (
          (handoff && !(handoff.incoming || handoff.main).isConnected) ||
          (this.profileReturnKey && this.host && !this.host.isConnected)
        ) {
          this.scan();
          return;
        }
        // Reddit's start-up reconcile removes what we inserted into main (only our nodes change, so the
        // filter below would ignore it): put the search view back before the next paint.
        if (
          (this.hasSearchPark() ||
            (this.context?.view === 'search' &&
              this.host &&
              (!this.host.isConnected ||
                (this.isOwnList() && this.listTabsShell && !this.listTabsShell.isConnected)))) &&
          !this.searchReattachQueued
        ) {
          this.searchReattachQueued = true;
          queueMicrotask(() => {
            this.searchReattachQueued = false;
            if (!this.dead) this.scan();
          });
        }
        // Late native empty/skeleton content must not paint over a retained result feed.
        if (
          this.context?.view === 'search' &&
          this.feed?.isConnected &&
          pageRoute()?.key === this.context.key &&
          records.some((record) => !this.ownsMutation(record) && !this.feed.contains(record.target))
        )
          this.suppressSearchPage();
        // Nothing mounted and not a page discovery acts on: unrelated page churn.
        if (this.idleRoute()) return;
        if (
          records.some(
            (r) => !this.ownsMutation(r) && !(this.feedPresentationObserver && this.feed?.contains(r.target))
          )
        )
          this.schedule(true);
      };
      this.unsubscribeRoute = globalThis.RTCore?.routes?.subscribe(this.onRoute);
      if (!this.unsubscribeRoute) {
        window.addEventListener('popstate', this.onRoute);
        document.addEventListener('reddit:route', this.onRoute);
      }
      globalThis.chrome?.storage?.onChanged?.addListener(this.onSettings);
    }
    this.onWorkerSettings = (message?, sender?) => {
      if (
        message?.scope === 'rt-posts' &&
        message.action === 'settings-changed' &&
        sender?.id === globalThis.chrome?.runtime?.id
      )
        this.onSettings({ [env.key]: { newValue: message.settings } }, 'local');
    };
    if (observe) globalThis.chrome?.runtime?.onMessage?.addListener(this.onWorkerSettings);
    this.avatarUnsubscribe = globalThis.RCSDirectory?.onChange?.((value) => {
      const owner = globalThis.RCSDirectory?.getOwner?.() || '';
      if (value?.owner && value.owner !== owner) return; // Learning the account at start-up (none → yours) isn't a switch; a different account or signing out is.
      if (!this.profileOwner && owner) {
        this.profileOwner = owner;
        return;
      }
      if (this.profileOwner !== owner) {
        this.profileOwner = owner;
        this.blockedProbes?.clear();
        env.signedInName = '';
        rememberIdentity('');
        this.ownIdentityChecked = false;
        this.clearOwnListHeader();
        this.discardAllParked();
        this.reset({ retainNavigation: false });
        this.scan();
      }
    });
    this.ready = this.loadSettings();
  }
}

installMethods(
  Discovery,
  settingsArrivalMethods,
  viewResetMethods,
  viewParkingMethods,
  virtualizationMethods,
  tabStripHandoffMethods,
  feedScanMethods,
  ownListHeaderMethods,
  ownListRenderMethods,
  viewedHistoryMethods,
  ownListLoadMethods,
  removedClassifyMethods,
  removedStoreMethods,
  removedRechecksMethods,
  removedSummaryMethods,
  searchViewMethods,
  archiveProfileMethods,
  removedTabMenuMethods,
  phoneSheetMethods,
  activityMenuMethods,
  inlineMenuMethods,
  filtersCoreMethods,
  headerFiltersMethods,
  filterMenuMethods,
  activityRecoveryMethods,
  feedPresentationMethods,
  nativeOrderMethods,
  dedupeSummaryMethods,
  redditLoadMethods,
  verificationMethods,
  sourcePagingMethods,
  profileBatchesMethods,
  cardChromeMethods,
  archivedNativeMethods,
  subredditArchivePostMethods,
  searchUnitMethods,
  nativeQueueMethods,
  recoveryMethods,
  nativeDecorateMethods
);
