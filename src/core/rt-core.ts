/* Shared Reddit Tweaks isolated-world runtime core: 0ms settings mirror + single IPC,
   pooled document MutationObserver, unified SPA route bus, and adoptedStyleSheets helper. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTCore) return;

  const BOOT_KEY = 'rt-boot-cfg-v1';
  const BOOT_SETTING_KEYS = globalThis.RTRuntime.BOOT_SETTING_KEYS;

  const api = () => globalThis.browser || globalThis.chrome;
  const raf = (callback: FrameRequestCallback) =>
    (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(callback);

  type BootPrimitive = boolean | number | string;

  function allowlistedPrimitives(raw: unknown): Record<string, BootPrimitive> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, BootPrimitive> = {};
    let count = 0;
    for (const key of Object.keys(raw)) {
      if (!BOOT_SETTING_KEYS.has(key)) continue;
      const value = (raw as Record<string, unknown>)[key];
      if (
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.length <= 40)
      ) {
        out[key] = value;
        count++;
      }
    }
    return count ? out : null;
  }

  function readSync(): Partial<RTSettings> | null {
    try {
      const parsed = JSON.parse(localStorage.getItem(BOOT_KEY) || 'null');
      return allowlistedPrimitives(parsed) as Partial<RTSettings> | null;
    } catch {
      return null;
    }
  }

  function writeSync(raw: unknown): boolean {
    const clean = allowlistedPrimitives(raw);
    if (!clean) return false;
    try {
      localStorage.setItem(BOOT_KEY, JSON.stringify(clean));
      return true;
    } catch {
      return false;
    }
  }

  // Shared single-IPC settings client + live cross-tab subscription.
  type SettingsListener = (settings: Partial<RTSettings> | null, meta: RTSettingsMeta) => void;
  const settingsListeners = new Set<SettingsListener>();
  let currentSettings: RTSettings | null = null;
  let workerLoaded = false;
  let settingsRevision = 0;
  let settingsPromise: Promise<RTSettingsResponse> | null = null;
  let settingsEventsBound = false;

  function sameSettings(left: object | null, right: object): boolean {
    if (left === right) return true;
    if (!left) return false;
    const keys = Object.keys(right);
    return (
      keys.length === Object.keys(left).length &&
      keys.every((key) => {
        if (!Object.hasOwn(left, key)) return false;
        const a = (left as Record<string, unknown>)[key],
          b = (right as Record<string, unknown>)[key];
        return (
          a === b ||
          (a &&
            b &&
            typeof a === 'object' &&
            typeof b === 'object' &&
            JSON.stringify(a) === JSON.stringify(b))
        );
      })
    );
  }

  function applyIncomingSettings(next: RTSettings | null | undefined, meta: RTSettingsMeta) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) return;
    if (sameSettings(currentSettings, next)) return;
    settingsRevision++;
    currentSettings = next;
    writeSync(next);
    if (next.backForwardLoadingBar === false) clearTraverseBar();
    for (const listener of [...settingsListeners]) {
      try {
        listener(next, meta);
      } catch {}
    }
  }

  function bindSettingsEvents() {
    if (settingsEventsBound) return;
    settingsEventsBound = true;
    const ext = api();
    try {
      ext?.runtime?.onMessage?.addListener((message, sender) => {
        const ownId = ext?.runtime?.id;
        if (sender?.id && ownId && sender.id !== ownId) return;
        if (message?.scope === 'rt-posts' && message.action === 'settings-changed' && message.settings) {
          applyIncomingSettings(message.settings, { sync: false, source: 'change' });
        }
      });
      ext?.storage?.onChanged?.addListener((changes, area) => {
        if (area === 'local' && changes?.[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]?.newValue) {
          applyIncomingSettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue, {
            sync: false,
            source: 'change'
          });
        }
      });
    } catch {}
  }

  function getResponse(): Promise<RTSettingsResponse> {
    if (currentSettings) return Promise.resolve({ ok: true, settings: currentSettings });
    if (settingsPromise) return settingsPromise;
    bindSettingsEvents();
    const ext = api();
    if (typeof ext?.runtime?.sendMessage !== 'function') {
      return Promise.resolve({ ok: false, settings: null });
    }
    const initialRev = settingsRevision;
    let req: Promise<RTSettingsResponse | undefined>;
    try {
      req = Promise.resolve(ext.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
    } catch {
      return Promise.resolve({ ok: false, settings: null });
    }
    settingsPromise = req
      .then(
        (response) => {
          if (response?.ok && response.settings && typeof response.settings === 'object') {
            workerLoaded = true;
            if (settingsRevision === initialRev) {
              currentSettings = response.settings;
              writeSync(currentSettings);
            }
            return { ...response, settings: currentSettings };
          }
          return { ok: Boolean(currentSettings), settings: currentSettings };
        },
        () => ({ ok: Boolean(currentSettings), settings: currentSettings })
      )
      .finally(() => {
        settingsPromise = null;
      });
    return settingsPromise;
  }

  const getSettings = () => getResponse().then((res) => (res?.ok ? res.settings : null));

  function subscribeSettings(fn: SettingsListener): () => void {
    if (typeof fn !== 'function') return () => {};
    bindSettingsEvents();
    settingsListeners.add(fn);
    const subRev = settingsRevision;
    let deliveredSync = false;

    if (currentSettings) {
      deliveredSync = true;
      try {
        fn(currentSettings, { sync: true, source: workerLoaded ? 'worker' : 'cache' });
      } catch {}
    } else {
      const mirrored = readSync();
      if (mirrored) {
        deliveredSync = true;
        try {
          fn(mirrored, { sync: true, source: 'mirror' });
        } catch {}
      }
    }

    if (!currentSettings) {
      getSettings().then((resolved) => {
        if (!settingsListeners.has(fn) || settingsRevision !== subRev) return;
        if (resolved) {
          try {
            fn(resolved, { sync: false, source: 'worker' });
          } catch {}
        } else if (!deliveredSync) {
          try {
            fn(null, { sync: false, source: 'worker' });
          } catch {}
        }
      });
    }

    return () => {
      settingsListeners.delete(fn);
    };
  }

  const settings = Object.freeze({
    readSync,
    writeSync,
    getResponse,
    get: getSettings,
    subscribe: subscribeSettings
  });

  // Pooled MutationObserver hub with per-frame batching.
  const observerSubscribers = new Set<(batch: RTObserverBatch) => void>();
  const recordSubscribers = new Map<(records: MutationRecord[]) => void, Set<string>>();
  const pendingAdded = new Set<Node>();
  const pendingRemoved = new Set<Node>();
  let rootObserver: MutationObserver | null = null;
  let rootAttributeKey: string | null = null;
  let flushFrame = 0;
  let hiddenFlush = 0;

  function flushObserver() {
    if (flushFrame) (globalThis.cancelAnimationFrame || clearTimeout)(flushFrame);
    flushFrame = 0;
    clearTimeout(hiddenFlush);
    hiddenFlush = 0;
    const added: Element[] = [];
    for (const node of pendingAdded) if (node.nodeType === 1 && node.isConnected) added.push(node as Element);
    const removed: Element[] = [];
    for (const node of pendingRemoved)
      if (node.nodeType === 1 && !node.isConnected) removed.push(node as Element);
    pendingAdded.clear();
    pendingRemoved.clear();

    if (routeSubscribers.size && location.href !== lastHref) notifyRoute({ navType: 'mutation' });
    if (
      navBar &&
      !navBar.outgoing?.deref()?.isConnected &&
      added.some((node) => node.matches?.(NAV_SURFACE) || node.querySelector?.(NAV_SURFACE))
    ) {
      finishTraverseBar();
    }
    if (!added.length && !removed.length) return;
    const batch = { added, removed };
    for (const fn of [...observerSubscribers]) {
      try {
        fn(batch);
      } catch {}
    }
  }

  function ensureRootObserver() {
    if (typeof MutationObserver !== 'function') return;
    rootObserver ||= new MutationObserver((records) => {
      // Child-list clients keep their native targets and pre-paint timing. Attribute
      // clients only receive their own filtered records in original delivery order.
      const children = records.every((record) => record.type === 'childList')
        ? records
        : records.filter((record) => record.type === 'childList');
      for (const [fn, attributes] of [...recordSubscribers]) {
        if (!recordSubscribers.has(fn)) continue;
        const matching =
          attributes.size && children !== records
            ? records.filter((record) => record.type === 'childList' || attributes.has(record.attributeName!))
            : children;
        if (matching.length) {
          try {
            fn(matching);
          } catch {}
        }
      }
      if (!observerSubscribers.size && !routeSubscribers.size) return;
      for (const record of children) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) {
            pendingAdded.add(node);
            pendingRemoved.delete(node);
          }
        }
        for (const node of record.removedNodes) {
          if (node.nodeType === 1) pendingRemoved.add(node);
        }
      }
      if (!pendingAdded.size && !pendingRemoved.size) return;
      flushFrame ||= raf(flushObserver);
      // A hidden tab runs no frames: waiting for one would keep every node removed meanwhile.
      if (document.hidden) hiddenFlush ||= setTimeout(flushObserver, 250);
    });
    const attributeFilter = [...new Set([...recordSubscribers.values()].flatMap((set) => [...set]))].sort();
    const key = attributeFilter.join(',');
    if (key === rootAttributeKey) return;
    rootAttributeKey = key;
    rootObserver.observe(document, {
      childList: true,
      subtree: true,
      ...(attributeFilter.length ? { attributes: true, attributeFilter } : {})
    });
  }

  function teardownRootObserverIfIdle() {
    if (observerSubscribers.size || routeSubscribers.size || recordSubscribers.size) {
      ensureRootObserver();
      return;
    }
    if (rootObserver) {
      rootObserver.disconnect();
      rootObserver = null;
      rootAttributeKey = null;
    }
    pendingAdded.clear();
    pendingRemoved.clear();
    if (flushFrame) (globalThis.cancelAnimationFrame || clearTimeout)(flushFrame);
    flushFrame = 0;
    clearTimeout(hiddenFlush);
    hiddenFlush = 0;
  }

  function subscribeObserver(fn: (batch: RTObserverBatch) => void): () => void {
    if (typeof fn !== 'function') return () => {};
    observerSubscribers.add(fn);
    ensureRootObserver();
    return () => {
      observerSubscribers.delete(fn);
      teardownRootObserverIfIdle();
    };
  }

  function subscribeRecords(
    fn: (records: MutationRecord[]) => void,
    attributeFilter: readonly string[] = []
  ): () => void {
    recordSubscribers.set(fn, new Set(attributeFilter));
    ensureRootObserver();
    return () => {
      recordSubscribers.delete(fn);
      teardownRootObserverIfIdle();
    };
  }

  function watchSelector(
    selector: string,
    { onAdd, onRemove, existing = true }: RTWatchSelectorOptions = {}
  ): () => void {
    if (typeof selector !== 'string' || !selector) return () => {};
    const seen = new WeakSet<Element>();
    const visitAdd = (el: Element) => {
      if (!el?.isConnected || seen.has(el)) return;
      seen.add(el);
      if (typeof onAdd === 'function') {
        try {
          onAdd(el);
        } catch {}
      }
    };
    const visitRemove = (el: Element) => {
      if (!seen.has(el)) return;
      seen.delete(el);
      if (typeof onRemove === 'function') {
        try {
          onRemove(el);
        } catch {}
      }
    };
    if (existing && document.querySelectorAll) {
      for (const el of document.querySelectorAll(selector)) visitAdd(el);
    }
    return subscribeObserver(({ added, removed }) => {
      if (onAdd) {
        for (const root of added) {
          if (root.matches?.(selector)) visitAdd(root);
          for (const el of root.querySelectorAll?.(selector) || []) visitAdd(el);
        }
      }
      if (onRemove) {
        for (const root of removed) {
          if (root.matches?.(selector)) visitRemove(root);
          for (const el of root.querySelectorAll?.(selector) || []) visitRemove(el);
        }
      }
    });
  }

  const observer = Object.freeze({
    subscribe: subscribeObserver,
    subscribeRecords,
    watchSelector
  });

  // Unified SPA route bus layered over Baseline Navigation API + popstate + reddit:route,
  // plus a native-style 2px orange top progress bar during Back/Forward (traverse) SPA swaps.
  const routeSubscribers = new Set<(detail: RTRouteDetail) => void>();
  let lastHref = location.href;
  let routeEventsBound = false;
  interface NavBar {
    element: HTMLElement;
    destination: string;
    awaiting: boolean;
    started: number;
    outgoing: WeakRef<Element> | null;
    finishTimer: number;
    capTimer: number;
  }
  let navBar: NavBar | null = null;
  const NAV_UNITS =
    'shreddit-comment-tree, shreddit-post, shreddit-profile-comment, [data-testid="search-sdui-post"], [data-testid="search-sdui-comment"]';
  const NAV_SURFACE = 'main, shreddit-feed, ' + NAV_UNITS;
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
    if (currentSettings && typeof currentSettings.backForwardLoadingBar === 'boolean') {
      return currentSettings.backForwardLoadingBar;
    }
    const sync = readSync();
    if (sync && typeof sync.backForwardLoadingBar === 'boolean') {
      return sync.backForwardLoadingBar;
    }
    return true;
  }

  function startTraverseBar(destination: string, awaiting = false) {
    if (!destination || !isTraverseBarEnabled() || !document.documentElement) return;
    if (navBar?.destination === destination) {
      if (!awaiting && navBar.awaiting) {
        clearTimeout(navBar.capTimer);
        navBar.awaiting = false;
        navBar.capTimer = setTimeout(finishTraverseBar, NAV_FAILSAFE_MS);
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
    navBar = {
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

  function clearTraverseBar() {
    if (!navBar) return;
    clearTimeout(navBar.finishTimer);
    clearTimeout(navBar.capTimer);
    navBar.element.remove();
    navBar = null;
  }

  function finishTraverseBar() {
    const bar = navBar;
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
    } else if (navBar && destination && destination !== navBar.destination) {
      clearTraverseBar();
    }
  };
  const onNavEvent = (event: RTNavigationEvent) => {
    const destination = pathAndSearch(location.href);
    if (event?.navigationType === 'traverse' && destination !== pathAndSearch(event.from?.url || lastHref)) {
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
      navBar?.destination === pathAndSearch(location.href)
    )
      finishTraverseBar();
    const key = pathAndSearch(location.href);
    if (key === settledFor && location.href === lastHref) return;
    settledFor = key;
    notifyRoute({ force: true, navType: 'settled' });
  };
  const onNavError = () => {
    navPushAt = 0;
    clearTraverseBar();
  };
  const onPopState = () => {
    const destination = pathAndSearch(location.href);
    if (destination !== pathAndSearch(lastHref)) startTraverseBar(destination);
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

  function notifyRoute({ force = false, navType = '' } = {}) {
    const href = location.href;
    if (href === lastHref && !force) return;
    const prevHref = lastHref;
    lastHref = href;
    const detail = {
      href,
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      prevHref,
      navType
    };
    for (const fn of [...routeSubscribers]) {
      try {
        fn(detail);
      } catch {}
    }
  }

  function bindRouteEvents() {
    if (routeEventsBound) return;
    routeEventsBound = true;
    lastHref = location.href;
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
    if (routeSubscribers.size || !routeEventsBound) return;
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
    if (!routeSubscribers.size) lastHref = location.href;
    routeSubscribers.add(fn);
    bindRouteEvents();
    ensureRootObserver();
    return () => {
      routeSubscribers.delete(fn);
      unbindRouteEventsIfIdle();
    };
  }

  const routes = Object.freeze({
    subscribe: subscribeRoutes
  });

  // Toggleable adoptedStyleSheets with automatic <style> element fallback.
  type SheetEntry = { type: 'sheet'; node: CSSStyleSheet } | { type: 'style'; node: HTMLStyleElement };
  const docSheets = new WeakMap<Document, Map<string, SheetEntry>>();

  function adoptStyles(
    doc: Document | null | undefined,
    id: string,
    cssText: string | null | undefined
  ): CSSStyleSheet | HTMLStyleElement | null {
    const targetDoc = doc || document;
    if (!targetDoc || !id) return null;
    let map = docSheets.get(targetDoc);
    if (!map) {
      map = new Map();
      docSheets.set(targetDoc, map);
    }
    const existing = map.get(id);
    const empty = typeof cssText !== 'string' || !cssText.trim();

    if (empty) {
      if (!existing) return null;
      if (existing.type === 'sheet' && Array.isArray(targetDoc.adoptedStyleSheets)) {
        targetDoc.adoptedStyleSheets = targetDoc.adoptedStyleSheets.filter((s) => s !== existing.node);
      } else if (existing.type === 'style') {
        existing.node.remove();
      }
      map.delete(id);
      return null;
    }

    if (existing) {
      if (existing.type === 'sheet') {
        existing.node.replaceSync(cssText);
        if (
          Array.isArray(targetDoc.adoptedStyleSheets) &&
          !targetDoc.adoptedStyleSheets.includes(existing.node)
        ) {
          targetDoc.adoptedStyleSheets = [...targetDoc.adoptedStyleSheets, existing.node];
        }
        return existing.node;
      }
      existing.node.textContent = cssText;
      return existing.node;
    }

    try {
      if (
        typeof CSSStyleSheet === 'function' &&
        Array.isArray(targetDoc.adoptedStyleSheets) &&
        typeof CSSStyleSheet.prototype?.replaceSync === 'function'
      ) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        targetDoc.adoptedStyleSheets = [...targetDoc.adoptedStyleSheets, sheet];
        map.set(id, { type: 'sheet', node: sheet });
        return sheet;
      }
    } catch {}

    const style = targetDoc.createElement('style');
    style.setAttribute('data-rt-sheet', String(id));
    style.textContent = cssText;
    (targetDoc.head || targetDoc.documentElement || targetDoc).append(style);
    map.set(id, { type: 'style', node: style });
    return style;
  }

  globalThis.RTCore = Object.freeze({
    BOOT_KEY,
    settings,
    observer,
    routes,
    adoptStyles,
    account: globalThis.RTRuntime.account,
    parseElement: globalThis.RTRuntime.parseElement
  });
})();
