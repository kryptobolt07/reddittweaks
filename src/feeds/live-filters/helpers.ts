export const hidden = 'data-rt-community-filtered';
import type { FlairMap, FlairPaint, SortChoice, Timer } from './types';
import { fold, scopePath } from '../feed-routes';
import { flairName } from '../feed-url-filters';
import { env } from './env';
import type { FeedScope } from '../feed-routes';
export const releasedAttr = 'data-rt-community-released';
export const paused = 'data-rt-community-paused';
export const restoring = 'data-rt-community-restoring';
export const returnInputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
export const resultsSelector = '[data-testid="search-sdui-post"],[data-testid="search-sdui-comment"]';
export const feedCards = 'shreddit-post,shreddit-ad-post';
export const feedUnits = feedCards + ',article';
export const feedBatches = 'faceplate-batch,faceplate-partial';
export const feedPagerSelector = 'faceplate-partial[slot="load-after"]';
export function* scopedElements(
  scope: ParentNode,
  selector: string,
  roots?: Iterable<Element> | null
): Generator<Element> {
  if (!roots) {
    yield* scope.querySelectorAll(selector);
    return;
  }
  for (const root of roots) {
    if (root.matches(selector)) yield root;
    yield* root.querySelectorAll(selector);
  }
}
export const flairKey = 'rt-community-flairs-v1';
export const searchSorts = [
  ['relevance', 'Relevance', 'search'],
  ['new', 'New', 'new'],
  ['top', 'Top', 'top'],
  ['hot', 'Hot', 'hot'],
  ['comments', 'Most comments', 'comment']
];
export const searchDates = [
  ['all', 'All time'],
  ['hour', 'Past hour'],
  ['day', 'Past 24 hours'],
  ['week', 'Past week'],
  ['month', 'Past month'],
  ['year', 'Past year']
];
// Reddit only renders these native links once Top is active. Use its measured
// feed periods with the native Top destination before the first navigation.
export const topPeriods = [
  ['hour', 'Now'],
  ['day', 'Today'],
  ['week', 'This Week'],
  ['month', 'This Month'],
  ['year', 'This Year'],
  ['all', 'All Time']
];
export const mediaTypes = new Map([
  ['image', 'Photos'],
  ['video', 'Videos'],
  ['gif', 'GIFs'],
  ['gallery', 'Galleries']
]);
export const mediaUnits = 'search-media-feed search-telemetry-tracker[view-events="search/view/post"]';
export const nonPostModules =
  'shreddit-ad-post,in-feed-community-recommendations,[data-feed-element-id*="community_recommendation"]';
export const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
export const nativeFeedSort = 'shreddit-sort-dropdown:not([hidden]),shreddit-layout-switcher:not([hidden])';
export const sortReplaced = 'data-rt-community-sort-replaced';
export const sortBoot = 'data-rt-community-sort-boot';
export const sortNative = 'data-rt-community-sort-native';
export const nsfwGlyph = 'nsfw-fill-12';
export const menuLabel = 'Sort & filter';
export const subParam = 'rt_sub',
  hideParam = 'rt_hide';
export const nativeView = 'shreddit-sort-dropdown[sort-event="layout-view-change"]';
export const viewLabels: Record<string, string> = { cardView: 'Card', compactView: 'Compact' };
// Signed out, Reddit serves its popular feed at / (reload-url /svc/shreddit/feeds/popular-feed).
export const signedOut = () => Boolean(document.querySelector('#login-button,#open-app-header-cta'));
export const shown = (node: Element | null | undefined) =>
  node?.isConnected && (typeof node.checkVisibility !== 'function' || node.checkVisibility());
