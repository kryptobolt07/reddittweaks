import type { Controller } from './controller';
import type { ScrollReturn } from './types';
import { hidden, historyEntry, postId, restoring, shown, sortBoot } from './helpers';
import { scopeKey, type FeedScope } from '../feed-routes';

export const departureMethods = {
  rememberView(this: Controller, url: URL): void {
    const feed = this.feed;
    if (
      url.origin !== location.origin ||
      url.href === location.href ||
      !this.enabled ||
      !feed?.isConnected ||
      this.url?.href !== location.href ||
      !this.filtering()
    )
      return;
    const top = Math.max(
      0,
      document.querySelector('reddit-header-large, shreddit-header, header')?.getBoundingClientRect?.()
        .bottom || 0
    );
    let anchor = null;
    for (const card of feed.querySelectorAll('shreddit-post[id^="t3_"]')) {
      if (card.closest('[' + hidden + ']')) continue;
      const box = (card.closest('article') || card).getBoundingClientRect();
      if (!box.height || box.bottom <= top) continue;
      if (box.top >= innerHeight) break;
      anchor = { id: card.id.slice(3), offset: box.top };
      break;
    }
    const entry = historyEntry();
    this.positions.delete(entry);
    this.positions.set(entry, {
      id: anchor?.id || '',
      href: location.href,
      offset: anchor?.offset ?? 0,
      y: scrollY
    });
    if (this.positions.size > 8) this.positions.delete(this.positions.keys().next().value!);
  },

  rememberPost(this: Controller, url: URL, card: Element | null = null): void {
    const id = postId(url.pathname),
      feed = this.feed;
    if (
      !id ||
      url.origin !== location.origin ||
      !this.enabled ||
      !feed?.isConnected ||
      this.url!.href !== location.href ||
      !this.filtering()
    )
      return;
    const entry = historyEntry();
    if (this.departure?.entry === entry && this.departure?.id === id && !card) return;
    card ||= feed.querySelector(`shreddit-post[id="t3_${id}"]`);
    if (card?.id !== 't3_' + id || !feed.contains(card) || card.closest('[' + hidden + ']')) return;
    const offset = (card.closest('article') || card).getBoundingClientRect().top;
    this.departure = { id, entry, feed, href: location.href, offset, y: scrollY };
  },

  releaseDeparture(this: Controller): void {
    this.departure = null;
  },

  holdDeparture(this: Controller, url: URL): boolean {
    const state = this.departure;
    if (!state) return false;
    if (this.enabled && url.href === state.href && !state.opened) return false;
    if (!this.enabled || postId(url.pathname) !== state.id) {
      this.releaseDeparture();
      return false;
    }
    if (!state.opened) {
      state.opened = true;
      const { entry, id, href, offset, y } = state;
      this.positions.delete(entry);
      this.positions.set(entry, { id, href, offset, y });
      if (this.positions.size > 8) this.positions.delete(this.positions.keys().next().value!);
    }
    if (state.feed.isConnected && state.feed.querySelector('shreddit-post[view-context="CommentsPage"]')) {
      this.releaseDeparture();
      return false;
    }
    // The outgoing feed stays on screen, still filtered, until Reddit replaces it: F1, and rules 6 and 7 of
    // docs/interaction-lifecycle-contract.md. Hiding it here left a blank page for as long as the post took to load.
    if (!state.feed.isConnected) {
      this.releaseDeparture();
      this.clear();
      return false;
    }
    return true;
  },

  releaseScrollHold(this: Controller): void {
    if (!this.scrollReturn) return;
    this.scrollReturn.feed.removeAttribute(restoring);
    window.cancelAnimationFrame(this.scrollReturn.frame!);
    this.scrollReturn = null;
  },

  finishReturn(this: Controller): void {
    this.returnEntry = null;
    this.releaseScrollHold();
  },

  restoreAfterBack(this: Controller): void {
    const saved = this.positions.get(this.returnEntry!),
      feed = this.feed;
    if (!saved || saved.href !== location.href || !feed || this.scrollReturn?.feed === feed) return;
    this.releaseScrollHold();
    const state: ScrollReturn = (this.scrollReturn = { feed, until: this.returnDeadline, stable: 0 });
    feed.setAttribute(restoring, '');
    const step = () => {
      if (this.scrollReturn !== state) return;
      if (!feed.isConnected) {
        this.releaseScrollHold();
        return;
      }
      if (performance.now() >= state.until || saved.href !== location.href) {
        this.finishReturn();
        return;
      }
      const card = feed.querySelector(`shreddit-post[id="t3_${saved.id}"]`);
      const box = (card &&
        !card.closest('[' + hidden + ']') &&
        (card.closest('article') || card).getBoundingClientRect()) as DOMRect | null;
      if (box?.height) {
        const delta = box.top - saved.offset;
        if (Math.abs(delta) >= 1) {
          state.stable = 0;
          window.scrollBy({ top: delta, behavior: 'instant' });
        } else if (++state.stable >= 2) {
          this.finishReturn();
          return;
        }
      } else {
        const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        const target = Math.min(saved.y, max);
        if (Math.abs(scrollY - target) >= 1) window.scrollTo({ top: target, behavior: 'instant' });
      }
      state.frame = window.requestAnimationFrame(step);
    };
    step();
  },

  holdOutgoing(this: Controller): boolean {
    if (this.scope?.kind === 'search') {
      if (!this.hidden.size || !shown(this.main)) return false;
      this.leaving = { main: this.main! };
      return true;
    }
    if (!this.feed || !this.toolbar?.isConnected || !shown(this.feed)) return false;
    this.leaving = { feed: this.feed };
    return true;
  },

  stillLeaving(this: Controller, current: FeedScope | null): boolean {
    const leaving = this.leaving;
    if (!leaving) return false;
    if (
      current &&
      this.scope &&
      current.kind === this.scope.kind &&
      scopeKey(current) === scopeKey(this.scope)
    ) {
      this.leaving = null;
      return false;
    }
    if (leaving.main) {
      const held = [...this.hidden].some((node) => leaving.main!.contains(node));
      if (held && !this.isArrived() && document.querySelector('main') === leaving.main) return true;
      this.leaving = null;
      this.clear();
      return false;
    }
    const next = document.querySelector('main shreddit-feed');
    if (shown(leaving.feed) && (!next || next === leaving.feed)) return true;
    this.leaving = null;
    this.clear();
    return false;
  },

  isArrived(this: Controller): boolean {
    return Boolean(
      this.leaving?.main?.querySelector(
        'shreddit-post[view-context="CommentsPage"],shreddit-feed:not([data-rt-ui] *)'
      )
    );
  },

  giveUp(this: Controller): void {
    this.clear();
    document.documentElement?.removeAttribute(sortBoot);
  }
};
