import type { ArchiveReply, ArchiveRequest, RestoreStatus, Timer } from './types';

// Reddit's own wording for notices comes from RTPostModel.noticeStatus (one shared test).
// Reddit's image hosts, as in post-page-bridge's safeAvatar: the page world's answer is
// revalidated here because other page scripts can post the same document events.
export const avatarHosts = new Set([
  'styles.redditmedia.com',
  'i.redd.it',
  'preview.redd.it',
  'cf.preview.redd.it',
  'www.redditstatic.com'
]);

export const safeAvatar = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 2048) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      avatarHosts.has(url.hostname) &&
      (!url.pathname.includes('/snoovatar/avatars/') || /-headshot\.[a-z]+$/i.test(url.pathname))
      ? url.href
      : '';
  } catch {
    return '';
  }
};

// Only wording that names the author's own deletion may say so; a bare [deleted] does not.
export const cueOf = (status: RestoreStatus, text: string | null) =>
  status === 'removed'
    ? 'Removed on Reddit'
    : /\bdeleted by (?:user|the person|the author|its author)\b/i.test(text!)
      ? 'Deleted by its author on Reddit'
      : 'Deleted on Reddit';

export const retryable = (code?: string) =>
  ['rate-limited', 'timeout', 'network-error', 'busy', 'http-error'].includes(code!);

export const postIdOf = (path = location.pathname) =>
  path.match(/^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1]?.toLowerCase() || '';

export const make = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, cls?: string, text?: string) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};

export async function send(message: ArchiveRequest): Promise<ArchiveReply> {
  let timer: Timer | undefined;
  try {
    const response: ArchiveReply = await Promise.race([
      chrome.runtime.sendMessage({ scope: 'rt-posts', ...message, pageUrl: location.href }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(Error('Archive request took too long.'), { code: 'timeout' })),
          16000
        );
      })
    ]);
    if (!response?.ok)
      throw Object.assign(Error(response?.error || 'Archive unavailable.'), {
        code: response?.code,
        retryAt: response?.retryAt
      });
    return response;
  } finally {
    clearTimeout(timer);
  }
}

export const authorGone = (node: Element) =>
  node.getAttribute('author') === '[deleted]' || node.hasAttribute('is-author-deleted');

export const deletedLabel = /^(?:u\/)?\[deleted\]$/i;

// A post its author deleted keeps only its title: Reddit drops its type, body and media and shows [deleted]
// with no notice. A deleted account's surviving post keeps its type and content.
export const contentGone = (post: Element) =>
  authorGone(post) &&
  !post.hasAttribute('post-type') &&
  !post.querySelector('[slot="text-body"],[slot="post-media-container"],[slot="thumbnail"]');

export const postAuthorLabel = (post: Element) => {
  const credit = post.querySelector('[slot="credit-bar"]');
  return [
    ...(credit ? credit.querySelectorAll('a,span') : post.querySelectorAll('[slot="authorName"],.author'))
  ].find(
    (el) =>
      el.childElementCount === 0 &&
      deletedLabel.test(el.textContent!.trim()) &&
      !el.closest('[data-rt-source],[data-rt-archived-author]')
  );
};

export const commentAuthorLabel = (comment: Element) => {
  const label = comment.querySelector('.author-name-meta span[dir],[slot="commentMeta"] span[dir]');
  return label && label.closest('shreddit-comment') === comment && label.textContent!.trim() === '[deleted]'
    ? label
    : null;
};

// A [deleted] author being looked up: CSS draws a skeleton pill inside the label's own box, so nothing
// moves when it resolves. Only ever removed to show the restored author or Reddit's plain [deleted].
export const pendingAuthor = 'data-rt-author-pending';

export const unmarkAuthor = (label?: Element | null) => label?.removeAttribute(pendingAuthor);

export async function readSettings() {
  return (await (globalThis.RTCore?.settings.getResponse() || send({ action: 'get-settings' }))).settings;
}

export const signedIn = () => {
  const app = document.querySelector('shreddit-app');
  return Boolean(
    app &&
      app.getAttribute('user-logged-in') !== 'false' &&
      (app.getAttribute('user-logged-in') === 'true' || app.hasAttribute('logged-in-user-id'))
  );
};

// An account that blocked the reader looks deleted on a post page; Reddit's signed-out view shows it.
export const blockedLabel = (author: string) =>
  'u/' + author + ' has blocked you · Shown from Reddit’s signed-out view';
