/* Navigation prefetch and archive navigation rendering. */

import { env } from './env';
import { boundedText } from './listings';
import { navigationReads, parseHtml, route } from './page-reads';
import type { ArchiveCommentElement, FaceplatePartial, NativeModuleSpec, PostRequest } from './types';

// A profile that may be mounted by the extension (blocked-profile check) reads
// the navigation alongside that check, so the page shows Reddit's navigation
// as soon as it mounts instead of waiting for a second read.
export const earlyNavigation = 'early-navigation';

export function prefetchNavigation(input: PostRequest) {
  const context = route();
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase() ||
    ['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof PostRequest] !== undefined)
  )
    throw Error('Open the matching Reddit profile.');
  if (Date.now() < env.cooldown || document.querySelector('flex-left-nav-container#left-sidebar-container'))
    return { started: false };
  navigationText(earlyNavigation).catch(() => {});
  return { started: true };
}

export function navigationText(lease: string) {
  const now = Date.now(),
    app = document.querySelector('shreddit-app');
  for (const [key, value] of navigationReads)
    if (value.expires <= now || value.app !== app) navigationReads.delete(key);
  const cached = navigationReads.get(lease);
  if (cached) return cached.promise;
  const early = lease !== earlyNavigation && navigationReads.get(earlyNavigation);
  if (early) {
    navigationReads.delete(earlyNavigation);
    navigationReads.set(lease, early);
    return early.promise;
  }
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 10000);
  const promise = (async () => {
    const response = await fetch(new URL('/', location.origin).href, {
      method: 'GET',
      credentials: 'include',
      redirect: 'error',
      headers: { Accept: 'text/html' },
      signal: controller.signal
    });
    if (response.status === 429) {
      const retry = Number(response.headers.get('retry-after'));
      env.cooldown =
        Date.now() +
        Math.max(1000, Math.min(3600000, (Number.isFinite(retry) && retry > 0 ? retry : 60) * 1000));
      throw Error('Reddit navigation is rate limited.');
    }
    if (!response.ok) throw Error('Reddit navigation could not be loaded.');
    const doc = parseHtml(await boundedText(response)),
      navigation = doc.querySelector('flex-left-nav-container#left-sidebar-container');
    if (!navigation) throw Error('Reddit returned no native navigation.');
    const bootstrap = navigation.closest('.grid-container')?.previousElementSibling;
    for (const script of navigation.querySelectorAll('script')) script.remove();
    const boot =
      bootstrap?.tagName === 'FACEPLATE-LOADER' ? (bootstrap.cloneNode(false) as Element).outerHTML : '';
    return boot + '<div class="grid-container">' + navigation.outerHTML + '</div>';
  })().finally(() => clearTimeout(timer));
  if (navigationReads.size >= 2) navigationReads.delete(navigationReads.keys().next().value!);
  const entry = { app, promise, expires: now + 30000 };
  navigationReads.set(lease, entry);
  promise.catch(() => {
    if (navigationReads.get(lease) === entry) navigationReads.delete(lease);
  });
  return promise;
}

export function nativeModuleSpec(loader: Element | null | undefined): NativeModuleSpec | null {
  const src = loader?.getAttribute('src') || '',
    prefix = loader?.getAttribute('data-prefix') || '',
    chunks = src.startsWith('concat:') ? src.slice(7).split(',') : [];
  return loader?.tagName === 'FACEPLATE-LOADER' &&
    chunks.length &&
    chunks.length <= 512 &&
    chunks.every((id) => /^[A-Za-z0-9_-]{1,80}$/.test(id)) &&
    /^[A-Za-z0-9_-]{1,30}\/$/.test(prefix)
    ? { chunks, prefix }
    : null;
}

