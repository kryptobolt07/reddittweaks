/* Local Keyword & Content Muting runtime (RES filteReddit-style engine).
   Mutes post titles, post bodies (opt-in), comments, users, subreddits, domains, and flairs
   with zero scroll gaps, SPA transition safety, "N muted" peek/reveal, and Quick Mute + Undo. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTContentMute) return;

  const Model = globalThis.RTMuteModel;
  const PostModel = globalThis.RTPostModel;
  const ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!Model) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CARDS = 'shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card';
  const UNITS = CARDS + ', shreddit-profile-comment, shreddit-comment';
  const MENU_ROW_CLS = 'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

  function normalizeSettings(raw) {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw || {});
    return {
      contentMuting: raw?.contentMuting === true,
      muteCommentAction: ['placeholder', 'collapse', 'hide'].includes(raw?.muteCommentAction) ? raw.muteCommentAction : 'placeholder',
      muteCommentReplies: ['keep', 'collapse', 'hide'].includes(raw?.muteCommentReplies) ? raw.muteCommentReplies : 'keep',
      muteShowPeek: raw?.muteShowPeek !== false,
      muteHidePostBody: raw?.muteHidePostBody === true,
      ...Object.fromEntries(['Home', 'Subreddits', 'Profiles', 'Search', 'Comments'].map(s => ['mute' + s, raw?.['mute' + s] !== false]))
    };
  }

  const isPhone = win => Boolean(win?.matchMedia?.('(max-width: 767.98px)')?.matches ?? (win?.innerWidth || 1024) <= 767);

  function contextSubredditFromPath(pathname) {
    const m = /^\/r\/([a-z0-9_]{2,21})(?:\/|$)/i.exec(String(pathname || ''));
    const sub = m?.[1]?.toLowerCase() || '';
    return sub && sub !== 'all' && sub !== 'popular' ? sub : '';
  }

  function profileUserFromPath(pathname) {
    const m = /^\/(?:u|user)\/([a-z0-9_-]{3,20})(?:\/|$)/i.exec(String(pathname || ''));
    return m ? m[1] : '';
  }

  function postIdFromPath(pathname) {
    const m = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(String(pathname || ''));
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function permalinkCommentId(pathname) {
    if (ErgonomicsModel?.permalinkCommentId) return ErgonomicsModel.permalinkCommentId(pathname);
    const m = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/([a-z0-9]{1,32})|[^/]+\/([a-z0-9]{1,32}))\/?$/i.exec(String(pathname || ''));
    return (m?.[1] || m?.[2] || '').toLowerCase();
  }

  function directDetails(comment) {
    for (const ch of comment?.children || []) if (ch.tagName === 'DETAILS') return ch;
    return null;
  }

  function ownCommentSlot(comment) {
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

  function ownCommentMeta(comment) {
    const details = directDetails(comment);
    const summary = details?.querySelector(':scope > summary');
    const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
    if (inSummary) return inSummary;
    for (const el of comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function extractPostMeta(card, includeBody, fallbackAuthor = '') {
    const title = card.getAttribute('post-title') ||
      card.querySelector('[slot="title"], a[data-testid="post-title-text"], [id^="post-title-"]')?.textContent || '';
    const author = card.getAttribute('author') ||
      card.querySelector('a[href^="/user/"]')?.getAttribute('href')?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
      fallbackAuthor || '';
    const subAttr = card.getAttribute('subreddit-name') || card.getAttribute('subreddit-prefixed-name') || '';
    const subLink = !subAttr ? (card.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] || '' : '';
    const subreddit = Model.normalizeSubreddit(subAttr || subLink);
    const url = card.getAttribute('content-href') || card.getAttribute('url') || '';
    const domain = card.getAttribute('domain') || url;
    const flair = card.querySelector('[slot="post-flair"], shreddit-post-flair, .linkflairlabel')?.textContent || '';
    let body = '';
    if (includeBody) {
      const bodyEl = card.querySelector('[slot="text-body"], shreddit-post-text-body, [id$="-post-rtjson-content"]');
      body = bodyEl?.textContent || '';
    }
    const rawId = card.id || card.getAttribute('id') || '';
    const id = /^(?:t3_)?[a-z0-9]{1,10}$/i.test(rawId) ? 't3_' + rawId.toLowerCase().replace(/^t3_/, '') : '';
    return { id, title, body, author, subreddit, domain, url, flair };
  }

  function extractCommentMeta(comment, contextSubreddit) {
    const author = comment.getAttribute('author') || '';
    const bodyEl = ownCommentSlot(comment);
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

  function extractProfileCommentMeta(el, profileUser, contextSubreddit) {
    const author = el.getAttribute('author') ||
      el.querySelector('a[href^="/user/"]')?.getAttribute('href')?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
      profileUser || '';
    const subAttr = el.getAttribute('subreddit-name') || el.getAttribute('subreddit-prefixed-name') || '';
    const subLink = !subAttr ? (el.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] || '' : '';
    const subreddit = Model.normalizeSubreddit(subAttr || subLink) || contextSubreddit;
    const bodyEl = el.querySelector('[id$="-comment-rtjson-content"], [slot="comment"], [slot="comment-body"], .md');
    const body = bodyEl?.textContent || el.textContent || '';
    const thingId = (el.getAttribute('thingid') || el.getAttribute('comment-id') || el.id || '').toLowerCase().replace(/^t1_/, '');
    return { thingId, author, body, subreddit };
  }

  function muteIconSvg(doc, size = 20) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ fill: 'currentColor', height: String(size), width: String(size), viewBox: '0 0 20 20', 'aria-hidden': 'true' })) {
      svg.setAttribute(k, v);
    }
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 0 1 3.74 1.26l-8.68 8.68A6.2 6.2 0 0 1 10 3.8Zm0 12.4a6.2 6.2 0 0 1-3.74-1.26l8.68-8.68A6.2 6.2 0 0 1 10 16.2Z');
    svg.append(p);
    return svg;
  }

  function closeIconSvg(doc, size = 16) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ fill: 'currentColor', height: String(size), width: String(size), viewBox: '0 0 20 20', 'aria-hidden': 'true' })) {
      svg.setAttribute(k, v);
    }
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10Z');
    svg.append(p);
    return svg;
  }

  function parsedCustomElement(doc, tag, cls) {
    const parsed = new (doc.defaultView?.DOMParser || DOMParser)().parseFromString(`<${tag}></${tag}>`, 'text/html');
    const el = doc.adoptNode(parsed.body.firstElementChild);
    if (cls) el.className = cls;
    return el;
  }

  // Instant local community list from current route, sidebar navigation, and visible feed cards.
  function collectPageCommunities(doc, win) {
    const counts = new Map();
    const add = (raw, weight = 1) => {
      const sub = Model.normalizeSubreddit(raw);
      if (!sub || sub === 'all' || sub === 'popular') return;
      const prev = counts.get(sub);
      if (prev) prev.count = Math.max(prev.count, prev.count + weight);
      else counts.set(sub, { key: sub, count: weight });
    };
    const ctx = contextSubredditFromPath(win?.location?.pathname || '');
    if (ctx) add(ctx, 5);
    for (const post of doc.querySelectorAll('shreddit-post[subreddit-name], shreddit-post[subreddit-prefixed-name]')) {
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
      .map(entry => ({
        key: entry.key,
        count: entry.count,
        icon: iconsApi?.peek?.(entry.key) || ''
      }));
  }

  function defaultSend(message) {
    // After an extension update the page keeps this script without its runtime, and sending throws.
    if (!globalThis.chrome?.runtime?.id) return Promise.resolve({ ok: false });
    try { return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-mutes', ...message })).catch(() => ({ ok: false })); }
    catch { return Promise.resolve({ ok: false }); }
  }

  class Controller {
    constructor({ win = window, doc = document, send = defaultSend, readSettings, readStore, observe = true } = {}) {
      this.win = win;
      this.doc = doc;
      this.send = send;
      this.readStoreFn = readStore || (() => send({ action: 'get' }).then(r => (r?.ok ? r.store : null)));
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
      this.routeTimers = new Set();
      this.manager = null;
      this.lastRouteKey = (win.location?.pathname || '') + (win.location?.search || '');
      this.scanFrame = 0;
      this.unsubs = [];

      this.onRouteChange = () => this.onRoute();
      this.onHashChange = () => this.checkManagerFragment();
      this.onDetailsToggle = event => this.handleDetailsToggle(event);
      this.onPointerDownMenu = event => this.handleMenuOpen(event);
      this.onRuntimeMessage = (message, sender, respond) => this.handleBrokerMessage(message, sender, respond);

      doc.addEventListener('toggle', this.onDetailsToggle, true);
      doc.addEventListener('pointerdown', this.onPointerDownMenu, true);
      win.addEventListener('hashchange', this.onHashChange);
      this.onVisible = () => { if (!this.doc.hidden && this.hiddenPending) { this.hiddenPending = false; this.scheduleScan(); } };
      // A page kept for Back missed every change to the rules while it was away.
      this.onPageShow = event => { if (event?.persisted && this.settings.contentMuting) this.loadStore(true).then(() => this.scheduleScan()); };
      doc.addEventListener('visibilitychange', this.onVisible);
      win.addEventListener('pageshow', this.onPageShow);

      if (globalThis.chrome?.runtime?.onMessage) {
        chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
      }

      if (globalThis.RTCore?.routes && doc === document) {
        this.unsubs.push(globalThis.RTCore.routes.subscribe(this.onRouteChange));
      } else {
        win.addEventListener('popstate', this.onRouteChange);
        doc.addEventListener('reddit:route', this.onRouteChange);
      }

      if (observe) {
        if (globalThis.RTCore?.observer && doc === document) {
          this.unsubs.push(globalThis.RTCore.observer.subscribe(({ added, removed }) => this.onMutations(added, removed)));
        } else if (typeof win.MutationObserver === 'function') {
          this.mo = new win.MutationObserver(records => {
            const added = [], removed = [];
            for (const r of records) {
              for (const n of r.addedNodes) if (n.nodeType === 1 && n.isConnected) added.push(n);
              for (const n of r.removedNodes) if (n.nodeType === 1) removed.push(n);
            }
            if (added.length || removed.length) this.onMutations(added, removed);
          });
          this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
        }
      }

      const loadSettings = readSettings ? Promise.resolve(readSettings()).catch(() => ({})) : Promise.resolve({});
      this.ready = loadSettings.then(async s => {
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
      return this.storePromise ||= Promise.resolve().then(() => this.readStoreFn()).catch(() => null).then(store => {
        this.storePromise = null;
        if (this.dead || !store) return false;
        this.setStore(store, { scan: true });
        return true;
      });
    }

    setStore(rawStore, { scan = true } = {}) {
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
      this.nextExpiry = this.store.rules.reduce((soonest, r) => r.expiresAt > 0 && (!soonest || r.expiresAt < soonest) ? r.expiresAt : soonest, 0);
    }

    configure(raw) {
      if (this.dead) return this.settings;
      const prev = this.settings;
      const next = normalizeSettings(raw || {});
      this.settings = next;

      if (!next.contentMuting) {
        if (prev.contentMuting) this.teardownAll();
        return next;
      }

      if (!this.storeLoaded) this.loadStore();
      this.applyAll();
      return next;
    }

    onRoute() {
      if (this.dead) return;
      const nextKey = (this.win.location?.pathname || '') + (this.win.location?.search || '');
      if (nextKey !== this.lastRouteKey) {
        this.lastRouteKey = nextKey;
        // Muted posts being shown stay on screen with the outgoing feed until Reddit replaces it.
        const outgoing = this.peekActive && this.peekBar?.isConnected ? this.peekBar : null;
        if (outgoing && this.doc.querySelector('shreddit-feed [data-rt-muted="true"]') && postIdFromPath(this.win.location?.pathname || '')) this.peekLeaving = this.doc.querySelector('shreddit-feed');
        else this.setPeek(false, { rescan: false });
        this.openPost = null;
        this.openPostBanner?.remove();
        this.openPostBanner = null;
        this.peekBar?.remove();
        this.peekBar = null;
        for (const t of this.routeTimers) clearTimeout(t);
        this.routeTimers.clear();
        if (this.settings.contentMuting) {
          for (const delay of [200, 700, 1600]) {
            const t = this.win.setTimeout(() => {
              this.routeTimers.delete(t);
              if (!this.dead && this.settings.contentMuting) this.applyAll();
            }, delay);
            this.routeTimers.add(t);
          }
        }
      }
      if (this.settings.contentMuting) this.scheduleScan();
    }

    onMutations(added, removed) {
      if (this.dead || !this.settings.contentMuting) return;
      if (this.peekLeaving && !this.peekLeaving.isConnected) { this.peekLeaving = null; this.setPeek(false, { rescan: false }); }
      if (this.doc.hidden) { this.hiddenPending = true; return; }
      if (this.nextExpiry && Date.now() >= this.nextExpiry) { this.applyAll(); return; }
      if (!this.compiled.active.length || !this.surfaceOn() && !this.peekBar) return;
      const found = new Set();
      let gone = false;
      for (const root of added || []) {
        // A post or comment, what is inside one that was already here (its text arriving later), or a batch of them.
        const host = root.closest?.(UNITS);
        if (host && !root.closest('[data-rt-ui="mute-placeholder"], .rt-mute-meta-chip')) found.add(host);
        if (root.firstElementChild) for (const unit of root.querySelectorAll(UNITS)) found.add(unit);
        if (root.matches?.('shreddit-comment-tree, shreddit-feed, .rt-community-controls, [data-rt-ui="unread-bar"]') || root.querySelector?.('shreddit-comment-tree, shreddit-feed, .rt-community-controls')) gone = true;
      }
      if (this.peekBar && !gone) for (const node of removed || []) if (node.matches?.('[data-rt-muted], [data-rt-muted-comment], .rt-mute-peek-bar') || node.querySelector?.('[data-rt-muted], [data-rt-muted-comment], .rt-mute-peek-bar')) { gone = true; break; }
      if (found.size) this.applyTo(found);
      else if (gone) this.refreshPeekBar();
    }

    scheduleScan() {
      if (this.dead || !this.settings.contentMuting) return;
      if (this.doc.hidden) { this.hiddenPending = true; return; }
      if (this.scanFrame) return;
      const raf = this.win.requestAnimationFrame || (fn => this.win.setTimeout(fn, 16));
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
      const any = this.compiled.active.length || this.peekBar || this.openPostBanner || this.doc.querySelector('[data-rt-muted], [data-rt-muted-comment]');
      if (!any) return;
      this.openPost = null;
      this.applyTo(this.doc.querySelectorAll(UNITS));
    }

    // Where the posts on screen are. While Reddit still shows the old page for a new address, they are where they were.
    surfaceOn() {
      if (!this.shownSurface || !globalThis.RTPageArrival?.leaving(this.arrivalAgain ||= () => this.scheduleScan())) {
        this.shownSurface = PostModel?.surfaceOf ? PostModel.surfaceOf(this.win.location?.pathname || '/') : 'home';
      }
      return PostModel?.surfaceOn ? PostModel.surfaceOn(this.settings, 'mute', this.shownSurface) : true;
    }

    applyTo(units) {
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
        const did = unit.localName === 'shreddit-comment' ? this.applyComment(unit, where)
          : unit.localName === 'shreddit-profile-comment' ? this.applyProfileComment(unit, where)
          : this.applyPost(unit, where);
        if (did) changed = true;
      }
      this.syncOpenPostBanner(this.openPost?.card, where.openPostId, this.openPost?.hit);
      const counts = this.refreshPeekBar();
      if (changed) this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied', { detail: counts }));
    }

    setHidden(unit, hit) {
      if (hit) {
        if (this.peekActive) globalThis.RTSmoothScroll?.reveal?.(unit);
        if (unit.getAttribute('data-rt-muted') === 'true' && unit.getAttribute('data-rt-muted-reason') === hit.reason) return false;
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

    applyPost(card, { ctxSub, profileUser, openPostId }) {
      const meta = extractPostMeta(card, this.settings.muteHidePostBody, profileUser);
      const hit = this.here && Model.matchPost(this.compiled, meta, {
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

    applyProfileComment(el, { ctxSub, profileUser }) {
      const hit = this.here && Model.matchComment(this.compiled, extractProfileCommentMeta(el, profileUser, ctxSub), { contextSubreddit: ctxSub, contextUser: profileUser });
      return this.setHidden(el.closest('article') || el, hit);
    }

    applyComment(comment, { ctxSub, permCid }) {
      const meta = extractCommentMeta(comment, ctxSub);
      const hit = this.here && Model.matchComment(this.compiled, meta, { contextSubreddit: ctxSub });
      if (!hit || this.revealedComments.has(comment)) {
        // Most comments match nothing and carry nothing of ours: there is nothing to look for in them.
        return this.applied.has(comment) ? this.restoreComment(comment) : false;
      }
      this.applied.add(comment);
      return this.applyCommentMute(comment, hit, { isTargetPermalink: Boolean(permCid && meta.thingId === permCid) });
    }

    refreshPeekBar() {
      const onPost = Boolean(postIdFromPath(this.win.location?.pathname || ''));
      let mutedPostCount = 0, mutedCommentCount = 0;
      for (const el of this.doc.querySelectorAll('[data-rt-muted="true"], [data-rt-muted-comment]')) {
        if (el.localName === 'shreddit-comment') mutedCommentCount++; else mutedPostCount++;
      }
      this.syncPeekBar(onPost ? mutedCommentCount : mutedPostCount, onPost);
      return { mutedPostCount, mutedCommentCount };
    }

    applyCommentMute(comment, hit, { isTargetPermalink = false } = {}) {
      let action = this.settings.muteCommentAction;
      const replies = this.settings.muteCommentReplies;
      // Never silently vanish a directly linked permalink comment; downgrade to 1-tap placeholder.
      if (isTargetPermalink && action === 'hide') action = 'placeholder';

      const details = directDetails(comment);
      const mark = kind => {
        if (comment.getAttribute('data-rt-muted-comment') === kind && comment.getAttribute('data-rt-muted-reason') === hit.reason) return false;
        comment.setAttribute('data-rt-muted-comment', kind);
        comment.setAttribute('data-rt-muted-reason', hit.reason);
        return true;
      };
      let changed = false;

      if ((action === 'hide' && replies !== 'keep') || (action === 'placeholder' && replies === 'hide' && !isTargetPermalink)) {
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

    ensureCommentPlaceholder(comment, reason) {
      const slot = ownCommentSlot(comment);
      if (!slot || !slot.parentElement) return;
      let bar = slot.parentElement.querySelector(':scope > [data-rt-mute-placeholder="true"]');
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
        btn.addEventListener('click', event => {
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

    removeCommentPlaceholder(comment) {
      const slot = ownCommentSlot(comment);
      slot?.parentElement?.querySelector(':scope > [data-rt-mute-placeholder="true"]')?.remove();
    }

    ensureCommentMetaChip(comment, text) {
      const meta = ownCommentMeta(comment);
      if (!meta) return;
      let chip = meta.querySelector('[data-rt-mute-chip="true"]');
      if (!chip) {
        chip = this.doc.createElement('span');
        chip.className = 'rt-mute-meta-chip';
        chip.setAttribute('data-rt-mute-chip', 'true');
        meta.append(chip);
      }
      if (chip.textContent !== text) chip.textContent = text;
    }

    removeCommentMetaChip(comment) {
      const meta = ownCommentMeta(comment);
      meta?.querySelector('[data-rt-mute-chip="true"]')?.remove();
    }

    restoreComment(comment) {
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

    handleDetailsToggle(event) {
      if (this.dead || !this.settings.contentMuting) return;
      const details = event?.target;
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

    syncOpenPostBanner(postEl, postId, hit) {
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

    syncPeekBar(count, isPostPage) {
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
        ? (unreadBar || this.doc.querySelector('shreddit-comment-tree'))
        : (controlsRow || this.doc.querySelector('shreddit-feed') || this.doc.querySelector('[data-testid="search-sdui-post"]')?.parentElement);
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
        showBtn.addEventListener('click', () => { if (this.peekBar?.dataset.phone === 'true') this.openPeekSheet(); else this.setPeek(!this.peekActive); });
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

      const noun = isPostPage ? (count === 1 ? 'comment' : 'comments') : (count === 1 ? 'post' : 'posts');
      const label = this.peekBar.querySelector('.rt-mute-peek-label');
      const showBtn = this.peekBar.querySelector('[data-rt-mute-peek-toggle]');
      this.peekBar.dataset.active = this.peekActive ? 'true' : 'false';
      this.peekBar.dataset.phone = phone ? 'true' : 'false';
      const chip = this.peekBar.querySelector('.rt-mute-peek-chip'), inBar = Boolean(phone && unreadBar);
      this.peekBar.dataset.inBar = String(inBar);
      const [chipCount, chipWord] = chip.querySelectorAll('span'), word = this.peekActive ? ' shown' : ' muted';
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
        if (this.peekBar.parentElement !== unreadBar || this.peekBar.nextElementSibling !== actions) unreadBar.insertBefore(this.peekBar, actions);
      } else if (controlsRow) {
        if (this.peekBar.parentElement !== controlsRow) controlsRow.append(this.peekBar);
      } else if (!this.peekBar.isConnected || this.peekBar.nextElementSibling !== mountTarget) {
        mountTarget.before(this.peekBar);
      }
    }

    openPeekSheet() {
      const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet, chip = this.peekBar?.querySelector('.rt-mute-peek-chip');
      if (!Sheet || !chip) return;
      Sheet.open({
        title: chip.getAttribute('aria-label').replace(/, shown$/, '').replace(/^./, c => c.toUpperCase()),
        returnFocus: chip,
        build: (_body, ui) => {
          ui.row({ label: this.peekActive ? 'Hide them' : 'Show them', subtitle: 'On this page only', onSelect: () => { this.setPeek(!this.peekActive); } });
          ui.row({ label: 'Mute words & filters', chevron: true, onSelect: () => { this.openMuteManager(); } });
        }
      });
    }

    setPeek(active, { rescan = true } = {}) {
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

    handleMenuOpen(event) {
      if (this.dead || !this.settings.contentMuting) return;
      const path = event.composedPath?.() || [];
      const menu = path.find(n => n?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU');
      if (!menu) return;
      const post = menu.closest('shreddit-post') || this.doc.querySelector(`shreddit-post[id="${menu.getAttribute('post-id') || ''}"]`);
      if (!post) return;
      const meta = extractPostMeta(post, false);
      if (!meta.author && !meta.subreddit) return;

      const inject = () => {
        const portal = this.doc.querySelector('#post-overflow-menu-bottom-sheet') || menu;
        const slot = portal.querySelector('[slot="devvit-context-actions"]');
        if (!slot) return;
        // On phones every post shares one sheet: a row left from another post would mute that post's author.
        for (const item of slot.querySelectorAll('[data-rt-ui="mute-menu-action"]')) if (item.dataset.rtMutePost !== meta.id) item.remove();
        const author = Model.normalizeUsername(meta.author);
        if (author && !slot.querySelector('[data-rt-menu-action="mute-author"]')) {
          const item = this.buildMenuAction('mute-author', `Mute u/${author}`, () => this.quickMute({
            kind: 'user',
            pattern: author,
            targets: ['title', 'comment']
          }));
          item.dataset.rtMutePost = meta.id;
          slot.append(item);
        }
        const ctxSub = contextSubredditFromPath(this.win.location?.pathname || '');
        if (meta.subreddit && !ctxSub && !slot.querySelector('[data-rt-menu-action="mute-subreddit"]')) {
          const item = this.buildMenuAction('mute-subreddit', `Mute r/${meta.subreddit}`, () => this.quickMute({
            kind: 'subreddit',
            pattern: meta.subreddit,
            targets: ['title']
          }));
          item.dataset.rtMutePost = meta.id;
          slot.append(item);
        }
        globalThis.RTPostMenuDOM?.reconcile?.(slot);
      };

      inject();
      this.win.setTimeout(inject, 120);
    }

    buildMenuAction(key, labelText, onClick) {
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
      iconBox.append(muteIconSvg(this.doc));
      const textWrap = this.doc.createElement('span');
      textWrap.className = 'flex items-center min-w-0 shrink py-[0.375rem]';
      const span = this.doc.createElement('span');
      span.className = 'text-body-2';
      span.textContent = labelText;
      textWrap.append(span);
      lead.append(iconBox, textWrap);
      row.append(lead);
      li.append(row);
      const run = event => {
        event.preventDefault();
        event.stopPropagation();
        globalThis.RTPostMenuDOM?.closeSubmenu?.(false);
        onClick();
      };
      row.addEventListener('click', run);
      row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') run(e); });
      return li;
    }

    async quickMute(ruleInput) {
      const res = await this.send({ action: 'add-rule', rule: ruleInput });
      if (!res?.ok || !res.rule) return;
      if (res.store) this.setStore(res.store, { scan: true });
      this.showUndoToast(res.rule);
    }

    showUndoToast(rule) {
      this.toast?.remove();
      clearTimeout(this.toastTimer);
      const toast = this.doc.createElement('div');
      toast.className = 'rt-mute-toast';
      toast.setAttribute('data-rt-ui', 'mute-toast');
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');

      const label = this.doc.createElement('span');
      label.textContent = `Muted ${Model.reasonLabel(rule)}`;
      const undo = this.doc.createElement('button');
      undo.type = 'button';
      undo.className = 'rt-mute-toast-undo';
      undo.textContent = 'Undo';
      undo.addEventListener('click', async () => {
        clearTimeout(this.toastTimer);
        toast.remove();
        this.toast = null;
        const res = await this.send({ action: 'remove-rule', id: rule.id });
        if (res?.ok && res.store) this.setStore(res.store, { scan: true });
      });
      toast.append(label, undo);
      (this.doc.body || this.doc.documentElement).append(toast);
      this.toast = toast;
      this.toastTimer = this.win.setTimeout(() => {
        toast.remove();
        if (this.toast === toast) this.toast = null;
      }, 5000);
    }

    // --- Native Reddit Mute Rules Manager (rpl-modal-card + RTFeedFilters.subredditPanel + RTFeedSheet) ---

    checkManagerFragment() {
      if (this.dead || this.win.location?.hash !== '#rt-mutes') return;
      try { this.win.history.replaceState(this.win.history.state, '', this.win.location.pathname + this.win.location.search); } catch {}
      this.openMuteManager();
    }

    async fetchCommunitySuggestions(query = '', signal) {
      const base = collectPageCommunities(this.doc, this.win);
      const map = new Map(base.map(e => [e.key.toLowerCase(), e]));
      for (const r of this.store.rules || []) {
        if (r.kind === 'subreddit') {
          const k = r.pattern.toLowerCase();
          if (!map.has(k)) map.set(k, { key: r.pattern, count: 0, icon: globalThis.RTCommunityIcons?.peek?.(r.pattern) || '' });
        }
        for (const sub of r.subreddits || []) {
          const k = sub.toLowerCase();
          if (!map.has(k)) map.set(k, { key: sub, count: 0, icon: globalThis.RTCommunityIcons?.peek?.(sub) || '' });
        }
      }
      const cleanQ = String(query || '').trim().replace(/^\/?r\//i, '');
      const bridgeRead = this.win.RTRaffle?.bridgeRead || globalThis.RTRaffle?.bridgeRead;
      if (bridgeRead && (cleanQ.length >= 2 || cleanQ === '')) {
        try {
          const remote = await bridgeRead({ action: 'community-suggestions', query: cleanQ }, { signal, timeout: 8000 });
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
      return [...map.values()].sort((a, b) => Number(Boolean(b.matched)) - Number(Boolean(a.matched)) || b.count - a.count || a.key.localeCompare(b.key));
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
      try { m.dialog.close(); } catch {}
      m.dialog.remove();
    }

    openMuteManager() {
      if (this.dead) return null;
      if (this.manager?.dialog?.isConnected) {
        this.manager.patternInput?.focus();
        return this.manager;
      }

      const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
      const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
      const make = (tag, cls, text) => {
        const el = tag.includes('-') ? parsedCustomElement(this.doc, tag, cls) : this.doc.createElement(tag);
        if (!tag.includes('-') && cls) el.className = cls;
        if (text != null && text !== '') el.textContent = text;
        return el;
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

      const closeBtn = make('button', 'rt-dialog-close button-small button-secondary icon items-center justify-center button inline-flex');
      closeBtn.type = 'button';
      closeBtn.slot = 'close-button';
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.append(closeIconSvg(this.doc, 16));

      const body = make('div', 'rt-raffle-body');
      const form = make('form', 'rt-raffle-form');
      form.noValidate = true;

      const draft = {
        editId: '',
        kind: 'keyword',
        matchMode: 'word',
        scope: 'everywhere',
        expiry: 'never',
        expiresAt: 0,
        targets: new Set(['title', 'comment']),
        subreddits: [],
        allowlist: [...(this.store.allowlistSubreddits || [])]
      };

      const KIND_LABELS = { keyword: 'Keyword', user: 'User (u/)', subreddit: 'Community (r/)', domain: 'Domain', flair: 'Post flair' };
      const MODE_LABELS = { word: 'Whole word', contains: 'Contains', regex: 'Safe regex' };
      const SCOPE_LABELS = { everywhere: 'Everywhere', onlyOn: 'Only in communities', everywhereBut: 'Except in communities' };
      const EXPIRY_LABELS = { keep: 'Keep its end date', never: 'Permanent', '24h': '24 hours', '7d': '7 days', '30d': '30 days' };

      const controls = {};
      const makeChoiceField = (name, labelText, iconName, initialLabel) => {
        const button = make('button', 'rt-redact-control');
        button.type = 'button';
        button.dataset.rtMuteControl = name;
        button.setAttribute('aria-label', labelText);
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        const caption = make('span', 'rt-redact-control-value', initialLabel);
        const leadIcon = F?.svgIcon ? F.svgIcon(iconName, 20) : muteIconSvg(this.doc, 16);
        const caret = F?.svgIcon ? F.svgIcon('caret-down', 16) : this.doc.createTextNode('▾');
        button.append(leadIcon, caption, caret);
        const wrap = make('div', 'rt-raffle-field');
        wrap.append(make('span', 'rt-raffle-label', labelText), button);
        controls[name] = { button, caption, wrap };
        return wrap;
      };

      const patternInput = make('input');
      patternInput.type = 'text';
      patternInput.placeholder = 'Word, phrase, or /regex/';
      patternInput.autocomplete = 'off';
      patternInput.spellcheck = false;
      patternInput.setAttribute('autocapitalize', 'none');
      patternInput.setAttribute('enterkeyhint', 'done');
      const patternWrap = make('label', 'rt-raffle-field rt-mute-full');
      patternWrap.append(make('span', 'rt-raffle-label', 'Filter text'), patternInput);

      const unlessInput = make('input');
      unlessInput.type = 'text';
      unlessInput.placeholder = 'Skip muting if text also contains… (optional)';
      unlessInput.autocomplete = 'off';
      unlessInput.spellcheck = false;
      const unlessWrap = make('label', 'rt-raffle-field rt-mute-full');
      unlessWrap.append(make('span', 'rt-raffle-label', 'Unless it contains'), unlessInput);

      const kindField = makeChoiceField('kind', 'Filter type', 'filter', KIND_LABELS.keyword);
      const modeField = makeChoiceField('matchMode', 'Match style', 'search', MODE_LABELS.word);
      const scopeField = makeChoiceField('scope', 'Where to apply', 'community', SCOPE_LABELS.everywhere);
      const expiryField = makeChoiceField('expiry', 'Duration', 'calendar', EXPIRY_LABELS.never);
      const subsField = makeChoiceField('subreddits', 'Communities', 'community', 'Select communities');
      subsField.classList.add('rt-mute-full');
      const subsChips = make('div', 'rt-mute-chip-row');
      subsField.append(subsChips);

      // Pill toggle chips for Targets
      const targetsWrap = make('div', 'rt-raffle-field rt-mute-full');
      targetsWrap.append(make('span', 'rt-raffle-label', 'Apply to'));
      const targetsRow = make('div', 'rt-mute-targets-row');
      const targetChips = new Map();
      for (const [key, text] of [['title', 'Post titles'], ['comment', 'Comments'], ['body', 'Post text']]) {
        const chip = make('button', 'rt-fsheet-chip', text);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(draft.targets.has(key)));
        chip.addEventListener('click', () => {
          if (draft.targets.has(key)) draft.targets.delete(key);
          else draft.targets.add(key);
          if (!draft.targets.size) draft.targets.add('title');
          syncTargetChips();
        });
        targetChips.set(key, chip);
        targetsRow.append(chip);
      }
      targetsWrap.append(targetsRow);

      const syncTargetChips = () => {
        for (const [k, btn] of targetChips) btn.setAttribute('aria-pressed', String(draft.targets.has(k)));
      };

      const ruleGrid = make('div', 'rt-mute-grid');
      ruleGrid.append(kindField, modeField, patternWrap, targetsWrap, unlessWrap, scopeField, expiryField, subsField);

      const status = make('p', 'rt-raffle-status text-12 text-neutral-content-weak m-0');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');

      const toolbar = make('div', 'rt-mute-toolbar');
      const saveRuleBtn = make('button', 'button-small button-primary button inline-flex items-center justify-center px-md', 'Add rule');
      saveRuleBtn.type = 'button';
      const cancelEditBtn = make('button', 'button-small button-secondary button inline-flex items-center justify-center px-md', 'Cancel edit');
      cancelEditBtn.type = 'button';
      cancelEditBtn.hidden = true;
      const importBtn = make('button', 'rt-mute-inline-btn', 'Import RES filteReddit JSON');
      importBtn.type = 'button';
      const importFile = make('input');
      importFile.type = 'file';
      importFile.accept = '.json,.resbackup,application/json';
      importFile.hidden = true;
      const leftBtns = make('div', 'flex items-center gap-xs');
      leftBtns.append(saveRuleBtn, cancelEditBtn);
      toolbar.append(leftBtns, importBtn, importFile);

      // Mute-free communities (allowlist) picker using the same subreddit selector
      const allowlistField = makeChoiceField('allowlist', 'Never mute in these communities', 'community', 'None');
      const allowChips = make('div', 'rt-mute-chip-row');
      allowlistField.append(allowChips);

      const rulesList = make('ul', 'rt-mute-list');
      rulesList.setAttribute('aria-label', 'Saved mute rules');

      form.append(ruleGrid, toolbar, status, allowlistField, rulesList);
      body.append(form);

      const doneBtn = make('button', 'button-medium button-secondary button inline-flex items-center justify-center px-md', 'Done');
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
      const mState = { dialog, card, media, onMedia, controller, patternInput, popup: null, controls, historyEntries: null };
      // Rules are not read while muting is off: the list fills in when they arrive.
      mState.sync = () => { if (this.manager !== mState) return; draft.allowlist = [...(this.store.allowlistSubreddits || [])]; syncDraftUI(); renderRuleList(); };
      this.manager = mState;

      const setMsg = (msg, isError = false) => {
        status.textContent = msg;
        if (isError) status.dataset.error = 'true';
        else delete status.dataset.error;
      };

      const renderChips = (container, list, onRemove) => {
        container.replaceChildren(...list.map(sub => {
          const chip = make('span', 'rt-mute-sub-chip');
          chip.append(this.doc.createTextNode('r/' + sub));
          const x = make('button');
          x.type = 'button';
          x.setAttribute('aria-label', `Remove r/${sub}`);
          x.append(closeIconSvg(this.doc, 12));
          x.addEventListener('click', () => onRemove(sub));
          chip.append(x);
          return chip;
        }));
      };

      const syncDraftUI = () => {
        const isText = draft.kind === 'keyword' || draft.kind === 'flair';
        const isSubKind = draft.kind === 'subreddit';
        modeField.hidden = !isText;
        targetsWrap.hidden = draft.kind !== 'keyword';
        unlessWrap.hidden = !isText;
        scopeField.hidden = isSubKind;
        patternWrap.hidden = isSubKind;
        subsField.hidden = !isSubKind && draft.scope === 'everywhere';

        const subsLabel = subsField.querySelector('.rt-raffle-label');
        if (subsLabel) subsLabel.textContent = isSubKind ? 'Communities to mute' : draft.scope === 'onlyOn' ? 'Only in these communities' : 'Except in these communities';

        patternInput.placeholder = draft.kind === 'user' ? 'Username (without u/)'
          : draft.kind === 'domain' ? 'Domain (e.g. example.com)'
          : draft.kind === 'flair' ? 'Flair text or /regex/'
          : 'Word, phrase, or /regex/';

        controls.kind.caption.textContent = KIND_LABELS[draft.kind] || 'Keyword';
        controls.matchMode.caption.textContent = MODE_LABELS[draft.matchMode] || 'Whole word';
        controls.scope.caption.textContent = SCOPE_LABELS[draft.scope] || 'Everywhere';
        controls.expiry.caption.textContent = EXPIRY_LABELS[draft.expiry] || 'Permanent';
        controls.subreddits.caption.textContent = draft.subreddits.length
          ? (draft.subreddits.length === 1 ? 'r/' + draft.subreddits[0] : `${draft.subreddits.length} communities`)
          : 'Select communities';
        controls.allowlist.caption.textContent = draft.allowlist.length
          ? (draft.allowlist.length === 1 ? 'r/' + draft.allowlist[0] : `${draft.allowlist.length} communities`)
          : 'None';

        renderChips(subsChips, draft.subreddits, sub => {
          draft.subreddits = draft.subreddits.filter(s => s !== sub);
          syncDraftUI();
        });
        renderChips(allowChips, draft.allowlist, async sub => {
          draft.allowlist = draft.allowlist.filter(s => s !== sub);
          syncDraftUI();
          const res = await this.send({ action: 'set-allowlist', subreddits: draft.allowlist });
          if (res?.ok && res.store) this.setStore(res.store, { scan: true });
        });

        saveRuleBtn.textContent = draft.editId ? 'Save changes' : 'Add rule';
        cancelEditBtn.hidden = !draft.editId;
        syncTargetChips();
      };

      const resetDraft = () => {
        draft.editId = '';
        draft.kind = 'keyword';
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

      const renderRuleList = () => {
        const rules = this.store.rules || [];
        if (!rules.length) {
          const empty = make('li', 'text-12 text-neutral-content-weak', 'No mute rules yet. Add a word, user, community, domain, or flair above.');
          empty.style.padding = '8px 4px';
          rulesList.replaceChildren(empty);
          return;
        }
        rulesList.replaceChildren(...rules.map(rule => {
          const li = make('li', 'rt-mute-list-item');
          li.dataset.enabled = String(rule.enabled);

          const chk = make('input');
          chk.type = 'checkbox';
          chk.checked = rule.enabled;
          chk.setAttribute('aria-label', `Enable ${Model.reasonLabel(rule)}`);
          chk.addEventListener('change', async () => {
            const res = await this.send({ action: 'toggle-rule', id: rule.id, enabled: chk.checked });
            if (res?.ok && res.store) { this.setStore(res.store, { scan: true }); renderRuleList(); }
            else { chk.checked = !chk.checked; setMsg(res?.error || 'Could not update the rule.', true); }
          });

          const copy = make('div', 'rt-mute-list-copy');
          const title = make('span', 'rt-mute-list-title', Model.reasonLabel(rule));
          const metaParts = [rule.kind];
          if (rule.kind === 'keyword' || rule.kind === 'flair') metaParts.push(rule.matchMode === 'word' ? 'whole word' : rule.matchMode);
          if (rule.targets?.length) metaParts.push(rule.targets.join(' + '));
          if (rule.unless) metaParts.push(`unless "${rule.unless}"`);
          if (rule.scope === 'onlyOn' && rule.subreddits?.length) metaParts.push(`only r/${rule.subreddits.join(', r/')}`);
          if (rule.scope === 'everywhereBut' && rule.subreddits?.length) metaParts.push(`except r/${rule.subreddits.join(', r/')}`);
          const meta = make('span', 'rt-mute-list-meta', metaParts.join(' · '));
          copy.append(title, meta);

          const actions = make('div', 'rt-mute-list-actions');
          const editBtn = make('button', 'rt-mute-inline-btn', 'Edit');
          editBtn.type = 'button';
          editBtn.addEventListener('click', () => {
            draft.editId = rule.id;
            draft.kind = rule.kind;
            draft.matchMode = rule.matchMode || 'word';
            draft.scope = rule.scope || 'everywhere';
            draft.expiresAt = rule.expiresAt > 0 ? rule.expiresAt : 0;
            draft.expiry = draft.expiresAt ? 'keep' : 'never';
            draft.targets = new Set(rule.targets?.length ? rule.targets : ['title', 'comment']);
            draft.subreddits = rule.kind === 'subreddit' ? [rule.pattern] : [...(rule.subreddits || [])];
            patternInput.value = rule.kind === 'subreddit' ? '' : rule.pattern;
            unlessInput.value = rule.unless || '';
            syncDraftUI();
            setMsg(`Editing ${Model.reasonLabel(rule)}`);
            // The form is above the list: bring it back into view, keyboard or not.
            ruleGrid.scrollIntoView?.({ block: 'start' });
            if (!isPhone()) patternInput.focus({ preventScroll: true });
          });

          const delBtn = make('button', 'rt-mute-inline-btn');
          delBtn.type = 'button';
          delBtn.setAttribute('aria-label', `Delete ${Model.reasonLabel(rule)}`);
          delBtn.append(closeIconSvg(this.doc, 14));
          delBtn.addEventListener('click', async () => {
            const res = await this.send({ action: 'remove-rule', id: rule.id });
            if (res?.ok && res.store) {
              this.setStore(res.store, { scan: true });
              if (draft.editId === rule.id) resetDraft();
              renderRuleList();
              setMsg('Rule removed.');
            }
          });

          actions.append(editBtn, delBtn);
          li.append(chk, copy, actions);
          return li;
        }));
      };

      const isPhone = () => Boolean(Sheet && (this.win.matchMedia?.('(max-width: 767.98px)')?.matches || (this.win.innerWidth || 1024) <= 767));

      const openControlMenu = (name) => {
        if (mState.popup?.name === name) { this.closeManagerPopup(true); return; }
        this.closeManagerPopup(false);
        const button = controls[name].button;
        const isCommunityPicker = name === 'subreddits' || name === 'allowlist';

        if (!isCommunityPicker) {
          const map = name === 'kind' ? KIND_LABELS : name === 'matchMode' ? MODE_LABELS : name === 'scope' ? SCOPE_LABELS : EXPIRY_LABELS;
          const current = draft[name];
          const entries = Object.entries(map).filter(([val]) => val !== 'keep' || draft.expiresAt > 0);
          const pickValue = val => {
            draft[name] = val;
            syncDraftUI();
            this.closeManagerPopup(true);
          };

          if (isPhone()) {
            button.setAttribute('aria-expanded', 'true');
            const sheet = Sheet.open({
              title: button.getAttribute('aria-label'),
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
          const ctx = F?.plainContext ? F.plainContext(k => F.svgIcon(k), { role: 'menuitemradio' }) : null;
          for (const [val, lbl] of entries) {
            if (ctx && F?.menuOption) {
              menu.append(F.menuOption(ctx, { label: lbl, icon: false, value: val, checked: val === current, onSelect: () => pickValue(val) }));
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
        const setPicked = async next => {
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
        const ctx = F?.plainContext ? F.plainContext(k => F.svgIcon(k), { role: 'menuitemcheckbox' }) : null;
        let remoteEntries = [];
        let searching = false;
        const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
        note.setAttribute('role', 'status');

        if (!F?.subredditPanel || !ctx) {
          // Minimal fallback if RTFeedFilters is unavailable in an isolated unit test
          const inp = make('input', 'rt-filter-search');
          inp.placeholder = 'Enter r/name and press Enter';
          inp.addEventListener('keydown', e => {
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
          onClear: () => { setPicked([]); syncPanel(); },
          onToggle: key => {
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
          const merged = new Map();
          for (const e of mState.historyEntries || collectPageCommunities(this.doc, this.win)) {
            merged.set(e.key.toLowerCase(), { key: e.key, count: e.count || 0 });
          }
          for (const e of remoteEntries) {
            const k = e.key.toLowerCase();
            if (merged.has(k)) merged.get(k).matched = true;
            else merged.set(k, { key: e.key, count: 0, matched: true });
          }
          const typed = Model.normalizeSubreddit(panel.input.value);
          if (typed && !merged.has(typed)) merged.set(typed, { key: typed, count: 0, matched: true });
          const entries = [...merged.values()].sort((a, b) => Number(Boolean(b.matched)) - Number(Boolean(a.matched)) || b.count - a.count || a.key.localeCompare(b.key));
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
            remoteEntries = list.filter(e => e.matched || e.key.toLowerCase().includes(q.toLowerCase()));
            searching = false;
            syncPanel();
            p.place?.();
          }, 220);
        });

        panel.input.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            const typed = Model.normalizeSubreddit(panel.input.value);
            if (typed) {
              e.preventDefault();
              e.stopPropagation();
              const row = panel.list.querySelector(`[data-rt-sub-row="${typed}"]`);
              if (row) row.click();
              else if (!getPicked().includes(typed)) { setPicked([...getPicked(), typed]); syncPanel(); }
            }
          }
        });

        menu.append(panel.el, note);
        syncPanel();

        if (!mState.historyEntries) {
          this.fetchCommunitySuggestions('', controller.signal).then(entries => {
            if (this.manager !== mState) return;
            mState.historyEntries = entries;
            if (mState.popup?.name === name) syncPanel();
          });
        }

        if (isPhone()) {
          button.setAttribute('aria-expanded', 'true');
          const sheet = Sheet.open({
            title: button.getAttribute('aria-label'),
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

      const attachDesktopPopover = (name, button, menu) => {
        const place = () => {
          if (!button.isConnected) { this.closeManagerPopup(false); return; }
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
        const outside = event => {
          const path = event.composedPath?.() || [event.target];
          if (!path.includes(menu) && !path.includes(button)) this.closeManagerPopup(false);
        };
        const onKey = event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.closeManagerPopup(true); }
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
        controls[key].button.addEventListener('click', () => openControlMenu(key));
      }

      const handleSaveRule = async () => {
        const exp = Model.EXPIRY_PRESETS.find(p => p.id === draft.expiry);
        const expiresAt = draft.expiry === 'keep' ? draft.expiresAt : exp && exp.ms > 0 ? Date.now() + exp.ms : 0;

        if (draft.kind === 'subreddit') {
          if (!draft.subreddits.length) { setMsg('Select at least one community to mute.', true); return; }
          let added = 0;
          const editing = draft.editId;
          const [first, ...more] = draft.subreddits;
          if (editing) {
            const res = await this.send({ action: 'update-rule', id: editing, patch: { kind: 'subreddit', pattern: first, scope: 'everywhere', subreddits: [], unless: '', expiresAt } });
            if (!res?.ok) { setMsg(res?.error || 'Could not save rule.', true); return; }
            if (res.store) this.setStore(res.store, { scan: true });
          }
          for (const sub of editing ? more : draft.subreddits) {
            const res = await this.send({ action: 'add-rule', rule: { kind: 'subreddit', pattern: sub, targets: ['title'], expiresAt } });
            if (res?.ok && res.store) { this.setStore(res.store, { scan: true }); added++; }
          }
          resetDraft();
          renderRuleList();
          setMsg(editing ? 'Rule updated.' : `Added ${added} community mute rule${added === 1 ? '' : 's'}.`);
          return;
        }

        const rawPattern = patternInput.value.trim();
        if (!rawPattern) { setMsg('Enter text to filter first.', true); patternInput.focus(); return; }
        if ((draft.kind === 'keyword' || draft.kind === 'flair') && draft.matchMode === 'regex') {
          const check = Model.validateSafeRegex(rawPattern);
          if (!check.ok) { setMsg(check.error, true); patternInput.focus(); return; }
        }
        if (draft.scope !== 'everywhere' && !draft.subreddits.length) {
          setMsg('Select at least one community for this scope.', true);
          return;
        }

        const rulePayload = {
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

        if (!res?.ok) { setMsg(res?.error || 'Could not save rule.', true); return; }
        if (res.store) this.setStore(res.store, { scan: true });
        const wasEdit = Boolean(draft.editId);
        resetDraft();
        renderRuleList();
        setMsg(wasEdit ? 'Rule updated.' : 'Mute rule added.');
      };

      saveRuleBtn.addEventListener('click', handleSaveRule);
      cancelEditBtn.addEventListener('click', () => { resetDraft(); setMsg(''); });
      form.addEventListener('submit', e => { e.preventDefault(); handleSaveRule(); });

      importBtn.addEventListener('click', () => { importFile.value = ''; importFile.click(); });
      importFile.addEventListener('change', async () => {
        const f = importFile.files?.[0];
        if (!f) return;
        const text = await f.text().catch(() => '');
        const res = await this.send({ action: 'import-res', text });
        if (!res?.ok) { setMsg(res?.error || 'Could not import these rules.', true); return; }
        if (res.store) {
          this.setStore(res.store, { scan: true });
          renderRuleList();
          const skipNote = res.skipped ? ` (${res.skipped} unsupported/unsafe skipped)` : '';
          setMsg(`Imported ${res.added} RES rule${res.added === 1 ? '' : 's'}${skipNote}.`);
        }
      });

      closeBtn.addEventListener('click', () => this.closeMuteManager());
      doneBtn.addEventListener('click', () => this.closeMuteManager());
      dialog.addEventListener('cancel', e => {
        e.preventDefault();
        if (mState.popup) this.closeManagerPopup(true);
        else this.closeMuteManager();
      });
      dialog.addEventListener('click', e => { if (e.target === dialog) this.closeMuteManager(); });

      syncDraftUI();
      renderRuleList();
      if (!this.storeLoaded) this.loadStore().then(ok => { if (!ok) setMsg('Your rules could not be loaded. Close this and try again.', true); mState.sync(); });
      try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); }
      // On phones a focused field opens the keyboard over the sheet before anything has been read.
      if (isPhone(this.win)) { h2.tabIndex = -1; h2.focus({ preventScroll: true }); }
      else patternInput.focus({ preventScroll: true });
      return mState;
    }

    handleBrokerMessage(message, sender, respond) {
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
        if (message.action === 'open-manager') {
          this.openMuteManager();
          respond?.({ ok: true, opened: true });
          return;
        }
        if (message.action === 'community-suggestions') {
          const toPayload = list => {
            const entries = list.slice(0, 40);
            const items = entries.map(e => ({
              name: e.key,
              key: e.key,
              count: e.count || 0,
              matched: Boolean(e.matched),
              icon: e.icon || globalThis.RTCommunityIcons?.peek?.(e.key) || ''
            }));
            return { ok: true, entries, items };
          };
          this.fetchCommunitySuggestions(message.query || '').then(
            entries => respond?.(toPayload(entries)),
            () => respond?.(toPayload(collectPageCommunities(this.doc, this.win)))
          );
          return true;
        }
      }
    }

    teardownAll() {
      this.closeMuteManager();
      this.setPeek(false, { rescan: false });
      this.peekBar?.remove();
      this.peekBar = null;
      this.openPostBanner?.remove();
      this.openPostBanner = null;
      this.toast?.remove();
      this.toast = null;
      clearTimeout(this.toastTimer);
      for (const t of this.routeTimers) clearTimeout(t);
      this.routeTimers.clear();

      for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
        el.removeAttribute('data-rt-muted');
        el.removeAttribute('data-rt-muted-reason');
        globalThis.RTSmoothScroll?.reveal?.(el);
      }
      for (const comment of this.doc.querySelectorAll('shreddit-comment')) if (this.applied.has(comment)) this.restoreComment(comment);
      this.openPost = null;
      this.peekLeaving = null;
      for (const item of this.doc.querySelectorAll('[data-rt-ui="mute-menu-action"]')) {
        item.remove();
      }
      this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied', {
        detail: { mutedPostCount: 0, mutedCommentCount: 0 }
      }));
    }

    destroy() {
      this.dead = true;
      if (this.scanFrame && this.win.cancelAnimationFrame) this.win.cancelAnimationFrame(this.scanFrame);
      for (const unsub of this.unsubs.splice(0)) unsub();
      this.mo?.disconnect();
      this.doc.removeEventListener('toggle', this.onDetailsToggle, true);
      this.doc.removeEventListener('pointerdown', this.onPointerDownMenu, true);
      this.win.removeEventListener('hashchange', this.onHashChange);
      this.doc.removeEventListener('visibilitychange', this.onVisible);
      this.win.removeEventListener('pageshow', this.onPageShow);
      if (globalThis.chrome?.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(this.onRuntimeMessage);
      }
      if (!globalThis.RTCore?.routes || this.doc !== document) {
        this.win.removeEventListener('popstate', this.onRouteChange);
        this.doc.removeEventListener('reddit:route', this.onRouteChange);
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
      const ctrl = new Controller({ readSettings: async () => await globalThis.RTCore.settings.get() || sync || {} });
      if (sync) ctrl.configure(sync);
      globalThis.RTCore.settings.subscribe((s, meta) => { if (!meta?.sync && s) ctrl.configure(s); });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        try {
          const r = await chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' });
          return r?.ok ? r.settings : {};
        } catch { return {}; }
      };
      const ctrl = new Controller({ readSettings: read });
      chrome.runtime.onMessage?.addListener((message, sender) => {
        if (message?.scope === 'rt-posts' && message.action === 'settings-changed' && (!sender?.id || sender.id === chrome.runtime.id)) {
          ctrl.configure(message.settings);
        }
      });
    }
  }
})();
