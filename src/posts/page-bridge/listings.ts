/* Bounded text reads and post and comment listings. */

import { authorQuery, commentPageCursor, postPageCursor, searchCursor } from '../search-cursor';
import { env } from './env';
import { parseHtml } from './page-reads';
import type { ListingOptions } from './types';

export async function boundedText(response: Response, max = 2500000) {
  if (Number(response.headers.get('content-length')) > max) throw Error('Reddit response is too large.');
  let text = '';
  if (response.body?.getReader) {
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    let bytes = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > max) {
          await reader.cancel();
          throw Error('Reddit response is too large.');
        }
        text += decoder.decode(part.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } else text = await response.text();
  if (text.length > max) throw Error('Reddit response is too large.');
  return text;
}

export function postListing(
  text: string,
  username: string,
  { sort = 'new', range = 'all', q = authorQuery(username), search = false }: ListingOptions = {}
) {
  const doc = parseHtml(text),
    posts: Array<RTNormalizedPost | RTNormalizedComment> = [],
    seen = new Set<string>();
  // Crossposts have no search-sdui-post test ID. Their outer view tracker is
  // the result; embedded original-post trackers must not become extra hits.
  const cards = doc.querySelectorAll('search-telemetry-tracker[view-events="search/view/post"]');
  let unread = 0;
  if (cards.length > 100) throw Error('Reddit returned an unexpected post listing.');
  for (const tracker of cards) {
    try {
      const context = JSON.parse(tracker.getAttribute('data-faceplate-tracking-context')!),
        id = context.post?.id;
      // Reddit's newer search cards: search-post-with-content-preview > sdui-post-unit (title, counters).
      const card = tracker.querySelector(
        '[data-testid="search-crosspost-unit"],[data-testid="search-post-unit"],[data-testid="search-post-with-content-preview"],[data-testid="sdui-post-unit"]'
      );
      const detail = [tracker, ...tracker.querySelectorAll('search-telemetry-tracker')]
        .map((node) => JSON.parse(node.getAttribute('data-faceplate-tracking-context') || '{}'))
        .find((value) => value.post?.id === id && value.profile?.name);
      if (!env.M.validateId(id) || detail?.profile?.name?.toLowerCase() !== username.toLowerCase() || !card)
        throw Error();
      const title = card.querySelector('a[data-testid="post-title"],a[data-testid="post-title-text"]'),
        permalink = new URL(title?.getAttribute('href')!, location.origin);
      if (
        permalink.origin !== location.origin ||
        permalink.pathname.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1] !== id.slice(3)
      )
        throw Error();
      const crosspost = card.getAttribute('data-testid') === 'search-crosspost-unit';
      const counter = card.querySelector(
          crosspost ? ':scope > [data-testid="search-counter-row"]' : '[data-testid="search-counter-row"]'
        ),
        numbers = [...counter!.querySelectorAll('faceplate-number[number]')].map((node) =>
          Number(node.getAttribute('number'))
        );
      if (numbers.length < 2 || !numbers.every(Number.isFinite)) throw Error();
      const post = env.M.normalizePost({
        id,
        author: detail.profile.name,
        title: context.post.title,
        subreddit: context.subreddit?.name,
        created_utc:
          Date.parse(
            (
              card.querySelector('faceplate-timeago[ts]') || tracker.querySelector('faceplate-timeago[ts]')
            )?.getAttribute('ts')!
          ) / 1000,
        score: numbers[0],
        num_comments: numbers[1],
        permalink: permalink.href,
        status: 'unknown',
        thumbnail:
          card
            .querySelector(
              'faceplate-img[data-testid="search_post_thumbnail"],img[data-testid="search_post_thumbnail"]'
            )
            ?.getAttribute('src') || undefined,
        subredditIcon:
          card.querySelector('.post-credit-row img[src],[avatar] img[src]')?.getAttribute('src') || undefined,
        subredditColor: card
          .querySelector('.post-credit-row img[src],[avatar] img[src]')
          ?.getAttribute('style')
          ?.match(/background:\s*(#[0-9a-f]{6})\b/i)?.[1],
        over_18: context.post.nsfw === true || context.subreddit?.nsfw === true || detail.post.nsfw === true,
        spoiler: context.post.spoiler === true || detail.post.spoiler === true
      });
      if (!post) throw Error();
      if (!seen.has(id)) {
        seen.add(id);
        posts.push(post);
      }
    } catch {
      unread++;
    }
  }
  // One unusual card is skipped; only a page where no card can be read means the format changed.
  if (cards.length && !posts.length && unread)
    throw Error('Reddit’s post search format changed. Posts could not be read safely.');
  const cursor = searchCursor(doc, username, 'posts', sort, range, { q, search });
  if (!cards.length && !cursor) {
    const empty = doc.querySelector('search-telemetry-tracker[view-events="search/view/no_results"]');
    let reason: string | undefined;
    try {
      reason = JSON.parse(empty?.getAttribute('data-faceplate-tracking-context')!).action_info?.reason;
    } catch {}
    if (reason !== 'empty') throw Error('Reddit returned an unrecognized post search response.');
  }
  return {
    posts,
    after: postPageCursor(cursor, 'shreddit', username, sort, range, q),
    hasMore: Boolean(cursor),
    incomplete: true,
    source: 'reddit'
  };
}

export function commentListing(
  text: string,
  username: string,
  {
    sort = 'new',
    range = 'all',
    stream = 'authenticated',
    q = authorQuery(username),
    search = false
  }: ListingOptions = {}
) {
  const doc = parseHtml(text),
    posts: Array<RTNormalizedPost | RTNormalizedComment> = [],
    seen = new Set<string>();
  let unread = 0,
    foreign = 0;
  const cards = doc.querySelectorAll('[data-testid="search-sdui-comment-unit"]');
  // The comment's author: a profile link outside the comment text, relative or absolute (Reddit moved to absolute
  // https://www.reddit.com/user/<name>/ links), or the older href="#" link; "u/" prefixes are ignored.
  const authorOf = (card: Element) => {
    for (const a of card.querySelectorAll('a[href="#"],a[href*="/user/"]')) {
      if (a.closest('[id$="-post-rtjson-content"],[data-testid="search-comment-content"] p')) continue;
      const fromHref = (a.getAttribute('href') || '').match(
          /^(?:https:\/\/(?:www\.)?reddit\.com)?\/user\/([A-Za-z0-9_-]{3,20})\/?$/
        )?.[1],
        fromText = a.textContent.trim().replace(/^\/?u\//i, '');
      const name = fromHref || (/^[A-Za-z0-9_-]{3,20}$/.test(fromText) ? fromText : '');
      if (name) return name;
    }
    return '';
  };
  if (cards.length > 100) throw Error('Reddit returned an unexpected comment listing.');
  for (const card of cards) {
    try {
      const context = JSON.parse(
        card.closest('search-telemetry-tracker')?.getAttribute('data-faceplate-tracking-context') || '{}'
      );
      const content = card.querySelector('[data-testid="search-comment-content"]')!;
      const author = authorOf(card);
      // Another person's comment is skipped, not a sign that the format changed.
      if (author && author.toLowerCase() !== username.toLowerCase()) {
        foreign++;
        continue;
      }
      if (!author) throw Error('no author');
      const parts = [...content.querySelectorAll('[id$="-post-rtjson-content"] p')].map((p) =>
        p.textContent.trim()
      );
      const body = parts.length
        ? parts.join('\n\n')
        : content.querySelector('[id$="-post-rtjson-content"]')?.textContent?.trim();
      const post = env.M.normalizeComment({
        id: context.comment?.id,
        author,
        body,
        link_id: context.comment?.post_id || context.post?.id,
        ...(Object.hasOwn(context.comment || {}, 'parent_id')
          ? { parent_id: context.comment.parent_id }
          : {}),
        link_title: context.post?.title,
        subreddit: context.subreddit?.name,
        over_18: context.post?.nsfw === true || context.subreddit?.nsfw === true,
        spoiler: context.post?.spoiler,
        created_utc: Date.parse(content.querySelector('faceplate-timeago')?.getAttribute('ts')!) / 1000,
        score: Number(content.querySelector('faceplate-number')?.getAttribute('number')) || 0,
        ...((counts) =>
          counts.length >= 2 && counts.every(Number.isFinite)
            ? { postScore: counts[0], postComments: counts[1] }
            : {})(
          [
            ...(card
              .querySelector(':scope [data-testid="search-counter-row"]')
              ?.querySelectorAll('faceplate-number[number]') || [])
          ].map((node) => Number(node.getAttribute('number')))
        ),
        subredditIcon:
          card
            .querySelector('.shreddit-subreddit-icon__icon img[src],[avatar] img[src]')
            ?.getAttribute('src') || undefined,
        subredditColor: card
          .querySelector('.shreddit-subreddit-icon__icon img[src],[avatar] img[src]')
          ?.getAttribute('style')
          ?.match(/background:\s*(#[0-9a-f]{6})\b/i)?.[1],
        permalink: card.querySelector('a[aria-labelledby^="comment-content-"]')?.getAttribute('href')
      });
      if (!post) throw Error('unreadable');
      if (!seen.has(post.fullname)) {
        seen.add(post.fullname);
        posts.push(post);
      }
    } catch {
      unread++; /* A malformed card cannot become an unsafe or misattributed result. */
    }
  }
  // Only a page where cards exist but none could be read means the format changed (contract R13).
  if (cards.length && !posts.length && unread)
    throw Error('Reddit’s comment format changed. Comments could not be read.');
  // Only other people's comments: Reddit didn't apply the author filter, so this page can't be trusted.
  if (cards.length && !posts.length && foreign)
    throw Error('Reddit’s comment search returned other people’s comments instead of this profile’s.');
  const cursor = searchCursor(doc, username, 'comments', sort, range, { q, search });
  if (!cards.length && !cursor) {
    let reason: string | undefined;
    try {
      reason = JSON.parse(
        doc
          .querySelector('search-telemetry-tracker[view-events="search/view/no_results"]')
          ?.getAttribute('data-faceplate-tracking-context')!
      ).action_info?.reason;
    } catch {}
    if (reason !== 'empty') throw Error('Reddit returned an unrecognized comment search response.');
  }
  const after = commentPageCursor(cursor, stream, username, sort, range, q);
  return { posts, after, hasMore: Boolean(after), incomplete: true, source: 'reddit' };
}
