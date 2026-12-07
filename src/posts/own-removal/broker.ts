/* Worker and page-bridge request plumbing for removal checks. */
import type { BrokerReply, RedditFn } from './types';

export const runtime = (message: Record<string, unknown>): Promise<BrokerReply> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error('Removal checks timed out. Refresh this tab.')),
      message.action === 'stored-read' ? 24000 : 10000
    );
    try {
      Promise.resolve(chrome.runtime.sendMessage(message))
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    } catch (e) {
      clearTimeout(timer);
      reject(e);
    }
  });
export const bridge: RedditFn = (params, signal) => {
  const read = globalThis.RTPostDiscovery?.redditRead as unknown as RedditFn | undefined;
  if (!read) return Promise.reject(Error('Refresh this Reddit tab to connect removal checks.'));
  return read(params, signal);
};
