/* Local Keyword & Content Muting runtime (RES filteReddit-style engine).
   Mutes post titles, post bodies (opt-in), comments, users, subreddits, domains, and flairs
   with zero scroll gaps, SPA transition safety, "N muted" peek/reveal, and Quick Mute + Undo. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTContentMute) return;

  const Model = globalThis.RTMuteModel as RTMuteModelApi;
  const PostModel = globalThis.RTPostModel;
  const ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!Model) return;

  const STYLE_ID = 'rt-content-mute';
  function adoptCss(doc: Document | null | undefined, id: string, cssText: string | null | undefined) {
    if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
    let el: Element | null | undefined = doc?.querySelector?.(`style[data-rt-sheet="${id}"]`);
    if (!cssText) {
      el?.remove();
      return null;
    }
    if (!el && doc?.createElement) {
      el = doc.createElement('style');
      el.setAttribute('data-rt-sheet', id);
      (doc.head || doc.documentElement)?.append(el);
    }
    if (el) el.textContent = cssText;
    return el || null;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CARDS =
    'shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card';
  const UNITS = CARDS + ', shreddit-profile-comment, shreddit-comment';
  const MENU_ROW_CLS =
    'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

  type MuteSettings = Pick<
    RTSettings,
    | 'contentMuting'
    | 'muteCommentAction'
    | 'muteCommentReplies'
    | 'muteShowPeek'
    | 'muteHidePostBody'
    | 'muteSelection'
    | 'muteHome'
    | 'muteSubreddits'
    | 'muteProfiles'
    | 'muteSearch'
    | 'muteComments'
  >;
  function normalizeSettings(raw?: Partial<RTSettings> | Record<string, unknown> | null): MuteSettings {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw || {});
    return {
      contentMuting: raw?.contentMuting === true,
      muteCommentAction: ['placeholder', 'collapse', 'hide'].includes(raw?.muteCommentAction as string)
        ? (raw!.muteCommentAction as MuteSettings['muteCommentAction'])
        : 'placeholder',
      muteCommentReplies: ['keep', 'collapse', 'hide'].includes(raw?.muteCommentReplies as string)
        ? (raw!.muteCommentReplies as MuteSettings['muteCommentReplies'])
        : 'keep',
      muteShowPeek: raw?.muteShowPeek !== false,
      muteHidePostBody: raw?.muteHidePostBody === true,
      muteSelection: raw?.muteSelection !== false,
      ...(Object.fromEntries(
        ['Home', 'Subreddits', 'Profiles', 'Search', 'Comments'].map((s) => [
          'mute' + s,
          (raw as Record<string, unknown> | null | undefined)?.['mute' + s] !== false
        ])
      ) as Pick<RTSettings, 'muteHome' | 'muteSubreddits' | 'muteProfiles' | 'muteSearch' | 'muteComments'>)
    };
  }

  const isPhone = (win: Window | null | undefined) =>
    Boolean(win?.matchMedia?.('(max-width: 767.98px)')?.matches ?? (win?.innerWidth || 1024) <= 767);

  function contextSubredditFromPath(pathname: unknown): string {
    const m = /^\/r\/([a-z0-9_]{2,21})(?:\/|$)/i.exec(String(pathname || ''));
    const sub = m?.[1]?.toLowerCase() || '';
    return sub && sub !== 'all' && sub !== 'popular' ? sub : '';
  }

  function profileUserFromPath(pathname: unknown): string {
    const m = /^\/(?:u|user)\/([a-z0-9_-]{3,20})(?:\/|$)/i.exec(String(pathname || ''));
    return m ? m[1] : '';
  }

  function postIdFromPath(pathname: unknown): string {
    const m = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(String(pathname || ''));
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function permalinkCommentId(pathname: string): string {
    if (ErgonomicsModel?.permalinkCommentId) return ErgonomicsModel.permalinkCommentId(pathname);
    const m =
      /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/([a-z0-9]{1,32})|[^/]+\/([a-z0-9]{1,32}))\/?$/i.exec(
        String(pathname || '')
      );
    return (m?.[1] || m?.[2] || '').toLowerCase();
  }

  function directDetails(comment: Element | null | undefined): HTMLDetailsElement | null {
    for (const ch of comment?.children || []) if (ch.tagName === 'DETAILS') return ch as HTMLDetailsElement;
    return null;
  }

  function ownCommentSlot(comment: Element): Element | null {
    const details = directDetails(comment);
    const grid = details?.querySelector(':scope > .comment-main-grid');
    if (grid) {
      for (const ch of grid.children) {
        const slot = ch.querySelector(':scope > [slot="comment"]');
        if (slot) return slot;
      }
    }
    for (const el of comment.querySelectorAll('[slot="comment"], [slot="comment-body"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function ownCommentMeta(comment: Element): Element | null {
    const details = directDetails(comment);
    const summary = details?.querySelector(':scope > summary');
    const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
    if (inSummary) return inSummary;
    for (const el of comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function extractPostMeta(card: Element, includeBody: boolean, fallbackAuthor = ''): RTContentMutePostMeta {
    const title =
      card.getAttribute('post-title') ||
      card.querySelector('[slot="title"], a[data-testid="post-title-text"], [id^="post-title-"]')
        ?.textContent ||
      '';
    const author =
      card.getAttribute('author') ||
      card
        .querySelector('a[href^="/user/"]')
        ?.getAttribute('href')
        ?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
      fallbackAuthor ||
      '';
    const subAttr = card.getAttribute('subreddit-name') || card.getAttribute('subreddit-prefixed-name') || '';
    const subLink = !subAttr
      ? (card.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] ||
        ''
      : '';
    const subreddit = Model.normalizeSubreddit(subAttr || subLink);
    const url = card.getAttribute('content-href') || card.getAttribute('url') || '';
    const domain = card.getAttribute('domain') || url;
    const flair =
      card.querySelector('[slot="post-flair"], shreddit-post-flair, .linkflairlabel')?.textContent || '';
    let body = '';
    if (includeBody) {
      const bodyEl = card.querySelector(
        '[slot="text-body"], shreddit-post-text-body, [id$="-post-rtjson-content"]'
      );
      body = bodyEl?.textContent || '';
    }
    const rawId = card.id || card.getAttribute('id') || '';
    const id = /^(?:t3_)?[a-z0-9]{1,10}$/i.test(rawId) ? 't3_' + rawId.toLowerCase().replace(/^t3_/, '') : '';
    return { id, title, body, author, subreddit, domain, url, flair };
  }

  function extractCommentMeta(
    comment: Element,
    contextSubreddit: string,
    includeBody = true
  ): RTContentMuteCommentMeta {
    const author = comment.getAttribute('author') || '';
    const bodyEl = includeBody ? ownCommentSlot(comment) : null;
    const body = bodyEl?.textContent || '';
    const permalink = comment.getAttribute('permalink') || '';
    const permSub = contextSubredditFromPath(permalink);
    const thingId = (comment.getAttribute('thingid') || comment.id || '').toLowerCase().replace(/^t1_/, '');
    return {
      thingId,
      author,
      body,
      subreddit: permSub || contextSubreddit
    };
  }

  function extractProfileCommentMeta(
    el: Element,
    profileUser: string,
    contextSubreddit: string
  ): RTContentMuteCommentMeta {
    const author =
      el.getAttribute('author') ||
      el
        .querySelector('a[href^="/user/"]')
        ?.getAttribute('href')
        ?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
      profileUser ||
      '';
    const subAttr = el.getAttribute('subreddit-name') || el.getAttribute('subreddit-prefixed-name') || '';
    const subLink = !subAttr
      ? (el.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] || ''
      : '';
    const subreddit = Model.normalizeSubreddit(subAttr || subLink) || contextSubreddit;
    const bodyEl = el.querySelector(
      '[id$="-comment-rtjson-content"], [slot="comment"], [slot="comment-body"], .md'
    );
    const body = bodyEl?.textContent || el.textContent || '';
    const thingId = (el.getAttribute('thingid') || el.getAttribute('comment-id') || el.id || '')
      .toLowerCase()
      .replace(/^t1_/, '');
    return { thingId, author, body, subreddit };
  }

  function muteIconSvg(doc: Document, size = 20) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    })) {
      svg.setAttribute(k, v);
    }
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute(
      'd',
      'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 0 1 3.74 1.26l-8.68 8.68A6.2 6.2 0 0 1 10 3.8Zm0 12.4a6.2 6.2 0 0 1-3.74-1.26l8.68-8.68A6.2 6.2 0 0 1 10 16.2Z'
    );
    svg.append(p);
    return svg;
  }

  function closeIconSvg(doc: Document, size = 16) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    })) {
      svg.setAttribute(k, v);
    }
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute(
      'd',
      'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10Z'
    );
    svg.append(p);
    return svg;
  }

  const GLYPHS: Record<'edit' | 'remove' | 'plus', string> = {
    edit: 'M13.6 2.7a2 2 0 0 1 2.83 0l.87.87a2 2 0 0 1 0 2.83l-9.9 9.9-4.2 1a.75.75 0 0 1-.9-.9l1-4.2 10.3-9.5Zm1.27 1.27-9.9 9.9-.46 1.92 1.92-.46 9.9-9.9-.06-.23-.87-.87a.2.2 0 0 0-.28 0l-.25-.36Z',
    remove:
      'M8.2 2.2h3.6c.8 0 1.4.6 1.4 1.4v.7h3.3a.9.9 0 1 1 0 1.8h-.7l-.7 9.7a2.1 2.1 0 0 1-2.1 2H7a2.1 2.1 0 0 1-2.1-2l-.7-9.7h-.7a.9.9 0 0 1 0-1.8h3.3v-.7c0-.8.6-1.4 1.4-1.4Zm.4 2.1h2.8V4H8.6v.3ZM6 6.1l.68 9.55c.01.2.16.35.32.35h6c.16 0 .31-.15.32-.35L14 6.1H6Z',
    plus: 'M10 3.2c.5 0 .9.4.9.9v5h5a.9.9 0 1 1 0 1.8h-5v5a.9.9 0 0 1-1.8 0v-5h-5a.9.9 0 1 1 0-1.8h5v-5c0-.5.4-.9.9-.9Z'
  };

  function glyphSvg(doc: Document, name: keyof typeof GLYPHS, size = 16) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(k, v);
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('d', GLYPHS[name]);
    svg.append(path);
    return svg;
  }

  function parsedCustomElement(doc: Document, tag: string, cls?: string): HTMLElement {
    const el = doc.adoptNode(
      globalThis.RTRuntime.parseElement(doc, '<' + tag + '></' + tag + '>')!
    ) as HTMLElement;
    if (cls) el.className = cls;
    return el;
  }

  // Instant local community list from current route, sidebar navigation, and visible feed cards.
  function collectPageCommunities(doc: Document, win: Window | null | undefined): RTContentMuteCommunity[] {
    const counts = new Map<string, { key: string; count: number }>();
    const add = (raw: unknown, weight = 1) => {
      const sub = Model.normalizeSubreddit(raw);
      if (!sub || sub === 'all' || sub === 'popular') return;
      const prev = counts.get(sub);
      if (prev) prev.count = Math.max(prev.count, prev.count + weight);
      else counts.set(sub, { key: sub, count: weight });
    };
    const ctx = contextSubredditFromPath(win?.location?.pathname || '');
    if (ctx) add(ctx, 5);
    for (const post of doc.querySelectorAll(
      'shreddit-post[subreddit-name], shreddit-post[subreddit-prefixed-name]'
    )) {
      add(post.getAttribute('subreddit-name') || post.getAttribute('subreddit-prefixed-name'), 1);
    }
    for (const a of doc.querySelectorAll('a[href^="/r/"]')) {
      if (counts.size >= 80) break;
      const m = /^\/r\/([a-z0-9_]{2,21})\/?$/i.exec(a.getAttribute('href') || '');
      if (m) add(m[1], 1);
    }
    const iconsApi = globalThis.RTCommunityIcons;
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
      .map((entry) => ({
        key: entry.key,
        count: entry.count,
        icon: iconsApi?.peek?.(entry.key) || ''
      }));
  }

  function defaultSend(message: RTMuteBrokerMessage): Promise<RTMuteBrokerReply> {
    // After an extension update the page keeps this script without its runtime, and sending throws.
    if (!globalThis.chrome?.runtime?.id) return Promise.resolve({ ok: false });
    try {
      return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-mutes', ...message })).catch(() => ({
        ok: false
      })) as Promise<RTMuteBrokerReply>;
    } catch {
      return Promise.resolve({ ok: false });
    }
  }

  interface MuteWhere {
    ctxSub: string;
    profileUser: string;
    openPostId: string;
    permCid: string;
  }
  interface ManagerPopup {
    name?: string;
    button?: HTMLElement;
    sheet?: RTFeedSheetHandle;
    el?: HTMLElement;
    place?: () => void;
    outside?: (event: Event) => void;
    onKey?: (event: KeyboardEvent) => void;
    searchTimer?: ReturnType<typeof setTimeout>;
  }
  type CommunityEntry = RTContentMuteCommunity;
  interface MuteManager {
    dialog: HTMLDialogElement;
    card: HTMLElement;
    media: MediaQueryList | undefined;
    onMedia: () => void;
    controller: AbortController;
    patternInput: HTMLInputElement;
    popup: ManagerPopup | null;
    controls: Record<string, { button: HTMLButtonElement; caption: HTMLElement; wrap: HTMLElement }>;
    historyEntries: CommunityEntry[] | null;
    sync(): void;
    start(options?: RTContentMuteManagerStart): void;
  }
  interface MuteChoices {
    list: HTMLElement;
    undo(): void;
  }
  class Controller {
    declare win: Window & typeof globalThis;
    declare doc: Document;
    declare stylesAdopted: boolean;
    declare send: RTContentMuteSend;
    declare readStoreFn: () => Promise<RTMuteStore | null>;
    declare dead: boolean;
    declare settings: MuteSettings;
    declare store: RTMuteStore;
    declare compiled: RTMuteCompiled;
    declare storeLoaded: boolean;
    declare storePromise: Promise<boolean> | null;
    declare nextExpiry: number;
    declare applied: WeakSet<Element>;
    declare openPost: { card: Element; hit: RTMuteHit } | null;
    declare hiddenPending: boolean;
    declare peekSync: number;
    declare peekActive: boolean;
    declare revealedComments: WeakSet<Element>;
    declare autoCollapsedComments: WeakSet<Element>;
    declare dismissedBanners: Set<string>;
    declare peekBar: HTMLElement | null;
    declare openPostBanner: HTMLElement | null;
    declare toast: HTMLElement | null;
    declare toastTimer: ReturnType<typeof setTimeout> | 0;
    declare mutedUnits: WeakSet<Element>;
    declare mutedCounts: RTContentMuteCounts;
    declare manager: MuteManager | null;
    declare lastRouteKey: string;
    declare scanFrame: number;
    declare unsubs: (() => void)[];
    declare onRouteChange: () => void;
    declare onHashChange: () => void;
    declare onDetailsToggle: (event: Event) => void;
    declare onPointerDownMenu: (event: Event) => void;
    declare onRuntimeMessage: RTMessageListener;
    declare onVisible: () => void;
    declare onPageShow: (event?: PageTransitionEvent) => void;
    declare observe: boolean;
    declare ready: Promise<MuteSettings>;
    declare watchingDom: boolean | undefined;
    declare mo: MutationObserver | undefined;
    declare peekLeaving: Element | null | undefined;
    declare shownSurface: RTSurface | undefined;
    declare arrivalAgain: (() => void) | undefined;
    declare here: boolean;
    declare muteChoices: MuteChoices | null | undefined;
    declare selectionTimer: ReturnType<typeof setTimeout> | undefined;
    declare selectionButton: HTMLButtonElement | null | undefined;
    declare onSelection: (() => void) | null | undefined;
    declare pagerPacer: RTFeedPagerPacer | undefined;
    declare seenPages: WeakSet<Element> | undefined;
    constructor({
      win = window as Window & typeof globalThis,
      doc = document,
      send = defaultSend,
      readSettings,
      readStore,
      observe = true
    }: RTContentMuteOptions = {}) {
      this.win = win;
      this.doc = doc;
      this.stylesAdopted = false;
      this.send = send;
      this.readStoreFn =
        readStore || (() => send({ action: 'get' }).then((r) => (r?.ok ? (r.store as RTMuteStore) : null)));
      this.dead = false;
      this.settings = normalizeSettings({});
      this.store = Model.normalizeStore(null);
      this.compiled = Model.compileRules(this.store);

      this.storeLoaded = false;
      this.storePromise = null;
      this.nextExpiry = 0;
      this.applied = new WeakSet(); // comments carrying anything of ours
      this.openPost = null;
      this.hiddenPending = false;
      this.peekSync = 0;

      this.peekActive = false;
      this.revealedComments = new WeakSet();
      this.autoCollapsedComments = new WeakSet();
      this.dismissedBanners = new Set(); // postId
      this.peekBar = null;
      this.openPostBanner = null;
      this.toast = null;
      this.toastTimer = 0;
      this.mutedUnits = new WeakSet();
      this.mutedCounts = { mutedPostCount: 0, mutedCommentCount: 0 };
      this.manager = null;
      this.lastRouteKey = (win.location?.pathname || '') + (win.location?.search || '');
      this.scanFrame = 0;
      this.unsubs = [];

      this.onRouteChange = () => this.onRoute();
      this.onHashChange = () => this.checkManagerFragment();
      this.onDetailsToggle = (event) => this.handleDetailsToggle(event);
      this.onPointerDownMenu = (event) => this.handleMenuOpen(event);
      this.onRuntimeMessage = (message, sender, respond) =>
        this.handleBrokerMessage(message, sender, respond);

      win.addEventListener('hashchange', this.onHashChange);
      this.onVisible = () => {
        if (!this.doc.hidden && this.hiddenPending) {
          this.hiddenPending = false;
          this.scheduleScan();
        }
      };
      // A page kept for Back missed every change to the rules while it was away.
      this.onPageShow = (event?: PageTransitionEvent) => {
        if (event?.persisted && this.settings.contentMuting)
          this.loadStore(true).then(() => this.scheduleScan());
      };

      if (globalThis.chrome?.runtime?.onMessage) {
        chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
      }

      this.observe = observe;
      const loadSettings = readSettings
        ? Promise.resolve(readSettings()).catch(() => ({}))
        : Promise.resolve({});
      this.ready = loadSettings.then(async (s) => {
        const configured = this.configure(s || {});
        if (this.settings.contentMuting) await this.loadStore();
        this.checkManagerFragment();
        return configured;
      });
    }

    // The rules are read once, when muting is on or the manager opens; a page with muting off never asks for them.
    loadStore(fresh = false) {
      if (this.storeLoaded && !fresh) return Promise.resolve(true);
      if (fresh) this.storePromise = null;
      return (this.storePromise ||= Promise.resolve()
        .then(() => this.readStoreFn())
        .catch(() => null)
        .then((store) => {
          this.storePromise = null;
          if (this.dead || !store) return false;
          this.setStore(store, { scan: true });
          return true;
        }));
    }

    setStore(rawStore: unknown, { scan = true }: { scan?: boolean } = {}) {
      if (this.dead) return;
      this.store = Model.normalizeStore(rawStore, { pruneExpired: true, now: Date.now() });
      this.storeLoaded = true;
      this.compileStore();
      if (scan && this.settings.contentMuting) {
        this.applyAll();
      }
    }

    compileStore() {
      this.compiled = Model.compileRules(this.store, Date.now());
      this.nextExpiry = this.store.rules.reduce(
        (soonest, r) => (r.expiresAt > 0 && (!soonest || r.expiresAt < soonest) ? r.expiresAt : soonest),
        0
      );
    }

    watchDom(enabled: boolean) {
      if (this.watchingDom === enabled) return;
      this.watchingDom = enabled;
      const { doc, win } = this;
      if (!enabled) {
        for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
        this.mo?.disconnect();
        win.removeEventListener('popstate', this.onRouteChange);
        doc.removeEventListener('reddit:route', this.onRouteChange);
        doc.removeEventListener('toggle', this.onDetailsToggle, true);
        doc.removeEventListener('pointerdown', this.onPointerDownMenu, true);
        doc.removeEventListener('visibilitychange', this.onVisible);
        win.removeEventListener('pageshow', this.onPageShow);
        return;
      }
      doc.addEventListener('toggle', this.onDetailsToggle, true);
      doc.addEventListener('pointerdown', this.onPointerDownMenu, true);
      doc.addEventListener('visibilitychange', this.onVisible);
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
            const added: Element[] = [],
              removed: Element[] = [];
            for (const r of records) {
              for (const n of r.addedNodes) if (n.nodeType === 1 && n.isConnected) added.push(n as Element);
              for (const n of r.removedNodes) if (n.nodeType === 1) removed.push(n as Element);
            }
            if (added.length || removed.length) this.onMutations(added, removed);
            this.notePageArrival(records);
          });
          this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
        }
      }
    }

    syncStyles(active: boolean) {
      const on = Boolean(active);
      const css = this.win?.RTContentMuteStyles || globalThis.RTContentMuteStyles || '';
      if (on && !css) return;
      if (this.stylesAdopted === on) return;
      this.stylesAdopted = on;
      adoptCss(this.doc, STYLE_ID, on ? css : '');
    }

    configure(raw?: Partial<RTSettings> | Record<string, unknown> | null) {
      if (this.dead) return this.settings;
      const prev = this.settings;
      const next = normalizeSettings(raw || {});
      this.settings = next;
      this.watchDom(next.contentMuting);

      this.watchSelection(next.contentMuting && next.muteSelection && this.touchOnly());

      if (!next.contentMuting) {
        if (prev.contentMuting) this.teardownAll();
        if (!this.manager?.dialog?.isConnected) this.syncStyles(false);
        return next;
      }

      this.syncStyles(true);
      if (!this.storeLoaded) this.loadStore();
      this.applyAll();
      return next;
    }

    touchOnly() {
      return Boolean(this.win.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches);
    }

    onRoute() {
      if (this.dead) return;
      const nextKey = (this.win.location?.pathname || '') + (this.win.location?.search || '');
      if (nextKey !== this.lastRouteKey) {
        this.lastRouteKey = nextKey;
        // Muted posts being shown stay on screen with the outgoing feed until Reddit replaces it.
        const outgoing = this.peekActive && this.peekBar?.isConnected ? this.peekBar : null;
        if (
          outgoing &&
          this.doc.querySelector('shreddit-feed [data-rt-muted="true"]') &&
          postIdFromPath(this.win.location?.pathname || '')
        )
          this.peekLeaving = this.doc.querySelector('shreddit-feed');
        else this.setPeek(false, { rescan: false });
        this.openPost = null;
        this.openPostBanner?.remove();
        this.openPostBanner = null;
        this.peekBar?.remove();
        this.peekBar = null;
        this.dismissedBanners.clear();
      }
      if (this.settings.contentMuting) this.scheduleScan();
    }

    onMutations(added: Element[] | undefined, removed: Element[] | undefined) {
      if (this.dead || !this.settings.contentMuting) return;
      if (this.peekLeaving && !this.peekLeaving.isConnected) {
        this.peekLeaving = null;
        this.setPeek(false, { rescan: false });
      }
      let gone = false;
      const marker = '[data-rt-muted="true"], [data-rt-muted-comment]';
      for (const root of this.mutedCounts.mutedPostCount || this.mutedCounts.mutedCommentCount || this.peekBar
        ? removed || []
        : []) {
        if (root.isConnected) continue;
        if (root.matches?.(marker)) gone = this.trackMuted(root, false) || gone;
        for (const unit of root.querySelectorAll?.(marker) || []) gone = this.trackMuted(unit, false) || gone;
        if (this.peekBar && (root === this.peekBar || root.contains?.(this.peekBar))) gone = true;
      }
      if (this.doc.hidden) {
        this.hiddenPending = true;
        return;
      }
      if (this.nextExpiry && Date.now() >= this.nextExpiry) {
        this.applyAll();
        return;
      }
      if (!this.compiled.active.length || (!this.surfaceOn() && !this.peekBar)) return;
      const found = new Set<Element>();
      for (const root of added || []) {
        // A post or comment, what is inside one that was already here (its text arriving later), or a batch of them.
        const host = root.closest?.(UNITS);
        if (host && !root.closest('[data-rt-ui="mute-placeholder"], .rt-mute-meta-chip')) found.add(host);
        if (root.firstElementChild) for (const unit of root.querySelectorAll(UNITS)) found.add(unit);
        if (
          root.matches?.(
            'shreddit-comment-tree, shreddit-feed, .rt-community-controls, [data-rt-ui="unread-bar"]'
          ) ||
          root.querySelector?.('shreddit-comment-tree, shreddit-feed, .rt-community-controls')
        )
          gone = true;
      }
      if (found.size) this.applyTo(found);
      else if (gone) this.refreshPeekBar();
    }

    scheduleScan() {
      if (this.dead || !this.settings.contentMuting) return;
      if (this.doc.hidden) {
        this.hiddenPending = true;
        return;
      }
      if (this.scanFrame) return;
      const raf = this.win.requestAnimationFrame || ((fn: () => void) => this.win.setTimeout(fn, 16));
      this.scanFrame = raf(() => {
        this.scanFrame = 0;
        if (!this.dead && this.settings.contentMuting) this.applyAll();
      });
    }

    // Every post and comment on the page: a new page, rule or setting. Changes to the page go through applyTo().
    applyAll() {
      if (this.dead || !this.settings.contentMuting) return;
      if (this.nextExpiry && Date.now() >= this.nextExpiry) {
        this.store = Model.normalizeStore(this.store, { pruneExpired: true, now: Date.now() });
        this.compileStore();
      }
      const any =
        this.compiled.active.length ||
        this.peekBar ||
        this.openPostBanner ||
        this.mutedCounts.mutedPostCount ||
        this.mutedCounts.mutedCommentCount;
      if (!any) return;
      this.openPost = null;
      this.applyTo(this.doc.querySelectorAll(UNITS));
    }

    // Where the posts on screen are. While Reddit still shows the old page for a new address, they are where they were.
    surfaceOn() {
      if (
        !this.shownSurface ||
        !globalThis.RTPageArrival?.leaving((this.arrivalAgain ||= () => this.scheduleScan()))
      ) {
        this.shownSurface = PostModel?.surfaceOf
          ? PostModel.surfaceOf(this.win.location?.pathname || '/')
          : 'home';
      }
      return PostModel?.surfaceOn ? PostModel.surfaceOn(this.settings, 'mute', this.shownSurface) : true;
    }

    applyTo(units: Iterable<Element>) {
      this.here = this.surfaceOn();
      const pathname = this.win.location?.pathname || '';
      const where = {
        ctxSub: contextSubredditFromPath(pathname),
        profileUser: profileUserFromPath(pathname),
        openPostId: postIdFromPath(pathname),
        permCid: permalinkCommentId(pathname)
      };
      let changed = false;
      for (const unit of units) {
        if (!unit.isConnected) continue;
        const did =
          unit.localName === 'shreddit-comment'
            ? this.applyComment(unit, where)
            : unit.localName === 'shreddit-profile-comment'
              ? this.applyProfileComment(unit, where)
              : this.applyPost(unit, where);
        if (did) changed = true;
      }
      this.syncOpenPostBanner(this.openPost?.card, where.openPostId, this.openPost?.hit);
      const counts = this.refreshPeekBar();
      if (changed) this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied', { detail: counts }));
    }

    setHidden(unit: Element, hit: RTMuteHit | null | false | undefined) {
      this.trackMuted(unit, Boolean(hit));
      if (hit) {
        if (this.peekActive) globalThis.RTSmoothScroll?.reveal?.(unit);
        if (
          unit.getAttribute('data-rt-muted') === 'true' &&
          unit.getAttribute('data-rt-muted-reason') === hit.reason
        )
          return false;
        unit.setAttribute('data-rt-muted', 'true');
        unit.setAttribute('data-rt-muted-reason', hit.reason);
        return true;
      }
      if (!unit.hasAttribute('data-rt-muted')) return false;
      unit.removeAttribute('data-rt-muted');
      unit.removeAttribute('data-rt-muted-reason');
      globalThis.RTSmoothScroll?.reveal?.(unit);
      return true;
    }

    applyPost(card: Element, { ctxSub, profileUser, openPostId }: MuteWhere) {
      const meta = extractPostMeta(card, this.settings.muteHidePostBody, profileUser);
      const hit =
        this.here &&
        Model.matchPost(this.compiled, meta, {
          includeBody: this.settings.muteHidePostBody,
          contextSubreddit: ctxSub,
          contextUser: profileUser
        });
      if (openPostId && meta.id === openPostId && !card.closest('shreddit-feed')) {
        // NEVER hide the currently open post page! Show a non-destructive notice instead.
        this.openPost = hit && !this.dismissedBanners.has(openPostId) ? { card, hit } : null;
        return this.setHidden(card.closest('article') || card, null);
      }
      return this.setHidden((card.tagName === 'SHREDDIT-POST' && card.closest('article')) || card, hit);
    }

    applyProfileComment(el: Element, { ctxSub, profileUser }: MuteWhere) {
      const hit =
        this.here &&
        Model.matchComment(this.compiled, extractProfileCommentMeta(el, profileUser, ctxSub), {
          contextSubreddit: ctxSub,
          contextUser: profileUser
        });
      return this.setHidden(el.closest('article') || el, hit);
    }

    applyComment(comment: Element, { ctxSub, permCid }: MuteWhere) {
      const meta =
        this.here &&
        this.compiled.hasCommentRules &&
        extractCommentMeta(comment, ctxSub, this.compiled.hasCommentBodyRules);
      const hit = meta && Model.matchComment(this.compiled, meta, { contextSubreddit: ctxSub });
      if (!hit || this.revealedComments.has(comment)) {
        // Most comments match nothing and carry nothing of ours: there is nothing to look for in them.
        return this.applied.has(comment) ? this.restoreComment(comment) : false;
      }
      this.applied.add(comment);
      const changed = this.applyCommentMute(comment, hit, {
        isTargetPermalink: Boolean(permCid && meta.thingId === permCid)
      });
      this.trackMuted(comment, true);
      return changed;
    }

    trackMuted(unit: Element, muted: boolean) {
      if (this.mutedUnits.has(unit) === muted) return false;
      const count = unit.localName === 'shreddit-comment' ? 'mutedCommentCount' : 'mutedPostCount';
      if (muted) this.mutedUnits.add(unit);
      else this.mutedUnits.delete(unit);
      this.mutedCounts[count] += muted ? 1 : -1;
      return true;
    }

    refreshPeekBar() {
      const onPost = Boolean(postIdFromPath(this.win.location?.pathname || ''));
      const { mutedPostCount, mutedCommentCount } = this.mutedCounts;
      this.syncPeekBar(onPost ? mutedCommentCount : mutedPostCount, onPost);
      return { mutedPostCount, mutedCommentCount };
    }

    applyCommentMute(
      comment: Element,
      hit: RTMuteHit,
      { isTargetPermalink = false }: { isTargetPermalink?: boolean } = {}
    ) {
      let action = this.settings.muteCommentAction;
      const replies = this.settings.muteCommentReplies;
      // Never silently vanish a directly linked permalink comment; downgrade to 1-tap placeholder.
      if (isTargetPermalink && action === 'hide') action = 'placeholder';

      const details = directDetails(comment);
      const mark = (kind: string) => {
        if (
          comment.getAttribute('data-rt-muted-comment') === kind &&
          comment.getAttribute('data-rt-muted-reason') === hit.reason
        )
          return false;
        comment.setAttribute('data-rt-muted-comment', kind);
        comment.setAttribute('data-rt-muted-reason', hit.reason);
        return true;
      };
      let changed = false;

      if (
        (action === 'hide' && replies !== 'keep') ||
        (action === 'placeholder' && replies === 'hide' && !isTargetPermalink)
      ) {
        this.removeCommentPlaceholder(comment);
        this.removeCommentMetaChip(comment);
        comment.removeAttribute('data-rt-muted-comment');
        return this.setHidden(comment, hit);
      }

      if (comment.hasAttribute('data-rt-muted')) {
        comment.removeAttribute('data-rt-muted');
        comment.removeAttribute('data-rt-muted-reason');
        changed = true;
      }

      if (action === 'collapse' || (action === 'placeholder' && replies === 'collapse')) {
        this.removeCommentPlaceholder(comment);
        if (details && details.open) {
          details.open = false;
          details.removeAttribute('open');
          this.autoCollapsedComments.add(comment);
          changed = true;
        }
        if (mark('collapsed')) changed = true;
        this.ensureCommentMetaChip(comment, `Muted (${hit.reason})`);
        return changed;
      }

      // Hide only this comment's body/actionRow via placeholder while keeping #comment-children intact!
      this.removeCommentMetaChip(comment);
      if (mark('placeholder')) changed = true;
      this.ensureCommentPlaceholder(comment, hit.reason);
      return changed;
    }

    ensureCommentPlaceholder(comment: Element, reason: string) {
      const slot = ownCommentSlot(comment);
      if (!slot || !slot.parentElement) return;
      let bar = slot.parentElement.querySelector<HTMLElement>(':scope > [data-rt-mute-placeholder="true"]');
      if (!bar) {
        bar = this.doc.createElement('div');
        bar.className = 'rt-mute-comment-placeholder';
        bar.setAttribute('data-rt-mute-placeholder', 'true');
        bar.setAttribute('data-rt-ui', 'mute-placeholder');
        const label = this.doc.createElement('span');
        label.className = 'rt-mute-placeholder-text';
        const btn = this.doc.createElement('button');
        btn.type = 'button';
        btn.className = 'rt-mute-inline-btn';
        btn.textContent = 'Show';
        btn.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.revealedComments.add(comment);
          this.restoreComment(comment);
          this.refreshPeekBar();
          this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied'));
        });
        bar.append(muteIconSvg(this.doc, 15), label, btn);
        slot.before(bar);
      }
      const text = `Muted comment (${reason})`;
      const label = bar.querySelector('.rt-mute-placeholder-text');
      if (label && label.textContent !== text) label.textContent = text;
    }

    removeCommentPlaceholder(comment: Element) {
      const slot = ownCommentSlot(comment);
      slot?.parentElement?.querySelector(':scope > [data-rt-mute-placeholder="true"]')?.remove();
    }

    ensureCommentMetaChip(comment: Element, text: string) {
      const meta = ownCommentMeta(comment);
      if (!meta) return;
      let chip = meta.querySelector<HTMLElement>('[data-rt-mute-chip="true"]');
      if (!chip) {
        chip = this.doc.createElement('span');
        chip.className = 'rt-mute-meta-chip';
        chip.setAttribute('data-rt-mute-chip', 'true');
        meta.append(chip);
      }
      if (chip.textContent !== text) chip.textContent = text;
    }

    removeCommentMetaChip(comment: Element) {
      const meta = ownCommentMeta(comment);
      meta?.querySelector('[data-rt-mute-chip="true"]')?.remove();
    }

    restoreComment(comment: Element) {
      this.trackMuted(comment, false);
      let changed = false;
      this.applied.delete(comment);
      if (comment.hasAttribute('data-rt-muted')) {
        comment.removeAttribute('data-rt-muted');
        comment.removeAttribute('data-rt-muted-reason');
        changed = true;
      }
      if (comment.hasAttribute('data-rt-muted-comment')) {
        comment.removeAttribute('data-rt-muted-comment');
        comment.removeAttribute('data-rt-muted-reason');
        changed = true;
      }
      this.removeCommentPlaceholder(comment);
      this.removeCommentMetaChip(comment);
      if (this.autoCollapsedComments.has(comment)) {
        this.autoCollapsedComments.delete(comment);
        const details = directDetails(comment);
        if (details && !details.open) {
          details.open = true;
          details.setAttribute('open', '');
          changed = true;
        }
      }
      return changed;
    }

    handleDetailsToggle(event: Event) {
      if (this.dead || !this.settings.contentMuting) return;
      const details = event?.target as HTMLDetailsElement | null;
      if (!details || details.tagName !== 'DETAILS' || !details.open) return;
      const comment = details.parentElement;
      if (comment?.tagName === 'SHREDDIT-COMMENT' && this.autoCollapsedComments.has(comment)) {
        // User manually expanded a mute-collapsed comment; respect their choice for this view!
        this.autoCollapsedComments.delete(comment);
        this.revealedComments.add(comment);
        this.restoreComment(comment);
        this.refreshPeekBar();
      }
    }

    syncOpenPostBanner(
      postEl: Element | null | undefined,
      postId: string,
      hit: RTMuteHit | null | undefined
    ) {
      if (!postEl || !hit || !postId) {
        this.openPostBanner?.remove();
        this.openPostBanner = null;
        return;
      }
      if (!this.openPostBanner) {
        const banner = this.doc.createElement('div');
        banner.className = 'rt-mute-open-post-banner';
        banner.setAttribute('data-rt-ui', 'mute-open-banner');
        banner.setAttribute('role', 'status');
        const text = this.doc.createElement('span');
        const dismiss = this.doc.createElement('button');
        dismiss.type = 'button';
        dismiss.className = 'rt-mute-inline-btn';
        dismiss.textContent = 'Dismiss';
        dismiss.addEventListener('click', () => {
          this.dismissedBanners.add(postId);
          banner.remove();
          this.openPostBanner = null;
        });
        banner.append(text, dismiss);
        this.openPostBanner = banner;
      }
      const msg = `This post matches your mute rule (${hit.reason}).`;
      const span = this.openPostBanner.querySelector('span');
      if (span && span.textContent !== msg) span.textContent = msg;
      if (this.openPostBanner.nextElementSibling !== postEl) {
        postEl.before(this.openPostBanner);
      }
    }

    syncPeekBar(count: number, isPostPage: boolean) {
      if (!this.settings.muteShowPeek || count <= 0) {
        this.peekBar?.remove();
        this.peekBar = null;
        if (count <= 0 && this.peekActive && !this.peekLeaving) this.setPeek(false, { rescan: false });
        return;
      }

      // Phones: a small count in a row that is already there (Sort & filter, the new-comments bar), with the rest in a
      // sheet. Computers: a bar.
      const phone = isPhone(this.win) && Boolean(this.win.RTFeedSheet || globalThis.RTFeedSheet);
      const controlsRow = !isPostPage ? this.doc.querySelector('.rt-community-controls') : null;
      const unreadBar = isPostPage ? this.doc.querySelector('[data-rt-ui="unread-bar"]') : null;
      const mountTarget = isPostPage
        ? unreadBar || this.doc.querySelector('shreddit-comment-tree')
        : controlsRow ||
          this.doc.querySelector('shreddit-feed') ||
          this.doc.querySelector('[data-testid="search-sdui-post"]')?.parentElement;
      if (!mountTarget) return;

      if (!this.peekBar) {
        const bar = this.doc.createElement('div');
        bar.className = 'rt-mute-peek-bar';
        bar.setAttribute('data-rt-ui', 'mute-peek');
        const label = this.doc.createElement('span');
        label.className = 'rt-mute-peek-label';
        const showBtn = this.doc.createElement('button');
        showBtn.type = 'button';
        showBtn.className = 'rt-mute-peek-action';
        showBtn.dataset.rtMutePeekToggle = 'true';
        showBtn.addEventListener('click', () => {
          if (this.peekBar?.dataset.phone === 'true') this.openPeekSheet();
          else this.setPeek(!this.peekActive);
        });
        const manageBtn = this.doc.createElement('button');
        manageBtn.type = 'button';
        manageBtn.className = 'rt-mute-peek-action rt-mute-peek-action-subtle';
        manageBtn.dataset.rtMuteManage = 'true';
        manageBtn.textContent = 'Filters';
        manageBtn.title = 'Manage mute rules';
        manageBtn.addEventListener('click', () => this.openMuteManager());
        const chip = this.doc.createElement('button');
        chip.type = 'button';
        chip.className = 'rt-mute-peek-chip';
        chip.setAttribute('aria-haspopup', 'dialog');
        const chipCount = this.doc.createElement('span');
        const chipWord = this.doc.createElement('span');
        chipWord.className = 'rt-mute-peek-word';
        chip.append(muteIconSvg(this.doc, 14), chipCount, chipWord);
        chip.addEventListener('click', () => this.openPeekSheet());
        bar.append(muteIconSvg(this.doc, 15), label, showBtn, manageBtn, chip);
        this.peekBar = bar;
      }

      const noun = isPostPage ? (count === 1 ? 'comment' : 'comments') : count === 1 ? 'post' : 'posts';
      const label = this.peekBar.querySelector('.rt-mute-peek-label');
      const showBtn = this.peekBar.querySelector('[data-rt-mute-peek-toggle]');
      this.peekBar.dataset.active = this.peekActive ? 'true' : 'false';
      this.peekBar.dataset.phone = phone ? 'true' : 'false';
      const chip = this.peekBar.querySelector<HTMLElement>('.rt-mute-peek-chip')!,
        inBar = Boolean(phone && unreadBar);
      this.peekBar.dataset.inBar = String(inBar);
      const [chipCount, chipWord] = chip.querySelectorAll('span'),
        word = this.peekActive ? ' shown' : ' muted';
      if (chipCount.textContent !== String(count)) chipCount.textContent = String(count);
      if (chipWord.textContent !== word) chipWord.textContent = word;
      chip.setAttribute('aria-label', `${count} muted ${noun}${this.peekActive ? ', shown' : ''}`);
      if (label) {
        const text = this.peekActive ? `Showing ${count} muted ${noun}` : `${count} muted ${noun}`;
        if (label.textContent !== text) label.textContent = text;
      }
      const action = this.peekActive ? 'Hide' : 'Show';
      if (showBtn && showBtn.textContent !== action) showBtn.textContent = action;

      if (phone && unreadBar) {
        // After the cutoff button, before the bar's own actions.
        const actions = unreadBar.querySelector('.rt-unread-actions');
        if (this.peekBar.parentElement !== unreadBar || this.peekBar.nextElementSibling !== actions)
          unreadBar.insertBefore(this.peekBar, actions);
      } else if (controlsRow) {
        if (this.peekBar.parentElement !== controlsRow) controlsRow.append(this.peekBar);
      } else if (!this.peekBar.isConnected || this.peekBar.nextElementSibling !== mountTarget) {
        mountTarget.before(this.peekBar);
      }
    }

    openPeekSheet() {
      const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet,
        chip = this.peekBar?.querySelector<HTMLElement>('.rt-mute-peek-chip');
      if (!Sheet || !chip) return;
      Sheet.open({
        title: chip
          .getAttribute('aria-label')!
          .replace(/, shown$/, '')
          .replace(/^./, (c) => c.toUpperCase()),
        returnFocus: chip,
        build: (_body, ui) => {
          ui.row({
            label: this.peekActive ? 'Hide them' : 'Show them',
            subtitle: 'On this page only',
            onSelect: () => {
              this.setPeek(!this.peekActive);
            }
          });
          ui.row({
            label: 'Mute words & filters',
            chevron: true,
            onSelect: () => {
              this.openMuteManager();
            }
          });
        }
      });
    }

    setPeek(active: boolean, { rescan = true }: { rescan?: boolean } = {}) {
      this.peekActive = Boolean(active);
      this.peekLeaving = null;
      if (this.peekActive) {
        this.doc.documentElement.setAttribute('data-rt-mute-peek', 'true');
        for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
          globalThis.RTSmoothScroll?.reveal?.(el);
        }
      } else {
        this.doc.documentElement.removeAttribute('data-rt-mute-peek');
      }
      if (rescan && this.settings.contentMuting) this.applyAll();
      // The row it sits in may need to fit the other word.
      this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied'));
    }

    // --- Quick Mute from Post ⋯ Menu + 5s Undo Toast ---

    handleMenuOpen(event: Event) {
      if (this.dead || !this.settings.contentMuting) return;
      const path = (event.composedPath?.() || []) as Element[];
      const menu = path.find((n) => n?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU');
      if (!menu) return;
      const post =
        menu.closest('shreddit-post') ||
        this.doc.querySelector(`shreddit-post[id="${menu.getAttribute('post-id') || ''}"]`);
      if (!post) return;
      const meta = extractPostMeta(post, false);
      if (!meta.author && !meta.subreddit) return;

      const author = Model.normalizeUsername(meta.author);
      // The community too where it is the one being browsed, or the post's own page: its rule applies everywhere else.
      const sub = meta.subreddit || '';
      // One row; its list offers the person, the community and the rest.
      const inject = () => {
        const portal = this.doc.querySelector('#post-overflow-menu-bottom-sheet') || menu;
        const slot = portal.querySelector('[slot="devvit-context-actions"]');
        if (!slot) return;
        // On phones every post shares one sheet: a row left from another post would mute that post's author.
        for (const item of slot.querySelectorAll<HTMLElement>('[data-rt-ui="mute-menu-action"]'))
          if (item.dataset.rtMutePost !== meta.id) item.remove();
        if (
          portal.querySelector('[data-rt-menu-action="mute"]') ||
          globalThis.RTPostMenuDOM?.holds?.(menu, '[data-rt-menu-action="mute"]')
        )
          return;
        const item = this.buildMenuAction('mute', 'Mute…', () =>
          this.openMuteChoices(menu, post, { author, sub })
        );
        item.dataset.rtMutePost = meta.id;
        slot.append(item);
        globalThis.RTPostMenuDOM?.reconcile?.(slot);
      };

      inject();
      this.win.setTimeout(inject, 120);
    }

    // After Reddit's menu closes (during the press it would keep itself open): a list at its ⋯ button, a sheet on phones.
    openMuteChoices(menu: Element, post: Element, { author, sub }: { author: string; sub: string }) {
      const at = globalThis.RTPostMenuDOM?.panelRect?.(menu);
      interface ChoiceRow {
        label: string;
        name?: string;
        icon: string;
        run: () => unknown;
      }
      const rows: ChoiceRow[] = [];
      if (author)
        rows.push({
          label: 'u/' + author,
          name: 'Mute u/' + author + '’s posts and comments',
          icon: 'user',
          run: () => this.quickMute({ kind: 'user', pattern: author, targets: ['title', 'comment'] })
        });
      if (sub)
        rows.push({
          label: 'r/' + sub,
          name: 'Mute posts in r/' + sub,
          icon: 'sub',
          run: () => this.quickMute({ kind: 'subreddit', pattern: sub, targets: ['title'] })
        });
      rows.push({ label: 'Words & filters…', icon: 'more', run: () => this.openMuteManager() });
      const F = this.win.RTFeedFilters || globalThis.RTFeedFilters,
        Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
      // The person's and the community's own pictures (from the page, or their hover cards), placeholders until then.
      const picture = (name: string) => {
        const s = F!.communityIcon(name, 20);
        F!.loadIcon?.(s);
        return s;
      };
      const lead = (row: ChoiceRow) =>
        row.icon === 'sub' && F?.communityIcon
          ? picture(sub)
          : row.icon === 'user' && F?.communityIcon
            ? picture('u_' + author)
            : F?.svgIcon?.(row.icon === 'user' ? 'profile-fill' : 'filter', 20) || muteIconSvg(this.doc, 20);
      this.win.setTimeout(() => {
        const button = menu.querySelector('button[aria-expanded="true"]') as HTMLElement | null;
        if (button) button.click();
        else
          this.doc
            .querySelector<HTMLElement>('#post-overflow-menu-bottom-sheet button[aria-label^="Close" i]')
            ?.click();
        if (isPhone(this.win) && Sheet) {
          Sheet.open({
            title: 'Mute',
            returnFocus: menu,
            build: (body, ui) => {
              for (const row of rows) {
                const el = ui.row({ label: row.label, icon: lead(row), onSelect: row.run });
                if (row.name) el?.setAttribute?.('aria-label', row.name);
              }
            }
          });
          return;
        }
        this.closeMuteChoices();
        const list = this.doc.createElement('div');
        list.className = 'rt-inline-menu rt-reverse-menu';
        list.dataset.rtUi = 'mute-choices';
        list.setAttribute('role', 'menu');
        list.setAttribute('aria-label', 'Mute');
        const ul = this.doc.createElement('ul');
        ul.className = 'rt-inline-menu-list';
        ul.setAttribute('role', 'presentation');
        for (const row of rows) {
          const li = this.doc.createElement('li');
          li.className = 'rt-inline-menu-item';
          li.setAttribute('role', 'menuitem');
          li.tabIndex = -1;
          const left = this.doc.createElement('span');
          left.className = 'rt-reverse-lead';
          const label = this.doc.createElement('span');
          label.className = 'rt-inline-menu-label';
          label.textContent = row.label;
          left.append(lead(row), label);
          li.append(left);
          // What each choice mutes is said to screen readers and on hover, not as text in the list.
          if (row.name) {
            li.setAttribute('aria-label', row.name);
            li.title = row.name;
          }
          const run = (event: Event) => {
            event.preventDefault();
            event.stopPropagation();
            this.closeMuteChoices();
            row.run();
          };
          li.addEventListener('click', run);
          li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') run(e);
            const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
            if (step) {
              e.preventDefault();
              const all = [...ul.children] as HTMLElement[];
              all[(all.indexOf(li) + step + all.length) % all.length].focus({ preventScroll: true });
            }
          });
          ul.append(li);
        }
        list.append(ul);
        (this.doc.body || this.doc.documentElement).append(list);
        const box = menu.getBoundingClientRect(),
          vw = this.win.innerWidth || 1024,
          vh = this.win.innerHeight || 768;
        const w = list.offsetWidth || 240,
          h = list.offsetHeight || 140;
        // Where Reddit's menu stood, as a submenu replacing it.
        if (at && globalThis.RTPostMenuDOM?.placeAt) globalThis.RTPostMenuDOM.placeAt(list, at, w, h);
        else {
          list.style.left = Math.max(8, Math.min(box.right - w, vw - w - 8)) + 'px';
          list.style.top =
            (box.bottom + 4 + h <= vh - 8 ? box.bottom + 4 : Math.max(8, box.top - h - 4)) + 'px';
        }
        const outside = (event: Event) => {
          const path = event.composedPath?.() || [];
          if (path.includes(list)) return;
          // ⋯ pressed again: the list closes, and Reddit's menu does not open in its place.
          if (path.includes(menu)) globalThis.RTPostMenuDOM?.swallowPress?.(event, menu);
          this.closeMuteChoices();
        };
        const keys = (event: KeyboardEvent) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            this.closeMuteChoices();
            menu.querySelector('button')?.focus({ preventScroll: true });
          }
        };
        const gone = () => this.closeMuteChoices();
        this.doc.addEventListener('pointerdown', outside, true);
        list.addEventListener('keydown', keys);
        this.win.addEventListener('scroll', gone, { passive: true, capture: true });
        this.muteChoices = {
          list,
          undo: () => {
            this.doc.removeEventListener('pointerdown', outside, true);
            this.win.removeEventListener('scroll', gone, { capture: true });
          }
        };
        (ul.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
      }, 0);
    }

    closeMuteChoices() {
      const open = this.muteChoices;
      if (!open) return;
      this.muteChoices = null;
      open.undo();
      open.list.remove();
    }

    buildMenuAction(key: string, labelText: string, onClick: () => void) {
      const li = this.doc.createElement('li');
      li.className = 'relative list-none mt-0';
      li.setAttribute('role', 'presentation');
      li.dataset.rtMenuAction = key;
      li.dataset.rtUi = 'mute-menu-action';
      const row = this.doc.createElement('div');
      row.className = MENU_ROW_CLS;
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      const lead = this.doc.createElement('span');
      lead.className = 'flex items-center gap-xs min-w-0 shrink';
      const iconBox = this.doc.createElement('span');
      iconBox.className = 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4';
      iconBox.append(globalThis.RTPostMenuDOM?.glyph?.('mute') || muteIconSvg(this.doc));
      const textWrap = this.doc.createElement('span');
      textWrap.className = 'flex items-center min-w-0 shrink py-[0.375rem]';
      const span = this.doc.createElement('span');
      span.className = 'text-body-2';
      span.textContent = labelText;
      textWrap.append(span);
      lead.append(iconBox, textWrap);
      row.append(lead);
      li.append(row);
      const run = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        globalThis.RTPostMenuDOM?.closeSubmenu?.(false);
        onClick();
      };
      row.addEventListener('click', run);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') run(e);
      });
      return li;
    }

    async quickMute(ruleInput: Partial<RTMuteRule>) {
      const res = await this.send({ action: 'add-rule', rule: ruleInput });
      if (!res?.ok || !res.rule) {
        this.showToast(res?.error || 'That could not be muted. Try again.');
        return false;
      }
      if (res.store) this.setStore(res.store, { scan: true });
      this.showUndoToast(res.rule, { duplicate: res.duplicate === true });
      return true;
    }

    // Text picked on the page, from the right-click menu or the button beside a touch selection. A word or short phrase
    // is muted at once, with Undo and Edit; a longer one opens the manager, since few posts repeat it word for word.
    muteSelection(text: unknown) {
      if (this.dead || !this.settings.contentMuting || !this.settings.muteSelection) return;
      const rule = Model.ruleFromText(text);
      if (!rule) {
        this.showToast('There is no word in that selection to mute.');
        return;
      }
      if (rule.long) this.openMuteManager({ prefill: rule });
      else this.quickMute(rule);
    }

    // Touch: there is no right-click menu to add to, so a button waits while text of a post or comment is selected.
    onSelectionChange() {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = this.win.setTimeout(() => this.syncSelectionButton(), 250);
    }

    syncSelectionButton() {
      const selection =
        this.settings.contentMuting && this.settings.muteSelection && !this.dead
          ? this.win.getSelection?.()
          : null;
      const node = selection && !selection.isCollapsed ? selection.anchorNode : null;
      const host = node && ((node.nodeType === 1 ? node : node.parentElement) as Element | null);
      const rule =
        host?.closest(UNITS) &&
        !host.closest('[contenteditable="true"], textarea, input, [data-rt-ui^="mute-"]')
          ? Model.ruleFromText(String(selection))
          : null;
      if (!rule) {
        this.selectionButton?.remove();
        this.selectionButton = null;
        return;
      }
      if (!this.selectionButton) {
        const btn = this.doc.createElement('button');
        btn.type = 'button';
        btn.className = 'rt-mute-selection';
        btn.setAttribute('data-rt-ui', 'mute-selection');
        // A press would clear the selection before the click could read it.
        for (const type of ['pointerdown', 'mousedown'])
          btn.addEventListener(type, (e) => e.preventDefault());
        btn.addEventListener('click', () => {
          const text = btn.dataset.rtText || '';
          this.win.getSelection?.()?.removeAllRanges?.();
          btn.remove();
          this.selectionButton = null;
          this.muteSelection(text);
        });
        btn.append(muteIconSvg(this.doc, 16), this.doc.createElement('span'));
        (this.doc.body || this.doc.documentElement).append(btn);
        this.selectionButton = btn;
      }
      this.selectionButton.dataset.rtText = String(selection).slice(0, 1000);
      this.selectionButton.lastElementChild!.textContent =
        'Mute ' + (rule.kind === 'keyword' ? `“${rule.pattern}”` : Model.reasonLabel(rule as RTMuteRule));
    }

    watchSelection(on: boolean) {
      if (on === Boolean(this.onSelection)) return;
      if (on) {
        this.onSelection = () => this.onSelectionChange();
        this.doc.addEventListener('selectionchange', this.onSelection);
        return;
      }
      this.doc.removeEventListener('selectionchange', this.onSelection!);
      this.onSelection = null;
      clearTimeout(this.selectionTimer);
      this.selectionButton?.remove();
      this.selectionButton = null;
    }

    // One message at a time, at the bottom of the window, gone after a few seconds.
    showToast(text: string, buttons: [string, string, () => unknown][] = []) {
      this.toast?.remove();
      clearTimeout(this.toastTimer);
      const toast = this.doc.createElement('div');
      toast.className = 'rt-mute-toast';
      toast.setAttribute('data-rt-ui', 'mute-toast');
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');

      const label = this.doc.createElement('span');
      label.textContent = text;
      toast.append(label);
      for (const [name, cls, run] of buttons) {
        const btn = this.doc.createElement('button');
        btn.type = 'button';
        btn.className = cls;
        btn.textContent = name;
        btn.addEventListener('click', () => {
          clearTimeout(this.toastTimer);
          toast.remove();
          if (this.toast === toast) this.toast = null;
          run();
        });
        toast.append(btn);
      }
      (this.doc.body || this.doc.documentElement).append(toast);
      this.toast = toast;
      this.toastTimer = this.win.setTimeout(() => {
        toast.remove();
        if (this.toast === toast) this.toast = null;
      }, 6000);
    }

    showUndoToast(rule: RTMuteRule, { duplicate = false }: { duplicate?: boolean } = {}) {
      const label =
        rule.kind === 'keyword' && rule.matchMode !== 'regex' ? `“${rule.pattern}”` : Model.reasonLabel(rule);
      this.showToast(
        duplicate ? `${label} is already muted` : `Muted ${label}`,
        (
          [
            ['Edit', 'rt-mute-toast-edit', () => this.openMuteManager({ edit: rule.id })],
            [
              'Undo',
              'rt-mute-toast-undo',
              async () => {
                const res = await this.send({ action: 'remove-rule', id: rule.id });
                if (res?.ok && res.store) this.setStore(res.store, { scan: true });
              }
            ]
          ] as [string, string, () => unknown][]
        ).filter(([name]) => !duplicate || name === 'Edit')
      );
    }

    // --- Native Reddit Mute Rules Manager (rpl-modal-card + RTFeedFilters.subredditPanel + RTFeedSheet) ---

    checkManagerFragment() {
      if (this.dead || this.win.location?.hash !== '#rt-mutes') return;
      try {
        this.win.history.replaceState(
          this.win.history.state,
          '',
          this.win.location.pathname + this.win.location.search
        );
      } catch {}
      this.openMuteManager();
    }

    async fetchCommunitySuggestions(query = '', signal?: AbortSignal): Promise<CommunityEntry[]> {
      const base = collectPageCommunities(this.doc, this.win);
      const map = new Map<string, CommunityEntry>(base.map((e) => [e.key.toLowerCase(), e]));
      for (const r of this.store.rules || []) {
        if (r.kind === 'subreddit') {
          const k = r.pattern.toLowerCase();
          if (!map.has(k))
            map.set(k, {
              key: r.pattern,
              count: 0,
              icon: globalThis.RTCommunityIcons?.peek?.(r.pattern) || ''
            });
        }
        for (const sub of r.subreddits || []) {
          const k = sub.toLowerCase();
          if (!map.has(k))
            map.set(k, { key: sub, count: 0, icon: globalThis.RTCommunityIcons?.peek?.(sub) || '' });
        }
      }
      const cleanQ = String(query || '')
        .trim()
        .replace(/^\/?r\//i, '');
      type RaffleBridge = {
        bridgeRead?: (
          request: { action: string; query: string },
          options: { signal?: AbortSignal; timeout: number }
        ) => Promise<
          { entries?: { key?: string; icon?: string; count?: number | string }[] } | null | undefined
        >;
      };
      const bridgeRead =
        (this.win.RTRaffle as RaffleBridge | undefined)?.bridgeRead ||
        (globalThis.RTRaffle as RaffleBridge | undefined)?.bridgeRead;
      if (bridgeRead && (cleanQ.length >= 2 || cleanQ === '')) {
        try {
          const remote = await bridgeRead(
            { action: 'community-suggestions', query: cleanQ },
            { signal, timeout: 8000 }
          );
          for (const entry of remote?.entries || []) {
            const sub = Model.normalizeSubreddit(entry?.key);
            if (!sub) continue;
            const prev = map.get(sub);
            const icon = entry?.icon || prev?.icon || globalThis.RTCommunityIcons?.peek?.(sub) || '';
            map.set(sub, {
              key: entry.key || sub,
              count: Math.max(prev?.count || 0, Number(entry.count) || 0),
              matched: Boolean(cleanQ),
              icon
            });
          }
        } catch {}
      }
      return [...map.values()].sort(
        (a, b) =>
          Number(Boolean(b.matched)) - Number(Boolean(a.matched)) ||
          b.count - a.count ||
          a.key.localeCompare(b.key)
      );
    }

    closeManagerPopup(restoreFocus = true) {
      const m = this.manager;
      const p = m?.popup;
      if (!p) return;
      m.popup = null;
      clearTimeout(p.searchTimer);
      if (p.outside) this.doc.removeEventListener('pointerdown', p.outside, true);
      if (p.place) {
        this.win.removeEventListener('resize', p.place);
        this.win.removeEventListener('scroll', p.place, true);
      }
      if (p.onKey) p.el?.removeEventListener('keydown', p.onKey, true);
      p.button?.setAttribute('aria-expanded', 'false');
      if (p.sheet) {
        p.sheet.close();
        return;
      }
      p.el?.remove();
      if (restoreFocus && p.button?.isConnected) p.button.focus({ preventScroll: true });
    }

    closeMuteManager() {
      const m = this.manager;
      if (!m) return;
      this.closeManagerPopup(false);
      m.media?.removeEventListener?.('change', m.onMedia);
      m.controller?.abort?.();
      this.manager = null;
      try {
        m.dialog.close();
      } catch {}
      m.dialog.remove();
      if (!this.settings.contentMuting) this.syncStyles(false);
    }

    // edit: a rule's id, opened ready to change. prefill: the start of a new rule, as {kind, pattern, matchMode}.
    openMuteManager({ edit = '', prefill = null }: RTContentMuteManagerStart = {}): MuteManager | null {
      if (this.dead) return null;
      this.syncStyles(true);
      if (this.manager?.dialog?.isConnected) {
        this.manager.start({ edit, prefill });
        return this.manager;
      }

      const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
      const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
      type Made<K extends string> = K extends keyof HTMLElementTagNameMap
        ? HTMLElementTagNameMap[K]
        : HTMLElement;
      const make = <K extends string>(tag: K, cls?: string, text?: string): Made<K> => {
        const el = tag.includes('-') ? parsedCustomElement(this.doc, tag, cls) : this.doc.createElement(tag);
        if (!tag.includes('-') && cls) el.className = cls;
        if (text != null && text !== '') el.textContent = text;
        return el as Made<K>;
      };

      const dialog = make('dialog', 'rt-raffle-dialog rt-redact-dialog rt-mute-dialog');
      dialog.setAttribute('data-rt-ui', 'mute-manager');
      dialog.setAttribute('aria-labelledby', 'rt-mute-manager-title');
      const card = make('rpl-modal-card', 'rt-raffle-card');
      card.setAttribute('appearance', 'modal');

      const head = make('div', 'rt-dialog-head');
      head.slot = 'title';
      const h2 = make('h2', 'rt-dialog-title m-0 text-neutral-content-strong', 'Mute words & filters');
      h2.id = 'rt-mute-manager-title';
      head.append(h2);

      const closeBtn = make(
        'button',
        'rt-dialog-close button-small button-secondary icon items-center justify-center button inline-flex'
      );
      closeBtn.type = 'button';
      closeBtn.slot = 'close-button';
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.append(closeIconSvg(this.doc, 16));

      const body = make('div', 'rt-raffle-body');
      const form = make('form', 'rt-raffle-form');
      form.noValidate = true;

      type DraftExpiry = 'keep' | 'never' | '24h' | '7d' | '30d';
      const draft: {
        editId: string;
        kind: RTMuteKind;
        matchMode: RTMuteMatchMode;
        scope: RTMuteScope;
        expiry: DraftExpiry;
        expiresAt: number;
        targets: Set<RTMuteTarget>;
        subreddits: string[];
        allowlist: string[];
      } = {
        editId: '',
        kind: 'keyword',
        matchMode: 'word',
        scope: 'everywhere',
        expiry: 'never',
        expiresAt: 0,
        targets: new Set<RTMuteTarget>(['title', 'comment']),
        subreddits: [],
        allowlist: [...(this.store.allowlistSubreddits || [])]
      };

      const KINDS: [RTMuteKind, string, string][] = [
        ['keyword', 'Words', 'text-post'],
        ['user', 'Users', 'profile-fill'],
        ['subreddit', 'Communities', 'community-fill'],
        ['domain', 'Domains', 'link'],
        ['flair', 'Flairs', 'tag']
      ];
      const KIND_ICON = Object.fromEntries(KINDS.map(([key, , icon]) => [key, icon])) as Record<
        RTMuteKind,
        string
      >;
      const MODE_LABELS: Record<RTMuteMatchMode, string> = {
        word: 'Whole word',
        contains: 'Contains',
        regex: 'Safe regex'
      };
      const SCOPE_LABELS: Record<RTMuteScope, string> = {
        everywhere: 'Everywhere',
        onlyOn: 'Only in communities',
        everywhereBut: 'Except in communities'
      };
      const EXPIRY_LABELS: Record<DraftExpiry, string> = {
        keep: 'Keep its end date',
        never: 'Permanent',
        '24h': '24 hours',
        '7d': '7 days',
        '30d': '30 days'
      };
      const TARGET_LABELS: Record<RTMuteTarget, string> = {
        title: 'Titles',
        comment: 'Comments',
        body: 'Post text'
      };

      const icon = (name: string, size = 20) => F?.svgIcon?.(name, size) || muteIconSvg(this.doc, size);
      // A community's own icon, its placeholder until it is known. Loaded only once it is on screen: a list can hold
      // hundreds, and each unknown one is a request to Reddit.
      const seen =
        typeof this.win.IntersectionObserver === 'function'
          ? new this.win.IntersectionObserver((entries) => {
              for (const e of entries)
                if (e.isIntersecting) {
                  seen!.unobserve(e.target);
                  F?.loadIcon?.(e.target);
                }
            })
          : null;
      const subIcon = (sub: string, size = 20) => {
        const span = F?.communityIcon?.(sub, size) || make('span', 'rt-community-icon');
        span.setAttribute('aria-hidden', 'true');
        if (seen) seen.observe(span);
        else F?.loadIcon?.(span);
        return span;
      };
      const iconButton = (name: keyof typeof GLYPHS, label: string, cls = '') => {
        const btn = make('button', 'rt-mute-icon-btn ' + cls);
        btn.type = 'button';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.append(glyphSvg(this.doc, name, 16));
        return btn;
      };
      const section = (cls: string, titleText: string) => {
        const el = make('section', 'rt-mute-section ' + cls);
        const row = make('div', 'rt-mute-section-head');
        const h3 = make('h3', 'rt-mute-section-title', titleText);
        row.append(h3);
        el.append(row);
        return { el, row, h3 };
      };

      const controls: MuteManager['controls'] = {};
      const makeChoiceField = (name: string, labelText: string, iconName: string, initialLabel: string) => {
        const button = make('button', 'rt-redact-control');
        button.type = 'button';
        button.dataset.rtMuteControl = name;
        button.setAttribute('aria-label', labelText);
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        const caption = make('span', 'rt-redact-control-value', initialLabel);
        const caret = F?.svgIcon ? F.svgIcon('caret-down', 16)! : this.doc.createTextNode('▾');
        button.append(icon(iconName, 20), caption, caret);
        const wrap = make('div', 'rt-raffle-field');
        wrap.append(make('span', 'rt-raffle-label', labelText), button);
        controls[name] = { button, caption, wrap };
        return wrap;
      };

      // --- What to mute ---
      const kindRow = make('div', 'rt-mute-kinds');
      kindRow.setAttribute('role', 'radiogroup');
      kindRow.setAttribute('aria-label', 'What to mute');
      const kindButtons = new Map<RTMuteKind, HTMLButtonElement>();
      for (const [key, text, iconName] of KINDS) {
        const btn = make('button', 'rt-mute-kind');
        btn.type = 'button';
        btn.dataset.rtMuteKind = key;
        btn.setAttribute('role', 'radio');
        btn.append(icon(iconName, 16), make('span', '', text));
        btn.addEventListener('click', () => {
          draft.kind = key;
          if (key === 'subreddit') draft.subreddits = draft.scope === 'everywhere' ? draft.subreddits : [];
          setMsg('');
          syncDraftUI();
          btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
          if (!phone() && key !== 'subreddit') patternInput.focus({ preventScroll: true });
        });
        kindButtons.set(key, btn);
        kindRow.append(btn);
      }
      kindRow.addEventListener('keydown', (e) => {
        const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[
          e.key
        ];
        if (!step) return;
        e.preventDefault();
        const keys = KINDS.map((k) => k[0]);
        const next = kindButtons.get(keys[(keys.indexOf(draft.kind) + step + keys.length) % keys.length])!;
        draft.kind = next.dataset.rtMuteKind as RTMuteKind;
        syncDraftUI();
        next.focus({ preventScroll: true });
      });

      const patternInput = make('input', 'rt-mute-entry-input');
      patternInput.type = 'text';
      patternInput.autocomplete = 'off';
      patternInput.spellcheck = false;
      patternInput.maxLength = 200;
      patternInput.setAttribute('autocapitalize', 'none');
      patternInput.setAttribute('enterkeyhint', 'done');
      const entryIcon = make('span', 'rt-mute-entry-icon');
      const entryField = make('label', 'rt-mute-entry-field');
      entryField.append(entryIcon, patternInput);
      const subsField = makeChoiceField('subreddits', 'Communities', 'community-fill', 'Select communities');
      subsField.classList.add('rt-mute-full');
      const subsChips = make('div', 'rt-mute-chip-row');
      subsField.append(subsChips);
      const saveRuleBtn = make(
        'button',
        'rt-mute-add button-medium button-primary button inline-flex items-center justify-center',
        'Mute'
      );
      saveRuleBtn.type = 'submit';
      const cancelEditBtn = make(
        'button',
        'rt-mute-cancel button-medium button-secondary button inline-flex items-center justify-center',
        'Cancel'
      );
      cancelEditBtn.type = 'button';
      cancelEditBtn.hidden = true;
      const entrySlot = make('div', 'rt-mute-entry-slot');
      const entryRow = make('div', 'rt-mute-entry');
      entryRow.append(entrySlot, cancelEditBtn, saveRuleBtn);

      // --- How it applies: one line that says it, opened to change it ---
      const optionsBtn = make('button', 'rt-mute-options-toggle');
      optionsBtn.type = 'button';
      optionsBtn.setAttribute('aria-expanded', 'false');
      const optionsText = make('span', 'rt-mute-options-text');
      optionsBtn.append(
        icon('filter', 16),
        optionsText,
        F?.svgIcon ? F.svgIcon('caret-down', 16)! : this.doc.createTextNode('▾')
      );
      const options = make('div', 'rt-mute-grid');
      options.id = 'rt-mute-options';
      options.hidden = true;
      optionsBtn.setAttribute('aria-controls', options.id);
      const setOptions = (open: boolean | string) => {
        options.hidden = !open;
        optionsBtn.setAttribute('aria-expanded', String(open));
      };
      optionsBtn.addEventListener('click', () => setOptions(options.hidden));

      const unlessInput = make('input');
      unlessInput.type = 'text';
      unlessInput.placeholder = 'Words that keep it visible, separated by commas';
      unlessInput.autocomplete = 'off';
      unlessInput.spellcheck = false;
      const unlessWrap = make('label', 'rt-raffle-field rt-mute-full');
      unlessWrap.append(make('span', 'rt-raffle-label', 'Unless it contains'), unlessInput);
      const modeField = makeChoiceField('matchMode', 'Match style', 'search', MODE_LABELS.word);
      const expiryField = makeChoiceField('expiry', 'Duration', 'calendar', EXPIRY_LABELS.never);
      const scopeField = makeChoiceField('scope', 'Where to apply', 'browser', SCOPE_LABELS.everywhere);
      const targetsWrap = make('div', 'rt-raffle-field rt-mute-full');
      targetsWrap.append(make('span', 'rt-raffle-label', 'Look in'));
      const targetsRow = make('div', 'rt-mute-targets-row');
      const targetChips = new Map<RTMuteTarget, HTMLButtonElement>();
      for (const [key, text] of [
        ['title', 'Post titles'],
        ['comment', 'Comments'],
        ['body', 'Post text']
      ] as [RTMuteTarget, string][]) {
        const chip = make('button', 'rt-fsheet-chip', text);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          if (draft.targets.has(key)) draft.targets.delete(key);
          else draft.targets.add(key);
          if (!draft.targets.size) draft.targets.add('title');
          syncDraftUI();
        });
        targetChips.set(key, chip);
        targetsRow.append(chip);
      }
      targetsWrap.append(targetsRow);
      options.append(modeField, expiryField, targetsWrap, unlessWrap, scopeField);
      unlessInput.addEventListener('input', () => syncOptionsText());

      const status = make('p', 'rt-raffle-status text-12 text-neutral-content-weak m-0');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');

      const compose = make('section', 'rt-mute-compose');
      compose.setAttribute('aria-label', 'New rule');
      // Editing: said at the top of the form, with the rule's own picture and a way out.
      const editing = make('div', 'rt-mute-editing');
      editing.hidden = true;
      const editingLead = make('span', 'rt-mute-editing-lead');
      const editingText = make('span', 'rt-mute-editing-text');
      const editingCancel = make('button', 'rt-mute-link', 'Cancel');
      editingCancel.type = 'button';
      editing.append(
        glyphSvg(this.doc, 'edit', 16),
        make('span', 'rt-mute-editing-label', 'Editing'),
        editingLead,
        editingText,
        editingCancel
      );
      compose.append(editing, kindRow, entryRow, optionsBtn, options, status);

      // --- Rules ---
      const rulesPart = section('rt-mute-rules', 'Your rules');
      const rulesCount = make('span', 'rt-mute-count');
      rulesPart.h3.append(rulesCount);
      const importBtn = make('button', 'rt-mute-link', 'Import from RES');
      importBtn.type = 'button';
      importBtn.title = 'Import RES filteReddit JSON';
      const importFile = make('input');
      importFile.type = 'file';
      importFile.accept = '.json,.resbackup,application/json';
      importFile.hidden = true;
      rulesPart.row.append(importBtn, importFile);
      const tools = make('div', 'rt-mute-tools');
      const filterRow = make('div', 'rt-mute-filters');
      filterRow.setAttribute('role', 'group');
      filterRow.setAttribute('aria-label', 'Show rules for');
      const findField = make('label', 'rt-mute-find');
      const findInput = make('input');
      findInput.type = 'search';
      findInput.placeholder = 'Find a rule';
      findInput.autocomplete = 'off';
      findInput.setAttribute('aria-label', 'Find a rule');
      findField.append(icon('search', 16), findInput);
      tools.append(filterRow, findField);
      const rulesList = make('ul', 'rt-mute-list');
      rulesList.setAttribute('aria-label', 'Saved mute rules');
      rulesPart.el.append(tools, rulesList);
      const view = { kind: '', query: '' };
      findInput.addEventListener('input', () => {
        view.query = findInput.value.trim().toLowerCase();
        renderRuleList();
      });

      // --- Communities where nothing is muted ---
      const allowPart = section('rt-mute-allow', 'Never mute in');
      const allowlistField = makeChoiceField(
        'allowlist',
        'Never mute in these communities',
        'community-fill',
        'Add communities'
      );
      allowlistField.querySelector('.rt-raffle-label')!.remove();
      const allowChips = make('div', 'rt-mute-chip-row');
      allowlistField.prepend(allowChips);
      allowPart.el.append(allowlistField);

      form.append(compose, rulesPart.el, allowPart.el);
      body.append(form);

      const doneBtn = make(
        'button',
        'button-medium button-secondary button inline-flex items-center justify-center px-md',
        'Done'
      );
      doneBtn.type = 'button';
      doneBtn.slot = 'primary-button';
      card.append(head, closeBtn, body, doneBtn);
      dialog.append(card);
      this.doc.body.append(dialog);

      const media = this.win.matchMedia?.('(max-width: 639px)');
      const onMedia = () => {
        const small = Boolean(media?.matches);
        dialog.classList.toggle('rt-raffle-sheet', small);
        card.setAttribute('appearance', small ? 'bottom-sheet' : 'modal');
      };
      onMedia();
      media?.addEventListener?.('change', onMedia);

      const controller = new AbortController();
      controller.signal.addEventListener('abort', () => seen?.disconnect());
      const mState = {
        dialog,
        card,
        media,
        onMedia,
        controller,
        patternInput,
        popup: null,
        controls,
        historyEntries: null
      } as unknown as MuteManager;
      // Rules are not read while muting is off: the list fills in when they arrive.
      mState.sync = () => {
        if (this.manager !== mState) return;
        draft.allowlist = [...(this.store.allowlistSubreddits || [])];
        syncDraftUI();
        renderRuleList();
      };
      this.manager = mState;
      const phone = () => Boolean(this.win.matchMedia?.('(max-width: 767.98px)')?.matches);

      const setMsg = (msg: string, isError = false) => {
        status.textContent = msg;
        if (isError) status.dataset.error = 'true';
        else delete status.dataset.error;
      };

      const renderChips = (container: Element, list: string[], onRemove: (sub: string) => void) => {
        container.replaceChildren(
          ...list.map((sub) => {
            const chip = make('span', 'rt-mute-sub-chip');
            chip.append(subIcon(sub, 20), make('span', 'rt-mute-sub-name', 'r/' + sub));
            const x = make('button');
            x.type = 'button';
            x.setAttribute('aria-label', `Remove r/${sub}`);
            x.append(closeIconSvg(this.doc, 12));
            x.addEventListener('click', () => onRemove(sub));
            chip.append(x);
            return chip;
          })
        );
      };

      const syncOptionsText = () => {
        const isText = draft.kind === 'keyword' || draft.kind === 'flair';
        const parts = [];
        if (isText) parts.push(MODE_LABELS[draft.matchMode]);
        if (draft.kind === 'keyword')
          parts.push(
            [...targetChips.keys()]
              .filter((k) => draft.targets.has(k))
              .map((k) => TARGET_LABELS[k])
              .join(', ')
          );
        if (isText && unlessInput.value.trim()) parts.push('With exceptions');
        if (draft.kind !== 'subreddit')
          parts.push(
            draft.scope === 'everywhere' || !draft.subreddits.length
              ? SCOPE_LABELS[draft.scope]
              : `${draft.scope === 'onlyOn' ? 'Only in' : 'Except in'} ${draft.subreddits.length === 1 ? 'r/' + draft.subreddits[0] : draft.subreddits.length + ' communities'}`
          );
        parts.push(EXPIRY_LABELS[draft.expiry]);
        optionsText.textContent = parts.join(' · ');
      };

      const syncDraftUI = () => {
        const isText = draft.kind === 'keyword' || draft.kind === 'flair';
        const isSubKind = draft.kind === 'subreddit';
        for (const [key, btn] of kindButtons) {
          btn.setAttribute('aria-checked', String(key === draft.kind));
          btn.tabIndex = key === draft.kind ? 0 : -1;
        }
        modeField.hidden = !isText;
        targetsWrap.hidden = draft.kind !== 'keyword';
        unlessWrap.hidden = !isText;
        scopeField.hidden = isSubKind;
        subsField.hidden = !isSubKind && draft.scope === 'everywhere';
        // The community picker is what is muted, or where a rule applies: in the entry row or among the options.
        const main = isSubKind ? subsField : entryField;
        if (entrySlot.firstElementChild !== main) entrySlot.replaceChildren(main);
        if (!isSubKind && subsField.parentElement !== options) options.append(subsField);
        entryIcon.replaceChildren(icon(KIND_ICON[draft.kind], 20));

        const subsLabel = subsField.querySelector('.rt-raffle-label') as HTMLElement | null;
        if (subsLabel) {
          subsLabel.textContent =
            draft.scope === 'onlyOn' ? 'Only in these communities' : 'Except in these communities';
          subsLabel.hidden = isSubKind;
        }

        patternInput.placeholder =
          draft.kind === 'user'
            ? 'Username'
            : draft.kind === 'domain'
              ? 'example.com'
              : draft.kind === 'flair'
                ? 'Flair text'
                : draft.matchMode === 'regex'
                  ? 'Regular expression'
                  : 'Word or phrase';
        patternInput.setAttribute('aria-label', patternInput.placeholder);

        controls.matchMode.caption.textContent = MODE_LABELS[draft.matchMode] || 'Whole word';
        controls.scope.caption.textContent = SCOPE_LABELS[draft.scope] || 'Everywhere';
        controls.expiry.caption.textContent = EXPIRY_LABELS[draft.expiry] || 'Permanent';
        controls.subreddits.caption.textContent =
          isSubKind && draft.subreddits.length ? 'Add more communities' : 'Select communities';
        controls.allowlist.caption.textContent = 'Add communities';

        renderChips(subsChips, draft.subreddits, (sub) => {
          draft.subreddits = draft.subreddits.filter((s) => s !== sub);
          syncDraftUI();
        });
        renderChips(allowChips, draft.allowlist, async (sub) => {
          draft.allowlist = draft.allowlist.filter((s) => s !== sub);
          syncDraftUI();
          const res = await this.send({ action: 'set-allowlist', subreddits: draft.allowlist });
          if (res?.ok && res.store) this.setStore(res.store, { scan: true });
        });

        compose.dataset.editing = String(Boolean(draft.editId));
        editing.hidden = !draft.editId;
        const edited = draft.editId && (this.store.rules || []).find((r) => r.id === draft.editId);
        if (edited) {
          editingLead.replaceChildren(
            edited.kind === 'subreddit'
              ? subIcon(edited.pattern, 20)
              : edited.kind === 'user' && F?.communityIcon
                ? subIcon('u_' + edited.pattern, 20)
                : icon(KIND_ICON[edited.kind], 16)
          );
          editingText.textContent =
            edited.kind === 'keyword' || edited.kind === 'flair'
              ? edited.matchMode === 'regex'
                ? `/${edited.pattern}/`
                : edited.pattern
              : Model.reasonLabel(edited);
        }
        saveRuleBtn.textContent = draft.editId ? 'Save' : 'Mute';
        // The banner above has Cancel.
        cancelEditBtn.hidden = true;
        for (const [k, btn] of targetChips) btn.setAttribute('aria-pressed', String(draft.targets.has(k)));
        syncOptionsText();
      };

      const resetDraft = ({ keepKind = false } = {}) => {
        draft.editId = '';
        if (!keepKind) draft.kind = 'keyword';
        draft.matchMode = 'word';
        draft.scope = 'everywhere';
        draft.expiry = 'never';
        draft.expiresAt = 0;
        draft.targets = new Set(['title', 'comment']);
        draft.subreddits = [];
        patternInput.value = '';
        unlessInput.value = '';
        syncDraftUI();
      };

      const editRule = (rule: RTMuteRule) => {
        draft.editId = rule.id;
        draft.kind = rule.kind;
        draft.matchMode = rule.matchMode || 'word';
        draft.scope = rule.scope || 'everywhere';
        draft.expiresAt = rule.expiresAt > 0 ? rule.expiresAt : 0;
        draft.expiry = draft.expiresAt ? 'keep' : 'never';
        draft.targets = new Set<RTMuteTarget>(rule.targets?.length ? rule.targets : ['title', 'comment']);
        draft.subreddits = rule.kind === 'subreddit' ? [rule.pattern] : [...(rule.subreddits || [])];
        patternInput.value = rule.kind === 'subreddit' ? '' : rule.pattern;
        unlessInput.value = rule.unless || '';
        syncDraftUI();
        setOptions(true);
        setMsg('');
        renderRuleList();
        // The form is above the list: bring it back into view, keyboard or not.
        compose.scrollIntoView?.({ block: 'start' });
        if (!phone()) patternInput.focus({ preventScroll: true });
      };

      const timeLeft = (at: number) => {
        const hours = Math.max(1, Math.round((at - Date.now()) / 36e5));
        return hours < 48 ? `${hours}h left` : `${Math.round(hours / 24)} days left`;
      };

      const buildRule = (rule: RTMuteRule) => {
        const li = make('li', 'rt-mute-list-item');
        li.dataset.enabled = String(rule.enabled);
        li.dataset.kind = rule.kind;
        if (draft.editId === rule.id) li.dataset.editing = 'true';
        const name = Model.reasonLabel(rule);

        const lead = make('span', 'rt-mute-list-lead');
        lead.append(
          rule.kind === 'subreddit'
            ? subIcon(rule.pattern, 32)
            : rule.kind === 'user' && F?.communityIcon
              ? subIcon('u_' + rule.pattern, 32)
              : icon(KIND_ICON[rule.kind], 16)
        );

        const copy = make('div', 'rt-mute-list-copy');
        copy.append(
          make(
            'span',
            'rt-mute-list-title',
            rule.kind === 'keyword' || rule.kind === 'flair'
              ? rule.matchMode === 'regex'
                ? `/${rule.pattern}/`
                : rule.pattern
              : name
          )
        );
        const meta = make('span', 'rt-mute-list-meta');
        const tag = (text: string, cls = '') => {
          if (text) meta.append(make('span', 'rt-mute-tag ' + cls, text));
        };
        if (rule.kind === 'keyword' || rule.kind === 'flair') tag(MODE_LABELS[rule.matchMode]);
        if (rule.kind === 'keyword') tag((rule.targets || []).map((k) => TARGET_LABELS[k]).join(', '));
        if (rule.kind === 'user') tag('Posts and comments');
        if (rule.kind === 'domain') tag('Links to this site');
        if (rule.kind === 'flair') tag('Flair');
        if (rule.unless) tag(`Unless ${rule.unless}`);
        if (rule.expiresAt > 0) tag(timeLeft(rule.expiresAt), 'rt-mute-tag-time');
        if (draft.editId === rule.id) tag('Editing', 'rt-mute-tag-editing');
        copy.append(meta);
        if (rule.scope !== 'everywhere' && rule.subreddits?.length) {
          const where = make('span', 'rt-mute-where');
          const stack = make('span', 'rt-mute-stack');
          stack.append(...rule.subreddits.slice(0, 4).map((sub) => subIcon(sub, 18)));
          const names =
            rule.subreddits
              .slice(0, 2)
              .map((s) => 'r/' + s)
              .join(', ') + (rule.subreddits.length > 2 ? ` +${rule.subreddits.length - 2}` : '');
          where.append(
            stack,
            make('span', 'rt-mute-where-text', (rule.scope === 'onlyOn' ? 'Only in ' : 'Except in ') + names)
          );
          where.title = rule.subreddits.map((s) => 'r/' + s).join(', ');
          copy.append(where);
        }

        const actions = make('div', 'rt-mute-list-actions');
        const editBtn = iconButton('edit', `Edit ${name}`);
        editBtn.addEventListener('click', () => editRule(rule));
        const delBtn = iconButton('remove', `Delete ${name}`, 'rt-mute-icon-danger');
        delBtn.addEventListener('click', async () => {
          const at = [...rulesList.children].indexOf(li);
          const res = await this.send({ action: 'remove-rule', id: rule.id });
          if (!res?.ok || !res.store) {
            setMsg(res?.error || 'Could not delete the rule.', true);
            return;
          }
          this.setStore(res.store, { scan: true });
          if (draft.editId === rule.id) resetDraft();
          renderRuleList();
          setMsg(`${name} is no longer muted.`);
          const next = rulesList.children[Math.min(at, rulesList.children.length - 1)];
          ((next?.querySelector('.rt-mute-icon-danger') || doneBtn) as HTMLElement).focus({
            preventScroll: true
          });
        });
        const toggle = make('input', 'rt-mute-switch');
        toggle.type = 'checkbox';
        toggle.checked = rule.enabled;
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('aria-label', `Mute ${name}`);
        toggle.addEventListener('change', async () => {
          li.dataset.enabled = String(toggle.checked);
          const res = await this.send({ action: 'toggle-rule', id: rule.id, enabled: toggle.checked });
          if (res?.ok && res.store) {
            this.setStore(res.store, { scan: true });
            syncCount();
            return;
          }
          toggle.checked = !toggle.checked;
          li.dataset.enabled = String(toggle.checked);
          setMsg(res?.error || 'Could not update the rule.', true);
        });
        actions.append(editBtn, delBtn, toggle);
        li.append(lead, copy, actions);
        return li;
      };

      const syncCount = () => {
        const rules = this.store.rules || [],
          on = rules.filter((r) => r.enabled).length;
        rulesCount.textContent = !rules.length
          ? ''
          : on === rules.length
            ? String(on)
            : `${on} of ${rules.length} on`;
      };

      const renderRuleList = () => {
        const rules = this.store.rules || [];
        const counts = new Map<RTMuteKind, number>();
        for (const r of rules) counts.set(r.kind, (counts.get(r.kind) || 0) + 1);
        if (view.kind && !counts.has(view.kind as RTMuteKind)) view.kind = '';
        syncCount();
        // Filters and search come with a list long enough to need them.
        filterRow.hidden = counts.size < 2 || rules.length < 4;
        findField.hidden = rules.length < 8;
        if (findField.hidden) {
          view.query = '';
          findInput.value = '';
        }
        if (filterRow.hidden) view.kind = '';
        tools.hidden = filterRow.hidden && findField.hidden;
        filterRow.replaceChildren(
          ...(
            [['', 'All', ''], ...KINDS.filter(([key]) => counts.has(key))] as [
              RTMuteKind | '',
              string,
              string
            ][]
          ).map(([key, text]) => {
            const btn = make('button', 'rt-mute-filter', text);
            btn.type = 'button';
            btn.append(make('span', 'rt-mute-filter-count', String(key ? counts.get(key) : rules.length)));
            btn.setAttribute('aria-pressed', String(view.kind === key));
            btn.addEventListener('click', () => {
              view.kind = key;
              renderRuleList();
              (
                filterRow.children[
                  [...filterRow.children].findIndex((b) => b.getAttribute('aria-pressed') === 'true')
                ] as HTMLElement | undefined
              )?.focus({ preventScroll: true });
            });
            return btn;
          })
        );
        if (!rules.length) {
          const empty = make('li', 'rt-mute-empty');
          const art = make('span', 'rt-mute-empty-icon');
          art.append(muteIconSvg(this.doc, 24));
          empty.append(
            art,
            make('span', 'rt-mute-empty-title', 'Nothing muted yet'),
            make(
              'span',
              'rt-mute-empty-text',
              this.settings.muteSelection === false
                ? 'Add a word, user, community, domain or flair above.'
                : this.touchOnly()
                  ? 'Add a word, user, community, domain or flair above, or select text on Reddit and press Mute.'
                  : 'Add a word, user, community, domain or flair above, or select text on Reddit, right-click it and choose Mute.'
            )
          );
          rulesList.replaceChildren(empty);
          return;
        }
        const shown = rules.filter(
          (r) =>
            (!view.kind || r.kind === view.kind) &&
            (!view.query ||
              [r.pattern, r.unless, ...(r.subreddits || [])].some((v) =>
                String(v || '')
                  .toLowerCase()
                  .includes(view.query)
              ))
        );
        if (!shown.length) {
          rulesList.replaceChildren(make('li', 'rt-mute-none', 'No rule matches that.'));
          return;
        }
        rulesList.replaceChildren(...shown.map(buildRule));
      };

      const isPhone = () =>
        Boolean(
          Sheet &&
            (this.win.matchMedia?.('(max-width: 767.98px)')?.matches || (this.win.innerWidth || 1024) <= 767)
        );

      const openControlMenu = (name: 'matchMode' | 'scope' | 'expiry' | 'subreddits' | 'allowlist') => {
        if (mState.popup?.name === name) {
          this.closeManagerPopup(true);
          return;
        }
        this.closeManagerPopup(false);
        const button = controls[name].button;
        const isCommunityPicker = name === 'subreddits' || name === 'allowlist';

        if (!isCommunityPicker) {
          const map = name === 'matchMode' ? MODE_LABELS : name === 'scope' ? SCOPE_LABELS : EXPIRY_LABELS;
          const current = draft[name];
          const entries = Object.entries(map).filter(([val]) => val !== 'keep' || draft.expiresAt > 0);
          const pickValue = (val: string) => {
            (draft as Record<string, unknown>)[name] = val;
            syncDraftUI();
            this.closeManagerPopup(true);
          };

          if (isPhone()) {
            button.setAttribute('aria-expanded', 'true');
            const sheet = Sheet!.open({
              title: button.getAttribute('aria-label')!,
              modal: true,
              returnFocus: button,
              build: (_b, ui) => {
                for (const [val, lbl] of entries) {
                  ui.row({ label: lbl, selected: val === current, onSelect: () => pickValue(val) });
                }
              },
              onClose: () => {
                button.setAttribute('aria-expanded', 'false');
                if (mState.popup?.sheet === sheet) mState.popup = null;
              }
            });
            mState.popup = { name, button, sheet };
            return;
          }

          const menu = make('div', 'rt-redact-popover');
          menu.setAttribute('role', 'menu');
          menu.setAttribute('data-rt-feed-options', '');
          const ctx = F?.plainContext
            ? F.plainContext((k) => F.svgIcon!(k)!, { role: 'menuitemradio' })
            : null;
          for (const [val, lbl] of entries) {
            if (ctx && F?.menuOption) {
              menu.append(
                F.menuOption(ctx, {
                  label: lbl,
                  icon: false,
                  value: val,
                  checked: val === current,
                  onSelect: () => pickValue(val)
                })
              );
            } else {
              const row = make('button', 'rt-menu-row', lbl);
              row.type = 'button';
              row.setAttribute('role', 'menuitemradio');
              row.setAttribute('aria-checked', String(val === current));
              row.addEventListener('click', () => pickValue(val));
              menu.append(row);
            }
          }
          attachDesktopPopover(name, button, menu);
          return;
        }

        // Real Reddit Tweaks Community Selector (RTFeedFilters.subredditPanel + RTCommunityIcons + live typeahead!)
        const isAllowlist = name === 'allowlist';
        const getPicked = () => (isAllowlist ? draft.allowlist : draft.subreddits);
        const setPicked = async (next: string[]) => {
          if (isAllowlist) {
            draft.allowlist = next;
            syncDraftUI();
            const res = await this.send({ action: 'set-allowlist', subreddits: next });
            if (res?.ok && res.store) this.setStore(res.store, { scan: true });
          } else {
            draft.subreddits = next;
            syncDraftUI();
          }
        };

        const menu = make('div', 'rt-redact-popover');
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-rt-feed-options', '');
        const ctx = F?.plainContext
          ? F.plainContext((k) => F.svgIcon!(k)!, { role: 'menuitemcheckbox' })
          : null;
        let remoteEntries: CommunityEntry[] = [];
        let searching = false;
        const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
        note.setAttribute('role', 'status');

        if (!F?.subredditPanel || !ctx) {
          // Minimal fallback if RTFeedFilters is unavailable in an isolated unit test
          const inp = make('input', 'rt-filter-search');
          inp.placeholder = 'Enter r/name and press Enter';
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const sub = Model.normalizeSubreddit(inp.value);
              if (sub && !getPicked().includes(sub)) setPicked([...getPicked(), sub]);
              inp.value = '';
            }
          });
          menu.append(inp);
          attachDesktopPopover(name, button, menu);
          inp.focus();
          return;
        }

        const panel = F.subredditPanel({
          ctx,
          nativeHeader: true,
          clearLabel: isAllowlist ? 'None' : 'Clear selection',
          onClear: () => {
            setPicked([]);
            syncPanel();
          },
          onToggle: (key) => {
            const sub = Model.normalizeSubreddit(key);
            if (!sub) return;
            const list = [...getPicked()];
            const idx = list.indexOf(sub);
            if (idx >= 0) list.splice(idx, 1);
            else list.push(sub);
            setPicked(list);
            syncPanel();
            if (!isPhone()) panel.input.focus({ preventScroll: true });
          }
        });
        panel.input.placeholder = 'Search or enter r/name';
        panel.input.maxLength = 50;

        const syncPanel = () => {
          const merged = new Map<string, CommunityEntry>();
          for (const e of mState.historyEntries || collectPageCommunities(this.doc, this.win)) {
            merged.set(e.key.toLowerCase(), { key: e.key, count: e.count || 0 });
          }
          for (const e of remoteEntries) {
            const k = e.key.toLowerCase();
            if (merged.has(k)) merged.get(k)!.matched = true;
            else merged.set(k, { key: e.key, count: 0, matched: true });
          }
          const typed = Model.normalizeSubreddit(panel.input.value);
          if (typed && !merged.has(typed)) merged.set(typed, { key: typed, count: 0, matched: true });
          const entries = [...merged.values()].sort(
            (a, b) =>
              Number(Boolean(b.matched)) - Number(Boolean(a.matched)) ||
              b.count - a.count ||
              a.key.localeCompare(b.key)
          );
          panel.render({ entries, picked: getPicked(), source: 'loaded' });
          note.textContent = searching ? 'Searching Reddit…' : '';
          note.hidden = !note.textContent;
        };

        let gen = 0;
        panel.input.addEventListener('input', () => {
          const p = mState.popup;
          if (!p) return;
          clearTimeout(p.searchTimer);
          const q = panel.input.value.trim().replace(/^\/?r\//i, '');
          const myGen = ++gen;
          remoteEntries = [];
          searching = q.length >= 2;
          syncPanel();
          if (q.length < 2) return;
          p.searchTimer = this.win.setTimeout(async () => {
            const list = await this.fetchCommunitySuggestions(q, controller.signal);
            if (mState.popup !== p || gen !== myGen) return;
            remoteEntries = list.filter((e) => e.matched || e.key.toLowerCase().includes(q.toLowerCase()));
            searching = false;
            syncPanel();
            p.place?.();
          }, 220);
        });

        panel.input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            const typed = Model.normalizeSubreddit(panel.input.value);
            if (typed) {
              e.preventDefault();
              e.stopPropagation();
              const row = panel.list.querySelector(`[data-rt-sub-row="${typed}"]`) as HTMLElement | null;
              if (row) row.click();
              else if (!getPicked().includes(typed)) {
                setPicked([...getPicked(), typed]);
                syncPanel();
              }
            }
          }
        });

        menu.append(panel.el, note);
        syncPanel();

        if (!mState.historyEntries) {
          this.fetchCommunitySuggestions('', controller.signal).then((entries) => {
            if (this.manager !== mState) return;
            mState.historyEntries = entries;
            if (mState.popup?.name === name) syncPanel();
          });
        }

        if (isPhone()) {
          button.setAttribute('aria-expanded', 'true');
          const sheet = Sheet!.open({
            title: button.getAttribute('aria-label')!,
            modal: true,
            returnFocus: button,
            className: 'rt-redact-sheet-tall',
            build: (sheetBody, ui) => {
              const sheetDone = make('button', 'rt-fsheet-done', 'Done');
              sheetDone.type = 'button';
              sheetDone.addEventListener('click', () => this.closeManagerPopup(true));
              panel.el.setAttribute('data-rt-feed-options', '');
              ui.lend(panel.el, () => {});
              sheetBody.append(note, sheetDone);
            },
            onClose: () => {
              button.setAttribute('aria-expanded', 'false');
              if (mState.popup?.sheet === sheet) mState.popup = null;
            }
          });
          mState.popup = { name, button, sheet, el: menu };
          return;
        }

        attachDesktopPopover(name, button, menu);
        panel.input.focus({ preventScroll: true });
      };

      const attachDesktopPopover = (name: string, button: HTMLElement, menu: HTMLElement) => {
        const place = () => {
          if (!button.isConnected) {
            this.closeManagerPopup(false);
            return;
          }
          const a = button.getBoundingClientRect();
          const vw = this.win.innerWidth || 1024;
          const vh = this.win.innerHeight || 768;
          const width = Math.min(280, vw - 16);
          menu.style.width = width + 'px';
          const h = Math.min(menu.getBoundingClientRect().height || 240, vh - 24);
          const left = Math.max(8, Math.min(a.left, vw - width - 8));
          const below = a.bottom + 4;
          const top = below + h <= vh - 8 ? below : Math.max(8, a.top - h - 4);
          menu.style.left = Math.round(left) + 'px';
          menu.style.top = Math.round(top) + 'px';
        };
        const outside = (event: Event) => {
          const path = event.composedPath?.() || [event.target];
          if (!path.includes(menu) && !path.includes(button)) this.closeManagerPopup(false);
        };
        const onKey = (event: KeyboardEvent) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.closeManagerPopup(true);
          }
        };
        dialog.append(menu);
        button.setAttribute('aria-expanded', 'true');
        place();
        this.doc.addEventListener('pointerdown', outside, true);
        this.win.addEventListener('resize', place);
        this.win.addEventListener('scroll', place, true);
        menu.addEventListener('keydown', onKey, true);
        mState.popup = { name, button, el: menu, place, outside, onKey };
      };

      for (const key of Object.keys(controls)) {
        controls[key].button.addEventListener('click', () =>
          openControlMenu(key as 'matchMode' | 'scope' | 'expiry' | 'subreddits' | 'allowlist')
        );
      }

      const handleSaveRule = async () => {
        const exp = Model.EXPIRY_PRESETS.find((p) => p.id === draft.expiry);
        const expiresAt =
          draft.expiry === 'keep' ? draft.expiresAt : exp && exp.ms > 0 ? Date.now() + exp.ms : 0;

        if (draft.kind === 'subreddit') {
          if (!draft.subreddits.length) {
            setMsg('Select at least one community to mute.', true);
            return;
          }
          let added = 0;
          const editing = draft.editId;
          const [first, ...more] = draft.subreddits;
          if (editing) {
            const res = await this.send({
              action: 'update-rule',
              id: editing,
              patch: {
                kind: 'subreddit',
                pattern: first,
                scope: 'everywhere',
                subreddits: [],
                unless: '',
                expiresAt
              }
            });
            if (!res?.ok) {
              setMsg(res?.error || 'Could not save rule.', true);
              return;
            }
            if (res.store) this.setStore(res.store, { scan: true });
          }
          for (const sub of editing ? more : draft.subreddits) {
            const res = await this.send({
              action: 'add-rule',
              rule: { kind: 'subreddit', pattern: sub, targets: ['title'], expiresAt }
            });
            if (res?.ok && res.store) {
              this.setStore(res.store, { scan: true });
              added++;
            }
          }
          resetDraft({ keepKind: true });
          renderRuleList();
          setMsg(editing ? 'Rule updated.' : `Added ${added} community mute rule${added === 1 ? '' : 's'}.`);
          return;
        }

        const rawPattern = patternInput.value.trim();
        if (!rawPattern) {
          setMsg('Enter text to filter first.', true);
          patternInput.focus();
          return;
        }
        if ((draft.kind === 'keyword' || draft.kind === 'flair') && draft.matchMode === 'regex') {
          const check = Model.validateSafeRegex(rawPattern);
          if (!check.ok) {
            setMsg((check as { error: string }).error, true);
            patternInput.focus();
            return;
          }
        }
        if (draft.scope !== 'everywhere' && !draft.subreddits.length) {
          setMsg('Select at least one community for this scope.', true);
          return;
        }

        const rulePayload: Partial<RTMuteRule> = {
          ...(draft.editId ? { id: draft.editId } : {}),
          kind: draft.kind,
          pattern: rawPattern,
          matchMode: draft.matchMode,
          unless: unlessInput.value.trim(),
          targets: [...draft.targets],
          scope: draft.scope,
          subreddits: [...draft.subreddits],
          expiresAt
        };
        const res = draft.editId
          ? await this.send({ action: 'update-rule', id: draft.editId, patch: rulePayload })
          : await this.send({ action: 'add-rule', rule: rulePayload });

        if (!res?.ok) {
          setMsg(res?.error || 'Could not save rule.', true);
          return;
        }
        if (res.store) this.setStore(res.store, { scan: true });
        const wasEdit = Boolean(draft.editId);
        resetDraft({ keepKind: !wasEdit });
        if (wasEdit) setOptions(false);
        renderRuleList();
        setMsg(wasEdit ? 'Rule updated.' : res.duplicate ? 'That is already muted.' : 'Muted.');
        if (!phone()) patternInput.focus({ preventScroll: true });
      };

      const stopEditing = () => {
        resetDraft();
        setOptions(false);
        setMsg('');
        renderRuleList();
      };
      cancelEditBtn.addEventListener('click', stopEditing);
      editingCancel.addEventListener('click', stopEditing);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        handleSaveRule();
      });

      importBtn.addEventListener('click', () => {
        importFile.value = '';
        importFile.click();
      });
      importFile.addEventListener('change', async () => {
        const f = importFile.files?.[0];
        if (!f) return;
        const text = await f.text().catch(() => '');
        const res = await this.send({ action: 'import-res', text });
        if (!res?.ok) {
          setMsg(res?.error || 'Could not import these rules.', true);
          return;
        }
        if (res.store) {
          this.setStore(res.store, { scan: true });
          renderRuleList();
          const skipNote = res.skipped ? ` (${res.skipped} unsupported/unsafe skipped)` : '';
          setMsg(`Imported ${res.added} RES rule${res.added === 1 ? '' : 's'}${skipNote}.`);
        }
      });

      closeBtn.addEventListener('click', () => this.closeMuteManager());
      doneBtn.addEventListener('click', () => this.closeMuteManager());
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        if (mState.popup) this.closeManagerPopup(true);
        else this.closeMuteManager();
      });
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) this.closeMuteManager();
      });

      syncDraftUI();
      renderRuleList();
      // Where to begin: a rule to change, or the start of a new one.
      mState.start = ({ edit: id = '', prefill: rule = null }: RTContentMuteManagerStart = {}) => {
        const existing = id ? (this.store.rules || []).find((r) => r.id === id) : null;
        if (existing) editRule(existing);
        else if (rule) {
          resetDraft();
          draft.kind = rule.kind;
          draft.matchMode = rule.matchMode || 'word';
          if (rule.kind === 'subreddit') draft.subreddits = [rule.pattern];
          else patternInput.value = rule.pattern;
          syncDraftUI();
          setOptions(true);
          setMsg('Few posts repeat this word for word. Shorten it to the part you don’t want to see.');
          if (!phone()) {
            patternInput.focus({ preventScroll: true });
            patternInput.select?.();
          }
        } else if (!phone()) patternInput.focus({ preventScroll: true });
      };
      if (!this.storeLoaded)
        this.loadStore().then((ok) => {
          if (!ok) setMsg('Your rules could not be loaded. Close this and try again.', true);
          mState.sync();
          if (ok && edit) mState.start({ edit });
        });
      try {
        dialog.showModal();
      } catch {
        dialog.setAttribute('open', '');
      }
      // On phones a focused field opens the keyboard over the sheet before anything has been read.
      if ((isPhone as (w?: Window) => boolean)(this.win)) {
        h2.tabIndex = -1;
        h2.focus({ preventScroll: true });
      } else patternInput.focus({ preventScroll: true });
      if (edit || prefill) mState.start({ edit, prefill });
      return mState;
    }

    handleBrokerMessage(
      message: Record<string, unknown> | undefined,
      sender: RTMessageSender | undefined,
      respond: ((response: unknown) => void) | undefined
    ) {
      if (this.dead) return;
      const ownId = globalThis.chrome?.runtime?.id;
      if (sender?.id && ownId && sender.id !== ownId) return;

      if (message?.scope === 'rt-mutes' && message.action === 'rules-changed' && message.store) {
        // Off and never read: nothing to keep up to date.
        if (!this.settings.contentMuting && !this.storeLoaded) return;
        this.setStore(message.store, { scan: true });
        this.manager?.sync?.();
        return;
      }

      if (message?.scope === 'rt-mutes-page') {
        if (message.action === 'mute-selection') {
          this.muteSelection(message.text as string);
          return;
        }
        if (message.action === 'open-manager') {
          this.openMuteManager();
          respond?.({ ok: true, opened: true });
          return;
        }
        if (message.action === 'community-icons') {
          const names = (Array.isArray(message.names) ? message.names : [])
            .map(Model.normalizeSubreddit)
            .filter(Boolean)
            .slice(0, 40);
          const Icons = globalThis.RTCommunityIcons;
          Promise.all(names.map(async (name) => [name, await Icons?.get?.(name)])).then(
            (entries) =>
              respond?.({ ok: true, icons: Object.fromEntries(entries.filter((entry) => entry[1])) }),
            () => respond?.({ ok: false })
          );
          return true;
        }
        if (message.action === 'community-suggestions') {
          const toPayload = (list: CommunityEntry[]) => {
            const entries = list.slice(0, 40);
            const items = entries.map((e) => ({
              name: e.key,
              key: e.key,
              count: e.count || 0,
              matched: Boolean(e.matched),
              icon: e.icon || globalThis.RTCommunityIcons?.peek?.(e.key) || ''
            }));
            return { ok: true, entries, items };
          };
          this.fetchCommunitySuggestions((message.query as string) || '').then(
            (entries) => respond?.(toPayload(entries)),
            () => respond?.(toPayload(collectPageCommunities(this.doc, this.win)))
          );
          return true;
        }
      }
    }

    teardownAll() {
      this.closeMuteChoices();
      this.closeMuteManager();
      this.setPeek(false, { rescan: false });
      this.peekBar?.remove();
      this.peekBar = null;
      this.openPostBanner?.remove();
      this.openPostBanner = null;
      this.toast?.remove();
      this.toast = null;
      clearTimeout(this.toastTimer);
      this.dismissedBanners.clear();
      this.mutedUnits = new WeakSet();
      this.mutedCounts = { mutedPostCount: 0, mutedCommentCount: 0 };

      for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
        el.removeAttribute('data-rt-muted');
        el.removeAttribute('data-rt-muted-reason');
        globalThis.RTSmoothScroll?.reveal?.(el);
      }
      for (const comment of this.doc.querySelectorAll('shreddit-comment'))
        if (this.applied.has(comment)) this.restoreComment(comment);
      this.openPost = null;
      this.peekLeaving = null;
      for (const item of this.doc.querySelectorAll('[data-rt-ui="mute-menu-action"]')) {
        item.remove();
      }
      this.syncStyles(false);
      this.doc.dispatchEvent(
        new this.win.CustomEvent('rt:mutes-applied', {
          detail: { mutedPostCount: 0, mutedCommentCount: 0 }
        })
      );
    }

    // Muted posts take no space either, so a broad rule can leave Reddit's next pager in view and it loads page after
    // page. The same pacer as the feed filters (RTFeedFilters.createPagerPacer) runs while a feed holds a muted post.
    notePageArrival(records: MutationRecord[]) {
      const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
      if (!F?.createPagerPacer || this.dead) return;
      let arrived = false;
      const seen = (this.seenPages ||= new WeakSet());
      for (const r of records)
        for (const n of r.addedNodes) {
          if (
            n.nodeType !== 1 ||
            seen.has(n as Element) ||
            !(n as Element).matches('faceplate-batch,faceplate-partial[slot="load-after"]') ||
            !(n as Element).parentElement?.closest('shreddit-feed') ||
            (n as Element).closest('[data-rt-ui]')
          )
            continue;
          seen.add(n as Element);
          if (r.removedNodes.length !== 1) arrived = true;
        }
      if (!arrived) return;
      const feed = () => this.doc.querySelector('shreddit-feed');
      this.pagerPacer ||= F.createPagerPacer({
        win: this.win,
        scope: feed,
        active: () => Boolean(feed()?.querySelector('[data-rt-muted="true"]')),
        attr: 'data-rt-mute-paced'
      });
      this.pagerPacer.page();
    }

    destroy() {
      this.pagerPacer?.destroy();
      this.dead = true;
      if (this.scanFrame && this.win.cancelAnimationFrame) this.win.cancelAnimationFrame(this.scanFrame);
      this.watchDom(false);
      this.watchSelection(false);
      this.win.removeEventListener('hashchange', this.onHashChange);
      if (globalThis.chrome?.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener!(this.onRuntimeMessage);
      }
      this.teardownAll();
    }
  }

  globalThis.RTContentMute = Object.freeze({
    Controller,
    extractPostMeta,
    extractCommentMeta,
    contextSubredditFromPath
  });

  if (!globalThis.__rtContentMuteTest) {
    if (globalThis.RTCore?.settings) {
      const sync = globalThis.RTCore.settings.readSync();
      const ctrl = new Controller({
        readSettings: async () => (await globalThis.RTCore.settings.get()) || sync || {}
      });
      if (sync) ctrl.configure(sync);
      globalThis.RTCore.settings.subscribe((s, meta) => {
        if (!meta?.sync && s) ctrl.configure(s);
      });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        try {
          const r = await (globalThis.RTCore?.settings.getResponse() ||
            chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
          return r?.ok ? r.settings : {};
        } catch {
          return {};
        }
      };
      const ctrl = new Controller({ readSettings: read });
      chrome.runtime.onMessage?.addListener((message, sender) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          (!sender?.id || sender.id === chrome.runtime.id)
        ) {
          ctrl.configure(message.settings);
        }
      });
    }
  }
})();
