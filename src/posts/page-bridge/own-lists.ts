/* Own saved, history and other list reads. */

import { env } from './env';
import { historyListing, ownListContext, ownLists, signedInUsername } from './identity-suggestions';
import { boundedText } from './listings';
import { pageKey, parseHtml } from './page-reads';
import { nativePostRaw, redditAccountScope, redditRateLimited } from './post-reads';
import { nativeRemovedList } from './removal-reads';
import type { NativeRawComment, PostRequest } from './types';

// Own-profile list search (S07): read /user/<me>/{saved,upvoted,downvoted,hidden}/ and Reddit's
// /svc/shreddit/profiles/profile_<list>-more-posts/new/ continuations without legacy .json endpoints.
export const ownListCursors = new Map<string, string>();

export function ownListScope(username: string) {
  const key = redditAccountScope() + ':' + username.toLowerCase();
  if (env.ownListOwner !== key) {
    ownListCursors.clear();
    env.ownListOwner = key;
  }
  return key;
}

export function profilePostTitle(card: Element, postId: string) {
  const pattern = new RegExp('^/(?:r|user)/[\\w-]+/comments/' + postId + '/[^/]*/?$', 'i');
  for (const anchor of card.querySelectorAll('a[href]')) {
    let pathname: string;
    try {
      pathname = new URL(anchor.getAttribute('href')!, location.origin).pathname;
    } catch {
      continue;
    }
    if (pattern.test(pathname)) {
      const text = anchor.textContent!.trim();
      if (text) return text.slice(0, 300);
    }
  }
  return '';
}

