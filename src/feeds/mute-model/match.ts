import { MAX_SCAN_CHARS } from './constants';
import { normalizeDomain, normalizeSubreddit, normalizeUsername } from './normalise';

type MaybeItem = RTMuteCompiledItem | false | undefined | null;
export const firstOf = (a: MaybeItem, b: MaybeItem) => (!a || (b && b.order < a.order) ? b : a);
export const hitOf = (item: MaybeItem): RTMuteHit | null =>
  item ? { rule: item.rule, reason: reasonLabel(item.rule) } : null;
export function matchText(item: RTMuteCompiledItem, text: string, lower: string) {
  return text && item.testText!(text, lower) && (!item.testUnless || !item.testUnless(text));
}

export function scopeAllows(compiledRule: RTMuteCompiledItem, sub: string) {
  const { scope } = compiledRule.rule;
  if (scope === 'everywhere') return true;
  if (scope === 'onlyOn') return Boolean(sub && compiledRule.subSet?.has(sub));
  if (scope === 'everywhereBut') return !sub || !compiledRule.subSet?.has(sub);
  return true;
}

export function reasonLabel(rule: RTMuteRule): string {
  if (rule.kind === 'user') return `u/${rule.pattern}`;
  if (rule.kind === 'subreddit') return `r/${rule.pattern}`;
  if (rule.kind === 'domain') return rule.pattern;
  if (rule.kind === 'flair') return `flair "${rule.pattern}"`;
  return rule.matchMode === 'regex' ? `/${rule.pattern}/` : `"${rule.pattern}"`;
}

export function matchPost(
  compiled: RTMuteCompiled | null | undefined,
  meta: RTMutePostMeta | null | undefined,
  { includeBody = false, contextSubreddit = '', contextUser = '' }: RTMuteMatchOptions = {}
): RTMuteHit | null {
  if (!compiled?.active?.length || !meta) return null;
  const postSub = normalizeSubreddit(meta.subreddit || contextSubreddit);
  const ctxSub = normalizeSubreddit(contextSubreddit);
  if ((ctxSub && compiled.allowlist.has(ctxSub)) || (postSub && compiled.allowlist.has(postSub))) {
    return null;
  }

  const author = normalizeUsername(meta.author || '');
  const domain = normalizeDomain(meta.domain || meta.url || '');
  const title = String(meta.title || '').slice(0, MAX_SCAN_CHARS);
  const body = includeBody ? String(meta.body || '').slice(0, MAX_SCAN_CHARS) : '';
  const flair = String(meta.flair || '').slice(0, 500);

  const own = normalizeUsername(contextUser);
  const { postExact, postChecks, needsFold } = compiled;
  let exact: MaybeItem = firstOf(
    author !== own && postExact.user.get(author),
    postSub !== ctxSub && postExact.subreddit.get(postSub)
  );
  for (let suffix = domain; suffix; ) {
    exact = firstOf(exact, postExact.domain.get(suffix));
    const dot = suffix.indexOf('.');
    if (dot < 0) break;
    suffix = suffix.slice(dot + 1);
  }
  const lowerTitle = needsFold ? title.toLowerCase() : title;
  const lowerBody = needsFold ? body.toLowerCase() : body;
  const lowerFlair = needsFold ? flair.toLowerCase() : flair;
  for (const item of postChecks) {
    if (exact && exact.order < item.order) break;
    const { rule, targets } = item;
    if (!scopeAllows(item, postSub || ctxSub)) continue;
    if (
      (rule.kind === 'user' && targets.has('title') && author === rule.pattern && author !== own) ||
      (rule.kind === 'subreddit' && targets.has('title') && postSub === rule.pattern && postSub !== ctxSub) ||
      (rule.kind === 'domain' && (domain === rule.pattern || domain.endsWith('.' + rule.pattern))) ||
      (rule.kind === 'flair' && matchText(item, flair, lowerFlair)) ||
      (rule.kind === 'keyword' &&
        ((targets.has('title') && matchText(item, title, lowerTitle)) ||
          (includeBody && targets.has('body') && matchText(item, body, lowerBody))))
    )
      return hitOf(item);
  }
  return hitOf(exact);
}

export function matchComment(
  compiled: RTMuteCompiled | null | undefined,
  meta: RTMuteCommentMeta | null | undefined,
  { contextSubreddit = '', contextUser = '' }: RTMuteMatchOptions = {}
): RTMuteHit | null {
  if (!compiled?.hasCommentRules || !meta) return null;
  const ctxSub = normalizeSubreddit(contextSubreddit),
    sub = normalizeSubreddit(meta.subreddit || contextSubreddit);
  if (sub && compiled.allowlist.has(sub)) return null;
  const author = normalizeUsername(meta.author || ''),
    own = normalizeUsername(contextUser);
  const { commentExact, commentChecks, hasCommentBodyRules, needsFold } = compiled;
  const exact = firstOf(
    author !== own && commentExact.user.get(author),
    sub !== ctxSub && commentExact.subreddit.get(sub)
  );
  const body = hasCommentBodyRules ? String(meta.body || '').slice(0, MAX_SCAN_CHARS) : '';
  const lower = needsFold ? body.toLowerCase() : body;
  for (const item of commentChecks) {
    if (exact && exact.order < item.order) break;
    const { rule } = item;
    if (!scopeAllows(item, sub)) continue;
    if (
      (rule.kind === 'user' && author === rule.pattern && author !== own) ||
      (rule.kind === 'subreddit' && sub === rule.pattern && sub !== ctxSub) ||
      (rule.kind === 'keyword' && matchText(item, body, lower))
    )
      return hitOf(item);
  }
  return hitOf(exact);
}
