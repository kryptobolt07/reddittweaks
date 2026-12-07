/* Post read dispatch and the rt-post-request listener. */

import { authorQuery, readCommentCursor, readPostCursor } from '../search-cursor';
import { blockedProfilePage, blockedThreadItems } from './blocked-profile';
import { readStatuses, renderCard } from './cards';
import { env } from './env';
import { readCommunitySuggestions } from './identity-suggestions';
import { boundedText, commentListing, postListing } from './listings';
import { readModeration } from './moderation';
import { publicBrowserSupported } from './native-reads';
import {
  loadArchiveCommentModules,
  prefetchNavigation,
  refreshArchiveThread,
  renderNavigation
} from './navigation';
import { readOwnList } from './own-lists';
import { jobs, pageKey, publicBrowserRead, route } from './page-reads';
import { readInfo, subredditState } from './post-reads';
import { blockedProbe, userAvatar } from './profile-hover';
import { raffleMe, raffleThread, raffleTree, raffleWinnerComments } from './raffle';
import { chatGroup, chatSend, chatStatus, raffleUser } from './raffle-chat';
import { redactIdentity, redactItem, redactList } from './redaction';
import { nativeRemovedList, readRemovalPublic, readRemovalPublicProfile } from './removal-reads';
import { renderControls, renderSearchEmpty } from './search-controls';
import type { PostRequest } from './types';

