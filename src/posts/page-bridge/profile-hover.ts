/* Hover-card avatars, karma, cake day and blocked profile metadata. */

import { env } from './env';
import { boundedText } from './listings';
import { publicBrowserSupported } from './native-reads';
import { pageKey, parseHtml, publicBrowserRead, route } from './page-reads';
import { hoverChatId } from './raffle-chat';
import type { AvatarReadEntry, BlockedHoverResult, BridgeError, PostRequest } from './types';

// Comment headshot of an archived comment's original author, from native
// markup or the signed-out-safe user hover card. Only an HTTPS
// URL on Reddit's image hosts leaves the page world; cache it per username.
export const avatarReads = new Map<string, AvatarReadEntry>();

export const avatarHosts = new Set([
  'styles.redditmedia.com',
  'i.redd.it',
  'preview.redd.it',
  'cf.preview.redd.it',
  'www.redditstatic.com'
]);

// The hover card offers a custom avatar as the full-body Snoovatar; Reddit's
// comments use its headshot, published next to it as <id>-headshot.png.
export const headshotOf = (value: string | null | undefined) => {
  try {
    const url = new URL(value as string);
    if (
      url.hostname === 'i.redd.it' &&
      /^\/snoovatar\/avatars\/[0-9a-z-]+\.png$/i.test(url.pathname) &&
      !/-headshot\.png$/i.test(url.pathname)
    ) {
      url.pathname = url.pathname.replace(/\.png$/i, '-headshot.png');
      url.search = '';
      return url.href;
    }
  } catch {}
  return value;
};

export const safeAvatar = (value: string | null | undefined) => {
  try {
    const url = new URL(value as string);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      avatarHosts.has(url.hostname) &&
      (!url.pathname.includes('/snoovatar/avatars/') || /-headshot\.[a-z]+$/i.test(url.pathname))
      ? url.href
      : '';
  } catch {
    return '';
  }
};

export const safeBanner = (value: string | null | undefined) => {
  try {
    const url = new URL(String(value || '').replace(/&amp;/gi, '&'));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port &&
      (avatarHosts.has(url.hostname) ||
        ['a.thumbs.redditmedia.com', 'b.thumbs.redditmedia.com'].includes(url.hostname))
      ? url.href
      : '';
  } catch {
    return '';
  }
};

export function extractHoverAvatar(root: ParentNode | null | undefined) {
  if (!root) return '';
  const headshot = [...root.querySelectorAll('[avatar] image[href],[avatar] img[src]')];
  const pool = headshot.length
    ? headshot
    : [
        ...root.querySelectorAll(
          'img[alt*="avatar" i][src],img[src*="snoovatar"],img[src*="profileIcon"],img[src*="avatar_default"]'
        )
      ];
  for (const img of pool) {
    const raw = img.getAttribute('href') || img.getAttribute('src') || '';
    if (/suspended-snoo/i.test(raw)) continue;
    const candidate = safeAvatar(headshotOf(raw));
    if (candidate) return candidate;
  }
  return '';
}

