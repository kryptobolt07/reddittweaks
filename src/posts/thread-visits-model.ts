/* Pure model for Unified New Comment Counter & Unread Comment Highlights.
   Zero network requests; per-account isolated ledger with TTL pruning and theme-calibrated CSS. */
(() => {
  'use strict';
  if (globalThis.RTThreadVisitsModel) return;

  const STORAGE_PREFIX = 'rt-thread-visits-v1:';
  const MAX_ENTRIES_PER_OWNER = 2000;
  const DEFAULT_VISITS_PER_POST = 5;
  const MAX_VISITS_PER_POST = 15;
  const UNLIMITED_RETENTION = -1;
  const RETENTION_DAYS = Object.freeze([7, 30, 90, UNLIMITED_RETENTION]);
  const DAY_MS = 24 * 60 * 60 * 1000;

  const RELATIVE_PRESETS = Object.freeze([
    Object.freeze({ id: '15m', label: 'Last 15 minutes', ms: 15 * 60 * 1000 }),
    Object.freeze({ id: '1h', label: 'Last 1 hour', ms: 60 * 60 * 1000 }),
    Object.freeze({ id: '6h', label: 'Last 6 hours', ms: 6 * 60 * 60 * 1000 }),
    Object.freeze({ id: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 })
  ]);

  // Calibrated to Shreddit's own low-saturation highlight surfaces in light & dark themes
  const THEMES: Readonly<Record<string, RTThreadVisitTheme>> = Object.freeze({
    gold: Object.freeze({
      lightBg: 'rgba(217, 155, 0, 0.08)',
      lightBorder: 'rgba(196, 136, 0, 0.58)',
      lightBadgeBg: 'rgba(196, 136, 0, 0.12)',
      lightBadgeText: '#855a00',
      darkBg: 'rgba(245, 193, 108, 0.10)',
      darkBorder: 'rgba(245, 193, 108, 0.62)',
      darkBadgeBg: 'rgba(245, 193, 108, 0.16)',
      darkBadgeText: '#f5cf84'
    }),
    amber: Object.freeze({
      lightBg: 'rgba(255, 69, 0, 0.06)',
      lightBorder: 'rgba(217, 57, 0, 0.58)',
      lightBadgeBg: 'rgba(217, 57, 0, 0.11)',
      lightBadgeText: '#b83200',
      darkBg: 'rgba(255, 107, 53, 0.10)',
      darkBorder: 'rgba(255, 107, 53, 0.65)',
      darkBadgeBg: 'rgba(255, 107, 53, 0.17)',
      darkBadgeText: '#ff9a73'
    }),
    blue: Object.freeze({
      lightBg: 'rgba(0, 121, 211, 0.065)',
      lightBorder: 'rgba(0, 121, 211, 0.58)',
      lightBadgeBg: 'rgba(0, 121, 211, 0.11)',
      lightBadgeText: '#005fa3',
      darkBg: 'rgba(79, 188, 255, 0.10)',
      darkBorder: 'rgba(79, 188, 255, 0.62)',
      darkBadgeBg: 'rgba(79, 188, 255, 0.16)',
      darkBadgeText: '#8fd3ff'
    }),
    teal: Object.freeze({
      lightBg: 'rgba(13, 148, 136, 0.065)',
      lightBorder: 'rgba(13, 148, 136, 0.58)',
      lightBadgeBg: 'rgba(13, 148, 136, 0.11)',
      lightBadgeText: '#0f766e',
      darkBg: 'rgba(45, 212, 191, 0.10)',
      darkBorder: 'rgba(45, 212, 191, 0.62)',
      darkBadgeBg: 'rgba(45, 212, 191, 0.16)',
      darkBadgeText: '#81e6d9'
    })
  });

  const POST_ID_RE = /^(?:t3_)?([a-z0-9]{1,10})$/i;
  const POST_PATH_RE = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i;
  const OWNER_RE = /^t2_[a-z0-9]{1,13}$/i;

  function normalizePostId(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const m = POST_ID_RE.exec(raw.trim());
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function postIdFromPath(pathname: unknown): string {
    if (typeof pathname !== 'string') return '';
    const m = POST_PATH_RE.exec(pathname);
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function normalizeOwner(raw: unknown): string {
    if (typeof raw !== 'string') return 'anon';
    const trimmed = raw.trim().toLowerCase();
    return OWNER_RE.test(trimmed) ? trimmed : 'anon';
  }

  function storageKeyForOwner(owner: unknown): string {
    return STORAGE_PREFIX + normalizeOwner(owner);
  }

  function normalizeRetentionDays(value: unknown): number {
    const num = Number(value);
    return RETENTION_DAYS.includes(num) ? num : 30;
  }

  function retentionCutoff(value: unknown, now = Date.now()): number {
    const days = normalizeRetentionDays(value);
    return days === UNLIMITED_RETENTION ? 0 : now - days * DAY_MS;
  }

  function normalizeVisitLimit(value: unknown): number {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= MAX_VISITS_PER_POST
      ? number
      : DEFAULT_VISITS_PER_POST;
  }

  function validTimestamp(ms: unknown): number {
    const n = Number(ms);
    return Number.isFinite(n) && n > 946684800000 && n < 32503680000000 ? Math.floor(n) : 0;
  }

  function validCount(value: unknown): number | null {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.min(1e9, Math.floor(n)) : null;
  }

  function normalizeEntry(
    raw: RTThreadVisitEntryRaw | null | undefined,
    { visitLimit = MAX_VISITS_PER_POST, oldest = 0 }: { visitLimit?: number; oldest?: number } = {}
  ): RTThreadVisitEntry | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const count = validCount(raw.count);
    // Older builds wrote a fresh lastVisit during rapid revisits but left
    // their visit list unchanged. Recover that timestamp before truncating.
    const rawVisits = Array.isArray(raw.visits) ? raw.visits : [];
    const visits = [
      ...new Set([...rawVisits, raw.lastVisit].map(validTimestamp).filter((ts) => ts && ts >= oldest))
    ]
      .sort((a, b) => a - b)
      .slice(-normalizeVisitLimit(visitLimit));
    if (!visits.length) return null;
    return { count: count ?? 0, visits, lastVisit: visits.at(-1)! };
  }

  function normalizeLedger(
    raw: RTThreadVisitLedgerRaw | null | undefined,
    {
      now = Date.now(),
      retentionDays = 30,
      visitLimit = MAX_VISITS_PER_POST
    }: { now?: number; retentionDays?: number; visitLimit?: number } = {}
  ): RTThreadVisitLedger {
    const source =
      raw?.posts && typeof raw.posts === 'object' && !Array.isArray(raw.posts)
        ? raw.posts
        : raw && typeof raw === 'object' && !Array.isArray(raw) && !raw.schema
          ? raw
          : {};
    const cutoff = retentionCutoff(retentionDays, now);
    const pairs: [string, RTThreadVisitEntry][] = [];
    for (const [k, v] of Object.entries(source)) {
      const id = normalizePostId(k);
      if (!id) continue;
      const entry = normalizeEntry(v, { visitLimit, oldest: cutoff });
      if (!entry || entry.lastVisit < cutoff) continue;
      pairs.push([id, entry]);
    }
    if (pairs.length > MAX_ENTRIES_PER_OWNER) {
      pairs.sort((a, b) => b[1].lastVisit - a[1].lastVisit);
      pairs.length = MAX_ENTRIES_PER_OWNER;
    }
    const posts: Record<string, RTThreadVisitEntry> = Object.create(null);
    for (const [id, entry] of pairs) posts[id] = entry;
    return { schema: 1, posts };
  }

  function recordVisit(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    {
      count = null,
      now = Date.now(),
      retentionDays = 30,
      visitLimit = DEFAULT_VISITS_PER_POST,
      isPermalink = false
    }: RTThreadVisitChangeOptions & { count?: unknown; isPermalink?: boolean } = {}
  ): RTThreadVisitResult {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays, visitLimit });
    if (!id) {
      return {
        ledger: clean,
        entry: null,
        previousVisit: 0,
        previousCount: null,
        previousVisits: [],
        changed: false
      };
    }
    const existing = clean.posts[id] || null;
    const parsedCount = validCount(count);
    const previousVisits = existing ? [...existing.visits] : [];
    const previousCount = existing ? existing.count : null;

    const previousVisit = existing?.lastVisit || 0;

    // Never clobber a known count with 0/missing on permalink views or unhydrated cards.
    let nextCount: number;
    if (parsedCount == null) {
      nextCount = existing ? existing.count : 0;
    } else if (isPermalink && parsedCount === 0 && existing && existing.count > 0) {
      nextCount = existing.count;
    } else {
      nextCount = parsedCount;
    }

    const entry = normalizeEntry({ count: nextCount, visits: previousVisits, lastVisit: ts }, { visitLimit });
    clean.posts[id] = entry!;

    // Enforce cap after insertion.
    const keys = Object.keys(clean.posts);
    if (keys.length > MAX_ENTRIES_PER_OWNER) {
      const sorted = keys.sort((a, b) => clean.posts[a].lastVisit - clean.posts[b].lastVisit);
      for (let i = 0; i < sorted.length - MAX_ENTRIES_PER_OWNER; i++) {
        delete clean.posts[sorted[i]];
      }
    }

    return {
      ledger: clean,
      entry,
      previousVisit,
      previousCount,
      previousVisits,
      changed: true
    };
  }

  function markReadNow(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    {
      count = null,
      now = Date.now(),
      retentionDays = 30,
      visitLimit = DEFAULT_VISITS_PER_POST
    }: RTThreadVisitChangeOptions & { count?: unknown } = {}
  ): RTThreadVisitWriteResult {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays, visitLimit });
    if (!id) return { ledger: clean, entry: null, changed: false };
    const existing = clean.posts[id] || null;
    const parsedCount = validCount(count);
    const nextCount = parsedCount != null ? parsedCount : existing ? existing.count : 0;
    const prevVisits = existing ? existing.visits.slice(0, -1) : [];
    const entry = {
      count: nextCount,
      visits: [...prevVisits, ts].slice(-normalizeVisitLimit(visitLimit)),
      lastVisit: ts
    };
    clean.posts[id] = entry;
    return { ledger: clean, entry, changed: true };
  }

  function creditSelfReply(
    ledger: RTThreadVisitLedgerRaw | null | undefined,
    rawPostId: unknown,
    {
      delta = 1,
      currentCount = null,
      now = Date.now(),
      retentionDays = 30,
      visitLimit = DEFAULT_VISITS_PER_POST
    }: RTThreadVisitChangeOptions & { delta?: unknown; currentCount?: unknown } = {}
  ): RTThreadVisitWriteResult {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays, visitLimit });
    if (!id) return { ledger: clean, entry: null, changed: false };
    const existing = clean.posts[id];
    const step =
      Number.isFinite(Number(delta)) && Number(delta) > 0 ? Math.min(20, Math.floor(Number(delta))) : 1;
    const parsedCount = validCount(currentCount);
    const baseCount = existing ? existing.count : 0;
    const nextCount = parsedCount != null ? Math.max(baseCount + step, parsedCount) : baseCount + step;
    const entry = {
      count: nextCount,
      visits: existing ? [...existing.visits] : [ts],
      lastVisit: existing?.lastVisit || ts
    };
    clean.posts[id] = entry;
    return { ledger: clean, entry, changed: true };
  }

  function computeNewCount(entry: RTThreadVisitEntryRaw | null | undefined, currentCount: unknown): number {
    if (!entry || typeof entry !== 'object') return 0;
    const saved = validCount(entry.count);
    const live = validCount(currentCount);
    if (saved == null || live == null) return 0;
    return live > saved ? live - saved : 0;
  }

  function parseCreatedMs(raw: unknown): number {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw < 1e12 ? Math.floor(raw * 1000) : Math.floor(raw);
    }
    if (typeof raw !== 'string' || !raw.trim()) return 0;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  function isCommentUnread(
    commentCreatedMs: number,
    cutoffMs: number,
    {
      author = '',
      selfUsername = '',
      skipOwn = true
    }: { author?: string; selfUsername?: string; skipOwn?: boolean } = {}
  ): boolean {
    if (!Number.isFinite(cutoffMs) || cutoffMs <= 0) return false;
    if (!Number.isFinite(commentCreatedMs) || commentCreatedMs <= 0) return false;
    if (commentCreatedMs <= cutoffMs) return false;
    if (
      skipOwn &&
      author &&
      selfUsername &&
      author.trim().toLowerCase() === selfUsername.trim().toLowerCase()
    ) {
      return false;
    }
    return true;
  }

  function formatRelativeDuration(targetMs: unknown, now = Date.now()): string {
    const diff = Math.max(0, Math.floor((now - Number(targetMs || 0)) / 1000));
    if (diff < 60) return 'Just now';
    const mins = Math.floor(diff / 60);
    if (mins < 60) return mins === 1 ? '1 minute ago' : `${mins} minutes ago`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) {
      const hPart = hours === 1 ? '1 hour' : `${hours} hours`;
      const mPart = remMins ? `, ${remMins === 1 ? '1 minute' : `${remMins} minutes`}` : '';
      return `${hPart}${mPart} ago`;
    }
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    if (days < 30) {
      const dPart = days === 1 ? '1 day' : `${days} days`;
      const hPart = remHours ? `, ${remHours === 1 ? '1 hour' : `${remHours} hours`}` : '';
      return `${dPart}${hPart} ago`;
    }
    const months = Math.floor(days / 30);
    return months === 1 ? '1 month ago' : `${months} months ago`;
  }

  function formatShortDuration(targetMs: unknown, now = Date.now()): string {
    const diff = Math.max(0, Math.floor((now - Number(targetMs || 0)) / 1000));
    if (diff < 60) return 'just now';
    const mins = Math.floor(diff / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    return `${months}mo ago`;
  }

  function buildHighlightCss(themeName = 'gold', unvisitedThemeName = 'match'): string {
    const t = Object.hasOwn(THEMES, themeName) ? THEMES[themeName] : THEMES.gold;
    const u =
      unvisitedThemeName && unvisitedThemeName !== 'match' && Object.hasOwn(THEMES, unvisitedThemeName)
        ? THEMES[unvisitedThemeName]
        : t;
    return [
      `:root{--rt-unread-bg:${t.lightBg};--rt-unread-border:${t.lightBorder};--rt-unread-badge-bg:${t.lightBadgeBg};--rt-unread-chip-bg:color-mix(in srgb,${t.lightBorder} 30%,var(--color-neutral-background,#fff));--rt-unread-badge-text:${t.lightBadgeText};--rt-unvisited-bg:${u.lightBg};--rt-unvisited-border:${u.lightBorder};}`,
      `:root.theme-dark,html[class*="theme-dark"],html[data-theme="dark"],body.theme-dark{--rt-unread-bg:${t.darkBg};--rt-unread-border:${t.darkBorder};--rt-unread-badge-bg:${t.darkBadgeBg};--rt-unread-chip-bg:color-mix(in srgb,${t.darkBorder} 30%,var(--color-neutral-background,#0e1113));--rt-unread-badge-text:${t.darkBadgeText};--rt-unvisited-bg:${u.darkBg};--rt-unvisited-border:${u.darkBorder};}`,
      `@media (prefers-color-scheme:dark){:root:not(.theme-light):not(.theme-beta){--rt-unread-bg:${t.darkBg};--rt-unread-border:${t.darkBorder};--rt-unread-badge-bg:${t.darkBadgeBg};--rt-unread-chip-bg:color-mix(in srgb,${t.darkBorder} 30%,var(--color-neutral-background,#0e1113));--rt-unread-badge-text:${t.darkBadgeText};--rt-unvisited-bg:${u.darkBg};--rt-unvisited-border:${u.darkBorder};}}`
    ].join('\n');
  }

  globalThis.RTThreadVisitsModel = Object.freeze({
    STORAGE_PREFIX,
    MAX_ENTRIES_PER_OWNER,
    DEFAULT_VISITS_PER_POST,
    MAX_VISITS_PER_POST,
    RETENTION_DAYS,
    UNLIMITED_RETENTION,
    RELATIVE_PRESETS,
    THEMES,
    normalizePostId,
    postIdFromPath,
    normalizeOwner,
    storageKeyForOwner,
    normalizeRetentionDays,
    retentionCutoff,
    normalizeVisitLimit,
    normalizeEntry,
    normalizeLedger,
    recordVisit,
    markReadNow,
    creditSelfReply,
    computeNewCount,
    parseCreatedMs,
    isCommentUnread,
    formatRelativeDuration,
    formatShortDuration,
    buildHighlightCss
  });
})();
