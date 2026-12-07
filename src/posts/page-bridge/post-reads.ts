/* Reddit account scope, GraphQL, subreddit state and post/comment raw reads. */

import { threadBody } from './blocked-profile';
import { env } from './env';
import { boundedText } from './listings';
import { pageKey, parseHtml } from './page-reads';
import type { NativeRawPost, PageRoute, PostRequest } from './types';

export function redditAccountScope() {
  const app = document.querySelector('shreddit-app');
  return (app?.getAttribute('user-logged-in') || '') + ':' + (app?.getAttribute('logged-in-user-id') || '');
}

export function redditRateLimited(response: Pick<Response, 'status' | 'headers'>) {
  if (response.status !== 429) return false;
  const retry = Number(response.headers.get('retry-after'));
  env.cooldown = Math.max(
    env.cooldown,
    Date.now() + Math.max(1000, Math.min(3600000, (retry > 0 ? retry : 60) * 1000))
  );
  return true;
}

export async function shredditGraphql(
  operation: string,
  variables: Record<string, unknown>,
  signal: AbortSignal
) {
  if (signal.aborted || Date.now() < env.cooldown) return null;
  let csrfToken: string;
  try {
    csrfToken = decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/)?.[1] || '');
  } catch {
    return null;
  }
  if (!csrfToken) return null;
  return fetch(new URL('/svc/shreddit/graphql', location.origin).href, {
    method: 'POST',
    credentials: 'same-origin',
    redirect: 'error',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, variables, csrf_token: csrfToken }),
    signal
  });
}

export async function subredditState(input: PostRequest, signal: AbortSignal) {
  const name = typeof input.name === 'string' ? input.name.toLowerCase() : '';
  const current = () =>
    /^\/r\/([a-z0-9_]{2,21})\/search\/?$/i.exec(location.pathname)?.[1]?.toLowerCase() === name;
  if (!name || !current() || Date.now() < env.cooldown) return {};

  const account = redditAccountScope();
  const stillCurrent = () => !signal.aborted && current() && redditAccountScope() === account;

  if (account.startsWith('true:')) {
    const response = await shredditGraphql('SubredditByName', { name }, signal);
    if (response && (redditRateLimited(response) || response.status >= 500 || !stillCurrent())) return {};
    if (response?.ok) {
      const sub = JSON.parse(await boundedText(response, 64000)).data?.subredditInfoByName;
      if (sub?.__typename === 'Subreddit' && sub.prefixedName?.toLowerCase() === 'r/' + name)
        return stillCurrent() ? { live: true } : {};
    }
  }

  if (!stillCurrent()) return {};
  const response = await fetch(new URL('/r/' + name + '/', location.origin).href, {
    credentials: 'same-origin',
    redirect: 'error',
    headers: { Accept: 'text/html' },
    signal
  });
  if (redditRateLimited(response) || !response.ok || !stillCurrent()) return {};
  const page = parseHtml(await boundedText(response));
  if (!stillCurrent()) return {};
  const guard = [...page.querySelectorAll('guard-community-modal[subredditname]')].find(
    (element) => element.getAttribute('subredditname')?.toLowerCase() === name
  );
  const title = guard?.querySelector('[slot="title"]')?.textContent?.replace(/\s+/g, ' ').trim();
  return title && title.length <= 160 ? { title } : {};
}

// Shreddit card markup to the raw shapes M.normalizePost / M.normalizeComment read (S02, S07). A card is "available"
// only when nothing marks it removed or deleted and its author, time and content are all present.
export function nativeCardStatus(card: Element, text: string, complete: boolean) {
  const marked = env.M.domStatus(card) || env.M.noticeStatus(text);
  if (marked) return marked;
  const state = (card.getAttribute('item-state') || '').toLowerCase();
  if (state && !['normal', 'active', 'visible', 'available', 'unmoderated'].includes(state)) return 'unknown';
  return complete ? 'available' : 'unknown';
}

