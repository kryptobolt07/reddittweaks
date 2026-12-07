/* Unified New Comment Counter (feed "(N new)" badges) & Unread Comment Highlights
   (in-thread bar, visit-history dropdown, relative presets, collapsed-branch "+N new" pills,
   Prev/Next New stepper, and self-reply crediting). Zero Reddit API fetches. */
import type {
  UnreadAnchor,
  UnreadBarParts,
  UnreadBroadcast,
  UnreadCardRef,
  UnreadConfigureOptions,
  UnreadCutoffMode,
  UnreadCutoffItem,
  UnreadCutoffOptions,
  UnreadMenuPopup,
  UnreadMoreButton,
  UnreadOptions,
  UnreadSearch,
  UnreadSession,
  UnreadSettings,
  UnreadSettingsInput,
  UnreadUiState,
  UnreadWindow
} from './unread-comments/types';

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTUnreadComments) return;

  const Model = globalThis.RTThreadVisitsModel!;
  const PostModel = globalThis.RTPostModel;
  const ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!Model) return;

  const SHADOW_STYLE_ATTR = 'data-rt-unread-shadow';
  const THREAD_UI_KEY = 'rt-unread-ui-v1';
  const MAX_THREAD_UI_ENTRIES = 80;
  const MAX_ENTRY_CACHE = 2000;
  const CARD_MARKS = ['data-rt-visited-accent', 'data-rt-visited-post', 'data-rt-unvisited-post'];
  const CARDS =
    'shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card';
  // How long a thread's own highlight choice outlives leaving it. Later it is a new visit, and starts like one: kept
  // for good, it showed comments already read as new again on every return.
  const RESUME_MS = 5 * 60 * 1000,
    RESUME_BACK_MS = 30 * 60 * 1000;
  const RETRY_MS = 15000;
  // "New only" with nothing to show looks further by itself: one of Reddit's own "more comments" buttons at a time, a
  // few per request, never faster than a reader would press them.
  const MORE_BATCH = 5,
    MORE_START_MS = 700,
    MORE_STEP_MS = 900,
    MORE_WAIT_MS = 7000;
  const VISIT_MENU_TITLE = 'Previous visits';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS: Readonly<Record<string, string>> = Object.freeze({
    more: 'M9 3h2v6h6v2h-6v6H9v-6H3V9h6Z',
    stop: 'M5 5h10v10H5z',
    caretDown:
      'M10 13.7a.9.9 0 0 1-.64-.26l-4.5-4.5a.9.9 0 1 1 1.28-1.28L10 11.53l3.86-3.87a.9.9 0 1 1 1.28 1.28l-4.5 4.5a.9.9 0 0 1-.64.26Z',
    prev: 'M10 6.3a.9.9 0 0 1 .64.26l4.5 4.5a.9.9 0 0 1-1.28 1.28L10 8.47l-3.86 3.87a.9.9 0 0 1-1.28-1.28l4.5-4.5a.9.9 0 0 1 .64-.26Z',
    next: 'M10 13.7a.9.9 0 0 1-.64-.26l-4.5-4.5a.9.9 0 1 1 1.28-1.28L10 11.53l3.86-3.87a.9.9 0 1 1 1.28 1.28l-4.5 4.5a.9.9 0 0 1-.64.26Z',
    check:
      'M7.09 15.84c-.23 0-.46-.09-.64-.26L1.3 10.42a.9.9 0 0 1 0-1.27.9.9 0 0 1 1.27 0l4.52 4.52L17.5 3.26a.9.9 0 0 1 1.27 0 .9.9 0 0 1 0 1.27L7.73 15.58c-.18.18-.41.26-.64.26Z',
    clock:
      'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 1 1 0 12.4 6.2 6.2 0 0 1 0-12.4Zm-.9 2.2v4.37l2.9 1.74.93-1.54-2.03-1.22V6h-1.8Z',
    filter:
      'M3 4.8A.8.8 0 0 1 3.8 4h12.4a.8.8 0 0 1 .62 1.3l-4.62 5.66v4.64a.8.8 0 0 1-1.2.69l-2.4-1.4a.8.8 0 0 1-.4-.69v-3.24L3.18 5.3A.8.8 0 0 1 3 4.8Z',
    chevronRight:
      'M7.3 5.2a.9.9 0 0 1 1.28 0l4.5 4.5a.9.9 0 0 1 0 1.28l-4.5 4.5a.9.9 0 1 1-1.28-1.28L11.16 10.34 7.3 6.48a.9.9 0 0 1 0-1.28Z',
    arrowBack:
      'M12.7 14.8a.9.9 0 0 1-1.28 0l-4.5-4.5a.9.9 0 0 1 0-1.28l4.5-4.5a.9.9 0 1 1 1.28 1.28L8.84 9.66l3.86 3.86a.9.9 0 0 1 0 1.28Z'
  });

  function svgGlyph(doc: Document | null | undefined, name: string, size = 16) {
    const svg = (doc || document).createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 20 20',
      width: String(size),
      height: String(size),
      fill: 'currentColor',
      'aria-hidden': 'true'
    })) {
      svg.setAttribute(k, v);
    }
    const p = (doc || document).createElementNS(SVG_NS, 'path');
    p.setAttribute('d', ICONS[name] || ICONS.caretDown);
    svg.append(p);
    return svg;
  }
  // The count on a post's comments button: a small chip in the highlight's own colour, inside Reddit's button and never
  // taller than its text row. The same rules are in unread-comments.css for cards without a shadow root.
  const SHADOW_STYLE_CSS = [
    '.rt-unread-feed-badge{box-sizing:border-box;display:inline-flex;align-items:center;gap:5px;height:18px;margin-inline-start:6px;padding:0 7px;border-radius:9px;',
    'background:var(--rt-unread-chip-bg,rgba(196,136,0,.16));color:var(--rt-unread-badge-text,#855a00);',
    'font-size:11px;font-weight:700;line-height:18px;letter-spacing:.01em;font-variant-numeric:tabular-nums;white-space:nowrap;}',
    '.rt-unread-feed-badge::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;background:currentColor;}',
    '.rt-unread-feed-badge[data-compact="true"]{height:16px;margin-inline-start:4px;padding:0 5px;border-radius:8px;line-height:16px;}',
    '.rt-unread-feed-badge[data-compact="true"]::before{display:none;}'
  ].join('');
  // 1,240 reads as 1.2k: the chip keeps its size.
  const shortCount = (n: number) =>
    n < 1000
      ? String(n)
      : n < 10000
        ? Math.floor(n / 100) / 10 + 'k'
        : n < 1e6
          ? Math.floor(n / 1000) + 'k'
          : Math.floor(n / 1e6) + 'm';

  function normalizeSettings(raw: UnreadSettingsInput): UnreadSettings {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw || {});
    return {
      unreadComments: raw?.unreadComments === true,
      unreadFeedBadge: raw?.unreadFeedBadge !== false,
      unreadDimVisited: ['visited', 'accent', 'dim', 'both', 'off'].includes(raw?.unreadDimVisited!)
        ? raw!.unreadDimVisited!
        : (raw?.unreadDimVisited as unknown) === true
          ? 'dim'
          : (raw?.unreadDimVisited as unknown) === false
            ? 'off'
            : 'visited',
      unreadUnvisitedTheme: ['match', 'gold', 'amber', 'teal', 'blue'].includes(raw?.unreadUnvisitedTheme!)
        ? raw!.unreadUnvisitedTheme!
        : 'match',
      ...Object.fromEntries(
        ['unreadBadge', 'unreadMark'].flatMap((p) =>
          ['Home', 'Subreddits', 'Profiles', 'Search'].map((s) => [
            p + s,
            raw?.[p + s] ?? p + s !== 'unreadMarkProfiles'
          ])
        )
      ),
      unreadDefaultMode: ['lastVisit', '15m', '1h', '6h', '24h', 'off'].includes(raw?.unreadDefaultMode!)
        ? raw!.unreadDefaultMode!
        : 'lastVisit',
      unreadTheme: ['gold', 'amber', 'teal', 'blue'].includes(raw?.unreadTheme!) ? raw!.unreadTheme! : 'gold',
      unreadSkipOwn: raw?.unreadSkipOwn !== false,
      unreadTrackPrivate: raw?.unreadTrackPrivate === true,
      unreadRetentionDays: Model.normalizeRetentionDays(raw?.unreadRetentionDays) as RTUnreadRetentionDays,
      unreadVisitLimit: Model.normalizeVisitLimit(raw?.unreadVisitLimit)
    } as UnreadSettings;
  }

  function adoptCss(doc: Document, id: string, cssText: string | null | undefined) {
    if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
    let el: Element | null = doc.querySelector(`style[data-rt-sheet="${id}"]`);
    if (!cssText) {
      el?.remove();
      return null;
    }
    if (!el) {
      el = doc.createElement('style');
      el.setAttribute('data-rt-sheet', id);
      (doc.head || doc.documentElement).append(el);
    }
    el.textContent = cssText;
    return el;
  }

  function detectOwner(doc: Document) {
    const app = doc.querySelector('shreddit-app');
    if (app?.getAttribute('user-logged-in') === 'true') {
      const uid = app.getAttribute('logged-in-user-id') || '';
      const norm = Model.normalizeOwner(uid);
      if (norm !== 'anon') return norm;
    }
    return 'anon';
  }

  function detectSelfUsername(doc: Document) {
    const app = doc.querySelector('shreddit-app');
    const direct = app?.getAttribute('user-name') || app?.getAttribute('username') || '';
    if (direct && /^[A-Za-z0-9_-]{1,20}$/.test(direct.trim())) return direct.trim();
    const drawerLink = doc.querySelector(
      '#user-drawer-content a[href^="/user/"], reddit-header-large a[href^="/user/"][data-testid*="profile" i], shreddit-async-loader[bundlename="user_drawer"] a[href^="/user/"]'
    );
    const href = drawerLink?.getAttribute('href') || '';
    const m = /^\/user\/([A-Za-z0-9_-]{1,20})(?:\/|$)/.exec(href);
    return m ? m[1] : '';
  }

  function isPermalinkPath(pathname: string, search: string) {
    if (ErgonomicsModel?.isCommentPermalink) return ErgonomicsModel.isCommentPermalink(pathname, search);
    if (
      /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/[a-z0-9]{1,32}|[^/]+\/[a-z0-9]{1,32})\/?$/i.test(
        String(pathname || '')
      )
    )
      return true;
    try {
      return new URLSearchParams(String(search || '').replace(/^\?/, '')).has('context');
    } catch {
      return false;
    }
  }

  function directDetails(comment: Element | null | undefined) {
    if (!comment) return null;
    for (const child of comment.children || []) {
      if (child.tagName === 'DETAILS') return child as HTMLDetailsElement;
    }
    return null;
  }

  function ownCommentSlot(comment: Element) {
    const details = directDetails(comment);
    const grid = details?.querySelector(':scope > .comment-main-grid');
    if (grid) {
      for (const ch of grid.children) {
        if (ch.id === 'comment-children') continue;
        const slot = ch.matches?.('[slot="comment"]') ? ch : ch.querySelector(':scope > [slot="comment"]');
        if (slot) return slot;
      }
    }
    for (const el of PostModel?.ownElements?.(comment, '[slot="comment"], [slot="comment-body"]') ||
      comment.querySelectorAll('[slot="comment"], [slot="comment-body"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function commentMetaSlot(comment: Element) {
    const details = directDetails(comment);
    const summary = details?.querySelector(':scope > summary');
    const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
    if (inSummary) return inSummary;
    for (const el of PostModel?.ownElements?.(comment, '[slot="commentMeta"], [slot="comment-header"]') ||
      comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function isMutedNode(el: Element | null | undefined) {
    if (!el) return false;
    return el.hasAttribute('data-rt-muted-comment') || Boolean(el.closest?.('[data-rt-muted="true"]'));
  }

  function findFeedCommentAnchor(card: Element): UnreadAnchor | null {
    // Primary: live Shreddit shadow DOM comment action button (identical on Desktop & Phone Web)
    if (card.shadowRoot) {
      const btn = card.shadowRoot.querySelector(
        'a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"]'
      );
      if (btn) {
        const content = btn.querySelector('.rpl-cab--content') || btn;
        return { root: card.shadowRoot, container: content, shadow: true };
      }
    }
    // Fallback: light DOM comment link (search units, custom/archive cards, synthetic fixtures)
    const lightBtn = card.querySelector(
      'a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"], [data-rt-comments-link], a[href*="/comments/"][aria-label*="comment" i]'
    );
    if (lightBtn) {
      return { root: null, container: lightBtn, shadow: false };
    }
    return null;
  }

  function readCardPostId(card: Element) {
    const raw = card.id || card.getAttribute('id') || card.getAttribute('data-post-id') || '';
    const norm = Model.normalizePostId(raw);
    if (norm) return norm;
    const href =
      card.getAttribute('permalink') ||
      card.querySelector('a[href*="/comments/"]')?.getAttribute('href') ||
      '';
    return Model.postIdFromPath(href);
  }

  function readCardCommentCount(card: Element) {
    const attr = card.getAttribute('comment-count') ?? card.getAttribute('data-comment-count');
    if (attr != null && attr !== '') {
      const n = Number(attr);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    const numEl =
      card.shadowRoot?.querySelector('a[name="comments-action-button"] faceplate-number[number]') ||
      // Search results list votes and comments side by side: only the number that says it counts comments.
      [...card.querySelectorAll('faceplate-number[number]')].find(
        (el) =>
          /comment/i.test((el.nextSibling?.textContent || '') + (el.closest('a[href]')?.textContent || '')) ||
          (/comment/i.test(el.parentElement?.textContent || '') &&
            el.parentElement!.querySelectorAll('faceplate-number').length === 1)
      );
    if (numEl) {
      const n = Number(numEl.getAttribute('number'));
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    return null;
  }

  function ensureShadowStyle(shadowRoot: ShadowRoot | null, doc: Document | undefined) {
    if (!shadowRoot || shadowRoot.querySelector(`style[${SHADOW_STYLE_ATTR}]`)) return;
    const style = (doc || document).createElement('style');
    style.setAttribute(SHADOW_STYLE_ATTR, '1');
    style.textContent = SHADOW_STYLE_CSS;
    shadowRoot.append(style);
  }

  function defaultSend(message: RTThreadVisitsMessage): Promise<RTThreadVisitsReply | undefined> {
    // After an extension update the page keeps this script without its runtime, and sending throws.
    const refused = (error: { message?: string } | undefined) => ({
      ok: false,
      contextInvalidated: /extension context invalidated/i.test(error?.message || '')
    });
    try {
      if (!globalThis.chrome?.runtime?.id) return Promise.resolve({ ok: false, contextInvalidated: true });
      return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-thread-visits', ...message })).catch(
        refused
      );
    } catch (error) {
      return Promise.resolve(refused(error as { message?: string }));
    }
  }

  class Controller {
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
        ? Model.buildHighlightCss(this.settings.unreadTheme, this.settings.unreadUnvisitedTheme)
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
      const postId = Model.postIdFromPath(this.win.location?.pathname || '');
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
              if (!Model.postIdFromPath(this.win.location?.pathname || '')) {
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
      if (this.activePostId && !Model.postIdFromPath(this.win.location?.pathname || '')) {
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
        if (this.activePostId && Model.postIdFromPath(this.win.location?.pathname || '')) {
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
      if (this.entryCache.size > MAX_ENTRY_CACHE)
        this.entryCache.delete(this.entryCache.keys().next().value!);
    }

    // --- Feed "(N new)" Badge Engine ---

    // Where the cards on screen are. While Reddit still shows the old page for a new address, they are where they were.
    surface() {
      if (
        !this.shownSurface ||
        !globalThis.RTPageArrival?.leaving((this.arrivalAgain ||= () => this.scheduleScan()))
      ) {
        this.shownSurface = PostModel?.surfaceOf
          ? PostModel.surfaceOf(this.win.location?.pathname || '/')
          : 'home';
      }
      return this.shownSurface;
    }

    surfaceOn(prefix: string) {
      return PostModel?.surfaceOn ? PostModel.surfaceOn(this.settings, prefix, this.surface()) : true;
    }

    feedStyle() {
      const style = this.settings.unreadDimVisited || 'off';
      return style !== 'off' && this.surfaceOn('unreadMark') ? style : 'off';
    }

    badgesOn() {
      return this.settings.unreadFeedBadge && this.surfaceOn('unreadBadge');
    }

    // The post page's own post. Reddit changes the address before it replaces the page (F1), so on the way to another page
    // it is still on screen and the address no longer names it.
    isOpenPost(card: Element, postId: string) {
      if (card.getAttribute('view-context') === 'CommentsPage') return true;
      return (
        (postId === this.activePostId ||
          postId === Model.postIdFromPath(this.win.location?.pathname || '')) &&
        !card.closest('shreddit-feed')
      );
    }

    rememberFeedCard(id: string, card: Element) {
      const previous = this.feedCardRefs.get(card);
      let refs = this.feedCardsById.get(id);
      if (previous?.id === id && refs?.has(previous.ref)) return;
      if (previous) this.feedCardsById.get(previous.id)?.delete(previous.ref);
      if (!refs) {
        refs = new Set();
        this.feedCardsById.set(id, refs);
        if (this.feedCardsById.size > MAX_ENTRY_CACHE)
          this.feedCardsById.delete(this.feedCardsById.keys().next().value!);
      }
      const ref = new WeakRef(card);
      this.feedCardRefs.set(card, { id, ref });
      refs.add(ref);
      // Usually one card per post. Allow duplicate feed/search appearances with a fixed bound.
      while (refs.size > 8) refs.delete(refs.values().next().value!);
    }

    feedCardsFor(ids: Iterable<string>) {
      const cards = new Set<Element>();
      for (const id of ids) {
        const refs = this.feedCardsById.get(id);
        if (!refs) continue;
        for (const ref of refs) {
          const card = ref.deref();
          if (!card?.isConnected || readCardPostId(card) !== id) refs.delete(ref);
          else cards.add(card);
        }
        if (!refs.size) this.feedCardsById.delete(id);
      }
      return cards;
    }

    scanFeedCards(only?: Iterable<Element>) {
      if (this.dead || !this.settings.unreadComments) return;
      const feedStyle = this.feedStyle(),
        badges = this.badgesOn();
      if (!badges && feedStyle === 'off') {
        // Off here. A container Reddit reuses, or a choice just changed, may still carry marks.
        for (const card of only || this.doc.querySelectorAll(CARDS)) {
          this.removeFeedBadge(card);
          this.unmarkCard(card);
        }
        return;
      }
      const cards = only || this.doc.querySelectorAll(CARDS);
      let needLookup = false;

      for (const card of cards) {
        if (!card.isConnected) continue;
        const postId = readCardPostId(card);
        if (!postId) continue;
        this.rememberFeedCard(postId, card);

        // Never count, dim or accent the post you are reading.
        if (this.isOpenPost(card, postId)) {
          this.removeFeedBadge(card);
          this.unmarkCard(card);
          continue;
        }

        if (isMutedNode(card)) {
          this.removeFeedBadge(card);
          this.unmarkCard(card);
          continue;
        }

        if (this.entryCache.has(postId)) {
          this.renderFeedBadge(card, postId, this.entryCache.get(postId));
        } else {
          this.pendingLookupIds.add(postId);
          needLookup = true;
        }
      }

      if (needLookup) this.scheduleLookupFlush();
    }

    scheduleLookupFlush() {
      if (this.lookupTimer || this.dead) return;
      const wait = Math.max(35, this.retryAt - Date.now());
      this.lookupTimer = this.win.setTimeout(() => {
        this.lookupTimer = 0;
        this.flushLookups();
      }, wait);
    }

    async flushLookups() {
      if (
        this.dead ||
        !this.settings.unreadComments ||
        !this.settingsConfirmed ||
        !this.pendingLookupIds.size
      )
        return;
      const owner = this.owner;
      const batch = [...this.pendingLookupIds].slice(0, 200);
      for (const id of batch) this.pendingLookupIds.delete(id);
      if (this.pendingLookupIds.size) this.scheduleLookupFlush();

      const res = await this.send({ action: 'lookup-batch', owner, postIds: batch });
      if (this.dead || !this.settings.unreadComments || owner !== this.owner) return;
      // Refused or unavailable: asked again later, not on every change to the page.
      if (!res?.ok) {
        this.retryAt = Date.now() + RETRY_MS;
        return;
      }

      const historyChanged = this.noHistory !== (res.incognitoSkipped === true);
      this.noHistory = res.incognitoSkipped === true;
      const entries = res.entries || {};
      for (const id of batch) this.rememberEntry(id, entries[id] || null);
      this.scanFeedCards(historyChanged ? undefined : this.feedCardsFor(batch));
    }

    renderFeedBadge(card: Element, postId: string, entry: RTThreadVisitEntry | null | undefined) {
      if (this.isOpenPost(card, postId)) return;
      const feedStyle = this.feedStyle();
      const visited = Boolean(
        entry && (entry.lastVisit > 0 || (Array.isArray(entry.visits) && entry.visits.length > 0))
      );
      const accentVisited = feedStyle === 'visited' && visited;
      const dimVisited = (feedStyle === 'dim' || feedStyle === 'both') && visited;
      const accentUnvisited = (feedStyle === 'accent' || feedStyle === 'both') && !visited && !this.noHistory;

      if (dimVisited) {
        if (card.getAttribute('data-rt-visited-post') !== 'true')
          card.setAttribute('data-rt-visited-post', 'true');
      } else if (card.hasAttribute('data-rt-visited-post')) {
        card.removeAttribute('data-rt-visited-post');
      }

      if (accentVisited) {
        if (card.getAttribute('data-rt-visited-accent') !== 'true')
          card.setAttribute('data-rt-visited-accent', 'true');
      } else if (card.hasAttribute('data-rt-visited-accent')) {
        card.removeAttribute('data-rt-visited-accent');
      }

      if (accentUnvisited) {
        if (card.getAttribute('data-rt-unvisited-post') !== 'true')
          card.setAttribute('data-rt-unvisited-post', 'true');
      } else if (card.hasAttribute('data-rt-unvisited-post')) {
        card.removeAttribute('data-rt-unvisited-post');
      }

      if (!this.badgesOn()) {
        this.removeFeedBadge(card);
        return;
      }

      const currentCount = readCardCommentCount(card);
      const delta = Model.computeNewCount(entry, currentCount);
      if (delta <= 0) {
        this.removeFeedBadge(card);
        return;
      }

      const anchor = findFeedCommentAnchor(card);
      if (!anchor) {
        // <shreddit-post> may still be upgrading its shadowRoot; schedule a bounded retry.
        if (card.tagName === 'SHREDDIT-POST') {
          const tries = this.shadowRetryCounts.get(card) || 0;
          if (tries < 4) {
            this.shadowRetryCounts.set(card, tries + 1);
            const delay = tries === 0 ? 120 : tries === 1 ? 300 : 650;
            const t = this.win.setTimeout(() => {
              this.retryTimers.delete(t);
              if (
                !this.dead &&
                this.settings.unreadComments &&
                this.settings.unreadFeedBadge &&
                card.isConnected
              ) {
                this.renderFeedBadge(card, postId, this.entryCache.get(postId) || entry);
              }
            }, delay);
            this.retryTimers.add(t);
          }
        }
        return;
      }

      if (anchor.shadow) ensureShadowStyle(anchor.root, this.doc);
      const compact = (this.win.innerWidth || 1024) <= 520;
      const label = compact ? `+${shortCount(delta)}` : `${shortCount(delta)} new`;
      let badge: HTMLElement | null | undefined = this.badges.get(card);
      if (badge && badge.parentNode !== anchor.container) {
        badge.remove();
        badge = null;
      }
      if (!badge) {
        badge = this.doc.createElement('span');
        badge.className = 'rt-unread-feed-badge';
        badge.setAttribute('data-rt-unread-badge', 'true');
        anchor.container.append(badge);
        this.badges.set(card, badge);
      }
      if (badge.textContent !== label) {
        badge.dataset.compact = compact ? 'true' : 'false';
        badge.setAttribute(
          'aria-label',
          `${delta} new comment${delta === 1 ? '' : 's'} since your last visit`
        );
        badge.title = `${delta.toLocaleString()} new comment${delta === 1 ? '' : 's'} since your last visit`;
        badge.textContent = label;
      }
    }

    removeFeedBadge(card: Element) {
      const badge = this.badges.get(card);
      if (!badge) return;
      badge.remove();
      this.badges.delete(card);
    }

    unmarkCard(card: Element) {
      for (const name of CARD_MARKS) if (card.hasAttribute(name)) card.removeAttribute(name);
    }

    clearCardMarks() {
      for (const card of this.doc.querySelectorAll(CARD_MARKS.map((name) => `[${name}]`).join(',')))
        this.unmarkCard(card);
    }

    clearAllFeedBadges({ keepVisited = false }: { keepVisited?: boolean } = {}) {
      for (const card of this.doc.querySelectorAll(CARDS)) {
        this.removeFeedBadge(card);
        card.shadowRoot?.querySelectorAll(`style[${SHADOW_STYLE_ATTR}]`).forEach((el) => el.remove());
        if (!keepVisited) {
          this.unmarkCard(card);
        }
      }
    }

    // --- In-Thread Unread Bar & Comment Highlighter ---

    findActivePostElement(postId: string) {
      if (!postId) return null;
      const usable = (el: Element | null | undefined) =>
        el?.isConnected && Model.normalizePostId(el.id) === postId && !el.closest('shreddit-feed');
      if (usable(this.postEl)) return this.postEl;
      // Crucial transition guard: ignore stale feed cards inside <shreddit-feed> during the ~636ms Feed->Post SPA swap!
      for (const el of this.doc.querySelectorAll(`shreddit-post[id="${postId}" i]`)) {
        if (usable(el)) return (this.postEl = el);
      }
      this.postEl = null;
      return null;
    }

    readStoredUiMap() {
      try {
        const raw = this.win.sessionStorage?.getItem?.(THREAD_UI_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    loadThreadUiState(owner: string, postId: string): UnreadUiState | null {
      const key = `${owner}|${postId}`;
      const mem = this.threadUiState.get(key);
      if (mem) return mem;
      const all = this.readStoredUiMap();
      const rec = all[key];
      if (!rec || typeof rec !== 'object') return null;
      const validMode = ['visit', 'preset', 'off'].includes(rec.mode) ? rec.mode : '';
      if (!validMode) return null;
      const clean = {
        mode: validMode,
        presetId: typeof rec.presetId === 'string' ? rec.presetId : '',
        cutoffMs:
          Number.isFinite(Number(rec.cutoffMs)) && Number(rec.cutoffMs) > 0 ? Number(rec.cutoffMs) : 0,
        onlyNew: rec.onlyNew === true,
        manualCutoff: rec.manualCutoff === true || (rec.manualCutoff === undefined && rec.onlyNew === true),
        updatedAt: Number.isFinite(Number(rec.updatedAt)) ? Number(rec.updatedAt) : 0
      };
      this.threadUiState.set(key, clean);
      return clean;
    }

    saveThreadUiState(session: UnreadSession | null | undefined) {
      if (!session?.postId || !session?.owner) return;
      const key = `${session.owner}|${session.postId}`;
      const rec = {
        mode: ['visit', 'preset', 'off'].includes(session.mode) ? session.mode : 'off',
        presetId: typeof session.presetId === 'string' ? session.presetId : '',
        cutoffMs:
          Number.isFinite(Number(session.cutoffMs)) && Number(session.cutoffMs) > 0
            ? Number(session.cutoffMs)
            : 0,
        onlyNew: session.onlyNew === true,
        manualCutoff: session.manualCutoff === true,
        updatedAt: Date.now()
      };
      this.threadUiState.set(key, rec);
      if (this.threadUiState.size > MAX_THREAD_UI_ENTRIES) {
        const oldestKey = this.threadUiState.keys().next().value;
        if (oldestKey) this.threadUiState.delete(oldestKey);
      }
      try {
        const all = this.readStoredUiMap();
        all[key] = rec;
        const keys = Object.keys(all);
        if (keys.length > MAX_THREAD_UI_ENTRIES) {
          keys.sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0));
          for (let i = 0; i < keys.length - MAX_THREAD_UI_ENTRIES; i++) delete all[keys[i]];
        }
        this.win.sessionStorage?.setItem?.(THREAD_UI_KEY, JSON.stringify(all));
      } catch {}
    }

    clearThreadUiStates(owner?: string) {
      for (const key of [...this.threadUiState.keys()])
        if (!owner || key.startsWith(owner + '|')) this.threadUiState.delete(key);
      try {
        if (!owner) {
          this.win.sessionStorage?.removeItem?.(THREAD_UI_KEY);
          return;
        }
        const all = this.readStoredUiMap();
        for (const key of Object.keys(all)) if (key.startsWith(owner + '|')) delete all[key];
        this.win.sessionStorage?.setItem?.(THREAD_UI_KEY, JSON.stringify(all));
      } catch {}
    }

    clearHydrationRetries() {
      for (const t of this.hydrationTimers) clearTimeout(t);
      this.hydrationTimers.clear();
    }

    scheduleHydrationRetries() {
      this.clearHydrationRetries();
      const myGen = this.routeGen;
      for (const delay of [200, 650, 1500, 3000]) {
        const t = this.win.setTimeout(() => {
          this.hydrationTimers.delete(t);
          if (this.dead || this.routeGen !== myGen || !this.settings.unreadComments || !this.activePostId)
            return;
          this.ensureThreadSession();
          this.mountOrUpdateBar();
          this.applyThreadHighlights();
        }, delay);
        this.hydrationTimers.add(t);
      }
    }

    hydrateSavedSessionSync(owner: string, postId: string) {
      if (this.session && this.session.postId === postId && this.session.owner === owner) return;
      const saved = this.loadThreadUiState(owner, postId);
      if (!saved?.manualCutoff && !saved?.onlyNew) return;
      const age = Date.now() - saved.updatedAt;
      if (age > (this.traversed ? RESUME_BACK_MS : RESUME_MS)) return;
      let mode: UnreadCutoffMode = 'off';
      let presetId = '';
      let cutoffMs = 0;
      let onlyNew = false;
      if (saved.mode === 'preset' && saved.presetId) {
        const preset = Model.RELATIVE_PRESETS.find((p) => p.id === saved.presetId);
        if (preset) {
          mode = 'preset';
          presetId = preset.id;
          // A window that ends now: an old one is measured again, a reload or Back keeps exactly what was shown.
          cutoffMs = saved.cutoffMs > 0 && age <= RESUME_MS ? saved.cutoffMs : Date.now() - preset.ms;
          onlyNew = saved.onlyNew;
        }
      } else if (saved.mode === 'visit' && saved.cutoffMs > 0) {
        mode = 'visit';
        cutoffMs = saved.cutoffMs;
        onlyNew = saved.onlyNew;
      } else if (saved.mode === 'off') {
        mode = 'off';
      } else {
        return;
      }
      const cached = this.entryCache.get(postId) || null;
      const cachedVisits = Array.isArray(cached?.visits) ? [...cached.visits] : [];
      this.session = {
        postId,
        owner,
        previousVisit: cached?.lastVisit || 0,
        previousCount: cached ? cached.count : null,
        previousVisits: cachedVisits,
        entry: cached,
        incognitoSkipped: false,
        mode,
        presetId,
        cutoffMs,
        onlyNew,
        manualCutoff: saved.manualCutoff
      };
      if (onlyNew && mode !== 'off' && cutoffMs > 0) {
        this.doc.documentElement?.setAttribute('data-rt-unread-only-new', 'true');
      }
    }

    ensureThreadSession() {
      const postId = this.activePostId;
      if (!postId || this.dead || !this.settings.unreadComments || !this.settingsConfirmed) return;
      const owner = this.owner;
      // Restore saved cutoff + "New only" synchronously (0ms, before IPC) to prevent any unfiltered flash!
      this.hydrateSavedSessionSync(owner, postId);

      const visitKey = `${owner}|${postId}`;
      if (this.visitRequestedFor === visitKey || this.visitDisabled || Date.now() < this.retryAt) return;
      // A tab opened in the background, or a page loaded ahead of time, has not been visited until it is seen.
      if (this.doc.hidden || (this.doc as Document & { prerendering?: boolean }).prerendering) return;

      const postEl = this.findActivePostElement(postId);
      // Wait until the actual post page's <shreddit-post> (not a stale feed card) is mounted!
      if (!postEl) return;

      const count = readCardCommentCount(postEl);
      const permalink = isPermalinkPath(this.win.location?.pathname || '', this.win.location?.search || '');
      this.visitRequestedFor = visitKey;
      const myGen = this.routeGen;

      this.send({
        action: 'visit',
        owner,
        postId,
        count,
        isPermalink: permalink
      }).then((res) => {
        // Stale transition guard: if user already navigated away or disabled feature, discard!
        if (
          this.dead ||
          this.routeGen !== myGen ||
          !this.settings.unreadComments ||
          this.activePostId !== postId ||
          this.owner !== owner
        )
          return;
        if (res?.disabled) {
          this.visitRequestedFor = '';
          this.visitDisabled = true;
          this.visitRetryTimer = this.win.setTimeout(() => {
            this.visitRetryTimer = 0;
            this.visitDisabled = false;
            if (this.routeGen === myGen) this.scheduleScan();
          }, RETRY_MS);
          return;
        }
        if (!res?.ok) {
          if (this.visitRequestedFor === visitKey) this.visitRequestedFor = '';
          this.retryAt = Date.now() + RETRY_MS;
          return;
        }

        if (res.entry) this.rememberEntry(postId, res.entry);
        const previousVisit = Number(res.previousVisit || 0);
        const previousCount = res.previousCount != null ? Number(res.previousCount) : null;
        const previousVisits = Array.isArray(res.previousVisits)
          ? res.previousVisits.filter((v) => Number.isFinite(v) && v > 0)
          : [];

        // Deleted meanwhile (popup, Data): what this tab still remembered is no longer a visit.
        if (this.session?.mode === 'visit' && !previousVisits.length && !res.incognitoSkipped)
          this.session = null;

        if (this.session && this.session.postId === postId && this.session.owner === owner) {
          // The selected cutoff belongs to the tab. The menu comes from the ledger.
          if (this.session.mode === 'visit' && !this.session.manualCutoff && previousVisit > 0)
            this.session.cutoffMs = previousVisit;
          this.session.previousVisit = previousVisit;
          this.session.previousCount = previousCount;
          this.session.previousVisits = previousVisits;
          this.session.entry = res.entry || null;
          this.session.incognitoSkipped = res.incognitoSkipped === true;
          this.mountOrUpdateBar();
          this.applyThreadHighlights();
          return;
        }

        const defaultMode = this.settings.unreadDefaultMode || 'lastVisit';
        let mode: UnreadCutoffMode = 'off';
        let presetId = '';
        let cutoffMs = 0;

        if (defaultMode === 'off') {
          mode = 'off';
        } else if (previousVisit > 0) {
          mode = 'visit';
          cutoffMs = previousVisit;
        } else if (defaultMode !== 'lastVisit') {
          const preset = Model.RELATIVE_PRESETS.find((p) => p.id === defaultMode);
          if (preset) {
            mode = 'preset';
            presetId = preset.id;
            cutoffMs = Date.now() - preset.ms;
          }
        }

        this.session = {
          postId,
          owner,
          previousVisit,
          previousCount,
          previousVisits,
          entry: res.entry || null,
          incognitoSkipped: res.incognitoSkipped === true,
          mode,
          presetId,
          cutoffMs,
          onlyNew: false
        };
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      });
    }

    buildBar() {
      const bar = this.doc.createElement('div');
      bar.className = 'rt-unread-bar';
      bar.setAttribute('data-rt-ui', 'unread-bar');
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', 'New comments');

      const trigger = this.doc.createElement('button');
      trigger.type = 'button';
      trigger.id = 'rt-unread-cutoff-trigger';
      trigger.className = 'rt-unread-trigger';
      trigger.setAttribute('aria-haspopup', 'menu');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-label', 'Highlight new comments');
      const dot = this.doc.createElement('span');
      dot.className = 'rt-unread-bar-dot';
      dot.setAttribute('aria-hidden', 'true');
      const triggerText = this.doc.createElement('span');
      triggerText.id = 'rt-unread-cutoff-value';
      triggerText.className = 'rt-unread-trigger-text';
      triggerText.textContent = 'Highlight new';
      // Phones show the count here, in place of the sentence and the separate count.
      const triggerShort = this.doc.createElement('span');
      triggerShort.className = 'rt-unread-trigger-short';
      triggerShort.textContent = 'New';
      trigger.append(dot, triggerText, triggerShort, svgGlyph(this.doc, 'caretDown', 16));
      trigger.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.menuPopup) this.closeCutoffMenu();
        else this.openCutoffMenu();
      });
      trigger.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (!this.menuPopup) this.openCutoffMenu();
        }
      });

      const countPill = this.doc.createElement('span');
      countPill.className = 'rt-unread-count';
      countPill.setAttribute('aria-live', 'polite');

      const actions = this.doc.createElement('div');
      actions.className = 'rt-unread-actions';

      const stepper = this.doc.createElement('div');
      stepper.className = 'rt-unread-stepper';
      stepper.setAttribute('role', 'group');
      stepper.setAttribute('aria-label', 'Jump between new comments');

      const prevBtn = this.doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'rt-unread-btn';
      prevBtn.setAttribute('data-rt-unread-action', 'prev');
      prevBtn.setAttribute('aria-label', 'Previous new comment');
      prevBtn.title = 'Previous new comment';
      prevBtn.append(svgGlyph(this.doc, 'prev', 16));
      prevBtn.addEventListener('click', () => this.stepNewComment(-1));

      const nextBtn = this.doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'rt-unread-btn';
      nextBtn.setAttribute('data-rt-unread-action', 'next');
      nextBtn.setAttribute('aria-label', 'Next new comment');
      nextBtn.title = 'Next new comment';
      nextBtn.append(svgGlyph(this.doc, 'next', 16));
      nextBtn.addEventListener('click', () => this.stepNewComment(1));

      stepper.append(prevBtn, nextBtn);

      const onlyNewBtn = this.doc.createElement('button');
      onlyNewBtn.type = 'button';
      onlyNewBtn.className = 'rt-unread-btn rt-unread-filter-btn';
      onlyNewBtn.setAttribute('data-rt-unread-action', 'only-new');
      onlyNewBtn.setAttribute('aria-pressed', 'false');
      onlyNewBtn.title = 'Show only new comments and their parent context';
      onlyNewBtn.setAttribute('aria-label', 'New only');
      const onlyNewText = this.doc.createElement('span');
      onlyNewText.className = 'rt-unread-btn-text';
      onlyNewText.textContent = 'New';
      const onlyNewRest = this.doc.createElement('span');
      onlyNewRest.className = 'rt-unread-btn-rest';
      onlyNewRest.textContent = ' only';
      onlyNewText.append(onlyNewRest);
      onlyNewBtn.append(svgGlyph(this.doc, 'filter', 14), onlyNewText);
      onlyNewBtn.addEventListener('click', () => this.toggleOnlyNew());

      const markBtn = this.doc.createElement('button');
      markBtn.type = 'button';
      markBtn.className = 'rt-unread-btn';
      markBtn.setAttribute('data-rt-unread-action', 'mark-read');
      markBtn.title = 'Mark all current comments as read';
      markBtn.append(svgGlyph(this.doc, 'check', 14), this.doc.createTextNode('Mark read'));
      markBtn.addEventListener('click', () => this.handleMarkRead());

      const searchBtn = this.doc.createElement('button');
      searchBtn.type = 'button';
      searchBtn.className = 'rt-unread-btn rt-unread-search-btn';
      searchBtn.hidden = true;
      const searchIcon = svgGlyph(this.doc, 'more', 14);
      const searchText = this.doc.createElement('span');
      searchBtn.append(searchIcon, searchText);
      searchBtn.addEventListener('click', () => {
        if (this.search?.timer) this.endSearch();
        else this.startSearch();
      });
      actions.append(onlyNewBtn, searchBtn, stepper, markBtn);
      bar.append(trigger, countPill, actions);

      this.bar = bar;
      this.barParts = {
        trigger,
        triggerText,
        triggerShort,
        countPill,
        actions,
        onlyNewBtn,
        stepper,
        prevBtn,
        nextBtn,
        markBtn,
        searchBtn,
        searchIcon,
        searchText
      };
      return bar;
    }

    buildCutoffOptions(): UnreadCutoffOptions {
      if (!this.session) {
        return {
          latestVisit: null!,
          earlierVisits: [],
          presets: [],
          offItem: { value: 'off', label: 'Off', shortLabel: 'Highlight new' },
          currentVal: 'off',
          currentLabel: 'Highlight new',
          timeSummary: ''
        };
      }
      const s = this.session;
      const now = Date.now();
      const currentVal =
        s.mode === 'visit' ? 'visit:' + s.cutoffMs : s.mode === 'preset' ? 'preset:' + s.presetId : 'off';

      const uniqueVisits = [...new Set([...s.previousVisits, s.previousVisit])]
        .filter((ts) => ts > 0)
        .sort((a, b) => b - a)
        .slice(0, this.settings.unreadVisitLimit);

      const toVisitItem = (ts: number, index: number): UnreadCutoffItem => {
        const isLatest = index === 0;
        const shortRel = Model.formatShortDuration(ts, now);
        return {
          value: 'visit:' + ts,
          label: isLatest ? 'Last visit' : `${index + 1} visits ago`,
          timestamp: ts,
          shortLabel: isLatest ? `New since last visit (${shortRel})` : `New since ${index + 1} visits ago`
        };
      };

      const latestVisit: UnreadCutoffItem = uniqueVisits.length
        ? toVisitItem(uniqueVisits[0], 0)
        : {
            value: 'visit:none',
            disabled: true,
            label: VISIT_MENU_TITLE,
            hint: s.incognitoSkipped
              ? 'Visit history is paused in private tabs.'
              : 'This visit will appear here when you return.',
            shortLabel: 'Highlight new'
          };

      const earlierVisits = uniqueVisits.slice(1).map((ts, index) => toVisitItem(ts, index + 1));
      const presets: UnreadCutoffItem[] = Model.RELATIVE_PRESETS.map((preset) => ({
        value: 'preset:' + preset.id,
        label: preset.label,
        tail: preset.id,
        shortLabel: `New in ${preset.label.toLowerCase()}`
      }));
      const offItem: UnreadCutoffItem = {
        value: 'off',
        label: s.incognitoSkipped ? 'Off (private tab)' : 'Off',
        shortLabel: s.incognitoSkipped ? 'Highlight new (private)' : 'Highlight new'
      };

      const allItems = [latestVisit, ...presets, ...earlierVisits, offItem];
      const activeHit = allItems.find((it) => !it.disabled && it.value === currentVal);
      const currentLabel =
        activeHit?.shortLabel ||
        (s.mode === 'visit' && s.cutoffMs > 0
          ? `New since ${Model.formatShortDuration(s.cutoffMs, now)}`
          : offItem.shortLabel);
      const subHit = presets.find((it) => it.value === currentVal);
      const timeSummary = subHit ? subHit.label : '';

      return {
        latestVisit,
        visitItems: latestVisit.disabled ? [] : [latestVisit, ...earlierVisits],
        presets,
        offItem,
        currentVal,
        currentLabel,
        timeSummary
      };
    }

    closeCutoffMenu(restoreFocus = false) {
      const popup = this.menuPopup;
      if (!popup) return;
      this.menuPopup = null;
      if (this.barParts?.trigger) this.barParts.trigger.setAttribute('aria-expanded', 'false');
      if (popup.sheet) {
        popup.sheet.close();
        return;
      }
      if (popup.outside) this.doc.removeEventListener('pointerdown', popup.outside, true);
      if (popup.onKey) this.doc.removeEventListener('keydown', popup.onKey, true);
      if (popup.place) {
        this.win.removeEventListener('resize', popup.place);
        this.win.removeEventListener('scroll', popup.place, true);
      }
      popup.el?.remove();
      if (restoreFocus && this.barParts?.trigger?.isConnected) {
        this.barParts.trigger.focus({ preventScroll: true });
      }
    }

    openCutoffMenu() {
      if (!this.barParts?.trigger || !this.session) return;
      this.closeCutoffMenu(false);
      const { trigger } = this.barParts;
      const { latestVisit, visitItems, presets, offItem, currentVal, timeSummary } =
        this.buildCutoffOptions();
      const visitFormat = latestVisit.disabled
        ? null
        : new Intl.DateTimeFormat(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit'
          });
      const lastVisitSummary = visitFormat ? `Last visit · ${visitFormat.format(latestVisit.timestamp)}` : '';
      const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
      const isPhone = Boolean(
        Sheet &&
          (this.win.matchMedia?.('(max-width: 767.98px)')?.matches || (this.win.innerWidth || 1024) <= 767)
      );

      const makeInfoRow = (item: UnreadCutoffItem, iconSize = 18) => {
        const info = this.doc.createElement('div');
        info.className = 'rt-unread-menu-info';
        info.setAttribute('role', 'presentation');
        info.setAttribute('aria-disabled', 'true');
        const copy = this.doc.createElement('span');
        copy.className = 'rt-unread-menu-info-copy';
        const t = this.doc.createElement('span');
        t.className = 'rt-unread-menu-info-title';
        t.textContent = item.label;
        const h = this.doc.createElement('span');
        h.className = 'rt-unread-menu-info-hint';
        h.textContent = item.hint || '';
        copy.append(t, h);
        info.append(svgGlyph(this.doc, 'clock', iconSize), copy);
        return info;
      };

      if (isPhone && Sheet) {
        trigger.setAttribute('aria-expanded', 'true');
        const buildSubmenu = (items: UnreadCutoffItem[]) => (_body: HTMLElement, ui: RTFeedSheetUi) => {
          for (const item of items)
            ui.row({
              label: item.label,
              subtitle: item.timestamp ? visitFormat!.format(item.timestamp) : '',
              selected: item.value === currentVal,
              onSelect: () => this.onSelectCutoff(item.value)
            });
        };
        const addSubmenu = (ui: RTFeedSheetUi, title: string, subtitle: string, items: UnreadCutoffItem[]) =>
          ui.row({
            label: title,
            subtitle,
            icon: svgGlyph(this.doc, 'clock', 20),
            chevron: true,
            keepOpen: true,
            onSelect: () => {
              ui.push({ title, build: buildSubmenu(items) });
              return { stay: true };
            }
          });

        const sheet = Sheet.open({
          title: 'Highlight new comments',
          className: 'rt-unread-sheet',
          returnFocus: trigger,
          build: (sheetBody, ui) => {
            if (latestVisit.disabled) sheetBody.append(makeInfoRow(latestVisit, 20));
            else addSubmenu(ui, VISIT_MENU_TITLE, lastVisitSummary, visitItems!);
            addSubmenu(ui, 'Time window', timeSummary || 'Recent', presets);
            ui.divider();
            ui.row({
              label: offItem.label,
              icon: null,
              selected: offItem.value === currentVal,
              onSelect: () => this.onSelectCutoff(offItem.value)
            });
            if (
              this.session &&
              this.session.mode !== 'off' &&
              this.session.cutoffMs > 0 &&
              !this.session.incognitoSkipped
            ) {
              ui.divider();
              ui.row({
                label: 'Mark all as read',
                icon: svgGlyph(this.doc, 'check', 20),
                onSelect: () => {
                  this.handleMarkRead();
                }
              });
            }
          },
          onClose: () => {
            trigger.setAttribute('aria-expanded', 'false');
            if (this.menuPopup?.sheet === sheet) this.menuPopup = null;
          }
        });
        this.menuPopup = { sheet };
        return;
      }

      // Desktop unified filter-style drill-down menu (.rt-inline-menu.rt-community-feed-menu)
      const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
      const menu = this.doc.createElement('div');
      menu.className = 'rt-inline-menu rt-community-feed-menu rt-unread-popover';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('data-rt-ui', 'unread-menu');
      menu.setAttribute('data-rt-feed-options', '');
      menu.setAttribute('aria-label', 'Highlight new comments');

      const glyph = (name: string, size = 16) =>
        F?.svgIcon
          ? F.svgIcon(name, size)
          : svgGlyph(
              this.doc,
              name === 'checkmark'
                ? 'check'
                : name === 'chevron-right'
                  ? 'chevronRight'
                  : name === 'arrow-back'
                    ? 'arrowBack'
                    : 'clock',
              size
            );
      const navCtx = F?.plainContext
        ? F.plainContext((name: string) => glyph(name, 16), { role: 'menuitem' })
        : null;
      const radioCtx = F?.plainContext
        ? F.plainContext((name: string) => glyph(name, 16), { role: 'menuitemradio' })
        : null;

      const makeSection = (text: string) => {
        if (F?.sectionLabel) return F.sectionLabel(text);
        const h = this.doc.createElement('div');
        h.className = 'rt-menu-section';
        h.setAttribute('role', 'presentation');
        h.textContent = text;
        return h;
      };

      const makeSubHead = (titleText: string, onBack: () => void) => {
        if (F?.submenuHeader) return F.submenuHeader(titleText, onBack);
        const head = this.doc.createElement('div');
        head.className = 'rt-sub-head';
        const backBtn = this.doc.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'rt-sub-back';
        backBtn.setAttribute('aria-label', 'Back');
        backBtn.append(svgGlyph(this.doc, 'arrowBack', 16));
        backBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          onBack();
        });
        const title = this.doc.createElement('span');
        title.className = 'rt-sub-title';
        title.textContent = titleText;
        head.append(backBtn, title);
        return { head, back: backBtn };
      };

      const makeRadioRow = (item: UnreadCutoffItem) => {
        const checked = item.value === currentVal;
        const choose = () => {
          this.closeCutoffMenu(true);
          this.onSelectCutoff(item.value);
        };
        if (radioCtx && F?.menuOption) {
          return F.menuOption(radioCtx, {
            label: item.label,
            icon: false,
            checked,
            value: item.value,
            slot: true,
            onSelect: choose
          });
        }
        const row = this.doc.createElement('button');
        row.type = 'button';
        row.className = 'rt-menu-row';
        row.setAttribute('role', 'menuitemradio');
        row.setAttribute('aria-checked', String(checked));
        row.dataset.rtOption = item.value;
        row.tabIndex = -1;
        row.textContent = item.label;
        row.addEventListener('click', choose);
        return row;
      };

      const addVisitTime = (row: HTMLElement, timestamp: number, text: string) => {
        const caption = row.querySelector('.rt-menu-caption') || row;
        const copy = this.doc.createElement('span');
        copy.className = 'rt-unread-visit-copy';
        const time = this.doc.createElement('time');
        time.className = 'rt-unread-visit-time';
        time.dateTime = new Date(timestamp).toISOString();
        time.textContent = text;
        copy.append(caption.lastChild!, time);
        caption.append(copy);
        row.classList.add('rt-unread-visit-row');
        if (row.hasAttribute('aria-label')) row.setAttribute('aria-description', text);
      };

      let submenu = '';
      const place = () => {
        if (!trigger.isConnected) {
          this.closeCutoffMenu(false);
          return;
        }
        const a = trigger.getBoundingClientRect();
        const vw = this.win.innerWidth || 1024;
        const vh = this.win.innerHeight || 768;
        const width = Math.min(272, vw - 16);
        menu.style.width = width + 'px';
        const h = Math.min(menu.getBoundingClientRect().height || 220, vh - 24);
        const left = Math.max(8, Math.min(a.left, vw - width - 8));
        const below = a.bottom + 4;
        const top = below + h <= vh - 8 ? below : Math.max(8, a.top - h - 4);
        menu.style.left = Math.round(left) + 'px';
        menu.style.top = Math.round(top) + 'px';
      };

      const pages: Record<string, { title: string; items: UnreadCutoffItem[] }> = {
        time: { title: 'Time window', items: presets },
        visits: { title: VISIT_MENU_TITLE, items: visitItems! }
      };
      const focusRow = (row: HTMLElement) => {
        row.focus({ preventScroll: true });
        const body = row.closest<HTMLElement>('.rt-community-menu-body');
        if (!body) return;
        const viewport = body.getBoundingClientRect(),
          bounds = row.getBoundingClientRect();
        if (bounds.top < viewport.top) body.scrollTop += bounds.top - viewport.top;
        else if (bounds.bottom > viewport.bottom) body.scrollTop += bounds.bottom - viewport.bottom;
      };
      const backToMenu = () => {
        const from = submenu;
        renderMenu();
        menu.querySelector<HTMLElement>(`[data-rt-submenu="${from}"]`)?.focus({ preventScroll: true });
      };
      const renderMenu = (sub = '') => {
        submenu = sub;
        menu.replaceChildren();
        menu.toggleAttribute('data-rt-drill', Boolean(sub));
        const body = this.doc.createElement('div');
        body.className = 'rt-community-menu-body';
        body.addEventListener(
          'wheel',
          (event) => {
            const top = body.scrollTop,
              left = body.scrollLeft;
            const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
            const atEdge = vertical
              ? (event.deltaY < 0 && top <= 0) ||
                (event.deltaY > 0 && top + body.clientHeight >= body.scrollHeight - 1)
              : (event.deltaX < 0 && left <= 0) ||
                (event.deltaX > 0 && left + body.clientWidth >= body.scrollWidth - 1);
            if (atEdge) event.preventDefault();
            event.stopPropagation();
          },
          { passive: false }
        );
        if (sub) {
          const page = pages[sub];
          const header = makeSubHead(page.title, backToMenu);
          for (const item of page.items) {
            const row = makeRadioRow(item);
            if (item.timestamp) addVisitTime(row, item.timestamp, visitFormat!.format(item.timestamp));
            body.append(row);
          }
          menu.append(header.head, body);
          place();
          const focus =
            body.querySelector<HTMLElement>('[aria-checked="true"]') ||
            body.querySelector<HTMLElement>('[role="menuitemradio"]') ||
            header.back;
          focus.tabIndex = 0;
          focusRow(focus);
          return;
        }

        const addNavigationRow = (id: string, summary: string, icon: Node | null, timestamp = 0) => {
          const title = pages[id].title;
          const row = (
            navCtx ? navCtx.row(title, icon) : this.doc.createElement('button')
          ) as HTMLButtonElement;
          row.type = 'button';
          row.setAttribute('aria-haspopup', 'menu');
          row.dataset.rtSubmenu = id;
          if (navCtx) {
            if (!timestamp) {
              const tail = this.doc.createElement('span');
              tail.className = 'rt-menu-value text-12 text-neutral-content-weak';
              tail.dataset.rtMenuValue = '';
              tail.textContent = summary;
              row.firstElementChild!.append(tail);
            }
            row.firstElementChild!.append(glyph('chevron-right', 16)!);
            navCtx.activate(row, () => renderMenu(id));
          } else {
            row.className = 'rt-menu-row';
            row.setAttribute('role', 'menuitem');
            row.tabIndex = -1;
            row.textContent = timestamp ? title : `${title} · ${summary}`;
            row.addEventListener('click', () => renderMenu(id));
          }
          if (timestamp) addVisitTime(row, timestamp, summary);
          body.append(row);
        };
        if (latestVisit.disabled) body.append(makeInfoRow(latestVisit, 16));
        else
          addNavigationRow(
            'visits',
            lastVisitSummary,
            svgGlyph(this.doc, 'clock', 16),
            latestVisit.timestamp
          );
        addNavigationRow(
          'time',
          timeSummary || 'Recent',
          glyph('calendar', 16) || svgGlyph(this.doc, 'clock', 16)
        );
        body.append(makeRadioRow(offItem));
        menu.append(makeSection('Highlight new'), body);
        place();
      };

      const outside = (event: Event) => {
        const path = event.composedPath?.() || [event.target];
        if (!path.includes(menu) && !path.includes(trigger)) this.closeCutoffMenu(false);
      };
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (submenu) {
            backToMenu();
          } else {
            this.closeCutoffMenu(true);
          }
          return;
        }
        if (event.key === 'ArrowLeft' && submenu) {
          event.preventDefault();
          event.stopPropagation();
          backToMenu();
          return;
        }
        const nextPage = (this.doc.activeElement as HTMLElement | null)?.dataset?.rtSubmenu;
        if (event.key === 'ArrowRight' && !submenu && nextPage) {
          event.preventDefault();
          event.stopPropagation();
          renderMenu(nextPage);
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')];
        if (!rows.length) return;
        event.preventDefault();
        event.stopPropagation();
        const at = rows.indexOf(this.doc.activeElement as HTMLElement);
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : at < 0
                ? 0
                : (at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
        rows.forEach((r) => {
          r.tabIndex = -1;
        });
        rows[next].tabIndex = 0;
        focusRow(rows[next]);
      };

      this.doc.body.append(menu);
      trigger.setAttribute('aria-expanded', 'true');
      renderMenu();
      this.doc.addEventListener('pointerdown', outside, true);
      this.doc.addEventListener('keydown', onKey, true);
      this.win.addEventListener('resize', place);
      this.win.addEventListener('scroll', place, true);
      this.menuPopup = { el: menu, place, outside, onKey };

      const activeRow =
        menu.querySelector<HTMLElement>('[aria-checked="true"]') ||
        menu.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]');
      if (activeRow) {
        activeRow.tabIndex = 0;
        activeRow.focus({ preventScroll: true });
      }
    }

    syncTriggerLabel() {
      if (!this.barParts || !this.session) return;
      const { currentLabel } = this.buildCutoffOptions();
      if (this.barParts.triggerText.textContent !== currentLabel) {
        this.barParts.triggerText.textContent = currentLabel;
      }
    }

    mountOrUpdateBar() {
      if (!this.activePostId || !this.session) return;
      const tree = this.doc.querySelector('shreddit-comment-tree');
      if (!tree) return;
      if (!this.bar?.isConnected) this.watchThreadIdentity();

      if (!this.bar) this.buildBar();
      if (this.bar!.nextElementSibling !== tree) {
        tree.before(this.bar!);
      }

      const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;
      const compact = active ? 'false' : 'true';
      if (this.bar!.dataset.compact !== compact) this.bar!.dataset.compact = compact;
      this.syncTriggerLabel();
      this.updateBarStats();
    }

    toggleOnlyNew(force?: boolean) {
      if (!this.session) return;
      const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;
      if (!active) {
        this.session.onlyNew = false;
      } else {
        this.session.onlyNew = typeof force === 'boolean' ? force : !this.session.onlyNew;
      }
      this.saveThreadUiState(this.session);
      this.applyThreadHighlights();
    }

    onSelectCutoff(rawValue: string) {
      if (!this.session) return;
      if (rawValue === 'off') {
        this.session.mode = 'off';
        this.session.presetId = '';
        this.session.cutoffMs = 0;
        this.session.onlyNew = false;
      } else if (rawValue.startsWith('visit:')) {
        const ts = Number(rawValue.slice(6));
        if (Number.isFinite(ts) && ts > 0) {
          this.session.mode = 'visit';
          this.session.presetId = '';
          this.session.cutoffMs = ts;
        }
      } else if (rawValue.startsWith('preset:')) {
        const id = rawValue.slice(7);
        const preset = Model.RELATIVE_PRESETS.find((p) => p.id === id);
        if (preset) {
          this.session.mode = 'preset';
          this.session.presetId = preset.id;
          this.session.cutoffMs = Date.now() - preset.ms;
        }
      }
      this.session.manualCutoff = rawValue !== 'visit:' + this.session.previousVisit;
      this.saveThreadUiState(this.session);
      this.mountOrUpdateBar();
      this.applyThreadHighlights();
    }

    async handleMarkRead() {
      if (!this.session || !this.activePostId) return;
      const postId = this.activePostId;
      const owner = this.owner;
      const postEl = this.findActivePostElement(postId);
      const count = postEl ? readCardCommentCount(postEl) : null;
      const myGen = this.routeGen;

      this.barParts!.markBtn.disabled = true;
      try {
        const res = await this.send({ action: 'mark-read', owner, postId, count });
        if (this.dead || this.routeGen !== myGen || !this.session || !res?.ok) return;
        if (res.entry) {
          this.rememberEntry(postId, res.entry);
          this.session.entry = res.entry;
          this.session.previousVisit = res.entry.lastVisit;
          this.session.previousCount = res.entry.count;
          this.session.previousVisits = [...res.entry.visits];
        }
        this.session.manualCutoff = true;
        this.session.mode = 'visit';
        this.session.presetId = '';
        this.session.cutoffMs = res.entry?.lastVisit || Date.now();
        this.session.onlyNew = false;
        this.saveThreadUiState(this.session);
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      } finally {
        if (this.barParts?.markBtn) this.barParts.markBtn.disabled = false;
      }
    }

    watchThreadIdentity() {
      if (!this.observe || !this.watchingDom || !this.win.MutationObserver) return;
      const app = this.doc.querySelector('shreddit-app');
      const tree =
        this.activePostId && this.settings.unreadSkipOwn
          ? this.doc.querySelector('shreddit-comment-tree')
          : null;
      if (app === this.identityApp && tree === this.identityTree) return;
      this.identityApp = app;
      this.identityTree = tree;
      this.identityObserver ||= new this.win.MutationObserver((records) => {
        if (this.dead || !this.settings.unreadComments) return;
        if (records.some((record) => record.target === this.identityApp)) {
          this.selfUsername = null;
          this.syncRouteAndScan();
          return;
        }
        for (const record of records)
          if (record.attributeName === 'created') this.created.delete(record.target as Element);
        const comments = new Set(
          records
            .map((record) => (record.target as Element).closest('shreddit-comment'))
            .filter(Boolean) as Element[]
        );
        for (const comment of comments) this.maybeCreditSelfComment(comment);
        if (comments.size && this.highlighted) this.applyThreadHighlights(comments);
      });
      this.identityObserver.disconnect();
      if (app)
        this.identityObserver.observe(app, {
          attributes: true,
          attributeFilter: ['logged-in-user-id', 'user-logged-in', 'username', 'user-name']
        });
      if (tree)
        this.identityObserver.observe(tree, {
          subtree: true,
          attributes: true,
          attributeFilter: ['author-id', 'author-name', 'author', 'created']
        });
    }

    ownName() {
      if (!this.selfUsername) this.selfUsername = detectSelfUsername(this.doc);
      return this.selfUsername;
    }

    isOwnComment(comment: Element, selfName: string) {
      if (this.owner === 'anon') return false;
      const read = (value: unknown) => Model.normalizeOwner(value);
      const hostId = read(comment.getAttribute('author-id'));
      if (hostId !== 'anon') return hostId === this.owner;
      const author = comment.getAttribute('author') || comment.getAttribute('author-name');
      const name = (value: string | null | undefined) =>
        (value || '').trim().replace(/^u\//i, '').toLowerCase();
      if (selfName && /^[\w-]{1,20}$/.test(name(author))) return name(author) === selfName.toLowerCase();
      const meta = commentMetaSlot(comment);
      const menu = (meta?.querySelector('shreddit-overflow-menu[author-id]') ||
        PostModel?.ownElements?.(comment, 'shreddit-overflow-menu[author-id]').next().value) as
        | Element
        | undefined;
      const menuId = read(menu?.getAttribute('author-id'));
      if (menuId !== 'anon') return menuId === this.owner;
      if (!selfName) return false;
      const link = meta?.querySelector('[id^="poster-info-"] a[href^="/user/"]');
      const linked = /^\/user\/([\w-]+)\/?$/.exec(link?.getAttribute('href') || '')?.[1];
      return name(menu?.getAttribute('author-name') || linked) === selfName.toLowerCase();
    }

    writtenAt(comment: Element) {
      const known = this.created.get(comment);
      if (known) return known;
      let ms = Model.parseCreatedMs(comment.getAttribute('created') || '');
      if (!ms) {
        const own = (el: Element | null) => (el?.closest('shreddit-comment') === comment ? el : null);
        ms = Model.parseCreatedMs(
          own(comment.querySelector('faceplate-timeago[ts]'))?.getAttribute('ts') ||
            own(comment.querySelector('time[datetime]'))?.getAttribute('datetime') ||
            ''
        );
      }
      if (ms) this.created.set(comment, ms);
      return ms;
    }

    // `only`: the comments that were just added. Without it, every loaded comment (a new cutoff, setting or page).
    applyThreadHighlights(only?: Set<Element>) {
      if (!only) this.watchThreadIdentity();
      const root = this.doc.documentElement;
      const cutoffMs = this.session?.cutoffMs || 0;
      const active = Boolean(
        this.settings.unreadComments && this.session && this.session.mode !== 'off' && cutoffMs > 0
      );
      if (!active) {
        // Off costs nothing on later changes to the page: everything is taken off once.
        if (this.highlighted) this.clearThreadMarks();
        this.updateBarStats();
        return;
      }
      this.highlighted = true;
      const selfUser = this.settings.unreadSkipOwn ? this.ownName() : '';
      const filterOnlyNew = Boolean(this.session!.onlyNew);
      const set = (el: Element, name: string, value: string) => {
        if (el.getAttribute(name) !== value) el.setAttribute(name, value);
      };
      const unset = (el: Element, name: string) => {
        if (el.hasAttribute(name)) el.removeAttribute(name);
      };
      const comments = only || this.doc.querySelectorAll('shreddit-comment');
      const unreadList: Element[] = [];
      for (const comment of comments) {
        const own = this.settings.unreadSkipOwn && this.isOwnComment(comment, selfUser);
        const unread =
          !own && Model.isCommentUnread(this.writtenAt(comment), cutoffMs) && !isMutedNode(comment);
        if (unread) {
          unreadList.push(comment);
          set(comment, 'data-rt-unread-comment', 'true');
          const slot = ownCommentSlot(comment);
          if (slot) set(slot, 'data-rt-unread-body', 'true');
        } else if (comment.hasAttribute('data-rt-unread-comment')) {
          unset(comment, 'data-rt-unread-comment');
          unset(comment, 'data-rt-unread-focus');
          const slot = ownCommentSlot(comment);
          if (slot) unset(slot, 'data-rt-unread-body');
        }
      }

      // Tree-aware "New only" filter: default-hide unverified comments via html[data-rt-unread-only-new="true"]
      // so streaming "View more comments" batches never flash old comments; reveal only unread + ancestor chain.
      if (filterOnlyNew) {
        set(root, 'data-rt-unread-only-new', 'true');
        const keep = new Set(unreadList),
          ancestors = new Set<Element>();
        for (const c of unreadList) {
          for (
            let anc = c.parentElement?.closest('shreddit-comment');
            anc && !ancestors.has(anc);
            anc = anc.parentElement?.closest('shreddit-comment')
          ) {
            keep.add(anc);
            if (anc.getAttribute('data-rt-unread-comment') !== 'true') ancestors.add(anc);
          }
        }
        // Parents already on the page join the batch when something new arrives under them.
        for (const comment of only ? new Set([...only, ...ancestors]) : comments) {
          if (keep.has(comment)) {
            set(comment, 'data-rt-unread-keep', 'true');
            unset(comment, 'data-rt-unread-filter-hidden');
            if (ancestors.has(comment)) {
              set(comment, 'data-rt-unread-ancestor', 'true');
              const det = directDetails(comment);
              if (
                det &&
                !det.open &&
                !this.openedForFilter.has(comment) &&
                !comment.hasAttribute('data-rt-muted-comment')
              ) {
                det.open = true;
                det.setAttribute('open', '');
              }
              this.openedForFilter.add(comment);
            } else {
              unset(comment, 'data-rt-unread-ancestor');
              globalThis.RTSmoothScroll?.reveal?.(comment);
            }
          } else if (!only || !comment.hasAttribute('data-rt-unread-keep')) {
            unset(comment, 'data-rt-unread-keep');
            set(comment, 'data-rt-unread-filter-hidden', 'true');
            unset(comment, 'data-rt-unread-ancestor');
          }
        }
      } else if (root.hasAttribute('data-rt-unread-only-new')) {
        root.removeAttribute('data-rt-unread-only-new');
        this.openedForFilter = new WeakSet();
        for (const comment of this.doc.querySelectorAll('shreddit-comment')) {
          unset(comment, 'data-rt-unread-keep');
          unset(comment, 'data-rt-unread-filter-hidden');
          unset(comment, 'data-rt-unread-ancestor');
        }
      }

      if (only) this.schedulePills();
      else this.refreshCollapsedPills();
      this.updateBarStats();
    }

    // Every comment Reddit inserts or collapses reports a toggle: however many arrive, the pills are redone once.
    schedulePills() {
      if (this.pillsPending || this.dead) return;
      this.pillsPending = true;
      const raf = this.win.requestAnimationFrame || ((fn) => this.win.setTimeout(fn, 16));
      raf(() => {
        this.pillsPending = false;
        if (!this.dead && this.settings.unreadComments) this.refreshCollapsedPills();
      });
    }

    refreshCollapsedPills() {
      const wanted = new Map();
      if (this.settings.unreadComments && this.session?.cutoffMs && this.session.mode !== 'off') {
        // From each new comment up to the collapsed parents that hide it.
        for (const unread of this.getUnreadComments()) {
          for (
            let parent = unread.parentElement?.closest('shreddit-comment');
            parent;
            parent = parent.parentElement?.closest('shreddit-comment')
          ) {
            const details = directDetails(parent);
            if (details && !details.open) wanted.set(parent, (wanted.get(parent) || 0) + 1);
          }
        }
      }
      for (const pill of this.doc.querySelectorAll('[data-rt-unread-collapsed="true"]')) {
        if (!wanted.has(pill.closest('shreddit-comment'))) pill.remove();
      }
      for (const [comment, count] of wanted) {
        const meta = commentMetaSlot(comment);
        if (!meta) continue;
        const text = `+${count} new`;
        let pill = meta.querySelector<HTMLElement>('[data-rt-unread-collapsed="true"]');
        if (!pill) {
          pill = this.doc.createElement('span');
          pill.className = 'rt-unread-collapsed-pill';
          pill.setAttribute('data-rt-unread-collapsed', 'true');
          meta.append(pill);
        }
        if (pill.textContent !== text) {
          pill.textContent = text;
          pill.title = `${count} unread repl${count === 1 ? 'y' : 'ies'} inside collapsed thread`;
        }
      }
    }

    clearThreadMarks() {
      this.highlighted = false;
      this.openedForFilter = new WeakSet();
      const names = [
        'data-rt-unread-comment',
        'data-rt-unread-focus',
        'data-rt-unread-keep',
        'data-rt-unread-filter-hidden',
        'data-rt-unread-ancestor',
        'data-rt-unread-body'
      ];
      this.doc.documentElement?.removeAttribute('data-rt-unread-only-new');
      for (const el of this.doc.querySelectorAll(names.map((name) => `[${name}]`).join(',')))
        for (const name of names) el.removeAttribute(name);
      for (const pill of this.doc.querySelectorAll('[data-rt-unread-collapsed="true"]')) pill.remove();
    }

    getUnreadComments() {
      return [...this.doc.querySelectorAll('shreddit-comment[data-rt-unread-comment="true"]')].filter(
        (el) => el.isConnected && !el.closest('[data-rt-ui]') && !isMutedNode(el)
      );
    }

    updateBarStats() {
      this.paintBarStats();
      this.scheduleFit();
    }

    paintBarStats() {
      if (!this.barParts || !this.session) return;
      const { countPill, onlyNewBtn, stepper, prevBtn, nextBtn, markBtn, triggerShort } = this.barParts;
      const short = (text: string) => {
        if (triggerShort.textContent !== text) triggerShort.textContent = text;
      };
      const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;

      if (!active) {
        this.endSearch(true);
        short('New');
        countPill.hidden = true;
        if (onlyNewBtn) {
          onlyNewBtn.hidden = true;
          onlyNewBtn.setAttribute('aria-pressed', 'false');
        }
        stepper.hidden = true;
        markBtn.hidden = true;
        return;
      }

      const unreadList = this.getUnreadComments();
      const shownNew = unreadList.length;
      const postEl = this.findActivePostElement(this.activePostId);
      const liveTotal = postEl ? readCardCommentCount(postEl) : null;
      const totalDelta =
        this.session.mode === 'visit' && this.session.previousCount != null && liveTotal != null
          ? Math.max(0, liveTotal - this.session.previousCount)
          : 0;
      const permalink = isPermalinkPath(this.win.location?.pathname || '', this.win.location?.search || '');

      let summary;
      if (permalink) {
        summary = `${shownNew} new (single thread)`;
      } else if (totalDelta > shownNew) {
        summary = `${shownNew} of ${totalDelta} new`;
      } else if (shownNew > 0) {
        summary = `${shownNew} new`;
      } else {
        summary = 'No new comments';
      }

      short(
        shownNew
          ? totalDelta > shownNew && !permalink
            ? `${shownNew} of ${totalDelta} new`
            : `${shownNew} new`
          : 'None new'
      );
      countPill.hidden = false;
      if (countPill.textContent !== summary) {
        countPill.textContent = summary;
        countPill.title = summary;
      }
      if (onlyNewBtn) {
        onlyNewBtn.hidden = false;
        onlyNewBtn.setAttribute('aria-pressed', String(Boolean(this.session.onlyNew)));
      }
      stepper.hidden = false;
      markBtn.hidden = this.session.incognitoSkipped === true;
      prevBtn.disabled = shownNew === 0;
      nextBtn.disabled = shownNew === 0;
      const expected =
        this.session.mode === 'visit' && this.session.previousCount != null && liveTotal != null
          ? totalDelta
          : null;
      this.syncSearch(this.session.onlyNew && shownNew === 0 && !permalink, expected);
    }

    scheduleFit() {
      if (this.fitFrame || this.dead || !this.bar?.isConnected) return;
      if (typeof this.win.requestAnimationFrame !== 'function') {
        this.fitBar();
        return;
      }
      this.fitFrame = this.win.requestAnimationFrame(() => {
        this.fitFrame = 0;
        if (!this.dead) this.fitBar();
      });
    }

    // Phones: every control says what it is, on one line. Words are left out only while the row truly doesn't fit, in
    // this order: the funnel (its label stays), "muted", "only". "New" and the counts always stay.
    fitBar() {
      const bar = this.bar;
      if (!bar?.isConnected || !this.barParts) return;
      const phone = Boolean(this.win.matchMedia?.('(max-width: 767.98px)')?.matches);
      const { triggerShort, stepper, searchBtn } = this.barParts;
      const key = phone
        ? [
            this.win.innerWidth,
            triggerShort.textContent,
            bar.querySelector('.rt-mute-peek-chip')?.textContent || '',
            stepper.hidden,
            searchBtn.hidden
          ].join('|')
        : '';
      if (this.fitKey === key && this.fitFor === bar) return;
      this.fitKey = key;
      this.fitFor = bar;
      if (!phone) {
        bar.removeAttribute('data-fit');
        return;
      }
      for (let level = 0; level <= 3; level++) {
        bar.dataset.fit = String(level);
        if (bar.scrollWidth <= bar.clientWidth && triggerShort.scrollWidth <= triggerShort.clientWidth) break;
      }
    }

    // The next of Reddit's own "more comments" buttons: the ones that continue the thread first, then replies.
    nextMoreButton() {
      const clicked = this.search?.clicked;
      let reply = null;
      for (const partial of this.doc.querySelectorAll(
        'shreddit-comment-tree faceplate-partial[src*="more-comments"]'
      )) {
        if (clicked?.has(partial)) continue;
        const btn = [...partial.querySelectorAll('button')].find(
          (el) => !el.disabled && !el.closest('[slot="loading"], [slot="error"], [data-rt-ui]')
        );
        if (!btn) continue;
        if (!partial.closest('shreddit-comment')) return { partial, btn };
        reply ||= { partial, btn };
      }
      return reply;
    }

    // `expected`: how many comments are new by Reddit's own count, or null when that can't be known.
    syncSearch(empty: boolean, expected: number | null) {
      if (!empty) {
        this.endSearch(true);
        return;
      }
      // A new cutoff or a fresh "New only" starts looking by itself; nothing new by count asks nothing of Reddit.
      const key = `${this.session!.mode}|${this.session!.presetId || this.session!.cutoffMs}`;
      if (!this.search || this.search.key !== key) {
        this.endSearch(true);
        this.search = {
          key,
          left: expected === 0 ? 0 : MORE_BATCH,
          clicked: new WeakSet(),
          waiting: null,
          since: 0,
          timer: 0
        };
      }
      const search = this.search;
      if (
        !search.timer &&
        (search.left || search.waiting) &&
        this.doc.querySelector('shreddit-comment-tree shreddit-comment')
      ) {
        this.stepSearch(MORE_START_MS);
      }
      this.paintSearch();
    }

    startSearch() {
      if (!this.search) return;
      this.search.left = MORE_BATCH;
      this.stepSearch(0);
      this.paintSearch();
    }

    endSearch(forget = false) {
      if (this.search) {
        clearTimeout(this.search.timer);
        this.search.timer = 0;
        this.search.waiting = null;
        this.search.left = 0;
        if (forget) this.search = null;
      }
      this.paintSearch();
    }

    stepSearch(delay: number) {
      const search = this.search,
        gen = this.routeGen;
      if (!search || this.doc.hidden) return;
      clearTimeout(search.timer);
      search.timer = this.win.setTimeout(() => {
        search.timer = 0;
        if (this.dead || this.search !== search || this.routeGen !== gen || !this.session?.onlyNew) return;
        if (this.getUnreadComments().length) {
          this.updateBarStats();
          return;
        }
        if (this.doc.hidden || !this.doc.querySelector('shreddit-comment-tree shreddit-comment')) return;
        if (search.waiting?.deref()?.isConnected && Date.now() - search.since < MORE_WAIT_MS) {
          this.stepSearch(MORE_STEP_MS / 3);
          return;
        }
        search.waiting = null;
        const next = search.left > 0 ? this.nextMoreButton() : null;
        if (!next) {
          search.left = 0;
          this.paintSearch();
          return;
        }
        search.left--;
        search.clicked.add(next.partial);
        search.waiting = new WeakRef(next.partial);
        search.since = Date.now();
        next.btn.click();
        if (this.search === search) this.stepSearch(MORE_STEP_MS);
        this.paintSearch();
      }, delay);
    }

    paintSearch() {
      if (!this.barParts) return;
      const { searchBtn, searchIcon, searchText, onlyNewBtn } = this.barParts;
      const busy = Boolean(this.search?.timer);
      const hidden = !busy && (!this.search || !this.nextMoreButton());
      if (searchBtn.hidden !== hidden) {
        if (hidden && this.doc.activeElement === searchBtn) onlyNewBtn.focus({ preventScroll: true });
        searchBtn.hidden = hidden;
        this.scheduleFit();
      }
      if (hidden) return;
      const text = busy ? 'Stop' : 'Load more';
      if (searchText.textContent === text) return;
      const label = busy ? 'Stop looking for new comments' : 'Load more to look for new comments';
      searchText.textContent = text;
      searchBtn.title = label;
      searchBtn.setAttribute('aria-label', label);
      searchIcon.firstElementChild!.setAttribute('d', busy ? ICONS.stop : ICONS.more);
    }

    headerOffset() {
      const raw = this.win
        .getComputedStyle?.(this.doc.documentElement)
        ?.getPropertyValue('--rt-visible-header-height');
      const parsed = parseFloat(raw || '');
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
    }

    stepNewComment(direction: number) {
      const list = this.getUnreadComments();
      if (!list.length) return false;

      let target = null;
      const currentIdx = this.lastFocusedComment ? list.indexOf(this.lastFocusedComment) : -1;
      if (currentIdx >= 0) {
        const nextIdx = (currentIdx + (direction > 0 ? 1 : -1) + list.length) % list.length;
        target = list[nextIdx];
      } else {
        const headerH = this.headerOffset();
        if (direction > 0) {
          target = list.find((el) => el.getBoundingClientRect().top > headerH + 16) || list[0];
        } else {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].getBoundingClientRect().top < headerH - 16) {
              target = list[i];
              break;
            }
          }
          target ||= list[list.length - 1];
        }
      }
      if (!target) return false;

      // Expand any collapsed ancestor <details> so unread replies inside collapsed branches become visible!
      let parent = target.parentElement;
      while (parent) {
        if (parent.tagName === 'DETAILS' && !(parent as HTMLDetailsElement).open) {
          (parent as HTMLDetailsElement).open = true;
          parent.setAttribute('open', '');
        }
        parent = parent.parentElement;
      }
      const ownDetails = directDetails(target);
      if (ownDetails && !ownDetails.open) {
        ownDetails.open = true;
        ownDetails.setAttribute('open', '');
      }

      globalThis.RTSmoothScroll?.reveal?.(target);

      const headerH = this.headerOffset();
      const rectTop = target.getBoundingClientRect().top;
      const dest = Math.max(0, (this.win.scrollY || 0) + rectTop - headerH - 12);
      const reduced = Boolean(this.win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      this.win.scrollTo?.({ top: dest, behavior: reduced ? 'auto' : 'smooth' });

      if (this.lastFocusedComment && this.lastFocusedComment !== target) {
        this.lastFocusedComment.removeAttribute('data-rt-unread-focus');
      }
      this.lastFocusedComment = target;
      target.setAttribute('data-rt-unread-focus', 'true');
      clearTimeout(this.focusTimer);
      this.focusTimer = this.win.setTimeout(() => {
        target.removeAttribute('data-rt-unread-focus');
      }, 1800);
      this.refreshCollapsedPills();
      return true;
    }

    handleDetailsToggle(event: Event) {
      if (this.dead || !this.settings.unreadComments || !this.session?.cutoffMs) return;
      const details = event?.target as Element | null;
      if (!details || details.tagName !== 'DETAILS') return;
      if (details.parentElement?.tagName === 'SHREDDIT-COMMENT') {
        this.schedulePills();
      }
    }

    handlePossibleSubmit(event: Event) {
      if (this.dead || !this.settings.unreadComments || !this.settings.unreadSkipOwn || !this.activePostId)
        return;
      // Reddit's composer draws its button inside shadow roots, where a document listener only sees the host:
      // read the composed path, and take Ctrl/Cmd+Enter, which sends without a click.
      const path = event.composedPath?.() || [event.target];
      const find = (selector: string) =>
        (path.find((node) => (node as Element)?.matches?.(selector)) as Element | undefined) || null;
      const composer = 'shreddit-composer, shreddit-simple-composer, comment-composer-host';
      if (event.type === 'click') {
        const btn = find(
          'button[type="submit"], button[slot="submit-button"], [slot="submit-button"] button'
        ) as HTMLButtonElement | null;
        if (!btn || btn.disabled) return;
        if (!find(composer) && !btn.closest?.(composer)) return;
      } else if (event.type === 'keydown') {
        if (
          (event as KeyboardEvent).key !== 'Enter' ||
          !((event as KeyboardEvent).ctrlKey || (event as KeyboardEvent).metaKey) ||
          !find(composer)
        )
          return;
      } else if (event.type === 'submit') {
        if (!find(composer)) return;
      }
      this.pendingSelfSubmitUntil = Date.now() + 12000;
    }

    // Your own comment written while this thread is open (here, or in another tab at the same time) is never new to
    // you. With your name known, its author and a creation time inside this view are proof enough, so a send the click
    // listener missed is still credited; a reload starts a new view, so an earlier credit is never repeated.
    maybeCreditSelfComment(comment: Element) {
      if (!comment || !this.activePostId || !this.settings.unreadSkipOwn) return;
      const thingId = (comment.getAttribute('thingid') || comment.id || '').toLowerCase();
      if (!thingId || this.creditedSelfIds.has(thingId)) return;
      if (!this.isOwnComment(comment, this.ownName())) return;
      const sent = this.pendingSelfSubmitUntil > Date.now();
      const createdMs = this.writtenAt(comment);
      const duringView = createdMs > 0 && createdMs >= (this.viewStartedAt || Infinity) - 5000;
      if (!sent && !duringView) return;

      // A thread can stay open indefinitely. Keep recent submission deduplication.
      if (this.creditedSelfIds.size >= 256)
        this.creditedSelfIds.delete(this.creditedSelfIds.values().next().value!);
      this.creditedSelfIds.add(thingId);
      // Your own new comment: removal checks follow it up about 2 and 60 minutes after posting (own-removal.js, spec §35).
      if (/^t1_[a-z0-9]{1,32}$/.test(thingId) && createdMs > 0)
        (
          globalThis.RTOwnRemovalInstance as
            | { noteOwnItem?(item: { fullname: string; created: number }): void }
            | undefined
        )?.noteOwnItem?.({
          fullname: thingId,
          created: Math.floor(createdMs / 1000)
        });
      const postId = this.activePostId;
      const owner = this.owner;
      const postEl = this.findActivePostElement(postId);
      const currentCount = postEl ? readCardCommentCount(postEl) : null;

      this.send({ action: 'self-reply', owner, postId, delta: 1, currentCount }).then((res) => {
        if (!this.dead && res?.ok && res.entry && owner === this.owner) {
          this.rememberEntry(postId, res.entry);
        }
      });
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

  globalThis.RTUnreadComments = Object.freeze({
    Controller,
    detectOwner,
    detectSelfUsername,
    readCardPostId,
    readCardCommentCount
  });

  if (!globalThis.__rtUnreadCommentsTest) {
    if (globalThis.RTCore?.settings) {
      const sync = globalThis.RTCore.settings.readSync();
      const ctrl = new Controller({ readSettings: () => globalThis.RTCore.settings.get() });
      if (sync) ctrl.configure(sync, { provisional: true });
      ctrl.settingsUnsubscribe = globalThis.RTCore.settings.subscribe((s, meta) => {
        if (!meta?.sync && s) ctrl.configure(s);
      });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        try {
          const r = await (globalThis.RTCore?.settings.getResponse() ||
            chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
          return r?.ok ? r.settings : null;
        } catch {
          return null;
        }
      };
      const ctrl = new Controller({ readSettings: read });
      const onSettings = (
        message: { scope?: string; action?: string; settings?: Partial<RTSettings> } | undefined,
        sender: RTMessageSender
      ) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          (!sender?.id || sender.id === chrome.runtime.id)
        ) {
          ctrl.configure(message.settings);
        }
      };
      chrome.runtime.onMessage?.addListener(onSettings);
      ctrl.settingsUnsubscribe = () => globalThis.chrome?.runtime?.onMessage?.removeListener?.(onSettings);
    }
  }
})();
