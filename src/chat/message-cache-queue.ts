/* Message cache write queue: pending batches, draining, flush barriers and per-account readiness. */
import type { IngestBatch } from './message-store/types';
import type { CacheCallReply, PendingBatch, PendingItem, ImportResult } from './message-cache-types';
import { call, context, discard, notify } from './message-cache-transport';
import { env } from './message-cache-state';

const MAX_BATCHES = 500,
  MAX_EVENTS = 10000,
  MAX_BYTES = 8 * 1024 * 1024;
export async function drain() {
  while (env.pending.length) {
    if (!env.chatSearchEnabled) {
      discard();
      return;
    }
    const item = env.pending[0],
      active = await context();
    if (!env.chatSearchEnabled) {
      discard();
      return;
    }
    if (!env.pending.includes(item)) continue;
    if (item.batch.owner !== active) {
      env.pending.splice(env.pending.indexOf(item), 1);
      continue;
    }
    let result: CacheCallReply | undefined;
    item.inFlight = true;
    try {
      result = await call('ingest', item.batch);
    } finally {
      item.inFlight = false;
    }
    const index = env.pending.indexOf(item);
    if (index >= 0) env.pending.splice(index, 1);
    env.writeError = null;
    env.cacheActivity.get(active)?.();
    if (result!.changed !== false || result!.coverageChanged)
      notify({
        owner: active,
        changed: true,
        roomIds: result!.roomIds,
        ...(result!.coverageChanged ? { coverageChanged: true } : {})
      });
  }
}
export function schedule() {
  if (!env.chatSearchEnabled) return Promise.resolve();
  if (env.contextError) return Promise.reject(env.contextError);
  if (env.draining) return env.queue;
  env.draining = true;
  notify({ owner: env.owner, statusOnly: true, savingPending: env.pending.length > 0 });
  env.queue = env.queue
    .then(drain)
    .catch((error) => {
      env.writeError = error as Error;
      notify({ owner: env.owner, error: (error as Error).message });
    })
    .finally(() => {
      env.draining = false;
      notify({ owner: env.owner, statusOnly: true, savingPending: env.pending.length > 0 });
    });
  return env.queue;
}
export function enqueue(batch: IngestBatch, detailBytes?: number) {
  if (!env.chatSearchEnabled) return Promise.resolve();
  if (env.contextError) return Promise.reject(env.contextError);
  const events = Array.isArray(batch.events) ? batch.events : [],
    identities = Array.isArray(batch.identities) ? batch.identities.slice(0, 1000) : [],
    additions: PendingItem[] = [];
  const singleChunk = events.length <= 500;
  for (let offset = 0; offset < Math.max(1, events.length); offset += 500) {
    const isLast = offset + 500 >= events.length;
    const slice = singleChunk ? events : events.slice(offset, offset + 500);
    const normalized = slice.every((event) => event.room_id)
      ? slice
      : slice.map((event) => (event.room_id ? event : { ...event, room_id: batch.roomId }));
    const chunk: PendingBatch = {
      owner: batch.owner,
      roomId: batch.roomId,
      events: normalized,
      identities,
      coverage: isLast ? batch.coverage : undefined,
      ...(isLast && batch.span ? { span: batch.span } : {}),
      ...(batch.source ? { source: batch.source } : {})
    };
    additions.push({
      batch: chunk,
      bytes: singleChunk && Number.isFinite(detailBytes) ? detailBytes! : JSON.stringify(chunk).length * 2
    });
  }
  let pendingEvents = 0,
    pendingBytes = 0,
    addedEvents = 0,
    addedBytes = 0;
  for (const item of env.pending) {
    pendingEvents += item.batch.events.length;
    pendingBytes += item.bytes;
  }
  for (const item of additions) {
    addedEvents += item.batch.events.length;
    addedBytes += item.bytes;
  }
  if (
    env.pending.length + additions.length > MAX_BATCHES ||
    pendingEvents + addedEvents > MAX_EVENTS ||
    pendingBytes + addedBytes > MAX_BYTES
  ) {
    env.overflowError = Error(
      env.writeError
        ? `Saved message storage failed: ${env.writeError.message}. Waiting to recover captured messages.`
        : 'Saved message buffer is full. Recovering captured messages…'
    );
    env.overflowError.account = batch.owner;
    env.overflowError.id = crypto.randomUUID();
    env.captureGaps.add(batch.owner);
    notify({ owner: batch.owner, error: env.overflowError.message });
    document.dispatchEvent(
      new CustomEvent('rcs-message-cache-rejected', {
        detail: JSON.stringify({
          owner: batch.owner,
          id: env.overflowError.id,
          roomId: batch.roomId,
          events: events.map((event) => ({
            roomId: event.room_id || batch.roomId,
            id: event.event_id,
            sender: event.sender
          })),
          identities: identities.map((person) => person.id)
        })
      })
    );
    schedule();
    return Promise.reject(env.overflowError);
  }
  for (const item of additions) {
    const tail = env.pending.at(-1),
      a = tail?.batch,
      b = item.batch;
    // Coalesce native one-event bursts before transport, never mutate a batch
    // already handed to the worker or merge away a coverage or span boundary.
    if (
      tail &&
      !tail.inFlight &&
      a!.owner === b.owner &&
      !a!.coverage &&
      !b.coverage &&
      !a!.span &&
      !b.span &&
      a!.events.length + b.events.length <= 200 &&
      a!.identities.length + b.identities.length <= 1000 &&
      tail.bytes + item.bytes <= 512 * 1024
    ) {
      a!.events.push(...b.events);
      a!.identities.push(...b.identities);
      a!.roomId = undefined;
      tail.bytes += item.bytes;
    } else env.pending.push(item);
  }
  return schedule();
}
export async function flush({ barrier = false } = {}) {
  if (env.contextError) throw env.contextError;
  await env.queue;
  if (env.pending.length) await schedule();
  if (env.writeError) throw env.writeError;
  if (env.overflowError && (!env.owner || env.overflowError.account === env.owner) && !barrier)
    throw env.overflowError;
}
export async function ensureReady(active: string) {
  if (!env.initializations.has(active)) {
    env.preparing.add(active);
    env.cacheErrors.delete(active);
    env.cacheProgress.delete(active);
    let timer: ReturnType<typeof setTimeout> | undefined,
      expired = false;
    const current = () =>
      !expired &&
      env.initializations.get(active) === task &&
      env.owner === active &&
      !env.clearedAccounts.has(active);
    let rejectStalled!: (reason?: unknown) => void;
    const stalled = new Promise<never>((_, reject) => {
      rejectStalled = reject;
    });
    const touch = () => {
      if (expired) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        expired = true;
        const error = Error(
          'Reddit’s local cache check stopped responding. Saved messages remain available; try Refresh.'
        );
        rejectStalled(error);
        if (env.initializations.get(active) === task) env.importRequests.get(active)?.cancel?.();
      }, 45000);
    };
    touch();
    const work = (async () => {
      await flush();
      // Completion records a successful past read, not future freshness.
      // Reconcile local cached events once for each new page attachment.
      if (!env.memory && current()) {
        if (!env.imports.has(active)) {
          let request: { promise: Promise<ImportResult>; cancel?(): void } | undefined;
          try {
            request = RCSData!.request(
              'cache-native-history',
              { owner: active, awaitCache: true },
              (progress) => {
                if (!current()) return;
                touch();
                const value = {
                  loaded: Number((progress as { loaded?: unknown }).loaded) || 0,
                  scanned: Number((progress as { scanned?: unknown }).scanned) || 0
                };
                env.cacheProgress.set(active, value);
                notify({ owner: active, statusOnly: true, importing: true, cacheProgress: value });
              }
            ) as { promise: Promise<ImportResult>; cancel?(): void };
            env.importRequests.set(active, request);
            const result = await request.promise;
            if (current()) {
              env.imports.set(active, result);
              if (result.available === false)
                env.cacheErrors.set(
                  active,
                  result.retryable
                    ? 'Reddit’s local cache is not ready. Saved messages remain available.'
                    : 'Some of Reddit’s local cache could not be checked. Saved messages remain available.'
                );
            }
          } catch (error) {
            if (current()) {
              env.imports.set(active, { available: false });
              env.cacheErrors.set(active, (error as Error).message);
            }
          } finally {
            if (env.importRequests.get(active) === request) env.importRequests.delete(active);
          }
        }
        await flush();
        if (
          current() &&
          !env.captureGaps.has(active) &&
          env.imports.get(active)?.available === true &&
          !env.imports.get(active)!.held
        ) {
          if ((await context()) !== active) throw Error('Reddit account changed. Please retry.');
          if (current()) await call('mark-native-import-complete', { owner: active });
        }
      }
      return { owner: active };
    })();
    const task = Promise.race([work, stalled]).finally(() => {
      clearTimeout(timer);
      if (env.cacheActivity.get(active) === touch) env.cacheActivity.delete(active);
    });
    env.initializations.set(active, task);
    env.cacheActivity.set(active, touch);
    notify({ owner: active, statusOnly: true, importing: true, cacheError: '' });
    task.then(
      () => {
        if (env.initializations.get(active) === task) {
          env.preparing.delete(active);
          notify({
            owner: active,
            changed: true,
            importing: false,
            cacheProgress: null,
            cacheError: env.cacheErrors.get(active) || ''
          });
        }
      },
      (error) => {
        if (env.initializations.get(active) === task) {
          env.preparing.delete(active);
          env.cacheErrors.set(active, (error as Error).message);
          notify({
            owner: active,
            statusOnly: true,
            importing: false,
            cacheProgress: null,
            cacheError: (error as Error).message
          });
        }
      }
    );
  }
  return env.initializations.get(active)!;
}
