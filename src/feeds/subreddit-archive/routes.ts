import type { SearchRoute, ThreadRoute } from '../subreddit-archive-types';
import { day } from './dom';

export const nameOK = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_]{2,21}$/.test(value);
export const viewRequested = () => new URLSearchParams(location.search).get('rt_view') === 'archive';
// Reddit's own search page for a community: /r/<name>/search/?q=…&type=…&sort=…&t=…
export const searchCommunity = () => location.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/search\/?$/i)?.[1];
export function searchRoute(): SearchRoute | null {
  const name = searchCommunity();
  if (!name) return null;
  const params = new URLSearchParams(location.search),
    pick = <T extends string>(key: string, list: T[], fallback: T) =>
      list.includes(params.get(key) as T) ? (params.get(key) as T) : fallback;
  if (params.get('rt_visual') === '1' && document.documentElement?.hasAttribute('data-rt-visual-active'))
    return null;
  return {
    name,
    q: (params.get('q') || '').trim().slice(0, 256),
    type: pick('type', ['posts', 'comments', 'media'], 'posts'),
    sort: pick('sort', ['relevance', 'hot', 'top', 'new', 'comments'], 'relevance'),
    t: pick('t', ['hour', 'day', 'week', 'month', 'year', 'all'], 'all')
  };
}
export function threadRoute(): ThreadRoute | null {
  const match = location.pathname.match(
    /^\/r\/([A-Za-z0-9_]{2,21})\/comments\/([a-z0-9]{1,10})(?:\/[^/]*(?:\/([a-z0-9]{1,32}))?)?\/?$/i
  );
  return match
    ? { name: match[1], postId: match[2].toLowerCase(), focusId: match[3]?.toLowerCase() || '' }
    : null;
}