export const subList = (value: string | null | undefined) =>
  [
    ...new Set(
      String(value || '')
        .split(',')
        .map((name) => name.trim().replace(/^r\//i, ''))
        .filter((name) => /^[a-z0-9_]{2,21}$/i.test(name))
    )
  ].slice(0, 20);
export const parkAfter = 12;
// Parked cards keep their whole subtree (shadow roots, menus, pictures) alive. A sparse filter on a long scroll parked
// hundreds: 337 cards held ~300k detached nodes and the tab passed 2 GB (measured in Brave 2026-12-03). Keep at most 15
// hidden posts in memory for instant small toggles; once past 15, release all hidden cards for GC and let Reddit reload
// the feed cleanly via `component-reload` when filters change or clear.
export const parkLimit = 15,
  maxReleasedCommunities = 200;
export const revealNow = 40,
  revealPerFrame = 16;
export const nextFrame = (fn: () => void): Timer =>
  (globalThis.requestAnimationFrame as typeof requestAnimationFrame | undefined)
    ? requestAnimationFrame(fn)
    : setTimeout(fn, 16);
export const cancelFrame = (id: Timer) =>
  (globalThis.cancelAnimationFrame as typeof cancelAnimationFrame | undefined)
    ? cancelAnimationFrame(id as number)
    : clearTimeout(id);
export const feedSortIcons: Record<string, string> = {
  best: 'best',
  hot: 'hot',
  new: 'new',
  top: 'top',
  rising: 'top',
  controversial: 'sort'
};
// Reddit shows the selected sort with the filled variant of its icon.
export const sortGlyph = (choice: Pick<SortChoice, 'selected' | 'icon'>, size: number) =>
  (choice.selected && env.filters.svgIcon(choice.icon + '-fill', size)) ||
  env.filters.svgIcon(choice.icon, size)!;
export const nativeSearchSort =
  'search-sort-dropdown-menu:not([hidden]),shreddit-sort-dropdown:not([hidden]),filter-drawer[id*="sort"]:not([hidden]),[data-testid="search-sort"]';
export const nativeSearchTime =
  'search-time-dropdown-menu:not([hidden]),shreddit-time-dropdown:not([hidden]),filter-drawer[id*="time"]:not([hidden]),[data-testid="search-time"]';

export const postId = (path: string) =>
  /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/|$)/i.exec(path)?.[1].toLowerCase();
export const historyEntry = () => window.navigation?.currentEntry?.key || location.href;

export function spinnerIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': 'load',
    class: 'rt-community-spinner'
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute(
    'd',
    'M18.1 10.9h-3a.9.9 0 010-1.8h3a.9.9 0 010 1.8ZM5.8 10a.9.9 0 00-.9-.9h-3a.9.9 0 000 1.8h3a.9.9 0 00.9-.9Zm5.1 8.1v-3a.9.9 0 00-1.8 0v3a.9.9 0 001.8 0Zm0-13.2v-3a.9.9 0 00-1.8 0v3a.9.9 0 001.8 0Zm5.464-1.264a.9.9 0 00-1.273 0L12.97 5.757a.901.901 0 001.273 1.273l2.121-2.121a.901.901 0 000-1.273ZM7.03 12.97a.9.9 0 00-1.273 0l-2.121 2.121a.901.901 0 001.273 1.273l2.121-2.121a.901.901 0 000-1.273Zm9.334 2.121-2.121-2.121a.9.9 0 00-1.273 1.273l2.121 2.121a.9.9 0 001.273-1.273ZM7.03 5.758 4.909 3.637A.9.9 0 003.636 4.91l2.121 2.121A.9.9 0 007.03 5.758Z'
  );
  svg.append(path);
  return svg;
}

export const archiveRootAttrs = [
  'data-rt-subreddit-archive',
  'data-rt-subreddit-archive-search',
  'data-rt-visual-active'
];
export const archiveSelectors =
  '[data-rt-ui="archive-subreddit"],[data-rt-ui="archive-search"],[data-rt-ui="visual-search"]';
export const isArchiveActive = () =>
  Boolean(
    archiveRootAttrs.some((attr) => document.documentElement?.hasAttribute(attr)) ||
      document.querySelector(archiveSelectors)
  );
export const isArchiveNode = (node: Node | null | undefined) =>
  node?.nodeType === 1 &&
  ((node as Element).matches(archiveSelectors) ||
    Boolean((node as Element).querySelector?.(archiveSelectors)));

export const flairTones = ['text-global-white', 'text-global-black', 'text-secondary'];
export const flairImages = new Set([
  'emoji.redditmedia.com',
  'styles.redditmedia.com',
  'i.redd.it',
  'preview.redd.it'
]);
export function flairImage(value: string | null | undefined) {
  try {
    const url = new URL(value!, location.href);
    if (url.protocol === 'https:' && flairImages.has(url.hostname) && !url.username && !url.password)
      return url.href;
  } catch {}
  return '';
}

