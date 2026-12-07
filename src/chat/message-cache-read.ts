/* Message cache reads: account-checked read calls and debounced image dimension patches. */
import type { ReadParameters, DimensionPatch } from './message-cache-types';
import { ensureReady, flush, schedule } from './message-cache-queue';
import { call, context } from './message-cache-transport';
import { env } from './message-cache-state';

export async function read(action: string, parameters: ReadParameters = {}, waitForImport = false) {
  const { signal, retryWrites, onRecords, ...options } = parameters;
  if (signal?.aborted) throw signal.reason;
  const active = await context(),
    revision = env.readRevision;
  if (retryWrites && env.pending.length && !env.draining) schedule();
  if ((retryWrites || waitForImport) && env.cacheErrors.has(active)) {
    env.importRequests.get(active)?.cancel?.();
    env.initializations.delete(active);
    if (retryWrites || env.imports.get(active)?.available !== true) env.imports.delete(active);
    env.cacheErrors.delete(active);
    env.cacheProgress.delete(active);
  }
  const initialization =
    waitForImport || (!env.writeError && !env.overflowError) ? ensureReady(active) : null;
  // Interactive reads never drain captures. Only ready()/flush() and native
  // producer acknowledgements establish that pending messages are saved.
  if (waitForImport) {
    await initialization;
    await flush();
  } else initialization?.catch(() => {});
  const result = await call(action, { ...options, owner: active }, signal, onRecords);
  if ((await context()) !== active) throw Error('Reddit account changed. Please retry.');
  if (revision !== env.readRevision) throw Error('Saved messages changed. Please retry.');
  if (result!.selfIdentity?.id === active)
    env.selfIdentity = {
      ...result!.selfIdentity,
      ...env.nativeSelfIdentity,
      avatar: env.nativeSelfIdentity?.avatar || result!.selfIdentity.avatar || env.selfIdentity?.avatar || ''
    };
  return {
    ...result!,
    importing: env.preparing.has(active),
    cacheProgress: env.preparing.has(active) ? env.cacheProgress.get(active) : null,
    cacheError: env.cacheErrors.get(active) || '',
    savingPending: env.pending.length > 0,
    savingError: env.writeError?.message || '',
    captureIncomplete: env.captureGaps.has(active)
  };
}
async function saveDimensionPatches() {
  env.dimensionTimer = null;
  if (env.dimensionsRunning || !env.dimensionPatches.size) return;
  env.dimensionsRunning = true;
  const items = [...env.dimensionPatches.values()];
  env.dimensionPatches.clear();
  try {
    const active = await context(),
      valid = items.filter(
        (item) =>
          item.owner === active && item.revision === env.readRevision && !env.clearedAccounts.has(active)
      );
    const result = valid.length
      ? await call('image-dimensions', {
          owner: active,
          records: valid.map(({ roomId, eventId, preview, width, height }) => ({
            roomId,
            eventId,
            preview,
            width,
            height
          }))
        })
      : { changed: false };
    for (const item of items)
      item.resolve(valid.includes(item) ? (result as { changed: boolean }) : { changed: false });
  } catch {
    for (const item of items) item.resolve({ changed: false });
  } finally {
    env.dimensionsRunning = false;
    if (env.dimensionPatches.size) env.dimensionTimer = setTimeout(saveDimensionPatches, 100);
  }
}
export function rememberImageDimensions(patch: Omit<DimensionPatch, 'revision' | 'resolve'>) {
  if (!env.chatSearchEnabled || !env.ownerOK(patch?.owner)) return Promise.resolve({ changed: false });
  return new Promise<{ changed: boolean }>((resolve) => {
    const key = JSON.stringify([patch.owner, patch.roomId, patch.eventId]),
      old = env.dimensionPatches.get(key);
    old?.resolve({ changed: false });
    env.dimensionPatches.delete(key);
    if (env.dimensionPatches.size >= 100) {
      const first = env.dimensionPatches.keys().next().value!;
      env.dimensionPatches.get(first)!.resolve({ changed: false });
      env.dimensionPatches.delete(first);
    }
    env.dimensionPatches.set(key, { ...patch, revision: env.readRevision, resolve });
    if (!env.dimensionTimer && !env.dimensionsRunning)
      env.dimensionTimer = setTimeout(saveDimensionPatches, 100);
  });
}
