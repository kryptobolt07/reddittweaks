/* Shared public reads, parsed HTML and route helpers. */

import { waitNative } from './native-reads';
import type {
  BlockedRead,
  ControlRead,
  EmptySearchRead,
  NativeCardRead,
  NativeStatus,
  PageRoute
} from './types';

// The signed-out transport holds one read and one queued; a third is refused
// as busy. Wait for a free slot instead of failing a page of activity.
export async function publicBrowserRead(url: string, signal?: AbortSignal, refresh = false): Promise<string> {
  if (!globalThis.RTPublicBrowser) throw Error('Reddit blocked logged-out search (HTTP 403).');
  while (true) {
    try {
      return await RTPublicBrowser.read(url, { signal, refresh });
    } catch (error) {
      if (signal?.aborted || !/busy/i.test((error as Error)?.message || '')) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', stop);
            resolve();
          }, 200),
          stop = () => {
            clearTimeout(timer);
            reject(Error('Post request cancelled.'));
          };
        signal?.addEventListener('abort', stop, { once: true });
      });
    }
  }
}

// A blocked profile remounts when Reddit swaps in its own page for the same
// route; its identical request joins the listing read already in flight rather
// than cancelling it and starting over. Results are never kept once settled.
export const blockedReads = new Map<string, BlockedRead>();

export const blockedReadGraceMs = 1500;

export function sharedBlockedRead(url: string, signal: AbortSignal, refresh = false) {
  let entry = (!refresh && blockedReads.get(url)) as BlockedRead;
  if (!entry) {
    const controller = new AbortController();
    entry = { controller, consumers: 0, timer: 0, settled: false };
    entry.promise = publicBrowserRead(url, controller.signal, refresh).finally(() => {
      entry.settled = true;
      clearTimeout(entry.timer);
      if (blockedReads.get(url) === entry) blockedReads.delete(url);
    });
    entry.promise.catch(() => {});
    blockedReads.set(url, entry);
  }
  entry.consumers++;
  clearTimeout(entry.timer);
  return waitNative(entry.promise!, signal, () => {
    entry.consumers--;
    if (!entry.consumers && !entry.settled)
      entry.timer = setTimeout(() => {
        if (entry.consumers || entry.settled) return;
        entry.controller.abort();
        if (blockedReads.get(url) === entry) blockedReads.delete(url);
      }, blockedReadGraceMs);
  });
}

// Bound simultaneous work and honor server cooldowns; cursor-driven scrolling
// must not stall behind an unrelated lifetime or rolling card-count quota.
export const parseHtml = (html: string) => new DOMParser().parseFromString(html, 'text/html');

export const jobs = new Map<string, AbortController>();

export const rendererWaits = new WeakMap();

export const navigationReads = new Map();

export const controlReads = new Map<string, ControlRead>();

export const emptySearchReads = new Map<string, EmptySearchRead>();

export const statusReads = new Map<string, { status: NativeStatus | null; expires: number }>();

export const nativeCardReads = new Map<string, NativeCardRead>();

// The page a read belongs to. The extension's own rt_* filter params (written with replaceState) are not
// navigation, so changing a filter must not abort reads already in flight ("Page changed. Try again.").
export function pageKey() {
  const params = new URLSearchParams(location.search);
  for (const key of [...params.keys()]) if (key.startsWith('rt_') && key !== 'rt_list') params.delete(key);
  const rest = params.toString();
  return location.pathname + (rest ? '?' + rest : '');
}

export function route(): PageRoute | null {
  const profile = location.pathname.match(
    /^\/user\/([\w-]{1,20})(?:\/(?:submitted|comments|search|saved|history|hidden|upvoted|downvoted))?\/?$/i
  );
  const post = location.pathname.match(
    /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/([a-z0-9]{1,10})(?:\/.*)?$/i
  );
  return profile ? { username: profile[1] } : post ? { id: post[1].toLowerCase() } : null;
}
