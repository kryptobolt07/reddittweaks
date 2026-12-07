import type { ElementFor } from '../subreddit-archive-types';

export function adoptCss(doc: Document, id: string, cssText: string) {
  if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
  let el = doc?.querySelector?.(`style[data-rt-sheet="${id}"]`);
  if (!cssText) {
    el?.remove();
    return null;
  }
  if (!el && doc?.createElement) {
    el = doc.createElement('style');
    el.setAttribute('data-rt-sheet', id);
    (doc.head || doc.documentElement)?.append(el);
  }
  if (el) el.textContent = cssText;
  return el || null;
}
// Reddit's custom elements set attributes in their constructors, which createElement rejects once they are
// defined; clone an inert, attribute-free prototype so the destination document upgrades it on insertion.
export const customPrototypes = new Map<string, Element>();
export const make = <T extends string>(
  tag: T,
  cls?: string,
  text?: string | number | null
): ElementFor<T> => {
  let el: HTMLElement;
  if (tag.includes('-')) {
    let prototype = customPrototypes.get(tag);
    if (!prototype) {
      if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
      prototype = globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!;
      customPrototypes.set(tag, prototype);
    }
    el = document.adoptNode(prototype.cloneNode(false)) as HTMLElement;
  } else el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null && text !== '') el.textContent = text as string;
  return el as ElementFor<T>;
};
export const glyph = (kind?: string) =>
  globalThis.RTPostDiscovery?.glyph?.(kind!) || document.createElementNS('http://www.w3.org/2000/svg', 'svg');
export const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
export const compact = (n: number) =>
  new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
// Reddit's narrow relative time ("8y ago"), as its search units show it.
export function ago(seconds: number, now = Date.now()) {
  const s = Math.max(0, Math.floor(now / 1000 - seconds));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  if (d < 30) return d + 'd ago';
  if (d < 365) return Math.min(11, Math.max(1, Math.floor(d / 30))) + 'mo ago';
  return Math.floor(d / 365) + 'y ago';
}
export const srOnly = (text: string) => make('faceplate-screen-reader-content', '', text);
export function setParams(changes: Record<string, string | null | undefined>) {
  const url = new URL(location.href);
  for (const [name, value] of Object.entries(changes)) {
    if (value == null || value === '') url.searchParams.delete(name);
    else url.searchParams.set(name, value);
  }
  // Reddit's router reloads the page on a replaceState to the unchanged address.
  const next = url.pathname + url.search + url.hash;
  if (next === location.pathname + location.search + location.hash) return;
  try {
    history.replaceState(history.state, '', next);
  } catch {}
}
export function changedMatches(
  records: readonly MutationRecord[] | undefined,
  selector: string,
  scope: ParentNode & Node = document
): Iterable<HTMLElement> {
  if (!records) return scope.querySelectorAll<HTMLElement>(selector);
  const matches = new Set<HTMLElement>();
  for (const record of records) {
    const target = (record.target as Element).closest?.<HTMLElement>(selector);
    if (target && scope.contains(target)) matches.add(target);
    for (const node of record.addedNodes) {
      if (node.nodeType !== 1 || !scope.contains(node) || (node as Element).closest('[data-rt-ui]')) continue;
      if ((node as Element).matches(selector)) matches.add(node as HTMLElement);
      for (const match of (node as Element).querySelectorAll<HTMLElement>(selector)) matches.add(match);
    }
  }
  return matches;
}