export function nativeProfileCommentRaw(card: Element): NativeRawComment | null {
  const own = (selector: string) =>
    [...card.querySelectorAll(selector)].find(
      (node) => node.closest('shreddit-profile-comment,shreddit-post') === card
    );
  const fullname = (
    card.getAttribute('comment-id') ||
    card.getAttribute('thingid') ||
    card.id ||
    ''
  ).toLowerCase();
  if (!/^t1_[a-z0-9]{1,32}$/.test(fullname)) return null;
  const overflow = own('shreddit-overflow-menu'),
    action = own('shreddit-comment-action-row');
  const author =
    card.getAttribute('author') ||
    overflow?.getAttribute('author-name') ||
    own('[id^="poster-info-"] a[href*="/user/"]')
      ?.getAttribute('href')
      ?.match(/\/user\/([\w-]{1,20})\/?$/)?.[1] ||
    '';
  const href =
    card.getAttribute('permalink') ||
    card.getAttribute('href') ||
    action?.getAttribute('permalink') ||
    overflow?.getAttribute('permalink') ||
    '';
  let url: URL;
  try {
    url = new URL(href, location.origin);
  } catch {
    return null;
  }
  const postId = url.pathname.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1];
  if (url.origin !== location.origin || !postId) return null;
  const profileSub = url.pathname.match(/^\/user\/([\w-]{1,20})\/comments\//)?.[1];
  const subreddit =
    card.getAttribute('subreddit-name') ||
    (card.getAttribute('subreddit-prefixed-name') || '').replace(/^r\//i, '') ||
    url.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\//)?.[1] ||
    (profileSub ? 'u_' + profileSub : '');
  const created =
    Date.parse(
      card.getAttribute('created-timestamp') ||
        overflow?.getAttribute('comment-created-timestamp') ||
        own('faceplate-timeago[ts]')?.getAttribute('ts') ||
        own('time[datetime]')?.getAttribute('datetime')!
    ) / 1000;
  const content = own(
    '.md,[slot="comment"],[id$="-comment-rtjson-content"],[id$="-post-rtjson-content"],[id$="-rtjson-content"]'
  );
  const paragraphs = [...(content?.querySelectorAll('p') || [])],
    body = paragraphs.length
      ? paragraphs.map((p) => p.textContent!.trim()).join('\n\n')
      : content?.textContent?.trim() || '';
  const score = Number(card.getAttribute('score') ?? action?.getAttribute('score'));
  return {
    id: fullname,
    author,
    body,
    link_id: 't3_' + postId,
    parent_id: card.getAttribute('parentid') || card.getAttribute('parent-id') || 't3_' + postId,
    subreddit,
    created_utc: created,
    score: Number.isFinite(score) ? score : 0,
    permalink: url.pathname + url.search,
    link_title: card.getAttribute('post-title') || profilePostTitle(card, postId)
  };
}

export function parseOwnListPage(
  root: ParentNode,
  list: string,
  username: string,
  { continuation = false, rawText = '' } = {}
) {
  if (root.querySelector('form[action*="challenge"],#challenge-form'))
    throw Error('Reddit returned a challenge.');
  const feed = root.querySelector('shreddit-feed') || root;
  const cards = [...feed.querySelectorAll('shreddit-post,shreddit-profile-comment')].filter(
    (card) =>
      !card.closest('[data-rt-ui]') &&
      card.parentElement?.closest('shreddit-post,shreddit-profile-comment') == null
  );
  if (cards.length > 100) throw Error('Reddit returned an unexpected own-list listing.');
  if (!cards.length) {
    const hasFeedOrEmpty = Boolean(
      root.querySelector('shreddit-feed,main #empty-feed-content,main [data-testid="empty-state"]')
    );
    if (!continuation && !hasFeedOrEmpty) throw Error('Reddit returned an unexpected own-list response.');
    if (
      continuation &&
      /<(?:html|body)\b/i.test(rawText) &&
      !root.querySelector('shreddit-feed,#empty-feed-content,[data-testid="empty-state"]')
    )
      throw Error('Reddit returned an unexpected own-list response.');
  }
  const posts = cards.map((card) =>
    card.tagName === 'SHREDDIT-POST'
      ? env.M.normalizePost(nativePostRaw(card))
      : list === 'saved'
        ? env.M.normalizeComment(nativeProfileCommentRaw(card))
        : null
  );
  // A malformed item is an explicit partial load, never silent exhaustion.
  if (posts.some((post) => !post))
    throw Error('Some ' + list + ' items could not be read. The list search is incomplete.');
  let after: string | null = null;
  for (const partial of feed.querySelectorAll('faceplate-partial[src*="/svc/shreddit/profiles/"]')) {
    let url: URL;
    try {
      url = new URL(partial.getAttribute('src')!, location.origin);
    } catch {
      throw Error('Reddit’s native profile continuation changed.');
    }
    if (!url.pathname.includes('more-posts')) continue;
    if (
      url.origin !== location.origin ||
      url.pathname !== '/svc/shreddit/profiles/profile_' + list + '-more-posts/new/' ||
      url.searchParams.get('name')?.toLowerCase() !== username.toLowerCase() ||
      url.href.length > 2048
    )
      throw Error('Reddit’s native profile continuation changed.');
    after = url.pathname + url.search;
    break;
  }
  if (!cards.length && after) throw Error('Reddit returned an unexpected own-list listing.');
  return {
    posts,
    after,
    hasMore: Boolean(after),
    scanned: cards.length,
    incomplete: true,
    source: 'reddit'
  };
}

export async function readOwnList(input: PostRequest, signal: AbortSignal) {
  ownListContext(input);
  if (
    input.list === 'removed' ||
    (input.action === 'own-list-identity' &&
      new URLSearchParams(location.search).get('rt_list') === 'removed')
  )
    return nativeRemovedList(input, signal);
  const expectedScope = redditAccountScope() + ':' + input.username.toLowerCase();
  if (input.action !== 'own-list-identity') {
    if (!ownLists.has(input.list) || (input.list === 'history' && input.after != null))
      throw Error('Invalid own-list name or cursor.');
    if (
      input.after != null &&
      (typeof input.after !== 'string' ||
        !input.after.startsWith('/svc/shreddit/profiles/profile_' + input.list + '-more-posts/new/') ||
        ownListCursors.get(input.after) !== expectedScope + ':' + input.list)
    )
      throw Error('Invalid own-list name or cursor.');
  }
  const path = pageKey(),
    username = await signedInUsername(signal);
  if (signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
  if (input.action === 'own-list-identity') return { username };
  if (username.toLowerCase() !== input.username.toLowerCase())
    throw Error('You can only search your own lists. The signed-in account changed.');
  if (input.list === 'history') {
    const url = new URL('/user/' + encodeURIComponent(username) + '/history/', location.origin);
    const response = await fetch(url.href, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: 'text/html' },
      signal
    });
    if (redditRateLimited(response)) throw Error('Reddit rate limit reached. Try again later.');
    if (!response.ok)
      throw Error(
        response.status === 401
          ? 'Sign in to Reddit to search your lists.'
          : response.status === 403
            ? 'Reddit denied access to your history list (HTTP 403).'
            : 'Reddit could not load your history list (HTTP ' + response.status + ').'
      );
    const text = await boundedText(response);
    if (signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    return historyListing(text);
  }
  const scope = ownListScope(username),
    cursorKey = scope + ':' + input.list;
  if (input.after != null && ownListCursors.get(input.after) !== cursorKey)
    throw Error('Invalid own-list name or cursor.');
  const listPath = '/user/' + encodeURIComponent(username) + '/' + input.list + '/';
  const params = new URLSearchParams(location.search);
  // Page 1: reuse already-loaded live cards when viewing /user/<me>/<list>/ without virtualization.
  if (
    input.after == null &&
    location.pathname.replace(/\/$/, '').toLowerCase() === listPath.replace(/\/$/, '').toLowerCase() &&
    ![...params.keys()].some((k) => k.startsWith('rt_')) &&
    !document.querySelector('shreddit-feed .virtualized-placeholder') &&
    document.querySelector('shreddit-feed shreddit-post,shreddit-feed shreddit-profile-comment')
  ) {
    const value = parseOwnListPage(document, input.list, username, { continuation: false });
    if (value.after) {
      if (ownListCursors.size >= 1000) ownListCursors.delete(ownListCursors.keys().next().value!);
      ownListCursors.set(value.after, cursorKey);
    }
    return value;
  }
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const url = new URL(input.after || listPath, location.origin);
  const response = await fetch(url.href, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: input.after ? 'text/vnd.reddit.partial+html, text/html;q=0.9' : 'text/html' },
    signal
  });
  if (redditRateLimited(response)) throw Error('Reddit rate limit reached. Try again later.');
  if (!response.ok)
    throw Error(
      response.status === 401
        ? 'Sign in to Reddit to search your lists.'
        : response.status === 403
          ? 'Reddit denied access to your ' + input.list + ' list (HTTP 403).'
          : 'Reddit could not load your ' + input.list + ' list (HTTP ' + response.status + ').'
    );
  const text = await boundedText(response, 6000000);
  if (signal.aborted || pageKey() !== path || ownListScope(username) !== scope)
    throw Error('Page changed. Try again.');
  const value = parseOwnListPage(parseHtml(text), input.list, username, {
    continuation: Boolean(input.after),
    rawText: text
  });
  if (value.after && value.after === input.after) throw Error('Reddit repeated the own-list continuation.');
  if (value.after) {
    if (ownListCursors.size >= 1000) ownListCursors.delete(ownListCursors.keys().next().value!);
    ownListCursors.set(value.after, cursorKey);
  }
  return value;
}
