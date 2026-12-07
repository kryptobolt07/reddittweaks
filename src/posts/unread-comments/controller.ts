import { adoptCss } from '../../core/adopt-css';
import { installMethods } from '../../core/install-methods';
import { barMenuMethods } from './bar-menu';
import { CARDS, MAX_ENTRY_CACHE } from './constants';
import { env } from './env';
import { feedBadgeMethods } from './feed-badges';
import { defaultSend, detectOwner, normalizeSettings } from './helpers';
import { highlightingMethods } from './highlighting';
import { sessionMethods } from './session';
import type {
  UnreadBarParts,
  UnreadBroadcast,
  UnreadCardRef,
  UnreadConfigureOptions,
  UnreadMenuPopup,
  UnreadOptions,
  UnreadSearch,
  UnreadSession,
  UnreadSettings,
  UnreadSettingsInput,
  UnreadUiState,
  UnreadWindow
} from './types';

type FeedBadgeMethods = typeof feedBadgeMethods;
type SessionMethods = typeof sessionMethods;
type BarMenuMethods = typeof barMenuMethods;
type HighlightingMethods = typeof highlightingMethods;

export interface Controller extends FeedBadgeMethods, SessionMethods, BarMenuMethods, HighlightingMethods {}

export class Controller {
  declare win: UnreadWindow;
  declare doc: Document;
  declare send: (message: RTThreadVisitsMessage) => Promise<RTThreadVisitsReply | undefined>;
  declare settingsRevision: number;
  declare settingsConfirmed: boolean;
  declare dead: boolean;
  declare settings: UnreadSettings;
  declare owner: string;
  declare entryCache: Map<string, RTThreadVisitEntry | null>;
  declare badges: WeakMap<Element, HTMLElement>;
  declare created: WeakMap<Element, number>;
  declare openedForFilter: WeakSet<Element>;
  declare selfUsername: string | null;
  declare postEl: Element | null;
  declare retryAt: number;
  declare noHistory: boolean;
  declare routeKey: string;
  declare traversed: boolean;
  declare fullPending: boolean;
  declare pillsPending: boolean;
  declare highlighted: boolean;
  declare pendingLookupIds: Set<string>;
  declare feedCardsById: Map<string, Set<WeakRef<Element>>>;
  declare feedCardRefs: WeakMap<Element, UnreadCardRef>;
  declare lookupTimer: number;
  declare shadowRetryCounts: WeakMap<Element, number>;
  declare retryTimers: Set<number>;
  declare routeGen: number;
  declare activePostId: string;
  declare pendingTeardownTimer: number;
  declare session: UnreadSession | null;
  declare threadUiState: Map<string, UnreadUiState>;
  declare hydrationTimers: Set<number>;
  declare visitRequestedFor: string;
  declare bar: HTMLElement | null;
  declare barParts: UnreadBarParts | null;
  declare search: UnreadSearch | null;
  declare menuPopup: UnreadMenuPopup | null;
  declare focusTimer: number;
  declare lastFocusedComment: Element | null;
  declare pendingSelfSubmitUntil: number;
  declare creditedSelfIds: Set<string>;
  declare unsubs: (() => void)[];
  declare scanFrame: number;
  declare onRouteChange: (detail?: Partial<RTRouteDetail> & { type?: string }) => void;
  declare onPageShow: (event?: PageTransitionEvent) => void;
  declare onResize: () => void;
  declare onVisible: () => void;
  declare onDetailsToggle: (event: Event) => void;
  declare onComposerSubmit: (event: Event) => void;
  declare onMutesApplied: () => void;
  declare onRuntimeMessage: (message: UnreadBroadcast | undefined, sender?: RTMessageSender) => void;
  declare observe: boolean;
  declare ready: Promise<unknown>;
  declare departingThread: boolean;
  declare watchingDom: boolean | undefined;
  declare mo: MutationObserver | undefined;
  declare identityObserver: MutationObserver | undefined;
  declare identityApp: Element | null;
  declare identityTree: Element | null;
  declare visitDisabled: boolean;
  declare visitRetryTimer: number;
  declare viewStartedAt: number;
  declare shownSurface: RTSurface | undefined;
  declare arrivalAgain: (() => void) | undefined;
  declare fitFrame: number;
  declare fitKey: string;
  declare fitFor: Element | null;
  declare settingsUnsubscribe: (() => void) | undefined;

