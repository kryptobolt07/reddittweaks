/* Pure model and ReDoS-safe matcher for local keyword & content muting
   (post titles, post bodies, comments, users, subreddits, domains, flairs, RES filteReddit import). */
(() => {
  'use strict';
  if (globalThis.RTMuteModel) return;

  const STORAGE_KEY = 'rt-mute-rules-v1';
  const MAX_RULES = 500;
  const MAX_PATTERN_LEN = 200;
  const MAX_UNLESS_LEN = 200;
  const MAX_SUBS_PER_RULE = 50;
  const MAX_ALLOWLIST_SUBS = 100;
  const MAX_SCAN_CHARS = 12000;
  const MAX_REGEX_CHARS = 2000;
  const SLOW_REGEX_MS = 50;

  const KINDS: readonly RTMuteKind[] = Object.freeze(['keyword', 'user', 'subreddit', 'domain', 'flair']);
  const MATCH_MODES: readonly RTMuteMatchMode[] = Object.freeze(['word', 'contains', 'regex']);
  const TARGETS: readonly RTMuteTarget[] = Object.freeze(['title', 'body', 'comment']);
  const SCOPES: readonly RTMuteScope[] = Object.freeze(['everywhere', 'onlyOn', 'everywhereBut']);
  const EXPIRY_PRESETS: readonly RTMuteExpiryPreset[] = Object.freeze([
    Object.freeze({ id: 'never', label: 'Permanent', ms: 0 }),
    Object.freeze({ id: '24h', label: '24 hours', ms: 24 * 60 * 60 * 1000 }),
    Object.freeze({ id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 }),
    Object.freeze({ id: '30d', label: '30 days', ms: 30 * 24 * 60 * 60 * 1000 })
  ]);

  const SUB_RE = /^[a-z0-9_]{2,21}$/i;
  const USER_RE = /^[a-z0-9_-]{1,20}$/i;
  const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$|^self\.[a-z0-9_]{2,21}$/i;

  function cleanStr(value: unknown, max: number): string {
    return typeof value === 'string'
      ? value
          .replace(/\u0000/g, '')
          .trim()
          .slice(0, max)
      : '';
  }

  function escapeRegex(text: unknown): string {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeSubreddit(raw: unknown): string {
    const clean = cleanStr(raw, 40)
      .replace(/^\/?r\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();
    return SUB_RE.test(clean) ? clean : '';
  }

  function normalizeSubList(list: unknown, max = MAX_SUBS_PER_RULE): string[] {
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

  function normalizeUsername(raw: unknown): string {
    const clean = cleanStr(raw, 30)
      .replace(/^\/?u\//i, '')
      .replace(/\/.*$/, '');
    return USER_RE.test(clean) ? clean.toLowerCase() : '';
  }

  function normalizeDomain(raw: unknown): string {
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

  // Static ReDoS safety validator. A pattern runs on the page's own thread, on every post and comment, and cannot be
  // interrupted, so it must be unable to backtrack for long: no backreferences or lookarounds, no repeated group that
  // itself repeats or branches, one open-ended repeat (plus runs of spaces between words), and a bounded number of ways
  // to match the rest. Anything else is refused with the reason.
  const MAX_CHOICES = 1000,
    MAX_CHOICES_WITH_REPEAT = 64;
  function validateSafeRegex(rawPattern: unknown): RTMuteRegexCheck {
    if (typeof rawPattern !== 'string') return { ok: false, error: 'Regex pattern must be text.' };
    let source = rawPattern.trim();
    if (!source) return { ok: false, error: 'Pattern cannot be empty.' };
    if (source.length > MAX_PATTERN_LEN) {
      return { ok: false, error: `Regex pattern must be ${MAX_PATTERN_LEN} characters or fewer.` };
    }
    // Strip optional /.../flags wrapper if user pasted regex literal syntax
    let inlineCaseInsensitive: boolean | null = null;
    const literal = /^\/([\s\S]+)\/([a-z]*)$/.exec(source);
    if (literal) {
      source = literal[1];
      if (/[^gimsuy]/.test(literal[2])) return { ok: false, error: 'Unsupported regex flags.' };
      if (literal[2].includes('i')) inlineCaseInsensitive = true;
    }
    if (!source) return { ok: false, error: 'Pattern cannot be empty.' };

    const fail = (error: string): RTMuteRegexCheck => ({ ok: false, error });
    interface Frame {
      group: boolean;
      quantified: boolean;
      alternatives: number;
    }
    const root: Frame = { group: false, quantified: false, alternatives: 1 };
    const stack: Frame[] = [root];
    const top = () => stack[stack.length - 1];
    let atom: { text: string; frame?: Frame } | null = null; // what a quantifier would apply to: {text, frame?}
    let choices = 1,
      openRepeats = 0,
      spaceRun = false,
      i = 0;

    while (i < source.length) {
      const ch = source[i];
      const startsAtom = !'|)*+?{'.includes(ch) || (ch === '{' && !/^\{\d+(?:,\d*)?\}/.test(source.slice(i)));
      let text = '';
      if (ch === '\\') {
        const next = source[i + 1];
        if (next === undefined) return fail('Regex ends with an unfinished escape.');
        if (/[1-9]/.test(next) || (next === 'k' && source[i + 2] === '<'))
          return fail('Backreferences are not allowed in mute regexes.');
        text = ch + next;
      } else if (ch === '[') {
        let j = i + 1;
        if (source[j] === '^') j++;
        while (j < source.length && source[j] !== ']') j += source[j] === '\\' ? 2 : 1;
        if (j >= source.length) return fail('Unclosed group or character class in regex.');
        text = source.slice(i, j + 1);
      } else if (startsAtom) text = ch;

      if (ch === '(') {
        const head = /^\((?:\?(?::|<[A-Za-z_]\w*>|<=|<!|=|!|))?/.exec(source.slice(i))![0];
        if (/^\(\?(?:<=|<!|=|!)$/.test(head))
          return fail('Lookahead and lookbehind assertions are not allowed in mute regexes.');
        if (head === '(?') return fail('Unsupported group in regex.');
        stack.push({ group: true, quantified: false, alternatives: 1 });
        atom = null;
        spaceRun = false;
        i += head.length;
        continue;
      }
      if (ch === ')') {
        if (stack.length === 1) return fail('Unbalanced parentheses in regex.');
        const frame = stack.pop()!;
        choices *= frame.alternatives;
        if (frame.quantified) top().quantified = true;
        atom = { text: ')', frame };
        spaceRun = false;
        i++;
        continue;
      }
      if (ch === '|') {
        top().alternatives++;
        atom = null;
        spaceRun = false;
        i++;
        continue;
      }
      if (text) {
        // Two runs of spaces next to each other can share one stretch of text in many ways.
        if (
          spaceRun &&
          (/^\\[sWD]$/.test(text) || text === '.' || /^\[(?:\^|.*(?: |\\[sWD]))/.test(text) || text === ' ')
        )
          openRepeats += 2;
        atom = { text };
        spaceRun = false;
        i += text.length;
        continue;
      }

      // A quantifier.
      const raw = ch === '{' ? /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i)) : null;
      const min = raw ? Number(raw[1]) : ch === '+' ? 1 : 0;
      const max = raw
        ? raw[2] === undefined
          ? min
          : raw[2] === ''
            ? Infinity
            : Number(raw[2])
        : ch === '?'
          ? 1
          : Infinity;
      if (!atom) return fail('Nothing to repeat in regex.');
      if (min > 100 || (Number.isFinite(max) && max > 100))
        return fail('Quantifier repetition bounds cannot exceed 100.');
      i += raw ? raw[0].length : 1;
      if (source[i] === '?') i++;
      const repeats = max > 1;
      if (atom.frame && repeats) {
        if (atom.frame.quantified)
          return fail('Nested quantifiers are blocked to prevent slow matching (ReDoS).');
        if (atom.frame.alternatives > 1)
          return fail('Repeated alternation groups are blocked to prevent slow matching (ReDoS).');
      }
      top().quantified = true;
      if (max === Infinity) {
        if (atom.text === '\\s' || atom.text === ' ') spaceRun = true;
        else openRepeats++;
      } else choices *= max - min + 1;
      atom = null;
    }
    if (stack.length > 1) return fail('Unclosed group or character class in regex.');
    if (openRepeats > 1)
      return fail('More than one unbounded wildcard (like .* or \\w+) is blocked to prevent slow matching.');
    if (choices > (openRepeats ? MAX_CHOICES_WITH_REPEAT : MAX_CHOICES))
      return fail('This regex has too many optional or alternative parts to match quickly.');

    try {
      new RegExp(source, 'i');
    } catch (err) {
      return { ok: false, error: (err as Error | undefined)?.message || 'Invalid regular expression.' };
    }
    return { ok: true, source, inlineCaseInsensitive };
  }

  // Word-boundary regex that still works cleanly when a keyword starts/ends with punctuation (e.g. "C++", "$NVDA").
  function buildWordRegex(pattern: string, caseSensitive: boolean): RegExp {
    const escaped = escapeRegex(pattern);
    const startsWord = /^[A-Za-z0-9_]/.test(pattern);
    const endsWord = /[A-Za-z0-9_]$/.test(pattern);
    const left = startsWord ? '(?:^|[^A-Za-z0-9_])' : '(?:^|\\s|[^A-Za-z0-9_])';
    const right = endsWord ? '(?=$|[^A-Za-z0-9_])' : '(?=$|\\s|[^A-Za-z0-9_])';
    return new RegExp(left + escaped + right, caseSensitive ? '' : 'i');
  }

  function makeRuleId(rawId: unknown, fallbackIndex = 0): string {
    const clean = cleanStr(rawId, 40).replace(/[^a-z0-9_-]/gi, '');
    if (clean) return clean;
    return (
      'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7) + '_' + fallbackIndex
    );
  }

  type RawRule = Record<string, unknown>;
  function normalizeRule(raw: unknown, fallbackIndex = 0): RTMuteRule | null {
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
      Number.isFinite(expiresNum) && expiresNum > 0 && expiresNum < 32503680000000
        ? Math.floor(expiresNum)
        : 0;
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
  function normalizeStore(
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

  function compileUnlessMatcher(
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

  function compileTextMatcher(rule: RTMuteRule): RTMuteTextTest | null {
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

  function compileRules(store: unknown, now = Date.now()): RTMuteCompiled {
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

  type MaybeItem = RTMuteCompiledItem | false | undefined | null;
  const firstOf = (a: MaybeItem, b: MaybeItem) => (!a || (b && b.order < a.order) ? b : a);
  const hitOf = (item: MaybeItem): RTMuteHit | null =>
    item ? { rule: item.rule, reason: reasonLabel(item.rule) } : null;
  function matchText(item: RTMuteCompiledItem, text: string, lower: string) {
    return text && item.testText!(text, lower) && (!item.testUnless || !item.testUnless(text));
  }

  function scopeAllows(compiledRule: RTMuteCompiledItem, sub: string) {
    const { scope } = compiledRule.rule;
    if (scope === 'everywhere') return true;
    if (scope === 'onlyOn') return Boolean(sub && compiledRule.subSet?.has(sub));
    if (scope === 'everywhereBut') return !sub || !compiledRule.subSet?.has(sub);
    return true;
  }

  function reasonLabel(rule: RTMuteRule): string {
    if (rule.kind === 'user') return `u/${rule.pattern}`;
    if (rule.kind === 'subreddit') return `r/${rule.pattern}`;
    if (rule.kind === 'domain') return rule.pattern;
    if (rule.kind === 'flair') return `flair "${rule.pattern}"`;
    return rule.matchMode === 'regex' ? `/${rule.pattern}/` : `"${rule.pattern}"`;
  }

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

  function matchPost(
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
        (rule.kind === 'subreddit' &&
          targets.has('title') &&
          postSub === rule.pattern &&
          postSub !== ctxSub) ||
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

  function matchComment(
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
