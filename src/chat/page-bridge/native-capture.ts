/* Snapshot capture of Reddit’s native timelines into the message cache. */
import { env } from './state';
import { compactCacheEvent, publishCache, publishCacheBatch } from './cache-events';
import { liveClient } from './context';
import { checkHeldRooms, owned } from './directory';
import { rememberMembers } from './identity';
import { problem } from './protocol';
import { cachedRoom, stateOf } from './room-records';
import type {
  BridgeContext,
  CompactBatchItem,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixRawEvent,
  MatrixRoom,
  NativeCaptureState,
  WeakOrDirectEventRef
} from './types';

export function nativeRoomEvents(
  native: MatrixRoom,
  before?: WeakOrDirectEventRef[] | null
): MatrixEventLike[] | null {
  const live =
    native.getLiveTimeline?.()?.getEvents?.() || native.getUnfilteredTimelineSet?.()?.getEvents?.() || [];
  const threads = native.getThreads?.() || [];
  if (before) {
    let pos = 0,
      same = true;
    for (let i = 0; i < live.length; i++) {
      if (pos >= before.length || nativeEventRef(live[i]) !== readEventRef(before[pos++])) {
        same = false;
        break;
      }
    }
    if (same) {
      for (let t = 0; t < threads.length && same; t++) {
        const thread = threads[t];
        if (thread?.rootEvent) {
          if (pos >= before.length || nativeEventRef(thread.rootEvent) !== readEventRef(before[pos++])) {
            same = false;
            break;
          }
        }
        const tEvents = thread?.events || thread?.getEvents?.() || [];
        for (let j = 0; j < tEvents.length; j++) {
          const ev = tEvents[j];
          if (!ev) continue;
          if (pos >= before.length || nativeEventRef(ev) !== readEventRef(before[pos++])) {
            same = false;
            break;
          }
        }
      }
    }
    if (same && pos === before.length) return null;
  }
  const values = live.slice();
  for (let t = 0; t < threads.length; t++) {
    const thread = threads[t];
    if (thread?.rootEvent) values.push(thread.rootEvent);
    const tEvents = thread?.events || thread?.getEvents?.() || [];
    for (let j = 0; j < tEvents.length; j++) if (tEvents[j]) values.push(tEvents[j]);
  }
  return values;
}
export const nativeEventRef = (value: MatrixEventLike): MatrixRawEvent =>
  (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
export const weakEventRef = (value: MatrixRawEvent): WeakOrDirectEventRef =>
  value && typeof value === 'object' ? new WeakRef(value) : value;
export const readEventRef = (value: WeakOrDirectEventRef): MatrixRawEvent | undefined =>
  value instanceof WeakRef ? value.deref() : value;
export function clearBaseline(state: NativeCaptureState) {
  const baseline = env.clearBaselines.get(state.client);
  return baseline?.owner === state.owner ? baseline.rooms : null;
}
export function runNativeCapture(state: NativeCaptureState) {
  if (state.task || state !== env.nativeCapture) return state.task;
  const guard = () => {
    if (state !== env.nativeCapture || !liveClient()) throw problem('Reddit account changed. Please retry.');
  };
  state.task = Promise.resolve()
    .then(async () => {
      let units = 0,
        bytes = 0;
      const barrier = async (force = false) => {
        if (!units && !force) return;
        if (!env.cacheConsumerReady) {
          units = 0;
          bytes = 0;
          return;
        }
        await flushNativeCache({ owner: state.owner }, guard);
        units = 0;
        bytes = 0;
      };
      do {
        while (state.pending.size) {
          guard();
          const [key, job] = state.pending.entries().next().value!;
          state.pending.delete(key);
          if (job.identities) {
            const sent = publishCache(state, undefined, [], 'cache-recovery', undefined, job.identities);
            if (sent) {
              units++;
              bytes += sent.bytes;
            }
            if (bytes >= 512 * 1024) await barrier();
            continue;
          }
          const before = state.snapshots.get(key);
          let values: MatrixEventLike[] | null;
          try {
            if (job.history) {
              values = [...job.history.events.values()] as MatrixEventLike[];
              if (
                !job.force &&
                before?.length === values.length &&
                values.every((value, i) => nativeEventRef(value) === readEventRef(before[i]))
              )
                continue;
            } else {
              values = nativeRoomEvents(job.native!, job.force ? null : before);
              if (!values) continue;
            }
            // Held: nothing is remembered about it, so its confirmation captures it like a new room.
            if (!owned(state, job.roomId!, values)) {
              checkHeldRooms(state);
              continue;
            }
            if (job.native) rememberMembers(stateOf(cachedRoom(job.native)), state);
          } catch {
            state.incomplete = true;
            continue;
          }
          const cleared = clearBaseline(state),
            clearedRoom = !before && cleared?.get(key);
          const refs = values.map(nativeEventRef);
          if (
            !job.force &&
            (clearedRoom as WeakOrDirectEventRef[] | undefined)?.length === refs.length &&
            refs.every((ref, i) => ref === readEventRef((clearedRoom as WeakOrDirectEventRef[])[i]))
          ) {
            state.snapshots.set(key, refs.map(weakEventRef));
            continue;
          }
          try {
            let chunk: CompactBatchItem[] = [],
              chunkBytes = 0;
            const send = async () => {
              if (!chunk.length) return;
              const sent = publishCacheBatch(
                state,
                job.roomId,
                chunk,
                job.force ? 'cache-recovery' : 'native-memory'
              );
              for (const { saved } of chunk) {
                const key = saved.room_id + '\n' + saved.event_id;
                if (env.captureSignatures.has(key)) state.missing.delete(key);
              }
              chunk = [];
              chunkBytes = 0;
              if (sent) {
                units += Math.max(1, sent.events);
                bytes += sent.bytes;
              }
              if (units >= 200 || bytes >= 512 * 1024) await barrier();
            };
            for (const value of values) {
              guard();
              if (
                job.wanted &&
                !job.wanted.has(((value as MatrixEventWrapper)?.event || (value as MatrixRawEvent))?.event_id)
              )
                continue;
              const saved = compactCacheEvent(value, job.roomId, state.client);
              if (!saved) continue;
              const signature = JSON.stringify(saved),
                size = signature.length * 2;
              if (chunk.length && (chunk.length >= 200 || chunkBytes + size > 256 * 1024)) await send();
              chunk.push({ saved, signature });
              chunkBytes += size;
            }
            await send();
            if (!job.force || !job.wanted) {
              state.snapshots.set(key, refs.map(weakEventRef));
              cleared?.delete(key);
            }
          } catch (error) {
            state.pending.set(key, job);
            throw error;
          }
        }
        await barrier(Boolean(state.recovery));
        guard();
      } while (state.pending.size);
      if (state.recovery) {
        document.dispatchEvent(
          new CustomEvent('rcs-message-cache-recovered', {
            detail: JSON.stringify({
              owner: state.owner,
              id: state.recovery,
              complete: !state.incomplete && !state.missing.size
            })
          })
        );
        state.recovery = null;
        state.incomplete = false;
        state.missing.clear();
      }
      document.dispatchEvent(
        new CustomEvent('rcs-message-cache-snapshot-saved', {
          detail: JSON.stringify({ owner: state.owner })
        })
      );
    })
    .catch(() => {
      state.failed = true; /* Retain the room job for a later native event/read retry. */
    })
    .finally(() => {
      state.task = null;
      if (state === env.nativeCapture && state.pending.size && !state.failed) runNativeCapture(state);
    });
  // A failed writer must not create a timed retry loop. A new native signal
  // can resume the pending room jobs after the storage problem is resolved.
  return state.task;
}
export function captureNativeRoom(ctx: BridgeContext, native: MatrixRoom) {
  const state = env.nativeCapture;
  if (!native?.roomId || state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
  state.pending.set(native.roomId, { native, roomId: native.roomId });
  state.failed = false;
  return runNativeCapture(state);
}
export function seedNativeTimelines(ctx: BridgeContext, { force = false } = {}) {
  const state = env.nativeCapture;
  if (state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
  const rooms = ctx.client.getRooms?.() || [],
    ids = new Set(rooms.map((room) => room.roomId));
  for (const id of state.snapshots.keys()) if (!ids.has(id)) state.snapshots.delete(id);
  const cleared = clearBaseline(state);
  for (const id of cleared?.keys() || []) if (!ids.has(id)) cleared!.delete(id);
  for (const native of rooms)
    if (native?.roomId) state.pending.set(native.roomId, { native, roomId: native.roomId, force });
  state.failed = false;
  return runNativeCapture(state);
}
export function flushNativeCache(job: { owner: string }, guard: () => void) {
  const owner = job.owner,
    id = crypto.randomUUID();
  return new Promise<void>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | undefined,
      monitor: ReturnType<typeof setInterval> | undefined;
    const finish = (error: unknown) => {
      document.removeEventListener('rcs-message-cache-flushed', acknowledge);
      clearTimeout(timeout);
      clearInterval(monitor);
      error ? reject(error) : resolve();
    };
    const acknowledge = (event: CustomEvent<string>) => {
      let value: { id?: string; owner?: string; ok?: boolean };
      try {
        value = JSON.parse(event.detail);
      } catch {
        return;
      }
      if (value?.id !== id || value.owner !== owner) return;
      try {
        guard();
      } catch (error) {
        finish(error);
        return;
      }
      finish(value.ok === true ? null : problem('Saved messages could not be written. Please retry.'));
    };
    document.addEventListener('rcs-message-cache-flushed', acknowledge);
    timeout = setTimeout(
      () => finish(problem('Saving Reddit’s local messages timed out. Please retry.')),
      30000
    );
    monitor = setInterval(() => {
      try {
        guard();
      } catch (error) {
        finish(error);
      }
    }, 50);
    // Register the waiter before dispatch: a memory-backed client may ack synchronously.
    document.dispatchEvent(
      new CustomEvent('rcs-message-cache-flush', { detail: JSON.stringify({ owner, id }) })
    );
  });
}