export async function userAvatar(input: PostRequest, signal?: AbortSignal) {
  if (!env.M.validateUsername(input.username)) throw Error('Invalid username.');
  const anonymous = input.anonymous === true,
    name = input.username.toLowerCase(),
    cacheKey = (anonymous ? 'anon:' : '') + name,
    now = Date.now(),
    cached = avatarReads.get(cacheKey);
  // Reuse a native comment headshot (including its signed preview query)
  // when this author already appears on the page. Never synthesize signatures.
  // A restored comment carries its archived author but still Reddit's placeholder avatar: never reuse it.
  if (!anonymous)
    for (const comment of document.querySelectorAll(
      'shreddit-comment[author="' + name + '" i]:not([is-author-deleted])'
    )) {
      const slot = comment.querySelector('[slot="commentAvatar"]');
      if (slot?.closest('shreddit-comment') !== comment) continue;
      for (const image of slot?.querySelectorAll('image[href],img[src]') || []) {
        const url = safeAvatar(image.getAttribute('href') || image.getAttribute('src'));
        if (url) return { avatar: url };
      }
    }
  if (cached?.expires! > now) return { avatar: cached!.url };
  if (anonymous && !publicBrowserSupported()) return { avatar: '' };
  if (!anonymous && now < env.cooldown) return { deferred: true, retryAfterMs: env.cooldown - now };
  if (env.active >= 2) return { deferred: true, retryAfterMs: 250 };
  const controller = new AbortController(),
    cancel = () => controller.abort(),
    timer = setTimeout(cancel, anonymous ? 12000 : 8000);
  signal?.addEventListener('abort', cancel, { once: true });
  env.active++;
  try {
    // Reddit's hover card is served to signed-out visitors and is tiny; its
    // [avatar] image is the profile headshot. Deleted and suspended accounts
    // return a card without one. No /about.json: it is unavailable signed out.
    const hoverUrl = new URL(
      '/svc/shreddit/user-hover-card/' + encodeURIComponent(input.username),
      location.origin
    ).href;
    let url = '',
      ok = false;
    if (anonymous) {
      try {
        const html = await publicBrowserRead(hoverUrl, controller.signal, input.refresh === true);
        ok = true;
        url = extractHoverAvatar(parseHtml(html));
      } catch (error) {
        if (signal?.aborted) throw Error('Post request cancelled.');
        ok = false;
        url = '';
      }
    } else {
      const response = await fetch(hoverUrl, {
        method: 'GET',
        credentials: 'include',
        redirect: 'error',
        headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
        signal: controller.signal
      });
      if (response.status === 429) {
        const retry = Number(response.headers.get('retry-after'));
        env.cooldown =
          Date.now() +
          Math.max(1000, Math.min(3600000, (Number.isFinite(retry) && retry > 0 ? retry : 60) * 1000));
        return { deferred: true, retryAfterMs: env.cooldown - Date.now() };
      }
      // A 403 can be Reddit's bot check: pause every Reddit read for a while rather than press on author by author.
      if (response.status === 403) {
        env.cooldown = Date.now() + 300000;
        return { deferred: true, retryAfterMs: env.cooldown - Date.now() };
      }
      ok = response.ok;
      if (response.ok) {
        const doc = parseHtml(await boundedText(response)),
          headshot = [...doc.querySelectorAll('[avatar] image[href],[avatar] img[src]')],
          pool = headshot.length ? headshot : [...doc.querySelectorAll('img[alt*="avatar" i][src]')];
        // The first safe headshot wins; a full-body Snoovatar is rejected by safeAvatar,
        // so an unavailable headshot keeps the native default.
        for (const img of pool) {
          const candidate = safeAvatar(headshotOf(img.getAttribute('href') || img.getAttribute('src')));
          if (candidate) {
            url = candidate;
            break;
          }
        }
      }
    }
    if (avatarReads.size >= 200) avatarReads.delete(avatarReads.keys().next().value!);
    avatarReads.set(cacheKey, { url, expires: Date.now() + (ok ? 1800000 : 60000) });
    return { avatar: url };
  } finally {
    env.active--;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Blocked-by-user signed-out probe and profile reader (all reads strictly through RTPublicBrowser).
export function visibleText(root: ParentNode | null | undefined) {
  if (!root) return '';
  const clone = root.cloneNode(true) as Element;
  for (const el of clone.querySelectorAll('script,style,noscript,template')) el.remove();
  return (clone.textContent || '').replace(/\s+/g, ' ').trim();
}

export function parseCompactCount(value: string | number | null | undefined) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value) : null;
  const raw = String(value ?? '')
    .replace(/,/g, '')
    .trim();
  const m = raw.match(/^(-?\d+(?:\.\d+)?)\s*([kmb])?$/i);
  if (!m) return null;
  const base = Number(m[1]),
    mult = ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[(m[2] || '').toLowerCase()] || 1;
  return Number.isFinite(base) ? Math.round(base * mult) : null;
}

