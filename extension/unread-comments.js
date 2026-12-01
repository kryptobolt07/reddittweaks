/* Unified New Comment Counter (feed "(N new)" badges) & Unread Comment Highlights
   (in-thread bar, visit-history dropdown, relative presets, collapsed-branch "+N new" pills,
   Prev/Next New stepper, and self-reply crediting). Zero Reddit API fetches. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTUnreadComments) return;

  const Model = globalThis.RTThreadVisitsModel;
  const PostModel = globalThis.RTPostModel;
  const ErgonomicsModel = globalThis.RTCommentErgonomicsModel;
  if (!Model) return;

  const SHADOW_STYLE_ATTR = 'data-rt-unread-shadow';
  const SHADOW_STYLE_CSS = [
    '.rt-unread-feed-badge{display:inline-flex;align-items:center;margin-inline-start:4px;',
    'font-size:12px;font-weight:700;line-height:1;color:var(--color-brand-background,#d93900);white-space:nowrap;}',
    ':host-context(.theme-dark) .rt-unread-feed-badge,:host-context([data-theme="dark"]) .rt-unread-feed-badge{color:#ff6b35;}',
    '.rt-unread-feed-badge[data-compact="true"]{font-size:11.5px;margin-inline-start:3px;}'
  ].join('');

  function normalizeSettings(raw) {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw || {});
    return {
      unreadComments: raw?.unreadComments === true,
      unreadFeedBadge: raw?.unreadFeedBadge !== false,
      unreadTheme: ['gold', 'amber', 'teal', 'blue'].includes(raw?.unreadTheme) ? raw.unreadTheme : 'gold',
      unreadSkipOwn: raw?.unreadSkipOwn !== false,
      unreadTrackPrivate: raw?.unreadTrackPrivate === true,
      unreadRetentionDays: [7, 30, 90].includes(Number(raw?.unreadRetentionDays)) ? Number(raw.unreadRetentionDays) : 30
    };
  }

  function adoptCss(doc, id, cssText) {
    if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
    let el = doc.querySelector(`style[data-rt-sheet="${id}"]`);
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

  function detectOwner(doc) {
    const app = doc.querySelector('shreddit-app');
    if (app?.getAttribute('user-logged-in') === 'true') {
      const uid = app.getAttribute('logged-in-user-id') || '';
      const norm = Model.normalizeOwner(uid);
      if (norm !== 'anon') return norm;
    }
    return 'anon';
  }

  function detectSelfUsername(doc) {
    const app = doc.querySelector('shreddit-app');
    const direct = app?.getAttribute('user-name') || app?.getAttribute('username') || '';
    if (direct && /^[A-Za-z0-9_-]{1,20}$/.test(direct.trim())) return direct.trim();
    const drawerLink = doc.querySelector('#user-drawer-content a[href^="/user/"], reddit-header-large a[href^="/user/"][data-testid*="profile" i], shreddit-async-loader[bundlename="user_drawer"] a[href^="/user/"]');
    const href = drawerLink?.getAttribute('href') || '';
    const m = /^\/user\/([A-Za-z0-9_-]{1,20})(?:\/|$)/.exec(href);
    return m ? m[1] : '';
  }

  function isPermalinkPath(pathname, search) {
    if (ErgonomicsModel?.isCommentPermalink) return ErgonomicsModel.isCommentPermalink(pathname, search);
    if (/^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/[a-z0-9]{1,32}|[^/]+\/[a-z0-9]{1,32})\/?$/i.test(String(pathname || ''))) return true;
    try { return new URLSearchParams(String(search || '').replace(/^\?/, '')).has('context'); } catch { return false; }
  }

  function directDetails(comment) {
    if (!comment) return null;
    for (const child of comment.children || []) {
      if (child.tagName === 'DETAILS') return child;
    }
    return null;
  }

  function ownCommentSlot(comment) {
    const details = directDetails(comment);
    const grid = details?.querySelector(':scope > .comment-main-grid');
    if (grid) {
      for (const ch of grid.children) {
        if (ch.id === 'comment-children') continue;
        const slot = ch.matches?.('[slot="comment"]') ? ch : ch.querySelector(':scope > [slot="comment"]');
        if (slot) return slot;
      }
    }
    for (const el of comment.querySelectorAll('[slot="comment"], [slot="comment-body"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function commentMetaSlot(comment) {
    const details = directDetails(comment);
    const summary = details?.querySelector(':scope > summary');
    const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
    if (inSummary) return inSummary;
    for (const el of comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
      if (el.closest('shreddit-comment') === comment) return el;
    }
    return null;
  }

  function isMutedNode(el) {
    if (!el) return false;
    return Boolean(
      el.getAttribute('data-rt-muted') === 'true' ||
      el.closest?.('[data-rt-muted="true"]')
    );
  }

  function findFeedCommentAnchor(card) {
    // Primary: live Shreddit shadow DOM comment action button (identical on Desktop & Phone Web)
    if (card.shadowRoot) {
      const btn = card.shadowRoot.querySelector('a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"]');
      if (btn) {
        const content = btn.querySelector('.rpl-cab--content') || btn;
        return { root: card.shadowRoot, container: content, shadow: true };
      }
    }
    // Fallback: light DOM comment link (search units, custom/archive cards, synthetic fixtures)
    const lightBtn = card.querySelector('a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"], [data-rt-comments-link], a[href*="/comments/"][aria-label*="comment" i]');
    if (lightBtn) {
      return { root: null, container: lightBtn, shadow: false };
    }
    return null;
  }

  function readCardPostId(card) {
    const raw = card.id || card.getAttribute('id') || card.getAttribute('data-post-id') || '';
    const norm = Model.normalizePostId(raw);
    if (norm) return norm;
    const href = card.getAttribute('permalink') || card.querySelector('a[href*="/comments/"]')?.getAttribute('href') || '';
    return Model.postIdFromPath(href);
  }

  function readCardCommentCount(card) {
    const attr = card.getAttribute('comment-count') ?? card.getAttribute('data-comment-count');
    if (attr != null && attr !== '') {
      const n = Number(attr);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    const numEl = card.shadowRoot?.querySelector('a[name="comments-action-button"] faceplate-number[number]') ||
      card.querySelector('faceplate-number[number]');
    if (numEl) {
      const n = Number(numEl.getAttribute('number'));
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
    return null;
  }

  function ensureShadowStyle(shadowRoot, doc) {
    if (!shadowRoot || shadowRoot.querySelector(`style[${SHADOW_STYLE_ATTR}]`)) return;
    const style = (doc || document).createElement('style');
    style.setAttribute(SHADOW_STYLE_ATTR, '1');
    style.textContent = SHADOW_STYLE_CSS;
    shadowRoot.append(style);
  }

  function defaultSend(message) {
    if (!globalThis.chrome?.runtime?.sendMessage) return Promise.resolve({ ok: false });
    return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-thread-visits', ...message })).catch(() => ({ ok: false }));
  }

  class Controller {
    constructor({ win = window, doc = document, send = defaultSend, readSettings, observe = true } = {}) {
      this.win = win;
      this.doc = doc;
      this.send = send;
      this.dead = false;
      this.settings = normalizeSettings({});

      this.owner = detectOwner(doc);
      this.entryCache = new Map(); // postId -> entry | null (for current owner)
      this.pendingLookupIds = new Set();
      this.lookupTimer = 0;
      this.shadowRetryCounts = new WeakMap();
      this.retryTimers = new Set();

      // Active post thread session state
      this.routeGen = 0;
      this.activePostId = '';
      this.session = null; // { postId, owner, previousVisit, previousCount, previousVisits, entry, incognitoSkipped, mode, presetId, cutoffMs }
      this.visitRequestedFor = ''; // `${owner}|${postId}`
      this.bar = null;
      this.barParts = null;
      this.focusTimer = 0;
      this.lastFocusedComment = null;

      // Self-reply tracking
      this.pendingSelfSubmitUntil = 0;
      this.creditedSelfIds = new Set();

      this.unsubs = [];
      this.scanFrame = 0;

      this.onRouteChange = () => this.onRoute();
      this.onDetailsToggle = event => this.handleDetailsToggle(event);
      this.onComposerSubmit = event => this.handlePossibleSubmit(event);
      this.onMutesApplied = () => this.scheduleScan();
      this.onRuntimeMessage = (message, sender) => this.handleBrokerBroadcast(message, sender);

      doc.addEventListener('toggle', this.onDetailsToggle, true);
      doc.addEventListener('submit', this.onComposerSubmit, true);
      doc.addEventListener('click', this.onComposerSubmit, true);
      doc.addEventListener('rt:mutes-applied', this.onMutesApplied);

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
          this.unsubs.push(globalThis.RTCore.observer.subscribe(({ added }) => this.onNodesAdded(added)));
        } else if (typeof win.MutationObserver === 'function') {
          this.mo = new win.MutationObserver(records => {
            const added = [];
            for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) added.push(n);
            if (added.length) this.onNodesAdded(added);
          });
          this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
        }
      }

      if (readSettings) {
        this.ready = Promise.resolve(readSettings()).then(s => this.configure(s || {}), () => this.configure({}));
      } else {
        this.ready = Promise.resolve(this.settings);
      }
    }

    configure(raw) {
      if (this.dead) return this.settings;
      const prev = this.settings;
      const next = normalizeSettings(raw || {});
      this.settings = next;

      if (!next.unreadComments) {
        this.teardownAll();
        return next;
      }

      this.applyThemeCss();
      if (!next.unreadFeedBadge && prev.unreadFeedBadge) {
        this.clearAllFeedBadges();
      }

      if (prev.unreadSkipOwn !== next.unreadSkipOwn) {
        this.applyThreadHighlights();
      }
      this.syncRouteAndScan();
      return next;
    }

    applyThemeCss() {
      const css = this.settings.unreadComments ? Model.buildHighlightCss(this.settings.unreadTheme) : '';
      adoptCss(this.doc, 'rt-unread-theme', css);
    }

    refreshOwner() {
      const nextOwner = detectOwner(this.doc);
      if (nextOwner !== this.owner) {
        this.owner = nextOwner;
        this.entryCache.clear();
        this.pendingLookupIds.clear();
        this.visitRequestedFor = '';
        if (this.session && this.session.owner !== nextOwner) {
          this.teardownThread();
        }
        return true;
      }
      return false;
    }

    onRoute() {
      if (this.dead || !this.settings.unreadComments) return;
      this.syncRouteAndScan();
    }

    syncRouteAndScan() {
      if (this.dead || !this.settings.unreadComments) return;
      this.refreshOwner();
      const postId = Model.postIdFromPath(this.win.location?.pathname || '');

      if (!postId) {
        // Left a post page (e.g. Post -> Feed back navigation): tear down thread UI immediately!
        if (this.activePostId || this.bar || this.session) {
          this.routeGen++;
          this.teardownThread();
        }
        this.scanFeedCards();
        return;
      }

      if (postId !== this.activePostId) {
        // Navigating Feed -> Post or Post A -> Post B
        this.routeGen++;
        this.teardownThread();
        this.activePostId = postId;
      }

      this.ensureThreadSession();
      this.mountOrUpdateBar();
      this.applyThreadHighlights();
      this.scanFeedCards();
    }

    onNodesAdded(added) {
      if (this.dead || !this.settings.unreadComments) return;
      // Check for newly submitted own comments immediately while window is open
      if (this.activePostId && this.pendingSelfSubmitUntil > Date.now()) {
        for (const root of added) {
          const comments = [];
          if (root.matches?.('shreddit-comment')) comments.push(root);
          for (const c of root.querySelectorAll?.('shreddit-comment') || []) comments.push(c);
          for (const c of comments) this.maybeCreditSelfComment(c);
        }
      }
      this.scheduleScan();
    }

    scheduleScan() {
      if (this.scanFrame || this.dead || !this.settings.unreadComments) return;
      const raf = this.win.requestAnimationFrame || (fn => this.win.setTimeout(fn, 16));
      this.scanFrame = raf(() => {
        this.scanFrame = 0;
        if (this.dead || !this.settings.unreadComments) return;
        this.refreshOwner();
        if (this.activePostId) {
          this.ensureThreadSession();
          this.mountOrUpdateBar();
          this.applyThreadHighlights();
        }
        this.scanFeedCards();
      });
    }

    // --- Feed "(N new)" Badge Engine ---

    scanFeedCards() {
      if (this.dead || !this.settings.unreadComments || !this.settings.unreadFeedBadge) return;
      const activeId = Model.postIdFromPath(this.win.location?.pathname || '');
      const cards = this.doc.querySelectorAll('shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card');
      let needLookup = false;

      for (const card of cards) {
        if (!card.isConnected) continue;
        const postId = readCardPostId(card);
        if (!postId) continue;

        // Skip the open post's own primary card on its post page (never put "(N new)" on the post you're currently reading)
        if (activeId && postId === activeId && !card.closest('shreddit-feed')) {
          this.removeFeedBadge(card);
          continue;
        }

        if (isMutedNode(card)) {
          this.removeFeedBadge(card);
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
      this.lookupTimer = this.win.setTimeout(() => {
        this.lookupTimer = 0;
        this.flushLookups();
      }, 35);
    }

    async flushLookups() {
      if (this.dead || !this.settings.unreadComments || !this.pendingLookupIds.size) return;
      const owner = this.owner;
      const batch = [...this.pendingLookupIds].slice(0, 200);
      for (const id of batch) this.pendingLookupIds.delete(id);
      if (this.pendingLookupIds.size) this.scheduleLookupFlush();

      const res = await this.send({ action: 'lookup-batch', owner, postIds: batch });
      if (this.dead || !this.settings.unreadComments || owner !== this.owner || !res?.ok) return;

      const entries = res.entries || {};
      for (const id of batch) {
        this.entryCache.set(id, entries[id] || null);
      }
      this.scanFeedCards();
    }

    renderFeedBadge(card, postId, entry) {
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
              if (!this.dead && this.settings.unreadComments && this.settings.unreadFeedBadge && card.isConnected) {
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
      const label = compact ? `(+${delta})` : `(${delta} new)`;
      let badge = anchor.container.querySelector('[data-rt-unread-badge="true"]');
      if (!badge) {
        badge = this.doc.createElement('span');
        badge.className = 'rt-unread-feed-badge';
        badge.setAttribute('data-rt-unread-badge', 'true');
        anchor.container.append(badge);
      }
      badge.dataset.compact = compact ? 'true' : 'false';
      badge.setAttribute('aria-label', `${delta} new comment${delta === 1 ? '' : 's'} since your last visit`);
      if (badge.textContent !== label) badge.textContent = label;
    }

    removeFeedBadge(card) {
      card.shadowRoot?.querySelectorAll('[data-rt-unread-badge="true"]').forEach(el => el.remove());
      card.querySelectorAll('[data-rt-unread-badge="true"]').forEach(el => el.remove());
    }

    clearAllFeedBadges() {
      for (const card of this.doc.querySelectorAll('shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card')) {
        this.removeFeedBadge(card);
        card.shadowRoot?.querySelectorAll(`style[${SHADOW_STYLE_ATTR}]`).forEach(el => el.remove());
      }
    }

    // --- In-Thread Unread Bar & Comment Highlighter ---

    findActivePostElement(postId) {
      if (!postId) return null;
      // Crucial transition guard: ignore stale feed cards inside <shreddit-feed> during the ~636ms Feed->Post SPA swap!
      for (const el of this.doc.querySelectorAll('shreddit-post[id]')) {
        if (Model.normalizePostId(el.id) !== postId) continue;
        if (el.closest('shreddit-feed')) continue;
        return el;
      }
      return null;
    }

    ensureThreadSession() {
      const postId = this.activePostId;
      if (!postId || this.dead || !this.settings.unreadComments) return;
      const owner = this.owner;
      const visitKey = `${owner}|${postId}`;
      if (this.visitRequestedFor === visitKey) return;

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
      }).then(res => {
        // Stale transition guard: if user already navigated away or disabled feature, discard!
        if (this.dead || this.routeGen !== myGen || !this.settings.unreadComments || this.activePostId !== postId) return;
        if (!res?.ok) return;

        if (res.entry) this.entryCache.set(postId, res.entry);
        const previousVisit = Number(res.previousVisit || 0);
        const previousCount = res.previousCount != null ? Number(res.previousCount) : null;
        const previousVisits = Array.isArray(res.previousVisits) ? res.previousVisits.filter(v => Number.isFinite(v) && v > 0) : [];

        this.session = {
          postId,
          owner,
          previousVisit,
          previousCount,
          previousVisits,
          entry: res.entry || null,
          incognitoSkipped: res.incognitoSkipped === true,
          mode: previousVisit > 0 ? 'visit' : 'off',
          presetId: '',
          cutoffMs: previousVisit > 0 ? previousVisit : 0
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
      bar.setAttribute('aria-label', 'Unread comment highlights');

      const labelWrap = this.doc.createElement('span');
      labelWrap.className = 'rt-unread-bar-label';
      const dot = this.doc.createElement('span');
      dot.className = 'rt-unread-bar-dot';
      dot.setAttribute('aria-hidden', 'true');
      const labelText = this.doc.createElement('label');
      labelText.htmlFor = 'rt-unread-cutoff-select';
      labelText.textContent = 'Highlight comments since:';
      labelWrap.append(dot, labelText);

      const select = this.doc.createElement('select');
      select.id = 'rt-unread-cutoff-select';
      select.className = 'rt-unread-select';
      select.addEventListener('change', () => this.onSelectCutoff(select.value));

      const countPill = this.doc.createElement('span');
      countPill.className = 'rt-unread-count';
      countPill.setAttribute('aria-live', 'polite');

      const actions = this.doc.createElement('div');
      actions.className = 'rt-unread-actions';

      const prevBtn = this.doc.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'rt-unread-btn';
      prevBtn.setAttribute('data-rt-unread-action', 'prev');
      prevBtn.setAttribute('aria-label', 'Previous new comment');
      prevBtn.title = 'Previous new comment';
      prevBtn.textContent = '▲';
      prevBtn.addEventListener('click', () => this.stepNewComment(-1));

      const nextBtn = this.doc.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'rt-unread-btn';
      nextBtn.setAttribute('data-rt-unread-action', 'next');
      nextBtn.setAttribute('aria-label', 'Next new comment');
      nextBtn.title = 'Next new comment';
      nextBtn.textContent = '▼';
      nextBtn.addEventListener('click', () => this.stepNewComment(1));

      const markBtn = this.doc.createElement('button');
      markBtn.type = 'button';
      markBtn.className = 'rt-unread-btn';
      markBtn.setAttribute('data-rt-unread-action', 'mark-read');
      markBtn.title = 'Mark all current comments read now';
      markBtn.textContent = 'Mark read';
      markBtn.addEventListener('click', () => this.handleMarkRead());

      actions.append(prevBtn, nextBtn, markBtn);
      bar.append(labelWrap, select, countPill, actions);

      this.bar = bar;
      this.barParts = { labelText, select, countPill, actions, prevBtn, nextBtn, markBtn };
      return bar;
    }

    populateSelectOptions() {
      if (!this.barParts || !this.session) return;
      const { select } = this.barParts;
      const s = this.session;
      const now = Date.now();
      const currentVal = s.mode === 'visit'
        ? 'visit:' + s.cutoffMs
        : s.mode === 'preset'
          ? 'preset:' + s.presetId
          : 'off';

      const options = [];
      const uniqueVisits = [...new Set(s.previousVisits)].sort((a, b) => b - a);
      if (s.previousVisit > 0 && !uniqueVisits.includes(s.previousVisit)) {
        uniqueVisits.unshift(s.previousVisit);
      }

      if (uniqueVisits.length) {
        uniqueVisits.forEach((ts, idx) => {
          const opt = this.doc.createElement('option');
          opt.value = 'visit:' + ts;
          const rel = Model.formatRelativeDuration(ts, now);
          opt.textContent = idx === 0 ? `Previous visit (${rel})` : `Earlier visit (${rel})`;
          options.push(opt);
        });
      }

      for (const preset of Model.RELATIVE_PRESETS) {
        const opt = this.doc.createElement('option');
        opt.value = 'preset:' + preset.id;
        opt.textContent = preset.label;
        options.push(opt);
      }

      const offOpt = this.doc.createElement('option');
      offOpt.value = 'off';
      offOpt.textContent = s.incognitoSkipped ? 'Off (private tab)' : 'Off';
      options.push(offOpt);

      // Avoid rewriting DOM if option values & selected match
      const sig = options.map(o => o.value + '|' + o.textContent).join('||');
      if (select.dataset.rtOptSig !== sig) {
        select.dataset.rtOptSig = sig;
        select.replaceChildren(...options);
      }
      if ([...select.options].some(o => o.value === currentVal)) {
        select.value = currentVal;
      } else {
        select.value = 'off';
      }
    }

    mountOrUpdateBar() {
      if (!this.activePostId || !this.session) return;
      const tree = this.doc.querySelector('shreddit-comment-tree');
      if (!tree) return;

      if (!this.bar) this.buildBar();
      if (this.bar.nextElementSibling !== tree) {
        tree.before(this.bar);
      }

      const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;
      this.bar.dataset.compact = active ? 'false' : 'true';
      this.barParts.labelText.textContent = active ? 'Highlight comments since:' : 'Highlight new comments:';
      this.populateSelectOptions();
      this.updateBarStats();
    }

    onSelectCutoff(rawValue) {
      if (!this.session) return;
      if (rawValue === 'off') {
        this.session.mode = 'off';
        this.session.presetId = '';
        this.session.cutoffMs = 0;
      } else if (rawValue.startsWith('visit:')) {
        const ts = Number(rawValue.slice(6));
        if (Number.isFinite(ts) && ts > 0) {
          this.session.mode = 'visit';
          this.session.presetId = '';
          this.session.cutoffMs = ts;
        }
      } else if (rawValue.startsWith('preset:')) {
        const id = rawValue.slice(7);
        const preset = Model.RELATIVE_PRESETS.find(p => p.id === id);
        if (preset) {
          this.session.mode = 'preset';
          this.session.presetId = preset.id;
          this.session.cutoffMs = Date.now() - preset.ms;
        }
      }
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

      this.barParts.markBtn.disabled = true;
      try {
        const res = await this.send({ action: 'mark-read', owner, postId, count });
        if (this.dead || this.routeGen !== myGen || !this.session) return;
        if (res?.ok && res.entry) {
          this.entryCache.set(postId, res.entry);
          this.session.entry = res.entry;
          this.session.previousVisit = res.entry.lastVisit;
          this.session.previousCount = res.entry.count;
          this.session.previousVisits = [...res.entry.visits];
        }
        const now = Date.now();
        this.session.mode = 'visit';
        this.session.presetId = '';
        this.session.cutoffMs = now;
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      } finally {
        if (this.barParts?.markBtn) this.barParts.markBtn.disabled = false;
      }
    }

    applyThreadHighlights() {
      const cutoffMs = this.session?.cutoffMs || 0;
      const active = Boolean(this.settings.unreadComments && this.session && this.session.mode !== 'off' && cutoffMs > 0);
      const selfUser = this.settings.unreadSkipOwn ? detectSelfUsername(this.doc) : '';

      const comments = this.doc.querySelectorAll('shreddit-comment');
      for (const comment of comments) {
        const createdMs = Model.parseCreatedMs(
          comment.getAttribute('created') ||
          comment.querySelector('faceplate-timeago[ts]')?.getAttribute('ts') ||
          comment.querySelector('time[datetime]')?.getAttribute('datetime') || ''
        );
        const author = comment.getAttribute('author') || '';
        const selfSubmitted = this.settings.unreadSkipOwn && comment.getAttribute('data-rt-self-submitted') === 'true';
        const muted = isMutedNode(comment);
        const unread = active && !muted && !selfSubmitted && Model.isCommentUnread(createdMs, cutoffMs, {
          author,
          selfUsername: selfUser,
          skipOwn: this.settings.unreadSkipOwn
        });

        const bodySlot = ownCommentSlot(comment);
        if (unread) {
          comment.setAttribute('data-rt-unread-comment', 'true');
          bodySlot?.setAttribute('data-rt-unread-body', 'true');
          const meta = commentMetaSlot(comment);
          if (meta && !meta.querySelector('[data-rt-unread-pill="true"]')) {
            const pill = this.doc.createElement('span');
            pill.className = 'rt-unread-comment-pill';
            pill.setAttribute('data-rt-unread-pill', 'true');
            pill.textContent = 'New';
            meta.append(pill);
          }
        } else {
          comment.removeAttribute('data-rt-unread-comment');
          comment.removeAttribute('data-rt-unread-focus');
          bodySlot?.removeAttribute('data-rt-unread-body');
          const meta = commentMetaSlot(comment);
          meta?.querySelector('[data-rt-unread-pill="true"]')?.remove();
        }
      }

      this.refreshCollapsedPills();
      this.updateBarStats();
    }

    refreshCollapsedPills() {
      const comments = this.doc.querySelectorAll('shreddit-comment');
      for (const comment of comments) {
        const details = directDetails(comment);
        const meta = commentMetaSlot(comment);
        if (!meta) continue;
        const existing = meta.querySelector('[data-rt-unread-collapsed="true"]');

        if (!details || details.open || !this.settings.unreadComments || !this.session?.cutoffMs) {
          existing?.remove();
          continue;
        }

        // Count unread non-muted descendant comments inside this collapsed branch (excluding self)
        let unreadDescendants = 0;
        for (const desc of comment.querySelectorAll('shreddit-comment[data-rt-unread-comment="true"]')) {
          if (desc !== comment && !isMutedNode(desc)) unreadDescendants++;
        }

        if (unreadDescendants > 0) {
          const text = `+${unreadDescendants} new`;
          if (existing) {
            if (existing.textContent !== text) existing.textContent = text;
          } else {
            const pill = this.doc.createElement('span');
            pill.className = 'rt-unread-collapsed-pill';
            pill.setAttribute('data-rt-unread-collapsed', 'true');
            pill.title = `${unreadDescendants} unread repl${unreadDescendants === 1 ? 'y' : 'ies'} inside collapsed thread`;
            pill.textContent = text;
            meta.append(pill);
          }
        } else {
          existing?.remove();
        }
      }
    }

    getUnreadComments() {
      return [...this.doc.querySelectorAll('shreddit-comment[data-rt-unread-comment="true"]')].filter(
        el => el.isConnected && !el.closest('[data-rt-ui]') && !isMutedNode(el)
      );
    }

    updateBarStats() {
      if (!this.barParts || !this.session) return;
      const { countPill, prevBtn, nextBtn, markBtn } = this.barParts;
      const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;

      if (!active) {
        countPill.hidden = true;
        prevBtn.hidden = true;
        nextBtn.hidden = true;
        markBtn.hidden = true;
        return;
      }

      const unreadList = this.getUnreadComments();
      const shownNew = unreadList.length;
      const postEl = this.findActivePostElement(this.activePostId);
      const liveTotal = postEl ? readCardCommentCount(postEl) : null;
      const totalDelta = this.session.mode === 'visit' && this.session.previousCount != null && liveTotal != null
        ? Math.max(0, liveTotal - this.session.previousCount)
        : 0;
      const permalink = isPermalinkPath(this.win.location?.pathname || '', this.win.location?.search || '');

      let summary;
      if (permalink) {
        summary = `Permalink · ${shownNew} new shown`;
      } else if (totalDelta > shownNew) {
        summary = `${shownNew} new shown · ${totalDelta} new total`;
      } else if (shownNew > 0) {
        summary = `${shownNew} new shown`;
      } else {
        summary = 'No new comments shown';
      }

      countPill.hidden = false;
      countPill.textContent = summary;
      prevBtn.hidden = false;
      nextBtn.hidden = false;
      markBtn.hidden = this.session.incognitoSkipped === true;
      prevBtn.disabled = shownNew === 0;
      nextBtn.disabled = shownNew === 0;
    }

    headerOffset() {
      const raw = this.win.getComputedStyle?.(this.doc.documentElement)?.getPropertyValue('--rt-visible-header-height');
      const parsed = parseFloat(raw || '');
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
    }

    stepNewComment(direction) {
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
          target = list.find(el => el.getBoundingClientRect().top > headerH + 16) || list[0];
        } else {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i].getBoundingClientRect().top < headerH - 16) { target = list[i]; break; }
          }
          target ||= list[list.length - 1];
        }
      }
      if (!target) return false;

      // Expand any collapsed ancestor <details> so unread replies inside collapsed branches become visible!
      let parent = target.parentElement;
      while (parent) {
        if (parent.tagName === 'DETAILS' && !parent.open) {
          parent.open = true;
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

    handleDetailsToggle(event) {
      if (this.dead || !this.settings.unreadComments || !this.session?.cutoffMs) return;
      const details = event?.target;
      if (!details || details.tagName !== 'DETAILS') return;
      if (details.parentElement?.tagName === 'SHREDDIT-COMMENT') {
        this.refreshCollapsedPills();
      }
    }

    handlePossibleSubmit(event) {
      if (this.dead || !this.settings.unreadComments || !this.activePostId) return;
      if (event.type === 'click') {
        const btn = event.target?.closest?.('button[type="submit"], button[slot="submit-button"], [slot="submit-button"] button');
        if (!btn || btn.disabled) return;
        if (!btn.closest?.('shreddit-composer, shreddit-simple-composer, comment-composer-host')) return;
      } else if (event.type === 'submit') {
        if (!event.target?.closest?.('shreddit-composer, shreddit-simple-composer, comment-composer-host')) return;
      }
      this.pendingSelfSubmitUntil = Date.now() + 12000;
    }

    maybeCreditSelfComment(comment) {
      if (!comment || !this.activePostId || this.pendingSelfSubmitUntil <= Date.now()) return;
      const thingId = (comment.getAttribute('thingid') || comment.id || '').toLowerCase();
      if (!thingId || this.creditedSelfIds.has(thingId)) return;
      const selfUser = detectSelfUsername(this.doc);
      const author = (comment.getAttribute('author') || '').trim();
      const createdMs = Model.parseCreatedMs(comment.getAttribute('created') || '');
      const isFresh = createdMs > 0 && Math.abs(Date.now() - createdMs) < 30000;
      const matchesSelf = selfUser ? author.toLowerCase() === selfUser.toLowerCase() : isFresh;
      if (!matchesSelf) return;

      this.creditedSelfIds.add(thingId);
      comment.setAttribute('data-rt-self-submitted', 'true');
      const postId = this.activePostId;
      const owner = this.owner;
      const postEl = this.findActivePostElement(postId);
      const currentCount = postEl ? readCardCommentCount(postEl) : null;

      this.send({ action: 'self-reply', owner, postId, delta: 1, currentCount }).then(res => {
        if (!this.dead && res?.ok && res.entry && owner === this.owner) {
          this.entryCache.set(postId, res.entry);
        }
      });
    }

    handleBrokerBroadcast(message, sender) {
      if (this.dead || message?.scope !== 'rt-thread-visits') return;
      const ownId = globalThis.chrome?.runtime?.id;
      if (sender?.id && ownId && sender.id !== ownId) return;

      if (message.action === 'cleared') {
        this.entryCache.clear();
        this.clearAllFeedBadges();
        if (this.session) {
          this.session.previousVisit = 0;
          this.session.previousCount = null;
          this.session.previousVisits = [];
          this.session.mode = 'off';
          this.session.cutoffMs = 0;
          this.mountOrUpdateBar();
          this.applyThreadHighlights();
        }
        return;
      }

      if (message.action === 'updated' && message.owner === this.owner && message.postId && message.entry) {
        this.entryCache.set(message.postId, message.entry);
        if (this.settings.unreadComments && this.settings.unreadFeedBadge) {
          this.scanFeedCards();
        }
      }
    }

    teardownThread() {
      this.activePostId = '';
      this.session = null;
      this.visitRequestedFor = '';
      this.lastFocusedComment = null;
      this.pendingSelfSubmitUntil = 0;
      clearTimeout(this.focusTimer);
      this.bar?.remove();
      this.bar = null;
      this.barParts = null;

      for (const c of this.doc.querySelectorAll('shreddit-comment[data-rt-unread-comment], shreddit-comment[data-rt-unread-focus]')) {
        c.removeAttribute('data-rt-unread-comment');
        c.removeAttribute('data-rt-unread-focus');
      }
      for (const b of this.doc.querySelectorAll('[data-rt-unread-body]')) {
        b.removeAttribute('data-rt-unread-body');
      }
      for (const pill of this.doc.querySelectorAll('[data-rt-unread-pill="true"], [data-rt-unread-collapsed="true"]')) {
        pill.remove();
      }
    }

    teardownAll() {
      this.routeGen++;
      clearTimeout(this.lookupTimer);
      this.lookupTimer = 0;
      this.pendingLookupIds.clear();
      for (const t of this.retryTimers) clearTimeout(t);
      this.retryTimers.clear();
      this.teardownThread();
      this.clearAllFeedBadges();
      adoptCss(this.doc, 'rt-unread-theme', '');
    }

    destroy() {
      this.dead = true;
      if (this.scanFrame && this.win.cancelAnimationFrame) this.win.cancelAnimationFrame(this.scanFrame);
      for (const unsub of this.unsubs.splice(0)) unsub();
      this.mo?.disconnect();
      this.doc.removeEventListener('toggle', this.onDetailsToggle, true);
      this.doc.removeEventListener('submit', this.onComposerSubmit, true);
      this.doc.removeEventListener('click', this.onComposerSubmit, true);
      this.doc.removeEventListener('rt:mutes-applied', this.onMutesApplied);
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
