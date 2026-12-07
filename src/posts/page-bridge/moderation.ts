/* Moderator status and mod queue reads. */

import { env } from './env';
import { boundedText } from './listings';
import { pageKey, parseHtml } from './page-reads';
import { nativePostRaw, redditAccountScope, redditRateLimited, shredditGraphql } from './post-reads';
import type { ModQueueCursor, ModStatus, NativeRawPost, PostRequest } from './types';

// "Not yet approved" filter (docs/specs/unmoderated-filter-spec.md, S09): moderator check via DOM fast path
// or Shreddit ModPermissions GraphQL, and Unmoderated queue via /svc/shreddit/mod/queue/<sub>/list.
export const communityName = /^[A-Za-z0-9_]{2,21}$/;

export const modStatusCache = new Map<string, ModStatus>();

export const modQueueCursors = new Map<string, ModQueueCursor>();

export const MOD_STATUS_TTL = 600000;

export const MOD_STATUS_MAX = 50;

export function modScope() {
  const account = redditAccountScope();
  if (env.modOwner !== account) {
    modStatusCache.clear();
    modQueueCursors.clear();
    env.modOwner = account;
  }
  return account;
}

export function modContext(input: PostRequest) {
  const page = location.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})(?:\/(?:hot|new|top|rising|best))?\/?$/i);
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !page ||
    !communityName.test(input.subreddit || '') ||
    page[1].toLowerCase() !== input.subreddit.toLowerCase()
  )
    throw Error('Open the community’s feed to check its moderation queue.');
  if ((['url', 'origin', 'method', 'headers'] as const).some((key) => input[key] !== undefined))
    throw Error('Invalid moderation request.');
  return page[1];
}

export function hasModDomMarker(name: string) {
  const app = document.querySelector('shreddit-app');
  if (app?.getAttribute('user-logged-in') !== 'true') return false;
  const wanted = name.toLowerCase();
  for (const el of document.querySelectorAll(
    'shreddit-post-overflow-menu[is-moderator],unpacking-overflow-menu[is-moderator]'
  )) {
    if (el.closest('[data-rt-ui]')) continue;
    const raw = (el.getAttribute('is-moderator') || '').toLowerCase();
    if (raw === 'false' || raw === '0') continue;
    const post = el.closest('shreddit-post');
    const sub = (
      el.getAttribute('subreddit-name') ||
      post?.getAttribute('subreddit-name') ||
      ''
    ).toLowerCase();
    if (sub && sub !== wanted) continue;
    return true;
  }
  return false;
}

export function hasModPermissions(perms: unknown): boolean {
  if (!perms) return false;
  if (Array.isArray(perms)) return perms.length > 0;
  if (typeof perms === 'object')
    return Object.entries(perms).some(
      ([key, value]) => key !== '__typename' && (value === true || (Array.isArray(value) && value.length > 0))
    );
  return false;
}

export function cacheModStatus(key: string, value: ModStatus) {
  modStatusCache.delete(key);
  if (modStatusCache.size >= MOD_STATUS_MAX) modStatusCache.delete(modStatusCache.keys().next().value!);
  modStatusCache.set(key, { ...value, expires: Date.now() + MOD_STATUS_TTL });
}

