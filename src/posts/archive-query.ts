/* Content-side archive search helper (isolated world). Talks to the background archive client; persists nothing. */
export type ArchiveMessage = Record<string, unknown>;
export interface ArchiveReply {
  ok?: boolean;
  error?: string;
  code?: string;
  retryAt?: number;
  posts?: RTNormalizedPost[];
  buckets?: { key: string; count?: number | string }[];
  subreddit?: { description?: string } & Record<string, unknown>;
  hasMore?: boolean;
  cursor?: string | null;
  cursorStalled?: boolean;
}
export type ArchiveSend = (message: ArchiveMessage) => Promise<ArchiveReply | null | undefined>;
export interface ArchiveSearchPage {
  items: RTNormalizedPost[];
  searchedBackTo: number | null | undefined;
  hasMore: boolean;
  serverFiltered: boolean;
  cursor: string | null;
  stalled: boolean;
  scanned: number;
  mode: string;
  textLocal: boolean;
}
export interface ArchiveSearchOptions {
  kind?: string;
  author?: string;
  subreddit?: string;
  parsed?: RCSParsedQuery | { text?: string } | string | null;
  text?: string;
  after?: number | null;
  before?: number | null;
  sort?: string;
  cursor?: string | number | null;
  postTypes?: string[];
  flair?: string;
  over18?: boolean;
  maxPages?: number;
  signal?: AbortSignal;
  send?: ArchiveSend;
  titles?: boolean;
  textLocal?: boolean;
}
export interface ArchiveAggregateOptions {
  kind?: string;
  author?: string;
  subreddit?: string;
  by?: string;
  after?: number | null;
  before?: number | null;
  signal?: AbortSignal;
  send?: ArchiveSend;
}
export interface ArchiveQueryApi {
  search(options?: ArchiveSearchOptions): AsyncGenerator<ArchiveSearchPage, void, undefined>;
  aggregate(options?: ArchiveAggregateOptions): Promise<ArchiveReply | null | undefined>;
  subreddit(name: string, send?: ArchiveSend, signal?: AbortSignal): Promise<ArchiveReply | null | undefined>;
  clear(): void;
}
type Parsed = RCSParsedQuery | { text?: string } | string | null | undefined;
type ArchiveFlight = { promise: Promise<ArchiveReply | null | undefined>; signals: AbortSignal[] };
type ArchiveParams = Record<string, string | number | boolean>;
type ArchiveFailure = Error & { code?: string; retryAt?: number };
type ParsedQuery = RCSParsedQuery & { text?: string };
type ArchiveCore = NonNullable<typeof RCSCore> & {
  toArchiveQuery?(parsed: Parsed): string;
  matchesText?(parsed: Parsed, haystack: unknown): boolean;
};

