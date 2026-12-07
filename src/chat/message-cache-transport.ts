/* Message cache transport: worker calls, saved-room ports, account context and transport errors. */
import type { DimensionRecord, Identity, IngestBatch, MessageRecord } from './message-store/types';
import type {
  CacheCallReply,
  CachePort,
  CacheStatusEvent,
  CallParameters,
  IdentityContextResult,
  TaggedError
} from './message-cache-types';
import { env } from './message-cache-state';

export const notify = (value: CacheStatusEvent) => {
  if (env.owner && value.owner && value.owner !== env.owner) return;
  for (const listener of env.subscribers)
    try {
      listener(value);
    } catch {}
};
export function discard(account?: string) {
  for (let i = env.pending.length - 1; i >= 0; i--)
    if (!account || env.pending[i].batch.owner === account) env.pending.splice(i, 1);
  for (const [key, item] of env.dimensionPatches)
    if (!account || item.owner === account) {
      env.dimensionPatches.delete(key);
      item.resolve({ changed: false });
    }
}
export function transportError(error: unknown) {
  if (env.contextError) return env.contextError;
  if (!/extension context invalidated/i.test((error as TaggedError | null)?.message || '')) return error;
  env.contextError = Error('Extension updated. Refresh this Reddit tab to reconnect.');
  env.contextError.code = 'RCS_CONTEXT_INVALIDATED';
  discard();
  env.preparing.clear();
  for (const request of env.importRequests.values()) request.cancel?.();
  env.importRequests.clear();
  notify({ owner: env.owner, contextInvalidated: true, error: env.contextError.message });
  return env.contextError;
}
export async function context() {
  if (env.contextError) throw env.contextError;
  const value = await (RCSData!.request('identity-context') as RCSDataTask<IdentityContextResult>).promise;
  if (!env.ownerOK(value?.owner)) throw Error('Authenticated Reddit account unavailable');
  if (env.owner !== value.owner) {
    if (env.owner) {
      discard(env.owner);
      env.preparing.delete(env.owner);
      env.initializations.delete(env.owner);
    }
    env.owner = value.owner;
    env.selfIdentity = null;
    env.nativeSelfIdentity = null;
    env.readRevision++;
    env.writeError = null;
    if (env.overflowError?.account !== env.owner) env.overflowError = null;
    notify({ owner: env.owner, accountChanged: true });
  }
  const person = value.selfIdentity;
  env.nativeSelfIdentity =
    person?.id === env.owner
      ? {
          id: env.owner,
          name: 'You',
          self: true,
          avatar: typeof person.avatar === 'string' && /^https:\/\//i.test(person.avatar) ? person.avatar : ''
        }
      : null;
  if (env.nativeSelfIdentity)
    env.selfIdentity = {
      ...env.selfIdentity,
      ...env.nativeSelfIdentity,
      avatar: env.nativeSelfIdentity.avatar || env.selfIdentity?.avatar || ''
    } as Identity;
  return env.owner;
}
function workerResponsive() {
  if (!env.healthProbe) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    env.healthProbe = (async () => {
      try {
        return await Promise.race([
          env.runtime!.sendMessage({ scope: 'rcs-cache-health' }).then((value) => value?.ok === true),
          new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), 1000)))
        ]);
      } catch (error) {
        const failure = transportError(error) as TaggedError | null;
        if (failure?.code === 'RCS_CONTEXT_INVALIDATED') throw failure;
        return false;
      } finally {
        clearTimeout(timer);
      }
    })().finally(() => {
      env.healthProbe = null;
    });
  }
  return env.healthProbe;
}
function receiveRoom(
  port: CachePort,
  { owner, roomId }: { owner?: string; roomId?: string },
  onRecords?: (records: MessageRecord[]) => void
): Promise<CacheCallReply | undefined> {
  return new Promise((resolve, reject) => {
    const records: MessageRecord[] = [];
    port.onDisconnect.addListener(() =>
      reject(Error(env.runtime!.lastError?.message || 'Saved room connection closed. Please retry.'))
    );
    port.onMessage.addListener((packet) => {
      if (packet.records) {
        if (onRecords) {
          try {
            onRecords(packet.records);
          } catch (error) {
            reject(error);
          }
        } else for (const record of packet.records) records.push(record);
        return;
      }
      if (!packet.ok) {
        reject(Error(packet.error || 'Unable to access saved messages'));
        return;
      }
      // The legacy reader already delivers the exact result order. The
      // current database streams primary key batches from one snapshot.
      if (!packet.result!.migrating)
        records.sort(
          (a, b) =>
            (Date.parse(b.timestamp as string) || 0) - (Date.parse(a.timestamp as string) || 0) ||
            a.id.localeCompare(b.id)
        );
      resolve({ ok: true, ...packet.result, records });
    });
    port.postMessage({ owner, roomId });
  });
}
export async function call(
  action: string,
  parameters: CallParameters = {},
  signal?: AbortSignal,
  onRecords?: (records: MessageRecord[]) => void
): Promise<CacheCallReply | undefined> {
  if (env.contextError) throw env.contextError;
  if (signal?.aborted) throw signal.reason;
  if (env.runtime?.sendMessage) {
    let timer: ReturnType<typeof setTimeout> | undefined,
      port: CachePort | undefined,
      onAbort: (() => void) | undefined;
    const reading = [
      'search',
      'search-count',
      'room',
      'message-bodies',
      'stats',
      'summaries',
      'coverage',
      'backfill-lease'
    ].includes(action);
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Object.assign(
                Error(
                  reading
                    ? 'Reading saved messages took too long. Saved data is kept; try Refresh.'
                    : 'Saving messages took too long. Saved data is kept; try Refresh.'
                ),
                { code: reading ? 'RCS_READ_TIMEOUT' : 'RCS_WRITE_TIMEOUT' }
              )
            ),
          reading ? 15000 : 30000
        );
      });
      const interrupted =
        signal &&
        new Promise<never>((_, reject) => {
          onAbort = () => reject(signal.reason);
          signal.addEventListener('abort', onAbort, { once: true });
        });
      const reply =
        action === 'room' && env.runtime.connect
          ? ((port = env.runtime.connect({ name: 'rcs-room-snapshot' })),
            receiveRoom(port, parameters, onRecords))
          : (env.runtime.sendMessage({
              scope: 'rcs-messages',
              ...parameters,
              action
            }) as Promise<CacheCallReply>);
      const value = await Promise.race(interrupted ? [reply, timeout, interrupted] : [reply, timeout]);
      if (!value?.ok) throw Error(value?.error || 'Unable to access saved messages');
      return value;
    } catch (error) {
      if ((error as TaggedError | null)?.code === 'RCS_READ_TIMEOUT' && !(await workerResponsive()))
        throw Error(
          'Reddit Tweaks’ background worker is not responding. Reload Reddit Tweaks, then refresh this Reddit tab. Saved data is kept.'
        );
      throw transportError(error);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal!.removeEventListener('abort', onAbort);
      try {
        port?.disconnect();
      } catch {}
    }
  }
  if (action === 'ingest') return env.memory!.ingest(parameters as IngestBatch);
  if (action === 'image-dimensions')
    return env.memory!.rememberDimensions(parameters as { owner: string; records: DimensionRecord[] });
  if (action === 'summaries')
    return env.memory!.summaries(parameters.owner!, { committed: true }) as unknown as CacheCallReply;
  if (action === 'stats')
    return env.memory!.stats(parameters.owner, { committed: true }) as unknown as CacheCallReply;
  if (action === 'coverage') return env.memory!.coverage(parameters.owner!, parameters.roomIds);
  if (action === 'mark-inaccessible')
    return env.memory!.markInaccessible(parameters.owner!, parameters.roomId!, parameters.status);
  if (action === 'update-heads') return env.memory!.updateHeads(parameters.owner!, parameters.heads!);
  if (action === 'backfill-lease')
    return {
      token: parameters.op === 'acquire' ? 'memory-lease' : undefined,
      renewed: parameters.op === 'renew',
      released: parameters.op === 'release'
    };
  if (action === 'mark-native-import-complete')
    return { nativeImportComplete: await env.memory!.importState(parameters.owner!, true) };
  if (action === 'search') return env.memory!.search(parameters.owner!, { ...parameters, committed: true });
  if (action === 'search-count')
    return env.memory!.searchCount(parameters.owner!, {
      ...parameters,
      committed: true
    }) as unknown as CacheCallReply;
  if (action === 'room')
    return env.memory!.room(parameters.owner!, parameters.roomId!, undefined, {
      committed: true,
      send: onRecords
    });
  if (action === 'message-bodies') return env.memory!.messageBodies(parameters.owner!, parameters.ids!);
}