export function flairPaint(content: Element | null | undefined): FlairPaint | null {
  if (!content) return null;
  const pill = (content.matches('.flair-content') ? content.parentElement : content) as HTMLElement;
  const parts: FlairPaint['parts'] = [];
  const read = (node: Node): void => {
    if (parts.length >= 16) return;
    if (node.nodeType === Node.TEXT_NODE && node.textContent) parts.push(node.textContent.slice(0, 100));
    else if (node.nodeName === 'IMG') {
      const image = flairImage((node as Element).getAttribute('src'));
      if (image) parts.push({ image, alt: ((node as Element).getAttribute('alt') || '').slice(0, 100) });
    } else if (node.nodeType === Node.ELEMENT_NODE && !(node as Element).matches('script,style,template'))
      for (const child of node.childNodes) read(child);
  };
  read(content);
  const { backgroundColor: background, color } = pill.style;
  const tone = flairTones.find((name) => pill.classList.contains(name)) || '';
  const border = pill.classList.contains('border-neutral-border-weak');
  return background || color || tone || border || parts.some((part) => typeof part === 'object')
    ? { background, color, tone, border, parts }
    : null;
}

export function flairPill(label: string, paint: FlairPaint) {
  const pill = make(
    'span',
    'rt-community-flair-pill bg-tone-4 inline-block max-w-full text-12 font-normal box-border px-[6px] rounded-5 leading-4'
  );
  pill.setAttribute('aria-hidden', 'true');
  pill.title = label;
  pill.classList.add(flairTones.includes(paint.tone) ? paint.tone : 'text-secondary');
  if (paint.border) pill.classList.add('border-solid', 'border-sm', 'border-neutral-border-weak');
  pill.style.backgroundColor = paint.background || '';
  pill.style.color = paint.color || '';
  const content = make('span', 'flair-content');
  content.dir = 'auto';
  for (const part of Array.isArray(paint.parts) ? paint.parts.slice(0, 16) : []) {
    if (typeof part === 'string') {
      content.append(part.slice(0, 100));
      continue;
    }
    const src = flairImage(part?.image);
    if (!src) continue;
    const image = make('img', 'flair-image');
    image.src = src;
    image.alt = String(part.alt || '').slice(0, 100);
    content.append(image);
  }
  if (!content.textContent!.trim() && !content.childElementCount) content.textContent = label;
  pill.append(content);
  return pill;
}

export function navigate(url: URL): void {
  const link = document.createElement('a');
  link.href = url.href;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  name?: string,
  text?: string
): HTMLElementTagNameMap[K];
export function make(tag: string, name?: string, text?: string): HTMLElement;
export function make(tag: string, name?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (text) node.textContent = text;
  return node;
}

export function scopedField(event: Event, scope: FeedScope): HTMLInputElement | HTMLTextAreaElement | null {
  // The composed path holds elements, plus the document and window, which lack matches().
  const path = event.composedPath() as Element[];
  const input = path[0];
  const host = path.find((node) => node.matches?.('reddit-search-large,reddit-search-small'));
  const field = path.find((node) => node.matches?.('faceplate-search-input[name="q"]'));
  const form = path.find((node) => node.matches?.('form'));
  const chips =
    '.scoped-search-pill,rpl-input-chip[slot="chips"],#search-input-remove-filter,#search-input-chip';
  if (
    !input?.matches?.('input[name="q"],textarea[name="q"]') ||
    !host ||
    !form ||
    !(field?.querySelector(chips) || form.querySelector(chips))
  )
    return null;
  try {
    const value = JSON.parse(host.getAttribute('scope')!) as {
      path?: string;
      type?: string;
      name?: string;
    } | null;
    const pathMatches = fold(value?.path).replace(/\/$/, '') === fold(scopePath(scope)).replace(/\/$/, '');
    if (
      pathMatches &&
      (scope.owner
        ? value?.type === 'custom_feed'
        : value?.type === 'community' && fold(value.name) === fold(scope.name))
    )
      return input as HTMLInputElement | HTMLTextAreaElement;
  } catch {}
  return null;
}

type StoredFlairs = Array<[string, Array<[string, FlairPaint | null] | string>]>;
export function loadFlairs(): FlairMap {
  try {
    const values = JSON.parse(sessionStorage.getItem(flairKey) || '[]') as StoredFlairs;
    return new Map(
      values
        .filter((entry) => Array.isArray(entry) && Array.isArray(entry[1]))
        .slice(-8)
        .map(([name, entries]): [string, Map<string, FlairPaint | null>] => [
          name,
          new Map(
            entries
              .slice(0, 40)
              .map((entry): [string, FlairPaint | null] => (Array.isArray(entry) ? entry : [entry, null]))
              .filter(([label]) => typeof label === 'string' && flairName(label))
          )
        ])
    );
  } catch {
    return new Map();
  }
}
