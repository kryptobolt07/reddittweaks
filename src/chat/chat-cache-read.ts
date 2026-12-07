/* Reddit chat startup (docs/chat-startup-spec.md), page world. Reddit's chat client feeds its saved conversations from
   IndexedDB 20 at a time and processes its live sync only after the last page: 51 pages and 6.4 s for 1,008 chats,
   measured live 2026-11-17. Its first page (the newest 20) stays as is; later pages are read 100 at a time, which
   finished the list 1.7 s sooner with no longer main-thread pauses (0.34 s vs 0.36 s). Data and order are Reddit's.
   When opt-in fasterChatSync is enabled, also tunes Reddit's own Matrix sync poll timeout (10 s vs 30 s) and keeps
   it warm across brief tab switches (60 s grace period) without starting a second sync loop. */
interface SavedSyncOptions {
  cursor?: string | number | null;
  limit?: number;
}

interface SyncOptions {
  pollTimeout?: number;
  force?: boolean;
  blockRestart?: boolean;
}

interface MatrixStore {
  getSavedSync?(options?: SavedSyncOptions): unknown;
}

interface CacheReadClient {
  store?: MatrixStore;
  startClient?(options?: SyncOptions, ...args: unknown[]): unknown;
}

interface CacheReadHost extends HTMLElement {
  syncTimeout?: number;
  client?: CacheReadClient;
  startSync?(...args: unknown[]): unknown;
  pauseSync?(options?: SyncOptions, ...args: unknown[]): unknown;
  disconnectedCallback?(...args: unknown[]): unknown;
}

type OwnershipContext = typeof globalThis & {
  RCSChatOwnership?: {
    beforeStart(client?: CacheReadClient): Promise<void> | null;
  };
};

declare var RCSChatCacheRead:
  | Readonly<{
      tune(client?: CacheReadClient): boolean;
      prepare(constructor?: CustomElementConstructor): void;
      setFasterSync(next: unknown): void;
      FAST_POLL_MS: number;
      PAUSE_GRACE_MS: number;
    }>
  | undefined;

