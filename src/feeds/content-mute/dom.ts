import { env } from './env';

export const CARDS =
  'shreddit-post, [data-testid="search-sdui-post"], [data-rt-ui="activity-item"], .rt-native-card';
export const UNITS = CARDS + ', shreddit-profile-comment, shreddit-comment';
export function contextSubredditFromPath(pathname: unknown): string {
  const m = /^\/r\/([a-z0-9_]{2,21})(?:\/|$)/i.exec(String(pathname || ''));
  const sub = m?.[1]?.toLowerCase() || '';
  return sub && sub !== 'all' && sub !== 'popular' ? sub : '';
}

export function profileUserFromPath(pathname: unknown): string {
  const m = /^\/(?:u|user)\/([a-z0-9_-]{3,20})(?:\/|$)/i.exec(String(pathname || ''));
  return m ? m[1] : '';
}

export function postIdFromPath(pathname: unknown): string {
  const m = /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(String(pathname || ''));
  return m ? 't3_' + m[1].toLowerCase() : '';
}

export function permalinkCommentId(pathname: string): string {
  if (env.ErgonomicsModel?.permalinkCommentId) return env.ErgonomicsModel.permalinkCommentId(pathname);
  const m =
    /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/([a-z0-9]{1,32})|[^/]+\/([a-z0-9]{1,32}))\/?$/i.exec(
      String(pathname || '')
    );
  return (m?.[1] || m?.[2] || '').toLowerCase();
}

export function directDetails(comment: Element | null | undefined): HTMLDetailsElement | null {
  for (const ch of comment?.children || []) if (ch.tagName === 'DETAILS') return ch as HTMLDetailsElement;
  return null;
}

export function ownCommentSlot(comment: Element): Element | null {
  const details = directDetails(comment);
  const grid = details?.querySelector(':scope > .comment-main-grid');
  if (grid) {
    for (const ch of grid.children) {
      const slot = ch.querySelector(':scope > [slot="comment"]');
      if (slot) return slot;
    }
  }
  for (const el of comment.querySelectorAll('[slot="comment"], [slot="comment-body"]')) {
    if (el.closest('shreddit-comment') === comment) return el;
  }
  return null;
}

export function ownCommentMeta(comment: Element): Element | null {
  const details = directDetails(comment);
  const summary = details?.querySelector(':scope > summary');
  const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
  if (inSummary) return inSummary;
  for (const el of comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
    if (el.closest('shreddit-comment') === comment) return el;
  }
  return null;
}

export function extractPostMeta(
  card: Element,
  includeBody: boolean,
  fallbackAuthor = ''
): RTContentMutePostMeta {
  const title =
    card.getAttribute('post-title') ||
    card.querySelector('[slot="title"], a[data-testid="post-title-text"], [id^="post-title-"]')
      ?.textContent ||
    '';
  const author =
    card.getAttribute('author') ||
    card
      .querySelector('a[href^="/user/"]')
      ?.getAttribute('href')
      ?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
    fallbackAuthor ||
    '';
  const subAttr = card.getAttribute('subreddit-name') || card.getAttribute('subreddit-prefixed-name') || '';
  const subLink = !subAttr
    ? (card.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] || ''
    : '';
  const subreddit = env.Model.normalizeSubreddit(subAttr || subLink);
  const url = card.getAttribute('content-href') || card.getAttribute('url') || '';
  const domain = card.getAttribute('domain') || url;
  const flair =
    card.querySelector('[slot="post-flair"], shreddit-post-flair, .linkflairlabel')?.textContent || '';
  let body = '';
  if (includeBody) {
    const bodyEl = card.querySelector(
      '[slot="text-body"], shreddit-post-text-body, [id$="-post-rtjson-content"]'
    );
    body = bodyEl?.textContent || '';
  }
  const rawId = card.id || card.getAttribute('id') || '';
  const id = /^(?:t3_)?[a-z0-9]{1,10}$/i.test(rawId) ? 't3_' + rawId.toLowerCase().replace(/^t3_/, '') : '';
  return { id, title, body, author, subreddit, domain, url, flair };
}

