/* Bulk redaction identity, listing and item writes. */

import type { RedactResult } from '../redaction-writes';
import {
  checkRedactInput,
  legacyRedactRequest,
  nativeRedactRequest,
  readLegacyRedactAnswer,
  readNativeRedactAnswer,
  redactAccept,
  redactGone,
  redactLimited
} from '../redaction-writes';
import { env } from './env';
import { shredditIdentity } from './identity-suggestions';
import { boundedText } from './listings';
import { parseHtml } from './page-reads';
import { redditRateLimited, shredditGraphql } from './post-reads';
import type { PostRequest, RedactItem } from './types';

// Redaction (docs/redaction-spec.md): writes only to items this page read from the signed-in account's own lists.
// The modhash stays here, in the page world; the extension's other scripts never receive it.
export const redaction = {
  username: '',
  modhash: '',
  native: false,
  allowed: new Map<string, string>(),
  cursors: new Map<string, string>(),
  dirty: false
};

export const redactSources: Record<string, string[]> = {
  overview: ['new'],
  submitted: ['new', 'top', 'controversial'],
  comments: ['new', 'top', 'controversial']
};

// S10-S11 (docs/plans/archive/shreddit-endpoint-fallback-plan-2026-12-03.md): when /api/me.json or a legacy write is
// refused as gone (403/404/410), the page latches Shreddit's own writes, which use the csrf_token cookie. Requests
// and answers are built and read in src/posts/redaction-writes.ts.
export const redactCsrf = () => {
  try {
    return decodeURIComponent(document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/)?.[1] || '');
  } catch {
    return '';
  }
};

export async function redactIdentity(signal: AbortSignal) {
  let name = '',
    modhash = '';
  const response = redaction.native
    ? null
    : await fetch(new URL('/api/me.json', location.origin).href, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal
      });
  if (response && !response.ok && response.status !== 401 && !redactGone(response.status))
    throw Error('Reddit could not confirm your account (HTTP ' + response.status + ').');
  if (response?.ok) {
    let data: { name?: string; modhash?: unknown } | undefined;
    try {
      data = JSON.parse(await boundedText(response))?.data;
    } catch {
      throw Error('Reddit could not confirm your account.');
    }
    if (!env.M.validateUsername(data?.name))
      throw Error('Sign in to Reddit to redact your posts and comments.');
    name = data!.name!;
    modhash =
      typeof data!.modhash === 'string' && /^[a-z0-9]{10,100}$/i.test(data!.modhash) ? data!.modhash : '';
  } else if (response?.status === 401) {
    throw Error('Sign in to Reddit to redact your posts and comments.');
  } else {
    if (response) redaction.native = true;
    const identity = await shredditIdentity(signal);
    if (!identity) throw Error('Sign in to Reddit to redact your posts and comments.');
    name = identity.username;
  }
  if (redaction.username && redaction.username.toLowerCase() !== name.toLowerCase()) {
    redaction.allowed.clear();
    redaction.cursors.clear();
    redaction.dirty = false;
  }
  redaction.username = name;
  redaction.modhash = modhash;
  return { username: name, canWrite: Boolean(modhash || redactCsrf()) };
}

