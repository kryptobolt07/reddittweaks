/* Native feed and scoped-search URLs for content filters. */

import { route, scopePath, type FeedScope } from './feed-routes';

export const nsfwParam = 'rt_nsfw';

export function flairName(value: string | null | undefined) {
  const label = String(value || '').trim();
  return label.length <= 100 && !/[\u0000-\u001f]/.test(label) ? label : '';
}

export function feedFlair(url: URL) {
  const text = url.searchParams.get('f') || '';
  const quoted = /^flair_name:("(?:[^"\\]|\\.)*")$/i.exec(text);
  if (!quoted) return '';
  try {
    return flairName(JSON.parse(quoted[1]));
  } catch {
    return '';
  }
}

export function searchParts(url: URL) {
  let query = (url.searchParams.get('q') || '').trim(),
    flair = '';
  const match = /(?:^|\s)flair:("(?:[^"\\]|\\.)*")$/i.exec(query);
  if (match) {
    try {
      flair = flairName(JSON.parse(match[1]));
      if (flair) query = query.slice(0, match.index).trim();
    } catch {}
  }
  const nsfw = /(?:^|\s)nsfw:yes$/i.exec(query);
  return { query: nsfw ? query.slice(0, nsfw.index).trim() : query, flair, nsfw: Boolean(nsfw) };
}

function setSearchParts(url: URL, scope: FeedScope, { query, flair, nsfw }: ReturnType<typeof searchParts>) {
  url.searchParams.set(
    'q',
    [
      query || (scope.owner ? '' : 'subreddit:' + scope.name),
      nsfw ? 'nsfw:yes' : '',
      flair ? 'flair:' + JSON.stringify(flair) : ''
    ]
      .filter(Boolean)
      .join(' ')
  );
}

export function withNsfw(url: URL, enabled: boolean) {
  const next = new URL(url),
    scope = route(next);
  if (scope?.global) return next;
  if (scope?.kind === 'feed') {
    if (enabled) next.searchParams.set(nsfwParam, '1');
    else next.searchParams.delete(nsfwParam);
  } else if (scope) setSearchParts(next, scope, { ...searchParts(next), nsfw: enabled });
  return next;
}

export function withFlair(url: URL, label: string | null | undefined) {
  const next = new URL(url);
  const value = flairName(label);
  const scope = route(next);
  if (!scope || scope.global) return next;
  if (scope.kind === 'feed') {
    if (value) next.searchParams.set('f', 'flair_name:' + JSON.stringify(value));
    else next.searchParams.delete('f');
  } else {
    setSearchParts(next, scope, { ...searchParts(next), flair: value });
  }
  return next;
}

export function setSearchOption(url: URL, key: string, value: string) {
  const next = new URL(url);
  next.searchParams.set(key, value);
  for (const name of ['iId', 'cId', 'cursor', 'after', 'before']) next.searchParams.delete(name);
  return next;
}

export function searchUrl(url: URL, subreddit: string) {
  const source = route(url);
  if (source?.kind === 'search') return url;
  const result = new URL((source?.owner ? scopePath(source) : '/r/' + subreddit + '/') + 'search/', url);
  result.searchParams.set('q', source?.owner ? '' : 'subreddit:' + subreddit);
  result.searchParams.set('type', 'posts');
  result.searchParams.set('sort', 'new');
  const flair = feedFlair(url);
  const scoped = flair ? withFlair(result, flair) : result;
  return url.searchParams.get(nsfwParam) === '1' ? withNsfw(scoped, true) : scoped;
}
