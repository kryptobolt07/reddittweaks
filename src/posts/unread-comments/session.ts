import { MAX_THREAD_UI_ENTRIES, RESUME_BACK_MS, RESUME_MS, RETRY_MS, THREAD_UI_KEY } from './constants';
import type { Controller } from './controller';
import { env } from './env';
import { isPermalinkPath, readCardCommentCount } from './helpers';
import type { UnreadCutoffMode, UnreadSession, UnreadUiState } from './types';

export const sessionMethods = {
  // --- In-Thread Unread Bar & Comment Highlighter ---

  findActivePostElement(this: Controller, postId: string): Element | null {
    if (!postId) return null;
    const usable = (el: Element | null | undefined) =>
      el?.isConnected && env.Model.normalizePostId(el.id) === postId && !el.closest('shreddit-feed');
    if (usable(this.postEl)) return this.postEl;
    // Crucial transition guard: ignore stale feed cards inside <shreddit-feed> during the ~636ms Feed->Post SPA swap!
    for (const el of this.doc.querySelectorAll(`shreddit-post[id="${postId}" i]`)) {
      if (usable(el)) return (this.postEl = el);
    }
    this.postEl = null;
    return null;
  },

  readStoredUiMap(this: Controller) {
    try {
      const raw = this.win.sessionStorage?.getItem?.(THREAD_UI_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  },

  loadThreadUiState(this: Controller, owner: string, postId: string): UnreadUiState | null {
    const key = `${owner}|${postId}`;
    const mem = this.threadUiState.get(key);
    if (mem) return mem;
    const all = this.readStoredUiMap();
    const rec = all[key];
    if (!rec || typeof rec !== 'object') return null;
    const validMode = ['visit', 'preset', 'off'].includes(rec.mode) ? rec.mode : '';
    if (!validMode) return null;
    const clean = {
      mode: validMode,
      presetId: typeof rec.presetId === 'string' ? rec.presetId : '',
      cutoffMs: Number.isFinite(Number(rec.cutoffMs)) && Number(rec.cutoffMs) > 0 ? Number(rec.cutoffMs) : 0,
      onlyNew: rec.onlyNew === true,
      manualCutoff: rec.manualCutoff === true || (rec.manualCutoff === undefined && rec.onlyNew === true),
      updatedAt: Number.isFinite(Number(rec.updatedAt)) ? Number(rec.updatedAt) : 0
    };
    this.threadUiState.set(key, clean);
    return clean;
  },

  saveThreadUiState(this: Controller, session: UnreadSession | null | undefined): void {
    if (!session?.postId || !session?.owner) return;
    const key = `${session.owner}|${session.postId}`;
    const rec = {
      mode: ['visit', 'preset', 'off'].includes(session.mode) ? session.mode : 'off',
      presetId: typeof session.presetId === 'string' ? session.presetId : '',
      cutoffMs:
        Number.isFinite(Number(session.cutoffMs)) && Number(session.cutoffMs) > 0
          ? Number(session.cutoffMs)
          : 0,
      onlyNew: session.onlyNew === true,
      manualCutoff: session.manualCutoff === true,
      updatedAt: Date.now()
    };
    this.threadUiState.set(key, rec);
    if (this.threadUiState.size > MAX_THREAD_UI_ENTRIES) {
      const oldestKey = this.threadUiState.keys().next().value;
      if (oldestKey) this.threadUiState.delete(oldestKey);
    }
    try {
      const all = this.readStoredUiMap();
      all[key] = rec;
      const keys = Object.keys(all);
      if (keys.length > MAX_THREAD_UI_ENTRIES) {
        keys.sort((a, b) => (all[a]?.updatedAt || 0) - (all[b]?.updatedAt || 0));
        for (let i = 0; i < keys.length - MAX_THREAD_UI_ENTRIES; i++) delete all[keys[i]];
      }
      this.win.sessionStorage?.setItem?.(THREAD_UI_KEY, JSON.stringify(all));
    } catch {}
  },

  clearThreadUiStates(this: Controller, owner?: string): void {
    for (const key of [...this.threadUiState.keys()])
      if (!owner || key.startsWith(owner + '|')) this.threadUiState.delete(key);
    try {
      if (!owner) {
        this.win.sessionStorage?.removeItem?.(THREAD_UI_KEY);
        return;
      }
      const all = this.readStoredUiMap();
      for (const key of Object.keys(all)) if (key.startsWith(owner + '|')) delete all[key];
      this.win.sessionStorage?.setItem?.(THREAD_UI_KEY, JSON.stringify(all));
    } catch {}
  },

  clearHydrationRetries(this: Controller): void {
    for (const t of this.hydrationTimers) clearTimeout(t);
    this.hydrationTimers.clear();
  },

  scheduleHydrationRetries(this: Controller): void {
    this.clearHydrationRetries();
    const myGen = this.routeGen;
    for (const delay of [200, 650, 1500, 3000]) {
      const t = this.win.setTimeout(() => {
        this.hydrationTimers.delete(t);
        if (this.dead || this.routeGen !== myGen || !this.settings.unreadComments || !this.activePostId)
          return;
        this.ensureThreadSession();
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
      }, delay);
      this.hydrationTimers.add(t);
    }
  },

  hydrateSavedSessionSync(this: Controller, owner: string, postId: string): void {
    if (this.session && this.session.postId === postId && this.session.owner === owner) return;
    const saved = this.loadThreadUiState(owner, postId);
    if (!saved?.manualCutoff && !saved?.onlyNew) return;
    const age = Date.now() - saved.updatedAt;
    if (age > (this.traversed ? RESUME_BACK_MS : RESUME_MS)) return;
    let mode: UnreadCutoffMode = 'off';
    let presetId = '';
    let cutoffMs = 0;
    let onlyNew = false;
    if (saved.mode === 'preset' && saved.presetId) {
      const preset = env.Model.RELATIVE_PRESETS.find((p) => p.id === saved.presetId);
      if (preset) {
        mode = 'preset';
        presetId = preset.id;
        // A window that ends now: an old one is measured again, a reload or Back keeps exactly what was shown.
        cutoffMs = saved.cutoffMs > 0 && age <= RESUME_MS ? saved.cutoffMs : Date.now() - preset.ms;
        onlyNew = saved.onlyNew;
      }
    } else if (saved.mode === 'visit' && saved.cutoffMs > 0) {
      mode = 'visit';
      cutoffMs = saved.cutoffMs;
      onlyNew = saved.onlyNew;
    } else if (saved.mode === 'off') {
      mode = 'off';
    } else {
      return;
    }
    const cached = this.entryCache.get(postId) || null;
    const cachedVisits = Array.isArray(cached?.visits) ? [...cached.visits] : [];
    this.session = {
      postId,
      owner,
      previousVisit: cached?.lastVisit || 0,
      previousCount: cached ? cached.count : null,
      previousVisits: cachedVisits,
      entry: cached,
      incognitoSkipped: false,
      mode,
      presetId,
      cutoffMs,
      onlyNew,
      manualCutoff: saved.manualCutoff
    };
    if (onlyNew && mode !== 'off' && cutoffMs > 0) {
      this.doc.documentElement?.setAttribute('data-rt-unread-only-new', 'true');
    }
  },

  ensureThreadSession(this: Controller): void {
    const postId = this.activePostId;
    if (!postId || this.dead || !this.settings.unreadComments || !this.settingsConfirmed) return;
    const owner = this.owner;
    // Restore saved cutoff + "New only" synchronously (0ms, before IPC) to prevent any unfiltered flash!
    this.hydrateSavedSessionSync(owner, postId);

    const visitKey = `${owner}|${postId}`;
    if (this.visitRequestedFor === visitKey || this.visitDisabled || Date.now() < this.retryAt) return;
    // A tab opened in the background, or a page loaded ahead of time, has not been visited until it is seen.
    if (this.doc.hidden || (this.doc as Document & { prerendering?: boolean }).prerendering) return;

    const postEl = this.findActivePostElement(postId);
    // Wait until the actual post page's <shreddit-post> (not a stale feed card) is mounted!
    if (!postEl) return;

    const count = readCardCommentCount(postEl);
    const permalink = isPermalinkPath(this.win.location?.pathname || '', this.win.location?.search || '');
    this.visitRequestedFor = visitKey;
    const myGen = this.routeGen;

    this.send({
      action: 'visit',
      owner,
      postId,
      count,
      isPermalink: permalink
    }).then((res) => {
      // Stale transition guard: if user already navigated away or disabled feature, discard!
      if (
        this.dead ||
        this.routeGen !== myGen ||
        !this.settings.unreadComments ||
        this.activePostId !== postId ||
        this.owner !== owner
      )
        return;
      if (res?.disabled) {
        this.visitRequestedFor = '';
        this.visitDisabled = true;
        this.visitRetryTimer = this.win.setTimeout(() => {
          this.visitRetryTimer = 0;
          this.visitDisabled = false;
          if (this.routeGen === myGen) this.scheduleScan();
        }, RETRY_MS);
        return;
      }
      if (!res?.ok) {
        if (this.visitRequestedFor === visitKey) this.visitRequestedFor = '';
        this.retryAt = Date.now() + RETRY_MS;
        return;
      }

      if (res.entry) this.rememberEntry(postId, res.entry);
      const previousVisit = Number(res.previousVisit || 0);
      const previousCount = res.previousCount != null ? Number(res.previousCount) : null;
      const previousVisits = Array.isArray(res.previousVisits)
        ? res.previousVisits.filter((v) => Number.isFinite(v) && v > 0)
        : [];

      // Deleted meanwhile (popup, Data): what this tab still remembered is no longer a visit.
      if (this.session?.mode === 'visit' && !previousVisits.length && !res.incognitoSkipped)
        this.session = null;

      if (this.session && this.session.postId === postId && this.session.owner === owner) {
        // The selected cutoff belongs to the tab. The menu comes from the ledger.
        if (this.session.mode === 'visit' && !this.session.manualCutoff && previousVisit > 0)
          this.session.cutoffMs = previousVisit;
        this.session.previousVisit = previousVisit;
        this.session.previousCount = previousCount;
        this.session.previousVisits = previousVisits;
        this.session.entry = res.entry || null;
        this.session.incognitoSkipped = res.incognitoSkipped === true;
        this.mountOrUpdateBar();
        this.applyThreadHighlights();
        return;
      }

      const defaultMode = this.settings.unreadDefaultMode || 'lastVisit';
      let mode: UnreadCutoffMode = 'off';
      let presetId = '';
      let cutoffMs = 0;

      if (defaultMode === 'off') {
        mode = 'off';
      } else if (previousVisit > 0) {
        mode = 'visit';
        cutoffMs = previousVisit;
      } else if (defaultMode !== 'lastVisit') {
        const preset = env.Model.RELATIVE_PRESETS.find((p) => p.id === defaultMode);
        if (preset) {
          mode = 'preset';
          presetId = preset.id;
          cutoffMs = Date.now() - preset.ms;
        }
      }

      this.session = {
        postId,
        owner,
        previousVisit,
        previousCount,
        previousVisits,
        entry: res.entry || null,
        incognitoSkipped: res.incognitoSkipped === true,
        mode,
        presetId,
        cutoffMs,
        onlyNew: false
      };
      this.mountOrUpdateBar();
      this.applyThreadHighlights();
    });
  },

  toggleOnlyNew(this: Controller, force?: boolean): void {
    if (!this.session) return;
    const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;
    if (!active) {
      this.session.onlyNew = false;
    } else {
      this.session.onlyNew = typeof force === 'boolean' ? force : !this.session.onlyNew;
    }
    this.saveThreadUiState(this.session);
    this.applyThreadHighlights();
  },

  onSelectCutoff(this: Controller, rawValue: string): void {
    if (!this.session) return;
    if (rawValue === 'off') {
      this.session.mode = 'off';
      this.session.presetId = '';
      this.session.cutoffMs = 0;
      this.session.onlyNew = false;
    } else if (rawValue.startsWith('visit:')) {
      const ts = Number(rawValue.slice(6));
      if (Number.isFinite(ts) && ts > 0) {
        this.session.mode = 'visit';
        this.session.presetId = '';
        this.session.cutoffMs = ts;
      }
    } else if (rawValue.startsWith('preset:')) {
      const id = rawValue.slice(7);
      const preset = env.Model.RELATIVE_PRESETS.find((p) => p.id === id);
      if (preset) {
        this.session.mode = 'preset';
        this.session.presetId = preset.id;
        this.session.cutoffMs = Date.now() - preset.ms;
      }
    }
    this.session.manualCutoff = rawValue !== 'visit:' + this.session.previousVisit;
    this.saveThreadUiState(this.session);
    this.mountOrUpdateBar();
    this.applyThreadHighlights();
  },

  async handleMarkRead(this: Controller): Promise<void> {
    if (!this.session || !this.activePostId) return;
    const postId = this.activePostId;
    const owner = this.owner;
    const postEl = this.findActivePostElement(postId);
    const count = postEl ? readCardCommentCount(postEl) : null;
    const myGen = this.routeGen;

    this.barParts!.markBtn.disabled = true;
    try {
      const res = await this.send({ action: 'mark-read', owner, postId, count });
      if (this.dead || this.routeGen !== myGen || !this.session || !res?.ok) return;
      if (res.entry) {
        this.rememberEntry(postId, res.entry);
        this.session.entry = res.entry;
        this.session.previousVisit = res.entry.lastVisit;
        this.session.previousCount = res.entry.count;
        this.session.previousVisits = [...res.entry.visits];
      }
      this.session.manualCutoff = true;
      this.session.mode = 'visit';
      this.session.presetId = '';
      this.session.cutoffMs = res.entry?.lastVisit || Date.now();
      this.session.onlyNew = false;
      this.saveThreadUiState(this.session);
      this.mountOrUpdateBar();
      this.applyThreadHighlights();
    } finally {
      if (this.barParts?.markBtn) this.barParts.markBtn.disabled = false;
    }
  }
};