  constructor({
    win = window,
    doc = document,
    send = defaultSend,
    readSettings,
    observe = true
  }: UnreadOptions = {}) {
    this.win = win;
    this.doc = doc;
    this.send = async (message) => {
      const result = await send(message);
      if (result?.contextInvalidated && !this.dead) this.destroy();
      return result;
    };
    this.settingsRevision = 0;
    this.settingsConfirmed = !readSettings;
    this.dead = false;
    this.settings = normalizeSettings({});

    this.owner = detectOwner(doc);
    this.entryCache = new Map(); // postId -> entry | null (for current owner), newest last, capped
    this.badges = new WeakMap(); // feed card -> its badge
    this.created = new WeakMap(); // comment -> when it was written
    this.openedForFilter = new WeakSet(); // parents "New only" has opened once; collapsing one again is the reader's choice
    this.selfUsername = null;
    this.postEl = null;
    this.retryAt = 0;
    this.noHistory = false; // a private tab with tracking off: nothing is known, so nothing is "unvisited"
    this.routeKey = '';
    this.traversed = false;
    this.fullPending = false;
    this.pillsPending = false;
    this.highlighted = false;
    this.pendingLookupIds = new Set();
    this.feedCardsById = new Map();
    this.feedCardRefs = new WeakMap();
    this.lookupTimer = 0;
    this.shadowRetryCounts = new WeakMap();
    this.retryTimers = new Set();

    // Active post thread session state
    this.routeGen = 0;
    this.activePostId = '';
    this.pendingTeardownTimer = 0;
    this.session = null; // { postId, owner, previousVisit, previousCount, previousVisits, entry, incognitoSkipped, mode, presetId, cutoffMs, onlyNew }
    this.threadUiState = new Map(); // `${owner}|${postId}` -> { mode, presetId, cutoffMs, onlyNew, updatedAt }
    this.hydrationTimers = new Set();
    this.visitRequestedFor = ''; // `${owner}|${postId}`
    this.bar = null;
    this.barParts = null;
    this.search = null; // looking for new comments: { gen, left, loaded, clicked, waiting, since, timer, done }
    this.menuPopup = null;
    this.focusTimer = 0;
    this.lastFocusedComment = null;

    // Self-reply tracking
    this.pendingSelfSubmitUntil = 0;
    this.creditedSelfIds = new Set();

    this.unsubs = [];
    this.scanFrame = 0;

    this.onRouteChange = (detail) => this.onRoute(detail);
    this.onPageShow = (event) => {
      // A page kept for Back missed every update while it was away.
      if (event?.persisted) {
        this.entryCache.clear();
        this.routeKey = '';
        this.traversed = true;
        this.departingThread = true;
      }
      this.onRoute();
    };
    this.onResize = () => this.scheduleFit();
    this.onVisible = () => {
      if (this.dead || !this.settings.unreadComments) return;
      if (this.doc.hidden) {
        if (this.search) {
          clearTimeout(this.search.timer);
          this.search.timer = 0;
        }
        return;
      }
      this.scheduleScan();
    };
    this.onDetailsToggle = (event) => this.handleDetailsToggle(event);
    this.onComposerSubmit = (event) => this.handlePossibleSubmit(event);
    this.onMutesApplied = () => {
      this.scheduleFit();
      this.scheduleScan();
    };
    this.onRuntimeMessage = (message, sender) => this.handleBrokerBroadcast(message, sender);

    if (globalThis.chrome?.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
    }

    this.observe = observe;
    if (readSettings) {
      this.ready = Promise.resolve()
        .then(readSettings)
        .then(
          (settings) => {
            if (settings && !this.settingsRevision) this.configure(settings);
            return this.settings;
          },
          () => this.settings
        );
    } else {
      this.ready = Promise.resolve(this.settings);
    }
  }

