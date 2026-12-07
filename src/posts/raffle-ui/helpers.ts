import type { RafflerReplies, RafflerRequest } from '../raffle-ui-types';
import { GLYPHS, RAFFLER_MARK, svgNS } from './constants';

export const make = <Tag extends string>(tag: Tag, cls?: string, text?: string) => {
  let el;
  if (tag.includes('-')) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
    el = document.adoptNode(globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!);
  } else el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null && text !== '') el.textContent = text;
  return el as Tag extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[Tag] : HTMLElement;
};
export function icon(d: string, size = 20) {
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
export function glyph(name: keyof typeof GLYPHS, size = 20) {
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  svg.dataset.icon = name;
  for (const d of GLYPHS[name]) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
export function rafflerMark(size = 16) {
  const svg = document.createElementNS(svgNS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 159 159',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  svg.dataset.icon = 'raffler';
  for (const d of RAFFLER_MARK) {
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
// Profile pictures only from Reddit's own image hosts.
export const safePicture = (value: unknown) => {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      /(?:^|\.)(?:redditstatic\.com|redditmedia\.com|redd\.it)$/.test(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
};
export const n = (value: unknown) => Number(value).toLocaleString('en-US');

// One date style for both kinds of results (the reader's locale and time zone).
export const dateText = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
// Reddit Raffler writes "November 15 2026, 1:07am" in UTC.
export const rafflerDate = (text?: string) => {
  const m = String(text || '').match(/^([A-Z][a-z]+) (\d{1,2}) (\d{4}), (\d{1,2}):(\d{2})([ap]m)$/);
  if (!m) return text || '';
  const month = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ].indexOf(m[1]);
  if (month < 0) return text;
  const hour = (Number(m[4]) % 12) + (m[6] === 'pm' ? 12 : 0);
  return dateText(Date.UTC(Number(m[3]), month, Number(m[2]), hour, Number(m[5])) / 1000);
};
// Reddit Raffler requests run in the extension worker (raffler-broker.js), which holds the host permission.
export async function defaultRaffler<Action extends keyof RafflerReplies>(
  message: RafflerRequest<Action>
): Promise<RafflerReplies[Action]> {
  const response = await chrome.runtime.sendMessage({ scope: 'rt-raffler', ...message });
  if (!response?.ok)
    throw Object.assign(Error(response?.error || 'Reddit Raffler request failed.'), {
      code: response?.code
    });
  return response;
}
export async function defaultSettings(): Promise<Partial<RTSettings> | null> {
  const response = await (globalThis.RTCore?.settings.getResponse() ||
    chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  if (!response?.ok) throw Error('Settings unavailable.');
  return response.settings;
}
// Reddit's default avatars, chosen the way Reddit does for users without one (0–7).
export const defaultAvatar = (name: unknown) =>
  'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_' +
  ([...String(name)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 8) +
  '.png';
export const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(Error('Request cancelled.'));
      },
      { once: true }
    );
  });
export function afterPaint(work: () => void) {
  if (!document.hidden && typeof requestAnimationFrame === 'function') {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(work);
    });
    return () => cancelAnimationFrame(frame);
  }
  const timer = setTimeout(work, 0);
  return () => clearTimeout(timer);
}
