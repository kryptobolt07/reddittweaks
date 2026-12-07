import { historyEntry, loadFlairs, navigate, postId, returnInputs } from './helpers';
import { route, scopeKey, type FeedScope } from '../feed-routes';
import { installMethods } from '../../core/install-methods';
import { lifecycleMethods } from './lifecycle';
import { departureMethods } from './departure';
import { parkingMethods } from './parking';
import { feedControlsMethods } from './feed-controls';
import { filterStateMethods } from './filter-state';
import { resultsFilteringMethods } from './results-filtering';
import { archiveContinuationMethods } from './archive-continuation';
import { toolbarMethods } from './toolbar';
import { menusMethods } from './menus';
import type {
  ArchiveContinuation,
  CommunityCount,
  CommunityState,
  Departure,
  ElementSet,
  FeedCounts,
  FeedPagination,
  FeedReloadState,
  FeedSorts,
  FeedTally,
  FeedView,
  FlairMap,
  LinkEntry,
  Leaving,
  Panel,
  ParkedMap,
  Paging,
  SavedPosition,
  ScrollReturn,
  SearchButton,
  Timer
} from './types';

type LifecycleMethods = typeof lifecycleMethods;
type DepartureMethods = typeof departureMethods;
type ParkingMethods = typeof parkingMethods;
type FeedControlsMethods = typeof feedControlsMethods;
type FilterStateMethods = typeof filterStateMethods;
type ResultsFilteringMethods = typeof resultsFilteringMethods;
type ArchiveContinuationMethods = typeof archiveContinuationMethods;
type ToolbarMethods = typeof toolbarMethods;
type MenusMethods = typeof menusMethods;

export interface Controller
  extends LifecycleMethods,
    DepartureMethods,
    ParkingMethods,
    FeedControlsMethods,
    FilterStateMethods,
    ResultsFilteringMethods,
    ArchiveContinuationMethods,
    ToolbarMethods,
    MenusMethods {}
