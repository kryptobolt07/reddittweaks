import { MAX_REGEX_CHARS, MAX_UNLESS_LEN, SLOW_REGEX_MS } from './constants';
import { buildWordRegex, validateSafeRegex } from './regex';
import { cleanStr, normalizeStore } from './normalise';

export function compileUnlessMatcher(
  rawUnless: unknown,
  caseSensitive: boolean
): ((text: string) => boolean) | null {
  const clean = cleanStr(rawUnless, MAX_UNLESS_LEN);
  if (!clean) return null;
  const parts = clean
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
  if (!parts.length) return null;
  const matchers: ((text: string) => boolean)[] = [];
  for (const part of parts) {
    if (part.startsWith('/') && part.lastIndexOf('/') > 0) {
      const check = validateSafeRegex(part);
      if (check.ok) {
        const flags = check.inlineCaseInsensitive || !caseSensitive ? 'i' : '';
        const rx = new RegExp(check.source, flags);
        matchers.push((text) => rx.test(text.slice(0, MAX_REGEX_CHARS)));
        continue;
      }
    }
    const rx = buildWordRegex(part, caseSensitive);
    matchers.push((text) => rx.test(text));
  }
  return (text) => matchers.some((fn) => fn(text));
}

export function compileTextMatcher(rule: RTMuteRule): RTMuteTextTest | null {
  if (rule.matchMode === 'regex') {
    const check = validateSafeRegex(rule.pattern);
    if (!check.ok) return null;
    const rx = new RegExp(check.source, rule.caseSensitive ? '' : 'i');
    // A last guard: a rule that was slow once is left out on this page from then on.
    let slow = false;
    return (text) => {
      if (slow) return false;
      const started = Date.now();
      const hit = rx.test(text.slice(0, MAX_REGEX_CHARS));
      if (Date.now() - started > SLOW_REGEX_MS) slow = true;
      return hit;
    };
  }
  if (rule.matchMode === 'contains') {
    const needle = rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
    return (text: string, lower: string) => (rule.caseSensitive ? text : lower).includes(needle);
  }
  const rx = buildWordRegex(rule.pattern, rule.caseSensitive);
  return (text) => rx.test(text);
}

export function compileRules(store: unknown, now = Date.now()): RTMuteCompiled {
  const normalized = normalizeStore(store, { pruneExpired: true, now });
  const allowlist = new Set(normalized.allowlistSubreddits);
  const active: RTMuteCompiledItem[] = [],
    postChecks: RTMuteCompiledItem[] = [],
    commentChecks: RTMuteCompiledItem[] = [];
  const postExact: RTMuteCompiled['postExact'] = {
    user: new Map(),
    subreddit: new Map(),
    domain: new Map()
  };
  const commentExact: RTMuteCompiled['commentExact'] = { user: new Map(), subreddit: new Map() };
  let hasCommentBodyRules = false,
    hasFlairRules = false,
    needsFold = false;
  for (const rule of normalized.rules) {
    if (!rule.enabled) continue;
    const subSet = rule.subreddits.length ? new Set(rule.subreddits) : null;
    let testText: RTMuteTextTest | null = null;
    let testUnless: ((text: string) => boolean) | null = null;
    if (rule.kind === 'keyword' || rule.kind === 'flair') {
      testText = compileTextMatcher(rule);
      if (!testText) continue;
      testUnless = compileUnlessMatcher(rule.unless, rule.caseSensitive);
    }
    const item: RTMuteCompiledItem = {
      rule,
      subSet,
      targets: new Set(rule.targets),
      testText,
      testUnless,
      order: active.length
    };
    active.push(item);
    const exact = rule.scope === 'everywhere';
    const onPosts =
      rule.kind === 'domain' ||
      rule.kind === 'flair' ||
      item.targets.has('title') ||
      item.targets.has('body');
    const onComments = item.targets.has('comment') && ['user', 'subreddit', 'keyword'].includes(rule.kind);
    if (onPosts) {
      const index = exact && postExact[rule.kind as keyof RTMuteCompiled['postExact']];
      if (index && (rule.kind === 'domain' || item.targets.has('title'))) {
        if (!index.has(rule.pattern)) index.set(rule.pattern, item);
      } else postChecks.push(item);
    }
    if (onComments) {
      const index = exact && commentExact[rule.kind as keyof RTMuteCompiled['commentExact']];
      if (index) {
        if (!index.has(rule.pattern)) index.set(rule.pattern, item);
      } else commentChecks.push(item);
    }
    hasCommentBodyRules ||= onComments && rule.kind === 'keyword';
    hasFlairRules ||= onPosts && rule.kind === 'flair';
    needsFold ||= Boolean(testText && rule.matchMode === 'contains' && !rule.caseSensitive);
  }
  const hasCommentRules =
    commentChecks.length > 0 || commentExact.user.size > 0 || commentExact.subreddit.size > 0;
  return {
    allowlist,
    active,
    totalActive: active.length,
    postChecks,
    postExact,
    commentChecks,
    commentExact,
    hasCommentRules,
    hasCommentBodyRules,
    hasFlairRules,
    needsFold
  };
}
