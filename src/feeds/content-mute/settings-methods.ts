import { adoptCss } from '../../core/adopt-css';
import type { Controller } from './controller';
import { env } from './env';
import { STYLE_ID, normalizeSettings } from './settings';

export const settingsMethods = {
  // The rules are read once, when muting is on or the manager opens; a page with muting off never asks for them.
  loadStore(this: Controller, fresh = false) {
    if (this.storeLoaded && !fresh) return Promise.resolve(true);
    if (fresh) this.storePromise = null;
    return (this.storePromise ||= Promise.resolve()
      .then(() => this.readStoreFn())
      .catch(() => null)
      .then((store) => {
        this.storePromise = null;
        if (this.dead || !store) return false;
        this.setStore(store, { scan: true });
        return true;
      }));
  },

  setStore(this: Controller, rawStore: unknown, { scan = true }: { scan?: boolean } = {}) {
    if (this.dead) return;
    this.store = env.Model.normalizeStore(rawStore, { pruneExpired: true, now: Date.now() });
    this.storeLoaded = true;
    this.compileStore();
    if (scan && this.settings.contentMuting) {
      this.applyAll();
    }
  },

  compileStore(this: Controller) {
    this.compiled = env.Model.compileRules(this.store, Date.now());
    this.nextExpiry = this.store.rules.reduce(
      (soonest, r) => (r.expiresAt > 0 && (!soonest || r.expiresAt < soonest) ? r.expiresAt : soonest),
      0
    );
  },

  watchDom(this: Controller, enabled: boolean) {
    if (this.watchingDom === enabled) return;
    this.watchingDom = enabled;
    const { doc, win } = this;
    if (!enabled) {
      for (const unsubscribe of this.unsubs.splice(0)) unsubscribe();
      this.mo?.disconnect();
      win.removeEventListener('popstate', this.onRouteChange);
      doc.removeEventListener('reddit:route', this.onRouteChange);
      doc.removeEventListener('toggle', this.onDetailsToggle, true);
      doc.removeEventListener('pointerdown', this.onPointerDownMenu, true);
      doc.removeEventListener('visibilitychange', this.onVisible);
      win.removeEventListener('pageshow', this.onPageShow);
      return;
    }
    doc.addEventListener('toggle', this.onDetailsToggle, true);
    doc.addEventListener('pointerdown', this.onPointerDownMenu, true);
    doc.addEventListener('visibilitychange', this.onVisible);
    win.addEventListener('pageshow', this.onPageShow);
    if (globalThis.RTCore?.routes && doc === document) {
      this.unsubs.push(globalThis.RTCore.routes.subscribe(this.onRouteChange));
    } else {
      win.addEventListener('popstate', this.onRouteChange);
      doc.addEventListener('reddit:route', this.onRouteChange);
    }

    if (this.observe) {
      if (globalThis.RTCore?.observer && doc === document) {
        this.unsubs.push(
          globalThis.RTCore.observer.subscribe(({ added, removed }) => this.onMutations(added, removed))
        );
      } else if (typeof win.MutationObserver === 'function') {
        this.mo ||= new win.MutationObserver((records) => {
          const added: Element[] = [],
            removed: Element[] = [];
          for (const r of records) {
            for (const n of r.addedNodes) if (n.nodeType === 1 && n.isConnected) added.push(n as Element);
            for (const n of r.removedNodes) if (n.nodeType === 1) removed.push(n as Element);
          }
          if (added.length || removed.length) this.onMutations(added, removed);
          this.notePageArrival(records);
        });
        this.mo.observe(doc.documentElement || doc, { childList: true, subtree: true });
      }
    }
  },

  syncStyles(this: Controller, active: boolean) {
    const on = Boolean(active);
    const css = this.win?.RTContentMuteStyles || globalThis.RTContentMuteStyles || '';
    if (on && !css) return;
    if (this.stylesAdopted === on) return;
    this.stylesAdopted = on;
    adoptCss(this.doc, STYLE_ID, on ? css : '');
  },

  configure(this: Controller, raw?: Partial<RTSettings> | Record<string, unknown> | null) {
    if (this.dead) return this.settings;
    const prev = this.settings;
    const next = normalizeSettings(raw || {});
    this.settings = next;
    this.watchDom(next.contentMuting);

    this.watchSelection(next.contentMuting && next.muteSelection && this.touchOnly());

    if (!next.contentMuting) {
      if (prev.contentMuting) this.teardownAll();
      if (!this.manager?.dialog?.isConnected) this.syncStyles(false);
      return next;
    }

    this.syncStyles(true);
    if (!this.storeLoaded) this.loadStore();
    this.applyAll();
    return next;
  },

  touchOnly(this: Controller) {
    return Boolean(this.win.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches);
  }
};
