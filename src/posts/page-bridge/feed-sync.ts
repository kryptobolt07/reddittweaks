/* Feed virtualization: management, reconciliation, restore and skip observers. */

import { env } from './env';
import { route } from './page-reads';
import type { FeedEntry, FeedRow as Row, FeedVirtualization, RedditFeed } from './types';

export const managed = new WeakSet<FeedVirtualization>();

export const nativeMethods = new WeakMap<FeedVirtualization, (distance: number) => unknown>();

export function ownedFeed(feed: RedditFeed | null | undefined) {
  return Boolean(
    feed?.isConnected &&
      feed.hasAttribute('data-rt-loading-owner') &&
      route()?.username &&
      document.documentElement.hasAttribute('data-rt-profile-discovery')
  );
}

export function currentFeed(): RedditFeed | null {
  return (
    document.querySelector<RedditFeed>('main shreddit-feed[data-rt-loading-owner]') ||
    (env.observedFeed?.isConnected ? env.observedFeed : null)
  );
}

export function manageFeed(feed: RedditFeed | null | undefined) {
  const controller = feed?.virtualization;
  if (!controller || !Array.isArray(controller.topStack) || typeof controller._virtualizeTop !== 'function')
    return null;
  if (!nativeMethods.has(controller)) {
    const native = controller._virtualizeTop;
    nativeMethods.set(controller, native);
    controller._virtualizeTop = function (this: FeedVirtualization, distance: number) {
      if (ownedFeed(this.host)) {
        scheduleFeedSync();
        return;
      }
      // Discovery released the feed: restore everything we hold so Reddit
      // restarts from a consistent, empty stack.
      if (managed.has(this)) {
        managed.delete(this);
        releaseFeed(this);
        if (env.observedFeed === this.host) stopObservingFeed();
      }
      return native.call(this, distance);
    };
  }
  managed.add(controller);
  observeFeed(feed);
  return controller;
}

export function observeFeed(feed: RedditFeed) {
  if (env.observedFeed === feed) return;
  stopObservingFeed();
  env.observedFeed = feed;
  env.feedObserver?.observe(feed, { childList: true });
  for (const child of feed.children as HTMLCollectionOf<HTMLElement>) watchPlaceholder(child);
}

export function restoreEntry(feed: RedditFeed, entry: FeedEntry) {
  const { node, placeholder } = entry;
  if (!placeholder?.isConnected) return false;
  if (node?.nodeType === 1 && !node.isConnected && !node.contains(placeholder)) placeholder.replaceWith(node);
  else placeholder.remove();
  return true;
}

export function releaseFeed(controller: FeedVirtualization) {
  const stack = Array.isArray(controller.topStack) ? controller.topStack : [];
  for (let pass = 0; pass < 4 && stack.length; pass++) {
    const entries = stack.splice(0);
    for (const entry of entries.reverse())
      if (
        entry &&
        !restoreEntry(controller.host, entry) &&
        entry.node?.nodeType === 1 &&
        !entry.node.isConnected
      )
        stack.push(entry);
    if (stack.length === entries.length) break;
  }
  for (const placeholder of controller.host?.querySelectorAll?.(':scope > .virtualized-placeholder') || [])
    placeholder.remove();
  for (const node of controller.host?.querySelectorAll?.(':scope > [data-rt-skip]') || [])
    node.removeAttribute('data-rt-skip');
  controller.topStack = [];
  controller.topPadding = 0;
}

// Type-filtered community feeds (rt_type): Reddit swaps out a whole batch once it is a screen above the viewport,
// and a batch that shows one or two cards comes and goes far more often. Each return makes Reddit rebuild its
// embeds (shreddit-embed drops its content on disconnect: a new lite-youtube, thumbnail loaded again, a playing
// YouTube video lost). Keeping every card mounted instead grew a phone feed to ~73,000 elements (2026-11-19), so
// Reddit still swaps cards out, but only beyond about ten screens.
export const keptFeeds = new WeakSet<FeedVirtualization>();

export const typeFiltered = () => {
  const q = new URLSearchParams(location.search);
  return ['rt_type', 'rt_sub', 'rt_hide', 'rt_nsfw'].some((key) => q.has(key));
};

export const FILTERED_SCREENS = 9;

