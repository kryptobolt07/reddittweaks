import { CARDS, CARD_MARKS, MAX_ENTRY_CACHE, RETRY_MS, SHADOW_STYLE_ATTR } from './constants';
import type { Controller } from './controller';
import { env } from './env';
import {
  ensureShadowStyle,
  findFeedCommentAnchor,
  isMutedNode,
  readCardCommentCount,
  readCardPostId,
  shortCount
} from './helpers';

export const feedBadgeMethods = {
  // --- Feed "(N new)" Badge Engine ---

  // Where the cards on screen are. While Reddit still shows the old page for a new address, they are where they were.
  surface(this: Controller): RTSurface {
    if (
      !this.shownSurface ||
      !globalThis.RTPageArrival?.leaving((this.arrivalAgain ||= () => this.scheduleScan()))
    ) {
      this.shownSurface = env.PostModel?.surfaceOf
        ? env.PostModel.surfaceOf(this.win.location?.pathname || '/')
        : 'home';
    }
    return this.shownSurface;
  },

  surfaceOn(this: Controller, prefix: string): boolean {
    return env.PostModel?.surfaceOn ? env.PostModel.surfaceOn(this.settings, prefix, this.surface()) : true;
  },

  feedStyle(this: Controller): string {
    const style = this.settings.unreadDimVisited || 'off';
    return style !== 'off' && this.surfaceOn('unreadMark') ? style : 'off';
  },

  badgesOn(this: Controller): boolean {
    return this.settings.unreadFeedBadge && this.surfaceOn('unreadBadge');
  },

  // The post page's own post. Reddit changes the address before it replaces the page (F1), so on the way to another page
  // it is still on screen and the address no longer names it.
  isOpenPost(this: Controller, card: Element, postId: string): boolean {
    if (card.getAttribute('view-context') === 'CommentsPage') return true;
    return (
      (postId === this.activePostId ||
        postId === env.Model.postIdFromPath(this.win.location?.pathname || '')) &&
      !card.closest('shreddit-feed')
    );
  },

  rememberFeedCard(this: Controller, id: string, card: Element): void {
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
  },

  feedCardsFor(this: Controller, ids: Iterable<string>): Set<Element> {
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
  },

  scanFeedCards(this: Controller, only?: Iterable<Element>): void {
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
  },

  scheduleLookupFlush(this: Controller): void {
    if (this.lookupTimer || this.dead) return;
    const wait = Math.max(35, this.retryAt - Date.now());
    this.lookupTimer = this.win.setTimeout(() => {
      this.lookupTimer = 0;
      this.flushLookups();
    }, wait);
  },

  async flushLookups(this: Controller): Promise<void> {
    if (this.dead || !this.settings.unreadComments || !this.settingsConfirmed || !this.pendingLookupIds.size)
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
  },

  renderFeedBadge(
    this: Controller,
    card: Element,
    postId: string,
    entry: RTThreadVisitEntry | null | undefined
  ): void {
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
    const delta = env.Model.computeNewCount(entry, currentCount);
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
      badge.setAttribute('aria-label', `${delta} new comment${delta === 1 ? '' : 's'} since your last visit`);
      badge.title = `${delta.toLocaleString()} new comment${delta === 1 ? '' : 's'} since your last visit`;
      badge.textContent = label;
    }
  },

  removeFeedBadge(this: Controller, card: Element): void {
    const badge = this.badges.get(card);
    if (!badge) return;
    badge.remove();
    this.badges.delete(card);
  },

  unmarkCard(this: Controller, card: Element): void {
    for (const name of CARD_MARKS) if (card.hasAttribute(name)) card.removeAttribute(name);
  },

  clearCardMarks(this: Controller): void {
    for (const card of this.doc.querySelectorAll(CARD_MARKS.map((name) => `[${name}]`).join(',')))
      this.unmarkCard(card);
  },

  clearAllFeedBadges(this: Controller, { keepVisited = false }: { keepVisited?: boolean } = {}): void {
    for (const card of this.doc.querySelectorAll(CARDS)) {
      this.removeFeedBadge(card);
      card.shadowRoot?.querySelectorAll(`style[${SHADOW_STYLE_ATTR}]`).forEach((el) => el.remove());
      if (!keepVisited) {
        this.unmarkCard(card);
      }
    }
  }
};