  watchDom(enabled: boolean) {
    if (this.watchingDom === enabled) return;
    this.watchingDom = enabled;
    const { doc, win } = this;
    if (!enabled) {
      for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
      this.mo?.disconnect();
      this.identityObserver?.disconnect();
      this.identityApp = this.identityTree = null;
      win.removeEventListener('popstate', this.onRouteChange);
      doc.removeEventListener('reddit:route', this.onRouteChange);
      doc.removeEventListener('toggle', this.onDetailsToggle, true);
      doc.removeEventListener('submit', this.onComposerSubmit, true);
      doc.removeEventListener('click', this.onComposerSubmit, true);
      doc.removeEventListener('keydown', this.onComposerSubmit, true);
      doc.removeEventListener('rt:mutes-applied', this.onMutesApplied);
      doc.removeEventListener('visibilitychange', this.onVisible);
      win.removeEventListener('resize', this.onResize);
      win.removeEventListener('pageshow', this.onPageShow);
      return;
    }
    doc.addEventListener('toggle', this.onDetailsToggle, true);
    doc.addEventListener('submit', this.onComposerSubmit, true);
    doc.addEventListener('click', this.onComposerSubmit, true);
    doc.addEventListener('keydown', this.onComposerSubmit, true);
    doc.addEventListener('rt:mutes-applied', this.onMutesApplied);
    doc.addEventListener('visibilitychange', this.onVisible);
    win.addEventListener('resize', this.onResize);
    win.addEventListener('pageshow', this.onPageShow);
    if (globalThis.RTCore?.routes && doc === document) {
      this.unsubs.push(globalThis.RTCore.routes.subscribe(this.onRouteChange));
    } else {
      win.addEventListener('popstate', this.onRouteChange);
      doc.addEventListener('reddit:route', this.onRouteChange);
    }

    if (this.observe) {
      if (globalThis.RTCore?.observer && doc === document) {
        this.unsubs.push(
          globalThis.RTCore.observer.subscribe(({ added, removed }) => this.onMutations(added, removed))
        );
      } else if (typeof win.MutationObserver === 'function') {
        this.mo ||= new win.MutationObserver((records) => {
          const added: Element[] = [];
          const removed: Element[] = [];
          for (const r of records) {
            for (const n of r.addedNodes) if (n.nodeType === 1) added.push(n as Element);
            for (const n of r.removedNodes) if (n.nodeType === 1) removed.push(n as Element);
          }
          if (added.length || removed.length) this.onMutations(added, removed);
        });
        this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
      }
    }
  }

  configure(raw: UnreadSettingsInput, { provisional = false }: UnreadConfigureOptions = {}) {
    if (this.dead || (provisional && this.settingsRevision)) return this.settings;
    const confirmedNow = !provisional && !this.settingsConfirmed;
    this.settingsConfirmed = !provisional;
    if (!provisional) this.settingsRevision++;
    if (confirmedNow || this.visitDisabled) {
      this.retryAt = 0;
      this.visitDisabled = false;
      this.win.clearTimeout(this.visitRetryTimer);
      this.visitRetryTimer = 0;
    }
    const prev = this.settings;
    const next = normalizeSettings(raw || {});
    this.settings = next;
    this.watchDom(next.unreadComments);

    if (!next.unreadComments) {
      if (prev.unreadComments) this.teardownAll();
      return next;
    }
    if (
      prev.unreadTrackPrivate !== next.unreadTrackPrivate ||
      prev.unreadRetentionDays !== next.unreadRetentionDays ||
      prev.unreadVisitLimit !== next.unreadVisitLimit
    ) {
      this.entryCache.clear();
      this.noHistory = false;
      if (prev.unreadTrackPrivate !== next.unreadTrackPrivate && this.session?.incognitoSkipped) {
        this.visitRequestedFor = '';
        this.session = null;
      }
    }

    this.applyThemeCss();
    const feedStyle = next.unreadDimVisited || 'off';
    if (!next.unreadFeedBadge && prev.unreadFeedBadge) {
      this.clearAllFeedBadges({ keepVisited: feedStyle !== 'off' });
    }
    if (feedStyle !== (prev.unreadDimVisited || 'off')) {
      this.clearCardMarks();
    }

    this.syncRouteAndScan();
    return next;
  }