export async function confirmModeratorStatus(
  name: string,
  signal: AbortSignal,
  path: string,
  { requireGql = false } = {}
) {
  const account = modScope(),
    key = name.toLowerCase(),
    app = document.querySelector('shreddit-app');
  if (app?.getAttribute('user-logged-in') === 'false')
    return { moderator: false, signedIn: false, subreddit: name };
  const cached = modStatusCache.get(key);
  if (cached && cached.expires! > Date.now() && (!requireGql || cached.verifiedGql)) {
    modStatusCache.delete(key);
    modStatusCache.set(key, cached);
    return { moderator: cached.moderator, signedIn: cached.signedIn, subreddit: cached.subreddit };
  }
  if (!requireGql && hasModDomMarker(name)) {
    const value = { moderator: true, signedIn: true, subreddit: name, verifiedGql: false };
    cacheModStatus(key, value);
    return { moderator: true, signedIn: true, subreddit: name };
  }
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const response = await shredditGraphql('ModPermissions', { subredditName: name }, signal);
  if (signal.aborted || pageKey() !== path || modScope() !== account) throw Error('Page changed. Try again.');
  if (!response) {
    if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
    if (app?.getAttribute('user-logged-in') !== 'true')
      return { moderator: false, signedIn: false, subreddit: name };
    throw Error('Reddit could not confirm moderator status.');
  }
  if (redditRateLimited(response)) throw Error('Reddit rate limit reached. Try again later.');
  if (response.status === 401) return { moderator: false, signedIn: false, subreddit: name };
  if (!response.ok) throw Error('Reddit could not load the moderation queue (HTTP ' + response.status + ').');
  let payload:
    | {
        data?: {
          identity?: { isModerator?: boolean };
          subredditInfoByName?: { name?: string; prefixedName?: string; modPermissions?: unknown };
        };
        errors?: unknown[];
      }
    | undefined;
  try {
    payload = JSON.parse(await boundedText(response, 64000));
  } catch {
    throw Error('Reddit returned an unexpected moderation response.');
  }
  if (signal.aborted || pageKey() !== path || modScope() !== account) throw Error('Page changed. Try again.');
  if (!payload?.data || (Array.isArray(payload.errors) && payload.errors.length && !payload.data.identity))
    throw Error('Reddit returned an unexpected moderation response.');
  const identity = payload.data.identity,
    sub = payload.data.subredditInfoByName;
  const signedIn = Boolean(identity && typeof identity === 'object');
  const moderator = signedIn && identity!.isModerator !== false && hasModPermissions(sub?.modPermissions);
  const display = (sub?.name || sub?.prefixedName?.replace(/^r\//i, '') || '').trim();
  const result = {
    moderator,
    signedIn,
    subreddit: communityName.test(display) ? display : name
  };
  cacheModStatus(key, { ...result, verifiedGql: true });
  return result;
}

export function modQueuePostRaw(item: Element): NativeRawPost | null {
  const nested = item.tagName === 'MOD-QUEUE-LIST-ITEM' ? item.querySelector('shreddit-post') : null;
  if (item.tagName === 'SHREDDIT-POST') return nativePostRaw(item);
  const flag = (el: Element | null, attr: string) =>
    Boolean(el?.hasAttribute(attr) && !['false', '0'].includes(el.getAttribute(attr)!));
  const fullLink = item.querySelector('a[slot="full-post-link"]');
  const permalink =
    item.getAttribute('permalink') ||
    nested?.getAttribute('permalink') ||
    fullLink?.getAttribute('href') ||
    '';
  const rawId =
    item.id ||
    nested?.id ||
    item.getAttribute('post-id') ||
    permalink.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1] ||
    '';
  if (/^t1_/i.test(rawId)) return null;
  const title =
    item.getAttribute('post-title') ||
    nested?.getAttribute('post-title') ||
    fullLink?.textContent?.trim() ||
    item.querySelector('[slot="title"],h1,h2,h3')?.textContent?.trim() ||
    '';
  const author =
    item.getAttribute('author') ||
    nested?.getAttribute('author') ||
    item
      .querySelector('a[href*="/user/"]')
      ?.getAttribute('href')
      ?.match(/\/user\/([\w-]{1,20})\/?$/)?.[1] ||
    '';
  const subreddit =
    item.getAttribute('subreddit-name') ||
    nested?.getAttribute('subreddit-name') ||
    (item.getAttribute('subreddit-prefixed-name') || '').replace(/^r\//i, '') ||
    permalink.match(/^\/r\/([A-Za-z0-9_]{2,21})\//)?.[1] ||
    '';
  const created =
    Date.parse(
      item.getAttribute('created-timestamp') ||
        nested?.getAttribute('created-timestamp') ||
        item.querySelector('faceplate-timeago[ts]')?.getAttribute('ts') ||
        item.querySelector('time[datetime]')?.getAttribute('datetime')!
    ) / 1000;
  const postType = item.getAttribute('post-type') || nested?.getAttribute('post-type') || undefined;
  const selftext = item.querySelector('[slot="text-body"],[id$="-post-rtjson-content"]')?.textContent || '';
  const thumb =
    item
      .querySelector(
        '[slot="thumbnail"] img[src],[slot="post-media-container"] img[src],img[data-testid="post-thumbnail"]'
      )
      ?.getAttribute('src') ||
    item.getAttribute('thumbnail') ||
    nested?.getAttribute('thumbnail') ||
    '';
  return {
    id: rawId,
    author,
    title,
    selftext,
    subreddit,
    created_utc: created,
    permalink,
    url: item.getAttribute('content-href') || nested?.getAttribute('content-href') || '',
    thumbnail: thumb,
    postType,
    is_self: ['text', 'textmedia'].includes(postType!),
    over_18: flag(item, 'nsfw') || flag(item, 'is-nsfw') || flag(nested, 'nsfw') || flag(nested, 'is-nsfw'),
    spoiler: flag(item, 'spoiler') || flag(nested, 'spoiler'),
    score: Number(item.getAttribute('score') ?? nested?.getAttribute('score') ?? 0),
    num_comments: Number(item.getAttribute('comment-count') ?? nested?.getAttribute('comment-count') ?? 0),
    link_flair_text: item.querySelector('[slot="post-flair"]')?.textContent || ''
  };
}

export const modQueueCursorRe = /^[A-Za-z0-9_=+-]{1,256}$/;

export function extractModQueueAfter(doc: ParentNode, name: string) {
  const candidates: string[] = [];
  for (const el of doc.querySelectorAll(
    '[data-action="after"][after],[data-action="after"][data-after],[next-cursor],[end-cursor],mod-queue-pagination[after],faceplate-pagination[after],button[after],a[after]'
  )) {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') continue;
    for (const attr of ['after', 'data-after', 'next-cursor', 'end-cursor']) {
      const value = (el.getAttribute(attr) || '').trim();
      if (value) candidates.push(value);
    }
  }
  const expectedList = ('/svc/shreddit/mod/queue/' + encodeURIComponent(name) + '/list').toLowerCase(),
    expectedPage = ('/mod/' + encodeURIComponent(name) + '/queue').toLowerCase();
  for (const el of doc.querySelectorAll(
    'faceplate-partial[src*="/svc/shreddit/mod/queue/"],a[href*="after="]'
  )) {
    const raw = el.getAttribute('src') || el.getAttribute('href') || '';
    try {
      const url = new URL(raw, location.origin);
      const pathLower = url.pathname.replace(/\/$/, '').toLowerCase();
      if (url.origin === location.origin && (pathLower === expectedList || pathLower === expectedPage)) {
        const after = (url.searchParams.get('after') || '').trim();
        if (after) candidates.push(after);
      }
    } catch {}
  }
  for (const value of candidates) {
    if (modQueueCursorRe.test(value)) return value;
  }
  return null;
}

export async function readModeration(input: PostRequest, signal: AbortSignal) {
  const name = modContext(input),
    path = pageKey();
  if (input.action === 'mod-status') return confirmModeratorStatus(name, signal, path);
  if (input.action === 'awaiting-status') return awaitingStatus(input);
  const account = modScope(),
    cursorScope = account + ':' + name.toLowerCase();
  let page = 1;
  if (input.after != null) {
    const saved = typeof input.after === 'string' ? modQueueCursors.get(input.after) : null;
    if (!saved || saved.key !== cursorScope) throw Error('Invalid moderation queue cursor.');
    page = saved.page;
  }
  // Critical: non-mods receive 200 OK "Queue is clean" from the mod queue partial, so confirm moderator
  // permissions via ModPermissions before ever requesting the queue partial.
  const status = await confirmModeratorStatus(name, signal, path, { requireGql: true });
  if (!status.moderator) throw Error('Reddit says you don’t moderate this community.');
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const url = new URL('/svc/shreddit/mod/queue/' + encodeURIComponent(name) + '/list', location.origin);
  url.searchParams.set('queueType', 'unmoderated');
  url.searchParams.set('contentType', 'posts');
  url.searchParams.set('sort', 'new');
  url.searchParams.set('page', String(page));
  url.searchParams.set('first', '25');
  if (input.after) url.searchParams.set('after', input.after);
  const response = await fetch(url.href, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
    signal
  });
  if (redditRateLimited(response)) throw Error('Reddit rate limit reached. Try again later.');
  if (response.status === 401 || response.status === 403) {
    modStatusCache.delete(name.toLowerCase());
    throw Error('Reddit says you don’t moderate this community.');
  }
  if (!response.ok) throw Error('Reddit could not load the moderation queue (HTTP ' + response.status + ').');
  const text = await boundedText(response, 6000000);
  if (signal.aborted || pageKey() !== path || modScope() !== account) throw Error('Page changed. Try again.');
  const doc = parseHtml(text);
  if (doc.querySelector('#shreddit-forbidden')) {
    modStatusCache.delete(name.toLowerCase());
    throw Error('Reddit says you don’t moderate this community.');
  }
  if (doc.querySelector('form[action*="challenge"],#challenge-form'))
    throw Error('Reddit returned a challenge.');
  const feed = doc.querySelector('[slot="mod-queue-feed"]');
  const rawItems = [
    ...(feed
      ? feed.querySelectorAll('mod-queue-list-item,shreddit-post')
      : doc.querySelectorAll('mod-queue-list-item,shreddit-post'))
  ].filter((el) => el.tagName === 'MOD-QUEUE-LIST-ITEM' || !el.closest('mod-queue-list-item'));
  if (rawItems.length > 100) throw Error('Reddit returned an unexpected moderation queue.');
  if (
    !rawItems.length &&
    !feed &&
    !doc.querySelector(
      '#empty-feed-content,[data-testid="empty-state"],[data-testid="empty-queue"],mod-queue-empty-state'
    ) &&
    !/queue is clean/i.test(doc.body?.textContent || '')
  )
    throw Error('Reddit returned an unexpected moderation queue.');
  const posts: Array<RTNormalizedPost | RTNormalizedComment> = [];
  for (const el of rawItems) {
    const raw = modQueuePostRaw(el);
    if (raw === null) continue;
    const post = env.M.normalizePost(raw);
    if (!post) throw Error('Some queued posts could not be read.');
    posts.push(post);
  }
  const nextAfter = extractModQueueAfter(doc, name);
  if (nextAfter && nextAfter === input.after)
    throw Error('Reddit repeated a queue cursor; the list may be incomplete.');
  if (nextAfter) {
    if (modQueueCursors.size >= 1000) modQueueCursors.delete(modQueueCursors.keys().next().value!);
    modQueueCursors.set(nextAfter, { key: cursorScope, page: page + 1 });
  }
  return {
    posts: posts.filter((post) => post.subreddit.toLowerCase() === name.toLowerCase()),
    after: nextAfter || null,
    hasMore: Boolean(nextAfter)
  };
}

// Awaiting approval for non-moderators (docs/unmoderated-filter-spec.md B8): Reddit's current state of up to 100
// archived post IDs of this community, read with the reader's session. Posts from another community, and IDs Reddit
// leaves out, are not answered; the caller counts them as unchecked, never as approved.
// Reddit refuses /api/info.json from the page (HTTP 403, measured 2026-11-15, -20, -23 and 2026-12-06), and a
// per-post partial for up to 100 posts would cost 100 requests, so the caller uses Arctic Shift's recorded state.
export function awaitingStatus(input: PostRequest) {
  if (
    !Array.isArray(input.ids) ||
    !input.ids.length ||
    input.ids.length > 100 ||
    !input.ids.every((id) => typeof id === 'string' && /^[a-z0-9]{1,10}$/.test(id))
  )
    throw Error('Invalid post IDs.');
  return { statuses: [], refused: true };
}