export function keepFilteredFeeds() {
  for (const feed of document.querySelectorAll<RedditFeed>('shreddit-feed')) {
    const controller = feed.virtualization;
    if (
      !controller ||
      keptFeeds.has(controller) ||
      typeof controller._virtualizeTop !== 'function' ||
      !Array.isArray(controller.topStack)
    )
      continue;
    keptFeeds.add(controller);
    const native = controller._virtualizeTop;
    controller._virtualizeTop = function (this: FeedVirtualization, distance: number) {
      if (typeFiltered() && !ownedFeed(this.host))
        return native.call(this, distance - FILTERED_SCREENS * (window.innerHeight || 800));
      return native.call(this, distance);
    };
  }
}

// One pass: measure everything first, then change the DOM, then correct the
// scroll position. Measuring between writes would force a layout each time.
export function syncFeed() {
  const feed = currentFeed();
  if (!ownedFeed(feed)) {
    const controller = feed?.virtualization;
    if (controller && managed.has(controller)) {
      managed.delete(controller);
      releaseFeed(controller);
    }
    stopObservingFeed();
    return;
  }
  const controller = manageFeed(feed);
  if (!controller) return;
  try {
    reconcileFeed(feed!, controller);
  } finally {
    // Our own changes must not wake the observer into another pass.
    updateFeedTargets(env.feedObserver?.takeRecords());
  }
}

export function reconcileFeed(feed: RedditFeed, controller: FeedVirtualization) {
  // Restore within 4 screens either way (the observer's margin); virtualize only beyond 5, so nothing thrashes.
  // Smooth long feeds keeps posts mounted (the browser skips drawing far ones) and swaps out only very distant ones.
  const smooth = smoothFeed(),
    height = Math.max(1, window.innerHeight || 0),
    restoreAbove = -4 * height,
    restoreBelow = 4 * height,
    virtualizeAbove = smooth ? -Math.max(40 * height, 20000) : -Math.max(5 * height, height + 2000);
  // Read phase.
  const rows: Row[] = [];
  let anchor: { child: HTMLElement; top: number } | null = null;
  for (
    let child = feed.firstElementChild as HTMLElement | null;
    child;
    child = child.nextElementSibling as HTMLElement | null
  ) {
    observeForSkip(child, smooth);
    const rect = child.getBoundingClientRect(),
      row = {
        child,
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        placeholder: child.classList.contains('virtualized-placeholder')
      };
    rows.push(row);
    if (!anchor && !row.placeholder && row.height > 0 && row.bottom > 0 && row.top < window.innerHeight)
      anchor = { child, top: row.top };
  }
  // Virtualize candidates: only cards far above the viewport, the same distance
  // Reddit uses. Our status/loader UI and empty elements stay mounted.
  const pending: Row[] = [];
  for (const row of rows) {
    if (row.placeholder || (row.child.dataset.rtUi && row.child.dataset.rtUi !== 'activity-item')) continue;
    if (row.height > 0 && row.top >= virtualizeAbove) break;
    if (row.height > 0 && row.bottom < virtualizeAbove) pending.push(row);
  }
  // Write phase. Restore any placeholder near the viewport; a restored entry
  // can itself be an older placeholder, so look again only in that case (bounded).
  let changed = false,
    nearRows = rows.filter((row) => row.placeholder && row.bottom > restoreAbove && row.top < restoreBelow);
  for (let pass = 0; pass < 8; pass++) {
    const stack = controller.topStack,
      byPlaceholder = new Map<Element, FeedEntry>();
    for (const entry of stack) if (entry?.placeholder) byPlaceholder.set(entry.placeholder, entry);
    // Entries whose placeholder left the document can never be restored by
    // Reddit either (its replaceChild would throw); drop them.
    const stale = stack.filter((entry) => !entry?.placeholder?.isConnected);
    if (!nearRows.length && !stale.length) break;
    const done = new Set(stale);
    let again = false;
    for (const { child: placeholder } of nearRows) {
      const entry = byPlaceholder.get(placeholder);
      if (entry) {
        restoreEntry(feed, entry);
        done.add(entry);
        if (entry.node?.classList?.contains('virtualized-placeholder')) again = true;
      } else placeholder.remove();
      changed = true;
    }
    if (done.size) {
      const keep = stack.filter((entry) => !done.has(entry));
      stack.length = 0;
      stack.push(...keep);
    }
    if (!again) break;
    nearRows = [];
    for (const placeholder of feed.querySelectorAll<HTMLElement>(':scope > .virtualized-placeholder')) {
      const rect = placeholder.getBoundingClientRect();
      if (rect.bottom > restoreAbove && rect.top < restoreBelow) nearRows.push({ child: placeholder } as Row);
    }
  }
  for (const { child: node, height: size } of pending) {
    if (node.parentElement !== feed) continue;
    const placeholder = document.createElement('div');
    placeholder.className = 'virtualized-placeholder';
    placeholder.style.height = size + 'px';
    feed.replaceChild(placeholder, node);
    controller.topStack.push({ node, placeholder, height: size });
    changed = true;
  }
  if (!changed) return;
  controller.topPadding = controller.topStack.reduce(
    (sum, entry) =>
      sum + (entry.placeholder?.isConnected && Number.isFinite(entry.height) ? entry.height : 0),
    0
  );
  // Restored cards may differ from their saved heights; keep what the reader
  // is looking at in place.
  if (anchor?.child.isConnected) {
    const delta = anchor.child.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'instant' });
  }
}

