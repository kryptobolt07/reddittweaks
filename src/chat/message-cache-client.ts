/* Isolated-world client. Page event account claims are checked against native identity. */
import type { HeadInput, IngestBatch, MessageRecord } from './message-store/types';
import type { CacheRuntime, CacheStatusEvent, CallParameters, ReadParameters } from './message-cache-types';
import { enqueue, ensureReady, flush } from './message-cache-queue';
import { read, rememberImageDimensions } from './message-cache-read';
import { env } from './message-cache-state';
import { call, context, discard, notify } from './message-cache-transport';

(() => {
  if (globalThis.window?.credentialless === true) return;
  env.queue = Promise.resolve();
  env.runtime = globalThis.chrome?.runtime as CacheRuntime | undefined;
  env.memory = !env.runtime?.sendMessage
    ? globalThis.RCSMessageStore && new RCSMessageStore.Store({ indexedDB: null })
    : null;
  const { ownerOK } = globalThis.RCSMessageShared;
  env.ownerOK = ownerOK;
  function setEnabled(next: unknown) {
    const value = next !== false;
    if (env.chatSearchEnabled === value) return;
    env.chatSearchEnabled = value;
    if (!env.chatSearchEnabled) {
      clearTimeout(env.dimensionTimer!);
      env.dimensionTimer = null;
      discard();
      for (const request of env.importRequests.values()) request.cancel?.();
      env.importRequests.clear();
      env.initializations.clear();
      env.preparing.clear();
      env.cacheProgress.clear();
      notify({ owner: env.owner, statusOnly: true, chatSearchEnabled: false });
      return;
    }
    notify({ owner: env.owner, statusOnly: true, chatSearchEnabled: true });
    document.dispatchEvent(new CustomEvent('rcs-message-cache-listening', { detail: 'resume' }));
  }
  document.addEventListener('rcs-message-cache-batch', (event) => {
    if (!env.chatSearchEnabled) return;
    let batch: IngestBatch;
    try {
      batch = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (batch && env.ownerOK(batch.owner))
      enqueue(
        batch,
        typeof (event as CustomEvent<string>).detail === 'string'
          ? (event as CustomEvent<string>).detail.length * 2
          : undefined
      ).catch(() => {});
  });
  type RuntimeIncoming =
    | {
        scope?: string;
        action?: string;
        settings?: { chatSearch?: boolean };
        owner?: string;
        cleared?: boolean;
        roomIds?: string[];
        coverageChanged?: boolean;
      }
    | null
    | undefined;
  env.runtime?.onMessage?.addListener((message, sender) => {
    if (
      (message as RuntimeIncoming)?.scope === 'rt-posts' &&
      (message as RuntimeIncoming)!.action === 'settings-changed' &&
      (!sender?.id || !env.runtime?.id || sender.id === env.runtime.id)
    ) {
      setEnabled((message as RuntimeIncoming)!.settings?.chatSearch !== false);
      return;
    }
    if ((message as RuntimeIncoming)?.scope !== 'rcs-messages-changed') return;
    const affectsActive =
      !(message as RuntimeIncoming)!.owner || (message as RuntimeIncoming)!.owner === env.owner;
    if ((message as RuntimeIncoming)!.cleared) {
      const accounts = (message as RuntimeIncoming)!.owner
        ? [(message as RuntimeIncoming)!.owner]
        : new Set([
            env.owner,
            ...env.initializations.keys(),
            ...env.imports.keys(),
            ...env.importRequests.keys(),
            ...env.clearedAccounts,
            ...env.pending.map((item) => item.batch.owner)
          ]);
      discard((message as RuntimeIncoming)!.owner);
      for (const account of accounts)
        if (account) {
          env.initializations.delete(account);
          env.preparing.delete(account);
          env.cacheErrors.delete(account);
          env.cacheProgress.delete(account);
          env.captureGaps.delete(account);
          env.clearedAccounts.add(account);
          env.importRequests.get(account)?.cancel?.();
          env.imports.set(account, { available: false, cleared: true });
        }
      if (affectsActive) {
        env.selfIdentity = null;
        env.nativeSelfIdentity = null;
        env.readRevision++;
        env.writeError = null;
        env.overflowError = null;
        document.dispatchEvent(
          new CustomEvent('rcs-message-cache-reset', {
            detail: JSON.stringify({ owner: (message as RuntimeIncoming)!.owner || env.owner })
          })
        );
      }
    }
    if (affectsActive)
      notify({
        owner: env.owner,
        changed: true,
        cleared: (message as RuntimeIncoming)!.cleared,
        roomIds: (message as RuntimeIncoming)!.roomIds,
        ...((message as RuntimeIncoming)!.coverageChanged ? { coverageChanged: true } : {})
      });
  });
  // Narrow page-world bridge for coverage reads, head updates, inaccessible flags, and backfill lease coordination.
  document.addEventListener('rcs-store-control-request', async (event) => {
    let value: CallParameters & { id?: string; action?: string };
    try {
      value = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (!env.ownerOK(value?.owner) || typeof value.id !== 'string' || !value.id || value.id.length > 100)
      return;
    if (
      !['coverage', 'mark-inaccessible', 'update-heads', 'backfill-lease', 'search-count'].includes(
        value.action!
      )
    )
      return;
    let reply: Record<string, unknown>;
    try {
      if (!env.chatSearchEnabled) throw Error('Chat search is turned off.');
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      const res = await call(value.action!, value);
      reply = { ok: true, ...res };
    } catch (error) {
      reply = { ok: false, error: (error as Error).message };
    }
    document.dispatchEvent(
      new CustomEvent('rcs-store-control-response', {
        detail: JSON.stringify({ ...reply, owner: value.owner, id: value.id })
      })
    );
  });
  document.addEventListener('rcs-message-cache-flush', async (event) => {
    let value: { owner?: string; id?: string };
    try {
      value = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (!env.ownerOK(value?.owner) || typeof value.id !== 'string' || !value.id || value.id.length > 100)
      return;
    let reply: { ok: boolean; error?: string };
    try {
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      await flush({ barrier: true });
      if ((await context()) !== value.owner) throw Error('Reddit account changed. Please retry.');
      reply = { ok: true };
    } catch (error) {
      reply = { ok: false, error: (error as Error).message };
    }
    document.dispatchEvent(
      new CustomEvent('rcs-message-cache-flushed', {
        detail: JSON.stringify({ ...reply, owner: value.owner, id: value.id })
      })
    );
  });
  document.addEventListener('rcs-message-cache-recovered', (event) => {
    let value: { owner?: string; id?: string; complete?: boolean };
    try {
      value = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (!env.overflowError || value?.owner !== env.overflowError.account || value.id !== env.overflowError.id)
      return;
    if (value.complete === true) env.captureGaps.delete(value.owner!);
    env.overflowError = null;
    notify({ owner: value.owner!, changed: true });
  });
  document.addEventListener('rcs-message-cache-connected', async (event) => {
    if (!env.chatSearchEnabled) return;
    document.dispatchEvent(new CustomEvent('rcs-message-cache-listening'));
    let value: { owner?: string; attachment?: string; sourceReady?: boolean };
    try {
      value = JSON.parse((event as CustomEvent<string>).detail);
    } catch {
      return;
    }
    if (!env.ownerOK(value?.owner) || typeof value.attachment !== 'string' || value.attachment.length > 100)
      return;
    try {
      const active = await context();
      if (!env.chatSearchEnabled || active !== value.owner || env.clearedAccounts.has(active)) return;
      const previous = env.attachments.get(active);
      env.attachments.set(active, value.attachment);
      if (previous && previous !== value.attachment) {
        env.importRequests.get(active)?.cancel?.();
        env.initializations.delete(active);
        env.preparing.delete(active);
        env.imports.delete(active);
      }
      await ensureReady(active);
      // A client can expose its account before its database opens. Retry once
      // on the native ready transition, not on every sync heartbeat.
      if (
        env.owner === active &&
        value.sourceReady &&
        !env.clearedAccounts.has(active) &&
        env.imports.get(active)?.retryable
      ) {
        env.initializations.delete(active);
        env.imports.delete(active);
        await ensureReady(active);
      }
    } catch (error) {
      notify({ owner: value.owner, error: (error as Error).message });
    }
  });
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
      clearTimeout(env.dimensionTimer!);
      for (const item of env.dimensionPatches.values()) item.resolve({ changed: false });
      env.dimensionPatches.clear();
    }
  });
  globalThis.RCSMessages = Object.freeze({
    getSelfIdentity: () => (env.selfIdentity?.id === env.owner ? { ...env.selfIdentity } : null),
    ready: () => read('stats', {}, true),
    search: (parameters?: ReadParameters) => read('search', parameters),
    room: (
      roomId: string,
      { signal, onRecords }: { signal?: AbortSignal; onRecords?: (records: MessageRecord[]) => void } = {}
    ) => read('room', { roomId, signal, onRecords }),
    messageBodies: (ids: Array<[string, string]>, { signal }: { signal?: AbortSignal } = {}) =>
      read('message-bodies', { ids, signal }),
    stats: () => read('stats'),
    summaries: () => read('summaries'),
    coverage: (roomIds?: string[]) => read('coverage', { ...(roomIds ? { roomIds } : {}) }),
    markInaccessible: (roomId: string, status?: number) => read('mark-inaccessible', { roomId, status }),
    updateHeads: (heads: HeadInput[]) => read('update-heads', { heads }),
    backfillLease: (op: string, token?: string) =>
      read('backfill-lease', { op, ...(token ? { token } : {}) }),
    rememberImageDimensions,
    flush,
    setEnabled,
    isEnabled: () => env.chatSearchEnabled,
    subscribe(listener: (value: CacheStatusEvent) => void) {
      env.subscribers.add(listener);
      return () => env.subscribers.delete(listener);
    }
  });
  if (env.runtime?.id && env.runtime.sendMessage) {
    (
      globalThis.RCSChatStartup?.getSettings?.() ||
      Promise.resolve().then(() => env.runtime?.sendMessage({ scope: 'rt-posts', action: 'get-settings' }))
    ).then(
      (response) => {
        if (
          (response as { ok?: boolean; settings?: { chatSearch?: boolean } } | undefined)?.ok &&
          (response as { settings?: { chatSearch?: boolean } }).settings?.chatSearch === false
        )
          setEnabled(false);
      },
      () => {}
    );
  }
  document.dispatchEvent(new CustomEvent('rcs-message-cache-listening'));
})();
