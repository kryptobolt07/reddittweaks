import type { Controller } from './controller';
import { env } from './env';
import type { CommunityEntry } from './types';
import { collectPageCommunities } from './dom';

export const managerLifecycleMethods = {
  checkManagerFragment(this: Controller) {
    if (this.dead || this.win.location?.hash !== '#rt-mutes') return;
    try {
      this.win.history.replaceState(
        this.win.history.state,
        '',
        this.win.location.pathname + this.win.location.search
      );
    } catch {}
    this.openMuteManager();
  },

  async fetchCommunitySuggestions(
    this: Controller,
    query = '',
    signal?: AbortSignal
  ): Promise<CommunityEntry[]> {
    const base = collectPageCommunities(this.doc, this.win);
    const map = new Map<string, CommunityEntry>(base.map((e) => [e.key.toLowerCase(), e]));
    for (const r of this.store.rules || []) {
      if (r.kind === 'subreddit') {
        const k = r.pattern.toLowerCase();
        if (!map.has(k))
          map.set(k, {
            key: r.pattern,
            count: 0,
            icon: globalThis.RTCommunityIcons?.peek?.(r.pattern) || ''
          });
      }
      for (const sub of r.subreddits || []) {
        const k = sub.toLowerCase();
        if (!map.has(k))
          map.set(k, { key: sub, count: 0, icon: globalThis.RTCommunityIcons?.peek?.(sub) || '' });
      }
    }
    const cleanQ = String(query || '')
      .trim()
      .replace(/^\/?r\//i, '');
    type RaffleBridge = {
      bridgeRead?: (
        request: { action: string; query: string },
        options: { signal?: AbortSignal; timeout: number }
      ) => Promise<
        { entries?: { key?: string; icon?: string; count?: number | string }[] } | null | undefined
      >;
    };
    const bridgeRead =
      (this.win.RTRaffle as RaffleBridge | undefined)?.bridgeRead ||
      (globalThis.RTRaffle as RaffleBridge | undefined)?.bridgeRead;
    if (bridgeRead && (cleanQ.length >= 2 || cleanQ === '')) {
      try {
        const remote = await bridgeRead(
          { action: 'community-suggestions', query: cleanQ },
          { signal, timeout: 8000 }
        );
        for (const entry of remote?.entries || []) {
          const sub = env.Model.normalizeSubreddit(entry?.key);
          if (!sub) continue;
          const prev = map.get(sub);
          const icon = entry?.icon || prev?.icon || globalThis.RTCommunityIcons?.peek?.(sub) || '';
          map.set(sub, {
            key: entry.key || sub,
            count: Math.max(prev?.count || 0, Number(entry.count) || 0),
            matched: Boolean(cleanQ),
            icon
          });
        }
      } catch {}
    }
    return [...map.values()].sort(
      (a, b) =>
        Number(Boolean(b.matched)) - Number(Boolean(a.matched)) ||
        b.count - a.count ||
        a.key.localeCompare(b.key)
    );
  },

  closeManagerPopup(this: Controller, restoreFocus = true) {
    const m = this.manager;
    const p = m?.popup;
    if (!p) return;
    m.popup = null;
    clearTimeout(p.searchTimer);
    if (p.outside) this.doc.removeEventListener('pointerdown', p.outside, true);
    if (p.place) {
      this.win.removeEventListener('resize', p.place);
      this.win.removeEventListener('scroll', p.place, true);
    }
    if (p.onKey) p.el?.removeEventListener('keydown', p.onKey, true);
    p.button?.setAttribute('aria-expanded', 'false');
    if (p.sheet) {
      p.sheet.close();
      return;
    }
    p.el?.remove();
    if (restoreFocus && p.button?.isConnected) p.button.focus({ preventScroll: true });
  },

  closeMuteManager(this: Controller) {
    const m = this.manager;
    if (!m) return;
    this.closeManagerPopup(false);
    m.media?.removeEventListener?.('change', m.onMedia);
    m.controller?.abort?.();
    this.manager = null;
    try {
      m.dialog.close();
    } catch {}
    m.dialog.remove();
    if (!this.settings.contentMuting) this.syncStyles(false);
  }
};
