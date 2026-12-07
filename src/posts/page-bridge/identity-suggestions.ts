/* Own-list context, Shreddit identity, community suggestions and history listing. */

import { env } from './env';
import { boundedText } from './listings';
import { parseHtml, route } from './page-reads';
import { nativePostRaw, redditRateLimited } from './post-reads';
import type { CommunitySuggestion, CommunitySuggestionResult, PostRequest } from './types';

export const ownLists = new Set(['saved', 'history', 'hidden', 'upvoted', 'downvoted', 'removed']);

export function ownListContext(input: PostRequest) {
  const context = route();
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase()
  )
    throw Error('Open your own Reddit profile to search your lists.');
  // Callers supply structured names/cursors, never a URL, method or headers.
  if ((['url', 'origin', 'method', 'headers'] as const).some((key) => input[key] !== undefined))
    throw Error('Invalid own-list request.');
  return context;
}

// The signed-in account without /api/me.json (docs/plans/archive/shreddit-endpoint-fallback-plan-2026-12-03.md S01):
// the page's own markup, else where Reddit redirects /user/me/. Shreddit's Identity operation returns the account ID and
// a display name but not the username (measured 2026-12-06), so it cannot name the account. A redirect answer is kept
// per logged-in account ID for this page (at most 4 IDs).
export const identityNames = new Map<string, string>();

export async function shredditIdentity(signal: AbortSignal) {
  const ownerNow = () => {
      const app = document.querySelector('shreddit-app');
      if (!app) return '';
      return app.getAttribute('user-logged-in') === 'true'
        ? String(app.getAttribute('logged-in-user-id') || '').toLowerCase()
        : null;
    },
    owner = ownerNow();
  if (owner === null || (owner && !/^t2_[a-z0-9]{1,13}$/.test(owner))) return null;
  const native = globalThis.RTNativeRemoval?.identity(document);
  if (native) return { username: native.username, owner: native.owner };
  if (owner && identityNames.has(owner)) return { username: identityNames.get(owner)!, owner };
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  // One HTML request: Reddit redirects /user/me/ to the signed-in profile. The body is never read.
  const me = await fetch(new URL('/user/me/', location.origin).href, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'follow',
    headers: { Accept: 'text/html' },
    signal
  });
  try {
    me.body?.cancel?.()?.catch?.(() => {});
  } catch {}
  if (redditRateLimited(me)) throw Error('Reddit rate limit reached. Try again later.');
  if (signal.aborted) throw Error('Post request cancelled.');
  let url: URL;
  try {
    url = new URL(me.url);
  } catch {
    return null;
  }
  const name = /^\/user\/([\w-]{1,20})\/?$/.exec(url.pathname)?.[1];
  if (!me.ok || url.origin !== location.origin || !env.M.validateUsername(name) || /^me$/i.test(name!))
    return null;
  // The account must not have changed while Reddit answered.
  if (ownerNow() !== owner) return null;
  if (owner) {
    identityNames.delete(owner);
    identityNames.set(owner, name!);
    if (identityNames.size > 4) identityNames.delete(identityNames.keys().next().value!);
  }
  return { username: name!, owner };
}

export async function signedInUsername(signal: AbortSignal) {
  const identity = await shredditIdentity(signal);
  if (!identity) throw Error('Sign in to Reddit to search your lists.');
  return identity.username;
}

export const communitySuggestions = new Map<string, { expires: number; value: CommunitySuggestionResult }>();

export function safeSuggestionIcon(raw: unknown) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const u = new URL(raw, location.origin);
    if (
      u.protocol === 'https:' &&
      /(?:^|\.)(?:redditmedia\.com|redd\.it|redditstatic\.com)$/i.test(u.hostname)
    )
      return u.href;
  } catch {}
  return '';
}

