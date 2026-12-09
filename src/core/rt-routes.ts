/* Unified SPA route bus layered over Baseline Navigation API + popstate + reddit:route,
   plus a native-style 2px orange top progress bar during Back/Forward (traverse) SPA swaps. */
import { env, type NavBar } from './rt-core-state';
import { ensureRootObserver, teardownRootObserverIfIdle } from './rt-observer';
import { readSync } from './rt-settings';

let routeEventsBound = false;
const NAV_UNITS =
  'shreddit-comment-tree, shreddit-post, shreddit-profile-comment, [data-testid="search-sdui-post"], [data-testid="search-sdui-comment"]';
export const NAV_SURFACE = 'main, shreddit-feed, ' + NAV_UNITS;
// Reddit's navigation-indicator sweeps scaleX(0) to 99% over 15 s with cubic-bezier(.21,.62,.15,.99), after a 150 ms
// animation delay, then snaps to full and hides upwards in 250 ms. We use the same curve and targets, but start at the
// signal itself so a phone does not wait another 150 ms.
const NAV_BAR_HIDE_MS = 250;
const NAV_FAILSAFE_MS = 20000;
const NAV_INTENT_MS = 250;
const NAV_MIN_VISIBLE_MS = 400;

type Direction = NavBar['direction'];

// A frame from now: its callback runs before the next paint, so the bar can decide whether that paint will show it.
const nextFrame = (fn: () => void) =>
  (globalThis.requestAnimationFrame || ((callback) => setTimeout(callback, 16)))(fn);

function pathAndSearch(href: string | null | undefined): string {
  if (!href) return '';
  try {
    const u = new URL(href, location.origin);
    // Reddit may normalize a trailing slash with replaceState during a traversal; the bar compares addresses.
    return (u.pathname.replace(/\/+$/, '') || '/') + u.search;
  } catch {
    return '';
  }
}

// Without the Navigation API (Firefox before 147), popstate does not say which way it went: the addresses this tab
// visited do. Bounded, and kept only on those browsers.
const TRAIL_MAX = 50;
const trail: string[] = [];
let trailAt = -1;
// The address the last Back/Forward started from. Kept apart from env.lastHref: a MutationObserver flush can see the
// new address before popstate runs and overwrite env.lastHref, which used to hide Back detection entirely.
let popHref = '';
function trailDirection(destination: string): Direction {
  if (trail[trailAt - 1] === destination) return 'back';
  if (trail[trailAt + 1] === destination) return 'forward';
  return '';
}
function recordTrail(href: string, traverse: boolean): 'push' | Direction {
  if (window.navigation) return '';
  const key = pathAndSearch(href);
  if (!key || trail[trailAt] === key) return '';
  const direction = trailDirection(key);
  if (direction) {
    // A mutation flush can report the address before popstate does. Leave the trail where it was so popstate can
    // still tell which way the tab moved; only a real traversal advances it here.
    if (!traverse) return '';
    trailAt += direction === 'back' ? -1 : 1;
    return direction;
  }
  trail.length = trailAt + 1;
  trail.push(key);
  if (trail.length > TRAIL_MAX) trail.shift();
  trailAt = trail.length - 1;
  return 'push';
}

function entryDirection(from: number | undefined, to: number | undefined): Direction {
  if (typeof from !== 'number' || typeof to !== 'number' || from < 0 || to < 0 || from === to) return '';
  return to < from ? 'back' : 'forward';
}

// Opening a page is Reddit's own: it draws (or, inside a busy task, skips) that bar. Ours follows history moves only,
// for the directions chosen. A direction we cannot tell is treated as Back.
function isTraverseBarEnabled(direction: Direction) {
  const settings = env.currentSettings || readSync() || {};
  const mode = settings.loadingBar;
  if (mode === 'both') return true;
  if (mode === 'forward') return direction === 'forward';
  if (mode === 'back') return direction !== 'forward';
  return false;
}

function startTraverseBar(destination: string, direction: Direction, awaiting = false) {
  if (!destination || !document.documentElement) return;
  const current = env.navBar;
  if (current?.destination === destination) {
    if (!awaiting && current.awaiting) {
      clearTimeout(current.capTimer);
      current.awaiting = false;
      current.capTimer = setTimeout(capTraverseBar, NAV_FAILSAFE_MS);
      revealTraverseBar();
    }
    return;
  }
  if (!isTraverseBarEnabled(direction)) {
    if (current) clearTraverseBar();
    return;
  }
  clearTraverseBar();
  const bar: NavBar = {
    element: null,
    destination,
    direction,
    awaiting,
    settled: false,
    paintedAt: 0,
    outgoing: null,
    hideTimer: 0,
    capTimer: awaiting
      ? setTimeout(clearTraverseBar, NAV_INTENT_MS)
      : setTimeout(capTraverseBar, NAV_FAILSAFE_MS)
  };
  env.navBar = bar;
  // Insert the bar before any further work: the signal task is the only chance to hand it to the compositor before
  // Reddit's rebuild. Show it at the intent (Alt+Left, the browser Back key) as well as at the traversal. The intent
  // fires a frame or more before the navigation, so that frame can be painted before a cached Back's long task blocks
  // every frame.
  revealTraverseBar();
  // The outgoing surface only matters to the later settle check, so it is read after the bar exists.
  const outgoing =
    document.querySelector(`main :is(${NAV_UNITS})`) ||
    document.querySelector('main shreddit-feed') ||
    document.querySelector(NAV_UNITS);
  bar.outgoing = outgoing ? new WeakRef(outgoing) : null;
}

