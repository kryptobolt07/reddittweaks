// Search mode (the profile search view) adds the user's words to the author query and may sort by relevance or comment count.
export const authorQuery = (username: string) => `author:"${username}"`;
export function searchCursor(
  doc: Document,
  username: string,
  type: string,
  sort: string,
  range: string,
  { q = authorQuery(username), search = false } = {}
) {
  for (const part of doc.querySelectorAll('faceplate-partial[loading="lazy"][src]'))
    try {
      const url = new URL(part.getAttribute('src')!, location.origin),
        cursor = url.searchParams.get('cursor');
      if (
        url.origin === location.origin &&
        url.pathname === '/svc/shreddit/search/' &&
        url.searchParams.get('q') === q &&
        url.searchParams.get('type') === type &&
        (url.searchParams.get('sort') || (search ? 'relevance' : 'new')) === sort &&
        ((sort !== 'top' && !search) || (url.searchParams.get('t') || 'all') === range) &&
        typeof cursor === 'string' &&
        cursor.length > 0 &&
        cursor.length <= 4096 &&
        !/[\u0000-\u001f]/.test(cursor)
      )
        return cursor;
    } catch {
      /* Only Reddit's matching, same-origin continuation is followed. */
    }
  return null;
}
export function postPageCursor(
  cursor: string | null,
  transport: 'shreddit',
  username: string,
  sort: string,
  range: string,
  q = authorQuery(username)
) {
  return cursor
    ? 'rt-post-search:' +
        JSON.stringify({ cursor, transport, username: username.toLowerCase(), sort, range, q })
    : null;
}
export interface PostPageCursorData {
  cursor: string;
  transport: 'shreddit';
  username: string;
  sort: string;
  range: string;
  q?: string;
}

export function readPostCursor(
  value: unknown,
  username: string,
  sort: string,
  range: string,
  q = authorQuery(username)
): PostPageCursorData | null {
  if (value == null) return null;
  try {
    if (typeof value !== 'string' || value.length > 8192 || !value.startsWith('rt-post-search:'))
      throw Error();
    const page = JSON.parse(value.slice(15));
    if (
      page.username !== username.toLowerCase() ||
      page.sort !== sort ||
      page.range !== range ||
      (page.q ?? authorQuery(username)) !== q ||
      page.transport !== 'shreddit' ||
      typeof page.cursor !== 'string' ||
      !page.cursor ||
      page.cursor.length > 4096 ||
      /[\u0000-\u001f]/.test(page.cursor)
    )
      throw Error();
    return page;
  } catch {
    throw Error('Invalid Reddit page cursor. Refresh activity to start again.');
  }
}
export function commentPageCursor(
  cursor: string | null,
  stream: string,
  username: string,
  sort: string,
  range: string,
  q = authorQuery(username)
) {
  return cursor
    ? 'rt-comment-search:' +
        JSON.stringify({ cursor, stream, username: username.toLowerCase(), sort, range, q })
    : null;
}
export function readCommentCursor(
  value: unknown,
  stream: string,
  username: string,
  sort: string,
  range: string,
  q = authorQuery(username)
): string | null {
  if (value == null) return null;
  try {
    if (typeof value !== 'string' || value.length > 8192 || !value.startsWith('rt-comment-search:'))
      throw Error();
    const page = JSON.parse(value.slice(18));
    if (
      page.stream !== stream ||
      page.username !== username.toLowerCase() ||
      page.sort !== sort ||
      page.range !== range ||
      (page.q ?? authorQuery(username)) !== q ||
      typeof page.cursor !== 'string' ||
      !page.cursor ||
      page.cursor.length > 4096 ||
      /[\u0000-\u001f]/.test(page.cursor)
    )
      throw Error();
    return page.cursor;
  } catch {
    throw Error('Invalid Reddit comment cursor. Refresh activity to start again.');
  }
}
