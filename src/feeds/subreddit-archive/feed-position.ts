import { PAGE_SIZE } from './constants';
import type { SubredditArchive } from './controller';

export const feedPositionMethods = {
  feedAnchorKey(this: SubredditArchive) {
    return (
      'rt-archive-anchor:' +
      (globalThis.navigation?.currentEntry?.key || '') +
      '|' +
      (this.mounted?.name || this.name || '').toLowerCase() +
      '|' +
      this.feedKey()
    );
  },

  // The card at the top of the view, its offset, and how many posts were showing: survives a reload of a post
  // page (which drops this script's memory), so Back can rebuild the same position in a freshly loaded feed.
  saveFeedAnchor(this: SubredditArchive) {
    if (!this.listEl?.isConnected || !this.mounted || this.mounted.thread || this.restoringFeed) return;
    const key = this.feedAnchorKey(),
      cards = this.listEl.children;
    let card = null,
      offset = 0;
    // Archive cards are the feed's direct children in a single vertical column.
    if (scrollY > 0)
      for (let lo = 0, hi = cards.length; lo < hi; ) {
        const mid = Math.floor((lo + hi) / 2),
          node = cards[mid],
          rect = node.getBoundingClientRect();
        if (rect.bottom > 80) {
          card = node;
          offset = Math.round(rect.top);
          hi = mid;
        } else lo = mid + 1;
      }
    const state = this.states.get(this.feedKey()),
      count = card && state ? this.visibleItems(state).length : 0;
    const fullname = (card as HTMLElement | null)?.dataset.fullname,
      prior = this.savedFeedAnchor;
    if (
      prior?.key === key &&
      prior.fullname === fullname &&
      prior.offset === offset &&
      prior.count === count &&
      prior.y === scrollY
    )
      return;
    try {
      if (fullname) sessionStorage.setItem(key, JSON.stringify({ fullname, offset, count, at: Date.now() }));
      else sessionStorage.removeItem(key);
      this.savedFeedAnchor = { key, fullname, offset, count, y: scrollY };
    } catch {}
  },

  restoreFeedAnchor(this: SubredditArchive) {
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(this.feedAnchorKey()) || 'null');
    } catch {}
    const nav = (
      performance.getEntriesByType?.('navigation') as PerformanceNavigationTiming[] | undefined
    )?.[0]?.type;
    // Reloading (or freshly opening) the feed page itself starts at the top, like Reddit. Any other return to a
    // history entry that saved an anchor (Back/Forward, in-page or after a reload elsewhere) restores it.
    const fresh = !this.mountedBefore && location.href === this.initialHref && nav !== 'back_forward';
    const back = !fresh;
    if (!saved?.fullname || Date.now() - saved.at > 60 * 60 * 1000 || !back) {
      try {
        sessionStorage.removeItem(this.feedAnchorKey());
      } catch {}
      return;
    }
    const feedKey = this.feedKey(),
      state = this.states.get(feedKey);
    if (!state || !this.listEl) return;
    // Reveal (and fetch) enough posts in one go, and keep the feed hidden until it is in place, so the reader
    // never watches it scroll down from the top.
    state.want = Math.max(
      state.want || PAGE_SIZE,
      Math.ceil((saved.count || PAGE_SIZE) / PAGE_SIZE) * PAGE_SIZE
    );
    this.cancelFeedRestore?.();
    const list = this.listEl,
      oldRestoration = history.scrollRestoration;
    list.style.visibility = 'hidden';
    this.restoringFeed = true;
    try {
      history.scrollRestoration = 'manual';
    } catch {}
    const events = ['wheel', 'touchmove', 'keydown', 'mousedown'],
      show = () => {
        list.style.visibility = '';
      };
    let timer = 0,
      stableSince = 0;
    const done = (this.cancelFeedRestore = () => {
      clearTimeout(timer);
      timer = 0;
      show();
      this.restoringFeed = false;
      this.cancelFeedRestore = null;
      if (oldRestoration != null && history.scrollRestoration === 'manual')
        history.scrollRestoration = oldRestoration;
      for (const type of events) removeEventListener(type, done, true);
    });
    for (const type of events) addEventListener(type, done, { passive: true, capture: true });
    const started = performance.now();
    let placedAt = 0,
      card: Element | null | undefined = null;
    const find = () =>
      [...(this.listEl?.querySelectorAll(':scope > .rt-native-card') || [])].find(
        (node) => (node as HTMLElement).dataset.fullname === saved.fullname
      );
    const step = () => {
      // A replacement feed starts its own restore from the saved state.
      if (
        !list.isConnected ||
        this.listEl !== list ||
        this.mounted?.thread ||
        performance.now() - started > 15000 ||
        this.feedKey() !== feedKey
      ) {
        done();
        return;
      }
      if (!placedAt) list.style.visibility = 'hidden';
      if (!placedAt) {
        card = state.loading ? null : find();
        if (!card) {
          if (performance.now() - started > 12000) {
            done();
            return;
          }
          if (!state.loading && !state.error && state.started) {
            if (this.visibleItems(state).length < state.want && state.hasMore) this.fillFeed(state);
            else if (this.visibleItems(state).length >= state.want) this.renderList();
            else {
              done();
              return;
            }
          }
          timer = setTimeout(step, 100);
          return;
        }
        placedAt = performance.now();
        stableSince = placedAt;
        scrollBy(0, card.getBoundingClientRect().top - saved.offset);
        show();
      }
      // Pin the anchor while media above it settles, until the layout has been stable for 1 s (at most 6 s),
      // unless the reader takes over. Re-find it each frame: the feed may re-render the card element.
      card = card!.isConnected ? card : find();
      const now = performance.now();
      if (!card || now - placedAt > 6000 || now - stableSince > 1000) {
        done();
        return;
      }
      const delta = card.getBoundingClientRect().top - saved.offset;
      if (Math.abs(delta) >= 1) {
        scrollBy(0, delta);
        stableSince = now;
      }
      // A timer, not requestAnimationFrame: rAF pauses in an unfocused or hidden window and the pin would stop.
      timer = setTimeout(step, 30);
    };
    timer = setTimeout(step, 0);
  },

  restoreFeedScroll(this: SubredditArchive, target: number) {
    if (!(target > 0)) return;
    this.cancelFeedRestore?.();
    this.feedScrollY = target;
    let frame = 0;
    const events = ['wheel', 'touchmove', 'keydown', 'mousedown'];
    const until = performance.now() + 1500,
      apply = () => {
        frame = 0;
        if (this.mounted?.thread || !this.mounted) {
          done();
          return;
        }
        const max = document.documentElement.scrollHeight - innerHeight;
        if (Math.abs(scrollY - target) > 2 && max >= target - 2) scrollTo(0, target);
        if (performance.now() < until) frame = requestAnimationFrame(apply);
        else done();
      };
    const done = (this.cancelFeedRestore = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      this.cancelFeedRestore = null;
      for (const type of events) removeEventListener(type, done, true);
    });
    for (const type of events) addEventListener(type, done, { passive: true, capture: true });
    frame = requestAnimationFrame(apply);
  },

  // Around a synchronous list change: note what the reader is looking at now, and correct right after the change.
  holdScroll(this: SubredditArchive) {
    const keeper = this.scrollKeeper;
    if (!keeper) return null;
    keeper.pick();
    return () => keeper.check();
  },

  // Keeps what the reader is looking at in place when anything above it changes size (new comments or posts,
  // loaders, images, avatars, Reddit's components upgrading). Positions are measured in the page, not the
  // window, so the reader's own scrolling (even mid smooth-scroll) is never mistaken for a shift. The browser's
  // own scroll anchoring is turned off for the list so the two never correct the same shift twice.
  startScrollKeeper(this: SubredditArchive, list: HTMLElement) {
    this.scrollKeeper?.stop();
    this.scrollKeeper = null;
    if (typeof ResizeObserver !== 'function' || typeof document.elementFromPoint !== 'function') return;
    list.style.overflowAnchor = 'none';
    let anchor: Element | null = null,
      docTop = 0,
      timer = 0,
      stopped = false;
    const pick = () => {
      clearTimeout(timer);
      timer = 0;
      anchor = null;
      if (stopped || this.restoringFeed || scrollY <= 0 || !list.isConnected) return;
      const left = list.getBoundingClientRect().left + 48;
      for (const y of [140, 220, 340, 480]) {
        const hit = document
          .elementFromPoint(left, y)
          ?.closest?.(
            'shreddit-comment[data-rt-ui="archive-thread-comment"],[data-rt-ui="archive-comment-toolbar"],.rt-sra-thread-post,[data-rt-archive-feed] > .rt-native-card'
          );
        if (hit && list.contains(hit)) {
          anchor = hit;
          docTop = hit.getBoundingClientRect().top + scrollY;
          return;
        }
      }
    };
    const check = () => {
      if (stopped || this.restoringFeed) {
        anchor = null;
        return;
      }
      if (!anchor?.isConnected) {
        pick();
        return;
      }
      const now = anchor.getBoundingClientRect().top + scrollY,
        delta = now - docTop;
      if (Math.abs(delta) < 1) return;
      docTop = now;
      if (scrollY > 0) scrollBy(0, delta);
    };
    const onScroll = () => {
      if (!timer) timer = setTimeout(pick, 50);
    };
    const observer = new ResizeObserver(check);
    observer.observe(list);
    addEventListener('scroll', onScroll, { passive: true });
    this.scrollKeeper = {
      pick,
      check,
      stop: () => {
        stopped = true;
        observer.disconnect();
        clearTimeout(timer);
        removeEventListener('scroll', onScroll);
      }
    };
  }
};