function addBarElement(bar: NavBar) {
  const element = document.createElement('div');
  element.className = 'rt-nav-progress is-animating';
  element.setAttribute('data-rt-ui', 'nav-progress');
  element.setAttribute('role', 'progressbar');
  element.setAttribute('aria-label', 'Loading page');
  document.documentElement.append(element);
  bar.element = element;
  bar.paintedAt = 0;
  nextFrame(() => {
    if (env.navBar !== bar || bar.element !== element) return;
    // This callback runs before its paint, so from here the bar is about to be on screen. A Back that blocked the main
    // thread must still be seen for a moment when the frame it blocked finally runs: the minimum starts here, not at
    // the signal, which may be seconds and one long task earlier.
    bar.paintedAt = performance.now();
    if (bar.settled) scheduleTraverseBarHide(bar);
  });
}

// The bar always completes, and never before it has been on screen for NAV_MIN_VISIBLE_MS: a Back that settles in a few
// milliseconds still shows a bar instead of flashing or showing nothing.
function scheduleTraverseBarHide(bar: NavBar) {
  if (env.navBar !== bar || bar.hideTimer) return;
  if (!bar.paintedAt) return; // the first-frame callback schedules once it has painted
  const wait = Math.max(0, bar.paintedAt + NAV_MIN_VISIBLE_MS - performance.now());
  bar.hideTimer = setTimeout(() => beginTraverseBarHide(bar), wait);
}

function beginTraverseBarHide(bar: NavBar) {
  if (env.navBar !== bar || !bar.element || !bar.settled) return;
  clearTimeout(bar.hideTimer);
  bar.hideTimer = 0;
  clearTimeout(bar.capTimer);
  bar.capTimer = 0;
  bar.element.classList.remove('is-animating');
  bar.element.classList.add('is-finishing');
  bar.hideTimer = setTimeout(() => {
    if (env.navBar === bar) clearTraverseBar();
  }, NAV_BAR_HIDE_MS);
}

function revealTraverseBar() {
  const bar = env.navBar;
  if (!bar || bar.element) return;
  addBarElement(bar);
}

export function clearTraverseBar() {
  const bar = env.navBar;
  if (!bar) return;
  clearTimeout(bar.hideTimer);
  clearTimeout(bar.capTimer);
  bar.element?.remove();
  env.navBar = null;
}

// Failsafe: a bar whose settle signal never arrived still completes; one the browser never painted (a hidden tab runs
// no frames) is removed with no stale animation left behind.
function capTraverseBar() {
  const bar = env.navBar;
  if (!bar) return;
  if (!bar.paintedAt) {
    clearTraverseBar();
    return;
  }
  bar.settled = true;
  scheduleTraverseBarHide(bar);
}

// Settings changed: a bar for a direction now switched off goes.
export function refreshTraverseBar() {
  if (env.navBar && !isTraverseBarEnabled(env.navBar.direction)) clearTraverseBar();
}

// Any settle signal ends the bar: the browser's traversal success, native content replacing the outgoing surface, a
// route event, or the failsafe cap. Marking settled before the first paint is safe: the first-frame callback then
// schedules the minimum-visible hide instead of leaving the bar running.
export function finishTraverseBar() {
  const bar = env.navBar;
  if (!bar || bar.awaiting || bar.settled) return;
  bar.settled = true;
  scheduleTraverseBarHide(bar);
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
  if (type === 'push' || type === 'replace') popHref = destination || popHref;
  if (type === 'traverse' && destination && destination !== pathAndSearch(location.href)) {
    startTraverseBar(
      destination,
      entryDirection(window.navigation?.currentEntry?.index, event?.destination?.index)
    );
    popHref = destination;
  } else if (type !== 'replace' && env.navBar && destination && destination !== env.navBar.destination) {
    // replaceState can normalize the address while a Back is still in flight; it is not a new page.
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
  // A traverse the browser considers finished settles the bar for its destination. Reddit's own rebuild may still be
  // running; the minimum-visible timer runs on this thread too, so a blocking rebuild keeps the bar until it ends.
  if (env.navBar?.destination === pathAndSearch(location.href)) finishTraverseBar();
  const key = pathAndSearch(location.href);
  if (key === settledFor && location.href === env.lastHref) return;
  settledFor = key;
  notifyRoute({ force: true, navType: 'settled' });
};
const onNavError = (event?: Event) => {
  // A traverse superseded by another Back is reported as an abort, not a failed page: the newer traversal owns the bar.
  if ((event as { error?: { name?: string } } | undefined)?.error?.name === 'AbortError') return;
  navPushAt = 0;
  clearTraverseBar();
};
const onPopState = () => {
  const destination = pathAndSearch(location.href);
  // Compare with the address this tab last reached by a push, not env.lastHref: a mutation flush or reddit:route
  // can already have replaced that before popstate runs, which used to skip Back detection.
  if (destination && destination !== popHref) {
    const entry = window.navigation?.currentEntry;
    // With the Navigation API, navigate already started the bar for this destination.
    startTraverseBar(destination, entry ? (env.navBar?.direction ?? '') : trailDirection(destination));
  }
  popHref = destination;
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
  const prevHref = env.lastHref;
  const changed = href !== prevHref;
  if (changed) {
    env.lastHref = href;
    if (recordTrail(href, navType === 'traverse') === 'push' || navType === 'push' || navType === 'replace')
      popHref = pathAndSearch(href);
  } else if (navType === 'traverse') {
    // A mutation flush or reddit:route can report the new address before popstate. The traversal must still move the
    // visited-address trail, or the next Back is mistaken for a fresh page and its bar never starts.
    recordTrail(href, true);
  }
  if (!changed && !force) return;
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
  popHref = pathAndSearch(location.href);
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
  if (!env.routeSubscribers.size) {
    env.lastHref = location.href;
    popHref = pathAndSearch(location.href);
  }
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
