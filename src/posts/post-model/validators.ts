export const validateUsername = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,20}$/.test(value);
export const validateId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:t3_)?[a-z0-9]{1,10}$/i.test(value);
export const validateCommentId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:t1_)?[a-z0-9]{1,32}$/i.test(value);
export const idOf = (value: unknown) => (validateId(value) ? value.toLowerCase().replace(/^t3_/, '') : '');
export const str = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max).replace(/\u0000/g, '') : '';
export const hexColor = (value: unknown) =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : '';
export const redditAssetHosts =
  /(?:^|\.)(?:redd\.it|redditmedia\.com|reddituploads\.com|redditstatic\.com)$/i;
export function redditAssetUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value.replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      redditAssetHosts.test(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}
export const flairTone = (value: unknown) => {
  const tone = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return tone === 'light' || tone === 'dark' ? tone : '';
};
// Archive retrieval time arrives as epoch seconds, sometimes as a numeric string. Anything else is omitted.
export const retrievedAt = (value: unknown) => {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isFinite(number) && number > 0 && number <= 32503680000 ? Math.floor(number) : 0;
};
export function safeUrl(value: unknown, redditOnly = false) {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    !(redditOnly ? /^(?:https:\/\/|\/(?!\/))/i : /^https?:\/\//i).test(value)
  )
    return '';
  try {
    const url = new URL(value, 'https://www.reddit.com');
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      (redditOnly &&
        (!['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(
          url.hostname
        ) ||
          url.protocol !== 'https:'))
    )
      return '';
    return url.href;
  } catch {
    return '';
  }
}
// Whether this browser can hold a signed-out Reddit session beside the reader's own (Chromium's credentialless frames).
// Asked of the browser itself: content scripts have no reliable way to be told which browser it is.
export function signedOutReads() {
  return Boolean(
    globalThis.HTMLIFrameElement?.prototype && 'credentialless' in globalThis.HTMLIFrameElement.prototype
  );
}
export function avatarUrl(value: unknown) {
  const url = safeUrl(value);
  return url.startsWith('https://') ? url : '';
}
// Only Reddit's image hosts are loaded automatically. Archive URLs may contain
// HTML-escaped query separators; decoding those is not HTML execution.
export function mediaUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value.replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      [
        'i.redd.it',
        'preview.redd.it',
        'cf.preview.redd.it',
        'external-preview.redd.it',
        'i.reddituploads.com',
        'a.thumbs.redditmedia.com',
        'b.thumbs.redditmedia.com'
      ].includes(url.hostname) &&
      /\.(?:jpe?g|png|gif|webp)$/i.test(url.pathname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}
export function videoUrl(value: unknown, extension: string) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value.replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      url.hostname === 'v.redd.it' &&
      !url.username &&
      !url.password &&
      !url.port &&
      new RegExp('^/[a-z0-9]+/[^/]+\\.' + extension + '$', 'i').test(url.pathname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}
export function cleanShareUrl<T>(value: T, canonical = '') {
  if (typeof value !== 'string' || value !== value.trim()) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return value;
  if (url.hostname === 'redd.it' && /^\/[a-z0-9]{1,10}\/?$/i.test(url.pathname))
    return 'https://www.reddit.com/comments/' + url.pathname.split('/')[1] + '/';
  if (
    ![
      'reddit.com',
      'www.reddit.com',
      'old.reddit.com',
      'new.reddit.com',
      'sh.reddit.com',
      'm.reddit.com'
    ].includes(url.hostname)
  )
    return value;
  const permalink = /^\/(?:(?:r|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}(?:\/[^?#]*)?$/i;
  const short = url.pathname.match(/^\/(?:r\/([A-Za-z0-9_]{2,21})\/)?s\/[A-Za-z0-9_-]+\/?$/);
  if (short) {
    let target;
    try {
      target = new URL(canonical, 'https://www.reddit.com');
    } catch {
      return value;
    }
    const sub = target.pathname.match(/^\/r\/([^/]+)\//i)?.[1];
    if (
      target.protocol !== 'https:' ||
      !['reddit.com', 'www.reddit.com'].includes(target.hostname) ||
      target.username ||
      target.password ||
      target.port ||
      !permalink.test(target.pathname) ||
      (short[1] && sub?.toLowerCase() !== short[1].toLowerCase())
    )
      return value;
    url = target;
  }
  if (permalink.test(url.pathname)) {
    url.hostname = 'www.reddit.com';
    url.search = '';
    url.hash = '';
    return url.href;
  }
  // Functional parameters on searches, feeds and profiles remain intact.
  for (const key of [...url.searchParams.keys()])
    if (/^(?:utm_.+|share_id|share_token|rdt|ref|ref_source)$/i.test(key)) url.searchParams.delete(key);
  return url.href;
}
export function stripTranslationParam(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 4096) return '';
  let url;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
  if (
    ![
      'reddit.com',
      'www.reddit.com',
      'old.reddit.com',
      'new.reddit.com',
      'sh.reddit.com',
      'm.reddit.com'
    ].includes(url.hostname)
  )
    return '';
  if (!url.searchParams.has('tl')) return '';
  url.searchParams.delete('tl');
  return url.href;
}
export function filteredCommunity(url: URL) {
  const match = /^\/r\/([a-z0-9_]{2,21})(?:\/(?:best|hot|new|top|rising|controversial))?\/?$/i.exec(
    url.pathname
  );
  const name = match?.[1].toLowerCase();
  return name &&
    !['all', 'popular'].includes(name) &&
    (url.searchParams.get('rt_type') ||
      url.searchParams.get('rt_nsfw') === '1' ||
      /^flair_name:/.test(url.searchParams.get('f') || ''))
    ? name
    : '';
}
// The surfaces every "Choose surfaces" list in the popup offers, and which one an address is.
export function surfaceOf(path = globalThis.location?.pathname || '/') {
  // Post pages carry the post ID after /comments/; a profile's Comments tab (/user/x/comments/) does not.
  if (/\/comments\/[a-z0-9]+(\/|$)/i.test(path)) return 'comments';
  if (/(^|\/)search\/?$/.test(path)) return 'search';
  if (
    /^\/user\/[^/]+(\/(submitted|comments|overview|saved|hidden|upvoted|downvoted|history|gilded))?\/?$/i.test(
      path
    )
  )
    return 'profiles';
  if (/^\/r\/(popular|all)(\/|$)/i.test(path)) return 'home';
  if (/^\/r\/[^/]+/i.test(path)) return 'subreddits';
  return 'home';
}
