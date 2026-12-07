import { env } from './env';
import { ANY_EMBED } from '../embed-frames';
import { COMMENT, CONTINUE_KEY, CONTINUE_MS, EMBED_KEY, FEED_PLAYER, SEARCH_PLAYER } from './constants';
import type { MediaKind, Win } from './types';

export const commentOf = (node?: Element | null) => node?.closest?.<HTMLElement>(COMMENT);
export const closedThread = (node?: Element | null) =>
  Boolean(
    commentOf(node) && node!.closest('shreddit-comment[collapsed],details:not([open]),[hidden], [inert]')
  );
// Reddit's Media search tab plays its tiles with search_results players: feed media for start policies and previews.
export const feedPlayer = (player?: Element | null) => {
  const type = player?.getAttribute?.('player-type');
  return type === FEED_PLAYER || (type === SEARCH_PLAYER && Boolean(player!.closest?.(env.SEARCH_TILE)));
};
export function nativeRevealButton(gate: Element) {
  const button = gate.shadowRoot?.querySelector('button');
  return button && !button.disabled && !button.form && button.getAttribute('aria-disabled') !== 'true'
    ? button
    : null;
}
// The player's address without a request to start by itself (also inside Embedly's wrapper).
export const postId = (path: string) =>
  /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(path)?.[1].toLowerCase() || '';
export const urlKey = (raw: string | null | undefined, base?: string) => {
  if (!raw) return '';
  try {
    const u = new URL(raw, base || 'https://www.reddit.com');
    return (u.pathname.replace(/\/+$/, '') || '/') + u.search;
  } catch {
    return String(raw).replace(/\/+$/, '');
  }
};
// The post a tab first loaded (Post opened directly): the document's own navigation entry, still on screen, and not
// reached by a feed-to-post continuation saved for it. In-app routes never count.
export function landingPost(win: Win) {
  let path = win.location.pathname;
  try {
    const entry = win.performance?.getEntriesByType?.('navigation')?.[0];
    if (entry?.name) path = new URL(entry.name).pathname;
  } catch {}
  const id = postId(path);
  if (!id || id !== postId(win.location.pathname)) return '';
  try {
    for (const key of [CONTINUE_KEY, EMBED_KEY]) {
      const saved = JSON.parse(win.sessionStorage.getItem(key) || 'null'),
        age = Date.now() - (saved?.at ?? NaN);
      if (saved?.id === id && age >= 0 && age < CONTINUE_MS) return '';
    }
  } catch {}
  return id;
}
export const dropPreStill = (root?: ParentNode | null) => {
  root?.querySelector('[data-rt-pre-still]')?.remove();
  root?.querySelector('[data-rt-pre-mark]')?.remove();
};
export const mediaKind = (node?: Element | null): MediaKind =>
  node?.matches?.(ANY_EMBED) ? 'embed' : env.Overlay.isGif(node) ? 'gif' : 'video';
export const viewMode = (mode: RTMediaStartMode, touch: boolean) =>
  mode === 'autoplay' || (touch && mode === 'preview');
