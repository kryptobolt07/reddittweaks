/* Unified SPA route bus layered over Baseline Navigation API + popstate + reddit:route,
   plus a native-style 2px orange top progress bar during Back/Forward (traverse) SPA swaps. */
import { env, type NavBar } from './rt-core-state';
import { ensureRootObserver, teardownRootObserverIfIdle } from './rt-observer';
import { readSync } from './rt-settings';

let routeEventsBound = false;
const NAV_UNITS =
  'shreddit-comment-tree, shreddit-post, shreddit-profile-comment, [data-testid="search-sdui-post"], [data-testid="search-sdui-comment"]';
export const NAV_SURFACE = 'main, shreddit-feed, ' + NAV_UNITS;
// Reddit's navigation-indicator waits 150 ms before it animates, then sweeps for 15 s and
// slides up over 250 ms. A route that settles inside the delay never shows the bar.
const NAV_BAR_DELAY_MS = 150;
const NAV_BAR_HIDE_MS = 250;
const NAV_FAILSAFE_MS = 6000;
const NAV_INTENT_MS = 250;

function pathAndSearch(href: string | null | undefined): string {
  if (!href) return '';
  try {
    const u = new URL(href, location.origin);
    return u.pathname + u.search;
  } catch {
    return '';
  }
}

function isTraverseBarEnabled() {
  if (env.currentSettings && typeof env.currentSettings.backForwardLoadingBar === 'boolean') {
    return env.currentSettings.backForwardLoadingBar;
  }
  const sync = readSync();
  if (sync && typeof sync.backForwardLoadingBar === 'boolean') {
    return sync.backForwardLoadingBar;
  }
  return true;
}

function startTraverseBar(destination: string, awaiting = false) {
  if (!destination || !isTraverseBarEnabled() || !document.documentElement) return;
  if (env.navBar?.destination === destination) {
    if (!awaiting && env.navBar.awaiting) {
      clearTimeout(env.navBar.capTimer);
      env.navBar.awaiting = false;
      env.navBar.capTimer = setTimeout(finishTraverseBar, NAV_FAILSAFE_MS);
    }
    return;
  }
  const outgoing =
    document.querySelector(`main :is(${NAV_UNITS})`) ||
    document.querySelector('main shreddit-feed') ||
    document.querySelector(NAV_UNITS);
  clearTraverseBar();
  const element = document.createElement('div');
  element.className = 'rt-nav-progress is-animating';
  element.setAttribute('data-rt-ui', 'nav-progress');
  element.setAttribute('role', 'progressbar');
  element.setAttribute('aria-label', 'Loading page');
  document.documentElement.append(element);
  env.navBar = {
    element,
    destination,
    awaiting,
    started: performance.now(),
    outgoing: outgoing ? new WeakRef(outgoing) : null,
    finishTimer: 0,
    capTimer: awaiting
      ? setTimeout(clearTraverseBar, NAV_INTENT_MS)
      : setTimeout(finishTraverseBar, NAV_FAILSAFE_MS)
  };
}

export function clearTraverseBar() {
  if (!env.navBar) return;
  clearTimeout(env.navBar.finishTimer);
  clearTimeout(env.navBar.capTimer);
  env.navBar.element.remove();
  env.navBar = null;
}

export function finishTraverseBar() {
  const bar = env.navBar;
  if (!bar || bar.awaiting || bar.finishTimer) return;
  clearTimeout(bar.capTimer);
  bar.capTimer = 0;
  // Match Reddit's navigation-indicator: a traversal that completes before its 150 ms
  // delay never appears at all; otherwise the bar slides up over 250 ms.
  if (performance.now() - bar.started < NAV_BAR_DELAY_MS) {
    clearTraverseBar();
    return;
  }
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
  if (destination !== pathAndSearch(location.href)) startTraverseBar(destination, true);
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
    startTraverseBar(destination);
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
    startTraverseBar(destination);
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
  if (destination !== pathAndSearch(env.lastHref)) startTraverseBar(destination);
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