  applyThemeCss() {
    const css = this.settings.unreadComments
      ? env.Model.buildHighlightCss(this.settings.unreadTheme, this.settings.unreadUnvisitedTheme)
      : '';
    adoptCss(this.doc, 'rt-unread-theme', css);
  }

  refreshOwner() {
    const nextOwner = detectOwner(this.doc);
    if (nextOwner !== this.owner) {
      this.owner = nextOwner;
      this.entryCache.clear();
      this.pendingLookupIds.clear();
      this.feedCardsById.clear();
      this.feedCardRefs = new WeakMap();
      this.visitRequestedFor = '';
      this.routeGen++;
      this.creditedSelfIds.clear();
      this.selfUsername = null;
      if (this.session && this.session.owner !== nextOwner) {
        this.teardownThread();
      }
      return true;
    }
    return false;
  }

  // The route bus reports one navigation several times (entry change, popstate, Reddit's own event, settled). Only the
  // first runs at once; the rest are one more pass in the next frame.
  onRoute(detail?: Partial<RTRouteDetail> & { type?: string }) {
    if (this.dead || !this.settings.unreadComments) return;
    const key = (this.win.location?.pathname || '') + (this.win.location?.search || '');
    if (key === this.routeKey) {
      this.scheduleScan();
      return;
    }
    this.feedCardsById.clear();
    this.feedCardRefs = new WeakMap();
    this.routeKey = key;
    this.traversed =
      detail?.navType === 'traverse' ||
      detail?.type === 'popstate' ||
      (this.traversed && detail === undefined);
    this.syncRouteAndScan();
  }

  syncRouteAndScan() {
    if (this.dead || !this.settings.unreadComments) return;
    this.refreshOwner();
    const postId = env.Model.postIdFromPath(this.win.location?.pathname || '');
    this.watchThreadIdentity();

    if (!postId) {
      // Left a post page (e.g. Post -> Profile or Post -> Feed): if Reddit hasn't swapped out
      // the outgoing post yet, keep its highlights & "New only" filter frozen until it detaches
      // so hidden old comments never flash back onto the screen during the SPA fetch!
      if (this.activePostId || this.bar || this.session) {
        if (this.session?.manualCutoff || this.session?.onlyNew) {
          this.saveThreadUiState(this.session);
        }
        this.departingThread = true;
        this.visitRequestedFor = '';
        const outgoingPost = this.activePostId ? this.findActivePostElement(this.activePostId) : null;
        if (outgoingPost) {
          this.routeGen++;
          this.closeCutoffMenu(false);
          clearTimeout(this.pendingTeardownTimer);
          this.pendingTeardownTimer = this.win.setTimeout(() => {
            this.pendingTeardownTimer = 0;
            if (this.dead) return;
            if (!env.Model.postIdFromPath(this.win.location?.pathname || '')) {
              this.teardownThread();
              this.scanFeedCards();
            }
          }, 2500);
          return;
        }
        this.routeGen++;
        this.teardownThread();
      }
      this.scanFeedCards();
      return;
    }

    clearTimeout(this.pendingTeardownTimer);
    this.pendingTeardownTimer = 0;

    const opened = postId !== this.activePostId || this.departingThread;
    if (opened) {
      // Navigating Feed -> Post or Post A -> Post B
      this.routeGen++;
      this.teardownThread();
      this.creditedSelfIds.clear();
      this.activePostId = postId;
      this.viewStartedAt = Date.now();
      this.watchThreadIdentity();
    }

    this.ensureThreadSession();
    this.mountOrUpdateBar();
    this.applyThreadHighlights();
    if (opened) this.scheduleHydrationRetries();
    this.scanFeedCards();
  }

