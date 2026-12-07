/* Smooth scrolling across Reddit (docs/smooth-feeds-sitewide-spec.md). A mounted unit more than two screens away gets content-visibility:hidden at its
   measured height ([data-rt-smooth][data-rt-skip] in post-discovery.css), so the page keeps its height and scroll
   position while the browser skips its layout and paint; it is drawn again before it comes back on screen.
   Profile feeds the extension manages keep the page-world feed bridge (shreddit-feed[data-rt-loading-owner]). */
(() => {
  'use strict';
  if (globalThis.RTSmoothScroll || window.top !== window) return;
  const UNITS = {
    feed: 'shreddit-feed article, shreddit-feed shreddit-ad-post',
    search: '[data-testid="sdui-post-unit"]',
    comments: 'shreddit-comment[depth="0"]'
  };
  // Lists the extension renders itself: profile search and discovery rows, archive cards (measured 2026-11-19: 100 profile
  // search results on a 6,735 px page were never smoothed). The bridge keeps the profile feeds it owns.
  const OWN =
    '[data-rt-ui="activity-item"], [data-rt-ui="archive-item"], [data-rt-ui="posts"] .rt-native-card, [data-rt-ui="archive-subreddit"] .rt-native-card';
  // Which page kind determines the selectors and comment-thread opt-in.
  const area = (path?: string): RTSurface => globalThis.RTPostModel.surfaceOf(path);
  const KEYS: Record<RTSurface, keyof RTSettings> = {
    home: 'smoothHome',
    subreddits: 'smoothSubreddits',
    profiles: 'smoothProfiles',
    search: 'smoothSearch',
    comments: 'smoothComments'
  };
  const enabled = (settings: Partial<RTSettings> | null | undefined, name: RTSurface): boolean =>
    settings?.smoothFeeds !== false &&
    (name === 'comments' ? settings?.[KEYS[name]] === true : settings?.[KEYS[name]] !== false);
  const selectorFor = (name: RTSurface) =>
    (name === 'comments' ? UNITS.comments : name === 'search' ? UNITS.search : UNITS.feed) + ', ' + OWN;

  class Smooth {
    declare doc: Document;
    declare settings: Partial<RTSettings> | null;
    declare dead: boolean;
    declare observed: Set<Element>;
    declare pending: Set<Element>;
    declare removed: Set<Element>;
    declare frame: number;
    declare currentArea: RTSurface | null;
    declare active: boolean;
    declare touch: boolean;
    declare io: IntersectionObserver | null;
    declare observe: boolean;
    declare useHub: boolean | RTCore['observer'] | undefined;
    declare mo: MutationObserver | null;
    declare ready: Promise<void>;
    declare stopRoute: (() => void) | null | undefined;
    declare stopWatching: (() => void) | null | undefined;
    declare onRoute: () => void;
    declare batchTimer: ReturnType<typeof setTimeout> | 0;
    constructor({ doc = document, readSettings, observe = true }: RTSmoothScrollOptions = {}) {
      this.doc = doc;
      this.settings = null;
      this.dead = false;
      this.observed = new Set();
      this.pending = new Set();
      this.removed = new Set();
      this.frame = 0;
      this.currentArea = null;
      this.active = false;
      // Touch screens do not skip anything. Measured on a phone-emulated Videos feed (2026-11-19, the user flicking, 45 s
      // each way): skipping left 8.8 % of frames at least half blank against 1.0 % without it. Throughput was 3.0 vs
      // 2.1 fps, with Reddit saturating the main thread either way. A flick outruns the redraw.
      // Re-tested with the other optimisations in place (2026-11-19, the user flicking): skipping on touch left 37.8 % of
      // moving frames at least half blank against 1.4 % without it.
      this.touch = Boolean(globalThis.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches);
      this.io =
        typeof IntersectionObserver === 'function' && !this.touch
          ? new IntersectionObserver((entries) => this.onIntersect(entries), {
              rootMargin: '200% 0px 200% 0px'
            })
          : null;
      this.observe = observe && Boolean(this.io);
      this.useHub = this.observe && doc === document && globalThis.RTCore?.observer;
      this.mo =
        this.observe && !this.useHub
          ? new MutationObserver((records) => {
              for (const record of records) {
                for (const node of record.addedNodes)
                  if (node.nodeType === 1) this.pending.add(node as Element);
                for (const node of record.removedNodes)
                  if (node.nodeType === 1) this.removed.add(node as Element);
              }
              if (this.pending.size || this.removed.size) this.schedule();
            })
          : null;
      this.onRoute = () => {
        if (area() !== this.currentArea || (!this.observe && this.io)) this.sync();
      };
      this.ready = (readSettings ? readSettings() : Promise.resolve({} as Partial<RTSettings>)).then(
        (s) => {
          this.configure(s);
        },
        () => {
          this.configure({});
        }
      );
    }
    configure(settings: Partial<RTSettings> | null) {
      if (this.dead) return;
      this.settings = settings || {};
      this.sync();
      if (this.settings.smoothFeeds === false) {
        this.stopRoute?.();
        this.stopRoute = null;
        return;
      }
      if (this.stopRoute) return;
      this.stopRoute = (this.doc === document && globalThis.RTCore?.routes?.subscribe(this.onRoute)) as
        | (() => void)
        | undefined;
      if (this.stopRoute) return;
      addEventListener('popstate', this.onRoute);
      this.doc.addEventListener('reddit:route', this.onRoute);
      this.stopRoute = () => {
        removeEventListener('popstate', this.onRoute);
        this.doc.removeEventListener('reddit:route', this.onRoute);
      };
    }
    sync() {
      if (!this.settings || this.dead) return;
      const name = area(),
        active = enabled(this.settings, name),
        changed = name !== this.currentArea;
      this.currentArea = name;
      // The page bridge uses measurement caches while the current area's Smooth scrolling option is enabled.
      this.doc.documentElement.toggleAttribute('data-rt-smooth-site', active);
      if (!this.io) return;
      if (changed || !active) {
        this.clearBatch();
        this.clear();
      } else for (const unit of this.observed) if (!unit.isConnected) this.unwatch(unit);
      this.active = active;
      if (!active) {
        this.mo?.disconnect();
        this.stopWatching?.();
        this.stopWatching = null;
        return;
      }
      if (this.useHub)
        this.stopWatching ||= (this.useHub as RTCore['observer']).subscribe(({ added, removed }) => {
          for (const node of added) this.pending.add(node);
          for (const node of removed) this.removed.add(node);
          this.flush();
        });
      this.mo?.observe(this.doc.documentElement, { childList: true, subtree: true });
      for (const unit of this.doc.querySelectorAll(selectorFor(name))) this.watch(unit);
    }
    schedule() {
      if (this.dead || this.frame || this.batchTimer) return;
      const flush = () => {
        this.clearHandles();
        this.flush();
      };
      if (typeof requestAnimationFrame === 'function' && !this.doc.hidden)
        this.frame = requestAnimationFrame(flush);
      // There may be no next frame if the tab becomes hidden after scheduling.
      this.batchTimer = setTimeout(flush, this.frame ? 150 : 16);
    }
    clearHandles() {
      if (this.frame) cancelAnimationFrame(this.frame);
      this.frame = 0;
      clearTimeout(this.batchTimer);
      this.batchTimer = 0;
    }
    clearBatch() {
      this.clearHandles();
      this.pending.clear();
      this.removed.clear();
    }
    flush() {
      if (this.dead || !this.active) return;
      // An already-offscreen removal may never deliver another intersection entry.
      for (const root of this.removed) {
        if (root.isConnected) continue;
        if (this.observed.has(root)) this.unwatch(root);
        for (const unit of root.querySelectorAll('[data-rt-smooth]'))
          if (this.observed.has(unit)) this.unwatch(unit);
      }
      this.removed.clear();
      const nodes = [...this.pending];
      this.pending.clear();
      const selector = selectorFor(this.currentArea!);
      for (const node of nodes) {
        if (!node.isConnected) continue;
        if (node.matches?.(selector)) this.watch(node);
        if (node.firstElementChild) for (const unit of node.querySelectorAll(selector)) this.watch(unit);
      }
    }
    watch(unit: Element) {
      if (this.observed.has(unit) || !this.io || unit.hasAttribute('data-rt-muted')) return;
      // The extension's own profile feeds are handled by its page-world bridge; its own UI is never touched.
      if (unit.closest('shreddit-feed[data-rt-loading-owner]')) return;
      const own = unit.matches(OWN);
      if (!own && unit.closest('[data-rt-ui]')) return;
      if (
        own &&
        unit.matches('.rt-native-card') &&
        unit.parentElement?.closest('[data-rt-ui="activity-item"],[data-rt-ui="archive-item"]')
      )
        return;
      this.observed.add(unit);
      unit.setAttribute('data-rt-smooth', '');
      this.io.observe(unit);
    }
    onIntersect(entries: IntersectionObserverEntry[]) {
      for (const entry of entries) {
        const unit = entry.target as HTMLElement,
          height = Math.round(entry.boundingClientRect?.height || 0);
        if (!this.observed.has(unit)) continue;
        if (!unit.isConnected) {
          this.unwatch(unit);
          continue;
        }
        if (entry.isIntersecting || unit.contains(this.doc.activeElement)) {
          if (unit.hasAttribute('data-rt-skip')) unit.removeAttribute('data-rt-skip');
          continue;
        }
        if (height > 0 && !unit.hasAttribute('data-rt-skip')) {
          unit.style.containIntrinsicSize = 'auto ' + height + 'px';
          unit.setAttribute('data-rt-skip', '');
        }
      }
    }
    reveal(unit: Element | null | undefined) {
      return reveal(unit);
    }
    unwatch(unit: Element) {
      this.observed.delete(unit);
      this.io?.unobserve(unit);
      unit.removeAttribute('data-rt-skip');
      unit.removeAttribute('data-rt-smooth');
      (unit as HTMLElement).style.removeProperty('contain-intrinsic-size');
    }
    clear() {
      for (const unit of this.observed) this.unwatch(unit);
      this.io?.takeRecords?.();
    }
    destroy() {
      this.dead = true;
      this.doc.documentElement.removeAttribute('data-rt-smooth-site');
      this.stopRoute?.();
      this.stopRoute = null;
      this.mo?.disconnect();
      this.stopWatching?.();
      this.stopWatching = null;
      this.clearBatch();
      this.clear();
      this.io?.disconnect();
    }
  }
  function reveal(unit: Element | null | undefined): boolean {
    const target = unit?.hasAttribute?.('data-rt-skip')
      ? unit
      : unit?.closest?.('[data-rt-smooth][data-rt-skip]');
    if (!target) return false;
    target.removeAttribute('data-rt-skip');
    return true;
  }
  globalThis.RTSmoothScroll = Object.freeze({ Smooth, area, enabled, reveal });
  if (!(globalThis as { __rtSmoothScrollTest?: boolean }).__rtSmoothScrollTest) {
    if (globalThis.RTCore?.settings) {
      const sync = globalThis.RTCore.settings.readSync();
      const smooth = new Smooth({
        readSettings: async () => (await globalThis.RTCore.settings.get()) || sync || {}
      });
      if (sync) smooth.configure(sync);
      globalThis.RTCore.settings.subscribe((s, meta) => {
        if (meta?.source === 'change' && s) smooth.configure(s);
      });
    } else if (globalThis.chrome?.runtime?.id) {
      const read = async () => {
        const r = await (globalThis.RTCore?.settings.getResponse() ||
          chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
        return r?.ok ? r.settings : {};
      };
      const smooth = new Smooth({ readSettings: read });
      chrome.runtime.onMessage.addListener((message, sender) => {
        if (
          message?.scope === 'rt-posts' &&
          message.action === 'settings-changed' &&
          sender?.id === chrome.runtime.id
        )
          smooth.configure(message.settings);
      });
    }
  }
})();