export function redactNativePage(root: ParentNode, source: string, sort = 'new') {
  const feed = root.querySelector('shreddit-feed') || root,
    items: RedactItem[] = [];
  let unread = 0;
  const wanted =
    source === 'comments'
      ? 'shreddit-profile-comment'
      : source === 'submitted'
        ? 'shreddit-post'
        : 'shreddit-post,shreddit-profile-comment';
  for (const card of feed.querySelectorAll(wanted)) {
    if (card.closest('[data-rt-ui]')) continue;
    try {
      const comment = card.tagName === 'SHREDDIT-PROFILE-COMMENT',
        fullname = card.getAttribute(comment ? 'comment-id' : 'id');
      const author = comment
        ? card
            .querySelector('[id^="poster-info-"] a[href*="/user/"]')
            ?.getAttribute('href')
            ?.match(/\/user\/([A-Za-z0-9_-]{3,20})\/?$/)?.[1]
        : card.getAttribute('author');
      if (!author) throw Error('A native profile author could not be verified.');
      if (author.toLowerCase() !== redaction.username.toLowerCase()) continue;
      if (!(comment ? /^t1_[a-z0-9]{1,32}$/i : /^t3_[a-z0-9]{1,32}$/i).test(fullname || ''))
        throw Error('A native profile item could not be read.');
      const action = card.querySelector('shreddit-comment-action-row'),
        href =
          card.getAttribute('permalink') ||
          card.getAttribute('href') ||
          action?.getAttribute('permalink') ||
          '';
      let url: URL | undefined;
      try {
        url = new URL(href, location.origin);
      } catch {}
      const profile = url?.pathname.match(/^\/user\/([A-Za-z0-9_-]{3,20})\/comments\//)?.[1];
      const subreddit =
        url?.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/comments\//)?.[1] ||
        (profile?.toLowerCase() === redaction.username.toLowerCase() ? 'u_' + profile : '');
      const created =
        Date.parse(
          card.getAttribute('created-timestamp') ||
            card.querySelector('faceplate-timeago[ts]')?.getAttribute('ts') ||
            card.querySelector('time[datetime]')?.getAttribute('datetime')!
        ) / 1000;
      const content = card.querySelector(comment ? '.md' : '[slot="text-body"]');
      if (!subreddit || url!.origin !== location.origin || !Number.isFinite(created) || (comment && !content))
        throw Error('A native profile item is incomplete.');
      const paragraphs = [...(content?.querySelectorAll('p') || [])],
        body = paragraphs.length
          ? paragraphs.map((p) => p.textContent!.trim()).join('\n\n')
          : content?.textContent?.trim() || '';
      const score = Number((comment ? action : card)?.getAttribute('score'));
      if (!(comment ? action : card)?.hasAttribute('score') || !Number.isFinite(score))
        throw Error('A native profile score could not be read.');
      const item = {
        fullname: fullname!.toLowerCase(),
        kind: comment ? 'comment' : 'post',
        subreddit,
        created,
        score,
        body: body.slice(0, 100000),
        title: (card.getAttribute('post-title') || card.querySelector('h2')?.textContent || '')
          .trim()
          .slice(0, 300),
        isSelf: !comment && (card.getAttribute('post-type') === 'text' || Boolean(content)),
        permalink: url!.pathname + url!.search,
        deleted: body === '[deleted]',
        pinned: card.hasAttribute('stickied') || card.getAttribute('is-stickied') === 'true'
      };
      if (redaction.allowed.size < 50000 || redaction.allowed.has(item.fullname))
        redaction.allowed.set(item.fullname, item.kind);
      items.push(item);
    } catch {
      unread++; /* Keep readable authored items; skipped cards never enter the write allow-list. */
    }
  }
  let after: string | null = null;
  const view = source === 'submitted' ? 'posts' : source,
    cursorKey = source + ':' + sort;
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
      url.pathname !== '/svc/shreddit/profiles/profile_' + view + '-more-posts/' + sort + '/' ||
      url.searchParams.get('name')?.toLowerCase() !== redaction.username.toLowerCase() ||
      url.href.length > 2048
    )
      throw Error('Reddit’s native profile continuation changed.');
    after = url.pathname + url.search;
    if (redaction.cursors.size >= 1000) redaction.cursors.delete(redaction.cursors.keys().next().value!);
    redaction.cursors.set(after, cursorKey);
    break;
  }
  return {
    items,
    after,
    hasMore: Boolean(after),
    scanned: items.length + unread,
    unread,
    transport: 'native-profile'
  };
}

