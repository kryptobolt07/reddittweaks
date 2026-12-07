/* Raffle winner, thread and tree reads. */

import { env } from './env';
import { signedInUsername } from './identity-suggestions';
import { boundedText } from './listings';
import { communityName } from './moderation';
import { parseHtml } from './page-reads';
import { redditRateLimited } from './post-reads';
import type {
  BridgeLoader,
  PostRequest,
  RaffleEntry,
  RaffleRawEntry,
  RaffleTreeRequest as TreeReq
} from './types';

// Raffles (docs/raffle-spec.md): comments of one post and account facts, read with the reader's session.
export const raffleId = /^[a-z0-9]{1,10}$/i;

export const raffleComment = /^[a-z0-9]{1,32}$/i;

export const raffleEntry = (raw: RaffleRawEntry | null | undefined, postId: string) => {
  if (!raw || typeof raw !== 'object' || !raffleComment.test(raw.id || '')) return null;
  return {
    id: raw.id!.toLowerCase(),
    author: typeof raw.author === 'string' ? raw.author.slice(0, 20) : '',
    created_utc: Number(raw.created_utc) || 0,
    parent_id: typeof raw.parent_id === 'string' ? raw.parent_id.slice(0, 40) : '',
    body: typeof raw.body === 'string' ? raw.body.slice(0, 2000) : '',
    permalink:
      typeof raw.permalink === 'string' && raw.permalink.startsWith('/')
        ? raw.permalink.slice(0, 300)
        : '/comments/' + postId + '/comment/' + raw.id + '/',
    removed_by_category: raw.removed_by_category ?? null
  };
};

// Winners' comments for a public draw, each from the partial Reddit's own client renders for one comment
// (/svc/shreddit/comment/t1_<id>, measured 2026-12-06), three at a time. Only that comment, and only if it belongs to
// the open post, is used; one failure skips only that row. A 429 stops the rest and starts the shared cooldown.
export async function raffleWinnerComments(input: PostRequest, signal?: AbortSignal) {
  if (
    !raffleId.test(input.postId || '') ||
    !Array.isArray(input.ids) ||
    !input.ids.length ||
    input.ids.length > 100 ||
    !input.ids.every((id) => typeof id === 'string' && raffleComment.test(id))
  )
    throw Error('Invalid winner comments.');
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const postId = input.postId.toLowerCase(),
    ids = [...new Set(input.ids.map((id) => id.toLowerCase()))],
    entries: RaffleEntry[] = [];
  let failures = 0,
    limited = false;
  const one = async (id: string) => {
    try {
      const response = await fetch(new URL('/svc/shreddit/comment/t1_' + id, location.origin).href, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
        signal
      });
      if (redditRateLimited(response)) limited = true;
      if (!response.ok) throw Error('HTTP ' + response.status);
      const node = [
        ...parseHtml(await boundedText(response, 1000000)).querySelectorAll('shreddit-comment[thingid]')
      ].find((n) => n.getAttribute('thingid')!.toLowerCase() === 't1_' + id);
      if (node && String(node.getAttribute('postid')).toLowerCase() === 't3_' + postId)
        entries.push(raffleNodeEntry(node, id, postId));
    } catch (error) {
      if (signal?.aborted) throw error;
      failures++;
    }
  };
  for (let i = 0; i < ids.length && !limited; i += 3) await Promise.all(ids.slice(i, i + 3).map(one));
  if (!entries.length && failures) throw Error('Reddit could not read the winner comments.');
  return { entries };
}

export async function raffleMe(signal: AbortSignal) {
  try {
    return { username: await signedInUsername(signal) };
  } catch {
    return { username: '' };
  }
}

// The post's facts from its feed partial (/svc/shreddit/partial-feed-post/t3_<id>), then the first page of Reddit's
// own comments partial (raffleTree). The answer carries that page's loaders, so the caller continues the chain
// without reading the first page again. /comments/<id>.json is no longer read (legacy endpoint, measured 2026-12-06).
export async function raffleThread(input: PostRequest, signal?: AbortSignal) {
  if (!raffleId.test(input.postId || '')) throw Error('Invalid post.');
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const postId = input.postId.toLowerCase(),
    topLevelOnly = input.topLevelOnly !== false;
  const response = await fetch(
    new URL('/svc/shreddit/partial-feed-post/t3_' + postId, location.origin).href,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
      signal
    }
  );
  if (redditRateLimited(response)) throw Error('Reddit asked us to wait (HTTP 429). Try again shortly.');
  if (!response.ok) throw Error('Reddit could not load the post (HTTP ' + response.status + ').');
  const card = parseHtml(await boundedText(response, 2000000)).querySelector(
      'shreddit-post[id="t3_' + postId + '"]'
    ),
    subreddit = card?.getAttribute('subreddit-name') || '';
  if (!card || !communityName.test(subreddit)) throw Error('Reddit returned an unexpected post.');
  const permalink = card.getAttribute('permalink') || '',
    post = {
      id: postId,
      author: (card.getAttribute('author') || '').slice(0, 20),
      title: (card.getAttribute('post-title') || '').slice(0, 300),
      subreddit,
      numComments: Number(card.getAttribute('comment-count')) || 0,
      permalink: permalink.startsWith('/') ? permalink.slice(0, 300) : ''
    };
  const page = await raffleTree({ postId, subreddit, loader: null }, signal);
  // Rate limited on the comments: the caller's chain reader waits and starts the chain itself.
  if (page.rateLimited)
    return { post, entries: [], missingTopLevel: ['comments'], missingReplies: topLevelOnly ? 0 : 1 };
  return {
    post,
    entries: page.entries,
    loaders: page.loaders,
    missingTopLevel: page.loaders.some((l) => l.topLevel) ? ['comments'] : [],
    missingReplies: page.loaders.filter((l) => !l.topLevel).length
  };
}

