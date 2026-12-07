import { discoveryRoute } from '../discovery-route';
import { env } from './env';
import { identityKey } from './constants';
import type { DiscoveryRoute } from './types';

export const rememberIdentity = (name?: string | null) => {
  try {
    const owner = env.loggedInOwner();
    if (name && owner) sessionStorage.setItem(identityKey, JSON.stringify({ name, owner, at: Date.now() }));
    else sessionStorage.removeItem(identityKey);
  } catch {}
};

export const listLabel = (list: string) => list[0].toUpperCase() + list.slice(1);

export const ownListCandidate = () => {
  const match = location.pathname.match(
    /^\/user\/([\w-]{1,20})\/(saved|history|hidden|upvoted|downvoted|search)\/?$/i
  );
  return match && (match[2].toLowerCase() !== 'search' || new URLSearchParams(location.search).has('rt_list'))
    ? match
    : null;
};

export function parseProfileSearch(context: DiscoveryRoute) {
  const comments = context.type === 'comments',
    fields = comments
      ? ['body', 'subreddit', 'author']
      : ['title', 'body', 'subreddit', 'author', 'site', 'url', 'flair', 'self', 'nsfw', 'spoiler', 'type'];
  const parsed = globalThis.RCSCore!.parseQuery(context.q, { fields });
  parsed.errors = parsed.errors.map((error) =>
    error.replace(
      "isn't available in this search",
      comments ? "isn't available for comments" : "isn't available for posts"
    )
  );
  const visit = (node: RCSQueryNode) => {
    if (
      !context.list &&
      node.type === 'field' &&
      node.field === 'author' &&
      node.value!.toLowerCase() !== context.username!.toLowerCase()
    )
      parsed.errors.push(
        'Author is fixed to u/' + context.username + '; another user cannot be searched here'
      );
    if (node.type === 'field' && ['from', 'has'].includes(node.field!))
      parsed.errors.push(node.field + ": isn't available for " + (comments ? 'comments' : 'posts'));
    if (node.child) visit(node.child);
    for (const child of node.children || []) visit(child);
  };
  visit(parsed.expr);
  parsed.errors = [...new Set(parsed.errors)];
  parsed.invalid = parsed.errors.length > 0;
  return parsed;
}

// The public comment stream is a cookie-free Reddit search. Reddit often refuses those; Chromium then reads the same
// search in a credentialless frame. A browser without such frames (Firefox) does not ask at all (S8).
export const signedOutReads = () => env.M.signedOutReads();

// Which History is shown: Reddit's own ('20'), or ours with a length and with or without NSFW posts.
export const historyNsfw = (settings?: Partial<RTSettings> | null) =>
  (settings?.historyNsfw ?? (settings?.historyLimit ?? 20) !== 20) && settings?.historyNsfwTab !== false;

export const ownHistoryKey = (settings?: Partial<RTSettings> | null) =>
  (settings?.historyLimit ?? 20) + (historyNsfw(settings) ? '+nsfw' : '');

export const pageRoute = (path = location.pathname, search = location.search, ownName = env.signedInName) =>
  discoveryRoute(path, search, ownName, {
    viewedHistoryOn: env.viewedHistoryOn,
    visualActive: document.documentElement?.hasAttribute('data-rt-visual-active')
  });
