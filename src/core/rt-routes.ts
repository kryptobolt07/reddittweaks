/* Unified SPA route bus layered over Baseline Navigation API + popstate + reddit:route,
   plus a native-style 2px orange top progress bar during Back/Forward (traverse) SPA swaps. */
import { env, type NavBar } from './rt-core-state';
import { ensureRootObserver, teardownRootObserverIfIdle } from './rt-observer';
import { readSync } from './rt-settings';

let routeEventsBound = false;
const NAV_UNITS =
  'shreddit-comment-tree, shreddit-post, shreddit-profile-comment, [data-testid="search-sdui-post"], [data-testid="search-sdui-comment"]';
export const NAV_SURFACE = 'main, shreddit-feed, ' + NAV_UNITS;
// Reddit's navigation-indicator arms a 150 ms timer, sweeps for 15 s once it fires and slides up over 250 ms. A cached
// Back lands inside one long task (Firefox, Chrome and Brave freeze 110-300 ms): no frame can be drawn while it runs,
// so the timer never gets to sweep. Then a short sweep to full plays once the page is back, before the same slide-up,
// instead of the old bar that appeared already full and slid away.
const NAV_BAR_DELAY_MS = 150;
const NAV_BAR_COMPLETE_MS = 180;
const NAV_BAR_HIDE_MS = 250;
const NAV_FAILSAFE_MS = 6000;
const NAV_INTENT_MS = 250;

type Direction = NavBar['direction'];

function pathAndSearch(href: string | null | undefined): string {
  if (!href) return '';
  try {
    const u = new URL(href, location.origin);
    return u.pathname + u.search;
  } catch {
    return '';
  }
}

// Without the Navigation API (Firefox before 147), popstate does not say which way it went: the addresses this tab
// visited do. Bounded, and kept only on those browsers.
const TRAIL_MAX = 50;
const trail: string[] = [];
let trailAt = -1;
function trailDirection(destination: string): Direction {
  if (trail[trailAt - 1] === destination) return 'back';
  if (trail[trailAt + 1] === destination) return 'forward';
  return '';
}
function recordTrail(href: string, traverse: boolean) {
  if (window.navigation) return;
  const key = pathAndSearch(href);
  if (!key || trail[trailAt] === key) return;
  const direction = traverse ? trailDirection(key) : '';
  if (direction) {
    trailAt += direction === 'back' ? -1 : 1;
    return;
  }
  trail.length = trailAt + 1;
  trail.push(key);
  if (trail.length > TRAIL_MAX) trail.shift();
  trailAt = trail.length - 1;
}

function entryDirection(from: number | undefined, to: number | undefined): Direction {
  if (typeof from !== 'number' || typeof to !== 'number' || from < 0 || to < 0 || from === to) return '';
  return to < from ? 'back' : 'forward';
}

// Opening a page and going Forward are Reddit's own: it draws (or, inside a busy task, skips) that bar. Ours is only
// for Back, and only when chosen. A direction we cannot tell is treated as Back.
function isTraverseBarEnabled(direction: Direction) {
  const settings = env.currentSettings || readSync() || {};
  return settings.loadingBar === 'back' && direction !== 'forward';
}

function startTraverseBar(destination: string, direction: Direction, awaiting = false) {
  if (!destination || !document.documentElement) return;
  const current = env.navBar;
  if (current?.destination === destination) {
    if (!awaiting && current.awaiting) {
      clearTimeout(current.capTimer);
      current.awaiting = false;
      current.capTimer = setTimeout(finishTraverseBar, NAV_FAILSAFE_MS);
      if (!current.revealTimer) revealTraverseBar();
    }
    return;
  }
  if (!isTraverseBarEnabled(direction)) {
    if (current) clearTraverseBar();
    return;
  }
  const outgoing =
    document.querySelector(`main :is(${NAV_UNITS})`) ||
    document.querySelector('main shreddit-feed') ||
    document.querySelector(NAV_UNITS);
  clearTraverseBar();
  env.navBar = {
    element: null,
    destination,
    direction,
    awaiting,
    started: performance.now(),
    outgoing: outgoing ? new WeakRef(outgoing) : null,
    revealTimer: setTimeout(revealTraverseBar, NAV_BAR_DELAY_MS),
    finishTimer: 0,
    capTimer: awaiting
      ? setTimeout(clearTraverseBar, NAV_INTENT_MS)
      : setTimeout(finishTraverseBar, NAV_FAILSAFE_MS)
  };
}

function addBarElement(bar: NavBar, state: 'is-animating' | 'is-completing') {
  const element = document.createElement('div');
  element.className = 'rt-nav-progress ' + state;
  element.setAttribute('data-rt-ui', 'nav-progress');
  element.setAttribute('role', 'progressbar');
  element.setAttribute('aria-label', 'Loading page');
  document.documentElement.append(element);
  bar.element = element;
}

