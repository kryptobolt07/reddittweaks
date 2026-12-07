/* Request/response plumbing shared by every bridge operation. */
import { env } from './state';
import { context, liveClient } from './context';
import type { BridgeContext, BridgeJob, BridgeProblemError, BridgeRequest } from './types';

const responseEvent = 'rcs-v2-response';
export const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export function problem(message: string): BridgeProblemError {
  const error = new Error(message) as BridgeProblemError;
  error.rcsMessage = message;
  return error;
}
export async function identityReady(job: BridgeJob): Promise<BridgeContext> {
  for (let i = 0; i < 1200; i++) {
    check(job);
    const ctx = context();
    if (ctx.client?.getUserId?.()) return ctx as BridgeContext;
    await delay(25);
  }
  throw problem('Reddit chat is still connecting. Try search again in a moment.');
}
export async function ready(job: BridgeJob, { navigation = false } = {}): Promise<BridgeContext> {
  for (let i = 0; i < 120; i++) {
    check(job);
    const current = context();
    if (
      typeof current.client?.http?.authedRequest === 'function' &&
      typeof current.history?.navigate === 'function' &&
      current.client.getUserId?.() &&
      (navigation || current.client.isInitialSyncComplete?.())
    ) {
      // Directory/history reads need all native cache pages. Native navigation
      // can initialize its own target once the authenticated router exists;
      // waiting for unrelated startup sync/cache pages blocks saved results.
      if (!navigation) await current.client.syncApi?.savedSyncPromise;
      check(job);
      return current as BridgeContext;
    }
    await delay(250);
  }
  throw problem('Reddit chat is still connecting. Try search again in a moment.');
}
export function check(job: BridgeJob) {
  if (job.cancelled) throw new DOMException('Search cancelled', 'AbortError');
  if (
    job.owner &&
    (env.watchBinding !== job.binding || !liveClient() || RCSChatOwnership!.foreign(env.watchedClient))
  )
    throw problem('Reddit account changed. Please retry.');
}
export function emit(request: BridgeRequest | undefined, fields: Record<string, unknown>) {
  if (request!.broadcast) {
    request!.broadcast(fields);
    return;
  }
  document.dispatchEvent(
    new CustomEvent(responseEvent, {
      detail: JSON.stringify({ channel: request!.channel, id: request!.id, ...fields })
    })
  );
}
