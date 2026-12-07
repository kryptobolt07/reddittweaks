import { installMethods } from '../../core/install-methods';
import { env } from './env';
import { nativeWaitMs, sourceWaitMs } from './constants';
import type {
  ArchiveRead,
  BlockedProbe,
  BlockedProbeInFlight,
  CardNode,
  Context,
  DatePickerHost,
  DiscoveryPost,
  DropdownHost,
  EntryFacts,
  FeedFilterState,
  FeedNode,
  FeedPredicate,
  FeedViewport,
  FilterMenu,
  HeaderFilterCard,
  InlineFilterButton,
  InlineMenu,
  ListFiltersController,
  ListState,
  ListTab,
  MenuRow,
  MountIdentity,
  NativeBatch,
  NativeDecoration,
  NativeLoadingRoot,
  NativeRenderer,
  OwnHeader,
  PagerPacer,
  ParkedViewState,
  ParsedQuery,
  PostStatus,
  ProfileArrival,
  ProfileBatch,
  ProfileClickScroll,
  ProfileHandoff,
  RecoveredBody,
  RecoveredTitle,
  RedditRead,
  RemovalCacheRequest,
  RemovalChecker,
  RemovedTabObserver,
  ReplyAuthor,
  ReplyContext,
  ReplyPatch,
  RouteEvent,
  SearchEmptyNode,
  SearchPark,
  SearchSplit,
  SectionFilters,
  SelectedTabState,
  SettingsRead,
  SourceFrontier,
  SourceRetry,
  MenuGroup,
  SubmenuRow,
  SubredditAggregate,
  SubredditBucket,
  TabPages,
  TabState,
  Timer,
  ViewedHistoryRequest,
  WorkerSettingsMessage
} from './types';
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

type E = Element;
type H = HTMLElement;

export interface DiscoveryOptions {
  reddit?: RedditRead;
  archive?: ArchiveRead;
  readSettings?: SettingsRead;
  observe?: boolean;
  autoDiscover?: boolean;
  nativeRenderer?: NativeRenderer | null;
  timing?: { nativeWaitMs?: number; retryUnitMs?: number; sourceWaitMs?: number };
  removalCache?: RemovalCacheRequest;
  removalChecker?: () => RemovalChecker | undefined;
  viewedHistory?: ViewedHistoryRequest;
}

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
    NativeDecorateMethods {}

export class Discovery {
  // Injected collaborators and timing.
  declare removalCache: RemovalCacheRequest;
  declare removalChecker: () => RemovalChecker | undefined;
  declare viewedHistory: ViewedHistoryRequest;
  declare nativeWaitMs: number;
  declare retryUnitMs: number;
  declare sourceWaitMs: number;
  declare outgoingHoldMs: number | undefined;
  declare recheckGapMs: number | undefined;
  declare removalGapMs: number | undefined;
  declare removedRecheckLimit: number | undefined;
  declare removedHistoryPages: number | undefined;
  declare removedVisitorPages: number | undefined;
  declare ownListCap: number | undefined;
  declare nativeKeepLimit: number | undefined;
  declare timeFallbackMs: number | undefined;
  declare topLoaderMs: number | undefined;
  declare scrollIdleMs: number | undefined;
  declare archiveBatchMs: number | undefined;
  declare archiveRetryMs: number | undefined;
  declare searchInlineGap: number | undefined;
  declare runtimeId: string | undefined;
  declare navigationLease: string;
  declare parked: Map<FeedNode, ParkedViewState>;
  declare profileOwner: string;
  declare nativeRenderer: NativeRenderer | null;
  declare autoDiscover: boolean;
  declare reddit: RedditRead;
  declare archive: ArchiveRead;
  declare readSettings: SettingsRead;
  declare settings: RTSettings;
  declare settingsRevision: number;
  declare generation: number;
  declare controllers: Set<AbortController>;
  declare nodes: Map<string, CardNode>;
  declare host: HTMLElement | null;
  declare settingsPending: boolean;
  declare settingsError: boolean;
  declare dead: boolean;
  declare onRoute: (event?: RouteEvent) => void;
  declare ownIdentityChecked: boolean;
  declare profileReturnKey: string | null;
  declare onSettings: (changes: Record<string, RTStorageChange>, area?: string) => void;
  declare onUserScroll: () => void;
  declare lastScrollAt: number;
  declare profileScrollY: number | undefined;
  declare profileAnchorAt: number;
  declare profileScrollAnchor: FeedViewport | null;
  declare onFeedClick: (event: MouseEvent) => void;
  declare profileClickScroll: ProfileClickScroll | null;
  declare onOwnSubmit: (event: Event) => boolean | void;
  declare onOwnFocus: () => void;
  declare onEmptyProfileSearch: (event: KeyboardEvent) => void;
  declare onDocumentRecords: (records: MutationRecord[]) => void;
  declare searchReattachQueued: boolean;
  declare unsubscribeRoute: (() => void) | undefined;
  declare onWorkerSettings: (message: WorkerSettingsMessage, sender?: RTMessageSender) => void;
  declare avatarUnsubscribe: (() => void) | undefined;
  declare ready: Promise<void>;