export function extractKarmaStats(root: ParentNode | null | undefined) {
  let postKarma: number | null = null,
    commentKarma: number | null = null,
    karma: number | null = null;
  if (!root) return { postKarma, commentKarma, karma };
  const readCount = (el: Element | null | undefined) => {
    if (!el) return null;
    const num =
      el.getAttribute?.('number') ?? el.querySelector?.('faceplate-number[number]')?.getAttribute('number');
    if (num != null && num !== '') {
      const parsed = parseCompactCount(num);
      if (parsed !== null) return parsed;
    }
    return parseCompactCount(visibleText(el));
  };
  const postEl = root.querySelector('[data-testid="post-karma"]');
  const commentEl = root.querySelector('[data-testid="comment-karma"]');
  if (postEl) postKarma = readCount(postEl);
  if (commentEl) commentKarma = readCount(commentEl);
  const totalEls = [...root.querySelectorAll('[data-testid="karma-number"]')];
  if (totalEls.length === 1) karma = readCount(totalEls[0]);
  for (const num of root.querySelectorAll('faceplate-number[number],[data-testid="karma-number"]')) {
    const val = readCount(num);
    if (val === null) continue;
    const block = num.parentElement?.closest('div,li,p,dl') || num.parentElement;
    const label = visibleText(block);
    if (postKarma === null && /\bpost\s+karma\b/i.test(label) && !/\bcomment\s+karma\b/i.test(label))
      postKarma = val;
    if (commentKarma === null && /\bcomment\s+karma\b/i.test(label) && !/\bpost\s+karma\b/i.test(label))
      commentKarma = val;
  }
  const text = visibleText(root);
  if (postKarma === null) {
    const m =
      text.match(/(-?[\d,]+(?:\.\d+)?\s*[kmb]?)\s+post\s+karma\b/i) ||
      text.match(/\bpost\s+karma\s*[:·]?\s*(-?[\d,]+(?:\.\d+)?\s*[kmb]?)/i);
    if (m) postKarma = parseCompactCount(m[1]);
  }
  if (commentKarma === null) {
    const m =
      text.match(/(-?[\d,]+(?:\.\d+)?\s*[kmb]?)\s+comment\s+karma\b/i) ||
      text.match(/\bcomment\s+karma\s*[:·]?\s*(-?[\d,]+(?:\.\d+)?\s*[kmb]?)/i);
    if (m) commentKarma = parseCompactCount(m[1]);
  }
  if (karma === null && postKarma !== null && commentKarma !== null) karma = postKarma + commentKarma;
  return { postKarma, commentKarma, karma };
}

export function extractCakeDay(root: ParentNode | null | undefined) {
  if (!root) return '';
  const dateRe =
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4}\b/i;
  const time = root.querySelector(
    'time[data-testid="cake-day"],[data-testid="cake-day"] time,time[datetime]'
  );
  if (time) {
    const text = (time.textContent || '').replace(/\s+/g, ' ').trim();
    if (dateRe.test(text)) return text.match(dateRe)![0];
    const parsed = Date.parse(time.getAttribute('datetime') || '');
    if (Number.isFinite(parsed))
      return new Date(parsed).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      });
    if (text) return text.slice(0, 40);
  }
  const match = visibleText(root).match(dateRe);
  return match ? match[0] : '';
}

