/* Reddit changes the address first and keeps the old page on screen until the new one is there (F1 in
   docs/interaction-lifecycle-contract.md). A feature about to add itself for the new address asks leaving(): true while
   what is on screen still belongs to the old one. It remembers the page by its own posts and results, so a container
   Reddit reuses in place counts as arrived as soon as they are gone. */
interface RenderedPage {
  address: string;
  units: WeakRef<Element>[];
  noted: number;
}

interface PendingArrival {
  address: string;
  until: number;
  timer: ReturnType<typeof setTimeout>;
}

(() => {
  'use strict';
  if (window.top !== window || globalThis.RTPageArrival) return;
  const UNITS =
    'shreddit-post, shreddit-profile-comment, [data-testid="search-sdui-post"], [data-testid="search-sdui-comment"]';
  const MAX_UNITS = 40,
    LIMIT_MS = 6000,
    NOTE_MS = 1000;
  // Removed and the profile lists share addresses that differ only in what they show.
  const address = () =>
    location.pathname.replace(/\/+$/, '').toLowerCase() +
    (new URLSearchParams(location.search).get('rt_view') || '');
  const here = (unit?: Element) => unit?.isConnected && !unit.closest('[data-rt-profile-handoff]');
  let at: RenderedPage = { address: address(), units: [], noted: 0 },
    to: PendingArrival | null = null;
  const waiting = new Set<() => void>();

  const units = () => {
    const found: WeakRef<Element>[] = [];
    for (const main of document.querySelectorAll('main')) {
      if (main.closest('[data-rt-profile-handoff]')) continue;
      for (const unit of main.querySelectorAll(UNITS)) {
        if (unit.closest('[data-rt-ui]')) continue;
        // Weak: Reddit drops old pages, and nothing here should keep one in memory.
        found.push(new WeakRef(unit));
        if (found.length >= MAX_UNITS) return found;
      }
    }
    return found;
  };
  function remember(now: number) {
    at = { address: address(), units: units(), noted: now };
    if (to) clearTimeout(to.timer);
    to = null;
    waiting.clear();
  }
  // Keeps the record of the page on screen current. Cheap: at most once a second unless something is about to navigate.
  function note(force = false) {
    const now = Date.now();
    if (address() === at.address) {
      if (to) {
        clearTimeout(to.timer);
        to = null;
        waiting.clear();
      }
      if (force || now - at.noted >= NOTE_MS || !at.units.length) remember(now);
    }
    // The old page is gone: what is on screen now is this address's, whether or not a menu asked meanwhile (Back relies
    // on it, from a page that has none).
    else if (!at.units.some((ref) => here(ref.deref()))) remember(now);
  }
  function leaving(again?: () => void) {
    const now = Date.now(),
      next = address();
    if (next === at.address) {
      note();
      return false;
    }
    if (!at.units.some((ref) => here(ref.deref()))) {
      remember(now);
      return false;
    }
    if (to?.address !== next) {
      if (to) clearTimeout(to.timer);
      to = {
        address: next,
        until: now + LIMIT_MS,
        timer: setTimeout(() => {
          const run = [...waiting];
          remember(Date.now());
          for (const fn of run)
            try {
              fn();
            } catch {}
        }, LIMIT_MS)
      };
    } else if (now >= to.until) {
      remember(now);
      return false;
    }
    if (typeof again === 'function') waiting.add(again);
    return true;
  }

  // Before the address changes: a press, Reddit's own navigation, and Back or Forward.
  const linkIn = (event: Event) =>
    (event.composedPath?.() || []).some((node) =>
      (node as Partial<Element>).matches?.('a[href],delegated-link[href]')
    );
  document.addEventListener(
    'click',
    (event) => {
      if (linkIn(event)) note(true);
    },
    true
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        (event.target as Partial<Element> | null)?.closest?.(
          'input,textarea,select,[contenteditable]:not([contenteditable="false"])'
        )
      )
        return;
      if (linkIn(event)) note(true);
    },
    true
  );
  window.navigation?.addEventListener?.('navigate', () => note(true));
  globalThis.RTPageArrival = Object.freeze({ note, leaving });
})();