  // The mounted profile (or search) view; reset() clears all of it.
  declare context: Context | null;
  declare feed: FeedNode | null;
  declare loading: HTMLElement | null;
  declare results: HTMLElement;
  declare status: HTMLElement;
  declare notice: HTMLElement;
  declare toolbar: HTMLElement;
  declare discover: HTMLButtonElement;
  declare more: HTMLButtonElement;
  declare checkAll: HTMLButtonElement | undefined;
  declare archiveButton: HTMLButtonElement | null;
  declare live: Map<string, DiscoveryPost>;
  declare archived: Map<string, DiscoveryPost>;
  declare commentOrigins: Map<string, string | undefined>;
  declare after: string | null | undefined;
  declare before: string | null;
  declare afterByKind: Record<string, string | null | undefined>;
  declare beforeByKind: Record<string, string | number | null | undefined>;
  declare redMore: Record<string, boolean>;
  declare archiveMore: Record<string, boolean>;
  declare moreReddit: boolean;
  declare moreArchive: boolean;
  declare loaded: boolean;
  declare archiveLoaded: boolean;
  declare pages: number;
  declare busy: boolean;
  declare archiveBusy: boolean;
  declare initialPrefetchDone: boolean;
  declare redditRun: Promise<void> | null;
  declare archiveRun: Promise<void> | null;
  declare archiveSig: string | undefined;
  declare archiveForceUntil: number | undefined;
  declare publicBlockedUntil: number;
  declare oldCeiling: Map<string, number> | undefined;
  declare renderedPosts: DiscoveryPost[];
  declare renderVersion: number | undefined;
  declare postStatuses: Map<string, PostStatus>;
  declare postMetadata: Map<string, DiscoveryPost>;
  declare replyContexts: Map<string, ReplyContext>;
  declare replyAuthors: Map<string, ReplyAuthor>;
  declare replyArchiveChecked: Set<string>;
  declare replyEnrichment: Promise<void> | null;
  declare recoveredKeys: Set<string>;
  declare recoveryChecked: Set<string>;
  declare recoveryActive: boolean;
  declare recoveryObserver: IntersectionObserver | null;
  declare recoveryObserved: WeakSet<Element>;
  declare recoveryTimer: Timer | null;
  declare detailRecoveryStarted: boolean;
  declare recoveredMedia: RTWeakElementMap<Element, boolean>;
  declare recoveredBodies: RTWeakElementMap<Element, RecoveredBody>;
  declare recoveredTitles: RTWeakElementMap<Element, RecoveredTitle>;
  declare replyPatches: RTWeakElementMap<Element, ReplyPatch>;
  declare nativeDecorations: RTWeakElementMap<Element, NativeDecoration>;
  declare publishedCards: Set<string>;
  declare publishedNative: WeakSet<Element>;
  declare initialNative: WeakSet<Element>;
  declare presentedFeedNodes: WeakSet<Element> | null;