export function parseBlockedHoverCard(
  html: string,
  expectedUsername: string,
  { raffle = false } = {}
): BlockedHoverResult {
  const doc = parseHtml(html);
  const card = doc.querySelector('[data-testid="user-hover-card"]');
  if (!card) {
    const bodyText = visibleText(doc.body);
    if (
      doc.querySelector('form[action*="challenge"],#challenge-form') ||
      /prove your humanity|whoa there|blocked by network security/i.test(bodyText)
    )
      return { blocked: false, reason: 'unavailable' };
    if (/\bsuspended\b/i.test(bodyText)) return { blocked: false, reason: 'suspended' };
    if (/\bdeleted\b/i.test(bodyText)) return { blocked: false, reason: 'deleted' };
    return { blocked: false, reason: 'not-found' };
  }
  // Status wording only: a display name such as "[deleted]" or "Deleted User" must not decide it.
  const statusCard = card.cloneNode(true) as Element;
  for (const node of statusCard.querySelectorAll(
    'a[href*="/user/"],h1,h2,h3,[data-testid*="name" i],[slot*="name" i],faceplate-tracker[noun*="name" i]'
  ))
    node.remove();
  const cardText = visibleText(statusCard);
  if (
    card.querySelector('img[src*="suspended-snoo"]') ||
    /\b(?:account(?:\s+has\s+been|\s+is)?\s+suspended|has\s+been\s+suspended|account\s+suspended)\b/i.test(
      cardText
    )
  )
    return { blocked: false, reason: 'suspended' };
  if (
    card.querySelector('img[alt="Deleted user"]') ||
    /\b(?:account\s+has\s+been\s+deleted|this\s+account\s+is\s+deleted|deleted\s+user)\b/i.test(cardText) ||
    cardText.includes('[deleted]')
  )
    return { blocked: false, reason: 'deleted' };
  let handle = '';
  for (const a of card.querySelectorAll('a[href*="/user/"]')) {
    const m = (a.getAttribute('href') || '').match(
      /^(?:https:\/\/(?:www\.)?reddit\.com)?\/user\/([\w-]{1,20})\/?$/i
    );
    if (m) {
      handle = m[1];
      break;
    }
  }
  if (!handle) {
    const m = cardText.match(/\bu\/([\w-]{1,20})\b/i);
    if (m) handle = m[1];
  }
  if (handle && handle.toLowerCase() !== expectedUsername.toLowerCase())
    return { blocked: false, reason: 'unavailable' };
  const username = handle || expectedUsername;
  const nameNode = card.querySelector(
    '[data-testid="nameplate"] .truncate,[data-testid="nameplate"],h1,h2,a[href*="/user/"] span,span.font-bold'
  );
  const displayName = (visibleText(nameNode) || username).replace(/^u\//i, '').slice(0, 100) || username;
  const avatar = extractHoverAvatar(card);
  const { postKarma, commentKarma } = extractKarmaStats(card);
  const cakeDay = extractCakeDay(card);
  const profile = { username, displayName, avatar, postKarma, commentKarma, cakeDay };
  if (!raffle) return { blocked: true, profile };
  if (!handle) return { blocked: false, reason: 'unavailable' };
  const realDate = card.querySelector('time[data-testid="cake-day"][datetime]')?.getAttribute('datetime');
  const created = Date.parse(realDate || '');
  return {
    blocked: true,
    profile,
    userId: hoverChatId(card),
    created: Number.isFinite(created) ? Math.floor(created / 1000) : 0
  };
}

export function blockedContext(input: PostRequest) {
  const context = route();
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase()
  )
    throw Error('Open the matching Reddit profile.');
  if (['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof PostRequest] !== undefined))
    throw Error('Invalid blocked profile request.');
  return context;
}

export async function blockedProbe(input: PostRequest, signal?: AbortSignal) {
  blockedContext(input);
  const path = pageKey();
  if (!publicBrowserSupported()) return { blocked: false, reason: 'unsupported' };
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = new URL(
      '/svc/shreddit/user-hover-card/' + encodeURIComponent(input.username),
      location.origin
    );
    const html = await Promise.race([
      publicBrowserRead(url.href, controller.signal, input.refresh === true),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Blocked profile probe timed out.'));
        }, 15000);
      })
    ]);
    if (signal?.aborted || pageKey() !== path)
      throw Error(signal?.aborted ? 'Post request cancelled.' : 'Page changed. Try again.');
    return parseBlockedHoverCard(html, input.username);
  } catch (error) {
    if (signal?.aborted) throw Error('Post request cancelled.');
    if (pageKey() !== path) throw Error('Page changed. Try again.');
    if ((error as BridgeError)?.unsupported) return { blocked: false, reason: 'unsupported' };
    if ((error as BridgeError)?.status === 404) return { blocked: false, reason: 'not-found' };
    return { blocked: false, reason: 'unavailable' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export function parseBlockedProfileMetadata(doc: Document, username: string) {
  const main = doc.querySelector('main'),
    sidebar = doc.querySelector('aside#right-sidebar-container,aside[aria-label*="profile" i]') || null;
  const gated =
    !main ||
    Boolean(
      doc.querySelector('#shreddit-forbidden') && !main.querySelector('shreddit-feed,#empty-feed-content')
    );
  const empty = doc.querySelector('#empty-feed-content');
  const curated = Boolean(
    doc.querySelector('#empty-feed-content img[src*="snoo_wave"]') ||
      (empty && /likes to keep their (?:posts|comments) hidden/i.test(visibleText(empty)))
  );
  const h1 = main?.querySelector('h1:not(#shreddit-forbidden-title)') || sidebar?.querySelector('h1,h2');
  const displayName = (visibleText(h1) || username).replace(/^u\//i, '').slice(0, 100) || username;
  const bioNode = (sidebar || main || doc).querySelector(
    '[data-testid="profile-description"],[data-testid="profile-bio"]'
  );
  const bio = visibleText(bioNode).slice(0, 500);
  const avatar = extractHoverAvatar(main) || extractHoverAvatar(sidebar) || extractHoverAvatar(doc);
  let banner = '';
  const bannerImg = doc.querySelector(
    'main [data-testid="profile-banner"] img[src],aside [data-testid="profile-banner"] img[src],img[src*="bannerImage"],img[alt*="banner" i][src]'
  );
  if (bannerImg) banner = safeBanner(bannerImg.getAttribute('src'));
  if (!banner) {
    for (const el of doc.querySelectorAll('[data-testid="profile-banner"][style],[style*="bannerImage"]')) {
      const m = (el.getAttribute('style') || '').match(/url\(\s*['"]?(https:\/\/[^'")\s]+)['"]?\s*\)/i);
      if (m) {
        banner = safeBanner(m[1]);
        if (banner) break;
      }
    }
  }
  const { postKarma, commentKarma, karma } = extractKarmaStats(sidebar || main || doc);
  const cakeDay = extractCakeDay(sidebar || main || doc);
  return {
    username,
    displayName,
    bio,
    avatar,
    banner,
    postKarma,
    commentKarma,
    karma,
    cakeDay,
    curated,
    gated
  };
}
