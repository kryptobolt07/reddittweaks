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

  const KINDS = Object.freeze(['keyword', 'user', 'subreddit', 'domain', 'flair']);
  const MATCH_MODES = Object.freeze(['word', 'contains', 'regex']);
  const TARGETS = Object.freeze(['title', 'body', 'comment']);
  const SCOPES = Object.freeze(['everywhere', 'onlyOn', 'everywhereBut']);
  const EXPIRY_PRESETS = Object.freeze([
    Object.freeze({ id: 'never', label: 'Permanent', ms: 0 }),
    Object.freeze({ id: '24h', label: '24 hours', ms: 24 * 60 * 60 * 1000 }),
    Object.freeze({ id: '7d', label: '7 days', ms: 7 * 24 * 60 * 60 * 1000 }),
    Object.freeze({ id: '30d', label: '30 days', ms: 30 * 24 * 60 * 60 * 1000 })
  ]);

  const SUB_RE = /^[a-z0-9_]{2,21}$/i;
  const USER_RE = /^[a-z0-9_-]{1,20}$/i;
  const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,63}$|^self\.[a-z0-9_]{2,21}$/i;

  function cleanStr(value, max) {
    return typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '';
  }

  function escapeRegex(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeSubreddit(raw) {
    const clean = cleanStr(raw, 40).replace(/^\/?r\//i, '').replace(/\/.*$/, '').toLowerCase();
    return SUB_RE.test(clean) ? clean : '';
  }

  function normalizeSubList(list, max = MAX_SUBS_PER_RULE) {
    const items = Array.isArray(list)
      ? list
      : typeof list === 'string'
        ? list.split(/[\s,+]+/)
        : [];
    const seen = new Set();
    const out = [];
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

  function normalizeUsername(raw) {
    const clean = cleanStr(raw, 30).replace(/^\/?u\//i, '').replace(/\/.*$/, '');
    return USER_RE.test(clean) ? clean.toLowerCase() : '';
  }

  function normalizeDomain(raw) {
    let clean = cleanStr(raw, 255).toLowerCase();
    if (!clean) return '';
    if (/^https?:\/\//i.test(clean)) {
      try { clean = new URL(clean).hostname.toLowerCase(); } catch { return ''; }
    }
    clean = clean.replace(/^www\./, '').replace(/\/.*$/, '');
    return DOMAIN_RE.test(clean) ? clean : '';
  }

  // Static ReDoS safety validator: rejects nested quantifiers, backreferences, lookarounds,
  // and repeated unbounded wildcards before constructing a RegExp.
  function validateSafeRegex(rawPattern) {
    if (typeof rawPattern !== 'string') return { ok: false, error: 'Regex pattern must be text.' };
    let source = rawPattern.trim();
    if (!source) return { ok: false, error: 'Pattern cannot be empty.' };
    if (source.length > MAX_PATTERN_LEN) {
      return { ok: false, error: `Regex pattern must be ${MAX_PATTERN_LEN} characters or fewer.` };
    }
    // Strip optional /.../flags wrapper if user pasted regex literal syntax
    let inlineCaseInsensitive = null;
    const literal = /^\/([\s\S]+)\/([a-z]*)$/.exec(source);
    if (literal) {
      source = literal[1];
      if (/[^gimsuy]/.test(literal[2])) return { ok: false, error: 'Unsupported regex flags.' };
      if (literal[2].includes('i')) inlineCaseInsensitive = true;
    }
    if (!source) return { ok: false, error: 'Pattern cannot be empty.' };

    // Reject backreferences (\1..\9, \k<name>) and lookarounds ((?<=, (?<!, (?=, (?!)
    if (/\\[1-9]|\\k</.test(source)) {
      return { ok: false, error: 'Backreferences are not allowed in mute regexes.' };
    }
    if (/\(\?(?:<=|<!|=|!)/.test(source)) {
      return { ok: false, error: 'Lookahead and lookbehind assertions are not allowed in mute regexes.' };
    }

    // Track parentheses depth and whether each group contains an unbounded quantifier or alternation.
    const stack = [];
    let inCharClass = false;
    let escaped = false;
    let unboundedWildcards = 0;

    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (inCharClass) {
        if (ch === ']') inCharClass = false;
        continue;
      }
      if (ch === '[') {
        inCharClass = true;
        continue;
      }
      if (ch === '(') {
        stack.push({ hasQuantifier: false, hasAlternation: false });
        continue;
      }
      if (ch === '|') {
        if (stack.length) stack[stack.length - 1].hasAlternation = true;
        continue;
      }
      if (ch === ')') {
        const frame = stack.pop();
        if (!frame) return { ok: false, error: 'Unbalanced parentheses in regex.' };
        // Check if this closing group is immediately quantified: )+, )*, ){m,n}
        const next = source[i + 1];
        const quantified = next === '+' || next === '*' || next === '{';
        if (quantified) {
          if (frame.hasQuantifier) {
            return { ok: false, error: 'Nested quantifiers are blocked to prevent slow matching (ReDoS).' };
          }
          if (frame.hasAlternation && (next === '+' || next === '*' || /^\{\d*,\d*\}/.test(source.slice(i + 1)))) {
            return { ok: false, error: 'Repeated alternation groups are blocked to prevent slow matching (ReDoS).' };
          }
        }
        // Propagate inner quantifier flag outward to parent groups.
        if (stack.length && (frame.hasQuantifier || quantified)) {
          stack[stack.length - 1].hasQuantifier = true;
        }
        continue;
      }
      if (ch === '+' || ch === '*' || ch === '{') {
        // Check double quantifiers like a++ or a+*
        if (ch === '+' || ch === '*') {
          if (i > 0 && source[i - 1] === '.' && (source[i - 2] !== '\\')) {
            unboundedWildcards++;
            if (unboundedWildcards >= 2) {
              return { ok: false, error: 'Multiple unbounded wildcards (.* / .+) are blocked to prevent slow matching.' };
            }
          }
        }
        if (ch === '{') {
          const brace = /^\{(\d+)(?:,(\d*))?\}/.exec(source.slice(i));
          if (brace) {
            const min = Number(brace[1]);
            const max = brace[2] === '' ? Infinity : brace[2] != null ? Number(brace[2]) : min;
            if (min > 100 || (Number.isFinite(max) && max > 100)) {
              return { ok: false, error: 'Quantifier repetition bounds cannot exceed 100.' };
            }
          }
        }
        if (stack.length) stack[stack.length - 1].hasQuantifier = true;
      }
    }
    if (inCharClass || stack.length) {
      return { ok: false, error: 'Unclosed group or character class in regex.' };
    }

    try {
      new RegExp(source, 'i');
    } catch (err) {
      return { ok: false, error: err?.message || 'Invalid regular expression.' };
    }
    return { ok: true, source, inlineCaseInsensitive };
  }

  // Word-boundary regex that still works cleanly when a keyword starts/ends with punctuation (e.g. "C++", "$NVDA").
  function buildWordRegex(pattern, caseSensitive) {
    const escaped = escapeRegex(pattern);
    const startsWord = /^[A-Za-z0-9_]/.test(pattern);
    const endsWord = /[A-Za-z0-9_]$/.test(pattern);
    const left = startsWord ? '(?:^|[^A-Za-z0-9_])' : '(?:^|\\s|[^A-Za-z0-9_])';
    const right = endsWord ? '(?=$|[^A-Za-z0-9_])' : '(?=$|\\s|[^A-Za-z0-9_])';
    return new RegExp(left + escaped + right, caseSensitive ? '' : 'i');
  }

  function makeRuleId(rawId, fallbackIndex = 0) {
    const clean = cleanStr(rawId, 40).replace(/[^a-z0-9_-]/gi, '');
    if (clean) return clean;
    return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7) + '_' + fallbackIndex;
  }

  function normalizeRule(raw, fallbackIndex = 0) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const kind = KINDS.includes(raw.kind) ? raw.kind : 'keyword';
    let pattern = cleanStr(raw.pattern, MAX_PATTERN_LEN);
    if (!pattern) return null;

    let matchMode = MATCH_MODES.includes(raw.matchMode) ? raw.matchMode : (kind === 'keyword' ? 'word' : 'contains');
    let caseSensitive = raw.caseSensitive === true;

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

    let targets;
    if (kind === 'keyword') {
      const list = Array.isArray(raw.targets) ? raw.targets.filter(t => TARGETS.includes(t)) : [];
      targets = list.length ? [...new Set(list)] : ['title', 'comment'];
    } else if (kind === 'flair' || kind === 'domain') {
      targets = ['title'];
    } else {
      const list = Array.isArray(raw.targets) ? raw.targets.filter(t => t === 'title' || t === 'comment') : [];
      targets = list.length ? [...new Set(list)] : ['title', 'comment'];
    }

    const scope = SCOPES.includes(raw.scope) ? raw.scope : 'everywhere';
    const subreddits = scope === 'everywhere' ? [] : normalizeSubList(raw.subreddits);
    const effectiveScope = scope !== 'everywhere' && !subreddits.length ? 'everywhere' : scope;

    const expiresNum = Number(raw.expiresAt);
    const expiresAt = Number.isFinite(expiresNum) && expiresNum > 0 && expiresNum < 32503680000000 ? Math.floor(expiresNum) : 0;
    const createdNum = Number(raw.createdAt);
    const createdAt = Number.isFinite(createdNum) && createdNum > 0 ? Math.floor(createdNum) : 0;

    return {
      id: makeRuleId(raw.id, fallbackIndex),
      kind,
      pattern,
      matchMode,
      caseSensitive,
      unless: kind === 'keyword' || kind === 'flair' ? cleanStr(raw.unless, MAX_UNLESS_LEN) : '',
      targets,
      scope: effectiveScope,
      subreddits,
      enabled: raw.enabled !== false,
      expiresAt,
      createdAt
    };
  }

  function normalizeStore(raw, { pruneExpired = false, now = Date.now() } = {}) {
    const sourceRules = Array.isArray(raw?.rules) ? raw.rules : (Array.isArray(raw) ? raw : []);
    const seenIds = new Set();
    const rules = [];
    for (let i = 0; i < sourceRules.length && rules.length < MAX_RULES; i++) {
      const rule = normalizeRule(sourceRules[i], i);
      if (!rule) continue;
      if (pruneExpired && rule.expiresAt > 0 && rule.expiresAt <= now) continue;
      if (seenIds.has(rule.id)) rule.id = makeRuleId('', i);
      seenIds.add(rule.id);
      rules.push(rule);
    }
    const allowlistSubreddits = normalizeSubList(raw?.allowlistSubreddits, MAX_ALLOWLIST_SUBS);
    return { schema: 1, rules, allowlistSubreddits };
  }

  function compileUnlessMatcher(rawUnless, caseSensitive) {
    const clean = cleanStr(rawUnless, MAX_UNLESS_LEN);
    if (!clean) return null;
    const parts = clean.split(/[\n,]+/).map(s => s.trim()).filter(Boolean).slice(0, 12);
    if (!parts.length) return null;
    const matchers = [];
    for (const part of parts) {
      if (part.startsWith('/') && part.lastIndexOf('/') > 0) {
        const check = validateSafeRegex(part);
        if (check.ok) {
          const flags = check.inlineCaseInsensitive || !caseSensitive ? 'i' : '';
          matchers.push(text => new RegExp(check.source, flags).test(text));
          continue;
        }
      }
      const rx = buildWordRegex(part, caseSensitive);
      matchers.push(text => rx.test(text));
    }
    return text => matchers.some(fn => fn(text));
  }

  function compileTextMatcher(rule) {
    if (rule.matchMode === 'regex') {
      const check = validateSafeRegex(rule.pattern);
      if (!check.ok) return null;
      const rx = new RegExp(check.source, rule.caseSensitive ? '' : 'i');
      return text => rx.test(text);
    }
    if (rule.matchMode === 'contains') {
      const needle = rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
      return text => (rule.caseSensitive ? text : text.toLowerCase()).includes(needle);
    }
    const rx = buildWordRegex(rule.pattern, rule.caseSensitive);
    return text => rx.test(text);
  }

  function compileRules(store, now = Date.now()) {
    const normalized = normalizeStore(store, { pruneExpired: true, now });
    const allowlist = new Set(normalized.allowlistSubreddits);
    const active = [];
    for (const rule of normalized.rules) {
      if (!rule.enabled) continue;
      const subSet = rule.subreddits.length ? new Set(rule.subreddits) : null;
      let testText = null;
      let testUnless = null;
      if (rule.kind === 'keyword' || rule.kind === 'flair') {
        testText = compileTextMatcher(rule);
        if (!testText) continue;
        testUnless = compileUnlessMatcher(rule.unless, rule.caseSensitive);
      }
      active.push({
        rule,
        subSet,
        targets: new Set(rule.targets),
        testText,
        testUnless
      });
    }
    return { allowlist, active, totalActive: active.length };
  }

  function scopeAllows(compiledRule, subreddit) {
    const { scope } = compiledRule.rule;
    if (scope === 'everywhere') return true;
    const sub = normalizeSubreddit(subreddit);
    if (scope === 'onlyOn') return Boolean(sub && compiledRule.subSet?.has(sub));
    if (scope === 'everywhereBut') return !sub || !compiledRule.subSet?.has(sub);
    return true;
  }

  function reasonLabel(rule) {
    if (rule.kind === 'user') return `u/${rule.pattern}`;
    if (rule.kind === 'subreddit') return `r/${rule.pattern}`;
    if (rule.kind === 'domain') return rule.pattern;
    if (rule.kind === 'flair') return `flair "${rule.pattern}"`;
    return rule.matchMode === 'regex' ? `/${rule.pattern}/` : `"${rule.pattern}"`;
  }

  function matchPost(compiled, meta, { includeBody = false, contextSubreddit = '' } = {}) {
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

    for (const item of compiled.active) {
      const { rule } = item;
      if (!scopeAllows(item, postSub || ctxSub)) continue;

      if (rule.kind === 'user') {
        if (item.targets.has('title') && author && author === rule.pattern) {
          return { rule, reason: reasonLabel(rule) };
        }
        continue;
      }
      if (rule.kind === 'subreddit') {
        if (item.targets.has('title') && postSub && postSub === rule.pattern) {
          return { rule, reason: reasonLabel(rule) };
        }
        continue;
      }
      if (rule.kind === 'domain') {
        if (domain && (domain === rule.pattern || domain.endsWith('.' + rule.pattern))) {
          return { rule, reason: reasonLabel(rule) };
        }
        continue;
      }
      if (rule.kind === 'flair') {
        if (flair && item.testText(flair) && (!item.testUnless || !item.testUnless(flair))) {
          return { rule, reason: reasonLabel(rule) };
        }
        continue;
      }
      if (rule.kind === 'keyword') {
        if (item.targets.has('title') && title && item.testText(title)) {
          if (!item.testUnless || !item.testUnless(title)) {
            return { rule, reason: reasonLabel(rule) };
          }
        }
        if (includeBody && item.targets.has('body') && body && item.testText(body)) {
          if (!item.testUnless || !item.testUnless(body)) {
            return { rule, reason: reasonLabel(rule) };
          }
        }
      }
    }
    return null;
  }

  function matchComment(compiled, meta, { contextSubreddit = '' } = {}) {
    if (!compiled?.active?.length || !meta) return null;
    const sub = normalizeSubreddit(meta.subreddit || contextSubreddit);
    if (sub && compiled.allowlist.has(sub)) return null;

    const author = normalizeUsername(meta.author || '');
    const body = String(meta.body || '').slice(0, MAX_SCAN_CHARS);

    for (const item of compiled.active) {
      const { rule } = item;
      if (!item.targets.has('comment')) continue;
      if (!scopeAllows(item, sub)) continue;

      if (rule.kind === 'user') {
        if (author && author === rule.pattern) return { rule, reason: reasonLabel(rule) };
        continue;
      }
      if (rule.kind === 'subreddit') {
        if (sub && sub === rule.pattern) return { rule, reason: reasonLabel(rule) };
        continue;
      }
      if (rule.kind === 'keyword') {
        if (body && item.testText(body)) {
          if (!item.testUnless || !item.testUnless(body)) {
            return { rule, reason: reasonLabel(rule) };
          }
        }
      }
    }
    return null;
  }

  // Import RES filteReddit JSON backup (.resbackup or extracted filteReddit section).
  function importResFilteReddit(input) {
    let parsed = input;
    if (typeof input === 'string') {
      if (!input.trim() || input.length > 524288) {
        return { ok: false, error: 'RES backup file is empty or too large.', rules: [], skipped: 0 };
      }
      try { parsed = JSON.parse(input); } catch {
        return { ok: false, error: 'Selected file is not valid JSON.', rules: [], skipped: 0 };
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Unexpected RES backup format.', rules: [], skipped: 0 };
    }

    const root = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    const rawModule = root['RESoptions.filteReddit'] || root.filteReddit || root;
    let mod = rawModule;
    if (typeof mod === 'string') {
      try { mod = JSON.parse(mod); } catch { mod = null; }
    }
    if (!mod || typeof mod !== 'object') {
      return { ok: false, error: 'No RES filteReddit rules found in file.', rules: [], skipped: 0 };
    }

    const extractRows = section => {
      const val = section?.value ?? section;
      return Array.isArray(val) ? val : [];
    };

    const rules = [];
    let skipped = 0;
    const now = Date.now();

    const addFromRows = (rows, kind, defaultTargets) => {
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
        const scope = applyTo === 'onlyOn' ? 'onlyOn' : applyTo === 'everywhereBut' ? 'everywhereBut' : 'everywhere';
        const normalized = normalizeRule({
          kind,
          pattern: rawPattern,
          matchMode: isRegex ? 'regex' : (kind === 'keyword' ? 'word' : 'contains'),
          caseSensitive: false,
          unless,
          targets: defaultTargets,
          scope,
          subreddits: subs,
          enabled: true,
          createdAt: now
        }, rules.length);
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

  function ruleFingerprint(rule) {
    return [
      rule.kind,
      rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase(),
      rule.matchMode,
      rule.scope,
      (rule.subreddits || []).join(','),
      (rule.targets || []).slice().sort().join(',')
    ].join('|');
  }

  function mergeImportedRules(existingStore, incomingRules) {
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
    importResFilteReddit,
    mergeImportedRules
  });
})();
