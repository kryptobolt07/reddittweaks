import type { ChatRecord } from './types';

// Parse once, then rebuild allowed icon geometry only: no scripts, events, references or URL paints.
type SvgPart = [string, [string, string][]];
const safeSvgParts = new Map<string, SvgPart[]>();
function appendSvgParts(target: Element, markup: unknown) {
  if (typeof markup !== 'string' || markup.length > 20000) return;
  let parts = safeSvgParts.get(markup);
  if (!parts) {
    const parsed = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg">' + markup + '</svg>',
      'image/svg+xml'
    );
    if (parsed.querySelector('parsererror')) return;
    const shapes = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']),
      numbers = new Set([
        'x',
        'y',
        'x1',
        'x2',
        'y1',
        'y2',
        'cx',
        'cy',
        'r',
        'rx',
        'ry',
        'width',
        'height',
        'stroke-width',
        'opacity'
      ]);
    parts = [];
    for (const source of parsed.documentElement.children) {
      if (!shapes.has(source.localName)) continue;
      const attrs: [string, string][] = [];
      for (const { name, value } of source.attributes) {
        const safe =
          name === 'd'
            ? /^[MmZzLlHhVvCcSsQqTtAaEe0-9.,+\-\s]+$/.test(value)
            : name === 'points'
              ? /^[0-9eE.,+\-\s]+$/.test(value)
              : numbers.has(name)
                ? /^[+\-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+\-]?\d+)?$/.test(value)
                : ['fill', 'stroke'].includes(name)
                  ? /^(?:none|currentColor|#[0-9a-f]{3,8})$/i.test(value)
                  : ['fill-rule', 'clip-rule'].includes(name)
                    ? /^(?:nonzero|evenodd)$/.test(value)
                    : name === 'stroke-linecap'
                      ? /^(?:butt|round|square)$/.test(value)
                      : name === 'stroke-linejoin'
                        ? /^(?:miter|round|bevel)$/.test(value)
                        : false;
        if (safe) attrs.push([name, value]);
      }
      parts.push([source.localName, attrs]);
    }
    if (safeSvgParts.size >= 64) safeSvgParts.delete(safeSvgParts.keys().next().value!);
    safeSvgParts.set(markup, parts);
  }
  for (const [tag, attrs] of parts) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of attrs) node.setAttribute(name, value);
    target.append(node);
  }
}
export const C = () => globalThis.RCSCore!;
export const INITIAL_MESSAGE_PAGE = 50,
  NEXT_MESSAGE_PAGE = 100,
  SAVED_READ_LIMIT = 500;
type MakeTag<K extends string> = K extends keyof HTMLElementTagNameMap
  ? HTMLElementTagNameMap[K]
  : HTMLElement;