export async function renderNavigation(input: PostRequest, signal?: AbortSignal) {
  const context = route(),
    target =
      typeof input.target === 'string' && /^rt-nav-[a-z0-9-]{1,60}$/i.test(input.target)
        ? document.getElementById(input.target)
        : null;
  const profileShell = target?.closest<HTMLElement>('[data-rt-ui="archive-profile"]'),
    communityShell = target?.closest<HTMLElement>('[data-rt-ui="archive-subreddit"]'),
    shell = profileShell || communityShell;
  const communityName = () =>
    location.pathname
      .match(/^\/r\/([A-Za-z0-9_]{2,21})(?:\/(?:search|comments(?:\/.*)?))?\/?$/i)?.[1]
      ?.toLowerCase();
  const communityAllowed = Boolean(
    communityShell &&
      target?.dataset.rtUi === 'community-navigation' &&
      /^[A-Za-z0-9_]{2,21}$/.test(input.subreddit || '') &&
      communityName() === input.subreddit.toLowerCase() &&
      communityShell.dataset.rtSubreddit?.toLowerCase() === input.subreddit.toLowerCase()
  );
  const profileAllowed = Boolean(
    profileShell &&
      context?.username &&
      env.M.validateUsername(input.username) &&
      context.username.toLowerCase() === input.username.toLowerCase() &&
      target?.dataset.rtUi === 'profile-navigation'
  );
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !shell ||
    !(profileAllowed || communityAllowed)
  )
    throw Error('Open the matching archived profile or community.');
  const now = Date.now();
  if (now < env.cooldown || env.active >= 2)
    return { deferred: true, retryAfterMs: Math.max(100, now < env.cooldown ? env.cooldown - now : 250) };
  const Renderer = customElements.get('faceplate-partial') as
    | (CustomElementConstructor & { prototype?: { _renderContent?: unknown } })
    | undefined;
  if (typeof Renderer?.prototype?._renderContent !== 'function') return { deferred: true, retryAfterMs: 250 };
  const controller = new AbortController(),
    cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  env.active++;
  try {
    return await Promise.race([
      (async () => {
        // Only the native navigation fragment is attached. Homepage/feed markup,
        // credentials and personalized HTML never cross into the isolated world.
        const lease =
          typeof input.navigationLease === 'string' && /^[a-z0-9-]{1,60}$/i.test(input.navigationLease)
            ? input.navigationLease
            : input.target;
        const doc = parseHtml(await navigationText(lease)),
          navigation = doc.querySelector('flex-left-nav-container#left-sidebar-container');
        if (!navigation) throw Error('Reddit returned no native navigation.');
        const bootstrap = navigation.closest('.grid-container')?.previousElementSibling,
          specs: NativeModuleSpec[] = [];
        if (!customElements.get('flex-left-nav-container')) {
          const spec = nativeModuleSpec(bootstrap);
          if (!spec || typeof window.SML?.load !== 'function')
            throw Error('Reddit’s navigation controller is unavailable.');
          specs.push(spec);
        }
        // Parsed SSR scripts do not initialize eager sidebar modules. Ask the
        // native loader to prepare those modules before revealing the fragment.
        if (typeof window.SML?.load === 'function')
          for (const loader of navigation.querySelectorAll('faceplate-loader[loading="eager"]')) {
            const spec = nativeModuleSpec(loader);
            if (spec) specs.push(spec);
          }
        const groups = new Map<string, Set<string>>();
        for (const spec of specs) {
          if (!groups.has(spec.prefix)) groups.set(spec.prefix, new Set());
          for (const id of spec.chunks) groups.get(spec.prefix)!.add(id);
        }
        await Promise.all(
          [...groups].map(([prefix, chunks]) => window.SML!.load!([...chunks], prefix, 'auto'))
        );
        if (!customElements.get('flex-left-nav-container'))
          throw Error('Reddit’s navigation controller could not be initialized.');
        for (const script of navigation.querySelectorAll('script')) script.remove();
        // The fragment comes from the home page, so its server-rendered top section (declarative shadow root) shows
        // Home selected. A subreddit page selects none: drop that snapshot so the defined element renders itself
        // from selectedpagetype instead of hydrating the home page's selection.
        if (communityAllowed)
          for (const top of navigation.querySelectorAll('left-nav-top-section')) {
            top.setAttribute('selectedpagetype', 'community');
            if (customElements.get('left-nav-top-section'))
              for (const snapshot of top.querySelectorAll(
                ':scope>template[shadowrootmode],:scope>template[shadowroot]'
              ))
                snapshot.remove();
          }
        const current = route();
        if (
          controller.signal.aborted ||
          !target!.isConnected ||
          document.getElementById(input.target) !== target ||
          target!.closest(
            profileAllowed ? '[data-rt-ui="archive-profile"]' : '[data-rt-ui="archive-subreddit"]'
          ) !== shell ||
          (profileAllowed
            ? current?.username
              ? current.username.toLowerCase() !== input.username.toLowerCase()
              : !current?.id
            : communityName() !== input.subreddit.toLowerCase())
        )
          throw Error('Page changed. Try again.');
        // Seed the native controller before connection so SSR's expanded default cannot widen a collapsed layout
        // (archived communities and deleted profiles alike).
        navigation.setAttribute('expanded', shell.classList.contains('flex-nav-collapsed') ? '0' : '1');
        navigation.setAttribute(
          'parent-grid-selector',
          communityAllowed ? '[data-rt-ui="archive-subreddit"]' : '[data-rt-ui="archive-profile"]'
        );
        navigation.setAttribute('no-animate', '');
        const partial = document.createElement('faceplate-partial') as FaceplatePartial;
        partial.loading = 'programmatic';
        partial.renderMode = 'contents';
        partial.style.display = 'contents';
        target!.replaceChildren(partial);
        partial._renderContent(navigation.outerHTML);
        return { rendered: true };
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Reddit navigation loading timed out.'));
        }, 10000);
      })
    ]);
  } finally {
    env.active--;
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function loadArchiveCommentModules(input: PostRequest, signal?: AbortSignal) {
  const match = location.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/comments\/([a-z0-9]{1,10})(?:\/|$)/i),
    shell = document.querySelector<HTMLElement>('[data-rt-ui="archive-subreddit"]');
  if (
    !match ||
    !shell ||
    shell.dataset.rtSubreddit?.toLowerCase() !== match[1].toLowerCase() ||
    input.postId !== match[2].toLowerCase()
  )
    throw Error('Open the matching archived thread.');
  const current = () =>
    !signal?.aborted &&
    shell.isConnected &&
    document.querySelector('[data-rt-ui="archive-subreddit"]') === shell &&
    location.pathname
      .match(/^\/r\/([A-Za-z0-9_]{2,21})\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)
      ?.slice(1, 3)
      .join('/')
      .toLowerCase() === match.slice(1, 3).join('/').toLowerCase();
  const required = [
    'shreddit-comment',
    'shreddit-comment-action-row',
    'shreddit-comment-share-button',
    'faceplate-progress'
  ];
  const specs = [...document.querySelectorAll('faceplate-loader')]
    .filter((node) =>
      /^(PdpStandardClientAssets|CommentActionRowFull|CommentShareMenu)_/.test(
        node.getAttribute('name') || ''
      )
    )
    .map(nativeModuleSpec)
    .filter(Boolean) as NativeModuleSpec[];
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined, abort: (() => void) | undefined;
  try {
    await Promise.race([
      (async () => {
        if (required.some((name) => !customElements.get(name)) && typeof window.SML?.load === 'function')
          await Promise.all(specs.map((spec) => window.SML!.load!(spec.chunks, spec.prefix, 'auto')));
        if (!current()) throw Error('Page changed. Try again.');
        if (required.some((name) => !customElements.get(name)) && typeof window.SML?.load === 'function') {
          const comment = [
            ...shell.querySelectorAll('shreddit-comment[data-rt-ui="archive-thread-comment"]')
          ].find(
            (node) =>
              /^t1_[a-z0-9]{1,10}$/.test(node.id) &&
              node.getAttribute('thingid') === node.id &&
              node.getAttribute('postid') === 't3_' + input.postId
          );
          if (comment) {
            const url = new URL('/svc/shreddit/comment/' + comment.id, location.origin);
            url.searchParams.set('depth', '0');
            url.searchParams.set('subredditName', match[1]);
            const response = await fetch(url.href, {
              method: 'GET',
              credentials: 'include',
              redirect: 'error',
              headers: { Accept: 'text/vnd.reddit.partial+html' },
              signal: controller.signal
            });
            if (!response.ok) throw Error('Reddit comment components could not be loaded.');
            const doc = parseHtml(await boundedText(response));
            if (!current() || !comment.isConnected || !shell.contains(comment))
              throw Error('Page changed. Try again.');
            const loaders = [...doc.querySelectorAll('faceplate-loader')]
              .filter((node) => /^Comment\$1_[A-Za-z0-9_-]+$/.test(node.getAttribute('name') || ''))
              .map(nativeModuleSpec)
              .filter(Boolean) as NativeModuleSpec[];
            if (!loaders.length) throw Error('Reddit comment components are unavailable on this page.');
            await Promise.all(
              loaders.map((spec: NativeModuleSpec) => window.SML!.load!(spec.chunks, spec.prefix, 'auto'))
            );
          }
        }
        if (!current()) throw Error('Page changed. Try again.');
        if (required.some((name) => !customElements.get(name)))
          throw Error('Reddit comment components are unavailable on this page.');
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(Error('Reddit comment components timed out.'));
        }, 10000);
        abort = () => {
          controller.abort();
          reject(Error('Page changed. Try again.'));
        };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      })
    ]);
    return { loaded: true };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort!);
  }
}