// Comments read with the same requests Reddit's own client makes (measured 2026-11-14,
// artifacts/research/verify/raffle/FINDINGS.md): the comments partial for the first page, then the
// "more comments" POST with its cursor and the page's csrf_token cookie. Works from any Reddit page.
// One page per call; the answer lists the next loaders (top-level and "more replies") for the caller to follow.
export const reddittImage = (url: string | null | undefined) => {
  const safe = env.M.avatarUrl(url);
  try {
    return safe && /(?:^|\.)(?:redditstatic\.com|redditmedia\.com|redd\.it)$/.test(new URL(safe).hostname)
      ? safe
      : '';
  } catch {
    return '';
  }
};

export const deepAll = (root: ParentNode, selector: string, acc: Element[] = []) => {
  for (const el of root.querySelectorAll(selector)) acc.push(el);
  for (const t of root.querySelectorAll<HTMLTemplateElement>('template')) deepAll(t.content, selector, acc);
  return acc;
};

// One comment as a raffle entry, from the <shreddit-comment> Reddit's comments partial and
// /svc/shreddit/comment/<t1_id> both render (thingid, author, created, depth, parentid on replies, permalink).
export function raffleNodeEntry(node: Element, id: string, postId: string): RaffleEntry {
  const depth = Number(node.getAttribute('depth'));
  const body = node.querySelector('[slot="comment"]'),
    paras = body
      ? [...body.querySelectorAll('p,li,blockquote,h1,h2,h3,pre')].filter(
          (el) => !el.parentElement!.closest('p,li,blockquote,pre')
        )
      : [];
  const text = (
    paras.length
      ? paras
          .map((el) => el.textContent!.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join('\n')
      : String(body?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
  ).slice(0, 2000);
  const link = String(node.getAttribute('permalink') || '');
  const parent = String(node.getAttribute('parentid') || '').toLowerCase();
  return {
    id,
    author: String(node.getAttribute('author') || '').slice(0, 20),
    created_utc: Math.floor(Date.parse(node.getAttribute('created') || '') / 1000) || 0,
    parent_id: depth === 0 ? 't3_' + postId : /^t1_[a-z0-9]{1,32}$/.test(parent) ? parent : 't1_',
    body: text,
    permalink: link.startsWith('/') ? link.slice(0, 300) : '/comments/' + postId + '/comment/' + id + '/',
    avatar: reddittImage(node.getAttribute('avatar')),
    score: Number(node.getAttribute('score')) || 0,
    removed_by_category:
      /^(?:\[deleted\]|\[removed\])$/.test(text) ||
      node.hasAttribute('is-comment-deleted') ||
      node.hasAttribute('deleted')
        ? 'unknown'
        : null
  };
}

export async function raffleTree(input: TreeReq, signal?: AbortSignal) {
  if (!raffleId.test(input.postId || '') || !communityName.test(input.subreddit || ''))
    throw Error('Invalid post.');
  if (['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof TreeReq] !== undefined))
    throw Error('Invalid comment request.');
  const postId = input.postId.toLowerCase(),
    sub = input.subreddit;
  // Reddit's cursor grows ~700 characters per page (measured: 3,428 after six pages), so it is bounded generously.
  const path = new RegExp(
    '^/svc/shreddit/more-comments/r/' + sub + '/t3_' + postId + '\\?[^#\\s]{0,600}$',
    'i'
  );
  const valid = (l: BridgeLoader | null | undefined) =>
    l &&
    typeof l.src === 'string' &&
    typeof l.cursor === 'string' &&
    l.cursor.length > 0 &&
    l.cursor.length <= 200000 &&
    path.test(l.src);
  const accept = 'text/vnd.reddit.partial+html, text/html;q=0.9';
  let response: Response;
  if (input.loader == null) {
    const url = new URL('/svc/shreddit/comments/r/' + sub + '/' + postId, location.origin);
    for (const [k, v] of Object.entries({
      sort: 'old',
      'seeker-session': 'true',
      'render-mode': 'partial'
    }))
      url.searchParams.set(k, v);
    response = await fetch(url.href, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: accept },
      signal
    });
  } else {
    if (!valid(input.loader)) throw Error('Invalid comment loader.');
    const csrf = decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/) || [])[1] || '');
    response = await fetch(new URL(input.loader.src, location.origin).href, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: accept, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ cursor: input.loader.cursor, csrf_token: csrf }),
      signal
    });
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    return {
      entries: [],
      loaders: [],
      rateLimited: true,
      retryAfterMs: Number.isFinite(seconds) ? Math.min(300000, seconds * 1000) : 30000
    };
  }
  if (!response.ok) throw Error('Reddit could not load the comments (HTTP ' + response.status + ').');
  const doc = parseHtml(await boundedText(response, 8000000));
  const entries: RaffleEntry[] = [],
    ids = new Set<string>();
  for (const node of deepAll(doc, 'shreddit-comment[thingid]')) {
    const id = String(node.getAttribute('thingid')).toLowerCase().replace(/^t1_/, '');
    if (!raffleComment.test(id) || ids.has(id)) continue;
    ids.add(id);
    entries.push(raffleNodeEntry(node, id, postId));
  }
  const loaders = deepAll(doc, 'faceplate-partial[src*="more-comments"]')
    .map((p) => ({
      src: p.getAttribute('src') || '',
      cursor: p.querySelector<HTMLInputElement>('input[name="cursor"]')?.value || ''
    }))
    .filter(valid)
    .map((l) => ({ ...l, topLevel: /(?:^|[?&])top-level=1(?:&|$)/.test(l.src.split('?')[1] || '') }));
  return { entries, loaders };
}