export class Controller {
  declare navigate: (url: URL) => void;
  declare enabled: boolean;
  declare waitingForSettings: boolean;
  declare archiveEnabled: boolean;
  declare hidden: ElementSet;
  declare detachedHidden: ElementSet;
  declare feedTally: WeakMap<Element, FeedTally>;
  declare parked: ParkedMap;
  declare parkedCount: number;
  declare parkMarkers: WeakSet<Node>;
  declare releasedCount: number;
  declare releasedCommunities: Map<string, CommunityCount>;
  declare feedReload: FeedReloadState | null;
  declare feedOwners: WeakMap<Element, string>;
  declare flairs: FlairMap;
  declare links: Map<Element, LinkEntry>;
  declare positions: Map<string, SavedPosition>;
  declare onRoute: () => void;
  declare onHistory: () => void;
  declare returnEntry: string | null | undefined;
  declare returnDeadline: number;
  declare entryPath: string;
  declare onEntry: (event: Event) => void;
  declare onNavigate: (event: Event) => void;
  declare onLeaving: (event: CustomEvent<{ href?: string }>) => void;
  declare onPostClick: (event: MouseEvent) => void;
  declare onReturnInput: () => void;
  declare onKeys: (event: KeyboardEvent) => void;
  declare onFocus: (event: Event) => void;
  declare onScroll: () => void;
  declare factObserver: MutationObserver;
  declare onPageMutations: (records: MutationRecord[]) => void;
  declare phoneLayout: MediaQueryList | undefined;
  declare factFeed: Element | null | undefined;
  declare stopPageObservation: (() => void) | undefined;
  declare rootObserver: MutationObserver | undefined;
  declare queued: boolean | undefined;
  declare queuedFrame: boolean | undefined;
  declare revealQueue: Element[] | null | undefined;
  declare revealFrame: Timer;
  declare note: HTMLElement | null;
  declare endNote: HTMLElement | null;
  declare feedPagination: FeedPagination | null;
  declare parkKey: string | undefined;
  declare pagerPacer: RTFeedPagerPacer | undefined;
  declare seenPages: WeakSet<Node> | undefined;
  declare departure: Departure | null | undefined;
  declare scrollReturn: ScrollReturn | null | undefined;
  declare leaving: Leaving | null | undefined;
  declare awaitingFor: string | undefined;
  declare feedCounts: FeedCounts | null | undefined;
  declare toolbar: HTMLElement | null;
  declare options: HTMLButtonElement | null;
  declare chips: HTMLElement | null;
  declare feed: Element | null;
  declare main: HTMLElement | null;
  declare scope: FeedScope | null;
  declare feedSorts: FeedSorts | null | undefined;
  declare arrivalAgain: (() => void) | undefined;
  declare url: URL | null | undefined;
  declare searchButtons: Map<string, SearchButton> | undefined;
  declare replacedSorts: Set<Element> | undefined;
  declare nativeSorts: Set<Element> | undefined;
  declare feedView: FeedView | null | undefined;
  declare awaitingOff: (() => void) | undefined;
  declare awaitingState: RTUnapprovedState | undefined;
  declare communityMode: CommunityState['mode'] | undefined;
  declare loadingTimer: Timer;
  declare paging: Paging | null | undefined;
  declare pausedAt: number;
  declare archiveCont: ArchiveContinuation | null | undefined;
  declare more: HTMLElement | undefined;
  declare panel: Panel | null | undefined;
  declare dead: boolean | undefined;
  constructor({
    navigate: go = navigate,
    enabled = true,
    waitingForSettings = false,
    archiveEnabled = false
  } = {}) {
    this.navigate = go;
    this.enabled = enabled;
    this.waitingForSettings = waitingForSettings;
    this.archiveEnabled = Boolean(archiveEnabled);
    this.hidden = new Set();
    this.detachedHidden = new Set();
    this.feedTally = new WeakMap();
    const WeakElementMap = globalThis.RTPostModel?.WeakElementMap;
    this.parked = WeakElementMap ? new WeakElementMap() : new Map();
    // The parking threshold follows the filter lifecycle, independent of GC.
    this.parkedCount = 0;
    // Track only the tiny comment markers (never card references) so released cards can be GC'd immediately.
    this.parkMarkers = new WeakSet();
    // Articles whose card was let go: they stay hidden, and a later change of filter reloads the feed to show them.
    this.releasedCount = 0;
    this.releasedCommunities = new Map();
    this.feedReload = null;
    this.feedOwners = new WeakMap();
    this.flairs = loadFlairs();
    this.links = new Map();
    this.positions = new Map();
    this.onRoute = () => {
      this.panel?.close();
      const next = route();
      if (
        this.scope &&
        (!next ||
          this.scope.kind !== next.kind ||
          this.scope.surface !== next.surface ||
          scopeKey(this.scope) !== scopeKey(next))
      ) {
        if (!this.holdDeparture(new URL(location.href)) && !this.holdOutgoing()) this.clear();
      }
      this.schedule();
    };
    this.onHistory = () => {
      const entry = historyEntry();
      if (this.returnEntry !== entry) {
        this.returnEntry = entry;
        this.returnDeadline = performance.now() + 2500;
      }
      this.onRoute();
    };
    this.entryPath = location.pathname;
    this.onEntry = (event) => {
      const same = location.pathname === this.entryPath;
      this.entryPath = location.pathname;
      if ((event as RTNavigationEvent).navigationType === 'traverse') {
        this.onHistory();
        return;
      }
      // Choosing a filter replaces the address on the same page: the open menu stays, the feed just refreshes.
      if ((event as RTNavigationEvent).navigationType === 'replace' && same) {
        this.schedule();
        return;
      }
      this.onRoute();
    };
    this.onNavigate = (event) => {
      if ((event as RTNavigationEvent).navigationType !== 'push') return;
      const url = new URL((event as RTNavigationEvent).destination!.url);
      if (postId(url.pathname)) this.rememberPost(url);
      else this.rememberView(url);
    };
    // Visual search (and any other extension page) says where it is going before it leaves: Firefox has no navigate
    // event to see it by.
    this.onLeaving = (event) => {
      try {
        this.rememberView(new URL(event.detail?.href || '', location.href));
      } catch {}
    };
    this.onPostClick = (event) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      )
        return;
      // The composed path holds elements, plus the document and window, which lack matches().
      const path = event.composedPath() as Element[];
      const link = path.find((node) => node.matches?.('a[href]')) as HTMLAnchorElement | undefined;
      const card = path.find((node) => node.matches?.('shreddit-post'));
      if (!card || !link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      this.rememberPost(new URL(link.href), card);
    };
    this.onReturnInput = () => this.finishReturn();
    this.onKeys = (event) => this.handleKey(event);
    this.onFocus = (event) => this.prepareInput(event);
    this.onScroll = () => this.resumeWhenScrolled();
    this.factObserver = new MutationObserver((records) => this.onMutations(records));
    this.onPageMutations = (records) => this.onMutations(records);
    window.addEventListener('popstate', this.onHistory);
    window.navigation?.addEventListener('navigate', this.onNavigate);
    document.addEventListener('rt-leaving-page', this.onLeaving);
    window.navigation?.addEventListener('currententrychange', this.onEntry);
    for (const type of returnInputs)
      window.addEventListener(type, this.onReturnInput, { capture: true, passive: true });
    document.addEventListener('reddit:route', this.onRoute);
    document.addEventListener('click', this.onPostClick, true);
    document.addEventListener('keydown', this.onKeys, true);
    document.addEventListener('focusin', this.onFocus, true);
    window.addEventListener('scroll', this.onScroll, { passive: true });
    this.phoneLayout = globalThis.matchMedia?.('(max-width: 767.98px)');
    this.phoneLayout?.addEventListener?.('change', this.onRoute);
    this.refresh();
  }
}

installMethods(
  Controller,
  lifecycleMethods,
  departureMethods,
  parkingMethods,
  feedControlsMethods,
  filterStateMethods,
  resultsFilteringMethods,
  archiveContinuationMethods,
  toolbarMethods,
  menusMethods
);
