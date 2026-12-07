/* Search-empty and control rendering. */

import { env } from './env';
import { boundedText } from './listings';
import { controlReads, emptySearchReads, pageKey, parseHtml, route } from './page-reads';
import type { FaceplatePartial, PostRequest } from './types';

export const emptySearchSelector = '[data-testid="search-error-message"]';

export async function renderSearchEmpty(input: PostRequest, signal: AbortSignal) {
  const context = route(),
    path = pageKey(),
    target =
      typeof input.target === 'string' && /^rt-search-empty-[a-z0-9-]{1,60}$/i.test(input.target)
        ? document.getElementById(input.target)
        : null;
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !/\/search\/?$/.test(location.pathname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase() ||
    target?.dataset.rtUi !== 'search-empty' ||
    !target.closest('main')
  )
    throw Error('Open the matching profile search.');
  if (typeof customElements.get('faceplate-partial')?.prototype?._renderContent !== 'function')
    return { deferred: true, retryAfterMs: 250 };
  const app = document.querySelector('shreddit-app'),
    now = Date.now(),
    key = context.username.toLowerCase();
  for (const [k, v] of emptySearchReads) if (v.app !== app || v.expires <= now) emptySearchReads.delete(k);
  // Reddit's no-results view is [data-testid="search-error-message"] inside a telemetry wrapper; only the view itself is reused.
  let root = [...document.querySelectorAll(emptySearchSelector)]
      .find((node) => !node.closest('[data-rt-ui]'))
      ?.cloneNode(true) as HTMLElement | null | undefined,
    cached = emptySearchReads.get(key);
  if (!root && cached) root = parseHtml(cached.html).body.firstElementChild as HTMLElement | null;
  if (!root) {
    if (now < env.cooldown || env.active >= 2)
      return { deferred: true, retryAfterMs: Math.max(250, now < env.cooldown ? env.cooldown - now : 250) };
    const url = new URL('/user/' + encodeURIComponent(context.username) + '/search/', location.origin);
    url.searchParams.set('q', '"rt-empty-' + crypto.randomUUID() + '"');
    url.searchParams.set('type', 'posts');
    url.searchParams.set('t', 'hour');
    env.active++;
    try {
      const response = await fetch(url.href, {
        credentials: 'include',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'text/html' },
        signal
      });
      if (!response.ok)
        throw Error('Reddit could not load its empty search view (HTTP ' + response.status + ').');
      const doc = parseHtml(await boundedText(response, 6000000));
      root = doc.querySelector<HTMLElement>(emptySearchSelector);
      if (!root) throw Error('Reddit returned no native empty search view.');
      if (emptySearchReads.size >= 4) emptySearchReads.delete(emptySearchReads.keys().next().value!);
      emptySearchReads.set(key, { html: root.outerHTML, app, expires: now + 300000 });
    } finally {
      env.active--;
    }
  }
  if (signal?.aborted || pageKey() !== path || document.getElementById(input.target) !== target)
    throw Error('Page changed. Try again.');
  root.removeAttribute('id');
  root.removeAttribute('hidden');
  root.removeAttribute('data-rt-search-hidden');
  root.classList.remove('hidden');
  if (root.style.display === 'none') root.style.removeProperty('display');
  const template = document.createElement('template');
  template.innerHTML =
    '<faceplate-partial loading="programmatic" render-mode="contents" style="display:contents"></faceplate-partial>';
  const partial = template.content.firstElementChild as FaceplatePartial;
  target.replaceChildren(partial);
  partial._renderContent(root.outerHTML);
  return { rendered: true };
}

