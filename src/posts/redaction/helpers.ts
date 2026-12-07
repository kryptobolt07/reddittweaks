/* Element, date and sleep helpers shared by the redaction dialog and its method groups. */
import { env } from './env';

export const FRAGMENT = '#rt-redact',
  PAGES_PER_LIST = 10,
  PREVIEW_ROWS = 50;
export const SOURCES = [
  ['overview', 'new'],
  ['submitted', 'top'],
  ['submitted', 'controversial'],
  ['comments', 'top'],
  ['comments', 'controversial']
] as const;
export const operations: Record<string, string> = {
  'overwrite-delete': 'Overwrite, then delete',
  overwrite: 'Overwrite text',
  delete: 'Delete'
};
export const operationIcons: Record<string, string> = {
  'overwrite-delete': 'collection',
  overwrite: 'text-post',
  delete: 'close'
};
export const settingsRead = async (): Promise<Partial<RTSettings>> => {
  const result = await (globalThis.RTCore?.settings.getResponse() ||
    chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }));
  return result?.ok ? result.settings! : {};
};
type Made<K extends string> = K extends keyof HTMLElementTagNameMap ? HTMLElementTagNameMap[K] : HTMLElement;
export const make = <K extends string>(tag: K, cls?: string, text?: string): Made<K> => {
  let el: Element;
  if (tag.includes('-')) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
    el = document.adoptNode(globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!);
  } else el = document.createElement(tag);
  if (cls) (el as HTMLElement).className = cls;
  if (text != null && text !== '') el.textContent = text;
  return el as Made<K>;
};
export const n = (value: unknown) => Number(value).toLocaleString('en-US');
export const dateText = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
export const CLOSE =
  'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10Z';
export function closeIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  const p = document.createElementNS(svg.namespaceURI, 'path');
  p.setAttribute('d', CLOSE);
  svg.append(p);
  return svg;
}
export const sleepFor = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(Object.assign(Error('Stopped.'), { stopped: true }));
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });

