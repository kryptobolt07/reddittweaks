import { NSFW_PATH, PATHS, POST_SEED_PREFIX, SEND_TIMEOUT_MS, SVG } from './constants';
import type { PostSeedRef, VisualRequest, VisualResponse } from './types';
import { env } from './env';

export function adoptCss(doc: Document, id: string, cssText?: string) {
  if (globalThis.RTCore?.adoptStyles) return globalThis.RTCore.adoptStyles(doc, id, cssText);
  let el = doc?.querySelector?.<HTMLStyleElement>(`style[data-rt-sheet="${id}"]`);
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

export const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string | null) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

export function icon(name: keyof typeof PATHS, size = 16) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  for (const d of PATHS[name] || []) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

// Visual search's mark: viewfinder corners around a lens, drawn with strokes so it stays crisp at 16–24 px. A video's
// frame is Copy frame's mark (Reddit's stack of cards) with that viewfinder and lens on its front card.
export const STACK =
  'M17.5 8.56V7.08c0-1.17-.7-2.17-1.7-2.63V3.5A2.5 2.5 0 0013.3 1H6.7a2.5 2.5 0 00-2.5 2.5v.95c-1 .46-1.7 1.46-1.7 2.63v1.48c-.9.59-1.5 1.6-1.5 2.76v4.38C1 17.52 2.48 19 4.3 19h11.4c1.82 0 3.3-1.48 3.3-3.3v-4.38c0-1.16-.6-2.17-1.5-2.76ZM4.3 8.02v-.94c0-.61.49-1.1 1.1-1.1h9.2c.61 0 1.1.49 1.1 1.1v.94H4.3ZM6.7 2.8h6.6c.39 0 .7.31.7.7v.68H6V3.5c0-.39.31-.7.7-.7Zm10.5 12.9c0 .83-.67 1.5-1.5 1.5H4.3c-.83 0-1.5-.67-1.5-1.5v-4.38c0-.83.67-1.5 1.5-1.5h11.4c.83 0 1.5.67 1.5 1.5v4.38Z';

export function lensIcon(size = 20, inner = 'lens') {
  const svg = document.createElementNS(SVG, 'svg');
  const frame = inner === 'frame';
  for (const [k, v] of Object.entries({
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.8',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'data-rt-icon': frame ? 'lens-frame' : 'lens'
  })) {
    svg.setAttribute(k, v);
  }
  const add = (tag: string, attrs: Record<string, string>) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
  };
  if (frame) {
    add('path', { d: STACK, fill: 'currentColor', stroke: 'none' });
    add('path', {
      d: 'M6 12.4v-.4a.8.8 0 0 1 .8-.8h.4M12.8 11.2h.4a.8.8 0 0 1 .8.8v.4M14 14.6v.4a.8.8 0 0 1-.8.8h-.4M7.2 15.8h-.4a.8.8 0 0 1-.8-.8v-.4',
      'stroke-width': '1.2'
    });
    add('circle', { cx: '10', cy: '13.5', r: '1.6', 'stroke-width': '1.5' });
  } else {
    add('path', {
      d: 'M2.9 7.3V5.4a2.5 2.5 0 0 1 2.5-2.5h1.9M12.7 2.9h1.9a2.5 2.5 0 0 1 2.5 2.5v1.9M17.1 12.7v1.9a2.5 2.5 0 0 1-2.5 2.5h-1.9M7.3 17.1H5.4a2.5 2.5 0 0 1-2.5-2.5v-1.9'
    });
    add('circle', { cx: '10', cy: '10', r: '3.1' });
  }
  return svg;
}

export function nsfwIcon(size = 14) {
  const existing = env.Filters?.svgIcon?.('nsfw-fill-12', size);
  if (existing) return existing;
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 12 12',
    'icon-name': 'nsfw-fill-12',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', NSFW_PATH);
  svg.append(p);
  return svg;
}

export const seedKey = (seed: PostSeedRef) =>
  POST_SEED_PREFIX + [seed.subreddit, seed.postId, seed.part].filter(Boolean).join('/');

export const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);

export const canHover = () =>
  Boolean(
    globalThis.matchMedia?.('(any-hover: hover) and (any-pointer: fine)')?.matches ||
      globalThis.matchMedia?.('(hover: hover) and (pointer: fine)')?.matches
  );

export const reducedMotion = () =>
  Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export const historyEntry = () =>
  globalThis.navigation?.currentEntry?.key || location.pathname + location.search;

export const urlKey = (href = location.href) => {
  try {
    const u = new URL(href, location.origin);
    return u.pathname + u.search;
  } catch {
    return String(href || '');
  }
};

export async function defaultSend(message: VisualRequest): Promise<VisualResponse> {
  const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
  let timer;
  try {
    const response = runtime.sendMessage({ scope: 'rt-visual-search', ...message });
    const result = await Promise.race([
      response,
      new Promise((resolve) => {
        timer = setTimeout(
          () =>
            resolve({
              ok: false,
              error: 'Visual search took too long to answer.',
              code: 'timeout'
            }),
          SEND_TIMEOUT_MS[message.action] || 25_000
        );
      })
    ]);
    if (result) return result;
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return { ok: false, error: 'Visual search did not answer.', code: 'network-error' };
}

export async function defaultReadSettings() {
  const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
  if (!runtime?.sendMessage) return null;
  const response = await (globalThis.RTCore?.settings.getResponse() ||
    runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  return response?.ok ? response.settings : null;
}