  // Source paging and verification.
  declare sourceErrors: Record<string, string>;
  declare sourceNotices: Record<string, string>;
  declare sourceFrontiers: Map<string, SourceFrontier>;
  declare sourcePending: Set<string>;
  declare sourceRetries: Map<string, SourceRetry>;
  declare sourceStartedAt: Map<string, number>;
  declare summaryCounts: { count: number; deferred: number } | null;
  declare verifyQueue: DiscoveryPost[];
  declare verifyQueued: Set<string>;
  declare verifyRetry: DiscoveryPost[];
  declare verifyInFlight: DiscoveryPost[] | null;
  declare verifyActive: boolean;
  declare metadataPending: number;
  declare statusBatch: number | undefined;
  declare gateTimer: Timer | null;
  declare gateAt: number;
  declare mountSeen: MountIdentity | null;
  declare scanFull: boolean;
  declare timer: Timer | null;

  // The native cards, their batch queue and the observers watching them.
  declare nativeBatch: NativeBatch;
  declare nativeObserver: IntersectionObserver | null;
  declare nativeLoadingObserver: MutationObserver | null;
  declare nativeLoadingRoot: NativeLoadingRoot | null;
  declare nativeLoadingStyles: Set<HTMLStyleElement>;
  declare nativeRetries: WeakMap<Element, number>;
  declare nativeSeenAt: WeakMap<Element, number>;
  declare nativeReach: number | undefined;
  declare nativeResumeTimer: Timer | null;
  declare continuationSeenAt: number | undefined;
  declare topLoaderTimer: Timer | null;
  declare batchObserver: IntersectionObserver | null;
  declare batchFrame: number | null;
  declare batchInView: boolean;
  declare batchedProfile: boolean;
  declare batchAutoPaused: boolean;
  declare forceProfileBatch: boolean;
  declare activeProfileBatch: ProfileBatch | null;
  declare feedViewportUpdate: boolean;
  declare flushingVirtualization: boolean;
  declare virtualNodes: RTWeakElementMap<Element, Element>;
  declare virtualSlots: WeakMap<Element, Element>;
  declare mergePendingNodes: RTWeakElementSet<Element>;
  declare collapsedNativeRules: RTWeakElementSet<Element>;
  declare filteredNative: RTWeakElementMap<Element, HTMLElement['hidden']>;
  declare entryFacts: WeakMap<Element, EntryFacts>;
  declare releasedNative: number;
  declare scrollDeferTimer: Timer | null;
  declare scrollDeferred: Map<string, () => void> | undefined;
  declare feedPresentationObserver: MutationObserver | null;
  declare pacedOn: boolean;
  declare pagerPacer: PagerPacer | null;
  declare seenPages: WeakSet<Element>;
  declare fullChipWidths: WeakMap<Element, number>;
  declare archiveRenderSignatures: WeakMap<Element, unknown[]>;
  declare historyObserver: IntersectionObserver | null;

  // Profile chrome the view mounted on Reddit's page.
  declare archiveOnly: boolean;
  declare blockedProfile: boolean;
  declare blockedUseSearch: boolean;
  declare blockedListed: Set<string>;
  declare blockedProbes: Map<string, BlockedProbe & { at: number }> | undefined;
  declare blockedProbeInFlight: BlockedProbeInFlight | null;
  declare accountState: string;
  declare archiveNotice: HTMLElement | null;
  declare archiveNoticeAnchor: HTMLElement | Comment | null;
  declare archiveShell: HTMLElement | null;
  declare archiveMain: HTMLElement | null;
  declare archiveEmpty: HTMLElement | undefined;
  declare archiveStats: Record<string, HTMLElement> | null;
  declare mobileArchiveStats: Record<string, HTMLElement> | null;
  declare avatarSlot: HTMLElement | null;
  declare avatarPlaceholder: HTMLElement | null;
  declare profileNavigation: HTMLElement | null;
  declare profileOverlay: boolean;
  declare profileTransition: boolean;
  declare profilePathname: string;
  declare profileHandoff: ProfileHandoff | null;
  declare profileScrollRestore: AbortController | null;
  declare profileArrival: ProfileArrival | null;
  declare emptyFeed: HTMLElement | null;
  declare emptyWasHidden: boolean | 'until-found' | undefined;
  declare emptyTitle: HTMLElement | null;
  declare activityEmpty: HTMLElement | null;
  declare listEmpty: SearchEmptyNode | null;
  declare searchEmpty: SearchEmptyNode | null;
  declare commentSort: { node: HTMLElement; hidden: HTMLElement['hidden'] } | null;
  declare controlsTarget: HTMLElement | null;
  declare activityFilter: string;
  declare activityArchiveAttempted: boolean;
  declare activityMain: HTMLElement | null;
  declare activityDropdown: HTMLElement | null;
  declare activityMenu: HTMLElement | null;
  declare activityMenuRows: MenuRow[];
  declare activityMenuObserver: MutationObserver | null;
  declare activityOpen: boolean;
  declare activityKeydown: (event: KeyboardEvent) => void;
  declare activityTriggerClick: (event: Event) => void;
  declare openSubmenu: SubmenuRow | null;
  declare openFeedSubmenu: ((target: SubmenuRow | null, focus?: HTMLElement | null) => void) | null;
  declare lastSubmenuRow: HTMLElement | undefined;
  declare resumeSubmenu: { key: string | undefined; at: number } | null;
  declare menuGroups: MenuGroup[];
  declare feedSheetDropdown: DropdownHost | null;
  declare feedSheetObserver: MutationObserver | null;
  declare feedSheetScrim: HTMLElement | null;
  declare inlineMenu: InlineMenu | null;
  declare searchInlineBar: HTMLElement | null;
  declare searchInlineButtons: Map<string, InlineFilterButton> | null;
  declare searchInlineSheet: boolean;