export async function redactNativeList(input: PostRequest, signal: AbortSignal) {
  const sort = input.sort,
    cursorKey = input.source + ':' + sort;
  let url: URL;
  if (input.after != null) {
    if (typeof input.after !== 'string' || redaction.cursors.get(input.after) !== cursorKey)
      throw Error('Invalid native profile cursor.');
    url = new URL(input.after, location.origin);
  } else {
    const path =
      '/user/' +
      encodeURIComponent(redaction.username) +
      '/' +
      (input.source === 'overview' ? '' : input.source + '/');
    // Reuse the actual signed-in profile only when it matches the requested sort/range without virtualization.
    const current =
        location.pathname.replace(/\/$/, '').toLowerCase() === path.replace(/\/$/, '').toLowerCase(),
      params = new URLSearchParams(location.search),
      pageSort = (params.get('sort') || '').toLowerCase(),
      sameSort =
        sort === 'new'
          ? !pageSort || pageSort === 'new'
          : pageSort === sort && /^all$/i.test(params.get('t') || '');
    if (
      !redaction.dirty &&
      current &&
      sameSort &&
      ![...params.keys()].some((k) => k.startsWith('rt_')) &&
      !document.querySelector('shreddit-feed .virtualized-placeholder') &&
      document.querySelector('shreddit-feed shreddit-post,shreddit-feed shreddit-profile-comment')
    )
      return redactNativePage(document, input.source, sort);
    url = new URL(path, location.origin);
    url.searchParams.set('sort', sort);
    if (sort !== 'new') url.searchParams.set('t', 'all');
  }
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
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
      'Reddit could not load your native ' + input.source + ' profile (HTTP ' + response.status + ').'
    );
  const text = await boundedText(response, 6000000),
    doc = parseHtml(text);
  if (!input.after && !doc.querySelector('shreddit-feed'))
    throw Error('Reddit returned no native profile feed.');
  if (
    input.after &&
    /<(?:html|body)\b/i.test(text) &&
    !doc.querySelector('shreddit-feed,shreddit-post,shreddit-profile-comment')
  )
    throw Error('Reddit returned an unexpected native profile page.');
  const value = redactNativePage(doc, input.source, sort);
  if (value.after && value.after === input.after)
    throw Error('Reddit repeated the native profile continuation.');
  return value;
}

export async function redactList(input: PostRequest, signal: AbortSignal) {
  if (!redaction.username || input.username !== redaction.username)
    throw Error('Confirm your account first.');
  if (!Object.hasOwn(redactSources, input.source) || !redactSources[input.source].includes(input.sort))
    throw Error('Invalid list.');
  return redactNativeList(input, signal);
}

export async function redactNativeItem(input: ReturnType<typeof checkRedactInput>, signal: AbortSignal) {
  const request = nativeRedactRequest(input.fullname, input.step, input.text);
  if (Date.now() < env.cooldown) return redactLimited(String(Math.ceil((env.cooldown - Date.now()) / 1000)));
  let response: Response | null;
  if (request.kind === 'graphql')
    response = await shredditGraphql(request.operation, request.variables, signal);
  else {
    const token = redactCsrf();
    response = token
      ? await fetch(new URL(request.path, location.origin).href, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: redactAccept },
          body: new URLSearchParams({ ...request.fields, csrf_token: token }),
          signal
        })
      : null;
  }
  if (!response)
    return {
      written: false,
      reason: 'Reddit didn’t provide the token needed to edit or delete. Reload the page and try again.'
    };
  const text = response.ok ? await boundedText(response, 256000) : '';
  return readNativeRedactAnswer(request, input.step, response.status, text, {
    retryAfter: response.headers.get('retry-after'),
    doc: request.kind === 'edit-post' && text ? parseHtml(text) : null
  });
}

export async function redactItem(input: PostRequest, signal: AbortSignal) {
  if ((['url', 'origin', 'method', 'headers'] as const).some((key) => input[key] !== undefined))
    throw Error('Invalid redaction request.');
  const write = checkRedactInput(input.fullname, input.step, input.text);
  if (!redaction.allowed.has(write.fullname))
    throw Error('This item wasn’t read from your own lists on this page, so it can’t be changed.');
  if (!redaction.username || input.username !== redaction.username)
    throw Error('Confirm your account first.');
  let result: RedactResult;
  if (redaction.native || !redaction.modhash) result = await redactNativeItem(write, signal);
  else {
    const request = legacyRedactRequest(write.fullname, write.step, write.text);
    const response = await fetch(new URL(request.path, location.origin).href, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Modhash': redaction.modhash,
        Accept: 'application/json'
      },
      body: request.body,
      signal
    });
    const answer = readLegacyRedactAnswer(
      write.step,
      response.status,
      response.ok ? await boundedText(response) : '',
      response.headers.get('retry-after')
    );
    if (answer === 'gone') {
      // The legacy write is gone for this page: every later write goes through Shreddit.
      redaction.native = true;
      result = await redactNativeItem(write, signal);
    } else result = answer;
  }
  if (!result.written) return result;
  if (write.step === 'delete') redaction.allowed.delete(write.fullname);
  redaction.dirty = true;
  return result;
}
