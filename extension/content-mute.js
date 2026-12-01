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
  const MENU_ROW_CLS = 'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

  function normalizeSettings(raw) {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw || {});
    return {
      contentMuting: raw?.contentMuting === true,
      muteCommentAction: ['placeholder', 'collapse', 'hide'].includes(raw?.muteCommentAction) ? raw.muteCommentAction : 'placeholder',
      muteCommentReplies: ['keep', 'collapse', 'hide'].includes(raw?.muteCommentReplies) ? raw.muteCommentReplies : 'keep',
      muteShowPeek: raw?.muteShowPeek !== false,
      muteHidePostBody: raw?.muteHidePostBody === true
    };
  }

  function contextSubredditFromPath(pathname) {
    const m = /^\/r\/([a-z0-9_]{2,21})(?:\/|$)/i.exec(String(pathname || ''));
    const sub = m?.[1]?.toLowerCase() || '';
    return sub && sub !== 'all' && sub !== 'popular' ? sub : '';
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

  function extractPostMeta(card, includeBody) {
    const title = card.getAttribute('post-title') ||
      card.querySelector('[slot="title"], a[data-testid="post-title-text"], [id^="post-title-"]')?.textContent || '';
    const author = card.getAttribute('author') ||
      card.querySelector('a[href^="/user/"]')?.getAttribute('href')?.match(/^\/user\/([^/?#]+)/i)?.[1] || '';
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

  function muteIconSvg(doc) {
    const svg = doc.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ fill: 'currentColor', height: '20', width: '20', viewBox: '0 0 20 20', 'aria-hidden': 'true' })) {
      svg.setAttribute(k, v);
    }
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 0 1 3.74 1.26l-8.68 8.68A6.2 6.2 0 0 1 10 3.8Zm0 12.4a6.2 6.2 0 0 1-3.74-1.26l8.68-8.68A6.2 6.2 0 0 1 10 16.2Z');
    svg.append(p);
    return svg;
  }

  function defaultSend(message) {
    if (!globalThis.chrome?.runtime?.sendMessage) return Promise.resolve({ ok: false });
    return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-mutes', ...message })).catch(() => ({ ok: false }));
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

      this.peekActive = false;
      this.revealedComments = new WeakSet();
      this.autoCollapsedComments = new WeakSet();
      this.dismissedBanners = new Set(); // postId
      this.peekBar = null;
      this.openPostBanner = null;
      this.toast = null;
      this.toastTimer = 0;
      this.lastRouteKey = (win.location?.pathname || '') + (win.location?.search || '');
      this.scanFrame = 0;
      this.unsubs = [];

      this.onRouteChange = () => this.onRoute();
      this.onDetailsToggle = event => this.handleDetailsToggle(event);
      this.onPointerDownMenu = event => this.handleMenuOpen(event);
      this.onRuntimeMessage = (message, sender) => this.handleBrokerMessage(message, sender);

      doc.addEventListener('toggle', this.onDetailsToggle, true);
      doc.addEventListener('pointerdown', this.onPointerDownMenu, true);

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
          this.unsubs.push(globalThis.RTCore.observer.subscribe(() => this.scheduleScan()));
        } else if (typeof win.MutationObserver === 'function') {
          this.mo = new win.MutationObserver(() => this.scheduleScan());
          this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
        }
      }

      const loadSettings = readSettings ? Promise.resolve(readSettings()).catch(() => ({})) : Promise.resolve({});
      const loadStore = Promise.resolve(this.readStoreFn()).catch(() => null);
      this.ready = Promise.all([loadSettings, loadStore]).then(([s, store]) => {
        if (store) this.setStore(store, { scan: false });
        return this.configure(s || {});
      });
    }

    setStore(rawStore, { scan = true } = {}) {
      if (this.dead) return;
      this.store = Model.normalizeStore(rawStore, { pruneExpired: true, now: Date.now() });
      this.compiled = Model.compileRules(this.store, Date.now());
      if (scan && this.settings.contentMuting) {
        this.applyAll();
      }
    }

    configure(raw) {
      if (this.dead) return this.settings;
      const prev = this.settings;
      const next = normalizeSettings(raw || {});
      this.settings = next;

      if (!next.contentMuting) {
        this.teardownAll();
        return next;
      }

      // Reload rules from worker when toggled from off -> on
      if (!prev.contentMuting && next.contentMuting && !this.store.rules.length) {
        Promise.resolve(this.readStoreFn()).then(store => {
          if (!this.dead && store) this.setStore(store, { scan: true });
        }, () => {});
      }

      this.applyAll();
      return next;
    }

    onRoute() {
      if (this.dead) return;
      const nextKey = (this.win.location?.pathname || '') + (this.win.location?.search || '');
      if (nextKey !== this.lastRouteKey) {
        this.lastRouteKey = nextKey;
        this.setPeek(false, { rescan: false });
        this.openPostBanner?.remove();
        this.openPostBanner = null;
        this.peekBar?.remove();
        this.peekBar = null;
      }
      if (this.settings.contentMuting) this.scheduleScan();
    }

    scheduleScan() {
      if (this.scanFrame || this.dead || !this.settings.contentMuting) return;
      const raf = this.win.requestAnimationFrame || (fn => this.win.setTimeout(fn, 16));
      this.scanFrame = raf(() => {
        this.scanFrame = 0;
        if (!this.dead && this.settings.contentMuting) this.applyAll();
      });
    }

    applyAll() {
      if (this.dead || !this.settings.contentMuting) return;
      // Recompile if any rule has an expiry timestamp that may have passed
      const now = Date.now();
      if (this.store.rules.some(r => r.expiresAt > 0 && r.expiresAt <= now)) {
        this.compiled = Model.compileRules(this.store, now);
      }

      const pathname = this.win.location?.pathname || '';
      const ctxSub = contextSubredditFromPath(pathname);
      const openPostId = postIdFromPath(pathname);
      const permCid = permalinkCommentId(pathname);

      let mutedPostCount = 0;
      let mutedCommentCount = 0;
      let changed = false;

      // 1. Evaluate posts (feeds, search results, profile/archive cards)
      const cards = this.doc.querySelectorAll('shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card');
      let openPostMatched = null;
      let openPostEl = null;

      for (const card of cards) {
        if (!card.isConnected) continue;
        const meta = extractPostMeta(card, this.settings.muteHidePostBody);
        const isOpenPost = Boolean(openPostId && meta.id === openPostId && !card.closest('shreddit-feed'));

        const hit = Model.matchPost(this.compiled, meta, {
          includeBody: this.settings.muteHidePostBody,
          contextSubreddit: ctxSub
        });

        if (isOpenPost) {
          // NEVER hide the currently open post page! Show a non-destructive notice instead.
          const unit = card.closest('article') || card;
          if (unit.hasAttribute('data-rt-muted')) {
            unit.removeAttribute('data-rt-muted');
            unit.removeAttribute('data-rt-muted-reason');
            changed = true;
          }
          if (hit && !this.dismissedBanners.has(openPostId)) {
            openPostMatched = hit;
            openPostEl = card;
          }
          continue;
        }

        const unit = (card.tagName === 'SHREDDIT-POST' && card.closest('article')) || card;
        if (hit) {
          mutedPostCount++;
          if (unit.getAttribute('data-rt-muted') !== 'true') {
            unit.setAttribute('data-rt-muted', 'true');
            unit.setAttribute('data-rt-muted-reason', hit.reason);
            changed = true;
          }
          if (this.peekActive) globalThis.RTSmoothScroll?.reveal?.(unit);
        } else if (unit.hasAttribute('data-rt-muted')) {
          unit.removeAttribute('data-rt-muted');
          unit.removeAttribute('data-rt-muted-reason');
          globalThis.RTSmoothScroll?.reveal?.(unit);
          changed = true;
        }
      }

      this.syncOpenPostBanner(openPostEl, openPostId, openPostMatched);

      // 2. Evaluate comments (post pages & profile comments)
      const comments = this.doc.querySelectorAll('shreddit-comment');
      for (const comment of comments) {
        if (!comment.isConnected) continue;
        const meta = extractCommentMeta(comment, ctxSub);
        const hit = Model.matchComment(this.compiled, meta, { contextSubreddit: ctxSub });

        if (!hit || this.revealedComments.has(comment)) {
          if (this.restoreComment(comment)) changed = true;
          continue;
        }

        mutedCommentCount++;
        const isTargetPermalink = Boolean(permCid && meta.thingId === permCid);
        if (this.applyCommentMute(comment, hit, { isTargetPermalink })) changed = true;
      }

      this.syncPeekBar(openPostId ? mutedCommentCount : mutedPostCount, Boolean(openPostId));
      if (changed) {
        this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied', {
          detail: { mutedPostCount, mutedCommentCount }
        }));
      }
    }

    applyCommentMute(comment, hit, { isTargetPermalink = false } = {}) {
      let action = this.settings.muteCommentAction;
      const replies = this.settings.muteCommentReplies;
      // Never silently vanish a directly linked permalink comment; downgrade to 1-tap placeholder.
      if (isTargetPermalink && action === 'hide') action = 'placeholder';

      const details = directDetails(comment);
      let changed = false;

      if (action === 'hide' && replies !== 'keep') {
        this.removeCommentPlaceholder(comment);
        this.removeCommentMetaChip(comment);
        comment.removeAttribute('data-rt-muted-comment');
        if (comment.getAttribute('data-rt-muted') !== 'true') {
          comment.setAttribute('data-rt-muted', 'true');
          comment.setAttribute('data-rt-muted-reason', hit.reason);
          changed = true;
        }
        return changed;
      }

      if (comment.hasAttribute('data-rt-muted')) {
        comment.removeAttribute('data-rt-muted');
        comment.removeAttribute('data-rt-muted-reason');
        changed = true;
      }

      if (action === 'collapse' || (action === 'placeholder' && replies === 'collapse')) {
        this.removeCommentPlaceholder(comment);
        comment.removeAttribute('data-rt-muted-comment');
        if (details && details.open) {
          details.open = false;
          details.removeAttribute('open');
          this.autoCollapsedComments.add(comment);
          changed = true;
        }
        this.ensureCommentMetaChip(comment, `Muted (${hit.reason})`);
        return changed;
      }

      // Placeholder mode (or hide + keep replies)
      if (action === 'placeholder' && replies === 'hide' && !isTargetPermalink) {
        this.removeCommentPlaceholder(comment);
        this.removeCommentMetaChip(comment);
        comment.removeAttribute('data-rt-muted-comment');
        if (comment.getAttribute('data-rt-muted') !== 'true') {
          comment.setAttribute('data-rt-muted', 'true');
          comment.setAttribute('data-rt-muted-reason', hit.reason);
          changed = true;
        }
        return changed;
      }

      // Hide only this comment's body/actionRow via placeholder while keeping #comment-children intact!
      this.removeCommentMetaChip(comment);
      if (comment.getAttribute('data-rt-muted-comment') !== 'placeholder') {
        comment.setAttribute('data-rt-muted-comment', 'placeholder');
        comment.setAttribute('data-rt-muted-reason', hit.reason);
        changed = true;
      }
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
          this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied'));
        });
        bar.append(label, btn);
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
        this.removeCommentMetaChip(comment);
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
        if (count <= 0 && this.peekActive) this.setPeek(false, { rescan: false });
        return;
      }

      const mountTarget = isPostPage
        ? this.doc.querySelector('shreddit-comment-tree')
        : (this.doc.querySelector('shreddit-feed') || this.doc.querySelector('[data-testid="search-sdui-post"]')?.parentElement);
      if (!mountTarget) return;

      if (!this.peekBar) {
        const bar = this.doc.createElement('div');
        bar.className = 'rt-mute-peek-bar';
        bar.setAttribute('data-rt-ui', 'mute-peek');
        const label = this.doc.createElement('span');
        label.className = 'rt-mute-peek-label';
        const btn = this.doc.createElement('button');
        btn.type = 'button';
        btn.className = 'rt-mute-inline-btn';
        btn.addEventListener('click', () => this.setPeek(!this.peekActive));
        bar.append(label, btn);
        this.peekBar = bar;
      }

      const noun = isPostPage ? (count === 1 ? 'comment' : 'comments') : (count === 1 ? 'post' : 'posts');
      const label = this.peekBar.querySelector('.rt-mute-peek-label');
      const btn = this.peekBar.querySelector('button');
      this.peekBar.dataset.active = this.peekActive ? 'true' : 'false';
      if (label) {
        label.textContent = this.peekActive
          ? `Showing ${count} muted ${noun}`
          : `${count} muted ${noun}`;
      }
      if (btn) btn.textContent = this.peekActive ? 'Hide' : 'Show';

      if (!this.peekBar.isConnected || this.peekBar.parentElement !== mountTarget.parentElement) {
        mountTarget.before(this.peekBar);
      }
    }

    setPeek(active, { rescan = true } = {}) {
      this.peekActive = Boolean(active);
      if (this.peekActive) {
        this.doc.documentElement.setAttribute('data-rt-mute-peek', 'true');
        for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
          globalThis.RTSmoothScroll?.reveal?.(el);
        }
      } else {
        this.doc.documentElement.removeAttribute('data-rt-mute-peek');
      }
      if (rescan && this.settings.contentMuting) this.applyAll();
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
        const author = Model.normalizeUsername(meta.author);
        if (author && !slot.querySelector('[data-rt-menu-action="mute-author"]')) {
          const item = this.buildMenuAction('mute-author', `Mute u/${author}`, () => this.quickMute({
            kind: 'user',
            pattern: author,
            targets: ['title', 'comment']
          }));
          slot.append(item);
        }
        const ctxSub = contextSubredditFromPath(this.win.location?.pathname || '');
        if (meta.subreddit && !ctxSub && !slot.querySelector('[data-rt-menu-action="mute-subreddit"]')) {
          const item = this.buildMenuAction('mute-subreddit', `Mute r/${meta.subreddit}`, () => this.quickMute({
            kind: 'subreddit',
            pattern: meta.subreddit,
            targets: ['title']
          }));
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

    handleBrokerMessage(message, sender) {
      if (this.dead || message?.scope !== 'rt-mutes') return;
      const ownId = globalThis.chrome?.runtime?.id;
      if (sender?.id && ownId && sender.id !== ownId) return;
      if (message.action === 'rules-changed' && message.store) {
        this.setStore(message.store, { scan: true });
      }
    }

    teardownAll() {
      this.setPeek(false, { rescan: false });
      this.peekBar?.remove();
      this.peekBar = null;
      this.openPostBanner?.remove();
      this.openPostBanner = null;
      this.toast?.remove();
      this.toast = null;
      clearTimeout(this.toastTimer);

      for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
        el.removeAttribute('data-rt-muted');
        el.removeAttribute('data-rt-muted-reason');
        globalThis.RTSmoothScroll?.reveal?.(el);
      }
      for (const comment of this.doc.querySelectorAll('shreddit-comment')) {
        this.restoreComment(comment);
      }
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
