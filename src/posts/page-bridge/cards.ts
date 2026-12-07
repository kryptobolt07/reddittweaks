/* Status reads and card rendering. */

import { signedOutCard } from './blocked-profile';
import { env } from './env';
import {
  markReadOnlyCard,
  nativeCapacity,
  nativeFragment,
  nativeStatus,
  publicBrowserSupported,
  rememberStatus,
  waitNative
} from './native-reads';
import { nativeCardReads, pageKey, parseHtml, rendererWaits, route, statusReads } from './page-reads';
import type { FaceplatePartial, NativeStatus, PostRequest } from './types';

// Cached evidence and rendered native cards already prove a status; they need no read.
export function knownStatus(path: string, comments: boolean, fullname: string, username: string) {
  const cached = statusReads.get(path + '|' + fullname);
  if ((cached?.expires as number) > Date.now()) return cached!.status;
  const native = [
    ...document.querySelectorAll(
      comments ? `shreddit-profile-comment[comment-id="${fullname}"]` : `shreddit-post[id="${fullname}"]`
    )
  ].find((node) => !node.closest('[data-rt-ui]'));
  return native ? nativeStatus({ querySelector: () => native }, comments, fullname, username) : null;
}

export async function readStatuses(input: PostRequest, signal: AbortSignal) {
  const context = route(),
    path = pageKey(),
    comments = input.kind === 'comment',
    anonymous = input.anonymous === true,
    nativeOnly = input.nativeOnly === true;
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase()
  )
    throw Error('Open the matching public profile.');
  if (
    !['post', 'comment'].includes(input.kind!) ||
    !Array.isArray(input.ids) ||
    !input.ids.length ||
    input.ids.length > 25 ||
    !input.ids.every((id) => (comments ? env.M.validateCommentId(id) : env.M.validateId(id)))
  )
    throw Error('Invalid public status IDs.');
  const requestedIds = [
      ...new Set(input.ids.map((id) => (comments ? 't1_' : 't3_') + id.toLowerCase().replace(/^t[13]_/, '')))
    ],
    statuses: NativeStatus[] = [];
  const now = Date.now();
  if (!anonymous && now < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  if (env.active >= 2) return { deferred: true, retryAfterMs: 250 };
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  env.active++;
  let timer: number | undefined,
    timedOut = false,
    fragmentReads = false;
  const remember = (status: NativeStatus) => {
    if (!anonymous) rememberStatus(path, status.fullname, status);
    statuses.push(status);
  };
  try {
    // One bounded, demand-driven batch. No background retry/sync loop, and no
    // authenticated HTML leaves the page world. Known evidence costs no read; the
    // rest share one info read, and only IDs it cannot prove reach the card budget.
    const operation = (async () => {
      let ids: string[] = [];
      for (const fullname of requestedIds) {
        const status = anonymous ? null : knownStatus(path, comments, fullname, input.username);
        if (status) remember(status);
        else ids.push(fullname);
      }
      await Promise.all(
        Array.from({ length: Math.min(2, ids.length) }, async () => {
          while (ids.length) {
            const fullname = ids.shift()!;
            if (controller.signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
            let status = anonymous ? null : knownStatus(path, comments, fullname, input.username);
            if (!status) {
              fragmentReads = true;
              try {
                const fragment = await nativeFragment(comments, fullname, path, controller.signal, {
                  anonymous,
                  input
                });
                if (fragment.missing)
                  status = {
                    fullname,
                    status: 'deleted',
                    author: '[deleted]',
                    over18: false,
                    spoiler: false
                  };
                else if (!fragment.deferred)
                  status = nativeStatus(parseHtml(fragment.text!), comments, fullname, input.username);
              } catch {
                /* A failed or missing fragment establishes no current status. */
              }
            }
            if (controller.signal.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
            if (status) remember(status);
          }
        })
      );
    })();
    try {
      await Promise.race([
        operation,
        new Promise<void>((resolve) => {
          timer = setTimeout(
            () => {
              timedOut = true;
              controller.abort();
              resolve();
            },
            anonymous ? 20000 : 10000
          );
        })
      ]);
    } catch (error) {
      if (!timedOut) throw error;
    }
    if (signal?.aborted || pageKey() !== path) throw Error('Page changed. Try again.');
    const verified = new Set(statuses.map((status) => status.fullname)),
      unknownIds = requestedIds.filter((id) => !verified.has(id));
    if (nativeOnly && !anonymous && unknownIds.length && Date.now() < env.cooldown)
      throw Error('Reddit asked us to wait. Try again shortly.');
    // "info" means no native fragment was needed for any ID, so the caller may use a larger batch.
    return {
      statuses,
      unknownIds,
      incomplete: unknownIds.length > 0,
      ...(timedOut ? { timedOut: true } : {}),
      via: fragmentReads || unknownIds.length ? 'native' : 'info',
      source: 'reddit'
    };
  } finally {
    env.active--;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function renderCard(input: PostRequest, signal: AbortSignal) {
  const context = route(),
    path = pageKey(),
    comments = input.kind === 'comment',
    anonymous = input.anonymous === true;
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname)
  )
    throw Error('Open a public Reddit profile.');
  if (
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase()
  )
    throw Error('Profile changed. Try again.');
  if (
    !['post', 'comment'].includes(input.kind!) ||
    !(comments ? env.M.validateCommentId(input.postId) : env.M.validateId(input.postId))
  )
    throw Error('Invalid native card identity.');
  if (typeof input.target !== 'string' || !/^rt-native-[a-z0-9-]{1,60}$/i.test(input.target))
    throw Error('Invalid native card target.');
  if (anonymous && !publicBrowserSupported())
    throw Error('Signed-out card rendering is unavailable in this browser.');
  const fullname = (comments ? 't1_' : 't3_') + input.postId.toLowerCase().replace(/^t[13]_/, ''),
    target = document.getElementById(input.target);
  if (
    !target?.isConnected ||
    target.dataset.rtUi !== 'activity-item' ||
    target.dataset.rtNativeFullname !== fullname ||
    !target.closest('main')
  )
    throw Error('Native card target is no longer available.');
  const selector = comments
    ? `shreddit-profile-comment[comment-id="${fullname}"]`
    : `shreddit-post[id="${fullname}"]`;
  const alreadyPresent = () =>
    [...document.querySelectorAll(selector)].some(
      (node) => !target.contains(node) && !node.closest('[data-rt-search-hidden],[data-rt-profile-handoff]')
    );
  if (alreadyPresent()) return { rendered: false, duplicate: true, fullname };
  const now = Date.now(),
    cacheKey = path + '|' + (anonymous ? 'anon|' : '') + fullname;
  if (
    (!anonymous && now < env.cooldown) ||
    (!nativeCapacity(comments) &&
      !nativeCardReads.has(cacheKey) &&
      !(anonymous && signedOutCard(input.username, fullname, comments, input)))
  )
    return {
      deferred: true,
      retryAfterMs: Math.max(100, !anonymous && now < env.cooldown ? env.cooldown - now : 250)
    };
  if (typeof customElements.get('faceplate-partial')?.prototype?._renderContent !== 'function') {
    const since = rendererWaits.get(target) ?? now;
    rendererWaits.set(target, since);
    if (now - since >= 10000)
      throw Error(
        'Reddit’s native card renderer did not become ready. Retry after the page finishes loading.'
      );
    return { deferred: true, reason: 'renderer-startup', retryAfterMs: 250 };
  }
  rendererWaits.delete(target);
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let timer: number | undefined;
  try {
    const operation = (async () => {
      const fragment = await nativeFragment(comments, fullname, path, controller.signal, {
        anonymous,
        input
      });
      if (fragment.deferred) return fragment;
      if (fragment.missing) {
        if (!anonymous)
          rememberStatus(path, fullname, {
            fullname,
            status: 'deleted',
            author: '[deleted]',
            over18: false,
            spoiler: false
          });
        throw Error('Reddit no longer has this comment.');
      }
      const { text, url } = fragment,
        doc = parseHtml(text!);
      const evidence = nativeStatus(doc, comments, fullname, input.username);
      if (!anonymous) rememberStatus(path, fullname, evidence);
      if (
        pageKey() !== path ||
        controller.signal.aborted ||
        !target.isConnected ||
        document.getElementById(input.target) !== target
      )
        throw Error('Page changed. Try again.');
      if (alreadyPresent()) return { rendered: false, duplicate: true, fullname };
      // Card HTML stays in Reddit's page world. Use its own trusted fragment
      // renderer so component modules, media and native actions hydrate.
      const partial = document.createElement('faceplate-partial') as FaceplatePartial;
      partial.loading = 'programmatic';
      partial.src = url!.pathname + url!.search;
      partial.renderMode = 'contents';
      target.replaceChildren(partial);
      partial._renderContent(text!);
      if (!target.querySelector(selector)) throw Error('Reddit could not attach its native card.');
      const tag = comments ? 'shreddit-profile-comment' : 'shreddit-post';
      await waitNative(customElements.whenDefined(tag), controller.signal);
      const native = target.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(selector);
      if (native?.updateComplete) await waitNative(Promise.resolve(native.updateComplete), controller.signal);
      if (
        pageKey() !== path ||
        controller.signal.aborted ||
        !target.isConnected ||
        document.getElementById(input.target) !== target ||
        !native ||
        !target.contains(native)
      )
        throw Error('Page changed. Try again.');
      if (anonymous) markReadOnlyCard(native);
      // The card Reddit just served is current evidence: report what it proves (available, deleted or removed).
      target.dataset.rtNativeState = 'ready';
      return {
        rendered: true,
        fullname,
        ...(anonymous ? { anonymous: true } : {}),
        ...(evidence ? { status: evidence.status } : {})
      };
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          controller.abort();
          reject(Error('Native card loading timed out.'));
        },
        anonymous ? 20000 : 10000
      );
    });
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
