/* Native Reddit feed routes and evidence that loaded markup belongs to a route. */

export interface FeedScope {
  surface: 'home' | 'custom' | 'subreddit' | 'all' | 'popular';
  name: string;
  kind: 'feed' | 'search';
  sort: string;
  owner?: string;
  global?: true;
}

interface SortLink {
  applied: string;
  original: string;
}

type FeedVerdict = 'match' | 'mismatch' | 'unknown';

export const globalSorts = ['best', 'hot', 'new', 'top', 'rising', 'controversial'];
export const fold = (value: string | null | undefined) => String(value || '').toLowerCase();

export function route(url: Pick<URL, 'pathname'> = location): FeedScope | null {
  const home = /^\/(?:(best|hot|new|top|rising|controversial)\/?)?$/i.exec(url.pathname);
  if (home) return { surface: 'home', global: true, name: 'home', sort: fold(home[1]), kind: 'feed' };
  const multi =
    /^\/user\/([a-z0-9_-]{1,20})\/m\/([a-z0-9_-]{1,50})(?:\/(hot|new|top|rising|search))?\/?$/i.exec(
      url.pathname
    );
  if (multi)
    return {
      surface: 'custom',
      owner: multi[1],
      name: multi[2],
      sort: fold(multi[3]),
      kind: fold(multi[3]) === 'search' ? 'search' : 'feed'
    };
  const match = /^\/r\/([a-z0-9_]{2,21})(?:\/(best|hot|new|top|rising|controversial|search))?\/?$/i.exec(
    url.pathname
  );
  if (!match) return null;
  const sub = match[1].toLowerCase(),
    subSort = fold(match[2]);
  if (sub === 'all' || sub === 'popular') {
    if (subSort === 'search') return null;
    return { surface: sub, global: true, name: sub, sort: subSort, kind: 'feed' };
  }
  return {
    surface: 'subreddit',
    name: match[1],
    sort: subSort,
    kind: subSort === 'search' ? 'search' : 'feed'
  };
}
export const scopePath = (scope: FeedScope) =>
  scope.owner
    ? '/user/' + scope.owner + '/m/' + scope.name + '/'
    : scope.surface === 'home'
      ? '/'
      : '/r/' + scope.name + '/';
export const scopeKey = (scope: FeedScope | null | undefined) =>
  !scope ? '' : scope.owner ? fold(scopePath(scope)) : scope.global ? ':' + scope.surface : fold(scope.name);

export function inspectReloadUrl(
  reloadUrl: string | null,
  scope: FeedScope,
  base: string,
  signedOut: () => boolean
): FeedVerdict {
  if (!reloadUrl) return 'unknown';
  let parsed;
  try {
    parsed = new URL(reloadUrl, base);
  } catch {
    return 'unknown';
  }
  const path = fold(parsed.pathname),
    params = parsed.searchParams;
  const curator = params.get('curator'),
    multi = params.get('feedName'),
    name = params.get('name');
  const feedParam = fold(params.get('feed'));
  if (/\/profiles?\//.test(path)) return 'mismatch';
  const globalPath =
    /\/(?:feeds\/)?(home|popular|all)(?:[-_](?:feed|more-posts))?(?:\/|$)/.exec(path)?.[1] || '';
  const globalKind = globalPath || (['home', 'popular', 'all'].includes(feedParam) ? feedParam : '');
  const isCustom = Boolean(curator || multi || /\/custom-feed\b/.test(path));
  const isCommunity = Boolean(/\/community-more-posts\b|\/community-feed\b/.test(path));
  if (scope.owner) {
    if (name || globalKind || isCommunity) return 'mismatch';
    if (curator && fold(curator) !== fold(scope.owner)) return 'mismatch';
    if (multi && fold(multi) !== fold(scope.name)) return 'mismatch';
    return (curator && multi) || isCustom ? 'match' : 'unknown';
  }
  if (scope.global) {
    if (isCustom) return 'mismatch';
    if (name) return fold(name) === fold(scope.name) ? 'match' : 'mismatch';
    if (isCommunity) return 'mismatch';
    if (globalKind)
      return globalKind === scope.surface ||
        (scope.surface === 'home' && globalKind === 'popular' && signedOut())
        ? 'match'
        : 'mismatch';
    return 'unknown';
  }
  if (isCustom || globalKind) return 'mismatch';
  if (name) return fold(name) === fold(scope.name) ? 'match' : 'mismatch';
  return 'unknown';
}

export function inspectFeedMeta(feed: Element, scope: FeedScope, signedOut: () => boolean): FeedVerdict {
  const feedName = fold(feed.getAttribute('feed-name') || feed.getAttribute('page-type'));
  if (!feedName) return 'unknown';
  if (/^profile/.test(feedName)) return 'mismatch';
  if (['home', 'popular', 'all'].includes(feedName))
    return scope.surface === feedName || (scope.surface === 'home' && feedName === 'popular' && signedOut())
      ? 'match'
      : 'mismatch';
  if (['custom_feed', 'custom-feed', 'multireddit'].includes(feedName))
    return scope.owner ? 'match' : 'mismatch';
  if (['subreddit', 'community'].includes(feedName))
    return scope.surface === 'subreddit' ? 'match' : 'mismatch';
  return 'unknown';
}

export function inspectSortBar(
  main: ParentNode,
  scope: FeedScope,
  url: URL,
  links?: WeakMap<Element, SortLink>
): FeedVerdict {
  const dropDown = main.querySelector('shreddit-sort-dropdown[sort-event="feed-sort-change"]:not([hidden])');
  if (!dropDown) return 'unknown';
  let matched = 0,
    foreign = 0;
  for (const link of dropDown.querySelectorAll('a[href],rpl-menu-item[href]')) {
    const hrefNow = link.getAttribute('href');
    const patched = links?.get(link);
    const href = patched?.applied === hrefNow ? patched.original : hrefNow;
    if (href === null) continue;
    let parsed;
    try {
      parsed = new URL(href, url);
    } catch {
      continue;
    }
    if (parsed.origin !== url.origin) continue;
    const target = route(parsed);
    if (!target) {
      if (/^\/user\/[^/]+\/?$/i.test(parsed.pathname)) foreign++;
      continue;
    }
    if (target.kind === 'feed' && scopeKey(target) === scopeKey(scope)) matched++;
    else foreign++;
  }
  if (matched) return 'match';
  if (foreign) return 'mismatch';
  return 'unknown';
}
