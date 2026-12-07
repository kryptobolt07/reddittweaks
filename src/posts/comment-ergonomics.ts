/* Phase 1 Comment Reading Ergonomics runtime:
   color/CVD threadlines, viewport-clamped Comment Jump (Easy/Pro) & Back-to-Top,
   AutoMod/pinned bot collapse with inline summary, collapse child comments,
   rate-limited auto-load more comments, and enhanced comment composer. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTCommentErgonomics) return;

  const Model = globalThis.RTCommentErgonomicsModel;
  const PostModel = globalThis.RTPostModel;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MIN_MORE_INTERVAL_MS = 900;
  const MAX_MORE_LOADS_PER_ROUTE = 40;
  const MAX_DRAFT_CHARS = 40000;
  const MORE_BUTTON_TEXT_RE =
    /^(?:view\s+more\s+comments|load\s+more\s+comments|(?:\d+\s+)?more\s+repl(?:y|ies)|continue\s+this\s+thread)$/i;

  function effectiveFromRaw(raw: Partial<RTSettings> | null | undefined): RTCommentErgonomicsSettings {
    if (PostModel?.effectiveSettings) return PostModel.effectiveSettings(raw);
    return {
      commentThreadlines: ['off', 'classic', 'muted', 'autumn'].includes(raw?.commentThreadlines!)
        ? raw!.commentThreadlines!
        : 'off',
      commentThreadlinesCvd: raw?.commentThreadlinesCvd === true,
      commentJump: ['off', 'easy', 'pro'].includes(raw?.commentJump!) ? raw!.commentJump! : 'off',
      commentJumpSide: raw?.commentJumpSide === 'left' ? 'left' : 'right',
      backToTop: raw?.backToTop === true,
      collapseAutoMod: raw?.collapseAutoMod === true,
      collapseChildComments: raw?.collapseChildComments === true,
      autoLoadMoreComments: raw?.autoLoadMoreComments === true,
      betterComposer: raw?.betterComposer === true
    };
  }

  function svgArrow(doc: Document | null | undefined, d: string) {
    const svg = (doc || document).createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    const path = (doc || document).createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  }

  function deepActiveElement(doc: Document | null | undefined) {
    let active: Element | null = doc?.activeElement || null;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  function isEditable(el: Element | null | undefined) {
    if (!el || el.nodeType !== 1) return false;
    if ((el as HTMLElement).isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return Boolean(el.closest?.('shreddit-composer, shreddit-simple-composer, [contenteditable="true"]'));
  }

  function modalOrFullscreenOpen(doc: Document) {
    if (doc.fullscreenElement) return true;
    return Boolean(
      doc.querySelector(
        '[data-rt-modal-open], dialog[open], rpl-dialog[open], rpl-bottom-sheet[open], shreddit-sheet[open]'
      )
    );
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

  function findComposerField(composer: HTMLElement): RTCommentComposerField | null {
    return (
      composer.querySelector?.<RTCommentComposerField>(
        'textarea, [contenteditable="true"], [role="textbox"]'
      ) ||
      composer.shadowRoot?.querySelector?.<RTCommentComposerField>(
        'textarea, [contenteditable="true"], [role="textbox"]'
      ) ||
      null
    );
  }

  function findSubmitButton(composer: HTMLElement) {
    const sel =
      'button[type="submit"]:not(:disabled), [slot="submit-button"] button:not(:disabled), button[slot="submit-button"]:not(:disabled)';
    return (
      composer.querySelector?.<HTMLButtonElement>(sel) ||
      composer.shadowRoot?.querySelector?.<HTMLButtonElement>(sel) ||
      null
    );
  }

  function readFieldText(field: RTCommentComposerField | null) {
    if (!field) return '';
    return typeof field.value === 'string' ? field.value : field.textContent || '';
  }

  function writeFieldText(
    win: Window & typeof globalThis,
    field: RTCommentComposerField | null,
    text: string
  ) {
    if (!field) return;
    if (typeof field.value === 'string') field.value = text;
    else field.textContent = text;
    field.dispatchEvent(new win.Event('input', { bubbles: true }));
  }

  function directDetails(comment: Element | null | undefined): HTMLDetailsElement | null {
    if (!comment) return null;
    try {
      const hit = comment.querySelector<HTMLDetailsElement>(':scope > details');
      if (hit) return hit;
    } catch {}
    for (const child of comment.children || []) {
      if (child.tagName === 'DETAILS') return child as HTMLDetailsElement;
    }
    return null;
  }

  function isCommentCollapsed(comment: Element) {
    const details = directDetails(comment);
    if (details) return !details.open;
    return Boolean(comment?.hasAttribute?.('collapsed'));
  }

  function collapseComment(comment: Element) {
    const details = directDetails(comment);
    if (details) {
      const wasOpen = details.open || details.hasAttribute('open');
      details.open = false;
      details.removeAttribute('open');
      return { ok: true, wasOpen };
    }
    if (!comment.children?.length && !comment.hasAttribute?.('author')) return { ok: false, wasOpen: false };
    const wasOpen = !comment.hasAttribute?.('collapsed');
    try {
      (comment as Element & { collapsed?: boolean }).collapsed = true;
    } catch {}
    comment.setAttribute?.('collapsed', '');
    return { ok: true, wasOpen };
  }

  function expandComment(comment: Element) {
    const details = directDetails(comment);
    if (details) {
      details.open = true;
      details.setAttribute('open', '');
      return;
    }
    try {
      (comment as Element & { collapsed?: boolean }).collapsed = false;
    } catch {}
    comment.removeAttribute?.('collapsed');
  }

  function isVisibleMoreButton(btn: HTMLButtonElement | null | undefined) {
    if (!btn || btn.tagName !== 'BUTTON' || btn.disabled || btn.hidden) return false;
    if (
      btn.closest?.(
        '[data-rt-ui], [slot="loading"], [slot="error"], .invisible, [hidden], [aria-hidden="true"]'
      )
    )
      return false;
    if (btn.classList?.contains('invisible') || btn.classList?.contains('pointer-events-none')) return false;
    const aria = (btn.getAttribute('aria-label') || '').trim();
    if (/^loading$/i.test(aria)) return false;
    if (btn.closest?.('details:not([open])')) return false;
    const text = (aria || btn.textContent || '').replace(/\s+/g, ' ').trim();
    return text.length > 0;
  }

  function findPartialMoreButton(partial: Element | null | undefined) {
    if (!partial?.querySelectorAll) return null;
    for (const btn of partial.querySelectorAll('button')) {
      if (isVisibleMoreButton(btn)) return btn;
    }
    return null;
  }

  class Controller {
    declare win: Window & typeof globalThis;
    declare doc: Document;
    declare dead: boolean;
    declare settings: RTCommentErgonomicsSettings;
    declare autoModHandled: WeakSet<Element>;
    declare childHandled: WeakSet<Element>;
    declare childAutoCollapsed: RTWeakElementMap<Element, boolean>;
    declare composerHandled: WeakSet<Element>;
    declare composerToolbarOpened: WeakSet<object>;
    declare composerTimers: Set<number>;
    declare moreClicked: WeakSet<Element>;
    declare morePartialClicked: WeakSet<Element>;
    declare moreWatched: WeakSet<Element>;
    declare moreObserved: Set<HTMLButtonElement>;
    declare moreVisible: Set<HTMLButtonElement>;
    declare moreLoadsOnRoute: number;
    declare lastMoreAt: number;
    declare moreTimer: number;
    declare draftTimers: Map<Element, number>;
    declare lastRouteKey: string;
    declare pill: HTMLElement | null;
    declare pillParts: RTCommentPillParts | undefined;
    declare unsubs: (() => void)[];
    declare moreIo: IntersectionObserver | null;
    declare mo: MutationObserver | undefined;
    declare beyondTop: boolean;
    declare ready: Promise<unknown>;
    declare onScroll: () => void;
    declare onFocusChange: () => void;
    declare onKeyDown: (event: KeyboardEvent) => void;
    declare onRouteChange: () => void;
    declare onVisibility: () => void;
    declare onDetailsToggle: (event: Event) => void;

    constructor({
      win = window,
      doc = document,
      readSettings,
      observe = true
    }: RTCommentErgonomicsOptions = {}) {
      this.win = win;
      this.doc = doc;
      this.dead = false;
      this.settings = effectiveFromRaw({});
      this.autoModHandled = new WeakSet();
      this.childHandled = new WeakSet();
      this.childAutoCollapsed = new (
        (PostModel?.WeakElementMap || Map) as new () => RTWeakElementMap<Element, boolean>
      )();
      this.composerHandled = new WeakSet();
      this.composerToolbarOpened = new WeakSet();
      this.composerTimers = new Set();
      this.moreClicked = new WeakSet();
      this.morePartialClicked = new WeakSet();
      this.moreWatched = new WeakSet();
      this.moreObserved = new Set();
      this.moreVisible = new Set();
      this.moreLoadsOnRoute = 0;
      this.lastMoreAt = 0;
      this.moreTimer = 0;
      this.draftTimers = new Map();
      this.lastRouteKey = (win.location?.pathname || '') + (win.location?.search || '');
      this.pill = null;
      this.unsubs = [];

      this.moreIo =
        typeof win.IntersectionObserver === 'function'
          ? new win.IntersectionObserver((entries) => this.onMoreIntersect(entries), {
              rootMargin: '400px 0px'
            })
          : null;

      this.onScroll = () => {
        const beyondTop = (win.scrollY || 0) > 300;
        if (beyondTop === this.beyondTop) return;
        this.beyondTop = beyondTop;
        this.syncPillVisibility();
      };
      this.onFocusChange = () => {
        if (this.pill && !this.pill.hidden) this.syncPillVisibility();
      };
      this.onKeyDown = (event) => this.handleShortcut(event);
      this.onRouteChange = () => this.onRoute();
      this.onVisibility = () => {
        if (!this.doc.hidden) this.pumpMoreLoader();
      };
      this.onDetailsToggle = (event) => this.handleDetailsToggle(event);

      doc.addEventListener('focusin', this.onFocusChange, true);
      doc.addEventListener('focusout', this.onFocusChange, true);
      doc.addEventListener('fullscreenchange', this.onFocusChange);
      doc.addEventListener('keydown', this.onKeyDown);
      doc.addEventListener('visibilitychange', this.onVisibility);
      doc.addEventListener('toggle', this.onDetailsToggle, true);

      if (globalThis.RTCore?.routes && doc === document) {
        this.unsubs.push(globalThis.RTCore.routes.subscribe(this.onRouteChange));
      } else {
        win.addEventListener('popstate', this.onRouteChange);
        doc.addEventListener('reddit:route', this.onRouteChange);
      }

      if (observe) {
        if (globalThis.RTCore?.observer && doc === document) {
          this.unsubs.push(
            globalThis.RTCore.observer.subscribe(({ added, removed }) => {
              this.releaseMoreButtons(removed);
              this.scanNodes(added);
            })
          );
        } else if (typeof win.MutationObserver === 'function') {
          this.mo = new win.MutationObserver((records) => {
            const added: Element[] = [],
              removed: Element[] = [];
            for (const record of records) {
              for (const node of record.addedNodes) if (node.nodeType === 1) added.push(node as Element);
              for (const node of record.removedNodes)
                if (node.nodeType === 1 && !node.isConnected) removed.push(node as Element);
            }
            this.releaseMoreButtons(removed);
            if (added.length) this.scanNodes(added);
          });
          this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
        }
      }

      if (readSettings) {
        this.ready = Promise.resolve(readSettings()).then(
          (s) => this.configure(s || {}),
          () => this.configure({})
        );
      } else {
        this.ready = Promise.resolve(this.settings);
      }
    }

    configure(raw: Partial<RTSettings> | null | undefined) {
      if (this.dead) return this.settings;
      const prev = this.settings;
      const next = effectiveFromRaw(raw || {});
      this.settings = next;

      if (prev.collapseChildComments && !next.collapseChildComments) {
        for (const [comment] of this.childAutoCollapsed) {
          if (comment?.isConnected) expandComment(comment);
        }
        this.childAutoCollapsed.clear();
        this.childHandled = new WeakSet();
      }
      if (prev.collapseAutoMod && !next.collapseAutoMod) {
        this.autoModHandled = new WeakSet();
      }
      if (prev.backToTop !== next.backToTop) {
        if (next.backToTop) this.win.addEventListener('scroll', this.onScroll, { passive: true });
        else this.win.removeEventListener('scroll', this.onScroll);
      }
      this.beyondTop = (this.win.scrollY || 0) > 300;
      if (!next.autoLoadMoreComments) {
        if (prev.autoLoadMoreComments) {
          this.moreIo?.disconnect();
          this.moreWatched = new WeakSet();
          this.moreObserved.clear();
        }
        clearTimeout(this.moreTimer);
        this.moreTimer = 0;
        this.moreVisible.clear();
      }

      this.applyThreadlines();
      this.syncPill();
      this.scanDocument();
      if (next.autoLoadMoreComments) {
        this.refreshVisibleMoreButtons();
        this.pumpMoreLoader();
      }
      return next;
    }

    onRoute() {
      if (this.dead) return;
      const nextKey = (this.win.location?.pathname || '') + (this.win.location?.search || '');
      if (nextKey !== this.lastRouteKey) {
        this.lastRouteKey = nextKey;
        this.moreLoadsOnRoute = 0;
        this.lastMoreAt = 0;
        clearTimeout(this.moreTimer);
        this.moreTimer = 0;
        this.moreVisible.clear();
        this.moreIo?.disconnect();
        this.moreObserved.clear();
        this.moreWatched = new WeakSet();
        this.childAutoCollapsed.clear();
      }
      this.syncPill();
      this.scanDocument();
    }

    applyThreadlines() {
      if (!Model) return;
      const css = Model.buildThreadlineCss(
        this.settings.commentThreadlines,
        this.settings.commentThreadlinesCvd
      );
      adoptCss(this.doc, 'rt-threadlines', css);
    }

    ensurePill() {
      if (this.pill) return this.pill;
      const pill = this.doc.createElement('div');
      pill.className = 'rt-jump-pill';
      pill.dataset.rtUi = 'comment-jump';
      pill.setAttribute('role', 'region');
      pill.setAttribute('aria-label', 'Comment navigation');
      pill.hidden = true;

      const makeBtn = (action: string, label: string, title: string, arrowPath: string) => {
        const btn = this.doc.createElement('button');
        btn.type = 'button';
        btn.className = 'rt-jump-btn';
        btn.dataset.rtJumpAction = action;
        btn.setAttribute('aria-label', label);
        btn.title = title;
        btn.hidden = true;
        btn.append(svgArrow(this.doc, arrowPath));
        btn.addEventListener('click', () => this.performJump(action));
        return btn;
      };

      const prevSibling = makeBtn(
        'prev-sibling',
        'Previous sibling comment',
        'Previous sibling comment (Shift+K)',
        'M10 15V5M5 9l5-4 5 4M5 4h10'
      );
      const prevRoot = makeBtn(
        'prev-root',
        'Previous top-level comment',
        'Previous top-level comment (K)',
        'M10 15V5M5 10l5-5 5 5'
      );
      const nextRoot = makeBtn(
        'next-root',
        'Next top-level comment',
        'Next top-level comment (J)',
        'M10 5v10M5 10l5 5 5-5'
      );
      const nextSibling = makeBtn(
        'next-sibling',
        'Next sibling comment',
        'Next sibling comment (Shift+J)',
        'M10 5v10M5 11l5 4 5-4M5 16h10'
      );
      const sep = this.doc.createElement('span');
      sep.className = 'rt-jump-sep';
      sep.hidden = true;
      const toTop = makeBtn('top', 'Back to top', 'Back to top', 'M4 4.5h12M10 7.5v9M5.5 12 10 7.5l4.5 4.5');

      pill.append(prevSibling, prevRoot, nextRoot, nextSibling, sep, toTop);
      this.pill = pill;
      this.pillParts = { prevSibling, prevRoot, nextRoot, nextSibling, sep, toTop };
      return pill;
    }

    syncPill() {
      const s = this.settings;
      const isPost = Boolean(Model?.isPostPage(this.win.location.pathname));
      const showJump = isPost && s.commentJump !== 'off';
      const showPro = showJump && s.commentJump === 'pro';
      const wantAny = showJump || s.backToTop;

      if (!wantAny) {
        if (this.pill) this.pill.hidden = true;
        return;
      }
      const pill = this.ensurePill();
      if (!pill.isConnected && this.doc.body) this.doc.body.append(pill);
      pill.dataset.side = s.commentJumpSide === 'left' ? 'left' : 'right';

      const { prevSibling, prevRoot, nextRoot, nextSibling } = this.pillParts!;
      prevRoot.hidden = !showJump;
      nextRoot.hidden = !showJump;
      prevSibling.hidden = !showPro;
      nextSibling.hidden = !showPro;
      this.syncPillVisibility();
    }

    syncPillVisibility() {
      if (!this.pill || !this.pillParts) return;
      const s = this.settings;
      const isPost = Boolean(Model?.isPostPage(this.win.location.pathname));
      const showJump = isPost && s.commentJump !== 'off';
      const showTop = s.backToTop && (this.win.scrollY || 0) > 300;
      const { sep, toTop } = this.pillParts;
      toTop.hidden = !showTop;
      sep.hidden = !(showJump && showTop);
      this.pill.hidden = !(showJump || showTop);
      if (this.pill.hidden) return;
      const suppress = isEditable(deepActiveElement(this.doc)) || modalOrFullscreenOpen(this.doc);
      if (suppress) this.pill.setAttribute('data-rt-jump-hidden', 'true');
      else this.pill.removeAttribute('data-rt-jump-hidden');
    }

    headerOffset() {
      const raw = this.win
        .getComputedStyle?.(this.doc.documentElement)
        ?.getPropertyValue('--rt-visible-header-height');
      const parsed = parseFloat(raw || '');
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
    }

    performJump(action: string) {
      const reduced = Boolean(this.win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      const behavior = reduced ? 'auto' : 'smooth';
      if (action === 'top') {
        this.win.scrollTo?.({ top: 0, behavior });
        return true;
      }
      if (!Model) return false;
      const headerH = this.headerOffset();
      let candidates: Element[];
      if (action === 'next-root' || action === 'prev-root') {
        candidates = [...this.doc.querySelectorAll('shreddit-comment[depth="0"]')].filter(
          (el) => el.isConnected && !el.closest('[data-rt-ui]') && !el.hasAttribute('data-rt-muted')
        );
      } else {
        const all = [...this.doc.querySelectorAll('shreddit-comment')].filter(
          (el) => el.isConnected && !el.closest('[data-rt-ui]') && !el.hasAttribute('data-rt-muted')
        );
        let anchor: Element | null = null;
        for (const el of all) {
          if (el.getBoundingClientRect().top <= headerH + 24) anchor = el;
          else break;
        }
        anchor ||= all[0];
        candidates = Model.siblingComments(all, anchor).filter(
          (el) => el.getBoundingClientRect().height > 0 || el.hasAttribute('data-rt-skip')
        );
      }
      const items = candidates.map((el) => ({ el, top: el.getBoundingClientRect().top }));
      const dir = action.startsWith('next') ? 1 : -1;
      const target = Model.findJumpTarget(items, headerH, dir, 12);
      if (!target) return false;

      globalThis.RTSmoothScroll?.reveal?.(target);
      const rectTop = target.getBoundingClientRect().top;
      const dest = Math.max(0, (this.win.scrollY || 0) + rectTop - headerH - 8);
      this.win.scrollTo?.({ top: dest, behavior });
      return true;
    }

    handleShortcut(event: KeyboardEvent) {
      if (this.dead || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!Model?.isPostPage(this.win.location.pathname) || this.settings.commentJump === 'off') return;
      if (isEditable(deepActiveElement(this.doc)) || modalOrFullscreenOpen(this.doc)) return;
      const key = String(event.key || '').toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      let action: string | undefined;
      if (event.shiftKey && this.settings.commentJump === 'pro')
        action = key === 'j' ? 'next-sibling' : 'prev-sibling';
      else if (!event.shiftKey) action = key === 'j' ? 'next-root' : 'prev-root';
      if (!action) return;
      if (this.performJump(action)) event.preventDefault();
    }

    handleDetailsToggle(event: Event) {
      if (this.dead) return;
      const details = event?.target as HTMLDetailsElement | null;
      if (!details || details.tagName !== 'DETAILS') return;
      const comment = details.parentElement;
      if (!details.open) return;
      if (comment?.tagName === 'SHREDDIT-COMMENT') this.childAutoCollapsed.delete(comment);
      if (this.settings.autoLoadMoreComments) {
        this.scanNodes([details]);
        this.refreshVisibleMoreButtons();
        this.pumpMoreLoader();
      }
    }

    scanDocument() {
      this.scanNodes([this.doc as unknown as Element]);
    }

    scanNodes(roots: Element[]) {
      if (this.dead) return;
      const s = this.settings;
      const checkAutoMod = s.collapseAutoMod;
      const checkChild =
        s.collapseChildComments &&
        !Model?.isCommentPermalink(this.win.location.pathname, this.win.location.search);
      const checkMore = s.autoLoadMoreComments;
      const checkComposer = s.betterComposer;

      if (!checkAutoMod && !checkChild && !checkMore && !checkComposer) return;

      const permalinkCid = Model?.permalinkCommentId(this.win.location.pathname) || '';
      const collect = <T extends Element = Element>(selector: string) => {
        const out = new Set<T>();
        for (const root of roots) {
          if (!root?.querySelectorAll) continue;
          if (root.matches?.(selector)) out.add(root as T);
          for (const el of root.querySelectorAll<T>(selector)) out.add(el);
        }
        return out;
      };

      if (checkAutoMod) {
        const amComments = collect('shreddit-comment[depth="0"]');
        for (const root of roots) {
          if (root?.tagName === 'DETAILS' && root.parentElement?.matches?.('shreddit-comment[depth="0"]')) {
            amComments.add(root.parentElement);
          }
        }
        for (const comment of amComments) this.maybeCollapseAutoMod(comment, permalinkCid);
      }
      if (checkChild) {
        const children = collect('shreddit-comment[depth="1"]');
        for (const root of roots) {
          if (root?.tagName === 'DETAILS' && root.parentElement?.matches?.('shreddit-comment[depth="1"]')) {
            children.add(root.parentElement);
          }
        }
        for (const comment of children) this.maybeCollapseChild(comment);
      }
      if (checkMore) {
        const partials = collect('faceplate-partial[src*="more-comments"]');
        for (const root of roots) {
          const enc = root?.closest?.('faceplate-partial[src*="more-comments"]');
          if (enc) partials.add(enc);
        }
        for (const partial of partials) {
          const btn = findPartialMoreButton(partial);
          if (btn) this.maybeWatchMoreButton(btn);
        }
        for (const btn of collect<HTMLButtonElement>(
          'shreddit-comment-tree button, button[rpl][aria-label*="more" i]'
        )) {
          if (!btn.closest?.('faceplate-partial[src*="more-comments"]')) this.maybeWatchMoreButton(btn);
        }
      }
      if (checkComposer) {
        for (const comp of collect<HTMLElement>('shreddit-composer, shreddit-simple-composer')) {
          this.enhanceComposer(comp);
        }
      }
    }

    maybeCollapseAutoMod(comment: Element, permalinkCid: string) {
      if (this.autoModHandled.has(comment) || !Model?.isAutoModOrPinnedBot(comment)) return;
      const thingId = String(comment.getAttribute('thingid') || comment.id || '')
        .toLowerCase()
        .replace(/^t1_/, '');
      if (permalinkCid && thingId === permalinkCid) return;

      const body = comment.querySelector('[slot="comment"], [slot="comment-body"], .md, p');
      const snippet = Model.previewSnippet(body?.textContent || '', 60);
      const res = collapseComment(comment);
      if (!res.ok) return;
      this.autoModHandled.add(comment);

      if (snippet && !comment.querySelector('[data-rt-automod-preview]')) {
        const span = this.doc.createElement('span');
        span.className = 'rt-automod-preview';
        span.setAttribute('data-rt-automod-preview', '');
        span.textContent = '“' + snippet + '”';
        const meta = comment.querySelector('[slot="commentMeta"], [slot="comment-header"]');
        if (meta) meta.append(span);
        else if (body) body.before(span);

        const details = directDetails(comment);
        if (details) {
          details.addEventListener('toggle', () => {
            if (details.open) span.remove();
          });
        } else {
          comment.addEventListener('click', () => {
            setTimeout(() => {
              if (!isCommentCollapsed(comment)) span.remove();
            }, 0);
          });
        }
      }
    }

    maybeCollapseChild(comment: Element) {
      if (this.childHandled.has(comment)) return;
      const res = collapseComment(comment);
      if (!res.ok) return;
      this.childHandled.add(comment);
      if (res.wasOpen) this.childAutoCollapsed.set(comment, true);
    }

    isMoreButton(btn: HTMLButtonElement) {
      if (!isVisibleMoreButton(btn)) return false;
      if (btn.closest?.('faceplate-partial[src*="more-comments"]')) return true;
      const text = (btn.getAttribute('aria-label') || btn.textContent || '').replace(/\s+/g, ' ').trim();
      return MORE_BUTTON_TEXT_RE.test(text);
    }

    isAllowedMoreButton(btn: HTMLButtonElement) {
      if (!this.isMoreButton(btn) || !btn.isConnected || this.moreClicked.has(btn)) return false;
      const partial = btn.closest?.('faceplate-partial[src*="more-comments"]');
      if (partial && this.morePartialClicked.has(partial)) return false;
      if (this.settings.collapseChildComments) {
        const insideComment = Boolean(btn.closest?.('shreddit-comment'));
        const partialSrc = partial?.getAttribute('src') || '';
        const isTop = /(?:^|[?&])top-level=1(?:&|$)/.test(partialSrc);
        if (insideComment && !isTop) return false;
      }
      return true;
    }

    isNearViewport(btn: HTMLButtonElement) {
      if (!btn?.isConnected || !isVisibleMoreButton(btn)) return false;
      const rect = btn.getBoundingClientRect?.();
      if (!rect || (rect.width <= 0 && rect.height <= 0)) return false;
      const vh = this.win.innerHeight || this.doc.documentElement?.clientHeight || 900;
      return rect.top <= vh + 400 && rect.bottom >= -400;
    }

    releaseMoreButtons(roots: Element[] | null | undefined) {
      if (!this.moreObserved.size) return;
      const release = (button: HTMLButtonElement) => {
        if (!this.moreObserved.delete(button)) return;
        this.moreWatched.delete(button);
        this.moreVisible.delete(button);
        this.moreIo?.unobserve(button);
      };
      for (const root of roots || []) {
        if (root.isConnected) continue;
        if (root.tagName === 'BUTTON') release(root as HTMLButtonElement);
        for (const button of root.querySelectorAll('button')) release(button);
      }
    }

    refreshVisibleMoreButtons() {
      for (const btn of this.moreObserved) {
        if (!btn.isConnected || this.moreClicked.has(btn)) {
          this.moreIo?.unobserve(btn);
          this.moreObserved.delete(btn);
          this.moreVisible.delete(btn);
          continue;
        }
        if (!this.moreIo && this.isNearViewport(btn)) this.moreVisible.add(btn);
      }
    }

    maybeWatchMoreButton(btn: HTMLButtonElement) {
      if (this.moreWatched.has(btn)) return;
      if (!this.isMoreButton(btn)) return;
      this.moreWatched.add(btn);
      this.moreObserved.add(btn);
      if (this.moreIo) {
        this.moreIo.observe(btn);
      } else {
        this.moreVisible.add(btn);
        this.pumpMoreLoader();
      }
    }

    onMoreIntersect(entries: IntersectionObserverEntry[]) {
      for (const entry of entries) {
        if (!this.moreObserved.has(entry.target as HTMLButtonElement)) continue;
        if (entry.isIntersecting) this.moreVisible.add(entry.target as HTMLButtonElement);
        else this.moreVisible.delete(entry.target as HTMLButtonElement);
      }
      this.pumpMoreLoader();
    }

    pumpMoreLoader() {
      if (this.dead || !this.settings.autoLoadMoreComments || this.doc.hidden) return;
      if (this.moreLoadsOnRoute >= MAX_MORE_LOADS_PER_ROUTE) return;

      let candidate: HTMLButtonElement | null = null;
      for (const btn of this.moreVisible) {
        if (!btn.isConnected || this.moreClicked.has(btn)) {
          this.moreVisible.delete(btn);
          this.moreObserved.delete(btn);
          continue;
        }
        if (this.isAllowedMoreButton(btn)) {
          candidate = btn;
          break;
        }
      }
      if (!candidate) return;

      const now = Date.now();
      const elapsed = now - this.lastMoreAt;
      if (this.lastMoreAt > 0 && elapsed < MIN_MORE_INTERVAL_MS) {
        if (!this.moreTimer) {
          this.moreTimer = this.win.setTimeout(() => {
            this.moreTimer = 0;
            this.pumpMoreLoader();
          }, MIN_MORE_INTERVAL_MS - elapsed);
        }
        return;
      }

      const partial = candidate.closest?.('faceplate-partial[src*="more-comments"]');
      if (partial) this.morePartialClicked.add(partial);
      this.moreVisible.delete(candidate);
      this.moreObserved.delete(candidate);
      this.moreIo?.unobserve?.(candidate);
      this.moreClicked.add(candidate);
      this.moreLoadsOnRoute++;
      this.lastMoreAt = now;
      candidate.click();

      if (this.moreVisible.size && !this.moreTimer) {
        this.moreTimer = this.win.setTimeout(() => {
          this.moreTimer = 0;
          this.pumpMoreLoader();
        }, MIN_MORE_INTERVAL_MS);
      }
    }

    enhanceComposer(composer: HTMLElement) {
      if (this.composerHandled.has(composer)) return;
      this.composerHandled.add(composer);

      let onSubmitHotkey: ((event: KeyboardEvent) => void) | null = null;
      const openToolbar = () => {
        if (!this.settings.betterComposer) return false;
        let handled = false;
        const toggle =
          composer.querySelector?.<HTMLButtonElement>(
            'button[aria-label*="formatting" i][aria-expanded="false"], button[aria-label*="show formatting" i]'
          ) ||
          composer.shadowRoot?.querySelector?.<HTMLButtonElement>(
            'button[aria-label*="formatting" i][aria-expanded="false"], button[aria-label*="show formatting" i]'
          );
        if (toggle && !toggle.disabled) {
          toggle.click();
          handled = true;
        }

        const rte = composer.shadowRoot?.querySelector?.('reddit-rte');
        const rteToolbar = rte?.shadowRoot?.querySelector?.('rte-toolbar.toolbar-top-responsive');
        if (rteToolbar) {
          handled = true;
          if (!this.composerToolbarOpened.has(rteToolbar)) {
            this.composerToolbarOpened.add(rteToolbar);
            rteToolbar.classList?.remove('hidden');
          }
        }
        if (rte?.shadowRoot && onSubmitHotkey && !this.composerToolbarOpened.has(rte.shadowRoot)) {
          this.composerToolbarOpened.add(rte.shadowRoot);
          rte.shadowRoot.addEventListener('keydown', onSubmitHotkey as EventListener, true);
        }
        return handled;
      };

      const key =
        (!composer.closest?.('shreddit-comment') && Model?.draftKey(this.win.location.pathname)) || '';
      const field = findComposerField(composer);
      if (key && field) {
        try {
          const saved = this.win.sessionStorage?.getItem(key);
          if (saved && !readFieldText(field)) writeFieldText(this.win, field, saved);
        } catch {}

        const saveDraft = () => {
          const prev = this.draftTimers.get(composer);
          if (prev) clearTimeout(prev);
          this.draftTimers.set(
            composer,
            this.win.setTimeout(() => {
              this.draftTimers.delete(composer);
              const activeField = findComposerField(composer);
              const text = readFieldText(activeField).slice(0, MAX_DRAFT_CHARS);
              try {
                if (text) this.win.sessionStorage?.setItem(key, text);
                else this.win.sessionStorage?.removeItem(key);
              } catch {}
            }, 300)
          );
        };
        composer.addEventListener('input', saveDraft, true);
        composer.shadowRoot?.addEventListener('input', saveDraft, true);
      }

      const clearDraft = () => {
        if (!key) return;
        const t = this.draftTimers.get(composer);
        if (t) {
          clearTimeout(t);
          this.draftTimers.delete(composer);
        }
        try {
          this.win.sessionStorage?.removeItem(key);
        } catch {}
      };

      onSubmitHotkey = (event: KeyboardEvent) => {
        if (!this.settings.betterComposer) return;
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key !== 'Enter') return;
        const submit = findSubmitButton(composer);
        if (!submit) return;
        event.preventDefault();
        event.stopPropagation();
        clearDraft();
        submit.click();
      };
      composer.addEventListener('keydown', onSubmitHotkey, true);
      composer.shadowRoot?.addEventListener('keydown', onSubmitHotkey as EventListener, true);

      if (!openToolbar() && composer.tagName === 'SHREDDIT-COMPOSER') {
        try {
          this.win.customElements?.whenDefined?.('shreddit-composer')?.then(
            () => {
              if (!this.dead) openToolbar();
            },
            () => {}
          );
          this.win.customElements?.whenDefined?.('reddit-rte')?.then(
            () => {
              if (!this.dead) openToolbar();
            },
            () => {}
          );
        } catch {}
        let tries = 0;
        const scheduleRetry = () => {
          if (this.dead || !composer.isConnected || !this.settings.betterComposer || tries++ >= 6) return;
          const id = this.win.setTimeout(() => {
            this.composerTimers.delete(id);
            if (!this.dead && composer.isConnected && this.settings.betterComposer && !openToolbar())
              scheduleRetry();
          }, 250);
          this.composerTimers.add(id);
        };
        scheduleRetry();
      }
      composer.addEventListener('focusin', openToolbar, true);
      composer.shadowRoot?.addEventListener('focusin', openToolbar, true);

      composer.addEventListener('submit', clearDraft, true);
      composer.addEventListener(
        'click',
        (event) => {
          const submit = (event.target as Element | null)?.closest?.<HTMLButtonElement>(
            'button[type="submit"], button[slot="submit-button"], [slot="submit-button"] button'
          );
          if (submit && !submit.disabled) clearDraft();
        },
        true
      );
    }

    destroy() {
      this.dead = true;
      for (const unsub of this.unsubs.splice(0)) unsub();
      this.mo?.disconnect();
      this.moreIo?.disconnect();
      this.moreObserved.clear();
      this.childAutoCollapsed.clear();
      clearTimeout(this.moreTimer);
      for (const id of this.composerTimers) clearTimeout(id);
      this.composerTimers.clear();
      for (const t of this.draftTimers.values()) clearTimeout(t);
      this.draftTimers.clear();
      this.win.removeEventListener('scroll', this.onScroll);
      this.doc.removeEventListener('focusin', this.onFocusChange, true);
      this.doc.removeEventListener('focusout', this.onFocusChange, true);
      this.doc.removeEventListener('fullscreenchange', this.onFocusChange);
      this.doc.removeEventListener('keydown', this.onKeyDown);
      this.doc.removeEventListener('visibilitychange', this.onVisibility);
      this.doc.removeEventListener('toggle', this.onDetailsToggle, true);
      if (!globalThis.RTCore?.routes || this.doc !== document) {
        this.win.removeEventListener('popstate', this.onRouteChange);
        this.doc.removeEventListener('reddit:route', this.onRouteChange);
      }
      this.pill?.remove();
      adoptCss(this.doc, 'rt-threadlines', '');
    }
  }

  globalThis.RTCommentErgonomics = Object.freeze({ Controller });

  if (!globalThis.__rtCommentErgonomicsTest) {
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