(() => {
  'use strict';
  const ttl = 600000,
    maxEntries = 50,
    maxBytes = 4 * 1024 * 1024,
    cache = new Map<string, { value: ArchiveReply | null | undefined; expires: number; bytes: number }>(),
    inflightBySend = new WeakMap<ArchiveSend, Map<string, ArchiveFlight>>();
  let cacheBytes = 0;
  function estimateBytes(response: ArchiveReply | null | undefined) {
    let bytes = 256;
    if (Array.isArray(response?.posts)) {
      for (const p of response.posts as (RTNormalizedPost &
        Record<'selftext' | 'selftext_html' | 'body_html', string | undefined>)[]) {
        bytes +=
          256 +
          (p?.title?.length || 0) * 2 +
          (p?.body?.length || 0) * 2 +
          (p?.bodyHtml?.length || 0) * 2 +
          (p?.selftext?.length || 0) * 2 +
          (p?.selftext_html?.length || 0) * 2 +
          (p?.body_html?.length || 0) * 2;
      }
    } else if (Array.isArray(response?.buckets)) {
      bytes += response.buckets.length * 64;
    } else if (response?.subreddit) {
      bytes += (response.subreddit.description?.length || 0) * 2 + 512;
    }
    return bytes;
  }
  function dropCacheEntry(id: string, entry: { bytes: number } | undefined) {
    cache.delete(id);
    cacheBytes = Math.max(0, cacheBytes - (entry?.bytes || 0));
  }
  // Same message scope and 16 s guard as post-discovery's archive reads.
  function defaultSend(message: ArchiveMessage): Promise<ArchiveReply | null | undefined> {
    let timer: ReturnType<typeof setTimeout>;
    return Promise.race([
      chrome.runtime.sendMessage({ scope: 'rt-posts', ...message, pageUrl: location.href }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(Object.assign(Error('Archive request took too long. Try again.'), { code: 'timeout' })),
          16000
        );
      })
    ]).finally(() => clearTimeout(timer));
  }
  const clean = (message: ArchiveMessage) =>
    Object.fromEntries(Object.entries(message).filter(([, value]) => value != null));
  // Per-tab, in memory, 10 minutes, bounded by count and byte budget. Only successful, non-aborted answers are kept.
  async function ask(
    send: ArchiveSend | undefined,
    message: ArchiveMessage,
    signal?: AbortSignal
  ): Promise<ArchiveReply | null | undefined> {
    if (signal?.aborted) return null;
    message = clean(message);
    const key = JSON.stringify(
        Object.keys(message)
          .sort()
          .map((name) => [name, message[name]])
      ),
      now = Date.now();
    for (const [id, entry] of cache) if (entry.expires <= now) dropCacheEntry(id, entry);
    const saved = cache.get(key);
    if (saved) return saved.value;
    const sender = send || defaultSend;
    let pendingMap = inflightBySend.get(sender);
    if (!pendingMap) {
      pendingMap = new Map<string, ArchiveFlight>();
      inflightBySend.set(sender, pendingMap);
    }
    let flight: ArchiveFlight | undefined = pendingMap.get(key);
    if (!flight) {
      const signals: AbortSignal[] = [];
      const promise = Promise.resolve()
        .then(() => sender(message))
        .then((response) => {
          if (!response?.ok)
            throw Object.assign(Error(response?.error || 'Archive unavailable.'), {
              code: response?.code,
              retryAt: response?.retryAt
            });
          const anyActive = !signals.length || signals.some((s) => !s?.aborted);
          if (anyActive) {
            const bytes = estimateBytes(response);
            if (bytes <= maxBytes / 2) {
              const ts = Date.now();
              const prev = cache.get(key);
              if (prev) dropCacheEntry(key, prev);
              while (cache.size >= maxEntries || (cacheBytes + bytes > maxBytes && cache.size > 0)) {
                const oldest = cache.entries().next().value!;
                dropCacheEntry(oldest[0], oldest[1]);
              }
              cache.set(key, { value: response, expires: ts + ttl, bytes });
              cacheBytes += bytes;
            }
          }
          return response;
        })
        .finally(() => {
          if (pendingMap!.get(key) === flight) pendingMap!.delete(key);
        });
      flight = { promise, signals };
      pendingMap.set(key, flight);
    }
    if (signal) flight.signals.push(signal);
    return flight.promise;
  }
  // WS1 (search-core) provides toArchiveQuery/matchesText. Until it lands, fall back to a plain case-insensitive AND of words.
  const words = (text?: unknown) =>
    [
      ...String(text || '')
        .toLowerCase()
        .matchAll(/"([^"]+)"|(\S+)/g)
    ]
      .map((match) => match[1] || match[2])
      .filter((word) => word && word !== 'or' && !word.startsWith('-'));
  const parsedText = (parsed: Parsed) =>
    typeof parsed === 'string' ? parsed : (parsed as ParsedQuery)?.text || '';
  function toQuery(parsed: Parsed) {
    const core = globalThis.RCSCore as ArchiveCore | undefined;
    if (typeof core?.toArchiveQuery === 'function') return String(core.toArchiveQuery(parsed) || '').trim();
    return parsedText(parsed).trim();
  }
  function matches(parsed: Parsed, haystack: unknown) {
    const core = globalThis.RCSCore as ArchiveCore | undefined;
    if (typeof core?.matchesText === 'function') return Boolean(core.matchesText(parsed, haystack));
    const lower = String(haystack || '').toLowerCase();
    return words(parsedText(parsed)).every((word) => lower.includes(word));
  }
  // Documented parameters: api/README.md, Posts and comments / Search.
  // Only unconditional positive fields can narrow a flat parameter request.
  // URL is deliberately local: the API's prefix match is narrower than url:'s
  // substring predicate. Site, self and type have no documented parameters.
  function projection(
    parsed: Parsed,
    {
      kind,
      author,
      subreddit,
      after,
      before
    }: {
      kind?: string;
      author?: string;
      subreddit?: string;
      after?: number | null;
      before?: number | null;
    } = {}
  ) {
    const core = globalThis.RCSCore as ArchiveCore | undefined,
      params: ArchiveParams = {};
    if (!(parsed as ParsedQuery)?.expr || !core?.splitQuery)
      return { params, query: toQuery(parsed), residual: false };
    const split = core.splitQuery(
      parsed as ParsedQuery,
      kind === 'comment' ? ['and', 'or', 'not', 'term', 'phrase'] : ['and', 'term', 'phrase']
    );
    let query = toQuery(split.server),
      residual = split.residual;
    if (query.length > 256 || /[\u0000-\u001f\u007f]/.test(query)) {
      query = '';
      residual = true;
    }
    const nodes: RCSQueryNode[] = [];
    const collect = (node: RCSQueryNode) => {
      if (node.type === 'and') node.children!.forEach(collect);
      else if (node.type === 'field') nodes.push(node);
    };
    collect((parsed as ParsedQuery).expr);
    for (const node of nodes) {
      const { field, value } = node as RCSQueryNode & { field: string; value: string };
      if (value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) continue;
      if (field === 'subreddit' && !subreddit && !params.subreddit) params.subreddit = value;
      if (field === 'author' && !author && !params.author) params.author = value;
      if (field === 'before' || field === 'after') {
        // Core dates use local midnight; archive cursors are exclusive seconds.
        const time = core.dateBounds({ from: value }).start / 1000;
        // Dates outside the broker's cursor range stay local.
        if (field === 'before' && time > 0 && time <= 32503680000)
          before = Math.min(before ?? Infinity, time);
        else if (field === 'after' && time > 1 && time <= 32503680000) after = Math.max(after ?? 0, time - 1);
      }
      if (kind === 'comment') {
        // body also carries unqualified text, so do not overwrite it.
        if (field === 'body' && !query && !params.body) {
          // PostgreSQL websearch treats OR, '-' and spaces as syntax. A field
          // value is literal text, so quote it through the shared serializer.
          const literal = core.parseQuery('"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"');
          const body = core.toArchiveQuery!(literal);
          if (body && body.length <= 256) params.body = body;
        }
      } else {
        const key = (
          {
            title: 'title',
            body: 'selftext',
            flair: 'link_flair_text',
            nsfw: 'over_18',
            spoiler: 'spoiler'
          } as Record<string, string | undefined>
        )[field];
        if (key && params[key] == null)
          params[key] = ['nsfw', 'spoiler'].includes(field) ? value.toLowerCase() === 'yes' : value;
      }
    }
    if (after != null) params.after = after;
    if (before != null) params.before = before;
    // Fields are always verified locally, including server keyword semantics.
    return { params, query, residual: residual || Boolean((parsed as ParsedQuery).hasOperators) };
  }
  // Streams pages of {items, searchedBackTo, hasMore, serverFiltered, cursor, stalled, mode}. At most maxPages archive requests per call;
  // pass the last page's cursor back as `cursor` to search older (desc) or newer (asc). hasMore is never false unless the archive said so.
  // textLocal: an earlier call already found text search unavailable for this scope; scan without re-asking the server.
  async function* search({
    kind,
    author,
    subreddit,
    parsed,
    text,
    after,
    before,
    sort = 'desc',
    cursor,
    postTypes,
    flair,
    over18,
    maxPages = 10,
    signal,
    send,
    titles = false,
    textLocal = false
  }: ArchiveSearchOptions = {}): AsyncGenerator<ArchiveSearchPage, void, undefined> {
    parsed = parsed ?? (text ? (globalThis.RCSCore?.parseQuery?.(text) ?? { text }) : null);
    if ((parsed as ParsedQuery | null)?.invalid) return;
    const plan = projection(parsed, { kind, author, subreddit, after, before }),
      query = plan.query,
      asc = sort === 'asc',
      types = kind === 'post' && postTypes?.length ? new Set(postTypes) : null;
    const flairFilter = kind === 'post' && typeof flair === 'string' && flair.trim() ? flair.trim() : '';
    const nsfwFilter = kind === 'post' && typeof over18 === 'boolean' ? over18 : null;
    const extraParams: ArchiveParams = {};
    if (flairFilter && flairFilter.length <= 256 && !/[\u0000-\u001f\u007f]/.test(flairFilter))
      extraParams.link_flair_text = flairFilter;
    if (nsfwFilter != null) extraParams.over_18 = nsfwFilter;
    const baseParams = { ...extraParams, ...plan.params };
    after = (plan.params.after as number | undefined) ?? after;
    before = (plan.params.before as number | undefined) ?? before;
    // Cursors overlap the boundary second, so a page can repeat the previous page's edge items; drop repeats within a call.
    let local = textLocal === true,
      position = cursor ?? (asc ? after : before),
      reached: number | null = null,
      pages = 0;
    const seen = new Set<string>();
    while (pages < maxPages) {
      if (signal?.aborted) return;
      const params = { ...baseParams };
      if (local) for (const key of ['title', 'selftext', 'body', 'link_flair_text']) delete params[key];
      const message = {
        action: 'archive-search',
        kind,
        ...params,
        ...(titles && kind === 'comment' ? { titles: true } : {}),
        author: author ?? params.author,
        subreddit: subreddit ?? params.subreddit,
        sort,
        after: asc ? position : after,
        before: asc ? before : position,
        query: local ? undefined : query || undefined
      };
      let response: ArchiveReply | null | undefined;
      try {
        response = await ask(send, message, signal);
      } catch (error) {
        // A very active scope can time out on text (in the broker, or past this helper's own guard): scan without it and match locally within the page budget.
        if (
          ['text-search-unavailable', 'timeout'].includes((error as ArchiveFailure).code!) &&
          (query || ['title', 'selftext', 'body', 'link_flair_text'].some((key) => baseParams[key])) &&
          !local
        ) {
          local = true;
          continue;
        }
        throw error;
      }
      if (signal?.aborted || !response) return;
      pages++;
      const posts = response.posts || [],
        times = posts.map((post) => post.created);
      if (times.length) reached = asc ? Math.max(...times) : Math.min(...times);
      const scan = local || plan.residual;
      const match = (post: RTNormalizedPost) =>
        globalThis.RCSCore?.matchRecord && globalThis.RTPostModel?.searchRecord
          ? globalThis.RCSCore.matchRecord(
              parsed as RCSParsedQuery,
              globalThis.RTPostModel.searchRecord(post)
            )
          : matches(parsed, post.kind === 'comment' ? post.body : post.title + ' ' + post.body);
      const items = posts.filter(
        (post) =>
          !seen.has(post.fullname || post.id) &&
          seen.add(post.fullname || post.id) &&
          (!scan || !parsed || match(post)) &&
          (!types || types.has(post.postType!)) &&
          (!flairFilter ||
            String(post.flair || '')
              .trim()
              .toLowerCase() === flairFilter.toLowerCase()) &&
          (nsfwFilter == null || Boolean(post.over18) === nsfwFilter)
      );
      const stalled = response.cursorStalled === true,
        more = response.hasMore === true;
      yield {
        items,
        searchedBackTo: reached,
        hasMore: more,
        serverFiltered: !local && Boolean(query || Object.keys(baseParams).length),
        cursor: more ? (response.cursor ?? null) : null,
        stalled,
        scanned: posts.length,
        mode: scan || (flairFilter && !extraParams.link_flair_text) ? 'local' : 'server',
        textLocal: local
      };
      if (!more || stalled || response.cursor == null) return;
      position = response.cursor;
    }
  }
  function aggregate({
    kind,
    author,
    subreddit,
    by,
    after,
    before,
    send,
    signal
  }: ArchiveAggregateOptions = {}) {
    return ask(send, { action: 'archive-aggregate', kind, author, subreddit, by, after, before }, signal);
  }
  const subreddit = (name: string, send?: ArchiveSend, signal?: AbortSignal) =>
    ask(send, { action: 'archive-subreddit', name }, signal);
  const clear = () => {
    cache.clear();
    cacheBytes = 0;
  };
  globalThis.RTArchiveQuery = Object.freeze({ search, aggregate, subreddit, clear });
})();
