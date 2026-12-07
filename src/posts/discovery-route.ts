/* Route ownership and stable cache keys for profile discovery. */

import type { DiscoveryRoute, ProfileRoute } from './discovery/types';

const ownLists = ['saved', 'history', 'hidden', 'upvoted', 'downvoted', 'removed'];
export const searchSorts = ['relevance', 'new', 'old', 'top', 'comments', 'hot'];

function historySectionRoute(username: string, search: string, ownName: string): ProfileRoute | null {
  if (username.toLowerCase() !== ownName.toLowerCase()) return null;
  const layout = ['cardView', 'compactView'].includes(new URLSearchParams(search).get('feedViewType')!)
    ? new URLSearchParams(search).get('feedViewType')!
    : '';
  return {
    kind: 'profile',
    view: 'search',
    section: true,
    list: 'history',
    username,
    q: '',
    type: 'all',
    sort: 'list',
    range: 'all',
    key: JSON.stringify(['history-section', ownName.toLowerCase(), layout])
  };
}
function removedSectionRoute(username: string, search: string, ownName: string): ProfileRoute | null {
  if (username.toLowerCase() !== ownName.toLowerCase()) return null;
  const params = new URLSearchParams(search),
    layout = ['cardView', 'compactView'].includes(params.get('feedViewType')!)
      ? params.get('feedViewType')!
      : '';
  return {
    kind: 'profile',
    view: 'search',
    section: true,
    list: 'removed',
    username,
    q: '',
    type: 'all',
    sort: 'list',
    range: 'all',
    key: JSON.stringify(['removed-section', ownName.toLowerCase(), layout])
  };
}
export function discoveryRoute(
  path: string,
  search: string,
  ownName: string,
  { viewedHistoryOn = false, visualActive = false } = {}
): DiscoveryRoute | null {
  const scoped = path.match(/^\/user\/([\w-]{1,20})\/search\/?$/i);
  if (scoped) {
    const params = new URLSearchParams(search);
    if (params.get('rt_visual') === '1' && visualActive) return null;
    const q = (params.get('q') || '').trim(),
      type = ['posts', 'comments', 'media'].includes(params.get('type')!) ? params.get('type')! : 'posts';
    const list = params.get('rt_list');
    if (
      params.has('rt_list') &&
      (!ownLists.includes(list!) || scoped[1].toLowerCase() !== ownName.toLowerCase())
    )
      return null;
    if (q.length > 300 || /[\u0000-\u001f]/.test(q)) return null;
    const layout = ['cardView', 'compactView'].includes(params.get('feedViewType')!)
      ? params.get('feedViewType')!
      : '';
    const sort = searchSorts.includes(params.get('sort')!) ? params.get('sort')! : q ? 'relevance' : 'new',
      range = ['hour', 'day', 'week', 'month', 'year', 'all'].includes(params.get('t')!)
        ? params.get('t')!
        : 'all';
    if (list) {
      const listSort = ['new', 'old'].includes(params.get('sort')!) ? params.get('sort')! : 'list',
        listType = type;
      return {
        kind: 'profile',
        view: 'search',
        username: scoped[1],
        q,
        type: listType,
        list,
        sort: listSort,
        range,
        key: JSON.stringify(['own-list', ownName.toLowerCase(), list, q, listType, listSort, range, layout])
      };
    }
    return {
      kind: 'profile',
      view: 'search',
      username: scoped[1],
      q,
      type,
      sort: !q && sort === 'relevance' ? 'new' : sort,
      range,
      key: JSON.stringify(['profile-search', scoped[1].toLowerCase(), q, type, sort, range, layout])
    };
  }
  const ownTab = path.match(/^\/user\/([\w-]{1,20})\/(saved|history|hidden|upvoted|downvoted)\/?$/i);
  if (ownTab) {
    if (new URLSearchParams(search).get('rt_view') === 'removed')
      return removedSectionRoute(ownTab[1], search, ownName);
    if (viewedHistoryOn && ownTab[2].toLowerCase() === 'history' && ownName)
      return historySectionRoute(ownTab[1], search, ownName);
    return ownTab[1].toLowerCase() === ownName.toLowerCase()
      ? {
          kind: 'profile',
          view: 'list-tab',
          username: ownTab[1],
          list: ownTab[2].toLowerCase(),
          key: path.toLowerCase()
        }
      : null;
  }
  const profile = path.match(/^\/user\/([\w-]{1,20})(?:\/(submitted|comments))?\/?$/i);
  if (profile) {
    const view = profile[2] === 'submitted' ? 'posts' : profile[2] === 'comments' ? 'comments' : 'overview',
      params = new URLSearchParams(search);
    const sort = ['new', 'hot', 'top'].includes(params.get('sort')!) ? params.get('sort')! : 'new',
      range =
        sort === 'top' && ['hour', 'day', 'week', 'month', 'year', 'all'].includes(params.get('t')!)
          ? params.get('t')!
          : 'all',
      layout = ['cardView', 'compactView'].includes(params.get('feedViewType')!)
        ? params.get('feedViewType')!
        : '';
    if (params.get('rt_view') === 'removed') return removedSectionRoute(profile[1], search, ownName);
    return {
      kind: 'profile',
      view,
      username: profile[1],
      sort,
      range,
      key: 'profile:' + profile[1].toLowerCase() + ':' + view + ':' + sort + ':' + range + ':' + layout
    };
  }
  const detail = path.match(/^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/.*)?$/i);
  return detail
    ? { kind: 'post', id: detail[1].toLowerCase(), key: 'post:' + detail[1].toLowerCase() }
    : null;
}
