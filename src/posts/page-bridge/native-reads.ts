/* Native card and status reads. */

import { signedOutCard } from './blocked-profile';
import { env } from './env';
import { boundedText } from './listings';
import { nativeCardReads, pageKey, parseHtml, publicBrowserRead, statusReads } from './page-reads';
import type { NativeCardRead, NativeFragment, NativeStatus, PostRequest } from './types';

export function nativeCardUrl(comments: boolean, fullname: string) {
  const tag = comments ? 'shreddit-profile-comment' : 'shreddit-post',
    sample = [...document.querySelectorAll('main ' + tag)].find((node) => !node.closest('[data-rt-ui]'));
  // Prefer Reddit's own reload contract when present. Only replace the exact
  // item's terminal fullname; never accept arbitrary paths/query credentials.
  const identity = sample?.getAttribute(comments ? 'comment-id' : 'id'),
    reload = sample?.getAttribute('reload-url');
  if (identity && reload) {
    try {
      const url = new URL(reload, location.origin),
        prefix = comments ? 't1_' : 't3_',
        validIdentity = comments ? env.M.validateCommentId(identity) : env.M.validateId(identity);
      if (
        validIdentity &&
        identity.startsWith(prefix) &&
        url.origin === location.origin &&
        !url.username &&
        !url.password &&
        !url.hash &&
        new RegExp('^/svc/shreddit/(?:[a-z][a-z0-9-]*/){1,3}' + identity + '$').test(url.pathname) &&
        [...url.searchParams].every(([key, value]) =>
          key === 'isProfile'
            ? value === 'true'
            : key === 'pvc'
              ? /^Profile[A-Za-z0-9]{0,24}$/.test(value)
              : key === 'fvt' && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(value)
        )
      ) {
        url.pathname = url.pathname.slice(0, -identity.length) + fullname;
        return url;
      }
    } catch {
      /* Fall back to the last verified native endpoint. */
    }
  }
  const url = new URL(
    comments ? '/svc/shreddit/comment/' + fullname : '/svc/shreddit/partial-feed-post/' + fullname,
    location.origin
  );
  if (comments) url.searchParams.set('isProfile', 'true');
  else {
    const view =
        new URLSearchParams(location.search).get('feedViewType') || sample?.getAttribute('view-type'),
      context = sample?.getAttribute('view-context');
    url.searchParams.set(
      'pvc',
      context && /^Profile[A-Za-z0-9]{0,24}$/.test(context) ? context : 'ProfileFeed2'
    );
    url.searchParams.set('fvt', view && /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(view) ? view : 'cardView');
  }
  return url;
}

export function nativeStatus(
  doc: Pick<ParentNode, 'querySelector'>,
  comments: boolean,
  fullname: string,
  username: string
) {
  const node = doc.querySelector(
    comments ? `shreddit-profile-comment[comment-id="${fullname}"]` : `shreddit-post[id="${fullname}"]`
  );
  if (!node) return null;
  // Profile comment cards no longer carry an author attribute; their poster line links the author first.
  const poster = comments
    ? node
        .querySelector('[id^="poster-info-"] a[href^="/user/"]')
        ?.getAttribute('href')
        ?.match(/^\/user\/([\w-]{1,20})\/?$/)?.[1]
    : '';
  const author =
    node.getAttribute('author') ||
    node.querySelector('shreddit-comment-action-row[author]')?.getAttribute('author') ||
    poster ||
    '';
  // A deleted account is not proof that this particular item was deleted.
  // Likewise, absent content can be a gated or malformed fragment.
  if (author && author !== '[deleted]' && author.toLowerCase() !== username.toLowerCase()) return null;
  const state = node.getAttribute('item-state')?.toLowerCase(),
    body = node.querySelector(comments ? '[id$="-post-rtjson-content"],.md' : '[slot="text-body"]'),
    text = body?.textContent?.trim();
  const flag = (name: string) => node.hasAttribute(name) && node.getAttribute(name) !== 'false';
  let status = env.M.domStatus(node) || env.M.noticeStatus(text) || 'unknown';
  if (
    status === 'unknown' &&
    (!state || ['normal', 'active', 'visible', 'available', 'unmoderated'].includes(state)) &&
    env.M.validateUsername(author) &&
    Number.isFinite(
      Date.parse(
        node.getAttribute('created-timestamp') ||
          node.querySelector('faceplate-timeago[ts]')?.getAttribute('ts')!
      )
    ) &&
    (comments ? Boolean(text) : Boolean(node.getAttribute('post-title')))
  )
    status = 'available';
  if (status === 'unknown') return null;
  return { fullname, status, author, over18: flag('nsfw'), spoiler: flag('spoiler') };
}