export async function read(input: PostRequest, signal: AbortSignal) {
  if (input.action === 'removal-public') return readRemovalPublic(input, signal);
  if (input.action === 'removal-public-profile') return readRemovalPublicProfile(input, signal);
  // Your own profile, signed in, from any Reddit page (incremental checks, spec §35): identity comes from the page.
  if (input.action === 'removal-own-page') return nativeRemovedList({ ...input, list: 'removed' }, signal);
  if (input.action === 'blocked-probe') return blockedProbe(input, signal);
  if (input.action === 'blocked-profile-page') return blockedProfilePage(input, signal);
  if (input.action === 'blocked-thread-items') return blockedThreadItems(input, signal);
  if (input.action === 'community-state') return subredditState(input, signal);
  if (input.action === 'community-suggestions') return readCommunitySuggestions(input, signal);
  if (['own-list', 'own-list-identity'].includes(input.action)) return readOwnList(input, signal);
  if (['mod-status', 'unapproved', 'awaiting-status'].includes(input.action))
    return readModeration(input, signal);
  if (input.action === 'raffle-thread') return raffleThread(input, signal);
  if (input.action === 'raffle-me') return raffleMe(signal);
  if (input.action === 'raffle-winner-comments') return raffleWinnerComments(input, signal);
  if (input.action === 'raffle-tree') return raffleTree(input, signal);
  if (input.action === 'raffle-user') return raffleUser(input, signal);
  if (input.action === 'chat-status') return chatStatus();
  if (input.action === 'chat-send') return chatSend(input);
  if (input.action === 'chat-group') return chatGroup(input);
  if (input.action === 'redact-identity') return redactIdentity(signal);
  if (input.action === 'redact-list') return redactList(input, signal);
  if (input.action === 'redact-item') return redactItem(input, signal);
  if (input.action === 'user-avatar') return userAvatar(input, signal);
  if (input.action === 'render-card') return renderCard(input, signal);
  if (input.action === 'status') return readStatuses(input, signal);
  if (input.action === 'render-navigation') return renderNavigation(input, signal);
  if (input.action === 'prefetch-navigation') return prefetchNavigation(input);
  if (input.action === 'refresh-archive-thread') return refreshArchiveThread(input);
  if (input.action === 'load-archive-comment-modules') return loadArchiveCommentModules(input, signal);
  if (input.action === 'render-controls') return renderControls(input, signal);
  if (input.action === 'render-search-empty') return renderSearchEmpty(input, signal);
  const context = route(),
    path = pageKey();
  if (
    !context ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com', 'old.reddit.com'].includes(
      location.hostname
    )
  )
    throw Error('Open a public Reddit profile or post.');
  const comments = input.kind === 'comment';
  // A search view request carries the user's plain words; it needs relevance and comment-count sorts too.
  const search = input.action === 'profile' && input.query !== undefined,
    query = search && typeof input.query === 'string' ? input.query.trim() : '';
  if (search && (typeof input.query !== 'string' || query.length > 300 || /[\u0000-\u001f]/.test(query)))
    throw Error('Invalid search words.');
  const sort = input.sort ?? (search ? 'relevance' : 'new'),
    range = input.range ?? 'all';
  if (
    !(search ? ['new', 'hot', 'top', 'relevance', 'comments'] : ['new', 'hot', 'top']).includes(sort) ||
    !['hour', 'day', 'week', 'month', 'year', 'all'].includes(range)
  )
    throw Error('Invalid public feed sort.');
  if (input.kind != null && !['post', 'comment'].includes(input.kind)) throw Error('Invalid content type.');
  if (input.action === 'info') return readInfo(input, context, path, signal);
  const stream = input.stream ?? 'authenticated';
  if (
    input.stream != null &&
    (input.action !== 'profile' || !comments || !['authenticated', 'public'].includes(stream))
  )
    throw Error('Invalid comment discovery stream.');
  const url = new URL('/svc/shreddit/search/', location.origin);
  let postPage: ReturnType<typeof readPostCursor> = null,
    commentCursor: string | null = null,
    anonymous = false,
    q = '';
  if (input.action === 'profile') {
    if (
      !context.username ||
      !env.M.validateUsername(input.username) ||
      context.username.toLowerCase() !== input.username.toLowerCase()
    )
      throw Error('Profile changed. Try again.');
    q = authorQuery(input.username) + (query ? ' ' + query : '');
    if (comments) commentCursor = readCommentCursor(input.after, stream, input.username, sort, range, q);
    if (!comments) postPage = readPostCursor(input.after, input.username, sort, range, q);
    // Signed-in Shreddit omits posts for explicitly blocked profiles in live comparisons.
    const blocked =
      !comments &&
      Boolean(
        document.querySelector(
          '#right-sidebar-container faceplate-tracker[source="profile"][noun="unblock_user"]'
        )
      );
    // Blocked profiles: signed-in search omits their posts, so search them without credentials instead. The
    // retired /search.json transport is no longer followed (its old page cursors ask for a refresh).
    anonymous = comments ? stream === 'public' : blocked;
    url.searchParams.set('q', q);
    url.searchParams.set('type', comments ? 'comments' : 'posts');
    url.searchParams.set('sort', sort);
    if (sort === 'top' || (search && range !== 'all')) url.searchParams.set('t', range);
    url.searchParams.set('limit', '25');
    if (input.after) url.searchParams.set('cursor', comments ? commentCursor! : postPage!.cursor);
    // Only credential-free extension searches opt into the browser's Google Referer rule.
    if (anonymous) url.searchParams.set('rt_public_search', '1');
  } else throw Error('Unknown public post operation.');
  // Signed-out reads need a signed-out session: without one a request could only be refused (S8, S15).
  if (anonymous && !publicBrowserSupported())
    return { unsupported: true, posts: [], after: null, hasMore: false };
  const now = Date.now();
  if (now < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  if (env.active >= 2) return { deferred: true, retryAfterMs: 250 };
  env.active++;
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const operation = (async () => {
      const useBrowser = anonymous && globalThis.RTPublicBrowser?.hasSession?.();
      const response = useBrowser
        ? null
        : await fetch(url.href, {
            method: 'GET',
            credentials: anonymous ? 'omit' : 'include',
            ...(comments || anonymous ? { cache: 'no-store', referrerPolicy: 'no-referrer' } : {}),
            redirect: 'error',
            headers: {
              Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9'
            },
            signal: controller.signal
          }).catch((error) => {
            // Reddit redirects some cookie-free requests, which fails as a network error: refused, like 403 (S16).
            if (anonymous && (error as Error)?.name === 'TypeError' && !controller.signal.aborted)
              return { status: 403, ok: false, headers: new Headers() };
            throw error;
          });
      if (response?.status === 429) {
        const hint = response.headers.get('retry-after'),
          seconds = Number(hint),
          retry = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(hint!) - Date.now();
        env.cooldown = Date.now() + Math.max(1000, Math.min(3600000, retry > 0 ? retry : 60000));
        throw Error('Reddit rate limit reached. Try again later.');
      }
      let publicText = useBrowser
        ? await publicBrowserRead(url.href, controller.signal, input.refresh === true)
        : undefined;
      // Cold anonymous reads start a browser only after explicit refusal;
      // verified anonymous sessions are reused directly. Signed-in reads
      // never enter this transport or lend it their cookies.
      if (anonymous && response?.status === 403)
        publicText = await publicBrowserRead(url.href, controller.signal, input.refresh === true);
      if (response && !response.ok && publicText === undefined) {
        // Name the source so the page can explain it; 403 means Reddit refused this request.
        const what =
          input.action === 'profile'
            ? comments
              ? stream === 'public'
                ? 'logged-out comment search'
                : 'comment search'
              : 'post search'
            : 'item details';
        throw Error(
          response.status === 403
            ? `Reddit blocked ${what} (HTTP 403).`
            : `Reddit couldn’t load ${what} (HTTP ${response.status}).`
        );
      }
      const text = publicText === undefined ? await boundedText(response as Response) : publicText;
      if (pageKey() !== path || controller.signal.aborted) throw Error('Page changed. Try again.');
      return (comments ? commentListing : postListing)(text, input.username, {
        sort,
        range,
        stream,
        q,
        search
      });
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          controller.abort();
          reject(Error('Reddit request timed out. Try again.'));
        },
        anonymous ? 25000 : 10000
      );
    });
    return await Promise.race([operation, timeout]);
  } finally {
    env.active--;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export function installRequestDispatch() {
  document.addEventListener('rt-post-request', async (event) => {
    let input: PostRequest;
    try {
      input = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (
      typeof input?.channel !== 'string' ||
      input.channel.length > 80 ||
      typeof input.id !== 'string' ||
      input.id.length > 80
    )
      return;
    const key = input.channel + ':' + input.id;
    if (input.action === 'cancel') {
      jobs.get(key)?.abort();
      return;
    }
    if (jobs.has(key)) return;
    if (jobs.size >= 4) {
      const deferred = [
        'own-list',
        'own-list-identity',
        'removal-own-page',
        'removal-public',
        'removal-public-profile',
        'blocked-probe',
        'blocked-profile-page',
        'blocked-thread-items',
        'render-card',
        'render-navigation',
        'render-controls',
        'render-search-empty',
        'profile',
        'info',
        'status',
        'user-avatar',
        'raffle-thread',
        'raffle-me',
        'raffle-winner-comments',
        'raffle-tree',
        'raffle-user',
        'chat-status',
        'chat-send',
        'chat-group',
        'unapproved',
        'mod-status',
        'awaiting-status',
        'community-state',
        'community-suggestions',
        'redact-identity',
        'redact-list',
        'redact-item'
      ].includes(input.action);
      document.dispatchEvent(
        new CustomEvent('rt-post-response', {
          detail: JSON.stringify({
            channel: input.channel,
            id: input.id,
            ok: deferred,
            ...(deferred
              ? { deferred: true, retryAfterMs: 250 }
              : { error: 'Please wait for the current Reddit request.' })
          })
        })
      );
      return;
    }
    const controller = new AbortController();
    jobs.set(key, controller);
    try {
      const result = await read(input, controller.signal);
      document.dispatchEvent(
        new CustomEvent('rt-post-response', {
          detail: JSON.stringify({ channel: input.channel, id: input.id, ok: true, ...result })
        })
      );
    } catch (error) {
      document.dispatchEvent(
        new CustomEvent('rt-post-response', {
          detail: JSON.stringify({
            channel: input.channel,
            id: input.id,
            ok: false,
            error: controller.signal.aborted ? 'Post request cancelled.' : (error as Error).message
          })
        })
      );
    } finally {
      jobs.delete(key);
    }
  });
}