export const pendingRestore = new Set<Element>();

export const observedPlaceholders = new Set<Element>();

export const idleMs = () => Number((window as Window & { __rtFeedIdleMs?: number }).__rtFeedIdleMs) || 200;

export function watchPlaceholder(node: Element) {
  if (
    !env.restoreObserver ||
    !node.classList?.contains('virtualized-placeholder') ||
    observedPlaceholders.has(node)
  )
    return;
  observedPlaceholders.add(node);
  env.restoreObserver.observe(node);
}

export function stopObservingFeed() {
  clearTimeout(env.idleTimer!);
  env.idleTimer = null;
  if (env.syncFrame !== null) {
    window.cancelAnimationFrame?.(env.syncFrame);
    env.syncFrame = null;
  }
  if (env.restoreFrame !== null) {
    window.cancelAnimationFrame?.(env.restoreFrame);
    env.restoreFrame = null;
  }
  if (!env.observedFeed) return;
  env.feedObserver?.disconnect();
  env.restoreObserver?.disconnect?.();
  env.skipObserver?.disconnect?.();
  env.restoreObserver?.takeRecords?.();
  env.skipObserver?.takeRecords?.();
  observedPlaceholders.clear();
  // Cards this feed skipped while offscreen get no further intersection entries: draw them again.
  for (const node of skipObserved)
    if (node.isConnected && node.hasAttribute('data-rt-skip')) {
      node.removeAttribute('data-rt-skip');
      node.style.removeProperty('contain-intrinsic-size');
    }
  skipObserved.clear();
  pendingRestore.clear();
  env.observedFeed = null;
}

// Native virtualization and our own replacements both change direct children.
export function updateFeedTargets(records: MutationRecord[] | undefined) {
  if (!env.observedFeed || !records?.length) return;
  for (const record of records)
    if (record.target === env.observedFeed) {
      for (const node of record.removedNodes as NodeListOf<Element>)
        if (node.parentElement !== env.observedFeed) {
          if (observedPlaceholders.delete(node)) env.restoreObserver?.unobserve(node);
          if (skipObserved.delete(node as HTMLElement)) env.skipObserver?.unobserve(node);
          pendingRestore.delete(node);
        }
      for (const node of record.addedNodes as NodeListOf<Element>)
        if (node.parentElement === env.observedFeed) watchPlaceholder(node);
    }
}

export function queueRestore(list: Element[]) {
  for (const placeholder of list) pendingRestore.add(placeholder);
  if (env.restoreFrame !== null || typeof requestAnimationFrame !== 'function') return;
  env.restoreFrame = requestAnimationFrame(() => {
    env.restoreFrame = null;
    try {
      restorePlaceholders();
    } catch {
      /* the next full pass restores them */
    }
  });
}