export function extractCommentMeta(
  comment: Element,
  contextSubreddit: string,
  includeBody = true
): RTContentMuteCommentMeta {
  const author = comment.getAttribute('author') || '';
  const bodyEl = includeBody ? ownCommentSlot(comment) : null;
  const body = bodyEl?.textContent || '';
  const permalink = comment.getAttribute('permalink') || '';
  const permSub = contextSubredditFromPath(permalink);
  const thingId = (comment.getAttribute('thingid') || comment.id || '').toLowerCase().replace(/^t1_/, '');
  return {
    thingId,
    author,
    body,
    subreddit: permSub || contextSubreddit
  };
}

export function extractProfileCommentMeta(
  el: Element,
  profileUser: string,
  contextSubreddit: string
): RTContentMuteCommentMeta {
  const author =
    el.getAttribute('author') ||
    el
      .querySelector('a[href^="/user/"]')
      ?.getAttribute('href')
      ?.match(/^\/user\/([^/?#]+)/i)?.[1] ||
    profileUser ||
    '';
  const subAttr = el.getAttribute('subreddit-name') || el.getAttribute('subreddit-prefixed-name') || '';
  const subLink = !subAttr
    ? (el.querySelector('a[href^="/r/"]')?.getAttribute('href') || '').match(/^\/r\/([^/?#]+)/i)?.[1] || ''
    : '';
  const subreddit = env.Model.normalizeSubreddit(subAttr || subLink) || contextSubreddit;
  const bodyEl = el.querySelector(
    '[id$="-comment-rtjson-content"], [slot="comment"], [slot="comment-body"], .md'
  );
  const body = bodyEl?.textContent || el.textContent || '';
  const thingId = (el.getAttribute('thingid') || el.getAttribute('comment-id') || el.id || '')
    .toLowerCase()
    .replace(/^t1_/, '');
  return { thingId, author, body, subreddit };
}

export function parsedCustomElement(doc: Document, tag: string, cls?: string): HTMLElement {
  const el = doc.adoptNode(
    globalThis.RTRuntime.parseElement(doc, '<' + tag + '></' + tag + '>')!
  ) as HTMLElement;
  if (cls) el.className = cls;
  return el;
}

// Instant local community list from current route, sidebar navigation, and visible feed cards.
export function collectPageCommunities(
  doc: Document,
  win: Window | null | undefined
): RTContentMuteCommunity[] {
  const counts = new Map<string, { key: string; count: number }>();
  const add = (raw: unknown, weight = 1) => {
    const sub = env.Model.normalizeSubreddit(raw);
    if (!sub || sub === 'all' || sub === 'popular') return;
    const prev = counts.get(sub);
    if (prev) prev.count = Math.max(prev.count, prev.count + weight);
    else counts.set(sub, { key: sub, count: weight });
  };
  const ctx = contextSubredditFromPath(win?.location?.pathname || '');
  if (ctx) add(ctx, 5);
  for (const post of doc.querySelectorAll(
    'shreddit-post[subreddit-name], shreddit-post[subreddit-prefixed-name]'
  )) {
    add(post.getAttribute('subreddit-name') || post.getAttribute('subreddit-prefixed-name'), 1);
  }
  for (const a of doc.querySelectorAll('a[href^="/r/"]')) {
    if (counts.size >= 80) break;
    const m = /^\/r\/([a-z0-9_]{2,21})\/?$/i.exec(a.getAttribute('href') || '');
    if (m) add(m[1], 1);
  }
  const iconsApi = globalThis.RTCommunityIcons;
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .map((entry) => ({
      key: entry.key,
      count: entry.count,
      icon: iconsApi?.peek?.(entry.key) || ''
    }));
}