export async function renderControls(input: PostRequest, signal: AbortSignal) {
  const context = route(),
    path = pageKey(),
    target =
      typeof input.target === 'string' && /^rt-controls-[a-z0-9-]{1,60}$/i.test(input.target)
        ? document.getElementById(input.target)
        : null;
  if (
    location.protocol !== 'https:' ||
    !['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(location.hostname) ||
    !context?.username ||
    !env.M.validateUsername(input.username) ||
    context.username.toLowerCase() !== input.username.toLowerCase() ||
    target?.dataset.rtUi !== 'profile-controls' ||
    !target.closest('main')
  )
    throw Error('Open the matching public profile.');
  if (typeof customElements.get('faceplate-partial')?.prototype?._renderContent !== 'function')
    return { deferred: true, retryAfterMs: 250 };
  const params = new URLSearchParams(location.search),
    sort = /\/search\/?$/.test(location.pathname) ? 'new' : params.get('sort') || 'new',
    range = params.get('t') || 'all',
    view = params.get('feedViewType') || 'cardView';
  if (
    !['new', 'hot', 'top'].includes(sort) ||
    !['hour', 'day', 'week', 'month', 'year', 'all'].includes(range) ||
    !['cardView', 'compactView'].includes(view)
  )
    throw Error('Unsupported native feed controls.');
  const now = Date.now(),
    app = document.querySelector('shreddit-app'),
    key = [sort, range, view].join(':');
  for (const [k, v] of controlReads) if (v.app !== app || v.expires <= now) controlReads.delete(k);
  let cached = controlReads.get(key);
  if (!cached) {
    if (now < env.cooldown || env.active >= 2)
      return { deferred: true, retryAfterMs: Math.max(250, now < env.cooldown ? env.cooldown - now : 250) };
    // A fixed public profile supplies Reddit's native profile controls even
    // when the viewed account has no native feed. Never import its activity.
    const url = new URL('/user/reddit/submitted/', location.origin);
    url.searchParams.set('sort', sort);
    if (sort === 'top') url.searchParams.set('t', range);
    url.searchParams.set('feedViewType', view);
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 10000);
    env.active++;
    const promise = (async () => {
      const response = await fetch(url.href, {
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
        throw Error('Reddit feed controls are rate limited.');
      }
      if (!response.ok) throw Error('Reddit feed controls could not be loaded.');
      const doc = parseHtml(await boundedText(response)),
        button = doc.querySelector('button[aria-label="Feed options"]'),
        dropdown = button?.closest('rpl-dropdown'),
        root = button?.closest('shreddit-layout-event-setter') || dropdown;
      if (!dropdown?.querySelector('.main-menu-container') || !root)
        throw Error('Reddit returned no native profile controls.');
      for (const node of root.querySelectorAll('script,ac-track,input,form')) node.remove();
      return root.outerHTML;
    })().finally(() => {
      clearTimeout(timer);
      env.active--;
    });
    cached = { app, expires: now + 30000, promise };
    if (controlReads.size >= 4) controlReads.delete(controlReads.keys().next().value!);
    controlReads.set(key, cached);
    promise.catch(() => {
      if (controlReads.get(key) === cached) controlReads.delete(key);
    });
  }
  const doc = parseHtml(await cached.promise),
    root = doc.body.firstElementChild!;
  if (
    signal?.aborted ||
    path !== pageKey() ||
    !target.isConnected ||
    document.getElementById(input.target) !== target
  )
    throw Error('Page changed. Try again.');
  for (const row of root.querySelectorAll('rpl-menu-item[href]')) {
    const old = new URL(row.getAttribute('href')!, location.origin);
    if (old.origin !== location.origin || old.pathname !== '/user/reddit/submitted/')
      throw Error('Unexpected native control destination.');
    const next = new URL(path, location.origin);
    if (/\/search\/?$/.test(location.pathname)) next.search = location.search;
    for (const name of ['sort', 't', 'feedViewType'])
      if (old.searchParams.has(name)) next.searchParams.set(name, old.searchParams.get(name)!);
    if (old.searchParams.has('sort') && old.searchParams.get('sort') !== 'top') next.searchParams.delete('t');
    row.setAttribute('href', next.pathname + next.search);
  }
  if (/\/comments\/?$/.test(location.pathname)) {
    // The Comments tab gets the same Sort & filter trigger and menu Reddit renders
    // on Posts. Only the View section is dropped, because the Comments tab has
    // no Card/Compact choice (unless Reddit shows its own layout control here).
    if (!root.querySelector('button[aria-label="Feed options"]'))
      throw Error('Reddit returned no native feed trigger.');
    const nativeView = [
      ...document.querySelectorAll(
        'main [aria-label="View"],main [data-testid="feed-view-toggle"],main shreddit-layout-switcher'
      )
    ].some((node) => !node.closest('shreddit-feed,[data-rt-ui]'));
    const menu = root.querySelector('.main-menu-container');
    if (menu && !nativeView) {
      let drop = false;
      for (const node of [...menu.children]) {
        if (node.tagName === 'DIV') {
          drop = node.textContent!.trim().toLowerCase() === 'view';
          if (drop) node.remove();
        } else if (drop && node.matches('rpl-menu-item')) node.remove();
      }
    }
  }
  const partial = document.createElement('faceplate-partial') as FaceplatePartial;
  partial.loading = 'programmatic';
  partial.renderMode = 'contents';
  partial.style.display = 'contents';
  target.replaceChildren(partial);
  partial._renderContent(root.outerHTML);
  return { rendered: true };
}
