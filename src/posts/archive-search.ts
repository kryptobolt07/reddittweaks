/* Archive handlers for text search, aggregates, subreddit metadata and feed authors. */
import {
  ArchiveSubredditInfo,
  BrokerFail,
  BrokerMessage,
  BrokerResponse,
  BrokerSender,
  NormalizedEntry,
  PostItem,
  archiveFetch,
  cached,
  disabled,
  enabled,
  env,
  fail,
  fillCommentTitles,
  limit,
  pending,
  rememberCached,
  subscribers
} from './archive-http';
// --- Archive search layer: text search, aggregates, subreddit metadata. Same slot, cooldown, backoff, timeout and size bound as request().
// A second source (e.g. a PullPush adapter) would plug in here by returning the same shapes; none is configured.
export const searchSubreddit = /^[A-Za-z0-9_]{2,21}$/,
  searchTtl = 30000;
export const validTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 32503680000;
// Any page of the signed-in Reddit site may use these reads; scoped data (author/subreddit) is validated per message.
export function redditSender(sender: BrokerSender) {
  if (
    sender?.id !== chrome.runtime.id ||
    (sender.frameId != null && sender.frameId !== 0) ||
    !Number.isInteger(sender.tab?.id)
  )
    return false;
  try {
    const url = new URL(sender.url!);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      ['reddit.com', 'www.reddit.com'].includes(url.hostname) &&
      (!sender.origin || sender.origin === url.origin)
    );
  } catch {
    return false;
  }
}
// Validated scope shared by search and aggregate. Returns an error response or {kind,author,subreddit}.
export type ScopeOk = { ok?: undefined; kind: 'post' | 'comment'; author?: string; subreddit?: string };
export function searchScope(message: BrokerMessage): BrokerFail | ScopeOk {
  const kind = message.kind as 'post' | 'comment';
  if (!['post', 'comment'].includes(kind)) return fail('Invalid content type.', 'invalid-request');
  const author = message.author,
    subreddit = message.subreddit;
  if (
    (author != null && !env.Model.validateUsername(author)) ||
    (subreddit != null && (typeof subreddit !== 'string' || !searchSubreddit.test(subreddit)))
  )
    return fail('Invalid archive scope.', 'invalid-request');
  if (author == null && subreddit == null)
    return fail('An author or subreddit is required.', 'invalid-request');
  for (const key of ['after', 'before'])
    if (message[key] != null && !validTime(message[key]))
      return fail('Invalid archive cursor.', 'invalid-request');
  return {
    kind,
    author: (author as string | undefined)?.toLowerCase(),
    subreddit: (subreddit as string | undefined)?.toLowerCase()
  };
}
export async function cachedSearch(key: string, run: () => Promise<BrokerResponse>): Promise<BrokerResponse> {
  const saved = cached(key);
  if (saved) return saved.value;
  if (pending.has(key)) return pending.get(key)!;
  if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
  const operation = run();
  pending.set(key, operation);
  try {
    const value = await operation;
    if (!(await enabled())) return disabled();
    if (value.ok) {
      rememberCached(key, value, searchTtl);
    }
    return value;
  } finally {
    pending.delete(key);
  }
}
export async function archiveSearch(message: BrokerMessage, sender: BrokerSender): Promise<BrokerResponse> {
  if (!redditSender(sender)) return fail('Archive search requires a Reddit page.', 'forbidden');
  const scope = searchScope(message);
  if (scope.ok === false) return scope as BrokerFail;
  const sort = (message.sort == null ? 'desc' : message.sort) as string,
    query = message.query;
  if (!['desc', 'asc'].includes(sort)) return fail('Invalid sort.', 'invalid-request');
  const textKeys =
      (scope as ScopeOk).kind === 'comment' ? ['body'] : ['title', 'selftext', 'link_flair_text', 'url'],
    boolKeys = (scope as ScopeOk).kind === 'comment' ? [] : ['over_18', 'spoiler', 'url_exact'];
  const fieldKeys = [
      'title',
      'selftext',
      'body',
      'link_flair_text',
      'url',
      'over_18',
      'spoiler',
      'url_exact'
    ],
    params: Record<string, string | boolean> = {};
  // Explicit parameter whitelist; never spread a caller's request into a URL.
  for (const key of ['query', ...fieldKeys]) {
    if (message[key] == null) continue;
    if (key === 'query' || textKeys.includes(key)) {
      if (
        typeof message[key] !== 'string' ||
        message[key].length > 256 ||
        /[\u0000-\u001f\u007f]/.test(message[key])
      )
        return fail('Invalid search text.', 'invalid-request');
      if (key !== 'query' && message[key].trim()) params[key] = message[key].trim();
    } else if (boolKeys.includes(key)) {
      if (typeof message[key] !== 'boolean') return fail('Invalid search flag.', 'invalid-request');
      params[key] = message[key];
    } else
      return fail(
        key + " isn't available for " + ((scope as ScopeOk).kind === 'comment' ? 'comments.' : 'posts.'),
        'invalid-request'
      );
  }
  if ((scope as ScopeOk).kind === 'comment' && (query as string | undefined)?.trim() && params.body)
    return fail('Use query or body, not both.', 'invalid-request');
  const text = (query as string | undefined)?.trim() || '',
    { kind, author, subreddit } = scope as ScopeOk,
    after = message.after as number | undefined,
    before = message.before as number | undefined;
  const key = JSON.stringify([
    'search',
    kind,
    author || '',
    subreddit || '',
    text,
    after ?? '',
    before ?? '',
    sort,
    Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
  ]);
  const textFiltered = Boolean(text || [...textKeys].some((key) => params[key]));
  return cachedSearch(key, () =>
    archiveFetch(
      kind === 'comment' ? 'comments/search' : 'posts/search',
      {
        author,
        subreddit,
        ...params,
        ...(text ? { [kind === 'comment' ? 'body' : 'query']: text } : {}),
        after,
        before,
        sort,
        limit,
        md2html: 'true'
      },
      (data) => {
        const normalize = kind === 'comment' ? env.Model.normalizeComment : env.Model.normalizePost;
        const posts = data
          .slice(0, limit)
          .map((item) => normalize(item, { source: 'arctic-shift' }))
          .filter(
            (post): post is NormalizedEntry =>
              post! &&
              (!author || post!.author.toLowerCase() === author) &&
              (!subreddit || post!.subreddit.toLowerCase() === subreddit) &&
              (before == null || post!.created < before) &&
              (after == null || post!.created > after)
          );
        const hasMore = data.length >= limit,
          times = posts.map((post) => post.created);
        // Bounds are exclusive. Overlap the boundary second so same-second records are never skipped; a stall is surfaced, never called complete.
        const edge = times.length ? (sort === 'asc' ? Math.max(...times) - 1 : Math.min(...times) + 1) : null,
          bound = sort === 'asc' ? after : before;
        const cursor = hasMore && edge != null && edge > 0 ? edge : null,
          stalled =
            hasMore &&
            (cursor == null || (bound != null && (sort === 'asc' ? cursor <= bound : cursor >= bound)));
        return {
          ok: true,
          posts,
          cursor,
          hasMore,
          sort,
          serverFiltered: Boolean(text || Object.keys(params).length),
          source: 'arctic-shift',
          incomplete: true,
          cursorStalled: stalled,
          cursorMode: 'exclusive-overlap-second'
        };
      }
    ).then((value) =>
      value.ok === false && textFiltered && ['timeout', 'text-search-unavailable'].includes(value.code!)
        ? fail('Text search is unavailable for this scope.', 'text-search-unavailable')
        : value
    )
  ).then(async (value) => {
    // Opt-in, best effort: thread titles for comment search rows.
    if (value?.ok && kind === 'comment' && message.titles === true)
      try {
        await fillCommentTitles(value.posts! as PostItem[]);
      } catch {}
    return value;
  });
}
export async function archiveAggregate(
  message: BrokerMessage,
  sender: BrokerSender
): Promise<BrokerResponse> {
  if (!redditSender(sender)) return fail('Archive aggregates require a Reddit page.', 'forbidden');
  const scope = searchScope(message);
  if (scope.ok === false) return scope as BrokerFail;
  if (!['subreddit', 'month'].includes(message.by as string))
    return fail('Invalid aggregate.', 'invalid-request');
  const { kind, author, subreddit } = scope as ScopeOk,
    month = message.by === 'month',
    before = message.before as number | undefined,
    after = (message.after ?? (month && before == null ? 1104537600 : undefined)) as number | undefined;
  const key = ['aggregate', kind, author || '', subreddit || '', message.by, after ?? '', before ?? ''].join(
    '\u0001'
  );
  return cachedSearch(key, () =>
    archiveFetch(
      (kind === 'comment' ? 'comments' : 'posts') + '/search/aggregate',
      {
        author,
        subreddit,
        aggregate: month ? 'created_utc' : 'subreddit',
        frequency: month ? 'month' : undefined,
        after,
        before,
        limit: month ? undefined : 100
      },
      (data) => {
        // Observed: counts are strings; created_utc keys are ISO instants at the server's local month start (e.g. 2022-12-31T23:00:00.000Z for 2023-01), so half a day is added before reading YYYY-MM.
        const buckets: { key: string; count: number }[] = [];
        for (const item of data) {
          const count = Number(item?.count);
          if (!Number.isFinite(count) || count <= 0) continue;
          let bucketKey: string;
          if (month) {
            const time = Date.parse(item.created_utc as string);
            if (!Number.isFinite(time)) continue;
            bucketKey = new Date(time + 43200000).toISOString().slice(0, 7);
          } else {
            bucketKey = typeof item.key === 'string' ? item.key.slice(0, 100) : '';
            if (!bucketKey) continue;
          }
          buckets.push({ key: bucketKey, count: Math.floor(count) });
        }
        buckets.sort(month ? (a, b) => (a.key < b.key ? -1 : 1) : (a, b) => b.count - a.count);
        return { ok: true, buckets, by: message.by as string, source: 'arctic-shift' };
      }
    )
  );
}
// Subreddit metadata: https icon/banners only on a Reddit-owned host, hex theme colors only. An absent record (never archived) is not-found.
export const iconHosts =
  /(?:^|\.)(?:redd\.it|redditmedia\.com|reddituploads\.com|reddit\.com|redditstatic\.com)$/i;