function revealTraverseBar() {
  const bar = env.navBar;
  if (!bar || bar.element) return;
  bar.revealTimer = 0;
  // A shortcut not yet confirmed by a traversal waits; the confirmation reveals it.
  if (bar.awaiting) return;
  // The timer ran late because the page was busy, and the destination already replaced the outgoing page.
  if (bar.outgoing && !bar.outgoing.deref()?.isConnected) {
    completeQuickly(bar);
    return;
  }
  addBarElement(bar, 'is-animating');
}

// The page is back before any sweep could be drawn: sweep to full, then slide up.
function completeQuickly(bar: NavBar) {
  clearTimeout(bar.revealTimer);
  clearTimeout(bar.capTimer);
  bar.revealTimer = bar.capTimer = 0;
  addBarElement(bar, 'is-completing');
  bar.finishTimer = setTimeout(() => {
    bar.element?.classList.replace('is-completing', 'is-finishing');
    bar.finishTimer = setTimeout(clearTraverseBar, NAV_BAR_HIDE_MS);
  }, NAV_BAR_COMPLETE_MS);
}

export function clearTraverseBar() {
  const bar = env.navBar;
  if (!bar) return;
  clearTimeout(bar.revealTimer);
  clearTimeout(bar.finishTimer);
  clearTimeout(bar.capTimer);
  bar.element?.remove();
  env.navBar = null;
}

// Settings changed: a bar for a direction now switched off goes.
export function refreshTraverseBar() {
  if (env.navBar && !isTraverseBarEnabled(env.navBar.direction)) clearTraverseBar();
}

export function finishTraverseBar() {
  const bar = env.navBar;
  if (!bar || bar.awaiting || bar.finishTimer) return;
  if (!bar.element) {
    completeQuickly(bar);
    return;
  }
  clearTimeout(bar.capTimer);
  bar.capTimer = 0;
  bar.element.classList.remove('is-animating');
  bar.element.classList.add('is-finishing');
  bar.finishTimer = setTimeout(clearTraverseBar, NAV_BAR_HIDE_MS);
}

// Reddit takes over a post's navigation, and when its loading ends the browser puts the page at the top. Once the post
// is drawn the reader can already be scrolling, and with comments still streaming in that reset came seconds later and
// threw them back to the top. A reset after the reader scrolled is undone.
let navPushAt = 0,
  userAt = 0,
  userY = 0;
const KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'End', 'Home', ' ']);
function showHistoryShortcut(event: KeyboardEvent) {
  const back = event.key === 'BrowserBack' || (event.altKey && event.key === 'ArrowLeft');
  const forward = event.key === 'BrowserForward' || (event.altKey && event.key === 'ArrowRight');
  if (
    (!back && !forward) ||
    !event.isTrusted ||
    event.defaultPrevented ||
    event.repeat ||
    event.ctrlKey ||
    event.shiftKey ||
    event.metaKey
  )
    return;
  const nav = window.navigation;
  const entry = nav?.currentEntry;
  if (!entry || !(back ? nav.canGoBack : nav.canGoForward)) return;
  if (
    event
      .composedPath()
      .some((node) =>
        (node as Element).matches?.(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"])'
        )
      )
  )
    return;
  const target = nav.entries()[entry.index + (back ? -1 : 1)];
  const destination = target?.sameDocument ? pathAndSearch(target.url) : '';
  if (destination !== pathAndSearch(location.href))
    startTraverseBar(destination, back ? 'back' : 'forward', true);
}
const onUserInput = (event: KeyboardEvent) => {
  if (event.type === 'keydown') showHistoryShortcut(event);
  if (!navPushAt) return;
  if (
    event.type === 'keydown' &&
    (!KEYS.has(event.key) ||
      (event.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]'))
  )
    return;
  userAt = performance.now();
};
const onUserScroll = () => {
  if (navPushAt && performance.now() - userAt < 600) userY = scrollY;
};
function keepReaderPlace() {
  if (!navPushAt || userAt < navPushAt || userY < 40) return;
  const restore = () => {
    if (scrollY < userY - 30) scrollTo({ top: userY, behavior: 'instant' });
  };
  restore();
  // Where the browser resets after this event, it is in the next frame.
  requestAnimationFrame(restore);
  navPushAt = 0;
}

const onNavStart = (event: RTNavigationEvent) => {
  const type = event?.navigationType;
  // Back and Forward restore their own positions: only a new page is looked after.
  navPushAt = type === 'push' || type === 'replace' ? performance.now() : 0;
  if (navPushAt) userY = 0;
  const destination = pathAndSearch(event?.destination?.url);
  if (type === 'traverse' && destination && destination !== pathAndSearch(location.href)) {
    startTraverseBar(
      destination,
      entryDirection(window.navigation?.currentEntry?.index, event?.destination?.index)
    );
  } else if (env.navBar && destination && destination !== env.navBar.destination) {
    clearTraverseBar();
  }
};
const onNavEvent = (event: RTNavigationEvent) => {
  const destination = pathAndSearch(location.href);
  if (
    event?.navigationType === 'traverse' &&
    destination !== pathAndSearch(event.from?.url || env.lastHref)
  ) {
    startTraverseBar(destination, entryDirection(event.from?.index, window.navigation?.currentEntry?.index));
  }
  notifyRoute({ navType: event?.navigationType || '' });
};
// Every same-document navigation ends here, replaceState and hash changes included: listeners hear about each address
// once, when it is final.
let settledFor = '';
const onNavSuccess = () => {
  keepReaderPlace();
  navPushAt = 0;
  if (
    window.navigation?.transition?.navigationType === 'traverse' &&
    env.navBar?.destination === pathAndSearch(location.href)
  )
    finishTraverseBar();
  const key = pathAndSearch(location.href);
  if (key === settledFor && location.href === env.lastHref) return;
  settledFor = key;
  notifyRoute({ force: true, navType: 'settled' });
};
const onNavError = () => {
  navPushAt = 0;
  clearTraverseBar();
};
const onPopState = () => {
  const destination = pathAndSearch(location.href);
  if (destination !== pathAndSearch(env.lastHref)) {
    const entry = window.navigation?.currentEntry;
    // With the Navigation API, navigate already started the bar for this destination.
    startTraverseBar(destination, entry ? (env.navBar?.direction ?? '') : trailDirection(destination));
  }
  notifyRoute({ navType: 'traverse' });
};
const onPageShow = (event: PageTransitionEvent) => {
  if (event?.persisted) clearTraverseBar();
  notifyRoute({ force: Boolean(event?.persisted), navType: 'pageshow' });
};
const onRedditRoute = () => {
  // Visual Search can reuse Reddit's entire search surface. It signals after taking ownership.
  if (document.documentElement.hasAttribute('data-rt-visual-active')) finishTraverseBar();
  notifyRoute({ force: true, navType: 'reddit' });
};

export function notifyRoute({ force = false, navType = '' } = {}) {
  const href = location.href;
  if (href === env.lastHref && !force) return;
  const prevHref = env.lastHref;
  env.lastHref = href;
  if (href !== prevHref) recordTrail(href, navType === 'traverse');
  const detail = {
    href,
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    prevHref,
    navType
  };
  for (const fn of [...env.routeSubscribers]) {
    try {
      fn(detail);
    } catch {}
  }
}

function bindRouteEvents() {
  if (routeEventsBound) return;
  routeEventsBound = true;
  env.lastHref = location.href;
  recordTrail(location.href, false);
  window.navigation?.addEventListener?.('navigate', onNavStart, true);
  window.navigation?.addEventListener?.('currententrychange', onNavEvent, true);
  window.navigation?.addEventListener?.('navigatesuccess', onNavSuccess);
  window.navigation?.addEventListener?.('navigateerror', onNavError);
  window.addEventListener('popstate', onPopState, true);
  window.addEventListener('pagehide', clearTraverseBar);
  window.addEventListener('pageshow', onPageShow);
  for (const type of ['wheel', 'touchmove', 'keydown'])
    window.addEventListener(type, onUserInput as EventListener, { capture: true, passive: true });
  window.addEventListener('scroll', onUserScroll, { capture: true, passive: true });
  document.addEventListener('reddit:route', onRedditRoute);
}

function unbindRouteEventsIfIdle() {
  if (env.routeSubscribers.size || !routeEventsBound) return;
  routeEventsBound = false;
  try {
    if (typeof window !== 'undefined') {
      window?.navigation?.removeEventListener?.('navigate', onNavStart, true);
      window?.navigation?.removeEventListener?.('currententrychange', onNavEvent, true);
      window?.navigation?.removeEventListener?.('navigatesuccess', onNavSuccess);
      window?.navigation?.removeEventListener?.('navigateerror', onNavError);
      window?.removeEventListener?.('popstate', onPopState, true);
      window?.removeEventListener?.('pagehide', clearTraverseBar);
      window?.removeEventListener?.('pageshow', onPageShow);
      for (const type of ['wheel', 'touchmove', 'keydown'])
        window?.removeEventListener?.(type, onUserInput as EventListener, { capture: true });
      window?.removeEventListener?.('scroll', onUserScroll, { capture: true });
    }
    if (typeof document !== 'undefined') {
      document?.removeEventListener?.('reddit:route', onRedditRoute);
    }
  } catch {}
  clearTraverseBar();
  teardownRootObserverIfIdle();
}

function subscribeRoutes(fn: (detail: RTRouteDetail) => void): () => void {
  if (typeof fn !== 'function') return () => {};
  if (!env.routeSubscribers.size) env.lastHref = location.href;
  env.routeSubscribers.add(fn);
  bindRouteEvents();
  ensureRootObserver();
  return () => {
    env.routeSubscribers.delete(fn);
    unbindRouteEventsIfIdle();
  };
}

export const routes = Object.freeze({
  subscribe: subscribeRoutes
});
