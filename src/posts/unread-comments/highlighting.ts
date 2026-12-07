import { ICONS, MORE_BATCH, MORE_START_MS, MORE_STEP_MS, MORE_WAIT_MS } from './constants';
import type { Controller } from './controller';
import { env } from './env';
import {
  commentMetaSlot,
  detectSelfUsername,
  directDetails,
  isMutedNode,
  ownCommentSlot,
  readCardCommentCount
} from './helpers';
import type { UnreadMoreButton } from './types';

export const highlightingMethods = {
  watchThreadIdentity(this: Controller): void {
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
  },

  ownName(this: Controller): string {
    if (!this.selfUsername) this.selfUsername = detectSelfUsername(this.doc);
    return this.selfUsername;
  },

  isOwnComment(this: Controller, comment: Element, selfName: string): boolean {
    if (this.owner === 'anon') return false;
    const read = (value: unknown) => env.Model.normalizeOwner(value);
    const hostId = read(comment.getAttribute('author-id'));
    if (hostId !== 'anon') return hostId === this.owner;
    const author = comment.getAttribute('author') || comment.getAttribute('author-name');
    const name = (value: string | null | undefined) =>
      (value || '').trim().replace(/^u\//i, '').toLowerCase();
    if (selfName && /^[\w-]{1,20}$/.test(name(author))) return name(author) === selfName.toLowerCase();
    const meta = commentMetaSlot(comment);
    const menu = (meta?.querySelector('shreddit-overflow-menu[author-id]') ||
      env.PostModel?.ownElements?.(comment, 'shreddit-overflow-menu[author-id]').next().value) as
      | Element
      | undefined;
    const menuId = read(menu?.getAttribute('author-id'));
    if (menuId !== 'anon') return menuId === this.owner;
    if (!selfName) return false;
    const link = meta?.querySelector('[id^="poster-info-"] a[href^="/user/"]');
    const linked = /^\/user\/([\w-]+)\/?$/.exec(link?.getAttribute('href') || '')?.[1];
    return name(menu?.getAttribute('author-name') || linked) === selfName.toLowerCase();
  },

  writtenAt(this: Controller, comment: Element): number {
    const known = this.created.get(comment);
    if (known) return known;
    let ms = env.Model.parseCreatedMs(comment.getAttribute('created') || '');
    if (!ms) {
      const own = (el: Element | null) => (el?.closest('shreddit-comment') === comment ? el : null);
      ms = env.Model.parseCreatedMs(
        own(comment.querySelector('faceplate-timeago[ts]'))?.getAttribute('ts') ||
          own(comment.querySelector('time[datetime]'))?.getAttribute('datetime') ||
          ''
      );
    }
    if (ms) this.created.set(comment, ms);
    return ms;
  },

  // `only`: the comments that were just added. Without it, every loaded comment (a new cutoff, setting or page).
  applyThreadHighlights(this: Controller, only?: Set<Element>): void {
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
        !own && env.Model.isCommentUnread(this.writtenAt(comment), cutoffMs) && !isMutedNode(comment);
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
  },

  // Every comment Reddit inserts or collapses reports a toggle: however many arrive, the pills are redone once.
  schedulePills(this: Controller): void {
    if (this.pillsPending || this.dead) return;
    this.pillsPending = true;
    const raf = this.win.requestAnimationFrame || ((fn) => this.win.setTimeout(fn, 16));
    raf(() => {
      this.pillsPending = false;
      if (!this.dead && this.settings.unreadComments) this.refreshCollapsedPills();
    });
  },

  refreshCollapsedPills(this: Controller): void {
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
  },

  clearThreadMarks(this: Controller): void {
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
  },

  getUnreadComments(this: Controller): Element[] {
    return [...this.doc.querySelectorAll('shreddit-comment[data-rt-unread-comment="true"]')].filter(
      (el) => el.isConnected && !el.closest('[data-rt-ui]') && !isMutedNode(el)
    );
  },

  // The next of Reddit's own "more comments" buttons: the ones that continue the thread first, then replies.
  nextMoreButton(this: Controller): UnreadMoreButton | null {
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
  },

  // `expected`: how many comments are new by Reddit's own count, or null when that can't be known.
  syncSearch(this: Controller, empty: boolean, expected: number | null): void {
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
  },

  startSearch(this: Controller): void {
    if (!this.search) return;
    this.search.left = MORE_BATCH;
    this.stepSearch(0);
    this.paintSearch();
  },

  endSearch(this: Controller, forget = false): void {
    if (this.search) {
      clearTimeout(this.search.timer);
      this.search.timer = 0;
      this.search.waiting = null;
      this.search.left = 0;
      if (forget) this.search = null;
    }
    this.paintSearch();
  },

  stepSearch(this: Controller, delay: number): void {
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
  },

  paintSearch(this: Controller): void {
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
  },

  headerOffset(this: Controller): number {
    const raw = this.win
      .getComputedStyle?.(this.doc.documentElement)
      ?.getPropertyValue('--rt-visible-header-height');
    const parsed = parseFloat(raw || '');
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
  },

  stepNewComment(this: Controller, direction: number): boolean {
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
  },

  handleDetailsToggle(this: Controller, event: Event): void {
    if (this.dead || !this.settings.unreadComments || !this.session?.cutoffMs) return;
    const details = event?.target as Element | null;
    if (!details || details.tagName !== 'DETAILS') return;
    if (details.parentElement?.tagName === 'SHREDDIT-COMMENT') {
      this.schedulePills();
    }
  },

  handlePossibleSubmit(this: Controller, event: Event): void {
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
  },

  // Your own comment written while this thread is open (here, or in another tab at the same time) is never new to
  // you. With your name known, its author and a creation time inside this view are proof enough, so a send the click
  // listener missed is still credited; a reload starts a new view, so an earlier credit is never repeated.
  maybeCreditSelfComment(this: Controller, comment: Element): void {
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
};