  onMutations(added: Element[], removed: Element[]) {
    if (this.dead || !this.settings.unreadComments) return;
    // If we deferred teardown while an outgoing post was still on screen, complete teardown the instant it detaches!
    if (this.activePostId && !env.Model.postIdFromPath(this.win.location?.pathname || '')) {
      if (!this.findActivePostElement(this.activePostId)) {
        this.teardownThread();
        this.scanFeedCards();
      }
      return;
    }
    if (added?.length) this.onNodesAdded(added);
    else if (removed?.length && this.activePostId && (!this.bar || !this.bar.isConnected)) {
      this.scheduleScan();
    }
  }

  // Looks only at what was added. A full pass over the page is for route, settings and account changes.
  onNodesAdded(added: Element[]) {
    if (this.dead || !this.settings.unreadComments) return;
    if (this.refreshOwner()) {
      this.syncRouteAndScan();
      return;
    }
    // Nothing is drawn in a hidden tab: one full pass when it is shown again, and no nodes kept for it until then.
    if (this.doc.hidden) {
      this.fullPending = true;
      return;
    }
    const cards = new Set<Element>(),
      comments = new Set<Element>(),
      changed = new Set<Element>();
    for (const root of added) {
      if (root.closest?.('#user-drawer-content, #hui-user-drawer-bottom-sheet') && !this.selfUsername)
        this.scheduleScan();
      if (
        root.closest?.(
          '[data-rt-ui="unread-bar"], [data-rt-ui="unread-menu"], .rt-unread-collapsed-pill, .rt-unread-feed-badge'
        )
      )
        continue;
      if (root.matches?.(CARDS)) cards.add(root);
      if (root.matches?.('shreddit-comment')) comments.add(root);
      else if (this.activePostId) {
        const host = root.closest?.('shreddit-comment');
        if (host) changed.add(host);
      }
      if (!root.firstElementChild) continue;
      for (const card of root.querySelectorAll(CARDS)) cards.add(card);
      if (this.activePostId)
        for (const comment of root.querySelectorAll('shreddit-comment')) comments.add(comment);
    }
    if (this.activePostId) {
      for (const comment of changed) comments.add(comment);
      if (this.settings.unreadSkipOwn) for (const comment of comments) this.maybeCreditSelfComment(comment);
      if (!this.session || this.visitRequestedFor !== `${this.owner}|${this.activePostId}`)
        this.ensureThreadSession();
      if (!this.bar?.isConnected) this.mountOrUpdateBar();
      if (comments.size) this.applyThreadHighlights(comments);
    }
    if (cards.size) this.scanFeedCards(cards);
  }

  scheduleScan() {
    if (this.dead || !this.settings.unreadComments) return;
    if (this.doc.hidden) {
      this.fullPending = true;
      return;
    }
    if (this.scanFrame) return;
    const raf = this.win.requestAnimationFrame || ((fn) => this.win.setTimeout(fn, 16));
    this.scanFrame = raf(() => {
      this.scanFrame = 0;
      this.fullPending = false;
      if (this.dead || !this.settings.unreadComments) return;
      if (this.refreshOwner()) {
        this.syncRouteAndScan();
        return;
      }
      if (this.activePostId && env.Model.postIdFromPath(this.win.location?.pathname || '')) {
        this.ensureThreadSession();
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      }
      this.scanFeedCards();
    });
  }

