import { ICONS, SHADOW_STYLE_ATTR, SHADOW_STYLE_CSS, SVG_NS } from './constants';
import { env } from './env';
import type { UnreadAnchor, UnreadSettings, UnreadSettingsInput } from './types';

export function svgGlyph(doc: Document | null | undefined, name: string, size = 16) {
  const svg = (doc || document).createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 20 20',
    width: String(size),
    height: String(size),
    fill: 'currentColor',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  const p = (doc || document).createElementNS(SVG_NS, 'path');
  p.setAttribute('d', ICONS[name] || ICONS.caretDown);
  svg.append(p);
  return svg;
}

// 1,240 reads as 1.2k: the chip keeps its size.
export const shortCount = (n: number) =>
  n < 1000
    ? String(n)
    : n < 10000
      ? Math.floor(n / 100) / 10 + 'k'
      : n < 1e6
        ? Math.floor(n / 1000) + 'k'
        : Math.floor(n / 1e6) + 'm';

export function normalizeSettings(raw: UnreadSettingsInput): UnreadSettings {
  if (env.PostModel?.effectiveSettings) return env.PostModel.effectiveSettings(raw || {});
  return {
    unreadComments: raw?.unreadComments === true,
    unreadFeedBadge: raw?.unreadFeedBadge !== false,
    unreadDimVisited: ['visited', 'accent', 'dim', 'both', 'off'].includes(raw?.unreadDimVisited!)
      ? raw!.unreadDimVisited!
      : (raw?.unreadDimVisited as unknown) === true
        ? 'dim'
        : (raw?.unreadDimVisited as unknown) === false
          ? 'off'
          : 'visited',
    unreadUnvisitedTheme: ['match', 'gold', 'amber', 'teal', 'blue'].includes(raw?.unreadUnvisitedTheme!)
      ? raw!.unreadUnvisitedTheme!
      : 'match',
    ...Object.fromEntries(
      ['unreadBadge', 'unreadMark'].flatMap((p) =>
        ['Home', 'Subreddits', 'Profiles', 'Search'].map((s) => [
          p + s,
          raw?.[p + s] ?? p + s !== 'unreadMarkProfiles'
        ])
      )
    ),
    unreadDefaultMode: ['lastVisit', '15m', '1h', '6h', '24h', 'off'].includes(raw?.unreadDefaultMode!)
      ? raw!.unreadDefaultMode!
      : 'lastVisit',
    unreadTheme: ['gold', 'amber', 'teal', 'blue'].includes(raw?.unreadTheme!) ? raw!.unreadTheme! : 'gold',
    unreadSkipOwn: raw?.unreadSkipOwn !== false,
    unreadTrackPrivate: raw?.unreadTrackPrivate === true,
    unreadRetentionDays: env.Model.normalizeRetentionDays(raw?.unreadRetentionDays) as RTUnreadRetentionDays,
    unreadVisitLimit: env.Model.normalizeVisitLimit(raw?.unreadVisitLimit)
  } as UnreadSettings;
}

export function adoptCss(doc: Document, id: string, cssText: string | null | undefined) {
  if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
  let el: Element | null = doc.querySelector(`style[data-rt-sheet="${id}"]`);
  if (!cssText) {
    el?.remove();
    return null;
  }
  if (!el) {
    el = doc.createElement('style');
    el.setAttribute('data-rt-sheet', id);
    (doc.head || doc.documentElement).append(el);
  }
  el.textContent = cssText;
  return el;
}

export function detectOwner(doc: Document) {
  const app = doc.querySelector('shreddit-app');
  if (app?.getAttribute('user-logged-in') === 'true') {
    const uid = app.getAttribute('logged-in-user-id') || '';
    const norm = env.Model.normalizeOwner(uid);
    if (norm !== 'anon') return norm;
  }
  return 'anon';
}

export function detectSelfUsername(doc: Document) {
  const app = doc.querySelector('shreddit-app');
  const direct = app?.getAttribute('user-name') || app?.getAttribute('username') || '';
  if (direct && /^[A-Za-z0-9_-]{1,20}$/.test(direct.trim())) return direct.trim();
  const drawerLink = doc.querySelector(
    '#user-drawer-content a[href^="/user/"], reddit-header-large a[href^="/user/"][data-testid*="profile" i], shreddit-async-loader[bundlename="user_drawer"] a[href^="/user/"]'
  );
  const href = drawerLink?.getAttribute('href') || '';
  const m = /^\/user\/([A-Za-z0-9_-]{1,20})(?:\/|$)/.exec(href);
  return m ? m[1] : '';
}

export function isPermalinkPath(pathname: string, search: string) {
  if (env.ErgonomicsModel?.isCommentPermalink)
    return env.ErgonomicsModel.isCommentPermalink(pathname, search);
  if (
    /^\/(?:(?:r|u|user)\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:comment\/[a-z0-9]{1,32}|[^/]+\/[a-z0-9]{1,32})\/?$/i.test(
      String(pathname || '')
    )
  )
    return true;
  try {
    return new URLSearchParams(String(search || '').replace(/^\?/, '')).has('context');
  } catch {
    return false;
  }
}