export function restorePlaceholders() {
  const feed = currentFeed(),
    list = [...pendingRestore];
  pendingRestore.clear();
  if (!ownedFeed(feed)) return;
  const controller = manageFeed(feed);
  if (!controller) return;
  const stack = controller.topStack,
    byPlaceholder = new Map<Element, FeedEntry>();
  for (const entry of stack) if (entry?.placeholder) byPlaceholder.set(entry.placeholder, entry);
  const done = new Set<FeedEntry>();
  let changed = false;
  for (const placeholder of list) {
    if (!placeholder.isConnected || placeholder.parentElement !== feed) continue;
    env.restoreObserver!.unobserve(placeholder);
    observedPlaceholders.delete(placeholder);
    const entry = byPlaceholder.get(placeholder);
    if (entry) {
      restoreEntry(feed!, entry);
      done.add(entry);
    } else placeholder.remove();
    changed = true;
  }
  if (!changed) return;
  if (done.size) {
    const keep = stack.filter((entry) => !done.has(entry));
    stack.length = 0;
    stack.push(...keep);
  }
  controller.topPadding = stack.reduce(
    (sum, entry) =>
      sum + (entry.placeholder?.isConnected && Number.isFinite(entry.height) ? entry.height : 0),
    0
  );
  // A restored entry can itself be an older placeholder; it is observed like any other.
  updateFeedTargets(env.feedObserver?.takeRecords());
}

/* Smooth long feeds (setting, default on): a post more than two screens away gets content-visibility:hidden at its
     measured height (CSS [data-rt-skip]), so the browser skips laying it out and painting it, and draws it again as it
     comes within two screens. Posts near the screen are never contained, so their menus and pop-ups work. */
// Touch screens never skip drawing (see smooth-scroll.js: it left blank screens during flicks without gaining speed).
export const smoothFeed = () =>
  document.documentElement.hasAttribute('data-rt-smooth-feed') &&
  !window.matchMedia?.('(hover: none), (pointer: coarse)')?.matches;

export const skipObserved = new Set<HTMLElement>();

export function observeForSkip(child: HTMLElement, smooth: boolean) {
  if (!env.skipObserver) return;
  if (!smooth) {
    if (skipObserved.delete(child)) env.skipObserver.unobserve(child);
    if (child.hasAttribute('data-rt-skip')) {
      child.removeAttribute('data-rt-skip');
      child.style.removeProperty('contain-intrinsic-size');
    }
    return;
  }
  if (
    skipObserved.has(child) ||
    child.classList.contains('virtualized-placeholder') ||
    (child.dataset.rtUi && child.dataset.rtUi !== 'activity-item')
  )
    return;
  skipObserved.add(child);
  env.skipObserver.observe(child);
}

export function scheduleFeedSync(discover: boolean | Event = false) {
  // Only profile feeds are managed: elsewhere (subreddits, home) every scroll event returned here after a document
  // search (measured 2026-11-19: ~1.3 s of a 46 s phone scroll). A feed managed earlier still gets its release pass.
  if (!env.observedFeed && !route()?.username) return;
  const quiet = performance.now() - env.lastScroll;
  if (env.restoreObserver && quiet < idleMs()) {
    if (discover === true || !env.observedFeed) {
      const feed = currentFeed();
      if (ownedFeed(feed)) observeFeed(feed!);
    } else updateFeedTargets(env.feedObserver?.takeRecords());
    if (!env.idleTimer)
      env.idleTimer = setTimeout(
        () => {
          env.idleTimer = null;
          scheduleFeedSync();
        },
        idleMs() - quiet + 5
      );
    return;
  }
  if (env.syncFrame !== null || typeof requestAnimationFrame !== 'function') return;
  env.syncFrame = requestAnimationFrame(() => {
    env.syncFrame = null;
    try {
      syncFeed();
    } catch {
      /* Native virtualization remains if Reddit's contract changes. */
    }
  });
}

export function installFilteredFeedKeeper() {
  addEventListener(
    'scroll',
    () => {
      if (env.keepQueued || !typeFiltered()) return;
      env.keepQueued = true;
      setTimeout(() => {
        env.keepQueued = false;
        keepFilteredFeeds();
      }, 0);
    },
    { capture: true, passive: true }
  );
}

export function installFeedScheduling() {
  document.addEventListener(
    'scroll',
    () => {
      env.lastScroll = performance.now();
      if (env.observedFeed && !env.observedFeed.isConnected) stopObservingFeed();
      scheduleFeedSync();
    },
    { passive: true }
  );

  window.addEventListener('resize', scheduleFeedSync, { passive: true });

  // Take over as soon as discovery marks a feed, before Reddit's next native
  // pass can virtualize around inserted cards.
  if (typeof MutationObserver === 'function')
    new MutationObserver(() => scheduleFeedSync(true)).observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-rt-loading-owner', 'data-rt-profile-discovery']
    });
}
