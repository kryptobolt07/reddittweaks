import { historyEntry, loadFlairs, navigate, postId, returnInputs } from './helpers';
import { route, scopeKey } from '../feed-routes';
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
  declare navigate: any;
  declare enabled: any;
  declare waitingForSettings: any;
  declare archiveEnabled: any;
  declare hidden: any;
  declare detachedHidden: any;
  declare feedTally: any;
  declare parked: any;
  declare parkedCount: any;
  declare parkMarkers: any;
  declare releasedCount: any;
  declare releasedCommunities: any;
  declare feedReload: any;
  declare feedOwners: any;
  declare flairs: any;
  declare links: any;
  declare positions: any;
  declare onRoute: any;
  declare onHistory: any;
  declare returnEntry: any;
  declare returnDeadline: any;
  declare entryPath: any;
  declare onEntry: any;
  declare onNavigate: any;
  declare onLeaving: any;
  declare onPostClick: any;
  declare onReturnInput: any;
  declare onKeys: any;
  declare onFocus: any;
  declare onScroll: any;
  declare factObserver: any;
  declare onPageMutations: any;
  declare phoneLayout: any;
  declare factFeed: any;
  declare stopPageObservation: any;
  declare rootObserver: any;
  declare queued: any;
  declare queuedFrame: any;
  declare revealQueue: any;
  declare revealFrame: any;
  declare note: any;
  declare endNote: any;
  declare feedPagination: any;
  declare parkKey: any;
  declare pagerPacer: any;
  declare seenPages: any;
  declare departure: any;
  declare scrollReturn: any;
  declare leaving: any;
  declare awaitingFor: any;
  declare feedCounts: any;
  declare toolbar: any;
  declare options: any;
  declare chips: any;
  declare feed: any;
  declare main: any;
  declare scope: any;
  declare feedSorts: any;
  declare arrivalAgain: any;
  declare url: any;
  declare searchButtons: any;
  declare replacedSorts: any;
  declare nativeSorts: any;
  declare feedView: any;
  declare awaitingOff: any;
  declare awaitingState: any;
  declare communityMode: any;
  declare loadingTimer: any;
  declare paging: any;
  declare pausedAt: any;
  declare archiveCont: any;
  declare more: any;
  declare panel: any;
  declare dead: any;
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
      if (event.navigationType === 'traverse') {
        this.onHistory();
        return;
      }
      // Choosing a filter replaces the address on the same page: the open menu stays, the feed just refreshes.
      if (event.navigationType === 'replace' && same) {
        this.schedule();
        return;
      }
      this.onRoute();
    };
    this.onNavigate = (event) => {
      if (event.navigationType !== 'push') return;
      const url = new URL(event.destination.url);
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
      const path = event.composedPath();
      const link = path.find((node) => node.matches?.('a[href]'));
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
