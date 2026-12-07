/* Search stays in the content-script isolated world and never leaves this tab. */
(() => {
  const normalize = (value?: unknown): string =>
    String(value ?? '')
      .normalize('NFKC')
      .toLocaleLowerCase()
      .replace(/^u\//, '')
      .trim();
  const matches = (text: unknown, query: unknown) =>
    normalize(query)
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => normalize(text).includes(word));
  const ranges = (text: string, query: string): RCSRange[] => {
    // Keep offsets in the original string, including Unicode characters whose case expands.
    const terms = String(query).trim().split(/\s+/).filter(Boolean);
    const found: RCSRange[] = [];
    for (const term of terms) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const match of String(text).matchAll(new RegExp(escaped, 'giu')))
        found.push([match.index!, match.index! + match[0].length]);
    }
    found.sort((a, b) => a[0] - b[0]);
    return found.reduce<RCSRange[]>((all, next) => {
      const last = all.at(-1);
      if (last && next[0] <= last[1]) last[1] = Math.max(last[1], next[1]);
      else all.push(next);
      return all;
    }, []);
  };
  function dateBounds({ from = '', to = '' }: RCSDateWindow = {}) {
    const day = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
      const [y, m, d] = value.split('-').map(Number),
        date = new Date(y, m - 1, d);
      return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? date : null;
    };
    const first = from ? day(from) : null,
      last = to ? day(to) : null;
    const invalid = Boolean((from && !first) || (to && !last) || (first && last && first > last));
    if (last) last.setDate(last.getDate() + 1);
    return {
      start: first?.getTime() ?? -Infinity,
      end: last?.getTime() ?? Infinity,
      active: Boolean(from || to),
      invalid
    };
  }
  const authorName = /^[A-Za-z0-9_-]{3,20}$/,
    subredditName = /^[A-Za-z0-9_]{2,21}$/;
  const fieldAliases: Record<string, string> = { selftext: 'body', text: 'body', domain: 'site' },
    queryFields: string[] = [
      'title',
      'body',
      'author',
      'subreddit',
      'site',
      'url',
      'flair',
      'self',
      'nsfw',
      'spoiler',
      'type'
    ];
  type FieldNode = RCSQueryNode & { field: string; value: string };
  type QueryToken = { kind: string; raw?: string; minus?: boolean };
  const canonicalField = (field: string) => fieldAliases[field] || field;
  const emptyQuery = (): RCSParsedQuery => ({
    terms: [],
    phrases: [],
    excluded: [],
    from: [],
    after: [],
    before: [],
    hasLink: false,
    hasImage: false,
    hasFile: false,
    hasVideo: false,
    hasAudio: false,
    hasGif: false,
    invalid: false,
    errors: [],
    expr: { type: 'and', children: [] },
    hasOperators: false
  });
  const joinExpr = (type: string, children: RCSQueryNode[]): RCSQueryNode =>
    children.length === 1 ? children[0] : { type, children };
  // Grammar: AND (including whitespace) < OR < NOT/-; OR deliberately binds
  // tighter than AND for compatibility: a b OR c = a AND (b OR c).
  function parseQuery(
    query = '',
    { scopes = [], fields }: { scopes?: readonly string[]; fields?: readonly string[] } = {}
  ): RCSParsedQuery {
    const parsed = emptyQuery(),
      enabled = new Set([...scopes, ...(fields || [])].map(canonicalField)),
      tokens: QueryToken[] = [];
    if (enabled.has('author')) parsed.authors = [];
    if (enabled.has('subreddit')) parsed.subreddits = [];
    const error = (message: string) => {
      if (!parsed.errors.includes(message)) parsed.errors.push(message);
    };
    const source = String(query),
      decode = (value: string) => value.replace(/\\(["\\])/g, '$1').replace(/^"|"$/g, '');
    // Keep spaces and parentheses inside quotes, and leave unknown colon tokens
    // (https://..., 10:30, etc.) as ordinary text.
    for (let i = 0; i < source.length; ) {
      if (/\s/.test(source[i])) {
        i++;
        continue;
      }
      const char = source[i];
      if (char === '(' || char === ')') {
        tokens.push({ kind: char });
        i++;
        continue;
      }
      if (char === '-' && i + 1 < source.length && !/[\s)]/.test(source[i + 1])) {
        tokens.push({ kind: 'NOT', minus: true });
        i++;
        continue;
      }
      const start = i;
      let quoted = false;
      while (i < source.length) {
        const next = source[i];
        if (quoted && next === '\\' && /["\\]/.test(source[i + 1] || '')) {
          i += 2;
          continue;
        }
        if (next === '"') quoted = !quoted;
        if (!quoted && /[\s()]/.test(next)) break;
        i++;
      }
      if (quoted) error('Close the quoted phrase with "');
      const raw = source.slice(start, i);
      tokens.push({ kind: ['AND', 'OR', 'NOT'].includes(raw) ? raw : 'atom', raw });
    }
    parsed.explicitBoolean = tokens.some(
      (token) => ['(', ')', 'AND'].includes(token.kind) || (token.kind === 'NOT' && !token.minus)
    );
    function atom(token: QueryToken): RCSQueryNode {
      const raw = token.raw!,
        operator = raw.match(/^(from|after|before|has):(.*)$/i),
        named = raw.match(/^([a-z]+):(.*)$/i),
        scope = raw.match(/^(u|r)\/(.*)$/i);
      let field = (operator?.[1].toLowerCase() ||
        (scope
          ? scope[1].toLowerCase() === 'u'
            ? 'author'
            : 'subreddit'
          : named
            ? canonicalField(named[1].toLowerCase())
            : null)) as string;
      // Before fields was introduced, disabled author/subreddit scopes were
      // literal text. Keep that contract until a surface opts into fields.
      const known = operator || queryFields.includes(field),
        legacyScope = fields === undefined && ['author', 'subreddit'].includes(field) && !enabled.has(field);
      if (known && !legacyScope) {
        const value = decode(operator ? operator[2] : scope ? scope[2] : named![2]),
          legacy = fields === undefined;
        if (!operator && !enabled.has(field))
          error(`${scope ? scope[1] + '/' : named![1] + ':'} isn't available in this search`);
        if (!value.trim()) error(`Add a value after ${field}:`);
        if (field === 'author' && !authorName.test(value)) error('Use a valid username after u/');
        else if (field === 'subreddit' && !subredditName.test(value))
          error('Use a valid subreddit name after r/');
        else if (['self', 'nsfw', 'spoiler'].includes(field) && !/^(yes|no)$/i.test(value))
          error(`Use ${field}:yes or ${field}:no`);
        else if (field === 'type' && !/^(text|image|video|gallery|link|gif|poll)$/i.test(value))
          error('Use type:text, type:image, type:video, type:gallery, type:link, type:gif or type:poll');
        else if (field === 'has' && !/^(links?|images?|gifs?|videos?|audios?|files?)$/i.test(value))
          error('Use has:link, has:image, has:gif, has:video, has:audio or has:file');
        else if (field === 'from' && !value) error('Add a sender after from:');
        else if (['after', 'before'].includes(field) && (!value || dateBounds({ from: value }).invalid))
          error('Use a valid YYYY-MM-DD date');
        if (!legacy) parsed.hasOperators = true;
        return {
          type: 'field',
          field,
          value,
          ...(raw.includes('"') ? { quoted: true } : {}),
          ...(legacy ? { legacy: true } : {})
        };
      }
      const phrase = raw.startsWith('"') && raw.endsWith('"'),
        text = phrase ? decode(raw) : raw.replace(/"/g, '');
      return { type: phrase ? 'phrase' : 'term', text };
    }
    let index = 0;
    const canStart = (token: QueryToken | undefined) => token && ['atom', 'NOT', '('].includes(token.kind);
    function unary(): RCSQueryNode | null {
      const token = tokens[index++];
      if (token.kind === 'NOT') {
        parsed.hasOperators = true;
        if (!canStart(tokens[index])) {
          error('Add a word or group after NOT');
          return null;
        }
        return { type: 'not', child: unary()! };
      }
      if (token.kind === '(') {
        parsed.hasOperators = true;
        if (tokens[index]?.kind === ')') {
          index++;
          error('Add a word inside the empty group');
          return null;
        }
        const child = and();
        if (tokens[index]?.kind === ')') index++;
        else error('Close the group with )');
        return child;
      }
      return atom(token);
    }
    function or(): RCSQueryNode {
      let node = unary();
      const children = node ? [node] : [];
      while (tokens[index]?.kind === 'OR') {
        parsed.hasOperators = true;
        index++;
        if (!canStart(tokens[index])) {
          error('Put a word on both sides of OR');
          continue;
        }
        const right = unary();
        // A field beside OR (from:alice OR from:bob) is a structured alternative, the same as its parenthesised form.
        if (node?.legacy || right?.legacy) parsed.explicitBoolean = true;
        if (right) children.push(right);
        node = right;
      }
      return joinExpr('or', children);
    }
    function and(): RCSQueryNode {
      const children: RCSQueryNode[] = [];
      while (index < tokens.length && tokens[index].kind !== ')') {
        const kind = tokens[index].kind;
        if (kind === 'AND' || kind === 'OR') {
          parsed.hasOperators = true;
          index++;
          if (kind === 'OR') error('Put a word on both sides of OR');
          else if (!children.length || !canStart(tokens[index]))
            error('Put a word or group on both sides of AND');
          continue;
        }
        const child = or();
        if (child) children.push(child);
      }
      return joinExpr('and', children);
    }
    try {
      const root = and();
      parsed.expr = root.type === 'and' ? root : { type: 'and', children: [root] };
      while (index < tokens.length) {
        error('Unexpected ); remove it or add a matching (');
        index++;
      }
    } catch {
      error('The query is nested too deeply; use fewer groups');
    }
    let positive = false,
      negative = false,
      filtered = false;
    function collect(node: RCSQueryNode | null | undefined, negated = false) {
      if (!node) return;
      if (node.type === 'not') {
        collect(node.child, !negated);
        return;
      }
      if (node.type === 'term' || node.type === 'phrase') {
        if (!node.text) return;
        if (negated) {
          parsed.excluded.push(node.text);
          negative = true;
        } else {
          parsed[node.type === 'term' ? 'terms' : 'phrases'].push(node.text);
          positive = true;
        }
      } else if (node.type === 'field') {
        filtered = true;
        if (negated) return;
        const { field, value } = node as FieldNode;
        if (field === 'author' && authorName.test(value)) parsed.authors?.push(value);
        else if (field === 'subreddit' && subredditName.test(value)) parsed.subreddits?.push(value);
        else if (['from', 'after', 'before'].includes(field))
          parsed[field as 'from' | 'after' | 'before'].push(field === 'from' ? normalize(value) : value);
        else if (field === 'has') {
          const kind = normalize(value).replace(/s$/, '');
          if (['link', 'image', 'file', 'video', 'audio', 'gif'].includes(kind))
            (parsed as unknown as Record<string, boolean>)['has' + kind[0].toUpperCase() + kind.slice(1)] =
              true;
        }
      } else for (const child of node.children || []) collect(child, negated);
    }
    try {
      collect(parsed.expr);
    } catch {
      error('The query is nested too deeply; use fewer groups');
    }
    // Retain the existing hint for exclusion-only text searches. Field-only
    // predicates (including NOT nsfw:yes) are useful structured searches.
    if (negative && !positive && !filtered) error('Add a word to search for');
    parsed.invalid = parsed.errors.length > 0;
    return parsed;
  }
  const wordCharacter = (char: string | undefined) => Boolean(char && /[\p{L}\p{N}_]/u.test(char));
  const beforeCharacter = (text: string, index: number) => {
    const last = text.charCodeAt(index - 1);
    return last >= 0xdc00 && last <= 0xdfff ? text.slice(index - 2, index) : text[index - 1];
  };
  const wordBoundary = (text: string, start: number, end: number) =>
    !wordCharacter(beforeCharacter(text, start)) &&
    !wordCharacter(String.fromCodePoint(text.codePointAt(end) ?? 0));
  type Folded = { value: string; starts: number[] | null; ends: number[] | null };
  let segmenter: Intl.Segmenter | undefined;
  function foldedText(text: unknown): Folded {
    const original = String(text ?? '');
    // ASCII offsets never change: avoid thousands of grapheme objects and maps
    // for the usual chat messages and long links.
    if (!/[^\x00-\x7f]/.test(original)) return { value: original.toLowerCase(), starts: null, ends: null };
    const starts: number[] = [],
      ends: number[] = [];
    let value = '';
    const append = (segment: string, index: number) => {
      const folded = segment.normalize('NFKC').toLocaleLowerCase();
      value += folded;
      for (let i = 0; i < folded.length; i++) {
        starts.push(index);
        ends.push(index + segment.length);
      }
    };
    if (typeof Intl.Segmenter === 'function') {
      segmenter ||= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      for (const item of segmenter.segment(original)) append(item.segment, item.index);
    } else {
      let index = 0;
      for (const char of original) {
        append(char, index);
        index += char.length;
      }
    }
    return { value, starts, ends };
  }
  const needlesFor = (parsed: RCSParsedQuery) => [
    ...new Set([...parsed.terms, ...parsed.phrases].map(normalize).filter(Boolean))
  ];
  const wordAt = (folded: string, term: string, bounded?: boolean) => {
    let offset = 0;
    while ((offset = folded.indexOf(term, offset)) !== -1) {
      const end = offset + term.length;
      if (!bounded || wordBoundary(folded, offset, end)) return true;
      offset = end;
    }
    return false;
  };
  // Compile the expression into a test over folded text; empty terms drop out, and a tree with nothing left is null (matches everything).
  type TextTest = (folded: string) => boolean;
  function compileExpr(node: RCSQueryNode, options: RCSMatchOptions): TextTest | null {
    if (node.type === 'term' || node.type === 'phrase') {
      const needle = normalize(node.text);
      if (!needle) return null;
      const bounded = requiresBoundary(needle, options);
      return (folded) => wordAt(folded, needle, bounded);
    }
    if (node.type === 'not') {
      const child = compileExpr(node.child!, options);
      return child && ((folded) => !child(folded));
    }
    const tests = (node.children || [])
      .map((child) => compileExpr(child, options))
      .filter(Boolean) as TextTest[];
    if (!tests.length) return null;
    if (tests.length === 1) return tests[0];
    return node.type === 'or'
      ? (folded) => tests.some((test) => test(folded))
      : (folded) => tests.every((test) => test(folded));
  }
  const exprFor = (parsed: RCSParsedQuery): RCSQueryNode =>
    parsed.expr || {
      type: 'and',
      children: [
        ...parsed.terms.map((text) => ({ type: 'term', text })),
        ...parsed.phrases.map((text) => ({ type: 'phrase', text }))
      ]
    };
  const foldedValue = (text: string) =>
    /[^\x00-\x7f]/.test(text) ? foldedText(text).value : text.toLowerCase();
  function textMatcher(parsed: RCSParsedQuery, options: RCSMatchOptions = {}) {
    const test = compileExpr(exprFor(parsed), options);
    return test ? (text: unknown) => test(foldedValue(String(text ?? ''))) : () => true;
  }
  function matchesText(
    parsed: RCSParsedQuery | string | null | undefined,
    text: unknown,
    options: RCSMatchOptions = {}
  ) {
    if (parsed == null) return true;
    parsed = typeof parsed === 'object' ? parsed : parseQuery(parsed);
    return !parsed.invalid && textMatcher(parsed, options)(text);
  }
  function matchRecord(
    parsed: RCSParsedQuery | string | null | undefined,
    record: RCSMatchRecord = {},
    options: RCSMatchOptions = {}
  ) {
    if (parsed == null) return true;
    parsed = typeof parsed === 'object' ? parsed : parseQuery(parsed);
    if (parsed.invalid) return false;
    const contains = (value: unknown, needle: string) => {
      needle = normalize(needle);
      return (
        value != null &&
        Boolean(needle) &&
        wordAt(foldedValue(String(value)), needle, requiresBoundary(needle, options))
      );
    };
    function fieldMatch({ field, value }: FieldNode): boolean {
      const wanted = normalize(value);
      if (field === 'title' || field === 'body' || field === 'flair')
        return contains((record as Record<string, unknown>)[field], value);
      if (field === 'author' || field === 'subreddit')
        return record[field] != null && normalize(String(record[field]).replace(/^[ur]\//i, '')) === wanted;
      if (field === 'site') {
        const domain = record.domain == null ? '' : normalize(record.domain);
        return Boolean(domain) && (domain === wanted || domain.endsWith('.' + wanted));
      }
      if (field === 'url') return record.url != null && foldedValue(String(record.url)).includes(wanted);
      if (['self', 'nsfw', 'spoiler'].includes(field)) {
        const actual = (record as Record<string, unknown>)[field === 'self' ? 'isSelf' : field];
        return typeof actual === 'boolean' && actual === (wanted === 'yes');
      }
      if (field === 'type') return record.type != null && normalize(record.type) === wanted;
      if (field === 'after' || field === 'before') {
        const created = record.created,
          time =
            typeof created === 'number'
              ? Math.abs(created) < 1e12
                ? created * 1000
                : created
              : Date.parse(created as string),
          bound = dateBounds({ from: value }).start;
        return Number.isFinite(time) && (field === 'after' ? time >= bound : time < bound);
      }
      if (field === 'from') {
        if (record.authorSelf == null && record.author == null && record.sender == null) return false;
        const self =
          typeof record.authorSelf === 'boolean' ? record.authorSelf : normalize(record.author) === 'you';
        return wanted === 'me'
          ? self
          : wanted === 'them'
            ? !self
            : !self &&
              (matches(record.author || record.sender, value) ||
                (Array.isArray(record.authorAliases) &&
                  record.authorAliases.some((alias) => matches(alias, value))));
      }
      if (field === 'has')
        return Boolean(
          mediaFlags({
            ...record,
            attachmentType: record.attachmentType || record.type,
            text: record.text ?? record.body ?? record.url
          }) & mediaKinds[wanted.replace(/s$/, '') as keyof typeof mediaKinds]
        );
      return false;
    }
    const text = [record.title, record.body].filter((value) => value != null).join(' ');
    function evaluate(node: RCSQueryNode): boolean {
      if (node.type === 'term' || node.type === 'phrase')
        return !normalize(node.text) || contains(text, node.text!);
      if (node.type === 'field') return fieldMatch(node as FieldNode);
      if (node.type === 'not') return !evaluate(node.child!);
      return node.type === 'or' ? node.children!.some(evaluate) : node.children!.every(evaluate);
    }
    return evaluate(exprFor(parsed));
  }
  const queryObject = (parsed: RCSParsedQuery | string) =>
    typeof parsed === 'object' ? parsed : parseQuery(parsed);
  const quotedValue = (value: unknown) =>
    '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  const queryAtom = (node: RCSQueryNode) =>
    node.type === 'phrase' ||
    /[\s()"\\]/.test(node.text!) ||
    /^(AND|OR|NOT)$/.test(node.text!) ||
    node.text!.startsWith('-')
      ? quotedValue(node.text)
      : node.text!;
  function toArchiveQuery(parsed: RCSParsedQuery | string | null | undefined): string {
    if (parsed == null || parsed === '') return '';
    parsed = queryObject(parsed);
    if (parsed.invalid || (!parsed.terms.length && !parsed.phrases.length)) return '';
    // Legacy positive scope/chat filters are sent separately by existing callers.
    // New fields cannot be encoded in Arctic Shift's text parameter. In particular,
    // dropping a field inside OR/NOT would change the expression's meaning.
    const root = exprFor(parsed),
      children = root.type === 'and' ? root.children! : [root],
      text = children.filter((node) => node.type !== 'field' || !node.legacy);
    function textOnly(node: RCSQueryNode): boolean {
      return (
        node.type === 'term' ||
        node.type === 'phrase' ||
        (node.type === 'not' && textOnly(node.child!)) ||
        (['and', 'or'].includes(node.type) && node.children!.every(textOnly))
      );
    }
    if (!text.every(textOnly)) return '';
    // The backend (websearch_to_tsquery) binds AND before OR and ignores
    // parentheses, while ours binds OR first. Plain queries without OR keep the
    // established wire format; anything with OR or grouping is expanded to a
    // disjunction of conjunctions so the archive reads the same meaning.
    if (!parsed.explicitBoolean && !(text.length > 1 && text.some((node) => node.type === 'or'))) {
      const atom = (node: RCSQueryNode): string =>
        node.type === 'not' ? '-' + atom(node.child!) : node.text === '-' ? '' : queryAtom(node);
      if (
        text.every(
          (node) =>
            node.type === 'term' ||
            node.type === 'phrase' ||
            (node.type === 'not' && ['term', 'phrase'].includes(node.child!.type)) ||
            (node.type === 'or' &&
              node.children!.every(
                (child) =>
                  ['term', 'phrase'].includes(child.type) ||
                  (child.type === 'not' && ['term', 'phrase'].includes(child.child!.type))
              ))
        )
      )
        return text
          .map((node) =>
            node.type === 'or' ? node.children!.map(atom).filter(Boolean).join(' OR ') : atom(node)
          )
          .filter(Boolean)
          .join(' ');
    }
    // Bound distribution: a large product must fall back to local filtering.
    function dnf(node: RCSQueryNode, negated = false): string[][] | null {
      if (node.type === 'not') return dnf(node.child!, !negated);
      if (node.type === 'term' || node.type === 'phrase') {
        if (!node.text || /["\\]/.test(node.text)) return null;
        return [[(negated ? '-' : '') + queryAtom(node)]];
      }
      const union = (node.type === 'or') !== negated;
      let result: string[][] = union ? [] : [[]];
      for (const child of node.children!) {
        const part = dnf(child, negated);
        if (!part) return null;
        if (union) result.push(...part);
        else {
          if (result.length * part.length > 128) return null;
          result = result.flatMap((left) => part.map((right) => [...left, ...right]));
        }
        if (result.length > 128 || result.some((clause) => clause.length > 128)) return null;
      }
      return result;
    }
    const result = dnf({ type: 'and', children: text });
    return result ? result.map((clause) => clause.join(' ')).join(' OR ') : '';
  }
  function toRedditQuery(parsed: RCSParsedQuery | string | null | undefined): string {
    if (parsed == null || parsed === '') return '';
    parsed = queryObject(parsed);
    if (parsed.invalid) return '';
    const fields: Record<string, string> = {
      title: 'title',
      body: 'selftext',
      author: 'author',
      subreddit: 'subreddit',
      site: 'site',
      url: 'url',
      flair: 'flair',
      self: 'self',
      nsfw: 'nsfw'
    };
    function serialize(node: RCSQueryNode): string | null {
      if (node.type === 'term' || node.type === 'phrase')
        return node.type === 'term' && node.text!.includes(':') ? quotedValue(node.text) : queryAtom(node);
      if (node.type === 'field') {
        if (!fields[node.field!]) return null;
        const value = node.value!,
          text =
            node.quoted || /[\s()"\\]/.test(value) || /^(AND|OR|NOT)$/.test(value) || value.startsWith('-')
              ? quotedValue(value)
              : value;
        return fields[node.field!] + ':' + text;
      }
      if (node.type === 'not') {
        const child = serialize(node.child!);
        return child == null ? null : 'NOT ' + child;
      }
      const children = node.children!.map(serialize);
      if (children.includes(null)) return null;
      return children.length > 1
        ? '(' + children.join(node.type === 'or' ? ' OR ' : ' AND ') + ')'
        : children[0] || '';
    }
    // Unsupported atoms fail closed as a translation; splitQuery can first
    // produce a safe superset and indicate that local filtering is required.
    const result = serialize(exprFor(parsed));
    return result ?? '';
  }
  function splitQuery(
    parsed: RCSParsedQuery | string | null | undefined,
    supported: Parameters<RCSCoreApi['splitQuery']>[1] = []
  ): { server: RCSParsedQuery; residual: boolean } {
    parsed = parsed == null ? emptyQuery() : queryObject(parsed);
    // Accept a flat list of node/field names, or {nodes:[...],fields:[...]}.
    // Field names (or field:title) enable individual fields; 'field' alone does
    // not promise support for every field. Aliases are canonicalized.
    const list =
      Array.isArray(supported) || typeof (supported as Iterable<string>)?.[Symbol.iterator] === 'function'
        ? [...(supported as Iterable<string>)]
        : [
            ...((supported as { nodes?: string[]; types?: string[] }).nodes ||
              (supported as { types?: string[] }).types ||
              []),
            ...((supported as { fields?: string[] }).fields || [])
          ];
    const allowed = new Set(list.map((value) => canonicalField(String(value).replace(/^field:/, ''))));
    type Projection = { node: RCSQueryNode | null; exact: boolean };
    const truth: Projection = { node: null, exact: false };
    function project(node: RCSQueryNode): Projection {
      if (node.type === 'term' || node.type === 'phrase' || node.type === 'field')
        return allowed.has(node.type === 'field' ? node.field! : node.type)
          ? { node: { ...node }, exact: true }
          : truth;
      if (node.type === 'not') {
        const child = project(node.child!);
        return allowed.has('not') && child.exact
          ? { node: { type: 'not', child: child.node! }, exact: true }
          : truth;
      }
      const children = node.children!.map(project);
      if (children.length === 1) return children[0];
      if (!children.length) return { node: null, exact: true };
      if (!allowed.has(node.type)) return truth;
      // Superset rule: server must never reject a full match. AND may drop
      // unsupported conjuncts; OR containing ANY unsupported atom is dropped
      // in full. NOT may only keep an exact child (negation reverses inclusion).
      if (node.type === 'or' && children.some((child) => !child.exact)) return truth;
      const kept = children.map((child) => child.node).filter(Boolean) as RCSQueryNode[];
      return {
        node: kept.length ? joinExpr(node.type, kept) : null,
        exact: children.every((child) => child.exact)
      };
    }
    if (parsed.invalid) {
      const server = emptyQuery();
      server.invalid = true;
      server.errors = [...parsed.errors];
      return { server, residual: true };
    }
    const projected = project(exprFor(parsed)),
      server = emptyQuery();
    server.expr =
      projected.node?.type === 'and'
        ? projected.node
        : { type: 'and', children: projected.node ? [projected.node] : [] };
    server.hasOperators = parsed.hasOperators;
    server.explicitBoolean = parsed.explicitBoolean;
    if (parsed.authors) server.authors = [];
    if (parsed.subreddits) server.subreddits = [];
    function collect(node: RCSQueryNode, negated = false) {
      if (node.type === 'not') {
        collect(node.child!, !negated);
        return;
      }
      if (node.type === 'term' || node.type === 'phrase')
        server[negated ? 'excluded' : node.type === 'term' ? 'terms' : 'phrases'].push(node.text!);
      else for (const child of node.children || []) collect(child, negated);
    }
    collect(server.expr);
    // Only unconditional positive fields belong in the legacy side-channel
    // arrays. Copying fields out of OR/NOT could accidentally narrow a request.
    for (const node of server.expr.children!) {
      if (node.type !== 'field') continue;
      const { field, value } = node as FieldNode;
      if (field === 'author') server.authors = [...(server.authors || []), value];
      else if (field === 'subreddit') server.subreddits = [...(server.subreddits || []), value];
      else if (['from', 'after', 'before'].includes(field))
        server[field as 'from' | 'after' | 'before'].push(field === 'from' ? normalize(value) : value);
      else if (field === 'has') {
        const kind = normalize(value).replace(/s$/, '');
        (server as unknown as Record<string, boolean>)['has' + kind[0].toUpperCase() + kind.slice(1)] = true;
      }
    }
    // Invalid input remains invalid, even when projection produces no filter.
    server.invalid = parsed.invalid;
    server.errors = [...parsed.errors];
    return { server, residual: !projected.exact };
  }
  const requiresBoundary = (
    term: string,
    { wholeWord = false, shortTermsWholeWord = true }: RCSMatchOptions = {}
  ) => wholeWord || (shortTermsWholeWord && [...term].length < 3);
  function queryRanges(text: string, needles: string[], options: RCSMatchOptions = {}) {
    if (!needles.length) return { ranges: [], complete: true, matchedTerms: 0 };
    const mapped = foldedText(text),
      found: RCSRange[] = [];
    let complete = true,
      matchedTerms = 0;
    for (const term of needles) {
      const bounded = requiresBoundary(term, options);
      let offset = 0,
        matched = false;
      while ((offset = mapped.value.indexOf(term, offset)) !== -1) {
        const end = offset + term.length;
        if (!bounded || wordBoundary(mapped.value, offset, end)) {
          found.push([
            mapped.starts ? mapped.starts[offset] : offset,
            mapped.ends ? mapped.ends[end - 1] : end
          ]);
          matched = true;
        }
        offset = end;
      }
      if (!matched) complete = false;
      else matchedTerms++;
    }
    found.sort((a, b) => a[0] - b[0]);
    const ranges = found.reduce<RCSRange[]>((all, next) => {
      const last = all.at(-1);
      if (last && next[0] <= last[1]) last[1] = Math.max(last[1], next[1]);
      else all.push(next);
      return all;
    }, []);
    return { ranges, complete, matchedTerms };
  }
  const mediaKinds = Object.freeze({ image: 1, gif: 2, link: 4, video: 8, audio: 16, file: 32 });
  const mediaEntries = Object.entries(mediaKinds);
  const mediaQueryFlags = (parsed: RCSParsedQuery) =>
    mediaEntries.reduce(
      (mask, [type, flag]) =>
        mask |
        ((parsed as unknown as Record<string, boolean>)['has' + type[0].toUpperCase() + type.slice(1)]
          ? flag
          : 0),
      0
    );
  function mediaFlags(record: RCSMatchRecord) {
    const type = record.attachmentType;
    let flags =
      type === 'image' || type === 'video' || type === 'audio' || type === 'file' ? mediaKinds[type] : 0;
    if (record.attachmentType === 'image' && record.attachmentMime === 'image/gif') flags |= mediaKinds.gif;
    if (/\b(?:https?:\/\/|www\.)\S+/i.test(record.text || '')) flags |= mediaKinds.link;
    return flags;
  }
  function countMediaTypes(
    records: Iterable<RCSMatchRecord>,
    query: RCSParsedQuery | string = '',
    options: RCSQueryOptions = {},
    conversation: RCSConversation = {}
  ) {
    const counts: Record<string, number> = Object.fromEntries(
        Object.keys(mediaKinds).map((type) => [type, 0])
      ),
      match = prepareQuery(query, { ...options, ignoreMedia: true }, conversation);
    for (const record of records)
      if (record.text && match(record)) {
        const flags = mediaFlags(record);
        for (const [type, flag] of mediaEntries) if (flags & flag) counts[type]++;
      }
    return counts;
  }
  function prepareQuery(
    query: RCSParsedQuery | string = '',
    {
      from = 'all',
      wholeWord = false,
      shortTermsWholeWord = true,
      dates = {},
      ignoreMedia = false
    }: RCSQueryOptions = {},
    conversation: RCSConversation = {}
  ): (record: RCSMatchRecord) => boolean {
    const parsed = typeof query === 'object' ? query : parseQuery(query),
      bounds = dateBounds(dates);
    if (parsed.invalid || bounds.invalid) return () => false;
    const matcher = textMatcher(parsed, { wholeWord, shortTermsWholeWord }),
      hasText = Boolean(compileExpr(exprFor(parsed), {}));
    const hasField = (node: RCSQueryNode): boolean =>
      node.type === 'field' ||
      (node.type === 'not' && hasField(node.child!)) ||
      (node.children || []).some(hasField);
    const fieldBoolean = (node: RCSQueryNode): boolean =>
      (node.type === 'not' && hasField(node.child!)) ||
      (node.type === 'field' && !node.legacy) ||
      (node.children || []).some(fieldBoolean);
    const structured = parsed.explicitBoolean || fieldBoolean(exprFor(parsed));
    const local =
      structured && ignoreMedia
        ? splitQuery(parsed, [
            'and',
            'or',
            'not',
            'term',
            'phrase',
            ...queryFields,
            'from',
            'after',
            'before'
          ]).server
        : parsed;
    const wantedMedia = ignoreMedia ? 0 : mediaQueryFlags(parsed);
    const start = Math.max(bounds.start, ...parsed.after.map((date) => dateBounds({ from: date }).start)),
      end = Math.min(bounds.end, ...parsed.before.map((date) => dateBounds({ from: date }).start));
    const dated = bounds.active || parsed.after.length > 0 || parsed.before.length > 0;
    return (record) => {
      const self =
        typeof record.authorSelf === 'boolean'
          ? record.authorSelf
          : record.sender === 'me' ||
            Boolean(conversation.owner && record.sender === conversation.owner) ||
            normalize(record.author) === 'you';
      if ((from === 'me' && !self) || (from === 'them' && self)) return false;
      if (structured) {
        const time =
          typeof record.timestamp === 'number'
            ? record.timestamp
            : new Date((record.timestamp ?? record.at) as string | number).getTime();
        if (bounds.active && !(Number.isFinite(time) && time >= bounds.start && time < bounds.end))
          return false;
        return matchRecord(
          local,
          {
            ...record,
            body: record.text ?? record.body,
            author: record.author || record.sender || conversation.name,
            authorSelf: self,
            created: record.created ?? (Number.isFinite(time) ? new Date(time).toISOString() : undefined)
          },
          { wholeWord, shortTermsWholeWord }
        );
      }
      // Multiple sender selections are alternatives; text and other filters
      // still narrow those senders together.
      if (
        parsed.from.length &&
        !parsed.from.some((sender) =>
          sender === 'me'
            ? self
            : sender === 'them'
              ? !self
              : !self &&
                (matches(record.author || record.sender, sender) ||
                  (Array.isArray(record.authorAliases) &&
                    record.authorAliases.some((alias) => matches(alias, sender))) ||
                  (!record.author && matches(conversation.name, sender)))
        )
      )
        return false;
      if (dated) {
        const time =
          typeof record.timestamp === 'number'
            ? record.timestamp
            : new Date((record.timestamp ?? record.at) as string | number).getTime();
        if (!(Number.isFinite(time) && time >= start && time < end)) return false;
      }
      const text = String(record.text || '');
      if (wantedMedia && (mediaFlags(record) & wantedMedia) !== wantedMedia) return false;
      // Keep normalization identical to highlighting. Sender normalization
      // strips u/ and whitespace, but message bodies must retain them.
      return !hasText || matcher(text);
    };
  }
  function matchesQuery(
    record: RCSMatchRecord,
    query: RCSParsedQuery | string = '',
    options: RCSQueryOptions = {},
    conversation: RCSConversation = {}
  ) {
    return prepareQuery(query, options, conversation)(record);
  }
  function highlightRanges(text: string, query: RCSParsedQuery | string = '', options: RCSMatchOptions = {}) {
    const parsed = typeof query === 'object' ? query : parseQuery(query);
    return queryRanges(text, needlesFor(parsed), options).ranges;
  }
  function relevanceScore(text: string, query: RCSParsedQuery | string = '', options: RCSMatchOptions = {}) {
    const parsed = typeof query === 'object' ? query : parseQuery(query),
      found = queryRanges(text, needlesFor(parsed), options);
    // AND matches all required terms. Coverage is primary; occurrences and
    // an early match break ties without admitting partial/OR results.
    return (
      found.matchedTerms * 1000000 +
      Math.min(
        999999,
        found.ranges.reduce((score, [start, end]) => score + end - start + (start === 0 ? 20 : 0), 0)
      )
    );
  }
  function messageSender(record: RCSMatchRecord, conversation: RCSConversation = {}) {
    const self =
      typeof record.authorSelf === 'boolean'
        ? record.authorSelf
        : normalize(record.author) === 'you' ||
          Boolean(conversation.owner && record.sender === conversation.owner);
    const group = conversation.type
      ? !['direct', 'reddit_titled_direct'].includes(conversation.type)
      : (conversation.participantIds?.length || conversation.participants?.length || 0) > 1;
    const label = self
      ? 'You'
      : record.author && !record.author.startsWith('@')
        ? record.author
        : 'Sender unavailable';
    return { self, group, label, prefix: self || group ? label + ': ' : '' };
  }
  function excerptWindow(length: number, first: RCSRange, max: number): RCSRange {
    let start = Math.max(0, first[0] - Math.floor(max / 3));
    const end = Math.min(length, Math.max(start + max, first[1]));
    if (end === length) start = Math.max(0, Math.min(first[0], end - max));
    return [start, end];
  }
  function formatExcerpt(text: string, length: number, offset: number, found: RCSRange[], max: number) {
    const first = found[0] || [0, 0];
    let [start, end] = excerptWindow(length, first, max);
    if (start && start < first[0]) {
      const space = text.indexOf(' ', start - offset);
      if (space !== -1 && space + offset < first[0]) start = offset + space + 1;
    }
    const prefix = start ? '…' : '',
      suffix = end < length ? '…' : '';
    return {
      text: prefix + text.slice(start - offset, end - offset) + suffix,
      ranges: found
        .filter(([a, b]) => b > start && a < end)
        .map(
          ([a, b]): RCSRange => [
            Math.max(a, start) - start + prefix.length,
            Math.min(b, end) - start + prefix.length
          ]
        )
    };
  }
  function excerpt(
    text: string | null | undefined,
    query: RCSParsedQuery | string = '',
    { wholeWord = false, shortTermsWholeWord = true, max = 160 }: RCSMatchOptions & { max?: number } = {}
  ) {
    text = String(text ?? '');
    const found = highlightRanges(text, query, { wholeWord, shortTermsWholeWord });
    return formatExcerpt(text, text.length, 0, found, Number.isFinite(max) ? Math.max(20, max) : 160);
  }
  const previewWidth = 240;
  function keepSearchPreview<T extends RCSMessageRecord>(
    record: T,
    query: RCSParsedQuery | string,
    options?: RCSMatchOptions & { sort?: string }
  ): T {
    const text = record.text || '';
    if (record.searchPreview || text.length <= previewWidth) return record;
    const found = highlightRanges(text, query, options),
      first = found[0] || [0, 0];
    const start = Math.max(0, Math.min(first[0] - Math.floor(previewWidth / 3), text.length - previewWidth));
    const end = Math.min(text.length, Math.max(first[1], first[0] + previewWidth));
    if (!start && end === text.length) return record;
    // Copy the slice so engines cannot retain the original string through a substring.
    const retained = JSON.parse(JSON.stringify(text.slice(start, end)));
    const ranges = found.filter(([a, b]) => b > start && a < end);
    if (ranges.length) ranges[0] = first;
    return {
      ...record,
      text: retained,
      searchPreview: { length: text.length, start, ranges, link: /(?:https?:\/\/|www\.)/i.test(text) },
      ...(options?.sort === 'relevant' ? { searchScore: relevanceScore(text, query, options) } : {})
    };
  }
  function searchExcerpt(
    record: RCSMessageRecord,
    query: RCSParsedQuery | string,
    options: RCSMatchOptions & { max?: number } = {}
  ) {
    const preview = record.searchPreview;
    if (!preview) return excerpt(record.text, query, options);
    return formatExcerpt(
      record.text!,
      preview.length,
      preview.start,
      preview.ranges,
      Math.max(20, Math.min(previewWidth, options.max || 160))
    );
  }
  function compactTime(timestamp: RCSTimestamp, now = Date.now()) {
    const date = new Date(timestamp),
      today = new Date(now);
    if (!Number.isFinite(date.getTime())) return '';
    const midnight = (value: Date) =>
        new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime(),
      age = Math.round((midnight(today) - midnight(date)) / 86400000);
    if (age === 0) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (age === 1) return 'Yesterday';
    if (age > 1 && age < 7) return date.toLocaleDateString(undefined, { weekday: 'short' });
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
    });
  }
  function dayKey(timestamp: RCSTimestamp) {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return '';
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  }
  function dayLabel(timestamp: RCSTimestamp, now = Date.now()) {
    const date = new Date(timestamp),
      today = new Date(now);
    if (!Number.isFinite(date.getTime())) return 'Date unavailable';
    const midnight = (value: Date) => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()),
      age = (midnight(today) - midnight(date)) / 86400000;
    if (age === 0) return 'Today';
    if (age === 1) return 'Yesterday';
    if (age > 1 && age < 7 && date.getFullYear() === today.getFullYear())
      return date.toLocaleDateString(undefined, { weekday: 'long' });
    return date.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
    });
  }
  function messageTime(
    timestamp: RCSTimestamp,
    { sort = 'newest', now = Date.now() }: { sort?: string; now?: number } = {}
  ) {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return '';
    const time = date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return sort === 'relevant' ? `${dayLabel(timestamp, now)}, ${time}` : time;
  }
  function fullTimestamp(timestamp: RCSTimestamp) {
    const date = new Date(timestamp);
    return Number.isFinite(date.getTime())
      ? date.toLocaleString(undefined, {
          weekday: 'short',
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        })
      : 'Date unavailable';
  }
  function sortRoomHits<T extends RCSMessageRecord>(
    hits: readonly T[],
    parsed: RCSParsedQuery | string,
    { sort, wholeWord }: { sort?: string; wholeWord?: boolean } = {}
  ): T[] {
    const direction = sort === 'oldest' ? 1 : -1;
    const order = hits.map((hit, index) => ({
      index,
      time: Date.parse(hit.timestamp as string) || 0,
      score: sort === 'relevant' ? (hit.searchScore ?? relevanceScore(hit.text!, parsed, { wholeWord })) : 0
    }));
    order.sort((a, b) => b.score - a.score || direction * (a.time - b.time));
    return order.map(({ index }) => hits[index]);
  }
  interface Speaker {
    sender: string;
    author: string | null | undefined;
    authorHistorical: boolean | undefined;
    authorUnavailable: boolean | undefined;
    authorSelf: boolean | null | undefined;
    avatar: string;
  }
  class MessageIndex implements RCSMessageIndex {
    declare limit: number;
    declare rooms: Map<string, Map<string, RCSMessageRecord>>;
    declare redacted: Map<string, Set<string>>;
    declare released: Set<string>;
    declare onEvict: (room: string) => void;
    declare speakers?: Map<string, Map<string, Speaker>>;
    constructor(limit = 5000, onEvict: (room: string) => void = () => {}) {
      this.limit = limit;
      this.rooms = new Map();
      this.redacted = new Map();
      this.released = new Set();
      this.onEvict = onEvict;
    }
    upsert(
      room: string,
      messages: readonly RCSMessageRecord[],
      {
        dom = false,
        authoritative = false,
        redacted = [],
        saved = false,
        visitSaved
      }: RCSMessageUpsertOptions = {}
    ) {
      const accepted = (message: RCSMessageRecord) =>
        !message.id?.startsWith('~') && !(dom && message.provisional);
      // Re-insert on every upsert so Map order is least-recently-used: the room on screen is never the one evicted.
      const index = this.rooms.get(room) || new Map<string, RCSMessageRecord>();
      this.rooms.delete(room);
      this.rooms.set(room, index);
      if (!this.redacted.has(room)) this.redacted.set(room, new Set());
      const removed = this.redacted.get(room)!;
      for (const id of redacted) {
        removed.add(id);
        index.delete(id);
      }
      const named = (author: unknown) =>
        typeof author === 'string' &&
        author.trim() &&
        !author.startsWith('@') &&
        !['[deleted]', 'Someone', 'Unknown sender', 'Message'].includes(author);
      // Speaker names are kept per room and updated from each upsert's messages, instead of being rebuilt from the
      // whole room on every upsert (the chat heartbeat upserts the visible messages every 1.8 s).
      this.speakers ||= new Map();
      let speakers = this.speakers.get(room)!;
      const fresh = !speakers;
      if (fresh) {
        speakers = new Map();
        this.speakers.set(room, speakers);
      }
      const rememberSpeaker = (message: RCSMessageRecord) => {
        if (!message.sender) return;
        const previous = speakers.get(message.sender);
        const knownName = named(message.author),
          author = knownName ? message.author : previous?.author;
        const authorHistorical = knownName ? message.authorHistorical : previous?.authorHistorical;
        const authorUnavailable = knownName ? message.authorUnavailable : previous?.authorUnavailable;
        const authorSelf = message.authorSelf ?? previous?.authorSelf,
          avatar = message.avatar || previous?.avatar || '';
        if (
          previous &&
          previous.author === author &&
          previous.authorHistorical === authorHistorical &&
          previous.authorUnavailable === authorUnavailable &&
          previous.authorSelf === authorSelf &&
          previous.avatar === avatar
        )
          return;
        speakers.set(message.sender, {
          sender: previous?.sender || message.sender,
          author,
          authorHistorical,
          authorUnavailable,
          authorSelf,
          avatar
        });
      };
      if (fresh) for (const message of index.values()) rememberSpeaker(message);
      for (const message of messages) if (accepted(message)) rememberSpeaker(message);
      for (const message of messages)
        if (message.id && message.text && accepted(message)) {
          if (removed.has(message.id)) continue;
          const previous = index.get(message.id);
          const sameSender = !message.sender || !previous?.sender || message.sender === previous.sender;
          const preserveHistorical =
            sameSender &&
            previous?.authorHistorical &&
            (!message.author || ['[deleted]', 'Someone'].includes(message.author));
          const preserveNamed = sameSender && named(previous?.author) && !named(message.author);
          const speaker = speakers.get((message.sender || previous?.sender)!),
            identity =
              preserveHistorical || preserveNamed
                ? previous!
                : !named(message.author) && named(speaker?.author)
                  ? speaker!
                  : message;
          const authorSelf =
            message.authorSelf ?? (sameSender ? previous?.authorSelf : undefined) ?? speaker?.authorSelf;
          const preserveBody = dom && previous?.authoritative;
          const author = authorSelf
            ? 'You'
            : identity.author || message.author || (sameSender ? previous?.author : '') || '';
          const avatar = message.avatar || (sameSender ? previous?.avatar : '') || speaker?.avatar || '';
          const record = {
            ...previous,
            ...message,
            ...(saved && message.roomId === room ? { roomId: room } : {}),
            text: preserveBody || previous?.text === message.text ? previous.text : message.text,
            author: author === speaker?.author ? speaker.author : author,
            authorSelf,
            authorHistorical:
              identity.authorHistorical ??
              message.authorHistorical ??
              (sameSender ? previous?.authorHistorical : undefined),
            authorUnavailable:
              message.authorUnavailable ??
              identity.authorUnavailable ??
              (sameSender ? previous?.authorUnavailable : undefined),
            sender: speaker?.sender || message.sender || previous?.sender,
            thread: message.thread ?? previous?.thread,
            avatar: avatar === speaker?.avatar ? speaker.avatar : avatar,
            timestamp: preserveBody ? previous.timestamp : message.timestamp || previous?.timestamp || ''
          };
          // A committed room snapshot can replace an identical native mirror.
          // Keep rows whose native facts still differ or include unsaved context.
          const storedCopy = saved && (!previous || (previous.authoritative === 'saved' && !previous.roomId));
          const confirmed =
            saved &&
            message.roomId === room &&
            previous &&
            sameSavedMessage(previous, message) &&
            sameSavedMessage(record, message);
          const unchanged =
            previous?.authoritative === 'saved' &&
            previous.roomId === room &&
            sameSavedMessage(record, previous);
          record.authoritative =
            storedCopy || confirmed || unchanged
              ? 'saved'
              : Boolean(authoritative || previous?.authoritative);
          if (visitSaved && record.authoritative === 'saved') {
            visitSaved(record);
            index.delete(message.id);
            this.released.add(room);
          } else index.set(message.id, record);
        }
      if (saved && !visitSaved) this.released.delete(room);
      while (index.size > this.limit) index.delete(index.keys().next().value!);
      // Keep no more than 20 conversations in memory.
      while (this.rooms.size > 20) {
        this.drop(this.rooms.keys().next().value!);
      }
    }
    releaseSaved(room: string) {
      const records = this.rooms.get(room);
      if (!records) return;
      const size = records.size;
      for (const [id, record] of records) if (record.authoritative === 'saved') records.delete(id);
      if (records.size !== size) this.released.add(room);
    }
    drop(room: string) {
      this.rooms.delete(room);
      this.redacted.delete(room);
      this.speakers?.delete(room);
      this.released.delete(room);
      this.onEvict(room);
    }
    search(
      room: string,
      query: string | RCSParsedQuery,
      dates: RCSDateWindow = {},
      options: RCSQueryOptions = {}
    ) {
      const match = prepareQuery(query, { ...options, dates });
      const hits: RCSMessageRecord[] = [];
      for (const message of this.rooms.get(room)?.values() || []) if (match(message)) hits.push(message);
      return hits;
    }
    replace(
      room: string,
      messages: readonly RCSMessageRecord[],
      metadata: { redacted?: Iterable<string> } = {}
    ) {
      const previous = this.rooms.get(room);
      this.rooms.delete(room);
      if (previous) this.rooms.set(room, previous);
      this.upsert(room, messages, { authoritative: true, redacted: metadata.redacted || [] });
      const ids = new Set(
        messages.filter((message) => message.id && message.text).map((message) => message.id)
      );
      for (const id of this.rooms.get(room)!.keys()) if (!ids.has(id)) this.rooms.get(room)!.delete(id);
      this.released.delete(room);
    }
    clear() {
      this.rooms.clear();
      this.redacted.clear();
      this.speakers?.clear();
      this.released.clear();
    }
  }
  const savedMessageStrings: (keyof RCSMessageRecord)[] = [
    'text',
    'author',
    'sender',
    'avatar',
    'timestamp',
    'attachmentType',
    'attachmentMime',
    'attachmentPreview'
  ];
  const savedMessageFlags: (keyof RCSMessageRecord)[] = [
    'authorSelf',
    'authorHistorical',
    'authorUnavailable',
    'thread'
  ];
  function sameSavedMessage(first: RCSMessageRecord, second: RCSMessageRecord) {
    return (
      savedMessageStrings.every((key) => (first[key] || '') === (second[key] || '')) &&
      savedMessageFlags.every((key) => Boolean(first[key]) === Boolean(second[key])) &&
      (first.attachmentWidth || 0) === (second.attachmentWidth || 0) &&
      (first.attachmentHeight || 0) === (second.attachmentHeight || 0) &&
      (!first.threadRoot || first.threadRoot === second.threadRoot) &&
      (first.authorAliases?.length || 0) === (second.authorAliases?.length || 0) &&
      (first.authorAliases || []).every((alias, i) => alias === second.authorAliases![i])
    );
  }
  // One list of search tips for every search box, cut down to the fields that box supports.
  // Each tip: the syntax, what it does and an example that can be put into the box.
  function searchTips({ fields = [] }: { fields?: readonly string[] } = {}) {
    const has = new Set(fields.map(canonicalField));
    const tips = [
      { syntax: 'words', meaning: 'All words must match', example: 'battery laptop' },
      { syntax: '"exact phrase"', meaning: 'Match the exact phrase', example: '"battery health"' },
      { syntax: 'OR', meaning: 'Either side matches', example: 'laptop OR notebook' },
      { syntax: '-word, NOT', meaning: 'Leave out matches', example: 'laptop -gaming' },
      { syntax: '( )', meaning: 'Group alternatives', example: '(rog OR legion) -used' },
      { field: 'title', syntax: 'title:', meaning: 'Words in the title', example: 'title:review' },
      { field: 'body', syntax: 'body:', meaning: 'Words in the text', example: 'body:warranty' },
      { field: 'author', syntax: 'author:, u/', meaning: 'By one person', example: 'u/spez' },
      { field: 'subreddit', syntax: 'subreddit:, r/', meaning: 'In one community', example: 'r/termux' },
      { field: 'site', syntax: 'site:', meaning: 'Links to a website', example: 'site:github.com' },
      { field: 'flair', syntax: 'flair:', meaning: 'Posts with a flair', example: 'flair:Help' },
      { field: 'type', syntax: 'type:', meaning: 'Post type: text, image, link…', example: 'type:image' },
      {
        field: 'nsfw',
        syntax: 'nsfw:, spoiler:',
        meaning: 'Only or no NSFW or spoiler posts',
        example: 'nsfw:no'
      }
    ];
    return {
      tips: tips.filter((tip) => !tip.field || has.has(tip.field)),
      note: 'Words use AND. NOT binds first, then OR, then AND, so a b OR c means a AND (b OR c). Only uppercase AND, OR and NOT are operators.'
    };
  }
  // Compile a query once into a guaranteed-superset prefilter plan plus zero-allocation
  // pre-folded evaluators that match prepareQuery semantics identically.
  function compilePlan(
    query: RCSParsedQuery | string | null = '',
    { from = 'all', wholeWord = false, shortTermsWholeWord = true, dates = {} }: RCSQueryOptions = {}
  ): RCSCompiledPlan {
    const parsed = typeof query === 'object' && query !== null ? query : parseQuery(query as string),
      bounds = dateBounds(dates);
    if (parsed.invalid || bounds.invalid) {
      const never = () => false;
      return {
        invalid: true,
        impossible: true,
        parsed,
        structured: false,
        timeRange: { start: Infinity, end: -Infinity, active: true },
        requiredNeedles: [],
        requiredMediaMask: 0,
        fromMode: from,
        anySenders: null,
        roomPruneSenders: null,
        needsSenderIdentity: false,
        needsSenderInfo: from !== 'all',
        matchIgnoreMedia: never,
        matchFinal: never
      };
    }
    const opts = { wholeWord, shortTermsWholeWord };
    const root = exprFor(parsed);
    const hasField = (node: RCSQueryNode): boolean =>
      node.type === 'field' ||
      (node.type === 'not' && hasField(node.child!)) ||
      (node.children || []).some(hasField);
    const hasFromField = (node: RCSQueryNode | null | undefined): boolean =>
      Boolean(
        node &&
          ((node.type === 'field' && node.field === 'from') ||
            (node.type === 'not' && hasFromField(node.child)) ||
            (node.children || []).some(hasFromField))
      );
    const fieldBoolean = (node: RCSQueryNode): boolean =>
      (node.type === 'not' && hasField(node.child!)) ||
      (node.type === 'field' && !node.legacy) ||
      (node.children || []).some(fieldBoolean);
    const structured = parsed.explicitBoolean || fieldBoolean(root);
    const needsSenderIdentity = Boolean(parsed.from.length || hasFromField(root));
    const needsSenderInfo = Boolean(from !== 'all' || needsSenderIdentity);

    // Extract guaranteed-superset required needles (longest first for fastest rejection).
    type Needle = { needle: string; bounded: boolean };
    function extractNeedles(node: RCSQueryNode | null | undefined): Needle[] {
      if (!node || node.type === 'not' || node.type === 'field') return [];
      if (node.type === 'term' || node.type === 'phrase') {
        const needle = normalize(node.text);
        return needle ? [{ needle, bounded: requiresBoundary(needle, opts) }] : [];
      }
      const children = node.children || [];
      if (!children.length) return [];
      if (node.type === 'and') {
        const byKey = new Map<string, Needle>();
        for (const child of children)
          for (const item of extractNeedles(child))
            byKey.set(item.needle + '\0' + (item.bounded ? 1 : 0), item);
        return [...byKey.values()];
      }
      // OR: only needles required by EVERY branch stay required.
      const branchSets = children.map(extractNeedles);
      if (branchSets.some((list) => !list.length)) return [];
      return branchSets[0].filter((item) =>
        branchSets
          .slice(1)
          .every((other) =>
            other.some(
              (candidate) => candidate.needle === item.needle && (!item.bounded || candidate.bounded)
            )
          )
      );
    }
    const requiredNeedles = extractNeedles(root).sort((a, b) => b.needle.length - a.needle.length);

    // Extract unconditional AND time bounds (never from inside OR/NOT).
    let start = bounds.start,
      end = bounds.end;
    const topChildren = root.type === 'and' ? root.children! : [root];
    if (!structured) {
      for (const d of parsed.after) start = Math.max(start, dateBounds({ from: d }).start);
      for (const d of parsed.before) end = Math.min(end, dateBounds({ from: d }).start);
    } else {
      for (const node of topChildren) {
        if (node.type === 'field' && node.field === 'after')
          start = Math.max(start, dateBounds({ from: node.value }).start);
        else if (node.type === 'field' && node.field === 'before')
          end = Math.min(end, dateBounds({ from: node.value }).start);
      }
    }
    const timeActive = Number.isFinite(start) || Number.isFinite(end);
    const impossible = start >= end;

    // Extract unconditional AND media mask for final match (0 for ignoreMedia).
    function extractMediaMask(node: RCSQueryNode | null | undefined): number {
      if (!node || node.type === 'not') return 0;
      if (node.type === 'field' && node.field === 'has') {
        const k = normalize(node.value).replace(/s$/, '');
        return mediaKinds[k as keyof typeof mediaKinds] || 0;
      }
      const children = node.children || [];
      if (!children.length) return 0;
      if (node.type === 'and') return children.reduce((mask, child) => mask | extractMediaMask(child), 0);
      if (node.type === 'or') return children.reduce((mask, child) => mask & extractMediaMask(child), ~0);
      return 0;
    }
    const requiredMediaMask = structured ? extractMediaMask(root) : mediaQueryFlags(parsed);

    // Extract unconditional sender prefilter (superset).
    let anySenders: string[] | null = null;
    if (!structured && parsed.from.length) {
      anySenders = [...parsed.from];
    } else if (structured) {
      // Collect top-level AND `from:` or pure-`from:` OR branches.
      const senderClauses: string[][] = [];
      for (const node of topChildren) {
        if (node.type === 'field' && node.field === 'from') senderClauses.push([normalize(node.value)]);
        else if (
          node.type === 'or' &&
          node.children?.length &&
          node.children.every((c) => c.type === 'field' && c.field === 'from')
        )
          senderClauses.push(node.children.map((c) => normalize(c.value)));
      }
      // Single clause or pick the tightest clause as a superset prefilter.
      if (senderClauses.length) anySenders = senderClauses.sort((a, b) => a.length - b.length)[0];
    }
    const roomPruneSenders =
      anySenders && anySenders.every((s) => s !== 'me' && s !== 'them') ? anySenders : null;

    // Helper: evaluate a sender against a single `from:` value.
    const senderMatches = (senderInfo: RCSSenderInfo | null | undefined, wanted: string): boolean => {
      const self = Boolean(senderInfo!.self);
      if (wanted === 'me') return self;
      if (wanted === 'them') return !self;
      if (self) return false;
      if (matches(senderInfo!.author || senderInfo!.sender, wanted)) return true;
      if (senderInfo!.aliases?.length)
        for (const alias of senderInfo!.aliases) if (matches(alias, wanted)) return true;
      return false;
    };

    // Compile zero-allocation evaluators over (foldedText, numericTime, mediaBitmask, senderInfo).
    const compileNode = (node: RCSQueryNode | null | undefined, ignoreMedia: boolean): RCSPlanEvaluator => {
      if (!node) return () => true;
      if (node.type === 'term' || node.type === 'phrase') {
        const needle = normalize(node.text);
        if (!needle) return () => true;
        const bounded = requiresBoundary(needle, opts);
        return (folded) => wordAt(folded, needle, bounded);
      }
      if (node.type === 'not') {
        const child = compileNode(node.child, ignoreMedia);
        return (folded, time, flags, senderInfo) => !child(folded, time, flags, senderInfo);
      }
      if (node.type === 'field') {
        const { field, value } = node as FieldNode,
          wanted = normalize(value);
        if (field === 'after') {
          const bound = dateBounds({ from: value }).start;
          return (_f, time) => Number.isFinite(time) && time >= bound;
        }
        if (field === 'before') {
          const bound = dateBounds({ from: value }).start;
          return (_f, time) => Number.isFinite(time) && time < bound;
        }
        if (field === 'from') return (_f, _t, _fl, senderInfo) => senderMatches(senderInfo, wanted);
        if (field === 'has') {
          if (ignoreMedia) return () => true;
          const bit = mediaKinds[wanted.replace(/s$/, '') as keyof typeof mediaKinds] || 0;
          return (_f, _t, flags) => Boolean(flags & bit);
        }
        return () => false;
      }
      const children = (node.children || []).map((child) => compileNode(child, ignoreMedia));
      if (!children.length) return () => true;
      if (children.length === 1) return children[0];
      return node.type === 'or'
        ? (folded, time, flags, senderInfo) => children.some((fn) => fn(folded, time, flags, senderInfo))
        : (folded, time, flags, senderInfo) => children.every((fn) => fn(folded, time, flags, senderInfo));
    };

    const buildEvaluator = (ignoreMedia: boolean): RCSPlanEvaluator => {
      if (impossible) return () => false;
      if (structured) {
        const local = ignoreMedia
          ? splitQuery(parsed, [
              'and',
              'or',
              'not',
              'term',
              'phrase',
              ...queryFields,
              'from',
              'after',
              'before'
            ]).server
          : parsed;
        const evalAst = compileNode(exprFor(local), false);
        return (folded, time, flags, senderInfo) => {
          if (from !== 'all') {
            const self = Boolean(senderInfo?.self);
            if ((from === 'me' && !self) || (from === 'them' && self)) return false;
          }
          if (bounds.active && !(Number.isFinite(time) && time >= bounds.start && time < bounds.end))
            return false;
          return evalAst(folded, time, flags, senderInfo);
        };
      }
      const textTest = compileExpr(root, opts);
      const mediaMask = ignoreMedia ? 0 : requiredMediaMask;
      const fromList = parsed.from;
      return (folded, time, flags, senderInfo) => {
        if (from !== 'all') {
          const self = Boolean(senderInfo?.self);
          if ((from === 'me' && !self) || (from === 'them' && self)) return false;
        }
        if (fromList.length && !fromList.some((wanted) => senderMatches(senderInfo, wanted))) return false;
        if (timeActive && !(Number.isFinite(time) && time >= start && time < end)) return false;
        if (mediaMask && (flags & mediaMask) !== mediaMask) return false;
        return !textTest || textTest(folded);
      };
    };

    return {
      invalid: false,
      impossible,
      parsed,
      structured,
      timeRange: { start, end, active: timeActive },
      requiredNeedles,
      requiredMediaMask,
      fromMode: from,
      anySenders,
      roomPruneSenders,
      needsSenderIdentity,
      needsSenderInfo,
      matchIgnoreMedia: buildEvaluator(true),
      matchFinal: buildEvaluator(false)
    };
  }
  globalThis.RCSCore = Object.freeze({
    searchTips,
    normalize,
    matches,
    ranges,
    dateBounds,
    parseQuery,
    matchesText,
    matchRecord,
    toArchiveQuery,
    toRedditQuery,
    splitQuery,
    prepareQuery,
    compilePlan,
    foldedValue,
    wordAt,
    requiresBoundary,
    mediaKinds,
    mediaFlags,
    mediaQueryFlags,
    countMediaTypes,
    matchesQuery,
    highlightRanges,
    relevanceScore,
    messageSender,
    excerpt,
    keepSearchPreview,
    searchExcerpt,
    compactTime,
    dayKey,
    dayLabel,
    messageTime,
    fullTimestamp,
    sortRoomHits,
    MessageIndex
  });
})();