export function rememberStatus(path: string, fullname: string, status: NativeStatus | null) {
  if (!status) return;
  const now = Date.now();
  for (const [key, value] of statusReads) if (value.expires <= now) statusReads.delete(key);
  if (statusReads.size >= 100) statusReads.delete(statusReads.keys().next().value!);
  statusReads.set(path + '|' + fullname, { status, expires: now + 30000 });
}

export function trimNativeReads(path: string) {
  let size = 0,
    count = 0;
  const now = Date.now();
  for (const [key, entry] of nativeCardReads) {
    if (entry.pending) continue;
    if (entry.path !== path || entry.expires <= now) nativeCardReads.delete(key);
    else {
      size += entry.size;
      count++;
    }
  }
  // Authenticated fragments are transient page-world data, never persisted or
  // sent over the bridge. Bound both their total size and their lifetime.
  for (const [key, entry] of nativeCardReads) {
    if (size <= 5000000 && count <= 25) break;
    if (entry.pending) continue;
    nativeCardReads.delete(key);
    size -= entry.size;
    count--;
  }
}

export function waitNative<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  release: () => void = () => {}
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = <V>(callback: (value: V) => void, value: V) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', cancel);
        release();
        callback(value);
      },
      cancel = () => finish(reject, Error('Post request cancelled.'));
    signal.addEventListener('abort', cancel, { once: true });
    promise.then(
      (value) => finish(resolve, value),
      (error: unknown) => finish(reject, error)
    );
    if (signal.aborted) cancel();
  });
}

export function consumeNative(entry: NativeCardRead, signal: AbortSignal) {
  // Each consumer cancels only its own wait. Abort the physical read when its
  // last consumer leaves, so a status timeout cannot cancel an active render.
  entry.consumers++;
  return waitNative(entry.promise, signal, () => {
    entry.consumers--;
    if (entry.pending && !entry.consumers) entry.controller.abort();
  });
}

export function anonymousCardUrl(comments: boolean, fullname: string, input: PostRequest | null) {
  const url = new URL(
    comments ? '/svc/shreddit/comment/' + fullname : '/svc/shreddit/partial-feed-post/' + fullname,
    location.origin
  );
  url.searchParams.set('isProfile', 'true');
  if (!comments) {
    const view = input?.view || new URLSearchParams(location.search).get('feedViewType');
    if (view === 'compactView') {
      url.searchParams.set('pvc', 'ProfileFeed2');
      url.searchParams.set('fvt', 'compactView');
    }
  }
  return url;
}

export const publicBrowserSupported = () =>
  Boolean(
    globalThis.RTPublicBrowser &&
      (typeof RTPublicBrowser.isSupported !== 'function' || RTPublicBrowser.isSupported())
  );

export function markReadOnlyCard(native: HTMLElement | null | undefined) {
  if (!native) return;
  native.dataset.rtAnonymousCard = 'true';
  const disable = (el: Element | null) => {
    if (!el) return;
    el.setAttribute('inert', '');
    el.setAttribute('aria-disabled', 'true');
    if (el.tagName === 'BUTTON') (el as HTMLButtonElement).disabled = true;
  };
  const voteSelector =
    'button[upvote],button[downvote],button[aria-label*="upvote" i],button[aria-label*="downvote" i],.rpl-vote-button-group button[aria-pressed]';
  const interactiveVoteSelector =
    voteSelector +
    ',button[aria-label*="reply" i],[slot="comment-reply"],button[aria-label*="award" i],award-button,[data-post-click-location="vote"]';
  const overflowSelector =
    'shreddit-post-overflow-menu,shreddit-overflow-menu,shreddit-comment-overflow-menu';
  const keepActionSelector =
    'slot:is([name="share-button"],[name="comment-share"]),[data-rt-download],shreddit-post-share-button,shreddit-comment-share-button,button[aria-label*="share" i],a[href*="/comments/"]:not([slot="comment-reply"])';
  const hasPreservedAction = (container: ParentNode) =>
    Boolean(
      container.querySelector(keepActionSelector) ||
        [...container.querySelectorAll('button')].some(
          (btn) => btn.textContent!.trim().toLowerCase() === 'share'
        )
    );
  const roots: ParentNode[] = [native, ...(native.shadowRoot ? [native.shadowRoot] : [])];
  for (const root of roots) {
    for (const row of root.querySelectorAll<HTMLElement>('rpl-action-bar,shreddit-comment-action-row')) {
      if (row.matches('shreddit-comment-action-row') && row.getAttribute('vote-state') !== 'NONE')
        row.setAttribute('vote-state', 'NONE');
      if (row.shadowRoot) roots.push(row.shadowRoot);
    }
    for (const group of root.querySelectorAll<HTMLElement>('.rpl-vote-button-group')) {
      group.classList.remove('upvote', 'downvote');
      disable(group);
    }
    for (const vote of root.querySelectorAll<HTMLElement>(voteSelector)) {
      vote.setAttribute('aria-pressed', 'false');
      if (vote.querySelector('.vote-icon-outline'))
        for (const icon of vote.querySelectorAll<HTMLElement>('.vote-icon-fill'))
          icon.style.setProperty('display', 'none', 'important');
    }
    for (const menu of root.querySelectorAll<HTMLElement>(overflowSelector)) disable(menu);
    for (const bar of root.querySelectorAll<HTMLElement>('rpl-action-bar,shreddit-comment-action-row')) {
      if (hasPreservedAction(bar) || (bar.shadowRoot && hasPreservedAction(bar.shadowRoot))) {
        for (const ctrl of bar.querySelectorAll(interactiveVoteSelector + ',' + overflowSelector))
          disable(ctrl);
      } else {
        disable(bar);
        bar.title = 'Signed-out preview · Vote and reply disabled';
      }
    }
    for (const ctrl of root.querySelectorAll<HTMLElement>(interactiveVoteSelector)) disable(ctrl);
  }
}