export const hexColor = (value: unknown) =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : '';
export function iconUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value.replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      iconHosts.test(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}
export async function archiveSubreddit(
  message: BrokerMessage,
  sender: BrokerSender
): Promise<BrokerResponse> {
  if (!redditSender(sender)) return fail('Subreddit details require a Reddit page.', 'forbidden');
  if (typeof message.name !== 'string' || !searchSubreddit.test(message.name))
    return fail('Invalid subreddit name.', 'invalid-request');
  const name = message.name.toLowerCase();
  return cachedSearch('subreddit\u0001' + name, () =>
    archiveFetch('subreddits/search', { subreddit: name }, (data) => {
      const raw = data.find((item) => String(item?.display_name || '').toLowerCase() === name);
      if (!raw) return fail('This subreddit is not in the archive.', 'not-found');
      const text = (value: unknown, max: number) =>
          typeof value === 'string' ? value.slice(0, max).replace(/\u0000/g, '') : '',
        number = (value: unknown) =>
          Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.floor(Number(value)) : 0;
      const subreddit: ArchiveSubredditInfo = {
        name: text(raw.display_name, 21),
        title: text(raw.title, 200),
        description: text(raw.public_description, 500) || text(raw.description, 2000),
        subscribers: number(raw.subscribers),
        created: number(raw.created_utc),
        over18: raw.over_18 === true || raw.over18 === true,
        icon: iconUrl(raw.community_icon) || iconUrl(raw.icon_img)
      };
      if (!subreddit.icon) delete subreddit.icon;
      const banner = iconUrl(raw.banner_background_image) || iconUrl(raw.banner_img);
      if (banner) subreddit.banner = banner;
      const mobileBanner = iconUrl(raw.mobile_banner_image);
      if (mobileBanner) subreddit.mobileBanner = mobileBanner;
      const bannerColor = hexColor(raw.banner_background_color);
      if (bannerColor) subreddit.bannerColor = bannerColor;
      const primaryColor = hexColor(raw.primary_color) || hexColor(raw.key_color);
      if (primaryColor) subreddit.primaryColor = primaryColor;
      return { ok: true, subreddit, source: 'arctic-shift' };
    })
  );
}
export async function archiveFeedAuthors(
  message: BrokerMessage,
  sender: BrokerSender
): Promise<BrokerResponse> {
  if (!redditSender(sender)) return fail('Archive recovery requires a Reddit page.', 'forbidden');
  let page: URL;
  try {
    const source = new URL(sender.url!);
    page = new URL(sender.page || sender.tab!.url || sender.url!);
    if (page.origin !== source.origin) return fail('Archive recovery requires a Reddit page.', 'forbidden');
  } catch {
    return fail('Archive recovery requires a Reddit page.', 'forbidden');
  }
  const subreddit = env.Model.filteredCommunity(page);
  if (!subreddit || subreddit !== String(message.subreddit || '').toLowerCase())
    return fail('Archive recovery requires the matching filtered subreddit.', 'forbidden');
  if (
    !Array.isArray(message.ids) ||
    !message.ids.length ||
    message.ids.length > 25 ||
    !message.ids.every(env.Model.validateId)
  )
    return fail('Invalid post IDs.', 'invalid-request');
  if (!(await enabled(true))) return disabled();
  const ids = [
    ...new Set((message.ids as string[]).map((id) => id.toLowerCase().replace(/^t3_/, '')))
  ].sort();
  const result = await cachedSearch('feed-authors:' + subreddit + ':' + ids.join(','), () =>
    archiveFetch(
      'posts/ids',
      { ids: ids.join(','), fields: 'id,author,subreddit' },
      (data) => {
        const posts = new Map<string, { id: string; author: string; subreddit: string }>();
        for (const item of data) {
          const id = String(item?.id || '')
            .toLowerCase()
            .replace(/^t3_/, '');
          if (
            ids.includes(id) &&
            String(item?.subreddit || '').toLowerCase() === subreddit &&
            env.Model.validateUsername(item.author)
          )
            posts.set(id, { id, author: item.author as string, subreddit });
        }
        return { ok: true, posts: [...posts.values()] as unknown as PostItem[], source: 'arctic-shift' };
      },
      { restore: true }
    )
  );
  return (await enabled(true)) ? result : disabled();
}
