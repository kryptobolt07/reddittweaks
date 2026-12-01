/* Pure model for Unified New Comment Counter & Unread Comment Highlights.
   Zero network requests; per-account isolated ledger with TTL pruning and theme-calibrated CSS. */
(() => {
  'use strict';
  if (globalThis.RTThreadVisitsModel) return;

  const STORAGE_PREFIX = 'rt-thread-visits-v1:';
  const MAX_ENTRIES_PER_OWNER = 2000;
  const MAX_VISITS_PER_POST = 8;
  const VISIT_DEDUP_MS = 2 * 60 * 1000; // 2 minutes: reloads won't erase prior baseline
  const RETENTION_DAYS = Object.freeze([7, 30, 90]);
  const DAY_MS = 24 * 60 * 60 * 1000;

  const RELATIVE_PRESETS = Object.freeze([
    Object.freeze({ id: '15m', label: 'Last 15 minutes', ms: 15 * 60 * 1000 }),
    Object.freeze({ id: '1h', label: 'Last 1 hour', ms: 60 * 60 * 1000 }),
    Object.freeze({ id: '6h', label: 'Last 6 hours', ms: 6 * 60 * 60 * 1000 }),
    Object.freeze({ id: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 })
  ]);

  const THEMES = Object.freeze({
    gold: Object.freeze({
      lightBg: 'rgba(255, 226, 117, 0.28)',
      lightBorder: '#d49400',
      lightBadgeBg: 'rgba(212, 148, 0, 0.16)',
      lightBadgeText: '#8a5a00',
      darkBg: 'rgba(255, 200, 55, 0.12)',
      darkBorder: '#eab308',
      darkBadgeBg: 'rgba(234, 179, 8, 0.20)',
      darkBadgeText: '#fde047'
    }),
    amber: Object.freeze({
      lightBg: 'rgba(255, 138, 61, 0.16)',
      lightBorder: '#d9480f',
      lightBadgeBg: 'rgba(217, 72, 15, 0.14)',
      lightBadgeText: '#a63206',
      darkBg: 'rgba(255, 118, 56, 0.13)',
      darkBorder: '#ff6b2b',
      darkBadgeBg: 'rgba(255, 107, 43, 0.22)',
      darkBadgeText: '#ffad85'
    }),
    teal: Object.freeze({
      lightBg: 'rgba(20, 184, 166, 0.14)',
      lightBorder: '#0d9488',
      lightBadgeBg: 'rgba(13, 148, 136, 0.14)',
      lightBadgeText: '#0f766e',
      darkBg: 'rgba(45, 212, 191, 0.12)',
      darkBorder: '#2dd4bf',
      darkBadgeBg: 'rgba(45, 212, 191, 0.20)',
      darkBadgeText: '#99f6e4'
    }),
    blue: Object.freeze({
      lightBg: 'rgba(59, 130, 246, 0.13)',
      lightBorder: '#2563eb',
      lightBadgeBg: 'rgba(37, 99, 235, 0.14)',
      lightBadgeText: '#1d4ed8',
      darkBg: 'rgba(96, 165, 250, 0.13)',
      darkBorder: '#60a5fa',
      darkBadgeBg: 'rgba(96, 165, 250, 0.20)',
      darkBadgeText: '#bfdbfe'
    })
  });

  const POST_ID_RE = /^(?:t3_)?([a-z0-9]{1,10})$/i;
  const POST_PATH_RE = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i;
  const OWNER_RE = /^t2_[a-z0-9]{1,13}$/i;

  function normalizePostId(raw) {
    if (typeof raw !== 'string') return '';
    const m = POST_ID_RE.exec(raw.trim());
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function postIdFromPath(pathname) {
    if (typeof pathname !== 'string') return '';
    const m = POST_PATH_RE.exec(pathname);
    return m ? 't3_' + m[1].toLowerCase() : '';
  }

  function normalizeOwner(raw) {
    if (typeof raw !== 'string') return 'anon';
    const trimmed = raw.trim().toLowerCase();
    return OWNER_RE.test(trimmed) ? trimmed : 'anon';
  }

  function storageKeyForOwner(owner) {
    return STORAGE_PREFIX + normalizeOwner(owner);
  }

  function normalizeRetentionDays(value) {
    const num = Number(value);
    return RETENTION_DAYS.includes(num) ? num : 30;
  }

  function validTimestamp(ms) {
    const n = Number(ms);
    return Number.isFinite(n) && n > 946684800000 && n < 32503680000000 ? Math.floor(n) : 0;
  }

  function validCount(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.min(1e9, Math.floor(n)) : null;
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const count = validCount(raw.count);
    const visits = Array.isArray(raw.visits)
      ? [...new Set(raw.visits.map(validTimestamp).filter(Boolean))].sort((a, b) => a - b).slice(-MAX_VISITS_PER_POST)
      : [];
    const lastVisit = validTimestamp(raw.lastVisit) || (visits.length ? visits[visits.length - 1] : 0);
    if (!lastVisit) return null;
    if (!visits.length) visits.push(lastVisit);
    return {
      count: count == null ? 0 : count,
      visits,
      lastVisit: Math.max(lastVisit, visits[visits.length - 1])
    };
  }

  function normalizeLedger(raw, { now = Date.now(), retentionDays = 30 } = {}) {
    const source = raw?.posts && typeof raw.posts === 'object' && !Array.isArray(raw.posts)
      ? raw.posts
      : (raw && typeof raw === 'object' && !Array.isArray(raw) && !raw.schema ? raw : {});
    const maxAgeMs = normalizeRetentionDays(retentionDays) * DAY_MS;
    const cutoff = now - maxAgeMs;
    const pairs = [];
    for (const [k, v] of Object.entries(source)) {
      const id = normalizePostId(k);
      if (!id) continue;
      const entry = normalizeEntry(v);
      if (!entry || entry.lastVisit < cutoff) continue;
      pairs.push([id, entry]);
    }
    if (pairs.length > MAX_ENTRIES_PER_OWNER) {
      pairs.sort((a, b) => b[1].lastVisit - a[1].lastVisit);
      pairs.length = MAX_ENTRIES_PER_OWNER;
    }
    const posts = Object.create(null);
    for (const [id, entry] of pairs) posts[id] = entry;
    return { schema: 1, posts };
  }

  function recordVisit(ledger, rawPostId, { count = null, now = Date.now(), retentionDays = 30, isPermalink = false } = {}) {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays });
    if (!id) {
      return { ledger: clean, entry: null, previousVisit: 0, previousCount: null, previousVisits: [], changed: false };
    }
    const existing = clean.posts[id] || null;
    const parsedCount = validCount(count);
    const previousVisits = existing ? [...existing.visits] : [];
    const previousCount = existing ? existing.count : null;

    // Preserve previous baseline visit cleanly across rapid reloads (< 2 minutes).
    let previousVisit = 0;
    if (existing) {
      const latest = existing.visits[existing.visits.length - 1] || existing.lastVisit;
      if (ts - latest < VISIT_DEDUP_MS) {
        // Reload within dedup window: baseline stays the visit BEFORE this rapid reload (if any),
        // or the latest timestamp itself if this is the first revisit right after initial visit.
        previousVisit = existing.visits.length >= 2 ? existing.visits[existing.visits.length - 2] : latest;
      } else {
        previousVisit = latest;
      }
    }

    // Never clobber a known count with 0/missing on permalink views or unhydrated cards.
    let nextCount;
    if (parsedCount == null) {
      nextCount = existing ? existing.count : 0;
    } else if (isPermalink && parsedCount === 0 && existing && existing.count > 0) {
      nextCount = existing.count;
    } else {
      nextCount = parsedCount;
    }

    let nextVisits;
    if (!existing) {
      nextVisits = [ts];
    } else {
      const latest = existing.visits[existing.visits.length - 1] || existing.lastVisit;
      if (ts - latest < VISIT_DEDUP_MS) {
        nextVisits = [...existing.visits];
      } else {
        nextVisits = [...existing.visits, ts].slice(-MAX_VISITS_PER_POST);
      }
    }

    const entry = {
      count: nextCount,
      visits: nextVisits,
      lastVisit: ts
    };
    clean.posts[id] = entry;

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

  function markReadNow(ledger, rawPostId, { count = null, now = Date.now(), retentionDays = 30 } = {}) {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays });
    if (!id) return { ledger: clean, entry: null, changed: false };
    const existing = clean.posts[id] || null;
    const parsedCount = validCount(count);
    const nextCount = parsedCount != null ? parsedCount : (existing ? existing.count : 0);
    const prevVisits = existing ? existing.visits.filter(v => ts - v >= 1000) : [];
    const entry = {
      count: nextCount,
      visits: [...prevVisits, ts].slice(-MAX_VISITS_PER_POST),
      lastVisit: ts
    };
    clean.posts[id] = entry;
    return { ledger: clean, entry, changed: true };
  }

  function creditSelfReply(ledger, rawPostId, { delta = 1, currentCount = null, now = Date.now(), retentionDays = 30 } = {}) {
    const id = normalizePostId(rawPostId);
    const ts = validTimestamp(now) || Date.now();
    const clean = normalizeLedger(ledger, { now: ts, retentionDays });
    if (!id) return { ledger: clean, entry: null, changed: false };
    const existing = clean.posts[id];
    const step = Number.isFinite(Number(delta)) && Number(delta) > 0 ? Math.min(20, Math.floor(Number(delta))) : 1;
    const parsedCount = validCount(currentCount);
    const baseCount = existing ? existing.count : 0;
    const nextCount = parsedCount != null ? Math.max(baseCount + step, parsedCount) : baseCount + step;
    const entry = {
      count: nextCount,
      visits: existing ? [...existing.visits] : [ts],
      lastVisit: Math.max(existing?.lastVisit || 0, ts)
    };
    clean.posts[id] = entry;
    return { ledger: clean, entry, changed: true };
  }

  function computeNewCount(entry, currentCount) {
    if (!entry || typeof entry !== 'object') return 0;
    const saved = validCount(entry.count);
    const live = validCount(currentCount);
    if (saved == null || live == null) return 0;
    return live > saved ? live - saved : 0;
  }

  function parseCreatedMs(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return 0;
      return raw < 1e12 ? Math.floor(raw * 1000) : Math.floor(raw);
    }
    if (typeof raw !== 'string' || !raw.trim()) return 0;
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }

  function isCommentUnread(commentCreatedMs, cutoffMs, { author = '', selfUsername = '', skipOwn = true } = {}) {
    if (!Number.isFinite(cutoffMs) || cutoffMs <= 0) return false;
    if (!Number.isFinite(commentCreatedMs) || commentCreatedMs <= 0) return false;
    if (commentCreatedMs <= cutoffMs) return false;
    if (skipOwn && author && selfUsername && author.trim().toLowerCase() === selfUsername.trim().toLowerCase()) {
      return false;
    }
    return true;
  }

  function formatRelativeDuration(targetMs, now = Date.now()) {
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

  function buildHighlightCss(themeName = 'gold') {
    const t = Object.hasOwn(THEMES, themeName) ? THEMES[themeName] : THEMES.gold;
    return [
      `:root{--rt-unread-bg:${t.lightBg};--rt-unread-border:${t.lightBorder};--rt-unread-badge-bg:${t.lightBadgeBg};--rt-unread-badge-text:${t.lightBadgeText};}`,
      `:root.theme-dark,html[class*="theme-dark"],html[data-theme="dark"],body.theme-dark{--rt-unread-bg:${t.darkBg};--rt-unread-border:${t.darkBorder};--rt-unread-badge-bg:${t.darkBadgeBg};--rt-unread-badge-text:${t.darkBadgeText};}`,
      `@media (prefers-color-scheme:dark){:root:not(.theme-light):not(.theme-beta){--rt-unread-bg:${t.darkBg};--rt-unread-border:${t.darkBorder};--rt-unread-badge-bg:${t.darkBadgeBg};--rt-unread-badge-text:${t.darkBadgeText};}}`
    ].join('\n');
  }

  globalThis.RTThreadVisitsModel = Object.freeze({
    STORAGE_PREFIX,
    MAX_ENTRIES_PER_OWNER,
    MAX_VISITS_PER_POST,
    VISIT_DEDUP_MS,
    RETENTION_DAYS,
    RELATIVE_PRESETS,
    THEMES,
    normalizePostId,
    postIdFromPath,
    normalizeOwner,
    storageKeyForOwner,
    normalizeRetentionDays,
    normalizeEntry,
    normalizeLedger,
    recordVisit,
    markReadNow,
    creditSelfReply,
    computeNewCount,
    parseCreatedMs,
    isCommentUnread,
    formatRelativeDuration,
    buildHighlightCss
  });
})();