  rememberEntry(postId: string, entry: RTThreadVisitEntry | null) {
    this.entryCache.delete(postId);
    this.entryCache.set(postId, entry);
    if (this.entryCache.size > MAX_ENTRY_CACHE) this.entryCache.delete(this.entryCache.keys().next().value!);
  }

  handleBrokerBroadcast(message: UnreadBroadcast | undefined, sender?: RTMessageSender) {
    if (this.dead || message?.scope !== 'rt-thread-visits') return;
    const ownId = globalThis.chrome?.runtime?.id;
    if (sender?.id && ownId && sender.id !== ownId) return;

    if (message.action === 'cleared') {
      // One account's visits, or everyone's: this tab's own notes about its threads go too.
      this.clearThreadUiStates(message.owner);
      if (message.owner && message.owner !== this.owner) return;
      this.entryCache.clear();
      this.clearAllFeedBadges();
      if (this.session) {
        this.session.previousVisit = 0;
        this.session.previousCount = null;
        this.session.previousVisits = [];
        this.session.mode = 'off';
        this.session.cutoffMs = 0;
        this.session.onlyNew = false;
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      }
      this.scheduleScan();
      return;
    }

    if (message.action === 'updated' && message.owner === this.owner && message.postId && message.entry) {
      this.rememberEntry(message.postId, message.entry);
      if (this.settings.unreadComments && (this.badgesOn() || this.feedStyle() !== 'off')) {
        this.scanFeedCards(this.feedCardsFor([message.postId]));
      }
    }
  }

  teardownThread() {
    clearTimeout(this.pendingTeardownTimer);
    this.pendingTeardownTimer = 0;
    this.win.clearTimeout(this.visitRetryTimer);
    this.visitRetryTimer = 0;
    this.visitDisabled = false;
    if (this.session?.manualCutoff || this.session?.onlyNew) {
      this.saveThreadUiState(this.session);
    }
    this.clearHydrationRetries();
    if (this.fitFrame) this.win.cancelAnimationFrame(this.fitFrame);
    this.fitFrame = 0;
    this.endSearch(true);
    this.closeCutoffMenu(false);
    this.creditedSelfIds.clear();
    this.activePostId = '';
    this.departingThread = false;
    this.session = null;
    this.visitRequestedFor = '';
    this.lastFocusedComment = null;
    this.pendingSelfSubmitUntil = 0;
    clearTimeout(this.focusTimer);
    this.bar?.remove();
    this.bar = null;
    this.barParts = null;

    this.postEl = null;
    this.watchThreadIdentity();
    this.clearThreadMarks();
  }

  teardownAll() {
    this.routeGen++;
    if (this.scanFrame)
      (this.win.cancelAnimationFrame || this.win.clearTimeout).call(this.win, this.scanFrame);
    this.scanFrame = 0;
    this.retryAt = 0;
    this.visitDisabled = false;
    clearTimeout(this.lookupTimer);
    this.lookupTimer = 0;
    this.pendingLookupIds.clear();
    this.feedCardsById.clear();
    this.feedCardRefs = new WeakMap();
    for (const t of this.retryTimers) clearTimeout(t);
    this.retryTimers.clear();
    this.teardownThread();
    this.routeKey = '';
    this.clearAllFeedBadges();
    adoptCss(this.doc, 'rt-unread-theme', '');
  }

  destroy() {
    this.dead = true;
    if (this.scanFrame && this.win.cancelAnimationFrame) this.win.cancelAnimationFrame(this.scanFrame);
    this.watchDom(false);
    try {
      this.settingsUnsubscribe?.();
      globalThis.chrome?.runtime?.onMessage?.removeListener?.(this.onRuntimeMessage);
    } catch {
      /* Older tabs can lose access to the runtime during an update. */
    }
    this.teardownAll();
  }
}

installMethods(Controller, feedBadgeMethods, sessionMethods, barMenuMethods, highlightingMethods);