export const make = <K extends string>(tag: K, cls?: string, text?: string): MakeTag<K> => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element as MakeTag<K>;
};
// Radius sqrt(8² + 4²) keeps the refresh arc centered at (12,12).
export const paths: Record<string, string> = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  filter: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="3"/><path d="M8 3v4M16 3v4M4 11h16"/>',
  sort: '<path d="M7 4v16m-3-3 3 3 3-3M14 6h6M14 11h4M14 16h2"/>',
  refresh: '<path d="M20 8a8.9443 8.9443 0 1 0 0 8M20 3v5h-5"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  group:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m2-13a3 3 0 0 1 0 6m1 2a5 5 0 0 1 3 5"/>',
  unavailable: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 12-7m1 3 5 5m0-5-5 5"/>',
  history: '<path d="M4 5v5h5M4 10a8 8 0 1 1 1 7M12 7v5l3 2"/>'
};
export const messageTypes: [string, string, string][] = [
  ['image', 'Images', 'image'],
  ['gif', 'GIFs', 'image'],
  ['link', 'Links', 'link']
];
export const searchOperators: [string, string, string][] = [
  ['from', 'From a person', 'user'],
  ['has', 'Contains attachments or links', 'file'],
  ['before', 'Before a date', 'calendar'],
  ['after', 'On or after a date', 'calendar']
];
export const booleanOperators = [
  { token: 'AND', label: 'Match both sides', insert: 'AND ', example: 'cats AND dogs' },
  { token: 'OR', label: 'Match either side', insert: 'OR ', example: 'cats OR dogs' },
  { token: 'NOT', label: 'Exclude a word or group', insert: 'NOT ', example: 'cats NOT birds' },
  { token: '( )', label: 'Group alternatives', insert: '(', example: '(cats OR dogs) NOT birds' },
  { token: '"phrase"', label: 'Match words in order', insert: '"', example: '"iced latte"' },
  { token: '-exclude', label: 'Exclude a word or phrase', insert: '-', example: 'coffee -"iced latte"' }
];
export function svg(name: string) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('width', '18');
  el.setAttribute('height', '18');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '1.8');
  el.setAttribute('stroke-linecap', 'round');
  el.setAttribute('stroke-linejoin', 'round');
  el.setAttribute('aria-hidden', 'true');
  appendSvgParts(el, paths[name] || paths.search);
  return el;
}
// Deleted, banned and merely unavailable accounts share one marker: icon, name and wording come from the directory model.
export function accountMarker(state: unknown, historical = false): RCSDirectoryMarker {
  const model = globalThis.RCSDirectoryModel?.accountMarker?.(state, historical);
  return (
    model || {
      kind: 'unavailable',
      label: 'Unavailable account',
      path: paths.unavailable,
      title: 'Unavailable account' + (historical ? ' · Retained username' : ''),
      detail:
        'Unavailable account · Deleted or suspended. Does not mean blocked.' +
        (historical ? ' · Retained username' : '')
    }
  );
}
export function markerIcon(marker: { path: string }) {
  const el = svg('unavailable');
  el.replaceChildren();
  appendSvgParts(el, marker.path);
  return el;
}
export function filterShape(kind: string, value: string) {
  if (kind === 'has') return messageTypes.find(([type]) => type === value)?.[2] || 'file';
  if (['date', 'before', 'after'].includes(kind)) return 'calendar';
  if (kind === 'chatType') return value === 'groups' ? 'group' : 'user';
  if (kind === 'status')
    return { unread: 'unread', requests: 'request', unavailable: 'unavailable' }[value] || 'filter';
  if (kind === 'sort')
    return (
      { oldest: 'history', relevant: 'search', alphabetical: 'alphabetical', unread: 'unread' }[value] ||
      'sort'
    );
  return kind === 'from' ? 'user' : 'filter';
}
export function appliedGlyph(shape: string) {
  const glyph = svg(shape);
  glyph.classList.add('sender-chip-icon', 'applied-filter-icon');
  return glyph;
}
export function blockOutsideMenuActivation(
  isOpen: () => boolean,
  isInside: (path: EventTarget[]) => boolean,
  onDismiss: () => void
) {
  let outsidePointer: { x: number; y: number; at: number } | null = null;
  const pointer = (event: PointerEvent) => {
    outsidePointer = null;
    const path = event.composedPath();
    if (!isOpen() || isInside(path)) return;
    outsidePointer = { x: event.clientX, y: event.clientY, at: Date.now() };
    event.preventDefault();
    event.stopImmediatePropagation();
    onDismiss();
  };
  const click = (event: MouseEvent) => {
    const pending = outsidePointer;
    if (!pending) return;
    outsidePointer = null;
    if (
      event.detail === 0 ||
      Date.now() - pending.at > 900 ||
      Math.abs(event.clientX - pending.x) > 3 ||
      Math.abs(event.clientY - pending.y) > 3
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('click', click, true);
  return () => {
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('click', click, true);
    outsidePointer = null;
  };
}
export function button(
  label: string,
  cls: string,
  action: ((event: MouseEvent) => void) | null,
  name?: string
) {
  const el = make('button', cls, label);
  el.type = 'button';
  if (name) el.prepend(svg(name));
  el.addEventListener('click', action!);
  return el;
}
export function icon(label: string, name: string, action: ((event: MouseEvent) => void) | null) {
  const el = button('', 'icon-button', action, name);
  el.title = label;
  el.setAttribute('aria-label', label);
  return el;
}
export function refreshButton(label: string, action: ((event: MouseEvent) => void) | null) {
  const el = icon(label, 'refresh', action),
    motion = make('span', 'refresh-motion');
  el.classList.add('rcs-refresh');
  motion.append(el.firstChild!);
  el.append(motion);
  return el;
}
export function loadingSkeleton() {
  const list = make('div', 'skeleton-list');
  list.setAttribute('aria-label', 'Loading search results');
  list.setAttribute('role', 'status');
  const native =
    Boolean(globalThis.customElements?.get('faceplate-shimmer')) &&
    !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const shimmer = (cls: string) => {
    const el = make(
      native ? 'faceplate-shimmer' : 'span',
      cls + ' skeleton-shimmer' + (native ? '' : ' skeleton-fallback')
    );
    el.setAttribute('aria-hidden', 'true');
    if (native) el.setAttribute('shape', 'pill');
    return el;
  };
  for (let i = 0; i < 7; i++) {
    const row = make('div', 'skeleton-row'),
      copy = make('span', 'skeleton-copy');
    copy.append(shimmer('skeleton-title'), shimmer('skeleton-preview'));
    row.append(shimmer('skeleton-avatar'), copy);
    list.append(row);
  }
  return list;
}
export function loadingMoreFooter(label: string) {
  const box = make('div', 'loading-more-footer');
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  const head = make('div', 'loading-more-label'),
    spin = make('span', 'loading-more-spinner'),
    text = make('span', 'loading-more-text', label);
  spin.setAttribute('aria-hidden', 'true');
  head.append(spin, text);
  box.append(head);
  const native =
    Boolean(globalThis.customElements?.get('faceplate-shimmer')) &&
    !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const shimmer = (cls: string) => {
    const el = make(
      native ? 'faceplate-shimmer' : 'span',
      cls + ' skeleton-shimmer' + (native ? '' : ' skeleton-fallback')
    );
    el.setAttribute('aria-hidden', 'true');
    if (native) el.setAttribute('shape', 'pill');
    return el;
  };
  for (let i = 0; i < 2; i++) {
    const row = make('div', 'skeleton-row skeleton-row-more'),
      copy = make('span', 'skeleton-copy'),
      top = make('span', 'skeleton-head');
    top.append(shimmer('skeleton-title'), shimmer('skeleton-time'));
    copy.append(top, shimmer('skeleton-preview'));
    row.append(shimmer('skeleton-avatar'), copy);
    box.append(row);
  }
  return box;
}
export const aborted = Symbol('superseded search'),
  changedSnapshot = Symbol('changed search snapshot');
export const savedHitKey = (record: RCSMessageRecord | null | undefined) =>
  record && record.roomId + '\0' + record.id;
export const timestamp = (record: { timestamp?: number | string | null } | null | undefined) =>
  typeof record?.timestamp === 'number' ? record.timestamp : Date.parse(record?.timestamp || '') || 0;
export const parseSeqNum = (value: unknown) => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !value) return null;
  const end = value.split('.').at(-1);
  const num = Number(end?.replace(/^[a-z]/i, ''));
  return end && Number.isSafeInteger(num) && num >= 0 ? num : null;
};
export const previewBodyText = (summary: RCSMessageRecord) => {
  const text = (summary.text || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (summary.attachmentType === 'video' && text === 'Video') return 'Sent a video';
  if (summary.attachmentType === 'audio' && text === 'Audio') return 'Sent an audio message';
  if (summary.attachmentType === 'file' && text === 'File') return 'Sent a file';
  if (summary.attachmentType === 'image' && text === 'Sticker') return 'Sent a sticker';
  if (summary.attachmentType === 'image' && text === 'Image')
    return summary.attachmentMime === 'image/gif' ? 'Sent a GIF' : 'Sent an image';
  return text;
};
export const direct = (record: ChatRecord) => ['direct', 'reddit_titled_direct'].includes(record.type!);
export const request = (record: ChatRecord) =>
  record.membership === 'invite' ||
  /request|invite|pending/i.test(record.status || '') ||
  record.type === 'request';
export const unread = (record: ChatRecord) =>
  record.unread === true || record.isUnread === true || Number(record.unreadCount) > 0;
export const self = (record: RCSMessageRecord) => record.authorSelf === true || record.author === 'You';
