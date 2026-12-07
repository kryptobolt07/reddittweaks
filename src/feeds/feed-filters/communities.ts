import { svgIcon } from './glyphs';

export const maxSubreddits = 8;

export const subName = (value: unknown): string =>
  String(value || '')
    .trim()
    .replace(/^\/?r\//i, '')
    .replace(/[^\w]/g, '')
    .slice(0, 40);
// Reddit's own post-type values, and archive values, reduced to ours. Unknown values map to ''.
// r/name, or u/name for a user profile feed (stored as u_name).
export const subLabel = (name: string) => (/^u_./i.test(name) ? 'u/' + String(name).slice(2) : 'r/' + name);

// ---------- community icons ----------
export const iconsApi = () => globalThis.RTCommunityIcons,
  span24 = 24;
function applyIcon(span: HTMLElement, url: string | null | undefined) {
  if (!url) return;
  const img = document.createElement('img');
  img.className = 'rt-community-img';
  img.alt = '';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.src = url;
  img.addEventListener(
    'error',
    () => {
      img.replaceWith(placeholderIcon(span.dataset.rtCommunity!, span.dataset.rtPlaceholder));
    },
    { once: true }
  );
  span.replaceChildren(img);
  span.dataset.rtIconApplied = 'true';
}
function placeholderIcon(name: string, placeholder?: string) {
  return (
    svgIcon(
      placeholder || (/^u_./i.test(name) ? 'profile-fill' : 'community-fill'),
      placeholder ? 16 : span24
    ) || document.createDocumentFragment()
  );
}
// A fixed-size round community icon: the placeholder glyph now, the real icon swapped in without moving anything.
export function communityIcon(name: string, size = span24, placeholder?: string): HTMLElement {
  const span = document.createElement('span');
  span.className = 'rt-community-icon';
  span.dataset.rtCommunity = name;
  if (placeholder) span.dataset.rtPlaceholder = placeholder;
  span.style.setProperty('--rt-icon-size', size + 'px');
  const known = iconsApi()?.peek?.(name);
  if (known) applyIcon(span, known);
  else {
    const g = placeholderIcon(name, placeholder);
    if (g.nodeType === 1) {
      const glyphSize = String(placeholder ? Math.min(size, 16) : size);
      (g as Element).setAttribute('width', glyphSize);
      (g as Element).setAttribute('height', glyphSize);
    }
    span.append(g);
  }
  return span;
}
// Fill in one community's icon, if the loader can find it.
export function loadIcon(span: HTMLElement) {
  if (span.dataset.rtIconApplied || span.dataset.rtIconRequested) return;
  span.dataset.rtIconRequested = 'true';
  const api = iconsApi();
  if (!api?.get) return;
  Promise.resolve(api.get(span.dataset.rtCommunity)).then(
    (url) => {
      if (url && span.isConnected) applyIcon(span, url);
    },
    () => {}
  );
}
// Reddit-style chip row. Re-renders only inside click handlers, never on pointer-down,
// so a real mouse click always reaches its button.