export function refreshArchiveThread(input: PostRequest) {
  const match = location.pathname.match(/^\/r\/([A-Za-z0-9_]{2,21})\/comments\/([a-z0-9]{1,10})(?:\/|$)/i),
    shell = document.querySelector<HTMLElement>('[data-rt-ui="archive-subreddit"]');
  if (
    !match ||
    !shell ||
    shell.dataset.rtSubreddit?.toLowerCase() !== match[1].toLowerCase() ||
    input.postId !== match[2].toLowerCase()
  )
    throw Error('Open the matching archived thread.');
  const selector = 'shreddit-comment[data-rt-ui="archive-thread-comment"]';
  let nodes: Iterable<ArchiveCommentElement>;
  if (input.ids === undefined) nodes = shell.querySelectorAll<ArchiveCommentElement>(selector);
  else {
    if (
      !Array.isArray(input.ids) ||
      input.ids.length > 100 ||
      input.ids.some((id) => typeof id !== 'string' || !/^t1_[a-z0-9]{1,32}$/i.test(id))
    )
      throw Error('Invalid comment IDs.');
    nodes = input.ids
      .map((id) => document.getElementById(id))
      .filter((node) => node?.matches(selector) && shell.contains(node)) as ArchiveCommentElement[];
  }
  for (const node of nodes)
    if (node.getAttribute('postid') === 't3_' + input.postId && typeof node.updateChildren === 'function')
      node.updateChildren();
  return { refreshed: true };
}