export function directDetails(comment: Element | null | undefined) {
  if (!comment) return null;
  for (const child of comment.children || []) {
    if (child.tagName === 'DETAILS') return child as HTMLDetailsElement;
  }
  return null;
}

export function ownCommentSlot(comment: Element) {
  const details = directDetails(comment);
  const grid = details?.querySelector(':scope > .comment-main-grid');
  if (grid) {
    for (const ch of grid.children) {
      if (ch.id === 'comment-children') continue;
      const slot = ch.matches?.('[slot="comment"]') ? ch : ch.querySelector(':scope > [slot="comment"]');
      if (slot) return slot;
    }
  }
  for (const el of env.PostModel?.ownElements?.(comment, '[slot="comment"], [slot="comment-body"]') ||
    comment.querySelectorAll('[slot="comment"], [slot="comment-body"]')) {
    if (el.closest('shreddit-comment') === comment) return el;
  }
  return null;
}

export function commentMetaSlot(comment: Element) {
  const details = directDetails(comment);
  const summary = details?.querySelector(':scope > summary');
  const inSummary = summary?.querySelector('[slot="commentMeta"], [slot="comment-header"]');
  if (inSummary) return inSummary;
  for (const el of env.PostModel?.ownElements?.(comment, '[slot="commentMeta"], [slot="comment-header"]') ||
    comment.querySelectorAll('[slot="commentMeta"], [slot="comment-header"]')) {
    if (el.closest('shreddit-comment') === comment) return el;
  }
  return null;
}

export function isMutedNode(el: Element | null | undefined) {
  if (!el) return false;
  return el.hasAttribute('data-rt-muted-comment') || Boolean(el.closest?.('[data-rt-muted="true"]'));
}

export function findFeedCommentAnchor(card: Element): UnreadAnchor | null {
  // Primary: live Shreddit shadow DOM comment action button (identical on Desktop & Phone Web)
  if (card.shadowRoot) {
    const btn = card.shadowRoot.querySelector(
      'a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"]'
    );
    if (btn) {
      const content = btn.querySelector('.rpl-cab--content') || btn;
      return { root: card.shadowRoot, container: content, shadow: true };
    }
  }
  // Fallback: light DOM comment link (search units, custom/archive cards, synthetic fixtures)
  const lightBtn = card.querySelector(
    'a[name="comments-action-button"], [data-post-click-location="comments-button"], [data-testid="comments-button"], [data-rt-comments-link], a[href*="/comments/"][aria-label*="comment" i]'
  );
  if (lightBtn) {
    return { root: null, container: lightBtn, shadow: false };
  }
  return null;
}

export function readCardPostId(card: Element) {
  const raw = card.id || card.getAttribute('id') || card.getAttribute('data-post-id') || '';
  const norm = env.Model.normalizePostId(raw);
  if (norm) return norm;
  const href =
    card.getAttribute('permalink') || card.querySelector('a[href*="/comments/"]')?.getAttribute('href') || '';
  return env.Model.postIdFromPath(href);
}

export function readCardCommentCount(card: Element) {
  const attr = card.getAttribute('comment-count') ?? card.getAttribute('data-comment-count');
  if (attr != null && attr !== '') {
    const n = Number(attr);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  const numEl =
    card.shadowRoot?.querySelector('a[name="comments-action-button"] faceplate-number[number]') ||
    // Search results list votes and comments side by side: only the number that says it counts comments.
    [...card.querySelectorAll('faceplate-number[number]')].find(
      (el) =>
        /comment/i.test((el.nextSibling?.textContent || '') + (el.closest('a[href]')?.textContent || '')) ||
        (/comment/i.test(el.parentElement?.textContent || '') &&
          el.parentElement!.querySelectorAll('faceplate-number').length === 1)
    );
  if (numEl) {
    const n = Number(numEl.getAttribute('number'));
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  }
  return null;
}

export function ensureShadowStyle(shadowRoot: ShadowRoot | null, doc: Document | undefined) {
  if (!shadowRoot || shadowRoot.querySelector(`style[${SHADOW_STYLE_ATTR}]`)) return;
  const style = (doc || document).createElement('style');
  style.setAttribute(SHADOW_STYLE_ATTR, '1');
  style.textContent = SHADOW_STYLE_CSS;
  shadowRoot.append(style);
}

export function defaultSend(message: RTThreadVisitsMessage): Promise<RTThreadVisitsReply | undefined> {
  // After an extension update the page keeps this script without its runtime, and sending throws.
  const refused = (error: { message?: string } | undefined) => ({
    ok: false,
    contextInvalidated: /extension context invalidated/i.test(error?.message || '')
  });
  try {
    if (!globalThis.chrome?.runtime?.id) return Promise.resolve({ ok: false, contextInvalidated: true });
    return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-thread-visits', ...message })).catch(
      refused
    );
  } catch (error) {
    return Promise.resolve(refused(error as { message?: string }));
  }
}
