import type { SearchControl } from './control';
import { icons } from './constants';
import { env } from './env';
import type { ChatQueryNode, ChatRecord, ComposedNode, SvgPart, SvgPartAttributes } from './types';

// Parse once, then rebuild allowed icon geometry only: no scripts, events, references or URL paints.
export const safeSvgParts = new Map<string, SvgPart[]>();
export function appendSvgParts(target: SVGSVGElement, markup: unknown) {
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
      const attrs: SvgPartAttributes = [];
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

export function releaseSavedRoom(control: SearchControl, room = control.room) {
  if (
    [...env.controls.values()].some(
      (other) =>
        other !== control &&
        other.kind === 'messages' &&
        other.room === room &&
        other.host.isConnected &&
        !other.bar.hidden
    )
  )
    return;
  // A closed view reloads committed records. Keep rows that are still
  // waiting to be saved or available only in Reddit.
  env.index.releaseSaved(room);
}

export function sameRoomMeasurement(a: ChatRecord | undefined, b: ChatRecord | undefined) {
  return (
    a === b ||
    Boolean(
      a &&
        b &&
        a.text === b.text &&
        a.author === b.author &&
        (a.attachmentWidth ?? null) === (b.attachmentWidth ?? null) &&
        (a.attachmentHeight ?? null) === (b.attachmentHeight ?? null) &&
        (a.attachmentType ?? null) === (b.attachmentType ?? null)
    )
  );
}

export function listContext(container: HTMLElement) {
  for (
    let node: HTMLElement | null | undefined = container;
    node;
    node = node.parentElement || ((node as ComposedNode).getRootNode?.().host as HTMLElement | undefined)
  ) {
    if (node.localName === 'rs-app' || node.id === 'resizable') return node;
  }
  return document.body || document.documentElement;
}

export function clearRetainedLists() {
  for (const { control } of env.retainedLists.values()) control.destroy();
  env.retainedLists.clear();
}

// Avatars already decoded in this page (bounded). A browser-cached image reports complete as soon
// as its source is set, so the check costs no request; rows asking are already in the visible window.
export const loadedAvatars = new Set<string>();
export const rememberAvatar = (url: string) => {
  if (!url) return;
  loadedAvatars.delete(url);
  loadedAvatars.add(url);
  if (loadedAvatars.size > 300) loadedAvatars.delete(loadedAvatars.values().next().value!);
};
export const knownAvatar = (url: string) => {
  if (!url) return false;
  if (loadedAvatars.has(url)) return true;
  try {
    const probe = new Image();
    probe.referrerPolicy = 'no-referrer';
    probe.src = url;
    if (probe.complete && probe.naturalWidth > 0) {
      rememberAvatar(url);
      return true;
    }
  } catch {}
  return false;
};

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function svgIcon(name: string, attrs: Record<string, string> = {}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', 'aria-hidden': 'true', ...attrs }))
    svg.setAttribute(key, value);
  appendSvgParts(svg, icons[name] || '');
  return svg;
}

export function icon(name: string, label: string, handler: (event: MouseEvent) => void) {
  const button = node('button', 'icon');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  // Static icons only; message text is always inserted with textContent.
  button.append(svgIcon(name));
  button.addEventListener('click', handler);
  return button;
}

// People use the same expression and phrase semantics with substring completion.
export function listMatch(text: string, query: string) {
  const parsed = env.C.parseQuery(query);
  const hasField = (node: ChatQueryNode): boolean =>
    node.type === 'field' ||
    (node.type === 'not' && hasField(node.child!)) ||
    (node.children || []).some(hasField);
  return (
    !parsed.invalid &&
    !hasField(parsed.expr) &&
    env.C.matchesText(parsed, text, { shortTermsWholeWord: false })
  );
}

export function highlight(
  text: string,
  query: string,
  options: { ranges?: [number, number][]; shortTermsWholeWord?: boolean; [key: string]: unknown } = {}
) {
  const fragment = document.createDocumentFragment();
  let offset = 0;
  for (const [start, end] of options.ranges ||
    env.C.highlightRanges?.(text, query, options) ||
    env.C.ranges(text, query)) {
    fragment.append(
      document.createTextNode(text.slice(offset, start)),
      node('mark', '', text.slice(start, end))
    );
    offset = end;
  }
  fragment.append(document.createTextNode(text.slice(offset)));
  return fragment;
}