  // Search view and the list tabs.
  declare searchFeed: FeedNode | null;
  declare searchHidden: RTWeakElementMap<HTMLElement, HTMLElement['hidden']>;
  declare searchParsed: ParsedQuery | null;
  declare searchReddit: SearchSplit | null;
  declare searchArchiveLocal: boolean;
  declare searchParks: Map<string, SearchPark> | undefined;
  declare searchParkAt: string | undefined;
  declare searchResumeMenu: { key: string | undefined; height: string } | null;
  declare searchRestoringMenu: boolean;
  declare sectionNative: HTMLElement | null | undefined;
  declare scopeSwitcher: HTMLElement | null;
  declare removedViewPill: HTMLElement | null;
  declare leaveHidden: RTWeakElementMap<HTMLElement, HTMLElement['hidden']> | null;
  declare leaveRestoreTimer: Timer | null;
  declare leaveRestoreMs: number | undefined;
  declare parkingVisible: boolean;
  declare listState: ListState | null;
  declare listTab: ListTab | null;
  declare listTabs: Map<HTMLElement, TabState> | null;
  declare listTabsShell: HTMLElement | null;
  declare listChips: Map<string, HTMLElement> | undefined;
  declare listFilters: ListFiltersController | null;
  declare sectionFilters: SectionFilters | null;
  declare ownHeader: OwnHeader | null;
  declare ownHeaderObserver: MutationObserver | null;
  declare ownHeaderWaitRoot: HTMLElement | ShadowRoot | null;
  declare ownHeaderDismissed: string;
  declare ownIdentityController: AbortController | null;
  declare ownIdentityError: HTMLElement;
  declare ownIdentityTask: Promise<void> | null;
  declare onOwnListLink: ((event: MouseEvent) => void) | undefined;
  declare onHeaderResize: () => void;
  declare noteAction: (() => unknown) | null;
  declare tabPages: TabPages | null;
  declare removedTabObserver: RemovedTabObserver | null;
  declare removedTabOwner: string | undefined;
  declare removedTabSelection: Map<HTMLElement, SelectedTabState> | null;
  declare removedTabShown: HTMLElement | null;
  declare removedTabWrites: { n: number; frame: number } | undefined;
  declare onRemovedTab: ((event: Event) => void) | undefined;
  declare stripGroup: HTMLElement | null;
  declare stripLeft: number;
  declare stripUser: string;
  declare stripShowTimer: Timer | null;
  declare holdKey: string;
  declare holdSince: number;
  declare holdTimer: Timer | null;
  declare arrivalAgain: (() => void) | undefined;
  declare watchingDiscovery: boolean;
  declare stopDiscoveryObservation: (() => void) | undefined;
  declare recheckObserver: IntersectionObserver | null;
  declare recheckTimer: Timer | 0;