// Comments are small fragments; share four physical reads across render and
// status consumers, retaining the lower two-read limit for heavier posts.
export function nativeCapacity(comments: boolean) {
  return env.cardActive < 4 && (comments || env.postCardActive < 2);
}

export async function nativeFragment(
  comments: boolean,
  fullname: string,
  path: string,
  signal: AbortSignal,
  { anonymous = false, input = null }: { anonymous?: boolean; input?: PostRequest | null } = {}
): Promise<NativeFragment> {
  const key = path + '|' + (anonymous ? 'anon|' : '') + fullname;
  if (anonymous) {
    const text = signedOutCard(input?.username, fullname, comments, input);
    if (text) return { text, url: anonymousCardUrl(comments, fullname, input) };
  }
  while (true) {
    if (signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    trimNativeReads(path);
    const cached = nativeCardReads.get(key);
    if (cached) {
      if (cached.controller.signal.aborted) {
        await waitNative(
          cached.promise.catch(() => null),
          signal
        );
        continue;
      }
      return consumeNative(cached, signal);
    }
    if (!anonymous && Date.now() < env.cooldown)
      return { deferred: true, reason: 'rate-limit', retryAfterMs: env.cooldown - Date.now() };
    if (nativeCapacity(comments)) break;
    // Join existing reads before taking a slot; a busy renderer is not
    // evidence of an unknown status. Recheck the cache after a slot opens.
    await waitNative(
      Promise.race(
        [...nativeCardReads.values()]
          .filter((entry) => entry.pending)
          .map((entry) => entry.promise.catch(() => null))
      ),
      signal
    );
  }
  const url = anonymous ? anonymousCardUrl(comments, fullname, input) : nativeCardUrl(comments, fullname),
    entry = {
      path,
      pending: true,
      size: 0,
      expires: Infinity,
      controller: new AbortController(),
      consumers: 0
    } as NativeCardRead;
  env.cardActive++;
  if (!comments) env.postCardActive++;
  entry.promise = (async () => {
    let text: string;
    if (anonymous) {
      text = await publicBrowserRead(url.href, entry.controller.signal, false);
    } else {
      const response = await fetch(url.href, {
        method: 'GET',
        credentials: 'include',
        redirect: 'error',
        headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
        signal: entry.controller.signal
      });
      if (response.status === 429) {
        const retry = Number(response.headers.get('retry-after'));
        env.cooldown =
          Date.now() +
          Math.max(1000, Math.min(3600000, (Number.isFinite(retry) && retry > 0 ? retry : 60) * 1000));
        return { deferred: true, reason: 'rate-limit', retryAfterMs: env.cooldown - Date.now() };
      }
      if (!response.ok) throw Error(`Reddit could not render this card (HTTP ${response.status}).`);
      if (response.headers.get('content-type')?.split(';')[0].trim() !== 'text/vnd.reddit.partial+html')
        throw Error('Reddit returned no native card fragment.');
      text = await boundedText(response);
    }
    const doc = parseHtml(text),
      selector = comments
        ? `shreddit-profile-comment[comment-id="${fullname}"]`
        : `shreddit-post[id="${fullname}"]`;
    // Reddit answers a comment its author deleted exactly like an ID that never existed: a small
    // shell with no comment card at all. Removed comments still get a card (body "[removed]").
    if (!doc.querySelector(selector)) {
      if (!comments || doc.querySelector('shreddit-profile-comment,shreddit-comment') || text.length > 65536)
        throw Error('Reddit returned no matching native card.');
      entry.size = text.length;
      entry.expires = Date.now() + 30000;
      return { missing: true };
    }
    if (entry.controller.signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    entry.size = text.length;
    entry.expires = Date.now() + 30000;
    return { text, url };
  })().finally(() => {
    env.cardActive--;
    if (!comments) env.postCardActive--;
    entry.pending = false;
    if (!entry.size) nativeCardReads.delete(key);
    trimNativeReads(pageKey());
  });
  nativeCardReads.set(key, entry);
  return consumeNative(entry, signal);
}