export async function readCommunitySuggestions(input: PostRequest, signal: AbortSignal) {
  if (
    typeof input.query !== 'string' ||
    input.query.length > 50 ||
    /[\u0000-\u001f\u007f]/.test(input.query) ||
    (['url', 'origin', 'headers', 'method'] as const).some((k) => input[k] !== undefined)
  )
    throw Error('Invalid community search.');
  const query = input.query.trim().replace(/^\/?r\//i, '');
  const username = query
    ? globalThis.RTNativeRemoval?.identity(document)?.username || ''
    : await signedInUsername(signal);
  const key = (username || 'anon').toLowerCase() + '|' + query.toLowerCase();
  const cached = communitySuggestions.get(key);
  if ((cached?.expires as number) > Date.now()) return cached!.value;
  let doc = document;
  const own =
    Boolean(username) &&
    route()?.username?.toLowerCase() === username.toLowerCase() &&
    document.querySelector('main shreddit-feed');
  if (query || !own) {
    try {
      const url = new URL(
        query ? '/svc/shreddit/search-typeahead' : '/user/' + encodeURIComponent(username) + '/',
        location.origin
      );
      if (query) {
        url.searchParams.set('query', query);
        url.searchParams.set('cId', crypto.randomUUID());
        url.searchParams.set('recentSearchesCount', '0');
        url.searchParams.set('mode', 'search');
      } else url.searchParams.set('sort', 'new');
      const response = await fetch(url.href, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: query ? 'text/vnd.reddit.partial+html, text/html;q=0.9' : 'text/html' },
        signal
      });
      if (!response.ok)
        throw Error('Reddit community suggestions are unavailable (HTTP ' + response.status + ').');
      doc = parseHtml(await boundedText(response));
      if (!query && !doc.querySelector('shreddit-feed'))
        throw Error('Reddit returned no profile suggestions.');
    } catch (error) {
      if (query || signal?.aborted) throw error;
      return { username, entries: [], source: 'native-profile', unavailable: true };
    }
  }
  const counts = new Map<string, CommunitySuggestion>(),
    add = (name: string | undefined, icon = '') => {
      if (!/^[A-Za-z0-9_]{2,21}$/.test(name || '') && !/^u_[A-Za-z0-9_-]{3,20}$/.test(name || '')) return;
      const k = name!.toLowerCase(),
        old = counts.get(k);
      if (old) {
        old.count++;
        if (icon && !old.icon) old.icon = icon;
      } else counts.set(k, { key: name!, count: query ? 0 : 1, ...(icon ? { icon } : {}) });
    };
  if (query) {
    for (const anchor of doc.querySelectorAll('a[href]')) {
      try {
        const url = new URL(anchor.getAttribute('href')!, location.origin),
          name = url.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/$/)?.[1];
        if (url.origin === location.origin && name && !counts.has(name.toLowerCase())) {
          const img =
            anchor.querySelector('img[src]') ||
            anchor.closest('li,faceplate-tracker')?.querySelector('img[src]');
          add(name, safeSuggestionIcon(img?.getAttribute('src') || ''));
        }
      } catch {}
    }
  } else
    for (const card of doc.querySelectorAll(
      'main shreddit-feed shreddit-post,main shreddit-feed shreddit-profile-comment'
    )) {
      if (card.closest('[data-rt-ui]')) continue;
      const author =
        card.getAttribute('author') ||
        card
          .querySelector('[id^="poster-info-"] a[href*="/user/"]')
          ?.getAttribute('href')
          ?.match(/\/user\/([A-Za-z0-9_-]{3,20})\/?$/)?.[1];
      if (author?.toLowerCase() !== username.toLowerCase()) continue;
      add(
        (
          card.getAttribute('subreddit-name') ||
          card.getAttribute('subreddit-prefixed-name') ||
          (card.getAttribute('href') || card.getAttribute('permalink') || '').match(/^\/r\/([^/]+)\//)?.[1] ||
          ''
        ).replace(/^r\//i, '')
      );
    }
  const value = {
    username,
    entries: [...counts.values()].slice(0, 100),
    source: query ? 'reddit-search' : 'native-profile'
  };
  if (communitySuggestions.size >= 50) communitySuggestions.delete(communitySuggestions.keys().next().value!);
  communitySuggestions.set(key, { expires: Date.now() + 300000, value });
  return value;
}

export function historyListing(text: string) {
  const doc = parseHtml(text),
    cards = [...doc.querySelectorAll('main shreddit-post[id]')];
  if (
    cards.length > 100 ||
    (!cards.length && !doc.querySelector('main #empty-feed-content,main [data-testid="empty-state"]'))
  )
    throw Error('Reddit’s History format changed or History could not be loaded.');
  const posts: Array<RTNormalizedPost | RTNormalizedComment> = [],
    seen = new Set<string>();
  for (const card of cards) {
    const post = env.M.normalizePost(nativePostRaw(card));
    if (!post) throw Error('Reddit’s History format changed. Some recently viewed posts could not be read.');
    if (!seen.has(post.fullname)) {
      seen.add(post.fullname);
      posts.push(post);
    }
  }
  return { posts, after: null, hasMore: false, scanned: cards.length, incomplete: true, source: 'reddit' };
}