  // Filters.
  declare rtFilters: FeedFilterState | null;
  declare rtPred: { sig: string; fn: FeedPredicate } | null;
  declare rtSearch: string | null;
  declare rtChips: HTMLElement | null;
  declare rtMenu: FilterMenu | null;
  declare rtAgg: SubredditAggregate | null;
  declare rtSubSeen: { scope: string; entries: SubredditBucket[] } | undefined;
  declare rtPicker: DatePickerHost | null;
  declare changingFeedFilter: boolean;
  declare headerFilterCard: HeaderFilterCard | null;
  declare headerFilterForm: HTMLElement | null;
  declare headerFilterObserver: MutationObserver | null;
  declare headerFilterQueued: boolean;
  declare headerFilterRoot: HTMLElement | ShadowRoot | null;
  declare headerFilterSig: string;
  declare headerPillEls: HTMLElement[] | null;

  constructor({
    reddit = redditRead,
    archive = archiveRead,
    readSettings = settingsRead,
    observe = true,
    autoDiscover = observe,
    nativeRenderer = null,
    timing = {},
    removalCache = (message) => chrome.runtime.sendMessage({ scope: 'rt-removal', ...message }),
    removalChecker = () => globalThis.RTOwnRemovalInstance?.checker,
    viewedHistory = (message) => chrome.runtime.sendMessage({ scope: 'rt-viewed', ...message })
  }: DiscoveryOptions = {}) {
    this.removalCache = removalCache;
    this.removalChecker = removalChecker;
    this.viewedHistory = viewedHistory;
    this.nativeWaitMs = timing.nativeWaitMs ?? nativeWaitMs;
    this.retryUnitMs = timing.retryUnitMs ?? 1000;
    this.sourceWaitMs = timing.sourceWaitMs ?? sourceWaitMs;
    this.runtimeId = globalThis.chrome?.runtime?.id;
    this.navigationLease = crypto.randomUUID();
    this.parked = new Map();
    this.profileOwner = globalThis.RCSDirectory?.getOwner?.() || '';
    this.nativeRenderer = nativeRenderer;
    this.autoDiscover = autoDiscover;
    this.reddit = reddit;
    this.archive = archive;
    this.readSettings = readSettings;
    this.settings = { postDiscovery: false, archiveDiscovery: false } as RTSettings;
    this.settingsRevision = 0;
    this.generation = 0;
    this.controllers = new Set();
    this.nodes = new Map();
    this.host = null;
    this.settingsPending = true;
    this.syncProfileNotice();
    // The signed-in account is checked again on every route, but the last confirmed one stays in use meanwhile
    // (every list request re-confirms it in the page world), so Back to a parked list doesn't wait or flash.
    this.onRoute = (event) => {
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
    this.onSettings = (changes, area) => {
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
    this.onFeedClick = (event) => {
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
      let card: H | null = null;
      for (const node of path as H[]) {
        if (node?.parentElement === this.feed) {
          card = node;
          break;
        }
      }
      const rect = card && !card.hidden && card !== this.loading ? card.getBoundingClientRect() : null;
      const anchor =
        rect && rect.height > 0
          ? { node: card!, top: rect.top, scrollY: window.scrollY }
          : this.captureFeedViewport();
      this.profileClickScroll = { key: this.context.key, y: window.scrollY, anchor, at: Date.now() };
    };
    if (!observe) document.addEventListener('click', this.onFeedClick, true);
    this.onOwnSubmit = (event) => this.submitBlockedSearch(event) || this.submitOwnList(event);
    if (!observe) document.addEventListener('submit', this.onOwnSubmit, true);
    this.onOwnFocus = () => this.syncOwnListHeader();
    if (!observe) document.addEventListener('focusin', this.onOwnFocus, true);
    this.onEmptyProfileSearch = (event) => {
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
        path = event.composedPath() as E[];
      if (route?.kind !== 'profile' || route.view === 'search') return;
      const input = path[0] as HTMLInputElement | HTMLTextAreaElement | undefined,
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
        scope = JSON.parse(host.getAttribute('scope')!);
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
      this.onDocumentRecords = (records) => {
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
          records.some((record) => !this.ownsMutation(record) && !this.feed!.contains(record.target))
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
    this.onWorkerSettings = (message, sender) => {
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
