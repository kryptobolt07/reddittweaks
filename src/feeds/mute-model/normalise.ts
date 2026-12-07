import {
  DOMAIN_RE,
  KINDS,
  MATCH_MODES,
  MAX_ALLOWLIST_SUBS,
  MAX_PATTERN_LEN,
  MAX_RULES,
  MAX_SUBS_PER_RULE,
  MAX_UNLESS_LEN,
  SCOPES,
  SUB_RE,
  TARGETS,
  USER_RE
} from './constants';
import { validateSafeRegex } from './regex';

export function cleanStr(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value
        .replace(/\u0000/g, '')
        .trim()
        .slice(0, max)
    : '';
}

export function normalizeSubreddit(raw: unknown): string {
  const clean = cleanStr(raw, 40)
    .replace(/^\/?r\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  return SUB_RE.test(clean) ? clean : '';
}

export function normalizeSubList(list: unknown, max = MAX_SUBS_PER_RULE): string[] {
  const items = Array.isArray(list) ? list : typeof list === 'string' ? list.split(/[\s,+]+/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const sub = normalizeSubreddit(item);
    if (sub && !seen.has(sub)) {
      seen.add(sub);
      out.push(sub);
      if (out.length >= max) break;
    }
  }
  return out;
}

export function normalizeUsername(raw: unknown): string {
  const clean = cleanStr(raw, 30)
    .replace(/^\/?u\//i, '')
    .replace(/\/.*$/, '');
  return USER_RE.test(clean) ? clean.toLowerCase() : '';
}

export function normalizeDomain(raw: unknown): string {
  let clean = cleanStr(raw, 255).toLowerCase();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  clean = clean.replace(/^www\./, '').replace(/\/.*$/, '');
  return DOMAIN_RE.test(clean) ? clean : '';
}

export function makeRuleId(rawId: unknown, fallbackIndex = 0): string {
  const clean = cleanStr(rawId, 40).replace(/[^a-z0-9_-]/gi, '');
  if (clean) return clean;
  return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7) + '_' + fallbackIndex;
}

type RawRule = Record<string, unknown>;
export function normalizeRule(raw: unknown, fallbackIndex = 0): RTMuteRule | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const kind: RTMuteKind = KINDS.includes((raw as RawRule).kind as RTMuteKind)
    ? ((raw as RawRule).kind as RTMuteKind)
    : 'keyword';
  let pattern = cleanStr((raw as RawRule).pattern, MAX_PATTERN_LEN);
  if (!pattern) return null;

  let matchMode: RTMuteMatchMode = MATCH_MODES.includes((raw as RawRule).matchMode as RTMuteMatchMode)
    ? ((raw as RawRule).matchMode as RTMuteMatchMode)
    : kind === 'keyword'
      ? 'word'
      : 'contains';
  let caseSensitive = (raw as RawRule).caseSensitive === true;

  if (kind === 'user') {
    pattern = normalizeUsername(pattern);
    if (!pattern) return null;
    matchMode = 'contains';
    caseSensitive = false;
  } else if (kind === 'subreddit') {
    pattern = normalizeSubreddit(pattern);
    if (!pattern) return null;
    matchMode = 'contains';
    caseSensitive = false;
  } else if (kind === 'domain') {
    pattern = normalizeDomain(pattern);
    if (!pattern) return null;
    matchMode = 'contains';
    caseSensitive = false;
  } else if (matchMode === 'regex') {
    const check = validateSafeRegex(pattern);
    if (!check.ok) return null;
    pattern = check.source;
    if (check.inlineCaseInsensitive) caseSensitive = false;
  }

  let targets: RTMuteTarget[];
  if (kind === 'keyword') {
    const list: RTMuteTarget[] = Array.isArray((raw as RawRule).targets)
      ? ((raw as RawRule).targets as unknown[]).filter((t): t is RTMuteTarget =>
          TARGETS.includes(t as RTMuteTarget)
        )
      : [];
    targets = list.length ? [...new Set(list)] : ['title', 'comment'];
  } else if (kind === 'flair' || kind === 'domain') {
    targets = ['title'];
  } else {
    const list: RTMuteTarget[] = Array.isArray((raw as RawRule).targets)
      ? ((raw as RawRule).targets as unknown[]).filter(
          (t): t is RTMuteTarget => t === 'title' || t === 'comment'
        )
      : [];
    targets = list.length ? [...new Set(list)] : ['title', 'comment'];
  }

  const scope: RTMuteScope = SCOPES.includes((raw as RawRule).scope as RTMuteScope)
    ? ((raw as RawRule).scope as RTMuteScope)
    : 'everywhere';
  const subreddits = scope === 'everywhere' ? [] : normalizeSubList((raw as RawRule).subreddits);
  const effectiveScope = scope !== 'everywhere' && !subreddits.length ? 'everywhere' : scope;

  const expiresNum = Number((raw as RawRule).expiresAt);
  const expiresAt =
    Number.isFinite(expiresNum) && expiresNum > 0 && expiresNum < 32503680000000 ? Math.floor(expiresNum) : 0;
  const createdNum = Number((raw as RawRule).createdAt);
  const createdAt = Number.isFinite(createdNum) && createdNum > 0 ? Math.floor(createdNum) : 0;

  return {
    id: makeRuleId((raw as RawRule).id, fallbackIndex),
    kind,
    pattern,
    matchMode,
    caseSensitive,
    unless: kind === 'keyword' || kind === 'flair' ? cleanStr((raw as RawRule).unless, MAX_UNLESS_LEN) : '',
    targets,
    scope: effectiveScope,
    subreddits,
    enabled: (raw as RawRule).enabled !== false,
    expiresAt,
    createdAt
  };
}

type RawStore = { rules?: unknown; allowlistSubreddits?: unknown } | unknown[];
export function normalizeStore(
  raw: unknown,
  { pruneExpired = false, now = Date.now() }: { pruneExpired?: boolean; now?: number } = {}
): RTMuteStore {
  const sourceRules: unknown[] = Array.isArray((raw as { rules?: unknown } | null | undefined)?.rules)
    ? (raw as { rules: unknown[] }).rules
    : Array.isArray(raw)
      ? raw
      : [];
  const seenIds = new Set<string>();
  const rules: RTMuteRule[] = [];
  for (let i = 0; i < sourceRules.length && rules.length < MAX_RULES; i++) {
    const rule = normalizeRule(sourceRules[i], i);
    if (!rule) continue;
    if (pruneExpired && rule.expiresAt > 0 && rule.expiresAt <= now) continue;
    if (seenIds.has(rule.id)) rule.id = makeRuleId('', i);
    seenIds.add(rule.id);
    rules.push(rule);
  }
  const allowlistSubreddits = normalizeSubList(
    (raw as RawStore | null | undefined as { allowlistSubreddits?: unknown } | null | undefined)
      ?.allowlistSubreddits,
    MAX_ALLOWLIST_SUBS
  );
  return { schema: 1, rules, allowlistSubreddits };
}