(() => {
  'use strict';
  if (!globalThis.customElements?.define || globalThis.RCSChatCacheRead) return;
  const LATER_PAGE = 100,
    FAST_POLL_MS = 10000,
    PAUSE_GRACE_MS = 60000;
  let fasterSync = false;
  const pendingPauses = new Map<
      CacheReadHost,
      { timer: ReturnType<typeof setTimeout>; run: () => unknown }
    >(),
    originalTimeouts = new WeakMap<CacheReadHost, number>(),
    liveHosts = new Set<CacheReadHost>();
  function clearPause(host: CacheReadHost) {
    const entry = pendingPauses.get(host);
    if (!entry) return;
    clearTimeout(entry.timer);
    pendingPauses.delete(host);
  }
  function applyHostTimeout(host: CacheReadHost) {
    if (!host || typeof host.syncTimeout !== 'number') return;
    if (fasterSync) {
      if (!originalTimeouts.has(host)) originalTimeouts.set(host, host.syncTimeout);
      if (host.syncTimeout > FAST_POLL_MS)
        try {
          host.syncTimeout = FAST_POLL_MS;
        } catch {}
    } else if (originalTimeouts.has(host)) {
      const saved = originalTimeouts.get(host);
      originalTimeouts.delete(host);
      try {
        host.syncTimeout = saved!;
      } catch {}
    }
  }
  function setFasterSync(next: unknown) {
    const value = next === true;
    if (fasterSync === value) return;
    fasterSync = value;
    for (const host of [...liveHosts]) {
      if (!host.isConnected) {
        clearPause(host);
        liveHosts.delete(host);
        continue;
      }
      applyHostTimeout(host);
      if (!fasterSync) {
        const entry = pendingPauses.get(host);
        if (entry) {
          clearPause(host);
          if (globalThis.document?.hidden || globalThis.navigator?.onLine === false) entry.run();
        }
      }
    }
  }
  function tune(client?: CacheReadClient) {
    if (!client) return false;
    let tuned = false;
    const store = client.store;
    if (store && typeof store.getSavedSync === 'function' && !Object.hasOwn(store, '__rcsPaged')) {
      const read = store.getSavedSync;
      Object.defineProperty(store, '__rcsPaged', { value: true });
      store.getSavedSync = function (this: MatrixStore, options?: SavedSyncOptions) {
        // Only later pages (with a cursor) of a paged read are enlarged; the first page and full reads stay Reddit's.
        if (options?.cursor && Number(options.limit) > 0 && Number(options.limit) < LATER_PAGE)
          options = { ...options, limit: LATER_PAGE };
        return read.call(this, options);
      };
      tuned = true;
    }
    if (typeof client.startClient === 'function' && !Object.hasOwn(client, '__rcsSyncTuned')) {
      const startClient = client.startClient;
      Object.defineProperty(client, '__rcsSyncTuned', { value: true });
      client.startClient = function (this: CacheReadClient, options?: SyncOptions, ...rest: unknown[]) {
        if (fasterSync) {
          const next = options && typeof options === 'object' ? { ...options } : {};
          if (!Number.isFinite(next.pollTimeout) || next.pollTimeout! > FAST_POLL_MS)
            next.pollTimeout = FAST_POLL_MS;
          return startClient.call(this, next, ...rest);
        }
        return startClient.call(this, options, ...rest);
      };
      tuned = true;
    }
    return tuned;
  }
  function prepare(constructor?: CustomElementConstructor) {
    const proto = constructor?.prototype as CacheReadHost | undefined;
    if (!proto || typeof proto.startSync !== 'function' || Object.hasOwn(proto, '__rcsStartSync')) return;
    Object.defineProperty(proto, '__rcsStartSync', { value: true });
    const start = proto.startSync;
    proto.startSync = function (this: CacheReadHost, ...args: unknown[]) {
      clearPause(this);
      if (this.isConnected) liveHosts.add(this);
      try {
        applyHostTimeout(this);
        tune(this.client);
      } catch {
        /* Reddit's client changed: start it unchanged. */
      }
      // Another account than last time: its cache is emptied before Reddit reads it. The same account never waits.
      let clearing: Promise<void> | null = null;
      try {
        clearing = (globalThis as OwnershipContext).RCSChatOwnership?.beforeStart(this.client) || null;
      } catch {
        /* Start it unchanged. */
      }
      return clearing
        ? clearing.then(
            () => start.apply(this, args),
            () => start.apply(this, args)
          )
        : start.apply(this, args);
    };
    if (typeof proto.pauseSync === 'function' && !Object.hasOwn(proto, '__rcsPauseSync')) {
      Object.defineProperty(proto, '__rcsPauseSync', { value: true });
      const pause = proto.pauseSync;
      proto.pauseSync = function (this: CacheReadHost, options?: SyncOptions, ...rest: unknown[]) {
        clearPause(this);
        if (
          !fasterSync ||
          options?.force ||
          options?.blockRestart ||
          globalThis.navigator?.onLine === false ||
          !this.isConnected
        ) {
          return pause.call(this, options, ...rest);
        }
        // Keep Reddit's own sync alive across brief tab switches; still pause after 60 s so idle tabs sleep.
        liveHosts.add(this);
        const run = () => pause.call(this, options, ...rest);
        const timer = setTimeout(() => {
          pendingPauses.delete(this);
          if (globalThis.document?.hidden || globalThis.navigator?.onLine === false) run();
        }, PAUSE_GRACE_MS);
        pendingPauses.set(this, { timer, run });
        return Promise.resolve();
      };
    }
    if (!Object.hasOwn(proto, '__rcsPauseDisconnect')) {
      Object.defineProperty(proto, '__rcsPauseDisconnect', { value: true });
      const disconnected = proto.disconnectedCallback;
      proto.disconnectedCallback = function (this: CacheReadHost, ...args: unknown[]) {
        clearPause(this);
        liveHosts.delete(this);
        return disconnected?.apply(this, args);
      };
    }
  }
  const define = customElements.define;
  customElements.define = function (name, constructor, ...args) {
    try {
      if (name === 'rs-matrix-client') prepare(constructor);
    } catch {
      /* Never block Reddit's own registration. */
    }
    return define.call(this, name, constructor, ...args);
  };
  try {
    prepare(customElements.get('rs-matrix-client'));
  } catch {}
  document.addEventListener('rcs-chat-sync-settings', (event) => {
    setFasterSync((event as CustomEvent<unknown>)?.detail === true);
  });
  document.dispatchEvent(new CustomEvent('rcs-chat-sync-ready'));
  globalThis.RCSChatCacheRead = Object.freeze({ tune, prepare, setFasterSync, FAST_POLL_MS, PAUSE_GRACE_MS });
})();
