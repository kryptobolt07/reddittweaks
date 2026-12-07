/* Pure model and ReDoS-safe matcher for local keyword & content muting
   (post titles, post bodies, comments, users, subreddits, domains, flairs, RES filteReddit import). */
import {
  EXPIRY_PRESETS,
  KINDS,
  MATCH_MODES,
  MAX_ALLOWLIST_SUBS,
  MAX_PATTERN_LEN,
  MAX_RULES,
  MAX_SCAN_CHARS,
  MAX_UNLESS_LEN,
  SCOPES,
  STORAGE_KEY,
  TARGETS
} from './mute-model/constants';
import { validateSafeRegex } from './mute-model/regex';
import {
  cleanStr,
  normalizeDomain,
  normalizeRule,
  normalizeStore,
  normalizeSubList,
  normalizeSubreddit,
  normalizeUsername
} from './mute-model/normalise';
import { compileRules } from './mute-model/compile';
import { matchComment, matchPost, reasonLabel } from './mute-model/match';

(() => {
  'use strict';
  if (globalThis.RTMuteModel) return;

  // A rule from text the reader selected: a name, a community, or the words themselves without the spaces, quotes and
  // punctuation around them. `long` text is unlikely to appear again word for word.
  const LONG_TEXT = 60;
  function ruleFromText(raw: unknown): RTMuteRuleSeed | null {
    const text = cleanStr(typeof raw === 'string' ? raw.replace(/\s+/g, ' ') : '', 1000);
    const name = /^(?:https?:\/\/(?:www\.)?reddit\.com)?\/?(u|user|r)\/([a-z0-9_-]{2,21})\/?$/i.exec(text);
    if (name) {
      const kind: RTMuteKind = name[1].toLowerCase() === 'r' ? 'subreddit' : 'user';
      const pattern = kind === 'user' ? normalizeUsername(name[2]) : normalizeSubreddit(name[2]);
      if (pattern) return { kind, pattern, targets: kind === 'user' ? ['title', 'comment'] : ['title'] };
    }
    const pattern = text.replace(/^[^\p{L}\p{N}\p{S}#@$]+|[^\p{L}\p{N}\p{S}%+#]+$/gu, '');
    if (!/[\p{L}\p{N}\p{S}]/u.test(pattern)) return null;
    const short =
      pattern.length <= MAX_PATTERN_LEN ? pattern : pattern.slice(0, MAX_PATTERN_LEN).replace(/\s\S*$/, '');
    // "contains" for text that is not made of plain words: a whole-word match needs letters or digits at its ends.
    const words = /^[\p{L}\p{N}_]/u.test(short) && /[\p{L}\p{N}_]$/u.test(short);
    return {
      kind: 'keyword',
      pattern: short,
      matchMode: words ? 'word' : 'contains',
      targets: ['title', 'comment'],
      ...(pattern.length > LONG_TEXT ? { long: true } : {})
    };
  }

  // Import RES filteReddit JSON backup (.resbackup or extracted filteReddit section).
  function importResFilteReddit(input: unknown): RTMuteImportResult {
    let parsed: unknown = input;
    if (typeof input === 'string') {
      if (!input.trim() || input.length > 524288) {
        return { ok: false, error: 'RES backup file is empty or too large.', rules: [], skipped: 0 };
      }
      try {
        parsed = JSON.parse(input);
      } catch {
        return { ok: false, error: 'Selected file is not valid JSON.', rules: [], skipped: 0 };
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Unexpected RES backup format.', rules: [], skipped: 0 };
    }

    const root = (
      (parsed as Record<string, unknown>).data && typeof (parsed as Record<string, unknown>).data === 'object'
        ? (parsed as Record<string, unknown>).data
        : parsed
    ) as Record<string, unknown>;
    const rawModule = root['RESoptions.filteReddit'] || root.filteReddit || root;
    let mod: Record<string, unknown> | string | null = rawModule as Record<string, unknown> | string;
    if (typeof mod === 'string') {
      try {
        mod = JSON.parse(mod);
      } catch {
        mod = null;
      }
    }
    if (!mod || typeof mod !== 'object') {
      return { ok: false, error: 'No RES filteReddit rules found in file.', rules: [], skipped: 0 };
    }

    const extractRows = (section: unknown): unknown[] => {
      const val = (section as { value?: unknown } | null | undefined)?.value ?? section;
      return Array.isArray(val) ? val : [];
    };

    const rules: RTMuteRule[] = [];
    let skipped = 0;
    const now = Date.now();

    const addFromRows = (rows: unknown[], kind: RTMuteKind, defaultTargets: RTMuteTarget[]) => {
      for (const row of rows) {
        if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0].trim()) continue;
        const rawPattern = row[0].trim();
        const applyTo = String(row[1] || 'everywhere');
        const subs = normalizeSubList(row[2] || '');
        const unless = typeof row[4] === 'string' ? row[4].trim() : '';
        const isRegex = /^\/[\s\S]+\/[a-z]*$/.test(rawPattern);
        if (isRegex && !validateSafeRegex(rawPattern).ok) {
          skipped++;
          continue;
        }
        const scope =
          applyTo === 'onlyOn' ? 'onlyOn' : applyTo === 'everywhereBut' ? 'everywhereBut' : 'everywhere';
        const normalized = normalizeRule(
          {
            kind,
            pattern: rawPattern,
            matchMode: isRegex ? 'regex' : kind === 'keyword' ? 'word' : 'contains',
            caseSensitive: false,
            unless,
            targets: defaultTargets,
            scope,
            subreddits: subs,
            enabled: true,
            createdAt: now
          },
          rules.length
        );
        if (normalized) rules.push(normalized);
        else skipped++;
      }
    };

    addFromRows(extractRows(mod.keywords), 'keyword', ['title', 'comment']);
    addFromRows(extractRows(mod.comments), 'keyword', ['comment']);
    addFromRows(extractRows(mod.users), 'user', ['title', 'comment']);
    addFromRows(extractRows(mod.subreddits), 'subreddit', ['title']);
    addFromRows(extractRows(mod.domains), 'domain', ['title']);
    addFromRows(extractRows(mod.flair), 'flair', ['title']);

    if (!rules.length && !skipped) {
      return { ok: false, error: 'No recognizable RES filteReddit rules found.', rules: [], skipped: 0 };
    }
    return { ok: true, rules: rules.slice(0, MAX_RULES), skipped };
  }

  function ruleFingerprint(rule: RTMuteRule): string {
    return [
      rule.kind,
      rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase(),
      rule.matchMode,
      rule.scope,
      (rule.subreddits || []).join(','),
      (rule.targets || []).slice().sort().join(',')
    ].join('|');
  }

  function mergeImportedRules(
    existingStore: unknown,
    incomingRules: unknown
  ): { store: RTMuteStore; added: number } {
    const base = normalizeStore(existingStore);
    const seen = new Set(base.rules.map(ruleFingerprint));
    let added = 0;
    const merged = [...base.rules];
    for (const raw of Array.isArray(incomingRules) ? incomingRules : []) {
      if (merged.length >= MAX_RULES) break;
      const rule = normalizeRule(raw, merged.length);
      if (!rule) continue;
      const fp = ruleFingerprint(rule);
      if (seen.has(fp)) continue;
      seen.add(fp);
      merged.push(rule);
      added++;
    }
    return { store: { schema: 1, rules: merged, allowlistSubreddits: base.allowlistSubreddits }, added };
  }

  globalThis.RTMuteModel = Object.freeze({
    STORAGE_KEY,
    MAX_RULES,
    MAX_PATTERN_LEN,
    MAX_UNLESS_LEN,
    MAX_SCAN_CHARS,
    MAX_ALLOWLIST_SUBS,
    KINDS,
    MATCH_MODES,
    TARGETS,
    SCOPES,
    EXPIRY_PRESETS,
    normalizeSubreddit,
    normalizeSubList,
    normalizeUsername,
    normalizeDomain,
    validateSafeRegex,
    normalizeRule,
    normalizeStore,
    compileRules,
    matchPost,
    matchComment,
    reasonLabel,
    ruleFromText,
    importResFilteReddit,
    mergeImportedRules
  });
})();
