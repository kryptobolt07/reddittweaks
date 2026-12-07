/* Blocked profile listing, signed-out cards and blocked thread items. */

import { authorQuery, searchCursor } from '../search-cursor';
import { env } from './env';
import { commentListing, postListing } from './listings';
import { publicBrowserSupported } from './native-reads';
import { pageKey, parseHtml, publicBrowserRead, sharedBlockedRead } from './page-reads';
import { blockedContext, extractHoverAvatar, parseBlockedProfileMetadata } from './profile-hover';
import type { PostRequest, SignedOutCardEntry, ThreadMediaItem } from './types';

export function parseBlockedProfileListing(
  doc: Document,
  username: string,
  { continuation = false, previousUrl = null }: { continuation?: boolean; previousUrl?: string | null } = {}
) {
  const feed = doc.querySelector('main shreddit-feed,shreddit-feed') || doc,
    posts: Array<RTNormalizedPost | RTNormalizedComment> = [],
    seen = new Set<string>(),
    markup = new Map<string, string>();
  const closestCard = (node: Element | null | undefined) =>
    node?.closest?.('shreddit-post,shreddit-profile-comment,shreddit-comment');
  const own = (card: Element, selector: string) =>
    [...card.querySelectorAll(selector)].find((n) => closestCard(n) === card);
  const flag = (card: Element, name: string) =>
    card.hasAttribute(name) && !['false', '0'].includes(String(card.getAttribute(name)).toLowerCase());
  const cardBody = (card: Element) => {
    const node = own(
      card,
      '[slot="text-body"],[slot="comment"],[id$="-comment-rtjson-content"],[id$="-post-rtjson-content"],[id$="-rtjson-content"],.md'
    );
    if (!node) return '';
    const clone = node.cloneNode(true) as Element;
    for (const bad of clone.querySelectorAll(
      'shreddit-comment,shreddit-profile-comment,shreddit-post,script,style'
    ))
      bad.remove();
    const paras = [...clone.querySelectorAll('p')].map((p) => p.textContent!.trim()).filter(Boolean);
    return paras.length ? paras.join('\n\n') : clone.textContent!.trim();
  };
  const commentPostTitle = (card: Element, postId: string) => {
    const pattern = new RegExp('^/(?:r|user)/[\\w-]+/comments/' + postId + '/[^/]*/?$', 'i');
    for (const a of card.querySelectorAll('a[href]')) {
      let p: string;
      try {
        p = new URL(a.getAttribute('href')!, location.origin).pathname;
      } catch {
        continue;
      }
      if (pattern.test(p)) {
        const text = a.textContent!.trim();
        if (text) return text.slice(0, 300);
      }
    }
    return '';
  };
  const cards = [...feed.querySelectorAll('shreddit-post,shreddit-profile-comment')]
    .filter((card) => !card.closest('[data-rt-ui]'))
    .slice(0, 100);
  for (const card of cards) {
    try {
      const isComment = card.tagName === 'SHREDDIT-PROFILE-COMMENT';
      if (!isComment) {
        const fullname = (card.id || card.getAttribute('id') || '').toLowerCase();
        if (!env.M.validateId(fullname) || !fullname.startsWith('t3_')) continue;
        const author = card.getAttribute('author') || '';
        if (author && author.toLowerCase() !== username.toLowerCase()) continue;
        const href =
          card.getAttribute('permalink') ||
          own(card, 'a[slot="full-post-link"],a[slot="title"]')?.getAttribute('href') ||
          '';
        const linkUrl = href ? new URL(href, location.origin) : null;
        if (linkUrl && linkUrl.origin !== location.origin) continue;
        const pathName = linkUrl?.pathname || '';
        const created =
          Date.parse(
            card.getAttribute('created-timestamp') ||
              own(card, 'faceplate-timeago[ts]')?.getAttribute('ts') ||
              own(card, 'time[datetime]')?.getAttribute('datetime') ||
              ''
          ) / 1000;
        const preview = own(
          card,
          '[slot="post-media-container"] img[src],[slot="post-media-container"] faceplate-img[src],[slot="thumbnail"] img[src],[slot="thumbnail"] faceplate-img[src],img[data-testid="post-thumbnail"],faceplate-img[data-testid="post-thumbnail"]'
        );
        const contentHref = card.getAttribute('content-href') || '';
        const post = env.M.normalizePost(
          {
            id: fullname.slice(3),
            author: author || username,
            title: card.getAttribute('post-title') || own(card, '[slot="title"]')?.textContent?.trim() || '',
            selftext: cardBody(card),
            subreddit: (
              card.getAttribute('subreddit-name') ||
              card.getAttribute('subreddit-prefixed-name') ||
              pathName.match(/^\/r\/([^/]+)\//)?.[1] ||
              ''
            ).replace(/^r\//i, ''),
            created_utc: created,
            permalink: linkUrl ? linkUrl.pathname + linkUrl.search : undefined,
            url: contentHref,
            postType: card.getAttribute('post-type') || undefined,
            is_self: ['text', 'textmedia'].includes(card.getAttribute('post-type')!),
            over_18: flag(card, 'nsfw') || flag(card, 'is-nsfw'),
            spoiler: flag(card, 'spoiler') || flag(card, 'is-spoiler'),
            score: Number(card.getAttribute('score')) || 0,
            num_comments: Number(card.getAttribute('comment-count')) || 0,
            link_flair_text: own(card, '[slot="post-flair"]')?.textContent?.trim() || '',
            domain: card.getAttribute('domain') || '',
            thumbnail:
              env.M.mediaUrl(
                preview?.getAttribute('src') ||
                  own(card, 'video[poster]')?.getAttribute('poster') ||
                  card.getAttribute('thumbnail') ||
                  contentHref
              ) || undefined,
            subredditIcon:
              own(card, '[slot="credit-bar"] img[src],.shreddit-subreddit-icon__icon img[src]')?.getAttribute(
                'src'
              ) || undefined
          },
          { source: 'reddit' }
        );
        if (post && !seen.has(post.fullname)) {
          seen.add(post.fullname);
          posts.push(post);
          markup.set(post.fullname, card.outerHTML);
        }
      } else {
        const fullname = (
          card.getAttribute('comment-id') ||
          card.getAttribute('thingid') ||
          card.id ||
          ''
        ).toLowerCase();
        if (!env.M.validateCommentId(fullname) || !fullname.startsWith('t1_')) continue;
        const overflow = own(card, 'shreddit-overflow-menu[author-name]'),
          actionRow = own(card, 'shreddit-comment-action-row');
        const author =
          card.getAttribute('author') ||
          overflow?.getAttribute('author-name') ||
          actionRow?.getAttribute('author') ||
          own(card, '[id^="poster-info-"] a[href*="/user/"]')
            ?.getAttribute('href')
            ?.match(/\/user\/([\w-]{1,20})\/?$/i)?.[1] ||
          '';
        if (author && author.toLowerCase() !== username.toLowerCase()) continue;
        const href =
          card.getAttribute('permalink') ||
          card.getAttribute('href') ||
          actionRow?.getAttribute('permalink') ||
          own(card, 'a[href*="/comment/"]')?.getAttribute('href') ||
          '';
        const linkUrl = new URL(href, location.origin);
        if (linkUrl.origin !== location.origin) continue;
        const pathName = linkUrl.pathname,
          postId = pathName.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1];
        if (!postId) continue;
        const created =
          Date.parse(
            card.getAttribute('created-timestamp') ||
              own(card, 'faceplate-timeago[ts]')?.getAttribute('ts') ||
              own(card, 'time[datetime]')?.getAttribute('datetime') ||
              ''
          ) / 1000;
        const profileSub = pathName.match(/^\/user\/([\w-]{1,20})\/comments\//i)?.[1];
        const subreddit = (
          card.getAttribute('subreddit-name') ||
          card.getAttribute('subreddit-prefixed-name') ||
          pathName.match(/^\/r\/([^/]+)\//)?.[1] ||
          (profileSub ? 'u_' + profileSub : '')
        ).replace(/^r\//i, '');
        const score =
          Number(
            card.getAttribute('score') ??
              actionRow?.getAttribute('score') ??
              own(card, 'faceplate-number[number]')?.getAttribute('number')
          ) || 0;
        const comment = env.M.normalizeComment(
          {
            id: fullname.slice(3),
            author: author || username,
            body: cardBody(card),
            link_id: 't3_' + postId,
            parent_id: card.getAttribute('parentid') || card.getAttribute('parent-id') || 't3_' + postId,
            link_title:
              card.getAttribute('post-title') ||
              own(card, 'h2')?.textContent?.trim() ||
              commentPostTitle(card, postId),
            subreddit,
            created_utc: created,
            score,
            permalink: linkUrl.pathname + linkUrl.search,
            over_18: flag(card, 'nsfw') || flag(card, 'is-nsfw'),
            spoiler: flag(card, 'spoiler') || flag(card, 'is-spoiler'),
            subredditIcon:
              own(card, '.shreddit-subreddit-icon__icon img[src],[avatar] img[src]')?.getAttribute('src') ||
              undefined
          },
          { source: 'reddit' }
        );
        if (comment && !seen.has(comment.fullname)) {
          seen.add(comment.fullname);
          posts.push(comment);
          markup.set(comment.fullname, card.outerHTML);
        }
      }
    } catch {
      /* Skip malformed cards cleanly. */
    }
  }
  let nextUrl: string | null = null;
  for (const partial of feed.querySelectorAll('faceplate-partial[src*="/svc/shreddit/profiles/"]')) {
    try {
      const u = new URL(partial.getAttribute('src')!, location.origin);
      if (!u.pathname.includes('more-posts') || u.origin !== location.origin || u.href.length > 4096)
        continue;
      if (
        !/^\/svc\/shreddit\/profiles\/profile_(overview|posts|comments)-more-posts\/(new|hot|top)\/$/.test(
          u.pathname
        )
      )
        continue;
      if (u.searchParams.get('name')?.toLowerCase() !== username.toLowerCase()) continue;
      const candidate = u.pathname + u.search;
      if (candidate !== previousUrl) {
        nextUrl = candidate;
        break;
      }
    } catch {}
  }
  const metadata = continuation ? null : parseBlockedProfileMetadata(doc, username);
  return { metadata, posts, nextUrl, cards: markup };
}

// A signed-out profile page already holds Reddit's own native card for every
// item it lists, in the profile feed's markup. Keep them so each card renders
// from the page that listed it instead of being fetched again one by one.
// Each entry carries the page's Profile module loader, as a single-card
// fragment carries its own, so rarer components (galleries) still load.
// Page-world memory only, bounded, and scoped to one visited profile.
export const signedOutCards = new Map<string, SignedOutCardEntry>();

export const signedOutCardLimit = 200;

export const signedOutCardMs = 600000;

export function keepSignedOutCards(doc: Document, username: string, cards: Map<string, string>) {
  const owner = String(username).toLowerCase();
  if (owner !== env.signedOutOwner) {
    signedOutCards.clear();
    env.signedOutOwner = owner;
  }
  const loader = doc.querySelector('faceplate-loader[name^="Profile_"]')?.outerHTML || '',
    expires = Date.now() + signedOutCardMs;
  for (const [fullname, html] of cards) {
    signedOutCards.delete(fullname);
    signedOutCards.set(fullname, { text: loader + html, expires });
  }
  while (signedOutCards.size > signedOutCardLimit) signedOutCards.delete(signedOutCards.keys().next().value!);
}

export function signedOutCard(
  username: string | null | undefined,
  fullname: string,
  comments: boolean,
  input?: PostRequest | null
) {
  // Listing pages are card view; a compact post card still comes from Reddit's compact fragment.
  if (
    !comments &&
    (input?.view || new URLSearchParams(location.search).get('feedViewType')) === 'compactView'
  )
    return null;
  if (String(username || '').toLowerCase() !== env.signedOutOwner) return null;
  const entry = signedOutCards.get(fullname);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    signedOutCards.delete(fullname);
    return null;
  }
  return entry.text;
}

export async function blockedProfilePage(input: PostRequest, signal?: AbortSignal) {
  blockedContext(input);
  const path = pageKey();
  if (!publicBrowserSupported()) throw Error('Signed-out profile browsing is unavailable in this browser.');
  if (input.mode != null && !['profile', 'search'].includes(input.mode))
    throw Error('Invalid blocked profile mode.');
  const mode =
    input.mode === 'search' ||
    (input.mode !== 'profile' &&
      (input.type != null || input.kind != null || input.query !== undefined || input.cursor !== undefined))
      ? 'search'
      : 'profile';
  const validRanges = ['hour', 'day', 'week', 'month', 'year', 'all'];
  const tRaw = input.t ?? input.range;
  if (tRaw != null && !validRanges.includes(tRaw)) throw Error('Invalid time range.');
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (mode === 'search') {
      const type =
        input.type ?? (input.kind === 'comment' ? 'comments' : input.kind === 'post' ? 'posts' : '');
      if (!['posts', 'comments'].includes(type)) throw Error('Invalid blocked profile search type.');
      const query =
        input.query === undefined ? '' : typeof input.query === 'string' ? input.query.trim() : null;
      if (query === null || query.length > 300 || /[\u0000-\u001f\u007f]/.test(query))
        throw Error('Invalid search words.');
      const hasQuery = Boolean(query),
        sort = input.sort ?? (hasQuery ? 'relevance' : 'new'),
        range = tRaw ?? 'all';
      if (!['new', 'hot', 'top', 'relevance', 'comments'].includes(sort))
        throw Error('Invalid blocked profile sort.');
      if (
        input.cursor != null &&
        (typeof input.cursor !== 'string' ||
          !input.cursor ||
          input.cursor.length > 4096 ||
          /[\u0000-\u001f\u007f]/.test(input.cursor))
      )
        throw Error('Invalid search cursor.');
      const q = authorQuery(input.username) + (hasQuery ? ' ' + query : '');
      const url = new URL('/svc/shreddit/search/', location.origin);
      url.searchParams.set('q', q);
      url.searchParams.set('type', type);
      url.searchParams.set('sort', sort);
      if (sort === 'top' || (tRaw != null && (hasQuery || tRaw !== 'all'))) url.searchParams.set('t', range);
      url.searchParams.set('limit', '25');
      if (input.cursor) url.searchParams.set('cursor', input.cursor);
      const html = await Promise.race([
        sharedBlockedRead(url.href, controller.signal, input.refresh === true),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(Error('Signed-out search timed out. Try again.'));
          }, 25000);
        })
      ]);
      if (signal?.aborted || pageKey() !== path)
        throw Error(signal?.aborted ? 'Post request cancelled.' : 'Page changed. Try again.');
      const listing = (type === 'comments' ? commentListing : postListing)(html, input.username, {
        sort,
        range,
        stream: 'public',
        q,
        search: hasQuery
      });
      const nextCursor = searchCursor(parseHtml(html), input.username, type, sort, range, {
        q,
        search: hasQuery
      });
      return {
        mode: 'search',
        type,
        sort,
        metadata: null,
        posts: listing.posts,
        nextUrl: null,
        cursor: nextCursor,
        after: nextCursor,
        hasMore: Boolean(nextCursor),
        incomplete: true,
        source: 'reddit',
        signedOut: true
      };
    }
    const isContinuation = input.moreUrl != null || input.after != null;
    const rawMoreUrl = input.moreUrl ?? input.after;
    let url: URL,
      tab = 'overview',
      sort = 'new';
    if (isContinuation) {
      if (
        typeof rawMoreUrl !== 'string' ||
        !rawMoreUrl ||
        rawMoreUrl.length > 4096 ||
        /[\u0000-\u001f\u007f]/.test(rawMoreUrl)
      )
        throw Error('Invalid profile continuation.');
      url = new URL(rawMoreUrl, location.origin);
      const m = url.pathname.match(
        /^\/svc\/shreddit\/profiles\/profile_(overview|posts|comments)-more-posts\/(new|hot|top)\/$/
      );
      const allowed = [
        'sort',
        'after',
        'name',
        'navigationSessionId',
        'feedLength',
        'referer',
        'distance',
        't',
        'cursor'
      ];
      if (
        !m ||
        url.origin !== location.origin ||
        url.username ||
        url.password ||
        url.port ||
        url.hash ||
        url.searchParams.get('name')?.toLowerCase() !== input.username.toLowerCase() ||
        (url.searchParams.has('sort') && url.searchParams.get('sort') !== m[2]) ||
        (url.searchParams.has('t') && !validRanges.includes(url.searchParams.get('t')!)) ||
        [...url.searchParams.keys()].some(
          (key) => !allowed.includes(key) || url.searchParams.getAll(key).length !== 1
        ) ||
        [...url.searchParams.values()].some((v) => /[\u0000-\u001f\u007f]/.test(v))
      )
        throw Error('Invalid profile continuation.');
      tab = m[1] === 'posts' ? 'submitted' : m[1];
      sort = m[2];
    } else {
      const rawTab = input.tab ?? input.view ?? 'overview';
      tab = rawTab === 'posts' ? 'submitted' : rawTab;
      sort = input.sort ?? 'new';
      if (!['overview', 'submitted', 'comments'].includes(tab)) throw Error('Invalid profile tab.');
      if (!['new', 'hot', 'top'].includes(sort)) throw Error('Invalid profile sort.');
      url = new URL(
        '/user/' + encodeURIComponent(input.username) + '/' + (tab === 'overview' ? '' : tab + '/'),
        location.origin
      );
      url.searchParams.set('sort', sort);
      if (tRaw != null) url.searchParams.set('t', tRaw);
    }
    const html = await Promise.race([
      sharedBlockedRead(url.href, controller.signal, input.refresh === true),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Signed-out profile load timed out. Try again.'));
        }, 25000);
      })
    ]);
    if (signal?.aborted || pageKey() !== path)
      throw Error(signal?.aborted ? 'Post request cancelled.' : 'Page changed. Try again.');
    const doc = parseHtml(html),
      parsed = parseBlockedProfileListing(doc, input.username, {
        continuation: isContinuation,
        previousUrl: isContinuation ? url.pathname + url.search : null
      });
    keepSignedOutCards(doc, input.username, parsed.cards);
    return {
      mode: 'profile',
      tab,
      sort,
      metadata: parsed.metadata,
      posts: parsed.posts,
      nextUrl: parsed.nextUrl,
      after: parsed.nextUrl,
      cursor: null,
      hasMore: Boolean(parsed.nextUrl),
      incomplete: true,
      source: 'reddit',
      signedOut: true
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// On a post page, an account that blocked the reader shows as [deleted]: its post loses its body and media,
// and its comments read "Comment deleted by user". Reddit's signed-out view of the same items tells a block
// from a real deletion. Only items of this thread that Reddit shows signed out with a live author return.
export function threadContext(input: PostRequest) {
  const postId = location.pathname
    .match(/^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1]
    ?.toLowerCase();
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !postId ||
    input.postId !== postId
  )
    throw Error('Open the matching Reddit post.');
  if (document.querySelector('shreddit-app')?.getAttribute('user-logged-in') === 'false')
    throw Error('Sign in to Reddit to check blocked accounts.');
  if (['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof PostRequest] !== undefined))
    throw Error('Invalid blocked thread request.');
  const ids = input.ids === undefined ? [] : input.ids;
  if (
    !Array.isArray(ids) ||
    ids.length > 10 ||
    !ids.every((id) => typeof id === 'string' && /^t1_[a-z0-9]{1,32}$/.test(id))
  )
    throw Error('Invalid comment list.');
  return { postId, ids: [...new Set(ids)] };
}

export const liveAuthor = (name: string) => env.M.validateUsername(name) && !/^\[deleted\]$/i.test(name);

export function threadBody(node: Element | null | undefined) {
  if (!node) return { body: '', bodyHtml: '' };
  const clone = node.cloneNode(true) as Element;
  for (const bad of clone.querySelectorAll(
    'script,style,template,shreddit-comment,shreddit-profile-comment,shreddit-post'
  ))
    bad.remove();
  const html = clone.innerHTML.trim(),
    paras = [...clone.querySelectorAll('p')].map((p) => p.textContent!.trim()).filter(Boolean);
  return {
    body: (paras.length ? paras.join('\n\n') : clone.textContent!.trim()).slice(0, 40000),
    bodyHtml: html.length <= 100000 ? html : ''
  };
}

export function signedOutThreadComment(doc: Document, id: string, postId: string) {
  const card = doc.querySelector('shreddit-profile-comment[comment-id="' + id + '"]');
  if (!card) return null;
  const own = (selector: string) =>
    [...card.querySelectorAll(selector)].find((node) => node.closest('shreddit-profile-comment') === card);
  const actionRow = own('shreddit-comment-action-row'),
    overflow = own('shreddit-overflow-menu[author-name]');
  const author =
    card.getAttribute('author') ||
    overflow?.getAttribute('author-name') ||
    actionRow?.getAttribute('author') ||
    own('[id^="poster-info-"] a[href*="/user/"]')
      ?.getAttribute('href')
      ?.match(/\/user\/([\w-]{1,20})\/?$/i)?.[1] ||
    '';
  const href =
    card.getAttribute('permalink') ||
    actionRow?.getAttribute('permalink') ||
    own('a[href*="/comment/"]')?.getAttribute('href') ||
    '';
  let path = '';
  try {
    path = new URL(href, location.origin).pathname;
  } catch {}
  if (
    !liveAuthor(author) ||
    path.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1]?.toLowerCase() !== postId
  )
    return null;
  const { body, bodyHtml } = threadBody(
    own('[id$="-rtjson-content"]') || own('[slot="comment"]') || own('.md')
  );
  if (!body || env.M.noticeStatus?.(body)) return null;
  return { id: id.slice(3), author, body, bodyHtml, avatar: extractHoverAvatar(card) };
}

export function signedOutThreadPost(doc: Document, postId: string) {
  const card = doc.querySelector('shreddit-post[id="t3_' + postId + '"]');
  if (!card) return null;
  const author = card.getAttribute('author') || '';
  if (!liveAuthor(author)) return null;
  const own = (selector: string) =>
    [...card.querySelectorAll(selector)].find((node) => node.closest('shreddit-post') === card);
  const { body, bodyHtml } = threadBody(
    own('[slot="text-body"] [id$="-rtjson-content"]') || own('[slot="text-body"]')
  );
  const type = card.getAttribute('post-type') || '',
    href = card.getAttribute('content-href') || '',
    media: ThreadMediaItem[] = [];
  const add = (kind: string, url: string | null | undefined, extra: { poster?: string } = {}) => {
    const safe = env.M.mediaUrl(url);
    if (safe && media.length < 20 && !media.some((item) => item.url === safe))
      media.push({ kind, url: safe, ...extra });
  };
  if (type === 'image') add('image', href);
  if (type === 'gallery')
    for (const img of card.querySelectorAll('gallery-carousel img[src],gallery-carousel img[data-lazy-src]'))
      add('image', img.getAttribute('src') || img.getAttribute('data-lazy-src'));
  const player = own('shreddit-player,shreddit-player-2');
  if (player) {
    const poster = env.M.mediaUrl(player.getAttribute('poster') || player.getAttribute('preview') || '');
    if (poster) media.push({ kind: 'video', poster, url: poster });
  }
  if (!media.length) {
    const preview = own(
      '[slot="post-media-container"] img[src],[slot="thumbnail"] img[src],img[data-testid="post-thumbnail"]'
    );
    if (preview) add('thumbnail', preview.getAttribute('src'));
  }
  return {
    id: postId,
    author,
    title: card.getAttribute('post-title') || '',
    body,
    bodyHtml,
    media,
    url: href,
    postType: type
  };
}

export async function blockedThreadItems(input: PostRequest, signal?: AbortSignal) {
  const { postId, ids } = threadContext(input),
    path = pageKey();
  if (!publicBrowserSupported()) return { unsupported: true, comments: [], post: null };
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  const read = async (url: URL) => {
    const text = await publicBrowserRead(url.href, controller.signal, false);
    if (controller.signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    return parseHtml(text);
  };
  const comments: NonNullable<ReturnType<typeof signedOutThreadComment>>[] = [],
    missing: string[] = [];
  let post: ReturnType<typeof signedOutThreadPost> = null,
    failed = false;
  try {
    if (input.post === true) {
      try {
        const url = new URL('/svc/shreddit/partial-feed-post/t3_' + postId, location.origin);
        url.searchParams.set('isProfile', 'true');
        post = signedOutThreadPost(await read(url), postId);
      } catch (error) {
        if (controller.signal.aborted || pageKey() !== path) throw error;
        failed = true;
      }
    }
    for (const id of ids) {
      try {
        const url = new URL('/svc/shreddit/comment/' + id, location.origin);
        url.searchParams.set('isProfile', 'true');
        const found = signedOutThreadComment(await read(url), id, postId);
        if (found) comments.push(found);
        else missing.push(id);
      } catch (error) {
        if (controller.signal.aborted || pageKey() !== path) throw error;
        failed = true;
      }
    }
    return { post, comments, missing, incomplete: failed };
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