export function nativePostRaw(card: Element, { status = false } = {}) {
  const flag = (name: string) =>
    card.hasAttribute(name) && !['false', '0'].includes(card.getAttribute(name)!);
  const own = (selector: string) =>
    [...card.querySelectorAll(selector)].find((node) => node.closest('shreddit-post') === card);
  const title = card.getAttribute('post-title') || own('[slot="title"]')?.textContent || '',
    selftext = own('[slot="text-body"],[id$="-post-rtjson-content"]')?.textContent || '',
    created = Date.parse(card.getAttribute('created-timestamp')!) / 1000;
  const raw: NativeRawPost = {
    id: card.id,
    author: card.getAttribute('author'),
    title,
    selftext,
    subreddit:
      card.getAttribute('subreddit-name') ||
      (card.getAttribute('subreddit-prefixed-name') || '').replace(/^r\//i, '') ||
      (card.getAttribute('permalink') || '').match(/^\/r\/([A-Za-z0-9_]{2,21})\//)?.[1] ||
      '',
    created_utc: created,
    permalink: card.getAttribute('permalink'),
    url: card.getAttribute('content-href'),
    thumbnail:
      own(
        '[slot="thumbnail"] img[src],[slot="post-media-container"] img[src],img[data-testid="post-thumbnail"]'
      )?.getAttribute('src') ||
      card.getAttribute('thumbnail') ||
      '',
    postType: card.getAttribute('post-type'),
    is_self: ['text', 'textmedia'].includes(card.getAttribute('post-type')!),
    over_18: flag('nsfw') || flag('is-nsfw'),
    spoiler: flag('spoiler'),
    score: Number(card.getAttribute('score')),
    num_comments: Number(card.getAttribute('comment-count')),
    link_flair_text: own('[slot="post-flair"]')?.textContent
  };
  if (status)
    raw.status = nativeCardStatus(
      card,
      selftext.trim(),
      env.M.validateUsername(raw.author) && Number.isFinite(created) && Boolean(title)
    );
  return raw;
}

export function nativeCommentRaw(card: Element) {
  const fullname = (card.getAttribute('thingid') || '').toLowerCase(),
    own = (selector: string) =>
      [...card.querySelectorAll(selector)].find((node) => node.closest('shreddit-comment') === card);
  const postId = (card.getAttribute('postid') || '').toLowerCase(),
    parent = (card.getAttribute('parentid') || '').toLowerCase(),
    permalink = card.getAttribute('permalink') || '',
    author = card.getAttribute('author') || '',
    created = Date.parse(card.getAttribute('created')!) / 1000,
    { body } = threadBody(own('[id$="-post-rtjson-content"]') || own('[slot="comment"]'));
  if (!/^t1_[a-z0-9]{1,32}$/.test(fullname) || !/^t3_[a-z0-9]{1,10}$/.test(postId)) return null;
  return {
    id: fullname,
    author,
    body,
    link_id: postId,
    parent_id: /^t[13]_[a-z0-9]{1,32}$/.test(parent) ? parent : postId,
    subreddit: /^\/r\/([A-Za-z0-9_]{2,21})\//.exec(permalink)?.[1],
    created_utc: created,
    score: Number(card.getAttribute('score')),
    permalink,
    status: nativeCardStatus(
      card,
      body,
      (env.M.validateUsername(author) || author === '[deleted]') && Number.isFinite(created) && Boolean(body)
    )
  };
}

// Item details (S02). Reddit refuses /api/info.json on www.reddit.com (HTTP 403 since 2026-11-15), so each item is read
// from the partial Reddit's own client renders: /svc/shreddit/comment/<t1_id> or /svc/shreddit/partial-feed-post/<t3_id>
// (measured 2026-12-06). At most 3 reads at once; answers are kept 5 minutes for at most 200 items, so reply contexts
// and parent authors asked for again cost nothing. An item Reddit leaves out is simply not answered.
export const infoReads = new Map<
  string,
  { at: number; item: RTNormalizedPost | RTNormalizedComment | null }
>();

export async function readInfo(input: PostRequest, context: PageRoute, path: string, signal: AbortSignal) {
  const comments = input.kind === 'comment';
  if ((['url', 'origin', 'method', 'headers'] as const).some((key) => input[key] !== undefined))
    throw Error('Invalid item request.');
  if (
    !Array.isArray(input.ids) ||
    !input.ids.length ||
    input.ids.length > 25 ||
    !input.ids.every((id) => (comments ? env.M.validateCommentId(id) : env.M.validateId(id)))
  )
    throw Error('Invalid public post IDs.');
  const ids = [...new Set(input.ids.map((id) => id.toLowerCase().replace(/^t[13]_/, '')))];
  if (context.id && (comments || ids.length !== 1 || ids[0] !== context.id))
    throw Error('Post changed. Try again.');
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const fullnames = ids.map((id) => (comments ? 't1_' : 't3_') + id),
    found = new Map<string, RTNormalizedPost | RTNormalizedComment>(),
    queue: string[] = [];
  const now = Date.now();
  for (const [key, entry] of infoReads) if (now - entry.at > 300000) infoReads.delete(key);
  for (const fullname of fullnames) {
    const hit = infoReads.get(fullname);
    if (hit) {
      if (hit.item) found.set(fullname, hit.item);
    } else queue.push(fullname);
  }
  let failures = 0,
    lastStatus = 0,
    limited = false;
  const one = async (fullname: string) => {
    const response = await fetch(
      new URL(
        (comments ? '/svc/shreddit/comment/' : '/svc/shreddit/partial-feed-post/') + fullname,
        location.origin
      ).href,
      {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
        signal
      }
    );
    if (redditRateLimited(response)) {
      limited = true;
      throw Error('Reddit rate limit reached. Try again later.');
    }
    if (!response.ok) {
      lastStatus = response.status;
      if (response.status !== 404) failures++;
      return;
    }
    const doc = parseHtml(await boundedText(response, 1000000));
    if (signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    let item: RTNormalizedPost | RTNormalizedComment | null = null;
    if (comments) {
      const card = [...doc.querySelectorAll('shreddit-comment[thingid]')].find(
        (node) => node.getAttribute('thingid')!.toLowerCase() === fullname
      );
      item = card ? env.M.normalizeComment(nativeCommentRaw(card) || {}, { source: 'reddit' }) : null;
    } else {
      const card = doc.querySelector('shreddit-post[id="' + fullname + '"]');
      item = card ? env.M.normalizePost(nativePostRaw(card, { status: true }), { source: 'reddit' }) : null;
    }
    if (item?.fullname !== fullname) item = null;
    infoReads.delete(fullname);
    infoReads.set(fullname, { at: Date.now(), item });
    if (infoReads.size > 200) infoReads.delete(infoReads.keys().next().value!);
    if (item) found.set(fullname, item);
  };
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      // A 429 stops every worker: no further reads start once Reddit asked us to wait.
      while (queue.length && !limited) await one(queue.shift()!);
    })
  );
  if (failures && failures === fullnames.length)
    throw Error(`Reddit couldn’t load item details (HTTP ${lastStatus}).`);
  return {
    posts: fullnames.map((fullname) => found.get(fullname)).filter(Boolean),
    after: null,
    hasMore: false,
    incomplete: true,
    source: 'reddit'
  };
}
